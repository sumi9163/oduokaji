/* 验证表情包：
   1) 发消息那栏有笑脸按钮，点开面板，面板里能「加一张」；
   2) 加进来的表情会存在本机（重启程序还在）；
   3) 发出去以后，对方那边显示成小表情（不是照片大图）；
   4) 对方能对着这张表情点「存为表情」，存进自己的表情包 —— 这就是「存别人的」；
   5) 大图窗口右上角有个叉号，点一下能关。
   跑法：node tools/test-stickers.js（支持 PAK_EXE 跑打包版） */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const identity = require('../identity');
const vpet = require('../vpet');

const ROOT = path.join(__dirname, '..');
const PAK_EXE = process.env.PAK_EXE || '';
const ELECTRON = PAK_EXE || path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const ARGS = PAK_EXE ? [] : ['.'];
const PORT = 47895;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

async function pages(port) {
  try { return await (await fetch(`http://127.0.0.1:${port}/json`)).json(); }
  catch { return []; }
}

async function attach(port, re, timeoutMs = 30000) {
  let page = null;
  for (let i = 0; i < timeoutMs / 250; i++) {
    await sleep(250);
    const list = await pages(port);
    page = list.find((t) => t.type === 'page' && re.test(t.url));
    if (page) break;
  }
  if (!page) throw new Error('没等到页面（端口 ' + port + '，' + re + '）');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const send = (method, params, ms = 20000) => new Promise((res, rej) => {
    const i = ++id;
    const t = setTimeout(() => { pending.delete(i); rej(new Error('调试请求超时：' + method)); }, ms);
    pending.set(i, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  await new Promise((r) => (ws.onopen = r));
  await send('Runtime.enable');
  const evalJs = async (expr, ms = 20000) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, ms);
    if (r.result && r.result.exceptionDetails) {
      throw new Error('页面里报错：' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  return { evalJs, close: () => { try { ws.close(); } catch {} } };
}

function prep(dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  const id = identity.generate();
  fs.writeFileSync(path.join(dir, 'pet-identity.json'), JSON.stringify({ pub: id.pub, priv: id.priv }));
  fs.writeFileSync(path.join(dir, 'pet-room.json'), JSON.stringify({ lastName: name }));
  fs.writeFileSync(path.join(dir, 'pet-vpet.json'), JSON.stringify(vpet.adopt('cat', 'orange', '小橘')));
}

// 造一张带透明底的「表情」：蓝底上一张黄脸
const MAKE_STK = `(async () => {
  const c = document.createElement('canvas');
  c.width = 240; c.height = 240;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 240, 240);
  g.fillStyle = '#f6c945';
  g.beginPath(); g.arc(120, 120, 100, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#2b2118';
  g.beginPath(); g.arc(88, 100, 12, 0, Math.PI * 2); g.fill();
  g.beginPath(); g.arc(152, 100, 12, 0, Math.PI * 2); g.fill();
  g.lineWidth = 8; g.strokeStyle = '#2b2118';
  g.beginPath(); g.arc(120, 130, 46, 0.25 * Math.PI, 0.75 * Math.PI); g.stroke();
  return c.toDataURL('image/png');
})()`;

(async () => {
  const tag = 'pak-stk-' + process.pid;
  const dirA = path.join(os.tmpdir(), tag + '-A');
  const dirB = path.join(os.tmpdir(), tag + '-B');
  prep(dirA, '甲');
  prep(dirB, '乙');

  const kids = [];
  for (const p of [{ dir: dirA, port: 9397 }, { dir: dirB, port: 9398 }]) {
    const child = spawn(ELECTRON, [...ARGS, '--user-data-dir=' + p.dir, '--remote-debugging-port=' + p.port], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PAK_TEST: '1' },
    });
    child.stdout.on('data', () => {});
    child.stderr.on('data', () => {});
    kids.push(child);
  }

  let a = null, b = null, ra = null, rb = null, iv = null;
  try {
    a = await attach(9397, /index\.html/);
    b = await attach(9398, /index\.html/);
    await a.evalJs(`window.pet.roomHost('表情测试房', ${PORT}, '', '甲')`);
    await b.evalJs(`window.pet.roomJoin('http://127.0.0.1:${PORT}', '乙', 'abcd1234', 'register', '')`);
    await a.evalJs('window.pet.roomOpen()');
    await b.evalJs('window.pet.roomOpen()');
    ra = await attach(9397, /room\.html/);
    rb = await attach(9398, /room\.html/);
    ok(true, '两个聊天室窗口都开起来了');

    /* ---------- 1. 按钮和面板 ---------- */
    const ui = await ra.evalJs(`(() => {
      const btn = document.getElementById('stkBtn');
      const r = btn.getBoundingClientRect();
      return { has: !!btn, w: Math.round(r.width), visible: r.width > 0 && r.height > 0,
               panelHidden: document.getElementById('stkPanel').hidden };
    })()`);
    ok(ui.has && ui.visible, '发消息那栏有表情按钮，而且看得见');
    ok(ui.panelHidden, '一开始面板是收着的');

    await ra.evalJs(`document.getElementById('stkBtn').click()`);
    await sleep(400);
    const opened = await ra.evalJs(`(() => ({
      hidden: document.getElementById('stkPanel').hidden,
      on: document.getElementById('stkBtn').classList.contains('on'),
      empty: !document.getElementById('stkEmpty').hidden,
    }))()`);
    ok(opened.hidden === false, '点一下面板就摊开了');
    ok(opened.on === true, '按钮亮着，知道点哪儿能收起来');
    ok(opened.empty === true, '还没表情时给了提示，不是一片空白');

    /* ---------- 2. 加一张表情（走真实的压缩 + 存盘那条路） ---------- */
    const added = await ra.evalJs(`(async () => {
      const raw = await ${MAKE_STK};
      const r = await saveStickerFromData(raw, '小黄脸');
      return { r, count: document.querySelectorAll('#stkGrid .stkItem').length };
    })()`, 30000);
    ok(added.r && added.r.ok, '「加一张」把表情存下来了');
    ok(added.count === 1, `面板上出现了这张表情（${added.count} 格）`);
    const saved = JSON.parse(fs.readFileSync(path.join(dirA, 'pet-stickers.json'), 'utf8')).list;
    ok(saved.length === 1 && !!saved[0].thumb, '本机真的落盘了，还带缩略图');
    const files = fs.readdirSync(path.join(dirA, 'pet-stickers'));
    ok(files.length === 1, `表情文件也在（${files.join(',')}）`);

    /* ---------- 3. 发出去，对方当小表情显示 ---------- */
    await ra.evalJs(`document.querySelector('#stkGrid .stkItem').click()`);
    let got = null;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      got = await rb.evalJs(`(() => {
        const s = [...document.querySelectorAll('#msgs .chatStk')];
        const p = [...document.querySelectorAll('#msgs .chatPic')];
        if (!s.length) return null;
        const el = s[s.length - 1];
        const r = el.getBoundingClientRect();
        return { stk: s.length, pic: p.length, w: Math.round(r.width), h: Math.round(r.height),
                 src: !!el.src, bubbleStk: el.closest('.bubble').classList.contains('stk') };
      })()`);
      if (got && got.src) break;
    }
    ok(!!got, '乙收到了这张表情');
    ok(got && got.bubbleStk, '是按「表情」画的，没套照片那种白气泡');
    ok(got && got.w <= 140 && got.w > 0, `表情显示成小图（${got && got.w}×${got && got.h}）`);
    ok(got && got.pic === 0, '没有把它当成照片塞进照片那一套里');
    const panelClosed = await ra.evalJs(`document.getElementById('stkPanel').hidden`);
    ok(panelClosed === true, '发完面板自己收起来，不挡聊天');

    /* ---------- 4. 乙把甲的表情存下来 ---------- */
    const beforeSave = await rb.evalJs(`window.pet.stickerList()`);
    ok(Array.isArray(beforeSave) && beforeSave.length === 0, '乙这边本来没有表情');
    await rb.evalJs(`(() => {
      const s = [...document.querySelectorAll('#msgs .chatStk')].pop();
      s.closest('.picWrap').querySelector('.stkSave').click();
      return true;
    })()`);
    let mine = [];
    for (let i = 0; i < 40; i++) {
      await sleep(400);
      mine = await rb.evalJs(`window.pet.stickerList()`);
      if (mine && mine.length) break;
    }
    ok(mine && mine.length === 1, `乙把甲的表情存进自己的表情包了（${mine && mine.length} 张）`);
    ok(mine && mine[0] && !!mine[0].thumb, '存下来的也有缩略图，面板里看得见');
    const bFiles = fs.readdirSync(path.join(dirB, 'pet-stickers'));
    ok(bFiles.length === 1, '表情文件也复制到乙自己的电脑上了');

    // 乙再发回去：说明存下来的确实是能用的图
    await rb.evalJs(`document.getElementById('stkBtn').click()`);
    await sleep(300);
    const bGrid = await rb.evalJs(`document.querySelectorAll('#stkGrid .stkItem').length`);
    ok(bGrid === 1, '乙的面板里能看到这张');
    await rb.evalJs(`document.querySelector('#stkGrid .stkItem').click()`);
    let back = 0;
    for (let i = 0; i < 40; i++) {
      await sleep(400);
      back = await ra.evalJs(`document.querySelectorAll('#msgs .chatStk').length`);
      if (back >= 2) break;
    }
    ok(back >= 2, '乙把存下来的表情发回给甲，甲也收到了');

    /* ---------- 5. 大图窗口右上角的叉号 ---------- */
    await ra.evalJs(`(() => {
      const s = [...document.querySelectorAll('#msgs .chatStk')].pop();
      s.click();
      return true;
    })()`);
    let ivPage = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      ivPage = (await pages(9397)).find((t) => t.type === 'page' && /imgview\.html/.test(t.url));
      if (ivPage) break;
    }
    ok(!!ivPage, '点表情也能看大图');
    iv = await attach(9397, /imgview\.html/);
    const x = await iv.evalJs(`(() => {
      const b = document.getElementById('closeBtn');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { w: Math.round(r.width), right: Math.round(innerWidth - r.right), top: Math.round(r.top),
               winW: innerWidth, winH: innerHeight };
    })()`);
    ok(!!x && x.w >= 24, '右上角有个叉号');
    ok(!!x && x.right <= 20 && x.top <= 20, `叉号就在右上角（距右边 ${x && x.right}px，距顶 ${x && x.top}px）`);
    await iv.evalJs(`document.getElementById('closeBtn').click()`);
    await sleep(1000);
    const gone = (await pages(9397)).filter((t) => t.type === 'page' && /imgview/.test(t.url)).length;
    ok(gone === 0, '点叉号窗口就关了');
    iv = null;
  } finally {
    for (const c of [a, b, ra, rb, iv]) { if (c) c.close(); }
    for (const k of kids) { try { k.kill(); } catch {} }
    await sleep(800);
    for (const d of [dirA, dirB]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
  }

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('测试崩了：', e);
  process.exit(1);
});
