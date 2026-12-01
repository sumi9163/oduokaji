/* 给「桌宠设计展示页」拍图：把真实的各个页面用示例数据跑起来，截成 PNG。
   只是拍照，不改产品代码，不碰用户数据（用假的 window.pet）。

   跑法：node tools/shot-design.js
   产物：design-shots/*.png

   注意：这是开发辅助脚本，不打进安装包（package.json 里 !tools/** 已排除）。
*/
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'design-shots');

if (process.versions && process.versions.electron) {
  runInElectron();
} else {
  runOuter();
}

/* ============================================================
   外层：叫起 Electron 跑自己
   ============================================================ */
function runOuter() {
  const { spawnSync } = require('child_process');
  const electron = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
  const r = spawnSync(electron, [__filename], { stdio: 'inherit' });
  process.exit(r.status || 0);
}

/* ============================================================
   内层：Electron 里跑，开窗口、灌数据、截图
   ============================================================ */
function runInElectron() {
  const { app, BrowserWindow } = require('electron');

  app.commandLine.appendSwitch('disable-gpu');
  app.commandLine.appendSwitch('force-device-scale-factor', '2');   // 2 倍图，展示页放大不糊
  // 每张图截完就把窗口销毁，这时候窗口数是 0 —— 别让默认行为把整个 app 关掉，
  // 不然第一张之后就没下文了。全部拍完自己 exit。
  app.on('window-all-closed', () => {});

  fs.mkdirSync(OUT, { recursive: true });

  const shots = [];
  // Electron 在 Windows 上有时把 console 输出吞掉（尤其是从 bash 里转出来的），
  // 同时往日志文件里写一份，出了问题好查。
  const logFile = path.join(OUT, '_shot.log');
  fs.writeFileSync(logFile, '');
  const log = (...a) => {
    const line = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
    console.log('  ', ...a);
    try { fs.appendFileSync(logFile, line + '\n'); } catch {}
  };

  /* 每个页面：文件名、页面、尺寸、假数据、截完要不要做点操作。
     调某一张的时候用 SHOT_ONLY=todo,claude 只拍这几张。 */
  const ALL = require('./shot-design-data.js');
  const only = String(process.env.SHOT_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
  const PAGES = only.length ? ALL.filter((p) => only.includes(p.name)) : ALL;

  app.whenReady().then(async () => {
    for (const p of PAGES) {
      try {
        const file = await shoot(p);
        shots.push(file);
        log('✓', path.basename(file));
      } catch (e) {
        log('✗', p.name, String(e && e.message || e));
      }
    }
    fs.writeFileSync(path.join(OUT, '_manifest.json'),
      JSON.stringify(shots.map((f) => path.basename(f)), null, 2));
    log('拍完 ' + shots.length + ' / ' + PAGES.length + ' 张，在 ' + OUT);
    app.exit(0);
  });

  async function shoot(p) {
    const win = new BrowserWindow({
      width: p.w, height: p.h,
      /* 不能 show:false —— 隐藏窗口有一半时候压根不画，capturePage 给张白图还不报错。
         开出来但 opacity:0，人看不见，画面是真的在画。 */
      show: true,
      opacity: 0,
      skipTaskbar: true,
      focusable: false,
      frame: false,
      transparent: !!p.transparent,
      backgroundColor: p.transparent ? '#00000000' : '#faf6f1',
      webPreferences: {
        preload: path.join(__dirname, 'shot-design-preload.js'),
        sandbox: false,
        contextIsolation: false,
        nodeIntegration: false,
        // 页面里有定时器和动画（水晶球、宠物呼吸），别让隐藏窗口把它们冻住
        backgroundThrottling: false,
        additionalArguments: ['--shot=' + p.name],
      },
    });

    // 把「这个页面要的假数据」传进去，preload 读得到
    win.__shotData = p;

    win.webContents.on('console-message', (_e, _l, msg) => {
      if (/error|Error|失败/.test(msg)) log('  [console]', msg);
    });
    win.webContents.on('render-process-gone', (_e, d) => log('  [gone]', JSON.stringify(d)));

    // 偶尔会碰到 ERR_FAILED(-2)：窗口还没彻底起来就 loadFile。
    // 退一步等半拍再试一次，别为这一下丢掉整张图。
    let loadErr = null;
    for (let i = 0; i < 3; i++) {
      try {
        await win.loadFile(path.join(ROOT, 'renderer', p.page));
        loadErr = null;
        break;
      } catch (e) {
        loadErr = e;
        log('  load 第 ' + (i + 1) + ' 次失败:', e.message);
        await sleep(400);
      }
    }
    if (loadErr) throw loadErr;
    await sleep(p.wait || 900);

    // 有些页面要触发一下才有内容（比如运势要等水晶球转完）
    if (p.after) {
      try { await win.webContents.executeJavaScript(p.after); } catch (e) { log('  after 出错:', e.message); }
      await sleep(p.afterWait || 1600);
    }

    if (process.env.SHOT_DEBUG) {
      const dbg = await win.webContents.executeJavaScript(`JSON.stringify({
        title: document.title,
        bodyText: (document.body.innerText || '').slice(0, 160),
        hidden: [...document.querySelectorAll('[hidden]')].map((e) => e.id || e.className).slice(0, 12),
      })`).catch((e) => 'eval err: ' + e.message);
      log('  [debug]', dbg);
    }

    /* 内容比窗口高的（纪要卡片），按实际高度把窗口撑开再截，
       不然只能截到屏幕那么高。撑完等两帧，让布局重算一遍。 */
    if (p.sizeFromContent) {
      await win.webContents.executeJavaScript(
        'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))'
      );
      const needH = await win.webContents.executeJavaScript(
        'Math.ceil(document.documentElement.scrollHeight)'
      );
      const h = Math.max(200, Math.ceil(Number(needH) || 0));
      win.setContentSize(p.w, h);
      await win.webContents.executeJavaScript(
        'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))'
      );
    }

    // 截图：用 capturePage 拿窗口内容
    const img = await win.webContents.capturePage();
    let png = img.toPNG();

    /* 透明底的图，窗口比内容高的时候上面会空一大片。
       宠物头顶的播报卡片就是这样：窗口 260×502，卡片和角色只占底下 290，
       截出来一半是空气，贴到展示页上那张图会缩得很小。
       这里按不透明像素把四周多余的透明边裁掉，只留一点点呼吸空间。 */
    if (p.transparent && p.trim !== false) {
      const { decodePNG, encodePNG } = require('./png.js');
      const tmp = path.join(OUT, '_trim-tmp.png');
      fs.writeFileSync(tmp, png);
      const im = decodePNG(tmp);
      fs.unlinkSync(tmp);

      const ALPHA = 8;      // 比这还淡的算空白，别把投影当成内容
      const PAD = 12;       // 四周留一圈，免得贴着边
      let x0 = im.w, y0 = im.h, x1 = -1, y1 = -1;
      for (let y = 0; y < im.h; y++) {
        for (let x = 0; x < im.w; x++) {
          if (im.data[(y * im.w + x) * 4 + 3] > ALPHA) {
            if (x < x0) x0 = x; if (x > x1) x1 = x;
            if (y < y0) y0 = y; if (y > y1) y1 = y;
          }
        }
      }
      if (x1 >= x0 && y1 >= y0) {
        x0 = Math.max(0, x0 - PAD); y0 = Math.max(0, y0 - PAD);
        x1 = Math.min(im.w - 1, x1 + PAD); y1 = Math.min(im.h - 1, y1 + PAD);
        const w = x1 - x0 + 1, h = y1 - y0 + 1;
        const cut = Buffer.alloc(w * h * 4);
        for (let y = 0; y < h; y++) {
          im.data.copy(cut, y * w * 4, ((y + y0) * im.w + x0) * 4, ((y + y0) * im.w + x1 + 1) * 4);
        }
        png = encodePNG(w, h, cut);
        log('  裁边', im.w + '×' + im.h, '→', w + '×' + h);
      }
    }

    const out = path.join(OUT, p.name + '.png');
    fs.writeFileSync(out, png);
    win.destroy();
    await sleep(150);   // 连着开关窗口太快，下一张容易 ERR_FAILED
    return out;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
}
