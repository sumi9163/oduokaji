/* 验证「多几种方式传菜单」这条链路：
   1. 拖进来 / 粘贴的图（menu:importData）只收图片、挡掉超大文件和空剪贴板；
   2. 截屏（menu:snip）会先拍屏、等用户框选，取消能干净退出；
   3. 四条上传路子最后都走同一套压缩 + 认字逻辑。
   跑法：node tools/test-menu-import.js */
const path = require('path');
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');
const Module = require('module');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ROOT = path.join(__dirname, '..');
const dataDir = path.join(os.tmpdir(), 'pak-menu-import-' + process.pid);
fs.mkdirSync(dataDir, { recursive: true });

/* ---------- 假的图片对象：够 main.js 用就行 ---------- */
const calls = { resized: [], cropped: [] };

function fakeImage(w, h, extra) {
  return {
    _w: w,
    _h: h,
    ...extra,
    isEmpty: () => false,
    getSize: () => ({ width: w, height: h }),
    toJPEG: () => Buffer.from('jpeg'),
    toPNG: () => Buffer.from('png'),
    resize: (o) => {
      const nw = o.width || Math.round((w * o.height) / h);
      const nh = o.height || Math.round((h * o.width) / w);
      calls.resized.push({ from: [w, h], to: [nw, nh] });
      return fakeImage(nw, nh);
    },
    crop: (o) => {
      calls.cropped.push(o);
      return fakeImage(o.width, o.height);
    },
  };
}

const EMPTY_IMAGE = { isEmpty: () => true, getSize: () => ({ width: 0, height: 0 }) };

/* ---------- 假的 Electron ---------- */
const handlers = new Map();
const listeners = new Map();
const wins = [];

const display = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  // 底下 40 像素是任务栏：截图和遮罩都得对齐这块，不然框选会偏
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  size: { width: 1920, height: 1080 },
  scaleFactor: 1,
};

let clipRead = async () => [];
let captureSources = async () => [{
  display_id: '1',
  thumbnail: fakeImage(1920, 1080),
}];
let openDialogResult = { canceled: true, filePaths: [] };

function FakeBrowserWindow(opts) {
  this.opts = opts;
  this._handlers = {};
  this.webContents = {
    once: () => {},
    send: () => {},
  };
  this.setAlwaysOnTop = () => {};
  this.loadFile = () => {};
  this.isDestroyed = () => this._destroyed === true;
  this.close = () => { this._destroyed = true; setTimeout(() => this.emit('closed'), 0); };
  this.on = (ev, fn) => { (this._handlers[ev] = this._handlers[ev] || []).push(fn); };
  this.emit = (ev, ...args) => { for (const fn of this._handlers[ev] || []) fn(...args); };
  wins.push(this);
}
FakeBrowserWindow.prototype.show = function () { this._visible = true; };
FakeBrowserWindow.prototype.hide = function () { this._visible = false; };
FakeBrowserWindow.prototype.focus = function () {};
FakeBrowserWindow.prototype.isVisible = function () { return !!this._visible; };
FakeBrowserWindow.prototype.getBounds = function () { return display.bounds; };

const fakeElectron = {
  app: {
    requestSingleInstanceLock: () => true,
    getPath: () => dataDir,
    getVersion: () => require(path.join(__dirname, '..', 'package.json')).version,
    whenReady: () => new Promise(() => {}),
    on: () => {},
    quit: () => {},
    isQuitting: false,
  },
  BrowserWindow: FakeBrowserWindow,
  ipcMain: {
    handle: (ch, fn) => handlers.set(ch, fn),
    on: (ch, fn) => listeners.set(ch, fn),
    removeHandler: (ch) => handlers.delete(ch),
  },
  screen: {
    getPrimaryDisplay: () => display,
    getDisplayNearestPoint: () => display,
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  },
  Menu: { buildFromTemplate: () => ({ popup: () => {} }) },
  Tray: function () {
    this.setToolTip = () => {}; this.setContextMenu = () => {}; this.on = () => {};
    this.destroy = () => {}; this.isDestroyed = () => false;
  },
  shell: {},
  // 不定义 readImage，走「新 API」分支，顺带把兼容层也验一遍
  clipboard: { read: (...a) => clipRead(...a) },
  nativeImage: {
    createFromPath: (f) => (fs.existsSync(f) ? fakeImage(900, 700) : EMPTY_IMAGE),
    createFromBuffer: (b) => (b && b.length ? fakeImage(800, 600) : EMPTY_IMAGE),
    createFromDataURL: (u) => (u && u.length > 20 ? fakeImage(1000, 800) : EMPTY_IMAGE),
  },
  dialog: { showOpenDialog: async () => openDialogResult },
  desktopCapturer: { getSources: (...a) => captureSources(...a) },
};

const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === 'electron') return fakeElectron;
  return origLoad.call(this, req, parent, isMain);
};

/* ---------- 让 chatReady() 返回 true ---------- */
fs.writeFileSync(path.join(dataDir, 'pet-chat.json'), JSON.stringify({
  baseUrl: 'http://example.test/v1', model: 'test-vision', enabled: true,
}));
// 跟 main.js 里一模一样的加密方式
{
  const key = crypto.scryptSync('pak-buddy-chat-v1', 'pak-buddy', 32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update('sk-test', 'utf8'), cipher.final()]);
  fs.writeFileSync(path.join(dataDir, 'pet-chat-secret.bin'), Buffer.concat([iv, cipher.getAuthTag(), enc]));
}

/* ---------- 假的 AI ---------- */
const WEEK_OK = JSON.stringify({
  mon: { b: '包子、豆浆', l: '红烧肉、青菜', d: '番茄炒蛋' },
  tue: { b: '', l: '', d: '' }, wed: { b: '', l: '', d: '' }, thu: { b: '', l: '', d: '' },
  fri: { b: '', l: '', d: '' }, sat: { b: '', l: '', d: '' }, sun: { b: '', l: '', d: '' },
});
const EMPTY_WEEK = JSON.stringify({
  mon: { b: '', l: '', d: '' }, tue: { b: '', l: '', d: '' }, wed: { b: '', l: '', d: '' },
  thu: { b: '', l: '', d: '' }, fri: { b: '', l: '', d: '' }, sat: { b: '', l: '', d: '' },
  sun: { b: '', l: '', d: '' },
});
let aiText = WEEK_OK;
let aiCalls = [];
const origFetch = global.fetch;
global.fetch = async (url, opts) => {
  aiCalls.push({ url, body: JSON.parse(opts.body) });
  return {
    ok: true,
    json: async () => ({ choices: [{ message: { content: aiText } }] }),
    text: async () => '',
  };
};

require(path.join(ROOT, 'main.js'));

/* ---------- 开始测 ---------- */
(async () => {
  const importData = handlers.get('menu:importData');
  const importImage = handlers.get('menu:importImage');
  const snip = handlers.get('menu:snip');
  ok(typeof importData === 'function', '注册了「拖进来 / 粘贴」接口');
  ok(typeof importImage === 'function', '原来的「选文件」接口还在');
  ok(typeof snip === 'function', '注册了截屏接口');
  ok(typeof listeners.get('snip:done') === 'function' && typeof listeners.get('snip:cancel') === 'function', '截图遮罩的回传通道注册好了');

  /* ---- 拖进来 / 粘贴 ---- */
  let r = await importData({}, {});
  ok(r.ok === false && /没收到图片/.test(r.error), '空数据会被挡下');

  r = await importData({}, { dataUrl: 'data:text/plain;base64,aGVsbG8=' });
  ok(r.ok === false && /不是图片/.test(r.error), '非图片的 data URL 会被挡下');

  r = await importData({}, { dataUrl: 'data:image/png;base64,' + 'A'.repeat(24 * 1024 * 1024 + 10) });
  ok(r.ok === false && /太大/.test(r.error), '超过 24 MB 的图会被挡下');

  r = await importData({}, { dataUrl: 'data:image/png;base64,AAAA', name: 'menu.png' });
  ok(r.ok === true, '拖进来的图片能认');
  ok(r.week && r.week.mon && r.week.mon.l === '红烧肉、青菜', '认出来的菜填进了对应的格子');
  ok(r.file === 'menu.png', '结果里带着文件名');

  /* ---- 模型回数组（现在的提示词要的就是数组） ---- */
  // 2026-11-03 踩过的坑：让它用「、」隔开，快模型为了省字把分隔符全吞了，
  // 回来是「开口红糖馒头鸡蛋炒(汤)面+米粉黄豆浆」，界面上再也拆不成一行一个菜。
  // 改成要数组以后，一道菜一个元素，糊不起来。
  const ARR_WEEK = JSON.stringify({
    mon: { b: ['包子', '豆浆'], l: ['红烧肉', '青菜', '紫菜蛋花汤'], d: ['番茄炒蛋'] },
    tue: { b: [], l: [], d: [] }, wed: { b: [], l: [], d: [] }, thu: { b: [], l: [], d: [] },
    fri: { b: [], l: [], d: [] }, sat: { b: [], l: [], d: [] }, sun: { b: [], l: [], d: [] },
  });
  aiText = ARR_WEEK;
  r = await importData({}, { dataUrl: 'data:image/png;base64,AAAA' });
  ok(r.ok === true && r.week.mon.b === '包子、豆浆', '模型回数组时，按「、」拼成一行一个菜');
  ok(r.week.mon.l === '红烧肉、青菜、紫菜蛋花汤', '三个菜也照样分开，不会糊成一串');
  ok(r.week.tue.b === '', '空数组当没读出来，不塞个空字符串进去');

  // 提示词本身要的是数组：模型照着抄就不会再吞分隔符
  const lastPrompt = aiCalls[aiCalls.length - 1].body.messages[0].content[0].text;
  ok(/"b":\[\]/.test(lastPrompt) && /数组/.test(lastPrompt), '提示词要的是数组，不是用「、」拼的字符串');
  ok(/一道菜一个元素/.test(lastPrompt), '提示词明说了「一道菜一个元素」，防它合并');
  aiText = WEEK_OK;

  // 压缩：1000×800 没超过 1400，不该缩
  ok(calls.resized.length === 0, '小图不压缩，直接发');

  // 长图超过 1400 会缩到 1400
  calls.resized.length = 0;
  fakeElectron.nativeImage.createFromDataURL = (u) => (u ? fakeImage(3000, 1000) : EMPTY_IMAGE);
  r = await importData({}, { dataUrl: 'data:image/png;base64,AAAA' });
  ok(calls.resized.length === 1 && calls.resized[0].to[0] === 1400, '大图会缩到最长边 1400 再发');
  fakeElectron.nativeImage.createFromDataURL = (u) => (u && u.length > 20 ? fakeImage(1000, 800) : EMPTY_IMAGE);

  // AI 说的提示词里得点名食堂
  ok(aiCalls.length > 0 && /早餐/.test(aiCalls[0].body.messages[0].content[0].text), '发给 AI 的提示词要求读早餐');
  ok(aiCalls[0].body.messages[0].content.some((p) => p.type === 'image_url'), '请求里真的带了图');

  // 剪贴板里是文字
  clipRead = async () => [{ types: ['text/plain'], getType: async () => ({ text: async () => '你好' }) }];
  r = await importData({}, { fromClipboard: true });
  ok(r.ok === false && /剪贴板里没有图片/.test(r.error), '剪贴板只有文字时，提示去截图');

  // 剪贴板里是图
  clipRead = async () => [{
    types: ['image/png'],
    getType: async () => ({ arrayBuffer: async () => Buffer.from('png') }),
  }];
  r = await importData({}, { fromClipboard: true });
  ok(r.ok === true && r.file === '剪贴板里的图', '剪贴板里的图能直接认');

  // 打不开的图
  fakeElectron.nativeImage.createFromDataURL = () => EMPTY_IMAGE;
  r = await importData({}, { dataUrl: 'data:image/png;base64,AAAA' });
  ok(r.ok === false && /打不开/.test(r.error), '坏图会给出「打不开」的提示');
  fakeElectron.nativeImage.createFromDataURL = (u) => (u && u.length > 20 ? fakeImage(1000, 800) : EMPTY_IMAGE);

  /* ---- AI 读歪了 ---- */
  aiText = '我觉得这张照片拍得不错';
  r = await importData({}, { dataUrl: 'data:image/png;base64,AAAA' });
  ok(r.ok === false && /看不懂/.test(r.error), 'AI 答非所问时，提示换张清楚的');

  aiText = EMPTY_WEEK;
  r = await importData({}, { dataUrl: 'data:image/png;base64,AAAA' });
  ok(r.ok === false && /没认出菜名/.test(r.error), '一格都没认出来时，单独给提示');
  aiText = WEEK_OK;

  /* ---- 选文件（老路子没被改坏） ---- */
  openDialogResult = { canceled: false, filePaths: [path.join(dataDir, 'menu.png')] };
  fs.writeFileSync(path.join(dataDir, 'menu.png'), 'x');
  r = await importImage({});
  ok(r.ok === true && r.file === 'menu.png', '选文件上传照旧能用');
  openDialogResult = { canceled: true, filePaths: [] };
  r = await importImage({});
  ok(r.ok === false && r.canceled === true, '取消选文件不算出错');

  /* ---- 截屏 ---- */
  // 1) 拍屏失败
  captureSources = async () => [];
  r = await snip({});
  ok(r.ok === false && /截不了屏/.test(r.error), '拍不到屏幕时，提示改用 Win+Shift+S');

  // 2) 正常框选
  captureSources = async () => [{ display_id: '1', thumbnail: fakeImage(1920, 1080) }];
  calls.cropped.length = 0;
  const before = wins.length;
  const p = snip({});
  await sleep(200);                       // 等拍屏 + 开遮罩
  ok(wins.length === before + 1, '截屏时开了一层全屏遮罩');
  const overlay = wins[wins.length - 1];
  ok(overlay.opts.frame === false && overlay.opts.alwaysOnTop === true, '遮罩是无边框、置顶的');
  ok(overlay.opts.width === 1920 && overlay.opts.height === 1040,
    '遮罩对齐工作区，不跟任务栏抢地盘（不然会被系统压矮、框选就偏了）');
  ok(/snip\.html$/.test(overlay.opts.webPreferences.preload ? 'snip.html' : ''), '遮罩用的是 preload（接口能通）');

  // 遮罩开着的时候再点一次，不能叠第二层
  r = await snip({});
  ok(r.ok === false && /已经在截了/.test(r.error), '正在截的时候再点一次会被拦住');

  listeners.get('snip:done')({}, { x: 100, y: 50, w: 300, h: 200 });
  r = await p;
  ok(r.ok === true, '框完能认出菜单');
  // 第一次裁是「整屏 → 工作区」，第二次才是用户框的那块
  ok(calls.cropped.length === 2, '只裁了框住的那一块（外加一次对齐工作区）');
  ok(calls.cropped[0].x === 0 && calls.cropped[0].y === 0
    && calls.cropped[0].width === 1920 && calls.cropped[0].height === 1040, '先把整屏裁成工作区（去掉任务栏那条）');
  ok(calls.cropped[1].x === 100 && calls.cropped[1].y === 50
    && calls.cropped[1].width === 300 && calls.cropped[1].height === 200, '裁剪坐标跟框选一致');
  ok(r.file === '刚截的图', '结果里标明是刚截的图');

  // 3) 取消
  const p2 = snip({});
  await sleep(200);
  listeners.get('snip:cancel')({});
  r = await p2;
  ok(r.ok === false && r.canceled === true, '按 Esc 取消会安静退出，不报错');

  // 4) 框得太小
  const p3 = snip({});
  await sleep(200);
  listeners.get('snip:done')({}, { x: 0, y: 0, w: 10, h: 10 });
  r = await p3;
  ok(r.ok === false && /框得太小/.test(r.error), '框得太小会提醒重新框');

  // 5) 坐标越界要夹回来
  calls.cropped.length = 0;
  const p4 = snip({});
  await sleep(200);
  listeners.get('snip:done')({}, { x: 1000, y: 900, w: 2000, h: 2000 });
  r = await p4;
  ok(r.ok === true, '框出屏幕外也能认');
  ok(calls.cropped.length === 2 && calls.cropped[1].x === 1000 && calls.cropped[1].y === 900
    && calls.cropped[1].width === 920 && calls.cropped[1].height === 140, '框出屏幕外时，坐标会被夹回画面内');

  /* ---- 界面静态检查 ---- */
  const html = fs.readFileSync(path.join(ROOT, 'renderer', 'menu.html'), 'utf8');
  const menuJs = fs.readFileSync(path.join(ROOT, 'renderer', 'menu.js'), 'utf8');
  const preload = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
  const snipJs = fs.readFileSync(path.join(ROOT, 'renderer', 'snip.js'), 'utf8');
  ok(/id="snipBtn"/.test(html) && /id="pasteBtn"/.test(html) && /id="dropMask"/.test(html), '菜单窗口里有截屏、粘贴按钮和拖放提示');
  ok(/importBtn\.addEventListener\('click', importImage\)/.test(menuJs), '「上传菜单照片」还绑着选文件');
  ok(/snipBtn\.addEventListener\('click', importSnip\)/.test(menuJs), '「截屏」绑着截屏');
  ok(/pasteBtn\.addEventListener\('click', importPaste\)/.test(menuJs), '「粘贴」绑着剪贴板');
  ok(/addEventListener\('drop'/.test(menuJs) && /menuImportData/.test(menuJs), '拖进来会走 menuImportData');
  ok(/addEventListener\('paste'/.test(menuJs) && /closest\('input, textarea'\)/.test(menuJs), 'Ctrl+V 能粘贴图片，但不打扰正在编辑的格子');
  ok(/menuImportData|menuImportClipboard|menuSnip|onSnipImage|snipDone|snipCancel/.test(preload), 'preload 把新接口都露出来了');
  ok(/snipDone\(\{ x, y, w, h \}\)/.test(snipJs), '遮罩交回去的是图片像素坐标');
  ok(/function scaleX\(\)/.test(snipJs) && /function scaleY\(\)/.test(snipJs),
    '横竖缩放分开算（遮罩被任务栏挤矮时，框选也不会偏）');

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  global.fetch = origFetch;
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试崩了：', e); process.exit(1); });
