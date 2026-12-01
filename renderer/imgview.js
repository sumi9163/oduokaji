/* ============================================================
   看大图
   ------------------------------------------------------------
   聊天室窗口只有四百来像素宽，图在里面怎么放都小。
   所以点开图片时单独开这个窗口，按屏幕大小显示。

   三种看法：
     · 默认「适应窗口」—— 整张图都看得见，窗口多大它就多大
     · 滚轮缩放 —— 想细看哪块就放大
     · 双击 —— 在「适应窗口」和「原始大小」之间切换
   放大以后可以按住拖，拖出画面也没关系，松手会自动收回来一点。
   ============================================================ */

const pic = document.getElementById('pic');
const hint = document.getElementById('hint');
const zoomTip = document.getElementById('zoomTip');

let natW = 0;          // 图片原始像素
let natH = 0;
let fitScale = 1;      // 「适应窗口」时的缩放比
let scale = 1;         // 当前缩放比
let offX = 0;          // 图片左上角相对窗口的位置
let offY = 0;
let dragging = false;
let dragX = 0;
let dragY = 0;
let hintTimer = null;
let tipTimer = null;

// 图在「适应窗口」时最多占窗口的百分之多少（留点边，别顶满）
const FIT_RATIO = 0.94;
// 缩放范围：太小看不清，太大拖不动
const MIN_SCALE = 0.05;
const MAX_SCALE = 8;

function windowW() { return window.innerWidth; }
function windowH() { return window.innerHeight; }

/* 按窗口大小算「适应窗口」的缩放比。
   小图不放大 —— 一张 200 宽的图拉到满屏会糊，保持原样更清楚。 */
function computeFit() {
  if (!natW || !natH) { fitScale = 1; return; }
  const s = Math.min(
    (windowW() * FIT_RATIO) / natW,
    (windowH() * FIT_RATIO) / natH,
    1,
  );
  fitScale = s > 0 ? s : 1;
}

function clampScale(s) {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, s));
}

/* 把图摆到该在的位置。
   scale 是相对原始像素的缩放比，所以图上一点 (0,0) 对应窗口的 (offX, offY)。 */
function paint() {
  pic.style.width = natW + 'px';
  pic.style.height = natH + 'px';
  pic.style.transform = `translate(${offX}px, ${offY}px) scale(${scale})`;
  document.body.classList.toggle('zoomed', scale > fitScale + 0.001);
}

// 图片居中摆。图比窗口小就居中，比窗口大就让中间那块对着窗口中间。
function center() {
  const w = natW * scale;
  const h = natH * scale;
  offX = (windowW() - w) / 2;
  offY = (windowH() - h) / 2;
  paint();
}

// 回到「适应窗口」
function fitView() {
  computeFit();
  scale = fitScale;
  center();
  showTip('');
}

/* 放大 / 缩小。
   以鼠标那一点为锚：缩放前后，鼠标底下的那块图内容不动，
   不然一放大图就"跑"了，得再拖回来。 */
function zoomAt(mx, my, nextScale) {
  const next = clampScale(nextScale);
  if (Math.abs(next - scale) < 1e-4) return;
  // 鼠标位置对应图上的哪个像素（缩放前）
  const px = (mx - offX) / scale;
  const py = (my - offY) / scale;
  scale = next;
  // 让那个像素还在鼠标底下
  offX = mx - px * scale;
  offY = my - py * scale;
  paint();
  showTip(Math.round(scale * 100) + '%');
}

function showTip(text) {
  if (!text) { zoomTip.hidden = true; return; }
  zoomTip.textContent = text;
  zoomTip.hidden = false;
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => { zoomTip.hidden = true; }, 1200);
}

// 底下那行操作提示，看一会儿就淡出，别一直挡着图
function fadeHint() {
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => hint.classList.add('fade'), 3500);
}

/* ---------- 滚轮缩放 ---------- */
window.addEventListener('wheel', (e) => {
  e.preventDefault();
  // 一次滚一格大约 1.12 倍，手感比固定加一个数顺
  const step = e.deltaY < 0 ? 1.12 : 1 / 1.12;
  zoomAt(e.clientX, e.clientY, scale * step);
}, { passive: false });

/* ---------- 拖动 ---------- */
pic.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  // 适应窗口时整张图都看得见，没必要拖
  if (scale <= fitScale + 0.001) return;
  dragging = true;
  dragX = e.clientX;
  dragY = e.clientY;
  document.body.classList.add('dragging');
  e.preventDefault();
});

window.addEventListener('mousemove', (e) => {
  if (!dragging) return;
  offX += e.clientX - dragX;
  offY += e.clientY - dragY;
  dragX = e.clientX;
  dragY = e.clientY;
  paint();
});

window.addEventListener('mouseup', () => {
  if (!dragging) return;
  dragging = false;
  document.body.classList.remove('dragging');
});

/* ---------- 双击：适应窗口 ⇄ 原始大小 ---------- */
pic.addEventListener('dblclick', (e) => {
  e.preventDefault();
  // 现在比原始大小还大，或者正正好是原始大小 → 回适应窗口
  if (scale > fitScale + 0.001) {
    fitView();
    return;
  }
  // 否则放到原始大小（1:1），鼠标那点对着图上的同一点
  zoomAt(e.clientX, e.clientY, 1);
});

/* ---------- 窗口变了就重新摆 ---------- */
let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const wasFit = Math.abs(scale - fitScale) < 0.002;
    computeFit();
    // 本来就是「适应窗口」的话，跟着窗口重新适应；用户自己放大过就别动他的视角
    if (wasFit) { scale = fitScale; center(); }
    else paint();
  }, 80);
});

/* ---------- 关闭 ---------- */
document.getElementById('closeBtn').addEventListener('click', (e) => {
  e.stopPropagation();
  window.pet.imgClose();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.pet.imgClose();
});

// 右键也关，跟很多看图软件一样
window.addEventListener('contextmenu', (e) => { e.preventDefault(); window.pet.imgClose(); });

/* ---------- 主进程把图送过来 ---------- */
window.pet.onImgShow((src) => {
  if (!src) return;
  pic.src = src;
  pic.onload = () => {
    natW = pic.naturalWidth || 1;
    natH = pic.naturalHeight || 1;
    computeFit();
    scale = fitScale;
    center();
    fadeHint();
  };
  // 图可能已经在缓存里，onload 不会再触发，补一次
  if (pic.complete && pic.naturalWidth) {
    natW = pic.naturalWidth;
    natH = pic.naturalHeight;
    computeFit();
    scale = fitScale;
    center();
    fadeHint();
  }
});

window.addEventListener('mousemove', fadeHint);
