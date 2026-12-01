/* 云养宠：数值规则测试。
   跑法：node tools/test-vpet.js
   验证：领养、饿/渴随时间下降、每天次数上限、升级、心情判断、坏数据不出错。 */
const path = require('path');
const v = require(path.join(__dirname, '..', 'vpet.js'));

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

const T0 = new Date('2026-10-23T10:00:00').getTime();
const H = 3600000;

/* ---------- 品种 ---------- */
ok(v.KINDS.length === 8, '八种动物：猫、狗、龟、鱼、蟑螂、鹰、恐龙、黄皮');
ok(v.KINDS.every((k) => k.variants.length === 4), '每种都有 4 个不同样子');
ok(v.KINDS.map((k) => k.id).join(',') === 'cat,dog,turtle,fish,roach,eagle,dino,huangpi', '种类顺序固定');
ok(v.KINDS.every((k) => k.variants.every((x) => x.defaultName)), '每个样子都有默认名字');

/* ---------- 领养 ---------- */
const cat = v.adopt('cat', 'orange', '', T0);
ok(cat && cat.name === '小橘', '不填名字就用默认名');
ok(cat.stats.food === 80 && cat.stats.water === 80, '刚来时状态是满的');
ok(cat.xp === 0 && cat.bond === 0, '刚来时 0 级、亲密度 0');
ok(v.adopt('cat', 'orange', '  小明  ', T0).name === '小明', '名字两边的空格会去掉');
ok(v.adopt('cat', 'orange', '一二三四五六七八九十十一', T0).name.length === 10, '名字最长 10 个字');
ok(v.adopt('dragon', 'x', 'x', T0) === null, '不认识的动物领养不了');
ok(v.adopt('cat', 'nonexistent', '', T0).variant === 'orange', '样子填错了就用第一个');

const s0 = v.summary(cat, T0);
ok(s0.on && s0.level === 1 && s0.stage === 1, '刚领养是 1 级幼崽');
ok(s0.stageName === '奶猫', '猫的幼崽叫奶猫');

/* ---------- 随时间变饿 ---------- */
const later = v.normalize(cat, T0 + 5 * H);
ok(later.stats.water < 80 && later.stats.food < 80, '过了 5 小时会饿会渴');
ok(later.stats.water < later.stats.food, '水掉得比食物快一点');
const far = v.normalize(cat, T0 + 100 * H);
ok(far.stats.food === 0 && far.stats.water === 0, '很久没回来，状态掉到 0');
ok(far.stats.mood >= 0, '心情不会变成负数');
const back = v.normalize(cat, T0 - 3 * H);
ok(back.stats.food === 80, '电脑时钟往回拨也不会倒着长');

/* ---------- 喂食 / 喝水 / 玩耍 ---------- */
const hungry = v.normalize(cat, T0 + 8 * H);
const rFeed = v.act(hungry, 'feed', T0 + 8 * H);
ok(rFeed.ok && rFeed.state.stats.food > v.normalize(cat, T0 + 8 * H).stats.food, '喂食能把食物补上来');
ok(rFeed.gain > 0, '照顾会给成长值');
ok(rFeed.state.counts.feed === 1, '喂食次数记下来了');

// 吃饱了会先拦（full）；次数上限（cap）用「摸摸」验证，它不会因为满而提前拦
let cur = rFeed.data;
for (let i = 0; i < 12; i++) {
  const rr = v.act(cur, 'pet', T0 + 8 * H);
  if (rr.data) cur = rr.data;
}
const overPet = v.act(cur, 'pet', T0 + 8 * H);
ok(overPet.ok === false && overPet.reason === 'cap', '一天照顾太多次会被拦下');
ok(/明天/.test(overPet.msg), '拦下时说人话，告诉明天再来');

// 吃饱了再喂也拦
let full = v.adopt('dog', 'shiba', '', T0);
for (let i = 0; i < 2; i++) full = v.act(full, 'feed', T0).data;
const fullAgain = v.act(full, 'feed', T0);
ok(!fullAgain.ok, '已经很饱了，不会硬塞');

// 饿了渴了不让玩
const weak = v.normalize(cat, T0 + 40 * H);
const weakPlay = v.act(weak, 'play', T0 + 40 * H);
ok(!weakPlay.ok && weakPlay.reason === 'needs', '饿着渴着不让玩，会先让你喂它');

// 玩耍会消耗
let playBase = v.adopt('cat', 'orange', '', T0);
playBase.stats.food = 60; playBase.stats.water = 60;
const played = v.act(playBase, 'play', T0);
ok(played.data.stats.food < 60 && played.data.stats.water < 60, '玩耍会消耗食物和水');
ok(played.data.stats.mood > 85, '玩耍让心情变好');

/* ---------- 成长 ---------- */
let grow = v.adopt('cat', 'orange', '', T0);
let day = T0;
let levels = 0;
for (let d = 0; d < 60; d++) {
  day = T0 + d * 24 * H;
  for (const a of ['feed', 'water', 'play', 'pet', 'clean', 'feed', 'water', 'play', 'pet', 'clean']) {
    const r = v.act(grow, a, day);
    if (r.data) grow = r.data;
    if (r.levelUp) levels++;
  }
}
const grown = v.summary(grow, day);
ok(grown.level > 1, '每天照顾会升级');
ok(levels > 0, '升级事件会报出来');
ok(grown.stage >= 3, '等级上去之后形态会变（阶段提高）');
ok(grown.stageName === '大猫' || grown.stageName === '猫老大' || grown.stageName === '少年猫', '长大后的称呼跟着变');

// 每天成长值有上限，猛点也不会一天满级
let spam = v.adopt('cat', 'orange', '', T0);
for (let i = 0; i < 40; i++) {
  const r = v.act(spam, 'pet', T0);
  if (r.data) spam = r.data;
}
ok(spam.xp <= v.DAILY_XP_CAP, `一天靠照顾最多拿 ${v.DAILY_XP_CAP} 点成长值`);
ok(v.levelInfo(spam.xp).level <= 2, '狂点一天也升不了几级');

/* ---------- 连续天数 ---------- */
let streak = v.adopt('cat', 'orange', '', T0);
streak = v.act(streak, 'feed', T0).data;
streak = v.act(streak, 'feed', T0 + 24 * H).data;
streak = v.act(streak, 'feed', T0 + 48 * H).data;
ok(streak.streak === 3, '连着三天照顾，连续天数 +1');
streak = v.act(streak, 'feed', T0 + 72 * H).data;
ok(streak.streak === 4, '第四天接着照顾，连续天数继续加');
streak = v.act(streak, 'feed', T0 + 120 * H).data;
ok(streak.streak === 1, '隔了一整天没来，连续天数从头算');

/* ---------- 心情 ---------- */
const mk = (patch) => {
  const s = v.adopt('cat', 'orange', '', T0);
  Object.assign(s.stats, patch);
  return s;
};
const noon = new Date('2026-10-23T14:00:00').getTime();
const night = new Date('2026-10-23T23:30:00').getTime();
ok(v.moodOf(mk({ food: 90, water: 90, mood: 90, clean: 90 }), noon) === 'happy', '吃饱喝足心情好');
ok(v.moodOf(mk({ water: 20 }), noon) === 'thirsty', '水少了先喊渴');
ok(v.moodOf(mk({ food: 20 }), noon) === 'hungry', '食物少了喊饿');
ok(v.moodOf(mk({ clean: 10 }), noon) === 'dirty', '脏了会提醒');
ok(v.moodOf(mk({ food: 90, water: 90, mood: 90, clean: 90 }), night) === 'sleepy', '晚上会困');
ok(v.moodOf(mk({ mood: 20, food: 90, water: 90 }), noon) === 'sad', '心情低了会闷闷的');

/* ---------- 坏数据 ---------- */
ok(v.normalize(null) === null, '空数据不会崩');
ok(v.normalize({ species: 'dragon' }) === null, '不认识的动物当成没养');
const broken = v.normalize({ species: 'cat', stats: { food: 999, water: -50, mood: 'x' } }, T0);
ok(broken.stats.food <= 100 && broken.stats.water >= 0, '数值超出范围会被夹回来');
ok(Number.isFinite(broken.stats.mood), '乱填的数值不会变成 NaN');
const old = v.normalize({ species: 'fish', variant: 'gold', name: '泡泡', stats: { food: 50 } }, T0);
ok(old.counts.feed === 0 && old.xp === 0, '缺字段的老数据会补默认值');
ok(v.summary(null).on === false, '没养的时候状态是 off');

/* ---------- 各品种都能跑 ---------- */
for (const k of v.KINDS) {
  const a = v.adopt(k.id, k.variants[1].id, '', T0);
  const r = v.act(a, 'pet', T0);
  ok(r.ok && r.state.on, `${k.name}能正常照顾`);
}
ok(v.stageName('fish', 5) === '鱼王', '鱼长大叫鱼王');
ok(v.stageName('turtle', 5) === '龟仙人', '龟长大叫龟仙人');
ok(v.stageName('roach', 5) === '蟑螂大王', '蟑螂长大叫蟑螂大王');
ok(v.stageName('roach', 1) === '小蟑螂', '蟑螂幼崽叫小蟑螂');
ok(v.adopt('roach', 'german', '', T0).name === '小德', '蟑螂不填名字用默认名');
ok(v.stageName('eagle', 1) === '雏鹰' && v.stageName('eagle', 5) === '天空之王', '鹰从小到大有自己的称呼');
ok(v.stageName('dino', 1) === '小奶龙' && v.stageName('dino', 5) === '远古霸主', '恐龙从小到大有自己的称呼');
ok(v.stageName('huangpi', 1) === '小黄皮' && v.stageName('huangpi', 5) === '黄皮大王', '黄皮从小到大有自己的称呼');
ok(v.adopt('huangpi', 'feidudu', '', T0).name === '嘟嘟', '肥嘟嘟不填名字用默认名');
ok(v.adopt('turtle', 'snapper', '', T0).name === '小鳄', '鳄龟不填名字用默认名');
ok(v.normalize({ species: 'turtle', variant: 'star' }, T0).variant === 'snapper', '老存档里的星点龟会自动变成鳄龟');
ok(v.adopt('cat', 'tabby', '', T0).name === '狸狸', '狸花猫不填名字用默认名');
ok(v.normalize({ species: 'cat', variant: 'grey' }, T0).variant === 'tabby', '老存档里的灰蓝猫会自动变成狸花猫');
ok(v.adopt('dog', 'samoyed', '', T0).name === '雪球', '萨摩耶不填名字用默认名');
ok(v.normalize({ species: 'dog', variant: 'cow' }, T0).variant === 'dachshund', '老存档里的奶牛狗会自动变成腊肠犬');
ok(v.adopt('fish', 'angelfish', '', T0).name === '神仙', '神仙鱼不填名字用默认名');
ok(v.normalize({ species: 'fish', variant: 'gold' }, T0).variant === 'koi', '老存档里的金鱼会自动变成锦鲤');
ok(v.adopt('roach', 'smokybrown', '', T0).name === '黑黑', '黑胸大蠊不填名字用默认名');
ok(v.adopt('eagle', 'redtail', '', T0).name === '红尾', '红尾鵟不填名字用默认名');
ok(v.normalize({ species: 'eagle', variant: 'harpy' }, T0).variant === 'redtail', '老存档里的角雕会自动变成红尾鵟');
ok(v.adopt('dino', 'stego', '', T0).name === '剑剑', '恐龙的样子没换，名字照旧');
ok(v.adopt('eagle', 'bald', '', T0).name === '小白', '鹰不填名字用默认名');
ok(v.adopt('dino', 'trex', '', T0).name === '小霸', '恐龙不填名字用默认名');
ok(v.adopt('eagle', 'golden', '', T0).variant === 'golden', '鹰的不同样子能选中');
ok(v.adopt('dino', 'brachio', '', T0).variant === 'brachio', '恐龙的不同样子能选中');
ok(v.bondTier(0) === '刚认识' && v.bondTier(200) === '形影不离', '亲密度分档');
ok(v.KINDS.every((k) => Array.isArray(v.REACTIONS.pet[k.id]) && v.REACTIONS.pet[k.id].length > 0), '每种动物被摸都有自己的台词');

/* ---------- 连点彩蛋：牛来被连着戳够数会喊「妈妈～」 ---------- */
// 连着戳（每 0.8 秒一下）：第 4 下、第 8 下各喊一次，其余还是普通台词
let nk = v.adopt('huangpi', 'niulai', '牛来', T0);
const fast = [];
for (let i = 1; i <= 8; i++) {
  const r = v.act(nk, 'pet', T0 + i * 800);
  fast.push(r.msg);
  if (r.data) nk = r.data;
}
ok(fast[3] === '妈妈～' && fast[7] === '妈妈～', '牛来连点第 4、8 下会喊「妈妈～」');
ok(fast.filter((m) => m === '妈妈～').length === 2, '普通台词里不会混进「妈妈～」');

// 慢慢戳（每 5 秒一下）：中间断了就从头数，凑不满
let sk = v.adopt('huangpi', 'niulai', '牛来', T0);
const slow = [];
for (let i = 1; i <= 8; i++) {
  const r = v.act(sk, 'pet', T0 + i * 5000);
  slow.push(r.msg);
  if (r.data) sk = r.data;
}
ok(slow.every((m) => m !== '妈妈～'), '隔太久才点一下，不会触发');

// 黄皮的别的样子、别的动物都不触发
let lk = v.adopt('huangpi', 'lulu', '噜噜', T0);
let hitOther = false;
for (let i = 1; i <= 8; i++) {
  const r = v.act(lk, 'pet', T0 + i * 500);
  if (r.msg === '妈妈～') hitOther = true;
  if (r.data) lk = r.data;
}
ok(!hitOther, '只有牛来会喊，噜噜不会');

/* ---------- 连点彩蛋：肥嘟嘟和奶蛙各说各的 ---------- */
// 戳 4 下（每 0.8 秒一下），第 4 下该冒彩蛋
function pokeFour(species, variant) {
  let st = v.adopt(species, variant, '', T0);
  const out = [];
  for (let i = 1; i <= 4; i++) {
    const r = v.act(st, 'pet', T0 + i * 800);
    out.push(r.msg);
    if (r.data) st = r.data;
  }
  return out;
}

const fd = pokeFour('huangpi', 'feidudu');
ok(fd[3] === '你的胆子真是肥嘟嘟的~', '肥嘟嘟连点 4 下会说「你的胆子真是肥嘟嘟的~」');
ok(!fd.slice(0, 3).includes('你的胆子真是肥嘟嘟的~'), '肥嘟嘟前 3 下不会提前说彩蛋');

const nw = pokeFour('huangpi', 'naia');
ok(nw[3] === '哈哈哈哈哈哈哈哈哈哈', '奶蛙连点 4 下会「哈哈哈哈哈哈哈哈哈哈」');
ok(!nw.slice(0, 3).includes('哈哈哈哈哈哈哈哈哈哈'), '奶蛙前 3 下不会提前说彩蛋');

// 彩蛋台词不会串到别的宠物身上
let crossHit = false;
for (const k of v.KINDS) {
  for (const va of k.variants) {
    if (k.id === 'huangpi' && ['niulai', 'feidudu', 'naia'].includes(va.id)) continue;
    let st = v.adopt(k.id, va.id, '', T0);
    for (let i = 1; i <= 8; i++) {
      const r = v.act(st, 'pet', T0 + i * 600);
      if (/肥嘟嘟的|哈哈哈哈/.test(r.msg)) crossHit = true;
      if (r.data) st = r.data;
    }
  }
}
ok(!crossHit, '别的宠物不会冒出肥嘟嘟 / 奶蛙的彩蛋');

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
