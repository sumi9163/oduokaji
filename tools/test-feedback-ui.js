/* 奇思妙想组（更新日志底下的留言板）的真机测试：开两个桌宠，
   一个当服务端、一个当客户端，在真的窗口里点着走一遍 ——
   包括滚到底、写、回复、改、删，看界面上的东西对不对。
   跑法：node tools/test-feedback-ui.js
   两个实例都用临时目录，不碰本机正在用的那份资料。 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const identity = require('../identity');

const ROOT = path.join(__dirname, '..');
const PAK_EXE = process.env.PAK_EXE || '';
const ELECTRON = PAK_EXE || path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const ARGS = PAK_EXE ? [] : ['.'];
const PORT_A = 9391;
const PORT_B = 9392;
const BOARD_PORT_A = 47895;  // 甲手动开板用的端口（别跟真在跑的那份抢 47810）
const PORT_C = 9395;         // 专门验「装好就自动开板」的那一份
const BOARD_PORT_C = 47897;  // 它开板用的端口（挑个没人用的，别跟真在跑的抢）
const PORT_D = 9396;         // 验「自己开过板、重启后还该自己开」的那一份
const BOARD_PORT_D = 47896;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

/* 连一个页面。re 用来认「这是哪个窗口」—— 宠物页是 index.html，
   更新日志是 whatsnew.html，两个窗口同时开着，只能按地址分。 */
async function attach(port, re, timeoutMs = 40000) {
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
      const d = r.result.exceptionDetails;
      throw new Error('页面里报错：' + (d.exception && d.exception.description || d.text));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  return { evalJs, send, close: () => { try { ws.close(); } catch {} } };
}

function prep(dir, name, fbCfg) {
  fs.mkdirSync(dir, { recursive: true });
  const id = identity.generate();
  fs.writeFileSync(path.join(dir, 'pet-identity.json'), JSON.stringify({ pub: id.pub, priv: id.priv }));
  fs.writeFileSync(path.join(dir, 'pet-room.json'), JSON.stringify({ lastName: name }));
  /* 关掉自动连：这两份是用来验「手动开 / 手动连」那一套的，
     不然一开机就连到固定那块板上了，「还没连上」那一段根本走不到。
     自动连（和「这台就是固定开板那台」）单独用后面几份验。 */
  fs.writeFileSync(path.join(dir, 'pet-feedback.json'), JSON.stringify(fbCfg || { autoHost: false }));
}

/* 这台电脑是不是「固定开板那台」（feedback.DEFAULT_BOARD 的地址对得上网卡）。
   对得上时，默认配置下应该自己开板；对不上时应该连过去 —— 两种都要测。 */
function isDefaultHost() {
  let host = '';
  try { host = new URL(require('../feedback').DEFAULT_BOARD).hostname; } catch { return false; }
  for (const list of Object.values(os.networkInterfaces())) {
    for (const n of list || []) if (n.family === 'IPv4' && n.address === host) return true;
  }
  return false;
}

/* 等到某个条件成立。界面是异步刷的（主进程 6 秒一推），
   不能点完就立刻断言。 */
async function until(fn, ms = 12000, step = 200) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await fn()) return true; } catch {}
    await sleep(step);
  }
  return false;
}

(async () => {
  const tag = 'pak-fb-ui-' + process.pid;
  const dirA = path.join(os.tmpdir(), tag + '-A');
  const dirB = path.join(os.tmpdir(), tag + '-B');
  const dirC = path.join(os.tmpdir(), tag + '-C');
  const dirD = path.join(os.tmpdir(), tag + '-D');
  /* 甲手动开板：给个自己的端口，别跟这台电脑上真在跑的那份抢 47810 */
  prep(dirA, '甲', { autoHost: false, port: BOARD_PORT_A, name: '甲' });
  prep(dirB, '乙');
  /* 丙：模拟「装好第一次打开」。不写 autoHost —— 走默认值。
     固定那块板开在本机时（也就是这台开发机）应该自己开；
     开在别的电脑上时应该连过去。两种都按 isDefaultHost() 判。
     只指定端口，免得自己开板时跟真在跑的那份抢。 */
  prep(dirC, '丙');
  fs.writeFileSync(path.join(dirC, 'pet-feedback.json'), JSON.stringify({ port: BOARD_PORT_C }));
  /* 丁：有人手动在这台点过「在我这台电脑上开」（配置里记着 hostHere）。
     重启后还得自己开 —— 不能因为默认连固定那块板，就把这台开的板丢下。 */
  prep(dirD, '丁');
  fs.writeFileSync(path.join(dirD, 'pet-feedback.json'), JSON.stringify({
    hostHere: true,
    autoHost: true,
    port: BOARD_PORT_D,
    name: '丁',
  }));

  const kids = [];
  for (const p of [{ dir: dirA, port: PORT_A }, { dir: dirB, port: PORT_B }]) {
    const child = spawn(ELECTRON, [...ARGS, '--user-data-dir=' + p.dir, '--remote-debugging-port=' + p.port], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PAK_TEST: '1' },
    });
    child.stdout.on('data', () => {});
    child.stderr.on('data', () => {});
    kids.push(child);
  }

  /* 收摊。用 taskkill /T 连子进程一起收 —— 只 kill 主进程的话，
     Electron 的渲染进程和网络进程会留着，下一轮再跑就抢端口 */
  const kill = () => {
    for (const k of kids) {
      try {
        require('child_process').execFileSync('taskkill',
          ['/PID', String(k.pid), '/T', '/F'], { stdio: 'ignore' });
      } catch {}
      try { k.kill(); } catch {}
    }
  };

  /* 删临时目录要等进程真的退干净 —— 它可能还攥着文件句柄。
     放在 finally 里单独做，删不掉就多等两秒再试几次，别在 Temp 里留一堆。 */
  const cleanDirs = async () => {
    for (const d of [dirA, dirB, dirC, dirD]) {
      for (let i = 0; i < 10; i++) {
        try { fs.rmSync(d, { recursive: true, force: true }); break; } catch { await sleep(300); }
      }
    }
  };

  let aPet = null, bPet = null, aWin = null, bWin = null, cPet = null, cWin = null,
    dPet = null, dWin = null;
  try {
    aPet = await attach(PORT_A, /index\.html/);
    bPet = await attach(PORT_B, /index\.html/);

    /* ---------- 装好第一次打开：默认连固定的那块板 ----------
       丙按默认配置（什么都没写过）开机：
       - 固定那块板开在本机 → 自己开（这台就是大家的板）
       - 开在别的电脑上 → 连过去，绝不自己另开一块
       这台开发机两边的可能都有（看网卡地址），所以按实际网卡判。 */
    console.log('\n[装好就自动接上固定那块板]');
    const ownHost = isDefaultHost();
    const cProc = spawn(ELECTRON, [...ARGS, '--user-data-dir=' + dirC, '--remote-debugging-port=' + PORT_C], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PAK_TEST: '1' },
    });
    cProc.stdout.on('data', () => {});
    cProc.stderr.on('data', () => {});
    kids.push(cProc);
    cPet = await attach(PORT_C, /index\.html/);
    const autoState = await until(async () => {
      const s = await cPet.evalJs('window.pet.fbState()');
      return !!s && s.ok === true;
    }, 20000);
    const cState = await cPet.evalJs('window.pet.fbState()');
    ok(autoState, '没点任何按钮，自己就接上了');
    if (ownHost) {
      ok(!!cState && cState.hosting === true, '这台就是固定开板那台 → 自己开板');
      ok(!!cState && /^http:\/\/127\.0\.0\.1:/.test(cState.url || ''),
        '连的是自己（本机地址，不走网络）：' + (cState && cState.url));
      ok(!!cState && /^http:\/\/\d+\.\d+\.\d+\.\d+:47897$/.test(cState.shareUrl || ''),
        '算好了给同事的地址（按网卡地址，不是 127.0.0.1）：' + (cState && cState.shareUrl));
    } else {
      ok(!!cState && cState.hosting === false, '固定那块板不在本机 → 当客户端，不自己另开一块');
      ok(!!cState && /172\.16\.51\.94:47810/.test(cState.url || ''),
        '连的是固定那块板：' + (cState && cState.url));
    }

    // 打开更新日志，状态条上应该直接写好了
    await cPet.evalJs('window.pet.whatsNewTestOpen()');
    cWin = await attach(PORT_C, /whatsnew\.html/);
    await sleep(900);
    const cStatus = await cWin.evalJs('document.getElementById("fbStatus").textContent');
    ok(ownHost ? /我开着这块板/.test(cStatus) : /已连上/.test(cStatus),
      '状态条直接写好了（' + cStatus + '）');
    ok(await cWin.evalJs('document.getElementById("fbComposer").hidden === false'), '输入框直接就是开的，能写');
    ok(await cWin.evalJs('document.getElementById("fbEmpty").hidden === true'), '不再显示「还没连上」那块');

    // 收掉丙：它只是来验「装好就自动开板」的
    cWin.close(); cWin = null;
    cPet.close(); cPet = null;
    try {
      require('child_process').execFileSync('taskkill',
        ['/PID', String(cProc.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {}
    await sleep(700);
    for (let i = 0; i < 10; i++) {
      try { fs.rmSync(dirC, { recursive: true, force: true }); break; } catch { await sleep(300); }
    }

    /* ---------- 手动在这台开过板，重启后还是自己开 ----------
       配置里记着 hostHere（有人点过「在我这台电脑上开」）。
       默认连固定那块板之后，这台也不能丢下自己开的板 ——
       不然那台开了板、一重启就成了别人的客户端，板上就没人管了。 */
    console.log('\n[手动开过板，重启后还是自己开]');
    const dProc = spawn(ELECTRON, [...ARGS, '--user-data-dir=' + dirD, '--remote-debugging-port=' + PORT_D], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PAK_TEST: '1' },
    });
    dProc.stdout.on('data', () => {});
    dProc.stderr.on('data', () => {});
    kids.push(dProc);
    dPet = await attach(PORT_D, /index\.html/);
    const dAuto = await until(async () => {
      const s = await dPet.evalJs('window.pet.fbState()');
      return !!s && s.ok === true && s.hosting === true;
    }, 20000);
    const dState = await dPet.evalJs('window.pet.fbState()');
    ok(dAuto, '记着 hostHere（手动开过板）→ 重启后还是自己开，不去连固定那块');
    ok(!!dState && dState.hosting === true, '状态里标着「我是服务端」');
    await dPet.evalJs('window.pet.whatsNewTestOpen()');
    dWin = await attach(PORT_D, /whatsnew\.html/);
    await sleep(900);
    ok(await dWin.evalJs('document.getElementById("fbEmpty").hidden === true'), '不显示「还没连上」那块（没有两个按钮）');
    ok(await dWin.evalJs('document.getElementById("fbComposer").hidden === false'), '输入框直接是开的');
    ok(await dWin.evalJs('document.getElementById("fbStopBtn").hidden === false'), '有「关掉」按钮');

    // 收掉丁
    dWin.close(); dWin = null;
    dPet.close(); dPet = null;
    try {
      require('child_process').execFileSync('taskkill',
        ['/PID', String(dProc.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {}
    await sleep(700);
    for (let i = 0; i < 10; i++) {
      try { fs.rmSync(dirD, { recursive: true, force: true }); break; } catch { await sleep(300); }
    }

    /* ---------- 开更新日志窗口 ---------- */
    console.log('\n[开窗]');
    await aPet.evalJs('window.pet.whatsNewTestOpen()');
    aWin = await attach(PORT_A, /whatsnew\.html/);
    await sleep(600);
    ok(await aWin.evalJs('!!document.getElementById("wish")'), '更新日志里有一块「奇思妙想组」');
    ok(await aWin.evalJs('document.querySelector(".wishTitle").textContent === "奇思妙想组"'), '名字叫「奇思妙想组」');
    ok(await aWin.evalJs('!document.getElementById("tabFb") && !document.getElementById("paneFb")'),
      '不再是页签（不跟「更新内容」并列）');

    /* 位置：更新内容在上面，板子在下面，整页一个滚动条往下滚 */
    const order = await aWin.evalJs(`(() => {
      const list = document.getElementById('list').getBoundingClientRect();
      const wish = document.getElementById('wish').getBoundingClientRect();
      const scroll = document.getElementById('scroll');
      return {
        below: wish.top > list.top,
        scrolls: scroll.scrollHeight > scroll.clientHeight + 1,
        bodyScrolls: document.documentElement.scrollHeight > innerHeight + 1,
      };
    })()`);
    ok(order.below, '板子在更新内容下面（不在同一层并列）');
    ok(order.scrolls, '内容比窗口高，整页能往下滚');
    ok(!order.bodyScrolls, '滚动条长在内容区里，不是整个窗口往外撑');

    /* 页脚那颗「奇思妙想组 ↓」点了能滚到底 */
    await aWin.evalJs('document.getElementById("goWish").click()');
    await sleep(700);
    ok(await aWin.evalJs(`(() => {
      const s = document.getElementById('scroll');
      const w = document.getElementById('wish').getBoundingClientRect();
      return w.top < innerHeight && s.scrollTop > 0;
    })()`), '点页脚那颗「奇思妙想组 ↓」能滚到板子那儿');
    await aWin.evalJs('document.getElementById("scroll").scrollTop = 0');
    await sleep(200);

    /* ---------- 没连上时 ---------- */
    console.log('\n[还没连上]');
    ok(await aWin.evalJs('document.getElementById("fbEmpty").hidden === false'), '显示「还没连上」那块');
    ok(await aWin.evalJs('document.getElementById("fbComposer").hidden === true'), '没连上不给输入框（免得打了发不出去）');
    ok(await aWin.evalJs('document.getElementById("fbDot").classList.contains("on") === false'), '状态点是灰的');
    const btnColors = await aWin.evalJs(`(() => {
      const g = (s) => getComputedStyle(document.querySelector(s));
      return {
        find: g('#fbFindBtn').backgroundImage,
        host: g('#fbHostBtn').backgroundColor,
        hostColor: g('#fbHostBtn').color,
      };
    })()`);
    ok(/gradient/.test(btnColors.find), '「自动找一下」是主按钮（有渐变底）');
    ok(btnColors.host !== 'rgba(0, 0, 0, 0)', '「在我这台电脑上开」有底色（不是透明的）');

    /* 窗口最小只有 320×380，两个按钮挤成两行错位就难看了 */
    for (const [w, h, label] of [[320, 380, '最小'], [400, 700, '默认']]) {
      await aWin.send('Emulation.setDeviceMetricsOverride', {
        width: w, height: h, deviceScaleFactor: 1, mobile: false,
      });
      await sleep(260);
      const L = await aWin.evalJs(`(() => {
        const btns = [...document.querySelectorAll('.fbEmptyBtns button')];
        const tops = btns.map(b => Math.round(b.getBoundingClientRect().top));
        const wish = document.getElementById('wish');
        return {
          tops,
          wishW: Math.round(wish.getBoundingClientRect().width),
          vw: innerWidth,
          overflowX: document.documentElement.scrollWidth > innerWidth + 1,
        };
      })()`);
      ok(new Set(L.tops).size === 1, label + '尺寸（' + w + '×' + h + '）：两个按钮在同一行（' + JSON.stringify(L.tops) + '）');
      ok(!L.overflowX, label + '尺寸：没有横向溢出（内容宽 ' + L.wishW + ' / 窗口 ' + L.vw + '）');
    }
    await aWin.send('Emulation.clearDeviceMetricsOverride', {});
    await sleep(200);

    /* ---------- 甲开服务 ---------- */
    console.log('\n[甲开服务]');
    // 走界面上的按钮，别直接调 window.pet —— 开完弹的那个地址框是界面画的，
    // 直接调接口等于跳过了要验的那一段
    await aWin.evalJs('document.getElementById("fbHostBtn").click()');
    ok(await until(async () => await aWin.evalJs('document.getElementById("modal").hidden === false'), 12000),
      '开完弹出「把地址给同事」的框');
    const modalTitle = await aWin.evalJs('document.getElementById("mTitle").textContent');
    ok(modalTitle === '开好了', '框的标题是「开好了」：' + modalTitle);
    const modalText = await aWin.evalJs('document.getElementById("mMsg").textContent');
    ok(/地址/.test(modalText), '框里说的是地址的事');
    const inputVal = await aWin.evalJs('document.getElementById("mInput").value');
    const shareUrl = inputVal || '';
    ok(/^http:\/\/\d+\.\d+\.\d+\.\d+:\d+$/.test(shareUrl), '框里填的是给同事用的地址：' + shareUrl);
    ok(!/127\.0\.0\.1/.test(shareUrl), '不是 127.0.0.1（那个只有自己能连）');
    ok(await aWin.evalJs('document.getElementById("mInput").readOnly === true'), '地址框是只读的（只能看，不能改）');
    ok(await aWin.evalJs('document.getElementById("mInput").selectionEnd === document.getElementById("mInput").value.length'),
      '打开时地址整段选中（Ctrl+C 就能复制）');
    ok(await aWin.evalJs('document.getElementById("mExtra").hidden === false'), '框里多一颗「放行防火墙」（连不上时用得着）');
    ok(await aWin.evalJs('document.getElementById("mExtra").textContent === "放行防火墙"'), '按钮写的是「放行防火墙」');
    await aWin.evalJs('document.getElementById("mOk").click()');
    await sleep(250);
    ok(await aWin.evalJs('document.getElementById("modal").hidden === true'), '点「知道了」框就关');

    ok(await aWin.evalJs('window.pet.fbState().then(s => !!s && s.hosting === true)'), '状态里标着「我是服务端」');

    /* 开完的状态条 */
    await sleep(300);
    const statusText = await aWin.evalJs('document.getElementById("fbStatus").textContent');
    ok(/我开着这块板/.test(statusText), '状态条写着「我开着这块板」：' + statusText);
    ok(await aWin.evalJs('document.getElementById("fbDot").classList.contains("host")'), '状态点是「我是服务端」的颜色');
    ok(await aWin.evalJs('document.getElementById("fbComposer").hidden === false'), '连上了，输入框出来了');
    ok(await aWin.evalJs('document.getElementById("fbStopBtn").hidden === false'), '多了一颗「不开」按钮');
    ok(await aWin.evalJs('document.getElementById("fbList").textContent.includes("还没有人写")'), '空板上有一句「头一条交给你」');

    /* ---------- 乙连过来 ---------- */
    console.log('\n[乙连过来]');
    await bPet.evalJs('window.pet.whatsNewTestOpen()');
    bWin = await attach(PORT_B, /whatsnew\.html/);
    await sleep(500);

    // 「自动找一下」：广播问一圈。同一个网段里应该能问到甲。
    // 要是网里还有别的板（比如上一轮测试没退干净），界面会列出来让人挑 ——
    // 这也是对的行为，所以这里两种结果都接受，挑到甲那个就行
    await bWin.evalJs('document.getElementById("fbFindBtn").click()');

    const connectToHost = async () => {
      const s = await bWin.evalJs('window.pet.fbState()');
      if (s && s.ok) return s;
      // 列出来的候选项：点跟甲那个地址一致的那颗
      const clicked = await bWin.evalJs(`(() => {
        const btns = [...document.querySelectorAll('.fbFoundItem')];
        const hit = btns.find(b => b.textContent.includes(${JSON.stringify(shareUrl.replace(/^https?:\/\//, ''))}));
        if (hit) { hit.click(); return true; }
        return btns.length;
      })()`);
      return clicked === true ? 'clicked' : false;
    };
    const found = await until(async () => {
      const r = await connectToHost();
      if (r === 'clicked') return false;      // 点完等下一轮
      return !!r && r.ok === true;
    }, 20000);
    ok(found, '点「自动找一下」自己连上了（没手填地址）');
    if (found) {
      const st = await bWin.evalJs('window.pet.fbState()');
      ok(/^http:\/\//.test(st.url || ''), '连的是找到的那个地址：' + st.url);
      await bWin.evalJs('window.pet.fbDisconnect()');
      await sleep(300);
    }

    const conn = await bWin.evalJs(`window.pet.fbConnect(${JSON.stringify(shareUrl)})`);
    ok(!!conn && conn.ok === true, '乙连上了甲的服务');
    await sleep(300);
    const bStatus = await bWin.evalJs('document.getElementById("fbStatus").textContent');
    ok(/已连上/.test(bStatus), '乙的状态条写着「已连上」：' + bStatus);
    ok(/甲/.test(bStatus), '还带着服务主人的名字（甲）：' + bStatus);
    ok(await bWin.evalJs('document.getElementById("fbStopBtn").hidden === true'), '乙这边没有「不开」按钮（那不是他的服务）');

    /* ---------- 甲写一条 ---------- */
    console.log('\n[甲写一条]');
    await aWin.evalJs(`(() => {
      const t = document.getElementById('fbInput');
      t.value = '更新日志这一版排版挺好看的';
      t.dispatchEvent(new Event('input'));
      document.getElementById('fbSend').click();
    })()`);
    ok(await until(async () => (await aWin.evalJs('document.querySelectorAll("#fbList .fbItem").length')) === 1, 10000),
      '甲这边列表里出现了这条');
    ok(await aWin.evalJs('document.getElementById("fbInput").value === ""'), '发完输入框清空');
    ok(await aWin.evalJs('document.getElementById("fbCounter").textContent.startsWith("0")'), '字数跟着归零');
    ok(await aWin.evalJs('document.querySelector("#fbList .fbFrom").textContent === "甲"'), '署名是本机名字（甲）');
    ok(await aWin.evalJs('!!document.querySelector("#fbList .fbItem.mine")'), '自己写的标成「我的」（左边有一条紫线）');
    ok(await aWin.evalJs('!!document.querySelector("#fbList .fbMe")'), '自己写的带个「我」的小标');
    ok(await aWin.evalJs('document.getElementById("wishCount").textContent === "1 条"'), '标题旁边写着「1 条」');

    /* 正文颜色得是深色，别被页面通用的浅色压掉 */
    const textColor = await aWin.evalJs('getComputedStyle(document.querySelector("#fbList .fbText")).color');
    ok(textColor === 'rgb(60, 53, 70)', '留言正文是深色（' + textColor + '）');

    /* ---------- 乙那边能看到 ---------- */
    console.log('\n[乙看得到]');
    await bWin.evalJs('window.pet.fbRefresh()');
    ok(await until(async () => (await bWin.evalJs('document.querySelectorAll("#fbList .fbItem").length')) === 1, 8000),
      '乙那边也出现了这条');
    ok(await bWin.evalJs('document.querySelector("#fbList .fbText").textContent === "更新日志这一版排版挺好看的"'),
      '内容一字不差');
    ok(await bWin.evalJs('!document.querySelector("#fbList .fbItem.mine")'), '乙这边不算「我的」');
    const bActsOnA = await bWin.evalJs(
      '[...document.querySelectorAll("#fbList .fbItem .fbAct")].map(b => b.dataset.act).join(",")');
    ok(bActsOnA === 'reply', '乙对甲那条只有「回复」（改不了也删不了）：' + bActsOnA);

    /* ---------- 乙写一条 ---------- */
    console.log('\n[乙写一条]');
    await bWin.evalJs(`(() => {
      const t = document.getElementById('fbInput');
      t.value = '希望反馈板能一直留着';
      t.dispatchEvent(new Event('input'));
      document.getElementById('fbSend').click();
    })()`);
    ok(await until(async () => (await bWin.evalJs('document.querySelectorAll("#fbList .fbItem").length')) === 2, 10000),
      '乙这条也上了板');
    const bActsOwn = await bWin.evalJs(
      '[...document.querySelectorAll("#fbList .fbItem.mine .fbAct")].map(b => b.dataset.act).join(",")');
    ok(bActsOwn === 'reply,edit,del', '乙对自己那条有「回复」「改」「删」：' + bActsOwn);

    /* 排序：新的在上面 */
    ok(await bWin.evalJs('document.querySelector("#fbList .fbItem .fbText").textContent === "希望反馈板能一直留着"'),
      '新的排在最上面');

    /* ---------- 乙改自己的 ---------- */
    console.log('\n[改]');
    await bWin.evalJs('document.querySelector("#fbList .fbAct[data-act=edit]").click()');
    await sleep(250);
    ok(await bWin.evalJs('!!document.querySelector("#fbList textarea.fbEdit")'), '点「改」原文变成输入框');
    const prefill = await bWin.evalJs('document.querySelector("#fbList textarea.fbEdit").value');
    ok(prefill === '希望反馈板能一直留着', '框里是原来的文字');

    /* 主进程每 6 秒推一次状态。正改着的时候推过来，不能把输入框拆了重画 ——
       那样人打的字就没了。这里手动推一次，看输入框还在不在 */
    await bWin.evalJs(`(() => {
      const ta = document.querySelector('#fbList textarea.fbEdit');
      ta.value = '正在改着，别拆我';
      return true;
    })()`);
    await bWin.evalJs('window.pet.fbRefresh()');
    await sleep(700);
    ok(await bWin.evalJs('!!document.querySelector("#fbList textarea.fbEdit")'),
      '推送过来时正在编辑的输入框没被拆掉');
    ok(await bWin.evalJs('document.querySelector("#fbList textarea.fbEdit").value === "正在改着，别拆我"'),
      '打到一半的字还在');
    await bWin.evalJs(`(() => {
      const ta = document.querySelector('#fbList textarea.fbEdit');
      ta.value = '希望反馈板能一直留着，再加个搜索';
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    })()`);
    ok(await until(async () => (await bWin.evalJs(
      '(document.querySelector("#fbList .fbText") || {}).textContent')) === '希望反馈板能一直留着，再加个搜索', 10000),
      '回车就保存了');
    ok(await bWin.evalJs('!document.querySelector("#fbList textarea.fbEdit")'), '保存后输入框收回去');
    ok(await bWin.evalJs('!!document.querySelector("#fbList .fbEdited")'), '标上了「改过」');

    /* ---------- 甲能看到改后的 ---------- */
    await aWin.evalJs('window.pet.fbRefresh()');
    ok(await until(async () => (await aWin.evalJs(
      '[...document.querySelectorAll("#fbList .fbText")].some(e => e.textContent.includes("再加个搜索"))')), 8000),
      '甲那边也看到改后的内容');

    /* ---------- 回复 ---------- */
    console.log('\n[回复]');
    // 乙点甲那条的「回复」—— 点的是别人的楼，只能回，不能改
    await bWin.evalJs(`(() => {
      const row = [...document.querySelectorAll('#fbList .fbItem')].find(r => !r.classList.contains('mine'));
      row.querySelector('.fbAct[data-act=reply]').click();
    })()`);
    await sleep(250);
    ok(await bWin.evalJs('document.getElementById("fbReplyTo").hidden === false'), '点「回复」输入框上面多出一条「回复 谁」');
    ok(await bWin.evalJs('document.getElementById("fbReplyName").textContent === "甲"'), '写着回复的是甲');
    ok(await bWin.evalJs('/回复 甲/.test(document.getElementById("fbInput").placeholder)'), '输入框的提示也换成了「回复 甲…」');

    await bWin.evalJs(`(() => {
      const t = document.getElementById('fbInput');
      t.value = '排版这块我来改';
      t.dispatchEvent(new Event('input'));
      document.getElementById('fbSend').click();
    })()`);
    ok(await until(async () => (await bWin.evalJs('document.querySelectorAll("#fbList .fbReply").length')) === 1, 10000),
      '回复挂到了那条底下');
    ok(await bWin.evalJs('document.getElementById("fbReplyTo").hidden === true'), '发完「回复 谁」那条自己收起来');
    ok(await bWin.evalJs('document.querySelectorAll("#fbList .fbItem").length === 2'),
      '回复没单独占一楼（还是两条主楼）');
    ok(await bWin.evalJs(`(() => {
      const row = [...document.querySelectorAll('#fbList .fbItem')].find(r => !r.classList.contains('mine'));
      const rep = row.querySelector('.fbReplies .fbReply');
      return !!rep && rep.querySelector('.fbText').textContent === '排版这块我来改';
    })()`), '回复正文对，挂在甲那条主楼底下');
    ok(await bWin.evalJs(`(() => {
      const row = [...document.querySelectorAll('#fbList .fbItem')].find(r => !r.classList.contains('mine'));
      return [...row.querySelectorAll('.fbReplies .fbReply .fbAct')].map(b => b.dataset.act).join(',');
    })()`) === 'reply,edit,del', '回复自己也有「回复」「改」「删」');

    // 回复的回复：挂回同一个主楼，不会越套越深
    await bWin.evalJs(`(() => {
      const row = [...document.querySelectorAll('#fbList .fbItem')].find(r => !r.classList.contains('mine'));
      row.querySelector('.fbReplies .fbReply .fbAct[data-act=reply]').click();
    })()`);
    await sleep(200);
    ok(await bWin.evalJs('document.getElementById("fbReplyName").textContent === "乙"'),
      '回别人的回复时，写的是回复那个人（乙）');
    await bWin.evalJs(`(() => {
      const t = document.getElementById('fbInput');
      t.value = '那正好，你来';
      t.dispatchEvent(new Event('input'));
      document.getElementById('fbSend').click();
    })()`);
    ok(await until(async () => (await bWin.evalJs('document.querySelectorAll("#fbList .fbReply").length')) === 2, 10000),
      '第二条回复也上去了');
    ok(await bWin.evalJs(`(() => {
      const row = [...document.querySelectorAll('#fbList .fbItem')].find(r => !r.classList.contains('mine'));
      return row.querySelectorAll('.fbReplies .fbReply').length;
    })()`) === 2, '两条回复都挂在同一个主楼底下（只两层，不往下套）');

    // 甲那边也看得到
    await aWin.evalJs('window.pet.fbRefresh()');
    ok(await until(async () => (await aWin.evalJs('document.querySelectorAll("#fbList .fbReply").length')) === 2, 8000),
      '甲那边也看到了两条回复');
    ok(await aWin.evalJs(`(() => {
      const row = [...document.querySelectorAll('#fbList .fbItem')].find(r => r.classList.contains('mine'));
      return !!row && row.querySelectorAll('.fbReply').length === 2;
    })()`), '回复挂在甲自己那条底下');

    // 删主楼会把回复一起带走 —— 先问清楚
    await aWin.evalJs(`(() => {
      const row = [...document.querySelectorAll('#fbList .fbItem')].find(r => r.classList.contains('mine'));
      row.querySelector(':scope > .fbHead .fbAct[data-act=del]').click();
    })()`);
    await sleep(300);
    const delMsg = await aWin.evalJs('document.getElementById("mMsg").textContent');
    ok(/2 条回复/.test(delMsg), '删之前说清楚底下几条回复也会一起删：' + delMsg);
    await aWin.evalJs('document.getElementById("mCancel").click()');
    await sleep(200);

    /* ---------- 服务主人删别人的 ---------- */
    console.log('\n[服务主人删别人的]');
    // 只看主楼自己那一行头部的按钮（回复里也有 .fbAct，别混进来）
    const aActs = await aWin.evalJs(`(() => {
      const rows = [...document.querySelectorAll('#fbList .fbItem')];
      return rows.map(r => ({
        mine: r.classList.contains('mine'),
        acts: [...r.querySelectorAll(':scope > .fbHead .fbAct')].map(b => b.dataset.act),
      }));
    })()`);
    ok(aActs.length === 2, '甲这边有两条');
    const othersRow = aActs.find((r) => !r.mine);
    ok(!!othersRow && othersRow.acts.join(',') === 'reply,del',
      '甲对乙那条有「回复」「删」，没有「改」（不能改别人的话）：' + (othersRow && othersRow.acts));
    const mineRow = aActs.find((r) => r.mine);
    ok(!!mineRow && mineRow.acts.join(',') === 'reply,edit,del', '甲对自己那条有「回复」「改」「删」');

    await aWin.evalJs(`(() => {
      const row = [...document.querySelectorAll('#fbList .fbItem')].find(r => !r.classList.contains('mine'));
      row.querySelector('.fbAct[data-act=del]').click();
    })()`);
    await sleep(300);
    ok(await aWin.evalJs('document.getElementById("modal").hidden === false'), '删之前先问一句');
    ok(/删掉/.test(await aWin.evalJs('document.getElementById("mMsg").textContent')), '问的是「删掉吗」');
    // 上一轮那个「放行防火墙」得收掉，不然删留言的框里会挂着它
    ok(await aWin.evalJs('document.getElementById("mExtra").hidden === true'), '这个框里没有「放行防火墙」按钮（那是开服务时才有的）');
    await aWin.evalJs('document.getElementById("mOk").click()');
    ok(await until(async () => (await aWin.evalJs('document.querySelectorAll("#fbList .fbItem").length')) === 1, 10000),
      '确认之后那条没了');

    await bWin.evalJs('window.pet.fbRefresh()');
    ok(await until(async () => (await bWin.evalJs('document.querySelectorAll("#fbList .fbItem").length')) === 1, 8000),
      '乙那边也同步没了');

    /* ---------- 断线之后 ---------- */
    console.log('\n[断线]');
    await bWin.evalJs('window.pet.fbDisconnect()');
    await sleep(600);
    ok(await bWin.evalJs('document.getElementById("fbComposer").hidden === true'), '断开后输入框收起来');
    ok(await bWin.evalJs('document.getElementById("fbList").hidden === false'), '但旧留言还留着（不是白屏）');
    ok(await bWin.evalJs('document.querySelectorAll("#fbList .fbItem").length === 1'), '上次存下的那条还在');
    const tip = await bWin.evalJs('document.getElementById("fbEmptyTip").textContent');
    ok(/上次存下的/.test(tip), '底下说清楚这是旧的：' + tip);
    ok(await bWin.evalJs('document.querySelectorAll("#fbList .fbAct").length === 0'), '断开时不给改删按钮（点了也发不出去）');
    ok(await bWin.evalJs('document.getElementById("fbEmpty").classList.contains("compact")'), '说明块缩成顶上一条，把地方让给旧内容');

    /* ---------- 排版 ---------- */
    console.log('\n[排版]');
    /* 窗口最小 320×380、默认 400×700。整页一个滚动条，板子在最下面 ——
       要量的是：不横向溢出、滚到底能看见输入框、滚动条长在内容区里。
       光看图看不出来「差 3 像素」这种事，所以用调试协议改视口量边界。 */
    const layoutAt = async (w, h) => {
      await aWin.send('Emulation.setDeviceMetricsOverride', {
        width: w, height: h, deviceScaleFactor: 1, mobile: false,
      });
      await sleep(260);
      return aWin.evalJs(`(() => {
        const s = document.getElementById('scroll');
        s.scrollTop = s.scrollHeight;      // 滚到底，看输入框在不在
        const box = (el) => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) };
        };
        return {
          vw: innerWidth, vh: innerHeight,
          wish: box(document.getElementById('wish')),
          composer: box(document.getElementById('fbComposer')),
          reply: box(document.querySelector('.fbReplies')),
          bar: box(document.getElementById('fbBar')),
          overflowX: document.documentElement.scrollWidth > innerWidth + 1,
          docScroll: document.documentElement.scrollHeight,
        };
      })()`);
    };

    for (const [w, h, label] of [[400, 700, '默认'], [320, 380, '最小'], [560, 900, '最大']]) {
      const L = await layoutAt(w, h);
      ok(!L.overflowX, label + '尺寸（' + w + '×' + h + '）：没有横向溢出');
      ok(!!L.wish && L.wish.h > 100, label + '尺寸：板子还画得出来（高 ' + (L.wish && L.wish.h) + 'px）');
      ok(!!L.composer && L.composer.bottom <= h + 1,
        label + '尺寸：滚到底输入框整块看得见（底边 ' + (L.composer && L.composer.bottom) + ' / 窗口 ' + h + '）');
      ok(!!L.reply && L.reply.h > 20, label + '尺寸：回复还排得开（高 ' + (L.reply && L.reply.h) + 'px）');
      ok(L.docScroll <= h + 1, label + '尺寸：外层不出第二个滚动条（内容高 ' + L.docScroll + '）');
    }

    // 量完恢复默认尺寸，后面的用例还接着用
    await aWin.send('Emulation.clearDeviceMetricsOverride', {});
    await sleep(200);
    await aWin.evalJs('document.getElementById("scroll").scrollTop = 0');
    await sleep(150);

    /* ---------- 收摊：甲停服务 ---------- */
    console.log('\n[停服务]');
    const stopped = await aWin.evalJs('window.pet.fbStopHost()');
    ok(!!stopped && stopped.ok === true, '甲停掉了服务');
    await sleep(400);
    ok(await aWin.evalJs('document.getElementById("fbDot").classList.contains("on") === false'), '状态点变回灰的');
    ok(await aWin.evalJs('document.getElementById("fbComposer").hidden === true'), '停掉之后输入框也收了');
  } catch (err) {
    fail++;
    console.log('  ✗ 测试中断：' + (err && err.message || err));
  } finally {
    if (dWin) dWin.close();
    if (dPet) dPet.close();
    if (cWin) cWin.close();
    if (cPet) cPet.close();
    if (aWin) aWin.close();
    if (bWin) bWin.close();
    if (aPet) aPet.close();
    if (bPet) bPet.close();
    kill();
    await sleep(600);
    await cleanDirs();
    console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
    process.exit(fail ? 1 : 0);
  }
})();
