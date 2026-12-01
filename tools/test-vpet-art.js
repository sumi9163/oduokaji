/* 云养宠：宠物形象测试。
   跑法：node tools/test-vpet-art.js
   验证：心情小装饰不会压在宠物身上（尤其是饿/渴/难过时那条小叹气）。
   办法：把 renderer/vpet-art.js 放进一个假的 window 里跑，
   拿到它生成的 HTML，读出图片的位置和装饰的形状，
   再对着 assets 里那张图的透明通道一点一点采样 ——
   装饰盖到「图上有肉的地方」就算失败。 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { decodePNG } = require(path.join(__dirname, 'png.js'));

const ROOT = path.join(__dirname, '..');
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'renderer', 'vpet-art.js'), 'utf8'), sandbox);
const art = sandbox.window.petArt;

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

/* ---------- 从生成的 HTML 里读出摆放 ---------- */
function parse(html) {
  const img = /<img class="vp-photo-img"[^>]*data-l="([-\d.]+)" data-t="([-\d.]+)" data-w="([-\d.]+)" data-h="([-\d.]+)"/.exec(html);
  const paths = [];
  const re = /<path d="([^"]+)"[^>]*stroke="([^"]+)"[^>]*stroke-width="([\d.]+)"/g;
  let m;
  while ((m = re.exec(html))) paths.push({ d: m[1], stroke: m[2], width: +m[3] });
  return {
    x: +img[1], y: +img[2], w: +img[3], h: +img[4],
    paths,
    circles: [...html.matchAll(/<circle cx="([-\d.]+)" cy="([-\d.]+)" r="([\d.]+)"/g)]
      .map((c) => ({ cx: +c[1], cy: +c[2], r: +c[3] })),
  };
}

/* 只认「M 起点 q 控制点 终点」这一种写法 —— 现在小叹气就是这么画的。
   注意小写 q 的坐标是「相对起点」的，要先加上起点才是绝对位置 */
function curvePoints(d, n = 600) {
  const m = /^M([-\d.]+) ([-\d.]+) q([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)$/.exec(d);
  if (!m) return null;
  const [sx, sy] = m.slice(1, 3).map(Number);
  const [dx1, dy1, dx2, dy2] = m.slice(3).map(Number);
  const cx = sx + dx1, cy = sy + dy1, ex = sx + dx2, ey = sy + dy2;
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push([
      (1 - t) * (1 - t) * sx + 2 * (1 - t) * t * cx + t * t * ex,
      (1 - t) * (1 - t) * sy + 2 * (1 - t) * t * cy + t * t * ey,
    ]);
  }
  return { pts, minX: Math.min(sx, cx, ex), maxX: Math.max(sx, cx, ex) };
}

const cache = new Map();
function png(file) {
  if (!cache.has(file)) cache.set(file, decodePNG(path.join(ROOT, 'assets', file)));
  return cache.get(file);
}
function opaque(r, box, vx, vy) {
  const ix = (vx - box.x) / box.w * r.w;
  const iy = (vy - box.y) / box.h * r.h;
  if (ix < 0 || iy < 0 || ix >= r.w || iy >= r.h) return false;
  return r.data[(Math.floor(iy) * r.w + Math.floor(ix)) * 4 + 3] > 40;
}

/* 一条描边曲线压到身上没有：沿着线走，每一点按线宽（圆头）铺一个圆去采样 */
function strokeHitsBody(html, r, file, big) {
  const b = parse(html);
  const stroke = b.paths[0];
  const c = stroke && curvePoints(stroke.d);
  if (!c) return { bad: true, why: '没找到小叹气（或者写法变了）' };
  const rad = stroke.width / 2;
  let hits = 0;
  for (const [vx, vy] of c.pts) {
    for (let dy = -rad; dy <= rad; dy += 0.5) {
      for (let dx = -rad; dx <= rad; dx += 0.5) {
        if (dx * dx + dy * dy > rad * rad) continue;
        if (opaque(r, b, vx + dx, vy + dy)) hits++;
      }
    }
  }
  return { bad: false, hits, box: b, curve: c, rad, big };
}

/* ---------- 全部 32 个样子 × 5 个成长阶段 ---------- */
const MOODS = ['hungry', 'thirsty', 'sad'];
let total = 0, onBody = 0, missing = 0, skipped = 0;
let worst = { gap: Infinity, key: '' };
for (const species of Object.keys(art.PHOTO)) {
  for (const variant of Object.keys(art.PHOTO[species])) {
    const file = art.PHOTO[species][variant].file;
    const r = png(file);
    for (const big of [false, true]) {
      for (let stage = 1; stage <= 5; stage++) {
        for (const mood of MOODS) {
          const html = art.svg(species, variant, stage, mood, { big });
          const res = strokeHitsBody(html, r, file, big);
          total++;
          if (res.bad) {
            /* 自己养的大只（恐龙三倍、黄皮 1.8 倍）故意不画这条：
               它们最后会被 fitPet() 收回画框，小装饰这一层不跟着收，
               画出来会孤零零挂在画面边角。客人（big=false）一律要有。 */
            if (big && art.isBig(species)) { skipped++; continue; }
            missing++;
            console.log('    没画：' + species + '-' + variant + ' 阶段' + stage + (big ? '（自己养的）' : '（客人）'));
            continue;
          }
          if (res.hits) { onBody++; console.log('    压在身上：' + species + '-' + variant + ' 阶段' + stage + (big ? '（自己养的）' : '（客人）') + ' 采样命中 ' + res.hits); }
          // 线右端（算上圆头）离图左缘还有多远
          const gap = res.box.x - (res.curve.maxX + res.rad);
          if (gap < worst.gap) worst = { gap, key: species + '-' + variant + ' 阶段' + stage + (big ? '（自己养的）' : '（客人）') };
        }
      }
    }
  }
}
ok(missing === 0, '饿、渴、难过的时候，该画的都画了（' + (total - skipped) + ' 种组合）');
ok(skipped === 8 * 5 * 3, '恐龙、黄皮自己养的那只放大画，不画这条（' + skipped + ' 种组合）');
ok(onBody === 0, '小叹气一次都没压在宠物身上（检查了 ' + (total - skipped) + ' 种组合）');
ok(worst.gap > 0, '小叹气和身体轮廓之间始终留有空隙（最窄 ' + worst.gap.toFixed(2) + ' 格，' + worst.key + '）');

/* ---------- 该有的有、不该有的没有 ---------- */
const hungry = art.svg('dog', 'samoyed', 5, 'hungry', { big: true });
ok((hungry.match(/stroke="#8a7f9a"/g) || []).length === 1, '饿的时候只有一条灰线，不会画重');
ok(!/stroke="#8a7f9a"/.test(art.svg('dog', 'samoyed', 5, 'normal', { big: true })), '心情正常时没有那条灰线');
ok(!/stroke="#8a7f9a"/.test(art.svg('dog', 'samoyed', 5, 'happy', { big: true })), '开心时没有那条灰线');

/* 乌龟、鱼、老鹰、蟑螂这类侧身/俯视的，小叹气也不能压到脑袋 */
for (const [sp, va] of [['turtle', 'land'], ['fish', 'angelfish'], ['eagle', 'goshawk'], ['roach', 'american']]) {
  const r = png(art.PHOTO[sp][va].file);
  const res = strokeHitsBody(art.svg(sp, va, 5, 'sad', { big: true }), r, art.PHOTO[sp][va].file, true);
  ok(!res.bad && res.hits === 0, sp + '-' + va + ' 难过时的小叹气也不压在身上');
}

/* 来串门的恐龙没放大，照样要有这条 */
ok(/stroke="#8a7f9a"/.test(art.svg('dino', 'trex', 5, 'hungry', { big: false })), '来做客的恐龙也画小叹气');
ok(!/stroke="#8a7f9a"/.test(art.svg('dino', 'trex', 5, 'hungry', { big: true })), '自己养的恐龙放大画，不画这条（会在画面外挂一条线）');

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
