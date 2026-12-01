/* ============================================================
   今日运势 / 每日运势解读
   ------------------------------------------------------------
   填了生日就按生日算：农历、生肖、星座、四柱八字。
   全部本地：生日只存在自己电脑上，不联网、不发给任何人。
   同一天同一个人看到的结果永远一样，第二天自动换一份。

   注意：这里所有内容都是娱乐，不是预测。
   用词尽量温和，只说「适合」「可以」「不妨」，不说绝对吉凶。
   ============================================================ */

/* 出生地时区换算（只用 Node / Electron 自带的 Intl，不引第三方库） */
const tzLib = require('./tz');

/* 今日状态的五档。不用「大吉/凶」这种说法，免得像在下判决。 */
const LEVELS = [
  { name: '轻快', stars: 5, weight: 12 },
  { name: '不错', stars: 4, weight: 28 },
  { name: '平稳', stars: 4, weight: 30 },
  { name: '慢一点', stars: 3, weight: 22 },
  { name: '缓一缓', stars: 3, weight: 8 },
];

const GOOD = [
  '起床先喝一杯温水', '十一点前关灯躺下', '饭后绕着小区走两圈', '抽屉里的东西分个类',
  '给朋友发消息', '下午切盘水果垫一垫', '路上听一张老专辑', '中午出去晒十分钟太阳',
  '节奏放慢一点也不迟', '今天做成的事夸自己一句', '清掉一件待办', '烦的时候先深吸三口气',
  '坐久了换个姿势伸伸腰', '盯屏幕久了看看窗外', '到点就吃别拖到凉了', '把谢谢说出口别憋着',
  '把手机放远一点', '认真吃顿早饭', '出门走十分钟', '顺手给窗台的花浇浇水',
  '把窗户推开换换空气', '提前十分钟出门', '睡前写三行今天的事', '下午找个空档眯十分钟',
  '跟家人聊两句', '找一首很久没听的歌', '整理一下相册', '睡前把灯调暗一点',
  '把今天的事按轻重排开', '吃饭的时候一口一口慢慢嚼', '走神的时候抬头看看天', '把桌面清一清',
];

const BAD = [
  '凌晨两点还睁着眼', '身体报警了还不肯停', '打开了文件又去刷别的', '空着肚子先灌一杯咖啡',
  '腰酸了还弓着背坐着', '为小事生半天闷气', '看两眼就点了付款', '边吃边刷手机',
  '对自己比对别人还苛刻', '有意见当面不说背后嘀咕', '手上一件事没完就换下一件', '一整天想不起来喝水',
  '一边吃饭一边开会', '把话憋在心里', '反复刷消息等回复', '拿自己和别人比',
  '在气头上做决定', '连续坐两小时', '睡前刷个没完', '为了赶时间不吃饭',
  '别人一开口就点头', '把工作带进被窝', '一直拖着不开口', '用甜食顶一顿饭',
];

/* 十神词库：流日天干和你的日主是什么关系，就从哪一组里挑宜忌。
   比劫=同类，印星=被生，食伤=我生，财星=我克，官杀=克我。
   每组八条，宜和忌不重复；用词跟原来一样温和，不下判决。 */
const TG_POOLS = {
  比劫: {
    good: ['找朋友聊聊天', '找个人一起把活干完', '叫上朋友出门转一圈', '主动跟人打个招呼',
      '跟人合作时多听两句', '吃顿合口味的', '主动约一次见面', '把分工说清楚'],
    bad: ['有难处也不肯找人帮', '非要跟人分个高下', '别人话没说完就定了', '有分歧就闷着不表态',
      '不懂装懂硬着头皮上', '什么都自己来', '非要争个对错', '为了面子先应下来'],
  },
  印星: {
    good: ['睡前翻几页纸质书', '找有经验的人问问', '把资料整理好', '慢慢学点新东西',
      '给自己留点空', '烧壶水泡杯热茶', '今天提前半小时上床', '把旧笔记翻一翻'],
    bad: ['信息没看全就下判断', '把日程排太满', '一边学一边刷别的', '想太多不行动',
      '事事等别人安排', '把旧事翻出来', '一味拖到明天', '靠猜来代替确认'],
  },
  食伤: {
    good: ['随手写下今天的一个念头', '把想法讲清楚', '动手做个小东西', '洗澡时放开嗓子唱两句',
      '换个花样做饭', '把今天的照片发出去', '把方案画出来', '给同事讲个冷笑话'],
    bad: ['话没说两句就先夸口', '看谁都不太顺眼', '想到哪说到哪', '通宵把活赶出来',
      '一次开太多头', '把情绪甩给人', '别人插不上话', '承诺超出能力'],
  },
  财星: {
    good: ['把最近的账捋一遍', '下班后好好吃一顿', '整理钱包和桌面', '按预算把该买的买了',
      '把该收的款收回来', '给自己买点小东西', '把报价发出去', '把拖着的账结清'],
    bad: ['手一滑又下了单', '为了面子抢着结账', '借出去没想清楚', '东西用完随手一扔',
      '什么都想要反而顾不过来', '心情一差就忍不住下单', '为了省事凑合', '把计划往后推'],
  },
  官杀: {
    good: ['先把明天的东西备好', '按流程一步步来', '提前十分钟准备', '把该说的话说明白',
      '按时吃饭睡觉', '把桌面收干净', '把答应的事写下来', '提前问清楚要求'],
    bad: ['硬撑着赶进度', '把事都揽下来', '在气头上回消息', '熬到半夜补完作业',
      '一口气给自己定一堆新规矩', '把标准定太满', '遇到问题先躲', '自己跟自己较劲'],
  },
};

const COLORS = [
  { name: '雾蓝', hex: '#8fb8d8' },
  { name: '奶油白', hex: '#f3ead7' },
  { name: '薄荷绿', hex: '#a8d8c0' },
  { name: '暖橙', hex: '#f2b07a' },
  { name: '樱花粉', hex: '#f3b8c6' },
  { name: '墨黑', hex: '#3b3f46' },
  { name: '鹅黄', hex: '#f4df8d' },
  { name: '薰衣草紫', hex: '#c3b5dd' },
  { name: '砖红', hex: '#c96a5a' },
  { name: '天青', hex: '#9ccfd1' },
];

const LINES = [
  '今天适合慢慢来，别急。',
  '想到就去做，拖着更累。',
  '先照顾好自己，别的都好说。',
  '有件小事会顺顺利利。',
  '遇到卡住的地方，先歇五分钟。',
  '今天多笑笑，心情会跟着好起来。',
  '别把别人的情绪往自己身上揽。',
  '该说「不」的时候就说。',
  '吃顿好的，心情会不一样。',
  '今天适合把拖了很久的事收个尾。',
  '有人会记得你的好。',
  '慢一点没关系，方向对就行。',
];

/* ---------- 每日解读的文案 ----------
   每个板块都多备几条，按日期和资料抽一条。
   全部是建议口吻，没有吓人的词。 */
const READ = {
  /* 整体那段收尾的话分两档：
     overallUp 只配 4～5 星的日子，overallSteady 配 3 星的日子。
     不分档的话会出现「3 颗星 + 今天整体节奏不错」，前后打架。 */
  overallUp: [
    '今天整体节奏不错，适合把最重要的事往前放一放。',
    '有几件小事会顺你的意，记得留点时间给自己。',
    '整体感觉会越到下午越顺，上午别急着下结论。',
    '状态在线，但别一下子把力气用完，留一点给晚上。',
    '今天的小幸运藏在日常里，慢一点就能看见。',
    '整体是往上走的，别被早上的小插曲影响心情。',
    '今天适合把想说的话说清楚，误会会少很多。',
  ],
  overallSteady: [
    '状态是一点点回来的，先做一件小事热热身。',
    '今天适合稳一点，不用跟谁比快慢。',
    '今天的注意力容易被打断，重要的事挑安静的时候做。',
    '今天适合收尾多过开新坑，做完一件是一件。',
    '不着急的一天，按自己的节奏来就好。',
    '今天适合给自己松个绑，别把标准定太满。',
    '今天适合把注意力放回自己身上，少操别人的心。',
  ],
  love: [
    '感情上适合软一点说话，硬碰硬容易卡住。',
    '有伴的话，今天一句关心比讲道理管用。',
    '单身的话，别急着定义关系，先聊得舒服再说。',
    '今天适合把心里的小别扭说开，别让它过夜。',
    '对方可能只是累了，先别往自己身上想。',
    '今天适合一起做件小事，比刻意安排更有用。',
    '喜欢就说出来一点点，不用一次说满。',
    '感情里今天少翻旧账，多聊眼前。',
    '如果有人主动找你，别急着回绝，先听听。',
    '今天适合给在意的人留一点空间，也给自己留一点。',
    '别用猜的，有疑问就直接问，语气轻一点。',
    '今天适合夸夸对方，具体的夸奖最让人开心。',
    '感情上的小进展来自耐心，不来自追问。',
    '今天适合把「我需要什么」说清楚，不用不好意思。',
  ],
  career: [
    '事业学业上适合先理清优先级，再动手。',
    '今天适合把最难的那件事放在状态最好的时候做。',
    '有人会给你一个有用的提醒，记得听完整。',
    '别一次接太多，做好一件比做完一堆更有说服力。',
    '今天适合把想法写下来，光在脑子里转容易漏。',
    '遇到卡住的地方，换个顺序试试，不一定要硬推。',
    '学业上今天适合复习多过开新章，基础会更牢。',
    '今天适合主动问一句，省得自己猜半天。',
    '和同伴配合会比一个人扛更省力。',
    '今天适合把拖着的收尾做掉，心里会轻很多。',
    '别急着证明自己，把事做好自然会有人看见。',
    '今天适合留一点缓冲时间，临时有变化也不会慌。',
    '学业上今天理解比死记更有效，多举几个例子。',
    '有个小机会在眼前，先把准备做足再伸手。',
  ],
  money: [
    '财运平稳，今天适合把账理一理，心里有数就好。',
    '想买的东西先放购物车一晚，明天还想要再说。',
    '今天适合花在提升自己的地方，比冲动消费值。',
    '有小额进账的可能，别嫌少，收下就好。',
    '今天别为面子买单，舒服比排场重要。',
    '理财上适合稳一点，看不懂的先别碰。',
    '今天适合把订阅和小额扣费清一清，能省一点是一点。',
    '借钱和担保的事今天先放一放，想清楚再答。',
    '今天适合按计划花钱，临时起意的消费缓一缓。',
    '有笔小开销躲不掉，提前留出来就不会手忙脚乱。',
    '今天适合把收入分成几份，留一份给以后。',
    '别听一句「稳赚」就心动，先自己算一遍。',
    '今天适合把钱花在吃好一点上，别亏待自己。',
    '财运是慢慢攒出来的，今天做对一件小事就够。',
  ],
};

/* 日主五行给的一句话，偶尔替换掉整体运势，让解读更像「你的」 */
const ELEMENT_TIPS = {
  木: '今天适合往外走一走，别把自己闷住。',
  火: '今天表达欲不错，想说就说出来。',
  土: '今天适合把手头的事一件件收尾。',
  金: '今天做决定可以干脆一点。',
  水: '今天多听少说，信息会自己找上你。',
};

/* ---------- 十二星座 ----------
   每个星座除了日期范围，还带一点自己的颜色、数字、宜忌和台词，
   这样不同星座同一天看到的不是同一份。 */
const SIGNS = [
  {
    key: 'aries', name: '白羊座', from: [3, 21], to: [4, 19], element: '火象',
    colors: [{ name: '正红', hex: '#c0392b' }, { name: '活力橙', hex: '#ef7d3a' }],
    numbers: [1, 9],
    good: ['主动开个口', '去动一动'], bad: ['上头就做决定', '硬碰硬'],
    lines: ['今天你的冲劲很好用，用在正事上。', '别急着赢，先听完再说。'],
  },
  {
    key: 'taurus', name: '金牛座', from: [4, 20], to: [5, 20], element: '土象',
    colors: [{ name: '森林绿', hex: '#4f7d5a' }, { name: '燕麦色', hex: '#d8c8a8' }],
    numbers: [2, 6],
    good: ['好好吃一顿', '把账理一理'], bad: ['为省小钱花大钱', '钻牛角尖'],
    lines: ['稳一点没错，但别把门关死。', '今天适合把日子过得舒服点。'],
  },
  {
    key: 'gemini', name: '双子座', from: [5, 21], to: [6, 21], element: '风象',
    colors: [{ name: '柠檬黄', hex: '#e8c547' }, { name: '天空蓝', hex: '#7db7e8' }],
    numbers: [3, 5],
    good: ['找人聊聊天', '换条新路线走走'], bad: ['话赶话', '同时开太多头'],
    lines: ['今天脑子转得快，挑一件先做完。', '想说的很多，挑重点说。'],
  },
  {
    key: 'cancer', name: '巨蟹座', from: [6, 22], to: [7, 22], element: '水象',
    colors: [{ name: '月白', hex: '#eef1f4' }, { name: '海盐蓝', hex: '#8fb8d8' }],
    numbers: [2, 7],
    good: ['给家里打个电话', '在家吃顿饭'], bad: ['把情绪憋着', '过度照顾别人'],
    lines: ['今天先照顾自己，再去顾别人。', '有情绪就说出来，别自己消化。'],
  },
  {
    key: 'leo', name: '狮子座', from: [7, 23], to: [8, 22], element: '火象',
    colors: [{ name: '金色', hex: '#d4a72c' }, { name: '暖橙', hex: '#f2b07a' }],
    numbers: [1, 4],
    good: ['大方夸自己一句', '把想法说出来'], bad: ['为面子硬撑', '听不进意见'],
    lines: ['今天适合被看见，别往后躲。', '面子不值钱，舒服才值钱。'],
  },
  {
    key: 'virgo', name: '处女座', from: [8, 23], to: [9, 22], element: '土象',
    colors: [{ name: '米白', hex: '#efe9dd' }, { name: '鼠尾草绿', hex: '#a8b8a0' }],
    numbers: [5, 7],
    good: ['整理一下桌面', '把细节收个尾'], bad: ['反复改到停不下来', '挑自己毛病'],
    lines: ['差不多就行，别把自己逼太紧。', '今天做完了比做完美更重要。'],
  },
  {
    key: 'libra', name: '天秤座', from: [9, 23], to: [10, 23], element: '风象',
    colors: [{ name: '藕粉', hex: '#e8b8c8' }, { name: '雾蓝', hex: '#8fb8d8' }],
    numbers: [6, 9],
    good: ['做个干脆的选择', '约人一起吃饭'], bad: ['一直等别人先开口', '两头都想讨好'],
    lines: ['今天别纠结太久，选一个就走。', '先让自己舒服，再谈平衡。'],
  },
  {
    key: 'scorpio', name: '天蝎座', from: [10, 24], to: [11, 22], element: '水象',
    colors: [{ name: '深紫', hex: '#5b3a6e' }, { name: '墨黑', hex: '#3b3f46' }],
    numbers: [4, 8],
    good: ['把心里话说清楚', '专注做一件事'], bad: ['翻旧账', '自己跟自己较劲'],
    lines: ['今天适合把力气用在一处。', '有些事放过去，比赢回来轻松。'],
  },
  {
    key: 'sagittarius', name: '射手座', from: [11, 23], to: [12, 21], element: '火象',
    colors: [{ name: '葡萄紫', hex: '#8a6bb5' }, { name: '天青', hex: '#9ccfd1' }],
    numbers: [3, 9],
    good: ['出去走走', '学点新东西'], bad: ['话说太满', '临时放鸽子'],
    lines: ['今天想出去就出去，别憋着。', '答应之前，先看看自己的时间。'],
  },
  {
    key: 'capricorn', name: '摩羯座', from: [12, 22], to: [1, 19], element: '土象',
    colors: [{ name: '咖啡棕', hex: '#7a5c46' }, { name: '石灰', hex: '#b8b8b0' }],
    numbers: [4, 8],
    good: ['把计划写下来', '按部就班做一件'], bad: ['什么都自己扛', '只盯着结果'],
    lines: ['今天慢一点也算在往前走。', '该找人帮忙的时候，就开口。'],
  },
  {
    key: 'aquarius', name: '水瓶座', from: [1, 20], to: [2, 18], element: '风象',
    colors: [{ name: '电光蓝', hex: '#4a90d9' }, { name: '银灰', hex: '#b8c0c8' }],
    numbers: [4, 7],
    good: ['试试新工具', '按自己的想法来'], bad: ['为了不一样而不一样', '突然玩消失'],
    lines: ['今天你的怪点子可能真有用。', '想独处就直说，别让人猜。'],
  },
  {
    key: 'pisces', name: '双鱼座', from: [2, 19], to: [3, 20], element: '水象',
    colors: [{ name: '海蓝', hex: '#6fa8c9' }, { name: '薰衣草紫', hex: '#c3b5dd' }],
    numbers: [7, 2],
    good: ['听首歌放空一会儿', '早点睡'], bad: ['想太多', '把别人的情绪接过来'],
    lines: ['今天别想太远，先过好这一会儿。', '你的温柔要留一点给自己。'],
  },
];

// 星座符号，播报卡片上用
const SYMBOLS = {
  aries: '♈', taurus: '♉', gemini: '♊', cancer: '♋',
  leo: '♌', virgo: '♍', libra: '♎', scorpio: '♏',
  sagittarius: '♐', capricorn: '♑', aquarius: '♒', pisces: '♓',
};

/* ---------- MBTI ----------
   这里不替用户判断「你是哪种人」，类型由用户自己选。

   类型不再单独成一段运势，而是跟星座、八字一起算：
     · 每个字母有「更吃哪几种今日节奏」（见下面的 MBTI_LIKES），
       用来判断今天跟你合不合拍 —— 只决定依据卡和文案怎么说，不进星级；
     · 每个字母有一句能嵌进别的话里的短句（见 MBTI_CLAUSE）；
     · 宜忌这边每个字母出两条，凑成私人词库。
   所以这里只留名字和宜忌，具体怎么用都在下面几处。 */
const MBTI_DIMS = {
  E: { name: '外向', good: ['主动开个口', '约人一起做点事'], bad: ['话说太满', '热闹过头忘了正事'] },
  I: { name: '内向', good: ['给自己留段安静时间', '一个人把事做完'], bad: ['什么都自己扛', '躲着不回消息'] },
  S: { name: '实感', good: ['把手头的事做完', '按熟悉的流程来'], bad: ['只盯着细节出不来', '嫌新办法麻烦'] },
  N: { name: '直觉', good: ['把灵感记下来', '换个角度想问题'], bad: ['想得多做得少', '计划变来变去'] },
  T: { name: '思考', good: ['把逻辑讲清楚', '按规则办事'], bad: ['说话太直', '只讲对错不讲感受'] },
  F: { name: '情感', good: ['先问问对方怎么想', '照顾一下气氛'], bad: ['把别人的情绪接过来', '为了和气委屈自己'] },
  J: { name: '判断', good: ['把待办排个序', '提前准备好'], bad: ['计划太满没余地', '为一点变动烦躁'] },
  P: { name: '感知', good: ['留点弹性时间', '临时换个做法试试'], bad: ['拖到最后一刻', '什么都等等再说'] },
};

/* 每个字母配一句能嵌进别的话里的短句。
   不是「今天你的类型运势如何」，而是跟流日、星座那些一起说的时候用。 */
const MBTI_CLAUSE = {
  E: '你外向，今天多跟人说两句反而顺',
  I: '你偏内向，今天一个人安静做点事更舒服',
  S: '你重实感，今天从手边具体的事做起最稳',
  N: '你靠直觉，今天冒出来的点子值得记一笔',
  T: '你偏理性，今天讲道理管用，语气软一点更好',
  F: '你重感受，今天先把情绪照顾到，事才谈得下去',
  J: '你习惯有计划，今天按排好的走会顺',
  P: '你比较随性，今天别把路走死，留个余地',
};

/* 感情那条专用的短句。同一个字母在感情里跟在工作里说的不是一回事：
   I 在事业上「一个人把事做完」是对的，放到感情里就成了「别理对方」，不像话。
   所以感情单独留一套，只挑 E/I 和 T/F 这四个字母。 */
const MBTI_LOVE = {
  E: '你外向，感情上有话直说反而自然，别憋着等对方猜',
  I: '你偏内向，感情上慢慢来比一下子说很多更合适',
  T: '你讲道理，感情上把想法说明白是好事，语气软一点更好',
  F: '你重感受，感情上先照顾到对方的情绪，事才谈得下去',
};

/* 16 型的中文名。只用来显示，不参与计算。 */
const MBTI_NAMES = {
  INTJ: '建筑师', INTP: '逻辑学家', ENTJ: '指挥官', ENTP: '辩论家',
  INFJ: '提倡者', INFP: '调停者', ENFJ: '主人公', ENFP: '竞选者',
  ISTJ: '物流师', ISFJ: '守卫者', ESTJ: '总经理', ESFJ: '执政官',
  ISTP: '鉴赏家', ISFP: '探险家', ESTP: '企业家', ESFP: '表演者',
};

/* 只认这 16 个，别的（大小写、空格、乱写）一律当没填，不替用户猜。 */
function normalizeMbti(v) {
  const s = String(v == null ? '' : v).trim().toUpperCase();
  return MBTI_NAMES[s] ? s : '';
}

/* ---------- 生肖 ----------
   生肖按农历年算（见 zodiacAnimal）。这里给每个属相一句今日提醒 + 四条宜、四条忌。
   四条是有原因的：宜忌每天要挑两条，池子少于四条，相邻两天就一定会撞。
   用词跟别处一样温和，不说「犯太岁」这类话。
   跟基础词库重了的词会在 personalPools() 里被剔掉，所以每个属相都多留了几条余量。 */
const ZODIAC_TIPS = {
  鼠: {
    line: '今天机灵劲儿在线，反应快是好事，别用在小事上。',
    good: ['把该问的问清楚', '灵活调个顺序', '多留个心眼', '换条路试试'],
    bad: ['想太多绕远路', '临时改主意太多次', '贪多求快', '钻小空子'],
  },
  牛: {
    line: '今天按部就班最稳，慢一点也在往前走。',
    good: ['按计划做完一件', '把该收的收好', '一步步来', '把难的事先啃下来', '守着自己那份节奏'],
    bad: ['犟着不肯改', '什么都自己扛', '埋头不看方向', '憋着一股劲不说话'],
  },
  虎: {
    line: '今天有股冲劲，用在最要紧的那件事上。',
    good: ['主动往前一步', '把难的事先做', '该出手就出手', '把胆子用在正事上'],
    bad: ['上头就拍板', '硬碰硬', '急起来说话冲', '只顾往前冲不看脚下'],
  },
  兔: {
    line: '今天细心一点有用，别把自己吓着。',
    good: ['把细节过一遍', '跟人好好说话', '慢一点再决定', '给自己留个退路'],
    bad: ['想太多', '遇事往后躲', '一句重话就心慌', '犹豫到错过时机'],
  },
  龙: {
    line: '今天气场不错，适合把想法摆出来。',
    good: ['把想法说出来', '大方一点', '站到前面去', '把场面撑起来', '主动牵个头'],
    bad: ['只顾自己说', '把架子端起来', '听不进别人的话', '觉得自己都对'],
  },
  蛇: {
    line: '今天适合想清楚再动，不急着表态。',
    good: ['先听完整再回答', '把话说准', '想清楚再动', '观察一下再说'],
    bad: ['憋着不吭声', '冷处理过头', '猜来猜去不问', '把话藏在心里'],
  },
  马: {
    line: '今天坐不太住，换个地方做事效率会高。',
    good: ['换个环境干活', '出去走走', '动起来再说', '把精力用在一件事上'],
    bad: ['三分钟热度', '答应得太快', '坐不住来回换', '话说出口就后悔', '图快省掉该走的步骤'],
  },
  羊: {
    line: '今天心软是好事，但别把自己搭进去。',
    good: ['照顾一下身边人', '把话说温和点', '帮个小忙', '先让别人把话说完'],
    bad: ['为了和气委屈自己', '把别人的情绪接过来', '有意见不说', '心软到没底线'],
  },
  猴: {
    line: '今天点子多，挑一个真去做的。',
    good: ['试试新办法', '把点子记下来', '换个角度想', '把手上这摊理清楚'],
    bad: ['同时开太多头', '嘴上说说不落地', '耍小聪明', '一有热闹就分心'],
  },
  鸡: {
    line: '今天条理清楚，适合把乱的东西理一理。',
    good: ['整理一下桌面', '把乱的理一理', '按清单走一遍', '把该定的定下来'],
    bad: ['挑别人毛病', '反复改到停不下来', '什么都想管', '一点不对就烦'],
  },
  狗: {
    line: '今天靠谱是加分项，但也记得照顾自己。',
    good: ['把答应的事做掉', '帮人搭把手', '说一句实在话', '把责任担起来'],
    bad: ['什么忙都接', '憋着不说', '替别人操心过头', '硬撑着说没事', '把别人的事看得比自己重'],
  },
  猪: {
    line: '今天适合慢下来，吃好睡好比什么都强。',
    good: ['早点睡', '别把自己逼太紧', '该歇就歇一会儿', '慢慢吃完一顿饭', '给自己留点闲工夫', '把日子过松快一点'],
    bad: ['懒得动', '用吃解压', '什么事都往后拖', '舒服过头忘了正事'],
  },
};

/* ---------- 综合判断用到的几张小表 ----------
   这里不是把星座、MBTI、八字分开各说各的，而是让它们互相咬合：
     · 星座 → 五行，跟今天的日干五行比一比，看是「生我 / 同 / 我生 / 我克 / 克我」；
     · MBTI → 看今天这个十神的节奏合不合你的性子，只影响文案；
     · 性别 → 按八字的老规矩，女命看官杀、男命看财星，只影响感情那一条。
   星级只看月相、十神和星座五行；MBTI 和性别决定文案，不加减星。 */

/* 星座的四个象对应五行。风象配木是常见的对应，不是定理，
   只拿来判断「今天的五行跟你的星座合不合」。 */
const SIGN_ELEMENT = { 火象: '火', 土象: '土', 风象: '木', 水象: '水' };

/* 今日十神是什么节奏：这一天更适合干什么。 */
const GOD_FLAVOR = {
  比劫: {
    day: '今天是个往外走、跟人打交道的日子',
    love: '感情上一起做点什么，比坐着干聊更自然',
    career: '工作上找人搭把手、把分工说清楚，会推得快一些',
    money: '钱上别跟人比着花，各花各的最省心',
  },
  印星: {
    day: '今天更适合往里收，安静地学点东西、把手上的事理清楚',
    love: '感情上适合慢慢聊，不用急着推进',
    career: '今天适合把资料整理好、把基础补一补',
    money: '钱上稳着来，把账理清楚比新开一摊强',
  },
  食伤: {
    day: '今天表达欲和创造力都在线，适合把想法拿出来',
    love: '感情上把心里话讲出来会管用，别憋着',
    career: '今天适合把方案讲出来、动手做点东西',
    money: '钱上别为了显摆花，花在真喜欢的东西上就好',
  },
  财星: {
    day: '今天适合处理具体的事：账目、清单、手上这摊活',
    love: '感情上实在的关心比漂亮话有用',
    career: '今天适合把该收的收掉，把事情落到实处',
    money: '钱上今天最该做的就是理账，该收的收、该结的结',
  },
  官杀: {
    day: '今天外头的要求会多一点，适合按规矩一步步来',
    love: '感情上别把标准定太死，给彼此留点余地',
    career: '今天适合把该交的交出去，提前准备好能省不少力',
    money: '钱上按预算走，别临时加项',
  },
};

/* 星座五行跟今日日干五行是什么关系，配一句话。 */
const RELATION_CLAUSE = {
  生我: '你这份{s}正合今天的五行，劲头会比平时足一点',
  同: '你这份{s}跟今天的五行是一路的，做起来顺手',
  我生: '你这份{s}今天得多出点力，别把劲儿一次用完',
  我克: '你这份{s}今天得费点神去推事情，慢慢来',
  克我: '你这份{s}跟今天的五行有点顶，凡事缓一步',
};

/* 「生我 / 我生 / 克我」这种说法，页面得配一句人话，不然没人看得懂。 */
const RELATION_PLAIN = {
  生我: '它在生你，给你添劲',
  同: '跟你同一路，做起来顺手',
  我生: '你在生它，费神',
  我克: '你推得动，就是要费点力',
  克我: '它压着你，凡事缓一步',
};

/* 这五种关系各加减几颗星。我克是「推得动、只是费点力」，不加不减；
   真正耗人的是我生（你在往外给）和克我（它在压你）。 */
const RELATION_STAR = { 生我: 1, 同: 0, 我生: -1, 我克: 0, 克我: -1 };

/* 十神的白话解释。这套名字是八字里的行话，页面上必须配一句人话。 */
const GOD_GLOSS = {
  比劫: '跟你同一股劲，适合往外走、找人搭伴',
  印星: '来帮你的，适合学点东西、把思路理清',
  食伤: '你使出去的劲，适合表达、动手做',
  财星: '你能拿住的，适合处理具体的事、理账',
  官杀: '外头管着你的，要求多，按规矩来',
};

/* MBTI 每个字母更吃哪几种节奏。用来算「今天跟你合不合拍」。

   排这张表有个硬要求：每一种十神，恰好被「四个维度里各一个字母」喜欢
   （比劫 = E/S/F/P，印星 = I/N/T/J，食伤 = E/N/F/P，财星 = I/S/T/J，官杀 = E/S/T/J）。
   这样一来，任何一个类型遇上任何一天的十神，都是「四个维度里对上了几个」，
   最多 4、最少 0，落在 3～4 算合拍、0～1 算不合拍 —— 16 个类型、5 种十神摆在一起
   是匀的。不这么排的话，会出现某个类型一年三百六十五天有二百多天是「不合拍」，
   看着像在骂人。

   每个字母吃哪几种，按字面意思来：
     E 往外走 / I 往里收 / S 具体 / N 想法 / T 讲道理 / F 讲感受 / J 有安排 / P 灵活。 */
const MBTI_LIKES = {
  E: ['比劫', '食伤', '官杀'],   // 外向：跟人打交道、把话说出来、扛得住外头的要求
  I: ['印星', '财星'],          // 内向：安静学点东西、自己把账理清楚
  S: ['比劫', '财星', '官杀'],   // 实感：一起动手、落到具体的事、按规矩来
  N: ['印星', '食伤'],          // 直觉：想点子、把想法拿出来
  T: ['印星', '财星', '官杀'],   // 思考：讲道理、算得清、守规矩
  F: ['比劫', '食伤'],          // 情感：跟人一起、把感受说出来
  J: ['印星', '财星', '官杀'],   // 判断：有安排、把事情收掉、按计划交出去
  P: ['比劫', '食伤'],          // 感知：跟人来往、灵活发挥
};

/* 八字里看感情的老规矩：女命官杀为夫星，男命财星为妻星。
   只影响感情那一条的措辞，不拿它判断吉凶。 */
const GENDER_STAR = { f: '官杀', m: '财星' };

/* 星座五行在感情上各补一句。跟上面的 RELATION_CLAUSE 一起用，不重复。 */
const ELEMENT_LOVE = {
  木: '你这份木气重，感情上多给点成长的空间，别急着定型',
  火: '你这份火气旺，感情上热乎是真热乎，但别一下子烧太满',
  土: '你这份土气稳，感情上踏实是优点，偶尔也主动一点',
  金: '你这份金气利，感情上把话说清楚是好事，语气软一点更好',
  水: '你这份水气柔，感情上多听少说，对方反而更愿意开口',
};

/* 两个五行之间是什么关系。 */
function relationOf(mine, other) {
  if (!mine || !other) return '';
  if (mine === other) return '同';
  if (GENERATES[other] === mine) return '生我';
  if (GENERATES[mine] === other) return '我生';
  if (CONTROLS[mine] === other) return '我克';
  if (CONTROLS[other] === mine) return '克我';
  return '';
}

/* 今天这个节奏跟这个人的类型合不合拍：四个字母里有几个吃这套。
   hits / misses 留的是字母本身，页面要用它们说清楚「哪几个维度对上了」——
   只报一个「合拍」等于让人猜。 */
function mbtiMatchOf(mbti, god) {
  if (!mbti) return null;
  const hits = [];
  const misses = [];
  for (const ch of mbti) {
    const likes = MBTI_LIKES[ch];
    (likes && likes.includes(god) ? hits : misses).push(ch);
  }
  const n = hits.length;
  const tone = n >= 3 ? 'good' : n <= 1 ? 'bad' : '';
  const text = n >= 3 ? '跟今天很合拍' : n <= 1 ? '跟今天不太合拍' : '跟今天还算合得来';
  return { count: n, tone, text, hits, misses };
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function mod(a, n) {
  return ((a % n) + n) % n;
}

// 本地日期 → 2026-10-20。用本地时区，过了零点自然就换一份。
function dateKey(d) {
  const x = d instanceof Date ? d : new Date(d);
  return `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`;
}

/* 生日解析：接受 1998-05-20 / 1998/5/20 / 1998年5月20日 / 19980520。
   会检查日期真的存在（2 月 30 日这种不算）。 */
function parseBirthday(s) {
  const t = String(s == null ? '' : s).trim();
  let y, m, d;
  let g = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(t);
  if (g) {
    y = Number(g[1]); m = Number(g[2]); d = Number(g[3]);
  } else {
    g = /^(\d{4})(\d{2})(\d{2})$/.exec(t);
    if (!g) return null;
    y = Number(g[1]); m = Number(g[2]); d = Number(g[3]);
  }
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return { y, m, d, key: `${y}-${pad2(m)}-${pad2(d)}` };
}

/* 按月日找星座。摩羯座跨年，单独处理。 */
function zodiacOf(month, day) {
  const md = month * 100 + day;
  for (const s of SIGNS) {
    const [fm, fd] = s.from;
    const [tm, td] = s.to;
    const from = fm * 100 + fd;
    const to = tm * 100 + td;
    if (from <= to) {
      if (md >= from && md <= to) return s;
    } else if (md >= from || md <= to) {
      return s;   // 跨年的摩羯
    }
  }
  return null;
}

// 32 位字符串哈希（FNV-1a），够用
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// 可复现的伪随机：同一个种子永远给同一串数
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(arr, rand) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 按权重抽等级（旧版用；现在星级由流日算，这个留着给别处兼容）
function pickLevel(rand) {
  const total = LEVELS.reduce((s, l) => s + l.weight, 0);
  let r = rand() * total;
  for (const l of LEVELS) {
    r -= l.weight;
    if (r < 0) return l;
  }
  return LEVELS[LEVELS.length - 1];
}

/* 星级：基础 4 星，看月相和十神加减。
   - 满月前后 30°（情绪最满）加一星；
   - 新月前后 30°（最暗、最需要起步）减一星；
   - 流日官杀（克我）减一星。
   两个月亮窗口相差 180°，不可能同时命中。

   第三个数是「你这个人」带来的加减，只看星座五行关系（见 personalStarOf），
   不传就是纯八字月相的老算法。最后夹在 3～5 之间。

   这里把每一项都单独留下来，是因为页面上要把「为什么是 4 星」一条条摆出来。
   页面和计算共用这一份，不另抄一套规则 —— 抄一份迟早会跟这边对不上。 */
function starPartsOf(god, moon, personal) {
  const a = moon.phaseAngle;
  const dFull = Math.min(Math.abs(a - 180), 360 - Math.abs(a - 180));
  const dNew = Math.min(a, 360 - a);
  const moonPart = dFull <= 30 ? 1 : dNew <= 30 ? -1 : 0;
  const godPart = god === '官杀' ? -1 : 0;
  const personalPart = typeof personal === 'number' && isFinite(personal) ? personal : 0;
  const raw = 4 + moonPart + godPart + personalPart;
  const stars = Math.max(3, Math.min(5, raw));
  return { base: 4, moon: moonPart, god: godPart, personal: personalPart, raw, stars, clamped: stars !== raw };
}

/* 只要最终星级的老入口。 */
function starsOf(god, moon, personal) {
  return starPartsOf(god, moon, personal).stars;
}

/* 你这个人对星级的加减，只看星座五行，最多 ±2（实际取值就是 −1 / 0 / +1）：
   - 星座五行跟今日日干五行：生我（得助）+1、克我（压力）-1、我生（耗神）-1，
     我克（推得动、只是费点力）和同（一路）不加不减。
   没填的部分就不参与，不会凭空加分。

   第二个参数是历史遗留，现在一律不参与计算 —— 性格（MBTI）从 2.0.6 起
   不再加减星级，只决定依据卡和文案怎么说。留着这个形参是为了不改调用处签名，
   传什么都一样。 */
function personalStarOf(relation, match) {
  return Math.max(-2, Math.min(2, RELATION_STAR[relation] || 0));
}

/* 五档名字保留原来的手感，但来由变了：
   4 星和 3 星各有两档，用「月相在涨还是在落」来分。
   涨的时候说「不错 / 慢一点」，落的时候说「平稳 / 缓一缓」。 */
function levelOf(stars, waxing) {
  if (stars >= 5) return '轻快';
  if (stars === 4) return waxing ? '不错' : '平稳';
  return waxing ? '慢一点' : '缓一缓';
}

/* 步长：要 ≥2（今天取 {s,s+1}，明天取 {s+k,s+k+1}，k≥2 才不重叠），
   又要跟词表长度互质（这样一轮能走遍所有起点，组合最多）。
   8 条 → 3，24 条 → 5，32 条 → 3。

   注意：只判「n 能不能整除 k」是不够的 —— 4 条时 k=2 就通不过互质检查，
   整个词表只会用到一半。所以这里老老实实判最大公约数。
   池子小于 8 条时可能找不到合适的步长，那种池子不该拿来轮（见 fortuneOf 的 4 条门槛）。 */
function stepFor(n) {
  for (let k = 3; k <= n - 2; k++) {
    let a = k, b = n;
    while (b) { const t = a % b; a = b; b = t; }
    if (a === 1) return k;
  }
  return 2;
}

/* 从词表里按「第几天」挑相邻的两条。
   今天取 {s, s+1}，明天取 {s+k, s+k+1}，两组不可能重叠 —— 相邻两天不会撞。
   再加一个月序号做偏移，同一个词表里一年的组合数就够多了。 */
function pairAt(pool, dayNo, monthNo, offset) {
  const n = pool.length;
  const s = mod(dayNo * stepFor(n) + monthNo + offset, n);
  return [pool[s], pool[(s + 1) % n]];
}

/* 跟 n 互质、又不等于 1 的最大步长。
   pairAt 里步长 1 会让相邻两天共用一条，所以那边单独处理；
   这里只挑一条词，步长 1 也没问题，但大一点轮得更开。 */
function coprimeStep(n) {
  for (let k = n - 1; k >= 2; k--) {
    let a = k, b = n;
    while (b) { const t = a % b; a = b; b = t; }
    if (a === 1) return k;
  }
  return 1;
}

/* 私人日：从私人词库里挑一条，跟当天流日那条里挑一条搭在一起。
   哪条在前、挑私人池的哪一条，都跟着日期走，所以同一天永远是同一组。
   私人词库跟基础词库不重（见 personalPools），所以两条不会一样。
   步长用 coprimeStep：只填生肖时私人池只有 4 条，用 stepFor 那种 2 的步长
   一个月里只会用到一半的词，轮得太死板。 */
function mixPair(mine, base, dayNo, monthNo) {
  const n = mine.length;
  const step = coprimeStep(n);
  /* 跨月那天 dayNo 和 monthNo 会一起 +1，位移就成了 step + 月系数。
     要是正好凑成 n 的倍数，同一个词会连着两天出现 —— 4 条时 step=3、系数=1 就中招。
     所以月系数挑一个不让它凑整的。 */
  const mStep = mod(step + 1, n) === 0 ? 2 : 1;
  const own = mine[mod(dayNo * step + monthNo * mStep, n)];
  // 私人那条放前还是放后，一天一换，看着不像套模板
  return mod(dayNo + monthNo, 2) === 0 ? [own, base[0]] : [base[1], own];
}

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

/* ============================================================
   农历
   ------------------------------------------------------------
   1900–2100 的农历月份大小表。每一位记录的信息：
   - 低 4 位：闰哪个月（0 表示没有闰月）
   - 0x10000：闰月是大月还是小月
   - 0x8000..0x10：正月到十二月的大小（1 = 30 天）
   ============================================================ */
const LUNAR_INFO = [
  0x04bd8, 0x04ae0, 0x0a570, 0x054d5, 0x0d260, 0x0d950, 0x16554, 0x056a0, 0x09ad0, 0x055d2, // 1900-1909
  0x04ae0, 0x0a5b6, 0x0a4d0, 0x0d250, 0x1d255, 0x0b540, 0x0d6a0, 0x0ada2, 0x095b0, 0x14977, // 1910-1919
  0x04970, 0x0a4b0, 0x0b4b5, 0x06a50, 0x06d40, 0x1ab54, 0x02b60, 0x09570, 0x052f2, 0x04970, // 1920-1929
  0x06566, 0x0d4a0, 0x0ea50, 0x06e95, 0x05ad0, 0x02b60, 0x186e3, 0x092e0, 0x1c8d7, 0x0c950, // 1930-1939
  0x0d4a0, 0x1d8a6, 0x0b550, 0x056a0, 0x1a5b4, 0x025d0, 0x092d0, 0x0d2b2, 0x0a950, 0x0b557, // 1940-1949
  0x06ca0, 0x0b550, 0x15355, 0x04da0, 0x0a5b0, 0x14573, 0x052b0, 0x0a9a8, 0x0e950, 0x06aa0, // 1950-1959
  0x0aea6, 0x0ab50, 0x04b60, 0x0aae4, 0x0a570, 0x05260, 0x0f263, 0x0d950, 0x05b57, 0x056a0, // 1960-1969
  0x096d0, 0x04dd5, 0x04ad0, 0x0a4d0, 0x0d4d4, 0x0d250, 0x0d558, 0x0b540, 0x0b6a0, 0x195a6, // 1970-1979
  0x095b0, 0x049b0, 0x0a974, 0x0a4b0, 0x0b27a, 0x06a50, 0x06d40, 0x0af46, 0x0ab60, 0x09570, // 1980-1989
  0x04af5, 0x04970, 0x064b0, 0x074a3, 0x0ea50, 0x06b58, 0x055c0, 0x0ab60, 0x096d5, 0x092e0, // 1990-1999
  0x0c960, 0x0d954, 0x0d4a0, 0x0da50, 0x07552, 0x056a0, 0x0abb7, 0x025d0, 0x092d0, 0x0cab5, // 2000-2009
  0x0a950, 0x0b4a0, 0x0baa4, 0x0ad50, 0x055d9, 0x04ba0, 0x0a5b0, 0x15176, 0x052b0, 0x0a930, // 2010-2019
  0x07954, 0x06aa0, 0x0ad50, 0x05b52, 0x04b60, 0x0a6e6, 0x0a4e0, 0x0d260, 0x0ea65, 0x0d530, // 2020-2029
  0x05aa0, 0x076a3, 0x096d0, 0x04afb, 0x04ad0, 0x0a4d0, 0x1d0b6, 0x0d250, 0x0d520, 0x0dd45, // 2030-2039
  0x0b5a0, 0x056d0, 0x055b2, 0x049b0, 0x0a577, 0x0a4b0, 0x0aa50, 0x1b255, 0x06d20, 0x0ada0, // 2040-2049
  0x14b63, 0x09370, 0x049f8, 0x04970, 0x064b0, 0x168a6, 0x0ea50, 0x06b20, 0x1a6c4, 0x0aae0, // 2050-2059
  0x0a2e0, 0x0d2e3, 0x0c960, 0x0d557, 0x0d4a0, 0x0da50, 0x05d55, 0x056a0, 0x0a6d0, 0x055d4, // 2060-2069
  0x052d0, 0x0a9b8, 0x0a950, 0x0b4a0, 0x0b6a6, 0x0ad50, 0x055a0, 0x0aba4, 0x0a5b0, 0x052b0, // 2070-2079
  0x0b273, 0x06930, 0x07337, 0x06aa0, 0x0ad50, 0x14b55, 0x04b60, 0x0a570, 0x054e4, 0x0d160, // 2080-2089
  0x0e968, 0x0d520, 0x0daa0, 0x16aa6, 0x056d0, 0x04ae0, 0x0a9d4, 0x0a2d0, 0x0d150, 0x0f252, // 2090-2099
  0x0d520, // 2100
];

const LUNAR_MIN_YEAR = 1900;
const LUNAR_BASE = Date.UTC(1900, 0, 31);   // 农历 1900 年正月初一

function lunarLeapMonth(y) {
  return LUNAR_INFO[y - LUNAR_MIN_YEAR] & 0xf;
}
function lunarLeapDays(y) {
  if (!lunarLeapMonth(y)) return 0;
  return (LUNAR_INFO[y - LUNAR_MIN_YEAR] & 0x10000) ? 30 : 29;
}
function lunarMonthDays(y, m) {
  return (LUNAR_INFO[y - LUNAR_MIN_YEAR] & (0x10000 >> m)) ? 30 : 29;
}
function lunarYearDays(y) {
  let sum = 348;
  for (let i = 0x8000; i > 0x8; i >>= 1) {
    sum += (LUNAR_INFO[y - LUNAR_MIN_YEAR] & i) ? 1 : 0;
  }
  return sum + lunarLeapDays(y);
}

/* 公历 → 农历。超出 1900-01-31 ～ 2100 年底就返回 null，不瞎算。 */
function solarToLunar(y, m, d) {
  if (y < LUNAR_MIN_YEAR || y > 2100) return null;
  let offset = Math.floor((Date.UTC(y, m - 1, d) - LUNAR_BASE) / 86400000);
  if (offset < 0) return null;

  let i, temp = 0;
  for (i = LUNAR_MIN_YEAR; i <= 2100 && offset > 0; i++) {
    temp = lunarYearDays(i);
    offset -= temp;
  }
  if (offset < 0) { offset += temp; i--; }
  const year = i;

  const leap = lunarLeapMonth(year);
  let isLeap = false;
  for (i = 1; i < 13 && offset > 0; i++) {
    if (leap > 0 && i === leap + 1 && !isLeap) {
      --i;
      isLeap = true;
      temp = lunarLeapDays(year);
    } else {
      temp = lunarMonthDays(year, i);
    }
    if (isLeap && i === leap + 1) isLeap = false;
    offset -= temp;
  }
  if (offset === 0 && leap > 0 && i === leap + 1) {
    if (isLeap) isLeap = false;
    else { isLeap = true; --i; }
  }
  if (offset < 0) { offset += temp; --i; }

  return { year, month: i, day: offset + 1, isLeap };
}

const CN_DIGITS = '〇一二三四五六七八九';
function cnNumber(n) {
  return String(n).split('').map((c) => CN_DIGITS[Number(c)]).join('');
}
function lunarMonthName(m) {
  return ['正', '二', '三', '四', '五', '六', '七', '八', '九', '十', '冬', '腊'][m - 1] + '月';
}
function lunarDayName(d) {
  if (d === 10) return '初十';
  if (d === 20) return '二十';
  if (d === 30) return '三十';
  const tens = ['初', '十', '廿', '三'][Math.floor(d / 10)];
  return tens + CN_DIGITS[d % 10];
}
function lunarText(l) {
  if (!l) return '';
  return `${cnNumber(l.year)}年${l.isLeap ? '闰' : ''}${lunarMonthName(l.month)}${lunarDayName(l.day)}`;
}
function lunarShort(l) {
  if (!l) return '';
  return `${l.isLeap ? '闰' : ''}${lunarMonthName(l.month)}${lunarDayName(l.day)}`;
}

const ZODIACS = ['鼠', '牛', '虎', '兔', '龙', '蛇', '马', '羊', '猴', '鸡', '狗', '猪'];
function zodiacAnimal(lunarYear) {
  return ZODIACS[mod(lunarYear - 4, 12)];
}

/* ============================================================
   四柱八字
   ------------------------------------------------------------
   年柱按立春换年，月柱按十二「节」换月，日柱按干支六十甲子循环，
   时柱由日干和时辰推。节气用太阳视黄经算，误差在几分钟内。
   ============================================================ */
const STEMS = '甲乙丙丁戊己庚辛壬癸';
const BRANCHES = '子丑寅卯辰巳午未申酉戌亥';
const STEM_ELEMENT = ['木', '木', '火', '火', '土', '土', '金', '金', '水', '水'];
const BRANCH_ELEMENT = ['水', '土', '木', '木', '土', '火', '火', '土', '金', '金', '土', '水'];

/* 五行生克。只用来判十神，不拿来做「谁克谁」的吉凶判断。 */
const GENERATES = { 木: '火', 火: '土', 土: '金', 金: '水', 水: '木' };
const CONTROLS = { 木: '土', 土: '水', 水: '火', 火: '金', 金: '木' };

/* 日柱：1900-01-31 是甲辰日（六十甲子第 40 位）。
   这里只算「这一天是什么日」，不碰时辰，也不碰 23:00 换日 ——
   换日是四柱那边的事，流日看的是当天这一天。 */
function dayPillarOf(y, m, d) {
  const days = Math.floor((Date.UTC(y, m - 1, d) - LUNAR_BASE) / 86400000);
  const i = mod(days + 40, 60);
  return {
    stem: i % 10,
    branch: i % 12,
    text: STEMS[i % 10] + BRANCHES[i % 12],
    index: i,
  };
}

/* 十神：流日天干跟「我」的五行是什么关系。
   比劫=同我，印星=生我，食伤=我生，财星=我克，官杀=克我。 */
function tenGod(myElement, dayStem) {
  const de = STEM_ELEMENT[dayStem];
  if (!myElement || !de) return null;
  if (de === myElement) return '比劫';
  if (GENERATES[de] === myElement) return '印星';
  if (GENERATES[myElement] === de) return '食伤';
  if (CONTROLS[myElement] === de) return '财星';
  if (CONTROLS[de] === myElement) return '官杀';
  return null;
}

function deg2rad(x) { return (x * Math.PI) / 180; }

/* 公历（格里高利历）→ 儒略日。h 是 0-24 的小时。 */
function jdFromDate(y, m, d, h) {
  let yy = y, mm = m;
  if (mm <= 2) { yy -= 1; mm += 12; }
  const A = Math.floor(yy / 100);
  const B = 2 - A + Math.floor(A / 4);
  return Math.floor(365.25 * (yy + 4716)) + Math.floor(30.6001 * (mm + 1)) + d + B - 1524.5 + (h || 0) / 24;
}
function jdToDate(jd) {
  return new Date((jd - 2440587.5) * 86400000);
}

/* 太阳视黄经（度）。低精度算法，误差约 0.01°，够算节气日期。 */
function sunLongitude(jd) {
  const T = (jd - 2451545.0) / 36525;
  const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
  const M = deg2rad(357.52911 + 35999.05029 * T - 0.0001537 * T * T);
  const C = (1.914602 - 0.004817 * T - 0.000014 * T * T) * Math.sin(M)
    + (0.019993 - 0.000101 * T) * Math.sin(2 * M)
    + 0.000289 * Math.sin(3 * M);
  const omega = deg2rad(125.04 - 1934.136 * T);
  const apparent = L0 + C - 0.00569 - 0.00478 * Math.sin(omega);
  return mod(apparent, 360);
}

/* 月亮黄经（度）。低精度月球理论，主要项够定星座和月相，误差约 0.3°。 */
function moonLongitude(jd) {
  const d = jd - 2451545.0;
  const Lp = 218.316 + 13.176396 * d;
  const Mp = 134.963 + 13.064993 * d;
  const D = 297.850 + 12.190749 * d;
  const M = 357.529 + 0.98560028 * d;
  const F = 93.272 + 13.229350 * d;
  const lon = Lp
    + 6.289 * Math.sin(deg2rad(Mp))
    + 1.274 * Math.sin(deg2rad(2 * D - Mp))
    + 0.658 * Math.sin(deg2rad(2 * D))
    + 0.214 * Math.sin(deg2rad(2 * Mp))
    - 0.186 * Math.sin(deg2rad(M))
    + 0.114 * Math.sin(deg2rad(2 * F));
  return mod(lon, 360);
}

/* 八个相，每相 45°，边界放在正中间，这样每一相都以精确角度为中心。 */
const MOON_PHASES = [
  { name: '新月', from: 337.5, to: 22.5, note: '适合开始，立个新打算' },
  { name: '蛾眉月', from: 22.5, to: 67.5, note: '适合推进，把想法落地' },
  { name: '上弦月', from: 67.5, to: 112.5, note: '适合决断，把卡住的推动一下' },
  { name: '盈凸月', from: 112.5, to: 157.5, note: '适合完善，把细节补上' },
  { name: '满月', from: 157.5, to: 202.5, note: '适合收尾，情绪也容易满出来' },
  { name: '亏凸月', from: 202.5, to: 247.5, note: '适合复盘，把多余的放掉' },
  { name: '下弦月', from: 247.5, to: 292.5, note: '适合清理，断掉没必要的' },
  { name: '残月', from: 292.5, to: 337.5, note: '适合休息，别硬撑' },
];

/* 某一天的月相 + 月亮落在哪个星座。
   固定用当地正午算：同一天不管几点打开，看到的都是同一份。
   注意是「这台电脑所在时区的正午」，不是格林尼治正午 —— 拿 UT 正午算，
   在东八区等于用当天晚上八点的月亮冒充正午，月相名和照亮比例都会偏。

   照亮比例是近似值（几小时内能差 1～2 个百分点），显示时说明「约」。 */
function moonPhaseOf(y, m, d) {
  // 本地正午 → Unix 毫秒 → 儒略日。new Date(y, m-1, d, 12) 按本机时区解释，
  // 所以同一个民用日期在任何时区都取到各自的「当天正午」。
  const jd = new Date(y, m - 1, d, 12).getTime() / 86400000 + 2440587.5;
  const mo = moonLongitude(jd);
  const su = sunLongitude(jd);
  const angle = mod(mo - su, 360);
  const illum = (1 - Math.cos(deg2rad(angle))) / 2;
  const phase = MOON_PHASES.find((p) =>
    p.from > p.to ? (angle >= p.from || angle < p.to) : (angle >= p.from && angle < p.to)
  ) || MOON_PHASES[0];
  const si = Math.floor(mo / 30) % 12;
  const sign = SIGNS[si];
  return {
    phaseAngle: Math.round(angle * 10) / 10,
    illumination: Math.round(illum * 100),
    phase: phase.name,
    note: phase.note,
    waxing: angle < 180,
    sign: { key: sign.key, name: sign.name, symbol: SYMBOLS[sign.key] },
    degree: Math.round((mo % 30) * 10) / 10,
  };
}

/* 找某一年太阳黄经到达 lon 的那一刻（返回 Date）。
   先用平太阳估个大概，再用牛顿法逼近。 */
function solarTermDate(year, lon) {
  const jan1 = jdFromDate(year, 1, 1, 0);
  let jd = jan1 + mod(lon - sunLongitude(jan1), 360) / 0.9856;
  for (let i = 0; i < 8; i++) {
    let diff = sunLongitude(jd) - lon;
    while (diff > 180) diff -= 360;
    while (diff < -180) diff += 360;
    jd -= diff / 0.9856;
  }
  return jdToDate(jd);
}

/* 十二节：每个节开始的月支。 */
const JIE = [
  { lon: 315, branch: 2 },   // 立春 → 寅
  { lon: 345, branch: 3 },   // 惊蛰 → 卯
  { lon: 15, branch: 4 },    // 清明 → 辰
  { lon: 45, branch: 5 },    // 立夏 → 巳
  { lon: 75, branch: 6 },    // 芒种 → 午
  { lon: 105, branch: 7 },   // 小暑 → 未
  { lon: 135, branch: 8 },   // 立秋 → 申
  { lon: 165, branch: 9 },   // 白露 → 酉
  { lon: 195, branch: 10 },  // 寒露 → 戌
  { lon: 225, branch: 11 },  // 立冬 → 亥
  { lon: 255, branch: 0 },   // 大雪 → 子
  { lon: 285, branch: 1 },   // 小寒 → 丑
];

/* 十二时辰。index 0 = 子时（23:00-00:59）。 */
const SHICHEN = [
  { name: '子时', range: '23:00–00:59' },
  { name: '丑时', range: '01:00–02:59' },
  { name: '寅时', range: '03:00–04:59' },
  { name: '卯时', range: '05:00–06:59' },
  { name: '辰时', range: '07:00–08:59' },
  { name: '巳时', range: '09:00–10:59' },
  { name: '午时', range: '11:00–12:59' },
  { name: '未时', range: '13:00–14:59' },
  { name: '申时', range: '15:00–16:59' },
  { name: '酉时', range: '17:00–18:59' },
  { name: '戌时', range: '19:00–20:59' },
  { name: '亥时', range: '21:00–22:59' },
];

function normalizeShichen(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 11 ? n : null;
}

/* 早子时 / 晚子时。只有时辰 index=0（子时）才用得上。
   EARLY：当天 00:00–00:59，命理日还是当天。
   LATE ：当天 23:00–23:59，命理日算第二天。 */
function normalizeZiPeriod(v) {
  return v === 'EARLY' || v === 'LATE' ? v : null;
}

/* 精确出生时间：认 23:47 / 9:05 / 2305 这几种写法。
   已经解析过的 {h, mi, key} 直接放行，免得上层传下来还要再解一遍。 */
function parseBirthTime(s) {
  if (s && typeof s === 'object' && Number.isInteger(s.h) && Number.isInteger(s.mi)) {
    return { h: s.h, mi: s.mi, key: `${pad2(s.h)}:${pad2(s.mi)}` };
  }
  const t = String(s == null ? '' : s).trim();
  if (!t) return null;
  let h, mi;
  let g = /^(\d{1,2}):(\d{2})$/.exec(t);
  if (g) {
    h = Number(g[1]); mi = Number(g[2]);
  } else {
    g = /^(\d{2})(\d{2})$/.exec(t);
    if (!g) return null;
    h = Number(g[1]); mi = Number(g[2]);
  }
  if (!(h >= 0 && h <= 23) || !(mi >= 0 && mi <= 59)) return null;
  return { h, mi, key: `${pad2(h)}:${pad2(mi)}` };
}

/* 钟表时间 → 时辰 index；落在子时就再分出早/晚。 */
function shichenOfTime(h, mi) {
  if (h === 23) return { index: 0, ziPeriod: 'LATE' };
  if (h < 1) return { index: 0, ziPeriod: 'EARLY' };
  return { index: Math.floor((h + 1) / 2), ziPeriod: null };
}

/* 节气警戒带：900 秒。
   这是工程上的保守护栏，不是节气算法的真实误差界 ——
   太阳视黄经的低精度算法误差在分钟级，靠近交节时刻时谁也说不准在哪一边，
   所以这 15 分钟里不硬给确定的年柱、月柱。 */
const TERM_GUARD_MS = 900 * 1000;

/* 出生日期 + 时辰 → 四柱。

   opts.time      精确出生时间 'HH:MM'（出生地当地民用钟表时间）
   opts.ziPeriod  'EARLY'（早子时 00:00–00:59）/ 'LATE'（晚子时 23:00–23:59）
                  只有时辰 index=0 时才需要
   opts.tz        出生地 IANA 时区，如 'Asia/Shanghai'。
                  不给就按本机时区算 —— 这是老资料的处理方式，结果会标「未校准」。

   规则：
   - 子初 23:00 换日：晚子时按次日算日柱，早子时按当天算。
   - 只知道子时、不知道是 23 点还是 0 点：日柱判不了，标 INSUFFICIENT_PRECISION，不猜。
   - 出生时刻落在交节前后 15 分钟里：年柱 / 月柱标 UNCERTAIN，两个候选都留着。
   - 时辰完全不知道：只算年月柱，日柱也判不了，时柱标 NOT_PROVIDED。
   - 给了出生地时区：出生时间按该地历史时区换算成绝对时刻，再跟节气比。 */
function baziOf(y, m, d, shichen, opts) {
  const o = opts || {};
  const time = parseBirthTime(o.time);
  let sh = normalizeShichen(shichen);
  let ziPeriod = normalizeZiPeriod(o.ziPeriod);
  // 分清楚「没填」和「填了但认不出来」—— 后者不能假装没事按本机时区算
  const tzRaw = String(o.tz == null ? '' : o.tz).trim();
  const tzName = tzRaw ? tzLib.normalizeZone(tzRaw) : '';
  const tzBad = !!tzRaw && !tzName;

  // 有精确时间就以时间为准，时辰由它推出来，避免两个输入打架
  if (time) {
    const t = shichenOfTime(time.h, time.mi);
    sh = t.index;
    ziPeriod = t.ziPeriod;
  }

  /* 命理日能不能定下来。
     连时辰都不知道：可能生在 23:00–23:59，那样命理日要顺延一天，所以定不了。
     只知道「子时」但不知道是 23 点还是 0 点：也定不了。 */
  const dayUndecidable = sh == null || (sh === 0 && !ziPeriod);
  let ay = y, am = m, ad = d;
  if (!dayUndecidable && ziPeriod === 'LATE') {
    const nx = new Date(y, m - 1, d + 1);
    ay = nx.getFullYear(); am = nx.getMonth() + 1; ad = nx.getDate();
  }

  /* 算年柱 / 月柱用的那个时刻：用真实出生时刻，不换日。
     没有精确时间时取时辰中点；连时辰都不知道就取中午。 */
  let hh = 12, mm = 30;
  if (time) { hh = time.h; mm = time.mi; }
  else if (sh === 0) { hh = ziPeriod === 'LATE' ? 23 : 0; mm = 30; }
  else if (sh != null) { hh = (sh * 2) % 24; mm = 30; }

  /* 出生时刻可能落在哪个区间里：精确到分钟就是 1 分钟，
     只知道时辰就是那两个小时，完全不知道就是一整天。
     给了时区就用那个地方的钟表；没给就退回本机时区（老算法，标未校准）。 */
  let birthTs, lo, hi;
  let tzStatus = 'UNRESOLVED';   // UNRESOLVED | CALIBRATED | GAP | FOLD | INVALID
  let foldInstants = null;
  if (tzName) {
    tzStatus = 'CALIBRATED';
    if (time) {
      // 精确到分钟：直接换算，能识别夏令时的空档和重复
      const c = tzLib.civilToUtc(y, m - 1 + 1, d, time.h, time.mi, tzName);
      if (c.status === 'NONEXISTENT') {
        tzStatus = 'GAP';
      } else if (c.status === 'MULTIPLE') {
        tzStatus = 'FOLD';
        foldInstants = c.instants;
      } else if (c.status === 'INVALID_ZONE') {
        tzStatus = 'INVALID';
      } else {
        birthTs = c.instants[0];
      }
    }
    if (birthTs == null && tzStatus !== 'INVALID') {
      // 没有精确时间，或者落在空档里：按整段民用区间夹出绝对范围
      const h1 = sh == null ? 23 : (time ? time.h : (sh === 0 ? (ziPeriod === 'LATE' ? 23 : 0) : (sh * 2) % 24));
      const m1 = time ? time.mi : 59;
      const span = tzLib.civilSpanToUtc(y, m, d, hh, mm, h1, m1, tzName);
      if (span) { lo = span.lo; hi = span.hi + 60000; }
    }
  } else {
    const birth = new Date(y, m - 1, d, hh, mm, 0, 0);
    birthTs = birth.getTime();
    const mid = new Date(y, m - 1, d).getTime();
    if (time) { lo = birthTs; hi = lo + 60000; }
    else if (sh == null) { lo = mid; hi = mid + 86400000; }
    else if (sh === 0) { lo = ziPeriod === 'LATE' ? mid + 23 * 3600000 : mid; hi = lo + 3600000; }
    else { lo = mid + (sh * 2 - 1) * 3600000; hi = lo + 2 * 3600000; }
  }
  // 时区名写错：不能假装算出来了
  if (tzStatus === 'INVALID' || tzBad) {
    const blank = {
      year: '', month: '', day: null, hour: null, text: '— — — —',
      dayMaster: '', element: '', shichen: null, ziPeriod: null, time: time ? time.key : null,
      astrologicalDate: `${ay}-${pad2(am)}-${pad2(ad)}`,
      status: { year: 'TIMEZONE_UNRESOLVED', month: 'TIMEZONE_UNRESOLVED', day: 'TIMEZONE_UNRESOLVED', hour: 'TIMEZONE_UNRESOLVED' },
      candidates: { year: [], month: [], day: [] }, uncertain: true,
      timezone: { name: String(o.tz || ''), status: 'INVALID', offsetMinutes: null },
    };
    return blank;
  }
  if (lo == null) { lo = birthTs; hi = birthTs + 60000; }
  if (birthTs == null) birthTs = lo;

  const lichun = solarTermDate(y, 315);
  const terms = [];
  for (const yy of [y - 1, y]) {
    for (const t of JIE) {
      terms.push({ time: solarTermDate(yy, t.lon).getTime(), branch: t.branch, lon: t.lon });
    }
  }
  terms.sort((a, b) => a.time - b.time);

  // 某个时刻落在哪个年、哪个月
  function ymAt(ts) {
    const gy = ts < lichun.getTime() ? y - 1 : y;
    const yi = mod(gy - 1984, 60);
    const ys = yi % 10;
    let b = 2;   // 兜底：寅月（规格里这条兜底还留着，见 C-14）
    for (const t of terms) {
      if (t.time <= ts) b = t.branch;
      else break;
    }
    const off = mod(b - 2, 12);
    const ms = ((ys % 5) * 2 + 2 + off) % 10;
    return { year: STEMS[ys] + BRANCHES[yi % 12], month: STEMS[ms] + BRANCHES[b] };
  }

  const nominal = ymAt(birthTs);

  // 交节警戒带：出生区间前后各放宽 15 分钟，只要这段里有一个「节」，
  // 年柱 / 月柱就不敢说死 —— 交节那一刻到底在出生之前还是之后，算不准。
  const guardLo = lo - TERM_GUARD_MS;
  const guardHi = hi + TERM_GUARD_MS;
  const hits = terms.filter((t) => t.time >= guardLo && t.time <= guardHi);
  const yearUncertain = hits.some((t) => t.lon === 315);
  const monthUncertain = hits.length > 0;
  const uniq = (arr) => arr.filter((x, i) => arr.indexOf(x) === i);

  // 日柱：1900-01-31 是甲辰日（六十甲子第 40 位）
  let dayPillar = null, dayStem = null;
  if (!dayUndecidable) {
    const dp = dayPillarOf(ay, am, ad);
    dayStem = dp.stem;
    dayPillar = dp.text;
  }

  // 时柱：日干定子时的天干，再按时辰往后数
  let hourPillar = null;
  if (dayStem != null && sh != null) {
    const hs = ((dayStem % 5) * 2 + sh) % 10;
    hourPillar = STEMS[hs] + BRANCHES[sh];
  }

  /* 夏令时的空档和重复会让「钟表时间」跟真实时刻对不上号：
     - 空档（GAP）：钟表上没有这一刻，真实时刻只能是拨快前或拨快后，
       两种可能差一小时，可能跨过 23:00 换日，也可能跨过时辰边界；
     - 重复（FOLD）：同一个钟表时间对应两个时刻，也可能差一小时。
     这两种情况下日柱、时柱都可能不唯一 —— 把可能的都算出来标清楚，
     不能挑一个当答案，那就是伪精确。 */
  let dayCands = null, hourCands = null, astroCands = null;
  if (time && !dayUndecidable && (tzStatus === 'GAP' || tzStatus === 'FOLD')) {
    const insts = tzStatus === 'FOLD'
      ? (foldInstants || [])
      : (lo != null ? [lo, hi - 1] : []);
    const pillarsOf = (t) => {
      const w = tzLib.wallClockAt(tzName, t);
      if (!w) return null;
      let cy = w.y, cm = w.m, cd = w.d;
      if (w.h === 23) {
        const nx = new Date(cy, cm - 1, cd + 1);
        cy = nx.getFullYear(); cm = nx.getMonth() + 1; cd = nx.getDate();
      }
      const dp = dayPillarOf(cy, cm, cd);
      const shi = shichenOfTime(w.h, w.mi).index;
      return {
        astroDate: `${cy}-${pad2(cm)}-${pad2(cd)}`,
        day: dp.text,
        hour: STEMS[((dp.stem % 5) * 2 + shi) % 10] + BRANCHES[shi],
      };
    };
    const got = insts.map(pillarsOf).filter(Boolean);
    if (got.length > 1) {
      const d = uniq(got.map((x) => x.day));
      const h = uniq(got.map((x) => x.hour));
      const a = uniq(got.map((x) => x.astroDate));
      if (d.length > 1) dayCands = d;
      if (h.length > 1) hourCands = h;
      if (a.length > 1) astroCands = a;
    }
  }

  return {
    year: nominal.year,
    month: nominal.month,
    day: dayPillar,
    hour: hourPillar,
    text: [nominal.year, nominal.month, dayPillar || '—', hourPillar || '—'].join(' '),
    dayMaster: dayStem == null ? '' : STEMS[dayStem] + STEM_ELEMENT[dayStem],
    element: dayStem == null ? '' : STEM_ELEMENT[dayStem],
    shichen: sh == null ? null : { index: sh, ...SHICHEN[sh] },
    ziPeriod: ziPeriod || null,
    time: time ? time.key : null,
    astrologicalDate: `${ay}-${pad2(am)}-${pad2(ad)}`,
    // 时区：用没用上、是不是落在夏令时空档/重复里，都要说清楚
    timezone: {
      name: tzName || '',
      status: tzStatus,   // UNRESOLVED 未校准 / CALIBRATED / GAP / FOLD
      offsetMinutes: tzName ? tzLib.offsetMinutesAt(tzName, birthTs) : null,
    },
    status: {
      year: yearUncertain ? 'UNCERTAIN' : 'NOMINAL_SIDE',
      month: monthUncertain ? 'UNCERTAIN' : 'NOMINAL_SIDE',
      day: dayUndecidable ? 'INSUFFICIENT_PRECISION' : (dayCands ? 'UNCERTAIN' : 'NOMINAL_SIDE'),
      hour: sh == null ? 'NOT_PROVIDED'
        : (dayUndecidable ? 'INSUFFICIENT_PRECISION' : (hourCands ? 'UNCERTAIN' : 'NOMINAL_SIDE')),
    },
    candidates: {
      year: yearUncertain ? uniq([ymAt(guardLo).year, ymAt(guardHi - 1).year, nominal.year]) : [nominal.year],
      month: monthUncertain ? uniq([ymAt(guardLo).month, ymAt(guardHi - 1).month, nominal.month]) : [nominal.month],
      day: dayCands || (dayPillar ? [dayPillar] : []),
      hour: hourCands || (hourPillar ? [hourPillar] : []),
      astrologicalDate: astroCands || [`${ay}-${pad2(am)}-${pad2(ad)}`],
    },
    uncertain: yearUncertain || monthUncertain || !!dayCands || !!hourCands,
  };
}

/* 把生日 / 时辰 / 性别整理成一份完整资料。生日无效就返回 null。 */
function profileOf(opts) {
  const b = opts && opts.birthday ? parseBirthday(opts.birthday) : null;
  if (!b) return null;
  const shichen = normalizeShichen(opts.shichen);
  const time = parseBirthTime(opts.time);
  const ziPeriod = normalizeZiPeriod(opts.ziPeriod);
  const gender = opts.gender === 'f' || opts.gender === 'm' ? opts.gender : '';
  // 原值传给 baziOf，让它自己区分「没填」和「填了但不认识」
  const tzRaw = String(opts.tz == null ? '' : opts.tz).trim();
  const tzName = tzLib.normalizeZone(tzRaw);
  const lunar = solarToLunar(b.y, b.m, b.d);
  const sign = zodiacOf(b.m, b.d);
  const bazi = baziOf(b.y, b.m, b.d, shichen, { time, ziPeriod, tz: tzRaw });

  return {
    birthday: b.key,
    lunar,
    lunarText: lunarText(lunar),
    lunarShort: lunarShort(lunar),
    zodiac: lunar ? zodiacAnimal(lunar.year) : '',
    sign: sign
      ? { key: sign.key, name: sign.name, element: sign.element, symbol: SYMBOLS[sign.key] }
      : null,
    shichen: bazi.shichen,
    ziPeriod: bazi.ziPeriod,
    time: bazi.time,
    place: opts.place || '',
    tz: tzName,
    gender,
    pillars: bazi,
    // 资料够不够算完整四柱：给界面用一句话说清楚缺什么
    note: profileNote(bazi),
    // 种子只放「算得准的那几样」：生日、时辰、子时早晚、具体时间、时区。
    // 性别不放进来 —— 它只该决定感情那条看夫星还是妻星（见 GENDER_STAR），
    // 不该把宜忌、幸运色、台词、各板块的补充句也一起重抽一遍。
    // 末尾那个冒号是给没填性别的人留的位置，保留它，他们的种子才跟以前一模一样。
    seed: `${b.key}:${shichen == null ? '' : shichen}:${bazi.ziPeriod || ''}:${time ? time.key : ''}:${tzName}:`,
  };
}

/* 出生资料够不够算四柱，缺哪块就直说缺哪块，不糊弄。 */
function profileNote(pillars) {
  if (!pillars) return '';
  const st = pillars.status || {};
  const tz = pillars.timezone || {};
  const missing = [];

  // 时区这块优先说，因为它影响的不只是某一柱，是整份结果的基准
  if (tz.status === 'INVALID') {
    return '出生地时区名不认识，暂时算不了四柱 —— 在资料里重新选一次出生地';
  }
  if (tz.status === 'GAP') {
    return '这个出生时间在' + (tz.name || '当地') + '夏令时拨快的那一小时里，钟表上没有这一刻 —— 请核对出生证明上的时间'
      + (st.day === 'UNCERTAIN' || st.hour === 'UNCERTAIN' ? '；按前后两个时刻算，日柱 / 时柱可能不同，已标待定' : '');
  }
  if (tz.status === 'FOLD') {
    return '这个出生时间在' + (tz.name || '当地') + '夏令时拨回的那一小时里，同一个钟表时间对应两个时刻 —— 请核对准确时间'
      + (st.day === 'UNCERTAIN' || st.hour === 'UNCERTAIN' ? '；两种可能的日柱 / 时柱已标待定' : '');
  }

  if (st.day === 'INSUFFICIENT_PRECISION') {
    missing.push(pillars.shichen
      ? '只知道子时，分不清是 23 点还是 0 点，日柱算不准 —— 补上具体出生时间（几点几分）就能算'
      : '没填出生时间，日柱算不准（生在 23 点以后要顺延一天）—— 补上具体出生时间就能算');
  }
  if (st.year === 'UNCERTAIN' || st.month === 'UNCERTAIN') {
    const cands = (pillars.candidates && pillars.candidates.month) || [];
    missing.push('出生时刻离交节太近，年柱 / 月柱定不下来'
      + (cands.length > 1 ? `（可能是 ${cands.join(' 或 ')} 月）` : ''));
  }
  if (tz.status === 'UNRESOLVED') {
    missing.push('还没选出生地，四柱是按本机时区算的，只算未校准结果 —— 补上出生地会更准');
  }
  return missing.join('；');
}

/* 日主可不可靠 —— 也就是「今天的十神能不能当真」。
   四柱里的 dayMaster 只有 baziOf 一处赋值：算得出来就是「天干字 + 五行字」，
   比如「甲木」；算不出来就是空串。所以合法值只有 10 个，拿 STEMS 和
   STEM_ELEMENT 现场拼出来比，不另抄一份名单 —— 抄一份迟早跟那边对不上。

   字段缺失、类型不对、值不认识，一律算不可靠。只看「非空」是不够的：
   '未知'、{}、'甲'、'木' 这些都不是系统认的日主。 */
const DAY_MASTER_SET = new Set(Array.from(STEMS, (s, i) => s + STEM_ELEMENT[i]));
function reliableGodOf(profile) {
  const pillars = profile && profile.pillars;
  if (!pillars) return false;
  const dm = pillars.dayMaster;
  return typeof dm === 'string' && DAY_MASTER_SET.has(dm);
}

/* ============================================================
   每日运势
   ============================================================ */

/* 基础词库的合集。
   MBTI / 生肖那几条要避开这些词：不然「今天抽到的类型词」跟「明天抽到的流日词」
   可能是同一句，相邻两天就撞了。避开以后，两套词永远不相交。 */
const BASE_WORDS = (() => {
  const s = new Set([...GOOD, ...BAD]);
  for (const p of Object.values(TG_POOLS)) {
    p.good.forEach((x) => s.add(x));
    p.bad.forEach((x) => s.add(x));
  }
  /* 历史排除词：这些词 Q4 之前就在基础池里，改写后从基础池消失。
     不显式保留的话，它们会回流进私人词库，撑大池子、改变抽取坐标，
     让没改过设置的老用户看到不一样的宜忌。列在这里就永久挡住。 */
  ['早点睡', '把待办排个序', '慢慢吃完一顿饭', '憋着不说',
   '答应得太快', '把想法说出来', '话说太满', '把该收的收好'].forEach((x) => s.add(x));
  return s;
})();

/* 这个人的「私人词库」：MBTI 四个字母各贡献两条宜、两条忌，生肖再补两条。
   跟基础词库重复的丢掉，宜忌之间重复的也丢掉。
   池子里不到四条就不用 —— 太少的话相邻两天必然会撞（见 fortuneOf 里的门槛）。 */
function personalPools(mbti, zodiac) {
  const good = [];
  const bad = [];
  const add = (arr, x) => {
    if (!BASE_WORDS.has(x) && !arr.includes(x)) arr.push(x);
  };
  for (const ch of String(mbti || '')) {
    const d = MBTI_DIMS[ch];
    if (!d) continue;
    d.good.forEach((x) => add(good, x));
    d.bad.forEach((x) => add(bad, x));
  }
  const z = zodiac ? ZODIAC_TIPS[zodiac] : null;
  if (z) {
    z.good.forEach((x) => add(good, x));
    z.bad.forEach((x) => add(bad, x));
  }
  const goodSet = new Set(good);
  return { good, bad: bad.filter((x) => !goodSet.has(x)) };
}

/* 算出某一天的运势。
   fortuneOf()                  → 今天的普通版
   fortuneOf(date)              → 指定日期的普通版
   fortuneOf(date, { birthday })→ 按生日对应的星座算
   opts 里还可以带 shichen / gender，让同星座不同人的结果也不一样。
   星座、性格、八字、性别是合起来看的：星级只看星座五行跟今日日干合不合
   （见 personalStarOf），性格吃不吃今天这套节奏只决定文案和依据卡怎么说。
   没填的那几样就不参与，不凭空加分。
   同一个日期 + 同一份资料，结果永远一样。 */
function fortuneOf(day, opts) {
  const d = day === undefined ? new Date() : (day instanceof Date ? day : new Date(day));
  const key = dateKey(d);
  const birthday = opts && opts.birthday ? parseBirthday(opts.birthday) : null;
  const sign = birthday ? zodiacOf(birthday.m, birthday.d) : null;
  const shichen = birthday ? normalizeShichen(opts.shichen) : null;
  const time = birthday ? parseBirthTime(opts.time) : null;
  const ziPeriod = birthday ? normalizeZiPeriod(opts.ziPeriod) : null;
  const gender = birthday && (opts.gender === 'f' || opts.gender === 'm') ? opts.gender : '';
  const place = birthday ? String(opts.place == null ? '' : opts.place) : '';
  const tz = birthday ? String(opts.tz == null ? '' : opts.tz) : '';
  const mbti = normalizeMbti(opts && opts.mbti);
  const profile = birthday
    ? profileOf({ birthday: birthday.key, shichen, time, ziPeriod, place, tz, gender })
    : null;
  // 生肖跟着农历年走，只有填了生日才算得出来
  const zodiac = profile ? profile.zodiac : '';

  /* ---------- 流日：这一天的干支 + 十神 ----------
     有生日就用你的日主五行来判；没资料就按日支的五行判，标「按日支」。
     这两种都不碰绝对时刻，所以同一天永远同一份。 */
  const y = d.getFullYear(), mo = d.getMonth() + 1, dd = d.getDate();
  const dp = dayPillarOf(y, mo, dd);
  const natalElement = profile && profile.pillars ? profile.pillars.element : '';
  const myElement = natalElement || BRANCH_ELEMENT[dp.branch];
  const god = tenGod(myElement, dp.stem) || '比劫';
  const moon = moonPhaseOf(y, mo, dd);

  /* ---------- 把你这个人合进来 ----------
     星座 → 五行，跟今天日干的五行比一比；
     性格 → 看今天这个十神的节奏合不合你的性子。
     两样都没有（通用版）就都是空的，星级还是老算法。 */
  const signElement = sign ? SIGN_ELEMENT[sign.element] || '' : '';
  const dayElement = STEM_ELEMENT[dp.stem];
  const relation = relationOf(signElement, dayElement);
  const match = mbtiMatchOf(mbti, god);
  /* 同源组（星座五行 = 日主五行）在官杀日，星座关系必然判成「克我 −1」，
     而十神那项已经按官杀扣过一星了 —— 同一件事不该扣两遍。
     这里把星座项按 0 计，其余情况照常。 */
  const sameSource = !!signElement && !!natalElement && signElement === natalElement;
  const relationDedup = sameSource && god === '官杀';
  const relationStar = relationDedup ? 0 : (relation ? (RELATION_STAR[relation] || 0) : 0);
  const personalStar = relationDedup ? 0 : personalStarOf(relation, match);

  // 种子带上资料：不同人同一天拿到的不是同一份
  const seed = 'pak-fortune:' + key + (sign ? ':' + sign.key : '')
    + (mbti ? ':' + mbti : '')
    + (profile ? ':' + profile.seed : '');
  const rand = rng(hash(seed));

  /* 日主定不下来时不拿十神算星级：十神是按日支推的，
     拿一个推出来的东西加减星，等于替用户编了一个日主。
     没填生日是这种情况；填了生日但四柱算不出日主（没填时间、子时没说早晚、
     时区名不认识）也是。十神照算 —— 宜忌词库、正文都还要用，只是不进星级。 */
  const reliableGod = reliableGodOf(profile);
  const starGod = reliableGod ? god : '';
  const starParts = starPartsOf(starGod, moon, personalStar);
  const stars = starParts.stars;
  const level = levelOf(stars, moon.waxing);

  /* 宜忌：有资料就按当日十神从对应词库里挑两条，没资料退回通用词库。
     同一天同一个词只会出现一次；相邻两天一定不同 —— 见 pairAt() 的步长说明。

     填了 MBTI / 生肖的人，另外有一份「私人词库」：今天可能从私人词库里挑。
     私人词库里的词跟上面那些基础词库一个都不重（见 BASE_WORDS），
     所以「今天从私人池挑、明天从流日池挑」也不会撞词。 */
  const dayNo = Math.floor(Date.UTC(y, mo - 1, dd) / 86400000);
  const monthNo = y * 12 + (mo - 1);
  const useTenGod = reliableGod;
  const baseGood = useTenGod ? TG_POOLS[god].good : GOOD;
  const baseBad = useTenGod ? TG_POOLS[god].bad : BAD;

  const mine = personalPools(mbti, zodiac);
  // 池子太小就不轮着用：少于 4 条时相邻两天必然会撞（见 pairAt 的步长说明）
  const personal = mine.good.length >= 4 && mine.bad.length >= 4;
  // 隔几天用一次私人词库，不天天用，不然流日那套就白算了
  const personalDay = personal && rng(hash('pak-pool:' + key + ':' + seed))() < 0.4;

  const basePairG = pairAt(baseGood, dayNo, monthNo, 0);
  const basePairB = pairAt(baseBad, dayNo, monthNo, 3);
  // 私人日不是两条都换掉，而是「一条私人的 + 一条流日的」：
  // 私人词库小的（只填了生肖就 4 条）两条都换的话，来来回回就那么几组，太单调。
  // 混着来既能看出跟「你」有关，又天天有变化。
  const good = personalDay ? mixPair(mine.good, basePairG, dayNo, monthNo) : basePairG;
  const bad = personalDay ? mixPair(mine.bad, basePairB, dayNo, monthNo + 5) : basePairB;

  /* 幸运色 / 数字 / 台词沿用原来的抽法，但换了一条独立的随机流 ——
     等级和宜忌不再从这条流里取数，接着用原来的会让结果整体错位。 */
  const luckRand = rng(hash('pak-luck:' + seed));

  const colorPool = sign ? sign.colors : COLORS;
  const color = colorPool[Math.floor(luckRand() * colorPool.length)];
  const numberPool = sign ? sign.numbers : [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const number = numberPool[Math.floor(luckRand() * numberPool.length)];

  /* 台词：不再各说各的，而是从「合起来看」的结论里出一句。
     星座那边给的是星座本身的味道，生肖补一句，性格只在合拍 / 不合拍时提一句。
     三样都没填就只有通用台词，跟以前一样。 */
  const myLines = [];
  if (sign) myLines.push(...sign.lines);
  if (zodiac && ZODIAC_TIPS[zodiac]) myLines.push(ZODIAC_TIPS[zodiac].line);
  if (match && match.tone === 'good') {
    myLines.push('今天这个节奏正合你的性子，想做的事可以往前推一推。');
  } else if (match && match.tone === 'bad') {
    myLines.push('今天这个节奏跟你的性子不太一样，别勉强自己硬来。');
  }
  const linePool = myLines.length && luckRand() < 0.7 ? myLines : LINES;
  const line = linePool[Math.floor(luckRand() * linePool.length)];

  return {
    date: key,
    label: `${d.getMonth() + 1} 月 ${d.getDate()} 日 星期${WEEK[d.getDay()]}`,
    level,
    stars,
    good,
    bad,
    color,
    number,
    line,
    mbti: mbti || '',
    dayPillar: { text: dp.text, stem: STEMS[dp.stem], branch: BRANCHES[dp.branch], index: dp.index },
    tenGod: god,
    tenGodBasis: natalElement ? 'natal' : 'dayBranch',
    // 今天这份运势是怎么合出来的，页面上「今日依据」那张卡用
    basis: {
      sign: sign ? { name: sign.name, element: sign.element, wuxing: signElement } : null,
      relation,
      relationText: relation
        ? RELATION_CLAUSE[relation].replace('{s}', sign.name)
        : '',
      // 页面要把「生我 / 我生」翻成人话，再对上加减几颗星
      relationStar,
      // 同源组官杀日：星座这项按 0 算，页面要说清楚为什么
      relationDedup,
      god,
      godGloss: GOD_GLOSS[god] || '',
      dayStem: STEMS[dp.stem],
      dayElement,
      dayBranch: BRANCHES[dp.branch],
      dayBranchElement: BRANCH_ELEMENT[dp.branch],
      mbti: mbti || '',
      mbtiMatch: match,
      zodiac: zodiac || '',
      gender: gender || '',
      genderStar: gender ? GENDER_STAR[gender] : '',
      // 夫星 / 妻星是不是推出来的 —— 日主定不下来时感情那条不点名
      reliableGod,
      // 今天的宜忌是不是掺了「你自己的词」—— 页面要说清楚，不能只写「只调措辞」
      personalPool: personalDay,
      // 这个人带来的加减，页面可以说清楚「为什么今天多一颗星」
      starBonus: personalStar,
    },
    // 星级拆开的每一项，页面上「星级怎么来的」照着列
    starParts,
    moon,
    sign: sign
      ? { key: sign.key, name: sign.name, element: sign.element, symbol: SYMBOLS[sign.key] }
      : null,
    profile: profile
      ? {
          birthday: profile.birthday,
          lunar: profile.lunar,
          lunarText: profile.lunarText,
          lunarShort: profile.lunarShort,
          zodiac: profile.zodiac,
          sign: profile.sign,
          shichen: profile.shichen,
          ziPeriod: profile.ziPeriod,
          time: profile.time,
          gender: profile.gender,
          pillars: profile.pillars,
          note: profile.note,
        }
      : null,
  };
}

/* 每日运势解读：六个固定板块 + 一张月相卡，一句话一句，口语化。
   有生日就按资料算，没有就出一份通用版。

   几样资料是「合起来」用的，不是各说各的：
     · 整体：今日十神的节奏 + 星座五行跟今天合不合 + 性格吃不吃这一套，拧成一句；
     · 感情：女命看官杀、男命看财星，再叠上星座和性格里跟感情有关的那两个字母；
     · 事业：看今日十神适合干什么，再叠上 S/N 和 J/P；
     · 财运：看今日十神跟钱的关系，再叠上 J/P。
   缺哪样就少用哪样，不会因为没填就编一个。 */
function readingOf(day, opts) {
  const d = day === undefined ? new Date() : (day instanceof Date ? day : new Date(day));
  const f = fortuneOf(d, opts);
  const profile = f.profile ? profileOf(opts) : null;
  const mbti = normalizeMbti(opts && opts.mbti);
  const rand = rng(hash('pak-reading:' + f.date + (mbti ? ':' + mbti : '') + (profile ? ':' + profile.seed : '')));

  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const b = f.basis || {};
  const god = f.tenGod;
  const flavor = GOD_FLAVOR[god] || GOD_FLAVOR['比劫'];
  const element = profile && profile.pillars ? profile.pillars.element : '';

  /* 整体：先把「今天是个什么日子」说出来，再把「你这个人」接上去。
     星座有、性格有、八字有，句子里就都有；缺哪块就不提哪块。

     前三句是「合起来算」的结论，同一天同一个人是固定的 ——
     光靠它们，一年下来只会出现五种说法，读久了像复读机。
     所以后面再接一句当天抽的、跟具体日子走的话，把变化补回来。
     这句是随机的，不参与判断，只是让文字别太干。 */
  const overallParts = [];
  overallParts.push(flavor.day + '。');
  if (b.relationText) overallParts.push(b.relationText + '。');
  if (b.mbtiMatch) overallParts.push('你这个类型' + b.mbtiMatch.text + '，' + (b.mbtiMatch.tone === 'bad'
    ? '别硬按平时的节奏来。'
    : '可以照自己的习惯来。'));
  else if (element && rand() < 0.3) overallParts.push(ELEMENT_TIPS[element]);
  // 收尾那句：按星级挑档，4～5 星说「往上走」，3 星说「稳一点」，别前后打架。
  // 有资料时一半的日子才补，没资料时天天补。
  const tail = f.stars >= 4 ? READ.overallUp : READ.overallSteady;
  if (!b.relationText && !b.mbtiMatch) overallParts.push(pick(tail));
  else if (rand() < 0.5) overallParts.push(pick(tail));

  /* 性格里跟这一块最贴近的那一个字母，用来补一句。
     感情看 E/I 和 T/F，事业看 S/N 和 J/P，财运看 J/P。 */
  const clauseOf = (letters, chance, table) => {
    const t = table || MBTI_CLAUSE;
    const ok = mbti.split('').filter((c) => letters.includes(c) && t[c]);
    if (!ok.length || rand() >= chance) return '';
    return t[ok[Math.floor(rand() * ok.length)]];
  };
  // 拼句子：主句（十神给的）+ 资料补的那句
  const join = (main, extra) => (extra ? main + '。' + extra + '。' : main + '。');

  /* 感情：八字看夫星 / 妻星，星座和性格各补一句。
     女命官杀是夫星，男命财星是妻星 —— 今天正好走到这颗星，就点一句。
     日主定不下来时这颗星也是推出来的，不点名，退回按十神的通用句。 */
  const loveMain = b.reliableGod && b.genderStar && god === b.genderStar
    ? (b.gender === 'f'
        ? '今天走到你的夫星上，感情上的事会比平时更被看见'
        : '今天走到你的妻星上，感情上的事会比平时更被看见')
    : flavor.love;
  // 感情这块的补充：星座五行给一句，没有就用性格里那两个字母
  const signLove = b.sign ? (ELEMENT_LOVE[b.sign.wuxing] || '') : '';
  const loveExtra = rand() < 0.5 ? (signLove || clauseOf('EITF', 1, MBTI_LOVE)) : clauseOf('EITF', 1, MBTI_LOVE);
  const love = join(loveMain, loveExtra) + (rand() < 0.3 ? pick(READ.love) : '');

  /* 事业：今天适合干什么 + 性格里 S/N、J/P 的那句 */
  const career = join(flavor.career, clauseOf('SNJP', 0.5)) + (rand() < 0.3 ? pick(READ.career) : '');

  /* 财运：今天跟钱的关系 + J/P 那句 */
  const money = join(flavor.money, clauseOf('JP', 0.45)) + (rand() < 0.3 ? pick(READ.money) : '');

  /* 今日依据：把今天这份运势拆开摆出来，让人看得见每一步怎么来的。
     分三组：今天这天是什么、你这边带来了什么、星级怎么加出来的。
     十神、日主、生我克我这些都是八字行话，后面必须跟一句人话 ——
     只摆术语等于让人猜，那就成了「看着奇怪」。 */
  const basisItems = [];
  const push = (group, k, v) => basisItems.push({ group, k, v });
  const starWord = (d) => (d > 0 ? '加 ' + d + ' 星' : d < 0 ? '减 ' + (-d) + ' 星' : '不加减');
  const dimName = (c) => (MBTI_DIMS[c] ? MBTI_DIMS[c].name : c);
  const mm = b.mbtiMatch;
  const dayEl = b.dayElement || '';

  /* ---- 今天这天 ----
     只报当天本身的事实（干支、月相）。
     十神是拿「你」的日主比出来的推断，不摆在这一组里；
     但日主定没定下来是事实，要照实说 —— 填了生日没填出生时间，
     跟压根没填生日，缺的是两回事，不能一律写成「没填生日」。 */
  if (f.dayPillar) {
    // 这一行只报干支事实，不再解释「判成哪个十神」：
    // 十神是拿日主比出来的推断，摆在这里容易被当成当天本身的样子。
    let how = '';
    if (f.tenGodBasis === 'natal' && profile && profile.pillars && profile.pillars.dayMaster) {
      how = ' · 日干' + b.dayStem + '（' + dayEl + '）对日主' + profile.pillars.dayMaster;
    } else if (profile) {
      // 日主定不下来有几种原因，别一律写成「缺出生时间」——
      // 缺时辰和时区填错了，缺的东西根本不是一回事。
      const why = (profile.pillars && profile.pillars.timezone && profile.pillars.timezone.status === 'INVALID')
        ? '出生地时区名不认识'
        : '缺出生时间';
      how = ' · 日主还没定下来（' + why + '）';
    }
    push('今天这天', '今日干支', f.dayPillar.text + how);
  }
  const moonPart = f.starParts ? f.starParts.moon : 0;
  push('今天这天', '月相',
    f.moon.phase + ' · 照亮约 ' + f.moon.illumination + '% · '
    + (moonPart > 0 ? '满月前后，加 1 星' : moonPart < 0 ? '新月前后，减 1 星' : '离满月、新月都还远，不加减'));

  /* ---- 你这边 ---- */
  if (profile && profile.pillars && profile.pillars.dayMaster) {
    push('你这边', '日主', profile.pillars.dayMaster + ' · 你的本命五行，今天的十神都是拿它比出来的');
  }
  if (b.sign) {
    const mine = b.sign.wuxing;
    const rel = b.relation;
    let flow = '';
    if (rel === '同') flow = '跟今天同是' + mine;
    else if (rel === '生我') flow = dayEl + '生' + mine;
    else if (rel === '我生') flow = mine + '生' + dayEl;
    else if (rel === '我克') flow = mine + '克' + dayEl;
    else if (rel === '克我') flow = dayEl + '克' + mine;
    const relText = rel
      ? ' · 今天的日干属' + dayEl + '，' + flow + '（' + RELATION_PLAIN[rel] + '），'
        + (b.relationDedup
          // 同源组官杀日：十神那项已经扣过，这里不再扣第二遍
          ? '跟十神那条是同一件事，不重复扣，不加减'
          : starWord(b.relationStar || 0))
      : '';
    push('你这边', '星座五行', b.sign.name + ' · ' + b.sign.element + '，五行属' + mine + relText);
  }
  if (b.zodiac) {
    const poolFrom = mbti ? '性格和生肖词库' : '生肖词库';
    push('你这边', '生肖', b.zodiac + ' · 影响宜忌用词：'
      + (b.personalPool
        ? '今天宜忌各有一条是从你的' + poolFrom + '里挑的'
        : '今天按流日十神挑'));
  }
  if (mm) {
    // 四个字母全中 / 全不中时不写「四个维度里 4 个（四个都）」这种绕口的话
    let how;
    if (mm.count === 4) how = '四个维度全吃今天的节奏';
    else if (mm.count === 0) how = '四个维度都不太吃今天的节奏（' + mm.misses.map(dimName).join('、') + '）';
    else {
      how = '四个维度里 ' + mm.count + ' 个吃今天的节奏（' + mm.hits.map(dimName).join('、') + '）'
        + (mm.misses.length ? '，' + mm.misses.map(dimName).join('、') + '不太吃' : '');
    }
    push('你这边', '性格类型', mbti + ' ' + MBTI_NAMES[mbti]
      + ' · ' + how + ' · ' + mm.text + '，只影响文案，不加减星');
  }
  if (b.gender) {
    const isF = b.gender === 'f';
    const starName = isF ? '官杀（夫星）' : '财星（妻星）';
    push('你这边', '性别', (isF ? '女' : '男') + ' · 感情那条看' + starName
      + '；今天是' + god + (b.genderStar === god ? '，正好走到，感情那条会点出来' : '，没走到'));
  }

  /* ---- 星级怎么来的 ----
     上面每一条已经说了自己加不加星，这里只把算式合起来摆一遍，
     让人一眼能对着数字验算，不用自己心算。 */
  const sp = f.starParts;
  if (sp) {
    const signed = (n) => (n > 0 ? '+' + n : n < 0 ? '-' + (-n) : '±0');
    // 星座那项直接取实际参与计算的值（同源官杀日已经按 0 算过），
    // 算式和最终星级才对得上；性格不进算式，它不参与加减。
    // 通用版没有日主，十神不进星级，算式里也就不摆这一项。
    const eq = ['基础 ' + sp.base, '月相 ' + signed(sp.moon)]
      .concat(profile ? ['十神 ' + signed(sp.god)] : [])
      .concat(b.sign && b.relation ? ['星座 ' + signed(sp.personal)] : [])
      .join(' · ');
    push('星级', '算法', eq + ' = ' + sp.raw
      + (sp.clamped ? '，超出 3～5，按' + (sp.raw > 5 ? '上限 5' : '下限 3') + ' 算' : ''));
    push('星级', '结果', f.stars + ' 星「' + f.level + '」');
  }
  const bonus = b.starBonus || 0;

  return {
    date: f.date,
    label: f.label,
    header: '【娱乐运势，仅供消遣】',
    level: f.level,
    stars: f.stars,
    overall: overallParts.join(''),
    love,
    career,
    money,
    color: f.color,
    number: f.number,
    good: f.good,
    bad: f.bad,
    line: f.line,
    sign: f.sign,
    mbti: mbti || '',
    mbtiName: mbti ? MBTI_NAMES[mbti] : '',
    // 今日依据：页面上那张小卡照着这个列
    basis: basisItems,
    starBonus: bonus,
    // 星级拆开的每一项（基础 / 月相 / 十神 / 个人加减 / 是否被夹到边界）
    starParts: f.starParts,
    profile,
    dayPillar: f.dayPillar,
    tenGod: f.tenGod,
    tenGodBasis: f.tenGodBasis,
    // 日主定没定下来 —— 页面据此决定要不要说明「有些判断是按干支估的」
    reliableGod: b.reliableGod,
    moon: f.moon,
  };
}

/* 聊天里问「今日运势」时，回一段能直接显示的文字 */
function fortuneText(f) {
  const x = f || fortuneOf();
  // 聊天框里是纯文字，塞不了 SVG，就用「4/5 星」这种说法，不用星星字符
  const stars = `${x.stars}/5 星`;
  const head = x.sign
    ? `${x.sign.name} 今日运势：${x.level}（${stars}）`
    : `今日运势：${x.level}（${stars}）`;
  return [
    head,
    `宜：${x.good.join('、')}`,
    `忌：${x.bad.join('、')}`,
    `幸运色：${x.color.name}　幸运数字：${x.number}`,
    x.line,
  ].join('\n');
}

/* 聊天里问生肖 / 八字 / 农历时用 */
/* 四柱的文字形式。哪一柱待定就把候选都摆出来（「癸丑/甲寅」），
   不能只显示挑中的那个 —— 那等于把不确定装成确定。 */
function pillarsText(pillars) {
  if (!pillars) return '';
  const st = pillars.status || {};
  const cands = pillars.candidates || {};
  const cell = (k, v) => {
    const list = cands[k] || [];
    return st[k] === 'UNCERTAIN' && list.length > 1 ? list.join('/') : (v || '—');
  };
  return [
    cell('year', pillars.year),
    cell('month', pillars.month),
    cell('day', pillars.day),
    cell('hour', pillars.hour),
  ].join(' ');
}

function profileText(p) {
  if (!p) return '';
  const lines = [];
  if (p.lunarText) lines.push(`农历：${p.lunarText}`);
  if (p.zodiac) lines.push(`生肖：${p.zodiac}`);
  if (p.sign) lines.push(`星座：${p.sign.name}`);
  if (p.pillars) {
    lines.push(`四柱：${pillarsText(p.pillars)}`);
    if (p.pillars.dayMaster) lines.push(`日主：${p.pillars.dayMaster}`);
  }
  if (p.shichen) {
    const early = p.ziPeriod === 'EARLY' ? '早子时 ' : p.ziPeriod === 'LATE' ? '晚子时 ' : '';
    lines.push(`时辰：${early}${p.shichen.name}（${p.shichen.range}）`);
  }
  if (p.note) lines.push(`提示：${p.note}`);
  return lines.join('\n');
}

module.exports = {
  fortuneOf, readingOf, fortuneText, profileText, pillarsText,
  dateKey, parseBirthday, zodiacOf, profileOf, reliableGodOf, DAY_MASTER_SET,
  solarToLunar, lunarText, lunarShort, zodiacAnimal,
  baziOf, solarTermDate, profileNote,
  normalizeShichen, normalizeZiPeriod, parseBirthTime, shichenOfTime,
  TERM_GUARD_MS,
  LEVELS, GOOD, BAD, COLORS, LINES, SIGNS, SYMBOLS,
  MBTI_DIMS, MBTI_NAMES, MBTI_CLAUSE, MBTI_LOVE, MBTI_LIKES, normalizeMbti, ZODIAC_TIPS, personalPools,
  SIGN_ELEMENT, GOD_FLAVOR, GOD_GLOSS, GENDER_STAR, RELATION_PLAIN, RELATION_STAR,
  relationOf, mbtiMatchOf, personalStarOf,
  READ, SHICHEN, STEMS, BRANCHES,
  dayPillarOf, tenGod, moonPhaseOf, moonLongitude,
  starsOf, starPartsOf, levelOf, pairAt, TG_POOLS, MOON_PHASES, STEM_ELEMENT, BRANCH_ELEMENT,
};
