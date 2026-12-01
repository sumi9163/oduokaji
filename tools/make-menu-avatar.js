/* 生成菜单顶栏用的「小头像」
   ------------------------------------------------------------
   原来直接把整只宠物（629×724）塞进 42×42 的方框里，
   身子、腿全挤在底下，脸只有十几个像素，看不清是谁。
   这里改成只取「头 + 一点肩膀」，单独存一张，方框里就能画大一点。

   原图 assets/idle.png 一个字节都不动，这里只是读它、另存一张新的。

   用法：node tools/make-menu-avatar.js
   产物：assets/avatar-head.png（256×256，透明底）
*/
const fs = require('fs');
const path = require('path');
const { decodePNG, encodePNG } = require('./png.js');

const ROOT = path.join(__dirname, '..');
const src = decodePNG(path.join(ROOT, 'assets', 'idle.png'));

/* 取哪一块：从 idle.png 上量出来的
   x 4~624 是最宽那一行的左右边（含两边的小耳朵，留一点余量免得切到），
   y 4~436 是脑袋加一点肩膀 */
const BOX = { x0: 4, y0: 4, x1: 624, y1: 436 };

/* 面积平均缩放：每个输出像素把源图上对应那一整块按覆盖面积加权平均。
   只取几个采样点的话，缩下来会变成一圈空壳。
   输出按源框的长宽比走，不留黑边——留边的话放进横向的框里又会多出一圈空。 */
function resizeArea(x0, y0, x1, y1, outW) {
  const cw = x1 - x0, ch = y1 - y0;
  const outH = Math.max(1, Math.round((outW * ch) / cw));
  const scale = outW / cw;
  const dw = cw * scale, dh = ch * scale;
  const ox = (outW - dw) / 2, oy = (outH - dh) / 2;
  const out = Buffer.alloc(outW * outH * 4);

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const sx0 = (x - ox) / scale + x0, sx1 = (x + 1 - ox) / scale + x0;
      const sy0 = (y - oy) / scale + y0, sy1 = (y + 1 - oy) / scale + y0;
      if (sx1 <= x0 || sx0 >= x1 || sy1 <= y0 || sy0 >= y1) continue;

      let r = 0, g = 0, b = 0, a = 0, total = 0;
      for (let sy = Math.floor(sy0); sy < Math.ceil(sy1); sy++) {
        for (let sx = Math.floor(sx0); sx < Math.ceil(sx1); sx++) {
          if (sx < 0 || sy < 0 || sx >= src.w || sy >= src.h) continue;
          const wgt = Math.max(0, Math.min(sx + 1, sx1) - Math.max(sx, sx0))
                    * Math.max(0, Math.min(sy + 1, sy1) - Math.max(sy, sy0));
          if (wgt <= 0) continue;
          const i = (sy * src.w + sx) * 4;
          const al = src.data[i + 3] / 255;
          r += src.data[i] * al * wgt;
          g += src.data[i + 1] * al * wgt;
          b += src.data[i + 2] * al * wgt;
          a += al * wgt;
          total += wgt;
        }
      }
      if (total <= 0) continue;
      const o = (y * outW + x) * 4;
      if (a > 0) {
        out[o] = Math.round(r / a);
        out[o + 1] = Math.round(g / a);
        out[o + 2] = Math.round(b / a);
      }
      out[o + 3] = Math.round((a / total) * 255);
    }
  }
  return out;
}

const W = 256;
const data = resizeArea(BOX.x0, BOX.y0, BOX.x1, BOX.y1, W);
const H = data.length / (W * 4);
fs.writeFileSync(path.join(ROOT, 'assets', 'avatar-head.png'), encodePNG(W, H, data));
console.log(`已生成 assets/avatar-head.png ${W}×${H}（横向，贴合脑袋形状）`);

// 顺便出一张实际尺寸的，看看在菜单里有多大
const small = resizeArea(BOX.x0, BOX.y0, BOX.x1, BOX.y1, 54);
const sh = small.length / (54 * 4);
const p = path.join(process.env.TEMP || '.', '_avatar54.png');
fs.writeFileSync(p, encodePNG(54, sh, small));
console.log(`54 像素预览：${p}（${54}×${sh}）`);
