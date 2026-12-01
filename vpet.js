/* ============================================================
   云养宠：数据与规则（不画界面）
   ------------------------------------------------------------
   选一种动物、挑一个样子，每天喂食喂水、陪它玩。
   这里只管「数值怎么变」：饿得快不快、喂一次加多少、几级长大。
   界面在 renderer/vpet* 里，画法见 renderer/vpet-art.js。

   所有数据只存在自己电脑上，不联网。
   ============================================================ */

const KINDS = [
  {
    id: 'cat', name: '猫',
    variants: [
      { id: 'orange', name: '橘猫', defaultName: '小橘' },
      { id: 'calico', name: '三花猫', defaultName: '花花' },
      { id: 'cow', name: '奶牛猫', defaultName: '奶牛' },
      { id: 'tabby', name: '狸花猫', defaultName: '狸狸' },
    ],
  },
  {
    id: 'dog', name: '狗',
    variants: [
      { id: 'shiba', name: '柴犬', defaultName: '柴柴' },
      { id: 'corgi', name: '柯基', defaultName: '短腿' },
      { id: 'dachshund', name: '腊肠犬', defaultName: '长长' },
      { id: 'samoyed', name: '萨摩耶', defaultName: '雪球' },
    ],
  },
  {
    id: 'turtle', name: '龟',
    variants: [
      { id: 'grass', name: '草龟', defaultName: '慢慢' },
      { id: 'brazil', name: '巴西龟', defaultName: '绿绿' },
      { id: 'land', name: '陆龟', defaultName: '壳壳' },
      { id: 'snapper', name: '鳄龟', defaultName: '小鳄' },
    ],
  },
  {
    id: 'fish', name: '鱼',
    variants: [
      { id: 'koi', name: '锦鲤', defaultName: '锦鲤' },
      { id: 'guppy', name: '孔雀鱼', defaultName: '孔雀' },
      { id: 'betta', name: '斗鱼', defaultName: '蓝蓝' },
      { id: 'angelfish', name: '神仙鱼', defaultName: '神仙' },
    ],
  },
  {
    id: 'roach', name: '蟑螂',
    variants: [
      { id: 'german', name: '德国小蠊', defaultName: '小德' },
      { id: 'american', name: '美洲大蠊', defaultName: '大美' },
      { id: 'australian', name: '澳洲大蠊', defaultName: '小澳' },
      { id: 'smokybrown', name: '黑胸大蠊', defaultName: '黑黑' },
    ],
  },
  {
    id: 'eagle', name: '鹰',
    variants: [
      { id: 'bald', name: '白头海雕', defaultName: '小白' },
      { id: 'golden', name: '金雕', defaultName: '金金' },
      { id: 'redtail', name: '红尾鵟', defaultName: '红尾' },
      { id: 'goshawk', name: '苍鹰', defaultName: '小苍' },
    ],
  },
  {
    id: 'dino', name: '恐龙',
    variants: [
      { id: 'trex', name: '霸王龙', defaultName: '小霸' },
      { id: 'trike', name: '三角龙', defaultName: '三角' },
      { id: 'stego', name: '剑龙', defaultName: '剑剑' },
      { id: 'brachio', name: '腕龙', defaultName: '腕腕' },
    ],
  },
  {
    // 黄皮：四个圆滚滚的小家伙，不是真实物种，就按它们自己的名字叫
    id: 'huangpi', name: '黄皮',
    variants: [
      { id: 'naia', name: '奶蛙', defaultName: '奶蛙' },
      { id: 'feidudu', name: '肥嘟嘟', defaultName: '嘟嘟' },
      { id: 'niulai', name: '牛来', defaultName: '牛来' },
      { id: 'lulu', name: '噜噜', defaultName: '噜噜' },
    ],
  },
];

/* 五个成长阶段，按等级分 */
const STAGE_NAMES = {
  cat: ['奶猫', '小猫咪', '少年猫', '大猫', '猫老大'],
  dog: ['奶狗', '小狗狗', '少年狗', '大狗', '狗王'],
  turtle: ['小龟', '小乌龟', '半大龟', '大乌龟', '龟仙人'],
  fish: ['鱼苗', '小鱼', '少年鱼', '大鱼', '鱼王'],
  roach: ['小蟑螂', '蟑螂崽', '半大蟑螂', '大蟑螂', '蟑螂大王'],
  eagle: ['雏鹰', '小鹰', '少年鹰', '大鹰', '天空之王'],
  dino: ['小奶龙', '小恐龙', '少年龙', '大恐龙', '远古霸主'],
  huangpi: ['小黄皮', '圆滚滚', '胖乎乎', '大团子', '黄皮大王'],
};

/* 升到下一级需要的累计成长值（12 级封顶） */
const XP_STEPS = [0, 40, 100, 180, 280, 400, 540, 700, 880, 1080, 1300, 1550];
const DAILY_XP_CAP = 80;      // 每天最多靠照顾拿到这么多，防止猛点
const MAX_OFFLINE_H = 36;     // 离开再久，最多按 36 小时算饿，别一回来全归零

const ACTIONS = {
  feed:  { cap: 5,  xp: 8,  bond: 1 },
  water: { cap: 8,  xp: 6,  bond: 1 },
  play:  { cap: 6,  xp: 10, bond: 2 },
  pet:   { cap: 10, xp: 5,  bond: 2 },
  clean: { cap: 4,  xp: 7,  bond: 1 },
};

/* 每小时掉多少。按一天来看：水掉得最快，所以每天都得回来添水。 */
const DECAY = { food: 3.2, water: 3.8, mood: 1.6, clean: 1.2 };

const REACTIONS = {
  feed: ['好吃！', '谢谢，吃饱啦～', '这个我喜欢！', '再来一口～'],
  water: ['咕嘟咕嘟～', '水好甜！', '喝完啦～'],
  play: ['再来一次！', '好玩好玩！', '跑起来～'],
  pet: {
    cat: ['呼噜呼噜～', '好舒服～', '再摸摸嘛'],
    dog: ['尾巴都摇起来啦～', '好开心！', '蹭蹭你～'],
    turtle: ['把头伸过来蹭你的手～', '眯起眼睛了～', '壳壳让你摸'],
    fish: ['泡泡吐得更多了～', '游过来蹭蹭～', '尾巴摆了摆'],
    roach: ['触角碰了碰你的手指～', '爬到你手心里了～', '六条腿都在晃～'],
    eagle: ['用脑袋蹭了蹭你的手～', '羽毛都蓬起来了～', '轻轻啄了你一下～'],
    dino: ['尾巴摇了摇，把你扫了个趔趄～', '用大脑袋顶了顶你～', '开心得直哼哼～'],
    huangpi: ['整只软塌塌地摊在你手上～', '抖了抖，肉肉在晃～', '往你手心里拱了拱～'],
  },
  clean: ['干干净净！', '身上香香的～', '亮晶晶的！'],
};

/* 连点彩蛋：连着戳够几下，某几个小家伙会冒一句自己的台词。
   连着戳 = 两下之间不超过 gap 毫秒，中间停久了就从头数。
   数满一次说一句，然后归零重数 —— 不然戳到第十下也只会说那一次。
   这个次数只放在内存里，不写存档：它记的是「手速」，关掉程序就该忘掉，
   而且存档里多两个字段，老版本读回来还得再兼容一遍。

   键是「种类-样子」，只有列在这儿的才有彩蛋，其余的照旧随机撒娇。
   次数没写的默认 4 下，间隔没写的默认 2.5 秒。 */
const POKE_GAP = 2500;
const POKE_NEED = 4;
const POKE_LINES = {
  'huangpi-niulai': '妈妈～',
  'huangpi-feidudu': '你的胆子真是肥嘟嘟的~',
  'huangpi-naia': '哈哈哈哈哈哈哈哈哈哈',
};
let pokeN = 0;
let pokeAt = 0;
let pokeKey = '';      // 上一句彩蛋是给谁的，换宠物要重新数

function resetPoke() {
  pokeN = 0;
  pokeAt = 0;
  pokeKey = '';
}

/* 摸一下该说什么。连点够数时插一句彩蛋台词，其余照旧随机 */
function petLine(st, now) {
  const key = `${st.species}-${st.variant}`;
  const line = POKE_LINES[key];
  if (!line) {
    resetPoke();
    return pick(REACTIONS.pet[st.species] || REACTIONS.pet.cat);
  }
  // 数到一半换了一只，别把上一只的次数算到它头上
  if (key !== pokeKey) { pokeN = 0; pokeKey = key; }
  pokeN = now - pokeAt <= POKE_GAP ? pokeN + 1 : 1;
  pokeAt = now;
  if (pokeN >= POKE_NEED) {
    pokeN = 0;
    return line;
  }
  return pick(REACTIONS.pet[st.species] || REACTIONS.pet.cat);
}

const MOOD_LINES = {
  happy: ['今天心情不错～', '陪我玩会儿嘛', '你回来啦！', '摸摸头会更开心哦'],
  normal: ['我在呢。', '今天也要好好吃饭。', '有点想你了。'],
  hungry: ['肚子有点饿了…', '想吃点东西。', '饭饭～'],
  thirsty: ['有点渴了，想喝水。', '水碗空啦。'],
  dirty: ['身上有点脏，想洗洗。', '该打扫一下啦。'],
  sleepy: ['好困…先眯一会儿。', '夜深了，早点休息。'],
  sad: ['有点无聊…', '陪我说说话吧。'],
};

const CAP_MSG = {
  feed: '今天已经吃得够多啦，明天再喂吧～',
  water: '喝了好多次啦，让它歇一会儿～',
  play: '玩累啦，明天再闹吧～',
  pet: '今天已经摸了好多下啦，明天继续～',
  clean: '今天洗过好几次啦，再洗要秃了～',
};

const BOND_TIERS = [
  { at: 0, name: '刚认识' },
  { at: 10, name: '有点熟了' },
  { at: 30, name: '好朋友' },
  { at: 60, name: '很黏你' },
  { at: 120, name: '形影不离' },
];

/* ---------- 小工具 ---------- */
const pad2 = (n) => String(n).padStart(2, '0');
const clamp = (n, a = 0, b = 100) => Math.max(a, Math.min(b, n));
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function cleanName(name) {
  return String(name || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 10);
}

function findKind(id) {
  return KINDS.find((k) => k.id === id) || null;
}

// 换过名字的老样子：老存档里存的是旧 id，读到就换成新的，宠物还能接着养
const VARIANT_ALIAS = {
  cat: { grey: 'tabby' },
  dog: { cow: 'dachshund', black: 'samoyed' },
  turtle: { star: 'snapper' },
  fish: { gold: 'koi', clown: 'angelfish' },
  roach: { hisser: 'smokybrown' },
  eagle: { harpy: 'redtail', steppe: 'goshawk' },
};

function findVariant(species, variant) {
  const k = findKind(species);
  if (!k) return null;
  const alias = (VARIANT_ALIAS[species] || {})[variant];
  const id = alias || variant;
  return k.variants.find((v) => v.id === id) || null;
}

function zeroCounts() {
  const c = {};
  for (const a of Object.keys(ACTIONS)) c[a] = 0;
  return c;
}

/* ---------- 等级 / 阶段 ---------- */
function levelInfo(xp) {
  const x = Math.max(0, num(xp, 0));
  let level = 1;
  for (let i = 1; i < XP_STEPS.length; i++) {
    if (x >= XP_STEPS[i]) level = i + 1;
  }
  const max = level >= XP_STEPS.length;
  const base = XP_STEPS[level - 1];
  const next = max ? null : XP_STEPS[level];
  return {
    level,
    into: x - base,
    need: max ? 0 : next - base,
    max,
    nextXp: next,
  };
}

// 1~2 级是幼崽，3~4 小不点，5~7 少年，8~10 成年，11~12 老伙计
function stageIndex(level) {
  if (level <= 2) return 1;
  if (level <= 4) return 2;
  if (level <= 7) return 3;
  if (level <= 10) return 4;
  return 5;
}

function stageName(species, stage) {
  const names = STAGE_NAMES[species] || STAGE_NAMES.cat;
  return names[Math.max(0, Math.min(names.length - 1, stage - 1))];
}

function bondTier(bond) {
  let name = BOND_TIERS[0].name;
  for (const t of BOND_TIERS) if (bond >= t.at) name = t.name;
  return name;
}

/* ---------- 状态 ---------- */
function moodOf(s, now = Date.now()) {
  const st = s.stats;
  if (st.water < 30) return 'thirsty';
  if (st.food < 30) return 'hungry';
  if (st.clean < 25) return 'dirty';
  const h = new Date(now).getHours();
  if (h >= 22 || h < 6) return 'sleepy';
  if (st.mood < 40) return 'sad';
  if (st.mood >= 70 && st.food >= 55 && st.water >= 55) return 'happy';
  return 'normal';
}

function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function pickLine(mood, species) {
  return pick(MOOD_LINES[mood] || MOOD_LINES.normal);
}

/* 领养：刚来的时候状态都是满的，亲密度从 0 开始 */
function adopt(species, variant, name, now = Date.now()) {
  const kind = findKind(species);
  if (!kind) return null;
  const v = findVariant(species, variant) || kind.variants[0];
  const today = dayKey(now);
  return {
    species: kind.id,
    variant: v.id,
    name: cleanName(name) || v.defaultName,
    born: now,
    at: now,
    xp: 0,
    bond: 0,
    streak: 1,
    careDays: 1,
    lastCareDay: today,
    day: today,
    dayXp: 0,
    counts: zeroCounts(),
    stats: { food: 80, water: 80, mood: 85, clean: 85 },
  };
}

/* 读出来先「结算」一下：离开的这段时间会饿、会渴、会掉心情。
   老数据缺字段就补默认值，坏数据（物种不认识）返回 null。 */
function normalize(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = findKind(raw.species);
  if (!kind) return null;
  const v = findVariant(raw.species, raw.variant) || kind.variants[0];
  const stats = raw.stats && typeof raw.stats === 'object' ? raw.stats : {};
  const counts = raw.counts && typeof raw.counts === 'object' ? raw.counts : {};

  const s = {
    species: kind.id,
    variant: v.id,
    name: cleanName(raw.name) || v.defaultName,
    born: num(raw.born, now),
    at: num(raw.at, now),
    xp: Math.max(0, num(raw.xp, 0)),
    bond: Math.max(0, num(raw.bond, 0)),
    streak: Math.max(0, num(raw.streak, 0)),
    careDays: Math.max(0, num(raw.careDays, 0)),
    lastCareDay: typeof raw.lastCareDay === 'string' ? raw.lastCareDay : '',
    day: typeof raw.day === 'string' ? raw.day : '',
    dayXp: Math.max(0, num(raw.dayXp, 0)),
    counts: zeroCounts(),
    stats: {
      food: clamp(num(stats.food, 80)),
      water: clamp(num(stats.water, 80)),
      mood: clamp(num(stats.mood, 85)),
      clean: clamp(num(stats.clean, 85)),
    },
  };
  for (const a of Object.keys(ACTIONS)) {
    s.counts[a] = Math.max(0, Math.floor(num(counts[a], 0)));
  }

  // 离开多久了：时钟往回调了就按 0 算；太久没回来最多按 36 小时算
  const hours = Math.min(MAX_OFFLINE_H, Math.max(0, (now - s.at) / 3600000));
  if (hours > 0) {
    s.stats.food = clamp(s.stats.food - DECAY.food * hours);
    s.stats.water = clamp(s.stats.water - DECAY.water * hours);
    s.stats.mood = clamp(s.stats.mood - DECAY.mood * hours);
    s.stats.clean = clamp(s.stats.clean - DECAY.clean * hours);
  }
  s.at = now;

  // 跨天了：今天的次数和成长值重新算
  const today = dayKey(now);
  if (s.day !== today) {
    s.day = today;
    s.counts = zeroCounts();
    s.dayXp = 0;
  }
  return s;
}

/* 给界面用的汇总（传进来的 s 要已经 normalize 过） */
function summary(s, now = Date.now()) {
  if (!s || !findKind(s.species)) return { on: false };
  const lv = levelInfo(s.xp);
  const stage = stageIndex(lv.level);
  const mood = moodOf(s, now);
  const ageDays = Math.max(1, Math.floor((now - s.born) / 86400000) + 1);
  return {
    on: true,
    species: s.species,
    variant: s.variant,
    name: s.name,
    stats: {
      food: Math.round(s.stats.food),
      water: Math.round(s.stats.water),
      mood: Math.round(s.stats.mood),
      clean: Math.round(s.stats.clean),
    },
    xp: s.xp,
    bond: s.bond,
    bondTier: bondTier(s.bond),
    level: lv.level,
    stage,
    stageName: stageName(s.species, stage),
    xpInto: lv.into,
    xpNeed: lv.need,
    maxLevel: lv.max,
    mood,
    line: pickLine(mood, s.species),
    ageDays,
    streak: s.streak,
    careDays: s.careDays,
    counts: { ...s.counts },
    caps: Object.fromEntries(Object.keys(ACTIONS).map((a) => [a, ACTIONS[a].cap])),
    dayXp: s.dayXp,
    xpCap: DAILY_XP_CAP,
    at: now,
  };
}

/* 照顾它：喂食 / 喝水 / 玩耍 / 摸摸 / 清洁
   返回 { ok, reason, msg, gain, newDay, levelUp, state } */
function act(s, action, now = Date.now()) {
  const st = normalize(s, now);
  if (!st) return { ok: false, reason: 'no-pet', msg: '还没有养宠物。' };
  const def = ACTIONS[action];
  if (!def) return { ok: false, reason: 'unknown', msg: '不认识这个动作。', state: summary(st, now) };

  // 跨天第一次照顾：连续天数 +1，再给一点额外成长值
  let newDay = false;
  let bonus = 0;
  const today = dayKey(now);
  if (st.lastCareDay !== today) {
    const yesterday = dayKey(now - 86400000);
    st.streak = st.lastCareDay === yesterday ? st.streak + 1 : 1;
    st.lastCareDay = today;
    st.careDays += 1;
    newDay = true;
    bonus = 10;
  }

  if (st.counts[action] >= def.cap) {
    return { ok: false, reason: 'cap', msg: CAP_MSG[action], newDay, state: summary(st, now) };
  }

  // 先看它现在愿不愿意
  if (action === 'feed' && st.stats.food >= 96) {
    return { ok: false, reason: 'full', msg: '吃不下啦，等会儿再喂吧～', newDay, state: summary(st, now) };
  }
  if (action === 'water' && st.stats.water >= 97) {
    return { ok: false, reason: 'full', msg: '喝饱啦，肚子都是水～', newDay, state: summary(st, now) };
  }
  if (action === 'clean' && st.stats.clean >= 96) {
    return { ok: false, reason: 'clean', msg: '已经很干净啦！', newDay, state: summary(st, now) };
  }
  if (action === 'play') {
    if (st.stats.food < 20) return { ok: false, reason: 'needs', msg: '先吃点东西再玩吧…', newDay, state: summary(st, now) };
    if (st.stats.water < 20) return { ok: false, reason: 'needs', msg: '先喝口水再玩吧…', newDay, state: summary(st, now) };
  }

  // 生效
  const stt = st.stats;
  if (action === 'feed') { stt.food = clamp(stt.food + 26); stt.mood = clamp(stt.mood + 4); }
  else if (action === 'water') { stt.water = clamp(stt.water + 30); stt.mood = clamp(stt.mood + 2); }
  else if (action === 'play') {
    stt.mood = clamp(stt.mood + 18);
    stt.food = clamp(stt.food - 5);
    stt.water = clamp(stt.water - 6);
    stt.clean = clamp(stt.clean - 6);
  } else if (action === 'pet') { stt.mood = clamp(stt.mood + 12); }
  else if (action === 'clean') { stt.clean = clamp(stt.clean + 38); stt.mood = clamp(stt.mood + 6); }

  st.counts[action] += 1;
  st.bond += def.bond;

  const beforeLevel = levelInfo(st.xp).level;
  const room = Math.max(0, DAILY_XP_CAP - st.dayXp);
  const gain = Math.min(def.xp + bonus, room);
  st.xp += gain;
  st.dayXp += gain;
  const afterLevel = levelInfo(st.xp).level;

  const msg = action === 'pet'
    ? petLine(st, now)
    : pick(REACTIONS[action]);

  return {
    ok: true,
    msg,
    gain,
    bonus,
    newDay,
    levelUp: afterLevel > beforeLevel,
    level: afterLevel,
    state: summary(st, now),
    data: st,          // 结算后的原始数据，主进程拿去存盘
  };
}

module.exports = {
  KINDS,
  STAGE_NAMES,
  XP_STEPS,
  DAILY_XP_CAP,
  ACTIONS,
  DECAY,
  REACTIONS,
  MOOD_LINES,
  dayKey,
  findKind,
  findVariant,
  levelInfo,
  stageIndex,
  stageName,
  bondTier,
  moodOf,
  adopt,
  normalize,
  summary,
  act,
};
