/* ============================================================
   奇思妙想组（更新日志底下的留言板）· 一台机器当服务，大家共用
   ------------------------------------------------------------
   跟聊天室不一样：聊天室要有人「开房」才存在，这块板是常驻的 ——
   只要开服务那台机器开着，别人打开软件就能看到留言、就能写。

   为什么能共用：公司内网里大家都连得到这台机器。服务只跑在这一台
   电脑上（userData\pet-feedback-data.json 是唯一的数据源），别人都是
   客户端，读写都走 HTTP。

   身份：每台电脑本来就有自己的钥匙（identity.js 那对 ed25519）。
   发留言时用私钥签一下，服务端拿公钥验 —— 验得过去才认这条是谁写的。
   所以：名字可以重名，但签名换不了人。改和删都只认签名对应的那把钥匙。

   权限：自己写的能改能删；开服务的那台机器（房主）能删任何一条。
   这是照聊天室「只有房主能清空记录」的规矩来的。

   不联网、不要账号、不引入任何外部服务。
   ============================================================ */

const fs = require('fs');
const http = require('http');
const dgram = require('dgram');
const identity = require('./identity');

const TAG = 'pak-buddy-feedback';   // 广播里的标记，免得认错别人家的服务
const DEFAULT_PORT = 47810;         // 留言板服务端口（聊天室是 47800）

/* 这块板固定开在哪台电脑上。
   装好第一次打开就直接连它，不再「谁先装谁开板」——
   大家默认都连同一块，免得有人没问着、自己又开了一块（两块板就是两份数据）。
   连不上才退回「自动找一下 / 在我这台电脑上开」。
   注意：这个地址是写死的，那台电脑换了 IP 就得改这里重新打包。

   DEFAULT_BOARD_HOST：那台电脑的机器名。万一它换了 IP，
   靠机器名还能认出「我就是开板那台」，不至于自己连不上自己、
   又让人另开一块（两块板就是两份数据）。 */
const DEFAULT_BOARD = 'http://172.16.51.94:47810';
const DEFAULT_BOARD_HOST = 'CHINAMI-F0OA8PB';
const BEACON_PORT = 47811;          // 「有人开着板吗」的问话端口
const MAX_TEXT = 500;               // 一条留言最多几个字
const MAX_ITEMS = 500;              // 最多存多少条（回复也算一条），超了从最老的开始扔
const MAX_BODY = 64 * 1024;         // 请求体上限，留言板用不着更大

/* ---------- 小工具 ---------- */

function reply(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const parts = [];
    req.on('data', (d) => {
      size += d.length;
      if (size > MAX_BODY) { reject(new Error('内容太大')); req.destroy(); return; }
      parts.push(d);
    });
    req.on('end', () => {
      const raw = Buffer.concat(parts).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('格式不对')); }
    });
    req.on('error', reject);
  });
}

/* 留言正文的清洗：去掉首尾空白、压掉连续空行、截断到上限。
   不删中间的换行 —— 有人可能想分几段写。 */
function cleanText(s) {
  return String(s == null ? '' : s)
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_TEXT);
}

function cleanName(s) {
  return String(s == null ? '' : s).replace(/[\r\n\t]/g, ' ').trim().slice(0, 20);
}

/* 签名覆盖的内容。把动作和关键字段都写进去，
   别人拿到一个旧签名改不了别的字段（改了验不过）。 */
function signText(kind, parts) {
  return ['pak-feedback', kind, ...parts.map((x) => String(x))].join('');
}

/* ============================================================
   服务端
   ============================================================ */
class FeedbackServer {
  constructor({ port, beaconPort, file, ownerPub, ownerName, onEvent } = {}) {
    // 允许传 0：让系统自己挑一个空端口（测试里用，免得跟真在跑的抢）
    const p = Number(port);
    this.port = Number.isFinite(p) && p >= 0 ? p : DEFAULT_PORT;
    this.beaconPort = Number(beaconPort) > 0 ? Number(beaconPort) : BEACON_PORT;
    this.file = file;
    this.ownerPub = String(ownerPub || '');
    this.ownerName = cleanName(ownerName) || '服务主人';
    this.onEvent = onEvent || (() => {});
    this.server = null;
    this.beacon = null;
    this.beaconTimer = null;
    this.data = this.load();
  }

  /* 读盘。字段必须在这里显式写出来，不然读回来会被丢掉。 */
  load() {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (d && typeof d === 'object') {
        return {
          items: Array.isArray(d.items) ? d.items : [],
          ver: Number(d.ver) || 1,
          nextId: Number(d.nextId) || 1,
          // 开服务那台机器的公钥。第一次建库时写进去，以后不跟着变。
          ownerPub: String(d.ownerPub || this.ownerPub || ''),
        };
      }
    } catch {}
    return { items: [], ver: 1, nextId: 1, ownerPub: this.ownerPub || '' };
  }

  /* 原子写：先写临时文件再换过去。留言是手写的，写一半断电不能丢。 */
  save() {
    try {
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data));
      fs.renameSync(tmp, this.file);
    } catch {}
  }

  /* 列表。默认全给 —— 留言板本来就要「全部用户反馈都呈现在上面」。
     真到了上限（500 条）也只留最新的那些。

     对外只发界面要用的字段：pub 和 sig 是校验用的，留在服务端就行。
     但界面得知道「这条是不是我写的」（好决定给不给编辑/删除按钮），
     所以发一个公钥的短指纹 —— 16 位十六进制，不能拿来冒充，也不是秘密。 */
  list() {
    return this.data.items.slice(-MAX_ITEMS).map((x) => ({
      id: x.id,
      from: x.from,
      text: x.text,
      at: x.at,
      fp: identity.fingerprint(x.pub),
      // 回复挂在哪条下面。只有两层：回复的回复也挂在同一个「楼主」下面，
      // 不然一层套一层，窗口那么窄，很快就没法看了
      ...(x.parent ? { parent: x.parent } : {}),
      ...(x.editedAt ? { editedAt: x.editedAt } : {}),
    }));
  }

  isOwner(pub) {
    return !!pub && !!this.data.ownerPub && pub === this.data.ownerPub;
  }

  /* 找一条留言，顺便确认是不是这个人写的。
     返回 { item, err }：err 非空就是不能动。 */
  findOwned(id, pub) {
    const it = this.data.items.find((x) => x.id === Number(id));
    if (!it) return { err: '这条留言已经不在了' };
    if (it.pub !== pub) return { err: '只能改自己写的' };
    return { item: it };
  }

  /* ---------- 路由 ---------- */
  async handle(req, res, url) {
    const p = url.pathname;

    // 敲门：客户端用它确认「这台机器确实开着板」
    if (p === '/fb/hello') {
      return reply(res, 200, {
        tag: TAG,
        name: this.ownerName,
        count: this.data.items.length,
        ver: this.data.ver,
      });
    }

    // 拉列表。since 是版本号：没变就只回一个「没变」，省流量
    if (p === '/fb/list') {
      const since = Number(url.searchParams.get('since')) || 0;
      if (since && since === this.data.ver) {
        return reply(res, 200, { changed: false, ver: this.data.ver });
      }
      return reply(res, 200, {
        changed: true,
        ver: this.data.ver,
        items: this.list(),
        ownerName: this.ownerName,
        ownerFp: identity.fingerprint(this.data.ownerPub),
        maxText: MAX_TEXT,
      });
    }

    // 发一条（parent 有值就是回复某一条）
    if (p === '/fb/add') {
      const body = await readBody(req);
      const text = cleanText(body.text);
      const from = cleanName(body.from);
      const pub = String(body.pub || '');
      const sig = String(body.sig || '');
      if (!text) return reply(res, 400, { error: '写点什么再发吧' });
      if (!from) return reply(res, 400, { error: '没有名字，认不出是谁' });

      /* 回复：只认「楼主的 id」。回复的回复也记成楼主的 id，
         所以最多两层，不会越套越深。被回复的那条得还在。

         签名里签的是「客户端说要回复哪一条」（replyTo），不是折算之后的
         楼主 id —— 客户端手里只有它点的那条的 id，折算只有服务端知道。 */
      let replyTo = 0;
      let parent = 0;
      if (body.parent !== undefined && body.parent !== null && body.parent !== 0) {
        replyTo = Number(body.parent) || 0;
        const target = this.data.items.find((x) => x.id === replyTo);
        if (!target) return reply(res, 404, { error: '要回复的那条已经不在了' });
        parent = target.parent || target.id;
      }

      // 签名把 parent 也算进去：拿一条普通留言的签名改成回复，验不过
      const signed = replyTo ? signText('add', [from, text, replyTo]) : signText('add', [from, text]);
      if (!identity.verify(pub, signed, sig)) {
        return reply(res, 401, { error: '签名对不上，没法确认是你写的' });
      }
      const item = {
        id: this.data.nextId++,
        from,
        text,
        at: Date.now(),
        pub,
        sig,
        ...(parent ? { parent } : {}),
      };
      this.data.items.push(item);
      if (this.data.items.length > MAX_ITEMS) {
        this.data.items = this.data.items.slice(-MAX_ITEMS);
      }
      this.data.ver++;
      this.save();
      this.onEvent({ kind: 'add', item });
      return reply(res, 200, { ok: true, item, ver: this.data.ver });
    }

    // 改一条。只有作者能改，而且新内容得重新签一次
    if (p === '/fb/update') {
      const body = await readBody(req);
      const text = cleanText(body.text);
      const pub = String(body.pub || '');
      const sig = String(body.sig || '');
      const id = Number(body.id);
      if (!text) return reply(res, 400, { error: '写点什么再保存吧' });
      const { item, err } = this.findOwned(id, pub);
      if (err) return reply(res, 403, { error: err });
      if (!identity.verify(pub, signText('update', [id, text]), sig)) {
        return reply(res, 401, { error: '签名对不上' });
      }
      item.text = text;
      item.at = Date.now();
      item.editedAt = Date.now();
      item.sig = sig;
      this.data.ver++;
      this.save();
      this.onEvent({ kind: 'update', item });
      return reply(res, 200, { ok: true, item, ver: this.data.ver });
    }

    // 删一条。作者能删自己的，服务主人能删任何一条
    if (p === '/fb/remove') {
      const body = await readBody(req);
      const pub = String(body.pub || '');
      const sig = String(body.sig || '');
      const id = Number(body.id);
      const it = this.data.items.find((x) => x.id === id);
      if (!it) return reply(res, 404, { error: '这条留言已经不在了' });
      if (!identity.verify(pub, signText('remove', [id]), sig)) {
        return reply(res, 401, { error: '签名对不上' });
      }
      const mine = it.pub === pub;
      const owner = this.isOwner(pub);
      if (!mine && !owner) return reply(res, 403, { error: '只能删自己写的' });
      // 删楼主就把底下回复一起带走 —— 不然会剩一堆「回复 XXX」挂在空中
      this.data.items = this.data.items.filter((x) => x.id !== id && x.parent !== id);
      this.data.ver++;
      this.save();
      this.onEvent({ kind: 'remove', id, byOwner: !mine && owner });
      return reply(res, 200, { ok: true, ver: this.data.ver });
    }

    return reply(res, 404, { error: '没有这个接口' });
  }

  start() {
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        let url;
        try { url = new URL(req.url, 'http://localhost'); } catch {
          return reply(res, 400, { error: '地址看不懂' });
        }
        this.handle(req, res, url).catch((err) => {
          try { reply(res, 500, { error: String((err && err.message) || err) }); } catch {}
        });
      });
      srv.on('error', (err) => {
        this.server = null;
        reject(err);
      });
      srv.listen(this.port, () => {
        this.server = srv;
        // 传 0 时实际端口由系统分配，问回来存下，广播里要报真端口
        try {
          const a = srv.address();
          if (a && a.port) this.port = a.port;
        } catch {}
        this.startBeacon();
        resolve(this.port);
      });
    });
  }

  /* 广播：告诉同网段的人「我这儿开着板」。
     客户端发一句问话，这边回一句带端口和名字的答复就行，
     不用一直往网络上喊 —— 常驻服务不该每几秒制造一次广播。 */
  startBeacon() {
    let sock;
    try {
      sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    } catch {
      return;
    }
    sock.on('error', () => {});
    sock.on('message', (buf, rinfo) => {
      let q;
      try { q = JSON.parse(buf.toString('utf8')); } catch { return; }
      if (!q || q.tag !== TAG || !q.probe) return;
      const ans = Buffer.from(JSON.stringify({
        tag: TAG, port: this.port, name: this.ownerName,
      }), 'utf8');
      try { sock.send(ans, 0, ans.length, rinfo.port, rinfo.address); } catch {}
    });
    // 广播端口被占（比如自己又开了一份）就不广播了 —— 只是「自动找」找不到，
    // 手填地址照样能用，不该因此让整个服务起不来
    sock.once('error', () => { try { sock.close(); } catch {} });
    try {
      sock.bind(this.beaconPort, () => { this.beacon = sock; });
    } catch {
      try { sock.close(); } catch {}
    }
  }

  stop() {
    if (this.beaconTimer) { clearInterval(this.beaconTimer); this.beaconTimer = null; }
    if (this.beacon) { try { this.beacon.close(); } catch {} this.beacon = null; }
    if (this.server) { try { this.server.close(); } catch {} this.server = null; }
  }
}

/* ============================================================
   客户端
   ============================================================ */
class FeedbackClient {
  constructor(baseUrl) {
    this.base = String(baseUrl || '').trim().replace(/\/+$/, '');
    this.ver = 0;
  }

  async call(pathname, { method = 'GET', body, timeout = 8000 } = {}) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(this.base + pathname, {
        method,
        signal: ctrl.signal,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '服务返回 ' + res.status);
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  async hello() { return this.call('/fb/hello', { timeout: 4000 }); }

  async list(since = 0) {
    const d = await this.call('/fb/list?since=' + encodeURIComponent(since));
    if (d && d.ver) this.ver = d.ver;
    return d;
  }

  async add(from, text, priv, parent = 0) {
    const p = Number(parent) || 0;
    const sig = identity.sign(
      priv,
      p ? signText('add', [from, cleanText(text), p]) : signText('add', [from, cleanText(text)])
    );
    const d = await this.call('/fb/add', {
      method: 'POST',
      body: { from, text, pub: identity.publicFromPrivate(priv), sig, ...(p ? { parent: p } : {}) },
    });
    if (d && d.ver) this.ver = d.ver;
    return d;
  }

  async update(id, text, priv) {
    const sig = identity.sign(priv, signText('update', [id, cleanText(text)]));
    const d = await this.call('/fb/update', {
      method: 'POST',
      body: { id, text, pub: identity.publicFromPrivate(priv), sig },
    });
    if (d && d.ver) this.ver = d.ver;
    return d;
  }

  async remove(id, priv) {
    const sig = identity.sign(priv, signText('remove', [id]));
    const d = await this.call('/fb/remove', {
      method: 'POST',
      body: { id, pub: identity.publicFromPrivate(priv), sig },
    });
    if (d && d.ver) this.ver = d.ver;
    return d;
  }
}

/* ============================================================
   找服务：广播问一句，谁开着谁回
   ------------------------------------------------------------
   公司网里大家的机器挨得近，广播能到。跨网段就跟聊天室一样
   靠「记住的地址」兜底 —— 用户填过一次就不用再管。
   ============================================================ */
function discoverFeedback(waitMs = 2500, extraHosts = []) {
  return new Promise((resolve) => {
    const found = new Map();
    let sock;
    try {
      sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    } catch {
      return resolve([]);
    }

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      try { sock.close(); } catch {}
      resolve([...found.values()]);
    };

    sock.on('error', () => {});
    sock.on('message', (buf, rinfo) => {
      let d;
      try { d = JSON.parse(buf.toString('utf8')); } catch { return; }
      if (!d || d.tag !== TAG || !d.port) return;
      const key = rinfo.address + ':' + d.port;
      if (!found.has(key)) {
        found.set(key, {
          host: rinfo.address,
          port: Number(d.port),
          name: String(d.name || ''),
          url: `http://${rinfo.address}:${Number(d.port)}`,
        });
      }
    });

    try {
      sock.bind(0, () => {
        try { sock.setBroadcast(true); } catch {}
        const probe = Buffer.from(JSON.stringify({ tag: TAG, probe: true }), 'utf8');
        // 广播到整个网段
        try { sock.send(probe, 0, probe.length, BEACON_PORT, '255.255.255.255'); } catch {}
        // 记住过的地址单独再问一次（可能在别的网段，广播到不了）
        for (const h of extraHosts || []) {
          if (!h) continue;
          try { sock.send(probe, 0, probe.length, BEACON_PORT, String(h)); } catch {}
        }
      });
    } catch {
      return finish();
    }

    setTimeout(finish, waitMs);
  });
}

/* ============================================================
   开机先干什么
   ------------------------------------------------------------
   规矩：这块板固定开在一台电脑上（DEFAULT_BOARD）。大家装好
   打开就直接连它，不再「谁先装谁开板」—— 免得有人没问着、
   自己又开了一块（两块板就是两份数据，谁写的谁看不到）。

   例外：
   - 本机就是固定开板那台（地址对得上本机网卡）→ 必须自己开；
   - 有人手动点过「在我这台电脑上开」→ 这台自己开（hostHere 记着）；
   - 开板那台本人点过「关掉」→ 不再自己开（noHost 记着，只认本人的意思，
     也别去连一个自己没在开的端口）；
   - 手动连过别的板（记着的地址不是 127.0.0.1）→ 连那个；
   - 手动点过「关掉」→ 什么都不做。

   连不上固定的那块板时，不会自己另开一块 —— 交给界面上的
   「自动找一下 / 在我这台电脑上开」让人决定。

   老版本自动开过板的机器，本地那份数据文件不会被删，只是不再显示；
   下次开机就连到固定的这块板上。

   放在这儿而不是 main.js 里，是为了能单独测：这一段的判断
   决定了开机后连到哪，判错了就会出现「两台都在开、各写各的」。
   ============================================================ */
/* 这个地址是不是本机（自己开板时记下来的那个）。
   127.0.0.1 / localhost 只有自己能连，不可能是别人的板。 */
function isLocalUrl(url) {
  return /^https?:\/\/(127\.0\.0\.1|localhost)(?::|\/|$)/i.test(String(url || ''));
}

/* opts.isOwnHost(url)：这个地址是不是本机（由 main.js 拿本机网卡地址比）。
   传不进来就当不是 —— 那只影响「固定板开在本机」这一个分支，
   最坏的结果是自己开不起来板，不会弄丢数据。 */
function planBoot(cfg, opts) {
  const c = cfg || {};
  const url = String(c.url || '');
  const isOwnHost = !!(opts && typeof opts.isOwnHost === 'function' && opts.isOwnHost(DEFAULT_BOARD));
  /* 记着的地址分两种：
     - 本机地址（127.0.0.1）：老版本自己开板时记下的。现在不再拿它当
       「该自己开」的依据 —— 那正是要改掉的旧规矩
     - 别的地址：那是同事的板，我是它的客户端，别再另开一块
       （不然人家关机的时候这边冒出一块空板，等它回来就成两块了） */
  const ownUrl = isLocalUrl(url);
  // 点过「关掉」：只连手动填的地址。127.0.0.1 是旧版本留下的，那边已经没东西了
  if (!c.autoHost) return url && !ownUrl ? 'connect' : 'none';
  // 有人手动点过「在我这台电脑上开」：这块板就留在这台电脑上
  if (c.hostHere) return 'host';
  // 这台电脑就是固定开板那台：必须自己开，不然大家都没得连。
  // 本人点过「关掉」（noHost）就什么都不做 —— 那是他的意思，别替他开回来，
  // 也别去连一个自己没在开的端口
  if (isOwnHost) return c.noHost ? 'none' : 'host';
  // 手动连过别的板：连那个
  if (url && !ownUrl) return 'connect';
  // 其余（第一次装、老版本自动开过板、记着 127.0.0.1）→ 都连固定那块
  return 'connect';
}

module.exports = {
  FeedbackServer, FeedbackClient, discoverFeedback, planBoot, isLocalUrl,
  TAG, DEFAULT_PORT, DEFAULT_BOARD, DEFAULT_BOARD_HOST, BEACON_PORT, MAX_TEXT, MAX_ITEMS,
  cleanText, cleanName, signText,
};
