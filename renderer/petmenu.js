/* ============================================================
   右键菜单（自己画的，级联式）
   ------------------------------------------------------------
   主进程把菜单内容当纯数据发过来，这里只管画；
   点了哪一项，就把那一项的 key 报回主进程去执行。

   左边一列是主面板，从弹出来到关掉一直钉在原地不动；
   鼠标停在哪一项，右边就弹出下一层小面板，再深一层再往右弹一块。
   这样不管点开多少层，左边那列一行都不会挪位置。
   ============================================================ */

const $ = (id) => document.getElementById(id);
const stage = $('stage');
const mainPanel = $('main');
const list = $('list');
const head = $('head');

let SHADOW = 10;          // 卡片四周画阴影的透明边
let GAP = 12;             // 两块面板之间的缝
let PANEL_W = 248;        // 一块面板多宽
let MAIN = null;          // 主面板在屏幕上的位置，钉死不动
let WORK = null;          // 屏幕能用到的区域
let DIR = 1;              // +1 = 子面板往右弹，-1 = 往左弹
let WIN = { x: 0, y: 0 }; // 窗口现在在屏幕上的位置（主进程摆好后告诉我们）

let subs = [];            // 开着的子面板，从第 1 层开始
let rows = [];            // 键盘能走到的行
let cursor = -1;
let closing = false;

/* 窗口一开始就按「最深的菜单」把宽度留够，之后展开、收起都不再改窗口大小。
   为什么非这样不可：往左弹的时候，主面板要往右挪、窗口要往左长，这两件事
   隔着一次 IPC（实测差 20 毫秒）。那 20 毫秒里主面板已经挪到窗口外面了，
   屏幕上就是整块菜单闪一下、再冒出来 —— 这就是频闪。
   留够宽度之后，主面板从头到尾钉在同一个位置，窗口尺寸也不再变。 */
let RESERVED = 1;

let openTimer = null;     // 悬停开子菜单的延迟，鼠标扫过去不会一路弹开
let hoverRow = null;
let lastMouse = { x: -1, y: -1 };

/* ---------- 小工具 ---------- */
function el(tag, cls, html) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
}

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

const step = () => PANEL_W + GAP;

/* ---------- 画一行 ---------- */
function makeRow(node, level) {
  const row = el('div', 'row');
  row.dataset.key = node.key;
  row.dataset.level = level;
  row.tabIndex = -1;

  if (node.disabled) row.classList.add('disabled');
  if (node.danger) row.classList.add('danger');

  // 左边图标：Agent 那几行用一个小符号（● ✓ ✕ ! Ⅱ），其他用图标库
  const ico = el('span', 'ico');
  if (node.dot) {
    ico.classList.add('glyph');
    ico.textContent = node.dot;
  } else if (node.icon) {
    ico.innerHTML = window.icon(node.icon);
  }
  row.appendChild(ico);

  // 中间文字：主标题 +（有的话）一句灰色小字
  const txt = el('span', 'txt');
  txt.appendChild(el('b', null, esc(node.label)));
  if (node.hint) txt.appendChild(el('small', null, esc(node.hint)));
  row.appendChild(txt);

  // 右边标记：子菜单箭头 / 勾 / 单选圆点
  const mark = el('span', 'mark');
  if (node.items) {
    mark.innerHTML = window.icon('chevron-right');
    // 子面板往左弹的时候，箭头也跟着朝左
    if (DIR < 0) mark.classList.add('flip');
  } else if (node.radio) {
    if (node.checked) mark.innerHTML = '<i class="dotOn"></i>';
  } else if (node.toggle) {
    if (node.checked) mark.innerHTML = `<span class="check">${window.icon('check')}</span>`;
  }
  row.appendChild(mark);

  if (node.items) row._items = node.items;

  if (!node.disabled) {
    row.addEventListener('click', (e) => {
      e.stopPropagation();
      if (row._items) {
        // 点已经展开的那项就收起来，再点又展开
        if (subs.some((s) => s.level === level + 1 && s.row === row)) {
          closeFrom(level + 1);
          reportSize();
        } else {
          openLevel(level + 1, row, row._items);
        }
        return;
      }
      pick(node.key);
    });
  }

  return row;
}

/* ---------- 主面板 ---------- */
function renderMain(tree) {
  list.innerHTML = '';
  for (const node of tree) {
    if (!node) continue;
    // 顶上那一项在 HTML 里已经画成头像卡片了，这里别再画一遍
    if (node.top) continue;
    if (node.type === 'separator') {
      list.appendChild(el('div', 'sep'));
      continue;
    }
    list.appendChild(makeRow(node, 0));
  }
}

/* ---------- 子面板 ---------- */
/* 把 level 这一层和更深的都收掉 */
function closeFrom(level) {
  for (let i = subs.length - 1; i >= 0; i--) {
    if (subs[i].level < level) continue;
    const s = subs.splice(i, 1)[0];
    if (s.row) s.row.classList.remove('open-parent');
    s.panel.remove();
  }
  for (const r of stage.querySelectorAll('.row.open-parent')) {
    if (Number(r.dataset.level) >= level) r.classList.remove('open-parent');
  }
}

function openLevel(level, row, items) {
  closeFrom(level);

  const panel = el('div', 'panel sub-panel');
  if (DIR < 0) panel.classList.add('from-left');
  const subList = el('div', 'sub-list');
  for (const node of items) {
    if (!node) continue;
    if (node.type === 'separator') {
      subList.appendChild(el('div', 'sep'));
      continue;
    }
    subList.appendChild(makeRow(node, level));
  }
  panel.appendChild(subList);
  stage.appendChild(panel);

  subs.push({ level, panel, row, top: 0 });
  row.classList.add('open-parent');

  reportSize();
}

/* ---------- 摆放 ---------- */
/* 主面板在窗口里的 x：往右弹时它就在最左边；往左弹时它右边
   还要留出所有子面板的位置。y 永远等于阴影那条边。

   留的位置按「最深层数」算，不是按「现在开了几层」—— 这样展开、收起
   时主面板一动不动，窗口也不用跟着改尺寸。 */
function mainOffsetX(depth) {
  return SHADOW + (DIR < 0 ? RESERVED * step() : 0);
}

/* 把所有面板摆到该在的地方，返回窗口需要多大。 */
function layoutPanels() {
  if (!MAIN) return null;
  const depth = subs.length;
  const offX = mainOffsetX(depth);
  const offY = SHADOW;

  mainPanel.style.left = offX + 'px';
  mainPanel.style.top = offY + 'px';

  // 主面板别顶出屏幕下边
  mainPanel.style.maxHeight = '';
  const roomMain = WORK.y + WORK.height - SHADOW - MAIN.y;
  if (mainPanel.offsetHeight > roomMain) mainPanel.style.maxHeight = Math.max(120, roomMain) + 'px';

  const maxBottomScreen = WORK.y + WORK.height - SHADOW;
  let maxBottom = offY + mainPanel.offsetHeight;

  for (let i = 0; i < subs.length; i++) {
    const s = subs[i];
    const parentTop = i === 0 ? offY : subs[i - 1].top;

    s.panel.style.left = (offX + DIR * s.level * step()) + 'px';

    // 让子面板的第一行跟父项那行对齐（-5 是列表上边距）
    let top = Math.max(SHADOW, parentTop + s.row.offsetTop - 5);

    s.panel.style.maxHeight = '';
    s.panel.style.top = top + 'px';
    const h = s.panel.offsetHeight;

    // 下面放不下就往上挪，最多挪到窗口顶
    const overflow = (WIN.y + top + h) - maxBottomScreen;
    if (overflow > 0) top -= Math.min(overflow, top - SHADOW);

    // 挪到头还是放不下，就让它自己滚
    const room = maxBottomScreen - (WIN.y + top);
    if (h > room) s.panel.style.maxHeight = Math.max(80, room) + 'px';

    s.panel.style.top = top + 'px';
    s.top = top;
    maxBottom = Math.max(maxBottom, top + Math.min(h, room));
  }

  return {
    /* 宽度按预留的最深层数算，不跟着当前开了几层变。
       往左弹、往右弹占的总宽是一样的：最宽就是「主面板 + 预留几层子面板」，
       差别只在主面板靠哪边。以前只给往左弹留，往右弹时子面板就伸出窗口被裁掉了。 */
    w: SHADOW * 2 + PANEL_W + RESERVED * step(),
    h: maxBottom + SHADOW,
    mainOff: offX,
  };
}

/* 量好就报给主进程，让它把窗口摆正。
   报的是「窗口要多大」和「主面板在窗口里离左边多远」——
   主进程据此反推窗口位置，主面板在屏幕上就不会动。 */
let sizeTimer = null;
let lastReport = null;
function reportSize() {
  clearTimeout(sizeTimer);
  sizeTimer = setTimeout(() => {
    const size = layoutPanels();
    if (!size) return;
    const w = Math.round(size.w);
    const h = Math.round(size.h);
    const mainOff = Math.round(size.mainOff);
    if (lastReport && lastReport.w === w && lastReport.h === h && lastReport.mainOff === mainOff) return;
    lastReport = { w, h, mainOff };
    window.pet.petMenuResize({ w, h, mainOff });
  }, 16);
}

/* 键盘能走到的行：主面板 + 开着的子面板，按显示的先后排 */
function collectRows() {
  rows = [...stage.querySelectorAll('.row')].filter((r) => !r.classList.contains('disabled'));
}

/* ---------- 点击 / 键盘 ---------- */
function pick(key) {
  if (closing) return;
  closing = true;
  mainPanel.classList.add('out');
  // 等收起来的动画走完再报，视觉上不会「啪」地消失
  setTimeout(() => window.pet.petMenuPick(key), 80);
}

function close() {
  if (closing) return;
  closing = true;
  mainPanel.classList.add('out');
  setTimeout(() => window.pet.petMenuClose(), 80);
}

function highlight(i) {
  collectRows();
  if (!rows.length) return;
  cursor = Math.max(0, Math.min(rows.length - 1, i));
  rows.forEach((r, n) => r.classList.toggle('on', n === cursor));
  rows[cursor].scrollIntoView({ block: 'nearest' });
}

/* 上下走一行。只在同一块面板里走，走到头就停住——
   一按方向键光标就跨到别的面板去，看着很怪。 */
function moveCursor(delta) {
  collectRows();
  if (!rows.length) return;
  if (cursor < 0) { highlight(delta > 0 ? 0 : rows.length - 1); return; }
  const curLevel = Number(rows[cursor].dataset.level);
  const same = [];
  rows.forEach((r, i) => { if (Number(r.dataset.level) === curLevel) same.push(i); });
  const at = same.indexOf(cursor);
  const next = same[at + delta];
  if (next !== undefined) highlight(next);
}

// 键盘：上下走、回车执行、左右开合子菜单、Esc 收起
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { close(); return; }
  if (e.key === 'ArrowDown') { e.preventDefault(); moveCursor(1); return; }
  if (e.key === 'ArrowUp') { e.preventDefault(); moveCursor(-1); return; }

  collectRows();
  const row = rows[cursor];
  if (!row) return;
  const level = Number(row.dataset.level);

  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault();
    // 箭头方向跟着级联方向走：往左弹的时候，左键才是「展开」
    const outward = DIR > 0 ? 'ArrowRight' : 'ArrowLeft';
    if (e.key === outward) {
      if (row._items) {
        openLevel(level + 1, row, row._items);
        // 展开之后光标直接落到子面板第一行。不然光标留在父项上，
        // 而上下键只在同一层里走，键盘就再也进不去子菜单了。
        const sub = subs.find((s) => s.level === level + 1 && s.row === row);
        if (sub) {
          const first = sub.panel.querySelector('.row:not(.disabled)');
          collectRows();
          const idx = first ? rows.indexOf(first) : -1;
          if (idx >= 0) highlight(idx);
        }
      }
      return;
    }
    if (level > 0) {
      // 先记住父项，关掉之后再选中它
      const parent = subs.find((s) => s.level === level);
      const parentRow = parent ? parent.row : null;
      closeFrom(level);
      reportSize();
      if (parentRow) {
        // 鼠标还停在原来那行，当前行挪到父项上，免得两个高亮同时亮着
        hoverRow = parentRow;
        collectRows();
        cursor = rows.indexOf(parentRow);
        rows.forEach((r) => r.classList.remove('on'));
      }
    }
    return;
  }

  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    if (row._items) openLevel(level + 1, row, row._items);
    else pick(row.dataset.key);
  }
});

/* ---------- 鼠标 ---------- */
/* 用 mousemove 而不是 mouseover：子面板弹出来时正好盖在鼠标底下的话，
   mouseover 会立刻再弹下一层，一路自己展开。mousemove 只在真的动了才触发。 */
stage.addEventListener('mousemove', (e) => {
  if (e.clientX === lastMouse.x && e.clientY === lastMouse.y) return;
  lastMouse = { x: e.clientX, y: e.clientY };

  const row = e.target.closest ? e.target.closest('.row') : null;
  if (!row) {
    // 停在两块面板中间的缝里：什么也不做，让开着的子面板留着
    clearTimeout(openTimer);
    openTimer = null;
    hoverRow = null;
    return;
  }
  if (row === hoverRow) return;
  hoverRow = row;

  // 鼠标停在哪一行，键盘的「当前行」就跟到哪一行。
  // 这样悬停着不动也能直接按 ← → 收放，不用先按方向键。
  // 这里不加 .on（那是给纯键盘操作用的左边小竖条），悬停本身有底色就够了。
  collectRows();
  cursor = rows.indexOf(row);

  clearTimeout(openTimer);
  const level = Number(row.dataset.level);

  // 先把比这行更深的层收掉
  if (subs.some((s) => s.level > level)) {
    closeFrom(level + 1);
    reportSize();
  }

  if (row._items) {
    // 稍微等一下再弹，鼠标扫过去不会一路弹开
    openTimer = setTimeout(() => {
      openTimer = null;
      if (hoverRow === row) openLevel(level + 1, row, row._items);
    }, 90);
  }
});

// 鼠标移到菜单外面（背景透明区域）点一下也收起来。
// 注意要按「任何一块面板」来判断：子面板不在主面板里面，
// 只看主面板的话，点子面板里的项会被当成点了外面，直接关掉不执行。
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest || !e.target.closest('.panel')) close();
});

// 顶上那块 = 菜单里「点我说话」那一项
head.addEventListener('click', () => pick('talk'));
head.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick('talk'); }
});

/* ---------- 开始 ---------- */
window.pet.petMenuData((payload) => {
  if (!payload) return;

  SHADOW = payload.shadow || SHADOW;
  GAP = payload.gap || GAP;
  MAIN = payload.main;
  WORK = payload.workArea;

  /* 子面板往哪边弹、窗口一共留几层宽 —— 这两个主进程在建窗口时就算好了，
     这里直接用。两边各算各的很容易差一层，一差主面板就会在展开时被挪一下，
     那就是频闪。 */
  DIR = payload.dir === -1 ? -1 : 1;
  RESERVED = Math.max(1, Number(payload.reserved) || 1);

  // 窗口在屏幕上的位置由主进程给准：往左弹时窗口左边比主面板靠左一大截，
  // 这里自己按 MAIN 推会推错，子面板的上下位置就全偏了
  if (payload.win) WIN = { x: payload.win.x, y: payload.win.y };
  else WIN = { x: MAIN.x - SHADOW, y: MAIN.y - SHADOW };

  // 头像用宠物当前的样子：主进程没给就退回默认那张
  const img = $('avatarImg');
  if (payload.avatar) img.src = payload.avatar;

  // 顶上那张卡片的文字跟着菜单数据走，免得两处各写一份对不上
  const topNode = (payload.tree || []).find((n) => n && n.top);
  if (topNode) {
    if (topNode.label) $('headTitle').textContent = topNode.label;
    if (topNode.hint) $('headHint').textContent = topNode.hint;
  }

  renderMain(payload.tree || []);
  cursor = -1;

  // 从鼠标那边展开：动画原点对着鼠标，看起来像是「从点到的地方长出来」
  setAnchor(payload.anchor);

  reportSize();
});

/* 鼠标相对主面板的位置 → 百分比，给 CSS 的 transform-origin 用。
   用 offset* 而不是 getBoundingClientRect：入场动画会把卡片缩一下，
   量出来的框也跟着缩，原点就偏了。 */
function setAnchor(a) {
  if (!a || !MAIN) return;
  const pct = (v, size) => (size > 0 ? Math.max(0, Math.min(100, (v / size) * 100)) : 0);
  mainPanel.style.setProperty('--ox', pct(a.x - MAIN.x, PANEL_W).toFixed(1) + '%');
  mainPanel.style.setProperty('--oy', pct(a.y - MAIN.y, mainPanel.offsetHeight).toFixed(1) + '%');
}

// 主进程把窗口摆好了，会告诉我们窗口现在在哪
window.pet.onPetMenuLayout((l) => {
  if (!l) return;
  WIN = { x: l.winX, y: l.winY };
  // 窗口被屏幕边挤过的话，主面板在屏幕上的实际位置也会跟着变
  if (typeof l.mainX === 'number') MAIN = { ...MAIN, x: l.mainX, y: l.mainY };
  reportSize();
});

// 主进程把窗口摆好了才叫我们，这时候才播入场动画
window.pet.onPetMenuShow(() => mainPanel.classList.add('ready'));

// 万一主进程那边没把内容送来，也不能一直空着：到点就先亮出来
setTimeout(() => mainPanel.classList.add('ready'), 600);
