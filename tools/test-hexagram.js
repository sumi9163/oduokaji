/* 梅花易数起卦自测：经典例子要对、同一时刻固定、六十四卦表要完整。
   跑法：node tools/test-hexagram.js */
const h = require('../hexagram');
const f = require('../fortune');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

/* ---------- 经典例子 ----------
   邵雍《梅花易数》的经典起例：辰年十二月十七日申时，得泽火革，初爻动，变泽雷随。
   辰年 = 2024（甲辰年），对应公历 2025-01-16 是农历甲辰年腊月十七。 */
const classic = h.castAt(new Date(2025, 0, 16, 15, 30));

ok(classic.ok === true, '经典例子能起出卦');
ok(classic.lunar.year === 2024 && classic.lunar.month === 12 && classic.lunar.day === 17,
  '换算成农历是甲辰年十二月十七');
ok(classic.upper.name === '兑' && classic.lower.name === '离', '上卦兑、下卦离');
ok(classic.hexagram.fullName === '泽火革' && classic.hexagram.number === 49, '得泽火革（第 49 卦）');
ok(classic.movingLine === 1 && classic.movingLabel === '初九', '初爻动，标作初九');
ok(classic.changed.hexagram.fullName === '泽雷随' && classic.changed.hexagram.number === 17,
  '变卦是泽雷随（第 17 卦）');
ok(classic.shichen.name === '申时', '15:30 落在申时');

/* ---------- 六十四卦表 ---------- */
let entries = 0;
const nums = new Set();
const names = new Set();
for (const u of Object.keys(h.HEX)) {
  for (const l of Object.keys(h.HEX[u])) {
    entries++;
    const [name, num] = h.HEX[u][l];
    nums.add(num);
    names.add(name);
  }
}
ok(entries === 64, '六十四卦表有 64 条');
ok(nums.size === 64 && Math.min(...nums) === 1 && Math.max(...nums) === 64, '卦序 1～64 不重不漏');
ok(names.size === 64, '64 个卦名不重复');
ok(h.HEX.乾.乾[0] === '乾' && h.HEX.乾.乾[1] === 1, '乾为天是第 1 卦');
ok(h.HEX.坤.坤[1] === 2, '坤为地是第 2 卦');
ok(h.HEX.坎.离[0] === '既济' && h.HEX.坎.离[1] === 63, '水火既济是第 63 卦');
ok(h.HEX.离.坎[0] === '未济' && h.HEX.离.坎[1] === 64, '火水未济是第 64 卦');

// 八纯卦的全名
const pure = h.castAt(new Date(2025, 0, 16, 15, 30));
ok(pure.hexagram.fullName === '泽火革', '上下卦不同时拼成「泽火革」');
const same = h.hexagramOf(h.BAGUA[1], h.BAGUA[1]);
ok(same.fullName === '乾为天', '八纯卦用「乾为天」这种写法');

/* ---------- 结果结构 ---------- */
ok(Array.isArray(classic.lines) && classic.lines.length === 6, '有六爻');
ok(classic.lines.every((v) => v === 0 || v === 1), '每一爻都是阴或阳');
ok(classic.movingLine >= 1 && classic.movingLine <= 6, '动爻在 1～6 之间');
ok(classic.upper && classic.lower && classic.upper.symbol && classic.lower.symbol, '上下卦都带符号');
ok(classic.changed && classic.changed.hexagram && classic.changed.hexagram.fullName, '变卦完整');
ok(classic.disclaimer.includes('不预测') && classic.disclaimer.includes('仅供参考'),
  '免责声明说清了不预测、仅供参考');
ok(classic.disclaimer.includes('不替你做决定'), '免责声明说清了不替人做决定');
ok(classic.question === '', '没填问题时为空串');

/* ---------- 确定性 ---------- */
const same2 = h.castAt(new Date(2025, 0, 16, 15, 30));
ok(JSON.stringify(classic) === JSON.stringify(same2), '同一时刻起两次，结果一模一样');

// 同一时辰内（15:00～16:59）结果不变，进到酉时就变了
const at1500 = h.castAt(new Date(2025, 0, 16, 15, 0));
const at1659 = h.castAt(new Date(2025, 0, 16, 16, 59));
const at1700 = h.castAt(new Date(2025, 0, 16, 17, 0));
ok(at1500.hexagram.fullName === at1659.hexagram.fullName
  && at1500.movingLine === at1659.movingLine, '同一个时辰里，15:00 和 16:59 起出来一样');
ok(at1700.shichen.name === '酉时', '17:00 已经是酉时');

// 不同时辰应该能起出不同的卦或不同的动爻
const hours = [1, 5, 9, 13, 17, 21].map((hh) => h.castAt(new Date(2025, 0, 16, hh, 30)));
const sigs = new Set(hours.map((r) => r.hexagram.fullName + '/' + r.movingLine));
ok(sigs.size >= 4, '同一天不同时辰，起出来的卦不会都一样');

/* ---------- 问题 ---------- */
const withQ = h.castAt(new Date(2025, 0, 16, 15, 30), { question: '要不要换个工作' });
ok(withQ.question === '要不要换个工作', '问题会带进结果');
const longQ = h.castAt(new Date(2025, 0, 16, 15, 30), { question: '啊'.repeat(200) });
ok(longQ.question.length === 80, '超长问题截到 80 字');
ok(JSON.stringify(withQ) !== JSON.stringify(classic), '带问题和没问题的结果不同');

/* ---------- 卦意 ----------
   64 卦都要有一段白话读法；倾向只有三档；不用吉凶断语、不打分、不排等级。 */
const SCARY = ['凶', '大凶', '破财', '血光', '灾', '克夫', '克妻', '必死', '绝症', '注定', '一定会', '犯太岁'];
const GUA_NUMS = [...nums].sort((a, b) => a - b);

ok(Object.keys(h.READINGS).length === 64, '64 卦每卦都有卦意（实际 ' + Object.keys(h.READINGS).length + ' 条）');
ok(GUA_NUMS.every((n) => h.READINGS[n]), '卦意表按卦序对得上，没有漏卦、没有多余的键');
ok(GUA_NUMS.every((n) => {
  const r = h.READINGS[n];
  return r.image && r.fit && r.note && h.TONE[r.tone];
}), '每卦都写了象、此刻适合、补一句，倾向也是三档之一');

ok(Object.keys(h.TONE).length === 3, '倾向只分三档：' + Object.keys(h.TONE).join(' / '));
ok(Object.values(h.TONE).every((t) => typeof t === 'string' && t.length > 0), '三档倾向都有对应的说法');
ok(Object.values(h.TONE).some((t) => t.includes('偏顺')) && Object.values(h.TONE).some((t) => t.includes('留神')),
  '倾向可以说「偏顺」「要留神」');

// 不打分、不排等级、不写几颗星
const RATING = [/[0-9]\s*分/, /★|☆/, /[0-9]\s*星/, /等级|评级|排名/, /评分/];
const allText = GUA_NUMS.map((n) => {
  const r = h.READINGS[n];
  return [r.image, r.fit, r.note, h.TONE[r.tone]].join(' ');
}).join(' ');
ok(!RATING.some((re) => re.test(allText)), '卦意里没有分数、星级、等级排名');
ok(!/吉|凶/.test(allText), '卦意里不写吉凶断语');

// 64 卦的卦意互不重复（复制粘贴忘了改会露馅）
const uniq = new Set(GUA_NUMS.map((n) => h.READINGS[n].image + '|' + h.READINGS[n].fit));
ok(uniq.size === 64, '64 卦的卦意各不相同（实际 ' + uniq.size + ' 种）');

// 六句爻位说明，通用，别夹带吓人的词
ok(Array.isArray(h.YAO_READING) && h.YAO_READING.length === 6, '动爻说明正好六句（初到上）');
ok(h.YAO_READING.every((t) => typeof t === 'string' && t.trim()), '六句动爻说明都不为空');
ok(!SCARY.some((w) => h.YAO_READING.join(' ').includes(w)), '动爻说明里没有吓人的词');
ok(!/吉|凶/.test(h.YAO_READING.join(' ')), '动爻说明不写吉凶');

/* ---------- 结果里带上了卦意 ---------- */
ok(classic.reading && classic.reading.image && classic.reading.fit, '起出来的卦带着卦意');
ok(classic.reading.tone === h.READINGS[49].tone, '泽火革的倾向取自卦意表');
ok(classic.reading.toneText === h.TONE[classic.reading.tone], '倾向那句话是从三档里取的');
ok(classic.movingText === h.YAO_READING[classic.movingLine - 1], '动爻那句跟落的那一爻对得上');
ok(classic.movingText.includes('最底下'), '初爻的说明说的是最底下那一爻');

// 换个动爻，那句话要跟着换
const yaoSeen = new Set();
for (let hh = 1; hh <= 23; hh += 2) {
  const rr = h.castAt(new Date(2025, 5, 10, hh, 30));
  if (rr && rr.ok) yaoSeen.add(rr.movingText);
}
ok(yaoSeen.size >= 3, '不同动爻给出不同的说明（实际见到 ' + yaoSeen.size + ' 种）');

/* ---------- 用词与边界 ---------- */
ok(!SCARY.some((w) => h.DISCLAIMER.includes(w)), '免责声明里没有吓人的词');
ok(![...names].some((n) => SCARY.some((w) => n.includes(w))), '卦名里没有吓人的词');
ok(!/吉|凶/.test(h.DISCLAIMER), '免责声明不写吉凶断语');

// 超出农历表范围：老实返回 ok:false，不抛异常
let threw = false, out = null;
try {
  out = h.castAt(new Date(1850, 0, 1, 12, 0));
} catch { threw = true; }
ok(!threw && out && out.ok === false, '超出农历表范围返回 ok:false，不抛异常');
ok(typeof out.error === 'string' && out.error.length > 0, '失败时给出能看懂的提示');

let threw2 = false, out2 = null;
try {
  out2 = h.castAt(new Date('不是日期'));
} catch { threw2 = true; }
ok(!threw2 && out2 && out2.ok === false, '时间看不懂也返回 ok:false，不抛异常');

/* ---------- 六爻的画法跟卦对得上 ---------- */
// 每个卦的六爻反推回上下卦，必须还是原来的上下卦
let roundBad = 0;
for (const u of h.BAGUA) {
  if (!u) continue;
  for (const l of h.BAGUA) {
    if (!l) continue;
    const lines = h.linesOf(u, l);
    const lowBits = lines[0] | (lines[1] << 1) | (lines[2] << 2);
    const upBits = lines[3] | (lines[4] << 1) | (lines[5] << 2);
    if (h.baguaOfBits(lowBits) !== l || h.baguaOfBits(upBits) !== u) roundBad++;
  }
}
ok(roundBad === 0, '64 种上下卦组合，画成六爻再反推回来都对得上');

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
