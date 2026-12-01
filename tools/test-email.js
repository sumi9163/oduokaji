/* 邮件自测：不开界面、不碰真邮箱。
   前半段测「拆信」（各种编码、分块、折行），
   后半段自己搭两个假的邮件服务器，跑通「收信 / 发信」整条路。
   跑法：node tools/test-email.js */
const net = require('net');
const E = require('../email');

let pass = 0, fail = 0;
function ok(cond, label) {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- 一、拆信 ---------- */
console.log('\n【拆信】');

// 1. 猜服务器
const g1 = E.guessServers('someone@qq.com');
ok(g1 && g1.pop.host === 'pop.qq.com' && g1.pop.port === 995, 'qq 邮箱能猜到 POP 地址');
ok(g1 && g1.smtp.port === 465, 'qq 邮箱能猜到 SMTP 地址');
const g2 = E.guessServers('a@163.com');
ok(g2 && g2.smtp.host === 'smtp.163.com', '163 邮箱能猜到 SMTP 地址');
ok(E.guessServers('a@outlook.com').smtp.port === 587, 'outlook 用的是 587 端口');
ok(E.guessServers('a@某个没听过的域名.cn') === null, '不认识的邮箱猜不出来（返回 null）');

// 2. 头折行 + 同名字段
const hh = E.parseHeaders('Subject: hello\r\n world\r\nReceived: a\r\nReceived: b');
ok(hh.subject === 'hello world', '折行的头能接起来');
ok(hh.received === 'a, b', '同名的头会拼在一起');

// 3. Content-Type 拆解
const ct = E.parseContentType('multipart/mixed; boundary="abc_123"; charset=UTF-8');
ok(ct.type === 'multipart/mixed' && ct.params.boundary === 'abc_123', 'Content-Type 能拆出类型和参数');

// 4. =?UTF-8?B?..?= 中文标题
const sub = E.decodeWords('=?UTF-8?B?' + Buffer.from('你好呀', 'utf8').toString('base64') + '?=');
ok(sub === '你好呀', 'base64 编码的中文标题能解出来');

// 5. =?GBK?B?..?= —— 老邮箱爱用 GBK
const gbkTitle = E.decodeWords('=?GBK?B?' + Buffer.from([0xC4, 0xE3, 0xBA, 0xC3]).toString('base64') + '?=');
ok(gbkTitle === '你好', 'GBK 编码的中文标题能解出来');

// 6. Q 编码的中文
const qTitle = E.decodeWords('=?UTF-8?Q?=E4=BD=A0=E5=A5=BD?=');
ok(qTitle === '你好', 'Q 编码的中文能解出来');

// 7. 纯英文标题不动
ok(E.decodeWords('Hello World') === 'Hello World', '纯英文标题保持原样');

// 8. 一整封简单信（UTF-8 + base64 正文）
const simple = [
  'From: =?UTF-8?B?' + Buffer.from('小明', 'utf8').toString('base64') + '?= <xiaoming@163.com>',
  'To: me@qq.com',
  'Subject: =?UTF-8?B?' + Buffer.from('吃饭了吗', 'utf8').toString('base64') + '?=',
  'Content-Type: text/plain; charset=UTF-8',
  'Content-Transfer-Encoding: base64',
  '',
  Buffer.from('还没吃，你呢？', 'utf8').toString('base64'),
].join('\r\n');
const m1 = E.parseMessage(simple);
ok(m1.from === 'xiaoming@163.com', '能抠出发件人邮箱');
ok(m1.fromName === '小明', '能抠出发件人名字');
ok(m1.subject === '吃饭了吗', '标题正确');
ok(m1.text === '还没吃，你呢？', '正文正确');

// 9. GBK + quoted-printable 的正文（很多国内邮箱的老格式）
const gbkBody = '=C4=E3=BA=C3=D1=BD';   // 「你好呀」的 GBK + QP
const gbkMail = [
  'From: a@163.com',
  'Subject: test',
  'Content-Type: text/plain; charset="gb2312"',
  'Content-Transfer-Encoding: quoted-printable',
  '',
  gbkBody,
].join('\r\n');
const m2 = E.parseMessage(gbkMail);
ok(m2.text === '你好呀', 'GBK + quoted-printable 的正文能解出来');

// 10. QP 的续行（行尾一个 = 表示下一行接着）
const contMail = [
  'Content-Type: text/plain; charset=UTF-8',
  'Content-Transfer-Encoding: quoted-printable',
  '',
  'Hello=20Wor',
  'ld',
].join('\r\n');
ok(E.parseMessage(contMail).text.replace(/\n/g, '') === 'Hello World', 'QP 的续行能拼起来');

// 11. 分块邮件：优先拿纯文本那份
const B = 'BOUND123';
const multi = [
  'From: a@qq.com',
  'Subject: multi',
  'Content-Type: multipart/alternative; boundary="' + B + '"',
  '',
  '--' + B,
  'Content-Type: text/plain; charset=UTF-8',
  'Content-Transfer-Encoding: base64',
  '',
  Buffer.from('这是纯文本那份', 'utf8').toString('base64'),
  '--' + B,
  'Content-Type: text/html; charset=UTF-8',
  'Content-Transfer-Encoding: base64',
  '',
  Buffer.from('<p>这是html那份</p>', 'utf8').toString('base64'),
  '--' + B + '--',
].join('\r\n');
ok(E.parseMessage(multi).text === '这是纯文本那份', '分块邮件优先用纯文本那份');

// 12. 只有 html 的分块邮件 → 自动转成纯文本
const multi2 = [
  'Subject: htmlonly',
  'Content-Type: multipart/alternative; boundary="' + B + '"',
  '',
  '--' + B,
  'Content-Type: text/html; charset=UTF-8',
  'Content-Transfer-Encoding: base64',
  '',
  Buffer.from('<div>你好<br>世界</div>', 'utf8').toString('base64'),
  '--' + B + '--',
].join('\r\n');
const m3 = E.parseMessage(multi2);
ok(m3.text.includes('你好') && m3.text.includes('世界') && !m3.text.includes('<'), 'html 正文能转成纯文字');

// 13. 不认识的编码也不能崩
const weird = ['Content-Type: text/plain; charset=x-unknown-enc', '', 'just text'].join('\r\n');
ok(E.parseMessage(weird).text === 'just text', '不认识的编码不会崩，至少把英文读出来');

/* ---------- 二、拼信 + 再拆开，得一模一样 ---------- */
console.log('\n【拼信 → 再拆开】');
const built = E.buildMessage({
  from: 'me@qq.com', to: 'friend@163.com',
  subject: '来自桌宠的消息',
  text: '你好呀\n第二行',
});
const rt = E.parseMessage(built);
ok(rt.from === 'me@qq.com' && rt.to === 'friend@163.com', '拼出来的信，收发件人对得上');
ok(rt.subject === '来自桌宠的消息', '中文标题拼了再拆不丢字');
ok(rt.text === '你好呀\n第二行', '正文拼了再拆不丢字（含换行）');
// 发出去的信要盖「小宠物」戳，收信时靠它把普通邮件挡在外面
ok(rt.pak === true, '拼出来的信带着「小宠物」标记');
const plain = E.parseMessage('From: ad@shop.com\r\nSubject: 促销\r\n\r\n买买买');
ok(plain.pak === false, '普通邮件不会被当成小宠物的消息');

async function main() {
/* ---------- 三、搭两个假邮件服务器，跑通收发 ---------- */
console.log('\n【收信 / 发信（假服务器）】');

// 假的 POP3 服务器：手上有两封信，一封 UTF-8、一封 GBK
// 注意：一次网络包可能带好几行，得先攒起来排队，不能收到一行就把后面的丢了
function makeLineReader(sock) {
  let buf = Buffer.alloc(0);
  const queue = [];      // 已经切好、还没人取的行
  const waiting = [];    // 等着要行的人
  function drain() {
    let i;
    while (waiting.length && (i = buf.indexOf(0x0a)) >= 0) {
      const line = buf.slice(0, i).toString('latin1').replace(/\r$/, '');
      buf = buf.slice(i + 1);
      waiting.shift()(line);
    }
  }
  sock.on('data', (d) => { buf = Buffer.concat([buf, d]); drain(); });
  sock.on('close', () => { while (waiting.length) waiting.shift()(null); });
  return () => new Promise((resolve) => { waiting.push(resolve); drain(); });
}

const MAIL1 = [
  'From: =?UTF-8?B?' + Buffer.from('小明', 'utf8').toString('base64') + '?= <xiaoming@163.com>',
  'Subject: =?UTF-8?B?' + Buffer.from('第一封', 'utf8').toString('base64') + '?=',
  'Content-Type: text/plain; charset=UTF-8',
  'Content-Transfer-Encoding: base64',
  '',
  Buffer.from('第一封的内容', 'utf8').toString('base64'),
].join('\r\n');

const MAIL2 = [
  'From: xiaohong@qq.com',
  'Subject: second',
  'Content-Type: text/plain; charset=gb2312',
  'Content-Transfer-Encoding: quoted-printable',
  '',
  '=B5=DA=B6=FE=B7=E2',      // 「第二封」的 GBK
].join('\r\n');

const popServer = net.createServer((sock) => {
  const readLine = makeLineReader(sock);
  let deleted = new Set();
  (async () => {
    sock.write('+OK fake pop3 ready\r\n');
    for (;;) {
      const line = await readLine();
      if (line === null) break;
      const up = line.toUpperCase();
      if (up.startsWith('USER')) { sock.write('+OK\r\n'); continue; }
      if (up.startsWith('PASS')) { sock.write('+OK\r\n'); continue; }
      if (up.startsWith('UIDL')) {
        sock.write('+OK\r\n1 uid-aaa\r\n2 uid-bbb\r\n.\r\n');
        continue;
      }
      if (up.startsWith('RETR')) {
        const n = line.split(/\s+/)[1];
        const raw = n === '1' ? MAIL1 : MAIL2;
        sock.write('+OK\r\n' + raw + '\r\n.\r\n');
        continue;
      }
      if (up.startsWith('DELE')) { deleted.add(line.split(/\s+/)[1]); sock.write('+OK\r\n'); continue; }
      if (up.startsWith('QUIT')) { sock.write('+OK bye\r\n'); sock.end(); break; }
      sock.write('-ERR unknown\r\n');
    }
  })();
});
await new Promise((r) => popServer.listen(0, '127.0.0.1', r));
const popPort = popServer.address().port;

const got = await E.pop3Fetch({ host: '127.0.0.1', port: popPort, secure: false, user: 'me@qq.com', pass: 'code' });
ok(got.length === 2, '能一次收下两封信');
ok(got[0] && got[0].subject === '第一封' && got[0].fromName === '小明', '第一封（UTF-8）拆对了');
ok(got[0] && got[0].text === '第一封的内容', '第一封的正文对');
ok(got[1] && got[1].text === '第二封', '第二封（GBK）的正文对');
ok(got[0] && got[0].uid === 'uid-aaa', '每封信带上了唯一编号（用来去重）');

// 第二遍：跳过见过的编号，应该一封都不拿
const again = await E.pop3Fetch({ host: '127.0.0.1', port: popPort, secure: false, user: 'me@qq.com', pass: 'code' },
  { skipUids: ['uid-aaa', 'uid-bbb'] });
ok(again.length === 0, '见过编号的信不会重复收');

// 错的授权码要能报错
const badPop = net.createServer((sock) => {
  const readLine = makeLineReader(sock);
  (async () => {
    sock.write('+OK ready\r\n');
    for (;;) {
      const line = await readLine();
      if (line === null) break;
      if (line.toUpperCase().startsWith('PASS')) { sock.write('-ERR bad auth\r\n'); continue; }
      if (line.toUpperCase().startsWith('QUIT')) { sock.end(); break; }
      sock.write('+OK\r\n');
    }
  })();
});
await new Promise((r) => badPop.listen(0, '127.0.0.1', r));
const badPort = badPop.address().port;
let badErr = '';
let badAuthFlag = false;
try {
  await E.pop3Fetch({ host: '127.0.0.1', port: badPort, secure: false, user: 'a@b.com', pass: 'nope' });
} catch (e) { badErr = e.message; badAuthFlag = !!e.authFailed; }
ok(badErr.includes('登录被拒') && badErr.includes('bad auth'), '登录被拒时把服务器原话带出来');
ok(badAuthFlag === true, '登录被拒会打上标记（上层据此停止反复重试）');

// 网络错误（连不上）不该被当成登录问题，否则会误停
let netErr = null;
try {
  await E.pop3Fetch({ host: '127.0.0.1', port: 1, secure: false, user: 'a@b.com', pass: 'x' });
} catch (e) { netErr = e; }
ok(netErr && !netErr.authFailed, '连不上服务器不会被误判成「登录失败」');

// 假的 SMTP 服务器：把收到的东西存下来
let sentRaw = '';
let sentUser = '', sentPass = '';
const smtpServer = net.createServer((sock) => {
  const readLine = makeLineReader(sock);
  let inData = false;
  (async () => {
    sock.write('220 fake smtp\r\n');
    for (;;) {
      const line = await readLine();
      if (line === null) break;
      if (inData) {
        if (line === '.') { inData = false; sock.write('250 queued\r\n'); continue; }
        sentRaw += line + '\n';
        continue;
      }
      const up = line.toUpperCase();
      if (up.startsWith('EHLO')) { sock.write('250-fake\r\n250 OK\r\n'); continue; }
      if (up.startsWith('AUTH LOGIN')) { sock.write('334 VXNlcm5hbWU6\r\n'); continue; }
      if (up.startsWith('MAIL FROM')) { sock.write('250 ok\r\n'); continue; }
      if (up.startsWith('RCPT TO')) { sock.write('250 ok\r\n'); continue; }
      if (up.startsWith('DATA')) { inData = true; sock.write('354 go\r\n'); continue; }
      if (up.startsWith('QUIT')) { sock.write('221 bye\r\n'); sock.end(); break; }
      // 第一次 base64 是用户名，第二次是密码
      if (!sentUser) { sentUser = Buffer.from(line, 'base64').toString('utf8'); sock.write('334 UGFzc3dvcmQ6\r\n'); continue; }
      if (!sentPass) { sentPass = Buffer.from(line, 'base64').toString('utf8'); sock.write('235 ok\r\n'); continue; }
      sock.write('250 ok\r\n');
    }
  })();
});
await new Promise((r) => smtpServer.listen(0, '127.0.0.1', r));
const smtpPort = smtpServer.address().port;

const sr = await E.smtpSend(
  { host: '127.0.0.1', port: smtpPort, secure: false, user: 'me@qq.com', pass: 'authcode123' },
  { to: 'friend@163.com', subject: '标题中文', text: '正文中文\n第二行' }
);
ok(sr.ok === true, '发信能走完整个流程');
ok(sentUser === 'me@qq.com' && sentPass === 'authcode123', '登录用的用户名和授权码传对了');
const parsedSent = E.parseMessage(sentRaw.replace(/\n/g, '\r\n'));
ok(parsedSent.to === 'friend@163.com', '发出去的信收件人正确');
ok(parsedSent.subject === '标题中文', '发出去的中文标题没坏');
ok(parsedSent.text === '正文中文\n第二行', '发出去的中文正文没坏');

// 登录检查
const vr = await E.verify({ host: '127.0.0.1', port: popPort, secure: false, user: 'me@qq.com', pass: 'code' });
ok(vr.ok === true, '「测试连接」能连上');
ok(Array.isArray(vr.steps) && vr.steps.length === 3, '「测试连接」把每一步都记下来了（连上 / 用户名 / 授权码）');

// 登录失败时，也要把「走到哪一步了」带回来
let badSteps = null;
try {
  await E.verify({ host: '127.0.0.1', port: badPort, secure: false, user: 'a@b.com', pass: 'nope' });
} catch (e) { badSteps = e.steps; }
ok(Array.isArray(badSteps) && badSteps.length === 2, '登录失败时能看出卡在「授权码」这一步');

popServer.close();
smtpServer.close();
badPop.close();

/* ---------- 四、证书链拼不齐时要能自动放行 ---------- */
console.log('\n【证书链拼不齐（像 QQ 邮箱那样）】');
{
  const tls = require('tls');
  const cp = require('child_process');
  const os = require('os');
  const fs = require('fs');
  const path = require('path');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'paktls-'));
  const run = (args) => cp.execFileSync('openssl', args, { cwd: tmp, stdio: 'pipe' });

  // 造一个「假的中级证书局」+ 用它的 key 签一份服务器证书（只发服务器证书，不发中级证书）
  run(['genrsa', '-out', 'ca.key', '2048']);
  run(['req', '-x509', '-new', '-key', 'ca.key', '-days', '2', '-subj', '/CN=Fake Middle CA', '-out', 'ca.crt']);
  run(['genrsa', '-out', 'srv.key', '2048']);
  run(['req', '-new', '-key', 'srv.key', '-subj', '/CN=127.0.0.1', '-out', 'srv.csr']);
  run(['x509', '-req', '-in', 'srv.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial',
       '-days', '2', '-out', 'srv.crt']);
  const srvKey = fs.readFileSync(path.join(tmp, 'srv.key'));
  const srvCrt = fs.readFileSync(path.join(tmp, 'srv.crt'));

  const tlsSrv = tls.createServer({ key: srvKey, cert: srvCrt }, (s) => {
    s.write('+OK ready\r\n');       // 真服务器一连上就会先打招呼
    s.on('data', (d) => {
      const t = d.toString();
      if (/^USER/i.test(t)) s.write('+OK\r\n');
      else if (/^PASS/i.test(t)) s.write('+OK\r\n');
      else if (/^UIDL/i.test(t)) s.write('+OK\r\n.\r\n');
      else if (/^QUIT/i.test(t)) { s.write('+OK bye\r\n'); s.end(); }
      else s.write('+OK\r\n');
    });
  });
  await new Promise((r) => tlsSrv.listen(0, '127.0.0.1', r));
  const tlsPort = tlsSrv.address().port;

  // 直接验一次，确认这份证书真的「拼不齐」（不是我们的测试造错了）
  const direct = await new Promise((resolve) => {
    const s = tls.connect({ host: '127.0.0.1', port: tlsPort, servername: '127.0.0.1' });
    s.once('secureConnect', () => { s.destroy(); resolve('ok'); });
    s.once('error', (e) => { s.destroy(); resolve(e.code || e.message); });
  });
  ok(direct !== 'ok', '这份证书直接连是验不过的（模拟成立）');

  // 走我们的代码：应当自动降级、连上
  let relErr = '';
  let relOk = false;
  try {
    const r = await E.verify({ host: '127.0.0.1', port: tlsPort, secure: true, user: 'a@b.com', pass: 'c' });
    relOk = r.ok === true;
  } catch (e) { relErr = e.message; }
  ok(relOk, '证书拼不齐时能自动放行、正常登入' + (relOk ? '' : '（' + relErr + '）'));

  tlsSrv.close();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);

}

main().catch((e) => { console.error(e); process.exit(1); });
