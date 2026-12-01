/* ============================================================
   好友本：把「在聊天室里加过的好友」记在这台电脑上
   ------------------------------------------------------------
   聊天室里的好友是存在房主那台电脑上的，房间一散就看不到了。
   这里在本机留一份名单，房间关了、程序重启了，好友还在。
   云养宠串门、右键菜单里的好友列表，都读这一份。

   只有逻辑，不碰界面，也不碰 Electron，方便单独测。
   ============================================================ */

const identity = require('./identity');

const MAX_FRIENDS = 200;      // 好友本最多记这么多人
const MAX_ROOMS = 6;          // 每个人最多记几个「在哪个房间认识的」
const MAX_BLOCKED = 200;      // 本机拉黑名单最多记这么多人
const MAX_NAME = 20;          // 和聊天室保持一致
const ADDR_FRESH_MS = 45000;  // 门牌地址多久算「新鲜」（对方每 8 秒喊一声）
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/* 名字统一收拾一下：去掉换行和首尾空格，太长就截断。
   空的、或者只有控制字符的，算没有。 */
function cleanName(v) {
  const s = String(v == null ? '' : v).replace(/[\r\n\t]/g, ' ').trim();
  if (!s || s.length > MAX_NAME) return '';
  return s;
}

/* 房间地址只认 http / https，别的一律当没有。
   这是要拼到请求里去的，不能什么都收。 */
function cleanRoom(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return s.slice(0, 200);
  } catch {
    return '';
  }
}

function blankBook() {
  /* blocked 是「我自己删掉的人」，只记名字，只在「自动补加」的时候看。
     为什么要有它：换一间聊天室时，本机好友本里的人会被自动加成那间房的好友，
     省得每次都要重新点一遍。可要是你刚把某人删了，进下一间房又被自动加回来，
     那就成了删不掉 —— 所以删人的时候在这里记一笔。 */
  return { friends: {}, allowVisit: true, blocked: [] };
}

/* 读出来的每一条都重新收拾一遍：
   老文件、手改坏的文件、混进奇怪东西的文件，都不能让程序崩掉。 */
function normalizeEntry(raw, name) {
  if (!raw || typeof raw !== 'object') return null;
  const n = cleanName(name || raw.name);
  if (!n) return null;
  const rooms = [];
  for (const r of (Array.isArray(raw.rooms) ? raw.rooms : [])) {
    const room = cleanRoom(r);
    if (room && !rooms.includes(room)) rooms.push(room);
  }
  // 公钥只认长得像公钥的（base64、长度对得上）。
  // 这是要拿去验签的，随便一串字符不能当公钥用。
  const key = typeof raw.key === 'string' && /^[A-Za-z0-9+/]{40,200}={0,2}$/.test(raw.key) ? raw.key : '';
  return {
    name: n,
    rooms: rooms.slice(-MAX_ROOMS),
    since: Number(raw.since) > 0 ? Number(raw.since) : 0,
    lastSeen: Number(raw.lastSeen) > 0 ? Number(raw.lastSeen) : 0,
    // 对方最近一次报的「门牌」：在哪个地址、哪个端口。0 表示还没听到过。
    addr: typeof raw.addr === 'string' ? raw.addr.slice(0, 64) : '',
    port: Number(raw.port) > 0 && Number(raw.port) < 65536 ? Math.floor(Number(raw.port)) : 0,
    addrAt: Number(raw.addrAt) > 0 ? Number(raw.addrAt) : 0,
    // 在聊天室里看见过的 IP。和上面的「门牌」不是一回事：
    // 门牌要靠广播听见，出不了自己所在的网段；这个是从聊天室服务器那儿
    // 记下来的，跨网段也拿得到。有了它就能主动去问一声，不用等广播。
    ip: typeof raw.ip === 'string' ? raw.ip.slice(0, 64) : '',
    key,
  };
}

function loadBook(file) {
  let d = null;
  try { d = JSON.parse(require('fs').readFileSync(file, 'utf8')); } catch { d = null; }
  const book = blankBook();
  if (!d || typeof d !== 'object') return book;
  if (typeof d.allowVisit === 'boolean') book.allowVisit = d.allowVisit;
  // 拉黑名单：老文件没有这一项，没有就是空的，不算错
  const blk = [];
  for (const raw of (Array.isArray(d.blocked) ? d.blocked : [])) {
    if (typeof raw !== 'string') continue;   // 数字、null 之类的一概不收
    const n = cleanName(raw);
    if (!n || BAD_KEYS.has(n) || blk.includes(n)) continue;
    blk.push(n);
    if (blk.length >= MAX_BLOCKED) break;
  }
  book.blocked = blk;
  const src = d.friends && typeof d.friends === 'object' ? d.friends : {};
  for (const key of Object.keys(src)) {
    if (BAD_KEYS.has(key)) continue;
    const e = normalizeEntry(src[key], key);
    if (!e) continue;
    book.friends[e.name] = e;
    if (Object.keys(book.friends).length >= MAX_FRIENDS) break;
  }
  return book;
}

/* 存的时候先写临时文件再整体换过去。
   直接覆盖的话，万一写到一半被强制关掉，好友本会变成半个坏文件。 */
function saveBook(file, book) {
  try {
    const fs = require('fs');
    const out = { allowVisit: !!book.allowVisit, blocked: [], friends: {} };
    for (const raw of (Array.isArray(book.blocked) ? book.blocked : [])) {
      if (typeof raw !== 'string') continue;
      const n = cleanName(raw);
      if (!n || BAD_KEYS.has(n) || out.blocked.includes(n)) continue;
      out.blocked.push(n);
      if (out.blocked.length >= MAX_BLOCKED) break;
    }
    for (const name of Object.keys(book.friends || {})) {
      const e = normalizeEntry(book.friends[name], name);
      if (e) out.friends[e.name] = e;
    }
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(out));
    fs.renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

/* 把聊天室这次给的好友名单并进来。
   只加不删 —— 房间数据被清过、或者临时没连上，都不该把本机的好友抹掉。
   真要删好友，走 forget()，那是用户自己点的。
   返回 true 表示确实有变化（用来决定要不要写盘）。 */
function mergeRoomFriends(book, list, room, now = Date.now()) {
  if (!book || !Array.isArray(list)) return false;
  const r = cleanRoom(room);
  let changed = false;
  for (const f of list) {
    const name = cleanName(f && f.name);
    if (!name || BAD_KEYS.has(name)) continue;
    // 我亲手删掉的人，服务器那边可能还挂着（删的只是本机这份），
    // 不能每轮轮询又把他加回来 —— 那就等于删不掉。
    if (isBlocked(book, name)) continue;
    let e = book.friends[name];
    if (!e) {
      if (Object.keys(book.friends).length >= MAX_FRIENDS) continue;
      e = { name, rooms: [], since: now, lastSeen: 0, addr: '', port: 0, addrAt: 0, ip: '', key: '' };
      book.friends[name] = e;
      changed = true;
    }
    // 聊天室给的名字是「这个人自己起的名字」，公钥才是身份。
    // 已经有了就不覆盖：后来的人不能用同名把别人的公钥顶掉。
    if (!e.key && f && identity.validPub(f.key)) {
      e.key = String(f.key);
      changed = true;
    }
    // 聊天室服务器会告诉我们这个人从哪个 IP 连进来的。
    // 记下来，跨网段的时候靠它主动去问，不用等广播（广播出不了网段）。
    // 只认 IPv4/IPv6 字面地址，别的一概不记。
    if (f && typeof f.ip === 'string' && cleanAddr(f.ip) && e.ip !== cleanAddr(f.ip)) {
      e.ip = cleanAddr(f.ip);
      changed = true;
    }
    if (r && !e.rooms.includes(r)) {
      e.rooms.push(r);
      while (e.rooms.length > MAX_ROOMS) e.rooms.shift();
      changed = true;
    }
    if (Number(now) > Number(e.lastSeen || 0)) {
      e.lastSeen = Number(now);
      changed = true;
    }
    if (!e.since) { e.since = Number(now); changed = true; }
  }
  return changed;
}

/* 把人记进拉黑名单：以后自动补加时跳过。
   删好友之前要先调这个，不能等服务器回话 ——
   服务器一删完，轮询那边立刻就发现「这人不是好友了」，会当成
   「换房间要补加的老朋友」去加回来，赶在拉黑之前把好友又加上了。 */
function block(book, name) {
  const n = cleanName(name);
  if (!book || !n || BAD_KEYS.has(n)) return false;
  if (!Array.isArray(book.blocked)) book.blocked = [];
  if (book.blocked.includes(n)) return false;
  if (book.blocked.length >= MAX_BLOCKED) book.blocked.shift();
  book.blocked.push(n);
  return true;
}

/* 用户明确删好友（在聊天室里点 ×，或者别处删）。
   聊天室里删掉以后，本机这份也一起删，不然「好友」会阴魂不散。 */
function forget(book, name) {
  const n = cleanName(name);
  if (!book || !n || BAD_KEYS.has(n)) return false;
  const had = Object.prototype.hasOwnProperty.call(book.friends, n);
  if (had) delete book.friends[n];
  // 记进拉黑名单：换房间自动补加的时候会跳过这个人，
  // 不然刚删掉的人进下一间房又被自动加回来，等于删不掉。
  block(book, n);
  return had;
}

/* 这个人是不是被我亲手删过。删过就不再自动补加。 */
function isBlocked(book, name) {
  const n = cleanName(name);
  if (!book || !n || !Array.isArray(book.blocked)) return false;
  return book.blocked.includes(n);
}

/* 重新加回一个删过的人（用户自己点「加好友」时用）。
   删完又后悔了，得给条路 —— 不然拉黑名单就成了永久拉黑。 */
function unblock(book, name) {
  const n = cleanName(name);
  if (!book || !n || !Array.isArray(book.blocked)) return false;
  const i = book.blocked.indexOf(n);
  if (i < 0) return false;
  book.blocked.splice(i, 1);
  return true;
}

function setAllowVisit(book, on) {
  if (!book) return false;
  const next = !!on;
  if (book.allowVisit === next) return false;
  book.allowVisit = next;
  return true;
}

/* 给界面看的列表：最近见过的排前面。
   online / inRoom 由调用方补上（好友本自己不知道谁现在在线）。 */
function list(book) {
  if (!book || !book.friends) return [];
  return Object.keys(book.friends)
    .map((k) => book.friends[k])
    .filter((e) => e && e.name)
    .map((e) => ({
      name: e.name,
      rooms: e.rooms.slice(),
      since: e.since,
      lastSeen: e.lastSeen,
      // 门牌只给「还新鲜」的那一份：对方关掉程序、换了网络以后，
      // 这个地址就没用了，别让界面一直挂着一个打不通的门牌。
      addr: e.addr || '',
      port: e.port || 0,
      addrAt: e.addrAt || 0,
      fresh: !!(e.addr && e.port && Date.now() - Number(e.addrAt || 0) < ADDR_FRESH_MS),
      // 聊天室里看见过的 IP：跨网段时靠它主动去问
      ip: e.ip || '',
      key: e.key || '',
    }))
    .sort((a, b) => (b.lastSeen - a.lastSeen) || a.name.localeCompare(b.name));
}

function get(book, name) {
  const n = cleanName(name);
  if (!book || !n || BAD_KEYS.has(n)) return null;
  return Object.prototype.hasOwnProperty.call(book.friends, n) ? book.friends[n] : null;
}

/* 听到某个好友喊「我在这儿」时，把门牌记下来。
   地址和端口都得像样才记，不然宁可不记 —— 记错了下次串门就是白敲一次门。 */
function cleanAddr(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s || s.length > 64) return '';
  // 只收 IPv4 / IPv6 字面地址和主机名，不要带路径、带端口、带协议头的东西
  if (!/^[A-Za-z0-9._:\-]+$/.test(s)) return '';
  return s;
}

function rememberAddress(book, name, addr, port, now = Date.now()) {
  const n = cleanName(name);
  if (!book || !n || BAD_KEYS.has(n)) return false;
  const e = get(book, n);
  if (!e) return false;                 // 不是好友的人喊话，一律不记
  const a = cleanAddr(addr);
  const p = Number(port);
  if (!a || !(p > 0 && p < 65536)) return false;
  const nextPort = Math.floor(p);
  if (e.addr === a && e.port === nextPort && now - Number(e.addrAt || 0) < 20000) return false;
  e.addr = a;
  e.port = nextPort;
  e.addrAt = Number(now);
  return true;
}

/* 按公钥找人。名字可以改、可以重名，公钥不会。 */
function byKey(book, key) {
  if (!book || !book.friends || !key) return null;
  const k = String(key);
  for (const n of Object.keys(book.friends)) {
    const e = book.friends[n];
    if (e && e.key === k) return e;
  }
  return null;
}

module.exports = {
  MAX_FRIENDS, MAX_ROOMS, MAX_NAME, ADDR_FRESH_MS,
  cleanName, cleanRoom, cleanAddr, blankBook, normalizeEntry,
  loadBook, saveBook, mergeRoomFriends, forget, block, setAllowVisit, list, get,
  rememberAddress, byKey, isBlocked, unblock, MAX_BLOCKED,
};
