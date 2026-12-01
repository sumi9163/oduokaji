/* 验证右键菜单里的「快捷入口」：
   1) 它挂在「今日运势」下面，点开是「企业微信」和「OA」两项；
   2) 这两项点了真的走 openQuickEntry，参数跟桌面胶囊一模一样；
   3) 找不到客户端会退回网页，不认识的入口会老实报错；
   4) 菜单树有三层，渲染那边能画出来（这里只查数据结构，不真弹窗口）。

   跑法：node tools/test-quick-entry.js
   用 PAK_QUICK_DRYRUN=1 拦住真正的启动，测试不会弹出企微 / 浏览器。 */
const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');

process.env.PAK_TEST_HOOKS = '1';
process.env.PAK_QUICK_DRYRUN = '1';

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

const ROOT = path.join(__dirname, '..');
const dataDir = path.join(os.tmpdir(), 'pak-quick-' + process.pid);
fs.mkdirSync(dataDir, { recursive: true });

/* ---------- 假的 Electron ---------- */
const handlers = new Map();
const openedUrls = [];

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
    on: (ch, fn) => handlers.set(ch, fn),
    removeHandler: (ch) => handlers.delete(ch),
  },
  screen: {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  },
  Menu: { buildFromTemplate: () => ({ popup: () => {} }) },
  Tray: function () { this.setToolTip = () => {}; this.setContextMenu = () => {}; this.on = () => {}; this.destroy = () => {}; this.isDestroyed = () => false; },
  shell: { openExternal: (u) => { openedUrls.push(String(u)); } },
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

const hooks = global.__pakTest;
const calls = hooks && hooks.quickCalls;

/* ---------- 菜单树 ---------- */
const tree = hooks && hooks.petMenuTemplate();
ok(Array.isArray(tree), '菜单模板拿得到');

const fortune = tree && tree.find((n) => n && n.key === 'fortune');
ok(!!fortune && fortune.label === '今日运势', '菜单里有「今日运势」');
ok(!!fortune && Array.isArray(fortune.items), '「今日运势」是子菜单');

const items = (fortune && fortune.items) || [];
const labels = items.map((n) => (n && n.type === 'separator' ? '——' : n && n.label));
ok(labels.join(' / ') === '运势播报 / 每日运势解读 / —— / 起一卦',
  `「今日运势」子菜单：${labels.join(' / ')}`);
ok(items.some((n) => n && n.key === 'fortuneSay'), '「运势播报」还在');
ok(items.some((n) => n && n.key === 'fortuneWin'), '「每日运势解读」还在');
ok(items.some((n) => n && n.key === 'hexagramWin'), '「起一卦」在子菜单里');

// 「快捷入口」是总菜单里「今日运势」的正下方一项，不是塞在它的子菜单里
const fortuneAt = tree.findIndex((n) => n && n.key === 'fortune');
const quick = tree[fortuneAt + 1];
ok(!!quick && quick.key === 'quick' && quick.label === '快捷入口', '「快捷入口」紧挨在「今日运势」下面');
ok(!!quick && Array.isArray(quick.items), '「快捷入口」带子菜单');
ok(!items.some((n) => n && n.key === 'quick'), '没有塞进「今日运势」的子菜单里');

const qItems = (quick && quick.items) || [];
ok(qItems.length === 2, `快捷入口里正好两项（${qItems.length}）`);
ok(qItems.map((n) => n.label).join(',') === '企业微信,OA', '两项是「企业微信」和「OA」');
ok(qItems[0].icon === 'chat' && qItems[1].icon === 'briefcase', '两项都有图标');
ok(qItems.every((n) => typeof n.run === 'function'), '两项都挂好了点击动作');

/* 快捷入口自己这一支只有两层：主面板 → 快捷入口 → 企微 / OA。
   别拿整棵树算深度：别处（「对话 → 好友」）本来就是三层。 */
const depth = (nodes) => Math.max(1, ...nodes.filter((n) => n && n.items).map((n) => 1 + depth(n.items)));
ok(depth([quick]) === 2, `快捷入口这一支两层（实际 ${depth([quick])}）`);

/* ---------- 点了以后真的去拉 ---------- */
const wecomRun = qItems[0].run;
const oaRun = qItems[1].run;

ok(Array.isArray(calls) && calls.length === 0, '一开始什么都没启动');

wecomRun();
const wecomCall = calls && calls[0];
const WX = 'C:\\Program Files (x86)\\WXWork\\WXWork.exe';
const WX2 = 'C:\\Program Files\\WXWork\\WXWork.exe';
if (fs.existsSync(WX) || fs.existsSync(WX2)) {
  ok(!!wecomCall && (wecomCall.exe === WX || wecomCall.exe === WX2), '点企微会拉起企业微信客户端');
  ok(!!wecomCall && wecomCall.args.length === 0, '拉客户端不带多余参数');
} else {
  ok(openedUrls.includes('https://work.weixin.qq.com/'), '没装客户端就打开企微网页版');
}

oaRun();
const oaCall = calls && calls[calls.length - 1];
const PROXY = 'C:\\Users\\Administrator\\AppData\\Local\\google\\Chrome\\Application\\chrome_proxy.exe';
if (fs.existsSync(PROXY)) {
  ok(!!oaCall && oaCall.exe === PROXY, '点 OA 用 chrome_proxy 拉起（浏览器开着时参数才生效）');
  ok(!!oaCall && oaCall.args[0] === '--profile-directory=Default', 'OA 用 Default 配置文件，能带上已登录的会话');
  ok(!!oaCall && oaCall.args[1] === '--ignore-profile-directory-if-not-exists', '配置文件不存在时也不会卡住');
  ok(!!oaCall && oaCall.args[2] ===
    'https://sso.pak.com.cn/login?app_id=68a344257cb9092047120b29&protocol=oidc' +
    '&finish_login_url=%2Finteraction%2Foidc%2F42bee13a-8431-4f42-a364-fb674adf2389%2Flogin' +
    '&login_page_context=', 'OA 的 SSO 地址跟桌面胶囊完全一致');
} else {
  ok(openedUrls.some((u) => u.startsWith('https://sso.pak.com.cn/login?')), '没有 Chrome 就退回默认浏览器');
}

/* ---------- 不认识的入口 ---------- */
const bad = hooks.openQuickEntry('nonsense');
ok(bad && bad.ok === false, '不认识的入口会报错，不会乱开网页');
ok(calls.length === 2, `两次点击只启动了两个程序（实际 ${calls.length}）`);

/* ---------- 参数跟桌面胶囊对一遍 ---------- */
// 胶囊的快捷启动参数写在它的 index.html 里，不是 main.js
const orb = path.join(ROOT, '..', 'desktop-orb', 'index.html');
if (fs.existsSync(orb)) {
  const orbSrc = fs.readFileSync(orb, 'utf8');
  ok(orbSrc.includes('sso.pak.com.cn/login?app_id=68a344257cb9092047120b29'), '胶囊那边也是同一个 SSO 地址');
  ok(orbSrc.includes('--profile-directory=Default'), '胶囊那边也用 Default 配置文件');
  ok(orbSrc.includes('--ignore-profile-directory-if-not-exists'), '胶囊那边也带「配置文件不存在就忽略」');
  ok(orbSrc.includes('C:\\\\Users\\\\Administrator\\\\AppData\\\\Local\\\\google\\\\Chrome\\\\Application\\\\chrome_proxy.exe'),
    '胶囊那边也是用 chrome_proxy.exe');
  // 企微那条（拉客户端 / 退回网页）在胶囊的 main.js 里
  const orbMain = path.join(ROOT, '..', 'desktop-orb', 'main.js');
  const orbMainSrc = fs.existsSync(orbMain) ? fs.readFileSync(orbMain, 'utf8') : '';
  ok(orbMainSrc.includes('C:\\\\Program Files (x86)\\\\WXWork\\\\WXWork.exe'), '胶囊那边企微也是这个路径');
  ok(orbMainSrc.includes("'https://work.weixin.qq.com/'"), '胶囊那边企微也有网页版兜底');
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
