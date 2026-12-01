// 抠图：黑底 → 透明背景，输出到 assets/
const fs = require('fs');
const path = require('path');
const { decodePNG, encodePNG } = require('./png.js');

const SRC = 'C:/Users/Administrator/Desktop/创新项目/UI/IP';
const OUT = path.join(__dirname, '..', 'assets');

function median(arr) { arr = arr.slice().sort((a, b) => a - b); return arr[arr.length >> 1]; }

function bgColor(im) {
  const rs = [], gs = [], bs = [], ring = 10;
  for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) {
    if (x >= ring && x < im.w - ring && y >= ring && y < im.h - ring) continue;
    const i = (y * im.w + x) * 4;
    rs.push(im.data[i]); gs.push(im.data[i + 1]); bs.push(im.data[i + 2]);
  }
  return [median(rs), median(gs), median(bs)];
}

const LO = 6, HI = 40;

function cutout(im) {
  const { w, h } = im, n = w * h;
  const bg = bgColor(im);
  const dist = (p) => {
    const i = p * 4;
    return Math.max(
      Math.abs(im.data[i] - bg[0]),
      Math.abs(im.data[i + 1] - bg[1]),
      Math.abs(im.data[i + 2] - bg[2])
    );
  };
  // 从四边洪水填充，只把「与边界连通的背景」判为透明
  const outside = new Uint8Array(n);
  const stack = [];
  for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
  while (stack.length) {
    const p = stack.pop();
    if (outside[p] || dist(p) >= HI) continue;
    outside[p] = 1;
    const x = p % w, y = (p / w) | 0;
    if (x > 0) stack.push(p - 1);
    if (x < w - 1) stack.push(p + 1);
    if (y > 0) stack.push(p - w);
    if (y < h - 1) stack.push(p + w);
  }
  const out = Buffer.alloc(n * 4);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    let a;
    if (!outside[p]) a = 255;
    else {
      const d = dist(p);
      a = d <= LO ? 0 : Math.round(((d - LO) / (HI - LO)) * 255);
    }
    // 去黑边：按 alpha 反推原色（图像是黑底合成，color = fg*a）
    const af = a / 255;
    let r = im.data[i], g = im.data[i + 1], b = im.data[i + 2];
    if (af > 0.02 && af < 0.98) {
      r = Math.min(255, Math.round((r - bg[0] * (1 - af)) / af));
      g = Math.min(255, Math.round((g - bg[1] * (1 - af)) / af));
      b = Math.min(255, Math.round((b - bg[2] * (1 - af)) / af));
    }
    out[i] = Math.max(0, r); out[i + 1] = Math.max(0, g); out[i + 2] = Math.max(0, b);
    out[i + 3] = a;
  }
  return { w, h, data: out };
}

// 裁到内容包围盒，并统一按「脚底基线」对齐
function crop(im, pad = 6) {
  const { w, h, data } = im;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3] > 40) {
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const out = Buffer.alloc(cw * ch * 4);
  for (let y = 0; y < ch; y++) {
    data.copy(out, y * cw * 4, ((y + y0) * w + x0) * 4, ((y + y0) * w + x0 + cw) * 4);
  }
  return { w: cw, h: ch, data: out };
}

const NAME_MAP = {
  'IP0': 'ip0',
  '常态': 'idle',
  '常态（挥手': 'wave',
  '常态（歪头': 'tilt',
  '倾听': 'listen',
  '说话': 'talk',
  '掐腰': 'hip',
  '掐腰（前': 'hip_front',
  '走路1': 'walk1',
  '走路2': 'walk2',
  '主动事件': 'event',
  '主动事件（前1': 'event_front1',
  '主动事件（前2': 'event_front2',
};

const files = fs.readdirSync(SRC).filter(f => f.endsWith('.png'));
const report = [];
for (const f of files) {
  const base = f.replace(/\.png$/, '');
  const im = decodePNG(path.join(SRC, f));
  const cut = crop(cutout(im));
  const name = (NAME_MAP[base] || base) + '.png';
  fs.writeFileSync(path.join(OUT, name), encodePNG(cut.w, cut.h, cut.data));
  report.push({ name, w: cut.w, h: cut.h });
}
console.log('输出到 assets/');
for (const r of report) console.log('  ' + r.name.padEnd(24), r.w + 'x' + r.h);
