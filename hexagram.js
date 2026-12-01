/* ============================================================
   梅花易数 · 时间起卦
   ------------------------------------------------------------
   按「此刻」的年支、农历月、农历日、时辰起一卦，再给出动爻和变卦。

   这是一个传统的起卦游戏，不是预测：
   卦象只给白话的读法，不给吉凶、不打分、不排等级。
   倾向只分「顺 / 平 / 缓」三档，说的是这一卦的样子，
   不是对未来的预测，也不构成任何建议。
   全程本机算，问题只在这个窗口里，关掉就没了。
   ============================================================ */

const fortune = require('./fortune');

const mod = (a, n) => ((a % n) + n) % n;

/* 八卦。index 1..8 是起卦公式里的序号（1 乾 … 8 坤）。
   bits 是三爻的二进制，最下面那一爻是最低位：乾=111=7，坤=000=0。 */
const BAGUA = [
  null,
  { index: 1, name: '乾', symbol: '☰', nature: '天', bits: 7 },
  { index: 2, name: '兑', symbol: '☱', nature: '泽', bits: 6 },
  { index: 3, name: '离', symbol: '☲', nature: '火', bits: 5 },
  { index: 4, name: '震', symbol: '☳', nature: '雷', bits: 4 },
  { index: 5, name: '巽', symbol: '☴', nature: '风', bits: 3 },
  { index: 6, name: '坎', symbol: '☵', nature: '水', bits: 2 },
  { index: 7, name: '艮', symbol: '☶', nature: '山', bits: 1 },
  { index: 8, name: '坤', symbol: '☷', nature: '地', bits: 0 },
];

/* bits → 八卦序号 */
function baguaOfBits(bits) {
  return BAGUA.find((b) => b && b.bits === bits) || null;
}

/* 六十四卦：[上卦名][下卦名] → [卦名, 卦序]。
   卦名不带卦象前缀，显示时再拼「泽火革」这种全名。 */
const HEX = {
  乾: { 乾: ['乾', 1], 兑: ['履', 10], 离: ['同人', 13], 震: ['无妄', 25], 巽: ['姤', 44], 坎: ['讼', 6], 艮: ['遁', 33], 坤: ['否', 12] },
  兑: { 乾: ['夬', 43], 兑: ['兑', 58], 离: ['革', 49], 震: ['随', 17], 巽: ['大过', 28], 坎: ['困', 47], 艮: ['咸', 31], 坤: ['萃', 45] },
  离: { 乾: ['大有', 14], 兑: ['睽', 38], 离: ['离', 30], 震: ['噬嗑', 21], 巽: ['鼎', 50], 坎: ['未济', 64], 艮: ['旅', 56], 坤: ['晋', 35] },
  震: { 乾: ['大壮', 34], 兑: ['归妹', 54], 离: ['丰', 55], 震: ['震', 51], 巽: ['恒', 32], 坎: ['解', 40], 艮: ['小过', 62], 坤: ['豫', 16] },
  巽: { 乾: ['小畜', 9], 兑: ['中孚', 61], 离: ['家人', 37], 震: ['益', 42], 巽: ['巽', 57], 坎: ['涣', 59], 艮: ['渐', 53], 坤: ['观', 20] },
  坎: { 乾: ['需', 5], 兑: ['节', 60], 离: ['既济', 63], 震: ['屯', 3], 巽: ['井', 48], 坎: ['坎', 29], 艮: ['蹇', 39], 坤: ['比', 8] },
  艮: { 乾: ['大畜', 26], 兑: ['损', 41], 离: ['贲', 22], 震: ['颐', 27], 巽: ['蛊', 18], 坎: ['蒙', 4], 艮: ['艮', 52], 坤: ['剥', 23] },
  坤: { 乾: ['泰', 11], 兑: ['临', 19], 离: ['明夷', 36], 震: ['复', 24], 巽: ['升', 46], 坎: ['师', 7], 艮: ['谦', 15], 坤: ['坤', 2] },
};

/* 卦的全名：八纯卦用「乾为天」，其余用「上卦象 + 下卦象 + 卦名」（泽火革）。 */
function fullName(upper, lower, name) {
  if (upper.name === lower.name) return upper.name + '为' + upper.nature;
  return upper.nature + lower.nature + name;
}

function hexagramOf(upper, lower) {
  const h = HEX[upper.name][lower.name];
  return { name: h[0], number: h[1], fullName: fullName(upper, lower, h[0]) };
}

/* 爻：从下往上，1 = 阳爻，0 = 阴爻。 */
function linesOf(upper, lower) {
  const out = [];
  for (let i = 0; i < 3; i++) out.push((lower.bits >> i) & 1);
  for (let i = 0; i < 3; i++) out.push((upper.bits >> i) & 1);
  return out;
}

/* 动爻的名字：初九 / 六二 / 上六 这种。 */
const YAO_POS = ['初', '二', '三', '四', '五', '上'];
function movingLabel(line, isYang) {
  const n = isYang ? '九' : '六';
  const p = YAO_POS[line - 1];
  // 初爻和上爻把位置字放前面，中间四爻放后面
  return line === 1 || line === 6 ? p + n : n + p;
}

/* ============================================================
   卦意 · 白话读法
   ------------------------------------------------------------
   每一卦四样东西：
     image —— 这一卦长什么样，上下两个象怎么互动
     fit   —— 「此刻适合：……」一句
     note  —— 补一句，把话说得软一点
     tone  —— 只分「顺 / 平 / 缓」三档，说这一卦整体的样子
   不打分、不排等级、不写「几颗星」，也不用吉凶断语。
   key 是卦序，跟 HEX 表里的序号对得上。
   ============================================================ */
const READINGS = {
  1: { tone: '顺', image: '上下都是天，纯阳，一股劲往上走。', fit: '把想做的事定下来，然后真的动手。', note: '开头别铺太大，先做出个样子。' },
  2: { tone: '平', image: '上下都是地，宽厚，能接住东西。', fit: '把手里的事往下接，别急着出头。', note: '跟着走一段，也是一种本事。' },
  3: { tone: '缓', image: '上卦是水，下卦是雷。雷在水底下，还没响出来。', fit: '事情刚起头，先把底子铺好。', note: '这时候慢一点，比抢快稳。' },
  4: { tone: '平', image: '上卦是山，下卦是水。山脚下起雾，看不清路。', fit: '不懂就问，把心里的疑问说出来。', note: '看不清的时候，别硬猜。' },
  5: { tone: '平', image: '上卦是水，下卦是天。云在天上，雨还没落。', fit: '该等的就等，别把时间当浪费。', note: '等的时候，把要用的东西备齐。' },
  6: { tone: '缓', image: '上卦是天，下卦是水。天往上走，水往下流，两不相让。', fit: '有话好好说，别把事闹到台面上。', note: '争赢了，关系可能就输了。' },
  7: { tone: '平', image: '上卦是地，下卦是水。水藏在地底下，靠的是有章法。', fit: '把要做的事排个先后，按顺序来。', note: '人多的时候，规矩比热情管用。' },
  8: { tone: '顺', image: '上卦是水，下卦是地。水贴着地走，谁也不离谁。', fit: '找靠得住的人，把话说透。', note: '一个人扛不住的时候，就开口。' },
  9: { tone: '平', image: '上卦是风，下卦是天。风在天上聚着云，还没成雨。', fit: '攒一点是一点，别嫌少。', note: '小步走，也是在往前走。' },
  10: { tone: '缓', image: '上卦是天，下卦是泽。踩着水边的薄冰，得看清了再落脚。', fit: '做事前先掂量一下分寸。', note: '规矩不是束缚，是让你不踩空。' },
  11: { tone: '顺', image: '上卦是地，下卦是天。天往下走，地往上迎，两头通了。', fit: '该谈的谈，该推的推，这时候顺。', note: '顺的时候，别顺手把话说满。' },
  12: { tone: '缓', image: '上卦是天，下卦是地。天往上走，地往下沉，两头不通。', fit: '先把自己的事理顺，别急着对外开口。', note: '不通的时候，少解释，多做点。' },
  13: { tone: '顺', image: '上卦是天，下卦是火。火往天上烧，光能照见别人。', fit: '找同路的人，把想法摊开讲。', note: '合得来的一起走，合不来的不用勉强。' },
  14: { tone: '顺', image: '上卦是火，下卦是天。火在天上，照得很远。', fit: '手里有的，大方一点用出去。', note: '有了别端着，端久了就凉了。' },
  15: { tone: '顺', image: '上卦是地，下卦是山。高山藏在地下，不显山露水。', fit: '把姿态放低，事反而好办。', note: '不争这一时，路会宽一点。' },
  16: { tone: '顺', image: '上卦是雷，下卦是地。雷声从地里起来，一响就顺。', fit: '该高兴就高兴，把气氛带起来。', note: '乐的时候，也留一分清醒。' },
  17: { tone: '平', image: '上卦是泽，下卦是雷。雷在泽底下，跟着动。', fit: '看清形势，跟着对的方向走。', note: '跟对人，比使蛮劲重要。' },
  18: { tone: '缓', image: '上卦是山，下卦是风。风被山挡着吹不出去，久了会闷坏。', fit: '把拖了很久的旧事翻出来收拾一下。', note: '烂在那儿的东西，得先清掉。' },
  19: { tone: '顺', image: '上卦是地，下卦是泽。地在上头罩着泽，是有人照应的样子。', fit: '走近一点，该看的去看，该问的去问。', note: '事情在往上走，别站着不动。' },
  20: { tone: '平', image: '上卦是风，下卦是地。风从地上吹过，什么都看得见。', fit: '先看，再动。把情况摸清楚。', note: '看得清，比走得快值钱。' },
  21: { tone: '缓', image: '上卦是火，下卦是雷。火和雷夹着一样硬东西，得咬开。', fit: '有件事一直卡着，该挑明了。', note: '该说的硬话，绕不过去。' },
  22: { tone: '平', image: '上卦是山，下卦是火。火光映在山壁上，好看。', fit: '把该收拾的收拾利落，样子也是实力。', note: '好看是加分，不是全部。' },
  23: { tone: '缓', image: '上卦是山，下卦是地。山上的土一点点往下掉。', fit: '先守住手上有的，别再加新的。', note: '该退就退，退不是输。' },
  24: { tone: '顺', image: '上卦是地，下卦是雷。雷在地底下动，一点阳气回来了。', fit: '回到起点，重新开始一次。', note: '转回来的东西，这次能走更远。' },
  25: { tone: '平', image: '上卦是天，下卦是雷。雷在天底下走，没打算伤谁。', fit: '本本分分做该做的事，别动歪心思。', note: '不贪，就不会被自己坑。' },
  26: { tone: '顺', image: '上卦是山，下卦是天。天被山兜住，力量攒在里面。', fit: '该攒的攒住，该学的认真学。', note: '攒够了一次再出手。' },
  27: { tone: '平', image: '上卦是山，下卦是雷。上下两头开口、中间是空的，像张嘴。', fit: '管好进到嘴里的东西，也管好说出口的话。', note: '吃什么、说什么，都在养自己。' },
  28: { tone: '缓', image: '上卦是泽，下卦是风。中间的梁太沉，两头快撑不住了。', fit: '该减的减掉，别硬撑到最后。', note: '撑不住的时候，开口求助。' },
  29: { tone: '缓', image: '上下都是水，一道坎接着一道坎。', fit: '一步一步走，别想着一步跨过去。', note: '水能过坎，是因为它不停。' },
  30: { tone: '平', image: '上下都是火，光很亮，也烧得急。', fit: '把该照亮的地方照亮，别到处点火。', note: '亮得久，靠的是柴，不是火苗。' },
  31: { tone: '顺', image: '上卦是泽，下卦是山。山托着泽，水润着山，互相有感。', fit: '该表达的真心，说出来。', note: '有感觉就靠近，别拖着。' },
  32: { tone: '平', image: '上卦是雷，下卦是风。雷动风随，是长久的样子。', fit: '把一件已经开了头的事，再往下做一点点。', note: '不必求新，也不必急着改。' },
  33: { tone: '缓', image: '上卦是天，下卦是山。天往上走，山往上长，越离越远。', fit: '该退的时候就退，不是认输。', note: '退开一点，反而看得清楚。' },
  34: { tone: '顺', image: '上卦是雷，下卦是天。雷声在天上滚，气势正盛。', fit: '有力气就用在正地方，别乱撞。', note: '壮的时候，最容易用力过头。' },
  35: { tone: '顺', image: '上卦是火，下卦是地。太阳从地平线升上来。', fit: '把该露的露出来，往前走一步。', note: '亮起来了，就别再躲着。' },
  36: { tone: '缓', image: '上卦是地，下卦是火。光被压在地底下，外面看不见。', fit: '先把光收一收，别在这时候显摆。', note: '藏着不是怕，是等时候。' },
  37: { tone: '顺', image: '上卦是风，下卦是火。风从火里出来，家里有暖意。', fit: '把身边的人照顾好，先把小家理顺。', note: '家里顺了，外面才走得动。' },
  38: { tone: '缓', image: '上卦是火，下卦是泽。火往上烧，水往下流，各走各的。', fit: '看法不一样，先别急着说服对方。', note: '不同不一定要争，可以并着走。' },
  39: { tone: '缓', image: '上卦是水，下卦是山。前头是水，脚下是山，路难走。', fit: '绕一绕，别硬往墙上撞。', note: '难走的时候，慢就是快。' },
  40: { tone: '顺', image: '上卦是雷，下卦是水。雷一响，雨落下来，闷住的东西散开了。', fit: '该放下的放下，把心结解开。', note: '松开了，就别再回头拧上。' },
  41: { tone: '平', image: '上卦是山，下卦是泽。泽在山下让出一点，山才立得住。', fit: '该舍的舍掉，腾出地方来。', note: '减掉一点，反而更稳。' },
  42: { tone: '顺', image: '上卦是风，下卦是雷。风帮着雷，雷帮着风，两边都得利。', fit: '有好处就分一点出去，会转回来。', note: '肯给的人，路越走越宽。' },
  43: { tone: '缓', image: '上卦是泽，下卦是天。水气涨到天上，非决口不可。', fit: '该断的就断，但要留个余地。', note: '一口气冲到底，容易伤到自己。' },
  44: { tone: '平', image: '上卦是天，下卦是风。风在天底下走，忽然就遇上了。', fit: '碰上的机会，先看清楚再接手。', note: '来得太巧的东西，多问一句。' },
  45: { tone: '顺', image: '上卦是泽，下卦是地。水都往低处汇，聚成一潭。', fit: '把人聚到一起，把事情摊开讲。', note: '聚得起来，也得管得起来。' },
  46: { tone: '顺', image: '上卦是地，下卦是风。风从地下往上长，一点点冒出来。', fit: '一步一步往上走，别想着跳。', note: '自己长出来的，才留得住。' },
  47: { tone: '缓', image: '上卦是泽，下卦是水。水漏到泽底下去了，池子要干。', fit: '先把话说清楚，别自己憋着。', note: '困住的时候，少折腾，等一等。' },
  48: { tone: '平', image: '上卦是水，下卦是风。井一直在那儿，水在底下。', fit: '把手上这份本事磨好，会有人来取。', note: '井不挪地方，也养得住人。' },
  49: { tone: '平', image: '上卦是泽，下卦是火。火在泽底下烧，水要开了，得变一变了。', fit: '该改的地方，挑个合适的时候改。', note: '改之前，先想好改成什么样。' },
  50: { tone: '顺', image: '上卦是火，下卦是风。风助火，锅里的东西在煮。', fit: '把旧的换掉，新的正在成型。', note: '火候到了，自然就熟了。' },
  51: { tone: '缓', image: '上下都是雷，一声接一声，震得人心慌。', fit: '先稳住自己，再去看发生了什么。', note: '响过之后，反而会安静下来。' },
  52: { tone: '平', image: '上下都是山，稳稳地立着，不动。', fit: '该停就停，把心收回来。', note: '停住，也是一种往前走。' },
  53: { tone: '顺', image: '上卦是风，下卦是山。风在山上慢慢长，树一点点高。', fit: '按部就班地来，别抢。', note: '慢慢长出来的，最扎实。' },
  54: { tone: '缓', image: '上卦是雷，下卦是泽。雷动水摇，急着凑到一起。', fit: '别因为一时上头就答应什么。', note: '急着定的事，先放一晚上。' },
  55: { tone: '顺', image: '上卦是雷，下卦是火。雷和火一起，亮得晃眼。', fit: '趁势头好的时候，把事办完。', note: '最亮的时候，也快该收了。' },
  56: { tone: '缓', image: '上卦是火，下卦是山。火在山上烧，烧完就走，是过路的样子。', fit: '在外头就低调一点，别多事。', note: '路过的地方，不用太用力。' },
  57: { tone: '平', image: '上下都是风，一阵一阵地吹，进得去，也散得快。', fit: '用温和的方式推进，别硬顶。', note: '风不硬碰，但哪儿都到得了。' },
  58: { tone: '顺', image: '上下都是泽，水面平，像笑起来的样子。', fit: '多和人说说话，气氛会松下来。', note: '话说得好听，也别忘了说的是什么。' },
  59: { tone: '平', image: '上卦是风，下卦是水。风吹过水面，把聚着的散开了。', fit: '把堵着的东西散一散，别都堆在心里。', note: '散开不是丢，是重新流动。' },
  60: { tone: '平', image: '上卦是水，下卦是泽。水在泽上，多出来的要流走。', fit: '给自己定个分寸，别过了头。', note: '有节制的日子，才过得长。' },
  61: { tone: '顺', image: '上卦是风，下卦是泽。风从水上过，水面起了纹，是心里有感。', fit: '把真心话说出来，别藏着。', note: '诚心，比说辞管用。' },
  62: { tone: '缓', image: '上卦是雷，下卦是山。雷在山上响，声音大，落得小。', fit: '小事上可以松一点，大事别冒险。', note: '这时候，宁可做得小一点。' },
  63: { tone: '平', image: '上卦是水，下卦是火。水在上头压着火，锅刚好开着。', fit: '事情已经做成了，把收尾做干净。', note: '做成了，更要小心别翻。' },
  64: { tone: '平', image: '上卦是火，下卦是水。火往上，水往下，还没接上。', fit: '还差一点，别急着宣布结束。', note: '没走完的路，接着走。' },
};

/* 三档倾向。只说这一卦的样子，不下判断、不给分。 */
const TONE = {
  顺: '这一卦偏顺，可以往前走。',
  平: '这一卦不偏不倚，照常走就好。',
  缓: '这一卦要留神，先缓一缓。',
};

/* 动爻落在哪一爻，读法不一样 —— 六句通用的，六十四卦共用。 */
const YAO_READING = [
  '在最底下那一爻：先看看根扎稳了没有，再往上加东西。',
  '在第二爻：事情刚有起色，稳住节奏，别急着声张。',
  '在第三爻：卡在中间那一层，进也不是退也不是，先把这一段走完。',
  '在第四爻：已经靠里了，动作要轻，多问一句再定。',
  '在第五爻：正中间的位置，能拍板就拍板，别把话留着。',
  '在最上面那一爻：到了收尾的地方，该结束的就让它结束。',
];

/* 某一卦的白话读法。万一以后表里漏了一条，返回 null，页面那边少画一块就是了，
   别让整个窗口起不来。 */
function readingOf(hexagram) {
  if (!hexagram || !hexagram.number) return null;
  const r = READINGS[hexagram.number];
  if (!r) return null;
  return {
    tone: r.tone,
    toneText: TONE[r.tone] || '',
    image: r.image,
    fit: r.fit,
    note: r.note,
  };
}

function yaoReadingOf(line) {
  return YAO_READING[line - 1] || '';
}

const DISCLAIMER =
  '梅花易数按此刻的时间起卦，是一种传统的起卦游戏。' +
  '卦意是白话的读法，仅供参考 —— 它不预测未来，也不替你做决定。';

/* ============================================================
   起卦
   ------------------------------------------------------------
   date 用调用方传进来的「此刻」；不传就取当前时间。
   公式：上卦 =（年支序 + 农历月 + 农历日 - 1）% 8 + 1
        下卦 =（年支序 + 农历月 + 农历日 + 时辰序 - 1）% 8 + 1
        动爻 =（年支序 + 农历月 + 农历日 + 时辰序 - 1）% 6 + 1
   年支序、时辰序都从 1 数起（子 = 1）。
   ============================================================ */
function castAt(date, opts) {
  const d = date instanceof Date ? date : new Date(date === undefined ? Date.now() : date);
  if (!d || isNaN(d.getTime())) return { ok: false, error: '时间看不懂，没能起卦' };

  const y = d.getFullYear(), m = d.getMonth() + 1, dd = d.getDate();
  const h = d.getHours(), mi = d.getMinutes();

  const lunar = fortune.solarToLunar(y, m, dd);
  if (!lunar) return { ok: false, error: '这一天超出了农历表的范围，起不了卦' };

  const sh = fortune.shichenOfTime(h, mi);
  const yearBranch = mod(lunar.year - 4, 12) + 1;   // 子 = 1
  const hourBranch = sh.index + 1;                  // 子 = 1

  const base = yearBranch + lunar.month + lunar.day;
  const upper = BAGUA[mod(base - 1, 8) + 1];
  const lower = BAGUA[mod(base + hourBranch - 1, 8) + 1];
  const move = mod(base + hourBranch - 1, 6) + 1;

  const lines = linesOf(upper, lower);
  const isYang = lines[move - 1] === 1;

  // 变卦：把动爻翻过来，再按新的三爻反推上下卦
  const next = lines.slice();
  next[move - 1] = next[move - 1] ? 0 : 1;
  const lowerBits = next[0] | (next[1] << 1) | (next[2] << 2);
  const upperBits = next[3] | (next[4] << 1) | (next[5] << 2);
  const changedUpper = baguaOfBits(upperBits);
  const changedLower = baguaOfBits(lowerBits);

  const rawQ = opts && opts.question != null ? opts.question : '';
  const q = String(rawQ).trim().slice(0, 80);

  return {
    ok: true,
    castAt: `${y}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')} `
      + `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`,
    castMs: d.getTime(),
    shichen: { index: sh.index, name: fortune.SHICHEN[sh.index].name, range: fortune.SHICHEN[sh.index].range },
    lunar: { year: lunar.year, month: lunar.month, day: lunar.day, isLeap: lunar.isLeap },
    lunarText: fortune.lunarText(lunar),
    yearBranch,
    hourBranch,
    question: q,
    upper,
    lower,
    hexagram: hexagramOf(upper, lower),
    reading: readingOf(hexagramOf(upper, lower)),
    lines,
    movingLine: move,
    movingLabel: movingLabel(move, isYang),
    movingText: yaoReadingOf(move),
    changed: {
      upper: changedUpper,
      lower: changedLower,
      hexagram: hexagramOf(changedUpper, changedLower),
    },
    disclaimer: DISCLAIMER,
  };
}

module.exports = {
  castAt, BAGUA, HEX, DISCLAIMER, READINGS, TONE, YAO_READING,
  movingLabel, hexagramOf, linesOf, baguaOfBits, readingOf, yaoReadingOf,
};
