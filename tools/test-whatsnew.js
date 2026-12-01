/* 「这次更新了什么」的测试。
   把主进程单独跑起来（假装有 Electron），验证：
   1. 数据：当前版本、只列当前这一版、每条带图标和文字；
   2. 菜单：这一项存在、位置对（跟「大小/置顶/自启动」同一段，在「退出」上面）、
      右边写着版本号、没看过时缀「新」；
   3. 头一回装不冒泡；从旧版本升级上来冒一次；同一个版本只冒一次；
      冒泡不等于看过 —— 菜单里的「新」要留到真点开才消；
   4. 彩蛋卡片里没有残留入口（更新日志已经搬回菜单）；
   5. IPC 通道挂上了、页面文件齐全、打包白名单带上了它们。
   跑法：node tools/test-whatsnew.js */
process.env.PAK_TEST_HOOKS = '1';

const path = require('path');
const os = require('os');
const fs = require('fs');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

const ROOT = path.join(__dirname, '..');
const MAIN = path.join(ROOT, 'main.js');
const VERSION = require(path.join(ROOT, 'package.json')).version;

/* 每个场景都要一个干净的进程：main.js 一 require 就会跑一堆顶层逻辑，
   状态目录和「开机时有没有状态文件」都是模块级常量，没法在同一个进程里重来。
   所以这里起子进程跑每个场景，父进程只汇总。 */
function runScenario(name, setupFiles) {
  return new Promise((resolve) => {
    const dataDir = path.join(os.tmpdir(), 'pak-wn-' + process.pid + '-' + name);
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.mkdirSync(dataDir, { recursive: true });
    for (const [f, body] of Object.entries(setupFiles || {})) {
      fs.writeFileSync(path.join(dataDir, f), body);
    }

    const child = require('child_process').spawnSync(process.execPath, ['-e', `
      process.env.PAK_TEST_HOOKS = '1';
      const path = require('path'), Module = require('module');
      const dataDir = ${JSON.stringify(dataDir)};
      const fake = {
        app: { requestSingleInstanceLock: () => true, getPath: () => dataDir,
               getVersion: () => ${JSON.stringify(VERSION)},
               whenReady: () => new Promise(() => {}), on: () => {}, quit: () => {}, isQuitting: false },
        BrowserWindow: function () {},
        ipcMain: { handle: (c, f) => { global.__h = global.__h || new Map(); global.__h.set(c, f); },
                   on: (c, f) => { global.__l = global.__l || new Map(); global.__l.set(c, f); },
                   removeHandler: () => {} },
        screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
                  getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
                  getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
        Menu: { buildFromTemplate: () => ({ popup() {} }) },
        Tray: function () { this.setToolTip=()=>{}; this.setContextMenu=()=>{}; this.on=()=>{};
                            this.destroy=()=>{}; this.isDestroyed=()=>false; },
        shell: {}, clipboard: {}, nativeImage: { createFromPath: () => ({}) }, dialog: {},
        desktopCapturer: {}, safeStorage: {},
      };
      const orig = Module._load;
      Module._load = function (r, p, i) { if (r === 'electron') return fake; return orig.call(this, r, p, i); };
      require(${JSON.stringify(MAIN)});
      const h = global.__pakTest;
      const stFile = path.join(dataDir, 'pet-state.json');
      const before = require('fs').existsSync(stFile)
        ? JSON.parse(require('fs').readFileSync(stFile, 'utf8')) : null;
      h.checkWhatsNewToast();
      const after = require('fs').existsSync(stFile)
        ? JSON.parse(require('fs').readFileSync(stFile, 'utf8')) : {};
      const tree = h.petMenuTemplate();
      // 菜单树里 run 是函数，JSON 传不出来 —— 在子进程里先判好。
      const wnNode = (function find(ns) {
        for (const n of ns || []) {
          if (!n) continue;
          if (n.key === 'whatsnew') return n;
          const hit = n.items ? find(n.items) : null;
          if (hit) return hit;
        }
        return null;
      })(tree);
      process.stdout.write(JSON.stringify({
        payload: h.whatsNewPayload(),
        unseen: h.hasUnseenWhatsNew(),
        menu: tree,
        wnRunnable: !!(wnNode && typeof wnNode.run === 'function'),
        wnHint: wnNode ? String(wnNode.hint || '') : null,
        before, after,
        hasGet: !!(global.__h && global.__h.has('whatsnew:get')),
        hasClose: !!(global.__l && global.__l.has('whatsnew:close')),
        hasOpen: !!(global.__l && global.__l.has('whatsnew:open')),
      }));
    `], { encoding: 'utf8', timeout: 60000 });

    // 跑完把这个场景的临时存档目录收掉，别在 Temp 里越攒越多
    const cleanup = () => { try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {} };

    if (child.status !== 0) {
      console.log('  ✗ [' + name + '] 子进程挂了：' + String(child.stderr || '').split('\n').slice(0, 4).join(' | '));
      fail++;
      cleanup();
      return resolve(null);
    }
    try {
      const data = JSON.parse(child.stdout);
      cleanup();
      resolve(data);
    } catch (e) {
      console.log('  ✗ [' + name + '] 子进程输出解析失败：' + String(child.stdout).slice(0, 200));
      fail++;
      cleanup();
      resolve(null);
    }
  });
}

const flat = (ns, out = []) => {
  for (const n of ns || []) { if (!n) continue; out.push(n); if (n.items) flat(n.items, out); }
  return out;
};

(async () => {
  /* ---------- 场景 A：真·头一回装 ---------- */
  console.log('\n[头一回装]');
  const A = await runScenario('fresh', null);
  if (A) {
    ok(A.payload.current === VERSION, '当前版本 = package.json 的 ' + VERSION + '（实际 ' + A.payload.current + '）');
    ok(Array.isArray(A.payload.entries) && A.payload.entries.length === 1,
      '只列当前这一版（实际 ' + A.payload.entries.length + ' 版）');
    ok(A.payload.entries[0].version === VERSION, '列的就是当前版本');
    ok(A.payload.entries.every((e) => Array.isArray(e.items) && e.items.length > 0), '这一版有改动条目');

    const items = A.payload.entries[0].items;
    ok(items.every((it) => it && typeof it === 'object'), '每条都是 { icon, text } 对象');
    ok(items.every((it) => typeof it.text === 'string' && it.text.trim()), '每条都有非空文字');
    ok(items.every((it) => typeof it.icon === 'string'), '每条都带 icon 字段');
    ok(items.filter((it) => it.icon).length >= items.length - 1, '几乎每条都配了图标（画成小卡片）');

    // 头一回装：不该冒泡
    ok(A.after.whatsNewTold === VERSION, '头一回装：记成「说过」（实际不冒泡）');
    ok(A.after.whatsNewSeen === VERSION, '头一回装：同时记成「看过」');
    ok(A.unseen === false, '头一回装：菜单里不缀「新」');
  }

  /* ---------- 场景 B：从旧版本升级上来 ---------- */
  console.log('\n[从旧版本升级]');
  const B = await runScenario('upgrade', {
    'pet-state.json': JSON.stringify({ x: 100, y: 200, size: 'medium', care: 45, menuAnnounceV: 2 }),
  });
  if (B) {
    ok(B.after.whatsNewTold === VERSION, '升级后：记成「这个版本说过了」');
    ok(B.after.whatsNewSeen === undefined, '升级后：冒泡不算看过 —— seen 不写');
    ok(B.unseen === true, '升级后：菜单里缀「新」提醒他去看');
    ok(B.after.x === 100 && B.after.care === 45 && B.after.size === 'medium', '升级后：原有设置一个没丢');
    ok(String(B.wnHint || '').includes('新'), '升级后：菜单右边缀「新」：' + B.wnHint);
  }

  /* ---------- 场景 C：已经说过、还没看过 ---------- */
  console.log('\n[第二次开机]');
  const C = await runScenario('again', {
    'pet-state.json': JSON.stringify({ whatsNewTold: VERSION, whatsNewSeen: '2.0.5' }),
  });
  if (C) {
    ok(C.after.whatsNewTold === VERSION, '同一个版本不会再冒第二次');
    ok(C.unseen === true, '没看过说明，菜单里「新」还挂着');
  }

  /* ---------- 场景 D：已经看过 ---------- */
  console.log('\n[看过之后]');
  const D = await runScenario('seen', {
    'pet-state.json': JSON.stringify({ whatsNewTold: VERSION, whatsNewSeen: VERSION }),
  });
  if (D) {
    ok(D.unseen === false, '看过之后不再标「新」');
    ok(String(D.wnHint || '') === 'v' + VERSION, '菜单右边只剩版本号：' + D.wnHint);
  }

  /* ---------- 菜单结构（用场景 D 的树） ---------- */
  console.log('\n[菜单]');
  const tree = (D || A || {}).menu || [];
  const all = flat(tree);
  const wnRows = all.filter((n) => n && n.key === 'whatsnew');
  ok(wnRows.length === 1, '菜单里正好有一行「更新日志」（实际 ' + wnRows.length + ' 行）');
  if (wnRows.length === 1) {
    ok(wnRows[0].label === '更新日志', '这行的名字是「更新日志」');
    ok(/^v/.test(String(wnRows[0].hint || '')), '右边写着版本号：' + wnRows[0].hint);
    ok(!!wnRows[0].icon, '左边有图标');
    ok(((D || A) || {}).wnRunnable === true, '点了有动作（开窗）');
  }

  // 位置：紧跟在「自启动」后面，再往后是分隔线和「退出」
  const top = tree.filter((n) => n && n.type !== 'separator');
  const iAuto = top.findIndex((n) => n.key === 'autostart');
  const iWn = top.findIndex((n) => n.key === 'whatsnew');
  const iQuit = top.findIndex((n) => n.key === 'quit');
  ok(iAuto >= 0 && iWn === iAuto + 1, '紧接在「自启动」后面（关于程序本身那一段的末尾）');
  ok(iQuit === iWn + 1, '在「退出」前面');
  const qi = tree.findIndex((n) => n && n.key === 'quit');
  ok(qi > 0 && tree[qi - 1] && tree[qi - 1].type === 'separator', '「退出」前面还是分隔线');

  // 顶上那张名片恢复原样
  const head = all.find((n) => n && n.top);
  ok(!!head && head.key === 'talk', '顶上那张名片还在');
  if (head) {
    ok(String(head.hint || '').includes('彩蛋'), '名片上还是「点我有彩蛋」：' + head.hint);
    ok(!String(head.hint || '').includes('新'), '名片上不再缀「新」（提醒搬回菜单了）');
  }

  /* ---------- 彩蛋卡片里不该再有入口 ---------- */
  console.log('\n[彩蛋卡片已还原]');
  const petSrc = fs.readFileSync(path.join(ROOT, 'renderer', 'pet.js'), 'utf8');
  ok(!/data-whatsnew/.test(petSrc), '彩蛋卡片里不再画「更新日志」按钮');
  ok(!/whatsNewOpen/.test(petSrc), '也不再叫主进程开窗');
  ok(!/appVersion/.test(petSrc), '开机时不再多问一次版本号');
  const pre2 = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
  ok(!/whatsNewOpen/.test(pre2), 'preload 里的 whatsNewOpen 也拆了');
  const styleSrc = fs.readFileSync(path.join(ROOT, 'renderer', 'style.css'), 'utf8');
  ok(!/\.ec-link/.test(styleSrc), '气泡里那条链接的样式已清掉（不留看不见的点击热区）');

  /* ---------- 冒泡那句话得指对地方 ---------- */
  console.log('\n[升级冒泡]');
  const mainSrc = fs.readFileSync(MAIN, 'utf8');
  const toastLine = (mainSrc.match(/sayBubble\(`我升级到[^\n]*/) || [''])[0];
  ok(/更新日志/.test(toastLine), '升级后那句气泡指向菜单里的「更新日志」');
  ok(!/彩蛋/.test(toastLine), '不再让人去点彩蛋');

  /* ---------- IPC ---------- */
  console.log('\n[IPC]');
  const any = A || B || C || D;
  ok(!!any && any.hasGet, 'whatsnew:get 已注册');
  ok(!!any && any.hasClose, 'whatsnew:close 已注册');
  ok(!!any && !any.hasOpen, 'whatsnew:open 已经拆掉（不再从彩蛋开窗）');

  /* ---------- 页面文件 ---------- */
  console.log('\n[页面]');
  for (const f of ['whatsnew.html', 'whatsnew.css', 'whatsnew.js']) {
    ok(fs.existsSync(path.join(ROOT, 'renderer', f)), 'renderer/' + f + ' 在');
  }

  const html = fs.readFileSync(path.join(ROOT, 'renderer', 'whatsnew.html'), 'utf8');
  ok(/id="hero"/.test(html), '页面顶部有一张「当前版本」大卡片');
  ok(/id="nowVer"/.test(html), '卡片里留着版本号的坑');
  ok(/id="heroPet"/.test(html), '卡片右边有宠物头像');

  const js = fs.readFileSync(path.join(ROOT, 'renderer', 'whatsnew.js'), 'utf8');
  ok(/esc\s*=/.test(js) && /&lt;/.test(js), '页面把条目当外部数据转义，不是直接塞 HTML');
  ok(/onWhatsNewData/.test(js) && /whatsNewGet/.test(js), '两条内容来路都接上了（推送 + 自己问）');
  ok(/class="it"/.test(js) && /itIco/.test(js), '每条改动画成带图标的小卡片');
  ok(/这次多了这几样/.test(js) && !/正在用/.test(js), '当前版本的小标题不重复写版本号');
  ok(/IntersectionObserver/.test(js), '卡片进场动画按滚动位置触发（滚到了才动）');
  ok(/key === lastKey/.test(js), '同样的内容来第二遍不重画（不然动画会从头再播一次）');

  const css = fs.readFileSync(path.join(ROOT, 'renderer', 'whatsnew.css'), 'utf8');
  ok(/\.it\.in\s*\{/.test(css) && /var\(--i/.test(css), '卡片依次错开进场');
  ok(/\.itIco\s*\{/.test(css), '图标小方块有样式');
  ok(/prefers-reduced-motion/.test(css), '系统关了动效就只留静态排版');

  const pre = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
  ok(/whatsNewGet/.test(pre) && /whatsNewClose/.test(pre) && /onWhatsNewData/.test(pre),
    'preload 里暴露了这三个接口');

  // 打包白名单：新加的页面必须能进包，否则装完点开是空白
  const pkg = require(path.join(ROOT, 'package.json'));
  ok(pkg.build.files.includes('renderer/**/*'), '打包清单里有 renderer/**/*，三个新页面都在这个范围内');
  ok(pkg.build.files.includes('main.js') && pkg.build.files.includes('preload.js'),
    '打包清单里有 main.js 和 preload.js（新逻辑在这两个里）');

  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
})();
