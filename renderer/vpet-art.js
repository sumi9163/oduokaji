/* ============================================================
   云养宠：宠物形象
   ------------------------------------------------------------
   全部用桌面「云养宠素材」里的手绘图。
   原图没动过，程序里用的是抠掉白底和投影后的版本（在 assets/ 里，
   由 tools/make-pet-art.js 生成）。

   用法：
     petArt.svg('cat', 'orange', 3, 'happy')   → 一段 HTML
     petArt.thumb('cat', 'orange')             → 领养页的小头像

   静态图片没法换表情，心情就用旁边的小装饰表示：
   开心时身体两侧冒星星、困了飘 z、脏了有小灰点、饿/渴/难过冒小叹气。
   小装饰都放在身体外面，不压脸。
   小时候整体小一点，长大慢慢放大。
   ============================================================ */

(function () {
  /* ---------- 每个样子对应哪张图 ----------
     宽高要和 assets 里的 PNG 一致；重新抠图后跑一下
     `node tools/make-pet-art.js` 会打印新的尺寸，照着改这里。
     成年的图最长边是 440。 */
  const PHOTO = {
    cat: {
      orange: { file: 'vpet-cat-orange.png', w: 435, h: 440 },
      calico: { file: 'vpet-cat-calico.png', w: 394, h: 440 },
      cow:    { file: 'vpet-cat-cow.png',    w: 440, h: 406 },
      tabby:  { file: 'vpet-cat-tabby.png',  w: 438, h: 440 },
    },
    dog: {
      shiba:     { file: 'vpet-dog-shiba.png',     w: 356, h: 440 },
      corgi:     { file: 'vpet-dog-corgi.png',     w: 410, h: 440 },
      dachshund: { file: 'vpet-dog-dachshund.png', w: 440, h: 375 },
      samoyed:   { file: 'vpet-dog-samoyed.png',   w: 378, h: 440 },
    },
    turtle: {
      grass:   { file: 'vpet-turtle-grass.png',   w: 440, h: 310 },
      brazil:  { file: 'vpet-turtle-brazil.png',  w: 440, h: 299 },
      land:    { file: 'vpet-turtle-land.png',    w: 440, h: 350 },
      snapper: { file: 'vpet-turtle-snapper.png', w: 440, h: 296 },
    },
    fish: {
      koi:       { file: 'vpet-fish-koi.png',       w: 440, h: 312 },
      guppy:     { file: 'vpet-fish-guppy.png',     w: 440, h: 301 },
      betta:     { file: 'vpet-fish-betta.png',     w: 440, h: 332 },
      angelfish: { file: 'vpet-fish-angelfish.png', w: 373, h: 440 },
    },
    roach: {
      german:     { file: 'vpet-roach-german.png',     w: 331, h: 440 },
      american:   { file: 'vpet-roach-american.png',   w: 374, h: 440 },
      australian: { file: 'vpet-roach-australian.png', w: 397, h: 440 },
      smokybrown: { file: 'vpet-roach-smokybrown.png', w: 368, h: 440 },
    },
    eagle: {
      bald:     { file: 'vpet-eagle-bald.png',     w: 440, h: 369 },
      golden:   { file: 'vpet-eagle-golden.png',   w: 440, h: 404 },
      redtail:  { file: 'vpet-eagle-redtail.png',  w: 440, h: 243 },
      goshawk:  { file: 'vpet-eagle-goshawk.png',  w: 440, h: 355 },
    },
    dino: {
      trex:    { file: 'vpet-dino-trex.png',    w: 440, h: 439 },
      trike:   { file: 'vpet-dino-trike.png',   w: 440, h: 408 },
      stego:   { file: 'vpet-dino-stego.png',   w: 440, h: 316 },
      brachio: { file: 'vpet-dino-brachio.png', w: 440, h: 440 },
    },
    huangpi: {
      naia:    { file: 'vpet-huangpi-naia.png',    w: 264, h: 440 },
      feidudu: { file: 'vpet-huangpi-feidudu.png', w: 252, h: 440 },
      niulai:  { file: 'vpet-huangpi-niulai.png',  w: 310, h: 440 },
      lulu:    { file: 'vpet-huangpi-lulu.png',    w: 352, h: 440 },
    },
  };

  /* ---------- 起飞的样子 ----------
     蟑螂趴着的那张是竖着的（俯视），张开翅膀起飞那张是横着的。
     两张图的长宽比完全不一样，硬塞进同一个框里会一大一小，
     所以起飞时单独换一套摆放参数（见 LAYOUT 里的 fly）。 */
  const FLY = {
    roach: {
      german:     { file: 'vpet-roach-german-fly.png',     w: 440, h: 277 },
      american:   { file: 'vpet-roach-american-fly.png',   w: 440, h: 319 },
      australian: { file: 'vpet-roach-australian-fly.png', w: 440, h: 367 },
      smokybrown: { file: 'vpet-roach-smokybrown-fly.png', w: 440, h: 317 },
    },
  };

  /* ---------- 每种动物的摆放 ----------
     from   幼崽是成年大小的几成，长大慢慢放到 1
     ground 脚底 / 底部落在哪条线上（画面是 120×120）
     shadow 地上的影子有多宽（0 = 不画影子，比如浮在水里的鱼）
     scale  整体再放大几成。默认 1，只有「看着比同尺寸的别人小」的才加：
            蟑螂身体细、触角占地方，框子跟猫一样大，看着却瘦一圈
     big    再乘几倍。恐龙画得小，三倍才看得清。自己养的那只和来串门的
            恐龙都算，站一块儿才一样高；领养页的小头像不算（框子本来就小） */
  const LAYOUT = {
    cat:    { from: 0.72, ground: 106, shadow: 0.72 },
    dog:    { from: 0.70, ground: 106, shadow: 0.76 },
    turtle: { from: 0.62, ground: 106, shadow: 0.84 },
    fish:   { from: 0.68, ground: 96,  shadow: 0 },
    // 蟑螂是竖着俯视的细长形状，按高度缩放本来就显得瘦小，
    // 小时候再缩到 62% 就几乎看不见了，所以幼崽起点抬高一些
    roach:  { from: 0.76, ground: 106, shadow: 0.80, scale: 1.12 },
    eagle:  { from: 0.68, ground: 100, shadow: 0.68 },
    dino:   { from: 0.66, ground: 106, shadow: 0.80, big: 3 },
    // 黄皮这四只画得又高又圆（图是竖的，宽只有猫的六成），按框子等比缩下来
    // 只有猫的三分之二宽，所以跟蟑螂一样整体抬一成，不然放在院子里像四个小挂件。
    // 抬高之后头顶会稍微探出画框，跟蟑螂一样，fitPet() 会兜底收回来。
    // big 1.8 倍：黄皮本来就是这几只里画得最小的，放大才跟猫狗差不多显眼；
    // 一开始是两倍，看着有点压场面（比猫高出一倍多），后来收小了一点点。
    // 窗口太矮时 fitPet() 会自动等比收回来，不会顶出画面
    huangpi: { from: 0.70, ground: 106, shadow: 0.74, scale: 1.10, big: 1.8 },
  };

  /* ---------- 起飞时怎么摆 ----------
     起飞那张图是横着的（翅膀张开了），跟趴着那张竖图长宽比差很远，
     用同一套参数会一大一小，所以单独一套：
     ground 88 —— 脚在框子里偏下一点，图本身还是待在框里；
     shadow 缩到 .42 —— 飞起来了，影子就该小一圈。
     「飞到画面上面」不在这儿做，而是整只连框一起往上提
     （见 vpet.js 的 liftFly）。在这里抬 ground 的话，图会顶出框外，
     fitPet() 又会按头顶的气泡位把它缩回去，窗口一矮就缩成一小团。 */
  const FLY_LAYOUT = {
    // scale 跟趴着那张保持一致，不然一起飞就忽然变小一圈
    roach: { from: 0.74, ground: 88, shadow: 0.42, scale: 1.12 },
  };

  // 成年的最大占位，宽高都留点余量，别顶到场景边上
  const BOX = { w: 112, h: 102 };

  /* ---------- 心情小装饰 ----------
     s 是放大倍数：恐龙整体放大了三倍，小装饰也得跟着放大，
     不然一只大恐龙旁边挂着芝麻大的星星。 */
  // 小脏点（脏了才画）
  function dirt(cx, cy, mood, color, s = 1) {
    if (mood !== 'dirty') return '';
    const c = color || 'rgba(110,90,70,.45)';
    return `<circle cx="${cx - 10 * s}" cy="${cy}" r="${2.4 * s}" fill="${c}"/>` +
           `<circle cx="${cx + 8 * s}" cy="${cy + 4 * s}" r="${1.8 * s}" fill="${c}"/>` +
           `<circle cx="${cx + 13 * s}" cy="${cy - 5 * s}" r="${1.5 * s}" fill="${c}"/>`;
  }

  // 困了的小 z
  function zzz(x, y, mood, s = 1) {
    if (mood !== 'sleepy') return '';
    return `<text x="${x}" y="${y}" font-size="${12 * s}" fill="#8a7f9a" opacity=".75" font-family="system-ui, sans-serif">z</text>` +
           `<text x="${x + 9 * s}" y="${y - 10 * s}" font-size="${9 * s}" fill="#8a7f9a" opacity=".6" font-family="system-ui, sans-serif">z</text>`;
  }

  // 一颗小星星
  function star(cx, cy, r, opacity) {
    return `<path d="M${cx} ${cy - r} l${r * 0.34} ${r * 0.66} ${r * 0.72} ${r * 0.1} ` +
      `-${r * 0.52} ${r * 0.5} ${r * 0.16} ${r * 0.72} -${r * 0.7} -${r * 0.38} ` +
      `-${r * 0.7} ${r * 0.38} ${r * 0.16} -${r * 0.72} -${r * 0.52} -${r * 0.5} ` +
      `${r * 0.72} -${r * 0.1} Z" fill="#f6c86a" opacity="${opacity}"/>`;
  }

  /* ---------- 画一只 ----------
     照片版不拼进 SVG（有些地方 <image> 读不到本地文件），
     改成一张普通图片 + 一层透明 SVG 专门画心情小装饰。 */
  function photo(species, img, stage, mood, big, fly) {
    // 起飞时换一套摆放：脚离地、影子变小（见上面的 FLY_LAYOUT）
    const cfg = (fly && FLY_LAYOUT[species]) || LAYOUT[species] || LAYOUT.cat;

    const t = (stage - 1) / 4;                 // 0 = 幼崽，1 = 成年
    // 先按最大占位等比缩放，再乘一个“长大”的系数
    // 最后乘整体微调：只给那些「框子一样大、看着却小」的动物用
    // big 是「自己养的这只」额外的倍数（恐龙三倍），来访和头像都不传
    const grow = big ? (cfg.big || 1) : 1;
    const fit = Math.min(BOX.w / img.w, BOX.h / img.h) *
                (cfg.from + t * (1 - cfg.from)) * (cfg.scale || 1) * grow;
    const w = img.w * fit;
    const h = img.h * fit;
    const x = 60 - w / 2;
    const y = cfg.ground - h;

    const d = grow;                             // 小装饰跟着放大的倍数
    let fx = '';
    if (mood === 'sleepy') fx += zzz(x + w * 0.86, y + 14 * d, mood, d);
    if (mood === 'dirty') fx += dirt(60, y + h * 0.44, mood, 'rgba(90,80,60,.45)', d);
    if ((mood === 'hungry' || mood === 'thirsty' || mood === 'sad') && d <= 1) {
      /* 叹气的小弯：整个放在身体轮廓的左边外面，跟开心时的星星一个道理。
         以前是从图上「往右 8%」起笔的，猫、狗这种正脸坐着的，
         那一截正好压在脸上，看着像脸上挂了一条灰线。
         现在从轮廓左缘外面起笔、再往左飘，笔画的右端（算上圆头）
         离图还有 d 那么远，压不到身上。

         自己养的那只放大画的（恐龙三倍、黄皮 1.8 倍）不画：它们的图
         比画框大一大圈，最后是 fitPet() 按窗口收回去的，小装饰这一层
         不会跟着收，画出来会跑到画面边角上，离宠物老远挂一条灰线。
         这几种本来就看不着（以前那条也是跑到画面外面去了）。
         来串门的恐龙不算放大，照常画。 */
      const sx = x - 2 * d;
      const sy = y + h * 0.22;
      fx += `<path d="M${sx} ${sy} q${-3 * d} ${-5 * d} ${-7 * d} ${-2 * d}" fill="none" stroke="#8a7f9a" stroke-width="${2 * d}" stroke-linecap="round" opacity=".55"/>`;
    }
    if (mood === 'happy') {
      // 星星放在身体两侧的空处，别压在脸上
      fx += star(x - 6 * d, y + h * 0.34, 4.6 * d, 0.85) +
            star(x + w + 6 * d, y + h * 0.46, 3.6 * d, 0.7);
    }

    const pct = (n) => (n / 120 * 100).toFixed(3) + '%';
    // data-* 存一份原始尺寸：窗口太小、放不下的时候，
    // vpet.js 的 fitPet() 会照着这份原始值等比收回来
    const shadow = cfg.shadow
      ? `<span class="vp-photo-shadow" data-w="${(w * cfg.shadow).toFixed(2)}" ` +
        `style="width:${pct(w * cfg.shadow)}"></span>`
      : '';
    return `<span class="vp-photo">` +
      `<span class="vp-photo-box">` +
      shadow +
      `<img class="vp-photo-img" src="../assets/${img.file}" alt="" draggable="false" ` +
        `data-l="${x.toFixed(2)}" data-t="${y.toFixed(2)}" data-w="${w.toFixed(2)}" data-h="${h.toFixed(2)}" ` +
        `style="left:${pct(x)};top:${pct(y)};width:${pct(w)};height:${pct(h)}">` +
      `<svg class="vp-photo-fx" viewBox="0 0 120 120" preserveAspectRatio="none" aria-hidden="true">${fx}</svg>` +
      `</span></span>`;
  }

  /* 对外：给一段 HTML（照片版自己就是一段 HTML，外面套一层带 vp-bob 的壳）
     opts.big  = true 表示这是「自己养的这只」，会按 LAYOUT 里的 big 放大
     opts.fly  = true 表示这会儿是起飞的样子（现在只有蟑螂有这张图）。
                 品种没有起飞图时，悄悄退回趴着的那张，不会画成空白 */
  function svg(species, variant, stage, mood, opts) {
    const table = PHOTO[species] || PHOTO.cat;
    const flying = !!(opts && opts.fly && FLY[species]);
    let img;
    if (flying) {
      const ft = FLY[species];
      img = ft[variant] || ft[Object.keys(ft)[0]];
    } else {
      img = table[variant] || table[Object.keys(table)[0]];
    }
    const st = Math.max(1, Math.min(5, stage || 1));
    const m = mood || 'normal';
    const cls = (opts && opts.cls) || 'vp-svg';
    const body = photo(species, img, st, m, !!(opts && opts.big), flying)
      .replace('<span class="vp-photo">',
        `<span class="${cls} vp-photo vp-bob${flying ? ' vp-fly' : ''}">`);
    return body;
  }

  // 这个品种有没有起飞的样子（现在只有蟑螂）
  function canFly(species) {
    return !!FLY[species];
  }

  // 领养页的小头像：直接用成年大小，缩略图里才看得清
  function thumb(species, variant) {
    return svg(species, variant, 5, 'happy', { cls: 'vp-svg vp-thumb' });
  }

  // 这个品种是不是要放大画（恐龙三倍、黄皮 1.8 倍）。来串门的客人也照这个算，
  // 不然一只小的站在大的旁边，看着像它儿子
  function isBig(species) {
    const cfg = LAYOUT[species];
    return !!(cfg && cfg.big && cfg.big > 1);
  }

  window.petArt = { svg, thumb, PHOTO, FLY, isBig, canFly };
})();
