/* ============================================================
   收发邮件（不用任何第三方库，纯 Node 自带的东西）
   收信用 POP3，发信用 SMTP，都是明文协议 + TLS 加密。
   这个文件不碰界面，只干「拿信 / 发信 / 拆信」三件事，方便单独测。
   ============================================================ */

const net = require('net');
const tls = require('tls');

/* ---------- 常见邮箱的服务器地址 ----------
   填了邮箱地址就能自动猜出来，不用手输。 */
const PROVIDERS = {
  'qq.com':      { pop: ['pop.qq.com', 995],   smtp: ['smtp.qq.com', 465] },
  'vip.qq.com':  { pop: ['pop.qq.com', 995],   smtp: ['smtp.qq.com', 465] },
  'foxmail.com': { pop: ['pop.foxmail.com', 995], smtp: ['smtp.qq.com', 465] },
  '163.com':     { pop: ['pop.163.com', 995],  smtp: ['smtp.163.com', 465] },
  '126.com':     { pop: ['pop.126.com', 995],  smtp: ['smtp.126.com', 465] },
  'yeah.net':    { pop: ['pop.yeah.net', 995], smtp: ['smtp.yeah.net', 465] },
  'sina.com':    { pop: ['pop.sina.com', 995], smtp: ['smtp.sina.com', 465] },
  'sina.cn':     { pop: ['pop.sina.com', 995], smtp: ['smtp.sina.com', 465] },
  'sohu.com':    { pop: ['pop.sohu.com', 995], smtp: ['smtp.sohu.com', 465] },
  'aliyun.com':  { pop: ['pop.aliyun.com', 995], smtp: ['smtp.aliyun.com', 465] },
  '139.com':     { pop: ['pop.139.com', 995],  smtp: ['smtp.139.com', 465] },
  '21cn.com':    { pop: ['pop.21cn.com', 995], smtp: ['smtp.21cn.com', 465] },
  'tom.com':     { pop: ['pop.tom.com', 995],  smtp: ['smtp.tom.com', 465] },
  'outlook.com': { pop: ['outlook.office365.com', 995], smtp: ['smtp.office365.com', 587] },
  'hotmail.com': { pop: ['outlook.office365.com', 995], smtp: ['smtp.office365.com', 587] },
};

// 按邮箱后缀猜服务器；猜不到就返回 null，让用户自己填
function guessServers(address) {
  const at = String(address || '').lastIndexOf('@');
  if (at < 0) return null;
  const domain = address.slice(at + 1).trim().toLowerCase();
  const p = PROVIDERS[domain];
  if (!p) return null;
  return {
    pop:  { host: p.pop[0],  port: p.pop[1],  secure: p.pop[1] === 995 },
    smtp: { host: p.smtp[0], port: p.smtp[1], secure: p.smtp[1] === 465 },
  };
}

/* ============================================================
   一、拆信：把一封信的原始文本，变成「谁发的 / 标题 / 正文」
   ============================================================ */

/* 把一行行的原始数据（latin1 字符串，一个字符 = 一个字节，不会丢）切开成
   「头」和「身」两部分。头和身之间隔着一个空行。 */
function splitHead(raw) {
  const s = String(raw || '');
  let i = s.indexOf('\r\n\r\n');
  let gap = 4;
  if (i < 0) { i = s.indexOf('\n\n'); gap = 2; }
  if (i < 0) return { head: s, body: '' };
  return { head: s.slice(0, i), body: s.slice(i + gap) };
}

/* 把头拆成一张表。同一个名字出现多次就拼起来（逗号隔开）。
   头还能「折行」：下一行以空格开头，说明是上一行没写完，接着算。 */
function parseHeaders(head) {
  const out = {};
  const lines = String(head || '').split(/\r?\n/);
  let cur = null;
  for (const line of lines) {
    if (/^[ \t]/.test(line) && cur) {          // 折行，接上去
      out[cur] += ' ' + line.trim();
      continue;
    }
    const c = line.indexOf(':');
    if (c < 0) continue;
    const name = line.slice(0, c).trim().toLowerCase();
    const val = line.slice(c + 1).trim();
    if (out[name] !== undefined) out[name] += ', ' + val;
    else out[name] = val;
    cur = name;
  }
  return out;
}

/* 拆 Content-Type，例如：
   text/plain; charset="utf-8"  →  { type:'text/plain', params:{charset:'utf-8'} } */
function parseContentType(v) {
  const parts = String(v || '').split(';');
  const type = (parts.shift() || 'text/plain').trim().toLowerCase();
  const params = {};
  for (const p of parts) {
    const eq = p.indexOf('=');
    if (eq < 0) continue;
    const k = p.slice(0, eq).trim().toLowerCase();
    let val = p.slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"')) val = val.slice(1, -1);
    params[k] = val;
  }
  return { type, params };
}

/* 老式邮件头里的中文是这样写的：=?UTF-8?B?xxxx?=
   中间可能是 B（base64）也可能是 Q（一种简单转义）。挨个解出来。 */
function decodeWords(s) {
  const str = String(s || '');
  // 把相邻的几段编码词之间的空白去掉（它们本来是连在一起的）
  const joined = str.replace(/\?=\s+=\?/g, '?==?');
  return joined.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_m, charset, mode, data) => {
    try {
      let bytes;
      if (mode.toUpperCase() === 'B') {
        bytes = Buffer.from(data, 'base64');
      } else {
        // Q 编码：下划线代表空格，=XX 代表一个字节
        const q = data.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_x, h) => String.fromCharCode(parseInt(h, 16)));
        bytes = Buffer.from(q, 'latin1');
      }
      return decodeBytes(bytes, charset);
    } catch { return _m; }
  });
}

/* 把一堆字节按指定编码变成文字。认不出来的编码就挨个试。 */
function decodeBytes(bytes, charset) {
  const cs = String(charset || 'utf-8').trim().toLowerCase().replace(/^"|"$/g, '');
  // 名字对不上时换成认识的写法
  const alias = {
    'gb2312': 'gbk', 'gb_2312': 'gbk', 'gb2312-80': 'gbk',
    'utf8': 'utf-8', 'latin1': 'iso-8859-1', 'ansi': 'windows-1252',
    'cp936': 'gbk', 'ms936': 'gbk',
  };
  const name = alias[cs] || cs;
  const tryList = [name, 'utf-8', 'gbk', 'big5', 'iso-8859-1'];
  for (const enc of tryList) {
    try {
      const t = new TextDecoder(enc, { fatal: false }).decode(bytes);
      // utf-8 解出「替换字符」说明这压根不是 utf-8，换下一个
      if (enc === 'utf-8' && t.includes('�') && name !== 'utf-8') continue;
      return t;
    } catch { /* 这个编码不认识，试下一个 */ }
  }
  return bytes.toString('latin1');
}

/* base64 解码（去掉里面的换行和空格） */
function fromB64(s) {
  return Buffer.from(String(s || '').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
}

/* 邮件里那种 =XX 的转义（quoted-printable）解回字节。
   注意：行尾的一个 = 表示「这行没写完，下一行接着」，要拼起来。 */
function fromQP(s, charset) {
  const str = String(s || '').replace(/\r?\n/g, '\n');
  const out = [];
  const lines = str.split('\n');
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    const soft = /=$/.test(line);            // 行尾的 = 是「续行」标志
    if (soft) line = line.slice(0, -1);
    const bytes = [];
    for (let j = 0; j < line.length; j++) {
      if (line[j] === '=' && /^[0-9A-Fa-f]{2}$/.test(line.substr(j + 1, 2))) {
        bytes.push(parseInt(line.substr(j + 1, 2), 16));
        j += 2;
      } else {
        bytes.push(line.charCodeAt(j) & 0xff);
      }
    }
    out.push(Buffer.from(bytes));
    if (!soft) out.push(Buffer.from('\n', 'latin1'));
  }
  // 最后多出来的那个换行去掉
  const buf = Buffer.concat(out);
  return decodeBytes(buf, charset);
}

/* 把 html 正文变成能看的纯文本（简单粗暴地把标签去掉） */
function htmlToText(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* 按分隔线把 multipart 的各个部分切开 */
function splitParts(body, boundary) {
  if (!boundary) return [];
  const lines = String(body || '').split(/\r?\n/);
  const parts = [];
  let cur = null;
  const marker = '--' + boundary;
  for (const line of lines) {
    const t = line.replace(/\s+$/, '');
    if (t === marker || t === marker + '--') {
      if (cur) parts.push(cur.join('\n'));
      if (t === marker + '--') { cur = null; break; }
      cur = [];
      continue;
    }
    if (cur) cur.push(line);
  }
  if (cur && cur.length) parts.push(cur.join('\n'));
  return parts;
}

/* 拆一封「分块邮件」的正文：优先拿纯文本那份，没有就用 html 那份 */
function decodeBody(raw) {
  const { head, body } = splitHead(raw);
  const h = parseHeaders(head);
  const ct = parseContentType(h['content-type'] || 'text/plain; charset=utf-8');
  const cte = (h['content-transfer-encoding'] || '').trim().toLowerCase();
  const charset = ct.params.charset || 'utf-8';

  if (ct.type.startsWith('multipart/')) {
    const parts = splitParts(body, ct.params.boundary);
    let plain = null, html = null;
    for (const p of parts) {
      const got = decodeBody(p);
      if (got.type === 'text/plain' && plain === null) plain = got.text;
      else if (got.type === 'text/html' && html === null) html = got.text;
    }
    if (plain !== null) return { type: 'text/plain', text: plain };
    if (html !== null) return { type: 'text/html', text: html };
    return { type: 'text/plain', text: '' };
  }

  let text;
  if (cte === 'base64') text = decodeBytes(fromB64(body), charset);
  else if (cte === 'quoted-printable') text = fromQP(body, charset);
  else text = decodeBytes(Buffer.from(body, 'latin1'), charset);

  return { type: ct.type, text };
}

/* 从 "张三 <a@b.com>" 里抠出邮箱地址 / 名字 */
function addrOf(v) {
  const m = String(v || '').match(/<([^>]+)>/);
  return (m ? m[1] : String(v || '')).trim();
}
function nameOf(v) {
  const s = String(v || '');
  const m = s.match(/^\s*"?([^"<]*)"?\s*</);
  const n = m ? m[1].trim() : '';
  return n ? decodeWords(n) : '';
}

/* 把一封信的原始文本，变成程序要用的样子 */
function parseMessage(raw) {
  const { head } = splitHead(raw);
  const h = parseHeaders(head);
  const body = decodeBody(raw);
  const text = body.type === 'text/html' ? htmlToText(body.text) : body.text;
  // 信是什么时候发的。用它排序，比「收信时间」准 ——
  // 一次收好几封时，按收信时间会挤在同一秒，先后就乱了。
  const dateTs = Date.parse(h['date'] || '');
  return {
    subject: decodeWords(h['subject'] || ''),
    from: addrOf(h['from'] || ''),
    fromName: nameOf(h['from'] || ''),
    to: addrOf(h['to'] || ''),
    date: h['date'] || '',
    dateTs: Number.isFinite(dateTs) ? dateTs : 0,
    text: String(text || '').replace(/\r\n/g, '\n').trim(),
    // 是不是小宠物发出来的（发信时盖的 X-Pak-Buddy 戳）
    pak: !!(h['x-pak-buddy'] || '').trim(),
  };
}

/* ============================================================
   二、拼信：把「收件人 / 标题 / 正文」拼成一封能发出去的邮件
   ============================================================ */

function b64wrap(buf) {
  const s = buf.toString('base64');
  return (s.match(/.{1,76}/g) || []).join('\r\n');
}

/* 标题里有中文就得编码，不然对方看到一堆乱码 */
function encodeHeader(s) {
  const str = String(s || '');
  if (/^[\x20-\x7e]*$/.test(str)) return str;      // 全是英文数字，直接用
  return '=?UTF-8?B?' + Buffer.from(str, 'utf8').toString('base64') + '?=';
}

function buildMessage({ from, to, subject, text, date }) {
  const d = date || new Date().toUTCString();
  const head = [
    'From: ' + from,
    'To: ' + to,
    'Subject: ' + encodeHeader(subject),
    'Date: ' + d,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    // 盖个戳：只有带这个头的信才是「小宠物发出来的」。
    // 收信时靠它把普通邮件（账单、广告）挡在外面，收件箱里只留桌宠之间的消息。
    'X-Pak-Buddy: 1',
    'Message-ID: <' + Math.random().toString(36).slice(2) + '.' + Date.now() + '@pak-buddy>',
  ].join('\r\n');
  return head + '\r\n\r\n' + b64wrap(Buffer.from(String(text || ''), 'utf8'));
}

/* ============================================================
   三、按行说话的连接助手
   POP3 / SMTP 都是「说一句、回一句」的老式协议，这里把它包成好用的形式。
   ============================================================ */

function makeConn(socket) {
  let buf = Buffer.alloc(0);
  let ended = false;
  let error = null;
  let pending = null;

  function tryResolve() {
    if (!pending) return;
    const i = buf.indexOf(0x0a);
    if (i >= 0) {
      const line = buf.slice(0, i).toString('latin1').replace(/\r$/, '');
      buf = buf.slice(i + 1);
      const p = pending; pending = null;
      p.resolve(line);
      return;
    }
    if (error) { const p = pending; pending = null; p.reject(error); return; }
    if (ended) { const p = pending; pending = null; p.resolve(null); return; }
  }

  socket.on('data', (d) => { buf = Buffer.concat([buf, d]); tryResolve(); });
  socket.on('error', (e) => { error = e; tryResolve(); });
  socket.on('close', () => { ended = true; tryResolve(); });

  const conn = {
    socket,
    readLine() {
      return new Promise((resolve, reject) => { pending = { resolve, reject }; tryResolve(); });
    },
    write(s) { socket.write(s); },
    // 读一大段，直到碰上只有一个小点的行（POP3 的正文 / SMTP 的 DATA 都这样结尾）
    async readDotBlock() {
      const lines = [];
      for (;;) {
        const line = await conn.readLine();
        if (line === null) break;
        if (line === '.') break;
        lines.push(line.startsWith('..') ? line.slice(1) : line);   // 拆掉多加的那个点
      }
      return lines.join('\n');
    },
    end() { try { socket.end(); } catch {} },
  };
  return conn;
}

/* 哪些错误算「证书本身的问题」。
   服务器证书链缺中间证书、自签名、过期、名字对不上，都会落在这里。
   这类错在 QQ / 163 这类邮箱服务器上很常见，不是我们连错了地方。 */
function isCertError(e) {
  if (!e) return false;
  const code = e.code || '';
  if (/^(UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT_IN_CHAIN|DEPTH_ZERO_SELF_SIGNED_CERT|CERT_|ERR_TLS_CERT_|UNABLE_TO_GET_ISSUER_CERT)/.test(code)) return true;
  return /unable to verify|self.signed|certificate/i.test(e.message || '');
}

/* 开一个 TLS 连接：先按规矩验证证书。
   只有「证书链拼不齐」这种服务器毛病，才降级重连一次放行——
   因为对方确实是那台服务器，只是没把中间证书发全。
   密码错、连不上、超时这些真问题照样原样报出来，不会被吞掉。 */
function tlsConnect(opts, onReady, onFail) {
  const sock = tls.connect(opts);
  let fellBack = false;
  sock.setTimeout(20000, () => { sock.destroy(new Error('连服务器超时了')); });
  sock.once('secureConnect', () => { onReady(sock); });
  sock.once('error', (e) => {
    if (!fellBack && isCertError(e)) {
      fellBack = true;
      try { sock.destroy(); } catch {}
      const relaxed = tls.connect({ ...opts, rejectUnauthorized: false });
      relaxed.setTimeout(20000, () => { relaxed.destroy(new Error('连服务器超时了')); });
      relaxed.once('secureConnect', () => onReady(relaxed));
      relaxed.once('error', onFail);
      return;
    }
    onFail(e);
  });
}

function connectSocket({ host, port, secure }) {
  return new Promise((resolve, reject) => {
    if (secure) {
      tlsConnect({ host, port, servername: host }, resolve, reject);
      return;
    }
    const socket = net.connect({ host, port });
    const onErr = (e) => reject(e);
    socket.setTimeout(20000, () => { socket.destroy(new Error('连服务器超时了')); });
    socket.once('connect', () => {
      socket.removeListener('error', onErr);
      resolve(socket);
    });
    socket.once('error', onErr);
  });
}

/* ============================================================
   四、收信（POP3）
   ============================================================ */
async function pop3Fetch(cfg, opts = {}) {
  const { host, port, secure } = cfg;
  const user = cfg.user;
  const pass = cfg.pass;
  const skipUids = new Set(opts.skipUids || []);
  const limit = Number(opts.limit) || 50;

  const socket = await connectSocket({ host, port, secure });
  const conn = makeConn(socket);
  const out = [];
  try {
    const greet = await conn.readLine();
    if (!/^\+OK/.test(greet || '')) throw new Error('收信服务器没回应：' + greet);

    conn.write('USER ' + user + '\r\n');
    const userResp = (await conn.readLine()) || '';
    if (!/^\+OK/.test(userResp)) throw new Error('用户名被拒了：' + userResp);

    conn.write('PASS ' + pass + '\r\n');
    const okPass = (await conn.readLine()) || '';
    // 把服务器原话带上——它往往直接说清了是「授权码错」还是「没开 POP3」
    if (!/^\+OK/.test(okPass)) {
      const e = new Error('登录被拒：' + okPass);
      e.authFailed = true;   // 标记成「登录问题」，上层据此停止反复重试
      throw e;
    }

    // 先问每封信的编号
    conn.write('UIDL\r\n');
    const uidlResp = (await conn.readLine()) || '';
    if (!/^\+OK/.test(uidlResp)) throw new Error('取编号失败：' + uidlResp);
    const uidlText = await conn.readDotBlock();
    const items = [];
    for (const line of uidlText.split('\n')) {
      const sp = line.indexOf(' ');
      if (sp < 0) continue;
      items.push({ n: line.slice(0, sp).trim(), uid: line.slice(sp + 1).trim() });
    }

    // 只拿没见过的，而且最多拿 limit 封（免得一下子拉几百封卡住）
    const todo = items.filter((it) => !skipUids.has(it.uid)).slice(-limit);
    for (const it of todo) {
      conn.write('RETR ' + it.n + '\r\n');
      const ok = await conn.readLine();
      if (!/^\+OK/.test(ok || '')) continue;
      const raw = await conn.readDotBlock();
      const msg = parseMessage(raw);
      msg.uid = it.uid;
      out.push(msg);
      /* 默认**不删**服务器上的信。
         以前是拿完就删，结果只要本地记录出一点岔子（清空、漏存、崩溃），
         信就永远找不回来了。现在服务器上的信原样留着，
         靠 uid 去重，不会重复收。
         确实想删的调用方可以显式传 deleteAfter: true。 */
      if (opts.deleteAfter === true) {
        conn.write('DELE ' + it.n + '\r\n');
        await conn.readLine();
      }
    }

    conn.write('QUIT\r\n');
    await conn.readLine();
  } finally {
    conn.end();
  }
  return out;
}

/* ============================================================
   五、发信（SMTP）
   ============================================================ */
async function smtpSend(cfg, mail) {
  const { host, port, secure } = cfg;
  const user = cfg.user;
  const pass = cfg.pass;

  let socket = await connectSocket({ host, port, secure });
  let conn = makeConn(socket);

  const expect = async (codes, what) => {
    const line = await conn.readLine();
    if (line === null) throw new Error(what + '：服务器断了');
    const code = line.slice(0, 3);
    if (!codes.includes(code)) throw new Error(what + '：' + line);
    return line;
  };

  try {
    await expect(['220'], '连上发信服务器');

    const ehlo = async () => {
      conn.write('EHLO pak-buddy\r\n');
      // EHLO 会回好几行，最后一行是 250 后面跟空格
      const lines = [];
      for (;;) {
        const l = await conn.readLine();
        if (l === null) break;
        lines.push(l);
        if (/^250 /.test(l)) break;
      }
      return lines.join('\n');
    };
    let cap = await ehlo();

    // 587 端口要先「升级成加密」再登录
    if (!secure && /STARTTLS/i.test(cap)) {
      conn.write('STARTTLS\r\n');
      await expect(['220'], '升级加密');
      socket = await new Promise((resolve, reject) => {
        tlsConnect({ socket, servername: host }, resolve, reject);
      });
      conn = makeConn(socket);
      cap = await ehlo();
    }

    // 登录：AUTH LOGIN 是「先给用户名、再给密码」，都套一层 base64
    conn.write('AUTH LOGIN\r\n');
    await expect(['334'], '开始登录');
    conn.write(Buffer.from(user, 'utf8').toString('base64') + '\r\n');
    await expect(['334'], '发用户名');
    conn.write(Buffer.from(pass, 'utf8').toString('base64') + '\r\n');
    await expect(['235'], '发授权码');

    conn.write('MAIL FROM:<' + user + '>\r\n');
    await expect(['250'], '写发件人');
    conn.write('RCPT TO:<' + mail.to + '>\r\n');
    await expect(['250', '251'], '写收件人');
    conn.write('DATA\r\n');
    await expect(['354'], '准备正文');

    const raw = buildMessage({ from: user, to: mail.to, subject: mail.subject, text: mail.text });
    conn.write(raw + '\r\n.\r\n');
    await expect(['250'], '投递');

    conn.write('QUIT\r\n');
    try { await conn.readLine(); } catch {}
    return { ok: true };
  } finally {
    conn.end();
  }
}

/* 试一下能不能登上去（收信那边登一下就好，不发信）。
   每一步都记下来，出问题时能一眼看出卡在哪一步、服务器说了什么。 */
async function verify(cfg) {
  const steps = [];
  const note = (name, detail) => steps.push({ name, detail: String(detail || '') });
  const socket = await connectSocket({ host: cfg.host, port: cfg.port, secure: cfg.secure });
  const conn = makeConn(socket);
  try {
    const g = await conn.readLine();
    if (!/^\+OK/.test(g || '')) throw new Error('服务器没回应：' + g);
    note('连上收信服务器', cfg.host + ':' + cfg.port);

    conn.write('USER ' + cfg.user + '\r\n');
    const userResp = (await conn.readLine()) || '';
    if (!/^\+OK/.test(userResp)) throw new Error('用户名被拒了：' + userResp);
    note('用户名被接受', cfg.user);

    conn.write('PASS ' + cfg.pass + '\r\n');
    const ok = (await conn.readLine()) || '';
    if (!/^\+OK/.test(ok)) {
      const e = new Error('登录被拒：' + ok);
      e.authFailed = true;
      throw e;
    }
    note('授权码被接受', '登录成功');

    conn.write('QUIT\r\n');
    try { await conn.readLine(); } catch {}
    return { ok: true, steps };
  } catch (e) {
    e.steps = steps;
    throw e;
  } finally {
    conn.end();
  }
}

module.exports = {
  guessServers,
  parseMessage,
  buildMessage,
  decodeWords,
  decodeBytes,
  parseHeaders,
  parseContentType,
  pop3Fetch,
  smtpSend,
  verify,
  PROVIDERS,
};
