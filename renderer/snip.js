/* ============================================================
   截屏选区
   ------------------------------------------------------------
   主进程把整屏截图送过来铺满窗口，这里只负责：
   按住鼠标拖一个框 → 松开 → 点「用这块」。
   交回去的是图片像素坐标（不是 CSS 像素）—— 屏幕缩放 125%、150%
   的时候这两个不一样，主进程那边是按图片像素裁的。
   ============================================================ */

const shotEl = document.getElementById('shot');
const selEl = document.getElementById('sel');
const sizeEl = document.getElementById('selSize');
const barEl = document.getElementById('bar');
const hintEl = document.getElementById('hint');

let natW = 0;          // 截图原始像素宽
let natH = 0;
let rect = null;       // 当前框选（CSS 像素）
let dragging = false;
let startX = 0;
let startY = 0;

/* 屏幕缩放：图片像素 / 窗口 CSS 像素。
   横竖要分开算 —— Windows 会把遮罩窗口卡在工作区里（底下那条任务栏
   盖不住），于是窗口比截图矮一截，图是纵向拉满的。只用一个比例的话，
   框选靠下时会偏出去几十像素，裁出来的就不是你框的那块。 */
function scaleX() {
  return natW ? natW / window.innerWidth : 1;
}
function scaleY() {
  return natH ? natH / window.innerHeight : 1;
}

function setRect(x, y, w, h) {
  rect = { x, y, w, h };
  selEl.hidden = false;
  selEl.style.left = x + 'px';
  selEl.style.top = y + 'px';
  selEl.style.width = w + 'px';
  selEl.style.height = h + 'px';
  sizeEl.textContent = `${Math.round(w * scaleX())} × ${Math.round(h * scaleY())}`;
}

function clearRect() {
  rect = null;
  selEl.hidden = true;
  barEl.hidden = true;
  document.body.classList.remove('picked');
}

function onDown(e) {
  if (e.button !== 0) return;
  if (!barEl.hidden) return;      // 已经有框了，先点「重选」再来
  dragging = true;
  startX = e.clientX;
  startY = e.clientY;
  document.body.classList.add('picking');
  setRect(startX, startY, 0, 0);
}

function onMove(e) {
  if (!dragging) return;
  const x = Math.min(startX, e.clientX);
  const y = Math.min(startY, e.clientY);
  const w = Math.abs(e.clientX - startX);
  const h = Math.abs(e.clientY - startY);
  setRect(x, y, w, h);
}

function onUp() {
  if (!dragging) return;
  dragging = false;
  document.body.classList.remove('picking');

  // 只是点了一下、没拖动：当作没框，重新来
  if (!rect || rect.w < 8 || rect.h < 8) {
    clearRect();
    document.body.classList.remove('picked');
    return;
  }
  document.body.classList.add('picked');
  barEl.hidden = false;
  hintEl.style.display = 'none';
}

function submit() {
  if (!rect) return;
  const sx = scaleX();
  const sy = scaleY();
  // 夹在图片范围内，别越界
  const x = Math.max(0, Math.min(natW - 1, Math.round(rect.x * sx)));
  const y = Math.max(0, Math.min(natH - 1, Math.round(rect.y * sy)));
  const w = Math.max(1, Math.min(natW - x, Math.round(rect.w * sx)));
  const h = Math.max(1, Math.min(natH - y, Math.round(rect.h * sy)));
  window.pet.snipDone({ x, y, w, h });
}

document.addEventListener('mousedown', onDown);
document.addEventListener('mousemove', onMove);
document.addEventListener('mouseup', onUp);
document.addEventListener('contextmenu', (e) => e.preventDefault());

document.getElementById('use').addEventListener('click', submit);
document.getElementById('again').addEventListener('click', () => {
  clearRect();
  hintEl.style.display = '';
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.pet.snipCancel();
  else if (e.key === 'Enter' && rect && !barEl.hidden) submit();
});

// 主进程可以说一句「这次要框什么」。认菜单和传头像框的东西不一样，
// 不说的话就用 HTML 里写死的那句
if (window.pet.onSnipHint) {
  window.pet.onSnipHint((text) => {
    const b = hintEl.querySelector('b');
    if (b && text) b.textContent = text;
  });
}

// 主进程把整屏图送过来
window.pet.onSnipImage((url) => {
  shotEl.src = url;
  shotEl.onload = () => {
    natW = shotEl.naturalWidth;
    natH = shotEl.naturalHeight;
  };
  // 兜底：有的版本 onload 已经在设置 src 之前触发过
  if (shotEl.complete && shotEl.naturalWidth) {
    natW = shotEl.naturalWidth;
    natH = shotEl.naturalHeight;
  }
});
