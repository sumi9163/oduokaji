const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(__dirname, 'shots');
fs.mkdirSync(OUT, { recursive: true });
const LOG = path.join(OUT, 'run.log');
fs.writeFileSync(LOG, '');
const log = (...a) => fs.appendFileSync(LOG, a.join(' ') + '\n');

process.on('uncaughtException', (e) => { log('UNCAUGHT', e && e.stack); });
app.on('window-all-closed', () => app.quit());
setTimeout(() => { log('TIMEOUT'); app.exit(2); }, 90000);

const VISIT_SETS = {
  '0-none': [],      // 没人来：自家那只应该是原样，不受串门那套影响
  '1-dino': [['dino', 'trex', '霸王龙', '小明']],
  '2-dino-roach': [['dino', 'trex', '霸王龙', '小明'], ['roach', 'german', '小强', '阿强']],
  '3-mixed': [['cat', 'orange', '橘子', '小明'], ['dino', 'trike', '三角龙', '阿强'], ['roach', 'german', '小强', '老王']],
  '5-mixed': [
    ['cat', 'orange', '橘子', '小明'], ['dino', 'trike', '三角龙', '阿强'],
    ['roach', 'german', '小强', '老王'], ['eagle', 'bald', '白头鹰', '小张'],
    ['turtle', 'redear', '乌龟', '小李'],
  ],
  '6-mixed': [
    ['cat', 'orange', '橘子', '小明'], ['dino', 'trike', '三角龙', '阿强'],
    ['roach', 'german', '小强', '老王'], ['eagle', 'bald', '白头鹰', '小张'],
    ['turtle', 'redear', '乌龟', '小李'], ['dog', 'shiba', '柴犬', '小赵'],
  ],
  '20-mixed': Array.from({ length: 20 }, (_, i) => {
    const pool = [['cat', 'orange', '橘子'], ['dino', 'trex', '霸王龙'], ['roach', 'german', '小强'],
      ['eagle', 'bald', '白头鹰'], ['dog', 'shiba', '柴犬'], ['turtle', 'redear', '乌龟'],
      ['huangpi', 'feidudu', '肥嘟嘟'], ['fish', 'koi', '锦鲤']];
    const p = pool[i % pool.length];
    return [p[0], p[1], p[2] + (i + 1), '好友' + (i + 1)];
  }),
  '30-mixed': Array.from({ length: 30 }, (_, i) => {
    const pool = [['cat', 'orange', '橘子'], ['dino', 'trex', '霸王龙'], ['roach', 'german', '小强'],
      ['eagle', 'bald', '白头鹰'], ['dog', 'shiba', '柴犬'], ['turtle', 'redear', '乌龟'],
      ['huangpi', 'feidudu', '肥嘟嘟'], ['fish', 'koi', '锦鲤']];
    const p = pool[i % pool.length];
    return [p[0], p[1], p[2] + (i + 1), '好友' + (i + 1)];
  }),
  '60-mixed': Array.from({ length: 60 }, (_, i) => {
    const pool = [['cat', 'orange', '橘子'], ['dino', 'trex', '霸王龙'], ['roach', 'german', '小强'],
      ['eagle', 'bald', '白头鹰'], ['dog', 'shiba', '柴犬'], ['turtle', 'redear', '乌龟'],
      ['huangpi', 'feidudu', '肥嘟嘟'], ['fish', 'koi', '锦鲤']];
    const p = pool[i % pool.length];
    return [p[0], p[1], p[2] + (i + 1), '好友' + (i + 1)];
  }),
  '13-mixed': Array.from({ length: 13 }, (_, i) => {
    const pool = [['cat', 'orange', '橘子'], ['dino', 'trex', '霸王龙'], ['roach', 'german', '小强'],
      ['eagle', 'bald', '白头鹰'], ['dog', 'shiba', '柴犬'], ['turtle', 'redear', '乌龟'],
      ['huangpi', 'feidudu', '肥嘟嘟'], ['fish', 'koi', '锦鲤']];
    const p = pool[i % pool.length];
    return [p[0], p[1], p[2] + (i + 1), '好友' + (i + 1)];
  }),
};

function makeVisits(list) {
  return list.map(([species, variant, name, from], i) => ({
    id: 'v' + i, from, kind: 'send', at: Date.now(),
    pet: { species, variant, name, stage: 5, mood: 'happy' },
  }));
}

const OWN = process.env.OWN_SPECIES || 'cat';

app.whenReady().then(async () => {
  log('ready');
  const win = new BrowserWindow({
    width: +(process.env.WIN_W || 390), height: +(process.env.WIN_H || 620),
    x: 20, y: 20, show: true, frame: false,
    backgroundColor: '#faf5f1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      sandbox: false,
      contextIsolation: false,
      nodeIntegration: false,
      additionalArguments: ['--own=' + OWN],
    },
  });
  win.webContents.on('console-message', (_e, lvl, msg) => log('console:', msg));
  win.webContents.on('preload-error', (_e, p, err) => log('preload-error:', err && err.stack));
  await win.loadFile(path.join(ROOT, 'renderer', 'vpet.html'));
  log('loaded');
  await new Promise((r) => setTimeout(r, 1500));
  log('pet api?', await win.webContents.executeJavaScript('typeof window.pet + "/" + typeof window.applyVisits'));
  log('state on?', await win.webContents.executeJavaScript('JSON.stringify(window.state || null)'));

  const names = process.env.SETS ? process.env.SETS.split(',') : Object.keys(VISIT_SETS);
  for (const name of names) {
    const visits = makeVisits(VISIT_SETS[name]);
    await win.webContents.executeJavaScript(`window.__setVisits(${JSON.stringify(visits)}); true`);
    await new Promise((r) => setTimeout(r, 900));
    const info = await win.webContents.executeJavaScript(`(() => {
      const out = [];
      const sr = document.getElementById('scene').getBoundingClientRect();
      document.querySelectorAll('#visitorLayer .visitor').forEach(el => {
        const img = el.querySelector('.vp-photo-img').getBoundingClientRect();
        const nm = el.querySelector('.vName');
        const nr = nm && nm.offsetParent ? nm.getBoundingClientRect() : null;
        out.push({ sp: el.dataset.species, w: +img.width.toFixed(1), h: +img.height.toFixed(1),
                   foot: +(img.bottom - sr.top).toFixed(1), left: +(img.left - sr.left).toFixed(1),
                   right: +(img.right - sr.left).toFixed(1), top: +(img.top - sr.top).toFixed(1),
                   nameGap: nr ? +(img.top - nr.bottom).toFixed(1) : null,
                   elTop: +(el.getBoundingClientRect().top - sr.top).toFixed(1),
                   elH: +el.getBoundingClientRect().height.toFixed(1) });
      });
      const layerEl = document.getElementById('visitorLayer');
      const layerCS = getComputedStyle(layerEl);
      const layerBox = layerEl.getBoundingClientRect();
      const dbg = { layer: { w: +layerBox.width.toFixed(1), h: +layerBox.height.toFixed(1),
                             tf: layerCS.transform, zoom: layerCS.zoom, pos: layerCS.position },
                    own: { natW: ownNatW, capPx: ownCapPx, cxPct: ownCxPct },
                    img: (() => { const i = document.querySelector('#petWrap .vp-photo-img');
                      const b = i.parentElement.getBoundingClientRect();
                      const w = document.getElementById('petWrap');
                      const wr = w.getBoundingClientRect();
                      return { dataW: i.dataset.w, dataH: i.dataset.h, dataT: i.dataset.t,
                               boxH: b.height, boxTop: +(b.top - sr.top).toFixed(1),
                               styleW: i.style.width, styleH: i.style.height, styleTop: i.style.top,
                               wrapTop: +(wr.top - sr.top).toFixed(1),
                               wrapLeft: +(wr.left - sr.left).toFixed(1),
                               wrapH: +wr.height.toFixed(1),
                               wrapW: +wr.width.toFixed(1), wrapOffsetTop: w.offsetTop,
                               wrapClientH: w.clientHeight,
                               sceneTop: sr.top, sceneLeft: sr.left }; })() };
      const own = document.querySelector('#petWrap .vp-photo-img');
      const scene = sr;
      const o = own ? own.getBoundingClientRect() : null;
      // 重叠检查：两两比较图的实际矩形（相对场景）
      const rects = [];
      document.querySelectorAll('#visitorLayer .visitor .vp-photo-img').forEach((i) => {
        const r = i.getBoundingClientRect();
        rects.push({ sp: i.closest('.visitor').dataset.species, z: i.closest('.visitor').style.zIndex,
          l: +(r.left - sr.left).toFixed(0), t: +(r.top - sr.top).toFixed(0),
          r: +(r.right - sr.left).toFixed(0), b: +(r.bottom - sr.top).toFixed(0) });
      });
      if (o) rects.push({ sp: 'OWN', l: o.left - sr.left, t: o.top - sr.top, r: o.right - sr.left, b: o.bottom - sr.top });
      const overlaps = [];
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ox > 1 && oy > 1) overlaps.push(a.sp + '/' + b.sp + ' ' + ox.toFixed(0) + 'x' + oy.toFixed(0));
      }
      const outside = rects.filter((r) => r.l < -1 || r.r > sr.width + 1 || r.t < -1 || r.b > sr.height + 1)
        .map((r) => r.sp);
      // 名字牌不能跑出画面顶上（被切掉就白挂了）
      const namesOut = [];
      const nameRects = [];
      document.querySelectorAll('#visitorLayer .vName').forEach((n) => {
        if (!n.offsetParent) return;
        const r = n.getBoundingClientRect();
        if (r.top - sr.top < -1) namesOut.push((n.closest('.visitor').dataset.species) + ':' + (r.top - sr.top).toFixed(0));
        nameRects.push({ sp: n.closest('.visitor').dataset.species,
          l: r.left - sr.left, t: r.top - sr.top, r: r.right - sr.left, b: r.bottom - sr.top });
      });
      // 挂出来的牌子之间不能互相压住（压住就看不清字了）
      const nameOverlaps = [];
      for (let i = 0; i < nameRects.length; i++) for (let j = i + 1; j < nameRects.length; j++) {
        const a = nameRects[i], b = nameRects[j];
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ox > 0 && oy > 0) nameOverlaps.push(a.sp + '/' + b.sp + ' ' + ox.toFixed(0) + 'x' + oy.toFixed(0));
      }
      return { scene: { w: scene.width, h: scene.height }, dbg,
        own: o && { w: +o.width.toFixed(1), h: +o.height.toFixed(1),
                    foot: +(o.bottom - scene.top).toFixed(1), left: +(o.left - scene.left).toFixed(1),
                    right: +(o.right - scene.left).toFixed(1) },
        overlaps, outside, namesOut, nameOverlaps, rects, visitors: out };
    })()`);
    log(name, JSON.stringify(info));
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, name + '.png'), img.toPNG());
    log('shot', name);
  }
  /* ---------- 在来客身上做点什么 ----------
     点一下来做客的那只，旁边冒三个小按钮；点「揍一顿」要出抓痕，几秒后自己好。
     这里量的是真的 DOM：菜单在不在画面里、伤痕在不在、过一会儿还在不在。 */
  const pokeSet = makeVisits(VISIT_SETS['3-mixed']);
  await win.webContents.executeJavaScript(`window.__setVisits(${JSON.stringify(pokeSet)}); true`);
  await new Promise((r) => setTimeout(r, 900));

  const menu = await win.webContents.executeJavaScript(`(() => {
    const el = document.querySelectorAll('#visitorLayer .visitor')[0];
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const m = document.getElementById('vMenu');
    const sr = document.getElementById('scene').getBoundingClientRect();
    const mr = m.getBoundingClientRect();
    return { hidden: m.hidden, btns: [...m.querySelectorAll('button')].map((b) => b.dataset.act),
             inScene: mr.left >= sr.left - 1 && mr.right <= sr.right + 1 &&
                      mr.top >= sr.top - 1 && mr.bottom <= sr.bottom + 1,
             w: +mr.width.toFixed(1), h: +mr.height.toFixed(1) };
  })()`);
  log('poke-menu', JSON.stringify(menu));
  const shot2 = await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, 'poke-menu.png'), shot2.toPNG());

  const beat = await win.webContents.executeJavaScript(`(() => {
    const m = document.getElementById('vMenu');
    m.querySelector('button[data-act="beat"]').click();
    const el = document.querySelectorAll('#visitorLayer .visitor')[0];
    return { closed: m.hidden, hurt: !!el.querySelector('.vHurt'),
             hit: el.classList.contains('hit'),
             bubble: document.getElementById('bubble').textContent };
  })()`);
  log('poke-beat', JSON.stringify(beat));
  const shot3 = await win.webContents.capturePage();
  fs.writeFileSync(path.join(OUT, 'poke-beat.png'), shot3.toPNG());

  // 包和泥说是 2.6 秒自己好。截图那一下会把页面卡住一会儿，计时器跟着往后拖，
  // 所以这里不写死等 2.8 秒，改成最多等 6 秒、一看到没了就算过。
  let gone = false;
  for (let i = 0; i < 12 && !gone; i++) {
    await new Promise((r) => setTimeout(r, 500));
    gone = await win.webContents.executeJavaScript(
      `!document.querySelector('#visitorLayer .visitor .vHurt')`);
  }
  log('poke-hurt-gone', gone);

  log('done');
  app.exit(0);
});
