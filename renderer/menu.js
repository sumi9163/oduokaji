/* ============================================================
   每周食谱窗口
   一周一张表：横着周一到周日，竖着早/中/晚。
   数据存在主进程的 userData 里，这里只负责画和改。
   ============================================================ */

const gridEl = document.getElementById('grid');
const weekLabelEl = document.getElementById('weekLabel');
const weekSubEl = document.getElementById('weekSub');
const weekFillEl = document.getElementById('weekFill');
const weekBarEl = document.querySelector('.weekBar');
const theadRow = gridEl.querySelector('thead tr');
const tbody = gridEl.querySelector('tbody');

const MEALS = [
  { key: 'b', name: '早餐', icon: 'sunrise' },
  { key: 'l', name: '午餐', icon: 'bowl' },
  { key: 'd', name: '晚餐', icon: 'moon' },
];

let weekStart = '';    // 当前显示的是哪一周（那一周周一的日期）
let days = [];         // 这一周七天的数据

/* ---------- 日期小工具 ---------- */

function ymd(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
// 这一天所在那一周的周一
function mondayOf(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));   // 周日=0 要当成第 7 天
  return x;
}
function addDays(d, n) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() + n);
  return x;
}
// 2026-10-12 → 10/12
function shortDate(s) {
  const p = String(s || '').split('-');
  return p.length === 3 ? `${Number(p[1])}/${Number(p[2])}` : '';
}

/* ---------- 画表 ---------- */

/* 一格里的菜是用「、」连成一大串的，挤在一起看不清。
   拆成一个菜一行，一眼就知道这顿有几个菜。
   注意别按「/」拆 —— 「卤/炸鸡腿」「瘦肉炒/汤面」里的斜杠是菜名的一部分。 */
function splitDishes(text) {
  return String(text || '')
    .split(/[、，,;；\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/* animate=true 才播「翻周」的进场动效。
   改完一个格子也会走 render，那时候再从头淡入一遍会很晃眼。 */
function render(animate) {
  const mon = new Date(weekStart + 'T00:00:00');
  const sun = addDays(mon, 6);
  weekLabelEl.textContent = `${shortDate(ymd(mon))} – ${shortDate(ymd(sun))}`;

  // 标题下面那行小字：这是哪一周、填了几顿，翻周的时候心里有数
  const thisMon = mondayOf(new Date());
  const diff = Math.round((mon - thisMon) / 604800000);
  const which = diff === 0 ? '本周' : diff === -1 ? '上一周' : diff === 1 ? '下一周'
    : diff < 0 ? `${-diff} 周前` : `${diff} 周后`;
  const filled = days.reduce((s, d) => s + MEALS.filter((m) => d[m.key]).length, 0);
  weekSubEl.innerHTML = `${which} · 已填 <b>${filled}</b> / 21 顿`;
  weekFillEl.style.width = `${(filled / 21) * 100}%`;
  weekBarEl.classList.toggle('full', filled === 21);

  // 表头：周一到周日，今天那列标出来
  theadRow.innerHTML = '';
  const corner = document.createElement('th');
  corner.className = 'corner';
  theadRow.appendChild(corner);

  for (const d of days) {
    const th = document.createElement('th');
    if (d.isToday) th.classList.add('today');
    th.textContent = d.label;
    const num = document.createElement('span');
    num.className = 'dnum';
    num.textContent = shortDate(d.date) + (d.isToday ? ' 今天' : '');
    th.appendChild(num);
    theadRow.appendChild(th);
  }

  // 表身：一行一顿饭
  tbody.innerHTML = '';
  for (const meal of MEALS) {
    const tr = document.createElement('tr');

    const name = document.createElement('td');
    name.className = 'mealName';
    const iconEl = document.createElement('span');
    iconEl.className = 'mIcon';
    iconEl.innerHTML = icon(meal.icon);
    name.appendChild(iconEl);
    name.appendChild(document.createTextNode(meal.name));
    tr.appendChild(name);

    for (const d of days) {
      const td = document.createElement('td');
      td.className = 'cell';
      if (d.isToday) td.classList.add('today');
      const text = d[meal.key] || '';
      if (!text) {
        td.classList.add('empty');
      } else {
        // 一个菜一行，别挤成一坨；逐个淡入，翻周的时候有点节奏
        const list = splitDishes(text);
        list.forEach((dish, i) => {
          const line = document.createElement('span');
          line.className = 'dish';
          line.style.setProperty('--i', i);
          line.textContent = dish;
          td.appendChild(line);
        });
      }
      td.title = `${d.label} ${meal.name}${text ? '\n' + text : ''}`;
      td.addEventListener('click', () => startEdit(td, d, meal));
      tr.appendChild(td);
    }

    tbody.appendChild(tr);
  }

  if (animate) {
    gridEl.classList.remove('weekIn');
    void gridEl.offsetWidth;      // 强制重排，让同一个动画能再播一次
    gridEl.classList.add('weekIn');
  }
}

/* 点格子 → 原地变成输入框，回车保存，Esc 放弃。
   跟待办清单里改文字是同一套路子。 */
function startEdit(td, day, meal) {
  if (td.querySelector('input')) return;      // 已经在编辑了，别叠第二个

  const old = day[meal.key] || '';
  const input = document.createElement('input');
  input.type = 'text';
  input.value = old;
  input.maxLength = 120;

  td.classList.remove('empty');
  td.classList.add('editing');
  td.textContent = '';
  td.appendChild(input);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);

  let settled = false;
  const finish = async (save) => {
    if (settled) return;
    settled = true;
    const text = input.value.trim();
    if (save && text !== old) {
      const w = await window.pet.menuSet(weekStart, day.key, meal.key, text);
      weekStart = w.weekStart;
      days = w.days;
    }
    render();
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

/* ---------- 翻周 ---------- */

async function load(start) {
  const w = await window.pet.menuGet(start);
  const changed = w.weekStart !== weekStart;
  weekStart = w.weekStart;
  days = w.days;
  render(changed);
}

async function shiftWeek(n) {
  const mon = addDays(new Date(weekStart + 'T00:00:00'), n * 7);
  await load(ymd(mon));
}

/* ---------- 上传菜单照片，让 AI 认字填表 ---------- */

const importBtn = document.getElementById('importBtn');
const snipBtn = document.getElementById('snipBtn');
const pasteBtn = document.getElementById('pasteBtn');
const importTip = document.getElementById('importTip');
const canteenSel = document.getElementById('canteenSel');
const dropMask = document.getElementById('dropMask');

const IMPORT_BUSY_TIP = '选文件 / 截屏 / 拖进来 / Ctrl+V，AI 认字自动填（早餐 + 选中的食堂）';

/* 照片上常常并排放着好几个食堂，得先告诉 AI 认哪一个。
   选完就记住，下次打开还是这个。 */
async function initCanteen() {
  try {
    const cfg = await window.pet.menuGetCfg();
    canteenSel.innerHTML = '';
    for (const o of cfg.options) {
      const opt = document.createElement('option');
      opt.value = o.key;
      opt.textContent = o.name;
      if (o.key === cfg.canteen) opt.selected = true;
      canteenSel.appendChild(opt);
    }
  } catch {
    canteenSel.style.display = 'none';   // 读不到设置就别显示，不影响上传
  }
}

canteenSel.addEventListener('change', async () => {
  try {
    await window.pet.menuSetCfg(canteenSel.value);
    tip('已切换，下次上传按这个食堂认', 'good');
  } catch {}
});

/* 识别要等好几秒，光写一句「正在认…」看着像卡死了，用户就会以为点了没反应。
   所以等超过 2 秒就把秒数跳出来，一眼能看出它还在干活。 */
let tipTimer = null;

function stopTipTimer() {
  if (tipTimer) clearInterval(tipTimer);
  tipTimer = null;
}

function tip(text, cls) {
  stopTipTimer();
  importTip.textContent = text;
  importTip.className = cls || '';

  if (cls !== 'busy') return;

  const base = String(text || '').replace(/[…\.。\s]+$/, '');
  const t0 = Date.now();
  tipTimer = setInterval(() => {
    const s = Math.floor((Date.now() - t0) / 1000);
    importTip.textContent = base + '…' + (s >= 2 ? ' 已等 ' + s + ' 秒' : '');
  }, 1000);
}

/* 上传期间把三个按钮都锁上：认一张图要等 AI 好一会儿，
   这期间再点一次只会排队、白等。 */
function setImportBusy(on) {
  for (const b of [importBtn, snipBtn, pasteBtn]) b.disabled = on;
}

/* 四条路子（选文件 / 截屏 / 拖进来 / 粘贴）拿到结果后都走这里：
   填表、刷新、说一句结果。 */
async function applyImport(r) {
  if (r && r.canceled) { tip(IMPORT_BUSY_TIP); return; }

  if (!r || !r.ok) {
    tip((r && r.error) || '没读出来', 'bad');
    return;
  }

  // 认出来了，填进表格
  tip('认出来了，正在填…', 'busy');
  let w;
  try {
    w = await window.pet.menuApplyWeek(weekStart, r.week);
  } catch (err) {
    tip('填不进去：' + (err && err.message || err), 'bad');
    return;
  }

  weekStart = w.weekStart;
  days = w.days;
  render();

  const n = days.reduce((s, d) => s + ['b', 'l', 'd'].filter((m) => d[m]).length, 0);
  tip(`从「${r.file}」认出了 ${n} 顿，不对的地方点一下就能改`, 'good');
}

/* 统一包一层：锁按钮、兜异常、最后解锁 */
async function runImport(open, busyText) {
  if (importBtn.disabled) return;
  setImportBusy(true);
  tip(busyText || '正在认菜单…', 'busy');
  try {
    let r;
    try {
      r = await open();
    } catch (err) {
      tip('出错了：' + (err && err.message || err), 'bad');
      return;
    }
    await applyImport(r);
  } finally {
    setImportBusy(false);
  }
}

function importImage() {
  return runImport(() => window.pet.menuImportImage(), '正在打开照片…');
}

function importSnip() {
  return runImport(() => window.pet.menuSnip(), '在屏幕上框出菜单…');
}

function importPaste() {
  return runImport(() => window.pet.menuImportClipboard(), '正在认剪贴板里的图…');
}

/* ---------- 拖进来 ---------- */

const IMG_RE = /^image\/(png|jpe?g|webp|bmp)$/i;

// 从 DataTransfer 里挑出第一张图。拖文件夹、拖文字都不算。
function firstImageFile(dt) {
  const files = dt && dt.files ? [...dt.files] : [];
  for (const f of files) if (IMG_RE.test(f.type)) return f;
  // 有些程序拖过来只有 items 没有 files
  const items = dt && dt.items ? [...dt.items] : [];
  for (const it of items) {
    if (it.kind === 'file' && IMG_RE.test(it.type)) return it.getAsFile();
  }
  return null;
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(new Error('这张图读不出来'));
    fr.readAsDataURL(file);
  });
}

let dragDepth = 0;

window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  // 只对「拖着文件」的情况亮遮罩；拖选中的文字不打扰
  if (![...(e.dataTransfer && e.dataTransfer.types || [])].includes('Files')) return;
  dragDepth++;
  dropMask.hidden = false;
});

window.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
});

window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropMask.hidden = true;
});

window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropMask.hidden = true;

  if (importBtn.disabled) return;

  const file = firstImageFile(e.dataTransfer);
  if (!file) {
    tip('拖进来的是文件，不是图片。拖一张 png / jpg 试试', 'bad');
    return;
  }
  if (file.size > 24 * 1024 * 1024) {
    tip('这张图太大了（超过 24 MB），换张小点的试试', 'bad');
    return;
  }

  setImportBusy(true);
  tip(`正在认「${file.name}」…`, 'busy');
  try {
    let url;
    try {
      url = await readAsDataUrl(file);
    } catch (err) {
      tip(err.message, 'bad');
      return;
    }
    await applyImport(await window.pet.menuImportData(url, file.name));
  } catch (err) {
    tip('出错了：' + (err && err.message || err), 'bad');
  } finally {
    setImportBusy(false);
  }
});

/* ---------- Ctrl+V 粘贴 ---------- */

/* 截图工具（Win+Shift+S）截完默认就在剪贴板里，
   直接 Ctrl+V 比再点一次按钮顺手。
   有些情况下浏览器拿不到剪贴板图片（焦点不在页面里），
   那就退回主进程读一次剪贴板。 */
document.addEventListener('paste', (e) => {
  if (importBtn.disabled) return;
  // 正在格子里改菜名：Ctrl+V 是粘文字，别拦
  if (e.target && e.target.closest && e.target.closest('input, textarea')) return;

  const items = e.clipboardData ? [...e.clipboardData.items] : [];
  const item = items.find((it) => it.kind === 'file' && IMG_RE.test(it.type));
  if (!item) {
    // 没有图就走主进程那条路，让用户看到一句明确的提示
    e.preventDefault();
    importPaste();
    return;
  }

  e.preventDefault();
  const file = item.getAsFile();
  if (!file) return;

  setImportBusy(true);
  tip('正在认剪贴板里的图…', 'busy');
  readAsDataUrl(file)
    .then((url) => window.pet.menuImportData(url, '剪贴板里的图'))
    .then(applyImport)
    .catch((err) => tip('出错了：' + (err && err.message || err), 'bad'))
    .finally(() => setImportBusy(false));
});

/* ---------- 到点报食谱 ---------- */

const annTip = document.getElementById('announceTip');
const annEls = {
  lunch: { on: document.getElementById('annLunchOn'), time: document.getElementById('annLunchTime') },
  dinner: { on: document.getElementById('annDinnerOn'), time: document.getElementById('annDinnerTime') },
};

function annSay(text, cls) {
  annTip.textContent = text;
  annTip.className = cls || '';
  clearTimeout(annSay.t);
  annSay.t = setTimeout(() => { annTip.textContent = ''; annTip.className = ''; }, 2600);
}

function paintAnnounce(items) {
  for (const it of items) {
    const el = annEls[it.key];
    if (!el) continue;
    el.on.checked = it.on;
    el.time.value = it.time;
    el.time.disabled = !it.on;     // 关掉的时候时间框灰掉，一眼看得出没生效
  }
}

async function initAnnounce() {
  try {
    const r = await window.pet.menuGetAnnounce();
    paintAnnounce(r.items);
  } catch {
    document.getElementById('announceRow').style.display = 'none';   // 读不到就不显示，不影响别的
  }
}

async function saveAnnounce(key) {
  const el = annEls[key];
  const time = el.time.value;
  if (!/^\d{2}:\d{2}$/.test(time)) { annSay('时间填得不对', 'bad'); return; }

  el.time.disabled = !el.on.checked;
  try {
    const r = await window.pet.menuSetAnnounce(key, { on: el.on.checked, time });
    paintAnnounce(r.items);
    const name = key === 'lunch' ? '午餐' : '晚餐';
    annSay(el.on.checked ? `每天 ${time} 报${name}` : `${name}不报了`, 'good');
  } catch (err) {
    annSay('没存上：' + (err && err.message || err), 'bad');
  }
}

for (const key of Object.keys(annEls)) {
  annEls[key].on.addEventListener('change', () => saveAnnounce(key));
  annEls[key].time.addEventListener('change', () => saveAnnounce(key));
}

/* ---------- 清空这一周 ---------- */

/* Electron 里 window.confirm 用不了（会直接报错），所以确认框自己画。
   删了就找不回来，必须问一句。 */
let askResolve = null;

function askBox(msg, okText) {
  document.getElementById('mMsg').textContent = msg;
  document.getElementById('mOk').textContent = okText || '确定';
  document.getElementById('modal').hidden = false;
  setTimeout(() => document.getElementById('mOk').focus(), 0);
  return new Promise((resolve) => { askResolve = resolve; });
}

function closeBox(result) {
  document.getElementById('modal').hidden = true;
  const r = askResolve;
  askResolve = null;
  if (r) r(result);
}

async function clearWeek() {
  const mon = new Date(weekStart + 'T00:00:00');
  const sun = addDays(mon, 6);
  const filled = days.reduce((s, d) => s + ['b', 'l', 'd'].filter((m) => d[m]).length, 0);

  // 本来就空的，就不用问了
  if (!filled) { tip('这一周还空着呢', ''); return; }

  const yes = await askBox(
    `把 ${ymd(mon)} ~ ${ymd(sun)} 这一周填的 ${filled} 顿全删掉？\n\n删了就找不回来，别的周不受影响。`,
    '清空'
  );
  if (!yes) return;

  try {
    const w = await window.pet.menuClear(weekStart);
    weekStart = w.weekStart;
    days = w.days;
    render();
    tip('这一周清空了', 'good');
  } catch (err) {
    tip('清空失败：' + (err && err.message || err), 'bad');
  }
}

/* ---------- 事件绑定 ---------- */

importBtn.addEventListener('click', importImage);
snipBtn.addEventListener('click', importSnip);
pasteBtn.addEventListener('click', importPaste);
document.getElementById('clearWeek').addEventListener('click', clearWeek);
document.getElementById('mOk').addEventListener('click', () => closeBox(true));
document.getElementById('mCancel').addEventListener('click', () => closeBox(false));
// 点灰底也当取消；点框里面不算
document.getElementById('modal').addEventListener('click', (e) => {
  if (e.target.id === 'modal') closeBox(false);
});
window.addEventListener('keydown', (e) => {
  if (document.getElementById('modal').hidden) return;
  if (e.key === 'Escape') closeBox(false);
  else if (e.key === 'Enter') closeBox(true);
});

document.getElementById('prev').addEventListener('click', () => shiftWeek(-1));
document.getElementById('next').addEventListener('click', () => shiftWeek(1));
document.getElementById('backToday').addEventListener('click', () => load(ymd(mondayOf(new Date()))));
document.getElementById('close').addEventListener('click', () => window.pet.menuClose());

// 左右方向键也能翻周，翻起来快
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT') return;    // 正在填格子，别抢键盘
  if (!document.getElementById('modal').hidden) return;   // 确认框开着，别翻周
  if (e.key === 'ArrowLeft') shiftWeek(-1);
  else if (e.key === 'ArrowRight') shiftWeek(1);
});

initCanteen();
initAnnounce();
load(ymd(mondayOf(new Date())));
