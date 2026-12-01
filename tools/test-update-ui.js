/* 验证聊天室界面上那条「有新版本」的横幅确实会显示、文案对、点得动。
   跑法：node tools/test-update-ui.js
   会开两个桌宠 + 两个聊天室窗口，跑完自动关掉，不会真装东西。 */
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
const PORT = 47892;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

// 连某个页面（index.html 是宠物，room.html 是聊天室）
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
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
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
  const tag = 'pak-up-ui-' + process.pid;
  const dirA = path.join(os.tmpdir(), tag + '-A');
  const dirB = path.join(os.tmpdir(), tag + '-B');
  prep(dirA, '甲');
  prep(dirB, '乙');

  const upDirA = path.join(dirA, 'update');
  fs.mkdirSync(upDirA, { recursive: true });
  const fake = Buffer.alloc(120 * 1024, 3);
  const fakeName = 'Pak Buddy-安装包-99.0.2.exe';
  fs.writeFileSync(path.join(upDirA, fakeName), fake);

  const kids = [];
  for (const p of [{ dir: dirA, port: 9367 }, { dir: dirB, port: 9368 }]) {
    const child = spawn(ELECTRON, [...ARGS, '--user-data-dir=' + p.dir, '--remote-debugging-port=' + p.port], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PAK_TEST: '1' },
    });
    child.stdout.on('data', () => {});
    child.stderr.on('data', () => {});
    kids.push(child);
  }

  let a = null, b = null, ra = null, rb = null;
  try {
    a = await attach(9367, /index\.html/);
    b = await attach(9368, /index\.html/);
    await a.evalJs(`window.pet.roomHost('界面测试房', ${PORT}, '', '甲')`);
    const join = await b.evalJs(`window.pet.roomJoin('http://127.0.0.1:${PORT}', '乙', 'abcd1234', 'register', '')`);
    ok(join && join.ok, '乙连进了房间');

    // 两边都把聊天室窗口打开
    await a.evalJs('window.pet.roomOpen()');
    await b.evalJs('window.pet.roomOpen()');
    ra = await attach(9367, /room\.html/);
    rb = await attach(9368, /room\.html/);
    ok(true, '两个聊天室窗口都开起来了');

    // 等乙界面上的横幅冒出来
    let shown = false, text = '', prog = '';
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      const r = await rb.evalJs(`(() => {
        const bar = document.getElementById('upBar');
        return { hidden: bar.hidden, text: document.getElementById('upText').textContent,
                 prog: document.getElementById('upProg').textContent,
                 btn: document.getElementById('upGo').textContent };
      })()`);
      if (r && !r.hidden) { shown = true; text = r.text; prog = r.prog; break; }
    }
    ok(shown, '乙的聊天室里冒出了更新横幅');
    ok(/99\.0\.2/.test(text), `横幅上写清了版本号（${text}）`);
    ok(/MB|KB|B/.test(text), '横幅上带了安装包大小');

    // 房主那边显示「正在分享」，并且有打开文件夹的按钮
    let hostNow = '', hasBtn = false;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      const r = await ra.evalJs(`(() => ({
        now: document.getElementById('upHostNow').textContent,
        btn: !!document.getElementById('upOpenDir'),
        boxHidden: document.getElementById('hostBox').hidden,
      }))()`);
      if (r && /99\.0\.2/.test(r.now)) { hostNow = r.now; hasBtn = r.btn; break; }
    }
    ok(/99\.0\.2/.test(hostNow), `房主看到「${hostNow}」`);
    ok(hasBtn, '房主有「打开文件夹」的按钮');

    /* 房主本机比分享的那个旧时也会看到横幅（他就是该更新的人），
       但不该让他从自己电脑上下 119MB —— 按钮要变成「安装」，走本地那份。 */
    const hostBar = await ra.evalJs(`(() => ({
      hidden: document.getElementById('upBar').hidden,
      btn: document.getElementById('upGo').textContent,
    }))()`);
    ok(hostBar.hidden === false, '房主本机旧了也会看到横幅');
    ok(hostBar.btn === '安装', `房主的按钮是「安装」不是「更新」（${hostBar.btn}）`);

    // 点「更新」：会真的下载（然后拉起安装程序）。这里只验证下载这段，
    // 所以直接调下载接口，不点按钮 —— 点了会去装东西。
    const dl = await b.evalJs('window.pet.updateDownload()');
    ok(dl && dl.ok && dl.bytes === fake.length, '从界面上点更新，能把安装包下下来');
    if (dl && dl.file) { try { fs.unlinkSync(dl.file); } catch {} }

    // 撤掉安装包，横幅应该自己收起来
    fs.unlinkSync(path.join(upDirA, fakeName));
    let hidden = false;
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      const h = await rb.evalJs(`document.getElementById('upBar').hidden`);
      if (h === true) { hidden = true; break; }
    }
    ok(hidden, '房主撤掉安装包后，横幅自己收起来了');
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
