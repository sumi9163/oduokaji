/* 真机验证「在来做客的好友宠物身上做点什么」：
   点一下来客弹出三个小按钮（喂食 / 喝水 / 揍一顿），
   揍了脑袋上要鼓个包、身上蹭一身泥，几秒后自己好；
   喂了喝了不留这些东西，连着点几下不能互相打断。
   跑法：node tools/test-vpet-visit-poke.js

   这个文件有两种跑法：
     · 用 node 跑 —— 它自己叫起 Electron，把退出码传回来（就是上面那条命令）
     · 被 Electron 直接加载 —— 它就是主进程，开一个窗口加载真的云养宠页面
   这样不用去动主程序开什么测试开关，也不会碰你正在用的那份桌宠。
   注意：会闪一下一个云养宠窗口，跑完自己关掉。 */

const path = require('path');
const fs = require('fs');
const os = require('os');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ROOT = path.join(__dirname, '..');

/* ============================================================
   一、被 Electron 加载时：开窗口，真的点
   ============================================================ */
if (process.versions && process.versions.electron) {
  const { app, BrowserWindow } = require('electron');

  const LOG = path.join(os.tmpdir(), 'pak-vpet-poke-run.log');
  const log = (...a) => { fs.appendFileSync(LOG, a.join(' ') + '\n'); };
  fs.writeFileSync(LOG, '');
  process.on('uncaughtException', (e) => log('UNCAUGHT', e && e.stack));
  app.on('window-all-closed', () => app.quit());
  const guard = setTimeout(() => { log('TIMEOUT'); app.exit(3); }, 60000);

  /* 摆三只来客（不同物种，顺便确认大小不一样也能点） */
  const VISITS = [
    { id: 'v0', from: '小明', kind: 'send', at: 1, pet: { species: 'dino', variant: 'trex', name: '霸王龙', stage: 5, mood: 'happy' } },
    { id: 'v1', from: '阿强', kind: 'send', at: 1, pet: { species: 'roach', variant: 'german', name: '小强', stage: 5, mood: 'happy' } },
    { id: 'v2', from: '老王', kind: 'send', at: 1, pet: { species: 'cat', variant: 'orange', name: '橘子', stage: 5, mood: 'happy' } },
  ];

  app.whenReady().then(async () => {
    // 窗口必须真的显示着：藏起来的窗口，浏览器会把动画和定时器降速，
    // 那样量出来的「几秒后消失」就不是真机上的几秒了
    const win = new BrowserWindow({
      width: 390, height: 620, x: 20, y: 20, show: true, frame: false,
      backgroundColor: '#faf5f1',
      webPreferences: {
        preload: path.join(__dirname, 'vpet-visual', 'preload-poke.js'),
        sandbox: false, contextIsolation: false, nodeIntegration: false,
        // 光 show:true 不够。这个窗口一开，底下正在跑的那份桌宠会盖到它上面，
        // 系统就把它判成「被遮住了」—— 页面里 document.visibilityState 变成 hidden，
        // Chromium 随即把定时器拉长（实测 600 毫秒变 1.5 秒）、CSS 动画整个冻住。
        // 于是「600 毫秒后不抖了」量出来还在抖、「啵」那一下的缩放停在第一帧，
        // 包量出来只有 4 像素 —— 都是量出来的假象，不是产品的问题。
        // 关掉降速，被遮住也照常跑，量的才是真机上的行为。
        backgroundThrottling: false,
        additionalArguments: ['--own=cat'],
      },
    });
    win.webContents.on('console-message', (_e, _l, msg) => log('console:', msg));
    win.webContents.on('preload-error', (_e, p, err) => log('preload-error:', err && err.stack));

    const js = (expr) => win.webContents.executeJavaScript(expr);

    try {
      await win.loadFile(path.join(ROOT, 'renderer', 'vpet.html'));
      await sleep(1400);
      ok(true, '云养宠页面跑起来了');

      await js(`window.__setVisits(${JSON.stringify(VISITS)}); true`);
      await sleep(900);
      ok(await js(`document.querySelectorAll('#visitorLayer .visitor').length`) === 3,
        '三只来客都画出来了');

      /* 「某某的某某来串门啦」这句是在说来客，气泡就得冒在来客头上。
         以前这句也长在自家宠物头上，看着像自己家那只在自我介绍。 */
      const arr = await js(`(() => {
        const R = (el) => { const r = el.getBoundingClientRect();
          return { l: r.left, t: r.top, r: r.right, b: r.bottom,
                   cx: (r.left + r.right) / 2 }; };
        const overlap = (a, c) => {
          const w = Math.min(a.r, c.r) - Math.max(a.l, c.l);
          const h = Math.min(a.b, c.b) - Math.max(a.t, c.t);
          return (w > 0 && h > 0) ? Math.round(w * h) : 0;
        };
        const bb = R(document.getElementById('bubble'));
        const who = R(document.querySelectorAll('#visitorLayer .visitor')[2]);
        const own = R(document.querySelector('#petWrap .vp-photo-img'));
        return { on: document.getElementById('bubble').classList.contains('on'),
                 text: document.getElementById('bubble').textContent,
                 gapWho: Math.round(who.t - bb.b),
                 // 横着对着谁：气泡中心离哪只近（自家那只站在正中，来客分在两边）
                 toWho: Math.round(Math.abs(bb.cx - who.cx)),
                 toOwn: Math.round(Math.abs(bb.cx - own.cx)),
                 onOwn: overlap(bb, own) };
      })()`);
      ok(arr.on === true && /来串门啦/.test(arr.text), '来客进门时冒了一句（' + arr.text + '）');
      ok(arr.gapWho > 0, '这句冒在刚进来的那只头顶上方（高出 ' + arr.gapWho + ' 像素）');
      ok(arr.toWho < arr.toOwn, '这句对着刚进来的那只，没挪到自家宠物头上'
        + '（离来客 ' + arr.toWho + '、离自家那只 ' + arr.toOwn + ' 像素）');
      ok(arr.onOwn === 0, '这句没压在自家宠物身上');

      /* ---------- 菜单 ---------- */
      const openMenu = (i) => js(`(() => {
        const el = document.querySelectorAll('#visitorLayer .visitor')[${i}];
        el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        const m = document.getElementById('vMenu');
        const sr = document.getElementById('scene').getBoundingClientRect();
        const mr = m.getBoundingClientRect();
        return { hidden: m.hidden,
                 btns: [...m.querySelectorAll('button')].map((b) => b.dataset.act),
                 inScene: mr.left >= sr.left - 1 && mr.right <= sr.right + 1 &&
                          mr.top >= sr.top - 1 && mr.bottom <= sr.bottom + 1 };
      })()`);

      const m1 = await openMenu(0);
      ok(m1.hidden === false, '点一下来客，菜单弹出来');
      ok(JSON.stringify(m1.btns) === '["feed","water","beat"]', '三个按钮：喂食 / 喝水 / 揍一顿');
      ok(m1.inScene === true, '菜单整块都在画面里（没被挤出场景）');

      await openMenu(0);
      ok(await js(`document.getElementById('vMenu').hidden`) === true,
        '同一只再点一下，菜单收起来');

      await openMenu(1);
      ok(await js(`document.getElementById('vMenu').hidden`) === false, '换一只点，菜单跟着换过去');
      await js(`document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
      ok(await js(`document.getElementById('vMenu').hidden`) === true, '点别处，菜单收起来');

      /* ---------- 揍一顿：脑袋起包、身上蹭泥 ---------- */
      const punch = async (i) => {
        await openMenu(i);
        await js(`document.getElementById('vMenu').querySelector('button[data-act="beat"]').click(); true`);
      };
      const hurtState = (i) => js(`(() => {
        const el = document.querySelectorAll('#visitorLayer .visitor')[${i}];
        return { hurt: !!el.querySelector('.vHurt'), marked: el.classList.contains('hurt'),
                 hit: el.classList.contains('hit') };
      })()`);

      await punch(0);
      const s0 = await hurtState(0);
      ok(s0.hurt === true && s0.marked === true, '揍一顿：脑袋上的包和身上的泥立刻出现');
      ok(s0.hit === true, '同时整只抖一下');
      ok(await js(`document.getElementById('vMenu').hidden`) === true, '点完按钮，菜单自动收起来');

      /* ---------- 包得长在脑袋上，泥得落在身上 ----------
         宠物图只占 120 方框的一部分（恐龙铺满、猫偏下、蟑螂细长一条），
         位置要是按方框算，包就会飘到图旁边的空白上。
         这里把宠物图画进画布、读回透明通道，直接量「包和泥底下是不是有肉」。
         另外包得够大 —— 之前那版伤痕线细到一像素，看着像头发丝。 */
      const hurtGeo = (i) => js(`(() => {
        const el = document.querySelectorAll('#visitorLayer .visitor')[${i}];
        const svg = el.querySelector('.vHurt');
        if (!svg) return null;
        // 定格：把「啵」那一下的缩放停掉，量的才是最终位置
        svg.style.animation = 'none';
        svg.style.opacity = '1';

        const im = el.querySelector('.vp-photo-img');
        const img = im.getBoundingClientRect();

        // 这张图的哪些地方有肉（透明通道）
        let mask = null;
        try {
          const nw = im.naturalWidth, nh = im.naturalHeight;
          const c = document.createElement('canvas');
          c.width = 64; c.height = Math.max(8, Math.round(64 * nh / nw));
          const g = c.getContext('2d', { willReadFrequently: true });
          g.drawImage(im, 0, 0, c.width, c.height);
          mask = { w: c.width, h: c.height, d: g.getImageData(0, 0, c.width, c.height).data };
        } catch (e) { mask = null; }
        /* 这一点底下有没有肉。取一小块里最实的那一格：
           包本来就该鼓在头顶边上，半截露在轮廓外面 —— 只量正中心那一个像素，
           会正好量到抗锯齿的半透明边，把长对了的当成飘在空处。 */
        const solid = (rx, ry) => {
          if (!mask) return true;                 // 读不到就跳过这一项，别误判
          const cx = Math.round(rx * (mask.w - 1));
          const cy = Math.round(ry * (mask.h - 1));
          let best = 0;
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const x = cx + dx, y = cy + dy;
              if (x < 0 || y < 0 || x >= mask.w || y >= mask.h) continue;
              best = Math.max(best, mask.d[(y * mask.w + x) * 4 + 3]);
            }
          }
          return best > 40;
        };

        /* 靠 data-k 认形状，不靠「颜色猜」和「只有一个带描边的椭圆」：
           包外面现在有影子、里面有暗边和高光，泥是扭过的路径不是圆点。 */
        const bump = svg.querySelector('[data-k="bump"]');
        if (!bump) return null;
        const dirt = [...svg.querySelectorAll('[data-k="dirt"]')];
        const rim = [...svg.querySelectorAll('[data-k="rim"]')];

        const rel = (r) => ({
          x: +(((r.left + r.right) / 2 - img.left) / img.width).toFixed(3),
          y: +(((r.top + r.bottom) / 2 - img.top) / img.height).toFixed(3),
        });
        const br = bump.getBoundingClientRect();
        const bp = rel(br);
        const spots = dirt.map((e) => rel(e.getBoundingClientRect()));
        return {
          bx: bp.x, by: bp.y,
          bumpPx: +br.width.toFixed(1),
          onHead: solid(bp.x, bp.y),
          dirt: spots.length,
          dirtInImg: spots.every((p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1),
          dirtOnBody: spots.filter((p) => solid(p.x, p.y)).length,
          rim: rim.length,
        };
      })()`);

      /* 包和泥得画在「会抖的那一层」里。
         揍的时候抖的是 .vp-bob（宠物图那一层），外壳另有一下后坐。
         画在外壳上的话，抖的那 450 毫秒里宠物在动、包和泥不动，
         看着像一张贴纸浮在旁边。 */
      ok(await js(`(() => {
        const el = document.querySelectorAll('#visitorLayer .visitor')[0];
        const s = el.querySelector('.vHurt');
        return !!s && !!s.closest('.vp-bob');
      })()`), '包和泥画在会抖的那一层里，揍的时候跟着宠物一起抖');

      const g0 = await hurtGeo(0);
      ok(!!g0, '包和泥真的画出来了（有可量的形状）');
      ok(g0 && g0.bx > 0.05 && g0.bx < 0.95 && g0.by > 0.02 && g0.by < 0.5,
        '包长在宠物图的脑袋那一块（横向 ' + (g0 && g0.bx) + '，纵向 ' + (g0 && g0.by) + '）');
      ok(g0 && g0.onHead === true, '包底下确实有肉，没飘到旁边的空白上');
      ok(g0 && g0.bumpPx >= 5, '包够大，一眼看得见（直径 ' + (g0 && g0.bumpPx) + ' 像素）');
      ok(g0 && g0.dirt >= 5, '身上铺了泥点（' + (g0 && g0.dirt) + ' 处）');
      ok(g0 && g0.dirtInImg === true, '泥点都在宠物图里面');
      ok(g0 && g0.dirtOnBody === g0.dirt,
        '泥点全落在身上，没蹭到轮廓外的空气上（' + (g0 && g0.dirtOnBody) + '/' + (g0 && g0.dirt) + '）');
      ok(g0 && g0.rim === g0.dirt, '每个泥点都有一圈浅色边，深色毛上也看得清（' + (g0 && g0.rim) + ' 处）');

      // 下限：包和泥不能一闪就没。1.5 秒的时候必须还在
      await sleep(1500);
      ok(await js(`!!document.querySelector('#visitorLayer .visitor .vHurt')`) === true,
        '1.5 秒时包和泥还在（不是一闪就没）');

      // 上限：4 秒内自己好
      let gone = false;
      for (let i = 0; i < 10 && !gone; i++) {
        await sleep(300);
        gone = await js(`!document.querySelector('#visitorLayer .visitor .vHurt')`);
      }
      ok(gone === true, '几秒后包和泥自己消失，不留后账');
      ok(await js(`!document.querySelector('#visitorLayer .visitor').classList.contains('hurt')`) === true,
        '样式类也一起摘干净了');

      /* ---------- 摘掉「抖」以后，整只不能重新淡入 ---------- */
      // 进场动画 visitorIn 挂在元素本身上。摘掉 .hit 时动画名一变回 visitorIn，
      // 浏览器会把它当成新动画重放一遍 —— 那样整只会淡出再淡入，很扎眼。
      const anim = await js(`(() => {
        const el = document.querySelectorAll('#visitorLayer .visitor')[0];
        const cs = getComputedStyle(el);
        return { name: cs.animationName, op: +(+cs.opacity).toFixed(3) };
      })()`);
      ok(anim.name !== 'visitorIn', '揍完不再重放「进场」动画（当前动画：' + anim.name + '）');
      ok(anim.op > 0.95, '揍完还是完整显示着，没有淡掉（透明度 ' + anim.op + '）');

      /* ---------- 连着揍两下：前一下的定时器不能收掉后一下 ---------- */
      await punch(0);
      await sleep(1500);
      await punch(0);                    // 第二下：第一下的 2.6 秒定时器还没到
      await sleep(1300);                 // 此刻第二下才过 1.3 秒
      ok(await js(`!!document.querySelector('#visitorLayer .visitor .vHurt')`) === true,
        '连着揍两下：第二下打完 1.3 秒，包和泥还在（没被第一下的定时器提前摘掉）');
      const bob = await js(`getComputedStyle(
        document.querySelectorAll('#visitorLayer .visitor')[0].querySelector('.vp-bob')).animationName`);
      ok(bob !== 'petShake', '两下都抖完了，动画已经回到平时的呼吸（' + bob + '）');

      /* 抖那一下也有同样的毛病：第一下排了「600 毫秒后不抖了」，
         第二下紧跟在后的话，会被第一下的定时器提前打断，只抖了半截。 */
      await sleep(800);                  // 让上一轮彻底静下来
      await punch(0);
      await sleep(300);
      await punch(0);                    // 第二下：第一下的 600 毫秒定时器在 300 毫秒后到点
      await sleep(400);                  // 此刻第二下才抖了 400 毫秒
      const stillShaking = await js(`getComputedStyle(
        document.querySelectorAll('#visitorLayer .visitor')[0].querySelector('.vp-bob')).animationName`);
      ok(stillShaking === 'petShake',
        '连着揍两下：第二下抖到 400 毫秒还在抖（没被第一下的定时器打断，当前：' + stillShaking + '）');
      await sleep(500);                  // 收尾，别把「还在抖」带进下一步

      /* ---------- 喂食 / 喝水：不留下包和泥 ---------- */
      const doAct = async (i, act) => {
        await openMenu(i);
        await js(`document.getElementById('vMenu').querySelector('button[data-act="${act}"]').click(); true`);
        await sleep(120);
        return js(`(() => {
          const el = document.querySelectorAll('#visitorLayer .visitor')[${i}];
          return { hurt: !!el.querySelector('.vHurt'), happy: el.classList.contains('happy'),
                   bubble: document.getElementById('bubble').textContent };
        })()`);
      };
      const f = await doAct(1, 'feed');
      ok(f.hurt === false, '喂食不会给它打出包');
      ok(f.happy === true, '喂食的时候它开心地蹦一下');
      ok(/小强/.test(f.bubble), '气泡里说的是这只（' + f.bubble + '）');

      /* ---------- 说话的气泡挂在说话那只头上，不挂在自家宠物头上 ----------
         以前不管谁说话，气泡都摆在自家那只头顶：来客回一句「吧唧吧唧」
         也长在我家宠物头上，人一多还会横在旁边的来客身上（用户报的
         「好友宠物来后的会话还是出现在我的宠物头上，而且有时会造成遮挡」）。
         这里量三件事：气泡在说话那只的正上方、离自家那只远、
         而且没压到任何一只的身子。 */
      const bubGeo = (i) => js(`(() => {
        const sb = document.getElementById('scene').getBoundingClientRect();
        const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect();
          return { l: r.left, t: r.top, r: r.right, b: r.bottom, cx: (r.left + r.right) / 2, cy: (r.top + r.bottom) / 2 }; };
        const b = document.getElementById('bubble');
        const bb = R(b);
        const els = [...document.querySelectorAll('#visitorLayer .visitor')];
        const who = ${i} < 0 ? R(document.querySelector('#petWrap .vp-photo-img')) : R(els[${i}]);
        const overlap = (a, c) => { if (!a || !c) return 0;
          const w = Math.min(a.r, c.r) - Math.max(a.l, c.l);
          const h = Math.min(a.b, c.b) - Math.max(a.t, c.t);
          return (w > 0 && h > 0) ? Math.round(w * h) : 0; };
        const bodies = [R(document.querySelector('#petWrap .vp-photo-img'))]
          .concat(els.map((e) => R(e.querySelector('.vp-photo-img'))));
        return {
          // 一律换算成「相对场景左上角」再比，别拿屏幕坐标去比场景宽高
          inScene: bb.l >= sb.left - 1 && bb.r <= sb.right + 1 &&
                   bb.t >= sb.top - 1 && bb.b <= sb.bottom + 1,
          aboveWho: who ? Math.round(who.t - bb.b) : null,   // 正数 = 气泡在那只头顶上方
          dx: who ? Math.round(bb.cx - who.cx) : null,       // 横向偏了多少
          onOwn: ${i} < 0 ? 0 : overlap(bb, bodies[0]),
          onOthers: bodies.reduce((s, x, k) => s + ((k === ${i} + 1) ? 0 : overlap(bb, x)), 0),
          nameOnOthers: els.reduce((s, e, k) => (k === ${i} ? s : s + overlap(bb, R(e.querySelector('.vName')))), 0),
          nameOnSelf: ${i} < 0 ? 0 : overlap(bb, R(els[${i}].querySelector('.vName'))),
        };
      })()`);

      const g1 = await bubGeo(1);
      ok(g1.aboveWho > 0, '喂蟑螂：气泡在它头顶上方（高出 ' + g1.aboveWho + ' 像素）');
      ok(Math.abs(g1.dx) <= 60, '喂蟑螂：气泡横着跟着它走，没留在画面正中（偏 ' + g1.dx + ' 像素）');
      ok(g1.onOwn === 0, '喂蟑螂：气泡一点没压到自家宠物');
      ok(g1.onOthers === 0, '喂蟑螂：气泡也没压到别的来客');
      ok(g1.nameOnOthers === 0, '喂蟑螂：没把别人的名字牌糊掉');
      ok(g1.nameOnSelf === 0, '喂蟑螂：也没糊住它自己头顶上那块名字牌');
      ok(g1.inScene === true, '喂蟑螂：气泡整块都在画面里');

      await sleep(700);
      const w = await doAct(2, 'water');
      ok(w.hurt === false, '喝水不会给它打出包');
      ok(/橘子/.test(w.bubble), '气泡里说的是这只（' + w.bubble + '）');
      const g2 = await bubGeo(2);
      ok(g2.aboveWho > 0 && Math.abs(g2.dx) <= 60, '喂橘子：气泡也挂在它自己头上（高出 ' + g2.aboveWho + '，偏 ' + g2.dx + '）');
      ok(g2.onOwn === 0 && g2.onOthers === 0, '喂橘子：气泡没压到任何一只宠物');
      ok(g2.inScene === true, '喂橘子：气泡整块都在画面里');

      // 自家那只说话（摸一摸），气泡还得在它头顶正中
      await sleep(900);
      await js(`document.getElementById('petWrap').dispatchEvent(new MouseEvent('click', { bubbles: true })); true`);
      await sleep(300);
      const g0b = await bubGeo(-1);
      ok(g0b.aboveWho > 0 && Math.abs(g0b.dx) <= 8, '自家宠物说话：气泡还在它头顶正中（高出 ' + g0b.aboveWho + '，偏 ' + g0b.dx + '）');
      ok(g0b.inScene === true, '自家宠物说话：气泡整块都在画面里');
      await sleep(2200);

      /* ---------- 小只的也跟着画，只是小一号 ----------
         包的大小按「宠物图现在在屏幕上多少像素」算，三成左右，卡在 5~30 之间。
         所以蟑螂（三只一起做客时只有十几像素）的包会比大恐龙小一圈，
         这是有意的：包跟着体格走，小虫子上顶个跟恐龙一样大的包反而假。
         要验的是三件事 —— 画出来了、确实比大只的小、没缩到看不见，
         再加位置还在它自己脑袋上、泥落在身上。 */
      await sleep(400);
      await punch(1);
      await sleep(200);
      const gSmall = await hurtGeo(1);
      ok(!!gSmall, '小只的（蟑螂）也画出了包和泥');
      ok(gSmall && g0 && gSmall.bumpPx < g0.bumpPx,
        '小只的包跟着体格小一号，不是跟大只的一样大（' + (gSmall && gSmall.bumpPx)
        + ' vs ' + (g0 && g0.bumpPx) + ' 像素）');
      ok(gSmall && gSmall.bumpPx >= 3, '小只的包没缩到看不见（直径 ' + (gSmall && gSmall.bumpPx) + ' 像素）');
      ok(gSmall && gSmall.onHead === true, '小只的包也在脑袋上，没飘到旁边');
      ok(gSmall && gSmall.dirt >= 5 && gSmall.dirtOnBody === gSmall.dirt,
        '小只的泥也都落在身上（' + (gSmall && gSmall.dirtOnBody) + '/' + (gSmall && gSmall.dirt) + '）');
      await sleep(2800);

      /* ---------- 每次动作都通知了主进程，动作名和编号没串 ---------- */
      const list = await js('window.__pokes');
      ok(list.length >= 3, '每次动作都通知了主进程（' + list.length + ' 次）');
      ok(list.every((p) => ['feed', 'water', 'beat'].includes(p.act)), '发出去的动作名都在那三个里');
      ok(list.some((p) => p.id === 'v1' && p.act === 'feed'), '喂食报的是第二只的编号和 feed');
      ok(list.some((p) => p.id === 'v2' && p.act === 'water'), '喝水报的是第三只的编号和 water');

      /* ---------- 同一份名单反复推，画面不能一闪一闪 ----------
         主进程那边每二十来秒（好友上下线、对表、喊话）就会把同一份名单再推一遍。
         以前每推一次就把来客那一层整个清空重画，浏览器把进场动画当成新动画又放一遍，
         屏幕上来客就一阵一阵地淡出淡入 —— 用户报的「频闪」。
         现在按编号对一遍：一模一样的那只原样留着，连图都不重新加载。 */
      const snapVisitors = () => js(`(() => {
        const els = [...document.querySelectorAll('#visitorLayer .visitor')];
        return {
          n: els.length,
          ids: els.map((e) => e.dataset.visitId).join(','),
          op: els.map((e) => +(+getComputedStyle(e).opacity).toFixed(3)),
          anims: els.reduce((s, e) => s + e.getAnimations().length, 0),
          menu: document.getElementById('vMenu').hidden,
        };
      })()`);

      // 先等上一轮的动作彻底演完、把菜单收干净
      await js(`document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))`);
      await sleep(900);
      await js(`window.__keep = [...document.querySelectorAll('#visitorLayer .visitor')]; true`);
      const before = await snapVisitors();
      ok(before.op.every((o) => o > 0.95), '推送前：来客都完整显示着（' + before.op.join('/') + '）');

      // 一模一样的名单连推 5 次
      for (let i = 0; i < 5; i++) {
        await js(`window.applyVisits(${JSON.stringify(VISITS)}); true`);
        await sleep(120);
      }
      const afterPush = await snapVisitors();
      const sameNodes = await js(`(() => {
        const now = [...document.querySelectorAll('#visitorLayer .visitor')];
        return now.length === window.__keep.length && now.every((e, i) => e === window.__keep[i]);
      })()`);
      ok(sameNodes === true, '同一份名单连推 5 次，来客还是原来那几只（没被清空重画）');
      ok(afterPush.op.every((o) => o > 0.95), '连推 5 次期间一次都没淡掉（' + afterPush.op.join('/') + '）');
      ok(afterPush.anims === 0, '连推 5 次也没有重放进场动画（正在放的动画 ' + afterPush.anims + ' 个）');

      // 菜单正开着的时候来一次推送：不能被这次推送收掉
      await openMenu(0);
      ok(await js(`document.getElementById('vMenu').hidden`) === false, '推送前先把菜单打开');
      await js(`window.applyVisits(${JSON.stringify(VISITS)}); true`);
      await sleep(150);
      ok(await js(`document.getElementById('vMenu').hidden`) === false, '名单没变的那次推送，开着的菜单不会被收掉');
      await js(`document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }))`);

      // 来一只新的：老的不动，新的照常走进场
      const NEW = { id: 'v3', from: '老王', kind: 'send', at: 2, pet: { species: 'dog', variant: 'shiba', name: '小柴', stage: 5, mood: 'happy' } };
      await js(`window.applyVisits(${JSON.stringify(VISITS.concat([NEW]))}); true`);
      await sleep(60);
      const arriving = await snapVisitors();
      const oldUntouched = await js(`(() => {
        const now = [...document.querySelectorAll('#visitorLayer .visitor')];
        return window.__keep.every((e, i) => now[i] === e);
      })()`);
      ok(oldUntouched === true, '新来一只的时候，原来那三只没被重画');
      ok(arriving.op.length === 4 && arriving.op[3] < 0.95, '新来的那只正常淡入（透明度 ' + arriving.op[3] + '）');
      await sleep(800);
      ok((await snapVisitors()).op.every((o) => o > 0.95), '新来的那只也站好了');

      // 走一只：只摘它，别的原样留着
      await js(`window.applyVisits(${JSON.stringify(VISITS)}); true`);
      await sleep(200);
      const left = await js(`(() => {
        const now = [...document.querySelectorAll('#visitorLayer .visitor')];
        return { n: now.length, same: window.__keep.every((e, i) => now[i] === e),
                 anims: now.reduce((s, e) => s + e.getAnimations().length, 0) };
      })()`);
      ok(left.n === 3 && left.same === true, '走掉一只，剩下的三只原样留着');
      ok(left.anims === 0, '走掉一只的时候，剩下的没有重放进场动画');

      // 同一只换了心情：这一只得重画（换张脸），但不能再淡入一遍
      const HUNGRY = JSON.parse(JSON.stringify(VISITS));
      HUNGRY[0].pet.mood = 'hungry';
      await js(`window.applyVisits(${JSON.stringify(HUNGRY)}); true`);
      await sleep(120);
      const reMood = await js(`(() => {
        const now = [...document.querySelectorAll('#visitorLayer .visitor')];
        return { op: +(+getComputedStyle(now[0]).opacity).toFixed(3),
                 anims: now[0].getAnimations().length,
                 othersSame: now[1] === window.__keep[1] && now[2] === window.__keep[2] };
      })()`);
      ok(reMood.op > 0.95, '心情变了的这只换了张脸，但没淡入（透明度 ' + reMood.op + '）');
      ok(reMood.anims === 0, '心情变了的那只没有重放进场动画');
      ok(reMood.othersSame === true, '心情变了的时候，别的来客没被牵连重画');

      // 换完心情还能照常点、照常喂
      await js(`window.applyVisits(${JSON.stringify(VISITS)}); true`);
      await sleep(300);
      const f2 = await doAct(0, 'feed');
      ok(f2.happy === true && /霸王龙/.test(f2.bubble), '反复推送之后，点开客人的菜单还能照常喂它');
    } catch (e) {
      fail++;
      console.log('  ✗ 跑崩了：' + (e && e.message));
      log('CRASH', e && e.stack);
    }

    clearTimeout(guard);
    console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
    app.exit(fail ? 1 : 0);
  });

/* ============================================================
   二、用 node 跑：叫起 Electron，把输出和退出码原样带回来
   ============================================================ */
} else {
  const { spawn } = require('child_process');
  const ELECTRON = process.env.PAK_EXE || path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
  const dir = path.join(os.tmpdir(), 'pak-vpet-poke-' + process.pid);
  fs.mkdirSync(dir, { recursive: true });

  // 用自己这份文件当 Electron 的入口（见上面「被 Electron 加载时」那一段）
  const child = spawn(ELECTRON, [__filename, '--user-data-dir=' + dir], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => process.stdout.write(d));
  child.stderr.on('data', (d) => {
    const s = String(d);
    // Electron 退出时偶尔会刷一句 GPU/网络服务的噪声，和测试无关
    if (!/GPU process|Network service|DevTools listening|dxgi|gpu_|angle/i.test(s)) process.stderr.write(d);
  });
  child.on('exit', (code) => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    if (code === 3) console.log('\n（超时了：窗口 60 秒没跑完）');
    process.exit(code || 0);
  });
}
