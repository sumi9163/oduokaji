/* 验证「同时进好几间房 + 收起来到桌宠身上」这一套。
   跑法：node tools/test-room-multi.js
   开三个桌宠：甲开一间、丙开一间，乙两间都进。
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

async function waitFor(fn, ms = 30000, step = 400) {
  for (let i = 0; i < ms / step; i++) {
    const v = await fn();
    if (v) return v;
    await sleep(step);
  }
  return null;
}

(async () => {
  const tag = 'pak-room-multi-' + process.pid;
  const dirA = path.join(os.tmpdir(), tag + '-A');
  const dirB = path.join(os.tmpdir(), tag + '-B');
  const dirC = path.join(os.tmpdir(), tag + '-C');
  prep(dirA, '甲');
  prep(dirB, '乙');
  prep(dirC, '丙');

  const kids = [];
  for (const p of [{ dir: dirA, port: 9371 }, { dir: dirB, port: 9372 }, { dir: dirC, port: 9373 }]) {
    const child = spawn(ELECTRON, [...ARGS, '--user-data-dir=' + p.dir, '--remote-debugging-port=' + p.port], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PAK_TEST: '1' },
    });
    child.stdout.on('data', () => {});
    child.stderr.on('data', () => {});
    kids.push(child);
  }

  let a = null, b = null, c = null, rb = null;
  try {
    a = await attach(9371, /index\.html/);
    b = await attach(9372, /index\.html/);
    c = await attach(9373, /index\.html/);

    // 甲、丙各开一间
    const ha = await a.evalJs(`window.pet.roomHost('一号房', ${PORT1}, '', '甲')`);
    ok(ha && ha.ok, '甲开起了「一号房」');
    const hc = await c.evalJs(`window.pet.roomHost('二号房', ${PORT2}, '', '丙')`);
    ok(hc && hc.ok, '丙开起了「二号房」');

    // 乙两间都进
    const j1 = await b.evalJs(`window.pet.roomJoin('http://127.0.0.1:${PORT1}', '乙', 'abcd1234', 'register', '')`);
    ok(j1 && j1.ok, '乙进了一号房');
    const j2 = await b.evalJs(`window.pet.roomJoin('http://127.0.0.1:${PORT2}', '乙', 'abcd1234', 'register', '')`);
    ok(j2 && j2.ok, '乙又进了二号房');

    // 两间都在，名字也认得出来（房间名只有 /hello 会告诉客户端）
    const st = await b.evalJs('window.pet.roomState()');
    ok(Array.isArray(st.rooms) && st.rooms.length === 2, `乙同时挂着 ${st.rooms.length} 间房`);
    const names = (st.rooms || []).map((r) => r.name).sort();
    ok(names.includes('一号房') && names.includes('二号房'), `标签上的房间名对（${names.join(' / ')}）`);
    ok(st.rooms.filter((r) => r.active).length === 1, '同一时间只有一间是「正在看」');

    // 打开聊天室，标签页应该出现两个
    await b.evalJs('window.pet.roomOpen()');
    rb = await attach(9372, /room\.html/);
    const tabs = await waitFor(async () => {
      const r = await rb.evalJs(`(() => {
        const box = document.getElementById('tabs');
        if (!box) return null;   // 页面还没解析完，等下一轮
        return { hidden: box.hidden, n: box.querySelectorAll('.tabRoom').length,
                 names: [...box.querySelectorAll('.trName')].map((e) => e.textContent) };
      })()`);
      return r && !r.hidden && r.n >= 2 ? r : null;
    });
    ok(!!tabs, '聊天室里出现了两个房间标签');
    ok(tabs && tabs.names.sort().join(',') === '一号房,二号房', `标签名字对（${tabs && tabs.names.join(' / ')}）`);

    // 点另一个标签切过去
    const target = (st.rooms || []).find((r) => !r.active);
    const switched = await rb.evalJs(`(async () => {
      const el = [...document.querySelectorAll('.tabRoom')].find((t) => t.title === ${JSON.stringify(target.url)});
      if (!el) return null;
      el.click();
      await new Promise((r) => setTimeout(r, 600));
      const s = await window.pet.roomState();
      return { active: s.active, want: ${JSON.stringify(target.key)} };
    })()`);
    ok(switched && switched.active === switched.want, '点标签能切到另一间房');

    // 先把每一间都切一遍，把「有人进来」这类系统消息的未读清掉，
    // 这样待会儿能验证「真的没有未读」时的样子。
    // 切完要等一轮轮询落地再切一次：切换那一刻还在路上的轮询回来时，
    // 会把那间当成「没在看」再加一次未读。
    await rb.evalJs(`(async () => {
      const clearAll = async () => {
        const s = await window.pet.roomState();
        for (const r of s.rooms) await window.pet.roomSwitch(r.key);
      };
      await clearAll();
      await new Promise((r) => setTimeout(r, 2000));
      await clearAll();
    })()`);

    // 收起来：窗口藏起来，但房间还连着
    const hid = await rb.evalJs(`(async () => {
      window.pet.roomHide();
      await new Promise((r) => setTimeout(r, 500));
      const badge = await window.pet.roomBadge();
      const s = await window.pet.roomState();
      return { visible: badge.visible, rooms: s.rooms.length, connected: s.connected };
    })()`);
    ok(hid && hid.visible === false, '「收起来」之后聊天室窗口藏了');
    ok(hid && hid.rooms === 2 && hid.connected, '收起来以后两间房还都连着');

    // 没有未读时也要挂着气泡（只是不带数字），不然「房间还在」就看不出来了
    const plain = await waitFor(async () => {
      const r = await b.evalJs(`(() => {
        const el = document.getElementById('roomBadge');
        return { hidden: el.hidden, text: el.textContent, hot: el.classList.contains('hot') };
      })()`);
      return r && !r.hidden ? r : null;
    }, 8000);
    ok(plain && plain.text === '💬' && !plain.hot, `没消息时挂个光秃秃的 💬（${plain && plain.text}）`);

    // 桌宠肩上挂出小气泡
    const badge = await waitFor(async () => {
      const r = await b.evalJs(`(() => {
        const el = document.getElementById('roomBadge');
        return { hidden: el.hidden, text: el.textContent, hot: el.classList.contains('hot'),
                 bottom: el.style.bottom, left: el.style.left };
      })()`);
      return r && !r.hidden ? r : null;
    }, 8000);
    ok(!!badge, '桌宠肩上挂出了聊天室小气泡');
    ok(badge && /💬/.test(badge.text), `气泡上有聊天图标（${badge && badge.text}）`);

    // 位置得落在窗口里、贴在角色右肩，不能跑到屏幕外或者压住头顶的气泡
    const geo = await b.evalJs(`(() => {
      const el = document.getElementById('roomBadge');
      const pet = document.getElementById('pet');
      const r = el.getBoundingClientRect(), p = pet.getBoundingClientRect();
      return {
        inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
        rightOfPet: r.left >= p.left + p.width * 0.6,
        w: Math.round(r.width), h: Math.round(r.height),
      };
    })()`);
    ok(geo && geo.inside, '小气泡整个都在桌宠窗口里，没被裁掉');
    ok(geo && geo.rightOfPet, '小气泡贴在角色右边，不挡头顶说话的气泡');
    ok(geo && geo.w >= 20 && geo.h >= 16, `小气泡点得着（${geo && geo.w}×${geo && geo.h}）`);

    // 甲在一号房说话（乙这会儿在二号房，一号房算未读）
    await a.evalJs(`window.pet.roomSend('一号房有人吗', {})`);
    const hot = await waitFor(async () => {
      const r = await b.evalJs(`(() => {
        const el = document.getElementById('roomBadge');
        const p = window.pet.roomBadge();
        return p.then((d) => ({ total: d.total, hidden: el.hidden, hot: el.classList.contains('hot'), text: el.textContent }));
      })()`);
      return r && r.total > 0 ? r : null;
    }, 15000);
    ok(!!hot, '没在看的房间来了消息，桌宠头上记了未读');
    ok(hot && hot.hot, '有未读时小气泡变成醒目样式');

    // 自己发的消息不该算成「没看过」的（以前房主那间会数两遍）
    const before = (await b.evalJs('window.pet.roomBadge()')).total;
    await b.evalJs(`window.pet.roomSend('我自己说一句', { room: ${JSON.stringify(target.key)} })`);
    await sleep(2500);
    const after = (await b.evalJs('window.pet.roomBadge()')).total;
    ok(after === before, `自己发的消息不涨未读（${before} → ${after}）`);

    // 点桌宠肩上的气泡 → 聊天室重新打开
    await b.evalJs(`document.getElementById('roomBadge').click()`);
    const reopened = await waitFor(async () => {
      const d = await b.evalJs('window.pet.roomBadge()');
      return d && d.visible ? d : null;
    }, 8000);
    ok(!!reopened, '点小气泡能把聊天室叫回来');
    // 未读是「另一间」来的，正在看的那间本来就干净。
    // 点开窗口只清「正在看的这间」，别的那间该留着 —— 人还没看呢。
    const kept = await b.evalJs(`(async () => {
      const d = await window.pet.roomBadge();
      return { total: d.total, perRoom: d.rooms.map((r) => r.unread) };
    })()`);
    ok(kept && kept.perRoom.some((n) => n > 0), '另一间房的未读还留着，没被一起清掉');

    // 退掉一间，另一间不受影响
    const left = await rb.evalJs(`(async () => {
      const s = await window.pet.roomState();
      const k = s.active;
      await window.pet.roomLeave(k);
      await new Promise((r) => setTimeout(r, 400));
      const t = await window.pet.roomState();
      return { before: s.rooms.length, after: t.rooms.length, connected: t.connected, active: t.active };
    })()`);
    ok(left && left.before === 2 && left.after === 1, '退一间房只退掉那一间');
    ok(left && left.connected && left.active, '剩下那间还连着，并且自动切了过去');
  } finally {
    for (const x of [a, b, c, rb]) { if (x) x.close(); }
    for (const k of kids) { try { k.kill(); } catch {} }
    await sleep(800);
    for (const d of [dirA, dirB, dirC]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch {} }
  }

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('测试崩了：', e);
  process.exit(1);
});
