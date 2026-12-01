/* ============================================================
   串门专用：直接敲门，不用开聊天室
   ------------------------------------------------------------
   以前串门是借聊天室那条道的，所以两边必须在同一个房间里。
   现在每台开着桌宠的电脑自己开一扇「小门」：
     · 每 8 秒朝局域网喊一声「我是谁、我的门牌在哪个端口」（带签名）
     · 好友听见了，把门牌记进本机好友本
     · 想串门就直接敲好友那扇门，把宠物名片递进去

   怎么防止别人冒充好友往你屏幕上塞宠物：
     每台电脑有一对钥匙（identity.js），私钥只在自己电脑上。
     敲门时用私钥签个名，收的那边拿好友本里存的公钥验一下，
     验得过去才算数。光知道名字没用，得真有那把私钥。

   只有逻辑和本地网络，不碰 Electron，方便单独测。
   ============================================================ */

const http = require('http');
const dgram = require('dgram');
const os = require('os');
const identity = require('./identity');

const PET_TAG = 'pak-buddy-pet';
const DEFAULT_DOOR_PORT = 47820;
const DOOR_PORT_TRIES = 8;       // 端口被占了就往后试几个
const PRESENCE_PORT = 47802;     // 喊「我在这儿」用的广播端口
const SHOUT_MS = 8000;           // 多久喊一次
const MAX_BODY = 64 * 1024;      // 敲门带的是宠物名片，很小
const CLOCK_SKEW_MS = 2 * 60000; // 时间差超过 2 分钟的消息当过期
const FUTURE_MS = 30000;         // 也不收「未来」太远的
const NONCE_TTL_MS = 3 * 60000;  // 同一个签名不许重复用

/* 串门只有这几种动作，全都是「我家的宠物动」，没有「把别人家的拽过来」：
     send   —— 我点了「去串门」，我家宠物去好友家
     wander —— 它自己偷偷溜过去的，主人没点
     recall —— 主人点「叫回来」，把在别人家做客的自家宠物收回去
     bounce —— 对方不收（关掉了串门开关），把他家那只原路退回去
     poke   —— 好友在我家摸了 / 喂了 / 打了正在做客的那只，捎句话告诉我
   以前还有个 call（叫对方家的宠物过来），已经去掉了：
   那等于隔着一台电脑指挥别人家的宠物，主人根本没点过。
   老版本还会发 call，收的时候直接回一句「这个功能取消了」，不放进来。

   poke 是唯一一个「不带宠物、只带一句话」的动作。它的内容塞在 pet 这个字段里
   （{ act, name }），不是宠物名片 —— 这么做是为了签名格式一个字都不用改：
   visitMsg() 拼的字段和顺序是老版本就在用的，多一个字段老版本验签就过不去，
   会把「老版本送宠物过来」这条本来好好的路一起堵死。 */
const VISIT_KINDS = new Set(['send', 'wander', 'recall', 'bounce', 'poke']);

/* 好友家的宠物在你家做客时，你能对它做的三件事。
   只是个「演一下」的动作：不动人家存档里的数值，只在自己屏幕上放动画，
   再给对方捎一句话。所以这里只认这三个词，别的当没发。 */
const POKE_ACTS = new Set(['feed', 'water', 'beat']);

/* 做客待多久由「为什么去的」决定，收的那边和自家这边用同一个数，
   不然会出现「屏幕上已经走了、主人那边还以为在别人家」。
   手动送过去玩一会儿就回；自己溜出去的，就当它玩野了，多待一阵。 */
const SEND_STAY_MS = 5 * 60000;
const WANDER_STAY_MS = 12 * 60000;
function stayOf(kind) {
  return kind === 'wander' ? WANDER_STAY_MS : SEND_STAY_MS;
}

/* ---------- 消息内容 ----------
   签名签的是一段拼好的 JSON 数组，字段顺序固定。
   这样「改一个字」签名就对不上，也不会因为字段顺序不同算出两个结果。 */
function shoutMsg(m) {
  return JSON.stringify(['pet-shout', m.name, m.pub, Number(m.port), Number(m.at)]);
}

/* 签名里带上自己那扇门的端口（door）：对方要回「你家的宠物在这儿」、
   或者主人点「叫回来」的时候，能直接敲回来，不用等下一轮喊话。 */
function visitMsg(m) {
  return JSON.stringify([
    'pet-visit', m.from, m.to, m.kind, Number(m.at), m.nonce, Number(m.door) || 0, m.pet || null,
  ]);
}

function makeShout({ name, pub, port, at, priv }) {
  const m = { name: String(name || '').slice(0, 20), pub, port: Number(port), at: Number(at) };
  return { tag: PET_TAG, ...m, sig: identity.sign(priv, shoutMsg(m)) };
}

/* 验一条广播。friendKey 是「这个人该用哪把公钥」，由调用方去好友本里查；
   返回空字符串表示不认识这个人（那就当没听见）。 */
function checkShout(raw, { friendKey, now = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '格式不对' };
  const name = String(raw.name || '').slice(0, 20);
  const pub = String(raw.pub || '');
  const port = Number(raw.port);
  const at = Number(raw.at);
  if (!name || !identity.validPub(pub)) return { ok: false, error: '身份不对' };
  if (!(port > 0 && port < 65536)) return { ok: false, error: '端口不对' };
  if (!Number.isFinite(at) || Math.abs(now - at) > CLOCK_SKEW_MS) return { ok: false, error: '喊话过期了' };
  const key = friendKey ? friendKey(name, pub) : '';
  if (!key) return { ok: false, error: '不是好友' };
  if (!identity.verify(key, shoutMsg({ name, pub, port, at }), raw.sig)) {
    return { ok: false, error: '签名不对' };
  }
  return { ok: true, name, pub, port, at };
}

function makeVisit({ from, to, kind, pet, at, nonce, door: doorPort, pub, priv }) {
  const m = {
    from: String(from || '').slice(0, 20),
    to: String(to || '').slice(0, 20),
    kind,
    at: Number(at),
    nonce: String(nonce),
    door: Number(doorPort) || 0,
    pet: pet || null,
  };
  return { ...m, pub, sig: identity.sign(priv, visitMsg(m)) };
}

/* 验一条敲门。和广播一样，friendKey 由调用方查好友本。
   验过了才把宠物放进来 —— 名字可以重、可以改，公钥不会。 */
function checkVisit(raw, { friendKey, now = Date.now() } = {}) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '格式不对' };
  const from = String(raw.from || '').slice(0, 20);
  const to = String(raw.to || '').slice(0, 20);
  const kind = VISIT_KINDS.has(raw.kind) ? raw.kind : '';
  const pub = String(raw.pub || '');
  const at = Number(raw.at);
  const nonce = String(raw.nonce || '');
  if (!from || !kind) return { ok: false, error: '格式不对' };
  if (!identity.validPub(pub)) return { ok: false, error: '身份不对' };
  if (nonce.length < 8 || nonce.length > 64) return { ok: false, error: '格式不对' };
  if (!Number.isFinite(at) || now - at > CLOCK_SKEW_MS || at - now > FUTURE_MS) {
    return { ok: false, error: '这条消息过期了' };
  }
  const key = friendKey ? friendKey(from, pub) : '';
  if (!key) return { ok: false, error: '还不是好友' };
  const doorPort = Number(raw.door) || 0;
  if (!identity.verify(key, visitMsg({ from, to, kind, at, nonce, door: doorPort, pet: raw.pet || null }), raw.sig)) {
    return { ok: false, error: '签名不对' };
  }
  return { ok: true, from, to, kind, at, nonce, door: doorPort, pet: raw.pet || null };
}

/* ---------- 网卡 ----------
   和聊天室一样：一台电脑可能同时插着网线、连着 Wi-Fi，
   只朝 255.255.255.255 喊，Windows 只会从默认那张网卡发出去。 */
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

function lanInterfaces() {
  const out = [];
  let nets;
  try { nets = os.networkInterfaces(); } catch { return out; }
  for (const list of Object.values(nets)) {
    for (const n of list || []) {
      if (!n || n.family !== 'IPv4' || n.internal) continue;
      if (n.address.startsWith('169.254.')) continue;
      const mask = n.netmask || '255.255.255.0';
      out.push({ address: n.address, netmask: mask, broadcast: broadcastOf(n.address, mask) });
    }
  }
  return out;
}

function readJson(req) {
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

function sendJson(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

/* ============================================================
   门：接别人递进来的宠物
   ============================================================ */
class PetDoor {
  constructor({ me, onVisit, friendKey, port = DEFAULT_DOOR_PORT }) {
    this.me = me;                       // { name, pub, priv }
    this.onVisit = onVisit || (() => {});
    this.friendKey = friendKey || (() => '');
    this.wantPort = Number(port) || DEFAULT_DOOR_PORT;
    this.port = 0;
    this.server = null;
    this.seen = new Map();              // 签名编号 → 什么时候见过
  }

  // 同一条签名不许重复用（防止有人录下来再放一遍）
  fresh(nonce, now = Date.now()) {
    for (const [k, t] of this.seen) {
      if (now - t > NONCE_TTL_MS) this.seen.delete(k);
    }
    if (this.seen.has(nonce)) return false;
    this.seen.set(nonce, now);
    if (this.seen.size > 500) {
      const oldest = [...this.seen.entries()].sort((a, b) => a[1] - b[1])[0];
      if (oldest) this.seen.delete(oldest[0]);
    }
    return true;
  }

  async handle(req, res) {
    const p = String(req.url || '').split('?')[0];

    // 敲门之前先对个暗号：你叫什么、公钥是什么。方便对方确认门牌没敲错。
    if (p === '/pet/hello') {
      if (req.method !== 'GET') return sendJson(res, 405, { error: '不支持' });
      return sendJson(res, 200, {
        tag: PET_TAG, name: this.me.name, pub: this.me.pub,
        fp: identity.fingerprint(this.me.pub),
      });
    }

    if (p === '/pet/visit') {
      if (req.method !== 'POST') return sendJson(res, 405, { error: '不支持' });
      let body;
      try { body = await readJson(req); }
      catch (err) { return sendJson(res, 400, { error: String(err && err.message || err) }); }

      const v = checkVisit(body, { friendKey: this.friendKey });
      if (!v.ok) return sendJson(res, v.error === '还不是好友' ? 403 : 400, { error: v.error });
      if (!this.fresh(v.nonce)) return sendJson(res, 200, { ok: true, dup: true });

      // 他既然敲得进来，这个地址就一定是通的。记下来：
      // 待会儿要往他家送宠物、或者他自己要「叫回来」时，不用等喊话也能直接敲。
      const ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
      if (/^[0-9a-fA-F.:]+$/.test(ip)) v.addr = ip;

      try {
        const r = await this.onVisit(v);
        // refused 要和「敲不开」分开报：敲门那头据此判断是「对方明确不收」
        // 还是「这个地址根本不通」。分不清的话，对方关掉串门开关，
        // 我们这边会以为宠物已经在他家了。
        if (r && r.ok === false) {
          return sendJson(res, 200, { ok: false, refused: true, error: r.error || '' });
        }
      } catch (err) {
        return sendJson(res, 200, { ok: false, refused: true, error: String(err && err.message || err) });
      }
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 404, { error: '没有这个接口' });
  }

  /* 端口被别的程序占了就往后试一个。试到最后一个还不行，就当这扇门没开成，
     喊话那边会看到 port = 0，不会对外报一个假门牌。 */
  start() {
    return new Promise((resolve) => {
      let attempt = 0;
      const tryPort = (port) => {
        const srv = http.createServer((req, res) => {
          this.handle(req, res).catch((err) => {
            try { sendJson(res, 500, { error: String(err && err.message || err) }); } catch {}
          });
        });
        srv.on('error', (err) => {
          if (err && err.code === 'EADDRINUSE' && attempt < DOOR_PORT_TRIES - 1) {
            attempt++;
            tryPort(port + 1);
            return;
          }
          this.server = null;
          this.port = 0;
          resolve(0);
        });
        srv.listen(port, '0.0.0.0', () => {
          this.server = srv;
          this.port = port;
          resolve(port);
        });
      };
      tryPort(this.wantPort);
    });
  }

  stop() {
    const s = this.server;
    this.server = null;
    this.port = 0;
    if (s) { try { s.close(); } catch {} }
  }
}

/* ============================================================
   喊话：告诉好友「我在这儿，门牌是这个端口」
   ============================================================ */
class PetPresence {
  constructor({ me, onShout, port = PRESENCE_PORT }) {
    this.me = me;
    this.onShout = onShout || (() => {});
    this.port = Number(port) || PRESENCE_PORT;
    this.sock = null;
    this.timer = null;
    this.doorPort = 0;
    this.running = false;
  }

  // 门开好了，立刻喊一嗓子，别让好友等满 8 秒
  setDoorPort(p) {
    this.doorPort = Number(p) || 0;
    if (this.doorPort) this.shout();
  }

  shout() {
    if (!this.sock || !this.doorPort) return;
    let payload;
    try {
      payload = Buffer.from(JSON.stringify(makeShout({
        name: this.me.name,
        pub: this.me.pub,
        port: this.doorPort,
        at: Date.now(),
        priv: this.me.priv,
      })), 'utf8');
    } catch { return; }
    const targets = new Set(['255.255.255.255']);
    for (const it of lanInterfaces()) targets.add(it.broadcast);
    for (const addr of targets) {
      try { this.sock.send(payload, 0, payload.length, this.port, addr); } catch {}
    }
  }

  start() {
    if (this.running) return;
    this.running = true;
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.sock = sock;
      sock.on('error', () => {});
      sock.on('message', (buf, rinfo) => {
        let raw;
        try { raw = JSON.parse(buf.toString('utf8')); } catch { return; }
        if (!raw || raw.tag !== PET_TAG) return;
        try { this.onShout(raw, rinfo); } catch {}
      });
      sock.bind(this.port, () => {
        try { sock.setBroadcast(true); } catch {}
        this.shout();
      });
    } catch {
      this.sock = null;
    }
    clearInterval(this.timer);
    this.timer = setInterval(() => this.shout(), SHOUT_MS);
  }

  stop() {
    this.running = false;
    clearInterval(this.timer);
    this.timer = null;
    if (this.sock) { try { this.sock.close(); } catch {} this.sock = null; }
  }
}

/* ============================================================
   敲门：把宠物递到好友家
   ============================================================ */
function visitUrl(addr, port) {
  const host = String(addr || '').includes(':') ? `[${addr}]` : String(addr || '');
  return `http://${host}:${Number(port)}/pet/visit`;
}

function helloUrl(addr, port) {
  const host = String(addr || '').includes(':') ? `[${addr}]` : String(addr || '');
  return `http://${host}:${Number(port)}/pet/hello`;
}

/* 主动问一声「你在吗、门在哪个端口」。
   广播出不了自己所在的网段（公司网络里 .51 段和 .40 段是两个世界），
   所以跨网段时听不见对方喊话。这里直接朝聊天室里记下的那个 IP 去问，
   问着了就等于「他开着桌宠」。只读，不递任何东西进去。 */
async function askDoor(addr, port, timeout = 2500) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(helloUrl(addr, port), { signal: ctrl.signal });
    if (!res.ok) return { ok: false, code: res.status };
    const d = await res.json().catch(() => ({}));
    if (!d || d.tag !== PET_TAG || !d.pub) return { ok: false, error: '不是串门的门' };
    return { ok: true, name: String(d.name || ''), pub: String(d.pub), port: Number(port) };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

async function knock(addr, port, payload, timeout = 6000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(visitUrl(addr, port), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: d.error || ('对方回了个 ' + res.status), code: res.status };
    if (d && d.ok === false) {
      // refused = 门是通的、人也验过了，只是他明确不收（比如关掉了串门开关）。
      // 这和「连不上」不是一回事：不能因此把他的门牌作废。
      return { ok: false, error: d.error || '对方没收下', refused: true, code: res.status };
    }
    return { ok: true, dup: !!(d && d.dup) };
  } catch (err) {
    // 连不上 = 对方程序关了、或者换网络了
    const msg = String(err && err.message || err);
    if (/abort/i.test(msg)) return { ok: false, error: '他家没开门（超时了）' };
    return { ok: false, error: '连不上他家（他可能刚关了程序）' };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  PET_TAG, DEFAULT_DOOR_PORT, PRESENCE_PORT, SHOUT_MS,
  VISIT_KINDS, POKE_ACTS, SEND_STAY_MS, WANDER_STAY_MS, stayOf,
  PetDoor, PetPresence,
  makeShout, checkShout, makeVisit, checkVisit,
  knock, visitUrl, askDoor, helloUrl, broadcastOf, lanInterfaces,
};
