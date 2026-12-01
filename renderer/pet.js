/* ============================================================
   Pak Buddy · 桌面小宠物
   素材：UI/IP 原始形象（未做任何改动，仅抠去黑色背景）
   ============================================================ */

const petEl = document.getElementById('pet');
const bubbleEl = document.getElementById('bubble');
const fxEl = document.getElementById('fx');
const roomBadgeEl = document.getElementById('roomBadge');

/* ---------- 素材表 ---------- */
const SPRITES = {
  idle: '../assets/idle.png',
  wave: '../assets/wave.png',
  tilt: '../assets/tilt.png',
  listen: '../assets/listen.png',
  talk: '../assets/talk.png',
  hip: '../assets/hip.png',
  hip_front: '../assets/hip_front.png',
  walk1: '../assets/walk1.png',
  walk2: '../assets/walk2.png',
  ip0: '../assets/ip0.png',
  // 旁边陪你：宠物主动挪到屏幕边上待着
  event: '../assets/event.png',
  event_front1: '../assets/event_front1.png',
  event_front2: '../assets/event_front2.png',
};

// 预加载，避免切换时闪烁
const preloaded = {};
for (const [k, src] of Object.entries(SPRITES)) {
  const im = new Image();
  im.src = src;
  preloaded[k] = im;
}

/* ---------- 基础工具 ---------- */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// 用户/AI 的文字要放进气泡，先转义，免得里面的 < > 被当成标签
function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
// 放进 value="..." 里用，换行也去掉
function escapeAttr(s) {
  return escapeHtml(s).replace(/[\r\n]+/g, ' ');
}

// 玩游戏时窗口往上长高的像素数，够放下气泡里那排按钮
const GAME_ZONE_H = 150;

// 运势卡片比普通气泡高不少，得多腾一点地方。
// 小号窗口只有 200px 宽，卡片里的字会多折几行、整体更高，所以要多留一截。
const FORTUNE_ZONE_H = 210;
const FORTUNE_ZONE_H_SMALL = 300;
function fortuneZoneH() {
  return window.innerWidth <= 220 ? FORTUNE_ZONE_H_SMALL : FORTUNE_ZONE_H;
}

// 食谱播报的卡片：一个菜一行，菜多的时候更高。
// 这里只给个起步高度，卡片出来后会按实际高度再撑一次。
const MENU_ZONE_H = 230;
const MENU_ZONE_H_SMALL = 330;
function menuZoneH() {
  return window.innerWidth <= 220 ? MENU_ZONE_H_SMALL : MENU_ZONE_H;
}

// Claude 任务提醒卡片：跟运势卡片差不多高，字少一点，留一截就够。
const CLAUDE_ZONE_H = 200;
const CLAUDE_ZONE_H_SMALL = 280;
function claudeZoneH() {
  return window.innerWidth <= 220 ? CLAUDE_ZONE_H_SMALL : CLAUDE_ZONE_H;
}

// 彩蛋卡片：比普通气泡高一点，小号窗口里字折行更多，得多留一截。
// 只给个起步值，卡片出来后会按实际高度再补一次。
const EGG_ZONE_H = 170;
const EGG_ZONE_H_SMALL = 240;
function eggZoneH() {
  return window.innerWidth <= 220 ? EGG_ZONE_H_SMALL : EGG_ZONE_H;
}

let currentSprite = 'idle';

/* ---------- 变身 ----------
   云养宠窗口里点「变身」，桌宠就顶着正在养的那只的样子。

   云养宠的素材是「一张整图」，没有挥手、歪头、走路这些分姿势的图，
   所以变身期间所有换姿势的请求都先按住 —— 不按住的话，待机小动作
   一来，脸就悄悄变回 Pak Buddy 了。
   变身图也塞进 SPRITES / preloaded 里，跟别的素材走同一套流程，
   换图后的排版和点击区域（rebuildHitMap）都是现成的。 */
const LOOK_KEY = 'vpetLook';   // 变身图在素材表里占的位子
let petLook = { on: false };   // 主进程说现在该长什么样
let lookSig = '';              // 现在是哪只（种类/样子），用来判断要不要重新加载

/* 角色在窗口里占的高度（px），由图片实际比例算出 */
let petHeight = 0;
let petWidth = 0;

/* 玩游戏时窗口会临时往上长高一截，给气泡腾地方。
   长高的部分不算进角色身高，不然角色会跟着变大。 */
let zoneExtra = 0;

// 所有姿势统一用同一个「屏幕高度」，避免换姿势时角色忽大忽小
function layout() {
  const im = preloaded[currentSprite];
  const stageH = window.innerHeight - zoneExtra;
  const stageW = window.innerWidth;
  if (!im || !im.naturalWidth || !im.naturalHeight) return;

  // 顶部预留气泡空间，其余给角色
  const BUBBLE_ZONE = 96;
  const availH = Math.max(40, stageH - BUBBLE_ZONE - 6);
  const availW = stageW - 8;

  // 用「最高的一张素材」定标尺，保证任何姿势都不会超出窗口
  const refH = Math.max(...Object.values(preloaded).map((i) => i.naturalHeight || 0), im.naturalHeight);
  const refW = Math.max(...Object.values(preloaded).map((i) => i.naturalWidth || 0), im.naturalWidth);
  const scale = Math.min(availH / refH, availW / refW);

  // 高度固定，宽度按各自比例 —— 换姿势时大小稳定
  let h = Math.round(refH * scale);
  let w = Math.round(im.naturalWidth * (h / im.naturalHeight));

  // 变身以后贴的可能是云养宠那种横着长的图（鱼、龟能有一比一点四），
  // 按高度算出来的宽度会顶出窗口。宽了就按宽度收回，高宽一起缩，别只压扁一边。
  if (w > availW) {
    h = Math.round(h * (availW / w));
    w = availW;
  }

  petEl.style.width = w + 'px';
  petEl.style.height = h + 'px';
  petHeight = h;
  petWidth = w;

  // 气泡贴在角色头顶上方 10px
  bubbleEl.style.bottom = (h + 6 + 10) + 'px';
  placeRoomBadge();
}

/* 聊天室小气泡别在角色右肩 / 右耳旁边。
   不挂头顶是因为头顶已经给说话的气泡留着了，两个叠一起会打架。 */
function placeRoomBadge() {
  if (!roomBadgeEl) return;
  // 贴着角色的右边（身子中间的高度），不占头顶那块 —— 头顶留给说话的气泡
  const cx = Math.min(window.innerWidth - 30, window.innerWidth / 2 + petWidth / 2 - 4);
  roomBadgeEl.style.left = cx + 'px';
  roomBadgeEl.style.bottom = Math.max(10, Math.round(petHeight * 0.5)) + 'px';
}

/* ============================================================
   玩游戏时：窗口临时长高，气泡里放按钮
   ============================================================
   宠物窗口是「像素级穿透」的 —— 只有角色实心像素和菜单能点。
   气泡要能点按钮，就得在它显示期间让窗口别穿透。
   窗口本身只有 260x292，装不下「出拳」那排按钮，所以往上长高 150px。
   长高时保持「脚底不动」，看起来像原地往上撑开，不是整只跳上去。 */
let gameZone = false;
let zoneOwner = null;      // 谁在用这块撑高的地方（同时只能有一个）
// 正在用这块地方、且需要它挡住鼠标的人。聊天/游戏要挡，运势卡片纯展示不挡。
// 用集合而不是一个开关：两件事叠在一起时，只要有一个要挡就得挡。
const mouseHolds = new Set();

async function openZone(extra, { blockMouse = true, owner = null } = {}) {
  if (gameZone) {
    // 已经撑开了（比如运势卡片还没收，用户就点了聊天）：
    // 后开的那个人接手，先走的那个收窗口时就不会把别人的关掉。
    // 后开的要的地方更高（聊天 → 运势卡片）就再撑高一点，不然卡片会被裁掉。
    zoneOwner = owner;
    if (blockMouse) mouseHolds.add(owner || 'ui');
    if (extra > zoneExtra) {
      zoneExtra = extra;
      await window.pet.zone(true, extra);
      requestAnimationFrame(() => layout());
    }
    return false;
  }
  gameZone = true;
  zoneOwner = owner;
  mouseHolds.clear();
  if (blockMouse) mouseHolds.add(owner || 'ui');
  zoneExtra = extra;
  await window.pet.zone(true, extra);   // 窗口由主进程撑高，撑多少由调用方定
  requestAnimationFrame(() => layout());
  return true;
}

/* 收窗口。带 owner 的（运势）只有「当前还是我在用」时才收；
   不带 owner 的老调用方（聊天、游戏）只在没人接手时才收。
   这样先走的那一方不会把后开的那一方的窗口一起关掉。 */
async function closeZone(owner) {
  if (!gameZone) return;
  if (owner !== undefined ? zoneOwner !== owner : zoneOwner !== null) return;
  gameZone = false;
  zoneOwner = null;
  mouseHolds.clear();
  zoneExtra = 0;
  // 把气泡也收掉。askOnce 为了等用户点击，把气泡的自动隐藏定时器清掉了，
  // 而 clearAsk 只把气泡改成「不可点」，不会让它消失 ——
  // 不主动收的话，游戏面板会一直挂在头顶，看着就像「没关干净」。
  shutUp();
  await window.pet.zone(false);         // 缩回原来的大小
  requestAnimationFrame(() => layout());
}

function setSprite(name, force = false) {
  // 变身期间不管谁要换姿势，换的都是同一张变身图
  if (lookActive()) name = LOOK_KEY;
  if (!SPRITES[name] || (!force && currentSprite === name)) return;
  currentSprite = name;
  petEl.src = SPRITES[name];
  // 图片加载完再排版（缓存命中时 load 不会再触发）
  const im = preloaded[name];
  if (im && im.complete && im.naturalWidth) layout();
}

/* 换姿势时淡一下再换，两张图之间不会「啪」地硬切。
   instant=true 用于走路这种连续换图：淡入淡出会让整只一直在闪，直接换。 */
let swapTimer = null;
function swapSprite(name, instant = false) {
  // 变身的图只有一张，没有歪头、挥手这些分姿势的样子，所以干脆不换
  if (lookActive()) return;
  if (!SPRITES[name] || currentSprite === name) return;
  if (instant) return setSprite(name);

  petEl.classList.add('swapping');
  clearTimeout(swapTimer);
  swapTimer = setTimeout(() => {
    setSprite(name);
    petEl.classList.remove('swapping');
  }, 90);
}

/* 朝向：素材里角色朝右，往左走时整体水平翻转 */
let facing = 1;   // 1 = 朝右，-1 = 朝左

// 统一设置变换，自动带上朝向翻转
function setTransform(extra = '') {
  const flip = facing < 0 ? ' scaleX(-1)' : '';
  petEl.style.transform = `translateX(-50%)${extra}${flip}`;
}

/* 变身图要进素材表，才能跟别的姿势一样被预加载、被排版、被算点击区域。
   换一只 / 变回来时把旧的那张摘掉，别在内存里攒一堆。 */
function loadLookImage(l) {
  const sig = l && l.on ? `${l.species}-${l.variant}` : '';
  if (sig === lookSig) return false;      // 还是同一只，不用重来
  lookSig = sig;
  delete SPRITES[LOOK_KEY];
  delete preloaded[LOOK_KEY];
  if (!sig) return true;                  // 变回来了，素材表恢复原样
  const src = `../assets/vpet-${l.species}-${l.variant}.png`;
  SPRITES[LOOK_KEY] = src;
  const im = new Image();
  im.src = src;
  preloaded[LOOK_KEY] = im;
  return true;
}

// 现在是不是正顶着云养宠那只的样子
function lookActive() {
  return !!(petLook && petLook.on && SPRITES[LOOK_KEY]);
}

/* 主进程说「变身 / 变回来」时走这里。
   变身期间 swapSprite 什么都不做，所以变回来以后要主动把姿势摆回待机，
   不然会停在上一次变身时的样子（其实是同一张图，看不出来，但状态得对）。 */
function applyLook(l) {
  const wasActive = lookActive();
  petLook = l && l.on ? l : { on: false };
  if (!loadLookImage(petLook)) return;
  if (lookActive()) setSprite(LOOK_KEY, true);
  else if (wasActive) setSprite('idle', true);
}

window.addEventListener('resize', layout);

/* ---------- 走路 ---------- */
// 主进程走完一程会通知一次，这里只登记一个监听，避免越走监听器越多
let walkDone = false;
window.pet.onWalkDone(() => { walkDone = true; });

/* 走到 (x, y)：窗口由主进程逐帧挪（每秒 60 次），这里只管按节奏换脚步图。
   返回 true 表示走到了，false 表示中途被打断。 */
async function walkTo(x, y, stop) {
  const pos = await window.pet.getPos();
  const startX = pos.x;
  const distance = Math.abs(x - startX);
  if (distance < 12) return true;

  // 素材里角色朝右；往左走时整体水平翻转
  facing = x < startX ? -1 : 1;
  setTransform();

  const SPEED = 62;        // 每秒走 62 像素
  const STEP_MS = 150;      // 每 150 毫秒换一只脚，步伐才自然
  const duration = Math.max(400, (distance / SPEED) * 1000);

  walkDone = false;
  window.pet.walkTo(Math.round(startX), Math.round(x), Math.round(y), Math.round(duration));

  const t0 = performance.now();
  let step = 0;
  while (!walkDone && !stop()) {
    const next = Math.floor((performance.now() - t0) / STEP_MS);
    if (next !== step) {
      step = next;
      swapSprite(step % 2 === 0 ? 'walk1' : 'walk2', true);
    }
    await sleep(30);
  }

  if (stop()) {
    window.pet.walkStop();
    return false;
  }
  setSprite('walk1');
  return true;
}

/* ---------- 气泡 ---------- */
let bubbleTimer = null;

// 彩蛋卡片会在气泡上挂这几个类，换回普通说话时要摘干净
function clearEgg() {
  bubbleEl.classList.remove('egg', 'lav', 'rose', 'peach');
}

function say(text, ms = 2600) {
  // 播报卡片摊着的时候别被闲聊顶掉：那几条得等你点「知道了」
  if (alertActive) return;
  bubbleEl.classList.remove('fortune');   // 上一条如果是运势卡片，样式要摘掉
  clearEgg();                             // 上一条如果是彩蛋卡片，也摘掉
  bubbleEl.innerHTML = text;
  bubbleEl.classList.add('show');
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => bubbleEl.classList.remove('show'), ms);
}
function shutUp() {
  clearTimeout(bubbleTimer);
  bubbleEl.classList.remove('show');
}

/* ---------- 动效浮层 ---------- */
function fx(html) {
  fxEl.innerHTML = html;
  fxEl.classList.add('show');
}
function clearFx() {
  fxEl.classList.remove('show');
  fxEl.innerHTML = '';
}
const FX = {
  talk: '<div class="soundwave"><span></span><span></span><span></span><span></span><span></span></div>',
  listen: '<div class="ring"></div><div class="ring"></div><div class="ring"></div>',
  think: '<div class="dots"><span></span><span></span><span></span></div>',
  sleep: '<div class="zzz">Z</div><div class="zzz">Z</div>',
  // 旁边陪你的小图标
  stretch: '<div class="evfx">' + icon('stretch') + '</div>',
  water: '<div class="evfx">' + icon('droplet') + '</div>',
  eyes: '<div class="evfx">' + icon('eye') + '</div>',
  rest: '<div class="evfx">' + icon('coffee') + '</div>',
  // 运势播报：角色周围飘几颗小星星
  fortune:
    '<div class="spark" style="left:-58px;bottom:74px;animation-delay:0s">' + icon('sparkle') + '</div>' +
    '<div class="spark" style="left:52px;bottom:96px;animation-delay:.55s">' + icon('star-outline') + '</div>' +
    '<div class="spark" style="left:-38px;bottom:132px;animation-delay:1.05s">' + icon('sparkle') + '</div>' +
    '<div class="spark" style="left:66px;bottom:44px;animation-delay:1.5s">' + icon('star-outline') + '</div>',
};

/* ---------- 说话台词 ---------- */
const LINES = {
  hello: ['你好呀，我是 Pak Buddy', '在的，随时待命', '嗨，今天也要加油哦'],
  pet: ['嘿嘿，好舒服～', '再摸一下嘛', '嗯…被摸头了'],
  dance: ['看我跳一个！', '节奏感还行吧？', '扭起来～'],
  walk: ['走两步，活动活动', '陪你转一圈', '散散步'],
  sleep: ['困了，先眯一会儿…', '晚安…', 'Zzz…'],
  wake: ['我醒啦！', '睡饱了～', '嗯？找我吗'],
  listen: ['我在听…', '嗯，你说'],
  listenFail: ['嘻嘻，其实我听不清…'],
  think: ['让我想想…', '正在思考'],
  thinkFail: ['噢，我大脑空空…', '呃…想不出来了', '完了，一片空白'],
  // 彩蛋：点开直接讲设定好的台词，不铺垫
  talkStory: [
    '李华的螺蛳粉<br>被人偷吃了，气得直跺脚',
    '小鱼的快递<br>找不到了，在楼下转了三圈',
    '小何小何<br>来一下',
    '子浩子浩<br>来一下',
    '小高在工位发现一只巨大蟑螂<br>吓得跳上了椅子',
    '小王的乐高<br>少了一个零件，翻遍了整张桌子',
    '今天多一分拼搏<br>明天多八个男模',
    '我发现上班的时候<br>把上下眼皮轻轻合在一起会很舒服',
    '听说，连赢十次猜拳<br>就可以去暴揍一顿小高',
    '不要来，<br>慢慢急',
    '如果你觉得我可爱，<br>就给 Pak Buddy<br>开发者送一包零食吧',
  ],
  // 念完待办之后说的话
  todoDone: ['做完一件划掉一件<br>会很有成就感', '加油，我盯着你呢', '慢慢来，不着急'],

  menuAsk: ['今天吃点什么好呢', '我看看这周的食谱～'],
  menuNone: ['这周还没排食谱<br>点「本周食谱」填一填吧', '还没安排吃的呢<br>要不要现在排一排？'],
  // 到点报食谱的台词撤了：现在到点直接摊一张菜单卡片，
  // 不再先吆喝一句再念菜名。
  // 清单有变动时随口应一声
  todoNote: ['记下啦', '好，我帮你盯着', '又划掉一件～'],
  // 开发环境下点「开机自动启动」时的说明
  autoStartUnavailable: ['得打包成正式程序<br>开机自启才能用哦'],
  // 定时提醒响了，先吆喝一声，再说正事
  remindCall: ['叮——时间到啦！', '喂喂，看这里～', '打扰一下下！'],
  // 手动点「现在就提醒我一下」时的随机内容
  remindNow: [
    '该喝水啦<br>顺便站起来动动',
    '坐直一点<br>腰会舒服些',
    '眼睛累不累？<br>看看远处吧',
    '歇两分钟吧<br>你已经很努力了',
  ],
  drag: ['放我下来～', '别晃啦', '晕了晕了'],
  drop: ['站稳了！', '呼——', '这里不错'],
};

/* 待机时随口说的话：没事找事跟你搭两句 */
const IDLE_LINES = [
  '今天过得怎么样？',
  '要不要歇一会儿',
  '我在这儿呢',
  '你忙你的，我不吵你',
  '刚才是不是卡了一下？',
  '水杯空了，去接点水吧',
  '坐直一点，腰会舒服些',
  '还有多少没做完呀',
  '我陪你一起熬',
  '嗯…今天天气还行',
  '偷偷告诉你，我其实不会累',
  '要不要放首歌听听',
];

/* ---------- 倒计时 ----------
   按当前时间现算一句，不能写死。
   上午惦记着午饭，下午惦记着下班，过了点就换个说法。 */

// 把「还剩多少分钟」说成人话：整点就说「2 小时」，不然说「1 小时 20 分钟」
function fmtLeft(mins) {
  const hh = Math.floor(mins / 60);
  const mm = mins % 60;
  if (hh && mm) return `${hh} 小时 ${mm} 分钟`;
  if (hh) return `${hh} 小时`;
  return `${mm} 分钟`;
}

// 快到了就说得激动一点
function soon(mins) {
  return mins <= 30;
}

function offWorkLine() {
  const now = new Date();
  const day = now.getDay();                              // 0=周日，6=周六
  const mins = now.getHours() * 60 + now.getMinutes();

  // 周末和半夜就别提上班这茬了
  if (day === 0 || day === 6) {
    return pick([
      '周末还爬起来干活<br>你可真行',
      '今天休息日诶<br>别太拼啦',
      '周末耶！<br>要不歇会儿？',
    ]);
  }
  if (mins < 6 * 60) {
    return pick([
      '这个点还没睡？<br>早点休息吧',
      '熬夜伤身体<br>快去睡啦',
      '再不睡<br>明天要起不来咯',
    ]);
  }

  // 上午：惦记午饭
  if (mins < 12 * 60) {
    const left = 12 * 60 - mins;
    if (soon(left)) return pick([
      `还有 ${fmtLeft(left)} 就吃饭啦<br>饿了没？`,
      `马上开饭咯<br>还有 ${fmtLeft(left)}`,
    ]);
    return pick([
      `还有 ${fmtLeft(left)} 就吃饭啦<br>再撑一会儿`,
      `离午饭还有 ${fmtLeft(left)}<br>中午吃啥呀`,
      `还有 ${fmtLeft(left)} 开饭<br>我已经闻到香味了`,
    ]);
  }

  // 下午：惦记下班
  if (mins < 17 * 60) {
    const left = 17 * 60 - mins;
    if (soon(left)) return pick([
      `还有 ${fmtLeft(left)} 就下班啦<br>冲鸭！`,
      `马上解放！<br>还有 ${fmtLeft(left)}`,
    ]);
    return pick([
      `还有 ${fmtLeft(left)} 就下班啦<br>坚持住`,
      `离下班还有 ${fmtLeft(left)}<br>今天也辛苦啦`,
      `还有 ${fmtLeft(left)} 就自由啦<br>想想晚上吃啥`,
    ]);
  }

  // 下班点已过
  return pick([
    '都下班啦<br>怎么还不走呀',
    '下班时间到！<br>快收拾东西',
    '这个点还在这儿<br>该回家啦',
  ]);
}

/* 旁边陪你：待在边上时轻声说的几句话 */
const EVENTS = [
  { text: '你已经盯着屏幕<br>快一个小时啦', sub: '起来动一动吧', fx: 'stretch' },
  { text: '该喝口水了', sub: '顺便看看窗外', fx: 'water' },
  { text: '坐太久了', sub: '站起来伸个懒腰', fx: 'stretch' },
  { text: '眼睛累不累？', sub: '看看远处放松一下', fx: 'eyes' },
  { text: '要不要歇一会儿', sub: '你已经很努力了', fx: 'rest' },
];

/* ============================================================
   状态机
   ============================================================ */
const S = { IDLE: 'idle', BUSY: 'busy', SLEEP: 'sleep' };
let state = S.IDLE;
let busyToken = 0;          // 打断用
let pendingRemind = '';     // 定时提醒要说的内容，由主进程塞进来
let idleTimer = null;       // 自动待机行为
let sleepTimer = null;      // 自动睡觉
let eventTimer = null;      // 旁边陪你（隔一阵子主动挪到边上待着）

function setState(s) {
  state = s;
  if (s === S.IDLE) { scheduleIdle(); scheduleLongTerm(); }
  else { clearTimeout(idleTimer); clearTimeout(sleepTimer); clearTimeout(eventTimer); }
}

/* 执行一个「动作」，期间锁定状态，结束后回到 idle */
async function run(fn, { lock = true } = {}) {
  const my = ++busyToken;
  if (lock) setState(S.BUSY);
  try {
    await fn(() => my !== busyToken);
  } finally {
    if (my === busyToken) {
      clearFx();
      setSprite('idle');
      setState(S.IDLE);
    }
  }
}
const interrupted = (my) => my !== busyToken;

/* ---------- 待机小动作 ---------- */
// 待机时换的几个姿势，各自停多久
const IDLE_MOVES = [
  { sprite: 'tilt', ms: 1400 },        // 歪头
  { sprite: 'hip', ms: 1600 },         // 掐腰
  { sprite: 'hip_front', ms: 1200 },    // 东张西望
];

// 下次可以冒话的时间点。说一句之后要等 5~10 分钟才会再说，
// 不然每隔几秒就蹦一句，太吵了。
let nextTalkAt = 0;

// 只负责「每隔几秒做个小动作」，自己重排自己
function scheduleIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(async () => {
    if (state !== S.IDLE) return;

    const move = pick(IDLE_MOVES);
    swapSprite(move.sprite);

    // 小动作照旧，但说话要克制：到点了才冒一句
    const chat = Date.now() >= nextTalkAt;
    if (chat) {
      nextTalkAt = Date.now() + rand(300000, 600000);   // 5~10 分钟后才再说
      // 偶尔报一下还有多久下班，其余时候随便聊两句
      const line = Math.random() < 0.3 ? offWorkLine() : pick(IDLE_LINES);
      say(line, 3200);
    }

    await sleep(chat ? 3200 : move.ms);
    if (state === S.IDLE) setSprite('idle');
    scheduleIdle();
  }, rand(5000, 12000));
}

/* 判断它是不是已经待在旁边了 */
async function isBeside() {
  const pos = await window.pet.getPos();
  const area = await window.pet.getWorkArea();
  const maxX = area.x + area.width - window.outerWidth;
  return Math.abs(pos.x - (maxX - 24)) < 40;
}

/* ---------- 久坐 / 喝水：真的按间隔提醒 ----------
   以前是随机蹦的，没什么用。现在到点才提醒，间隔可以在菜单里调。 */
let careTimer = null;
let careMinutes = 45;          // 默认 45 分钟，启动时从主进程同步
let careRound = 0;              // 轮流说「久坐」和「喝水」

const CARE_LINES = [
  { text: '你已经坐了好一会儿啦<br>站起来动一动吧', sub: '顺便接杯水', fx: 'stretch' },
  { text: '该喝水啦', sub: '别等渴了才想起来', fx: 'water' },
  { text: '坐太久了<br>腰会不舒服的', sub: '伸个懒腰吧', fx: 'stretch' },
  { text: '眼睛也该歇歇了', sub: '看看窗外远处', fx: 'eyes' },
];

function scheduleCare() {
  clearTimeout(careTimer);
  if (!careMinutes) return;      // 设成「关掉」就不排了

  careTimer = setTimeout(async () => {
    // 睡着或者正忙就先跳过这一轮，别打断
    if (state === S.IDLE) {
      const c = CARE_LINES[careRound % CARE_LINES.length];
      careRound++;
      swapSprite('event_front2');
      say(`${c.text}<div class="sub">${c.sub}</div>`, 6000);
      fx(FX[c.fx]);
      await sleep(6200);
      if (state === S.IDLE) { clearFx(); setSprite('idle'); }
    }
    scheduleCare();            // 排下一次
  }, careMinutes * 60 * 1000);
}

/* ---------- 长时间没人理：睡觉 ----------
   以前还会「隔一阵子自动挪到旁边陪你」，但太频繁了（平均一分钟滚一次），
   已经关掉。想让它挪，从右键菜单点「滚一边」就行。

   睡觉只在深夜（23:00~6:00）才会自己困。白天怎么放着都不睡，
   不然大中午躺一整天，看着像坏了。天亮了它会自己醒。 */
const NIGHT_FROM = 23;      // 晚上 11 点开始犯困
const NIGHT_TO = 6;         // 早上 6 点天亮

function isNight(now = Date.now()) {
  const h = new Date(now).getHours();
  return h >= NIGHT_FROM || h < NIGHT_TO;
}
// 离下一个「深夜」还有多久，白天就靠这个把定时器挂到晚上
function msUntilNight(now = Date.now()) {
  const next = new Date(now);
  next.setHours(NIGHT_FROM, 0, 0, 0);
  if (next.getTime() <= now) next.setDate(next.getDate() + 1);
  return next.getTime() - now;
}

// 单独排程，不能被待机小动作反复重置
function scheduleLongTerm() {
  clearTimeout(sleepTimer);
  clearTimeout(eventTimer);

  // 自动「滚一边」已关闭（原为每 45~80 秒一次）。手动入口仍在右键菜单里。

  // 白天不睡，等到晚上再开始计时
  if (!isNight()) {
    sleepTimer = setTimeout(scheduleLongTerm, msUntilNight() + 1000);
    return;
  }

  // 深夜 + 很久没人理 → 睡觉
  sleepTimer = setTimeout(() => {
    if (state === S.IDLE && isNight()) actionSleep(true);
    else scheduleLongTerm();
  }, rand(180000, 300000));
}

/* ============================================================
   动作库
   ============================================================ */
const ACTIONS = {};

/* 打招呼：挥手 */
ACTIONS.hello = () => run(async (stop) => {
  swapSprite('wave');
  say(pick(LINES.hello), 3200);

  petEl.classList.add('waving');   // 打开过渡，摆动才连贯
  try {
    // 挥手：用正弦波来回摆，不是硬切两个角度
    const DURATION = 1800;
    const t0 = performance.now();
    while (!stop()) {
      const t = (performance.now() - t0) / DURATION;
      if (t >= 1) break;
      const angle = Math.sin(t * Math.PI * 6) * 7;   // 来回摆 3 次，幅度 7 度
      setTransform(` rotate(${angle.toFixed(2)}deg)`);
      await sleep(30);
    }
  } finally {
    petEl.classList.remove('waving');
    setTransform();
  }

  await sleep(900);
});

/* 摸摸头：歪头 + 开心 */
ACTIONS.pet = () => run(async (stop) => {
  swapSprite('tilt');
  say(pick(LINES.pet));
  for (let i = 0; i < 2; i++) {
    if (stop()) return;
    setTransform(' scale(1.06, .94)');
    await sleep(180);
    if (stop()) return;
    setTransform(' scale(.97, 1.04)');
    await sleep(180);
  }
  setTransform();
  await sleep(1400);
});

/* 跳舞：跟着节拍左右摇摆 + 换姿势，收尾转一圈 */
ACTIONS.dance = () => run(async (stop) => {
  say(pick(LINES.dance), 3200);
  petEl.classList.add('dancing');   // 打开过渡，动作之间才连贯

  const BEAT = 320;                        // 一拍 320 毫秒
  const poses = ['hip', 'wave', 'hip_front', 'tilt'];

  try {
    for (let i = 0; i < 14; i++) {
      if (stop()) break;
      const dir = i % 2 === 0 ? 1 : -1;
      // 每两拍换一个姿势
      if (i % 2 === 0) swapSprite(poses[(i / 2) % poses.length]);

      // 甩到一边：歪着身子、踮一下脚
      setTransform(` rotate(${dir * 10}deg) translateY(-3px) scale(1.03, .97)`);
      await sleep(BEAT / 2);
      if (stop()) break;

      // 弹回中间：像踩在拍子上
      setTransform(` rotate(${dir * 2}deg) scale(.99, 1.01)`);
      await sleep(BEAT / 2);
    }

    // 收尾：原地转一圈
    if (!stop()) {
      petEl.style.transitionDuration = '480ms';
      setTransform(' rotate(360deg)');
      await sleep(500);
    }
  } finally {
    // 被打断也要把过渡和姿势还原
    petEl.style.transitionDuration = '';
    petEl.classList.remove('dancing');
    setTransform();
  }

  await sleep(400);
});

/* 睡觉 */
let sleeping = false;
let sleepToken = 0;     // 连着叫两次睡觉时，只让最后一次决定「还睡不睡」
function actionSleep(auto = false) {
  return run(async (stop) => {
    const my = ++sleepToken;
    sleeping = true;
    try {
      swapSprite('tilt');
      setTransform(' scale(1, .96)');
      fx(FX.sleep);
      say(pick(LINES.sleep), 2200);
      // 一直睡到被叫醒；自己困的，天亮了也会醒
      while (!stop()) {
        if (auto && !isNight()) {
          say('天亮啦，我醒了', 2200);
          await sleep(2300);
          break;
        }
        await sleep(500);
      }
    } finally {
      // 只有最新那次睡觉结束时才清掉标记。
      // 否则连点两下「去睡觉」，前一次被后一次打断时会先把标记清掉，
      // 后一次明明还在睡，点一下却叫不醒了。
      if (my === sleepToken) sleeping = false;
    }
  });
}
ACTIONS.sleep = () => actionSleep(false);

/* 睡着了就把它弄醒。点一下、拖一下都算，不用记着双击 */
function wakeIfSleeping() {
  if (!sleeping) return false;
  ACTIONS.wake();
  return true;
}

/* 叫醒 */
ACTIONS.wake = () => run(async () => {
  clearFx();
  setSprite('idle');
  setTransform();
  say(pick(LINES.wake));
  await sleep(1200);
});

/* 听我说话：先认真听，5 秒后接一句实话 */
ACTIONS.listen = () => run(async (stop) => {
  swapSprite('listen');
  fx(FX.listen);
  say(pick(LINES.listen), 2200);
  await sleep(5000);
  if (stop()) return;

  // 听了半天，其实没听清
  say(pick(LINES.listenFail), 3000);
  await sleep(3000);
});

/* 思考 */
/* 思考：先装作在想，5 秒后憋出一句实话 */
ACTIONS.think = () => run(async (stop) => {
  swapSprite('tilt');
  fx(FX.think);
  say(pick(LINES.think), 2200);
  await sleep(5000);
  if (stop()) return;

  // 想了半天，其实啥也没想出来
  say(pick(LINES.thinkFail), 3000);
  await sleep(3000);
});

/* 彩蛋：直接讲设定好的台词，不铺垫开场白。
   气泡换成一张小卡片（样式在 style.css 的 #bubble.egg 里）：
   顶上一个「彩蛋」小标签，中间是台词，底下一条虚线落款，四角飘小星星。 */
function eggCardHtml(text) {
  return (
    '<div class="ec">' +
    '<span class="ec-sp ec-sp-a">' + icon('sparkle') + '</span>' +
    '<span class="ec-sp ec-sp-b">' + icon('star') + '</span>' +
    '<span class="ec-sp ec-sp-c">' + icon('sparkle') + '</span>' +
    '<span class="ec-sp ec-sp-d">' + icon('star') + '</span>' +
    '<div class="ec-top"><span class="ec-badge">' + icon('sparkle') + '<span>彩蛋</span></span></div>' +
    '<div class="ec-line">' + text + '</div>' +
    '<div class="ec-foot">' + icon('heart') + '<span>Pak Buddy 的悄悄话</span></div>' +
    '</div>'
  );
}

/* 台词按卡片实际宽度重新折行。
   浏览器默认换行只看「放不放得下」，最后一行常常只剩一个字（比如「螂」），
   看着很别扭。这里自己量字宽：正常折行，末尾只剩一个字时，
   从上一行挪一个字下来，让最后一行至少有两个字。
   写死的 <br> 当成作者想要的断句，每段单独折。 */
function balanceEggLines(text) {
  const line = bubbleEl.querySelector('.ec-line');
  if (!line || !line.clientWidth) return;

  const cs = getComputedStyle(line);
  const spacing = parseFloat(cs.letterSpacing) || 0;
  const cv = balanceEggLines._cv || (balanceEggLines._cv = document.createElement('canvas'));
  const ctx = cv.getContext('2d');
  ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const widthOf = (s) => ctx.measureText(s).width + spacing * s.length;
  const maxW = line.clientWidth;

  const out = [];
  for (const seg of text.split('<br>')) {
    if (!seg) continue;
    if (widthOf(seg) <= maxW) { out.push(seg); continue; }

    const rows = [];
    let cur = '';
    for (const ch of seg) {
      if (cur && widthOf(cur + ch) > maxW) { rows.push(cur); cur = ch; }
      else cur += ch;
    }
    if (cur) rows.push(cur);

    // 最后一行太短（只有一个字，或者两个字孤零零挂着）：
    // 从上一行借字过来，让收尾至少三个字。借过来放不下就停。
    while (rows.length > 1) {
      const lastChars = [...rows[rows.length - 1]];
      if (lastChars.length >= 3) break;
      const prevChars = [...rows[rows.length - 2]];
      if (prevChars.length <= 2) break;
      const moved = prevChars[prevChars.length - 1];
      const cand = moved + rows[rows.length - 1];
      if (widthOf(cand) > maxW) break;
      rows[rows.length - 2] = prevChars.slice(0, -1).join('');
      rows[rows.length - 1] = cand;
    }
    out.push(...rows);
  }

  line.innerHTML = out.join('<br>');
}

ACTIONS.talk = () => run(async () => {
  // 卡片比普通气泡高一点，小号窗口里会顶出去，先撑高再量
  const zone = {};
  await openZone(eggZoneH(), { blockMouse: false, owner: zone });
  try {
    swapSprite('talk');
    fx(FX.fortune);
    clearAsk();
    clearEgg();
    bubbleEl.classList.add('egg', pick(['lav', 'rose', 'peach']));
    const story = pick(LINES.talkStory);
    bubbleEl.innerHTML = eggCardHtml(story);
    bubbleEl.classList.add('show');
    clearTimeout(bubbleTimer);

    // 先按卡片实际宽度把台词折好行（别让最后一行只剩一个字），
    // 折完高度可能变，再量一次有没有顶出窗口
    await new Promise((r) => requestAnimationFrame(r));
    balanceEggLines(story);
    await new Promise((r) => requestAnimationFrame(r));
    const over = -bubbleEl.getBoundingClientRect().top;
    if (over > 0) {
      await openZone(zoneExtra + Math.ceil(over) + 8, { blockMouse: false, owner: zone });
    }

    // 卡片停留 12 秒：台词有两三行，6 秒刚读完就没了，太赶。
    // 拆成小段睡，中途点别的动作能马上收起来。
    for (let i = 0; i < 48 && !stop(); i++) await sleep(250);
  } finally {
    bubbleEl.classList.remove('show');
    clearEgg();
    await closeZone(zone);
  }
});

/* ============================================================
   聊聊天
   ------------------------------------------------------------
   气泡里放不下聊天记录和输入框，改成开一个独立窗口（chat.html），
   跟每日运势、待办这些用的是同一套外观。
   这里只负责把它叫出来，再陪一句。
   ============================================================ */
ACTIONS.chat = () => run(async () => {
  swapSprite('talk');
  fx(FX.talk);
  say('聊天窗口打开啦<div class="sub">想聊多久都行</div>', 2600);
  window.pet.chatOpen();
  await sleep(2700);
});

// 念待办时带一句日期：过期的最要紧，其次今天、明天
function dueHint(due) {
  if (!due) return '';
  const [y, m, d] = String(due).split('-').map(Number);
  if (!y || !m || !d) return '';
  const t = new Date(y, m - 1, d);
  t.setHours(0, 0, 0, 0);
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const n = Math.round((t - now) / 86400000);
  if (n < 0) return `<div class="sub">已经过期 ${-n} 天啦</div>`;
  if (n === 0) return '<div class="sub">今天就得做完</div>';
  if (n === 1) return '<div class="sub">明天到期</div>';
  if (n <= 7) return `<div class="sub">还有 ${n} 天</div>`;
  return `<div class="sub">${m}月${d}号到期</div>`;
}

/* 念待办：把清单一条条念出来，念完顺手夸一句 */
ACTIONS.readTodos = () => run(async (stop) => {
  const list = await window.pet.todoList();
  const todo = list.filter((t) => !t.done);

  swapSprite('talk');
  fx(FX.talk);

  if (!todo.length) {
    say('清单是空的<br>今天可以歇着啦', 3200);
    await sleep(3400);
    return;
  }

  say(`你有 ${todo.length} 件事要做哦`, 2400);
  await sleep(2600);
  if (stop()) return;

  // 一条一条念，最多念 5 条，免得念太久；有截止日期的顺手报一下
  const show = todo.slice(0, 5);
  for (let i = 0; i < show.length; i++) {
    if (stop()) return;
    say(`${i + 1}. ${show[i].text}${dueHint(show[i].due)}`, 2400);
    await sleep(2600);
  }

  if (stop()) return;
  if (todo.length > show.length) {
    say(`还有 ${todo.length - show.length} 条<br>就不念啦`, 2600);
    await sleep(2800);
  }

  if (stop()) return;
  say(pick(LINES.todoDone), 3000);
  await sleep(3200);
});

/* ============================================================
   食谱播报
   ------------------------------------------------------------
   跟运势播报同一套卡片：先转个圈，再展开一张小卡片。
   只报现在最该吃的那一顿（主进程已经挑好了），
   别把早中晚三顿全堆上来。
   ============================================================ */

const MEAL_ICON = { b: 'sunrise', l: 'bowl', d: 'moon' };

/* 菜单里存的是一整段文字，用顿号、逗号或换行隔开，拆成一个菜一行 */
function splitDishText(text) {
  return String(text || '')
    .split(/[、，,;；\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function menuLoadingHtml(t, meal) {
  const day = t.label || '今天';
  return (
    '<div class="fc mc">' +
    '<div class="fc-spark" style="left:22%;top:16%"></div>' +
    '<div class="fc-spark" style="right:18%;top:34%;animation-delay:.8s"></div>' +
    '<div class="fc-spark" style="left:30%;bottom:14%;animation-delay:1.4s"></div>' +
    '<div class="fc-loading">' +
    `<div class="fc-orb"><span>${icon(MEAL_ICON[meal.key] || 'bowl')}</span></div>` +
    `<div class="fc-hint">${escapeHtml(day)} · 正在翻食谱</div>` +
    '</div></div>'
  );
}

function menuCardHtml(t, meal) {
  const dishes = splitDishText(meal.text);
  const time = (t.times && t.times[meal.key]) || '';
  const day = t.label || '今天';
  const ico = MEAL_ICON[meal.key] || 'bowl';

  // 头一行：哪一顿、哪一天，右边挂开饭时间。
  // 这行只负责定位，不抢戏 —— 主角是下面的菜。
  const head =
    '<div class="mc-head">' +
    `<div class="mc-badge">${icon(ico)}</div>` +
    '<div class="mc-who">' +
    `<div class="mc-day">${escapeHtml(day)} · ${escapeHtml(meal.name)}</div>` +
    `<div class="mc-meta">今日食谱${dishes.length ? ` · ${dishes.length} 个菜` : ''}</div>` +
    '</div>' +
    (time ? `<div class="mc-time">${icon('alarm')}<span>${escapeHtml(time)}</span></div>` : '') +
    '</div>';

  // 菜名一行一个，字号最大，一眼先看到今天吃什么。
  // 每个菜依次冒出来，菜多的时候也不会一下子糊成一片。
  const body = dishes.length
    ? '<div class="mc-dishes">' +
      dishes
        .map(
          (x, i) =>
            `<div class="mc-dish" style="animation-delay:${(0.06 + i * 0.05).toFixed(2)}s">` +
            `<span class="mc-n">${String(i + 1).padStart(2, '0')}</span>` +
            `<span class="mc-t">${escapeHtml(x)}</span>` +
            '</div>'
        )
        .join('') +
      '</div>'
    : '<div class="mc-dishes"><div class="mc-empty">' +
      '<div class="mc-empty-t">还没排菜</div>' +
      '<div class="mc-empty-s">右键 → 食谱 → 本周食谱</div>' +
      '</div></div>';

  // 有菜的时候时间已经挂在头上了，底下就不用再重复一遍
  const foot = dishes.length
    ? ''
    : '<div class="mc-foot">' + icon('sparkle') + '<span>填好菜它就会按时提醒</span></div>';

  return (
    '<div class="fc mc">' +
    '<div class="fc-spark" style="left:10%;top:9%"></div>' +
    '<div class="fc-spark" style="right:11%;top:30%;animation-delay:.8s"></div>' +
    '<div class="fc-spark" style="left:22%;bottom:10%;animation-delay:1.5s"></div>' +
    head +
    body +
    foot +
    '</div>'
  );
}

/* 「食谱播报」：只报一顿。跟运势播报同一套卡片外壳，排法不一样 */
ACTIONS.readMenu = () => run(async (stop) => {
  const t = await window.pet.menuToday();
  const meal = t.nearest || { key: 'l', name: '中午', text: t.l || '' };

  // 卡片纯展示，不挡鼠标。先按大概高度撑开，卡片出来后再量实际高度补一次
  const zone = {};
  await openZone(menuZoneH(), { blockMouse: false, owner: zone });
  try {
    swapSprite('tilt');
    fx(FX.eyes);
    showFortuneCard(menuLoadingHtml(t, meal));
    await sleep(1400);
    if (stop()) return;

    swapSprite('talk');
    fx(FX.fortune);
    showFortuneCard(menuCardHtml(t, meal));

    // 菜多的时候卡片会比预留的高，量一下实际高度，顶出窗口就再补撑。
    // 这里用 offsetHeight 而不是 getBoundingClientRect：卡片刚出来时
    // 还有个放大动画（scale .92 → 1），量外框会偏小，撑的高度就不够了。
    const need = bubbleEl.offsetHeight + petHeight + 16 + 8;   // 卡片 + 角色 + 间距 + 顶部留白
    const short = need - window.innerHeight;
    if (short > 0) {
      await openZone(zoneExtra + Math.ceil(short), { blockMouse: false, owner: zone });
    }

    // 卡片停一会儿，被打断能马上收掉
    for (let i = 0; i < 36 && !stop(); i++) await sleep(250);
  } finally {
    bubbleEl.classList.remove('fortune');
    await closeZone(zone);
  }
});

/* ============================================================
   运势播报
   ------------------------------------------------------------
   先转个「占卜中」的水晶球，再展开一张小卡片：
   星座 → 等级星星 → 一句话 → 宜/忌两栏 → 幸运色和数字。
   卡片只是展示，不接点击，所以窗口撑高时不挡鼠标。
   ============================================================ */

// 把卡片放进气泡。运势卡片比普通气泡宽一点、有底色，样式在 style.css 的 .fc 里。
function showFortuneCard(html) {
  clearAsk();
  clearEgg();
  bubbleEl.classList.add('fortune');
  bubbleEl.innerHTML = html;
  bubbleEl.classList.add('show');
  clearTimeout(bubbleTimer);
}

// 星座用线条画的小图标，不用字体里的符号（有些系统会把它画成彩色 emoji）
function signIcon(sign, cls) {
  return sign ? icon('zodiac-' + sign.key, cls) : icon('sparkle', cls);
}

function fortuneLoadingHtml(f) {
  const sym = signIcon(f.sign);
  const name = f.sign ? `${f.sign.name} · ${f.sign.element}` : '今日运势';
  return (
    '<div class="fc">' +
    '<div class="fc-spark" style="left:22%;top:16%"></div>' +
    '<div class="fc-spark" style="right:18%;top:34%;animation-delay:.8s"></div>' +
    '<div class="fc-spark" style="left:30%;bottom:14%;animation-delay:1.4s"></div>' +
    '<div class="fc-loading">' +
    `<div class="fc-orb"><span>${sym}</span></div>` +
    `<div class="fc-hint">${escapeHtml(name)} · 正在占卜</div>` +
    '</div></div>'
  );
}

function fortuneCardHtml(f) {
  // 五颗星用 SVG 画，亮的实心、没亮的描边
  const stars = starRow(f.stars);
  const lvClass = f.stars >= 5 ? ' lv5' : (f.stars <= 3 ? ' lv3' : '');
  const orb = signIcon(f.sign);
  const signName = f.sign ? f.sign.name : '今日运势';
  const signSub = f.sign ? f.sign.element : '每日一份';
  const item = (x) => `<div class="fc-i">${escapeHtml(x)}</div>`;

  return (
    '<div class="fc">' +
    '<div class="fc-spark" style="left:12%;top:8%"></div>' +
    '<div class="fc-spark" style="right:9%;top:24%;animation-delay:.7s"></div>' +
    '<div class="fc-spark" style="right:22%;bottom:9%;animation-delay:1.3s"></div>' +
    '<div class="fc-spark" style="left:18%;bottom:20%;animation-delay:1.9s"></div>' +

    '<div class="fc-top">' +
    `<div class="fc-orb-sm">${orb}</div>` +
    '<div class="fc-id">' +
    `<div class="fc-sign">${escapeHtml(signName)}</div>` +
    `<div class="fc-date">${escapeHtml(signSub)} · ${escapeHtml(f.label)}</div>` +
    '</div></div>' +

    `<div class="fc-level${lvClass}">${escapeHtml(f.level)}</div>` +
    `<div class="fc-stars">${stars}</div>` +
    `<div class="fc-line">${escapeHtml(f.line)}</div>` +

    '<div class="fc-grid">' +
    `<div class="fc-col good"><div class="fc-k">宜</div>${f.good.map(item).join('')}</div>` +
    `<div class="fc-col bad"><div class="fc-k">忌</div>${f.bad.map(item).join('')}</div>` +
    '</div>' +

    '<div class="fc-lucky">' +
    '<span class="fc-dot" style="background:' + escapeAttr(f.color.hex) + '"></span>' +
    `<span>${escapeHtml(f.color.name)}</span>` +
    '<span class="fc-sep"></span>' +
    '<span class="fc-num">' + escapeHtml(String(f.number)) + '</span>' +
    '<span>幸运数字</span>' +
    '</div>' +

    '</div>'
  );
}

ACTIONS.fortune = () => run(async (stop) => {
  const f = await window.pet.fortuneToday();
  if (!f) return;

  // 卡片比普通气泡高，窗口要临时撑高；纯展示，不挡鼠标
  const zone = {};                       // 这块地方归这次播报用
  await openZone(fortuneZoneH(), { blockMouse: false, owner: zone });
  try {
    swapSprite('tilt');
    fx(FX.eyes);
    showFortuneCard(fortuneLoadingHtml(f));
    await sleep(1900);
    if (stop()) return;

    swapSprite('talk');
    fx(FX.fortune);
    showFortuneCard(fortuneCardHtml(f));

    // 卡片停一会儿。分段等，被打断（比如你点了聊天）能马上收掉，
    // 不会等满十秒才缩窗口，把别人的界面一起收走。
    for (let i = 0; i < 36 && !stop(); i++) await sleep(250);
  } finally {
    bubbleEl.classList.remove('fortune');
    await closeZone(zone);
  }
});

/* ============================================================
   Agent 任务提醒 → 状态播报
   ------------------------------------------------------------
   Claude 或 Codex 干完活、出错、要你点确认的时候，主进程把提醒推过来，
   宠物在头顶摊开一张「状态播报」卡片 + 做个小动作。
   卡片留五分钟，点「知道了」才收；只有头顶这一处，不另开窗口。
   ============================================================ */

const CLAUDE_LOOK = {
  done: { ico: 'check-circle', cls: 'ok', title: '任务完成', verb: '干完啦' },
  fail: { ico: 'x-circle', cls: 'err', title: '任务失败', verb: '出错了' },
  need: { ico: 'hand', cls: 'ask', title: '需要你确认', verb: '在等你点一下' },
  paused: { ico: 'coffee', cls: 'pause', title: '先歇一下', verb: '已暂停' },
  // 到点报食谱：同一张卡片外壳，里面换成菜单
  meal: { ico: 'bowl', cls: 'meal', title: '开饭啦', verb: '饭点到啦' },
};

const CLAUDE_FX = {
  done: 'fortune',      // 星星飘一飘
  fail: 'eyes',         // 睁大眼睛「诶？」
  need: 'listen',       // 扩散圆环，像在喊你
  paused: 'rest',       // 咖啡杯
  meal: 'fortune',      // 到点报食谱，也让星星飘一飘
};

/* ============================================================
   状态播报（宠物头顶那张卡片）
   ------------------------------------------------------------
   出错 / 干完 / 要确认时冒出来，每条留五分钟。
   点「知道了」收掉这一条；五分钟没点，自己收。
   只有头顶这一处，不再另开小窗。
   ============================================================ */

// 卡片上显示的是最新一条；旧的排在它后面，收掉一条就换下一条
let alertState = { items: [], ttl: 5 * 60 * 1000 };
let alertActive = false;        // 头顶现在是不是正摊着播报卡片
let alertZone = null;           // 撑高窗口用的那块地方
let bubbleClickable = false;    // 卡片上有按钮，鼠标得能点到气泡

function currentAlert() {
  const list = alertState.items || [];
  return list.length ? list[list.length - 1] : null;
}

function alertLeftText(ms) {
  const s = Math.max(0, Math.ceil((ms || 0) / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}

function claudeCardHtml(job) {
  const it = job.item || {};
  const kind = job.kind || 'done';
  const look = CLAUDE_LOOK[kind] || CLAUDE_LOOK.done;
  // Codex 的窗口没名字时别显示成 Claude
  const name = it.name || (it.agent === 'codex' ? 'Codex' : 'Claude');
  const project = it.project || '主目录';
  const text = String(it.text || '').trim();
  const who = it.agent === 'codex' ? 'Codex · ' + name : name;

  // 正文：成功时是 Claude 最后说的那句话，失败时是错误信息，
  // 都没有就按状态给一句固定的话。
  const fallback = {
    done: '这一轮做完了，可以过去看看结果',
    fail: '这一轮没跑通，去看看哪里卡住了',
    need: '有个操作在等你点「允许」',
    paused: '先停在这儿了，回头再继续',
  }[kind] || '';

  const more = Math.max(0, (alertState.items || []).length - 1);
  const left = alertLeftText(it.left);

  return (
    '<div class="fc ct ' + look.cls + '">' +
    '<div class="fc-spark" style="left:10%;top:9%"></div>' +
    '<div class="fc-spark" style="right:11%;top:30%;animation-delay:.8s"></div>' +
    '<div class="fc-spark" style="left:22%;bottom:10%;animation-delay:1.5s"></div>' +

    '<div class="fc-top">' +
    `<div class="fc-orb-sm ct-orb">${icon(look.ico)}</div>` +
    '<div class="fc-id">' +
    '<div class="fc-sign">状态播报</div>' +
    `<div class="fc-date">${escapeHtml(who)} · ${escapeHtml(project)}</div>` +
    '</div></div>' +

    `<div class="ct-kind">${escapeHtml(look.title)}</div>` +
    `<div class="ct-line">${escapeHtml(text || fallback)}</div>` +
    '<div class="ct-foot">' +
      `<span class="ct-left">${icon('alarm')}<span class="ct-left-text">还剩 ${left}</span>` +
      (more ? `<span class="ct-more">还有 ${more} 条</span>` : '') +
      '</span>' +
      (more ? `<button class="ct-ack ghost" data-ackall="1">全部知道了</button>` : '') +
      `<button class="ct-ack" data-ack="${it.id}">知道了</button>` +
    '</div>' +
    '</div>'
  );
}

/* 到点报食谱的卡片。
   跟右键「食谱播报」那张菜单是同一副样子（哪天哪顿、几点开饭、菜名一行一个），
   底下再接一条状态播报的脚注：还剩几分钟 + 「知道啦」。
   这样到点弹出来，你能一眼看完吃什么，点一下确认，没点就停五分钟。 */
function mealAlertHtml(it) {
  const m = it.meal || {};
  const dishes = splitDishText(m.text);
  const ico = MEAL_ICON[m.key] || 'bowl';
  const more = Math.max(0, (alertState.items || []).length - 1);
  const left = alertLeftText(it.left);

  const head =
    '<div class="mc-head">' +
    `<div class="mc-badge">${icon(ico)}</div>` +
    '<div class="mc-who">' +
    `<div class="mc-day">${escapeHtml(m.day || '今天')} · ${escapeHtml(m.name || '开饭')}</div>` +
    `<div class="mc-meta">${dishes.length ? `今日食谱 · ${dishes.length} 个菜` : '今日食谱还没排'}</div>` +
    '</div>' +
    (m.time ? `<div class="mc-time">${icon('alarm')}<span>${escapeHtml(m.time)}</span></div>` : '') +
    '</div>';

  const body = dishes.length
    ? '<div class="mc-dishes">' +
      dishes
        .map(
          (x, i) =>
            `<div class="mc-dish" style="animation-delay:${(0.06 + i * 0.05).toFixed(2)}s">` +
            `<span class="mc-n">${String(i + 1).padStart(2, '0')}</span>` +
            `<span class="mc-t">${escapeHtml(x)}</span>` +
            '</div>'
        )
        .join('') +
      '</div>'
    : '<div class="mc-dishes"><div class="mc-empty">' +
      '<div class="mc-empty-t">还没排菜</div>' +
      '<div class="mc-empty-s">右键 → 食谱 → 本周食谱</div>' +
      '</div></div>';

  return (
    '<div class="fc ct meal">' +
    '<div class="fc-spark" style="left:10%;top:9%"></div>' +
    '<div class="fc-spark" style="right:11%;top:30%;animation-delay:.8s"></div>' +
    '<div class="fc-spark" style="left:22%;bottom:10%;animation-delay:1.5s"></div>' +
    head +
    body +
    '<div class="ct-foot">' +
      `<span class="ct-left">${icon('alarm')}<span class="ct-left-text">还剩 ${left}</span>` +
      (more ? `<span class="ct-more">还有 ${more} 条</span>` : '') +
      '</span>' +
      (more ? `<button class="ct-ack ghost" data-ackall="1">全部知道了</button>` : '') +
      `<button class="ct-ack" data-ack="${it.id}">知道啦</button>` +
    '</div>' +
    '</div>'
  );
}

/* 把最新那条提醒画到头顶。卡片上有「知道了」按钮，所以这块要能点。 */
function paintAlertCard() {
  const a = currentAlert();
  if (!a) return false;
  clearAsk();
  clearEgg();
  const isMeal = a.kind === 'meal';
  bubbleEl.classList.add('fortune', 'alerting');
  bubbleEl.classList.toggle('mealcard', isMeal);   // 菜单卡片宽一点
  const item = {
    id: a.id, name: a.name, agent: a.agent, project: a.project,
    text: a.text, left: a.left, sid: a.sid, meal: a.meal,
  };
  // 饭点播报画成菜单，别的还是状态卡片
  bubbleEl.innerHTML = isMeal
    ? mealAlertHtml(item)
    : claudeCardHtml({ kind: a.kind, item });
  bubbleEl.classList.add('show');
  clearTimeout(bubbleTimer);      // 别被普通气泡的自动隐藏定时器收走
  return true;
}

// 卡片高度会随内容变，量一下，顶出窗口就再往上撑
async function fitAlertZone(zone) {
  const need = bubbleEl.offsetHeight + petHeight + 16 + 8;
  const short = need - window.innerHeight;
  if (short > 0) {
    await openZone(zoneExtra + Math.ceil(short), { blockMouse: false, owner: zone });
  }
}

/* 头顶的播报卡片：一直摊着，直到「知道了」或者五分钟到。
   主进程每秒推一次最新剩余时间，这里只改倒计时那几个字，不重画。 */
ACTIONS.claudeTask = async () => {
  if (alertActive) return;         // 已经摊着了，只更新内容

  // 从菜单里叫出来的：本地可能还没有内容，先跟主进程要一次
  if (!alertState.items.length) {
    try {
      const p = await window.pet.alertList();
      if (p && Array.isArray(p.items)) alertState = { items: p.items, ttl: p.ttl || alertState.ttl };
    } catch {}
  }
  if (!currentAlert()) return;

  alertActive = true;

  run(async (stop) => {
    const zone = {};
    alertZone = zone;
    const first = currentAlert();
    if (!first) { alertActive = false; alertZone = null; return; }

    await openZone(claudeZoneH(), { blockMouse: false, owner: zone });
    bubbleClickable = true;
    try {
      // 小动作：先冒个头，再看情况弹一下或抖一下
      const kind = first.kind;
      swapSprite(kind === 'need' || kind === 'meal' ? 'wave' : (kind === 'fail' ? 'tilt' : 'talk'));
      fx(FX[CLAUDE_FX[kind] || 'fortune'] || FX.fortune);

      if (kind === 'done') {
        for (let i = 0; i < 2 && !stop(); i++) {
          setTransform(' scale(1.06, .94)');
          await sleep(160);
          if (stop()) return;
          setTransform(' scale(.98, 1.02)');
          await sleep(160);
        }
        setTransform();
      } else if (kind === 'fail') {
        // 左右晃两下，像在摇头
        for (let i = 0; i < 3 && !stop(); i++) {
          setTransform(` rotate(${i % 2 ? 5 : -5}deg)`);
          await sleep(110);
        }
        setTransform();
      } else if (kind === 'need') {
        // 挥手，喊你过来
        petEl.classList.add('waving');
        try {
          for (let i = 0; i < 3 && !stop(); i++) {
            setTransform(` rotate(${i % 2 ? 6 : -6}deg)`);
            await sleep(150);
          }
        } finally {
          petEl.classList.remove('waving');
          setTransform();
        }
      }

      if (stop()) return;
      if (!paintAlertCard()) return;
      await fitAlertZone(zone);

      // 摊着等：点「知道了」、或者五分钟到，主进程会把列表清空
      while (!stop() && currentAlert()) await sleep(250);
    } finally {
      bubbleClickable = false;
      bubbleEl.classList.remove('fortune', 'alerting', 'mealcard');
      shutUp();
      await closeZone(zone);
      alertActive = false;
      alertZone = null;

      // 等着的期间又来了一条新的，收掉旧的之后接着摊新的
      if (currentAlert()) ACTIONS.claudeTask();
    }
  });
};

/* 到点报食谱不再单独走一条「念一句就散」的路。
   主进程直接把它塞进头顶播报卡片（kind = 'meal'），
   停五分钟、点「知道啦」才收，统一由 ACTIONS.claudeTask 那张卡片管。 */

/* 定时提醒：先吆喝一声把人叫过来，再说正事。
   内容由主进程传进来，这里只管说。 */
ACTIONS.remind = () => run(async (stop) => {
  swapSprite('wave');
  fx(FX.listen);
  say(pick(LINES.remindCall), 1600);
  await sleep(1800);
  if (stop()) return;

  // 主进程把要提醒的内容塞在 pendingRemind 里
  const text = pendingRemind || pick(LINES.remindNow);
  pendingRemind = '';
  swapSprite('talk');
  fx(FX.talk);
  say(text, 6000);
  await sleep(6200);
});

/* 散步：真的在屏幕上移动窗口 */
ACTIONS.walk = () => run(async (stop) => {
  say(pick(LINES.walk), 2000);
  const area = await window.pet.getWorkArea();
  const pos = await window.pet.getPos();
  const size = { w: window.outerWidth, h: window.outerHeight };

  const minX = area.x;
  const maxX = area.x + area.width - size.w;
  const baseY = Math.min(pos.y, area.y + area.height - size.h);

  // 往屏幕中间方向走
  const dir = pos.x > (minX + maxX) / 2 ? -1 : 1;
  const targetX = Math.max(minX, Math.min(maxX, pos.x + dir * rand(180, 320)));

  await walkTo(targetX, baseY, stop);
  await sleep(250);
});

/* 旁边陪你：宠物主动挪到屏幕边上，安静待着不打扰你 */
ACTIONS.event = () => run(async (stop) => {
  const ev = pick(EVENTS);
  const area = await window.pet.getWorkArea();
  const pos = await window.pet.getPos();
  const size = { w: window.outerWidth, h: window.outerHeight };

  const maxX = area.x + area.width - size.w;
  const baseY = Math.min(pos.y, area.y + area.height - size.h);

  // 挪到屏幕边上，把中间让给你
  const targetX = maxX - 24;

  if (Math.abs(targetX - pos.x) > 12) say('好嘞，我滚一边去～', 1800);
  if (!(await walkTo(targetX, baseY, stop))) return;

  // 站定，转身看向你这边（素材本身朝左，不用翻转）
  facing = 1;
  setTransform();
  swapSprite('event');
  await sleep(300);
  if (stop()) return;

  // 抬手打个招呼：侧面 → 正面举手 → 双手合十
  const poses = ['event_front1', 'event_front2', 'event_front1', 'event'];
  for (let i = 0; i < poses.length; i++) {
    if (stop()) return;
    swapSprite(poses[i]);
    await sleep(420);
  }

  // 轻声说一句，然后就安静待着
  if (stop()) return;
  swapSprite('event_front2');
  say(`${ev.text}<div class="sub">${ev.sub}</div>`, 7000);
  fx(FX[ev.fx]);
  await sleep(7000);

  if (stop()) return;
  clearFx();
  swapSprite('event');
  say('我在这儿待着，你忙你的', 2600);
  // 说完就留在原地待机，不再走回去
});

/* ============================================================
   小游戏
   ============================================================
   猜拳和猜数字直接在气泡里玩 —— 窗口临时长高，气泡里摆几个按钮。
   记忆翻牌和打地鼠要摆牌面，另开一个窗口（见 renderer/game.js）。 */

/* 气泡里放按钮并等用户点。
   返回 { g, val }：g 是按钮上 data-g 的值，val 是输入框里的内容。 */
let askCleanup = null;

function clearAsk() {
  if (askCleanup) { askCleanup(); askCleanup = null; }
  bubbleEl.classList.remove('asking');
}

function askOnce(html) {
  clearAsk();
  return new Promise((resolve) => {
    bubbleEl.classList.remove('fortune');
    clearEgg();
    bubbleEl.innerHTML = html;
    bubbleEl.classList.add('show', 'asking');   // asking 让气泡能接收点击
    clearTimeout(bubbleTimer);                  // 别被 say 的定时器收走

    const done = (g, val) => {
      clearAsk();
      resolve({ g, val });
    };

    // 气泡里可能有一个输入框（比如猜数字的 #gnum），
    // 取第一个，别写死 id，不然读不到你打的字
    const readInput = () => bubbleEl.querySelector('input')?.value ?? '';

    const onClick = (e) => {
      const btn = e.target.closest('[data-g]');
      if (!btn || !bubbleEl.contains(btn)) return;
      e.preventDefault();
      e.stopPropagation();
      done(btn.dataset.g, readInput());
    };

    // 输入框里按回车 = 点第一个按钮
    const onKey = (e) => {
      if (e.key !== 'Enter') return;
      const btn = bubbleEl.querySelector('[data-g]');
      if (btn) { e.preventDefault(); done(btn.dataset.g, readInput()); }
    };

    bubbleEl.addEventListener('click', onClick);
    bubbleEl.addEventListener('keydown', onKey);
    askCleanup = () => {
      bubbleEl.removeEventListener('click', onClick);
      bubbleEl.removeEventListener('keydown', onKey);
    };

    // 输入框自动聚焦，省得还要先点一下
    setTimeout(() => bubbleEl.querySelector('#gnum, [data-focus]')?.focus(), 30);
  });
}

/* 猜拳 */
const RPS_HAND = { rock: 'fist', scissors: 'scissors', paper: 'hand' };
const RPS_NAME = { rock: '石头', scissors: '剪刀', paper: '布' };
const RPS_BEATS = { rock: 'scissors', scissors: 'paper', paper: 'rock' };

ACTIONS.gameRps = () => run(async (stop) => {
  await openZone(GAME_ZONE_H);
  try {
    swapSprite('talk');
    let win = 0, lose = 0, draw = 0;

    while (!stop()) {
      const { g } = await askOnce(
        '来玩猜拳！<div class="grow">' +
        `<button data-g="rock">${icon('fist')}<span>石头</span></button>` +
        `<button data-g="scissors">${icon('scissors')}<span>剪刀</span></button>` +
        `<button data-g="paper">${icon('hand')}<span>布</span></button>` +
        '</div>'
      );
      if (stop()) return;
      if (!RPS_HAND[g]) continue;

      // 出拳前先摇两下，别一按就出结果
      swapSprite('hip');
      say('石头…剪刀…布！', 900);
      await sleep(900);
      if (stop()) return;

      const mine = pick(['rock', 'scissors', 'paper']);
      let verdict;
      if (mine === g) { draw++; verdict = '平局！'; }
      else if (RPS_BEATS[mine] === g) { win++; verdict = '这局我赢啦'; }
      else { lose++; verdict = '这局你赢啦'; }

      swapSprite(mine === g ? 'tilt' : 'wave');
      const score = `我 ${win} · 你 ${lose} · 平 ${draw}`;
      const { g: again } = await askOnce(
        `我出 ${icon(RPS_HAND[mine])}<span>${RPS_NAME[mine]}</span><div class="sub">你出 ${RPS_NAME[g]} · ${verdict} · ${score}</div>` +
        '<div class="grow">' +
        '<button data-g="again">再来一局</button>' +
        '<button data-g="quit" class="ghost">不玩了</button>' +
        '</div>'
      );
      if (stop() || again === 'quit') break;
    }
  } finally {
    clearAsk();
    await closeZone();
  }
});

/* 猜数字 */
ACTIONS.gameGuess = () => run(async (stop) => {
  await openZone(GAME_ZONE_H);
  try {
    let playing = true;

    // 一局接一局，直到点「不玩了」或者被打断
    while (playing && !stop()) {
      swapSprite('think');
      const target = 1 + Math.floor(Math.random() * 100);
      let lo = 1, hi = 100, tries = 0;

      while (!stop()) {
        const { g, val } = await askOnce(
          `我心里想了个 1~100 的数<br>你猜猜看` +
          '<div class="grow">' +
          '<input id="gnum" type="number" min="1" max="100" placeholder="?">' +
          '<button data-g="ok">猜</button>' +
          '</div>'
        );
        if (stop()) return;
        if (g !== 'ok') continue;

        const n = parseInt(val, 10);
        if (!Number.isFinite(n) || n < 1 || n > 100) {
          swapSprite('tilt');
          say('要猜 1 到 100 之间的整数哦', 1600);
          await sleep(1700);
          continue;
        }

        tries++;

        if (n === target) {
          swapSprite('wave');
          const praise = tries <= 5 ? '你太厉害了！' : tries <= 8 ? '猜得不错嘛' : '总算猜出来啦';
          const { g: again } = await askOnce(
            `就是 <b>${target}</b>！<div class="sub">你猜了 ${tries} 次 · ${praise}</div>` +
            '<div class="grow">' +
            '<button data-g="again">再来一局</button>' +
            '<button data-g="quit" class="ghost">不玩了</button>' +
            '</div>'
          );
          if (stop()) return;
          if (again === 'quit') playing = false;
          break;                    // 换下一局（或退出）
        }

        // 猜错了：缩小范围，给个提示
        if (n < target) { lo = Math.max(lo, n + 1); swapSprite('tilt'); }
        else { hi = Math.min(hi, n - 1); swapSprite('hip'); }

        const hint = n < target ? '小了' : '大了';
        say(`${hint}～<div class="sub">在 ${lo} 到 ${hi} 之间</div>`, 2200);
        await sleep(2300);
      }
    }
  } finally {
    clearAsk();
    await closeZone();
  }
});

/* 玩完小窗口里的游戏，宠物在气泡里应一声 */
let pendingGameText = '';
window.pet.onGameText((text) => { pendingGameText = text; });

/* 收到远程聊天消息：在头顶冒 5 秒就收。
   主进程那边算好了显示多久（ms），这里照做。 */
let pendingMail = null;
window.pet.onMailText((p) => { pendingMail = p || {}; });

ACTIONS.gameSay = () => run(async (stop) => {
  const text = pendingGameText || '玩得开心吗？';
  pendingGameText = '';
  swapSprite('talk');
  fx(FX.talk);
  say(text, 4000);
  await sleep(4200);
});

/* 收到朋友发来的远程聊天消息：头顶冒一下，5 秒就收 */
ACTIONS.mailSay = () => run(async (stop) => {
  const p = pendingMail || {};
  const text = p.text || '来消息了';
  const ms = Number(p.ms) || 5000;
  pendingMail = null;
  swapSprite('talk');
  fx(FX.talk);
  say(icon('mail') + ' ' + text, ms);
  await sleep(ms + 200);
});

/* ============================================================
   拖拽
   ============================================================ */
let dragging = false;
let dragOffset = { x: 0, y: 0 };
let dragStart = { x: 0, y: 0 };
let moved = false;

petEl.addEventListener('mousedown', async (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  wakeIfSleeping();      // 点一下或拖一下，睡着也先叫醒
  dragging = true;
  moved = false;
  petEl.classList.add('grabbing');
  const pos = await window.pet.getPos();
  dragStart = { x: e.screenX, y: e.screenY };
  dragOffset = { x: e.screenX - pos.x, y: e.screenY - pos.y };
  swapSprite('tilt');
});

window.addEventListener('mousemove', (e) => {
  if (!dragging) return;
  const dx = e.screenX - dragStart.x;
  const dy = e.screenY - dragStart.y;
  if (!moved && Math.abs(dx) + Math.abs(dy) > 6) {
    moved = true;
    say(pick(LINES.drag), 1800);
  }
  if (moved) {
    window.pet.move(Math.round(e.screenX - dragOffset.x), Math.round(e.screenY - dragOffset.y));
  }
});

window.addEventListener('mouseup', async () => {
  if (!dragging) return;
  dragging = false;
  petEl.classList.remove('grabbing');
  if (moved) {
    say(pick(LINES.drop), 1800);
    // 落地时轻轻弹一下
    for (let i = 0; i < 2; i++) {
      setTransform(' scale(1.05, .95)');
      await sleep(120);
      setTransform(' scale(.98, 1.02)');
      await sleep(120);
    }
    setTransform();
  }
});

/* 双击 → 摸摸头 */
petEl.addEventListener('dblclick', (e) => {
  e.preventDefault();
  ACTIONS.pet();
});

/* ============================================================
   右键菜单（主进程开一个小窗口自己画，不会被宠物窗口裁剪）
   ------------------------------------------------------------
   把鼠标在屏幕上的位置一起送过去，菜单就从鼠标那儿长出来。
   ============================================================ */
window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  window.pet.menu({ x: Math.round(e.screenX), y: Math.round(e.screenY) });
});

window.pet.onAction((act) => {
  if (ACTIONS[act]) { ACTIONS[act](); return; }
  // 不是动作，只是一句提示
  if (LINES[act]) say(pick(LINES[act]), 3200);
});

/* 定时提醒到点了：主进程先把内容发过来，再触发动作。
   顺序反了的话，宠物会先吆喝、后拿到内容，就串了。 */
window.pet.onRemindText((text) => { pendingRemind = text; });

/* 到点报食谱：主进程先说是哪一顿，再触发动作，顺序不能反 */
/* 状态播报：主进程每秒推一次（含剩余时间）。
   已经摊着就原地换内容，没摊着就等 pet:action 来叫。 */
window.pet.onAlertRefresh((payload) => {
  if (!payload || !Array.isArray(payload.items)) return;
  alertState = { items: payload.items, ttl: payload.ttl || alertState.ttl };

  // 还没摊着、但已经有提醒了（比如窗口刚重载完）：直接摊出来
  if (!alertActive) {
    if (currentAlert()) ACTIONS.claudeTask();
    return;
  }

  if (!currentAlert()) {
    // 都确认完了 / 到点了：收卡片（循环里会自己退出去）
    return;
  }

  // 换了一条新提醒才重画；只是倒计时变化就只改那几个字，不闪
  const a = currentAlert();
  const same = bubbleEl.querySelector('.ct-ack[data-ack]');
  const shownId = same ? Number(same.dataset.ack) : 0;
  if (shownId !== a.id) {
    paintAlertCard();
    // 换了一条，卡片高度可能不一样，按自己那块地方重新量
    if (alertZone) fitAlertZone(alertZone);
  } else {
    const t = bubbleEl.querySelector('.ct-left-text');
    if (t) {
      const want = '还剩 ' + alertLeftText(a.left);
      if (t.textContent !== want) t.textContent = want;
    }
  }
});

/* 点「知道了」/「全部知道了」 */
bubbleEl.addEventListener('click', (e) => {
  const one = e.target.closest && e.target.closest('[data-ack]');
  if (one && bubbleEl.contains(one)) {
    e.preventDefault();
    e.stopPropagation();
    window.pet.alertAck(Number(one.dataset.ack) || 0);
    return;
  }
  const all = e.target.closest && e.target.closest('[data-ackall]');
  if (all && bubbleEl.contains(all)) {
    e.preventDefault();
    e.stopPropagation();
    window.pet.alertAckAll();
  }
});

/* 菜单里改了久坐提醒的间隔，这边重新排一次 */
window.pet.onCareChanged((mins) => {
  careMinutes = mins;
  careRound = 0;
  scheduleCare();
});

/* 清单有变动时，宠物应一声（自己改的不吭声，免得吵） */
window.pet.onTodosChanged(() => {
  if (state !== S.IDLE) return;
  say(pick(LINES.todoNote), 2600);
});

/* ============================================================
   鼠标穿透：只有角色「实心像素」和菜单区域接收点击
   ============================================================ */
const hitCanvas = document.createElement('canvas');
const hitCtx = hitCanvas.getContext('2d', { willReadFrequently: true });
let hitData = null;

// 角色换图后重建命中图（缩到 1/4 省内存，够用）
function rebuildHitMap() {
  const im = preloaded[currentSprite];
  if (!im || !im.naturalWidth) return;
  const w = Math.round(im.naturalWidth / 4);
  const h = Math.round(im.naturalHeight / 4);
  hitCanvas.width = w;
  hitCanvas.height = h;
  hitCtx.clearRect(0, 0, w, h);
  hitCtx.drawImage(im, 0, 0, w, h);
  try {
    hitData = hitCtx.getImageData(0, 0, w, h).data;
  } catch {
    hitData = null;
  }
}
petEl.addEventListener('load', () => {
  rebuildHitMap();
  layout();
});
/* 变身图要是读不到（比如换了只宠物、图还没生成好），
   别让桌面上挂个裂图 —— 悄悄变回原样，至少还能用。 */
petEl.addEventListener('error', () => {
  if (!lookActive()) return;
  petLook = { on: false };
  loadLookImage(petLook);
  setSprite('idle', true);
  try { window.pet.petLookFail(); } catch {}
});
rebuildHitMap();

let mouse = { x: -1, y: -1 };
window.addEventListener('mousemove', (e) => {
  mouse.x = e.clientX;
  mouse.y = e.clientY;
  updateIgnore();   // 立即响应，避免快速点击被吞掉
});
window.addEventListener('mouseleave', () => {
  mouse.x = mouse.y = -1;
  updateIgnore();
});
window.addEventListener('mouseenter', () => updateIgnore());

function overPetPixel() {
  if (mouse.x < 0) return false;
  const r = petEl.getBoundingClientRect();
  if (mouse.x < r.left || mouse.x > r.right || mouse.y < r.top || mouse.y > r.bottom) return false;
  if (!hitData) return true;
  const u = (mouse.x - r.left) / r.width;
  const v = (mouse.y - r.top) / r.height;
  const px = Math.min(hitCanvas.width - 1, Math.max(0, Math.floor(u * hitCanvas.width)));
  const py = Math.min(hitCanvas.height - 1, Math.max(0, Math.floor(v * hitCanvas.height)));
  return hitData[(py * hitCanvas.width + px) * 4 + 3] > 40;
}

function overBubble() {
  if (!bubbleClickable || mouse.x < 0) return false;
  const r = bubbleEl.getBoundingClientRect();
  return mouse.x >= r.left && mouse.x <= r.right && mouse.y >= r.top && mouse.y <= r.bottom;
}


/* ============================================================
   聊天室小气泡（收起来以后挂在肩上那个）
   ============================================================
   主进程每次「有几条没看」有变化都会推一份过来。
   什么时候显示：
     · 聊天室窗口收起来了 —— 让人知道还能点开，一直挂着；
     · 窗口开着，但别的房间有没看过的 —— 也挂一下，提醒还有别的房。
   聊天室一间都没进的时候不挂，免得凭空多出个东西。 */
let roomBadgeData = { total: 0, rooms: [], visible: false };

function renderRoomBadge(payload) {
  if (!roomBadgeEl) return;
  if (payload) roomBadgeData = payload;
  const { total, rooms, visible } = roomBadgeData;
  const count = rooms ? rooms.length : 0;
  const show = count > 0 && (!visible || total > 0);
  if (!show) {
    roomBadgeEl.hidden = true;
    updateIgnore();
    return;
  }
  // 数字只代表「有几条没看」。没有未读就光一个 💬 ——
  // 不能拿它同时表示「几间房」，两种含义挤一个位置，看着会混。
  const label = total > 0 ? (total > 99 ? '99+' : String(total)) : '';
  roomBadgeEl.textContent = label ? `💬${label}` : '💬';
  roomBadgeEl.classList.toggle('hot', total > 0);
  roomBadgeEl.title = total > 0
    ? `${count} 间聊天室，${total} 条没看 —— 点一下打开`
    : `${count} 间聊天室 —— 点一下打开`;
  roomBadgeEl.hidden = false;
  updateIgnore();
}

if (roomBadgeEl) {
  roomBadgeEl.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    window.pet.roomShowFromPet();
  });
}

function overRoomBadge() {
  if (!roomBadgeEl || roomBadgeEl.hidden || mouse.x < 0) return false;
  const r = roomBadgeEl.getBoundingClientRect();
  return mouse.x >= r.left && mouse.x <= r.right && mouse.y >= r.top && mouse.y <= r.bottom;
}

let ignoring = null;
function updateIgnore() {
  // 玩游戏 / 聊天时气泡里有按钮和输入框，整块区域都不能穿透，否则点不到。
  // 播报卡片只让气泡那一小块可点，别的地方照旧穿透，不挡桌面。
  const shouldIgnore = !(gameZone && mouseHolds.size > 0)
    && !overBubble()
    && !overRoomBadge()
    && !overPetPixel()
    && !dragging;
  if (shouldIgnore !== ignoring) {
    ignoring = shouldIgnore;
    window.pet.setIgnoreMouse(ignoring);
  }
}
setInterval(updateIgnore, 60);

/* ============================================================
   启动
   ============================================================ */
async function boot() {
  layout();
  setSprite('idle');
  // 聊天室小气泡：先挂监听再问一次，免得「问」和「推」之间漏掉
  window.pet.onRoomBadge((p) => renderRoomBadge(p));
  try { renderRoomBadge(await window.pet.roomBadge()); } catch {}
  // 先挂上监听再问一次，免得「问」和「推」之间那一小会儿漏掉
  window.pet.onPetLook((l) => applyLook(l));
  // 上次退出前是变着身的，这次开机接着顶着那只的样子
  try { applyLook(await window.pet.petLookGet()); } catch {}
  // 先问一下久坐提醒设的是多少，再开始排程
  try { careMinutes = await window.pet.careGet(); } catch {}
  scheduleIdle();
  scheduleLongTerm();
  scheduleCare();
  // 开场打个招呼
  setTimeout(() => ACTIONS.hello(), 900);
}
boot();
