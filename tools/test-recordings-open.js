/* 录音库「点开看旧文字」的自测：在真 Electron 里跑。
   ------------------------------------------------------------
   测什么：
   1) 转过文字的录音，点名字就直接把上次的原文和纪要摆出来，
      不再转一遍（进度条不出现、不报错）；
   2) 长录音（超过 15 分钟）即使库里存着说话人编号，界面上也不显示；
      短录音照常显示；
   3) 刷新按钮仍然是「重新转」的意思（这里只验它会真的去读音频）。

   跑法：node tools/test-recordings-open.js
   用 PAK_TEST=1 起独立实例，自己的 userData，不碰正在用的桌宠。
   第 1、2 条不走转写，但第 5 条要真的去转一次（用 2 秒静音，
   转不出字就会报「没听出话」）。所以模型得先备好 ——
   不然它会现场下 126MB，等 80 多秒，这里等不了那么久。 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const ELECTRON = process.env.PAK_EXE || path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const IS_ELECTRON = /electron(\.exe)?$/i.test(path.basename(ELECTRON));
const ARGS = IS_ELECTRON ? ['.'] : [];
const PORT = 47917;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const ok = (c, l, x) => {
  if (c) { pass++; console.log('  ✓ ' + l); }
  else { fail++; console.log('  ✗ ' + l + (x ? '：' + x : '')); }
};

async function pages(port) {
  try { return await (await fetch(`http://127.0.0.1:${port}/json`)).json(); }
  catch { return []; }
}

async function attach(port, re, timeoutMs = 40000) {
  let page = null;
  for (let i = 0; i < timeoutMs / 250; i++) {
    await sleep(250);
    page = (await pages(port)).find((t) => t.type === 'page' && re.test(t.url));
    if (page) break;
  }
  if (!page) throw new Error('没等到页面（' + re + '）');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const send = (method, params, ms = 60000) => new Promise((res, rej) => {
    const i = ++id;
    const t = setTimeout(() => { pending.delete(i); rej(new Error('调试请求超时：' + method)); }, ms);
    pending.set(i, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  await new Promise((r) => (ws.onopen = r));
  await send('Runtime.enable');

  const evalJs = async (expr, ms = 60000) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, ms);
    if (r.result && r.result.exceptionDetails) {
      throw new Error('页面里报错：' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  return { evalJs, close: () => { try { ws.close(); } catch {} } };
}

/* 引擎和模型从临时目录拷过去（跟 tools/test-asr.js 一个路数），
   省掉现场下载。临时目录里没有就让它自己下 —— 那会比较慢，
   第 5 条可能会因为等不及而失败，所以最好先跑一次 tools/test-asr.js。 */
function seedModels(userData) {
  const TMP = os.tmpdir();
  const pairs = [
    [path.join(TMP, 'dl-engine', 'package'), path.join(userData, 'asr', 'engine')],
    [path.join(TMP, 'models'), path.join(userData, 'asr', 'model')],
    [path.join(TMP, 'pak-diar', 'model'), path.join(userData, 'asr', 'diar')],
  ];
  for (const [src, dst] of pairs) {
    if (!fs.existsSync(src)) continue;
    fs.mkdirSync(dst, { recursive: true });
    for (const f of fs.readdirSync(src)) {
      const to = path.join(dst, f);
      if (!fs.existsSync(to)) fs.copyFileSync(path.join(src, f), to);
    }
  }
  // 切段模型不在模型目录里，单独一份
  const vad = path.join(TMP, 'silero_vad.onnx');
  if (fs.existsSync(vad)) {
    fs.mkdirSync(path.join(userData, 'asr'), { recursive: true });
    const to = path.join(userData, 'asr', 'vad.onnx');
    if (!fs.existsSync(to)) fs.copyFileSync(vad, to);
  }
}

// 一段静音 WAV：够让 <audio> 认出来、拿到时长
function makeWav(seconds) {
  const rate = 8000;
  const n = rate * seconds;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  return buf;
}

// 按名字找那一行再点它的名字（列表顺序是新存的在前，按下标会点错）
const clickName = (name) => `(async () => {
  const rows = [...document.querySelectorAll('#libList .libRow')];
  const row = rows.find((r) => {
    const n = r.querySelector('.libName');
    return n && n.textContent === ${JSON.stringify(name)};
  });
  if (!row) return 'no-row';
  row.querySelector('.libName').click();
  for (let k = 0; k < 40; k++) {
    await new Promise((r) => setTimeout(r, 100));
    if (document.getElementById('prog').hidden) return 'ok';
  }
  return 'prog-still-open';
})()`;

const readUi = `({
  segs: document.querySelectorAll('#segList .seg').length,
  who: [...document.querySelectorAll('#segList .seg .who')].map((w) => w.textContent),
  text: [...document.querySelectorAll('#segList .seg .x')].map((x) => x.textContent).join('|'),
  meta: document.getElementById('resultMeta').textContent,
  foot: document.getElementById('footNote').textContent,
  progHidden: document.getElementById('prog').hidden,
  err: !!document.getElementById('err'),
  minHidden: document.getElementById('minutesBody').hidden,
  minutes: document.getElementById('minutesBody').textContent,
  makeDisabled: document.getElementById('makeMinutes').disabled,
  dropShown: document.getElementById('drop').style.display !== 'none',
})`;

(async () => {
  const userData = path.join(os.tmpdir(), 'pak-recopen-' + process.pid);
  fs.mkdirSync(userData, { recursive: true });
  seedModels(userData);

  const wavB64 = makeWav(2).toString('base64');

  const child = spawn(ELECTRON, [...ARGS, '--user-data-dir=' + userData, '--remote-debugging-port=' + PORT], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PAK_TEST: '1' },
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});

  let pet = null, asr = null;
  try {
    pet = await attach(PORT, /index\.html/);
    ok(true, '桌宠起来了');

    // 两条录音：一条短的（带说话人），一条长的（带说话人，时长 20 分钟）
    const ids = await pet.evalJs(`(async () => {
      const bin = atob(${JSON.stringify(wavB64)});
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const a = await window.pet.recAdd(u8, '短会.wav', 'audio/wav');
      const b = await window.pet.recAdd(u8, '长会.wav', 'audio/wav');
      return [a.id, b.id];
    })()`, 30000);
    ok(Array.isArray(ids) && ids.length === 2, '存了两条录音');

    const shortId = ids[0], longId = ids[1];

    // 短的那条：3 句、两个说话人、带纪要
    await pet.evalJs(`window.pet.recSaveText(${JSON.stringify(shortId)}, {
      raw: [
        { start: 0, end: 3, text: '先看预算', speaker: 1 },
        { start: 3, end: 6, text: '预算够了', speaker: 2 },
        { start: 6, end: 9, text: '那就定这个', speaker: 1 },
      ],
      speakers: 2,
      dur: 9,
    })`, 20000);
    await pet.evalJs(`window.pet.recSaveText(${JSON.stringify(shortId)}, { minutes: '## 要点\\n\\n预算通过' })`, 20000);

    // 长的那条：20 分钟，存着 3 个说话人编号（老版本留下的那种）
    await pet.evalJs(`window.pet.recSaveText(${JSON.stringify(longId)}, {
      raw: [
        { start: 0, end: 4, text: '这场会很长', speaker: 1 },
        { start: 4, end: 8, text: '确实很长', speaker: 2 },
        { start: 8, end: 12, text: '继续', speaker: 3 },
      ],
      speakers: 3,
      dur: 1200,
    })`, 20000);

    await pet.evalJs('window.pet.asrTestOpen()');
    asr = await attach(PORT, /asr\.html/, 20000);
    ok(true, '会议纪要窗口开起来了');

    /* 页面挂上了不等于脚本跑完了：按钮的点击处理是脚本末尾才挂的，
       早一点去点会什么都没发生。等到按钮真的响应了再往下走。 */
    let uiReady = false;
    for (let i = 0; i < 60; i++) {
      uiReady = await asr.evalJs(`!!(document.getElementById('libBtn') && document.getElementById('title'))`);
      if (uiReady) break;
      await sleep(250);
    }
    ok(uiReady, '窗口里的控件都出来了');

    await asr.evalJs(`document.getElementById('libBtn').click(); true`);
    await sleep(700);
    const rows = await asr.evalJs(`[...document.querySelectorAll('#libList .libRow .libName')].map((n) => n.textContent)`);
    ok(rows.length === 2, '库里画了两条：' + rows.join(' / '));

    // 1. 短的那条：点名字，直接看上次的字
    const t0 = Date.now();
    const openedShort = await asr.evalJs(clickName('短会'));
    const cost = Date.now() - t0;
    ok(openedShort === 'ok', '点「短会」打开完了（' + openedShort + '）');
    const short = await asr.evalJs(readUi);

    ok(short.segs === 3, '三句原文直接摆出来了：' + short.segs);
    ok(short.text === '先看预算|预算够了|那就定这个', '文字对得上：' + short.text);
    ok(short.who.join(',') === '说话人1,说话人2,说话人1', '短录音照常显示说话人：' + short.who.join(','));
    ok(!short.minHidden && /预算通过/.test(short.minutes), '上次的纪要也摆回来了');
    ok(!short.err, '没报错（说明没去转写）');
    ok(short.progHidden, '进度条没出现过');
    ok(!/转了/.test(short.meta), '标题里没有「转了 N 秒」：' + short.meta);
    ok(/3 句/.test(short.meta) && /2 人说话/.test(short.meta), '标题里有句数和人数：' + short.meta);
    ok(/上次存好的|上次转好的/.test(short.foot), '说明这是上次存好的：' + short.foot);
    ok(/发给过 AI/.test(short.foot), '有纪要就说明纪要发过 AI：' + short.foot);
    ok(!short.makeDisabled, '「整理一下」能点');
    ok(!short.dropShown, '进了结果页，不在拖拽页');
    ok(cost < 4000, '没等转写，' + cost + 'ms 就摆出来了');

    // 2. 长的那条：点名字，不显示说话人编号
    await asr.evalJs(`document.getElementById('libBtn').click(); true`);
    await sleep(700);
    const openedLong = await asr.evalJs(clickName('长会'));
    ok(openedLong === 'ok', '点「长会」打开完了（' + openedLong + '）');
    const long = await asr.evalJs(readUi);
    ok(long.segs === 3, '长录音的三句也在：' + long.segs);
    ok(long.who.length === 0, '长录音不显示说话人编号：' + long.who.join(','));
    ok(!/人说话/.test(long.meta), '标题里也不写人数：' + long.meta);
    ok(/20:00/.test(long.meta), '时长按索引里的 20 分钟：' + long.meta);
    ok(/超过 15 分钟/.test(long.foot), '说明为什么没有编号：' + long.foot);
    ok(!long.err && long.progHidden, '没转写、没报错');

    // 库里那份文字不能被我改动 —— 以后模型变好还要能重新分辨
    const kept = await pet.evalJs(`window.pet.recText(${JSON.stringify(longId)})`);
    ok(kept && kept.raw.filter((p) => p.speaker != null).length === 3,
      '库里存的编号原样还在：' + (kept && kept.raw.filter((p) => p.speaker != null).length));

    // 3. 只剩文字、录音已经删掉的那种：点名字照样能看
    await pet.evalJs(`window.pet.recRemove(${JSON.stringify(shortId)}, true)`, 20000);
    await asr.evalJs(`document.getElementById('libBtn').click(); true`);
    await sleep(700);
    const openedGone = await asr.evalJs(clickName('短会'));
    ok(openedGone === 'ok', '录音删了、文字还在的那条也能点开（' + openedGone + '）');
    const gone = await asr.evalJs(readUi);
    ok(gone.segs === 3 && gone.text === '先看预算|预算够了|那就定这个', '文字照常摆出来：' + gone.text);
    ok(!gone.err, '没报「文件已经被删了」');
    ok(gone.progHidden, '进度条还是收着的');

    /* 4. 列表上「有文字」那个标没更新，也得能直接看。
        （面板是打开时画的；转完文字后标还在旧状态，信它就会白转一遍） */
    const stale = await asr.evalJs(`(async () => {
      const row = [...document.querySelectorAll('#libList .libRow')].find((r) => {
        const n = r.querySelector('.libName');
        return n && n.textContent === '长会';
      });
      if (!row) return 'no-row';
      // 把标去掉，模拟列表没刷新
      const tag = row.querySelector('.libTag');
      if (tag) tag.remove();
      row.querySelector('.libName').click();
      for (let k = 0; k < 40; k++) {
        await new Promise((r) => setTimeout(r, 100));
        if (document.getElementById('prog').hidden) break;
      }
      return {
        segs: document.querySelectorAll('#segList .seg').length,
        err: !!document.getElementById('err'),
      };
    })()`);
    ok(stale && stale.segs === 3 && !stale.err, '列表标没更新也能直接看旧文字：' + JSON.stringify(stale));

    // 5. 刷新按钮仍然是「重新转」：没有模型时会报错，说明它真的去转了
    await asr.evalJs(`document.getElementById('libBtn').click(); true`);
    await sleep(700);
    const clicked = await asr.evalJs(`(() => {
      const rows = [...document.querySelectorAll('#libList .libRow')];
      const row = rows.find((r) => {
        const n = r.querySelector('.libName');
        return n && n.textContent === '长会';
      });
      if (!row) return false;
      row.querySelector('.libBtns button').click();
      return true;
    })()`);
    ok(clicked === true, '找到「长会」的刷新按钮');
    let forced = null;
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      forced = await asr.evalJs(`({
        err: !!document.getElementById('err'),
        errText: (document.getElementById('err') || {}).textContent || '',
        progText: document.getElementById('progText').textContent,
        segs: document.querySelectorAll('#segList .seg').length,
      })`);
      // 没装引擎时会报错；装了引擎会走转写（静音 wav 转不出字，也会报「没听出话」）
      if (forced.err) break;
    }
    ok(forced && forced.err, '刷新按钮真的去转写了（' + ((forced && forced.errText) || '').slice(0, 70) + '）');
  } catch (e) {
    fail++;
    console.log('  ✗ 测试崩了：' + (e && e.message || e));
  } finally {
    try { asr && asr.close(); } catch {}
    try { pet && pet.close(); } catch {}
    try { child.kill(); } catch {}
    await sleep(600);
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
    console.log(`\n通过 ${pass}，失败 ${fail}`);
    process.exit(fail ? 1 : 0);
  }
})();
