/* 验证 Claude 任务状态这块：
   1. 能读懂 Claude 的窗口登记表，死的进程要剔掉；
   2. 能按事件分出「成功 / 失败 / 要确认 / 暂停」；
   3. 右键菜单里有「Agent 状态」，底下按状态列出窗口；
   4. 钩子脚本写得对（事件名、输出安静、不联网）。
   跑法：node tools/test-claude.js */
const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

const ROOT = path.join(__dirname, '..');

/* ---------- 假的家目录 + 假的 userData ---------- */
const fakeHome = path.join(os.tmpdir(), 'pak-claude-home-' + process.pid);
const dataDir = path.join(os.tmpdir(), 'pak-claude-data-' + process.pid);
const sessDir = path.join(fakeHome, '.claude', 'sessions');
fs.mkdirSync(sessDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });

process.env.USERPROFILE = fakeHome;
process.env.HOME = fakeHome;
process.env.APPDATA = dataDir;

const now = Date.now();
const DEAD_PID = 999999;      // 基本上不会存在

// 假的进程名单：本进程冒充 Claude，再冒充一个开着的 Codex。
// DEAD_PID 故意不在名单里 —— 它应该被当成「窗口已关」。
// 26580 是那条「pid 被别的程序捡走」的记录：名单里它是 RuntimeBroker
process.env.PAK_FAKE_PROCS = [
  `${process.pid}|claude|0`,
  `424242|codex|0`,
  `26580|RuntimeBroker|0`,
].join(';');
process.env.PAK_TEST_HOOKS = '1';
// 状态播报默认留五分钟，自测里缩到五秒，好在一次跑完里验证「到点自动收」
process.env.PAK_ALERT_TTL_MS = '5000';

function writeSession(pid, o, fname) {
  fs.writeFileSync(
    path.join(sessDir, (fname || pid) + '.json'),
    JSON.stringify({
      pid, sessionId: o.sid, cwd: o.cwd, name: o.name,
      status: o.status || 'idle',
      updatedAt: o.at || now, statusUpdatedAt: o.at || now,
      startedAt: o.startedAt || (now - 60000), version: '2.1.214', kind: 'interactive',
    })
  );
}

// 一个活着的（本进程 pid 保证活着），一个已经退出的
const liveCwd = path.join(fakeHome, 'work', 'alpha');
writeSession(process.pid, { sid: 's-live', cwd: liveCwd, name: 'administrator-aa', status: 'busy', at: now - 1000 });
writeSession(DEAD_PID, { sid: 's-dead', cwd: 'C:\\work\\gone', name: 'administrator-dead', status: 'busy', at: now - 5000 });
// 就在主目录里干活的那个
writeSession(process.pid, { sid: 's-home', cwd: fakeHome, name: 'administrator-home', status: 'idle', at: now - 8000 }, 'home');

// 对话记录：Claude 自己给这段对话起的标题（选项卡上那个）
const projDir = path.join(fakeHome, '.claude', 'projects', liveCwd.replace(/[\\/:]/g, '-'));
fs.mkdirSync(projDir, { recursive: true });
fs.writeFileSync(
  path.join(projDir, 's-live.jsonl'),
  [
    JSON.stringify({ type: 'user', message: { role: 'user', content: '帮我看看这个项目' } }),
    JSON.stringify({ type: 'ai-title', aiTitle: '整理项目结构', sessionId: 's-live' }),
    JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: '好的' } }),
  ].join('\n') + '\n'
);

// 事件文件：给 s-live 一条「失败」
const evFile = path.join(dataDir, 'desktop-pet', 'claude-events.jsonl');
fs.mkdirSync(path.dirname(evFile), { recursive: true });
fs.writeFileSync(evFile, JSON.stringify({
  at: now - 500, kind: 'fail', sid: 's-live', cwd: liveCwd, text: '命令执行失败：找不到文件',
}) + '\n');

/* ---------- Codex 的对话记录 ---------- */
// Codex 没有窗口登记表，只能读它留下的 rollout-*.jsonl。
const codexDay = path.join(fakeHome, '.codex', 'sessions', '2026', '10', '22');
fs.mkdirSync(codexDay, { recursive: true });

function writeRollout(name, o) {
  const iso = (ms) => new Date(ms).toISOString();
  const lines = [
    { timestamp: iso(now - o.startedAgo), type: 'session_meta', payload: { session_id: o.sid, id: o.sid, cwd: o.cwd } },
    { timestamp: iso(now - o.startedAgo), type: 'event_msg', payload: { type: 'user_message', message: '帮我改一下登录页' } },
    { timestamp: iso(now - o.startedAgo), type: 'event_msg', payload: { type: 'task_started' } },
  ];
  if (o.lastMsg) {
    lines.push({ timestamp: iso(now - (o.endedAgo || 0)), type: 'event_msg', payload: { type: 'agent_message', message: o.lastMsg } });
  }
  if (o.endedAgo != null) {
    lines.push({
      timestamp: iso(now - o.endedAgo),
      type: 'event_msg',
      payload: o.aborted
        ? { type: 'turn_aborted', reason: 'interrupted' }
        : { type: 'task_complete', last_agent_message: o.lastMsg || '' },
    });
  }
  fs.writeFileSync(path.join(codexDay, name), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
}

const cxDoneCwd = path.join('C:', 'work', 'web');
const cxRunCwd = path.join('C:', 'work', 'api');
writeRollout('rollout-a.jsonl', { sid: 'cx-done', cwd: cxDoneCwd, startedAgo: 120000, endedAgo: 5000, lastMsg: '登录页改好了，跑过测试' });
writeRollout('rollout-b.jsonl', { sid: 'cx-run', cwd: cxRunCwd, startedAgo: 20000 });
writeRollout('rollout-c.jsonl', { sid: 'cx-abort', cwd: path.join('C:', 'work', 'old'), startedAgo: 90000, endedAgo: 8000, aborted: true });
// 太老的记录不该出现在列表里
writeRollout('rollout-old.jsonl', { sid: 'cx-old', cwd: path.join('C:', 'work', 'gone'), startedAgo: 40 * 3600 * 1000, endedAgo: 39 * 3600 * 1000 });
const oldFile = path.join(codexDay, 'rollout-old.jsonl');
const oldTime = new Date(now - 39 * 3600 * 1000);
fs.utimesSync(oldFile, oldTime, oldTime);

fs.writeFileSync(
  path.join(fakeHome, '.codex', 'session_index.jsonl'),
  JSON.stringify({ id: 'cx-done', thread_name: '修登录页' }) + '\n' +
  JSON.stringify({ id: 'cx-run', thread_name: '看接口代码' }) + '\n'
);

/* ---------- 假的 Electron ---------- */
const handlers = new Map();
const listeners = new Map();

const fakeElectron = {
  app: {
    requestSingleInstanceLock: () => true,
    getPath: () => path.join(dataDir, 'desktop-pet'),
    getVersion: () => require(path.join(__dirname, '..', 'package.json')).version,
    whenReady: () => new Promise(() => {}),
    on: () => {},
    quit: () => {},
    isQuitting: false,
  },
  // 窗口只要够用就行：播报画在宠物窗口头顶，测试里不需要真界面
  BrowserWindow: function () {
    const sent = [];
    this.sent = sent;
    this.destroyed = false;
    this.webContents = { send: (ch, payload) => sent.push({ ch, payload }) };
    this.setAlwaysOnTop = () => {};
    this.loadFile = () => {};
    this.once = (ev, cb) => { if (ev === 'ready-to-show') this.ready = cb; };
    this.on = (ev, cb) => { if (ev === 'closed') this.onClosed = cb; };
    this.isDestroyed = () => this.destroyed;
    this.isVisible = () => true;
    this.showInactive = () => {};
    this.show = () => {};
    this.focus = () => {};
    this.close = () => { this.destroyed = true; if (this.onClosed) this.onClosed(); };
  },
  ipcMain: {
    handle: (ch, fn) => handlers.set(ch, fn),
    on: (ch, fn) => listeners.set(ch, fn),
    removeHandler: (ch) => handlers.delete(ch),
  },
  screen: {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  },
  Menu: { buildFromTemplate: () => ({ popup: () => {} }) },
  Tray: function () { this.setToolTip = () => {}; this.setContextMenu = () => {}; this.on = () => {}; this.destroy = () => {}; this.isDestroyed = () => false; },
  shell: { openPath: () => {} },
  clipboard: {},
  nativeImage: { createFromPath: () => ({}) },
  dialog: {},
};

const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === 'electron') return fakeElectron;
  return origLoad.call(this, req, parent, isMain);
};

require(path.join(ROOT, 'main.js'));

(async () => {
  /* ---------- 接口 ---------- */
  const list = handlers.get('claude:list');
  ok(typeof list === 'function', '注册了 claude:list 接口');

  const snap = await list({});
  ok(snap && Array.isArray(snap.items), '接口返回一个列表');

  const live = snap.items.find((x) => x.sid === 's-live');
  ok(!!live, '活着的窗口被列出来');
  ok(!snap.items.some((x) => x.sid === 's-dead'), '已经退出的窗口不列');
  ok(live.status === 'fail', '最新事件是失败，状态就是「任务失败」');
  ok(live.statusLabel === '任务失败', '状态文字对');
  ok(/找不到文件/.test(live.text), '事件里的说明带出来了');
  ok(live.project === 'alpha', '显示的是目录名');
  ok(snap.items.some((x) => x.dir === '主目录' && x.project === '主目录'), '在主目录里干活时显示「主目录」');
  ok(/^~/.test(live.dir), '主目录底下的路径缩成 ~ 开头');

  /* ---------- Codex 的窗口 ---------- */
  const cx = snap.items.filter((x) => x.agent === 'codex');
  ok(cx.length === 3, 'Codex 最近的三段对话都列出来了');
  ok(!snap.items.some((x) => x.sid === 'cx-old'), '很久以前的 Codex 记录不列');
  ok(cx.every((x) => x.agentLabel === 'Codex'), 'Codex 的行标着 Codex');

  const cxDone = cx.find((x) => x.sid === 'cx-done');
  ok(cxDone && cxDone.status === 'done', '写完的那段显示「任务成功」');
  ok(cxDone && cxDone.name === '修登录页', '名字取自 Codex 自己的会话清单');
  ok(cxDone && cxDone.project === 'web', '项目名取自对话记录里的目录');
  ok(cxDone && /登录页改好了/.test(cxDone.text), '最后一句回复带出来了');

  const cxRun = cx.find((x) => x.sid === 'cx-run');
  ok(cxRun && cxRun.status === 'running', '还在跑的那段显示「执行中」');
  ok(cxRun && cxRun.name === '看接口代码', '正在跑的那段也有名字');

  const cxAbort = cx.find((x) => x.sid === 'cx-abort');
  ok(cxAbort && cxAbort.status === 'paused', '被中断的那段显示「已暂停」');
  ok(cxAbort && cxAbort.name === '帮我改一下登录页', '没有清单名字时用第一句话顶上');

  ok(snap.items.some((x) => x.sid === 's-live' && x.agent === 'claude'), 'Claude 的行没受影响');

  /* ---------- 只显示真的开着的 ---------- */
  // 登记表里写着 pid 活着，但那个号现在归别的程序了（RuntimeBroker 捡走了）
  writeSession(26580, { sid: 's-stolen', cwd: 'C:\\work\\stolen', name: 'administrator-cf', status: 'busy', at: now - 60000 }, 'stolen');
  ok(!(await list({})).items.some((x) => x.sid === 's-stolen'), '号被别的程序捡走的窗口不显示');

  // Codex 关掉以后，那些旧记录不该再冒出来
  const hooks = global.__pakTest;
  ok(!!hooks, '自测用的后门在');
  process.env.PAK_FAKE_PROCS = `${process.pid}|claude|0`;
  hooks.scanProcesses();
  const noCx = await list({});
  ok(!noCx.items.some((x) => x.agent === 'codex'), 'Codex 没开着时，它的旧记录不显示');
  ok(noCx.items.some((x) => x.sid === 's-live'), 'Codex 关着也不影响 Claude 的窗口');
  // 再开回来，记录又出现了
  process.env.PAK_FAKE_PROCS = `${process.pid}|claude|0;424242|codex|0`;
  hooks.scanProcesses();
  ok((await list({})).items.some((x) => x.agent === 'codex'), 'Codex 再打开，记录又回来了');

  /* ---------- 任务名字 ---------- */
  ok(live.name === '整理项目结构', 'Claude 的窗口显示对话标题（选项卡上那个名字）');
  ok(live.windowName === 'administrator-aa', '原来的窗口名还留着，没丢');
  ok(snap.items.find((x) => x.sid === 's-home').name === 'administrator-home', '没有标题时还用窗口名');

  /* ---------- 事件怎么映射成状态 ---------- */
  const src = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  ok(/running: \{ label: '执行中'/.test(src), '有「执行中」');
  ok(/done: \{ label: '任务成功'/.test(src), '有「任务成功」');
  ok(/fail: \{ label: '任务失败'/.test(src), '有「任务失败」');
  ok(/paused: \{ label: '已暂停'/.test(src), '有「已暂停」');
  ok(/need: \{ label: '需要确认'/.test(src), '有「需要确认」');

  // 换成「完成」事件，状态要跟着变
  fs.appendFileSync(evFile, JSON.stringify({
    at: Date.now(), kind: 'done', sid: 's-live', cwd: liveCwd, text: '都做完了',
  }) + '\n');
  const snap2 = await list({});
  ok(snap2.items.find((x) => x.sid === 's-live').status === 'done', '收到完成事件后变成「任务成功」');

  // 要确认
  fs.appendFileSync(evFile, JSON.stringify({
    at: Date.now() + 1, kind: 'need', sid: 's-live', cwd: liveCwd, text: '需要允许执行 Bash',
  }) + '\n');
  ok((await list({})).items.find((x) => x.sid === 's-live').status === 'need', '收到确认请求后变成「需要确认」');

  // 同一段对话开了三个窗口：三个都要列出来 —— 你关的是窗口，不是会话。
  // （三个文件名不同、pid 都是活的，模拟同一段对话在几个壳里开着）
  writeSession(process.pid, { sid: 's-live', cwd: liveCwd, name: 'administrator-bb', status: 'idle', at: now - 3000, startedAt: now - 30000 }, 'dup');
  writeSession(process.pid, { sid: 's-live', cwd: liveCwd, name: 'administrator-cc', status: 'busy', at: now - 1000, startedAt: now - 20000 }, 'main');
  const dup = await list({});
  const rows = dup.items.filter((x) => x.sid === 's-live');
  ok(rows.length === 3, '同一段对话开了三个窗口，三个都列出来');
  ok(rows.every((x) => x.sameSid && x.sameSid.n === 3), '每个都标着「同一段对话 x/3」');
  ok(new Set(rows.map((x) => x.sameSid.i)).size === 3, '编号不重样');
  const byNo = [...rows].sort((a, b) => a.sameSid.i - b.sameSid.i).map((x) => x.windowName);
  ok(byNo[0] === 'administrator-aa' && byNo[1] === 'administrator-bb' && byNo[2] === 'administrator-cc',
    '按开的先后编号，最早开的算 1');
  const shown = dup.items.filter((x) => x.sid === 's-live').map((x) => x.sameSid.i);
  ok(shown.join(',') === '1,2,3', '列表里也按 1、2、3 的顺序挨着排');
  // 只开一个窗口的对话不该被标记
  ok(dup.items.find((x) => x.sid === 's-home').sameSid == null, '单独一个窗口的不加「同一段对话」的标记');

  // 「等你确认」在对话记录又动过之后就过期了
  const tp = path.join(fakeHome, 'transcript.jsonl');
  fs.writeFileSync(tp, '{}');
  const oldAt = Date.now() - 60000;
  fs.appendFileSync(evFile, JSON.stringify({
    at: oldAt, kind: 'need', sid: 's-live', cwd: liveCwd, text: '等你点允许', tp,
  }) + '\n');
  // 对话记录比事件新（默认就是刚写的），状态不该再停在「需要确认」
  const afterMove = (await list({})).items.find((x) => x.sid === 's-live');
  ok(afterMove.status !== 'need', '对话记录动过之后，「等你确认」不再挂着');

  /* ---------- 右键菜单 ---------- */
  // 直接拿真的菜单树来查：改的是文案或排版，这里跟着一起变，
  // 不会像以前那样「代码没错、只是测试搜的那句话早就不在了」。
  ok(/label: 'Agent 状态'/.test(src), '右键菜单里有「Agent 状态」');
  const menu = hooks.claudeMenuItems();
  const rowsOf = (m) => m.filter((n) => n && n.key && /^claude-/.test(n.key) && n.key !== 'claude-all' && n.key !== 'claude-alerts');
  ok(rowsOf(menu).length > 0, '子菜单由实时状态生成');
  ok(menu.some((n) => n && n.label === '查看全部状态'), '子菜单里能打开全部状态窗口');
  const row = rowsOf(menu).find((n) => /整理项目结构/.test(n.label));
  ok(!!row, '每一项都带状态和窗口名');
  ok(row && /^[●✓✕!Ⅱ·]/.test(row.dot || ''), '行首挂着状态小符号');
  ok(row && /执行中|任务成功|任务失败|需要确认|已暂停|空闲|已结束/.test(row.label), '行里写着状态文字');
  ok(row && row.hint === 'alpha', '行尾带着项目名');
  // 有没看的播报时，菜单里多一个入口
  hooks.pushAlert({ sid: 's-menu', name: '菜单入口', project: 'alpha', text: '跑完了', agent: 'claude' }, 'done');
  const withAlert = hooks.claudeMenuItems();
  const alertRow = withAlert.find((n) => n && n.key === 'claude-alerts');
  ok(!!alertRow && /^状态播报（\d+ 条没看）$/.test(alertRow.label), '有没看的播报时，菜单里有入口');
  hooks.ackAllAlerts();
  const noAlert = hooks.claudeMenuItems();
  ok(!noAlert.some((n) => n && n.key === 'claude-alerts'), '播报都看完后，入口就收掉');

  /* ---------- 状态播报（宠物头顶那张卡片） ---------- */
  hooks.ackAllAlerts();
  ok(hooks.alerts().length === 0, '「全部知道了」能一次清空');

  hooks.pushAlert({ sid: 's-live', name: '整理项目结构', project: 'alpha', text: '找不到文件', agent: 'claude' }, 'fail');
  let pl = hooks.alertPayload();
  ok(pl.items.length === 1 && pl.items[0].kind === 'fail', '出错时头顶的播报收到一条');
  ok(pl.items[0].title === '任务失败' && pl.items[0].ico === 'x-circle', '失败这条的标题和图标对');
  ok(pl.ttl === 5000, '每条留五分钟（自测里缩短成 5 秒）');
  ok(pl.items[0].left > 4000, '刚弹出来的还剩将近满额时间');

  // 同一个窗口、同样的内容，别堆成两条
  hooks.pushAlert({ sid: 's-live', name: '整理项目结构', project: 'alpha', text: '找不到文件', agent: 'claude' }, 'fail');
  ok(hooks.alerts().length === 1, '同一条提醒重复出现时不重复堆');

  // 任务干完了，「等你确认」那条应该自动撤掉，别让人白跑
  hooks.pushAlert({ sid: 's-live', name: '整理项目结构', project: 'alpha', text: '等你点允许', agent: 'claude' }, 'need');
  ok(hooks.alerts().length === 2, '要确认时再多一条');
  hooks.pushAlert({ sid: 's-live', name: '整理项目结构', project: 'alpha', text: '都做完了', agent: 'claude' }, 'done');
  const afterDone = hooks.alerts();
  ok(!afterDone.some((a) => a.kind === 'need'), '干完之后，「等你确认」那条自动撤掉');
  ok(afterDone.some((a) => a.kind === 'done'), '「干完了」这条留着');

  // 点「知道了」只收这一条
  const keepId = hooks.alerts().find((a) => a.kind === 'done').id;
  hooks.ackAlert(keepId);
  ok(!hooks.alerts().some((a) => a.id === keepId), '点「知道了」就收掉这一条');
  ok(hooks.alerts().length === 1, '别的提醒不受影响');

  // 五分钟（自测 5 秒）到了自己收
  hooks.pushAlert({ sid: 's-other', name: '另一个窗口', project: 'beta', text: '跑完了', agent: 'claude' }, 'done');
  await new Promise((r) => setTimeout(r, 5600));
  ok(hooks.alerts().length === 0, '五分钟没确认，提醒自己收起来');
  hooks.ackAllAlerts();

  /* ---------- 提醒 ---------- */
  ok(/notifyKind/.test(src) && /kind === 'done' \|\| kind === 'fail'/.test(src), '完成 / 失败 / 要确认才弹卡片');
  ok(/win\.webContents\.send\('pet:alert', alertPayload\(\)\)/.test(src)
    && /win\.webContents\.send\('pet:action', 'claudeTask'\)/.test(src),
    '先送内容再触发动作，顺序没反');

  // 只剩头顶这一处：不再另开「状态播报」小窗
  ok(!/alertWin|openAlertWindow|closeAlertWindow/.test(src), '主进程里没有第二个播报窗口');
  ok(!/alert:close|alert:openStatus/.test(src), '没有给旧小窗留的接口');
  ok(!fs.existsSync(path.join(ROOT, 'renderer', 'alert.html')), '旧的小窗页面已经删掉');
  ok(!/pet:claudeText/.test(src), '旧的气泡通道已经清掉');

  const petSrc = fs.readFileSync(path.join(ROOT, 'renderer', 'pet.js'), 'utf8');
  ok(/fc-sign">状态播报</.test(petSrc), '头顶卡片标题写着「状态播报」');
  ok(/data-ackall="1"/.test(petSrc) && /data-ack="\$\{it\.id\}"/.test(petSrc), '卡片上有「知道了」和「全部知道了」');
  ok(/alertActive/.test(petSrc) && /while \(!stop\(\) && currentAlert\(\)\)/.test(petSrc), '卡片一直摊着，等你确认或到点');
  ok(/startClaudeWatch/.test(src) && /setInterval\(tickClaude, 1000\)/.test(src), '每秒看一眼状态');
  ok(/if \(!claudeReady\) continue;/.test(src), '启动那一轮只登记，不补弹旧消息');
  ok(/Date\.now\(\) - ev\.at > 120000/.test(src), '太久以前的事件不补弹');

  // 「这轮干了多久」得从开始那条算到结束那条，不能把结束那条自己当成上一轮
  const durDone = now - 1000;
  fs.appendFileSync(evFile, [
    { at: durDone - 30000, kind: 'run', sid: 's-dur', cwd: liveCwd, text: '干一件长活' },
    { at: durDone, kind: 'done', sid: 's-dur', cwd: liveCwd, text: '干完了' },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n');
  hooks.claudeSnapshot();     // 让主进程重读一遍事件文件
  const longMs = hooks.runDuration('s-dur', durDone);
  ok(longMs >= 29000 && longMs <= 31000, '长任务能算出干了多久（不是被当成 0 秒）');

  fs.appendFileSync(evFile, [
    { at: durDone - 2000, kind: 'run', sid: 's-short', cwd: liveCwd, text: '随口问一句' },
    { at: durDone, kind: 'done', sid: 's-short', cwd: liveCwd, text: '答完了' },
  ].map((x) => JSON.stringify(x)).join('\n') + '\n');
  hooks.claudeSnapshot();
  const shortMs = hooks.runDuration('s-short', durDone);
  ok(shortMs >= 1000 && shortMs <= 3000, '短问答算出来就是两秒左右');

  /* ---------- 钩子脚本 ---------- */
  const hook = fs.readFileSync(path.join(ROOT, 'pak-bridge.js'), 'utf8');
  ok(/SessionStart: 'start'/.test(hook) && /Stop: 'done'/.test(hook), '钩子认得开始和结束');
  ok(/StopFailure: 'fail'/.test(hook), '钩子认得失败');
  ok(/permission_prompt/.test(hook) && /elicitation_dialog/.test(hook), '要确认的两类通知都认');
  ok(/idle_prompt/.test(hook), '空闲通知算「已暂停」');
  ok(!/console\.(log|error)/.test(hook), '钩子不往屏幕打印，免得搅乱 Claude 的输出');
  ok(!/http|net\.|fetch\(/.test(hook), '钩子不联网');
  ok(/setTimeout\(\(\) => process\.exit\(0\), 8000\)/.test(hook), '卡住也有兜底退出');

  // 真跑一遍钩子，看它写不写文件
  const outFile = path.join(dataDir, 'desktop-pet', 'claude-events.jsonl');
  const before = fs.readFileSync(outFile, 'utf8').split('\n').filter(Boolean).length;
  const { execFileSync } = require('child_process');
  const payload = JSON.stringify({
    hook_event_name: 'Notification', notification_type: 'permission_prompt',
    message: '需要允许读取文件', session_id: 'hook-test', cwd: 'C:\\work\\alpha',
  });
  execFileSync(process.execPath, [path.join(ROOT, 'pak-bridge.js')], { input: payload });
  const after = fs.readFileSync(outFile, 'utf8').split('\n').filter(Boolean).length;
  ok(after === before + 1, '钩子跑一次就多一条事件');
  const last = JSON.parse(fs.readFileSync(outFile, 'utf8').trim().split('\n').pop());
  ok(last.kind === 'need' && last.sid === 'hook-test' && /允许读取/.test(last.text), '事件内容对得上');

  // stop_hook_active 时不该再记一条（不然会自己触发自己）
  const b2 = fs.readFileSync(outFile, 'utf8').split('\n').filter(Boolean).length;
  execFileSync(process.execPath, [path.join(ROOT, 'pak-bridge.js')], {
    input: JSON.stringify({ hook_event_name: 'Stop', session_id: 'x', stop_hook_active: true }),
  });
  const a2 = fs.readFileSync(outFile, 'utf8').split('\n').filter(Boolean).length;
  ok(a2 === b2, '钩子自己引起的那一轮不再重复记');

  /* ---------- 全局设置里装了钩子 ---------- */
  const settingsPath = path.join(os.homedir(), '.claude', 'settings.json');
  let settings = null;
  try { settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')); } catch {}
  if (settings) {
    const has = (ev) => (settings.hooks?.[ev] || []).some(
      (g) => (g.hooks || []).some((h) => String(h.command || '').includes('pak-bridge.js'))
    );
    ok(has('Stop') && has('StopFailure') && has('Notification'), '全局设置里装了结束 / 失败 / 通知钩子');
    ok(has('SessionStart') && has('SessionEnd'), '全局设置里装了开始 / 退出钩子');
    ok((settings.hooks?.SessionStart || []).some(
      (g) => (g.hooks || []).some((h) => /欢迎使用 Claude/.test(h.command || ''))
    ), '原来的欢迎语钩子还在');
  }

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  for (const d of [fakeHome, dataDir]) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch {}
  }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试崩了：', e); process.exit(1); });
