// 分析：估算背景色，找出角色包围盒
const fs = require('fs');
const path = require('path');
const { decodePNG } = require('./png.js');

const SRC = 'C:/Users/Administrator/Desktop/创新项目/UI/IP';

function median(arr) { arr = arr.slice().sort((a, b) => a - b); return arr[arr.length >> 1]; }

function bgColor(im) {
  const rs = [], gs = [], bs = [];
  const ring = 10;
  for (let y = 0; y < im.h; y++) {
    for (let x = 0; x < im.w; x++) {
      if (x >= ring && x < im.w - ring && y >= ring && y < im.h - ring) continue;
      const i = (y * im.w + x) * 4;
      rs.push(im.data[i]); gs.push(im.data[i + 1]); bs.push(im.data[i + 2]);
    }
  }
  return [median(rs), median(gs), median(bs)];
}

function dist(im, i, bg) {
  return Math.max(
    Math.abs(im.data[i] - bg[0]),
    Math.abs(im.data[i + 1] - bg[1]),
    Math.abs(im.data[i + 2] - bg[2])
  );
}

// 从四边洪水填充，找出「与边界连通的背景」；其余视为角色（含内部暗部）
function foregroundMask(im, bg, lo, hi) {
  const { w, h } = im;
  const n = w * h;
  const outside = new Uint8Array(n);
  const stack = [];
  const isBg = (p) => dist(im, p * 4, bg) < hi;
  for (let x = 0; x < w; x++) { stack.push(x, (h - 1) * w + x); }
  for (let y = 0; y < h; y++) { stack.push(y * w, y * w + w - 1); }
  while (stack.length) {
    const p = stack.pop();
    if (outside[p] || !isBg(p)) continue;
    outside[p] = 1;
    const x = p % w, y = (p / w) | 0;
    if (x > 0) stack.push(p - 1);
    if (x < w - 1) stack.push(p + 1);
    if (y > 0) stack.push(p - w);
    if (y < h - 1) stack.push(p + w);
  }
  // alpha：外部=0；内部实心=255；边缘按距离做软过渡
  const alpha = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    if (!outside[p]) { alpha[p] = 255; continue; }
    const d = dist(im, p * 4, bg);
    if (d <= lo) alpha[p] = 0;
    else alpha[p] = Math.round(((d - lo) / (hi - lo)) * 255);
  }
  return alpha;
}

function bbox(alpha, w, h, thr) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (alpha[y * w + x] > thr) {
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return { x0, y0, x1, y1 };
}

const files = fs.readdirSync(SRC).filter(f => f.endsWith('.png'));
const results = [];
for (const f of files) {
  const im = decodePNG(path.join(SRC, f));
  const bg = bgColor(im);
  const alpha = foregroundMask(im, bg, 6, 40);
  const bb = bbox(alpha, im.w, im.h, 40);
  let count = 0;
  for (let p = 0; p < im.w * im.h; p++) if (alpha[p] > 40) count++;
  results.push({ f, bg, bb, pct: (count / (im.w * im.h) * 100).toFixed(1) });
}
for (const r of results) {
  console.log(
    r.f.padEnd(22),
    'bg=' + r.bg.join(',').padEnd(12),
    'bbox=' + `[${r.bb.x0},${r.bb.y0} - ${r.bb.x1},${r.bb.y1}]`.padEnd(26),
    'w=' + (r.bb.x1 - r.bb.x0 + 1), 'h=' + (r.bb.y1 - r.bb.y0 + 1),
    'area=' + r.pct + '%'
  );
}
