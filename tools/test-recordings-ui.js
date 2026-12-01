/* 录音库的桌面端自测：在真 Electron 里跑。
   ------------------------------------------------------------
   测什么：
   1) pak-audio:// 这个协议真的能把本机录音发给 <audio>
      （整段、带 Range 的分段都要对）；
   2) 窗口里「录音库」面板画得出来，条目、时长、标签都对；
   3) 拖一段进来，会先存进库，转完文字也存进库；
   4) 删的时候问一句，两个选项真的分开走。

   跑法：node tools/test-recordings-ui.js
   用 PAK_TEST=1 起独立实例，自己的 userData，不碰正在用的桌宠。
   不需要语音模型 —— 这里只验存/播/删，转写那步绕开。 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const ELECTRON = process.env.PAK_EXE || path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const IS_ELECTRON = /electron(\.exe)?$/i.test(path.basename(ELECTRON));
const ARGS = IS_ELECTRON ? ['.'] : [];
const PORT = 47913;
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

/* 一段 1 秒的静音 WAV：够让 <audio> 认出来、拿到时长，
   又不用带任何语音模型。 */
function makeWav(seconds) {
  const rate = 8000;
  const n = rate * seconds;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);          // PCM
  buf.writeUInt16LE(1, 22);          // 单声道
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  return buf;
}

(async () => {
  const userData = path.join(os.tmpdir(), 'pak-recui-' + process.pid);
  fs.mkdirSync(userData, { recursive: true });

  const wav = makeWav(2);
  const wavB64 = wav.toString('base64');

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

    // 1. 直接走 IPC：存一段、列出来、读回来
    const added = await pet.evalJs(`(async () => {
      const bin = atob(${JSON.stringify(wavB64)});
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return await window.pet.recAdd(u8, '库测试.wav', 'audio/wav');
    })()`, 30000);
    ok(added && added.ok === true && /^[0-9a-f]{16}$/.test(added.id || ''), '存进库了，拿到了 id：' + (added && added.id));
    const recId = added.id;

    const listed = await pet.evalJs('window.pet.recList()');
    ok(listed && listed.ok && listed.list.some((e) => e.id === recId), '列表里有这一条');

    const url = await pet.evalJs(`window.pet.recUrl(${JSON.stringify(recId)})`);
    ok(url === 'pak-audio://rec/' + recId, '播放地址：' + url);
    ok((await pet.evalJs(`window.pet.recUrl('../../windows/win.ini')`)) === '', '乱写的 id 拿不到地址');

    /* 2. pak-audio:// 真的能取到东西（整段 + Range）。
       页面里 fetch 会被自己的 CSP 拦，所以走主进程的 net.fetch ——
       它一样过 protocol.handle，验的是同一套代码。 */
    const whole = await pet.evalJs(`window.pet.recTestFetch(${JSON.stringify(url)})`, 30000);
    ok(whole && whole.ok, '取到了：' + (whole && (whole.error || 'ok')));
    ok(whole.status === 200, '整段取回来是 200');
    ok(whole.len === wav.length, '长度对得上：' + whole.len);
    ok(whole.head === '52494646', '内容对得上（RIFF 头，十六进制 52494646）');
    ok(whole.acceptRanges === 'bytes', '说了支持 Range');

    const part = await pet.evalJs(`window.pet.recTestFetch(${JSON.stringify(url)}, 'bytes=0-99')`, 30000);
    ok(part.status === 206, '带 Range 回 206（拖进度条靠这个）');
    ok(part.len === 100, '回的正好 100 字节');
    ok(/^bytes 0-99\//.test(part.contentRange || ''), 'Content-Range 对：' + part.contentRange);

    // 3. 窗口里画得出来
    await pet.evalJs('window.pet.asrTestOpen()');
    asr = await attach(PORT, /asr\.html/, 20000);
    ok(true, '会议纪要窗口开起来了');

    /* 页面挂上了不等于脚本跑完了：控件和点击处理是脚本末尾才挂的，
       早一点去点会报「null」或者点了没反应。等它们都出来再往下走。 */
    let uiReady = false;
    for (let i = 0; i < 60; i++) {
      uiReady = await asr.evalJs(`!!(document.getElementById('libBtn') && document.getElementById('libPane'))`);
      if (uiReady) break;
      await sleep(250);
    }
    ok(uiReady, '窗口里的控件都出来了');

    const ui = await asr.evalJs(`({
      libBtn: !!document.getElementById('libBtn'),
      pane: !!document.getElementById('libPane'),
      del: !!document.getElementById('delModal'),
    })`);
    ok(ui.libBtn, '「录音库」按钮在');
    ok(ui.pane && ui.del, '面板和删除确认框都在');

    await asr.evalJs(`document.getElementById('libBtn').click(); true`);
    await sleep(700);
    const painted = await asr.evalJs(`({
      open: !document.getElementById('libPane').hidden,
      dropHidden: document.getElementById('drop').style.display === 'none',
      rows: document.querySelectorAll('#libList .libRow').length,
      name: (document.querySelector('#libList .libName') || {}).textContent || '',
      hasPlay: !!document.querySelector('#libList .libPlay svg'),
      hasDel: !!document.querySelector('#libList .libBtns .danger svg'),
    })`);
    ok(painted.open, '点「录音库」能打开面板');
    ok(painted.dropHidden, '面板开着时拖拽区收起来');
    ok(painted.rows === 1, '画出一条：' + painted.rows);
    ok(painted.name === '库测试', '名字对：' + painted.name);
    ok(painted.hasPlay && painted.hasDel, '播放和删除的图标都画出来了');

    // 真播一下：能拿到时长，说明 <audio> 认了 pak-audio:// 这份内容
    const played = await asr.evalJs(`(async () => {
      document.querySelector('#libList .libPlay').click();
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 150));
        const row = document.querySelector('#libList .libRow');
        if (row && row.classList.contains('playing')) {
          const t = document.querySelectorAll('#libList .libTimes span')[1].textContent;
          if (t !== '--:--') return { playing: true, total: t };
        }
      }
      return { playing: false };
    })()`, 30000);
    ok(played.playing, '点播放进入了播放状态');
    ok(/0:0[12]/.test(played.total || ''), '拿到了真实时长：' + played.total);

    // 4. 删除：默认只删录音、留文字
    await asr.evalJs(`(async () => {
      await window.pet.recSaveText(${JSON.stringify(recId)}, { raw: [{ start: 0, text: '留着' }], minutes: '# 纪要' });
      document.querySelector('#libList .libBtns .danger').click();
      return true;
    })()`, 30000);
    await sleep(300);
    ok(await asr.evalJs(`!document.getElementById('delModal').hidden`), '删除前先弹确认');
    ok(await asr.evalJs(`document.querySelector('#delPick input:checked').value === '1'`), '默认「只删录音文件」');

    await asr.evalJs(`document.getElementById('delOk').click(); true`);
    await sleep(900);
    const afterDel = await asr.evalJs(`({
      closed: document.getElementById('delModal').hidden,
      rows: document.querySelectorAll('#libList .libRow').length,
      off: !!document.querySelector('#libList .libTag.off'),
      hasText: !!document.querySelector('#libList .libTag'),
    })`);
    ok(afterDel.closed, '删完把确认框收起来');
    ok(afterDel.rows === 1, '记录还在（只删了录音）');
    ok(afterDel.off, '标上了「录音已删」');

    const kept = await pet.evalJs(`window.pet.recText(${JSON.stringify(recId)})`);
    ok(kept && kept.minutes === '# 纪要', '纪要一个字没少');
    const audioGone = await pet.evalJs(`window.pet.recTestFetch('pak-audio://rec/${recId}')`, 20000);
    ok(audioGone && audioGone.status === 404, '音频文件真的没了（' + (audioGone && audioGone.status) + '）');

    // 5. 一起删
    await asr.evalJs(`(async () => {
      document.querySelector('#libList .libBtns .danger').click();
      const r = document.querySelector('#delPick input[value="0"]');
      r.checked = true;
      r.dispatchEvent(new Event('change', { bubbles: true }));
      document.getElementById('delOk').click();
      return true;
    })()`, 30000);
    await sleep(900);
    ok(await asr.evalJs(`document.querySelectorAll('#libList .libRow').length === 0`), '一起删之后列表空了');
    ok(await asr.evalJs(`!document.getElementById('libEmpty').hidden`), '空库显示「还没有存过录音」');
    ok((await pet.evalJs(`window.pet.recText(${JSON.stringify(recId)})`)) === null, '文字也删干净了');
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
