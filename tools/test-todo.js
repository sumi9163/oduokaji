/* 待办清单的截止日期 + 紧急程度测试。
   把主进程单独跑起来（假装有 Electron），验证：
   1. 添加时能带上紧急程度和截止日期；
   2. 加完之后还能改紧急程度、改日期、取消日期；
   3. 乱填的日期不认，老数据读出来也带着默认值。
   跑法：node tools/test-todo.js */
const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

const ROOT = path.join(__dirname, '..');
const dataDir = path.join(os.tmpdir(), 'pak-todo-' + process.pid);
fs.mkdirSync(dataDir, { recursive: true });
const todoFile = path.join(dataDir, 'pet-todos.json');

/* ---------- 假的 Electron ---------- */
const handlers = new Map();
const listeners = new Map();

const fakeElectron = {
  app: {
    requestSingleInstanceLock: () => true,
    getPath: () => dataDir,
    getVersion: () => require(path.join(__dirname, '..', 'package.json')).version,
    whenReady: () => new Promise(() => {}),   // 永远不 ready，省得真去开窗口
    on: () => {},
    quit: () => {},
    isQuitting: false,
  },
  BrowserWindow: function () {},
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
  shell: {},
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

const list = handlers.get('todo:list');
const add = handlers.get('todo:add');
const setPri = handlers.get('todo:setPri');
const setDue = handlers.get('todo:setDue');
const toggle = handlers.get('todo:toggle');

ok(typeof list === 'function' && typeof add === 'function', '注册了待办的读 / 加接口');
ok(typeof setPri === 'function', '注册了改紧急程度的接口');
ok(typeof setDue === 'function', '注册了改截止日期的接口');

(async () => {
  /* ---------- 添加时带上日期和紧急程度 ---------- */
  let r = await add({}, '交房租', 'high', '2026-10-24');
  const a = r[r.length - 1];
  ok(a.text === '交房租' && a.pri === 'high', '添加时能选「急」');
  ok(a.due === '2026-10-24', '添加时能带截止日期');
  ok(a.done === false, '新加的默认没做完');

  r = await add({}, '买菜');
  const b = r[r.length - 1];
  ok(b.pri === 'normal', '不选紧急程度就是「普通」');
  ok(b.due === '', '不选日期就是没有截止日期');

  r = await add({}, '倒垃圾', 'low', '');
  ok(r[r.length - 1].pri === 'low', '添加时能选「不急」');

  /* ---------- 加完之后改 ---------- */
  r = await setPri({}, b.id, 'high');
  ok(r.find((x) => x.id === b.id).pri === 'high', '加完之后能把「普通」改成「急」');
  r = await setPri({}, b.id, 'low');
  ok(r.find((x) => x.id === b.id).pri === 'low', '也能改成「不急」');
  r = await setPri({}, b.id, '乱写的');
  ok(r.find((x) => x.id === b.id).pri === 'low', '乱填的紧急程度不认，保留原来的');

  r = await setDue({}, b.id, '2026-11-01');
  ok(r.find((x) => x.id === b.id).due === '2026-11-01', '加完之后能补上截止日期');
  r = await setDue({}, b.id, '');
  ok(r.find((x) => x.id === b.id).due === '', '日期清空就是取消截止日期');

  r = await setDue({}, b.id, '明天');
  ok(r.find((x) => x.id === b.id).due === '', '乱填的日期不认，当成没设');
  r = await setDue({}, b.id, '2026-13-45');
  ok(r.find((x) => x.id === b.id).due === '', '不存在的日期也不认');

  /* ---------- 打勾不影响日期 ---------- */
  r = await toggle({}, a.id);
  const a2 = r.find((x) => x.id === a.id);
  ok(a2.done === true && a2.due === '2026-10-24', '打勾之后截止日期还在');

  /* ---------- 存盘后重读 ---------- */
  const onDisk = JSON.parse(fs.readFileSync(todoFile, 'utf8'));
  ok(onDisk.find((x) => x.id === a.id).due === '2026-10-24', '日期真的写进了文件，重开程序也还在');

  /* ---------- 老数据（没有这两个字段） ---------- */
  fs.writeFileSync(todoFile, JSON.stringify([{ id: 'old-1', text: '老待办', done: false }]));
  r = await list({});
  ok(r[0].pri === 'normal' && r[0].due === '', '老数据读出来自动补成「普通 / 没日期」，界面不会空一块');

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试崩了：', e); process.exit(1); });
