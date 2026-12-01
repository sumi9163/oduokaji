/* ============================================================
   云养宠窗口
   领养 → 每天喂食 / 喝水 / 玩耍 / 摸摸 / 清洁
   数值规则在主进程的 vpet.js 里，这里只管画和点。
   ============================================================ */

const $ = (id) => document.getElementById(id);

let KINDS = [];          // [{ id, name, variants: [...] }]
let state = { on: false };
let pickKind = 'cat';
let pickVariant = 'orange';
let busy = false;
let bubbleTimer = null;
/* 气泡现在挂在谁头上。null = 自家那只；来客说的话就挂在那只来客身上。
   以前不管谁说话都摆在自家那只头顶，来客回一句「吧唧吧唧」也长在我家宠物头上，
   人一多还会横在旁边的来客身上。 */
let bubbleAnchorEl = null;

/* 蟑螂的起飞。
   趴着的那张和张开翅膀那张是两幅图，随机隔一阵子换一次，
   飞几秒再落下来。flying 是「现在是不是飞着」，flySpecies 是上次
   按哪种宠物排的班 —— 换了品种才重新排，免得每次喂饭都把倒计时清零。 */
let flying = false;
let flySpecies = null;
let flyTimer = 0;

/* 好友和串门。
   friends 是好友本（全程序共用，房间关了也还在）；
   visits 是现在正在家里做客的宠物；
   trip 是自家那只现在在谁家做客（null = 在家）。 */
let social = { friends: [], allowVisit: true, inRoom: false, roomName: '', user: '' };
let visits = [];
let trip = null;
let socialOpen = false;
let visitBusy = false;

/* 桌宠有没有变成本身这只的样子。
   on 是主进程那边存着的状态，换窗口、关掉再开都还在。 */
let look = { on: false };
let lookBusy = false;

/* ---------- 小工具 ---------- */
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const MOOD_NAME = {
  happy: '开心', normal: '平静', hungry: '饿了', thirsty: '渴了',
  dirty: '有点脏', sleepy: '困了', sad: '有点闷',
};
const MOOD_ICON = {
  happy: 'star', normal: 'paw', hungry: 'bowl', thirsty: 'droplet',
  dirty: 'broom', sleepy: 'moon', sad: 'heart',
};
const STAT_ICON = { food: 'bowl', water: 'droplet', mood: 'heart', clean: 'broom' };
const STAT_LABEL = { food: '食物', water: '水', mood: '心情', clean: '干净' };

/* 状态面板下面那句「它现在想说什么」，不说数字，直接说该干嘛 */
const MOOD_TIP = {
  happy: '现在挺开心的，陪我玩会儿吧',
  normal: '一切都好，记得常来看看我',
  hungry: '肚子咕咕叫了，喂点吃的吧',
  thirsty: '水快见底了，给我喝点水',
  dirty: '身上有点脏，帮我清理一下吧',
  sleepy: '这个点有点困了，让我歇会儿',
  sad: '有点闷，陪我说说话吧',
};

/* 这几种是「需要你照顾」的，小标会轻轻跳提醒你 */
const MOOD_NEED = { hungry: 1, thirsty: 1, dirty: 1, sad: 1 };

const ACTION_DEFS = [
  { key: 'feed', name: '喂食', icon: 'bowl', fx: 'food', fxText: '好吃！' },
  { key: 'water', name: '喝水', icon: 'droplet', fx: 'drop', fxText: '咕嘟' },
  { key: 'play', name: '玩耍', icon: 'ball', fx: 'heart', fxText: '好玩！' },
  { key: 'pet', name: '摸摸', icon: 'hand', fx: 'heart', fxText: '呼噜～' },
  { key: 'clean', name: '清洁', icon: 'broom', fx: 'clean', fxText: '干净！' },
];

/* ---------- 领养页 ---------- */
function renderAdopt() {
  const tabs = $('kindTabs');
  tabs.innerHTML = '';
  for (const k of KINDS) {
    const b = document.createElement('button');
    b.className = 'kind' + (k.id === pickKind ? ' on' : '');
    b.innerHTML = icon(k.id) + `<span>${k.name}</span>`;
    b.addEventListener('click', () => {
      pickKind = k.id;
      const first = KINDS.find((x) => x.id === pickKind);
      pickVariant = first.variants[0].id;
      renderAdopt();
    });
    tabs.appendChild(b);
  }

  const kind = KINDS.find((k) => k.id === pickKind) || KINDS[0];
  const grid = $('variantGrid');
  grid.innerHTML = '';
  for (const v of kind.variants) {
    const b = document.createElement('button');
    b.className = v.id === pickVariant ? 'on' : '';
    b.innerHTML = window.petArt.thumb(kind.id, v.id) + `<span>${v.name}</span>`;
    b.addEventListener('click', () => {
      pickVariant = v.id;
      $('petName').placeholder = v.defaultName;
      renderAdopt();
    });
    grid.appendChild(b);
  }

  const v = kind.variants.find((x) => x.id === pickVariant) || kind.variants[0];
  $('petName').placeholder = `给它起个名字（默认叫 ${v.defaultName}）`;
  renderAdoptVisitors();
}

async function doAdopt() {
  const kind = KINDS.find((k) => k.id === pickKind) || KINDS[0];
  const v = kind.variants.find((x) => x.id === pickVariant) || kind.variants[0];
  const name = $('petName').value.trim();
  $('adoptGo').disabled = true;
  const r = await window.pet.vpetAdopt({ species: kind.id, variant: v.id, name: name || v.defaultName });
  $('adoptGo').disabled = false;
  if (!r || !r.ok) {
    $('adoptTip').textContent = (r && r.error) || '没领养成，再试一次';
    $('adoptTip').className = 'hint err';
    return;
  }
  state = r.state;
  // 换了新宠物，小手指引再出现一次
  try { localStorage.removeItem(TAP_HINT_KEY); } catch {}
  render();
  showBubble(`我叫${state.name}，请多关照～`, 3200);
  window.pet.vpetSay(`领养了一只${kind.name}，叫${state.name}！<div class="sub">记得每天喂它哦</div>`);
}

/* ---------- 主界面 ---------- */
/* 画自家这只。flying 时蟑螂用张开翅膀那张，其它品种没有这张图，
   petArt 会自己退回趴着的样子 */
function paintPet() {
  $('petWrap').innerHTML = window.petArt.svg(
    state.species, state.variant, state.stage, state.mood,
    { big: true, fly: flying });
  fitPet();
  // 起飞那张图比趴着的高一点，头顶的位置会变。气泡和「点我摸摸」的小手
  // 都是贴着头顶摆的，换了图就得重新量一次，不然会压在翅膀上。
  // 先摆小手再摆气泡：气泡得知道小手在哪，好往上让一格
  placeTapHint();
  placeBubble();
}

/* 蟑螂的起飞：随机隔一阵飞一次。
   趴着 → 张开翅膀悬在半空 → 落回来，如此循环。
   飞的时候不重新排下一次，等落地了再排 —— 这样两次起飞之间
   至少隔十几秒，不会一直在天上不下来。
   睡着了就不飞了，它也要休息。 */
const FLY_GAP = [14000, 34000];    // 两次起飞之间隔多久（毫秒）
const FLY_HOLD = [2600, 4600];     // 一次飞多久

function flyRand(range) {
  return range[0] + Math.random() * (range[1] - range[0]);
}

function scheduleRoachFly() {
  clearTimeout(flyTimer);
  flyTimer = 0;
  if (!state.on || !window.petArt.canFly(state.species)) return;

  flyTimer = setTimeout(() => {
    // 这期间可能换了宠物、睡着了，或者窗口关了，飞之前再看一眼
    if (!state.on || !window.petArt.canFly(state.species) || state.mood === 'sleepy') {
      scheduleRoachFly();
      return;
    }
    flying = true;
    paintPet();

    flyTimer = setTimeout(() => {
      flying = false;
      if (state.on) paintPet();
      scheduleRoachFly();
    }, flyRand(FLY_HOLD));
  }, flyRand(FLY_GAP));
}

function render() {
  if (!state || !state.on) {
    $('adopt').hidden = false;
    $('main').hidden = true;
    // 没宠物了，把还在排队的起飞撤掉，不然它会在空画面上乱动
    clearTimeout(flyTimer);
    flyTimer = 0;
    flying = false;
    flySpecies = null;
    renderAdopt();      // 里面会顺带画来访的宠物
    renderTrip();       // 没养就没有「出门」这回事，把那条收起来
    renderSocial();
    return;
  }
  $('adopt').hidden = true;
  $('main').hidden = false;

  $('petNameLabel').textContent = state.name;
  $('stageLabel').textContent = state.stageName;

  // 名字后面五颗小点：亮几颗就是第几阶段，比只看文字直观
  const dots = $('stageDots');
  dots.innerHTML = '';
  for (let i = 1; i <= 5; i++) {
    const d = document.createElement('i');
    if (i <= state.stage) d.className = i === state.stage ? 'on now' : 'on';
    d.title = `第 ${i} 阶段`;
    dots.appendChild(d);
  }

  // 每种小动物都有自己的家，八种背景各不相同：
  // 猫在小花园、狗在后院、龟在池塘边、鱼在水底、蟑螂在屋里、鹰在高空、恐龙在远古、
  // 黄皮在暖阳小屋
  // 先把场景换好再画宠物：恐龙和黄皮那个场景会把脚底再往下压一点，
  // 顺序反了的话 fitPet() 量到的是旧位置，宠物会顶到画面顶上
  const SCENE_OF = {
    cat: ' meadow', dog: ' yard', turtle: ' pond',
    fish: ' aquatic', roach: ' indoor', eagle: ' sky', dino: ' jurassic',
    huangpi: ' sunroom',
  };
  const sceneCls = SCENE_OF[state.species] || '';
  $('scene').className = 'scene' + sceneCls;

  // 宠物形象。big: 自己养的这只按品种放大（恐龙三倍、黄皮 1.8 倍）
  paintPet();
  settlePet();
  // 换了品种（领养、换一只）就重新排一次起飞。同一只宠物反复重画时不动计时器，
  // 不然你每喂一次饭，它就又得从头数十几秒，永远轮不到飞
  if (state.species !== flySpecies) {
    flySpecies = state.species;
    flying = false;
    scheduleRoachFly();
  }

  // 状态面板：右上角一颗心情小标，颜色跟着心情走
  const mood = state.mood || 'normal';
  const panel = $('stats');
  const tag = $('moodTag');
  const changed = tag.dataset.mood && tag.dataset.mood !== mood;
  panel.className = 'stats ' + mood;
  tag.className = 'moodTag ' + mood + (MOOD_NEED[mood] ? ' need' : '');
  tag.dataset.mood = mood;
  tag.innerHTML =
    icon(MOOD_ICON[mood] || 'paw') +
    `<span>${MOOD_NAME[mood] || '平静'}</span>`;
  tag.title = MOOD_TIP[mood] || MOOD_TIP.normal;
  // 心情变了才弹一下，第一次画出来不弹
  if (changed) {
    tag.classList.remove('flash');
    void tag.offsetWidth;
    tag.classList.add('flash');
  }
  $('moodTip').textContent = MOOD_TIP[mood] || MOOD_TIP.normal;

  // 气泡要是正开着，里面的心情和四格进度也得跟着刷新（比如刚喂完饭）
  const bub = $('bubble');
  if (bub && bub.classList.contains('on') && state.on) {
    const bubChanged = bub.dataset.mood && bub.dataset.mood !== mood;   // 先记下旧心情
    paintBubble(bub.dataset.text || '');
    placeBubble();
    if (bubChanged) {
      bub.classList.remove('flash');
      void bub.offsetWidth;
      bub.classList.add('flash');
    }
  }

  // 等级
  $('lvText').textContent = state.maxLevel ? `Lv.${state.level} · 满级` : `Lv.${state.level}`;
  $('bondText').textContent = state.bondTier;
  const pct = state.maxLevel ? 100 : Math.round((state.xpInto / Math.max(1, state.xpNeed)) * 100);
  $('lvFill').style.width = pct + '%';
  $('lvFill').title = state.maxLevel
    ? '已经长到最大啦'
    : `再攒 ${state.xpNeed - state.xpInto} 点成长值升级（今天已拿 ${state.dayXp}/${state.xpCap}）`;

  // 四格状态：条 + 百分比数字，低过 25 变红
  const grid = $('statGrid');
  grid.innerHTML = '';
  for (const key of ['food', 'water', 'mood', 'clean']) {
    const val = state.stats[key];
    const row = document.createElement('div');
    row.className = 'stat ' + key + (val < 25 ? ' low' : '');
    row.title = `${STAT_LABEL[key]}：${val}%`;
    row.innerHTML = icon(STAT_ICON[key]) +
      `<span class="lbl">${STAT_LABEL[key]}</span>` +
      `<span class="bar"><i style="width:${val}%"></i></span>` +
      `<span class="num">${val}</span>`;
    grid.appendChild(row);
  }

  // 按钮：今天用满次数的就淡下去
  const acts = $('actions');
  acts.innerHTML = '';
  for (const a of ACTION_DEFS) {
    const used = (state.counts && state.counts[a.key]) || 0;
    const cap = (state.caps && state.caps[a.key]) || 0;
    const b = document.createElement('button');
    b.className = a.key + (used >= cap ? ' dim' : '');
    b.innerHTML = icon(a.icon) + `<span>${a.name}</span>`;
    b.title = used >= cap ? `今天已经${a.name}过 ${used} 次啦，明天再来` : `${a.name}（今天 ${used}/${cap}）`;
    b.addEventListener('click', () => doAction(a));
    acts.appendChild(b);
  }

  $('meta').textContent = `来家第 ${state.ageDays} 天 · 连续照顾 ${state.streak} 天 · 亲密度 ${state.bond}`;
  $('meta').title = `已经照顾过 ${state.careDays} 天。亲密度越高，它越黏你。`;

  syncTapHint();
  renderLookBtn();
  placeBubble();
  renderVisitors();
  renderTrip();
  renderSocial();
}

/* 变身按钮：变没变，按钮长得不一样。
   已经变着身的时候写「变回去」，不然用户不知道再点一下会怎样。 */
function renderLookBtn() {
  const b = $('lookBtn');
  if (!b) return;
  const on = !!(look && look.on);
  b.hidden = !(state && state.on);
  b.classList.toggle('on', on);
  b.title = on
    ? '桌面上的桌宠现在是它的样子，点一下变回来'
    : '让桌面上的桌宠变成它的样子';
  const t = $('lookText');
  if (t) t.textContent = on ? '变回去' : '变身';
  if (window.paintIcons) window.paintIcons(b);
}

async function doLook() {
  if (lookBusy || !state || !state.on) return;
  lookBusy = true;
  const btn = $('lookBtn');
  try {
    const want = !(look && look.on);
    const r = await window.pet.vpetLookSet(want);
    if (!r || !r.ok) {
      showBubble((r && r.error) || '没变成功，再试一次', 2400);
      return;
    }
    look = r.look || { on: false };
    renderLookBtn();
    // 变的那一下按钮弹一弹，给个手感
    if (btn) {
      btn.classList.remove('pop');
      void btn.offsetWidth;
      btn.classList.add('pop');
    }
    showBubble(look.on ? '桌面上的我也变成这样啦' : '桌面上的我变回来了', 2400);
  } finally {
    lookBusy = false;
  }
}

/* ============================================================
   串门
   ------------------------------------------------------------
   好友的宠物来了就站在自家宠物旁边（排布见 fitVisitors）。它只是来做客的：
   摸它会开心地蹦一下，但不会给它加等级、也不会算成你养的。
   待 5 分钟自己回家，点它头上的小叉可以提前送走。

   来几只都行，不往外赶人。人多了就把大家伙一起缩小（视角拉远），
   像镜头往后退 —— 相对大小不变，恐龙还是最大，蟑螂还是最小。
   ============================================================ */

/* 来客多大，按品种算。
   以前是「大客人跟自家那只一样大」：一只三倍大的恐龙来做客，会被缩成
   跟猫一样大；蟑螂又跟猫一样高。用户要的是「恐龙大、蟑螂小」，
   所以这里给每个品种一个相对倍数（普通猫狗算 1）：
     恐龙 3    —— 跟自家养的恐龙一样，站那儿就该压场面
     黄皮 1.8  —— 本来画得小，放大才跟猫狗差不多显眼
     蟑螂 0.5  —— 它就是小，别画得跟猫一样大
     乌龟 0.95 / 鱼 0.9 —— 扁长的，同高会显得比猫胖一圈
   这些倍数只影响来客，自家那只还是按 vpet-art.js 的 LAYOUT 画。 */
const VISITOR_MUL = {
  cat: 1, dog: 1, turtle: 0.95, fish: 0.9,
  roach: 0.5, eagle: 1, dino: 3, huangpi: 1.8,
};

// 老鹰来做客是在天上飞的，不落地（见 fitVisitors 里的 fly）
const VISITOR_FLY = { eagle: 1 };

/* 已经画在场景里的来客：串门编号 → 那个元素。
   主进程每二十来秒就会把同一份名单重推一遍（好友上下线、喊话、对表），
   以前每推一次就把这一层整个清空重画，浏览器会把进场动画当成新动画再放一遍 ——
   屏幕上就是一阵一阵地闪。现在按编号对一遍：一模一样的那只原样留着，
   连图都不重新加载；只有新来的才画、才走进场动画。 */
const visitorEls = new Map();

// 认「还是原来那只」用的名字：串门编号。老版本的好友名片偶尔没带编号，
// 那就退回用它在名单里的位置，至少不会两只没编号的挤成同一只
function visitKey(v, i) {
  return v && v.id ? String(v.id) : '#' + i;
}

// 一只客人「画出来长什么样」，这几样没变就不用重画。
// 不含 leftMs —— 那个每隔一会儿就变，但它只影响「还剩几分钟」，不影响画面
function visitorSig(v) {
  const p = (v && v.pet) || {};
  return [v && v.id, v && v.from, p.species, p.variant, p.stage, p.mood, p.name].join('|');
}

// 场景里摆来访的宠物
function renderVisitors() {
  const layer = $('visitorLayer');
  if (!layer) return;
  const scene = $('scene');
  if (!state || !state.on) {
    // 没养宠物的时候，来客画在领养页上
    layer.innerHTML = '';
    visitorEls.clear();
    if (scene) scene.classList.remove('hasVisitors');
    setOwnCx(0.5);          // 自家那只站回正中间
    return;
  }
  if (scene) scene.classList.toggle('hasVisitors', visits.length > 0);
  // 客人都走了，自家那只站回正中间
  if (!visits.length) setOwnCx(0.5);

  // 先送走已经不在了的
  let changed = false;
  const alive = new Set();
  visits.forEach((v, i) => { if (v && v.pet) alive.add(visitKey(v, i)); });
  for (const [id, el] of visitorEls) {
    if (!alive.has(id)) {
      // 正在说话的那只走了：气泡退回自家那只，别挂在一个已经没了的元素上
      if (bubbleAnchorEl === el) bubbleAnchorEl = null;
      el.remove(); visitorEls.delete(id); changed = true;
    }
  }

  for (let i = 0; i < visits.length; i++) {
    const v = visits[i];
    if (!v || !v.pet) continue;
    const id = visitKey(v, i);
    const sig = visitorSig(v);
    const kept = visitorEls.get(id);
    if (kept && kept.__sig === sig) {
      // 还是原来那只、什么都没变：原样留着。菜单要用的那份数据换成新的
      kept.__visit = v;
      continue;
    }
    const replaced = !!kept;      // 同一只换了样子（比如心情变了），不是新来的
    // 换样子的时候插回它原来站的那一格：直接追加到最上层的话，
    // 两只挤在一起的时候谁盖谁就变了，看着会跳一下
    let anchor = null;
    if (kept) {
      anchor = kept.nextSibling;
      // 换样子会把旧元素摘掉：气泡要是正挂在它头上，就改挂到新画出来的这只
      if (bubbleAnchorEl === kept) bubbleAnchorEl = 'pending';
      kept.remove(); visitorEls.delete(id);
    }

    // 老版本的好友名片可能没有 species，那就按猫画，别让整只客人不见了
    const species = v.pet.species || 'cat';
    const el = document.createElement('div');
    const fly = !!VISITOR_FLY[species];
    el.className = 'visitor' + (fly ? ' fly' : '');
    el.dataset.species = species;
    // 品种也记下来：揍出来的包要长在脑袋上，而脑袋在图的哪个位置
    // 每个品种都不一样（见 addHurt 上面的 HURT_HEAD 表）
    el.dataset.variant = v.pet.variant || '';
    el.dataset.visitId = v.id || '';
    el.__sig = sig;
    el.__visit = v;
    el.title = `${v.from} 的${v.pet.name}（${petKindName(species)}）\n点一下：喂它、给它喝水、或者揍它一顿。待一会儿就自己回家了`;
    // 名字分两行写：上面是宠物名，下面是「谁家的」。
    // 挤成一行的话，两只来客的牌子会横着撞在一起。
    // 这里不传 big：大小由 fitVisitors 按品种倍数统一算，
    // 让恐龙真的比蟑螂大，而不是全缩成跟自家那只一样。
    el.innerHTML =
      window.petArt.svg(species, v.pet.variant, v.pet.stage, v.pet.mood || 'happy', {}) +
      `<span class="vName"><b>${esc(v.pet.name)}</b><i>${esc(v.from)} 家的</i></span>`;
    // 数据不写死在闭包里：这只留着不重画的时候，菜单要拿到最新那一份
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      openVMenu(el.__visit, el);
    });
    layer.insertBefore(el, anchor && anchor.parentNode === layer ? anchor : null);
    visitorEls.set(id, el);
    if (bubbleAnchorEl === 'pending') { bubbleAnchorEl = el; placeBubble(); }
    changed = true;
    if (replaced) {
      // 同一只换了个样子（心情变了之类）：直接立在那儿，不再淡入一遍。
      // 它本来就在画面里，重新放一遍进场动画一样是闪
      el.classList.add('entered');
    } else {
      // 进场动画放完就把元素自己的动画关掉（见 vpet.css 的 .visitor.entered）：
      // 不关的话，揍完摘掉 .hit 会把整只从头淡入一遍。
      // 顺带：气泡要是在它头上，等它站定了再摆一次 —— 进场那半秒里
      // 它还在从右边滑过来，量到的位置是半路的，气泡会歪
      setTimeout(() => {
        el.classList.add('entered');
        if (bubbleAnchorEl === el) placeBubble();
      }, 520);
    }
  }

  // 名单真变了才收菜单：没变的时候（只是又推了一遍同样的名单）留着别动，
  // 不然正在点的那三个小按钮会被这一次推送收掉
  if (changed) closeVMenu();

  fitVisitors();
  // 来客一挪，挂在它头上的气泡也得跟着挪。
  // 说话那只刚走掉的话，这里会把气泡收回自家那只头顶
  if (bubbleAnchorEl === 'pending') bubbleAnchorEl = null;
  const bub = $('bubble');
  if (bub && bub.classList.contains('on')) placeBubble();
}

/* ============================================================
   在来客身上做点什么
   ------------------------------------------------------------
   点一下来做客的那只，它旁边冒出三个小按钮：喂一口、添点水、揍一顿。
   都是「演一下」：动画和台词只在本机，对方存档里的数值一个字都不动 ——
   别人家的宠物该由它主人自己养。同时给对方捎一句话，让他那边也冒个泡。
   揍那一顿会让它脑袋上鼓个包、身上蹭一身泥，几秒后自己好，不留后账。
   ============================================================ */

const POKE_MENU = [
  { act: 'feed',  name: '喂食',  icon: 'bowl' },
  { act: 'water', name: '喝水',  icon: 'droplet' },
  { act: 'beat',  name: '揍一顿', icon: 'fist' },
];

/* 做完了它自己说什么。按动作分开写，别让「被揍了」还说「好舒服」 */
const POKE_LINES = {
  feed: ['吧唧吧唧～', '好吃！再来一口', '谢谢你，我吃了'],
  water: ['咕嘟咕嘟～', '水好甜', '喝饱啦'],
  beat: ['呜…你干嘛打我', '疼疼疼！', '我要告状去'],
};

let vMenuFor = null;      // 菜单现在挂在谁身上（{ v, el }）

function openVMenu(v, el) {
  const menu = $('vMenu');
  if (!menu || !v || !v.pet) return;
  // 同一只再点一下就是收起来，别一开一关两下才关掉
  if (vMenuFor && vMenuFor.v.id === v.id) { closeVMenu(); return; }

  vMenuFor = { v, el };
  menu.innerHTML = POKE_MENU.map((m) =>
    `<button data-act="${m.act}" title="${m.name}">${icon(m.icon)}<span>${m.name}</span></button>`
  ).join('');
  for (const b of menu.querySelectorAll('button')) {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      doPoke(b.dataset.act);
    });
  }
  menu.hidden = false;
  placeVMenu();
}

function placeVMenu() {
  const menu = $('vMenu');
  const scene = $('scene');
  if (!menu || !scene || menu.hidden || !vMenuFor) return;
  const sr = scene.getBoundingClientRect();
  const er = vMenuFor.el.getBoundingClientRect();

  // 先摆到头顶上方；上面放不下就翻到脚底下
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  let top = er.top - sr.top - mh - 6;
  if (top < 4) top = er.bottom - sr.top + 6;
  top = Math.max(4, Math.min(sr.height - mh - 4, top));

  let left = er.left - sr.left + er.width / 2 - mw / 2;
  left = Math.max(4, Math.min(sr.width - mw - 4, left));

  menu.style.left = Math.round(left) + 'px';
  menu.style.top = Math.round(top) + 'px';
}

function closeVMenu() {
  const menu = $('vMenu');
  vMenuFor = null;
  if (menu) { menu.hidden = true; menu.innerHTML = ''; }
}

async function doPoke(act) {
  const cur = vMenuFor;
  if (!cur) return;
  const { v, el } = cur;
  closeVMenu();

  const who = `${v.from} 的${v.pet.name}`;

  /* 连着点几下的时候，上一下的定时器不能把这一下提前收掉：
     每一处都先把旧的定时器清掉，再排新的。不清的话，
     第二拳打完才一秒多，大包就被第一拳那个 2.6 秒的定时器摘走了。 */
  if (act === 'beat') {
    el.classList.remove('hit');
    void el.offsetWidth;
    el.classList.add('hit');
    clearTimeout(el.__hitTimer);
    el.__hitTimer = setTimeout(() => el.classList.remove('hit'), 600);

    // 大包和一身泥：几秒后自己好，不留后账
    el.classList.remove('hurt');
    const old = el.querySelector('.vHurt');
    if (old) old.remove();
    addHurt(el);
    void el.offsetWidth;
    el.classList.add('hurt');
    clearTimeout(el.__hurtTimer);
    el.__hurtTimer = setTimeout(() => {
      const s = el.querySelector('.vHurt');
      if (s) s.remove();
      el.classList.remove('hurt');
    }, 2600);
  } else {
    el.classList.remove('happy');
    void el.offsetWidth;
    el.classList.add('happy');
    clearTimeout(el.__happyTimer);
    el.__happyTimer = setTimeout(() => el.classList.remove('happy'), 600);
  }

  spawnFxAt(el, act === 'feed' ? 'food' : (act === 'water' ? 'drop' : 'beat'),
    act === 'feed' ? '好吃！' : (act === 'water' ? '咕嘟' : '砰！'));

  // 说话的是来客，气泡就挂在它自己头顶上（el 就是那一只）
  const lines = POKE_LINES[act] || POKE_LINES.feed;
  showBubble(`${who}：${lines[Math.floor(Math.random() * lines.length)]}`, 2600, el);

  // 捎句话给对方。送不到也不影响本机已经演完的这一下
  try {
    await window.pet.vpetVisitPoke(v.id, act);
  } catch {}
}

/* ============================================================
   被揍一顿的样子：脑袋上鼓一个大包，身上蹭一身泥
   ------------------------------------------------------------
   不做抓痕。抓痕在这么小的宠物身上（蟑螂才 8 像素）永远像几根头发丝，
   包和泥反而一眼就认得出「它被揍了」。

   两件事都按「宠物图自己那一块」算（data-l/t/w/h），不按 120 大方框 ——
   图只占方框的一部分，按方框摆会飘到旁边的空白上。
   尺寸按「它现在在屏幕上多少像素」算：同一只猫，三只一起做客时 22 像素、
   单独来做客时 47 像素，按比例画的话人一多就看不见了。

   脑袋在哪不能自动找：老鹰侧身、鱼朝左朝右、蟑螂是俯视，
   按「图最上面那一点」找会找到翅膀尖和触角上。所以每张图记一个位置。

   表里记的是「头顶那一点」—— 脑袋轮廓的最高处，不是脸中间。
   这些数是量出来的，不是估的：先在这套画法里找眼睛（黑眼珠里那块白高光，
   四周一圈黑，这个特征几乎不会认错），再从眼睛那一列往上扫，
   扫到「两只眼睛落在同一块肉里」的那一行 —— 那就是头盖骨，再往上是耳朵尖。
   侧身、俯视的（乌龟、鱼、老鹰、恐龙）眼睛位置不可靠，
   是照着透明轮廓的逐行宽度表手工读的：找脑袋那一团，取它最高的地方。

   x 取「脑袋顶上最高那一块的中间」：正脸的就是两眼中间；
   侧身的就是脑袋轮廓最高那一小段的中点 —— 别取整个脑袋的平均中点，
   带长嘴的（霸王龙）会被嘴拉偏，包就跑到鼻梁上去了。
   包画在这个点上，左右才不会偏到耳朵外面去。 */
const HURT_HEAD = {
  // 正脸朝前坐着的：头盖骨就在两眼之间往上、两块肉合拢的那一行
  'cat-orange':      { x: 0.29, y: 0.11 },
  'cat-calico':      { x: 0.37, y: 0.13 },
  'cat-cow':         { x: 0.30, y: 0.12 },
  'cat-tabby':       { x: 0.30, y: 0.11 },
  'dog-shiba':       { x: 0.34, y: 0.11 },
  'dog-corgi':       { x: 0.30, y: 0.15 },
  'dog-dachshund':   { x: 0.23, y: 0.03 },
  'dog-samoyed':     { x: 0.34, y: 0.09 },
  // 乌龟是俯着拍的：脑袋在壳前面，壳顶是整张图的最高处，别取那个。
  // 取眼睛上方那一小段——眉骨到头盖骨之间
  'turtle-grass':    { x: 0.29, y: 0.24 },
  'turtle-brazil':   { x: 0.28, y: 0.24 },
  'turtle-land':     { x: 0.26, y: 0.42 },
  'turtle-snapper':  { x: 0.27, y: 0.25 },
  // 鱼横着游，脑袋都在左边那一端；身子中间最高的是背鳍，不能取
  'fish-koi':        { x: 0.15, y: 0.26 },
  'fish-guppy':      { x: 0.14, y: 0.33 },
  'fish-betta':      { x: 0.23, y: 0.29 },
  'fish-angelfish':  { x: 0.17, y: 0.39 },
  // 蟑螂是俯视，脑袋在最上面正中
  'roach-german':    { x: 0.50, y: 0.22 },
  'roach-american':  { x: 0.49, y: 0.17 },
  'roach-australian':{ x: 0.50, y: 0.22 },
  'roach-smokybrown':{ x: 0.49, y: 0.18 },
  // 白鹰朝观众飞过来：白脑袋在下面（上面那两团是翅膀），白头正中有黄喙
  'eagle-bald':      { x: 0.37, y: 0.57 },
  // 另外三种是侧身停着的：翅膀在上、脑袋在下面，照着黄喙的位置往上一点取
  'eagle-golden':    { x: 0.29, y: 0.58 },
  'eagle-redtail':   { x: 0.54, y: 0.57 },
  'eagle-goshawk':   { x: 0.24, y: 0.70 },
  // 恐龙：霸王龙和三角龙脑袋在左上，剑龙在最左，腕龙在长脖子顶
  // 霸王龙是侧身朝左：眼睛在 0.31，头盖骨就在眼睛正上方那一团。
  // 再往左 0.15~0.21 还有一块小凸起，那是鼻梁，不是头顶 —— 别取那个
  'dino-trex':       { x: 0.30, y: 0.01 },
  'dino-trike':      { x: 0.20, y: 0.12 },
  'dino-stego':      { x: 0.15, y: 0.35 },
  'dino-brachio':    { x: 0.13, y: 0.02 },
  // 黄皮：正脸，脑袋在最上面。取两只眼睛中间、两只耳朵合拢的那一行
  'huangpi-naia':    { x: 0.51, y: 0.02 },
  'huangpi-feidudu': { x: 0.44, y: 0.14 },
  'huangpi-niulai':  { x: 0.50, y: 0.05 },
  'huangpi-lulu':    { x: 0.50, y: 0.03 },
};

/* 把宠物图画进一张小画布，读回透明通道。
   有了它，泥点就能只落在「这张图有肉的地方」，不会蹭到轮廓外的空气上。
   图是本地 file://，同源，能读；万一读不到（比如以后换成网络图）
   就退回「按身体中间撒」——脏一点也比整块不显示强。 */
const hurtMaskCache = new Map();     // 图片地址 → { w, h, a } 或 null
function petMask(img) {
  const src = img.currentSrc || img.src || '';
  if (hurtMaskCache.has(src)) return hurtMaskCache.get(src);
  let m = null;
  try {
    const nw = img.naturalWidth || 0;
    const nh = img.naturalHeight || 0;
    if (nw > 0 && nh > 0 && img.complete) {
      const MW = 64;
      const MH = Math.max(8, Math.round(MW * nh / nw));
      const c = document.createElement('canvas');
      c.width = MW; c.height = MH;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(img, 0, 0, MW, MH);
      const d = g.getImageData(0, 0, MW, MH).data;
      const a = new Uint8Array(MW * MH);
      // 每个像素的颜色也留一份：肿包得用「脑袋那一块的毛色」，
      // 不能整只用一种色 —— 花猫、奶牛身上好几种颜色
      const px = new Uint8Array(MW * MH * 3);
      let sr = 0, sg = 0, sb = 0, sn = 0;
      for (let i = 0, j = 0; i < a.length; i++, j += 4) {
        a[i] = d[j + 3] > 40 ? 1 : 0;
        px[i * 3] = d[j]; px[i * 3 + 1] = d[j + 1]; px[i * 3 + 2] = d[j + 2];
        if (d[j + 3] > 200) { sr += d[j]; sg += d[j + 1]; sb += d[j + 2]; sn++; }
      }
      m = { w: MW, h: MH, a, px, avg: sn ? [sr / sn, sg / sn, sb / sn] : [200, 160, 130] };
    }
  } catch (e) { m = null; }
  hurtMaskCache.set(src, m);
  return m;
}

/* 表里记的是「脑袋大致在哪」，但有些图上那个点正好落在两根触角中间的空隙里
   （蟑螂）、或者脖子旁边的空白里（白鹰侧着站）。包飘在空气上就成了外挂贴纸。
   所以画之前把它挪到最近的一块肉上。

   只认「实心」的地方：四周两格都有肉才算。不这么挑的话，蟑螂的触角、
   老鹰的翅尖这些一根线宽的地方也会被当成身体，包就长到触角上去了 ——
   那里离得比真正的脑袋还近。

   挪的距离也有限（超过图宽的三成就当没找到，保持原样），
   免得表里写错一个数就把包甩到别的部位上。 */
function snapToBody(m, x, y) {
  if (!m) return { x, y };
  const col = Math.round(x * (m.w - 1));
  const row = Math.round(y * (m.h - 1));
  // 表里那个点本身就在肉上：不动。手填的位置比自动找的准，
  // 而且头顶这种地方本来就贴着轮廓，按「实心」去挑反而会被推到脸上
  if (m.a[row * m.w + col]) return { x, y };
  let best = null, bestScore = Infinity;
  const limit = 0.30 * 0.30;
  for (let yy = 2; yy < m.h - 2; yy++) {
    for (let xx = 2; xx < m.w - 2; xx++) {
      const i = yy * m.w + xx;
      if (!m.a[i]) continue;
      // 实心：周围两格都有肉（和挑泥点用的是同一套判断）
      let solid = true;
      for (let dy = -2; dy <= 2 && solid; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (!m.a[i + dy * m.w + dx]) { solid = false; break; }
        }
      }
      if (!solid) continue;
      const dx = (xx - col) / m.w, dy = (yy - row) / m.h;
      const d2 = dx * dx + dy * dy;
      if (d2 > limit) continue;
      // 一样近的时候选靠上的那一块：脑袋在身体上面
      const score = d2 + (yy > row ? 0.0006 : 0);
      if (score < bestScore) { bestScore = score; best = { x: xx / (m.w - 1), y: yy / (m.h - 1) }; }
    }
  }
  return best || { x, y };
}

/* 脑袋那一块是什么颜色。肿包的颜色从这上面混出来 ——
   整只取平均色的话，花猫、奶牛这种身上好几种颜色的，
   包的颜色会跟脑袋对不上，一眼就看出是外面贴上去的。

   只算「有肉、又不是描边」的格子：宠物画都有一圈黑描边，
   把黑算进去颜色就全糊成灰的了。 */
function furAt(m, x, y) {
  if (!m || !m.px) return [200, 160, 130];
  const cx = Math.round(x * (m.w - 1));
  const cy = Math.round(y * (m.h - 1));
  const R = Math.max(3, Math.round(m.w * 0.13));
  let r = 0, g = 0, b = 0, n = 0;
  for (let dy = -R; dy <= R; dy++) {
    for (let dx = -R; dx <= R; dx++) {
      const xx = cx + dx, yy = cy + dy;
      if (xx < 0 || yy < 0 || xx >= m.w || yy >= m.h) continue;
      const i = yy * m.w + xx;
      if (!m.a[i]) continue;
      const pr = m.px[i * 3], pg = m.px[i * 3 + 1], pb = m.px[i * 3 + 2];
      // 黑描边（三个通道都很暗）不算
      if (pr < 70 && pg < 70 && pb < 70) continue;
      r += pr; g += pg; b += pb; n++;
    }
  }
  return n ? [r / n, g / n, b / n] : m.avg;
}

/* 泥点落在哪：在「有肉、且往里缩了两格」的地方挑，挑一个就把周围一圈排除，
   这样泥点是散开铺在身上的，不会挤成一坨。 */
function pickDirtSpots(m, count, seed) {
  const pts = [];
  if (m) {
    for (let y = 2; y < m.h - 2; y++) {
      for (let x = 2; x < m.w - 2; x++) {
        const i = y * m.w + x;
        if (!m.a[i]) continue;
        let ok = true;
        for (let dy = -2; dy <= 2 && ok; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            if (!m.a[i + dy * m.w + dx]) { ok = false; break; }
          }
        }
        if (ok) pts.push({ x: x / m.w, y: y / m.h });
      }
    }
  }
  // 身体下半截优先：脸别糊成泥猴，脏要脏在身上
  const low = pts.filter((p) => p.y > 0.30);
  const pool = low.length > 10 ? low : pts;
  if (!pool.length) {
    // 读不到图（或者整张都是透明的）：退回身体中间撒几个
    return [{ x: 0.5, y: 0.45 }, { x: 0.36, y: 0.6 }, { x: 0.64, y: 0.58 },
            { x: 0.46, y: 0.72 }, { x: 0.6, y: 0.4 }].slice(0, count);
  }
  const out = [];
  let s = seed || 1;
  for (let tries = 0; tries < 400 && out.length < count; tries++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    const p = pool[s % pool.length];
    let far = true;
    for (const q of out) {
      const dx = p.x - q.x, dy = p.y - q.y;
      if (dx * dx + dy * dy < 0.11 * 0.11) { far = false; break; }
    }
    if (far) out.push(p);
  }
  return out;
}

let hurtSeq = 0;

function addHurt(el) {
  const img = el.querySelector('.vp-photo-img');
  if (!img) return;
  const L = parseFloat(img.dataset.l) || 0;
  const T = parseFloat(img.dataset.t) || 0;
  const W = parseFloat(img.dataset.w) || 120;
  const H = parseFloat(img.dataset.h) || 120;

  const elW = el.getBoundingClientRect().width || 60;
  const k = 120 / elW;                                    // 屏幕上 1 像素 = 坐标系里多少
  const px = Math.max(4, Math.min(W, H) / k);             // 宠物图在屏幕上多少像素

  const n = (v) => v.toFixed(2);
  const uid = 'hurt' + (++hurtSeq);

  /* 大包直径：按宠物体格的两成算，屏幕上 4 ~ 22 像素。
     两成大约是一个脑袋的三分之一宽 —— 看得出肿了，又不至于盖住整张脸。
     以前按三成、上限 30 像素算，一百多像素的宠物上包有脸那么大，
     整只像顶着个红气球；缩到两成、上限 22 才像「脑袋上起了个包」。 */
  const bumpD = Math.max(4, Math.min(px * 0.20, 22));
  const rb = bumpD / 2 * k;
  /* 描边粗细：宠物画本身是粗黑描边（一百多像素的猫，轮廓有三四像素宽），
     包的轮廓得跟它一样粗 —— 之前卡在 1.1 像素，细得像根头发，
     所以包看着像一颗浮在脑袋上的樱桃，不像长在身上的。 */
  const lw = Math.max(0.8, Math.min(px * 0.017, 3.2)) * k;

  // ---- 泥点 ----
  const mask = petMask(img);
  const spots = pickDirtSpots(mask, 12, 7 + (el.dataset.visitId || '').length);

  /* 脑袋的位置：查表。表里没有的品种（以后新加的）就退回正上方。
     表里记的是「头顶那一点」—— 脑袋轮廓的最高处。
     包就骑在这条线上，圆心只往下挪一成的半径，让包的大半鼓在轮廓外面。
     以前压了 0.58 个半径 —— 那会儿表里的 y 也是估的、本来就偏低，
     两个偏低叠在一起，包就整个掉进脸里，再加上描边只剩个红点。
     不过「鼓在外面」只对正脸、侧脸的猫狗鱼成立：乌龟、蟑螂、恐龙这些
     在二维投影里脑袋本来就压在身子（或翅膀）前面，包画在头顶上会落在
     轮廓里面，这是对的 —— 位置对不对看的是包心在不在脑袋顶上，
     不是看它露出轮廓多少。 */
  const key = `${el.dataset.species}-${el.dataset.variant}`;
  const head = HURT_HEAD[key] || { x: 0.5, y: 0.12 };
  const drop = rb * 0.10;
  const tgt = snapToBody(mask, head.x, head.y + drop / H);
  const bx = L + tgt.x * W;
  const by = T + tgt.y * H;
  /* 泥点多大：屏幕上 2.5 ~ 8 像素。
     之前按身体的一成半算，一百多像素的宠物上泥块有三十多像素宽，
     整只像被人泼了酱油 —— 泥是蹭上去的，本来就该是一小块一小块的。
     但缩得太狠又看不见了：平时宠物只有 40 来像素，半径 4 像素的泥点
     远看就是几个灰点。所以下限抬到 2.5，按身高的百分之十一算。 */
  const blobR = Math.max(2.5, Math.min(px * 0.11, 8));

  /* 一块泥的形状：正圆看着像贴了个圆点，轮廓扭几下的才像蹭上去的。
     八个方向各取一个点，半径随机扭 0.7~1.2 倍，再用中点连成圆滑的圈。 */
  const blobPath = (cx, cy, rx, ry, seed) => {
    const N = 8;
    const pts = [];
    let s = seed || 1;
    for (let i = 0; i < N; i++) {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      const wob = 0.70 + (s % 1000) / 1000 * 0.50;
      const a = (i / N) * Math.PI * 2;
      pts.push([cx + Math.cos(a) * rx * wob, cy + Math.sin(a) * ry * wob]);
    }
    const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const st = mid(pts[N - 1], pts[0]);
    let d = `M${n(st[0])},${n(st[1])}`;
    for (let i = 0; i < N; i++) {
      const p = pts[i], q = pts[(i + 1) % N], m = mid(p, q);
      d += `Q${n(p[0])},${n(p[1])} ${n(m[0])},${n(m[1])}`;
    }
    return d + 'Z';
  };

  /* 泥：一小块不规则的印子，外面套一圈更亮的土色。
     浅色毛上深色那层显眼，深色毛上亮边显眼，两种毛都看得清。
     整组套一层模糊：泥的边是糊的，硬边看着像贴纸。 */
  const blur = (blobR * k * 0.18).toFixed(2);
  let dirt = `<g filter="url(#${uid}b)">`;
  spots.forEach((p, i) => {
    const dx = L + p.x * W, dy = T + p.y * H;
    const rx = blobR * (0.55 + (i % 3) * 0.30) * k;
    const ry = rx * (0.62 + (i % 2) * 0.34);
    /* 泥块两层：外面一圈浅土色（深色毛上靠它显形），
       里面是深褐色的泥。两层都画得实一点 —— 之前太淡，远看根本看不见。 */
    dirt += `<path data-k="rim" d="${blobPath(dx, dy, rx * 1.55, ry * 1.55, i * 977 + 13)}" ` +
      `fill="rgba(198,172,132,.34)"/>` +
      `<path data-k="dirt" d="${blobPath(dx, dy, rx, ry, i * 613 + 29)}" ` +
      `fill="rgba(58,40,24,.72)"/>`;
    // 旁边甩一两粒小泥星，看着是「蹭上去的」而不是画上去的
    for (let j = 0; j < 2; j++) {
      const a = i * 1.7 + j * 2.4;
      const rr = Math.max(0.5, blobR * (j ? 0.16 : 0.26)) * k;
      dirt += `<circle cx="${n(dx + Math.cos(a) * rx * 1.75)}" ` +
        `cy="${n(dy + Math.sin(a) * ry * 1.75)}" ` +
        `r="${n(rr)}" fill="rgba(74,54,38,.34)"/>`;
    }
  });
  dirt += '</g>';

  /* ---- 大包 ----
     画法跟宠物本身一样：平涂 + 一圈粗黑线。

     关键在于「包里面装的是毛色，不是红色」——
     红球贴在头上永远像颗樱桃；填成这只宠物脑袋上的颜色、再盖住脑袋那道轮廓线，
     看着就是脑袋自己鼓出来一块。红色只作为底下一层淤血透出来，
     再加上一块高光，才显得是肿的。

     之前试过渐变、投影、只描上半圈那一套「写实」画法，出来的包立体得像颗樱桃，
     跟旁边那些平涂的小动物根本不是一个画风 —— 一眼就看出是贴上去的。 */
  // 用「脑袋那一块」的毛色，不用整只的平均色：花猫、奶牛身上好几种颜色
  const fur = furAt(mask, tgt.x, tgt.y);
  const mix = (a, b, t) => `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)},` +
    `${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)})`;
  /* 包的颜色：往毛色里兑红。兑得少了跟毛一个色，包就糊在脑袋上看不出来；
     兑得多了又成了贴上去的红球。五成左右刚好 —— 看得出是这块肉肿了，
     又还是这只宠物自己的颜色。 */
  const cSkin = mix(fur, [226, 84, 66], 0.52);
  const cBruise = mix(fur, [166, 34, 24], 0.90);   // 底下的淤血
  const cHi = mix(fur, [255, 250, 246], 0.86);     // 高光
  const ink = 'rgba(38,24,20,.80)';                // 跟宠物描边一个色系

  /* 包的形状：圆滚滚的一坨，比正圆稍微扁一点点。
     这个画风里「头上肿了个包」就是一整圈黑线围起来的圆 —— 圈里换成肉色，
     脑袋原来那道线被盖住，看着就是脑袋自己鼓出来一块。
     描边要跟宠物一样粗，细了就成气球。 */
  const bumpD2 = blobPath(bx, by, rb, rb * 0.88, 4271);
  const clipId = uid + 'c';

  let bump =
    `<g class="vHurtBump">` +
      `<path data-k="bump" d="${bumpD2}" fill="${cSkin}" stroke="${ink}" ` +
        `stroke-width="${n(lw)}" stroke-linejoin="round"/>` +
      // 淤血：靠下半截透出来一层红，越靠下越深
      `<g clip-path="url(#${clipId})">` +
        `<ellipse cx="${n(bx)}" cy="${n(by + rb * 0.58)}" rx="${n(rb * 0.98)}" ` +
          `ry="${n(rb * 0.60)}" fill="${cBruise}" opacity=".38"/>` +
        `<ellipse cx="${n(bx)}" cy="${n(by + rb * 0.84)}" rx="${n(rb * 0.70)}" ` +
          `ry="${n(rb * 0.38)}" fill="${cBruise}" opacity=".34"/>` +
      `</g>` +
      // 高光：一大一小，歪着放，才像鼓起来的圆东西
      `<ellipse cx="${n(bx - rb * 0.30)}" cy="${n(by - rb * 0.34)}" ` +
        `rx="${n(rb * 0.30)}" ry="${n(rb * 0.16)}" fill="${cHi}" opacity=".95" ` +
        `transform="rotate(-22 ${n(bx - rb * 0.30)} ${n(by - rb * 0.34)})"/>` +
      `<ellipse cx="${n(bx + rb * 0.30)}" cy="${n(by - rb * 0.06)}" ` +
        `rx="${n(rb * 0.09)}" ry="${n(rb * 0.06)}" fill="${cHi}" opacity=".55"/>` +
    `</g>`;

  /* 疼出来的三根小线：短短的三道，指着头顶外面。
     以前画成尖三角，看着像触角；改成两头圆的小棒，才像漫画里那几道「疼」的线。 */
  for (let i = 0; i < 3; i++) {
    const a = -Math.PI / 2 + (i - 1) * 0.80;
    const ca = Math.cos(a), sa = Math.sin(a);
    const r0 = rb * 1.12, r1 = rb * 1.42;
    bump += `<line x1="${n(bx + ca * r0)}" y1="${n(by + sa * r0)}" ` +
      `x2="${n(bx + ca * r1)}" y2="${n(by + sa * r1)}" ` +
      `stroke="rgba(46,26,20,.55)" stroke-width="${n(lw * 0.85)}" stroke-linecap="round"/>`;
  }

  /* 画进「会抖的那一层」里，不画在外壳上。
     揍的时候抖的是 .vp-bob（宠物图那一层），外壳另有一下后坐。
     画在外壳上的话，抖的那 450 毫秒里宠物在动、包和泥不动，
     看起来像贴纸浮在旁边。画进 .vp-bob 就跟着一起抖 ——
     它的外框和外壳一样大，所以坐标不用改。 */
  const host = el.querySelector('.vp-bob') || el;
  host.insertAdjacentHTML('beforeend',
    `<svg class="vHurt" viewBox="0 0 120 120" aria-hidden="true" overflow="visible">` +
      `<defs>` +
        // 淤血只能留在包的轮廓里，不能糊到外面的毛上
        `<clipPath id="${clipId}">` +
          `<path d="${bumpD2}"/>` +
        `</clipPath>` +
        // 泥的边糊一点，看着是蹭上去的，不是贴上去的圆点
        `<filter id="${uid}b" x="-60%" y="-60%" width="220%" height="220%">` +
          `<feGaussianBlur stdDeviation="${blur}"/>` +
        `</filter>` +
      `</defs>` +
      dirt + bump +
    `</svg>`);
}

/* 来客怎么摆（fitVisitors）
   ------------------------------------------------------------
   要点：
     1) 大小按品种算，不按「第几只」算。恐龙 3 倍、蟑螂半只大，
        排第几个都一样大，不会因为站到第三位就缩成一小团。
     2) 人多了把大家伙一起缩小（视角拉远），不是把后来的那只往外赶。
        排成两三排试过，抬高的后排看着像飘在半空，还挡不住前面的大恐龙，
        所以最后就是一条地平线、一个缩放。
     3) 老鹰不落地，悬在画面中上部，跟天上的鹰一样。

   位置按「脚底」算，不按画框：图在 120 单位的方框里，脚底在 ground
   那条线上（一般 106），不同的倍数下框会差很多，按框摆会一只高一只低。
   ground = data-t + data-h，直接从画出来的图上读，不用另外抄一份参数。 */
let ownCapPx = 0;   // 视角拉远时，自家那只最多画多宽（像素）。0 = 不限
/* 自家那只「不缩」的时候有多宽（像素）。fitPet 每次量完顺手记下来。
   排客人时得按这个数算，不能按眼下量到的宽度 —— 否则上一轮缩过一次，
   这一轮又拿缩过的宽度去算，会一轮比一轮小，越挤越小。 */
let ownNatW = 0;
/* 自家那只「缩到最小」还有多宽。平时它缩到 35% 就不再缩了（再小看不清）；
   但人特别多、整幅画面一起往后退的时候，卡在 35% 会让它比客人还大，
   「恐龙大」就反过来了。所以拉远视角时改用绝对下限：还看得见、点得着就行。 */
const OWN_MIN_PX = 16;

/* 自家那只站在画面横向的百分之多少处。0.5 = 正中间。
   有客人来的时候由 fitVisitors() 算出来，写进 CSS 变量 --ownCx。
   变化太小的就不动它 —— 否则「挪位 → 重新量 → 再挪」会来回抖。 */
let ownCxPct = 0.5;

function setOwnCx(pct) {
  const next = Math.max(0.08, Math.min(0.92, pct));
  if (Math.abs(next - ownCxPct) < 0.002) return;
  ownCxPct = next;
  const scene = $('scene');
  if (scene) scene.style.setProperty('--ownCx', (next * 100).toFixed(2) + '%');
}

const V_MARGIN = 8;      // 左右留白
const V_GAP = 12;        // 宠物之间的缝（视角拉远时跟着一起缩）
const V_TOP_PAD = 38;    // 头顶至少留这么多（名字牌还要挂在头顶上面）
/* 客人画得比这还窄就不挂名字牌了 —— 牌子比它还大，糊在脸上什么都看不清。
   这只是第一道关；牌子互相压到的话，底下还会再摘掉一些（见 fitVisitors 末尾） */
const V_TINY = 20;
/* 视角最多拉到多远。再小就真成一个个点了 —— 但「不限数量」的底线是
   谁都不能被切到画面外，所以这个数压得很低。正常串门（十来只）根本到不了；
   只有几十只同时挤进来这种极端情况才会用上，那时候小点也比被切掉强。 */
const V_ZOOM_MIN = 0.02;

function fitVisitors() {
  const scene = $('scene');
  const layer = $('visitorLayer');
  if (!scene || !layer) return;
  const sb = scene.getBoundingClientRect();
  if (!sb.height) return;
  const els = Array.prototype.slice.call(layer.querySelectorAll('.visitor'));
  const mine = document.querySelector('#petWrap .vp-photo-img');
  if (!mine) { ownCapPx = 0; setOwnCx(0.5); return; }   // 还没领养，没有「自家那只」要摆

  // 客人都走了：自家那只站回正中间，大小也放回原样
  if (!els.length) {
    if (ownCapPx) { ownCapPx = 0; fitPet(); }
    setOwnCx(0.5);
    return;
  }
  // 老版本会因为大客人把自家那只缩小，现在不这么干了：客人再大，
  // 自家那只也是主人，按原来的大小站。把上次留下的上限清掉
  if (ownCapPx) { ownCapPx = 0; fitPet(); }

  // 每只客人的几何信息：图在 120 方框里多宽多高、脚踩在哪、按品种该多大
  const info = [];
  for (const el of els) {
    const img = el.querySelector('.vp-photo-img');
    if (!img || !img.dataset.w || !img.dataset.h) continue;
    const dw = +img.dataset.w;
    const dh = +img.dataset.h;
    const species = el.dataset.species || 'cat';
    info.push({
      el, img, dw, dh,
      ground: (+img.dataset.t) + dh,          // 脚底在 120 方框里的位置
      mul: VISITOR_MUL[species] || 1,
      fly: !!VISITOR_FLY[species],
    });
  }
  if (!info.length) return;

  const ownBox = mine.getBoundingClientRect();
  // 按「不缩的时候有多宽」算，不能按眼下量到的 —— 上次缩过的话，
  // 这次再拿缩过的宽度当基准，会越算越小（见 ownNatW 的说明）
  const ownW = ownNatW || ownBox.width || $('petWrap').getBoundingClientRect().width;

  /* 脚底那条线：跟自家那只平时站的地方对齐。
     不用 getBoundingClientRect 量图 —— 它一直在轻轻呼吸、被摸时还会蹦，
     量出来是个一直在动的数，客人就会跟着抖。按排版算：
       petWrap 里居中放一个正方形画框，图在画框里按 data-t/data-h 摆，
     脚底 = 画框顶 + (data-t + data-h) × 画框边长。
     蟑螂飞起来时整只被提上去了，但客人还是站地上 —— 这里按排版位置算，
     不用管那一下上提。 */
  const wrap = $('petWrap');
  let ownFoot = 0;
  if (wrap) {
    const side = Math.min(wrap.clientWidth, wrap.clientHeight);
    const topPct = parseFloat(mine.style.top) / 100 || 0;
    const hPct = parseFloat(mine.style.height) / 100 || 0;
    ownFoot = wrap.offsetTop + (wrap.clientHeight - side) / 2 + (topPct + hPct) * side;
  }
  if (!(ownFoot > 0)) ownFoot = ownBox.bottom - sb.top;
  const G = Math.min(sb.height - 6, Math.max(sb.height * 0.5, ownFoot));

  /* 全部站成一排，同一条地面线；人多就把视角一起拉远。
     试过站成两三排（后排缩小、抬高一点），但抬起来就飘在半空，
     后排要是站了只大恐龙还比前排高，看着更怪。用户要的就是「视角拉远」，
     那就老老实实大家一起往后退：同一条地平线、同一个缩放。

     排序只是为了让画面稳定（不然同样的名单每次重排位置会变），
     大的排在中间靠近自家那只，小的往两边去。 */
  const row0 = info.slice().sort((a, b) => b.mul - a.mul);

  /* 一只普通大小（倍数 1）的客人画多高：按场景高度定，不看自家那只是什么。
     以前按自家宠物的高度算 —— 自己养的是恐龙（三倍大）时，一只来做客的猫
     会被算得跟恐龙一样高，「恐龙大」就没了。这里统一用场景当尺子。

     定下来之前先看竖着放不放得下：恐龙是三倍，站直了能顶出画面。
     放不下就把「一只普通客人」整体调矮一点 —— 所有客人一起按比例缩，
     恐龙还是三倍大，只是不顶天了。 */
  const heightRoom = G - V_TOP_PAD;
  let unit = Math.min(110, Math.max(28, sb.height * 0.34));
  let tallest = 0;
  for (const x of row0) tallest = Math.max(tallest, x.mul);
  // 注意是「把 unit 压到 heightRoom / tallest」，不是「乘」那个比例：
  // 乘的话单位还是原来那么高，算出来反倒更大（恐龙会变成八千像素）
  if (tallest > 0 && unit * tallest > heightRoom) unit = heightRoom / tallest;
  unit = Math.max(14, unit);

  /* 客人左右分开站，自家那只在正中间。
     不是简单对半分：恐龙比蟑螂宽三倍，按「只数」分会一边挤一边空。
     这里按「画出来的宽度」分，哪边窄就往哪边放，两边尽量一样宽。 */
  const left = [], right = [];
  let lw = 0, rw = 0;
  for (const x of row0) {
    const w = unit * x.mul * x.dw / x.dh;
    if (lw <= rw) { left.push(x); lw += w + V_GAP; }
    else { right.push(x); rw += w + V_GAP; }
  }

  /* 一组客人排开有多宽。
     缝（V_GAP）也要跟着视角一起缩 —— 不然人一多，光缝就吃掉半屏，
     宠物缩到看不见了还排不下。视角拉远是整幅画面一起退，缝当然也得退。 */
  const rowWidth = (row, z) => {
    let sum = V_GAP * z * Math.max(0, row.length - 1);
    for (const x of row) sum += unit * x.mul * z * x.dw / x.dh;
    return sum;
  };

  /* 定「视角拉远」的倍数 zoom。
     自家那只和所有客人乘同一个倍数 —— 相对大小不变（恐龙还是三倍），
     只是整体变小，像镜头往后退。窗口就那么大，人多了只能这么办；
     与其把后来的赶回去，不如大家一起小一点。

     算不出来就二分：条件本身不复杂，但自家那只缩到最小有个下限
     （OWN_MIN_PX），到那个尺寸以后它就不再跟着缩了，
     所以不是一条直线，直接解容易解错。 */
  const halfRoom = Math.max(0, sb.width / 2 - V_MARGIN);
  const fitsAt = (z) => {
    // 自家那只实际画多宽：跟着缩，但不会小于 OWN_MIN_PX
    const ow = Math.max(OWN_MIN_PX, ownW * z);
    const gap = V_GAP * z;
    if (left.length && ow / 2 + gap + rowWidth(left, z) > halfRoom) return false;
    if (right.length && ow / 2 + gap + rowWidth(right, z) > halfRoom) return false;
    return true;
  };
  let zoom = 1;
  if (!fitsAt(1)) {
    let lo = 0.02, hi = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (fitsAt(mid)) lo = mid; else hi = mid;
    }
    zoom = lo;
  }
  zoom = Math.max(V_ZOOM_MIN, Math.min(1, zoom));

  // 自家那只站正中间；客人分左右两边，紧挨着它。
  // 先定位置再缩：fitPet 要按中心点算左右还剩多少地方
  setOwnCx(0.5);

  // 自家那只跟着一起缩（zoom 只缩不放），相对大小才不变。
  // 但它有个绝对下限 OWN_MIN_PX，缩不到更小 ——
  // 按它「实际能缩到多小」来算，不然位置会算得比实际窄，压到客人身上
  const ownWz = Math.max(OWN_MIN_PX, ownW * zoom);
  ownCapPx = ownWz < ownW - 0.5 ? ownWz : 0;
  fitPet();

  // 摆一排。每只先按「图多高」算，再反推画框多大、框摆在哪。
  // 图在框里是居中的：想让图占住 [x, x+w]，框的左边就是 x - (F-w)/2
  const gap = V_GAP * zoom;
  const placed = [];        // 摆完以后记一下位置，回头决定名字牌挂不挂
  const placeRow = (row, startX) => {
    let cursor = startX;
    for (const x of row) {
      const H = unit * x.mul * zoom;            // 图多高
      const W = H * x.dw / x.dh;                // 图多宽
      const F = H * 120 / x.dh;                 // 画框（120 单位方框）多大
      let bottomY = G;                          // 图底边（脚底）的纵坐标

      if (x.fly) {
        // 老鹰不落地：悬在画面中上部。
        // 头顶不能顶出画面，所以最少留 V_TOP_PAD
        const flyBottom = G - Math.max(sb.height * 0.34, H * 0.2);
        bottomY = Math.max(V_TOP_PAD + H, Math.min(bottomY, flyBottom));
      }

      const frameTop = bottomY - x.ground * H / x.dh;
      x.el.style.width = F.toFixed(2) + 'px';
      x.el.style.height = F.toFixed(2) + 'px';
      x.el.style.left = (cursor - (F - W) / 2).toFixed(2) + 'px';
      x.el.style.top = frameTop.toFixed(2) + 'px';
      x.el.style.right = 'auto';                // 只按左上摆，别让 right/bottom 打架
      x.el.style.bottom = 'auto';
      // 图往上撑出去多少，名字牌子就往上挂多少，别压在脸上
      const up = Math.max(0, (x.dh - x.ground) * H / x.dh);
      x.el.style.setProperty('--vOver', up.toFixed(2) + 'px');
      placed.push({ el: x.el, cx: cursor + W / 2, w: W });
      cursor += W + gap;
    }
  };

  // 左边那组从自家那只左边往左排：算好总宽，整组贴过去
  const ownCx = sb.width / 2;
  placeRow(left, ownCx - ownWz / 2 - gap - rowWidth(left, zoom));
  // 右边那组从自家那只右边往右排
  placeRow(right, ownCx + ownWz / 2 + gap);

  /* 名字牌挂不挂。
     牌子比宠物宽得多（最多 96px），人一多，两只宠物的牌子就会叠在一起，
     字糊成一团，还不如不挂 —— 点一下照样会说话，牌子只是好看。
     规则：从左往右过一遍，牌子会压到「上一个已经挂上的牌子」就不挂；
     太小的那只（V_TINY）本来就不挂。
     量的是牌子的真实宽度（名字长短不一样），所以先把 tiny 去掉再量。 */
  for (const p of placed) p.el.classList.remove('tiny');
  const shown = [];
  for (const p of placed.sort((a, b) => a.cx - b.cx)) {
    const nm = p.el.querySelector('.vName');
    if (!nm || p.w < V_TINY) { p.el.classList.add('tiny'); continue; }
    const half = (nm.offsetWidth || 60) / 2 + 4;
    const last = shown[shown.length - 1];
    if (last && p.cx - half < last.right) { p.el.classList.add('tiny'); continue; }
    shown.push({ right: p.cx + half });
  }
}


function petKindName(species) {
  const k = KINDS.find((x) => x.id === species);
  return k ? k.name : '宠物';
}

// 还没领养的时候，把来客排在领养页顶上，别让它在门口站着
function renderAdoptVisitors() {
  const box = $('adoptVisitors');
  if (!box) return;
  box.hidden = !visits.length;
  if (!visits.length) { box.innerHTML = ''; return; }
  const v = visits[0];
  box.innerHTML =
    window.petArt.thumb(v.pet.species, v.pet.variant) +
    `<div class="avText"><b>${esc(v.from)} 的${esc(v.pet.name)}</b> 来串门啦。` +
    `你也养一只，就能让它常来玩。</div>` +
    `<button id="adoptFromVisit">去看看</button>`;
  const b = $('adoptFromVisit');
  if (b) b.addEventListener('click', () => { $('kindTabs').scrollIntoView({ behavior: 'smooth' }); });
}

/* ---------- 好友面板 ---------- */
function renderSocial() {
  const list = $('friendList');
  if (!list) return;

  $('visitDot').hidden = !visits.length;
  $('visitBtn').classList.toggle('on', socialOpen);

  const allow = $('allowVisit');
  if (allow) allow.checked = social.allowVisit !== false;

  const friends = social.friends || [];
  list.innerHTML = '';
  $('friendEmpty').hidden = friends.length > 0;

  // 面板没展开就不用画名单，省得每次刷新都重排
  if (!socialOpen) return;

  const hint = $('socialHint');
  const reach = friends.filter((f) => f.canVisit).length;
  const doorN = friends.filter((f) => f.via === 'door').length;
  if (!friends.length) {
    hint.textContent = '好友本还是空的。打开聊天室，进一个房间，点在线的人就能加好友。';
  } else if (trip) {
    // 它出门了，先说它在哪 —— 比「谁能串」更当紧
    hint.textContent = `它正在 ${trip.to} 家玩。想让它回来就点「叫回来」，` +
      '或者等它自己玩够了回家。';
  } else if (doorN && doorN === reach) {
    hint.textContent = `${doorN} 位好友正开着桌宠，现在就能串门，不用进聊天室。`;
  } else if (doorN) {
    // 有的开着桌宠，有的只在同一个聊天室里
    hint.textContent = `${doorN} 位好友正开着桌宠，不用进聊天室就能串门；` +
      `另外 ${reach - doorN} 位在同一个聊天室里，也能串。`;
  } else if (reach) {
    hint.textContent = `有 ${reach} 位好友在同一个聊天室里，现在就能串门。` +
      '两边都开着桌宠、在同一个网络里的话，不进聊天室也能串。';
  } else {
    hint.textContent = '好友现在都没开桌宠（或者不在同一个网络里）。' +
      '串门要两边都开着桌宠、连在同一个网络上。';
  }

  for (const f of friends) {
    const li = document.createElement('li');
    const canVisit = !!f.canVisit;
    // 绿点 = 他正开着桌宠、在同一个网络里；蓝点 = 没听见，但你俩在同一个聊天室里
    const dotCls = f.via === 'door' ? ' on' : (f.canVisit ? ' room' : '');
    // 没有公钥的人，等多久都送不过去。这条得单独说，
    // 不然看着像「对方只是没开桌宠」。
    const stateText = !f.key
      ? '还没对过钥匙，一起进一次聊天室就行'
      : (f.via === 'door'
        ? '正开着桌宠，可以串门'
        : (f.canVisit ? '在同一个聊天室，可以串门'
          : (f.lastSeen ? '没开桌宠（上次见：' + timeAgo(f.lastSeen) + '）' : '没开桌宠')));

    // 只有「送过去」一个方向。没有「叫过来」——
    // 那等于隔着一台电脑指挥别人家的宠物，人家主人根本没点过。
    // 它已经在别人家做客的时候，这一只也送不出去（同一只不能同时在两处）。
    const away = !!trip;
    const here = away && trip.to === f.name;
    const label = here ? '正在他家玩' : (away ? '它出门了' : '送过去');
    const dis = !canVisit || !state.on || away;
    li.innerHTML =
      `<span class="fAvatar">${esc((f.name || '?').slice(0, 1))}` +
        `<i class="fDot${dotCls}"></i></span>` +
      `<span class="fWho"><b>${esc(f.name)}</b>` +
        `<span>${stateText}</span></span>` +
      `<span class="fActs">` +
        `<button data-act="send"${dis ? ' disabled' : ''}>${label}</button>` +
      `</span>`;
    for (const b of li.querySelectorAll('button')) {
      b.addEventListener('click', () => doVisit(f.name));
    }
    list.appendChild(li);
  }
}

/* 场景里的「它出门了」那条：在谁家、还剩多久、叫回来。
   它不在家的时候，家里那只淡出去（见 vpet.css 的 .scene.away），
   不然屏幕上还站着一只，跟「在别人家」对不上。 */
function renderTrip() {
  const bar = $('awayBar');
  const scene = $('scene');
  if (!bar || !scene) return;
  const away = !!(trip && state && state.on);
  bar.hidden = !away;
  scene.classList.toggle('away', away);
  if (!away) return;
  const mins = Math.max(1, Math.round((Number(trip.leftMs) || 0) / 60000));
  $('awayText').textContent = `在 ${trip.to} 家玩（${mins} 分钟后自己回来）`;
  bar.title = trip.kind === 'wander'
    ? `它自己偷偷溜去 ${trip.to} 家了。点「叫回来」就把它叫回来。`
    : `你把它送去 ${trip.to} 家了。点「叫回来」就把它叫回来。`;
}

function timeAgo(ts) {
  const d = Date.now() - Number(ts || 0);
  if (d < 60000) return '刚刚';
  if (d < 3600000) return Math.floor(d / 60000) + ' 分钟前';
  if (d < 86400000) return Math.floor(d / 3600000) + ' 小时前';
  return Math.floor(d / 86400000) + ' 天前';
}

async function doVisit(name) {
  if (visitBusy) return;
  visitBusy = true;
  try {
    const r = await window.pet.vpetVisit(name);
    if (!r || !r.ok) {
      showBubble((r && r.error) || '没送出去，等会儿再试', 3400);
      return;
    }
    showBubble(r.msg || `去 ${name} 家串门啦`, 3000);
    // 主进程已经把「它出门了」记下来了，这边赶紧跟上：
    // 不等下一轮推送，先把家里的那只收起来
    await refreshTrip();
  } finally {
    visitBusy = false;
  }
}

async function doRecall() {
  if (visitBusy) return;
  visitBusy = true;
  try {
    const r = await window.pet.vpetRecall();
    showBubble((r && r.msg) || ((r && r.error) || '叫回来了'), 3200);
    await refreshTrip();
  } finally {
    visitBusy = false;
  }
}

// 问主进程「它现在在不在家」。只改这一小块，不整页重画。
async function refreshTrip() {
  try {
    const r = await window.pet.vpetState();
    if (r && 'trip' in r) trip = r.trip || null;
  } catch {}
  renderTrip();
  renderSocial();
}

function toggleSocial() {
  socialOpen = !socialOpen;
  $('social').hidden = !socialOpen;
  if (socialOpen) renderSocial();
  $('visitBtn').classList.toggle('on', socialOpen);
}

/* ---------- 「点我摸摸」的小提示 ----------
   画面上看不出宠物能点，第一次进来给它挂个小手。
   摸过一次就记在本机，以后不再打扰；换成新宠物时会再提示一次。 */
const TAP_HINT_KEY = 'vpet-tap-hint-done';

function tapHintDone() {
  try { return localStorage.getItem(TAP_HINT_KEY) === '1'; } catch { return false; }
}

/* 提示要正好压在宠物头顶上，而宠物多大是随窗口变的，
   所以量一下它现在的位置再摆，窗口拉大拉小都不会飘走。 */
function placeTapHint() {
  const hint = $('tapHint');
  const scene = $('scene');
  if (!hint || !scene || hint.hidden) return;
  const img = document.querySelector('#petWrap .vp-photo-img');
  const target = img || $('petWrap');
  if (!target) return;
  const sb = scene.getBoundingClientRect();
  const tb = target.getBoundingClientRect();
  if (!tb.height) return;
  // 起飞那 0.2 秒里量到的是半路，按落定后的头顶算（见 flyPending）
  const tbTop = tb.top - flyPending();
  const h = hint.offsetHeight;
  // 头顶再往上 8px，但不能顶出场景
  const above = Math.round(tbTop - sb.top) - 8 - h;
  // 飞起来的时候整只贴着画面上沿，头顶那块地方要留给气泡，小手就挪到脚底下
  if (!flying && above >= 6) {
    hint.style.top = above + 'px';
    hint.dataset.side = 'above';
  } else {
    hint.style.top = Math.round(tb.bottom - sb.top) + 8 + 'px';
    hint.dataset.side = 'below';
  }
  hint.style.bottom = 'auto';
}

function syncTapHint() {
  const hint = $('tapHint');
  if (!hint) return;
  const show = !!state.on && !tapHintDone();
  hint.hidden = !show;
  placeTapHint();
}

function hideTapHint(remember) {
  const hint = $('tapHint');
  if (hint) hint.hidden = true;
  if (remember) {
    try { localStorage.setItem(TAP_HINT_KEY, '1'); } catch {}
  }
}

/* 点宠物时脚边荡开一圈水波，点没点中一眼就知道 */
function spawnRipple(x, y) {
  const el = document.createElement('div');
  el.className = 'tapRipple';
  el.style.left = x + 'px';
  el.style.top = y + 'px';
  $('scene').appendChild(el);
  setTimeout(() => el.remove(), 700);
}

async function doAction(a) {
  if (busy) return;
  busy = true;
  try {
    const r = await window.pet.vpetAct(a.key);
    if (!r) return;
    state = r.state;
    render();

    if (!r.ok) {
      showBubble(r.msg || '等会儿再来吧', 2200);
      if (r.reason === 'cap' || r.reason === 'full' || r.reason === 'clean' || r.reason === 'needs') {
        $('petWrap').classList.remove('shake');
        void $('petWrap').offsetWidth;
        $('petWrap').classList.add('shake');
      }
      return;
    }

    // 开心一下
    $('petWrap').classList.remove('happy');
    void $('petWrap').offsetWidth;
    $('petWrap').classList.add('happy');
    setTimeout(() => $('petWrap').classList.remove('happy'), 600);

    spawnFx(a.fx, a.fxText);
    let msg = r.msg;
    if (r.levelUp) msg = `我升级啦！${msg}`;
    else if (r.newDay) msg = `又是新的一天～${msg}`;
    showBubble(msg, 2400);
  } finally {
    busy = false;
  }
}

const MOOD_CLASSES = ['happy', 'normal', 'hungry', 'thirsty', 'dirty', 'sleepy', 'sad'];

/* 气泡只留一行：前面一枚跟着心情变色的小标签，后面是它说的话。
   四格具体数值在下面的状态面板里，气泡不再重复一遍，看着清爽些。 */
function bubbleMarkup(text) {
  const mood = state.mood || 'normal';
  return `<span class="bub-mood">${MOOD_NAME[mood] || '平静'}</span>` +
    `<span class="bub-line">${esc(text)}</span>`;
}

/* 按当前心情重画气泡内容，但不动「显示 / 隐藏」这个状态 */
function paintBubble(text) {
  const b = $('bubble');
  if (!b) return;
  const mood = state.mood || 'normal';
  b.classList.remove(...MOOD_CLASSES);
  b.classList.add(mood);
  b.classList.toggle('need', !!MOOD_NEED[mood]);
  b.dataset.mood = mood;
  b.dataset.text = text == null ? '' : text;
  b.innerHTML = bubbleMarkup(b.dataset.text);
}

/* anchor：这句话挂在谁头上。不给就是自家那只（默认）；
   传一只来客的元素，气泡就贴着那只来客的头顶冒，不再长在自家宠物头上。
   那只来客半路走了，就退回自家那只 —— 总比气泡飘在半空强。 */
function showBubble(text, ms, anchor) {
  const b = $('bubble');
  bubbleAnchorEl = (anchor && anchor.isConnected) ? anchor : null;
  if (!state.on) {
    // 还没养的时候没有状态可显示，就只说这一句
    b.className = 'bubble';
    b.textContent = text;
  } else {
    paintBubble(text);
  }
  placeBubble();          // 内容变了高度也会变，摆位置前先量
  b.classList.add('on');
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => b.classList.remove('on'), ms || 2400);
}

/* 恐龙三倍、黄皮 1.8 倍，比别的宠物大（见 vpet-art.js 的 LAYOUT 里的 big）。
   窗口矮的时候，这么大一只能顶出画面，头顶的气泡也会压在脸上，
   所以画完量一下：地方不够就以脚底为轴等比收回来。
   只收不放 —— 够宽敞的时候，它就是实打实的那个倍数。 */
function fitPet() {
  const scene = $('scene');
  const wrap = $('petWrap');
  const img = document.querySelector('#petWrap .vp-photo-img');
  if (!scene || !img || !img.dataset.w) return;
  // 飞着的时候整只是往上提过的（见 liftFly），量到的位置不是它平时站的地方。
  // 量之前先把这一提撤掉，量完再提回去 —— 都在同一帧里做完，画面看不出这一下。
  // 不撤的话会误以为头顶放不下，把蟑螂缩成一小团；
  // 也不能按「目标高度」直接减，起飞那 0.2 秒里整只还在半路上
  const tf = wrap ? wrap.style.transform : '';
  if (wrap) wrap.style.transform = '';
  const box = img.parentElement;
  const bb = box.getBoundingClientRect();
  if (!bb.height) { if (wrap) wrap.style.transform = tf; return; }
  const sb = scene.getBoundingClientRect();
  const W = +img.dataset.w, H = +img.dataset.h, X = +img.dataset.l, T = +img.dataset.t;
  const u = bb.height / 120;                  // 画框里一个单位等于多少像素
  const pct = (n) => (n / 120 * 100).toFixed(3) + '%';

  // 头顶得给气泡留一条：气泡收成一行时大约 26px，再加缝和上边距
  const HEAD = 40;
  const bottom = bb.top + (T + H) * u;        // 脚底那条线，缩放时不动
  const roomH = bottom - (sb.top + HEAD);
  let k = 1;
  if (H * u > roomH) k = roomH / (H * u);
  // 左右也要留边。有客人来的时候整只往左让过位，所以按它自己的中心算，
  // 不能只看场景有多宽，不然一让位就贴边被切掉。
  // 中心位置用 fitVisitors() 算出来的那个数，不用量：让位是慢慢挪过去的，
  // 挪到一半量的话会量到半路的位置，算出来的尺寸就偏了
  const cx = sb.left + sb.width * ownCxPct;
  const halfRoom = Math.min(cx - sb.left, sb.right - cx) - 8;
  if (W * u * k / 2 > halfRoom) k = halfRoom * 2 / (W * u);
  /* 记下「不缩视角时它有多宽」，排客人时用。
     注意要记在 ownCapPx 之前：那是这一轮临时加的上限，
     拿它算出来的宽度会一轮比一轮小（见 ownNatW 的说明）。
     底下 35% 的保底也算进去，记的是它真能画到的最小/最大宽度。 */
  const k0 = Math.max(0.35, Math.min(1, k));
  ownNatW = W * u * k0;
  // 视角拉远：fitVisitors() 算出一个上限，自家那只跟着一起缩。
  // 这时候 35% 的保底要让路（不然人一多，客人缩成点、自家那只还老大一只），
  // 换成绝对下限 OWN_MIN_PX —— 还看得见、点得着就行
  if (ownCapPx && W * u * k > ownCapPx) {
    k = ownCapPx / (W * u);
    k = Math.max(OWN_MIN_PX / (W * u), Math.min(1, k));
  } else {
    k = Math.max(0.35, Math.min(1, k));
  }

  const nw = W * k, nh = H * k;
  img.style.width = pct(nw);
  img.style.height = pct(nh);
  img.style.left = pct(X + (W - nw) / 2);
  img.style.top = pct(T + (H - nh));          // 脚底不动，往上收
  const sh = box.querySelector('.vp-photo-shadow');
  if (sh && sh.dataset.w) sh.style.width = pct(+sh.dataset.w * k);
  liftFly();          // 尺寸定下来了，飞着的话再把整只提到画面上方
}

/* 飞的时候整只往上提，落在画面偏上的位置。
   提的是外面这个框，不是图在框里的位置 —— 在框里往上摆的话，
   fitPet() 会按「头顶要留气泡的位置」把它收回去，窗口一矮就缩成一小团。
   提多少是量出来的：想让图的中线落在场景三成高处，上面再留一条给气泡。
   提上去的高度存在 style.transform 里，CSS 那边有 .2s 过渡，
   所以起飞是飘上去的、落回来是慢慢降下来的。 */
function liftFly() {
  const wrap = $('petWrap');
  const scene = $('scene');
  if (!wrap) return;
  wrap.style.transform = '';        // 先归位，量到的才是没抬过的位置
  wrap.style.removeProperty('--flyLift');
  if (!flying || !scene) return;
  const img = document.querySelector('#petWrap .vp-photo-img');
  if (!img) return;

  // 位置按排版算，不用 getBoundingClientRect：飞的时候整只一直在轻轻上下飘、
  // 左右转两度，量出来是个一直在变的数，提上去就会跟着抖
  const sceneH = scene.clientHeight;
  const wrapH = wrap.clientHeight;
  const wrapW = wrap.clientWidth;
  const side = Math.min(wrapW, wrapH);        // .vp-photo-box 是居中的正方形（见 vpet.css）
  const topPct = parseFloat(img.style.top) / 100;      // 图顶在 120 单位框里的位置
  const hPct = parseFloat(img.style.height) / 100;
  const imgTop = wrap.offsetTop + (wrapH - side) / 2 + topPct * side;
  const imgH = hPct * side;
  if (!sceneH || !imgH) return;

  // 想让图的中线落在画面三成高处；顶上也至少留一条给气泡
  // （气泡收成一行约 27px，再加缝和上边距）
  const KEEP = 46;
  const want = Math.max(KEEP, sceneH * 0.30 - imgH / 2);
  if (imgTop <= want) return;
  const lift = Math.round(imgTop - want);
  wrap.style.transform = `translateY(${-lift}px)`;
  // 地上的影子不能跟着飞上去（CSS 拿这个数把它按回地面，见 vpet.css）
  wrap.style.setProperty('--flyLift', lift + 'px');
}

/* 起飞时整只往上提了多少像素（--flyLift，见 liftFly）。
   往上提是负的位移，这里统一换成正数：提上去 109px 就返回 109。 */
function wrapLiftPx(wrap) {
  if (!wrap) return 0;
  return parseFloat(wrap.style.getPropertyValue('--flyLift')) || 0;
}

/* 眼下已经提了多少 —— 起飞 / 落地都有 0.2 秒的过渡，过渡当中
   这个数和最终目标不一样，量位置时得按眼下的算。 */
function wrapLiftNow(wrap) {
  if (!wrap) return 0;
  const tf = getComputedStyle(wrap).transform;      // "matrix(1, 0, 0, 1, 0, -109)"
  const ty = tf && tf !== 'none' ? parseFloat(tf.split(',')[5]) : 0;
  return isNaN(ty) ? 0 : -ty;                       // 往上提是负的位移，换成正的
}

/* 还差多少没提到位：目标减去眼下。量头顶、摆气泡时补上这一截，
   量到的位置就等同于是落定之后的位置，不会先摆低再跳上去。 */
function flyPending() {
  return wrapLiftPx($('petWrap')) - wrapLiftNow($('petWrap'));
}

/* 刚画出来的那一刻，窗口还在往最终大小收（底下几行文字排版好之前，
   场景会临时高一点）。这会儿量出来的地方偏大，宠物就会顶到画面上沿。
   ResizeObserver 在后台窗口里常常一次回调都不来，靠不住，所以干脆按时间
   补量几遍：排好版再量一次，基本就稳了。只量几次，量完就停，不占资源。 */
let settleTimer = 0;
function settlePet() {
  clearTimeout(settleTimer);
  const marks = [80, 260, 600];
  const tick = () => {
    fitPet();
    fitVisitors();          // 自家那只一挪，来客能占的地方也跟着变
    if (marks.length) settleTimer = setTimeout(tick, marks.shift());
  };
  settleTimer = setTimeout(tick, marks.shift());
}

/* 一句话挂的那只，它的「头顶」在哪：
   { left, right, top }，都是屏幕坐标（getBoundingClientRect 那套）。
   自家那只按图算，还要补上起飞时抬起来的那一截；
   来客按它的元素算，名字牌挂在头顶上，就把牌子也算进去。 */
function bubbleAnchorRect(anchorEl) {
  if (anchorEl) {
    const r = anchorEl.getBoundingClientRect();
    /* 名字牌挂在头顶上方，气泡得让开它。牌子宽窄由脚本决定（人一多会摘掉），
       所以不能只在「这会儿看得见」的时候才让 —— 这会儿摘了、摆完气泡又挂上，
       牌子就会顶进气泡里。牌子的位置是算得出来的（见 vpet.css 的 .vName）：
       底边在画框顶上 -4px，再往上自己那么高，撑出画框多少由 --vOver 给。 */
    const nm = anchorEl.querySelector('.vName');
    let top = r.top;
    if (nm) {
      const over = parseFloat(getComputedStyle(anchorEl).getPropertyValue('--vOver')) || 0;
      const plateTop = r.top - over - 4 - (nm.offsetHeight || 32);
      top = Math.min(top, plateTop);
    }
    return { left: r.left, right: r.right, top };
  }
  const img = document.querySelector('#petWrap .vp-photo-img');
  const target = img || $('petWrap');
  if (!target) return null;
  const r = target.getBoundingClientRect();
  if (!r.height) return null;
  // 起飞是 0.2 秒飘上去的，这会儿量到的是半路。按落定后的头顶算，
  // 气泡才不会先摆低、再跳上去（见 flyPending）
  return { left: r.left, right: r.right, top: r.top - flyPending() };
}

/* 场上这些宠物的身子（图本身）和名字牌在屏幕上的范围。
   摆气泡时拿它来避让：来客多的时候气泡比一只宽得多，
   光贴着说话那只的头顶摆，会横到旁边那只身上、把人家名字糊掉。

   每块往外扩几像素：宠物一直在轻轻呼吸（上下 2.5px），量完这一下
   下一帧它就动了一点；按量到的边线贴着摆，过一会儿就又压上了。
   扩出去这一点，就是给它呼吸留的地方。 */
const BODY_PAD_X = 2;
const BODY_PAD_Y = 6;
function petBodyRects(skipEl) {
  const out = [];
  const add = (r) => {
    if (!r || !r.height) return;
    out.push({
      left: r.left - BODY_PAD_X, right: r.right + BODY_PAD_X,
      top: r.top - BODY_PAD_Y, bottom: r.bottom + BODY_PAD_Y,
    });
  };
  const own = document.querySelector('#petWrap .vp-photo-img');
  if (own) add(own.getBoundingClientRect());
  for (const el of document.querySelectorAll('#visitorLayer .visitor')) {
    const self = skipEl && el === skipEl;
    // 说话的那只自己的身子不算：它自己的话挡它自己，能接受
    if (!self) {
      const img = el.querySelector('.vp-photo-img');
      if (img) add(img.getBoundingClientRect());
    }
    /* 名字牌一律要让开，说话那只自己的也要 —— 牌子上写着是谁在说话，
       糊掉了就白挂这一句了。画面顶上摆不下的时候，宁可横着挪开牌子。 */
    const nm = el.querySelector('.vName');
    if (nm && getComputedStyle(nm).display !== 'none') add(nm.getBoundingClientRect());
  }
  return out;
}

/* 气泡摆在 (left, top)、宽 bw 高 bh 的时候，压到别人多少面积。
   用面积而不是「碰没碰到」：边缘蹭到一像素，抬到画面顶上就太夸张了。
   另外窄过 3 像素的也算没压 —— 那是量出来的零头（宠物呼吸、圆角描边），
   不是看得见的遮挡。 */
function bubbleOverlap(left, top, bw, bh, bodies) {
  const SLIVER = 3;
  let area = 0;
  for (const r of bodies) {
    const w = Math.min(left + bw, r.right) - Math.max(left, r.left);
    const h = Math.min(top + bh, r.bottom) - Math.max(top, r.top);
    if (w > SLIVER && h > SLIVER) area += w * h;
  }
  return area;
}

/* 气泡要贴着说话的那只头顶冒出来，不能飘在场景最上面。
   宠物多大是随窗口变的，所以每次说话都量一下它头顶在哪；
   要是「点我摸摸」的小手也挂着，就把气泡再往上让一格，别叠在一起。

   横向跟着说话的那只走：自家那只站在正中间，来客分在左右两边，
   气泡要是还死死居中，来客说的话就会横在画面正中、压在别人身上。
   这里按那只的中心摆，再夹在画面里不让它出去；小尖角跟着挪到它头顶，
   一看就知道是谁在说话。

   气泡比一只宠物宽得多（最多能到画面的八成），来客多的时候
   贴着它的头顶摆，很容易横到旁边那只身上去、把人家名字糊掉。
   所以摆完再让一次：横着挪一小步、抬到那只头顶之上，都试一遍，
   挑「压到别人面积最小」的那个位置。实在哪儿都压着，就贴着说话那只的
   头顶不动 —— 它自己的脸被自己的话挡住，比糊别人的脸强。 */
function placeBubble() {
  const b = $('bubble');
  const scene = $('scene');
  if (!b || !scene || !state.on) return;
  const anchorEl = (bubbleAnchorEl && bubbleAnchorEl.isConnected) ? bubbleAnchorEl : null;
  const a = bubbleAnchorRect(anchorEl);
  if (!a) return;
  const sb = scene.getBoundingClientRect();
  const hint = $('tapHint');
  const hintTop = (hint && !hint.hidden) ? hint.getBoundingClientRect().top : Infinity;

  // 气泡底边最高能到哪儿：说话那只的头顶，小手挂着的话还要让开小手
  const ceilingOf = (top) => Math.min(top, hintTop);

  // 竖着：底边贴着那只的头顶往上 8px；放不下就收成小一号再量
  const fits = () => Math.round(ceilingOf(a.top) - sb.top) - 8 - b.offsetHeight >= 4;
  b.classList.remove('compact');
  if (!fits()) b.classList.add('compact');   // 收成小一号，宽度也会跟着变

  const bw = b.offsetWidth, bh = b.offsetHeight;
  const bodies = petBodyRects(anchorEl);
  const cx = (a.left + a.right) / 2;

  // 横向摆一个中心点 → 场景里的左边（夹在画面里，两边各留 6px）
  const leftFor = (center) =>
    Math.max(6, Math.min(sb.width - bw - 6, center - sb.left - bw / 2));
  // 底边贴着某条头顶线时 → 场景里的上边
  const topFor = (ceiling) => Math.max(6, Math.round(ceilingOf(ceiling) - sb.top) - 8 - bh);

  const score = (center, ceiling) => {
    const left = leftFor(center), top = topFor(ceiling);
    return { left, top, over: bubbleOverlap(sb.left + left, sb.top + top, bw, bh, bodies) };
  };

  /* 试一圈位置：先原地不动，再横着挪半只、一只、一只半，再竖着抬到
     每只被压到的头顶之上（抬高了竖着就碰不着了）。
     最后再贴着每块的左右边各摆一次 —— 顶边挪不开、只蹭到个边角的时候，
     横着让开那几像素比整个抬到画面顶上自然得多。
     挑压到面积最小的；一样小的时候留前面的（也就是更贴近说话那只的）。 */
  const tries = [{ c: cx, t: a.top }];
  for (const dx of [bw * 0.5, -bw * 0.5, bw, -bw, bw * 1.5, -bw * 1.5]) tries.push({ c: cx + dx, t: a.top });
  for (const r of bodies.slice().sort((p, q) => q.top - p.top)) tries.push({ c: cx, t: r.top });
  for (const r of bodies) {
    tries.push({ c: r.right + bw / 2 + 4, t: a.top });
    tries.push({ c: r.left - bw / 2 - 4, t: a.top });
  }

  let best = null;
  for (const t of tries) {
    const s = score(t.c, t.t);
    if (!best || s.over < best.over - 1) best = s;
    if (best.over === 0) break;
  }

  b.style.top = best.top + 'px';
  b.style.left = (best.left + bw / 2) + 'px';   // CSS 里是 translate(-50%)，给的是中心

  // 小尖角对着说话那只的头顶（跟着上面的左右夹取一起挪）
  const tailX = Math.max(10, Math.min(bw - 10, cx - sb.left - best.left));
  b.style.setProperty('--bubTail', tailX.toFixed(1) + 'px');
}

function spawnFx(kind, text) {
  const layer = $('fxLayer');
  const el = document.createElement('div');
  el.className = 'fx ' + kind;
  el.textContent = text;
  el.style.left = (42 + Math.random() * 16) + '%';
  el.style.bottom = (40 + Math.random() * 16) + 'px';
  layer.appendChild(el);
  setTimeout(() => el.remove(), 950);
}

/* 同样的粒子，但落点跟着某只来客走 —— 喂它、揍它的时候，
   字得从它身上冒出来，不能飘到自家宠物那边去 */
function spawnFxAt(target, kind, text) {
  const layer = $('fxLayer');
  const scene = $('scene');
  if (!layer || !scene || !target) return;
  const sr = scene.getBoundingClientRect();
  const tr = target.getBoundingClientRect();
  const el = document.createElement('div');
  el.className = 'fx ' + kind;
  el.textContent = text;
  el.style.left = (tr.left - sr.left + tr.width / 2) + 'px';
  el.style.bottom = (sr.bottom - tr.top + 6) + 'px';
  layer.appendChild(el);
  setTimeout(() => el.remove(), 950);
}

/* ---------- 自己画的弹窗 ----------
   Electron 里 window.prompt / confirm 是**用不了**的（会直接报错），
   所以改名、换一只都得用这个。 */
let askResolve = null;

function askBox(msg, initial, okText) {
  const input = $('mInput');
  const withInput = initial !== null && initial !== undefined;
  $('mMsg').textContent = msg;
  $('mOk').textContent = okText || '确定';
  input.hidden = !withInput;
  input.value = withInput ? String(initial) : '';
  $('modal').hidden = false;
  setTimeout(() => { if (withInput) { input.focus(); input.select(); } else { $('mOk').focus(); } }, 0);
  return new Promise((resolve) => { askResolve = resolve; });
}

function closeAsk(result) {
  $('modal').hidden = true;
  const r = askResolve;
  askResolve = null;
  if (r) r(result);
}

function askConfirm() {
  if (!askResolve) return;
  closeAsk($('mInput').hidden ? true : $('mInput').value);
}

/* ---------- 改名 / 换一只 ---------- */
async function doRename() {
  const v = await askBox('给它起个新名字：', state.name);
  if (v === null) return;
  const name = String(v).trim().slice(0, 10);
  if (!name) return;
  const r = await window.pet.vpetRename(name);
  if (r && r.ok) { state = r.state; render(); showBubble('我有新名字啦～', 2000); }
}

async function doReset() {
  const ok = await askBox('换一只宠物？\n现在这只的等级和亲密度会一起清掉，不能恢复。', null, '换一只');
  if (!ok) return;
  const r = await window.pet.vpetReset();
  if (r && r.ok) {
    state = { on: false };
    // 宠物没了，桌宠那边已经跟着变回去了，按钮也别再写着「变回去」
    if (r.look) look = r.look;
    render();
    $('adoptTip').textContent = '换一只新的吧，这次想养什么？';
    $('adoptTip').className = 'hint';
  }
}

/* ---------- 事件 ---------- */
$('close').addEventListener('click', () => window.pet.vpetClose());
$('visitBtn').addEventListener('click', toggleSocial);
$('openRoomBtn').addEventListener('click', () => window.pet.roomOpen());
$('recallBtn').addEventListener('click', doRecall);
$('allowVisit').addEventListener('change', async (e) => {
  const r = await window.pet.friendsAllowVisit(e.target.checked);
  if (r) social.allowVisit = !!r.allowVisit;
  renderSocial();
});
$('adoptGo').addEventListener('click', doAdopt);
$('petName').addEventListener('keydown', (e) => { if (e.key === 'Enter') doAdopt(); });
$('renameBtn').addEventListener('click', doRename);
$('resetBtn').addEventListener('click', doReset);
$('lookBtn').addEventListener('click', doLook);

// 自己画的弹窗：确定 / 取消 / 回车 / Esc
$('mOk').addEventListener('click', askConfirm);
$('mCancel').addEventListener('click', () => closeAsk(null));
$('mInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') askConfirm(); });
$('modal').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAsk(null); });
// 窗口拉大拉小，宠物跟着变大变小，小提示得重新找位置
// 窗口一变大小，宠物能占的地方也变了：先重新量宠物，再摆小手和气泡
window.addEventListener('resize', () => { fitPet(); fitVisitors(); placeTapHint(); placeBubble(); });
// 刚打开窗口时布局还没落定，量出来的场景可能偏小/偏大。
// 盯着场景本身，尺寸一变就再量一次，这样开窗、拉窗口都能正好放下。
if (window.ResizeObserver) new ResizeObserver(() => { fitPet(); fitVisitors(); placeBubble(); }).observe($('scene'));
// 有客人来的时候，自己养的这只往左让位（见 fitVisitors 里的 --ownCx）。
// 让位是慢慢挪过去的，等它挪到位再量一次，免得半个身子被切在画面外。
// 自家那只一挪，来客能占的地方也变了，顺手一起量
$('petWrap').addEventListener('transitionend', (e) => {
  // 气泡也一起重摆：说话的是自家那只的时候，它一挪气泡得跟着走
  if (e.propertyName === 'left') { fitPet(); fitVisitors(); placeBubble(); }
});

// 点宠物也能摸摸它。点下去先荡一圈水波，再收起小手提示
$('petWrap').addEventListener('click', (e) => {
  const box = $('scene').getBoundingClientRect();
  spawnRipple(e.clientX - box.left, e.clientY - box.top);
  hideTapHint(true);
  doAction(ACTION_DEFS.find((a) => a.key === 'pet'));
});

// 点别处就把来客那个小菜单收起来。菜单自己在 click 里 stopPropagation，
// 所以点到按钮不会走到这里
document.addEventListener('click', () => { if (vMenuFor) closeVMenu(); });
// 窗口一变大小，场景跟着变，菜单也得重新找位置（不然会飘到别处去）
window.addEventListener('resize', placeVMenu);

async function refresh() {
  const r = await window.pet.vpetState();
  if (r && r.kinds) KINDS = r.kinds;
  state = (r && r.state) || { on: false };
  if (r && r.look) look = r.look;
  if (r && r.friends) social = { ...social, ...r.friends };
  // 打开窗口时已经在客厅里的宠物，不当作「刚来」，免得一进来就冒一句
  if (r && Array.isArray(r.visits)) {
    visits = r.visits;
    seenVisits = new Set(visits.map((v) => v && v.id));
  }
  if (r && 'trip' in r) trip = r.trip || null;
  if (state.on) {
    pickKind = state.species;
    pickVariant = state.variant;
  }
  render();
}

// 主进程那边改了（比如每天第一次打开），这边跟着刷新
window.pet.onVpetChanged((s) => { if (s) { state = s; render(); } });

// 变身状态变了（自己点的，或者换了宠物 / 换了一只被主进程自动变回来）
window.pet.onVpetLook((l) => { look = l || { on: false }; renderLookBtn(); });

// 面板里的图标是后插进来的，展开时补一遍
if (window.paintIcons) window.paintIcons();

// 好友名单 / 谁上线了 / 有宠物来了，都走这一条
// 同一条推送会反复来（好友上下线、每 30 秒对一次表），
// 所以「来串门啦」这句只在真的出现新编号时才冒，不然会一直重复。
let seenVisits = new Set();
function applyVisits(next) {
  visits = Array.isArray(next) ? next : [];
  const fresh = visits.filter((v) => v && v.id && !seenVisits.has(v.id));
  seenVisits = new Set(visits.map((v) => v && v.id));
  renderVisitors();
  renderAdoptVisitors();
  renderSocial();
  if (fresh.length && !socialOpen) {
    const last = fresh[fresh.length - 1];
    // 这句是在说刚进来的那只，气泡就挂到它头上，别长在自家宠物头上
    const el = last && last.id ? visitorEls.get(String(last.id)) : null;
    showBubble(`${last.from} 的${last.pet.name}来串门啦`, 3200, el);
  }
}

window.pet.onVpetSocial((d) => {
  if (!d) return;
  if (d.friends) social = { ...social, ...d.friends };
  // 它自己溜出去、玩够了自己回来，主进程都会推这一条。
  // 先把 trip 更新掉，再画访客和名单 —— 两边都读 trip，顺序反了会画成旧状态。
  const tripChanged = 'trip' in d && JSON.stringify(d.trip || null) !== JSON.stringify(trip);
  if ('trip' in d) trip = d.trip || null;
  if (Array.isArray(d.visits)) applyVisits(d.visits);
  else { renderVisitors(); renderSocial(); }
  if (tripChanged) {
    renderTrip();
    // 它刚溜出去：家里那只淡掉，头上冒一句，主人得知道它跑哪去了
    if (trip && trip.kind === 'wander' && !socialOpen) {
      showBubble(`${state.name} 偷偷溜去 ${trip.to} 家玩了`, 3600);
    }
    renderSocial();
  }
});

// 来客待够时间自己回家。主进程那边有同样的计时，
// 这里只是让画面上的名字别一直挂着。
// 顺便对一下「自家那只还在不在别人家」—— 门口那条写着还剩几分钟，
// 得跟着走，不然一直停在「12 分钟后自己回来」。
setInterval(async () => {
  if (trip) await refreshTrip();
  if (!visits.length) return;
  const r = await window.pet.vpetVisits();
  if (!Array.isArray(r)) return;
  // 比对编号，不比对数量：走一只来一只，数量没变但内容换了
  const nowIds = r.map((v) => v && v.id).join('|');
  const oldIds = visits.map((v) => v && v.id).join('|');
  if (nowIds !== oldIds) applyVisits(r);
}, 30000);

refresh();
