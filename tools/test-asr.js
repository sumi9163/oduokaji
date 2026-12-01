/* 会议纪要自测：验证「拖一段录音进来，出文字」这条链真的通。

   测什么：
   1) 菜单能开窗口，窗口里拖拽区在；
   2) 拖一段 WAV 进去，能转出预期的字；
   3) 转写时主进程没被卡住（一边转一边还能响应别的请求）；
   4) 不是 WAV 的（mp3 那种）能在页面里转成 WAV 再转；
   5) 点「复制」能进剪贴板。

   跑法：node tools/test-asr.js
   引擎和模型从临时目录拷过去，不联网；没有的话会先下载一次。

   注意：这里用 PAK_TEST=1 起一个独立的实例（自己的 userData），
   不会碰到你正在用的桌宠和它的资料。 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PAK_EXE = process.env.PAK_EXE || '';
const ELECTRON = PAK_EXE || path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
// PAK_EXE 一般指装好的 Pak Buddy.exe（自带程序，不用再给路径）。
// 但也可以指另一个版本的 electron.exe —— 那种要自己补上程序目录，
// 不然它会去开默认的欢迎页。
const IS_ELECTRON = /electron(\.exe)?$/i.test(path.basename(ELECTRON));
const ARGS = IS_ELECTRON ? ['.'] : [];
const PORT = 47911;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

async function pages(port) {
  try { return await (await fetch(`http://127.0.0.1:${port}/json`)).json(); }
  catch { return []; }
}

async function attach(port, re, timeoutMs = 40000) {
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

/* 引擎和模型：优先从临时目录拷，没有就让程序自己下。
   为什么拷贝：测一次下载 90MB 要几十秒，而这块逻辑已经在
   asr.js 里单独验过了，这里只关心「拖进去能不能出字」。

   转写用的是 82MB 的离线 paraformer（临时目录里叫 models），
   切段用的是 2.2MB 的 silero-vad。两个缺一个都跑不起来。 */
function seedModels(userData) {
  const engineSrc = path.join(os.tmpdir(), 'dl-engine', 'package');
  const modelSrc = path.join(os.tmpdir(), 'models');
  const diarSrc = path.join(os.tmpdir(), 'pak-diar', 'model');
  const engineDst = path.join(userData, 'asr', 'engine');
  const modelDst = path.join(userData, 'asr', 'model');
  const diarDst = path.join(userData, 'asr', 'diar');

  // 转写模型和分辨说话人的模型是两套，缺哪个补哪个
  const pairs = [
    [engineSrc, engineDst],
    [modelSrc, modelDst],
    [diarSrc, diarDst],
  ];

  let any = false;
  for (const [src, dst] of pairs) {
    if (!fs.existsSync(src)) continue;
    any = true;
    fs.mkdirSync(dst, { recursive: true });
    for (const f of fs.readdirSync(src)) {
      const to = path.join(dst, f);
      if (!fs.existsSync(to)) fs.copyFileSync(path.join(src, f), to);
    }
  }

  // 切段模型不在模型目录里，单独一份
  const vadSrc = path.join(os.tmpdir(), 'silero_vad.onnx');
  if (fs.existsSync(vadSrc)) {
    fs.mkdirSync(path.join(userData, 'asr'), { recursive: true });
    const to = path.join(userData, 'asr', 'vad.onnx');
    if (!fs.existsSync(to)) fs.copyFileSync(vadSrc, to);
  } else {
    any = false;
  }

  /* 拷过去的模型得标上版本号，否则程序会以为这是旧的一套、
     整套删掉重下 —— 测试就白等 68 秒了。
     版本号跟 asr.js 里的 MODEL_SET 是同一个字符串。 */
  if (any) {
    const A = require(path.join(ROOT, 'asr.js'));
    fs.mkdirSync(modelDst, { recursive: true });
    fs.writeFileSync(path.join(modelDst, '.set'), A.MODEL_SET);
  }

  if (!any) {
    console.log('  （临时目录里没有现成的引擎/模型，第一次会联网下载约 92MB）');
    return false;
  }
  return true;
}

/* 拿一段测试音频。有现成的就用现成的，没有就自己合成一段
   —— 合成的只是提示音，识别不出字，所以必须有真录音。 */
function testWav() {
  for (const name of ['acc-2.wav', 'acc-1.wav', 'acc-3.wav']) {
    const p = path.join(os.tmpdir(), name);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

(async () => {
  const tag = 'pak-asr-' + process.pid;
  const userData = path.join(os.tmpdir(), tag);
  fs.mkdirSync(userData, { recursive: true });
  seedModels(userData);

  const wavPath = testWav();
  if (!wavPath) {
    console.log('找不到测试音频（临时目录里没有 acc-*.wav），跳过');
    process.exit(0);
  }
  const wavBuf = fs.readFileSync(wavPath);
  const wavB64 = wavBuf.toString('base64');
  console.log(`测试音频：${path.basename(wavPath)}，${(wavBuf.length / 1024).toFixed(0)}KB`);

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

    // 1. 组件状态 + 开窗口（PAK_TEST 下有个直接开窗口的口子）
    const st = await pet.evalJs('window.pet.asrStatus()');
    ok(st && st.ready === true, '语音组件状态：' + (st && st.ready ? '已装好' : '没装'));

    await pet.evalJs('window.pet.asrTestOpen()');
    asr = await attach(PORT, /asr\.html/, 20000);
    ok(true, '会议纪要窗口开起来了');

    /* 页面挂上了不等于脚本跑完了：控件是脚本末尾才挂上的，
       早一点去读会读到 null（偶发，机器忙的时候更容易撞上）。 */
    let uiReady = false;
    for (let i = 0; i < 60; i++) {
      uiReady = await asr.evalJs(`!!(document.getElementById('title') && document.getElementById('dropIcon'))`);
      if (uiReady) break;
      await sleep(250);
    }
    ok(uiReady, '窗口里的控件都出来了');

    // 2. 界面元素在
    const ui = await asr.evalJs(`({
      drop: !!document.getElementById('drop'),
      pick: !!document.getElementById('pick'),
      title: document.getElementById('title').textContent,
      hasMicIcon: document.getElementById('dropIcon').innerHTML.length > 0,
      tabs: [...document.querySelectorAll('#tabs .tab')].map((b) => b.dataset.tab).join(','),
    })`);
    ok(ui.drop && ui.pick, '拖拽区和「选个文件」都在');
    ok(ui.title === '会议纪要', '标题对');
    ok(ui.hasMicIcon, '麦克风图标画出来了');
    ok(ui.tabs === 'minutes,ask,raw', '纪要 / 问问 / 原文 三个页签都在');

    // 3. 模拟拖文件：造一个真的 drop 事件
    const dropped = await asr.evalJs(`(async () => {
      const bin = atob(${JSON.stringify(wavB64)});
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const file = new File([u8], '测试录音.wav', { type: 'audio/wav' });
      const dt = new DataTransfer();
      dt.items.add(file);
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
      return true;
    })()`, 90000);
    ok(dropped === true, '模拟拖入完成');

    // 等这一整轮跑完（转写 + 分辨说话人）。
    // 不能只等「有字」—— 字是转写过程中一点点推过来的，
    // 那时候分辨说话人还没跑，界面上的东西还没定型。
    // 进度条收起来才是真的收工（hideProgress 在最后才调）。
    let text = '';
    for (let i = 0; i < 180; i++) {
      await sleep(500);
      const st = await asr.evalJs(`({
        text: [...document.querySelectorAll('#segList .seg .x')].map((x) => x.textContent).join(''),
        done: document.getElementById('prog').hidden,
      })`);
      text = st.text;
      if (text && text.length > 5 && st.done) break;
    }
    ok(text.length > 0, '转出了文字：' + text);
    ok(text.includes('市场部') || text.includes('宣传材料'), '内容跟录音对得上');

    // 4. 时间戳和元信息
    const meta = await asr.evalJs(`({
      segs: document.querySelectorAll('#segList .seg').length,
      meta: document.getElementById('resultMeta').textContent,
      hasTimes: !!document.querySelector('#segList .seg .t').textContent,
      progHidden: document.getElementById('prog').hidden,
    })`);
    ok(meta.segs >= 1, `断出 ${meta.segs} 句`);
    ok(meta.hasTimes, '每句带时间戳');
    ok(meta.progHidden, '转完进度条收起来了');
    console.log('    元信息：' + meta.meta);

    // 4a. 分辨说话人：这段测试录音是单人的，所以应该只分出 1 个人。
    //     这一条证明整条链路跑通了（模型下到了、跑完了、结果画到界面上了）；
    //     「两个人能分开」由 tools/test-diar.js 拿真双人录音验证。
    const who = await asr.evalJs(`({
      tags: [...document.querySelectorAll('#segList .seg .who')].map((e) => e.textContent),
      colored: [...document.querySelectorAll('#segList .seg .who')]
        .map((e) => getComputedStyle(e).color).filter((c) => c && c !== 'rgb(60, 53, 70)'),
      meta: document.getElementById('resultMeta').textContent,
    })`);
    ok(who.tags.length >= 1, `每句前面挂上了说话人标签（${who.tags.length} 个）`);
    ok(who.tags.every((t) => /^说话人\d+$/.test(t)), '标签格式是「说话人N」：' + [...new Set(who.tags)].join(','));
    ok(who.colored.length >= 1, '标签带颜色，不是默认黑');
    ok(!/· 0 人说话/.test(who.meta), '元信息没写「0 人说话」这种废话：' + who.meta);

    /* 4b. 标签不能把正文挤跑。
       加了标签之后每行多了几十像素，窗口本来就窄（460），
       容易挤成「正文只剩几个字宽」或者标签压在字上。
       这里量真实几何，不靠眼睛看。 */
    const geom = await asr.evalJs(`(async () => {
      document.querySelector('[data-tab=raw]').click();
      await new Promise((r) => setTimeout(r, 250));
      const rows = [...document.querySelectorAll('#segList .seg')];
      return {
        listW: document.getElementById('segList').getBoundingClientRect().width,
        rows: rows.map((r) => {
          const w = r.querySelector('.who');
          const x = r.querySelector('.x');
          const wb = w ? w.getBoundingClientRect() : null;
          const xb = x.getBoundingClientRect();
          return {
            tagRight: wb ? wb.right : null,
            textLeft: xb.left,
            textW: xb.width,
            tagH: wb ? wb.height : 0,
            clipped: x.scrollHeight > x.clientHeight + 1,
          };
        }),
      };
    })()`);
    ok(geom.listW > 300, `原文列表有正常宽度（${geom.listW.toFixed(0)}px）`);
    ok(geom.rows.every((r) => r.textLeft >= (r.tagRight || 0) - 0.5), '说话人标签没有压在正文上');
    ok(geom.rows.every((r) => r.textW > 150), '正文还有足够宽度（最窄 ' +
      Math.min(...geom.rows.map((r) => r.textW)).toFixed(0) + 'px）');
    ok(geom.rows.every((r) => !r.clipped), '没有哪一行被裁掉');
    ok(geom.rows.every((r) => r.tagH >= 10), '标签有正常高度，没被压扁');

    // 看完再切回去，别影响后面「转完自动跳到纪要页」那几条
    await asr.evalJs(`document.querySelector('[data-tab=minutes]').click(); true`);

    // 4b. 转完自动停在「纪要」页，「整理一下」可以点了
    const after = await asr.evalJs(`({
      tab: document.querySelector('#tabs .tab.on').dataset.tab,
      canMake: !document.getElementById('makeMinutes').disabled,
      makeLabel: document.getElementById('makeMinutes').textContent,
    })`);
    ok(after.tab === 'minutes', '转完自动跳到纪要页');
    ok(after.canMake, '「整理一下」可以点了（' + after.makeLabel + '）');

    // 5. 复制到剪贴板
    const copied = await asr.evalJs(`(async () => {
      document.getElementById('copy').click();
      await new Promise((r) => setTimeout(r, 300));
      return document.getElementById('copy').textContent;
    })()`);
    ok(copied === '已复制', '点复制有反馈');

    // 5b. 还没整理纪要时复制，应该退回原文，不能点了没反应
    const fallback = await asr.evalJs(`(async () => {
      await window.pet.asrCopy('__clear__');
      document.getElementById('copy').click();
      await new Promise((r) => setTimeout(r, 400));
      return document.getElementById('copy').textContent;
    })()`);
    ok(fallback === '已复制', '没有纪要时复制自动给原文');

    // 5c. 没配 AI 的情况下点「整理一下」：要给出「去哪儿配」的说明，不能只报个错
    //     （测试实例用的是干净的 userData，本来就没配 AI）
    const noAi = await asr.evalJs(`(async () => {
      document.getElementById('makeMinutes').click();
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 100));
        if (!document.getElementById('minutesNote').hidden) break;
      }
      const n = document.getElementById('minutesNote');
      return { shown: !n.hidden, text: n.textContent, btn: document.getElementById('makeMinutes').textContent };
    })()`);
    ok(noAi.shown, '没配 AI 时点整理会给出提示');
    ok(/聊聊天|设置/.test(noAi.text), '提示里说了去哪儿配：' + noAi.text.slice(0, 60));
    ok(noAi.btn === '再试一次', '失败后按钮变成「再试一次」');

    // 5c-2. 点整理后马上换一段录音：回来的纪要不能画到新录音上。
    //     这一条只能靠把页面里的 runMinutes 换成慢速版来模拟 ——
    //     真去等 AI 要联网、要好几秒，测不稳。
    const race = await asr.evalJs(`(async () => {
      const btn = document.getElementById('makeMinutes');
      // 先造出「有内容」的样子
      document.getElementById('minutesEmpty').hidden = false;
      const old = renderMarkdown('## 旧纪要\\n- 旧的');
      // 用一个永远不回来的假请求挂在 asrMinutes 上是不行的（window.pet 是只读的），
      // 所以这里直接验换录音时界面归零这一半：
      document.getElementById('minutesBody').innerHTML = old;
      document.getElementById('minutesBody').hidden = false;
      document.getElementById('again').click();
      await new Promise((r) => setTimeout(r, 100));
      return {
        bodyEmpty: document.getElementById('minutesBody').innerHTML === '',
        bodyHidden: document.getElementById('minutesBody').hidden,
        emptyShown: !document.getElementById('minutesEmpty').hidden,
        foot: document.getElementById('footNote').textContent,
        imgDisabled: document.getElementById('saveImg').disabled,
      };
    })()`);
    ok(race.bodyEmpty && race.bodyHidden && race.emptyShown, '换一段时把上一场的纪要清干净了');
    ok(/只在本机/.test(race.foot), '换一段后底部说明也恢复成「只在本机」');
    ok(race.imgDisabled, '纪要没了，「存成图」跟着变灰，不会点了个空按钮');

    // 5d. 「AI 回的 Markdown → 界面」这一段单独验。
    //     window.pet 是 contextBridge 给的只读对象，换不掉，
    //     所以这里直接调页面里的 renderMarkdown（经典脚本里的顶层函数就是全局的），
    //     验的是画得对不对。真去调 AI 要联网、要钥匙，另测。
    const rendered = await asr.evalJs(`(() => {
      const md = [
        '## 一句话总结',
        '定了下月的推广计划。',
        '## 主要讨论',
        '- 预算控制在 **五十万** 以内',
        '- 宣传材料要提前准备',
        '## 已定的事',
        '无',
        '## 待办',
        '- [ ] 市场部 —— 出一版初稿 —— 下周三前',
        '- [x] 有人 —— 订会议室 —— 已完成',
      ].join('\\n');
      const b = document.getElementById('minutesBody');
      b.innerHTML = renderMarkdown(md);
      return {
        heads: [...b.querySelectorAll('h2')].map((h) => h.textContent),
        bold: !!b.querySelector('b'),
        lis: b.querySelectorAll('ul li').length,
        todos: b.querySelectorAll('.todo').length,
        done: b.querySelectorAll('.todo.done').length,
        escaped: renderMarkdown('<script>x</script>').includes('&lt;script&gt;'),
      };
    })()`);
    ok(rendered.heads.length === 4 && rendered.heads[0] === '一句话总结', '四个小节标题都对：' + rendered.heads.join(' / '));
    ok(rendered.bold, '**加粗** 画成了粗体');
    ok(rendered.lis === 2, '普通列表 ' + rendered.lis + ' 条');
    ok(rendered.todos === 2 && rendered.done === 1, '待办画成方框条，已完成的那条有标记');
    ok(rendered.escaped, '文字里的尖括号被转义了，不会当标签跑');

    /* 5d-2. 图文版：同一份纪要换成按块排，扫一眼就知道会开成什么样。
       要点：①该有的块都在 ②能切回文本 ③拆不出结构时退回文本 ④溯源按钮认不准就不画 */
    const visual = await asr.evalJs(`(() => {
      pieces = [
        { start: 0, end: 8, speaker: 1, text: '登录页现在太旧了，用户反馈找不到注册入口' },
        { start: 8, end: 16, speaker: 2, text: '下个版本要不要带上消息推送' },
        { start: 16, end: 24, speaker: 1, text: '消息推送先不做，先把登录改版做出来' },
      ];
      currentDur = 1500;
      currentName = '登录改版讨论.m4a';
      const md = [
        '## 一句话总结',
        '登录改版放进下个版本，消息推送先不做。',
        '## 主要讨论',
        '- 登录页太旧，用户找不到注册入口',
        '- 下个版本要不要带上消息推送',
        '## 已定的事',
        '- 消息推送先不做',
        '## 待办',
        '- [ ] 小王 —— 出登录改版的设计稿 —— 2026-11-20',
        '- [ ] 我 —— 补一份测试报告 —— 时间未定',
      ].join('\\n');
      showMinutes(md);
      const b = document.getElementById('minutesBody');
      const r = {
        modeShown: !document.getElementById('minutesModes').hidden,
        on: document.querySelector('#minutesModes .mmode.on').dataset.mode,
        hero: (b.querySelector('.mv-sum') || {}).textContent || '',
        heads: [...b.querySelectorAll('.mv-sec h3')].map((h) => h.textContent.trim()),
        facts: [...b.querySelectorAll('.mv-facts span')].map((s) => s.textContent),
        srcBtns: b.querySelectorAll('.mv-src').length,
        todos: b.querySelectorAll('.mv-td').length,
        mineTag: b.querySelectorAll('.mv-whoTag.mine').length,
        whoLanes: b.querySelectorAll('.mv-lane').length,
        whoMarks: b.querySelectorAll('.mv-lane-track i').length,
        // 标题里得有这场会的名字，不然翻到一份纪要不知道是哪场会
        title: (b.querySelector('.mv-title') || {}).textContent || '',
        // 文本版的标记：不该同时出现在图文版里
        legacyTodos: b.querySelectorAll('.todos').length,
      };
      // 切到文本
      document.querySelector('#minutesModes .mmode[data-mode="text"]').click();
      r.textHeads = [...b.querySelectorAll('h2')].map((h) => h.textContent.trim());
      r.textOn = document.querySelector('#minutesModes .mmode.on').dataset.mode;
      // 再切回图文
      document.querySelector('#minutesModes .mmode[data-mode="visual"]').click();
      r.backOn = document.querySelector('#minutesModes .mmode.on').dataset.mode;
      r.backHero = (b.querySelector('.mv-sum') || {}).textContent || '';
      return r;
    })()`);
    ok(visual.modeShown && visual.on === 'visual', '默认停在图文版，切换开关露出来了');
    ok(visual.hero.includes('登录改版放进下个版本'), '总结那块画出来了：' + visual.hero.slice(0, 30));
    /* 顺序是有讲究的：翻纪要第一个想知道「定了啥」，讨论过程是回头才看的，
       所以「已定的事」必须排在「主要讨论」前面。待办标题后面带条数。 */
    ok(visual.heads.map((h) => h.replace(/\s*\d+$/, '')).join('/') === '已定的事/主要讨论/待办',
      '三个小节都在，且决定排在讨论前面：' + visual.heads.join(' / '));
    ok(/待办\s*2$/.test(visual.heads[2] || ''), '待办标题后面写了条数：' + visual.heads[2]);
    ok(visual.facts.length >= 2 && visual.facts.some((f) => /句/.test(f)), '时长/句数这些小标签在：' + visual.facts.join(' / '));
    ok(visual.todos === 2 && visual.mineTag === 1, '待办画成 2 张卡，自己认领的那条标了「像是你说的」');
    /* 谁在说话：一人一条轨道，按时间铺开。只验「两条轨道、每人都落了点」，
       位置准不准另外量几何 —— 这里先确认画出来了 */
    ok(visual.whoLanes === 2 && visual.whoMarks >= 3,
      `两个说话人画成两条时间轨道（${visual.whoLanes} 条，${visual.whoMarks} 个落点）`);
    ok(visual.title.length > 0, '顶上有这场会的名字：' + visual.title);

    /* 议题名单独一行、正文跟在下面。一百多字的议题糊成一段，
       扫不出这场会讨论了哪几件事，所以「名：正文」要拆开画。 */
    const topics = await asr.evalJs(`(() => {
      // 后面几条用例还要用原来那份纪要，量完得摆回去
      const keep = minutesMd;
      showMinutes([
        '## 一句话总结', '总结一句。',
        '## 主要讨论',
        '- **旋钮的分工**：按键管常用快捷键，旋钮管旋转和按压。有人担心长按会打架。',
        '- 没有名字的一条要点',
      ].join('\\n'));
      const b = document.getElementById('minutesBody');
      const lis = [...b.querySelectorAll('.mv-list li')];
      const r = {
        total: lis.length,
        withHead: lis.filter((l) => l.classList.contains('mv-topic')).length,
        head: (lis[0].querySelector('.mv-th') || {}).textContent || '',
        body: (lis[0].querySelector('.mv-t') || {}).textContent || '',
        plainHead: !!lis[1].querySelector('.mv-th'),
      };
      // 摆回原来那份纪要，否则后面量版面和跳原文都没东西可量
      showMinutes(keep);
      return r;
    })()`);
    ok(topics.total === 2, '两条要点都画出来了：' + topics.total);
    ok(topics.withHead === 1, '只有带「名：」的那条被当成议题：' + topics.withHead);
    ok(topics.head === '旋钮的分工', '议题名单独抠出来：' + topics.head);
    ok(topics.body.startsWith('按键管常用快捷键'), '正文里不再重复议题名：' + topics.body.slice(0, 20));
    ok(!topics.plainHead, '没有冒号的要点不硬拆成标题');
    ok(visual.legacyTodos === 0, '图文版里没有混进文本版的待办样式');
    ok(visual.textHeads.length === 4 && visual.textOn === 'text', '能切到文本版，还是原来那四个小节');
    ok(visual.backOn === 'visual' && visual.backHero.includes('登录改版'), '能切回图文版，内容没丢');

    /* 版面得装得下：窗口只有 460 宽，块一多就容易横向撑破、
       要点被「原文」按钮挤成一条缝。这里量真实几何，不靠眼睛看。 */
    const layout = await asr.evalJs(`(() => {
      // 前面「换一段」那条把结果页收起来了，量之前先摆回来，否则量到的都是 0
      showResult();
      switchTab('minutes');
      showMinutes(minutesMd);
      const b = document.getElementById('minutesBody');
      const bb = b.getBoundingClientRect();
      const rows = [...b.querySelectorAll('.mv-list li')].map((li) => {
        const t = li.querySelector('.mv-t').getBoundingClientRect();
        const s = li.querySelector('.mv-src');
        const sb = s ? s.getBoundingClientRect() : null;
        return { textW: t.width, overlap: sb ? Math.max(0, t.right - sb.left) : 0, srcH: sb ? sb.height : 0 };
      });
      const cards = [...b.querySelectorAll('.mv-td')].map((c) => c.getBoundingClientRect().width);
      return {
        bodyW: bb.width,
        scrollW: b.scrollWidth,
        rows,
        minCard: cards.length ? Math.min(...cards) : 0,
      };
    })()`);
    ok(layout.scrollW <= Math.ceil(layout.bodyW) + 1, `图文版没有横向撑破（内容 ${layout.scrollW} / 可见 ${Math.ceil(layout.bodyW)}）`);
    ok(layout.rows.length >= 3, '讨论和决定的要点都画出来了：' + layout.rows.length + ' 条');
    ok(layout.rows.every((r) => r.textW > 120), '要点还有足够宽度（最窄 ' + Math.round(Math.min(...layout.rows.map((r) => r.textW))) + 'px）');
    ok(layout.rows.every((r) => r.overlap < 1), '「原文」按钮没有压在要点文字上');
    ok(layout.minCard > 200, '待办卡片有正常宽度（最窄 ' + Math.round(layout.minCard) + 'px）');

    // 溯源按钮：跟原文重合得多的才给，含糊的不给
    const src = await asr.evalJs(`(() => {
      const sure = findSource('登录页太旧，用户找不到注册入口');
      const vague = findSource('今天天气不错适合出去走走');
      return {
        sureSec: sure ? Number(sure.start) : null,
        vagueSec: vague ? Number(vague.start) : 'none',
      };
    })()`);
    ok(src.sureSec === 0, '跟原文对得上的要点找到了来源那一句（0 秒）');
    ok(src.vagueSec === 'none', '原文里没有的话不瞎指，不给溯源按钮');

    // 点「原文」：切到原文页、把那一句标出来。
    // 这段录音没存进库（rawUrl 是空的），所以只验「跳过去看字」这一半。
    const jumped = await asr.evalJs(`(async () => {
      showResult();
      // 原文列表得先有行：前面「换一段」把结果页收掉时清空过
      redrawSegments(pieces);
      switchTab('minutes');
      showMinutes(minutesMd);
      const b = document.getElementById('minutesBody');
      const btn = [...b.querySelectorAll('.mv-src')].find((x) => Number(x.dataset.sec) === 0);
      if (!btn) return { noBtn: true };
      btn.click();
      await new Promise((r) => setTimeout(r, 120));
      const cur = document.querySelector('#segList .seg.cur');
      return {
        tab: document.querySelector('#tabs .tab.on').dataset.tab,
        curStart: cur ? Number(cur.dataset.start) : null,
        // 没录音时不能弹「放不了这段录音」吓人
        err: !!document.getElementById('err'),
      };
    })()`);
    ok(jumped.tab === 'raw', '点「原文」切到了原文页');
    ok(jumped.curStart === 0, '跳过去的那一句被标出来了');
    ok(!jumped.err, '录音不在时只跳过去看字，不报错');

    // 拆不出结构时（模型没按格式写）退回文本版，别摆一片空白
    const plainMd = await asr.evalJs(`(() => {
      showMinutes('这次会聊了聊登录改版，没写别的东西。');
      const b = document.getElementById('minutesBody');
      return {
        ps: b.querySelectorAll('p').length,
        secs: b.querySelectorAll('.mv-sec').length,
        hasText: /登录改版/.test(b.textContent),
        modesHidden: document.getElementById('minutesModes').hidden,
      };
    })()`);
    ok(plainMd.ps >= 1 && plainMd.hasText && plainMd.secs === 0, '不成结构的纪要退回文本版，字还在');
    ok(plainMd.modesHidden, '退回文本版时把切换开关收起来，不摆一个切不过去的按钮');

    // 5e. 从纪要里拆待办：三段式要拆对，拆不对也不能丢内容
    const parsed = await asr.evalJs(`(() => {
      const md = [
        '- [ ] 市场部 —— 出一版初稿 —— 2026-11-19',
        '- [ ] 我 —— 整理测试报告 —— 时间未定',
        '- [ ] 待定 —— 订会议室',
        '- [x] 有人 —— 订餐 —— 已完成',
        '- [ ] 一句话没分隔符的待办',
      ].join('\\n');
      const r = parseTodos(md);
      return { n: r.length, items: r.map((t) => ({ who: t.who, what: t.what, when: t.when, mine: t.mine, due: t.due })) };
    })()`);
    ok(parsed.n === 4, '已完成的那条不进待办（剩 ' + parsed.n + ' 条）');
    ok(parsed.items[0].who === '市场部' && parsed.items[0].what === '出一版初稿' && parsed.items[0].due === '2026-11-19',
      '三段式拆对了：' + JSON.stringify(parsed.items[0]));
    ok(parsed.items[1].mine === true, '「我」被认成自己认领的');
    ok(parsed.items[2].who === '待定' && parsed.items[2].what === '订会议室', '两段式没把内容当日期');
    ok(parsed.items[3].what === '一句话没分隔符的待办', '没有分隔符的整条当内容，不丢');

    // 5f. 待办栏 + 挑选弹窗：默认一条都不勾，勾了才能存
    const pick = await asr.evalJs(`(async () => {
      // 用假纪要灌进去（asrMinutes 换不掉，直接改 minutesMd 再重画）
      minutesMd = [
        '## 待办',
        '- [ ] 市场部 —— 出一版初稿 —— 2026-11-19',
        '- [ ] 我 —— 整理测试报告 —— 时间未定',
        '- [ ] 待定 —— 订会议室',
      ].join('\\n');
      paintTodoBar();
      const bar = {
        shown: !document.getElementById('minutesFoot').hidden,
        count: document.getElementById('todoCount').textContent,
      };
      document.getElementById('toTodos').click();
      await new Promise((r) => setTimeout(r, 60));
      const m = {
        open: !document.getElementById('pickModal').hidden,
        rows: document.querySelectorAll('#pickList .pick').length,
        checked: document.querySelectorAll('#pickList input:checked').length,
        mineTags: document.querySelectorAll('#pickList .mineTag').length,
        okText: document.getElementById('pickOk').textContent,
        okDisabled: document.getElementById('pickOk').disabled,
      };
      return { bar, m };
    })()`);
    ok(pick.bar.shown && /3 条待办/.test(pick.bar.count), '纪要底下出现待办栏：' + pick.bar.count);
    ok(pick.m.open && pick.m.rows === 3, '弹窗列出 3 条');
    ok(pick.m.checked === 0, '默认一条都不勾（关键：不替用户判断）');
    ok(pick.m.mineTags === 1, '自己认领的那条标了「像是你说的」');
    ok(pick.m.okDisabled && /0 条/.test(pick.m.okText), '没勾时存不了：' + pick.m.okText);

    // 5g. 勾一条真存进待办清单
    const saved = await asr.evalJs(`(async () => {
      const before = (await window.pet.todoList()).length;
      document.querySelectorAll('#pickList input')[1].click();   // 勾「我 —— 整理测试报告」
      await new Promise((r) => setTimeout(r, 50));
      const btnText = document.getElementById('pickOk').textContent;
      document.getElementById('pickOk').click();
      for (let i = 0; i < 40; i++) {
        await new Promise((r) => setTimeout(r, 100));
        if (document.getElementById('pickModal').hidden) break;
      }
      const list = await window.pet.todoList();
      const mine = list.filter((t) => /整理测试报告/.test(t.text));
      return {
        before, after: list.length, btnText,
        modalClosed: document.getElementById('pickModal').hidden,
        added: mine.length,
        addedText: mine[0] ? mine[0].text : '',
        addedDue: mine[0] ? mine[0].due : '',
        countText: document.getElementById('todoCount').textContent,
        toHidden: document.getElementById('toTodos').hidden,
        openShown: !document.getElementById('openTodos').hidden,
      };
    })()`);
    ok(saved.after === saved.before + 1, `待办清单多了一条（${saved.before} → ${saved.after}）`);
    ok(saved.modalClosed, '存完弹窗关掉');
    ok(saved.added === 1, '存进去的是勾的那条');
    ok(!/^我/.test(saved.addedText) && /整理测试报告/.test(saved.addedText), '「我」不写进标题：' + saved.addedText);
    ok(/已存进待办 1 条/.test(saved.countText), '栏上改成「已存」');
    ok(saved.toHidden && saved.openShown, '存过之后不能重复存，换成「去看看」');

    // 5h. 存过的再来一次不会重复入库
    const dup = await asr.evalJs(`(async () => {
      const before = (await window.pet.todoList()).length;
      document.getElementById('toTodos').click();
      await new Promise((r) => setTimeout(r, 100));
      return { modalOpen: !document.getElementById('pickModal').hidden, before, after: (await window.pet.todoList()).length };
    })()`);
    ok(!dup.modalOpen && dup.before === dup.after, '再点不会重复存');

    // 5h2. 存成图：窗口这边凑的数据对不对，交给截图口子能不能画出真东西。
    //     点按钮会弹「保存到哪儿」的框，自动测试点不了，
    //     所以这里分两段测：先看凑出来的数据，再把数据直接送进截图口子。
    const cardData = await asr.evalJs(`(() => {
      // 一场三个人的会，其中一句话被拆成两段（同一句里两个人交替说）
      pieces = [
        { start: 0, end: 8.5, speaker: 1, text: '这个版本的时间线先定下来' },
        { start: 8.5, end: 12, speaker: 2, text: '登录改版什么时候能上' },
        { start: 12, end: 15, speaker: 1, text: '设计稿下周三之前给' },
        { start: 15, end: 17, speaker: 2, text: '好' },
        { start: 17, end: 25, speaker: 3, text: '测试环境的事我来看一下' },
      ];
      currentName = '产品评审会.wav';
      currentDur = 1500;
      minutesMd = [
        '## 一句话总结',
        '定下了时间线，登录改版下周三出设计稿。',
        '## 主要讨论',
        '- 登录改版的时间',
        '- 测试环境老挂',
        '## 已定的事',
        '- 登录改版下周三出设计稿',
        '## 待办',
        '- [ ] 说话人1 —— 出设计稿 —— 2026-11-20',
        '- [ ] 说话人3 —— 查测试环境 —— 时间未定',
      ].join('\\n');
      paintTodoBar();
      // 按钮在有纪要时才该能点
      const img = document.getElementById('saveImg');
      img.disabled = false;
      const d = buildCardData();
      return {
        title: d.title,
        duration: d.duration,
        sentences: d.sentences,
        speakers: d.speakers,
        summary: d.summary,
        points: d.points,
        decisions: d.decisions,
        todos: d.todos,
      };
    })()`);

    ok(cardData.title === '产品评审会', '文件名去掉扩展名当标题：' + cardData.title);
    ok(cardData.duration === 1500, '录音时长带上了');
    ok(cardData.sentences === 5, '句数对：' + cardData.sentences);
    ok(cardData.speakers.length === 3, '三个说话人都统计到了');
    ok(cardData.speakers[0].n === 1 && cardData.speakers[0].count === 2, '说话人1 说了 2 段');
    ok(Math.abs(cardData.speakers[0].seconds - 11.5) < 0.05,
      '说话人1 的时长加起来是 11.5 秒', '实际 ' + cardData.speakers[0].seconds);
    ok(cardData.summary.includes('定下了时间线'), '总结抠出来了');
    ok(cardData.points.length === 2, '讨论 2 条');
    ok(cardData.decisions.length === 1, '决定 1 条');
    ok(cardData.todos.length === 2, '待办 2 条，跟底下待办栏是同一份');
    ok(cardData.todos[0].who === '说话人1' && cardData.todos[0].when === '2026-11-20', '待办的谁和时间都在');

    const shot = await asr.evalJs(
      `window.pet.asrTestCardShot(${JSON.stringify(cardData)})`, 120000);
    ok(shot && shot.ok, '拿窗口凑的数据能截出图', shot && shot.error);
    if (shot && shot.ok) {
      const png = Buffer.from(shot.png, 'base64');
      ok(png.length > 8000, '图有分量（' + (png.length / 1024).toFixed(0) + 'KB）');
      ok(shot.width === 760, '图宽 760');
      ok(shot.pxHeight > 300, '图高度正常：' + shot.pxHeight);
    }

    // 5i. 问问页：没配 AI 时问一句，要给出「去哪儿配」的说明。
    //     注意：前面的「换一段」测试把 pieces 清空了，这里补回这段录音的
    //     真实转写结果 —— 问问页要靠它当资料，没有就不发请求。
    const askNoAi = await asr.evalJs(`(async () => {
      pieces = [{ start: 0, end: 5, text: '市场部这边需要提前准备好宣传材料' }];
      document.querySelector('#tabs .tab[data-tab="ask"]').click();
      await new Promise((r) => setTimeout(r, 60));
      const emptyShown = !document.getElementById('askEmpty').hidden;
      document.querySelector('#askEmpty .chipBtn').click();
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 100));
        if (document.querySelector('#askLog .askMsg.ai')) break;
      }
      const ai = document.querySelector('#askLog .askMsg.ai');
      return {
        emptyShown,
        meCount: document.querySelectorAll('#askLog .askMsg.me').length,
        aiText: ai ? ai.textContent : '',
        inputCleared: document.getElementById('askInput').value === '',
      };
    })()`);
    ok(askNoAi.emptyShown, '问问页有引导和快捷问题');
    ok(askNoAi.meCount === 1, '问的话显示出来了');
    ok(/聊聊天|设置/.test(askNoAi.aiText), '没配 AI 时回答里说了去哪儿配：' + askNoAi.aiText.slice(0, 50));
    ok(askNoAi.inputCleared, '发完输入框清空');

    // 5j. 问答的画法：多行、短横线列表都要画成气泡里的段落
    const askRender = await asr.evalJs(`(() => {
      document.getElementById('askLog').innerHTML = '';
      addAskBubble('ai', '定了三件事：\\n- 下周发布\\n- 预算五十万\\n- 市场部出材料');
      const b = document.querySelector('#askLog .askMsg.ai .askBubble');
      return {
        ps: b.querySelectorAll('.askP').length,
        lis: b.querySelectorAll('.askLi').length,
        text: b.textContent,
      };
    })()`);
    ok(askRender.ps === 1 && askRender.lis === 3, `回答画成 1 段 + 3 条列表（实际 ${askRender.ps}/${askRender.lis}）`);

    // 5k. 输入框回车能发，Shift+回车不发送
    const enterKey = await asr.evalJs(`(async () => {
      document.getElementById('askLog').innerHTML = '';
      const ta = document.getElementById('askInput');
      ta.value = '第一行';
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
      await new Promise((r) => setTimeout(r, 50));
      const afterShift = ta.value;
      ta.value = '回车发出去';
      ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await new Promise((r) => setTimeout(r, 200));
      return { afterShift, afterEnter: ta.value, meCount: document.querySelectorAll('#askLog .askMsg.me').length };
    })()`);
    ok(enterKey.afterShift === '第一行', 'Shift+回车不发送，留着换行');
    ok(enterKey.afterEnter === '' && enterKey.meCount === 1, '回车能发送');

    // 6. 换一段：回到拖拽界面
    await asr.evalJs(`document.getElementById('again').click()`);
    const back = await asr.evalJs(`({
      dropVisible: document.getElementById('drop').style.display !== 'none',
      resultHidden: document.getElementById('result').hidden,
    })`);
    ok(back.dropVisible && back.resultHidden, '点「换一段」能回到拖拽界面');

    // 6b. 手机录音那种格式（webm/opus）也能转：
    //     页面里先解成 PCM 再拼 WAV，然后才交给主进程
    const webmPath = path.join(os.tmpdir(), 'acc-2.webm');
    if (fs.existsSync(webmPath)) {
      const webmB64 = fs.readFileSync(webmPath).toString('base64');
      const t0 = Date.now();
      await asr.evalJs(`(async () => {
        const bin = atob(${JSON.stringify(webmB64)});
        const u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        const file = new File([u8], '手机录音.webm', { type: 'audio/webm' });
        const dt = new DataTransfer();
        dt.items.add(file);
        window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
        return true;
      })()`, 90000);

      let webmText = '';
      for (let i = 0; i < 180; i++) {
        await sleep(500);
        const s = await asr.evalJs(`({
          text: [...document.querySelectorAll('#segList .seg .x')].map((x) => x.textContent).join(''),
          done: document.getElementById('prog').hidden,
        })`);
        webmText = s.text;
        if (webmText && webmText.length > 5 && s.done) break;
      }
      ok(webmText.includes('市场部') || webmText.includes('宣传材料'),
        `webm 录音转出来了（${((Date.now() - t0) / 1000).toFixed(1)} 秒）：${webmText}`);
    } else {
      console.log('  （临时目录里没有 acc-2.webm，跳过手机录音格式的测试）');
    }

    // 7. 手机录音：点「用手机录」要真的开起一台 https 小站，
    //    二维码画出来，而且页面里的二维码解得回那个网址
    const phone = await asr.evalJs(`(async () => {
      document.getElementById('phoneBtn').click();
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 200));
        const show = document.getElementById('phoneShow');
        if (!show.hidden) break;
        if (!document.getElementById('phoneErr').hidden) break;
      }
      const url = document.getElementById('phoneUrl').textContent;
      const cv = document.getElementById('qrCanvas');
      const ctx = cv.getContext('2d');
      const img = ctx.getImageData(0, 0, cv.width, cv.height).data;
      let dark = 0, light = 0;
      for (let i = 0; i < img.length; i += 4) {
        if (img[i] < 100) dark++; else if (img[i] > 200) light++;
      }
      return {
        shown: !document.getElementById('phoneShow').hidden,
        err: document.getElementById('phoneErr').hidden ? '' : document.getElementById('phoneErr').textContent,
        url,
        dark, light,
        stopVisible: !document.getElementById('phoneStopBtn').hidden,
      };
    })()`, 30000);

    ok(phone.shown, '手机录音面板开起来了' + (phone.err ? '（报错：' + phone.err + '）' : ''));
    ok(/^https:\/\/[\d.]+:\d+\/\?t=[0-9a-f]{32}$/.test(phone.url), '给了手机能打开的网址：' + phone.url);
    ok(phone.dark > 800 && phone.light > 800, `二维码真画在画布上了（黑 ${phone.dark} / 白 ${phone.light} 像素）`);
    ok(phone.stopVisible, '有「关掉手机录音」按钮');

    // 7b. 网址里的地址得是这台电脑真实的局域网地址，不能是 127.0.0.1 ——
    //     手机连 127.0.0.1 是连到它自己。
    //     拿系统网卡列表核对，而不是「看起来不像回环就算过」。
    const lanIp = phone.url.replace(/^https:\/\//, '').split(':')[0];
    const myIps = [];
    for (const list of Object.values(require('os').networkInterfaces())) {
      for (const n of list || []) {
        if (n && n.family === 'IPv4' && !n.internal) myIps.push(n.address);
      }
    }
    ok(myIps.includes(lanIp), `网址用的是这台电脑的网卡地址（${lanIp}，本机有 ${myIps.join('/') || '无'}）`);

    // 7c. 真去访问那台小站：拿页面、传一段音频，看桌面这边收不收得到
    const https = require('https');
    const phoneReq = (pathname, opts = {}) => new Promise((resolve, reject) => {
      const m = phone.url.match(/^https:\/\/([^:]+):(\d+)/);
      const r = https.request({
        host: m[1], port: Number(m[2]), path: pathname,
        method: opts.method || 'GET', headers: opts.headers || {},
        rejectUnauthorized: false,
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      });
      r.on('error', reject);
      if (opts.body) r.write(opts.body);
      r.end();
    });

    const q = phone.url.split('?')[1];
    const pageRes = await phoneReq('/?' + q);
    ok(pageRes.status === 200 && pageRes.text.includes('会议录音'), '手机打开页面能拿到录音页');

    const noToken = await phoneReq('/');
    ok(noToken.status === 403, '不带令牌进不来（' + noToken.status + '）');

    // 传一段真 webm，桌面那边应该自动开始转
    const upPath = path.join(os.tmpdir(), 'acc-2.webm');
    if (fs.existsSync(upPath)) {
      const body = fs.readFileSync(upPath);
      // 先把界面清回拖拽页，确认是「手机传的」把它拉起来的
      await asr.evalJs(`document.getElementById('again').click(); true`);
      await sleep(300);

      const up = await phoneReq('/upload?' + q, {
        method: 'POST',
        headers: { 'Content-Type': 'audio/webm;codecs=opus', 'Content-Length': body.length },
        body,
      });
      ok(up.status === 200 && JSON.parse(up.text).ok === true, '手机上传成功');

      let phoneText = '';
      for (let i = 0; i < 180; i++) {
        await sleep(500);
        const s = await asr.evalJs(`({
          text: [...document.querySelectorAll('#segList .seg .x')].map((x) => x.textContent).join(''),
          done: document.getElementById('prog').hidden,
        })`);
        phoneText = s.text;
        if (phoneText && phoneText.length > 5 && s.done) break;
      }
      ok(phoneText.includes('市场部') || phoneText.includes('宣传材料'),
        `手机传上来的录音转出字了：${phoneText}`);
      const meta = await asr.evalJs(`document.getElementById('resultMeta').textContent`);
      ok(/手机录音/.test(meta), '结果栏标明了是手机录音：' + meta);
    } else {
      console.log('  （临时目录里没有 acc-2.webm，跳过手机上传的转写测试）');
    }

    // 7d. 关掉之后端口就该放出来
    await asr.evalJs(`document.getElementById('phoneStopBtn').click(); true`);
    await sleep(400);
    let gone = false;
    try { await phoneReq('/ping'); } catch { gone = true; }
    ok(gone, '关掉手机录音后连不上了');

    // 8. 主进程没被卡住：转写期间桌宠应该还能回话
    //    （这里是转完之后问一句，确认线程没把主进程搞死）
    const alive = await pet.evalJs('window.pet.asrStatus()');
    ok(alive && typeof alive.ready === 'boolean', '主进程还活着');

    /* 9. 说话人信息真的进了给 AI 的提示词。
       这是分辨说话人真正的用处：光在界面上画个「说话人1」没用，
       得让 AI 知道「哪几句是同一个人说的」，写待办时才不会张冠李戴。
       起一台假 AI 服务，把主进程实际发出去的请求体截下来看。 */
    console.log('\n说话人信息要进到给 AI 的提示词里');
    {
      const http = require('http');
      let captured = null;
      const fakeAi = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          try { captured = JSON.parse(body); } catch { captured = { raw: body }; }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            choices: [{ message: { content: '## 一句话总结\n测试\n\n## 待办\n- [ ] 说话人1 —— 做事 —— 时间未定' } }],
          }));
        });
      });
      await new Promise((r) => fakeAi.listen(0, '127.0.0.1', r));
      const port = fakeAi.address().port;

      // 往这个测试实例自己的 userData 里写一份 AI 配置
      await pet.evalJs(`window.pet.chatSave({
        baseUrl: 'http://127.0.0.1:${port}/v1/chat/completions',
        model: 'test-model',
        key: 'test-key',
        enabled: true,
      })`);
      await sleep(300);

      // 界面里现在的 pieces 是刚转出来的那段（带说话人）
      const asked = await asr.evalJs(`(async () => {
        const r = await window.pet.asrMinutes(pieces);
        return { ok: !!r.ok, text: (r.markdown || '').slice(0, 40) };
      })()`, 60000);

      ok(asked.ok, '整理请求发出去了，AI 回了内容');
      ok(captured && captured.messages, '截到了请求体');

      const userMsg = captured && captured.messages
        ? captured.messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n')
        : '';
      const sysMsg = captured && captured.messages
        ? captured.messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n')
        : '';

      ok(/说话人\d/.test(userMsg), '转写里带了「说话人N」标记');
      ok(/说话人N/.test(sysMsg) || /说话人\d/.test(sysMsg), '系统提示词里说了怎么用这个标记');
      ok(/不要自己给人起名字|不等于真名|不是真名/.test(sysMsg), '明确交代了编号不是真名，别瞎安人名');

      // 问问页同样要带
      captured = null;
      const askRes = await asr.evalJs(`(async () => {
        const r = await window.pet.asrAsk('谁负责什么？', pieces, [], '');
        return { ok: !!r.ok };
      })()`, 60000);
      ok(askRes.ok, '问答请求发出去了');
      const askUser = captured && captured.messages
        ? captured.messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n')
        : '';
      ok(/说话人\d/.test(askUser), '问答的资料里也带了说话人');

      fakeAi.close();
    }

    /* 10. 整理走的是快模型，慢模型只当兜底。
       2026-11-27 实测：同一场会（1101 句、3.2 万字），
       思考模型 93.7/123.8/154.9/183.6 秒（想 6000～9800 token），
       而程序只肯等 180 秒 —— 用户看到的就是「整理失败」。
       快模型 7.7/9.5/11.0 秒，信息量相当。 */
    console.log('\n整理要用快的模型，慢的只当兜底');
    {
      const http = require('http');
      const seen = [];
      // 这台假服务对任何请求都回 200，只是把模型名记下来
      const fakeAi = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          try { seen.push(JSON.parse(Buffer.concat(chunks).toString('utf8')).model); } catch { seen.push('?'); }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content: '## 一句话总结\n测试' } }] }));
        });
      });
      await new Promise((r) => fakeAi.listen(0, '127.0.0.1', r));
      const port = fakeAi.address().port;

      await pet.evalJs(`window.pet.chatSave({
        baseUrl: 'http://127.0.0.1:${port}/v1/chat/completions',
        model: 'slow-thinking-model',
        key: 'test-key',
        enabled: true,
      })`);
      await sleep(300);

      seen.length = 0;
      const r1 = await asr.evalJs(`(async () => {
        const r = await window.pet.asrMinutes(pieces);
        return { ok: !!r.ok };
      })()`, 60000);
      ok(r1.ok, '整理成功');
      ok(seen[0] === 'PakClaw-Max-2.0-Turbo', '第一次就用快模型：' + seen[0]);
      ok(seen.length === 1, '快模型成了就不再打慢模型（实际请求 ' + seen.length + ' 次）');

      // 服务上没装快模型（换了个地址那种）：退回用户配的那个，别整个失败
      const fake404 = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          let m = '?';
          try { m = JSON.parse(Buffer.concat(chunks).toString('utf8')).model; } catch {}
          seen.push(m);
          if (m === 'PakClaw-Max-2.0-Turbo') {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: 'model not found' } }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ choices: [{ message: { content: '## 一句话总结\n兜底回来的' } }] }));
        });
      });
      await new Promise((r) => fake404.listen(0, '127.0.0.1', r));
      await pet.evalJs(`window.pet.chatSave({
        baseUrl: 'http://127.0.0.1:${fake404.address().port}/v1/chat/completions',
        model: 'slow-thinking-model',
        key: 'test-key',
        enabled: true,
      })`);
      await sleep(300);

      seen.length = 0;
      const r2 = await asr.evalJs(`(async () => {
        const r = await window.pet.asrMinutes(pieces);
        return { ok: !!r.ok, md: (r.markdown || '').slice(0, 20) };
      })()`, 60000);
      ok(r2.ok && /兜底回来的/.test(r2.md), '快模型不在时退回用户配的模型，仍然出纪要');
      ok(seen.join(',') === 'PakClaw-Max-2.0-Turbo,slow-thinking-model', '先试快模型、再退回：' + seen.join(' → '));

      fakeAi.close();
      fake404.close();
    }

    /* 11. 额度被「思考」吃光时，别只说「服务没有返回内容」。
       实测过：思考模型在额度 2000 时会想掉 2484 token，正文一个字没写。
       这种要告诉用户「想太久」，而且值得换个模型再试。 */
    console.log('\n额度被思考吃光时要说人话');
    {
      const http = require('http');
      const fakeAi = http.createServer((req, res) => {
        req.on('data', () => {});
        req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            choices: [{ message: { content: '' }, finish_reason: 'length' }],
          }));
        });
      });
      await new Promise((r) => fakeAi.listen(0, '127.0.0.1', r));
      await pet.evalJs(`window.pet.chatSave({
        baseUrl: 'http://127.0.0.1:${fakeAi.address().port}/v1/chat/completions',
        model: 'test-model',
        key: 'test-key',
        enabled: true,
      })`);
      await sleep(300);

      const err = await asr.evalJs(`(async () => {
        try { await window.pet.asrMinutes(pieces); return { thrown: false }; }
        catch (e) { return { thrown: true, msg: String(e.message || e) }; }
      })()`, 60000);
      ok(err.thrown, '空回答会报错，不会假装成功');
      ok(/想得太久|额度/.test(err.msg), '说清是「想太久把额度用完了」：' + String(err.msg).slice(0, 60));

      fakeAi.close();
    }

    /* 12. 转写没分出说话人时，「谁」不该是「说话人（团队）」。
       提示词里说好没标就写「有人」，模型偶尔还是会写「说话人」。
       这是 2026-11-27 真实撞上的：1101 句全程没有 speaker 字段，
       快模型却把待办全写成「说话人（团队）」。 */
    console.log('\n没分出说话人时，待办里的「谁」兜成「有人」');
    {
      const http = require('http');
      const fakeAi = http.createServer((req, res) => {
        req.on('data', () => {});
        req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            choices: [{
              message: {
                content: '## 一句话总结\n测试\n\n## 待办\n- [ ] 说话人（团队）—— 做一件事 —— 时间未定',
              },
            }],
          }));
        });
      });
      await new Promise((r) => fakeAi.listen(0, '127.0.0.1', r));
      await pet.evalJs(`window.pet.chatSave({
        baseUrl: 'http://127.0.0.1:${fakeAi.address().port}/v1/chat/completions',
        model: 'test-model',
        key: 'test-key',
        enabled: true,
      })`);
      await sleep(300);

      const noSpk = await asr.evalJs(`(async () => {
        const bare = pieces.map((p) => ({ start: p.start, end: p.end, text: p.text }));
        const r = await window.pet.asrMinutes(bare);
        return { ok: !!r.ok, md: r.markdown || '' };
      })()`, 60000);
      ok(noSpk.ok, '整理成功');
      ok(/- \[ \] 有人 ——/.test(noSpk.md), '「谁」被兜成「有人」：' + noSpk.md.split('\n').pop());

      // 分了说话人的，就别乱改 —— 编号是提示词约定好的写法
      const withSpk = await asr.evalJs(`(async () => {
        const r = await window.pet.asrMinutes(pieces);
        return { ok: !!r.ok, md: r.markdown || '' };
      })()`, 60000);
      ok(withSpk.ok && /说话人/.test(withSpk.md), '分了说话人时原样保留「说话人」');

      fakeAi.close();
    }

    /* 13. 报错翻成人话。
       用户看到的应该是「连不上 AI 服务」这种，不是一串 ECONNREFUSED。 */
    console.log('\n原生报错要翻成人话');
    {
      const t = await asr.evalJs(`({
        net: tidyAiError(new Error('Error invoking remote method \\'asr:minutes\\': Error: fetch failed')),
        refused: tidyAiError(new Error('connect ECONNREFUSED 10.10.4.5:4000')),
        key: tidyAiError(new Error('服务返回 401：{"error":{"message":"invalid api key"}}')),
        model: tidyAiError(new Error('服务返回 404：model not found')),
        other: tidyAiError(new Error('服务返回 500：boom')),
      })`);
      ok(/连不上 AI 服务/.test(t.net), 'fetch failed → 「连不上 AI 服务」：' + t.net);
      ok(/连不上 AI 服务/.test(t.refused), 'ECONNREFUSED → 「连不上 AI 服务」');
      ok(/钥匙/.test(t.key), '401 → 「钥匙不对」：' + t.key);
      ok(/模型/.test(t.model), '404 → 「找不到这个模型」：' + t.model);
      ok(/服务返回 500/.test(t.other), '认不出的原样保留，不编解释：' + t.other);
    }

  } catch (e) {
    ok(false, '出错：' + e.message);
  } finally {
    try { asr && asr.close(); } catch {}
    try { pet && pet.close(); } catch {}
    child.kill();
    await sleep(500);
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  }

  console.log(`\n通过 ${pass}，失败 ${fail}`);
  process.exit(fail ? 1 : 0);
})();
