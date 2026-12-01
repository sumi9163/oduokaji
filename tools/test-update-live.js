/* 真机验证「局域网更新」：把桌宠真正启动两份（各自独立存档目录），
   甲开房间并把一个假安装包丢进 update 文件夹，乙连进去，
   验证乙能发现新版本、能下下来、下下来的内容一模一样。
   跑法：node tools/test-update-live.js
   注意：会真的开两个桌宠窗口，跑完自动关掉。不会真去装东西。 */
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
const PORT = 47891;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

async function attach(port, timeoutMs = 30000) {
  let page = null;
  for (let i = 0; i < timeoutMs / 250; i++) {
    await sleep(250);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      page = list.find((t) => t.type === 'page' && /index\.html/.test(t.url));
      if (page) break;
    } catch {}
  }
  if (!page) throw new Error('没等到窗口出来（端口 ' + port + '）');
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
  return id;
}

(async () => {
  const tag = 'pak-up-live-' + process.pid;
  const dirA = path.join(os.tmpdir(), tag + '-A');
  const dirB = path.join(os.tmpdir(), tag + '-B');
  prep(dirA, '甲');
  prep(dirB, '乙');

  /* 假安装包：名字必须是规范的那种（真实版本号肯定比测试机上的新）。
     300KB 够验证「分块传」这条路，又不至于让测试跑很久。 */
  const upDirA = path.join(dirA, 'update');
  fs.mkdirSync(upDirA, { recursive: true });
  const fake = Buffer.alloc(300 * 1024);
  for (let i = 0; i < fake.length; i++) fake[i] = (i * 31) & 0xff;
  const fakeName = 'Pak Buddy-安装包-99.0.1.exe';
  fs.writeFileSync(path.join(upDirA, fakeName), fake);

  console.log('启动两个桌宠（各自独立存档目录）…');
  const kids = [];
  for (const p of [{ dir: dirA, port: 9357 }, { dir: dirB, port: 9358 }]) {
    const child = spawn(ELECTRON, [...ARGS, '--user-data-dir=' + p.dir, '--remote-debugging-port=' + p.port], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PAK_TEST: '1' },
    });
    child.stdout.on('data', () => {});
    child.stderr.on('data', () => {});
    kids.push(child);
  }

  let a = null, b = null;
  try {
    a = await attach(9357);
    b = await attach(9358);
    console.log('两个窗口都起来了。');

    // 甲开房间
    const host = await a.evalJs(`window.pet.roomHost('更新测试房', ${PORT}, '', '甲')`);
    ok(host && host.ok, '甲开起了房间');

    // 乙连进去
    const join = await b.evalJs(`window.pet.roomJoin('http://127.0.0.1:${PORT}', '乙', 'abcd1234', 'register', '')`);
    ok(join && join.ok, '乙连进了房间');

    // 等乙的轮询把版本信息带回来（进房间时也会主动问一次）
    let st = null;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      st = await b.evalJs('window.pet.updateState()');
      if (st && st.available) break;
    }
    ok(!!(st && st.available), '乙发现房里有新版本');
    ok(st && st.available === '99.0.1', `版本号报对了（${st && st.available}）`);
    ok(st && st.size === fake.length, '顺带知道了安装包多大');

    // 甲那边应该显示「正在分享」
    const stA = await a.evalJs('window.pet.updateState()');
    ok(!!(stA && stA.available), '甲这边也显示在分享新版本');

    // 乙下载
    const dl = await b.evalJs('window.pet.updateDownload()');
    ok(dl && dl.ok, '乙把安装包下下来了');
    ok(dl && dl.bytes === fake.length, '下到的大小对得上');
    ok(dl && fs.existsSync(dl.file), '文件真的落在磁盘上了');
    if (dl && dl.file) {
      ok(fs.readFileSync(dl.file).equals(fake), '下下来的内容和甲那份一模一样');
      try { fs.unlinkSync(dl.file); } catch {}
    }

    // 甲把安装包撤掉，乙不该再看到更新
    fs.unlinkSync(path.join(upDirA, fakeName));
    // 服务端有 5 秒缓存，等它过期
    await sleep(6000);
    let gone = null;
    for (let i = 0; i < 40; i++) {
      await sleep(500);
      gone = await b.evalJs('window.pet.updateState()');
      if (!gone.available) break;
    }
    ok(!!(gone && !gone.available), '房主撤掉安装包后，提示也跟着消失');

    // 乙离开房间，更新信息清空
    await b.evalJs('window.pet.roomLeave()');
    await sleep(300);
    const after = await b.evalJs('window.pet.updateState()');
    ok(after && !after.available, '离开房间后不再显示这间房的更新');
  } finally {
    if (a) a.close();
    if (b) b.close();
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
