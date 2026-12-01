/* 验证「搜房间时会不会带上隔壁网段和熟人地址」。
   用临时目录当 userData，塞一份带 peers 的存档进去，不看真实数据。
   跑法：node tools/test-discover.js */
const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

const ROOT = path.join(__dirname, '..');
const dataDir = path.join(os.tmpdir(), 'pak-discover-' + process.pid);
fs.mkdirSync(dataDir, { recursive: true });

// 存档里记着一个「来过我房间的同事」，在 40 段
fs.writeFileSync(path.join(dataDir, 'pet-room.json'), JSON.stringify({ port: 47800 }));
fs.writeFileSync(path.join(dataDir, 'pet-room-data.json'), JSON.stringify({
  accounts: {}, messages: [], archive: [], friends: {}, requests: {}, dms: [],
  peers: ['172.16.40.128'], nextId: 1,
}));

/* ---------- 假的 Electron ---------- */
const handlers = new Map();
const fakeElectron = {
  app: {
    requestSingleInstanceLock: () => true,
    getPath: () => dataDir,
    getVersion: () => require(path.join(__dirname, '..', 'package.json')).version,
    whenReady: () => new Promise(() => {}),   // 不真的开窗口
    on: () => {}, quit: () => {}, isQuitting: false,
  },
  BrowserWindow: function () {},
  ipcMain: {
    handle: (ch, fn) => handlers.set(ch, fn),
    on: (ch, fn) => handlers.set('on:' + ch, fn),
    removeHandler: (ch) => handlers.delete(ch),
  },
  screen: {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  },
  Menu: { buildFromTemplate: () => ({ popup: () => {} }) },
  Tray: function () { this.setToolTip = () => {}; this.setContextMenu = () => {}; this.on = () => {}; this.destroy = () => {}; this.isDestroyed = () => false; },
  shell: {}, clipboard: {}, nativeImage: { createFromPath: () => ({}) }, dialog: {},
  safeStorage: { isEncryptionAvailable: () => false, encryptString: () => Buffer.from(''), decryptString: () => '' },
};

const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === 'electron') return fakeElectron;
  return origLoad.call(this, req, parent, isMain);
};

// 把 chatroom 换掉，只看传给 discoverRooms 的参数，不真发网络请求
let captured = null;
const crPath = require.resolve(path.join(ROOT, 'chatroom.js'));
const realCr = require(crPath);
require.cache[crPath] = {
  id: crPath, filename: crPath, loaded: true,
  exports: { ...realCr, discoverRooms: async (waitMs, opts) => { captured = { waitMs, opts }; return []; } },
};

require(path.join(ROOT, 'main.js'));

(async () => {
  ok(typeof handlers.get('room:discover') === 'function', '注册了搜索接口');

  const st = await handlers.get('room:state')({});
  ok(st.hosting === false, '现在没开房');
  ok(Array.isArray(st.extraSubnets) && st.extraSubnets.includes('172.16.40.'),
    '没开房也能从存档里认出 40 段（以前只有开着房才知道）');

  await handlers.get('room:discover')({});
  const remembered = (captured.opts.remembered || []).map((x) => x.host);
  ok(remembered.includes('172.16.40.128'),
    '搜索会直接敲同事那一台（以前只扫整段 254 个地址，不敲具体这台）');
  ok((captured.opts.extraNets || []).includes('172.16.40.'), '搜索会顺带扫 40 段');
  ok(captured.waitMs === 3200, '广播还是听 3.2 秒');

  // 同一台不重复敲：默认端口 + 上次用过的端口，各一次就够
  const keys = captured.opts.remembered.map((x) => x.host + ':' + x.port);
  ok(new Set(keys).size === keys.length, '敲门名单里没有重复地址');

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试崩了：', e); process.exit(1); });
