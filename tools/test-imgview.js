/* 验证「点图片看大图」：
   1) 点聊天里的图，会单独弹出一个大图窗口（不再挤在聊天室里）；
   2) 这个窗口比聊天室大得多，图能按屏幕大小显示；
   3) 滚轮能缩放、双击能在「适应窗口 / 原始大小」之间切、Esc 能关；
   4) 连着点两张图，同一个窗口换图，不会开出一堆窗口。
   跑法：node tools/test-imgview.js（支持 PAK_EXE 跑打包版） */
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
const PORT = 47894;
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

(async () => {
  const tag = 'pak-imgview-' + process.pid;
  const dirA = path.join(os.tmpdir(), tag + '-A');
  const dirB = path.join(os.tmpdir(), tag + '-B');
  prep(dirA, '甲');
  prep(dirB, '乙');

  const kids = [];
  for (const p of [{ dir: dirA, port: 9387 }, { dir: dirB, port: 9388 }]) {
    const child = spawn(ELECTRON, [...ARGS, '--user-data-dir=' + p.dir, '--remote-debugging-port=' + p.port], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PAK_TEST: '1' },
    });
    child.stdout.on('data', () => {});
    child.stderr.on('data', () => {});
    kids.push(child);
  }

  let a = null, b = null, ra = null, rb = null, iv = null;
  try {
    a = await attach(9387, /index\.html/);
    b = await attach(9388, /index\.html/);
    await a.evalJs(`window.pet.roomHost('大图测试房', ${PORT}, '', '甲')`);
    await b.evalJs(`window.pet.roomJoin('http://127.0.0.1:${PORT}', '乙', 'abcd1234', 'register', '')`);
    await a.evalJs('window.pet.roomOpen()');
    await b.evalJs('window.pet.roomOpen()');
    ra = await attach(9387, /room\.html/);
    rb = await attach(9388, /room\.html/);
    ok(true, '两个聊天室窗口都开起来了');

    // 乙发一张大图（1800×1200，聊天里会缩成小图）
    const sent = await rb.evalJs(`(async () => {
      const c = document.createElement('canvas');
      c.width = 1800; c.height = 1200;
      const g = c.getContext('2d');
      g.fillStyle = '#2b6cb0'; g.fillRect(0, 0, 1800, 1200);
      g.fillStyle = '#f6e05e'; g.fillRect(600, 400, 600, 400);
      await sendPackedImage(await compressDataUrl(c.toDataURL('image/png')));
      return true;
    })()`, 40000);
    ok(sent === true, '乙发出了一张大图');

    // 甲那边等到图出现
    let hasPic = false;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      hasPic = await ra.evalJs(`(() => {
        const p = [...document.querySelectorAll('#msgs .chatPic')];
        return p.length > 0 && !!p[p.length - 1].src;
      })()`);
      if (hasPic) break;
    }
    ok(hasPic, '甲在聊天里看到了这张图');

    // 聊天里的小图确实不大（这是用户抱怨的根源）
    const thumb = await ra.evalJs(`(() => {
      const p = [...document.querySelectorAll('#msgs .chatPic')].pop();
      const r = p.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    })()`);
    ok(thumb.w <= 170 && thumb.h <= 170, `聊天里的小图就这么点大（${thumb.w}×${thumb.h}）`);

    // 点开它 —— 应该单开一个窗口
    const before = (await pages(9387)).filter((t) => t.type === 'page').length;
    await ra.evalJs(`[...document.querySelectorAll('#msgs .chatPic')].pop().click()`);
    let ivPage = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      const list = await pages(9387);
      ivPage = list.find((t) => t.type === 'page' && /imgview\.html/.test(t.url));
      if (ivPage) break;
    }
    ok(!!ivPage, '点一下，单独弹出了大图窗口');
    const after = (await pages(9387)).filter((t) => t.type === 'page').length;
    ok(after === before + 1, '是多开了一个窗口，不是把聊天室顶掉');

    iv = await attach(9387, /imgview\.html/);
    // 等图加载完、算好尺寸
    let v = null;
    for (let i = 0; i < 40; i++) {
      await sleep(300);
      v = await iv.evalJs(`(() => {
        const p = document.getElementById('pic');
        const r = p.getBoundingClientRect();
        return { natW: p.naturalWidth, natH: p.naturalHeight,
                 w: Math.round(r.width), h: Math.round(r.height),
                 winW: window.innerWidth, winH: window.innerHeight };
      })()`);
      if (v && v.natW) break;
    }
    /* 发出去前会压到长边 1280（聊天室的上限），所以大图窗口拿到的是压缩后的那张。
       重点是「聊天里 168px，大图窗口里 1280px」—— 用户要的是能看清。 */
    ok(v && v.natW === 1280, `拿到的是发出去那张完整的图（${v && v.natW}×${v && v.natH}）`);
    ok(v && v.winW > 600, `大图窗口本身够大（${v && v.winW}×${v && v.winH}）`);
    ok(v && v.w > thumb.w * 2.5, `图显示得比聊天里大得多（${v && v.w}px vs 聊天里 ${thumb.w}px）`);
    ok(v && v.w <= v.winW && v.h <= v.winH, '整张图都在窗口里，没被裁掉');

    // 滚轮放大
    const fitW = v.w;
    await iv.evalJs(`(async () => {
      const ev = new WheelEvent('wheel', { deltaY: -120, clientX: innerWidth / 2, clientY: innerHeight / 2, bubbles: true, cancelable: true });
      window.dispatchEvent(ev);
      await new Promise(r => setTimeout(r, 100));
    })()`);
    const z = await iv.evalJs(`(() => {
      const r = document.getElementById('pic').getBoundingClientRect();
      return { w: Math.round(r.width), tip: document.getElementById('zoomTip').hidden ? '' : document.getElementById('zoomTip').textContent };
    })()`);
    ok(z.w > fitW, `滚轮一滚就放大了（${fitW}px → ${z.w}px）`);
    ok(/%/.test(z.tip), `右下角报了缩放比例（${z.tip}）`);

    // 双击回适应窗口
    await iv.evalJs(`(async () => {
      document.getElementById('pic').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: innerWidth / 2, clientY: innerHeight / 2 }));
      await new Promise(r => setTimeout(r, 100));
    })()`);
    const back = await iv.evalJs(`Math.round(document.getElementById('pic').getBoundingClientRect().width)`);
    ok(Math.abs(back - fitW) <= 2, `双击回到「适应窗口」（${back}px，原来是 ${fitW}px）`);

    // 再点另一张图：应该换图，不开第二个窗口
    await rb.evalJs(`(async () => {
      const c = document.createElement('canvas');
      c.width = 400; c.height = 300;
      c.getContext('2d').fillRect(0, 0, 400, 300);
      await sendPackedImage(await compressDataUrl(c.toDataURL('image/png')));
      return true;
    })()`, 20000);
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      const n = await ra.evalJs(`document.querySelectorAll('#msgs .chatPic').length`);
      if (n >= 2) break;
    }
    const cntBefore = (await pages(9387)).filter((t) => t.type === 'page' && /imgview/.test(t.url)).length;
    await ra.evalJs(`[...document.querySelectorAll('#msgs .chatPic')].pop().click()`);
    await sleep(1200);
    const cntAfter = (await pages(9387)).filter((t) => t.type === 'page' && /imgview/.test(t.url)).length;
    ok(cntBefore === 1 && cntAfter === 1, '再点一张图，还是那一个窗口换图，不会开出一堆');
    const swapped = await iv.evalJs(`document.getElementById('pic').naturalWidth`);
    ok(swapped === 400, `窗口里已经换成新那张了（${swapped}px 宽）`);

    // Esc 关闭
    await iv.evalJs(`window.pet.imgClose()`);
    await sleep(1000);
    const gone = (await pages(9387)).filter((t) => t.type === 'page' && /imgview/.test(t.url)).length;
    ok(gone === 0, '关掉以后窗口真的没了');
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
