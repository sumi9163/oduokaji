/* 真机验证「不用聊天室也能串门」：把桌宠真正启动两份（各自独立存档目录），
   让它们互相听见喊话、直接敲门，验证整条路在主程序里是接好的。
   跑法：node tools/test-door-live.js
   注意：会真的开两个桌宠窗口，跑完自动关掉。 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const identity = require('../identity');
const vpet = require('../vpet');

const ROOT = path.join(__dirname, '..');
/* 默认跑开发版。设了 PAK_EXE 就跑打包出来的那个 exe —— 打包版和开发版是两套
   运行环境（asar 里缺文件、版本不一样），装机前一定要用打包版跑一遍。 */
const PAK_EXE = process.env.PAK_EXE || '';
const ELECTRON = PAK_EXE || path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const ARGS = PAK_EXE ? [] : ['.'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

/* ---------- 调试通道：连上窗口里的页面，直接调 preload 暴露的接口 ---------- */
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
  // 每个调试请求都加个超时：页面那边卡住时，测试要报错退出，而不是一直挂着
  const send = (method, params, ms = 15000) => new Promise((res, rej) => {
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

/* 一个人：独立的存档目录 + 钥匙 + 好友本 + 一只宠物 */
function makePerson(dir, me, friendName, friendPub) {
  fs.mkdirSync(dir, { recursive: true });
  const id = identity.generate();
  fs.writeFileSync(path.join(dir, 'pet-identity.json'), JSON.stringify({ pub: id.pub, priv: id.priv }));
  fs.writeFileSync(path.join(dir, 'pet-room.json'), JSON.stringify({ lastName: me }));
  fs.writeFileSync(path.join(dir, 'pet-vpet.json'), JSON.stringify(vpet.adopt('cat', 'orange', '小橘')));
  fs.writeFileSync(path.join(dir, 'pet-friends.json'), JSON.stringify({
    allowVisit: true,
    friends: {
      [friendName]: {
        name: friendName, rooms: [], since: 1, lastSeen: 1,
        addr: '', port: 0, addrAt: 0, key: friendPub,
      },
    },
  }));
  return id;
}

(async () => {
  const tag = 'pak-door-live-' + process.pid;
  const dirA = path.join(os.tmpdir(), tag + '-A');
  const dirB = path.join(os.tmpdir(), tag + '-B');

  // 先造两把钥匙，互相写进对方的好友本（相当于「在聊天室里加过好友」那一步）
  const idA = identity.generate();
  const idB = identity.generate();
  makePerson(dirA, '甲', '乙', idB.pub);
  makePerson(dirB, '乙', '甲', idA.pub);
  // makePerson 自己又生成了一把，得把它换成我们手上这把，否则两边公钥对不上
  fs.writeFileSync(path.join(dirA, 'pet-identity.json'), JSON.stringify({ pub: idA.pub, priv: idA.priv }));
  fs.writeFileSync(path.join(dirB, 'pet-identity.json'), JSON.stringify({ pub: idB.pub, priv: idB.priv }));

  console.log('启动两个桌宠（各自独立存档目录）…');
  const kids = [];
  const procs = [
    { dir: dirA, port: 9347 },
    { dir: dirB, port: 9348 },
  ];
  for (const p of procs) {
    const child = spawn(ELECTRON, [...ARGS, '--user-data-dir=' + p.dir, '--remote-debugging-port=' + p.port], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
      // PAK_TEST=1 才会挂上「立刻溜一次」那个测试口子
      env: { ...process.env, PAK_TEST: '1' },
    });
    child.stdout.on('data', () => {});
    child.stderr.on('data', () => {});
    kids.push(child);
  }

  let a = null, b = null;
  const cleanup = () => {
    try { a && a.close(); } catch {}
    try { b && b.close(); } catch {}
    for (const k of kids) { try { k.kill(); } catch {} }
  };

  try {
    a = await attach(9347);
    b = await attach(9348);
    ok(true, '两个桌宠都起来了');

    // 等它们互相听见喊话（每 8 秒喊一次，门牌 45 秒内算新鲜）
    const waitDoor = async (who, label) => {
      for (let i = 0; i < 80; i++) {
        await sleep(500);
        const st = await who.evalJs('window.pet.friendsState()');
        const f = (st && st.friends || [])[0];
        if (f && f.via === 'door') return f;
      }
      return null;
    };

    const fa = await waitDoor(a, '甲');
    ok(!!fa, '甲这边看见乙「门开着」（不用进聊天室）');
    if (fa) {
      ok(fa.canVisit === true, '甲这边显示可以串门');
      ok(!!fa.addr && fa.port > 0, '甲记下了乙的门牌：' + fa.addr + ':' + fa.port);
      ok(fa.key === idB.pub, '好友本里的公钥还是聊天室给的那把（没被广播改掉）');
    }

    const fb = await waitDoor(b, '乙');
    ok(!!fb, '乙这边也看见甲门开着');

    // 甲把宠物送到乙家
    const r1 = await a.evalJs("window.pet.vpetVisit('乙','send')");
    ok(!!r1 && r1.ok === true, '甲「送过去」成功了' + (r1 && r1.error ? '（' + r1.error + '）' : ''));
    ok(!!r1 && r1.via === 'door', '走的是「直接敲门」，不是聊天室');

    let visits = [];
    for (let i = 0; i < 20; i++) {
      await sleep(250);
      visits = await b.evalJs('window.pet.vpetVisits()');
      if (visits && visits.length) break;
    }
    ok(visits.length === 1 && visits[0].from === '甲', '乙家客厅里出现了甲的宠物');
    ok(!!visits[0] && visits[0].pet && visits[0].pet.name === '小橘', '来的是「小橘」');

    /* 乙在来做客的小橘身上揍了一顿：乙那边只是演一下，甲那边该收到一句话。
       关键要验的是「没有多出一只宠物」—— poke 是句话，不是一只宠物进来了。
       这里不能写成 if (id) 才测：编号万一没传下来，整段会被静默跳过，
       看着一片绿其实一句话都没验。 */
    const visitId = visits[0] && visits[0].id;
    ok(!!visitId, '来客带着编号（没有编号就没法对它做动作）');
    {
      const rp = await b.evalJs(`window.pet.vpetVisitPoke(${JSON.stringify(String(visitId || ''))}, 'beat')`);
      ok(!!rp && rp.ok === true, '乙能在来客身上「揍一顿」');
      ok(!!rp && rp.sent === true, '这句话真送到甲那儿了（走门或聊天室）');

      let said = '';
      for (let i = 0; i < 24; i++) {
        await sleep(250);
        said = await a.evalJs("document.getElementById('bubble').textContent || ''");
        if (/揍了一顿/.test(said)) break;
      }
      ok(/揍了一顿/.test(said), '甲头顶冒出一句「把…揍了一顿」：' + said);
      ok(/乙/.test(said) && /小橘/.test(said), '说的是谁、动的是哪只');

      const stillOne = await b.evalJs('window.pet.vpetVisits()');
      ok(stillOne.length === 1, '乙家还是只有那一只来客（话没有变成第二只宠物）');

      const rb = await b.evalJs(`window.pet.vpetVisitPoke(${JSON.stringify(String(visitId || ''))}, 'hug')`);
      ok(!!rb && rb.ok === false, '乱写的动作当场拒掉，不往外发');
    }

    // 同一只宠物不能同时在两个地方：甲已经把它送去乙家了，再点「送过去」得被拦住
    const r2 = await a.evalJs("window.pet.vpetVisit('乙')");
    ok(!!r2 && r2.ok === false, '它已经在乙家了，不能再送一次');
    ok(!!r2 && /已经|还在/.test(r2.error || ''), '给的话是「已经在谁家」而不是报错');

    // 叫回来：甲把自家那只从乙家收回来，乙家客厅里那只就该没了
    const r3 = await a.evalJs('window.pet.vpetRecall()');
    ok(!!r3 && r3.ok === true, '甲「叫回来」成功了' + (r3 && r3.error ? '（' + r3.error + '）' : ''));

    let back = [];
    for (let i = 0; i < 20; i++) {
      await sleep(250);
      back = await b.evalJs('window.pet.vpetVisits()');
      if (!back || !back.length) break;
    }
    ok(!back || back.length === 0, '乙家客厅里那只走了（叫回来了）');

    const tripA = await a.evalJs('window.pet.vpetState()');
    ok(!!tripA && tripA.trip === null, '甲这边记成「它在家」了');

    // 收回来以后又能送出去了
    const r4 = await a.evalJs("window.pet.vpetVisit('乙')");
    ok(!!r4 && r4.ok === true, '叫回来以后还能再送过去');
    await a.evalJs('window.pet.vpetRecall()');

    /* 自己溜出去：主人没点，它自己跑去好友家。
       正常要等二十多分钟，这里直接叫它「现在溜一次」。 */
    await sleep(400);
    const w1 = await a.evalJs('window.pet.vpetWanderNow()');
    ok(!!w1 && w1.ok === true, '它自己溜出去了' + (w1 && w1.reason ? '（' + w1.reason + '）' : ''));
    ok(!!w1 && w1.to === '乙', '溜去的是门开着的那位好友家');

    let wv = [];
    for (let i = 0; i < 20; i++) {
      await sleep(250);
      wv = await b.evalJs('window.pet.vpetVisits()');
      if (wv && wv.length) break;
    }
    ok(wv.length === 1 && wv[0].from === '甲', '乙家客厅里又出现了甲的宠物');
    ok(!!wv[0] && wv[0].kind === 'wander', '这次标着「自己溜过来的」');

    // 已经在别人家，再让它溜一次得被拦住 —— 同一只宠物不能同时在两个地方
    const w2 = await a.evalJs('window.pet.vpetWanderNow()');
    ok(!!w2 && w2.ok === false, '已经在别人家了，不会再溜去第二家');

    const tripW = await a.evalJs('window.pet.vpetState()');
    ok(!!tripW && !!tripW.trip && tripW.trip.kind === 'wander', '甲这边记着「它自己溜出去的」');
    ok(!!tripW && tripW.trip.leftMs > 5 * 60000, '自己溜出去的，待得比主人送的久');

    // 叫回来
    const w3 = await a.evalJs('window.pet.vpetRecall()');
    ok(!!w3 && w3.ok === true, '溜出去的也能叫回来');
    let wback = [];
    for (let i = 0; i < 20; i++) {
      await sleep(250);
      wback = await b.evalJs('window.pet.vpetVisits()');
      if (!wback || !wback.length) break;
    }
    ok(!wback || wback.length === 0, '乙家客厅里那只走了');

    /* 对方关掉了「允许好友的宠物来串门」：不能把我家的记成「已出门」，
       不然界面上写着它在人家家，人家屏幕上其实什么都没有。 */
    await b.evalJs('window.pet.friendsAllowVisit(false)');
    await sleep(300);
    const r5 = await a.evalJs("window.pet.vpetVisit('乙')");
    ok(!!r5 && r5.ok === false, '对方关了串门开关，送不过去');
    ok(!!r5 && /关掉|不收/.test(r5.error || ''), '说的是「对方不收」，不是「连不上」');
    const tripAfter = await a.evalJs('window.pet.vpetState()');
    ok(!!tripAfter && tripAfter.trip === null, '送不过去就没记成「它出门了」');
    await b.evalJs('window.pet.friendsAllowVisit(true)');

    // 门牌新鲜度：不该因为没进聊天室就变灰
    const st2 = await a.evalJs('window.pet.friendsState()');
    ok(st2 && st2.doorPort > 0, '甲自己那扇门开着，端口 ' + (st2 && st2.doorPort));
    ok(st2 && st2.myPub === idA.pub, '对外报的公钥是本机这把');

    // 老版本加的好友：好友本里没有公钥。应该给一句人话，而不是一直敲不开。
    const dirC = path.join(os.tmpdir(), tag + '-C');
    makePerson(dirC, '丙', '甲', '');   // 有好友「甲」，但没记公钥
    fs.writeFileSync(path.join(dirC, 'pet-friends.json'), JSON.stringify({
      allowVisit: true,
      friends: { 甲: { name: '甲', rooms: [], since: 1, lastSeen: 1, addr: '', port: 0, addrAt: 0, key: '' } },
    }));
    const childC = spawn(ELECTRON, [...ARGS, '--user-data-dir=' + dirC, '--remote-debugging-port=9349'], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    });
    childC.stdout.on('data', () => {});
    childC.stderr.on('data', () => {});
    kids.push(childC);
    const c = await attach(9349);
    try {
      await sleep(2500);
      const rc = await c.evalJs("window.pet.vpetVisit('甲','send')");
      ok(!!rc && rc.ok === false, '没对过钥匙的好友，串门被挡下了');
      ok(!!rc && /对过钥匙|聊天室/.test(String(rc.error)), '提示说的是「一起进一次聊天室」：' + (rc && rc.error));
      const sc = await c.evalJs('window.pet.friendsState()');
      const fc = (sc && sc.friends || [])[0];
      ok(!!fc && fc.canVisit === false, '界面上这个人显示成「不能串门」');
    } finally {
      try { c.close(); } catch {}
      try { fs.rmSync(dirC, { recursive: true, force: true }); } catch {}
    }
  } finally {
    cleanup();
    await sleep(600);
    try { fs.rmSync(dirA, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(dirB, { recursive: true, force: true }); } catch {}
  }

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('真机测试崩了：', e); process.exit(1); });
