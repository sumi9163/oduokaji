/* 生成打地鼠用的锤子素材 → assets/hammer.png
   风格照着角色来：淡紫白的身子、深色描边、紫色发光条，
   圆润敦实，跟小机器人摆一起像一套的。
   IP 原图一个字都没动，这是另外画的。 */
const fs = require('fs');
const path = require('path');
const { encodePNG } = require('./png.js');

const W = 96, H = 96;
const buf = Buffer.alloc(W * H * 4);

// 配色取自角色图（assets/idle.png）里出现最多的几个颜色
const OUTLINE = [24, 16, 40];      // #181028 深色描边
const BODY    = [240, 228, 248];    // #f0e4f8 淡紫白（身子）
const BODY_SH = [216, 200, 248];    // #d8c8f8 淡紫（暗面）
const VISOR   = [24, 16, 40];       // 深色面板
const GLOW    = [200, 152, 248];    // #c898f8 紫色发光
const GLOW_HI = [224, 192, 252];    // 亮一点的紫

// 圆角矩形判定
function inRoundRect(px, py, x, y, w, h, r) {
  const cx = x + w / 2, cy = y + h / 2;
  const dx = Math.abs(px - cx) - (w / 2 - r);
  const dy = Math.abs(py - cy) - (h / 2 - r);
  const qx = Math.max(dx, 0), qy = Math.max(dy, 0);
  return Math.sqrt(qx * qx + qy * qy) + Math.min(Math.max(dx, dy), 0) - r <= 0;
}

/* 形状表。expand 是往外扩多少 —— 先用它铺一层深色描边，
   再画正常大小的填充，就有角色那种粗描边的卡通感。
   锤头横着，锤柄从中间往下伸。 */
const SHAPES = [
  // 锤柄
  { x: 41, y: 30, w: 14, h: 60, r: 7,  color: BODY_SH },
  // 锤柄靠左的高光
  { x: 44, y: 34, w: 5,  h: 52, r: 2.5, color: BODY },
  // 锤头主体
  { x: 12, y: 10, w: 72, h: 32, r: 14, color: BODY },
  // 锤头顶上一点高光
  { x: 18, y: 13, w: 60, h: 9,  r: 4.5, color: [252, 248, 255] },
  // 锤头正面的深色面板（像角色的面罩）
  { x: 20, y: 21, w: 56, h: 14, r: 7,  color: VISOR },
  // 面板里的紫色发光条（像角色的眼睛）
  { x: 25, y: 24, w: 46, h: 8,  r: 4,  color: GLOW },
  // 发光条上的亮点
  { x: 28, y: 25, w: 16, h: 3,  r: 1.5, color: GLOW_HI },
];

const OUTLINE_W = 3;   // 描边粗细
const SS = 4;          // 每个像素采 4x4 个点，边缘才平滑

// 判断某个点有没有被形状盖住；expand>0 时把形状整体撑大，用来画描边
function covered(px, py, expand) {
  for (let i = SHAPES.length - 1; i >= 0; i--) {
    const s = SHAPES[i];
    const e = expand;
    if (inRoundRect(px, py, s.x - e, s.y - e, s.w + e * 2, s.h + e * 2, s.r + e)) return true;
  }
  return false;
}

// 找某个点最上层是哪个形状
function topShape(px, py) {
  for (let i = SHAPES.length - 1; i >= 0; i--) {
    const s = SHAPES[i];
    if (inRoundRect(px, py, s.x, s.y, s.w, s.h, s.r)) return s;
  }
  return null;
}

for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    let r = 0, g = 0, b = 0, hits = 0, outlineHits = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const px = x + (sx + 0.5) / SS;
        const py = y + (sy + 0.5) / SS;

        const s = topShape(px, py);
        if (s) {
          r += s.color[0]; g += s.color[1]; b += s.color[2]; hits++;
        } else if (covered(px, py, OUTLINE_W)) {
          outlineHits++;
        }
      }
    }
    const total = SS * SS;
    const i = (y * W + x) * 4;
    const coveredAny = hits + outlineHits;

    if (coveredAny) {
      // 描边和填充按各自占的比例混一下，边缘就不会有锯齿
      const fr = hits ? r / hits : 0, fg = hits ? g / hits : 0, fb = hits ? b / hits : 0;
      const wFill = hits / coveredAny, wLine = outlineHits / coveredAny;
      buf[i]     = Math.round(fr * wFill + OUTLINE[0] * wLine);
      buf[i + 1] = Math.round(fg * wFill + OUTLINE[1] * wLine);
      buf[i + 2] = Math.round(fb * wFill + OUTLINE[2] * wLine);
      buf[i + 3] = Math.round((coveredAny / total) * 255);
    }
  }
}

const out = path.join(__dirname, '..', 'assets', 'hammer.png');
fs.writeFileSync(out, encodePNG(W, H, buf));
console.log('wrote', out, W + 'x' + H);
