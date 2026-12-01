/* ============================================================
   Pak 聊天室 · 局域网服务端 + 客户端
   ============================================================
   谁点「开聊天室」，谁的电脑就临时当服务器：
     · 用 Node 自带的 http 收发消息，不装任何第三方库
     · 用 UDP 广播让同一个网里的人自动找到，不用记 IP
   账号和聊天记录存在 userData 里，关了程序也还在。

   消息怎么做到「实时」的：长轮询。
   客户端发一个「有新消息就告诉我」的请求，服务器先挂着不回，
   等真有人说话了再回。看着就跟微信一样是即时弹出来的。 */

const http = require('http');
const dgram = require('dgram');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vpet = require('./vpet');   // 串门要认得出「这是哪种小动物」
const door = require('./visitdoor');  // poke 认哪三个动作，和直接敲门那条路共用一份

const DEFAULT_PORT = 47800;       // 默认的房间端口
const DISCOVER_PORT = 47801;      // 自动搜索用的广播端口
const QUERY_PORT = 47803;         // 「有人开房吗」问话端口。UDP 单播能过路由器，
                                  // 广播过不去 —— 跨网段全靠这一条
const MCAST_GROUP = '239.255.77.88';  // 多播组。路由器愿意转发多播时，一句话问遍所有网段
const MCAST_TTL = 4;              // 多播最多能过几个路由器
const TAG = 'pak-buddy-room';     // 广播里的标记，免得认错别人家的服务
const MAX_MSG = 500;              // 界面上最多留这么多条（内存里的滚动窗口）
const MAX_ARCHIVE = 50000;        // 存档最多留这么多条，防止文件无限长大
const MAX_DM = 3000;              // 私聊最多留这么多条
const POLL_MS = 25000;            // 长轮询最长挂 25 秒，然后让客户端重连
const MAX_BODY = 2 * 1024 * 1024; // 单条请求最大 2MB（要装得下聊天图片）
const MAX_AVATAR = 60 * 1024;     // 头像最大 60KB（传之前会先缩到 96x96）
const MAX_IMAGE = 400 * 1024;     // 聊天图片最大 400KB（传之前会先压过）
const MAX_IMG_FILES = 800;        // 服务器上最多留这么多张图，多了删最老的
const IDLE_MS = 45000;            // 超过这么久没动静，就当这人走了
const MAX_VISITS = 200;           // 串门消息只在内存里排队，最多留这么多条
const VISIT_TTL_MS = 10 * 60000;  // 串门消息 10 分钟没人领就作废（宠物不会一直等在门口）

/* 分享更新包：房主把新安装包丢进 update 文件夹，连在这间房的人直接下。
   认文件名里的版本号，所以名字得是 electron-builder 打出来的那种：
     Pak Buddy-安装包-1.9.7.exe
   别的文件一律当没看见，免得把聊天记录或者随手放的 exe 也发出去。 */
const UPDATE_FILE_RE = /^Pak Buddy-安装包-(\d+(?:\.\d+)*)\.exe$/i;

// 比版本号大小：1.9.7 > 1.9.6 > 1.9；位数不一样也能比
function cmpVer(a, b) {
  const pa = String(a || '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/* ---------- 网卡 ----------
   一台电脑常常不止一张网卡（有线、无线、虚拟网卡…）。
   只朝 255.255.255.255 喊话时，Windows 只会从「默认路由」那一张网卡发出去，
   别的网段上的人就永远听不到。所以这里把每张能用的网卡都列出来，
   广播时挨个网段喊一遍。 */
function lanInterfaces() {
  const out = [];
  let nets;
  try { nets = os.networkInterfaces(); } catch { return out; }
  for (const list of Object.values(nets)) {
    for (const n of list || []) {
      if (!n || n.family !== 'IPv4' || n.internal) continue;
      if (n.address.startsWith('169.254.')) continue;   // 没连上网的网卡
      const mask = n.netmask || '255.255.255.0';
      out.push({ address: n.address, netmask: mask, broadcast: broadcastOf(n.address, mask) });
    }
  }
  return out;
}

// 由 IP 和子网掩码算出这个网段的广播地址，比如 172.16.51.94 / 24 → 172.16.51.255
function broadcastOf(ip, mask) {
  try {
    const a = String(ip).split('.').map(Number);
    const m = String(mask).split('.').map(Number);
    if (a.length !== 4 || m.length !== 4) return '255.255.255.255';
    return a.map((x, i) => (x & m[i]) | (255 ^ m[i])).join('.');
  } catch {
    return '255.255.255.255';
  }
}

/* 头像只有两种合法写法：
   · preset:idle —— 用宠物自带的角色图
   · data:image/...;base64,... —— 用户自己传的图（已缩过）
   别的都当没填，免得有人塞奇怪的东西进来。 */
function cleanAvatar(a) {
  const s = String(a || '');
  if (!s || s.length > MAX_AVATAR) return '';
  if (/^preset:[a-z0-9_]+$/i.test(s)) return s;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(s)) return s;
  return '';
}

/* 公钥：串门时用来验签。只收长得像公钥的（base64、长度对得上），
   别的当没填 —— 这东西要拿去验签，随便一串字符不能当公钥用。 */
function cleanPub(p) {
  const s = String(p || '');
  return /^[A-Za-z0-9+/]{40,200}={0,2}$/.test(s) ? s : '';
}

/* ---------- 串门 ----------
   好友的宠物来家里做客时，传过来的只有一张「宠物名片」：
   哪种动物、什么样子、叫什么、长到第几阶段、现在心情怎么样。
   不是整份存档 —— 等级、亲密度这些是人家自己养出来的，
   不应该在别人电脑上被改，也不该把我们这边的照顾算过去。
   认不出物种的、字段乱写的，一律当没发。 */
function cleanVisitPet(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = vpet.findKind(raw.species);
  if (!kind) return null;
  const v = vpet.findVariant(kind.id, raw.variant) || kind.variants[0];
  const num = (x, lo, hi, dflt) => {
    const n = Number(x);
    if (!Number.isFinite(n)) return dflt;
    return Math.max(lo, Math.min(hi, Math.round(n)));
  };
  const name = String(raw.name == null ? '' : raw.name)
    .replace(/[\r\n\t]/g, ' ').trim().slice(0, 10);
  return {
    species: kind.id,
    variant: v.id,
    name: name || v.defaultName,
    level: num(raw.level, 1, 99, 1),
    stage: num(raw.stage, 0, 4, 0),
    mood: String(raw.mood || '').slice(0, 12),
  };
}

/* poke 那一条带的不是宠物名片，是一句话：在人家家里做了什么、动的是谁家那只。
   和宠物名片一样，字段乱写就当没发 —— 这句话是要显示到对方屏幕上的。 */
function cleanPoke(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const act = String(raw.act || '');
  if (!door.POKE_ACTS.has(act)) return null;
  const name = String(raw.name == null ? '' : raw.name)
    .replace(/[\r\n\t]/g, ' ').trim().slice(0, 10);
  return { act, name };
}

/* ---------- 聊天图片 ----------
   图片不塞进聊天记录里（那样文件会越滚越大，每轮轮询还要重传一遍），
   而是存成单独的文件，聊天记录里只留个文件名，要用的时候再按地址取。
   只收真的图片：先看开头几个字节对不对，不对的当没发。 */
const IMG_EXT = { png: 'png', jpg: 'jpg', webp: 'webp' };
const IMG_MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

function sniffImage(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return '';
}

// 把 data:image/... 解成文件内容。不是图片、太大、或者格式不对，一律返回 null。
function decodeImage(s) {
  const m = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/i.exec(String(s || ''));
  if (!m) return null;
  let buf;
  try { buf = Buffer.from(m[2], 'base64'); } catch { return null; }
  if (!buf.length || buf.length > MAX_IMAGE) return null;
  const ext = sniffImage(buf);
  if (!ext) return null;
  return { buf, ext };
}

/* ---------- 小工具 ---------- */
// 从对象里取一个键，但别让 __proto__ / constructor 这类名字捅到原型上去。
// 用户名是用户自己填的，万一有人叫「__proto__」，直接 obj[name] 会出事。
function own(obj, key) {
  if (!obj || typeof obj !== 'object') return undefined;
  const k = String(key);
  if (k === '__proto__' || k === 'constructor' || k === 'prototype') return undefined;
  return Object.prototype.hasOwnProperty.call(obj, k) ? obj[k] : undefined;
}

// 写一个键，同样绕开那几个危险名字
function setOwn(obj, key, val) {
  const k = String(key);
  if (k === '__proto__' || k === 'constructor' || k === 'prototype') return false;
  obj[k] = val;
  return true;
}

function hashPass(pass, salt) {
  return crypto.scryptSync(String(pass), salt, 32).toString('hex');
}
function newToken() {
  return crypto.randomBytes(24).toString('hex');
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let n = 0;
    const chunks = [];
    req.on('data', (c) => {
      n += c.length;
      if (n > MAX_BODY) { reject(new Error('内容太大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(new Error('格式不对')); }
    });
    req.on('error', reject);
  });
}
function reply(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/* ============================================================
   服务端：开房间的那台电脑跑这个
   ============================================================ */
class RoomServer {
  constructor({ name, port, file, imgDir, updateDir, onEvent }) {
    this.name = String(name || 'Pak 聊天室').slice(0, 24);
    this.port = Number(port) || 47800;
    this.file = file;
    // 图片单独放一个文件夹，聊天记录里只留文件名
    this.imgDir = imgDir || path.join(path.dirname(String(file || '.')), 'room-img');
    // 新版本安装包放这儿，连进来的人就能直接下
    this.updateDir = updateDir || path.join(path.dirname(String(file || '.')), 'update');
    this.onEvent = onEvent || (() => {});
    this.server = null;
    this.udp = null;
    this.querySock = null;         // 「有人开房吗」的应答端口
    this.broadcastTimer = null;
    this.sessions = new Map();     // token -> { user, lastSeen }
    this.waiters = new Set();      // 挂着等新消息的响应
    this.socialVer = 0;            // 好友/申请有变化就 +1，用来叫醒等消息的人
    this.visits = [];              // 串门消息：只在内存里排队，不写盘
    this.visitSeq = 0;             // 串门消息自己的编号，和聊天编号分开
    this.data = this.load();
  }

  load() {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (d && typeof d === 'object') {
        return {
          accounts: d.accounts && typeof d.accounts === 'object' ? d.accounts : {},
          messages: Array.isArray(d.messages) ? d.messages : [],
          // archive 是「完整存档」：只增不减，清空聊天记录也不会动它。
          // 老存档没有这个字段，用 messages 兜个底。
          archive: Array.isArray(d.archive) ? d.archive : (Array.isArray(d.messages) ? d.messages.slice() : []),
          // friends: 名字 → 好友名字数组（双向，两边都会有对方）
          friends: d.friends && typeof d.friends === 'object' ? d.friends : {},
          // requests: 名字 → 收到的好友申请（还没同意的）
          requests: d.requests && typeof d.requests === 'object' ? d.requests : {},
          // dms: 私聊消息。和房间消息共用一个编号，轮询进度才能对上
          dms: Array.isArray(d.dms) ? d.dms : [],
          // peers: 从别的网段连进来过的人。房间重开后还留着，
          // 下次搜索就知道该顺带扫他那个网段
          peers: Array.isArray(d.peers) ? d.peers.filter((x) => typeof x === 'string') : [],
          // removed: 谁亲手删过谁（只在这间房的服务器上）。见 markRemoved 的说明
          removed: d.removed && typeof d.removed === 'object' ? d.removed : {},
          nextId: Number(d.nextId) || 1,
        };
      }
    } catch {}
    return { accounts: {}, messages: [], archive: [], friends: {}, requests: {}, dms: [], peers: [], removed: {}, nextId: 1 };
  }

  /* 记下一个来访者的地址，最多留 8 个，最近的在最后。
     只留 IP（不带端口）：要的是「哪个网段」，不是「哪个房间」。 */
  notePeer(ip) {
    const s = String(ip || '').replace(/^::ffff:/, '');
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) return;
    if (s.startsWith('127.')) return;              // 本机自己，不算
    const list = this.data.peers.filter((x) => x !== s);
    list.push(s);
    this.data.peers = list.slice(-8);
    this.save();
  }

  save() {
    try { fs.writeFileSync(this.file, JSON.stringify(this.data)); } catch {}
  }

  /* 从最近连进来的人身上，看看有没有别的网段。
     房主这边最清楚「谁来找过我」：同事从 40 段连进来，
     我就知道该把 40 段也扫一扫。这样第一次不用谁手动填地址。 */
  peerAddresses() {
    const now = Date.now();
    const out = new Set(this.data.peers);
    for (const s of this.sessions.values()) {
      // 只算最近活跃的：几个月前连过的人，网段可能早就变了
      if (now - s.lastSeen > 24 * 3600 * 1000) continue;
      if (s.ip) out.add(s.ip);
    }
    return [...out];
  }

  // 现在有谁在线（45 秒内有动静的）。带上头像，好让界面画出来。
  users() {
    const now = Date.now();
    const map = new Map();
    for (const s of this.sessions.values()) {
      if (now - s.lastSeen < IDLE_MS) map.set(s.user, s.avatar || '');
    }
    return [...map.entries()]
      .map(([name, avatar]) => ({ name, avatar }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /* 往聊天记录里加一条，并立刻叫醒所有等消息的人。
     带了 opts.to 就是私聊：不进房间记录，也不进存档，
     只有发信人和收信人两边的轮询能拿到。 */
  push(from, text, kind, opts = {}) {
    const msg = {
      id: this.data.nextId++,
      from: String(from || '').slice(0, 20),
      text: String(text || '').slice(0, 1000),
      at: Date.now(),
    };
    if (kind) msg.kind = kind;          // system = 「谁进来了」这类提示
    if (opts.img) msg.img = String(opts.img);   // 图片文件名，客户端自己去 /img/ 取
    // 表情包：同样是图片，但界面按小表情显示，不按照片铺
    if (opts.img && opts.sticker) msg.sticker = true;
    // 带上发信人的头像，消息旁边就能显示出来
    const av = this.avatarOf(msg.from);
    if (av) msg.avatar = av;

    if (opts.to) {
      msg.to = String(opts.to).slice(0, 20);
      this.data.dms.push(msg);
      if (this.data.dms.length > MAX_DM) this.data.dms = this.data.dms.slice(-MAX_DM);
      this.save();
      this.flush();
      this.onEvent({ type: 'dm', msg });
      return msg;
    }

    this.data.messages.push(msg);
    if (this.data.messages.length > MAX_MSG) {
      this.data.messages = this.data.messages.slice(-MAX_MSG);
    }
    // 完整存档：每条都留一份，界面上滚掉的老消息在这儿还找得到。
    // 「清空聊天记录」只清 messages，不动这里 —— 所以记录不会真的丢。
    this.data.archive.push(msg);
    if (this.data.archive.length > MAX_ARCHIVE) {
      this.data.archive = this.data.archive.slice(-MAX_ARCHIVE);
    }
    this.save();
    this.flush();
    this.onEvent({ type: 'message', msg });
    return msg;
  }

  /* 一轮轮询要回给某个人的东西。
     私聊只挑「我发的」和「发给我的」，别人的私聊一个字都不能漏出去。
     since 是客户端上次收到的编号，房间消息和私聊共用一个编号，
     这样一次轮询就能把两边的新内容都带上。 */
  pollPayload(user, since, visitSince = 0) {
    const now = Date.now();
    // 新版本信息搭这趟顺风车带回去：客户端每轮轮询就顺手知道了，
    // 不用为了查版本再单独发一个请求
    const up = this.findUpdate();
    return {
      messages: this.data.messages.filter((m) => m.id >= since),
      dms: this.data.dms.filter((m) => m.id >= since && (m.from === user || m.to === user)),
      // 串门只给收件人本人，别人（包括房主）看不到
      visits: this.visits.filter((v) => v.id > visitSince && v.to === user && now - v.at < VISIT_TTL_MS),
      visitCursor: this.visitSeq,
      users: this.users(),
      update: up ? { version: up.version, size: up.size } : null,
      ...this.friendState(user),
      cursor: this.data.nextId,
    };
  }

  /* 把一只宠物送到某个好友那里（send 主人送的 / wander 自己溜过去的），
     通知对方「我家的收回来了」（recall），
     或者捎一句「我在你家对那只做了什么」（poke）。
     必须已经是好友，不然谁都能往别人屏幕上塞东西。 */
  addVisit(from, to, kind, pet) {
    this.visits.push({
      id: ++this.visitSeq,
      from,
      to,
      kind,
      // poke 带的是 { act, name }，不是宠物名片，得走另一套清洗
      pet: kind === 'poke' ? cleanPoke(pet) : cleanVisitPet(pet),
      at: Date.now(),
    });
    // 老的、过期的清掉，别在内存里越堆越多
    const now = Date.now();
    this.visits = this.visits.filter((v) => now - v.at < VISIT_TTL_MS);
    if (this.visits.length > MAX_VISITS) this.visits = this.visits.slice(-MAX_VISITS);
    this.flush();
  }

  // 有新消息了，把挂着等的人叫醒。
  // cursor 记的是「下一条消息会用的编号」：客户端手里是 35，说明 35 号还没发出去。
  // 所以这里要严格用 >。用 >= 的话，没发新消息也会把所有人叫醒，
  // 客户端收到一个空包又接着等，白转一圈。
  // （下面筛消息用的是 m.id >= since，那个才是对的：35 号一旦发出来就该给。）
  flush() {
    for (const w of [...this.waiters]) {
      // 有新消息，或者好友名单/申请有变化，都要叫醒。
      // 好友申请不是一条聊天消息，不占消息编号，得单独看 socialVer。
      // 串门消息也是单独排队的，一样得看一眼。
      const fresh = this.data.nextId > w.since;
      const social = this.socialVer !== w.social;
      const visit = this.visits.some((v) => v.id > (w.visitSince || 0) && v.to === w.user);
      if (!fresh && !social && !visit) continue;
      this.waiters.delete(w);
      clearTimeout(w.timer);
      reply(w.res, 200, this.pollPayload(w.user, w.since, w.visitSince || 0));
    }
  }

  /* 这个人存在吗？
     注册过账号的当然算；房主是免密进来的、不走注册，所以在线名单里有的也算。
     以前发过言的人也算 —— 老账号数据被清过的时候，别把人当空气。 */
  userExists(name) {
    const n = String(name || '');
    if (!n) return false;
    if (own(this.data.accounts, n)) return true;
    for (const s of this.sessions.values()) if (s.user === n) return true;
    return this.data.archive.some((m) => m && m.from === n);
  }

  /* ---------- 好友 ---------- */
  friendsOf(name) {
    const list = own(this.data.friends, name);
    return Array.isArray(list) ? list : [];
  }

  isFriend(a, b) {
    return this.friendsOf(a).includes(b);
  }

  // 交朋友是双向的：两边名单里都加上对方，同时把互相的申请清掉
  makeFriends(a, b) {
    for (const [x, y] of [[a, b], [b, a]]) {
      if (!Array.isArray(this.data.friends[x])) this.data.friends[x] = [];
      if (!this.data.friends[x].includes(y)) this.data.friends[x].push(y);
    }
    this.dropRequest(a, b);
    this.dropRequest(b, a);
    this.save();
  }

  dropRequest(to, from) {
    const list = own(this.data.requests, to);
    if (!Array.isArray(list)) return;
    this.data.requests[to] = list.filter((r) => r && r.name !== from);
    if (!this.data.requests[to].length) delete this.data.requests[to];
  }

  breakFriends(a, b) {
    for (const [x, y] of [[a, b], [b, a]]) {
      const list = own(this.data.friends, x);
      if (Array.isArray(list)) this.data.friends[x] = list.filter((n) => n !== y);
      if (this.data.friends[x] && !this.data.friends[x].length) delete this.data.friends[x];
    }
    this.save();
  }

  /* 「a 亲手把 b 删了」，记一笔，只在本服务器上。
     为什么服务端也要记：好友是双向的。乙删了甲，可甲那边的好友本里还有乙，
     甲一上线，他的「换房间自动补加」看到乙在线，又把你俩加成好友了 ——
     等于乙白删。所以被删这件事得留在服务器上：b 再想加 a，
     只能等 a 自己重新加回来（a 手动加的时候会把这个标记清掉）。
     只记单向，a 删 b 不影响 b 删 a 的意愿。 */
  markRemoved(a, b) {
    if (!a || !b || a === b) return;
    if (!this.data.removed || typeof this.data.removed !== 'object') this.data.removed = {};
    const list = own(this.data.removed, a);
    if (Array.isArray(list)) {
      if (list.includes(b)) return;
      list.push(b);
      while (list.length > 200) list.shift();
    } else {
      setOwn(this.data.removed, a, [b]);
    }
    this.save();
  }

  /* a 亲手删过 b 吗？b 想加 a 之前查这个。 */
  wasRemovedBy(b, a) {
    const list = own(this.data.removed, a);
    return Array.isArray(list) && list.includes(b);
  }

  /* a 主动重新加了 b：把「删过」的标记清掉。 */
  clearRemoved(a, b) {
    const list = own(this.data.removed, a);
    if (!Array.isArray(list) || !list.includes(b)) return false;
    this.data.removed[a] = list.filter((n) => n !== b);
    if (!this.data.removed[a].length) delete this.data.removed[a];
    this.save();
    return true;
  }

  /* a 主动加 b 之前先看：a 自己删过 b 的话，这一下就是「删完又后悔了」，
     把标记清掉，不然 b 以后想加 a 会被一直挡着。 */
  amAddingBack(a, b) {
    return this.clearRemoved(a, b);
  }

  /* 某个人的公钥：串门时用来验签。
     先看在线的人（登录时带过来的），再看注册时存的。
     不主动问、也不广播 —— 只有已经是好友的人才拿得到。 */
  pubOf(name) {
    for (const s of this.sessions.values()) {
      if (s.user === name && s.pub) return s.pub;
    }
    const acc = own(this.data.accounts, name);
    return (acc && acc.pub) || '';
  }

  /* 这个人现在从哪个地址连进来的。只算还在线的 ——
     下线以后那个地址可能已经被别的设备拿去用了，给出去反而害人敲错门。 */
  ipOf(name) {
    const now = Date.now();
    for (const s of this.sessions.values()) {
      if (s.user !== name) continue;
      if (now - Number(s.lastSeen || 0) >= IDLE_MS) continue;
      const ip = String(s.ip || '').replace(/^::ffff:/, '');
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip) || /^[0-9a-fA-F:]+$/.test(ip)) return ip;
    }
    return '';
  }

  // 给界面用的好友信息：谁在线、头像是什么、有没有待处理的申请
  friendState(name) {
    if (!name) return { friends: [], requests: [] };
    const online = new Set(this.users().map((u) => u.name));
    return {
      friends: this.friendsOf(name).map((n) => ({
        name: n,
        avatar: this.avatarOf(n),
        online: online.has(n),
        // 公钥跟着好友名单一起给，客户端拿去记进本机好友本。
        // 以后串门直接敲门时，就用它验对方的签名。
        key: this.pubOf(n),
        // 这个人从哪个地址连进来的。客户端的广播出不了自己所在的网段，
        // 跨网段就听不见对方喊话；有了这个地址就能主动去问一声。
        // 只给在线的：下线以后这个地址可能是别人拿去了。
        ip: online.has(n) ? this.ipOf(n) : '',
      })).sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name)),
      requests: (own(this.data.requests, name) || [])
        .filter((r) => r && r.name)
        .map((r) => ({ name: r.name, avatar: this.avatarOf(r.name), at: r.at || 0 })),
    };
  }

  /* ---------- 图片 ---------- */
  // 存一张图，返回文件名；不是图 / 太大 / 写不进去就返回空字符串
  saveImage(dataUrl) {
    const dec = decodeImage(dataUrl);
    if (!dec) return '';
    try {
      fs.mkdirSync(this.imgDir, { recursive: true });
      const name = crypto.randomBytes(8).toString('hex') + '.' + dec.ext;
      fs.writeFileSync(path.join(this.imgDir, name), dec.buf);
      this.trimImages();
      return name;
    } catch {
      return '';
    }
  }

  /* ---------- 新版本安装包 ----------
     房主把安装包丢进 update 文件夹，这里扫一眼，挑版本号最大的那个。
     文件夹不存在、或者里面没有认得出的安装包，就返回 null（等于没得更新）。 */
  findUpdate() {
    // 每个连进来的人每 25 秒问一轮，每次都读一遍文件夹没必要，缓存 5 秒
    const now = Date.now();
    if (this.upCache && now - this.upCache.at < 5000) return this.upCache.val;
    const val = this.scanUpdate();
    this.upCache = { at: now, val };
    return val;
  }

  scanUpdate() {
    let names = [];
    try { names = fs.readdirSync(this.updateDir); } catch { return null; }
    let best = null;
    for (const n of names) {
      const m = UPDATE_FILE_RE.exec(n);
      if (!m) continue;
      let st;
      try { st = fs.statSync(path.join(this.updateDir, n)); } catch { continue; }
      if (!st.isFile() || !st.size) continue;
      const ver = m[1];
      if (!best || cmpVer(ver, best.version) > 0) {
        best = { name: n, version: ver, size: st.size };
      }
    }
    return best;
  }

  // 图片攒多了就删最老的，别让硬盘一直被吃
  trimImages() {
    try {
      const names = fs.readdirSync(this.imgDir);
      if (names.length <= MAX_IMG_FILES) return;
      const items = names.map((n) => {
        const p = path.join(this.imgDir, n);
        let t = 0;
        try { t = fs.statSync(p).mtimeMs; } catch {}
        return { p, t };
      }).sort((a, b) => a.t - b.t);
      for (const it of items.slice(0, items.length - MAX_IMG_FILES)) {
        try { fs.unlinkSync(it.p); } catch {}
      }
    } catch {}
  }

  // 有人进出，也要让在线列表跟着变
  bump() {
    this.flush();
  }

  /* 清空聊天记录。房主点的，把记录抹掉，然后叫醒所有挂着的人，
     让大家的界面也跟着清空（不然别人屏幕上还留着旧消息）。
     注意：消息编号（nextId）不能重置。已经连着的人进度停在旧编号上，
     编号一旦回到 1，新消息就永远对不上，等于收不到了。 */
  clearMessages() {
    this.data.messages = [];
    this.save();
    this.flush();
  }

  // 查某个人的头像：先看在线的人，再看注册时存的
  avatarOf(name) {
    for (const s of this.sessions.values()) {
      if (s.user === name && s.avatar) return s.avatar;
    }
    const acc = own(this.data.accounts, name);
    return (acc && acc.avatar) || '';
  }

  /* ---------- 路由 ---------- */
  async handle(req, res, url) {
    const p = url.pathname;

    if (p === '/hello') {
      // update 一并报出去：客户端连上就知道这间房有没有新版本，不用再问一趟
      const up = this.findUpdate();
      return reply(res, 200, {
        tag: TAG, name: this.name, users: this.users(),
        update: up ? { version: up.version, size: up.size } : null,
      });
    }

    // 房主自己进来：不用密码，认「从本机来的」就行
    if (p === '/host') {
      const body = await readBody(req);
      const name = String(body.name || '').trim().slice(0, 20) || '房主';
      const ip = String(req.socket.remoteAddress || '');
      if (!(ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1')) {
        return reply(res, 403, { error: '只有房主本人能这么进' });
      }
      const token = newToken();
      const avatar = cleanAvatar(body.avatar);
      const pub = cleanPub(body.pub);
      // host: true 标记「这是房主」，只有房主能清空聊天记录
      this.sessions.set(token, { user: name, lastSeen: Date.now(), avatar, pub, host: true });
      this.push(name, '进来了', 'system');
      return reply(res, 200, {
        token,
        user: name,
        avatar,
        cursor: this.data.nextId,
        visitCursor: this.visitSeq,
        messages: this.data.messages.slice(-100),
        users: this.users(),
        ...this.friendState(name),
      });
    }

    if (p === '/register' || p === '/login') {
      const body = await readBody(req);
      const name = String(body.name || '').trim();
      const pass = String(body.pass || '');
      // 记住这个人从哪个地址来的：以后搜索时顺带扫他那个网段
      const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
      if (name.length < 1 || name.length > 20) return reply(res, 400, { error: '用户名要 1~20 个字' });
      if (pass.length < 4) return reply(res, 400, { error: '密码至少 4 位' });
      if (/[\/\\<>]/.test(name)) return reply(res, 400, { error: '用户名里有不能用的符号' });

      const acc = own(this.data.accounts, name);
      const pub = cleanPub(body.pub);
      let avatar = '';
      if (p === '/register') {
        if (acc) return reply(res, 409, { error: '这个名字已经有人用了' });
        const salt = crypto.randomBytes(16).toString('hex');
        avatar = cleanAvatar(body.avatar);
        if (!setOwn(this.data.accounts, name, { salt, hash: hashPass(pass, salt), at: Date.now(), avatar, pub })) {
          return reply(res, 400, { error: '这个名字不能用' });
        }
        this.save();
      } else {
        if (!acc) return reply(res, 404, { error: '没有这个账号，先注册一个吧' });
        if (acc.hash !== hashPass(pass, acc.salt)) return reply(res, 401, { error: '密码不对' });
        avatar = acc.avatar || '';
        // 登录时又挑了一个头像，就换成新的。
        // 没挑（空字符串）就还用原来那个，不会平白无故被清掉。
        const picked = cleanAvatar(body.avatar);
        if (picked && picked !== avatar) {
          acc.avatar = picked;
          avatar = picked;
          this.save();
        }
        // 公钥：老账号没有的话补上（升级前注册的人），有了就不动。
        // 换电脑重装会生成新公钥，这里故意不覆盖 —— 免得别人登进同名账号就把好友身份顶掉。
        if (pub && !acc.pub) {
          acc.pub = pub;
          this.save();
        }
      }

      const token = newToken();
      this.sessions.set(token, { user: name, lastSeen: Date.now(), avatar, pub: pub || (acc && acc.pub) || '', ip });
      this.notePeer(ip);
      this.push(name, '进来了', 'system');
      // 把最近的聊天记录一起带上，刚进来的人也能看到前面聊了什么
      return reply(res, 200, {
        token,
        user: name,
        avatar,
        cursor: this.data.nextId,
        visitCursor: this.visitSeq,
        messages: this.data.messages.slice(-100),
        users: this.users(),
        ...this.friendState(name),
      });
    }

    /* 发消息。body.text 是文字，body.img 是图片（data:image/... 的字符串）。
       两个可以只给一个；只给图也行，文字留空。 */
    if (p === '/send') {
      const body = await readBody(req);
      const s = this.sessions.get(String(body.token || ''));
      if (!s) return reply(res, 401, { error: '掉线了，重新登录一下' });
      s.lastSeen = Date.now();
      const text = String(body.text || '').trim().slice(0, 1000);

      // 私聊：to 填对方名字。必须已经互为好友，不然谁都能给谁发。
      const to = String(body.to || '').trim().slice(0, 20);
      if (to) {
        if (to === s.user) return reply(res, 400, { error: '不能给自己发私聊' });
        if (!this.userExists(to)) return reply(res, 404, { error: '没有这个人' });
        if (!this.isFriend(s.user, to)) return reply(res, 403, { error: '你们还不是好友，先加个好友吧' });
      }

      let img = '';
      if (body.img) {
        img = this.saveImage(body.img);
        if (!img) return reply(res, 400, { error: '这张图不行：太大，或者不是图片' });
      }
      if (!text && !img) return reply(res, 400, { error: '空的' });

      // sticker：这张图当表情显示（小图、不加气泡底），不是当照片看
      const sticker = !!body.sticker && !!img;
      this.push(s.user, text, '', to ? { to, img, sticker } : { img, sticker });
      return reply(res, 200, { ok: true });
    }

    if (p === '/poll') {
      const token = url.searchParams.get('token') || '';
      const since = Number(url.searchParams.get('since')) || 0;
      const visitSince = Number(url.searchParams.get('visitSince')) || 0;
      const s = this.sessions.get(token);
      if (!s) return reply(res, 401, { error: '掉线了，重新登录一下' });
      s.lastSeen = Date.now();

      // 已经有新东西就直接回，不用挂。
      // 除了房间消息，还要看有没有发给我的 / 我发的私聊，以及来串门的宠物。
      const fresh = this.data.messages.filter((m) => m.id >= since);
      const freshDm = this.data.dms.filter((m) => m.id >= since && (m.from === s.user || m.to === s.user));
      const freshVisit = this.visits.filter((v) => v.id > visitSince && v.to === s.user);
      if (fresh.length || freshDm.length || freshVisit.length) {
        return reply(res, 200, this.pollPayload(s.user, since, visitSince));
      }

      // 没有就挂着，等有人说话再回
      const w = { since, visitSince, res, timer: null, user: s.user, social: this.socialVer };
      w.timer = setTimeout(() => {
        this.waiters.delete(w);
        reply(w.res, 200, this.pollPayload(w.user, w.since, w.visitSince));
      }, POLL_MS);
      this.waiters.add(w);
      req.on('close', () => {
        this.waiters.delete(w);
        clearTimeout(w.timer);
      });
      return;
    }

    /* ---------- 好友 ---------- */
    // 当前好友名单和待处理的申请
    if (p === '/friends') {
      const token = url.searchParams.get('token') || '';
      const s = this.sessions.get(token);
      if (!s) return reply(res, 401, { error: '掉线了，重新登录一下' });
      s.lastSeen = Date.now();
      return reply(res, 200, this.friendState(s.user));
    }

    /* 查一个人的公钥：自动补加好友之前，先确认「这间房里的这个名字」
       真的是我好友本里那个人，不是别人拿同名顶替的。
       公钥本来就是公开的，谁都能给；这里只是核对，不泄露别的东西。 */
    if (p === '/pub') {
      const token = url.searchParams.get('token') || '';
      const s = this.sessions.get(token);
      if (!s) return reply(res, 401, { error: '掉线了，重新登录一下' });
      s.lastSeen = Date.now();
      const name = String(url.searchParams.get('name') || '').trim().slice(0, 20);
      if (!name) return reply(res, 400, { error: '要查谁？' });
      return reply(res, 200, { name, pub: this.pubOf(name) || '' });
    }

    // 加好友：对方在线就直接成为好友；不在线就先留一条申请，等他上来再说
    if (p === '/friend/add') {
      const body = await readBody(req);
      const s = this.sessions.get(String(body.token || ''));
      if (!s) return reply(res, 401, { error: '掉线了，重新登录一下' });
      s.lastSeen = Date.now();
      const target = String(body.name || '').trim().slice(0, 20);
      if (!target) return reply(res, 400, { error: '要加谁？' });
      if (target === s.user) return reply(res, 400, { error: '不能加自己' });
      if (!this.userExists(target)) return reply(res, 404, { error: '没有这个人' });
      if (this.isFriend(s.user, target)) return reply(res, 200, { ok: true, already: true, ...this.friendState(s.user) });
      // 对方亲手删过我，就别再自动凑上去。他要重新加，自己会点 ——
      // 那时候走的是他那边的请求，不受这条限制。
      if (this.wasRemovedBy(s.user, target)) {
        return reply(res, 403, { error: `${target} 把你从好友里删掉了，得他自己重新加你` });
      }
      // 是我自己删过他、现在又主动加回来 —— 那就是后悔了，把标记清掉
      this.amAddingBack(s.user, target);

      const online = this.users().some((u) => u.name === target);
      if (online) {
        // 对方正好在，直接交朋友，不用等
        this.makeFriends(s.user, target);
        this.push(target, `和 ${s.user} 成了好友`, 'system');
      } else {
        if (!Array.isArray(own(this.data.requests, target))) setOwn(this.data.requests, target, []);
        const list = this.data.requests[target];
        if (!list.some((r) => r && r.name === s.user)) {
          list.push({ name: s.user, at: Date.now() });
          this.save();
        }
      }
      this.socialVer++;
      this.flush();
      return reply(res, 200, { ok: true, online, ...this.friendState(s.user) });
    }

    // 同意某个人的申请
    if (p === '/friend/accept') {
      const body = await readBody(req);
      const s = this.sessions.get(String(body.token || ''));
      if (!s) return reply(res, 401, { error: '掉线了，重新登录一下' });
      s.lastSeen = Date.now();
      const from = String(body.name || '').trim().slice(0, 20);
      const list = own(this.data.requests, s.user);
      if (!Array.isArray(list) || !list.some((r) => r && r.name === from)) {
        return reply(res, 404, { error: '这条申请已经没了' });
      }
      this.makeFriends(s.user, from);
      this.socialVer++;
      this.flush();
      return reply(res, 200, { ok: true, ...this.friendState(s.user) });
    }

    // 拒绝申请 / 删掉好友，两个都用这个
    if (p === '/friend/remove') {
      const body = await readBody(req);
      const s = this.sessions.get(String(body.token || ''));
      if (!s) return reply(res, 401, { error: '掉线了，重新登录一下' });
      s.lastSeen = Date.now();
      const who = String(body.name || '').trim().slice(0, 20);
      this.dropRequest(s.user, who);     // 可能是在拒绝一条申请
      // 真的删掉一个好友，才记「我删过他」。只是拒绝申请不算 ——
      // 人家还没加进来呢，没必要挡着以后。
      const wasFriend = this.isFriend(s.user, who);
      this.breakFriends(s.user, who);    // 也可能是在删好友
      if (wasFriend) this.markRemoved(s.user, who);
      this.socialVer++;
      this.flush();
      return reply(res, 200, { ok: true, ...this.friendState(s.user) });
    }

    /* ---------- 串门 ----------
       三种用法，方向全都是「我家的宠物动」，没有「把别人家的拽过来」：
         kind = 'send'  ：我把宠物送到 to 那里（我点的）
         kind = 'wander'：它自己溜过去的（不是主人点的，但也是我家的宠物）
         kind = 'recall'：我要把它叫回来，请 to 把屏幕上那只撤掉
         kind = 'bounce'：to 那边没收下，把它原路退回来
         kind = 'poke'  ：我在 to 家对他家那只做了点什么（喂了 / 喝了 / 打了），
                          只是捎句话，不改人家存档里的数值
       以前还有个 call（叫 to 把他家的宠物送过来），去掉了 ——
       那等于让别人隔着一台电脑指挥别人家的宠物。
       pet 只在 send / wander 的时候需要。必须是好友，不然谁都能往别人屏幕上塞东西。 */
    if (p === '/visit') {
      const body = await readBody(req);
      const s = this.sessions.get(String(body.token || ''));
      if (!s) return reply(res, 401, { error: '掉线了，重新登录一下' });
      s.lastSeen = Date.now();
      const to = String(body.to || '').trim().slice(0, 20);
      const kind = String(body.kind || 'send');
      if (!to) return reply(res, 400, { error: '要送给谁？' });
      if (to === s.user) return reply(res, 400, { error: '自己家就不用串了' });
      if (kind === 'call') return reply(res, 400, { error: '这个功能取消了：宠物只能自己过去' });
      if (kind !== 'send' && kind !== 'wander' && kind !== 'recall' && kind !== 'bounce' && kind !== 'poke') {
        return reply(res, 400, { error: '不认识这个动作' });
      }
      if (!this.isFriend(s.user, to)) return reply(res, 403, { error: '你们还不是好友' });
      const online = this.users().some((u) => u.name === to);
      if (!online) return reply(res, 409, { error: '他不在线，等他来了再串门吧' });

      let pet = null;
      if (kind === 'send' || kind === 'wander') {
        pet = cleanVisitPet(body.pet);
        if (!pet) return reply(res, 400, { error: '这只宠物没认出来' });
      } else if (kind === 'poke') {
        pet = cleanPoke(body.pet);
        if (!pet) return reply(res, 400, { error: '没说是做了什么' });
      }
      this.addVisit(s.user, to, kind, pet);
      return reply(res, 200, { ok: true, online });
    }

    /* 下新版本安装包。安装包一百多兆，不能整个读进内存再发，
       所以用流一段一段往外送，发的时候顺便报个进度（Content-Length 客户端自己会算）。
       文件名严格按「Pak Buddy-安装包-x.y.z.exe」来认，别的名字一律不给。 */
    if (p === '/update') {
      const up = this.findUpdate();
      if (!up) return reply(res, 404, { error: '这间房没有新版本' });
      const file = path.join(this.updateDir, up.name);
      let st;
      try { st = fs.statSync(file); } catch { return reply(res, 404, { error: '安装包没了' }); }
      res.writeHead(200, {
        'Content-Type': 'application/vnd.microsoft.portable-executable',
        'Content-Length': st.size,
        'X-Pak-Version': up.version,
        'Cache-Control': 'no-store',
      });
      const rs = fs.createReadStream(file);
      rs.on('error', () => { try { res.destroy(); } catch {} });
      rs.pipe(res);
      return;
    }

    // 取一张聊天图片。文件名只允许 16 进制 + 扩展名，别的路径一律不认。
    if (p.startsWith('/img/')) {
      const name = p.slice(5);
      if (!/^[0-9a-f]{16}\.(png|jpg|webp)$/.test(name)) return reply(res, 404, { error: '没有这张图' });
      let buf;
      try { buf = fs.readFileSync(path.join(this.imgDir, name)); }
      catch { return reply(res, 404, { error: '图片没了' }); }
      const ext = name.split('.').pop();
      res.writeHead(200, {
        'Content-Type': IMG_MIME[ext] || 'application/octet-stream',
        'Content-Length': buf.length,
        'Cache-Control': 'max-age=86400',
      });
      return res.end(buf);
    }

    // 清空聊天记录。房主能清，成员不行（免得随便谁都能把大家的记录抹了）
    if (p === '/clear') {
      const body = await readBody(req);
      const s = this.sessions.get(String(body.token || ''));
      if (!s) return reply(res, 401, { error: '掉线了，重新登录一下' });
      if (!s.host) return reply(res, 403, { error: '只有房主能清空聊天记录' });
      s.lastSeen = Date.now();
      this.clearMessages();
      return reply(res, 200, { ok: true });
    }

    if (p === '/history') {
      const token = url.searchParams.get('token') || '';
      const s = this.sessions.get(token);
      if (!s) return reply(res, 401, { error: '掉线了，重新登录一下' });
      s.lastSeen = Date.now();
      return reply(res, 200, {
        messages: this.data.messages.slice(-100),
        // 私聊历史只给我看和我有关的那部分
        dms: this.data.dms
          .filter((m) => m.from === s.user || m.to === s.user)
          .slice(-200),
        users: this.users(),
        cursor: this.data.nextId,
        visitCursor: this.visitSeq,
        ...this.friendState(s.user),
      });
    }

    // 导出完整存档（只有房主能导）。给的是全部记录，不是界面上那 500 条。
    if (p === '/archive') {
      const token = url.searchParams.get('token') || '';
      const s = this.sessions.get(token);
      if (!s) return reply(res, 401, { error: '掉线了，重新登录一下' });
      if (!s.host) return reply(res, 403, { error: '只有房主能导出聊天记录' });
      s.lastSeen = Date.now();
      return reply(res, 200, { room: this.name, messages: this.data.archive });
    }

    if (p === '/leave') {
      const body = await readBody(req).catch(() => ({}));
      const s = this.sessions.get(String(body.token || ''));
      if (s) {
        this.sessions.delete(body.token);
        this.push(s.user, '走了', 'system');
      }
      return reply(res, 200, { ok: true });
    }

    reply(res, 404, { error: '没有这个接口' });
  }

  /* ---------- 开关 ---------- */
  start() {
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost');
        this.handle(req, res, url).catch((err) => {
          try { reply(res, 500, { error: String(err && err.message || err) }); } catch {}
        });
      });

      this.server.on('error', (err) => {
        reject(err.code === 'EADDRINUSE'
          ? new Error(`端口 ${this.port} 被别的程序占用了`)
          : err);
      });

      this.server.listen(this.port, '0.0.0.0', () => {
        this.startBroadcast();
        this.startQuery();
        resolve({ port: this.port, name: this.name });
      });
    });
  }

  /* 每隔 2 秒朝局域网喊一嗓子「我这儿有个聊天室」，
     别人开着客户端就能自动看到，不用手输 IP。
     每张网卡各喊一遍：只发 255.255.255.255 的话，Windows 只从默认路由那张
     网卡发出去，插着网线又连着 Wi-Fi 的时候，另一边的人就听不见。 */
  startBroadcast() {
    try {
      this.udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.udp.bind(() => {
        try { this.udp.setBroadcast(true); } catch {}
      });
      this.udp.on('error', () => {});
      const shout = () => {
        if (!this.udp) return;
        const payload = Buffer.from(JSON.stringify({
          tag: TAG, name: this.name, port: this.port, users: this.users().length,
        }), 'utf8');
        const targets = new Set(['255.255.255.255']);
        for (const it of lanInterfaces()) targets.add(it.broadcast);
        for (const addr of targets) {
          try { this.udp.send(payload, 0, payload.length, DISCOVER_PORT, addr); } catch {}
        }
      };
      shout();
      this.broadcastTimer = setInterval(shout, 2000);
    } catch {}
  }

  /* 应一声「我这儿有房间」。
     搜索的人会朝一整个网段发 UDP 问话（广播过不了路由器，单播能过），
     收到问话就原路回一条，对方就知道该来连了。
     回的是「我」的地址，不是问话里的地址 —— 对方可能用了多播或广播，
     它自己也不知道我们这台机器在哪。 */
  startQuery() {
    try {
      this.querySock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.querySock.on('error', () => {});
      this.querySock.on('message', (buf, rinfo) => {
        let d = null;
        try { d = JSON.parse(buf.toString('utf8')); } catch { return; }
        // 只认自家标记，别跟别人的服务搭话
        if (!d || d.tag !== TAG || d.type !== 'who') return;
        const out = Buffer.from(JSON.stringify({
          tag: TAG, type: 'here', name: this.name, port: this.port, users: this.users().length,
        }), 'utf8');
        try { this.querySock.send(out, 0, out.length, rinfo.port, rinfo.address); } catch {}
      });
      this.querySock.bind(QUERY_PORT, () => {
        try { this.querySock.setBroadcast(true); } catch {}
        // 顺便加入多播组：路由器肯转发的话，别人一句多播就能问到我们
        try { this.querySock.addMembership(MCAST_GROUP); } catch {}
      });
    } catch {}
  }

  stop() {
    clearInterval(this.broadcastTimer);
    this.broadcastTimer = null;
    if (this.udp) { try { this.udp.close(); } catch {} this.udp = null; }
    if (this.querySock) { try { this.querySock.close(); } catch {} this.querySock = null; }
    for (const w of this.waiters) { clearTimeout(w.timer); try { w.res.end(); } catch {} }
    this.waiters.clear();
    this.sessions.clear();
    this.visits = [];        // 房间散了，还在门口等着的宠物也就回去了
    if (this.server) {
      const s = this.server;
      this.server = null;
      try { s.close(); } catch {}
    }
  }
}

/* ============================================================
   客户端：想进房间的人跑这个
   ============================================================ */
class RoomClient {
  constructor(baseUrl) {
    this.base = String(baseUrl || '').trim().replace(/\/+$/, '');
    this.token = '';
    this.user = '';
    this.avatar = '';
    this.cursor = 0;
    this.visitCursor = 0;
  }

  async call(pathname, { method = 'GET', body, timeout = 8000 } = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(this.base + pathname, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || ('服务返回 ' + res.status));
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  hello() { return this.call('/hello', { timeout: 3000 }); }

  /* pub 是本机的公钥：跟着账号一起报上去，加了好友以后对方串门时
     就用它验签名。只是公钥，私钥永远不出这台电脑。 */
  async auth(pathname, name, pass, avatar, pub) {
    const d = await this.call(pathname, { method: 'POST', body: { name, pass, avatar, pub: pub || '' } });
    this.token = d.token;
    this.user = d.user;
    this.avatar = d.avatar || '';
    this.cursor = d.cursor || 0;
    // 刚登录时把串门进度对齐到「现在」，之前排队的旧串门不再领
    this.visitCursor = d.visitCursor || 0;
    return d;
  }
  register(name, pass, avatar, pub) { return this.auth('/register', name, pass, avatar, pub); }
  login(name, pass, avatar, pub) { return this.auth('/login', name, pass, avatar, pub); }
  hostAuth(name, avatar, pub) { return this.auth('/host', name, '', avatar, pub); }

  /* 发消息。text 是文字，img 是 data:image/... 的图片，to 是私聊对象。
     图片可能有好几百 KB，传起来比文字慢，所以超时给宽一点。 */
  send(text, { to, img, sticker } = {}) {
    return this.call('/send', {
      method: 'POST',
      body: { token: this.token, text, to: to || '', img: img || '', sticker: !!sticker },
      timeout: img ? 30000 : 8000,
    });
  }

  /* 串门：kind = 'send' 主人送过去，'wander' 它自己溜过去，'recall' 叫回来。
     pet 只在 send / wander 的时候要，是「宠物名片」不是整份存档。 */
  visit(to, kind, pet) {
    return this.call('/visit', {
      method: 'POST',
      body: { token: this.token, to, kind, pet: pet || null },
    });
  }

  // 好友名单和待处理的申请
  friends() {
    return this.call(`/friends?token=${encodeURIComponent(this.token)}`);
  }
  // 这间房里的某个人是谁：拿名字换公钥，用来核对是不是我认识的那个
  pubOf(name) {
    return this.call(`/pub?token=${encodeURIComponent(this.token)}&name=${encodeURIComponent(name)}`);
  }
  addFriend(name) {
    return this.call('/friend/add', { method: 'POST', body: { token: this.token, name } });
  }
  acceptFriend(name) {
    return this.call('/friend/accept', { method: 'POST', body: { token: this.token, name } });
  }
  removeFriend(name) {
    return this.call('/friend/remove', { method: 'POST', body: { token: this.token, name } });
  }

  // 聊天图片的完整地址。消息里只存文件名，要显示的时候拼出来。
  imgUrl(name) {
    return `${this.base}/img/${encodeURIComponent(name)}`;
  }

  /* 把这间房的新版本安装包下到 dest。
     用流写盘：一百多兆的东西不能先攒在内存里。
     onProgress 会不停收到「已经下了多少字节」。
     下完核对一下大小对不对，对不上就当失败 —— 半截的安装包双击是打不开的。 */
  async downloadUpdate(dest, onProgress) {
    const ctrl = new AbortController();
    // 下载可能要好几分钟，超时给足，但也不能永远挂着
    const timer = setTimeout(() => ctrl.abort(), 30 * 60000);
    let ws = null;
    try {
      const res = await fetch(this.base + '/update', { signal: ctrl.signal });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || ('服务返回 ' + res.status));
      }
      const total = Number(res.headers.get('content-length')) || 0;
      const ver = res.headers.get('x-pak-version') || '';
      if (!res.body) throw new Error('对方没把文件发过来');

      ws = fs.createWriteStream(dest);
      let got = 0;
      // res.body 是 Web 流，Node 这边用 getReader 一段一段读
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        got += value.length;
        if (!ws.write(Buffer.from(value))) {
          await new Promise((r) => ws.once('drain', r));
        }
        if (onProgress) onProgress(got, total);
      }
      await new Promise((r, j) => ws.end((err) => (err ? j(err) : r())));
      ws = null;

      if (!got) throw new Error('下到的文件是空的');
      if (total && got !== total) throw new Error('没下完整，重来一次吧');
      return { ok: true, bytes: got, version: ver };
    } catch (err) {
      if (ws) { try { ws.destroy(); } catch {} }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  history() {
    return this.call(`/history?token=${encodeURIComponent(this.token)}`);
  }

  // 清空聊天记录（只有房主能清）
  clear() {
    return this.call('/clear', { method: 'POST', body: { token: this.token } });
  }

  // 导出完整存档（只有房主能导）
  archive() {
    return this.call(`/archive?token=${encodeURIComponent(this.token)}`);
  }

  // 长轮询：服务器有新消息才回，最多挂 25 秒。
  // 拿到结果后要把「进度」往前推，不然下一轮又会从老位置问起。
  async poll() {
    const d = await this.call(
      `/poll?token=${encodeURIComponent(this.token)}&since=${this.cursor}&visitSince=${this.visitCursor || 0}`,
      { timeout: POLL_MS + 8000 }
    );
    if (d && d.cursor) this.cursor = d.cursor;
    if (d && d.visitCursor) this.visitCursor = d.visitCursor;
    return d;
  }

  leave() {
    if (!this.token) return Promise.resolve();
    const t = this.token;
    this.token = '';
    return this.call('/leave', { method: 'POST', body: { token: t }, timeout: 2000 }).catch(() => {});
  }
}

/* ============================================================
   用过的头像
   ============================================================
   自己传的图存一份在本机，下次进房间直接点一下就能用，
   不用每次都重新找图、重新裁。只记自己传的图（data:image/ 开头）。 */
const MAX_AVATAR_HISTORY = 8;

function loadAvatars(file) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    const list = Array.isArray(d) ? d : (d && Array.isArray(d.list) ? d.list : []);
    return list.filter((x) => typeof x === 'string' && x.startsWith('data:image/'));
  } catch { return []; }
}

function saveAvatars(file, list) {
  try {
    fs.writeFileSync(file, JSON.stringify(list.slice(0, MAX_AVATAR_HISTORY)));
  } catch {}
}

// 记下一个用过的头像：新的放最前面；再传一次同一个，就挪到最前面
function rememberAvatar(file, a) {
  const v = String(a || '');
  if (!v.startsWith('data:image/')) return loadAvatars(file);
  const list = loadAvatars(file).filter((x) => x !== v);
  list.unshift(v);
  saveAvatars(file, list);
  return list.slice(0, MAX_AVATAR_HISTORY);
}

function forgetAvatar(file, a) {
  const list = loadAvatars(file).filter((x) => x !== String(a || ''));
  saveAvatars(file, list);
  return list;
}

/* ============================================================
   自动搜索：两条路一起走
   ------------------------------------------------------------
   1) 听广播：房主每隔 2 秒喊一嗓子，同一个网里的人能听见。
      好处是快；坏处是「听」属于接收别人发来的数据，
      有些电脑的防火墙会直接把这类包拦掉，结果就是永远搜不到。
   2) 主动敲门：拿着自己的网段，挨个地址问一句「你开房间了吗」。
      走的是普通的 TCP 连接，跟浏览器上网是一类流量，很少被拦。
      网段大也只扫 254 个地址，一秒多就扫完，不打扰人。
   两条路找到的房间会合到一起，谁先找到算谁的。
   ============================================================ */
function addFound(found, host, port, name, users) {
  if (!host || !port) return;
  const key = host + ':' + port;
  const old = found.get(key);
  if (old) {
    // 同一间房两条路都找到了，取信息更全的那份
    if (!old.name && name) old.name = name;
    if (users != null) old.users = users;
    return;
  }
  found.set(key, {
    name: String(name || 'Pak 聊天室'),
    host,
    port: Number(port),
    users: Number(users) || 0,
    url: `http://${host}:${port}`,
  });
}

/* ============================================================
   跨网段问话：朝一整片地址发 UDP「有人开房吗」
   ------------------------------------------------------------
   为什么广播不行：广播包的 TTL 是 1，路由器按规矩不转发（RFC 2644），
   所以房主喊的「我这儿有房间」永远出不了自己那一段。

   为什么这个行：UDP **单播**是普通数据包，跟 ping、跟网页请求一样，
   路由器照常转发。所以搜索的人朝 172.16.40.128 发一句问话，
   这句话真能到 SUMI 那儿；SUMI 收到就回一条「我在这儿」，
   回的也是单播，一样能穿回来。

   代价是要发很多包（一整段 /24 是 254 个，一整个 172.16/16 是 6.5 万）。
   UDP 不用握手，6.5 万个包几秒就发完，但为了不把网络打爆、
   也不让防火墙觉得在攻击，这里按批节流，每批之间歇一下。

   只问「同一片大网段」（前两段相同，比如 172.16）：
   问整个互联网既不现实也不礼貌。你在 172.16.x，就问 172.16.*.*。
   ============================================================ */

/* 你这个网卡所在的那片大网段（前两段），比如 172.16.51.94 → ['172.16']
   常见家用网 192.168.x.x 就是 '192.168'，问 254 个地址就够，很快。
   返回的每一项后面会拼上 .a.b 去发。 */
function bigNetsOf(interfaces) {
  const out = [];
  for (const it of interfaces) {
    const a = String(it.address || '').split('.').map(Number);
    if (a.length !== 4 || a.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) continue;
    if (a[0] === 127) continue;
    // 169.254 是没连上网时的自分配地址，问它没意义
    if (a[0] === 169 && a[1] === 254) continue;
    const p = `${a[0]}.${a[1]}`;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

// 只认 x.y 这种两段前缀。传错了（比如 x.y.z）就丢掉，
// 不然拼出来的地址根本不合法，发一个错一个。
function cleanBigNets(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const m = /^(\d{1,3})\.(\d{1,3})$/.exec(String(raw || '').trim());
    if (!m) continue;
    const a = Number(m[1]), b = Number(m[2]);
    if (a < 1 || a > 255 || b < 0 || b > 255) continue;
    if (a === 127) continue;
    const p = `${a}.${b}`;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

/* 把这个大网段里所有 /24 按「离自己多远」排好序。
   自己 172.16.51.x、同事 172.16.40.x —— 中间只差 11 段，
   先问 51、50、52、49、53… 一路往外走，问到第 11 段就碰上他了。
   要是一上来就从头往后按 1、2、3 顺序问，得问 40 段才轮到他。
   同距离的按「小的先问」，保证顺序稳定、可测试。 */
function netsByDistance(bigNet, ownC) {
  const own = Array.isArray(ownC) && ownC.length ? ownC : [1];
  const list = [];
  for (let c = 1; c <= 254; c++) {
    let d = Infinity;
    for (const o of own) d = Math.min(d, Math.abs(c - o));
    list.push({ c, d });
  }
  list.sort((a, b) => (a.d - b.d) || (a.c - b.c));
  return list.map((it) => `${bigNet}.${it.c}`);
}

/* 网管给人分配网段时很少从 1 开始按顺序发，常见的是 10、20、30…整十，
   或者从 100 往上。公司里尤其常见「51 段办公、40 段研发」这种。
   所以除了按距离排，再插一队「常见网段」提前问 —— 命中率高得多。 */
const COMMON_C = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 120, 130,
  140, 150, 160, 170, 180, 190, 200, 210, 220, 230, 240, 250, 2, 3, 4, 5, 6, 7, 8, 9];

/* 一轮最多问多少个 /24。
   254 段全问 = 6.5 万个 UDP 包，在企业网里跟端口扫描没区别 ——
   安全设备会告警，严重的直接把这台电脑封掉。
   所以只问一个有限的窗口：32 段 × 254 = 8128 个包，半秒发完。
   32 段够覆盖「自己这段 + 所有常见网段 + 附近十几段」，
   真实办公网（51 段办公、40 段研发这种）基本都在里面。 */
const MAX_QUERY_NETS = 32;

/* 问话顺序：自己那几段 → 附近的和常见的交替问。
   只取前 MAX_QUERY_NETS 段，不重复。

   为什么交替而不是「常见网段全排前面」：常见网段有 34 个，
   窗口只有 32 格，一顺排就占满了，隔壁段（51 的邻居 52、49、53…）
   一个都轮不到。可办公网里网段往往是连着分的 —— 51 段办公、
   52 段研发、50 段测试，紧挨着的才最可能有人。
   交替排，两边都排得进窗口。 */
function queryOrder(bigNet, ownC, maxNets) {
  const cap = maxNets > 0 ? maxNets : MAX_QUERY_NETS;
  const seen = new Set();
  const out = [];
  const push = (c) => {
    if (c < 1 || c > 254 || seen.has(c) || out.length >= cap) return;
    seen.add(c);
    out.push(`${bigNet}.${c}`);
  };
  // 先自己那几段 —— 同网段的房间最快找到
  for (const c of (Array.isArray(ownC) ? ownC : [])) push(c);

  const near = netsByDistance(bigNet, ownC).map((p) => Number(p.split('.')[2]));
  for (let i = 0; out.length < cap && (i < near.length || i < COMMON_C.length); i++) {
    if (i < near.length) push(near[i]);        // 由近到远
    if (i < COMMON_C.length) push(COMMON_C[i]); // 常见网段
  }
  return out;
}

/* 朝一片大网段发问话，收集回音。
   nets:     ['172.16']          要问哪几片大网段
   ownC:     [51]                自己在这片网段里的第三段（决定从哪儿开始问）
   budgetMs: 截止时刻（Date.now() + 6000）；传纯毫秒数（6000）也认
   opts.stopAfterHit: 找到第一个之后还继续扫多少毫秒（默认 800）
   返回找到的房间（直接塞进 found 里，和别的搜索路径共用去重）。 */
function queryBigNets(found, nets, ownC, budgetMs, opts = {}) {
  const bigNets = cleanBigNets(nets);
  return new Promise((resolve) => {
    if (!bigNets.length) return resolve();
    let sock;
    try {
      sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    } catch {
      return resolve();
    }

    const packet = Buffer.from(JSON.stringify({ tag: TAG, type: 'who' }), 'utf8');
    let closed = false;
    let hits = 0;
    const done = () => {
      if (closed) return;
      closed = true;
      try { sock.close(); } catch {}
      resolve();
    };

    sock.on('message', (buf, rinfo) => {
      try {
        const d = JSON.parse(buf.toString('utf8'));
        if (d && d.tag === TAG && d.type === 'here' && d.port) {
          const before = found.size;
          addFound(found, rinfo.address, d.port, d.name, d.users);
          if (found.size > before) hits++;
        }
      } catch {}
    });
    /* 发送失败是家常便饭：地址不可达、防火墙回了 ICMP 不可达、网卡队列满…
       这些都不该让整轮搜索停掉 —— 几万个地址里错几个太正常了。
       所以这里只记下来，不提前收工；真正决定什么时候停的是 deadline。 */
    let errCount = 0;
    sock.on('error', () => { errCount++; });

    sock.bind(0, () => {
      try { sock.setBroadcast(true); } catch {}
      /* budgetMs 的两种写法都认：
           · 截止时刻（Date.now() + 6000）—— 和 scanExtraNets 一致
           · 还能花多久（6000）—— 老调用方和测试这么写
         判断依据：超过 1e12 的只可能是时间戳（2001 年以后），
         毫秒数不会有那么大。以前这里一律加 Date.now()，
         传时间戳时就加了两遍，截止时刻跑到几万年以后 —— 永远不到期。 */
      const n = Number(budgetMs) || 0;
      const deadline = n > 1e12 ? n : Date.now() + n;

      /* 先把多播问一句 —— 路由器肯转发多播的话，这一句就顶几万个单播。
         很多企业网默认不开，所以失败是正常的，失败了照样往下扫。
         注意 TTL 必须在发之前设：不设的话默认就是 1，多播包连第一台
         路由器都过不去，「问遍所有网段」这句话就等于白写。 */
      try { sock.setMulticastTTL(MCAST_TTL); } catch {}
      try { sock.send(packet, 0, packet.length, QUERY_PORT, MCAST_GROUP); } catch {}

      /* 把要问的 /24 排好队：先自己那段，再一段一段往外扩。
         每段 254 个地址，一段大概 20 毫秒发完。 */
      const queue = [];
      for (const bn of bigNets) {
        for (const prefix of queryOrder(bn, ownC)) queue.push(prefix);
      }
      let qi = 0;          // 现在问到第几段
      let ai = 1;          // 这一段里问到第几个地址

      /* 发完之后还要等回音飞回来 —— 回音要绕路由器，比发出去慢。
         所以发完给一个固定收尾窗口就收工，不是干等到 deadline。 */
      /* 找到之后还听多久：同一片网里可能不止一间房，多听一会儿能一起带回来。
         但用户盯着「搜索中」转圈呢，等太久不值得 —— 0.8 秒够了。 */
      const STOP_AFTER_HIT = opts.stopAfterHit != null ? opts.stopAfterHit : 800;
      let hitAt = 0;
      let sendDone = false;
      const finishSend = () => {
        if (sendDone || closed) return;
        sendDone = true;
        /* 收尾窗口：回音要绕路由器飞回来，比发出去慢。
           已经找到房间了就不用等那么久 —— 用户要的是结果，不是完美。 */
        const settle = hits ? 250 : 1200;
        const wait = Math.max(0, Math.min(settle, deadline - Date.now()));
        setTimeout(done, wait);
      };

      const step = () => {
        if (closed) return;
        /* 已经找到一个房间了：再扫一小会儿就收工。
           为什么不一找到就停 —— 同一片网里可能不止一间房，
           多听一会儿能一起带回来。但也不能一直扫，用户等着呢。 */
        if (hits && !hitAt) hitAt = Date.now();
        if (hits && Date.now() - hitAt > STOP_AFTER_HIT) return finishSend();

        // 一批 400 个包。太少会被 Windows 的定时器精度拖慢（1ms 实际 15ms），
        // 太多会把网卡队列塞爆 —— 实测 400 上下既快又不丢。
        const BATCH = 400;
        for (let n = 0; n < BATCH; n++) {
          if (qi >= queue.length) return finishSend();     // 全问完了
          const ip = `${queue[qi]}.${ai}`;
          try { sock.send(packet, 0, packet.length, QUERY_PORT, ip); } catch {}
          ai++;
          if (ai > 254) { ai = 1; qi++; }
        }
        if (Date.now() > deadline) return finishSend();    // 到点了，剩下的不问了
        setTimeout(step, 1);       // 让出一下，别把事件循环卡死
      };

      step();
    });
  });
}

/* 记住的地址：手动连过一次的房间，下次搜索自动去敲门。
   为什么需要这个：广播出不了路由器，扫网段也只扫自己这一段。
   隔壁网段的房间（比如你 51 网段、对方 40 网段）两条路都够不着，
   但只要手动连过一次，把地址记下来，以后就能自动搜到。 */
function parseRemembered(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const s = String(raw || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    const m = /^([^\s:/]+)(?::(\d+))?$/.exec(s);
    if (!m) continue;
    const port = Number(m[2]) || DEFAULT_PORT;
    if (!m[1] || !port) continue;
    out.push({ host: m[1], port });
  }
  return out;
}

/* ---------- 隔壁网段 ----------
   广播出不了路由器，扫网段又只扫自己这一段，所以隔壁网段
   （你 51 段、同事 40 段）的房间两条路都够不着。

   这里把「该顺带扫一扫的网段」凑出来，来源有三处：
   1) 上次手动连过的地址 —— 已经知道那边有人
   2) 以前连进过我房间的人的地址 —— 房主这边能看见
   3) 用户在设置里自己填的 —— 兜底

   只取 /24，也就是 x.y.z.0 那一段。同网段的不重复扫（本来就扫）。
   最多扫 3 个隔壁网段：每个 254 个地址，多扫一个就多等一秒多。 */
const MAX_EXTRA_NETS = 3;

function subnetOf(ip) {
  // IPv4 映射的 IPv6 写法（::ffff:172.16.40.5）先剥掉前缀
  const a = String(ip || '').replace(/^::ffff:/i, '').split('.');
  if (a.length !== 4) return '';
  const n = a.map(Number);
  if (n.some((x) => !Number.isInteger(x) || x < 0 || x > 255)) return '';
  if (n[0] === 127) return '';
  return `${n[0]}.${n[1]}.${n[2]}.`;
}

function extraSubnets({ own = [], knownHosts = [], peers = [], manual = [] } = {}) {
  const mine = new Set(own.map(subnetOf).filter(Boolean));
  const out = [];
  const add = (ip) => {
    const s = subnetOf(ip);
    if (!s || mine.has(s) || out.includes(s)) return;
    out.push(s);
  };
  // 手动填的排最前：用户明确说了要连那边
  for (const ip of manual) add(ip);
  for (const ip of knownHosts) add(ip);
  for (const ip of peers) add(ip);
  return out.slice(0, MAX_EXTRA_NETS);
}

/* 扫这些网段。和 scanSubnet 一样走 TCP 敲门，只是地址从好几个网段来。
   并发开大一点（96）：多扫一段也就多一两秒，不至于让人干等。 */
async function scanExtraNets(found, nets, ports, deadline) {
  if (!nets.length) return;
  const queue = [];
  for (const prefix of nets) {
    for (let i = 1; i <= 254; i++) {
      for (const port of ports) queue.push([prefix + i, port]);
    }
  }
  const LIMIT = 96;
  const worker = async () => {
    while (queue.length) {
      if (deadline && Date.now() > deadline) return;
      const [ip, port] = queue.shift();
      await knock(found, ip, port);
    }
  };
  await Promise.all(Array.from({ length: Math.min(LIMIT, queue.length) }, worker));
}

function listenForShouts(found, sock) {
  sock.on('message', (buf, rinfo) => {
    try {
      const d = JSON.parse(buf.toString('utf8'));
      if (d && d.tag === TAG && d.port) {
        addFound(found, rinfo.address, d.port, d.name, d.users);
      }
    } catch {}
  });
}

/* 把网段里的地址列出来。常见的 /24 就是 1~254 这 254 个。
   碰到 /16 这种大网段，只扫自己前后 127 个，免得扫一整天。 */
function hostsInSubnet(address, netmask) {
  const a = String(address).split('.').map(Number);
  const m = String(netmask).split('.').map(Number);
  if (a.length !== 4 || m.length !== 4 || a.some(isNaN) || m.some(isNaN)) return [];
  const base = a.map((x, i) => x & m[i]);
  // 前缀长度就是掩码里 1 的个数，/24 就是 24
  const prefix = m.reduce((n, x) => n + ((x >>> 0).toString(2).split('1').length - 1), 0);

  const out = [];
  if (prefix < 24) {
    // 网段太大（比如 /16），就只看自己所在的这一小段 x.y.z.0/24
    for (let i = 1; i <= 254; i++) {
      if (i !== a[3]) out.push(`${a[0]}.${a[1]}.${a[2]}.${i}`);
    }
    return out;
  }

  // 把地址换算成一个整数，从网段开头走到结尾，跳掉网络地址和广播地址
  const toInt = (p) => ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
  const start = toInt(base);
  const end = start + Math.pow(2, 32 - prefix) - 1;
  for (let n = start + 1; n < end && out.length < 254; n++) {
    out.push([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'));
  }
  return out;
}

// 敲一个地址的门：能连上、而且对面确实是个 Pak 聊天室，才算数
async function knock(found, ip, port) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 700);
  try {
    const res = await fetch(`http://${ip}:${port}/hello`, { signal: ctrl.signal });
    const d = await res.json().catch(() => null);
    if (d && d.tag === TAG) {
      addFound(found, ip, port, d.name, Array.isArray(d.users) ? d.users.length : 0);
    }
  } catch {
    // 没人开门，正常
  } finally {
    clearTimeout(timer);
  }
}

async function scanSubnet(found, ports, deadline) {
  // 要敲的地址排成一队，再由固定数量的「工人」一个一个拿走。
  // 注意不能先 knock() 再把结果丢进数组分批等 —— 那样调用 knock 的瞬间
  // 254 个连接就全开出去了，防火墙/安全软件看着就像在扫端口，容易被掐。
  const queue = [];
  for (const it of lanInterfaces()) {
    for (const ip of hostsInSubnet(it.address, it.netmask)) {
      for (const port of ports) queue.push([ip, port]);
    }
  }
  // 同时最多 64 个。254 个地址 4 批就扫完，每批最多等 0.7 秒，总共不到 3 秒。
  // 再少就会超出 5 秒的预算，扫到一半收工，后半段网段等于没查。
  const LIMIT = 64;
  const worker = async () => {
    while (queue.length) {
      if (deadline && Date.now() > deadline) return;   // 到点了就不扫了，别让用户干等
      const [ip, port] = queue.shift();
      await knock(found, ip, port);
    }
  };
  await Promise.all(Array.from({ length: Math.min(LIMIT, queue.length) }, worker));
}

function discoverRooms(waitMs = 3200, opts = {}) {
  return new Promise((resolve) => {
    const found = new Map();
    let sock;
    try {
      sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    } catch {
      sock = null;
    }

    let done = false;
    let scanDone = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (sock) { try { sock.close(); } catch {} }
      resolve([...found.values()]);
    };

    if (sock) {
      listenForShouts(found, sock);
      sock.on('error', () => {});
      try {
        sock.bind(DISCOVER_PORT, () => {
          try { sock.setBroadcast(true); } catch {}
        });
      } catch {}
    }

    // 主动敲门（默认开）。搜房间本来就是用户自己点的，扫一下自己所在的网段没问题。
    // 广播听完（waitMs）还得等敲门扫完，不然刚扫到的结果就白丢了。
    // 端口除了默认的，也问一下上次用过的那个 —— 房主改过端口也找得到。
    const ports = [...new Set([DEFAULT_PORT, Number(opts.port) || 0].filter(Boolean))];
    // 敲门最多扫 5 秒，扫不完就算了，先把已经找到的给用户
    const deadline = Date.now() + 5000;
    const scan = opts.scan === false
      ? Promise.resolve()
      : scanSubnet(found, ports, deadline).catch(() => {});

    /* 记住的地址单独敲。它们可能在别的网段，扫网段扫不到，
       但走的是同一套「敲门」——普通 TCP 连接，跟扫本网段一样不会被拦。
       这些地址数量很少（一般就一两个），不用排队，直接并发敲完。 */
    const known = opts.remembered && opts.remembered.length
      ? Promise.all(opts.remembered.map((it) => knock(found, it.host, it.port))).catch(() => {})
      : Promise.resolve();

    /* 隔壁网段：光靠「记住的地址」不够 —— 第一次连的人不知道地址。
       这里顺带把同事那个网段也扫一遍，第一次点搜索就能看见。
       预算比本网段宽（8 秒），因为多扫一段本来就慢一点。 */
    const extra = Array.isArray(opts.extraNets) ? opts.extraNets.filter(Boolean) : [];
    const extraScan = extra.length
      ? scanExtraNets(found, extra, ports, Date.now() + 8000).catch(() => {})
      : Promise.resolve();

    /* 跨网段问话：朝自己所在那片大网段（172.16.*.*）整个问一遍。
       这是唯一一条「第一次用、什么都不用填」就能跨网段找到房间的路 ——
       广播过不了路由器，扫 /24 又只扫自己这一段。
       opts.wide === false 可以关掉（测试用，或者用户嫌慢）。 */
    const ifaces = lanInterfaces();
    const bigNets = opts.wide === false ? [] : bigNetsOf(ifaces);
    // 从自己所在的那一段开始往外问：同网的先问到，跨网段的近处也先问到
    const ownC = ifaces
      .map((it) => Number(String(it.address || '').split('.')[2]))
      .filter((n) => Number.isInteger(n) && n > 0 && n < 255);
    const wide = bigNets.length
      ? queryBigNets(found, bigNets, ownC, Date.now() + 6000).catch(() => {})
      : Promise.resolve();

    setTimeout(() => {
      // 记住的地址一般几毫秒就回来了，跟扫网段一起等
      Promise.all([scan, known, extraScan, wide]).then(() => { scanDone = true; finish(); });
      // 万一扫得特别慢，别让用户一直等：再给 3 秒就收工
      // （隔壁网段多，给的时间比原来宽一点，不然扫一半就收了）
      setTimeout(() => { if (!scanDone) finish(); }, 3000);
    }, waitMs);
  });
}

module.exports = {
  RoomServer, RoomClient, discoverRooms, DISCOVER_PORT, DEFAULT_PORT, TAG,
  QUERY_PORT, MCAST_GROUP,
  lanInterfaces, hostsInSubnet, broadcastOf, parseRemembered,
  subnetOf, extraSubnets, scanExtraNets, bigNetsOf, cleanBigNets,
  netsByDistance, queryOrder, COMMON_C, MAX_QUERY_NETS, queryBigNets,
  loadAvatars, saveAvatars, rememberAvatar, forgetAvatar, MAX_AVATAR_HISTORY,
  decodeImage, sniffImage, MAX_IMAGE, cmpVer, UPDATE_FILE_RE,
};
