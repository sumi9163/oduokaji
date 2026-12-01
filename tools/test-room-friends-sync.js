/* 验证「换聊天室自动补加好友」这一套。
   跑法：node tools/test-room-friends-sync.js

   为什么要有这个功能：好友关系存在每间房自己的服务器上（房主那台电脑），
   换一间房那边名单是空的，明明是老好友却要重新加一遍。
   现在进房时会拿本机好友本去补 —— 但必须挡住两种错：
     · 同名冒充：这间房里注册了个同名的人，公钥对不上，不能自动加
     · 删了又回来：你亲手删掉的人，不能被自动补加又加回去

   开三个桌宠：甲开一号房、丙开二号房，乙两间都进。
   全程不打包、不碰装机目录，跑完自己收拾干净。 */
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
const PORT1 = 47895;
const PORT2 = 47896;
const PORT3 = 47897;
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
  // 先把 onopen 挂上再接别的：连接可能在赋值之前就已经开了，
  // 那时候再挂 onopen 就永远等不到 —— 整个测试卡死在这一行。
  const opened = new Promise((r) => {
    if (ws.readyState === 1) r();
    else ws.onopen = () => r();
  });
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
  await opened;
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

/* 每个实例一份独立存档目录。id 固定的话才能验证「公钥对得上才算同一个人」，
   所以让调用方传一把钥匙进来。 */
function prep(dir, name, id) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'pet-identity.json'), JSON.stringify({ pub: id.pub, priv: id.priv }));
  fs.writeFileSync(path.join(dir, 'pet-room.json'), JSON.stringify({ lastName: name }));
  fs.writeFileSync(path.join(dir, 'pet-vpet.json'), JSON.stringify(vpet.adopt('cat', 'orange', '小橘')));
}

async function waitFor(fn, ms = 30000, step = 400) {
  for (let i = 0; i < ms / step; i++) {
    const v = await fn();
    if (v) return v;
    await sleep(step);
  }
  return null;
}

(async () => {
  const tag = 'pak-friends-sync-' + process.pid;
  const dirA = path.join(os.tmpdir(), tag + '-A');
  const dirB = path.join(os.tmpdir(), tag + '-B');
  const dirC = path.join(os.tmpdir(), tag + '-C');
  const dirD = path.join(os.tmpdir(), tag + '-D');
  // 乙和甲在房间一里加过好友；丁是「这间房里注册了个同名的人」，用来验冒充
  const idA = identity.generate();
  const idB = identity.generate();
  const idC = identity.generate();
  const idD = identity.generate();
  prep(dirA, '甲', idA);
  prep(dirB, '乙', idB);
  prep(dirC, '丙', idC);
  prep(dirD, '甲', idD);   // 同名的另一个人，公钥不一样

  const kids = [];
  let a = null, b = null, c = null, d = null;
  try {
    /* 一个起好了再起下一个。
       装机版同时起四个的时候，偶尔最后一个的调试端口根本不开，
       测试就一直干等。串着起慢一点，但稳。 */
    for (const p of [{ dir: dirA, port: 9371 }, { dir: dirB, port: 9372 }, { dir: dirC, port: 9373 }, { dir: dirD, port: 9374 }]) {
      const child = spawn(ELECTRON, [...ARGS, '--user-data-dir=' + p.dir, '--remote-debugging-port=' + p.port], {
        cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PAK_TEST: '1' },
      });
      child.stdout.on('data', () => {});
      child.stderr.on('data', () => {});
      kids.push(child);
      if (p.port === 9371) a = await attach(9371, /index\.html/);
      if (p.port === 9372) b = await attach(9372, /index\.html/);
      if (p.port === 9373) c = await attach(9373, /index\.html/);
      if (p.port === 9374) d = await attach(9374, /index\.html/);
    }

    // 甲开一号房，乙进一号房，两人在一号房里成为好友
    const ha = await a.evalJs(`window.pet.roomHost('一号房', ${PORT1}, '', '甲')`);
    ok(ha && ha.ok, '甲开起了一号房');
    const jb1 = await b.evalJs(`window.pet.roomJoin('http://127.0.0.1:${PORT1}', '乙', 'abcd1234', 'register', '')`);
    ok(jb1 && jb1.ok, '乙进了一号房');

    const addOk = await waitFor(async () => {
      const r = await a.evalJs(`(async () => {
        const s = await window.pet.roomState();
        return s.users.some((u) => u.name === '乙');
      })()`);
      return r ? true : null;
    }, 15000);
    ok(!!addOk, '甲在一号房看到了乙在线');
    const addRes = await a.evalJs(`window.pet.roomAddFriend('乙')`);
    ok(addRes && addRes.ok, '甲在一号房里把乙加成好友');

    // 乙这边也拿到甲的记录（好友关系是双向的），本机好友本里应该有甲和他的公钥
    const bKnowsA = await waitFor(async () => {
      const r = await b.evalJs(`(async () => {
        const st = await window.pet.friendsState();
        const f = st.friends.find((x) => x.name === '甲');
        return f ? { key: f.key, rooms: f.rooms } : null;
      })()`);
      return r && r.key ? r : null;
    }, 15000);
    ok(!!bKnowsA, '乙的本机好友本里记下了甲');
    ok(bKnowsA && bKnowsA.key === idA.pub, '记下的公钥就是甲那把');

    /* 关键：乙退出一号房，改去丙开的二号房。
       二号房服务器上压根没有「甲」这个好友关系，以前这里就得重新加。
       现在进房时应该自动补上 —— 前提是甲也在二号房在线、而且公钥对得上。 */
    const hc = await c.evalJs(`window.pet.roomHost('二号房', ${PORT2}, '', '丙')`);
    ok(hc && hc.ok, '丙开起了二号房');
    // 甲也进二号房（用同一个名字、同一把钥匙）
    const ja2 = await a.evalJs(`window.pet.roomJoin('http://127.0.0.1:${PORT2}', '甲', 'abcd1234', 'register', '')`);
    ok(ja2 && ja2.ok, '甲也进了二号房');
    await sleep(800);
    const leave1 = await b.evalJs(`(async () => {
      const s = await window.pet.roomState();
      await window.pet.roomLeave(s.active);
      return true;
    })()`);
    ok(leave1, '乙退出一号房');
    const jb2 = await b.evalJs(`window.pet.roomJoin('http://127.0.0.1:${PORT2}', '乙', 'abcd1234', 'register', '')`);
    ok(jb2 && jb2.ok, '乙进了二号房');

    // 自动补加：乙在二号房的好友名单里应该自己冒出「甲」，不需要点任何东西
    const synced = await waitFor(async () => {
      const r = await b.evalJs(`(async () => {
        const s = await window.pet.roomState();
        const f = (s.friends || []).find((x) => x.name === '甲');
        return f ? { name: f.name, key: f.key } : null;
      })()`);
      return r || null;
    }, 20000);
    ok(!!synced, '换到二号房以后，甲自动回到好友名单里（不用重新加）');
    ok(synced && synced.key === idA.pub, '自动补上的这个人公钥也对');

    // 补加以后应该能直接私聊，不再是「你们还不是好友」
    const dm = await b.evalJs(`window.pet.roomSend('换房以后还能说话吗', { to: '甲' })`);
    ok(dm && dm.ok, '补加之后能直接私聊');

    /* 冒充：最狠的一种情况是「同名的人先占了这间房」。
       乙的好友本里记的是真甲（idA），要是这间房里叫「甲」的那个人
       公钥其实是 idD，那他是冒名的，绝不能自动加成好友。
       为了真的走到公钥核对这一步，三号房由丁（公钥 idD）来开，
       并且他注册时就用「甲」这个名字 —— 真甲这时候还没进这间房。 */
    const hd = await d.evalJs(`window.pet.roomHost('三号房', ${PORT3}, '', '甲')`);
    ok(hd && hd.ok, '冒名的人在三号房用「甲」这个名字开了房');
    // 乙离开二号房，进三号房
    await b.evalJs(`(async () => {
      const s = await window.pet.roomState();
      await window.pet.roomLeave(s.active);
    })()`);
    const jb3 = await b.evalJs(`window.pet.roomJoin('http://127.0.0.1:${PORT3}', '乙', 'abcd1234', 'register', '')`);
    ok(jb3 && jb3.ok, '乙进了三号房');
    // 给自动补加留足时间（它要是会错加，这会儿就该加上了）
    await sleep(6000);
    const impostor = await b.evalJs(`(async () => {
      const s = await window.pet.roomState();
      const st = await window.pet.friendsState();
      return {
        inRoom: (s.friends || []).some((f) => f.name === '甲'),
        bookKey: (st.friends.find((f) => f.name === '甲') || {}).key || '',
      };
    })()`);
    ok(impostor && impostor.inRoom === false, '同名但公钥不对的人，不会被自动加成好友');
    ok(impostor && impostor.bookKey === idA.pub, '好友本里「甲」还是原来那把公钥，没被顶掉');

    // 回二号房，接着测「删了好友不能被自动加回来」
    await b.evalJs(`(async () => {
      const s = await window.pet.roomState();
      await window.pet.roomLeave(s.active);
    })()`);
    const back2 = await b.evalJs(`window.pet.roomJoin('http://127.0.0.1:${PORT2}', '乙', 'abcd1234', 'login', '')`);
    ok(back2 && back2.ok, '乙回到二号房');

    /* 删了好友不能被自动加回来：
       乙在二号房把甲删掉，然后退房再进来，甲不应该自己回来。 */
    const removed = await b.evalJs(`(async () => {
      const s = await window.pet.roomState();
      const r = await window.pet.roomRemoveFriend('甲', s.active);
      const st = await window.pet.friendsState();
      return { ok: r.ok, inBook: st.friends.some((f) => f.name === '甲') };
    })()`);
    ok(removed && removed.ok, '乙在二号房把甲删掉');
    ok(removed && removed.inBook === false, '删好友时本机好友本也一起删了');

    const again = await b.evalJs(`(async () => {
      const s = await window.pet.roomState();
      await window.pet.roomLeave(s.active);
      const r = await window.pet.roomJoin('http://127.0.0.1:${PORT2}', '乙', 'abcd1234', 'login', '');
      return r.ok;
    })()`);
    ok(again, '乙退房又重新进二号房');
    // 等几轮轮询，确认甲没被自动加回来
    await sleep(6000);
    const stillGone = await b.evalJs(`(async () => {
      const s = await window.pet.roomState();
      const st = await window.pet.friendsState();
      return {
        inRoom: (s.friends || []).some((f) => f.name === '甲'),
        inBook: st.friends.some((f) => f.name === '甲'),
      };
    })()`);
    ok(stillGone && stillGone.inRoom === false, '删掉的人不会被自动补加回来');
    ok(stillGone && stillGone.inBook === false, '本机好友本里也没有自己冒回来');

    // 手动重新加，应该能加回来（拉黑不是永久的）
    const readd = await b.evalJs(`window.pet.roomAddFriend('甲')`);
    ok(readd && readd.ok, '手动重新加好友还能加成');
    const back = await b.evalJs(`(async () => {
      const st = await window.pet.friendsState();
      return st.friends.some((f) => f.name === '甲');
    })()`);
    ok(back === true, '手动加回来以后本机好友本里也有了');
  } finally {
    for (const x of [a, b, c, d]) { if (x) x.close(); }
    for (const k of kids) { try { k.kill(); } catch {} }
    await sleep(800);
    for (const dir of [dirA, dirB, dirC, dirD]) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
  }

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('测试崩了：', e);
  process.exit(1);
});
