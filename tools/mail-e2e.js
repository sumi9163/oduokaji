/* 端到端试一遍「邮件消息」：
   自己搭假的收信 / 发信服务器，把桌宠真正启动起来（用一份独立的存档目录，
   不碰你现在开着的那个），看它能不能自己把朋友发来的信收进来。
   跑法：node tools/mail-e2e.js */
const net = require('net');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 一次网络包可能带好几行，得先攒起来排队
function makeLineReader(sock) {
  let buf = Buffer.alloc(0);
  const waiting = [];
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
  return () => new Promise((r) => { waiting.push(r); drain(); });
}

const FRIEND = 'laowang@163.com';     // 有备注的好友
const FRIEND2 = 'xiaohong@163.com';   // 没备注的好友
const STRANGER = 'newbie@163.com';    // 桌宠发的，但还没加进好友名单
const SPAM = 'spam@ad.com';           // 陌生人，且不是桌宠发的

// 拼一封假信。pak=true 就盖上「小宠物」戳（跟真程序发信时一样）
function makeMail(from, fromName, subject, text, pak, date) {
  const head = [
    'From: =?UTF-8?B?' + Buffer.from(fromName, 'utf8').toString('base64') + '?= <' + from + '>',
    'To: me@qq.com',
    'Subject: =?UTF-8?B?' + Buffer.from(subject, 'utf8').toString('base64') + '?=',
    'Date: ' + (date || new Date().toUTCString()),
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
  ];
  if (pak) head.push('X-Pak-Buddy: 1');
  head.push('', Buffer.from(text, 'utf8').toString('base64'));
  return head.join('\r\n');
}

// 邮箱里躺着四封：两封好友的桌宠发的、一封还没加好友的桌宠发的、一封广告
const MAILS = [
  // 发送时间故意错开，验证收件箱是按「信的发送时间」排，而不是按收信时间
  { uid: 'uid-friend-1', raw: makeMail(FRIEND, '老王', '来自桌宠的消息', '晚上一起吃饭不？', true, 'Mon, 12 Oct 2026 18:00:00 +0800') },
  { uid: 'uid-friend-2', raw: makeMail(FRIEND2, '小红', '来自桌宠的消息', '在吗', true, 'Mon, 12 Oct 2026 19:00:00 +0800') },
  { uid: 'uid-stranger-1', raw: makeMail(STRANGER, '新同学', '来自桌宠的消息', '我也来啦', true, 'Mon, 12 Oct 2026 20:00:00 +0800') },
  { uid: 'uid-spam-1', raw: makeMail(SPAM, '大促销', '全场五折', '买买买', false) },
];

(async () => {
  // 假的收信服务器：三封信，取走后就删掉
  const alive = MAILS.map(() => true);
  const pop = net.createServer((sock) => {
    const readLine = makeLineReader(sock);
    (async () => {
      sock.write('+OK fake pop3\r\n');
      for (;;) {
        const line = await readLine();
        if (line === null) break;
        const up = line.toUpperCase();
        if (up.startsWith('USER') || up.startsWith('PASS')) { sock.write('+OK\r\n'); continue; }
        if (up.startsWith('UIDL')) {
          const rows = MAILS.map((m, i) => (alive[i] ? (i + 1) + ' ' + m.uid : null)).filter(Boolean);
          sock.write('+OK\r\n' + (rows.length ? rows.join('\r\n') + '\r\n' : '') + '.\r\n');
          continue;
        }
        if (up.startsWith('RETR')) {
          const n = parseInt(line.slice(4).trim(), 10);
          const m = MAILS[n - 1];
          sock.write(m && alive[n - 1] ? '+OK\r\n' + m.raw + '\r\n.\r\n' : '-ERR gone\r\n');
          continue;
        }
        if (up.startsWith('DELE')) {
          const n = parseInt(line.slice(4).trim(), 10);
          if (MAILS[n - 1]) alive[n - 1] = false;
          sock.write('+OK\r\n');
          continue;
        }
        if (up.startsWith('QUIT')) { sock.write('+OK bye\r\n'); sock.end(); break; }
        sock.write('-ERR\r\n');
      }
    })().catch(() => {});
  });
  await new Promise((r) => pop.listen(0, '127.0.0.1', r));
  const popPort = pop.address().port;

  // 假的发信服务器
  let sentRaw = '';
  const smtp = net.createServer((sock) => {
    const readLine = makeLineReader(sock);
    let inData = false, gotUser = false;
    (async () => {
      sock.write('220 fake smtp\r\n');
      for (;;) {
        const line = await readLine();
        if (line === null) break;
        if (inData) { if (line === '.') { inData = false; sock.write('250 queued\r\n'); } else sentRaw += line + '\n'; continue; }
        const up = line.toUpperCase();
        if (up.startsWith('EHLO')) { sock.write('250-fake\r\n250 OK\r\n'); continue; }
        if (up.startsWith('AUTH LOGIN')) { sock.write('334 VXNlcm5hbWU6\r\n'); continue; }
        if (up.startsWith('MAIL FROM') || up.startsWith('RCPT TO')) { sock.write('250 ok\r\n'); continue; }
        if (up.startsWith('DATA')) { inData = true; sock.write('354 go\r\n'); continue; }
        if (up.startsWith('QUIT')) { sock.write('221 bye\r\n'); sock.end(); break; }
        if (!gotUser) { gotUser = true; sock.write('334 UGFzc3dvcmQ6\r\n'); continue; }
        sock.write('235 ok\r\n');
      }
    })().catch(() => {});
  });
  await new Promise((r) => smtp.listen(0, '127.0.0.1', r));
  const smtpPort = smtp.address().port;

  // 独立的存档目录（不碰你正在用的那个）
  const dataDir = path.join(os.tmpdir(), 'pak-mail-e2e-' + process.pid);
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'pet-mail.json'), JSON.stringify({
    cfg: {
      address: 'me@qq.com', pass: 'authcode',
      pop: { host: '127.0.0.1', port: popPort, secure: false },
      smtp: { host: '127.0.0.1', port: smtpPort, secure: false },
    },
    // 好友列表：老王有备注，小红没备注
    friends: [{ email: FRIEND, name: '老王' }, { email: FRIEND2, name: '' }],
    seen: [], inbox: [], sent: [],
  }));

  console.log('假的邮件服务器起来了：收信 ' + popPort + '，发信 ' + smtpPort);
  console.log('存档目录：' + dataDir);

  // 启动桌宠（独立存档目录，不会跟正在用的那个打架）
  const child = spawn(ELECTRON, ['.', '--user-data-dir=' + dataDir], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});

  const mailFile = path.join(dataDir, 'pet-mail.json');
  const read = () => { try { return JSON.parse(fs.readFileSync(mailFile, 'utf8')); } catch { return {}; } };

  // 等它自己收一次信（第一次收信是启动后 1.5 秒）
  let d = {};
  for (let i = 0; i < 24; i++) {
    await sleep(500);
    d = read();
    if ((d.inbox || []).length > 0) break;
  }

  const inbox = d.inbox || [];
  ok(inbox.length === 3, '桌宠发的三封都收下了（广告那封被挡在外面）');
  const byFrom = (a) => inbox.find((m) => m.from === a) || {};
  const m1 = byFrom(FRIEND);
  const m2 = byFrom(FRIEND2);
  const m3 = byFrom(STRANGER);
  ok(!inbox.some((m) => m.from === SPAM), '普通邮件没进收件箱');
  ok(m1.from === FRIEND, '来信的发件人正确');
  ok(m1.fromName === '老王', '有备注的好友，显示的是备注名');
  ok(m1.text === '晚上一起吃饭不？', '正文（中文）解对了');
  ok(m2.fromName === '小红', '没备注的好友，用信里带的名字');
  ok(!!m3 && m3.text === '我也来啦', '还没加好友的桌宠发来的信也没丢（以前会被扔掉）');
  ok(m1.read === false, '新收的信默认是「未读」');
  ok(Array.isArray(d.seen) && d.seen.includes('uid-friend-1') && d.seen.includes('uid-spam-1'),
    '收过的信都记下了编号（含被过滤掉的），下次不会重复收');
  ok(!!m1.uid && m1.uid === 'uid-friend-1', '每条记录带着信的编号，用来防重复');
  ok(inbox[0].from === FRIEND && inbox[1].from === FRIEND2 && inbox[2].from === STRANGER,
    '收件箱按信自己的发送时间排序（18:00 → 19:00 → 20:00）');
  ok(m1.at === Date.parse('Mon, 12 Oct 2026 18:00:00 +0800'), '消息时间用的是信里的时间，不是收信时间');
  ok(alive.every((x) => x), '收完信后，服务器上的信一封都没删');
  ok(!d.lastError, '收信过程没报错');

  // 再等一轮，确认不会把同一封信收两遍
  const before = (read().inbox || []).length;
  await sleep(16000);
  const after = (read().inbox || []).length;
  ok(after === before, '同一封信不会被重复收进来（' + before + ' → ' + after + '）');

  child.kill();
  await sleep(800);
  pop.close();
  smtp.close();
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('端到端测试崩了：', e); process.exit(1); });
