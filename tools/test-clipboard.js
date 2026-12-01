/* 剪贴板自测：验证「兼容层」在打包用的 Electron 下也能正常读写。
   为什么单独测这个：开发时用的 Electron 和打包出来的不是一个版本，
   新版把剪贴板 API 整个换了（readImage 没了、readText 变成异步），
   开发时测着好好的，装到用户机器上就失灵。这里专门用打包那版跑一遍。

   跑法：node tools/test-clipboard.js
   会自己从 electron-builder 的缓存里解出打包用的 Electron，不碰你现在开着的桌宠。 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

// 找打包用的 Electron 版本号（package.json 里写的是它）
function packagedElectronVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    return String((pkg.devDependencies || {}).electron || '').replace(/[^\d.]/g, '');
  } catch { return ''; }
}

// 从 electron 的下载缓存里解出指定版本
function extractElectron(version) {
  const cacheRoot = path.join(os.homedir(), 'AppData', 'Local', 'electron', 'Cache');
  if (!fs.existsSync(cacheRoot)) return null;
  const zipName = `electron-v${version}-win32-x64.zip`;
  for (const dir of fs.readdirSync(cacheRoot)) {
    const zip = path.join(cacheRoot, dir, zipName);
    if (fs.existsSync(zip)) {
      const dest = path.join(os.tmpdir(), 'pak-electron-' + version);
      if (!fs.existsSync(path.join(dest, 'electron.exe'))) {
        fs.mkdirSync(dest, { recursive: true });
        execFileSync('powershell', ['-NoProfile', '-Command',
          `Expand-Archive -Path '${zip}' -DestinationPath '${dest}' -Force`], { stdio: 'pipe' });
      }
      return path.join(dest, 'electron.exe');
    }
  }
  return null;
}

// 造一个最小 Electron 程序，专门测兼容层
function makeProbe(exe) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pak-clip-test-'));
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'p', version: '1.0.0', main: 'main.js' }));
  fs.writeFileSync(path.join(dir, 'main.js'), `
const { app, clipboard } = require('electron');
const fs = require('fs');
const path = require('path');
const clipApi = require(${JSON.stringify(path.join(ROOT, 'clipboard-compat.js'))});
const out = [];
const log = (s) => out.push(s);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  log('electron=' + process.versions.electron);
  log('newApi=' + clipApi.isNewApi);
  await clipApi.writeText('compat-text-123');
  await sleep(300);
  const t = await clipApi.read();
  log('text=' + JSON.stringify(t.type + '|' + t.text));
  await clipApi.writeImage(PNG);
  await sleep(300);
  const i = await clipApi.read();
  log('image=' + JSON.stringify(i.type + '|' + i.w + 'x' + i.h + '|' + (i.png ? i.png.length : 0)));
  clipboard.clear();
  await sleep(300);
  const e = await clipApi.read();
  log('empty=' + JSON.stringify(e.type));
  fs.writeFileSync(path.join(${JSON.stringify(dir)}, 'out.log'), out.join('\\n'));
  app.exit(0);
});
`);
  return dir;
}

(async () => {
  console.log('\n【剪贴板兼容层】');

  const exe = extractElectron(packagedElectronVersion());
  if (!exe) {
    console.log('  ⚠ 找不到打包用的 Electron（缓存里没有），跳过');
    console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
    return;
  }

  const dir = makeProbe(exe);
  const child = spawn(exe, ['.'], { cwd: dir, stdio: 'ignore' });
  await new Promise((r) => { child.on('exit', r); setTimeout(r, 30000); });

  let lines = [];
  try { lines = fs.readFileSync(path.join(dir, 'out.log'), 'utf8').split('\n'); } catch {}
  const get = (k) => (lines.find((l) => l.startsWith(k + '=')) || '').slice(k.length + 1);

  console.log('  （打包用的 Electron ' + get('electron') + '，走的是' + (get('newApi') === 'true' ? '新' : '老') + ' API）');
  ok(get('text') === '"text|compat-text-123"', '文字：写进去能读回来');
  ok(/^"image\|1x1\|\d+"$/.test(get('image')), '图片：写进去能读回来（尺寸和内容都在）');
  ok(get('empty') === '""', '空剪贴板：不报错');

  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(fail ? 1 : 0);
})();
