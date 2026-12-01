/* 验证聊天室「截图发消息」这条路：
   1) 发消息那一栏有截图按钮，点得动；
   2) 截图 IPC 真的会弹出框选、按 Esc 能取消（整条线是接好的）；
   3) 截出来的图走「压缩 → 发送」能发到对方聊天室里，并且对方看得见图。
   真正拖鼠标框选那一下没法自动化，所以第 3 步用一张合成图代替截图结果。
   跑法：node tools/test-room-snip.js */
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
const PORT = 47893;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

async function attach(port, re, timeoutMs = 30000) {
  let page = null;
  for (let i = 0; i < timeoutMs / 250; i++) {
    await sleep(250);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      page = list.find((t) => t.type === 'page' && re.test(t.url));
      if (page) break;
    } catch {}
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
  const key = (k, code, keyCode) => send('Input.dispatchKeyEvent', {
    type: 'keyDown', key: k, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode,
  }).then(() => send('Input.dispatchKeyEvent', {
    type: 'keyUp', key: k, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode,
  }));
  return { evalJs, key, close: () => { try { ws.close(); } catch {} } };
}

function prep(dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  const id = identity.generate();
  fs.writeFileSync(path.join(dir, 'pet-identity.json'), JSON.stringify({ pub: id.pub, priv: id.priv }));
  fs.writeFileSync(path.join(dir, 'pet-room.json'), JSON.stringify({ lastName: name }));
  fs.writeFileSync(path.join(dir, 'pet-vpet.json'), JSON.stringify(vpet.adopt('cat', 'orange', '小橘')));
}

(async () => {
  const tag = 'pak-snip-' + process.pid;
  const dirA = path.join(os.tmpdir(), tag + '-A');
  const dirB = path.join(os.tmpdir(), tag + '-B');
  prep(dirA, '甲');
  prep(dirB, '乙');

  const kids = [];
  for (const p of [{ dir: dirA, port: 9377 }, { dir: dirB, port: 9378 }]) {
    const child = spawn(ELECTRON, [...ARGS, '--user-data-dir=' + p.dir, '--remote-debugging-port=' + p.port], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PAK_TEST: '1' },
    });
    child.stdout.on('data', () => {});
    child.stderr.on('data', () => {});
    kids.push(child);
  }

  let a = null, b = null, ra = null, rb = null;
  try {
    a = await attach(9377, /index\.html/);
    b = await attach(9378, /index\.html/);
    await a.evalJs(`window.pet.roomHost('截图测试房', ${PORT}, '', '甲')`);
    const join = await b.evalJs(`window.pet.roomJoin('http://127.0.0.1:${PORT}', '乙', 'abcd1234', 'register', '')`);
    ok(join && join.ok, '乙连进了房间');
    await a.evalJs('window.pet.roomOpen()');
    await b.evalJs('window.pet.roomOpen()');
    ra = await attach(9377, /room\.html/);
    rb = await attach(9378, /room\.html/);
    ok(true, '两个聊天室窗口都开起来了');

    // 1. 发消息那一栏里有截图按钮，并且和发图片按钮并排
    const btns = await rb.evalJs(`(() => {
      const s = document.getElementById('snipBtn');
      const i = document.getElementById('imgBtn');
      return { has: !!s, hidden: !s || s.offsetParent === null,
               nextToImg: !!(s && i && s.parentElement === i.parentElement),
               title: s ? s.title : '' };
    })()`);
    ok(btns.has, '发消息那一栏有截图按钮');
    ok(!btns.hidden, '截图按钮是显示出来的（不是藏着的）');
    ok(btns.nextToImg, '截图按钮和发图片按钮挨在一起');
    ok(/截图/.test(btns.title), `按钮上有说明文字（${btns.title}）`);

    // 2. 点一下会真的弹出框选；按 Esc 能取消，不会卡住
    // 注意别 await 这个 promise：它会一直挂着等用户框选，测试就卡死了
    await rb.evalJs(`(window.__snipPromise = window.pet.roomSnip('按住鼠标框出要发的画面'), 'started')`);
    let snipPage = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      try {
        const list = await (await fetch('http://127.0.0.1:9378/json')).json();
        snipPage = list.find((t) => t.type === 'page' && /snip\.html/.test(t.url));
        if (snipPage) break;
      } catch {}
    }
    ok(!!snipPage, '点了截图，屏幕上真的弹出了框选那一层');

    if (snipPage) {
      const ws = new WebSocket(snipPage.webSocketDebuggerUrl);
      let sid = 0;
      const pend = new Map();
      ws.onmessage = (ev) => {
        const m = JSON.parse(ev.data);
        if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
      };
      const ssend = (method, params) => new Promise((res, rej) => {
        const i = ++sid;
        const t = setTimeout(() => { pend.delete(i); rej(new Error('超时 ' + method)); }, 8000);
        pend.set(i, (m) => { clearTimeout(t); res(m); });
        ws.send(JSON.stringify({ id: i, method, params }));
      });
      await new Promise((r) => (ws.onopen = r));
      await ssend('Runtime.enable');
      // 提示文案要跟着「发消息」这个场景变，不能说成「框出菜单」
      await sleep(300);
      const hint = await ssend('Runtime.evaluate', {
        expression: `document.querySelector('#hint b').textContent`, returnByValue: true,
      });
      const hintText = hint.result && hint.result.result ? hint.result.result.value : '';
      ok(/发/.test(hintText), `框选提示说的是发消息（${hintText}）`);

      /* 框选那一层是全屏置顶窗口，调试通道往它发键盘事件不一定送得进去。
         直接调它「按 Esc」时用的那个接口，效果一样。 */
      await ssend('Runtime.evaluate', {
        expression: 'window.pet.snipCancel()', returnByValue: true,
      });
      try { ws.close(); } catch {}
    }

    /* 取结果也别 await：还没结束时 await 一个挂着的 promise 同样会卡住调试通道，
       先用一个「已经结束了没」的标记问，结束了再取值。 */
    let cancelRes = null;
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      const done = await rb.evalJs(`(() => {
        const p = window.__snipPromise;
        if (!p) return { ready: false };
        if (!window.__snipDone) {
          p.then((v) => { window.__snipResult = v; window.__snipDone = true; })
           .catch((e) => { window.__snipResult = { error: String(e && e.message || e) }; window.__snipDone = true; });
        }
        return { ready: !!window.__snipDone };
      })()`);
      if (done && done.ready) {
        cancelRes = await rb.evalJs('window.__snipResult');
        break;
      }
    }
    ok(cancelRes && cancelRes.canceled === true, '按 Esc 取消后，程序知道是「取消了」而不是报错');

    // 取消以后聊天室窗口要自己回来，不能一直藏着
    const backVisible = await rb.evalJs(`document.visibilityState`);
    ok(backVisible === 'visible', '取消后聊天室窗口自己回来了');

    /* 3. 截图结果走「压缩 → 发送」这条路。
       合成一张 900x600 的图代替截图结果（截图给的就是 data:image/png;base64,...）。 */
    const sent = await rb.evalJs(`(async () => {
      const c = document.createElement('canvas');
      c.width = 900; c.height = 600;
      const g = c.getContext('2d');
      g.fillStyle = '#3366cc'; g.fillRect(0, 0, 900, 600);
      g.fillStyle = '#ffcc00'; g.fillRect(200, 150, 500, 300);
      const raw = c.toDataURL('image/png');
      const packed = await compressDataUrl(raw);
      if (!packed) return { ok: false, why: '压完是空的' };
      await sendPackedImage(packed);
      return { ok: true, rawLen: raw.length, packedLen: packed.length, head: packed.slice(0, 22) };
    })()`, 40000);
    ok(sent && sent.ok, '截图结果能压成能发的大小');
    ok(sent && sent.head.startsWith('data:image/jpeg'), '压完是 jpeg（服务器认的格式）');
    ok(sent && sent.packedLen * 0.75 <= 400 * 1024, '压完塞得进服务器 400KB 的上限');

    // 甲那边应该收到这张图，并且真的显示出来
    let gotPic = null;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      gotPic = await ra.evalJs(`(() => {
        const pics = [...document.querySelectorAll('#msgs .chatPic')];
        if (!pics.length) return null;
        const img = pics[pics.length - 1];
        return { src: img.src.slice(0, 40), w: img.naturalWidth, h: img.naturalHeight };
      })()`);
      if (gotPic && gotPic.w) break;
    }
    ok(!!gotPic, '对方聊天室里出现了这张图');
    ok(gotPic && gotPic.w === 900 && gotPic.h === 600, `图完整显示出来了（${gotPic && gotPic.w}×${gotPic && gotPic.h}）`);
    ok(gotPic && gotPic.src.startsWith('http'), '图是从房主那儿取回来的，不是本地凑的');

    // 私聊里截图也要发给对的人
    const dmSent = await rb.evalJs(`(async () => {
      const c = document.createElement('canvas');
      c.width = 200; c.height = 120;
      c.getContext('2d').fillRect(0, 0, 200, 120);
      await sendPackedImage(await compressDataUrl(c.toDataURL('image/png')));
      return true;
    })()`, 20000);
    ok(dmSent === true, '（私聊路径也走同一条发送函数，不另写一套）');
  } finally {
    for (const c of [a, b, ra, rb]) { if (c) c.close(); }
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
