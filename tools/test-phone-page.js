/* 在真 Chromium 里打开手机页（走真实 https 服务器），验证页面脚本真能跑。
   麦克风和录音器用假的（这台机器没麦克风），上传也拦下来不发真请求。 */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');

app.disableHardwareAcceleration();
app.commandLine.appendSwitch('ignore-certificate-errors');   // 自签证书，测试里不拦

const { PhoneUploadServer } = require('../phone-upload');

app.whenReady().then(async () => {
  const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'pak-page-ud-'));
  const srv = new PhoneUploadServer({ userData: tmpUserData, port: 47995, onAudio: () => {} });
  const info = await srv.start();

  const w = new BrowserWindow({ show: false, width: 420, height: 800 });
  await w.loadURL(info.url);

  let pass = 0, fail = 0;
  const ok = (c, l, x) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l + (x ? '：' + x : '')); } };
  const js = (code) => w.webContents.executeJavaScript(code, true);

  console.log('页面加载（真实 https）');
  const dom = await js(`({
    rec: !!document.getElementById('rec'),
    clock: document.getElementById('clock').textContent,
    uploadDisabled: document.getElementById('upload').disabled,
    introShown: document.getElementById('intro').classList.contains('show'),
    secure: window.isSecureContext,
  })`);
  ok(dom.rec, '录音按钮在');
  ok(dom.clock === '00:00', '计时器从 00:00 开始');
  ok(dom.uploadDisabled, '没录音时上传按钮是灰的');
  ok(dom.secure === true, '页面被浏览器当成安全页面（麦克风才给开）');
  ok(dom.introShown, '第一次进来弹出说明');

  await js(`document.getElementById('introOk').click(); true`);
  ok(await js(`!document.getElementById('intro').classList.contains('show')`), '点「知道了」能关掉说明');

  // 刷新页面不该再弹
  await w.reload();
  await new Promise((r) => setTimeout(r, 400));
  ok(await js(`!document.getElementById('intro').classList.contains('show')`), '刷新后不再弹说明');

  console.log('\n录音 → 上传');
  await js(`
    window.__sent = null;
    navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
    window.MediaRecorder = class {
      static isTypeSupported(t) { return /webm/.test(t); }
      constructor(s, o) { this.mimeType = (o && o.mimeType) || 'audio/webm'; this.state = 'inactive'; }
      start() { this.state = 'recording'; }
      stop() {
        this.state = 'inactive';
        const b = new Blob([new Uint8Array(2000)], { type: this.mimeType });
        this.ondataavailable && this.ondataavailable({ data: b });
        this.onstop && this.onstop();
      }
    };
    window.XMLHttpRequest = class {
      constructor() { this.upload = {}; this.status = 0; this.responseText = ''; }
      open(m, u) { this.url = u; }
      setRequestHeader() {}
      send(body) {
        window.__sent = { url: this.url, type: body && body.type, size: body && body.size };
        this.status = 200;
        this.responseText = JSON.stringify({ ok: true });
        setTimeout(() => this.onload && this.onload(), 10);
      }
    };
    true;
  `);

  await js(`document.getElementById('rec').click(); true`);
  await new Promise((r) => setTimeout(r, 200));
  ok(await js(`document.body.classList.contains('on')`), '按下去进入录音状态');
  ok(/正在录/.test(await js(`document.getElementById('hint').textContent`)), '提示改成「正在录」');

  await js(`document.getElementById('rec').click(); true`);
  await new Promise((r) => setTimeout(r, 200));
  ok(!(await js(`document.body.classList.contains('on')`)), '再按一下停下');
  ok(!(await js(`document.getElementById('upload').disabled`)), '录完后上传按钮能点了');
  ok(await js(`!document.getElementById('again').hidden`), '出现「再录一段」');

  await js(`document.getElementById('upload').click(); true`);
  await new Promise((r) => setTimeout(r, 300));
  const sent = await js(`window.__sent`);
  ok(sent && sent.url === '/upload?t=' + srv.token, '上传打到带令牌的地址：' + (sent && sent.url));
  ok(sent && sent.size === 2000, '传的是刚才录的那段（2000 字节）');
  ok(await js(`document.getElementById('done').classList.contains('show')`), '传完显示「传上去了」');

  console.log('\n出错时的提示');
  await js(`
    document.getElementById('again').click();
    navigator.mediaDevices.getUserMedia = async () => { const e = new Error('denied'); e.name = 'NotAllowedError'; throw e; };
    true;
  `);
  await js(`document.getElementById('rec').click(); true`);
  await new Promise((r) => setTimeout(r, 200));
  const denied = await js(`document.getElementById('hint').textContent`);
  ok(/麦克风权限/.test(denied), '不给麦克风权限时说清楚了怎么办：' + denied);

  // 手机没连上电脑（网断了）
  await js(`
    navigator.mediaDevices.getUserMedia = async () => ({ getTracks: () => [{ stop() {} }] });
    true;
  `);
  await js(`document.getElementById('again').click(); true`);
  await js(`document.getElementById('rec').click(); true`);
  await new Promise((r) => setTimeout(r, 150));
  await js(`document.getElementById('rec').click(); true`);
  await new Promise((r) => setTimeout(r, 200));
  await js(`
    window.XMLHttpRequest = class {
      constructor() { this.upload = {}; }
      open() {} setRequestHeader() {}
      send() { setTimeout(() => this.onerror && this.onerror(), 10); }
    };
    document.getElementById('upload').click();
    true;
  `);
  await new Promise((r) => setTimeout(r, 300));
  const offline = await js(`document.getElementById('hint').textContent`);
  ok(/连不上电脑|同一个 Wi-Fi/.test(offline), '传不上去时说清楚要检查什么：' + offline);

  /* ---- 我的录音：列表、播放、删除 ----
     这台测试服务器挂了一个假库，条目是手写的。
     要验的是页面那边：页签切得动、列表画得出来、点播放真的去请求音频地址、
     删除会先问一句「文字留不留」。真库的存取在 test-phone.js 里测过了。 */
  console.log('\n我的录音');
  {
    const row = {
      id: '0123456789abcdef',
      ext: 'webm',
      mime: 'audio/webm',
      name: '周一例会',
      at: Date.now() - 3600000,
      dur: 187,
      size: 2.4 * 1024 * 1024,
      src: 'phone',
      audio: true,
      hasText: true,
    };
    const rowNoAudio = { ...row, id: 'fedcba9876543210', name: '删过录音的那条', audio: false, hasText: false, dur: 0 };

    let deleted = null;
    const lib = {
      list: () => [row, rowNoAudio],
      open: () => null,       // 播放器只拿到 404 就行，这里不真放
      remove: (id, keepText) => { deleted = { id, keepText }; return { ok: true }; },
    };
    const srv2 = new PhoneUploadServer({ userData: tmpUserData, port: 47996, library: lib, onAudio: () => ({ ok: true }) });
    const info2 = await srv2.start();
    await w.loadURL(info2.url);

    await js(`document.getElementById('introOk') && document.getElementById('introOk').click(); true`);
    await js(`document.getElementById('tabLib').click(); true`);
    await new Promise((r) => setTimeout(r, 300));

    ok(await js(`!document.getElementById('libPane').hidden`), '切到「我的录音」页签');
    ok(await js(`document.getElementById('recPane').hidden`), '录音页收起来了');
    ok(await js(`document.querySelectorAll('#libList .rec').length === 2`), '两条都画出来了');
    ok(await js(`document.querySelector('#libList .recName').textContent === '周一例会'`), '名字对');
    ok(/3:07/.test(await js(`document.querySelector('#libList .recTime').lastChild.textContent`)), '时长写成 3:07');
    ok(await js(`document.querySelectorAll('#libList .recTag.text').length === 1`), '有文字的那条挂「已转文字」');
    ok(await js(`document.querySelectorAll('#libList .recPlay')[1].disabled === true`), '录音删了的那条播不了');

    // 播放：点一下应该真的建一个 <audio>，地址是带令牌的 /audio/<id>
    await js(`
      window.__audios = [];
      const RealAudio = window.Audio;
      window.Audio = function (src) {
        const a = new RealAudio(src);
        a.play = () => Promise.reject(new Error('测试里不放'));
        window.__audios.push(a);
        return a;
      };
      document.querySelectorAll('#libList .recPlay')[0].click();
      true;
    `);
    await new Promise((r) => setTimeout(r, 300));
    const audioSrc = await js(`(window.__audios[0] && window.__audios[0].src) || ''`);
    ok(audioSrc.includes('/audio/0123456789abcdef') && audioSrc.includes('t=' + srv2.token),
      '播放请求打到带令牌的地址：' + audioSrc.replace(srv2.token, '<令牌>'));

    // 删除：先问一句，默认「只删录音、留文字」
    await js(`document.querySelectorAll('#libList .recDel')[0].click(); true`);
    await new Promise((r) => setTimeout(r, 150));
    ok(await js(`document.getElementById('delModal').classList.contains('show')`), '删除前先弹确认');
    ok(/文字/.test(await js(`document.getElementById('delDesc').textContent`)), '说明里提到了文字');
    ok(await js(`document.querySelector('input[name=delMode]:checked').value === '1'`), '默认「只删录音文件」');

    await js(`document.getElementById('delOk').click(); true`);
    await new Promise((r) => setTimeout(r, 400));
    ok(deleted && deleted.id === '0123456789abcdef' && deleted.keepText === true,
      '删的时候把「留文字」告诉了电脑：' + JSON.stringify(deleted));
    ok(await js(`!document.getElementById('delModal').classList.contains('show')`), '删完把确认框收起来');

    // 选「一起删」时按钮变红，告诉用户这一下更狠
    await js(`
      document.querySelectorAll('#libList .recDel')[0].click();
      const r = document.querySelector('input[name=delMode][value="0"]');
      r.checked = true;
      r.dispatchEvent(new Event('change', { bubbles: true }));
      true;
    `);
    await new Promise((r) => setTimeout(r, 150));
    ok(await js(`document.getElementById('delOk').classList.contains('danger')`), '选「一起删」时按钮变成警示色');
    await js(`document.getElementById('delCancel').click(); true`);

    srv2.stop();
  }

  srv.stop();
  try { fs.rmSync(tmpUserData, { recursive: true, force: true }); } catch {}
  console.log(`\n通过 ${pass}，失败 ${fail}`);
  app.exit(fail ? 1 : 0);
}).catch((e) => { console.log('崩了：', e); app.exit(1); });
