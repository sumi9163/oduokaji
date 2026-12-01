/* 把「云养宠素材」里的宠物抠出来：去掉白底、去掉投影、去掉水印，缩到适合桌宠的大小。
   素材放在项目里（桌面那份还在的话也认，见下面的 SRC_CANDIDATES）。
   原图只读，绝不改动；结果写到 assets/。
   跑法：node tools/make-pet-art.js            （全部）
         node tools/make-pet-art.js cat        （只做猫）
         node tools/make-pet-art.js huangpi    （只做黄皮）
         node tools/make-pet-art.js fly        （只做蟑螂起飞） */
const { decodePNG, encodePNG } = require('./png');
const fs = require('fs');
const path = require('path');

/* 素材原来放在桌面，后来挪进了项目里；两边都认，省得换台机器就跑不了 */
const SRC_CANDIDATES = [
  'C:/Users/Administrator/Desktop/云养宠素材',
  path.join(__dirname, '..', '云养宠素材'),
];
const SRC = SRC_CANDIDATES.find((p) => fs.existsSync(p)) || SRC_CANDIDATES[0];
const OUT = path.join(__dirname, '..', 'assets');

/* 底色的判据：「彩度低于 sat、同时比 lum 亮」就算背景。
   白底那套对纯白图够用。黄皮那四张的底是奶油黄渐变，
   彩度在 10~68 之间晃、亮度 229~255，而角色本体是橙黄（彩度 124~232），
   所以对它们要换一套门槛：彩度低于 90、亮度高于 120 才算底。
   一开始试过「跟相邻一格比颜色」，结果渐变底会把角色的浅色部位一起吃掉，不能用。

   萨摩耶要单独一套（snow）：它整只狗就是白的，毛的彩度 0~8、亮度 229~255，
   跟白底几乎一模一样。用 white 那套时，描边旁边那些半透明的抗锯齿像素
   亮度掉到 250 以下，被当成「不是底」，于是白底就顺着这些缝漏进狗身体里，
   把整只狗淹成透明的。snow 把门槛提到「彩度 < 8 且亮度 > 250」，
   只有真正的纯白才放行，狗身上的毛（亮度多在 250 以下）就拦住了。
   再配合下面「只留最大一块」，投影和水印这些零碎小块会一起丢掉。 */
const BACKDROP = {
  white: { sat: 42, lum: 45 },
  cream: { sat: 90, lum: 120 },
  snow: { sat: 8, lum: 250, largestOnly: true },
};

/* 哪几只走哪套判据。没写的按白底处理。 */
const BACKDROP_OF = {
  '萨摩耶': 'snow',
};

const GROUPS = {
  cat: [
    ['橘猫', 'vpet-cat-orange'],
    ['三花猫', 'vpet-cat-calico'],
    ['奶牛猫', 'vpet-cat-cow'],
    ['狸花猫', 'vpet-cat-tabby'],
  ],
  dog: [
    ['柴犬', 'vpet-dog-shiba'],
    ['柯基', 'vpet-dog-corgi'],
    ['腊肠', 'vpet-dog-dachshund'],
    ['萨摩耶', 'vpet-dog-samoyed'],
  ],
  turtle: [
    ['草龟', 'vpet-turtle-grass'],
    ['巴西龟', 'vpet-turtle-brazil'],
    ['陆龟', 'vpet-turtle-land'],
    ['鳄龟', 'vpet-turtle-snapper'],
  ],
  fish: [
    ['锦鲤', 'vpet-fish-koi'],
    ['孔雀鱼', 'vpet-fish-guppy'],
    ['斗鱼', 'vpet-fish-betta'],
    ['神仙鱼', 'vpet-fish-angelfish'],
  ],
  roach: [
    ['德国小蠊', 'vpet-roach-german'],
    ['美洲大蠊', 'vpet-roach-american'],
    ['澳洲大蠊', 'vpet-roach-australian'],
    ['黑胸大蠊', 'vpet-roach-smokybrown'],
  ],
  eagle: [
    ['白头海雕', 'vpet-eagle-bald'],
    ['金雕', 'vpet-eagle-golden'],
    ['红尾鵟', 'vpet-eagle-redtail'],
    ['苍鹰', 'vpet-eagle-goshawk'],
  ],
  dino: [
    ['霸王龙', 'vpet-dino-trex'],
    ['三角龙', 'vpet-dino-trike'],
    ['剑龙', 'vpet-dino-stego'],
    ['腕龙', 'vpet-dino-brachio'],
  ],
  // 黄皮：四个圆滚滚的小家伙，一张图一只
  huangpi: [
    ['奶蛙', 'vpet-huangpi-naia'],
    ['肥嘟嘟', 'vpet-huangpi-feidudu'],
    ['牛来', 'vpet-huangpi-niulai'],
    ['噜噜', 'vpet-huangpi-lulu'],
  ],
  // 蟑螂起飞：跟上面那四只趴着的一一对应，名字对得上就行
  fly: [
    ['德国小蠊（起飞', 'vpet-roach-german-fly'],
    ['美洲大蠊（起飞', 'vpet-roach-american-fly'],
    ['澳洲大蠊（起飞', 'vpet-roach-australian-fly'],
    ['黑胸大蠊（起飞', 'vpet-roach-smokybrown-fly'],
  ],
};

// 底色是奶油黄渐变的那组，判据跟白底不一样（见上面的 BACKDROP）
const CREAM = new Set(['huangpi']);

const MAX = 440;   // 最大边，够 200px 显示 + 高分屏

function cutout(cn, slug, backdrop) {
  const { w, h, data } = decodePNG(path.join(SRC, cn + '.png'));
  const cfg = BACKDROP[backdrop] || BACKDROP.white;

  // 1) 从四边往里“淹”：底色和投影/水印都算背景，碰到描边就停
  const bg = new Uint8Array(w * h);        // 1 = 背景
  const stack = [];
  const push = (x, y) => {
    const i = y * w + x;
    if (bg[i]) return;
    const p = i * 4, r = data[p], g = data[p + 1], b = data[p + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    if (!(sat < cfg.sat && lum > cfg.lum)) return;   // 彩色 / 很黑 → 是动物本体或描边
    bg[i] = 1;
    stack.push(i);
  };
  for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
  for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
  while (stack.length) {
    const i = stack.pop();
    const x = i % w, y = (i - x) / w;
    if (x > 0) push(x - 1, y);
    if (x < w - 1) push(x + 1, y);
    if (y > 0) push(x, y - 1);
    if (y < h - 1) push(x, y + 1);
  }

  /* 1b) 只留最大的一块。
     白狗跟白底分不干净时，狗身上偶尔还会剩下几个被围住的空洞，
     投影、水印则是一堆互不相连的小碎块。狗本体永远是最大那块，
     按连通块挑出来，碎块和空洞一起丢掉。 */
  if (cfg.largestOnly) {
    const label = new Int32Array(w * h).fill(-1);
    const sizes = [];
    const todo = [];
    for (let i = 0; i < w * h; i++) {
      if (bg[i] || label[i] >= 0) continue;
      const id = sizes.length;
      label[i] = id;
      todo.push(i);
      let n = 0;
      while (todo.length) {
        const j = todo.pop(); n++;
        const x = j % w, y = (j - x) / w;
        const nb = [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, y > 0 ? j - w : -1, y < h - 1 ? j + w : -1];
        for (const k of nb) {
          if (k < 0 || bg[k] || label[k] >= 0) continue;
          label[k] = id;
          todo.push(k);
        }
      }
      sizes.push(n);
    }
    let keep = sizes.length ? 0 : -1;
    for (let i = 1; i < sizes.length; i++) if (sizes[i] > sizes[keep]) keep = i;
    for (let i = 0; i < w * h; i++) if (!bg[i] && label[i] !== keep) bg[i] = 1;
  }

  // 2) 透明化 + 算内容范围
  let minx = w, miny = h, maxx = -1, maxy = -1;
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    if (bg[i]) { rgba[p + 3] = 0; continue; }
    rgba[p] = data[p]; rgba[p + 1] = data[p + 1]; rgba[p + 2] = data[p + 2]; rgba[p + 3] = 255;
    const x = i % w, y = (i - x) / w;
    if (x < minx) minx = x; if (x > maxx) maxx = x;
    if (y < miny) miny = y; if (y > maxy) maxy = y;
  }
  const cw = maxx - minx + 1, ch = maxy - miny + 1;
  const k = Math.max(cw, ch) / MAX;
  const ow = Math.max(1, Math.round(cw / k)), oh = Math.max(1, Math.round(ch / k));

  // 3) 缩小（按 alpha 加权，边缘不会发白）
  const out = Buffer.alloc(ow * oh * 4);
  for (let y = 0; y < oh; y++) {
    const sy0 = miny + Math.floor(y * ch / oh), sy1 = miny + Math.max(sy0 - miny + 1, Math.floor((y + 1) * ch / oh));
    for (let x = 0; x < ow; x++) {
      const sx0 = minx + Math.floor(x * cw / ow), sx1 = minx + Math.max(sx0 - minx + 1, Math.floor((x + 1) * cw / ow));
      let sa = 0, sr = 0, sg = 0, sb = 0, n = 0;
      for (let sy = sy0; sy < Math.min(sy1, miny + ch); sy++) {
        for (let sx = sx0; sx < Math.min(sx1, minx + cw); sx++) {
          const p = (sy * w + sx) * 4, a = rgba[p + 3];
          sa += a; sr += rgba[p] * a; sg += rgba[p + 1] * a; sb += rgba[p + 2] * a; n++;
        }
      }
      const o = (y * ow + x) * 4;
      if (sa === 0) { out[o + 3] = 0; continue; }
      out[o] = Math.round(sr / sa); out[o + 1] = Math.round(sg / sa); out[o + 2] = Math.round(sb / sa);
      out[o + 3] = Math.round(sa / n);
    }
  }

  const dst = path.join(OUT, slug + '.png');
  fs.writeFileSync(dst, encodePNG(ow, oh, out));
  console.log(cn, '→', slug + '.png', `${ow}×${oh}`, '内容范围', minx, miny, maxx, maxy);
  return { w: ow, h: oh };
}

const only = process.argv[2];
for (const [group, map] of Object.entries(GROUPS)) {
  if (only && only !== group) continue;
  for (const [cn, slug] of map) {
    cutout(cn, slug, BACKDROP_OF[cn] || (CREAM.has(group) ? 'cream' : 'white'));
  }
}
