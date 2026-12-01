/* 今日运势自测：同一天必须固定、第二天会变、宜忌不打架、内容不越界。
   跑法：node tools/test-fortune.js */
const f = require('../fortune');
const STEM_SET = new Set(f.STEMS);
const BRANCH_SET = new Set(f.BRANCHES);

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

// 1. 同一天算两次，结果要一模一样（重启程序也不该变）
const a = f.fortuneOf(new Date(2026, 9, 20, 8, 0));
const b = f.fortuneOf(new Date(2026, 9, 20, 23, 59));
ok(JSON.stringify(a) === JSON.stringify(b), '同一天不同时间，运势完全相同');

// 2. 换一天要换一份（不保证每项都不同，但整体不能一样）
const c = f.fortuneOf(new Date(2026, 9, 21, 8, 0));
ok(JSON.stringify(a) !== JSON.stringify(c), '第二天运势会变');

// 3. 结构完整
const keys = ['date', 'label', 'level', 'stars', 'good', 'bad', 'color', 'number', 'line'];
ok(keys.every((k) => a[k] !== undefined && a[k] !== null), '字段齐全（日期/等级/宜/忌/幸运色/数字/一句话）');
ok(a.date === '2026-10-20', '日期键按本地日期生成（2026-10-20）');
ok(a.label.includes('10 月 20 日') && a.label.includes('星期'), '日期标签是中文的');
ok(a.stars >= 3 && a.stars <= 5, '星级在 3～5 之间');
ok(a.good.length === 2 && a.bad.length === 2, '宜、忌各两条');
ok(a.good.every((x) => !a.bad.includes(x)), '宜和忌不会出现同一件事');
ok(a.number >= 1 && a.number <= 9, '幸运数字是 1～9');
ok(a.color && a.color.name && /^#[0-9a-f]{6}$/i.test(a.color.hex), '幸运色带名字和颜色值');

// 4. 连续 400 天扫一遍：不能崩、不能出现空项、等级要有多样性
const levels = new Set();
const colors = new Set();
let bad = 0;
for (let i = 0; i < 400; i++) {
  const d = new Date(2026, 0, 1 + i, 12, 0);
  const x = f.fortuneOf(d);
  if (!x.level || x.good.length !== 2 || x.bad.length !== 2 || !x.line) bad++;
  if (x.good.some((g) => x.bad.includes(g))) bad++;
  levels.add(x.level);
  colors.add(x.color.name);
}
ok(bad === 0, '连续 400 天都不缺项、宜忌不冲突');
ok(levels.size >= 4, '等级分布多样（出现 ' + levels.size + ' 种）');
ok(colors.size >= 8, '幸运色不会总是同一个（出现 ' + colors.size + ' 种）');

// 5. 每一天固定：跨时区/重启只认本地日期
ok(f.dateKey(new Date(2026, 0, 5, 0, 1)) === '2026-01-05', 'dateKey 补零正确');
ok(f.dateKey(new Date(2026, 11, 31, 23, 59)) === '2026-12-31', 'dateKey 年末也正确');

// 6. 聊天用的文字：要包含所有信息，且能换行显示
const text = f.fortuneText(a);
ok(text.includes(a.level) && text.includes(a.good[0]) && text.includes(a.bad[0]), '聊天回复包含等级、宜、忌');
ok(text.includes(a.color.name) && text.includes(String(a.number)), '聊天回复包含幸运色和数字');
ok(text.split('\n').length === 5, '聊天回复正好 5 行，气泡里好看');
ok(/\d\/5 星/.test(text) && !/[★☆]/.test(text), '聊天里的星级用文字写，不出现星星字符');

// 7. 不传日期 = 今天
const today = f.fortuneOf();
ok(today.date === f.dateKey(new Date()), '不传日期时算的就是今天');

/* ---------- 星座版 ---------- */

// 8. 生日写法要能认出来，错的要拒绝
ok(f.parseBirthday('1998-05-20')?.key === '1998-05-20', '认 1998-05-20');
ok(f.parseBirthday('1998/5/20')?.key === '1998-05-20', '认 1998/5/20');
ok(f.parseBirthday('1998年5月20日')?.key === '1998-05-20', '认 1998年5月20日');
ok(f.parseBirthday('19980520')?.key === '1998-05-20', '认 19980520');
ok(f.parseBirthday('1998-02-30') === null, '2 月 30 日这种不存在的日期要拒绝');
ok(f.parseBirthday('') === null && f.parseBirthday('随便') === null, '乱填的要拒绝');

// 9. 十二星座的分界线，一天都不能差
const boundaries = [
  ['3-21', '白羊座'], ['4-19', '白羊座'], ['4-20', '金牛座'], ['5-20', '金牛座'],
  ['5-21', '双子座'], ['6-21', '双子座'], ['6-22', '巨蟹座'], ['7-22', '巨蟹座'],
  ['7-23', '狮子座'], ['8-22', '狮子座'], ['8-23', '处女座'], ['9-22', '处女座'],
  ['9-23', '天秤座'], ['10-23', '天秤座'], ['10-24', '天蝎座'], ['11-22', '天蝎座'],
  ['11-23', '射手座'], ['12-21', '射手座'], ['12-22', '摩羯座'], ['1-19', '摩羯座'],
  ['1-20', '水瓶座'], ['2-18', '水瓶座'], ['2-19', '双鱼座'], ['3-20', '双鱼座'],
];
const badSign = boundaries.filter(([md, name]) => {
  const [m, d] = md.split('-').map(Number);
  return f.zodiacOf(m, d)?.name !== name;
});
ok(badSign.length === 0, '十二星座分界线全对' + (badSign.length ? '（错：' + badSign.map((b) => b[0]).join(',') + '）' : ''));
ok(f.SIGNS.length === 12, '一共 12 个星座');

// 10. 同一天同一个星座，结果固定
const opts = { birthday: '1998-05-20' };   // 金牛座
const s1 = f.fortuneOf(new Date(2026, 9, 20, 8, 0), opts);
const s2 = f.fortuneOf(new Date(2026, 9, 20, 22, 0), opts);
ok(JSON.stringify(s1) === JSON.stringify(s2), '同一天同一星座，运势完全相同');
ok(s1.sign && s1.sign.name === '金牛座', '生日 5-20 算出来是金牛座');

// 11. 不同星座同一天拿到的不是同一份
const other = f.fortuneOf(new Date(2026, 9, 20, 8, 0), { birthday: '1998-08-01' });
ok(other.sign && other.sign.name === '狮子座', '生日 8-1 算出来是狮子座');
ok(JSON.stringify(s1) !== JSON.stringify(other), '不同星座同一天运势不一样');

// 12. 星座版的内容不越界
const sKeys = ['date', 'label', 'level', 'stars', 'good', 'bad', 'color', 'number', 'line', 'sign'];
ok(sKeys.every((k) => s1[k] !== undefined && s1[k] !== null), '星座版字段齐全');
ok(s1.good.length === 2 && s1.bad.length === 2, '星座版宜忌各两条');
ok(s1.good.every((x) => !s1.bad.includes(x)), '星座版宜忌不打架');
ok(new Set(s1.good).size === 2 && new Set(s1.bad).size === 2, '宜忌内部不重复');
ok(f.SIGNS.find((s) => s.name === s1.sign.name).numbers.includes(s1.number), '幸运数字来自这个星座自己的数字');
ok(f.SIGNS.find((s) => s.name === s1.sign.name).colors.some((c) => c.name === s1.color.name), '幸运色来自这个星座自己的颜色');
ok(s1.sign.symbol && f.SYMBOLS[s1.sign.key] === s1.sign.symbol, '星座带着自己的符号（卡片上要用）');
ok(f.SIGNS.every((s) => f.SYMBOLS[s.key] && f.SYMBOLS[s.key].length === 1), '12 个星座都有符号');

// 13. 聊天文字带上星座
const sText = f.fortuneText(s1);
ok(sText.startsWith('金牛座 今日运势'), '聊天回复开头是「星座 + 今日运势」');
ok(sText.split('\n').length === 5, '星座版回复还是 5 行');
ok(f.fortuneText(a).startsWith('今日运势'), '没填生日还是普通版');

// 14. 十二星座连续 60 天扫一遍：都要能算，不能缺项
let sBad = 0;
for (const sign of f.SIGNS) {
  const bd = `1998-${String(sign.from[0]).padStart(2, '0')}-${String(sign.from[1]).padStart(2, '0')}`;
  for (let i = 0; i < 60; i++) {
    const x = f.fortuneOf(new Date(2026, 0, 1 + i, 12, 0), { birthday: bd });
    if (!x.sign || x.good.length !== 2 || x.bad.length !== 2 || !x.line) sBad++;
    if (x.good.some((g) => x.bad.includes(g))) sBad++;
    if (new Set(x.good).size !== 2 || new Set(x.bad).size !== 2) sBad++;
  }
}
ok(sBad === 0, '12 星座各扫 60 天，都不缺项、不重复、不冲突');

/* ---------- 农历 ---------- */

// 15. 农历换算：拿几个大家都知道的日子核对
const lunarCases = [
  ['2026-02-17', '正月初一'],   // 2026 春节
  ['2025-01-29', '正月初一'],   // 2025 春节
  ['2024-02-10', '正月初一'],   // 2024 春节
  ['2000-02-05', '正月初一'],   // 2000 春节
  ['1998-01-28', '正月初一'],   // 1998 春节
  ['2024-09-17', '八月十五'],   // 中秋
  ['2024-06-10', '五月初五'],   // 端午
  ['2018-08-17', '七月初七'],   // 七夕
  ['2018-10-17', '九月初九'],   // 重阳
  ['2023-03-22', '闰二月初一'], // 闰月
  ['2025-07-25', '闰六月初一'], // 闰月
  ['2020-05-23', '闰四月初一'], // 闰月
];
const badLunar = lunarCases.filter(([d, want]) => {
  const [y, m, dd] = d.split('-').map(Number);
  return f.lunarShort(f.solarToLunar(y, m, dd)) !== want;
});
ok(badLunar.length === 0, '农历换算和已知节日对得上' + (badLunar.length ? '（错：' + badLunar.map((x) => x[0]).join(',') + '）' : ''));

ok(f.solarToLunar(1899, 12, 31) === null, '1900 年以前不瞎算，返回空');
ok(f.solarToLunar(2026, 10, 20).year === 2026, '今年是农历 2026 年');
ok(f.lunarText({ year: 1998, month: 4, day: 25, isLeap: false }) === '一九九八年四月廿五', '农历文字读起来像人话');

// 16. 生肖按农历年算，不是按公历
ok(f.zodiacAnimal(2024) === '龙' && f.zodiacAnimal(2025) === '蛇' && f.zodiacAnimal(2026) === '马', '生肖跟着农历年走');
ok(f.zodiacAnimal(1998) === '虎', '1998 年是虎年');

/* ---------- 四柱八字 ---------- */

// 17. 年柱：立春前算上一年
const beforeLichun = f.baziOf(2024, 2, 3, 6);
const afterLichun = f.baziOf(2024, 2, 10, 6);
ok(beforeLichun.year === '癸卯', '2024 立春前还是癸卯年');
ok(afterLichun.year === '甲辰', '2024 春节后是甲辰年');
ok(afterLichun.month === '丙寅', '2024 年正月的月柱是丙寅');

// 18. 日柱：60 天一循环，同一天同一柱
const d1 = f.baziOf(2024, 2, 10, 6);
const d2 = f.baziOf(2024, 2, 10, 9);
ok(d1.day === d2.day, '同一天不同时辰，日柱不变');
ok(/^[甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥]$/.test(d1.day), '日柱是规范的干支组合');

// 19. 时柱：日干定子时，再按时辰顺推
ok(d1.hour === '庚午', '甲日午时是庚午');
ok(f.baziOf(2024, 2, 10, 0, { ziPeriod: 'EARLY' }).hour === '甲子', '甲日早子时是甲子');
ok(f.baziOf(2024, 2, 10, 0, { ziPeriod: 'LATE' }).hour === '丙子', '晚子时用次日的日干推时柱（乙日→丙子）');
ok(f.baziOf(2024, 2, 10, null).hour === null, '不知道时辰就不编时柱');
ok(f.baziOf(2024, 2, 10, null).text.split(' ').length === 4, '三柱也摆得整齐（时柱用 — 占位）');

// 20. 连续扫一遍：不崩、每柱都规范
let baziBad = 0;
for (let i = 0; i < 300; i++) {
  const dt = new Date(2020, 0, 1 + i);
  // 避开 0：子时不指明早晚是故意算不出来的，下面第 30 组单独测
  const b = f.baziOf(dt.getFullYear(), dt.getMonth() + 1, dt.getDate(), (i % 11) + 1);
  const re = /^[甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥]$/;
  if (!re.test(b.year) || !re.test(b.month) || !re.test(b.day) || !re.test(b.hour)) baziBad++;
  if (!BRANCH_SET.has(b.year[1]) || !BRANCH_SET.has(b.month[1])) baziBad++;
}
ok(baziBad === 0, '连续 300 天的四柱都规范');

// 21. 节气：立春落在 2 月 3-5 日
const lc = [2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027].map((y) => f.solarTermDate(y, 315));
ok(lc.every((d) => d.getMonth() === 1 && d.getDate() >= 3 && d.getDate() <= 5), '立春都在 2 月 3～5 日之间');

/* ---------- 每日运势解读 ---------- */

const prof = { birthday: '1998-05-20', shichen: 4, gender: 'f' };
const r1 = f.readingOf(new Date(2026, 9, 20, 8, 0), prof);
const r2 = f.readingOf(new Date(2026, 9, 20, 23, 0), prof);

// 22. 六个板块齐全，开头有免责声明
ok(r1.header === '【娱乐运势，仅供消遣】', '开头标注【娱乐运势，仅供消遣】');
ok(r1.overall && r1.love && r1.career && r1.money, '整体 / 感情 / 事业学业 / 财运都有内容');
ok(r1.color && r1.number, '幸运色、幸运数字都有');
ok(r1.good.length === 2 && r1.bad.length === 2, '宜、忌各两条');
ok(r1.good.every((x) => !r1.bad.includes(x)), '宜忌不打架');
ok(JSON.stringify(r1) === JSON.stringify(r2), '同一天同一份资料，解读固定不变');

// 23. 资料换算都带上了
ok(r1.profile && r1.profile.lunarText === '一九九八年四月廿五', '解读里带农历生日');
ok(r1.profile.zodiac === '虎', '解读里带生肖');
ok(r1.profile.sign && r1.profile.sign.name === '金牛座', '解读里带星座');
ok(r1.profile.pillars && r1.profile.pillars.text === '戊寅 丁巳 丁卯 甲辰', '解读里带四柱八字');
ok(r1.profile.shichen && r1.profile.shichen.name === '辰时', '解读里带出生时辰');
ok(r1.profile.gender === 'f', '解读里带性别');

// 24. 不同资料 / 不同日期，内容会变
const rOther = f.readingOf(new Date(2026, 9, 20, 8, 0), { birthday: '1990-12-01', shichen: 9, gender: 'm' });
ok(JSON.stringify(r1) !== JSON.stringify(rOther), '不同资料同一天，解读不一样');
ok(JSON.stringify(r1) !== JSON.stringify(f.readingOf(new Date(2026, 9, 21, 8, 0), prof)), '同一份资料换一天，解读会变');

// 25. 没资料也能出通用版
const rGeneric = f.readingOf(new Date(2026, 9, 20, 8, 0));
ok(rGeneric.header === '【娱乐运势，仅供消遣】' && rGeneric.overall, '没资料也能看通用版');
ok(rGeneric.profile === null, '通用版不带个人资料');

// 26. 用词温和：不出现吓人的、绝对的吉凶词
const SCARY = ['凶', '大凶', '破财', '血光', '灾', '克夫', '克妻', '必死', '绝症', '注定', '一定会', '肯定不', '破相', '犯太岁'];
const allText = [r1.overall, r1.love, r1.career, r1.money, r1.line, ...r1.good, ...r1.bad].join(' ');
ok(!SCARY.some((w) => allText.includes(w)), '解读里没有吓人或绝对的封建用词');
ok([...f.READ.overallUp, ...f.READ.overallSteady].every((s) => !SCARY.some((w) => s.includes(w))),
  '整体运势词表干净');
ok(f.READ.love.every((s) => !SCARY.some((w) => s.includes(w))), '感情词表干净');
ok(f.READ.career.every((s) => !SCARY.some((w) => s.includes(w))), '事业词表干净');
ok(f.READ.money.every((s) => !SCARY.some((w) => s.includes(w))), '财运词表干净');

// 26b. 整体那段收尾的话要跟星级对上：3 星不能配「节奏不错」，5 星别配「稳一点」
let toneClash = 0;
for (const opt of [undefined, { birthday: '1998-05-20', shichen: 4, gender: 'f', mbti: 'INFJ' }]) {
  for (let i = 0; i < 200; i++) {
    const r = f.readingOf(new Date(2026, 0, 1 + i, 12, 0), opt);
    const upbeat = f.READ.overallUp.find((s) => r.overall.includes(s));
    if (upbeat && r.stars <= 3) toneClash++;
    if (!upbeat && r.stars === 5 && r.overall.includes('稳一点，不用跟谁比快慢')) toneClash++;
  }
}
ok(toneClash === 0, '整体那段收尾跟星级对得上：低星不吹，高星不泼冷水');

// 27. 连续 120 天扫一遍解读，不能缺项
let readBad = 0;
for (let i = 0; i < 120; i++) {
  const r = f.readingOf(new Date(2026, 0, 1 + i, 12, 0), prof);
  if (!r.overall || !r.love || !r.career || !r.money) readBad++;
  if (!r.color || !r.number || r.good.length !== 2 || r.bad.length !== 2) readBad++;
  if (r.good.some((g) => r.bad.includes(g))) readBad++;
}
ok(readBad === 0, '连续 120 天的解读都不缺项、不冲突');

// 28. 时辰编号要能拒绝乱填
ok(f.normalizeShichen(0) === 0 && f.normalizeShichen(11) === 11, '时辰 0～11 都能认');
ok(f.normalizeShichen(12) === null && f.normalizeShichen(-1) === null && f.normalizeShichen('x') === null, '乱填的时辰当没填');

// 29. 资料文字给聊天用
const pText = f.profileText(f.profileOf(prof));
ok(pText.includes('农历') && pText.includes('生肖') && pText.includes('四柱') && pText.includes('时辰'), '聊天用的资料文字信息齐全');

/* ---------- 子初换日（23:00 换日）---------- */

// 30. 时辰 index=0 但没说早晚：日柱算不出来，必须老实说，不能猜
const ziUnknown = f.baziOf(2024, 2, 10, 0);
ok(ziUnknown.day === null && ziUnknown.hour === null, '只知子时、不知早晚：日柱时柱都不给');
ok(ziUnknown.status.day === 'INSUFFICIENT_PRECISION', '日柱标 INSUFFICIENT_PRECISION');
ok(ziUnknown.status.hour === 'INSUFFICIENT_PRECISION', '时柱同样标 INSUFFICIENT_PRECISION');
ok(ziUnknown.text === '甲辰 丙寅 — —', '三柱位置用 — 占着，不串位');
ok(/23 点/.test(f.profileNote(ziUnknown)), '提示里说清楚要补具体时间');

// 31. 完全没填时辰：日柱也定不了（可能生在 23 点以后）
const noTime = f.baziOf(2024, 2, 10, null);
ok(noTime.day === null && noTime.status.day === 'INSUFFICIENT_PRECISION', '没填时辰时日柱也标精度不足');
ok(noTime.status.hour === 'NOT_PROVIDED', '没填时辰用 NOT_PROVIDED，不冒充 UNCERTAIN');

// 32. 22:59 还在当天，23:00 起算次日
const at2259 = f.baziOf(2024, 2, 10, null, { time: '22:59' });
const at2300 = f.baziOf(2024, 2, 10, null, { time: '23:00' });
const at2359 = f.baziOf(2024, 2, 10, null, { time: '23:59' });
ok(at2259.astrologicalDate === '2024-02-10', '22:59 命理日还是当天');
ok(at2300.astrologicalDate === '2024-02-11', '23:00 命理日换成次日');
ok(at2359.astrologicalDate === '2024-02-11', '23:59 命理日也是次日');
ok(at2259.day === '甲辰' && at2300.day === '乙巳', '22:59 是甲辰日，23:00 换成乙巳日');
ok(at2300.day === at2359.day, '23:00 和 23:59 同属一个命理日，日柱相同');
ok(at2300.ziPeriod === 'LATE' && at2300.shichen.index === 0, '23 点后是晚子时，地支仍是子');

// 33. 00:00–00:59 是早子时，命理日按当天
const at0000 = f.baziOf(2024, 2, 11, null, { time: '00:00' });
const at0059 = f.baziOf(2024, 2, 11, null, { time: '00:59' });
const at0100 = f.baziOf(2024, 2, 11, null, { time: '01:00' });
ok(at0000.astrologicalDate === '2024-02-11' && at0000.ziPeriod === 'EARLY', '00:00 是早子时，命理日当天');
ok(at0000.day === at0059.day, '00:00 和 00:59 日柱相同');
ok(at0100.shichen.index === 1 && at0100.ziPeriod === null, '01:00 进丑时，不再分早晚');
ok(at0000.day === at2300.day, '23:00（次日命理日）与次日 00:00 是同一个日柱');

// 34. 子时天干必须跟着换日后的日干走
ok(at2300.hour === '丙子' && at0000.hour === '丙子', '晚子时与早子时的时干都按命理日的日干推');

// 35. 时间写法要能认出来
ok(f.parseBirthTime('23:30')?.key === '23:30' && f.parseBirthTime('9:05')?.key === '09:05', '认 23:30 和 9:05');
ok(f.parseBirthTime('2330')?.key === '23:30', '认 2330');
ok(f.parseBirthTime('24:00') === null && f.parseBirthTime('12:60') === null && f.parseBirthTime('abc') === null, '乱填的时间拒绝');
ok(f.normalizeZiPeriod('EARLY') === 'EARLY' && f.normalizeZiPeriod('LATE') === 'LATE', '早晚子时能认');
ok(f.normalizeZiPeriod('early') === null && f.normalizeZiPeriod('X') === null, '乱写的早晚子时当没填');

/* ---------- 节气边界 UNCERTAIN ---------- */

// 36. 2024 立春是 02-04 16:21:25
const lc2024 = f.solarTermDate(2024, 315);
ok(lc2024.getMonth() === 1 && lc2024.getDate() === 4, '2024 立春在 2 月 4 日');

// 37. 离交节远：正常给确定结果
const farBefore = f.baziOf(2024, 2, 4, null, { time: '12:00' });
const farAfter = f.baziOf(2024, 2, 4, null, { time: '20:00' });
ok(farBefore.year === '癸卯' && farBefore.status.year === 'NOMINAL_SIDE', '立春前 4 小时：癸卯年，确定');
ok(farAfter.year === '甲辰' && farAfter.status.year === 'NOMINAL_SIDE', '立春后 3 小时：甲辰年，确定');
ok(farBefore.month === '乙丑' && farAfter.month === '丙寅', '月柱跟着立春换');

// 38. 贴着交节：年柱月柱都标 UNCERTAIN，两个候选都留着
const near = f.baziOf(2024, 2, 4, null, { time: '16:21' });
ok(near.status.year === 'UNCERTAIN' && near.status.month === 'UNCERTAIN', '交节当分钟：年柱月柱都待定');
ok(near.uncertain === true, '整份结果标记为有不确定项');
ok(near.candidates.year.includes('癸卯') && near.candidates.year.includes('甲辰'), '年柱两个候选都在（癸卯 / 甲辰）');
ok(near.candidates.month.includes('乙丑') && near.candidates.month.includes('丙寅'), '月柱两个候选都在（乙丑 / 丙寅）');

// 39. 警戒带是 900 秒，边界内外分得清
ok(f.TERM_GUARD_MS === 900 * 1000, '警戒带是 900 秒');
const edgeIn = f.baziOf(2024, 2, 4, null, { time: '16:20' });   // 交节前 85 秒
const edgeOut = f.baziOf(2024, 2, 4, null, { time: '16:00' });  // 交节前 21 分
ok(edgeIn.status.year === 'UNCERTAIN', '交节前 85 秒：仍待定');
ok(edgeOut.status.year === 'NOMINAL_SIDE', '交节前 21 分：已能确定');
ok(f.baziOf(2024, 2, 4, null, { time: '16:40' }).status.year === 'NOMINAL_SIDE', '交节后 19 分：已能确定');

// 40. 不能把普通日期都标成不确定
let overMarked = 0;
for (let i = 0; i < 365; i++) {
  const dt = new Date(2024, 0, 1 + i);
  const b = f.baziOf(dt.getFullYear(), dt.getMonth() + 1, dt.getDate(), null, { time: '12:00' });
  if (b.status.year === 'UNCERTAIN' || b.status.month === 'UNCERTAIN') overMarked++;
}
ok(overMarked <= 12, `一年里因交节待定的日子很少（实测 ${overMarked} 天，12 个节各 1 天）`);

// 41. 日柱不受交节影响，也不受年柱待定牵连
ok(near.status.day === 'NOMINAL_SIDE' && near.day === '戊戌', '交节那天日柱照样确定（戊戌）');

// 42. 老资料（只有 birthday + shichen + gender）照样能算，结果跟以前一致
const legacy = f.profileOf({ birthday: '1998-05-20', shichen: 4, gender: 'f' });
ok(legacy.pillars.text === '戊寅 丁巳 丁卯 甲辰', '老资料算出的四柱跟改造前完全一致');
ok(legacy.note.includes('还没选出生地'), '老资料没有出生地，明说未校准（不替用户编时区）');
ok(legacy.time === null && legacy.ziPeriod === null, '老资料没有时间字段，不当成填过');
ok(legacy.pillars.timezone.status === 'UNRESOLVED', '老资料标成时区未校准，不假装算准了');

/* ---------- 出生地时区 / 历史夏令时 ---------- */

const tz = require('../tz');

// 43. 只用系统自带 ICU，时区表在
const zoneCount = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone').length : 0;
ok(zoneCount > 300, `系统 ICU 带 ${zoneCount} 个时区，不用引第三方库`);
ok(tz.zoneExists('Asia/Shanghai') && !tz.zoneExists('Mars/Olympus'), '认识的时区名认得出，乱写的认不出');
ok(tz.zoneOfPlace('cn') === 'Asia/Shanghai' && tz.zoneOfPlace('atlantis') === '', '地点换成时区，认不出就返回空');
ok(tz.normalizeZone(' Asia/Shanghai ') === 'Asia/Shanghai' && tz.normalizeZone('x') === '', '时区名去掉空格后校验');

// 44. 历史时区：中国 1986–1991 有夏令时，ICU 里有这段历史
ok(tz.offsetMinutesAt('Asia/Shanghai', Date.UTC(1988, 5, 15, 4)) === 540, '1988 年夏天上海是 +9 小时（历史夏令时）');
ok(tz.offsetMinutesAt('Asia/Shanghai', Date.UTC(1988, 11, 15, 4)) === 480, '1988 年冬天上海是 +8 小时');
ok(tz.offsetMinutesAt('Asia/Shanghai', Date.UTC(2024, 5, 15, 4)) === 480, '2024 年上海全年 +8（夏令时早就取消了）');

// 45. 民用钟表时间 → 绝对时刻
const u1 = tz.civilToUtc(1988, 6, 15, 12, 0, 'Asia/Shanghai');
ok(u1.status === 'UNIQUE' && tz.wallClockAt('Asia/Shanghai', u1.instants[0]).h === 12, '普通时间换算后钟表时间对得上');
const badZone = tz.civilToUtc(2024, 1, 1, 0, 0, 'Mars/Olympus');
ok(badZone.status === 'INVALID_ZONE', '乱写的时区名不会算出一个像样的结果');

// 46. 夏令时拨快那一小时：钟表上没有这一刻
ok(tz.civilToUtc(1986, 5, 4, 2, 30, 'Asia/Shanghai').status === 'NONEXISTENT', '1986-05-04 02:30 上海不存在');
ok(tz.civilToUtc(1991, 4, 14, 2, 30, 'Asia/Shanghai').status === 'NONEXISTENT', '1991-04-14 02:30 上海不存在');
ok(tz.civilToUtc(2024, 3, 10, 2, 30, 'America/New_York').status === 'NONEXISTENT', '2024-03-10 02:30 纽约不存在');

// 47. 夏令时拨回那一小时：同一个钟表时间两个时刻
const fold = tz.civilToUtc(1986, 9, 14, 1, 30, 'Asia/Shanghai');
ok(fold.status === 'MULTIPLE' && fold.instants.length === 2, '1986-09-14 01:30 上海对应两个时刻');
ok(fold.instants[1] - fold.instants[0] === 3600000, '两个时刻正好差一小时');
ok(tz.civilToUtc(2024, 11, 3, 1, 30, 'America/New_York').status === 'MULTIPLE', '2024-11-03 01:30 纽约对应两个时刻');

// 48. 区间换算：整段民用时间夹出来的绝对范围，要盖住里面所有真实时刻
const span = tz.civilSpanToUtc(1986, 5, 4, 2, 30, 2, 30, 'Asia/Shanghai');
ok(span && span.lo <= span.hi, '空档里的区间也能夹出来（不会崩）');
const span2 = tz.civilSpanToUtc(1988, 6, 15, 9, 0, 10, 59, 'Asia/Shanghai');
ok(span2.hi - span2.lo === (119 * 60000), '普通区间宽度就是这段民用时间本身');

// 49. 同一份资料，时区不同算出来的可能不同
const sh = f.baziOf(1988, 6, 15, 5, { time: '12:00', tz: 'Asia/Shanghai' });
const ny = f.baziOf(1988, 6, 15, 5, { time: '12:00', tz: 'America/New_York' });
ok(sh.timezone.offsetMinutes === 540 && ny.timezone.offsetMinutes === -240, '两地各按各的历史偏移量算');
// 四柱用的是当地钟表时间，所以同一天同一钟点、只是地方不同，四柱本来就一样。
// 时区真正影响的是「这一刻离交节多远」—— 立春那天就能看出来。
const lichunSh = f.baziOf(2024, 2, 4, 2, { time: '04:30', tz: 'Asia/Shanghai' });
const lichunNy = f.baziOf(2024, 2, 4, 2, { time: '04:30', tz: 'America/New_York' });
ok(lichunSh.year === '癸卯' && lichunNy.year === '甲辰', '立春当天同一个钟点，两地年柱不一样（按各自历史时区判断交节）');
ok(lichunSh.status.year === 'NOMINAL_SIDE' && lichunNy.status.year === 'NOMINAL_SIDE', '这两处离交节都不近，都算确定');

// 50. 没给时区时行为不变（老资料的路径）
const noTz = f.baziOf(1998, 5, 20, 4, {});
ok(noTz.text === '戊寅 丁巳 丁卯 甲辰', '不给时区时结果跟以前一致');
ok(noTz.timezone.status === 'UNRESOLVED' && noTz.timezone.offsetMinutes === null, '不给时区就标未校准，不冒充准的');

// 51. 时区名写错：不能假装算出来
const badTz = f.baziOf(1998, 5, 20, 4, { tz: 'Mars/Olympus' });
ok(badTz.text === '— — — —' && badTz.status.day === 'TIMEZONE_UNRESOLVED', '时区名写错就不给四柱，不硬算');
ok(/不认识/.test(f.profileNote(badTz)), '提示里说明时区名不认识');

// 52. 夏令时空档 / 重复：日柱时柱可能不唯一，标待定并留候选
const gap = f.baziOf(1986, 5, 4, 2, { time: '02:30', tz: 'Asia/Shanghai' });
ok(gap.timezone.status === 'GAP', '空档里的时间标成 GAP');
ok(gap.status.hour === 'UNCERTAIN' && gap.candidates.hour.length === 2, '空档里时柱两个候选都留着');
const foldB = f.baziOf(1986, 9, 14, 1, { time: '01:30', tz: 'Asia/Shanghai' });
ok(foldB.timezone.status === 'FOLD', '重复区间里的时间标成 FOLD');
ok(/两个时刻/.test(f.profileNote(foldB)), '重复区间的提示说明对应两个时刻');

// 53. 普通日子不能被这些状态误伤
const plain = f.baziOf(1988, 6, 16, 5, { time: '12:00', tz: 'Asia/Shanghai' });
ok(plain.timezone.status === 'CALIBRATED' && !plain.uncertain, '普通日子正常校准，不标待定');

// 54. 待定那一柱要把候选都写出来，不能只写挑中的那个
ok(f.pillarsText(gap).includes('癸丑/甲寅'), '空档里的时柱把两个候选都写出来（癸丑/甲寅）');
ok(f.pillarsText(plain) === plain.text, '确定的四柱文字跟 text 一致');
ok(f.pillarsText(near).includes('/'), '交节待定的月柱也把候选都写出来');
ok(!f.pillarsText(plain).includes('/'), '正常结果不出现斜杠');

/* ---------- 流日：日柱 / 十神 / 月相 / 星级 ---------- */

// 55. 日柱公式跟 baziOf 用同一套，不能出现两个实现
let dpBad = 0;
for (let i = 0; i < 300; i++) {
  const dt = new Date(2020, 0, 1 + i, 12, 0);
  const y = dt.getFullYear(), m = dt.getMonth() + 1, d = dt.getDate();
  const a1 = f.dayPillarOf(y, m, d).text;
  const b1 = f.baziOf(y, m, d, null, { time: '12:00', tz: 'Asia/Shanghai' }).day;
  if (a1 !== b1) dpBad++;
}
ok(dpBad === 0, '连续 300 天的日柱跟四柱里的日柱一致');
ok(f.dayPillarOf(1900, 1, 31).text === '甲辰', '1900-01-31 是甲辰日');
ok(f.dayPillarOf(2024, 2, 10).text === '甲辰', '2024-02-10 是甲辰日');

// 56. 十神：火日主看甲/丙/戊/庚/壬
ok(f.tenGod('火', 0) === '印星', '火日主见甲木是印星');
ok(f.tenGod('火', 2) === '比劫', '火日主见丙火是比劫');
ok(f.tenGod('火', 4) === '食伤', '火日主见戊土是食伤');
ok(f.tenGod('火', 6) === '财星', '火日主见庚金是财星');
ok(f.tenGod('火', 8) === '官杀', '火日主见壬水是官杀');
ok(f.tenGod('', 0) === null, '没五行就不瞎判十神');

// 57. 月相：拿两次真实天象校准
//     2024-04-08 的照亮只有 0.5% 左右，取整后是 1%，离 2% 只剩不到 1 个百分点。
//     所以这里同时判原始值和取整值：将来谁改了取整方式，取整那条会提醒，
//     原始值这条不会跟着翻。
const eclipse = f.moonPhaseOf(2024, 4, 8);     // 北美日全食，当天新月
const midAutumn = f.moonPhaseOf(2024, 9, 17);  // 2024 中秋，满月
const eclipseRaw = (1 - Math.cos(eclipse.phaseAngle * Math.PI / 180)) / 2 * 100;
const midAutumnRaw = (1 - Math.cos(midAutumn.phaseAngle * Math.PI / 180)) / 2 * 100;
ok(eclipse.phase === '新月' && eclipseRaw <= 1.0,
  '2024-04-08 日食当天是新月，原始照亮 ' + eclipseRaw.toFixed(3) + '%（≤1.0）');
ok(eclipse.illumination <= 1, '2024-04-08 显示取整后 ≤1%');
ok(midAutumn.phase === '满月' && midAutumnRaw >= 97,
  '2024-09-17 中秋是满月，原始照亮 ' + midAutumnRaw.toFixed(3) + '%（≥97）');
ok(midAutumn.illumination >= 97, '2024-09-17 显示取整后 ≥97%');

let moonBad = 0;
const phaseSeen = new Set();
for (let i = 0; i < 400; i++) {
  const dt = new Date(2026, 0, 1 + i, 12, 0);
  const mm = f.moonPhaseOf(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
  if (!Number.isInteger(mm.illumination) || mm.illumination < 0 || mm.illumination > 100) moonBad++;
  if (!mm.sign || !mm.sign.key || !mm.sign.name) moonBad++;
  if (i < 30) phaseSeen.add(mm.phase);
}
ok(moonBad === 0, '连续 400 天的月相都规范（照亮 0～100 整数、带星座）');
ok(phaseSeen.size >= 6, '30 天内至少能看到 6 种月相');

// 58. 星级：只在 3～5 之间，分布不能一边倒
function starsSpread(el) {
  const cnt = { 3: 0, 4: 0, 5: 0 };
  const lv = new Set();
  for (let i = 0; i < 400; i++) {
    const dt = new Date(2026, 0, 1 + i, 12, 0);
    const y = dt.getFullYear(), m = dt.getMonth() + 1, d = dt.getDate();
    const dp = f.dayPillarOf(y, m, d);
    const my = el || f.BRANCH_ELEMENT[dp.branch];
    const g = f.tenGod(my, dp.stem);
    const mm = f.moonPhaseOf(y, m, d);
    const s = f.starsOf(g, mm);
    cnt[s] = (cnt[s] || 0) + 1;
    lv.add(f.levelOf(s, mm.waxing));
  }
  return { cnt, lv };
}
let starBad = 0;
for (const el of [null, '木', '火', '土', '金', '水']) {
  const { cnt, lv } = starsSpread(el);
  if (Object.keys(cnt).some((k) => Number(k) < 3 || Number(k) > 5)) starBad++;
  // 55 是回归阈值，不是产品期望值：只用来抓「星级严重塌缩」这种明显故障。
  // 实测 2020–2030 全部 3619 个 400 天窗口，3 星最少 62 天，留 7 天余量。
  if (cnt[3] < 55 || cnt[3] > 180) starBad++;
  if (cnt[4] < 160 || cnt[4] > 280) starBad++;    // 40%～70%
  if (cnt[5] < 20 || cnt[5] > 100) starBad++;     // 5%～25%
  if (lv.size < 5) starBad++;
}
ok(starBad === 0, '通用版和五行日主各扫 400 天：星级都在 3～5，五档都出现过');

// 59. 五档名字的对应关系
ok(f.levelOf(5, true) === '轻快' && f.levelOf(5, false) === '轻快', '5 星是轻快');
ok(f.levelOf(4, true) === '不错' && f.levelOf(4, false) === '平稳', '4 星分「不错 / 平稳」');
ok(f.levelOf(3, true) === '慢一点' && f.levelOf(3, false) === '缓一缓', '3 星分「慢一点 / 缓一缓」');

// 60. 十神词库：每组都有料、宜忌不打架、没有吓人的词
const SCARY2 = ['凶', '大凶', '破财', '血光', '灾', '克夫', '克妻', '必死', '绝症', '注定', '一定会', '肯定不', '破相', '犯太岁'];
let poolBad = 0;
for (const god of Object.keys(f.TG_POOLS)) {
  const p = f.TG_POOLS[god];
  if (!Array.isArray(p.good) || !Array.isArray(p.bad)) { poolBad++; continue; }
  if (p.good.length < 6 || p.bad.length < 6) poolBad++;
  if (new Set(p.good).size !== p.good.length) poolBad++;
  if (new Set(p.bad).size !== p.bad.length) poolBad++;
  if (p.good.some((x) => p.bad.includes(x))) poolBad++;
  if ([...p.good, ...p.bad].some((x) => SCARY2.some((w) => x.includes(w)))) poolBad++;
}
ok(poolBad === 0, '五组十神词库都有至少 6 条、不重复、宜忌不打架、用词温和');

// 61. 相邻两天不会撞词：连扫 365 天，宜和忌各自都不许重叠
function adjacentBad(profOpt) {
  let bad = 0;
  let prev = null;
  for (let i = 0; i < 365; i++) {
    const r = f.readingOf(new Date(2026, 0, 1 + i, 12, 0), profOpt);
    if (r.good.length !== 2 || r.bad.length !== 2) bad++;
    if (new Set(r.good).size !== 2 || new Set(r.bad).size !== 2) bad++;
    if (r.good.some((x) => r.bad.includes(x))) bad++;
    if (prev) {
      if (r.good.some((x) => prev.good.includes(x))) bad++;
      if (r.bad.some((x) => prev.bad.includes(x))) bad++;
    }
    prev = { good: r.good, bad: r.bad };
  }
  return bad;
}
ok(adjacentBad({ birthday: '2000-09-16', shichen: 8, gender: 'f' }) === 0,
  '有资料时连扫 365 天：宜忌各两条，相邻两天不重复');
ok(adjacentBad(undefined) === 0, '通用版连扫 365 天：宜忌各两条，相邻两天不重复');

// 62. 解读里带上了新字段
const rLiuri = f.readingOf(new Date(2026, 10, 12, 12, 0), { birthday: '2000-09-16', shichen: 8, gender: 'f' });
ok(rLiuri.dayPillar && rLiuri.dayPillar.text === '庚寅', '解读里带今日干支（庚寅）');
ok(rLiuri.tenGod === '财星' && rLiuri.tenGodBasis === 'natal', '解读里带十神（丁火见庚金是财星）');
// 星级不再是「这一天固定几颗」，而是这一天 + 这个人合起来算的。
// 2026-11-12 的干支是庚寅，对这位丁火日主来说是财星，月相蛾眉月 ——
// 光看日子是 4 星；但处女座（土）遇上庚金日（土生金＝我生）要耗神，减一星，
// 落到 3 星「慢一点」。
ok(f.starsOf('财星', rLiuri.moon, 0) === 4, '只看日子和月相，2026-11-12 是 4 星');
ok(rLiuri.starBonus === -1 && rLiuri.stars === 3 && rLiuri.level === '慢一点',
  '同一天，处女座（土）遇庚金日是我生，耗神减一星，落到 3 星「慢一点」');
ok(rLiuri.basis.some((it) => it.k === '星座五行' && it.v.includes('减 1 星')),
  '依据里说清楚星座五行减了一颗星');
ok(rLiuri.basis.some((it) => it.group === '星级' && it.k === '结果' && it.v.startsWith('3 星')),
  '依据里把星级拆开，能对着数字验算');
ok(rLiuri.moon && rLiuri.moon.phase === '蛾眉月', '解读里带月相（蛾眉月）');
ok(rLiuri.moon.sign.name === '射手座', '解读里带月亮星座（射手座）');
ok(rLiuri.moon.waxing === true, '蛾眉月是渐盈的');

const rGenericLiuri = f.readingOf(new Date(2026, 10, 12, 12, 0));
ok(rGenericLiuri.tenGodBasis === 'dayBranch' && rGenericLiuri.tenGod, '通用版按日支判十神，并标出来源');
ok(rGenericLiuri.moon && rGenericLiuri.moon.phase, '通用版也有月相');

// 63. 没有资料时宜忌退回通用词库，不能崩
ok(rGenericLiuri.good.every((x) => f.GOOD.includes(x)), '通用版的宜来自通用词库');
ok(rGenericLiuri.bad.every((x) => f.BAD.includes(x)), '通用版的忌来自通用词库');

/* ---------- MBTI / 生肖 ---------- */

// 64. MBTI 只认这 16 个，其余当没填
ok(f.MBTI_NAMES.INTJ === '建筑师' && f.MBTI_NAMES.ESFP === '表演者', '16 型中文名都在（INTJ 建筑师 / ESFP 表演者）');
ok(Object.keys(f.MBTI_NAMES).length === 16, '一共 16 型');
ok(f.normalizeMbti('infj') === 'INFJ', '小写也认，统一成大写');
ok(f.normalizeMbti('  Intj ') === 'INTJ', '前后空格不算数');
ok(f.normalizeMbti('XXXX') === '' && f.normalizeMbti('') === '' && f.normalizeMbti(null) === '',
  '乱填 / 空 / 没传，一律当没填，不替用户猜');

// 65. 八个维度每个都有名字和两条宜、两条忌
//     类型不再单独成段，所以这里不再要求每个字母自带一整段运势文案；
//     每个字母跟今天合不合拍看 MBTI_LIKES（见下面第 74 项）。
let dimBad = 0;
for (const ch of Object.keys(f.MBTI_DIMS)) {
  const d = f.MBTI_DIMS[ch];
  if (!d.name) dimBad++;
  if (d.good.length !== 2 || d.bad.length !== 2) dimBad++;
  if (d.good.some((x) => d.bad.includes(x))) dimBad++;
}
ok(Object.keys(f.MBTI_DIMS).length === 8 && dimBad === 0,
  'E/I、S/N、T/F、J/P 八个维度都有名字、两条宜、两条忌，且宜忌不打架');
ok(Object.keys(f.MBTI_LIKES).length === 8
  && Object.values(f.MBTI_LIKES).every((v) => v.length > 0 && v.every((g) => f.GOD_FLAVOR[g])),
  '八个字母各自写明了「吃哪几种今日节奏」，且都对得上真实存在的十神');

// 66. 生肖 12 个都有，宜忌也不打架
//     每个属相至少留四条：宜忌每天挑两条，池子不足四条相邻两天一定撞（见 pairAt）。
//     剔掉跟基础词库重了的之后，也得还剩四条。
let zBad = 0;
for (const z of Object.keys(f.ZODIAC_TIPS)) {
  const t = f.ZODIAC_TIPS[z];
  if (!t.line || t.good.length < 4 || t.bad.length < 4) zBad++;
  if (t.good.some((x) => t.bad.includes(x))) zBad++;
  const p = f.personalPools('', z);
  if (p.good.length < 4 || p.bad.length < 4) zBad++;
}
ok(Object.keys(f.ZODIAC_TIPS).length === 12 && zBad === 0,
  '十二生肖都有今日提醒，剔掉重词后宜忌仍各剩至少四条，且不打架');

// 67. 私人词库跟「宜忌真正会用到的那几个池子」完全不重 ——
//     这是「相邻两天不撞词」能成立的前提。
//     星座的 good/bad 不算在内：那两组只用来挑幸运色数字，从来没进过宜忌。
const BASE_ALL = new Set([...f.GOOD, ...f.BAD]);
for (const p of Object.values(f.TG_POOLS)) {
  p.good.forEach((x) => BASE_ALL.add(x));
  p.bad.forEach((x) => BASE_ALL.add(x));
}
let poolOverlap = 0;
const ALL_TYPES = Object.keys(f.MBTI_NAMES);
for (const t of ALL_TYPES) {
  const p = f.personalPools(t, '虎');
  if (p.good.some((x) => BASE_ALL.has(x)) || p.bad.some((x) => BASE_ALL.has(x))) poolOverlap++;
  if (p.good.some((x) => p.bad.includes(x))) poolOverlap++;
  if (new Set(p.good).size !== p.good.length || new Set(p.bad).size !== p.bad.length) poolOverlap++;
}
ok(poolOverlap === 0, '16 型 × 生肖的私人词库都不跟基础词库重词，自己也不重复');

/* 68. 星级是「合起来算」的，不是各算各的。
   先把几张小表的规则本身测死，再看它们对星级的影响是不是有边界。 */

// 68a. 星座五行跟今日日干五行，五种关系都要判得对
ok(f.relationOf('土', '土') === '同', '同为土 → 同');
ok(f.relationOf('土', '火') === '生我', '火生土 → 生我（得助）');
ok(f.relationOf('土', '金') === '我生', '土生金 → 我生（耗神）');
ok(f.relationOf('土', '水') === '我克', '土克水 → 我克（费力但拿得住）');
ok(f.relationOf('土', '木') === '克我', '木克土 → 克我（有压力）');
ok(f.relationOf('', '火') === '' && f.relationOf('土', '') === '', '缺一样就判不出来，不硬编一个关系');

// 68b. 性格跟今日节奏合不合拍，按四个字母里有几个吃这套来算
const mINFJ = f.mbtiMatchOf('INFJ', '印星');   // I✓ N✓ F✗ J✓
ok(mINFJ.count === 3 && mINFJ.tone === 'good', 'INFJ 遇印星：三个字母吃这套，算合拍');
const mISTJ = f.mbtiMatchOf('ISTJ', '官杀');   // I✗ S✓ T✓ J✓
ok(mISTJ.count === 3 && mISTJ.tone === 'good', 'ISTJ 遇官杀：三个字母吃这套，算合拍');
const mENFP = f.mbtiMatchOf('ENFP', '印星');   // E✗ N✓ F✗ P✗
ok(mENFP.count === 1 && mENFP.tone === 'bad', 'ENFP 遇印星：只有一个字母吃这套，算不太合拍');
ok(f.mbtiMatchOf('', '印星') === null, '没选类型就没有合不合拍这回事');

/* 68b-2. 这张表不能偏心。
   每种十神恰好被四个维度里各一个字母喜欢（E/S/F/P、I/N/T/J、E/N/F/P、I/S/T/J、E/S/T/J），
   所以任何类型遇上任何一天，都是「四个维度里对上了几个」，最多 4 最少 0。
   不这么排的话，会出现某个类型一年里大半时间都是「不合拍」，看着像在骂人。 */
const LIKE_GROUPS = {
  比劫: 'EFPS', 印星: 'IJNT', 食伤: 'EFNP', 财星: 'IJST', 官杀: 'EJST',
};
let likesBad = 0;
for (const g of Object.keys(f.GOD_FLAVOR)) {
  const got = Object.keys(f.MBTI_LIKES).filter((c) => f.MBTI_LIKES[c].includes(g)).sort().join('');
  if (got !== LIKE_GROUPS[g].split('').sort().join('')) likesBad++;
}
ok(likesBad === 0, '五种十神各自恰好被四个维度的字母喜欢，16 型不会被系统性亏待');
let toneCount = { good: 0, bad: 0, mid: 0 };
for (const t of ALL_TYPES) {
  for (const g of Object.keys(f.GOD_FLAVOR)) {
    const m = f.mbtiMatchOf(t, g);
    toneCount[m.tone || 'mid']++;
  }
}
ok(toneCount.good > 0 && toneCount.bad > 0 && toneCount.mid > 0,
  '16 型 × 5 种十神：合拍 / 不合拍 / 一般三种都有（' + JSON.stringify(toneCount) + '）');
ok(toneCount.good === toneCount.bad, '合拍和不合拍的格子数一样多，不偏向哪一类人');

// 68c. 加减分的上下限：星座最多 ±1，夹在 ±2 之内
ok(f.personalStarOf('生我', null) === 1 && f.personalStarOf('克我', null) === -1, '星座：生我 +1、克我 -1');
ok(f.personalStarOf('我生', null) === -1 && f.personalStarOf('我克', null) === 0 && f.personalStarOf('同', null) === 0,
  '星座：我生 -1，我克和同不加不减');
// 2.0.6 起性格不再进星级：第二个参数传什么都不该改变结果
ok(f.personalStarOf('', { tone: 'good' }) === 0 && f.personalStarOf('', { tone: 'bad' }) === 0,
  '性格不再加减星级：合拍 / 不合拍都返回 0');
ok(f.personalStarOf('生我', { tone: 'bad' }) === 1 && f.personalStarOf('克我', { tone: 'good' }) === -1,
  '传了性格也不改星座那一项（生我仍是 +1、克我仍是 -1）');

// 68d. 选了性格类型，星级完全不变 —— 性格只影响文案，不参与加减
const starOpt = { birthday: '1998-05-20', shichen: 8, gender: 'f' };
let starDiffDays = 0;
for (let i = 0; i < 120; i++) {
  const d = new Date(2026, 0, 1 + i, 12, 0);
  const base = f.fortuneOf(d, starOpt);
  for (const t of ALL_TYPES) {
    const x = f.fortuneOf(d, { ...starOpt, mbti: t });
    if (x.stars !== base.stars) starDiffDays++;
  }
}
ok(starDiffDays === 0, '选不选性格类型、选哪一型，星级都一样（16 型 × 120 天全等）');

// 68e. 换个性别不影响星级 —— 性别只决定感情那条看夫星还是妻星
let genderStarDiff = 0;
for (let i = 0; i < 120; i++) {
  const d = new Date(2026, 0, 1 + i, 12, 0);
  const fem = f.fortuneOf(d, { ...starOpt, gender: 'f' });
  const male = f.fortuneOf(d, { ...starOpt, gender: 'm' });
  if (fem.stars !== male.stars) genderStarDiff++;
}
ok(genderStarDiff === 0, '性别不参与算星级，只改感情那一条的说法');
ok(f.GENDER_STAR.f === '官杀' && f.GENDER_STAR.m === '财星', '女命看官杀、男命看财星，按八字的老规矩');

// 68e-2. 星座这边也不能偏心：任何一个星座，一年里五种关系都摊得开，
//        不会出现「你这份星座天天都跟今天相冲」。
let signFairBad = 0;
for (const md of ['01-20', '02-20', '03-20', '04-20', '05-20', '06-20',
  '07-20', '08-20', '09-20', '10-20', '11-20', '12-20']) {
  const rel = {};
  for (let i = 0; i < 365; i++) {
    const x = f.fortuneOf(new Date(2026, 0, 1 + i, 12, 0), { birthday: '1998-' + md });
    rel[x.basis.relation] = (rel[x.basis.relation] || 0) + 1;
  }
  // 五种关系都该出现，且每种都在 40～110 天之间（约五分之一，留足浮动）
  for (const r of ['同', '生我', '我生', '我克', '克我']) {
    if (!(rel[r] >= 40 && rel[r] <= 110)) signFairBad++;
  }
}
ok(signFairBad === 0, '12 星座各看一年：五种五行关系都摊得开，没有哪个星座总被压一头');

// 68f. 12 星座 × 16 型 × 60 天：不管怎么组合，星级都不许跑出 3～5
const SIGN_BDAYS = ['1998-01-20', '1998-02-20', '1998-03-20', '1998-04-20',
  '1998-05-20', '1998-06-20', '1998-07-20', '1998-08-20',
  '1998-09-20', '1998-10-20', '1998-11-20', '1998-12-20'];
let rangeBad = 0;
for (const bday of SIGN_BDAYS) {
  for (const t of ALL_TYPES) {
    for (let i = 0; i < 60; i++) {
      const x = f.fortuneOf(new Date(2026, 0, 1 + i, 12, 0), { birthday: bday, mbti: t, gender: 'f' });
      if (x.stars < 3 || x.stars > 5) rangeBad++;
      if (!x.level) rangeBad++;
    }
  }
}
ok(rangeBad === 0, '12 星座 × 16 型 × 60 天：星级始终在 3～5，等级都有');

// 69. 只选 MBTI、没填生日，也能出运势（但没有生肖和八字）
const mbtiOnly = f.fortuneOf(new Date(2026, 10, 13, 12, 0), { mbti: 'INFJ' });
ok(mbtiOnly.mbti === 'INFJ', '只填 MBTI 也算有资料');
ok(mbtiOnly.profile === null && mbtiOnly.sign === null, '没填生日就不编生肖和星座');
ok(mbtiOnly.good.length === 2 && mbtiOnly.bad.length === 2 && mbtiOnly.stars >= 3 && mbtiOnly.stars <= 5,
  '只填 MBTI 时宜忌、星级都正常');

// 70. 同一份资料 + 同一个类型，结果固定；大小写不同也是同一份
const mbtiA = f.fortuneOf(new Date(2026, 10, 13, 12, 0), { mbti: 'infj' });
ok(JSON.stringify(mbtiA) === JSON.stringify(mbtiOnly), 'MBTI 大小写不同，结果完全一样');
const junkMbti = f.fortuneOf(new Date(2026, 10, 13, 12, 0), { mbti: 'ABCD' });
const noMbti = f.fortuneOf(new Date(2026, 10, 13, 12, 0), {});
ok(JSON.stringify(junkMbti) === JSON.stringify(noMbti), '认不出的类型等同于没填');

// 71. 私人词库不是天天用，但确实会用上
let personalDays = 0;
for (let i = 0; i < 365; i++) {
  const d = new Date(2026, 0, 1 + i, 12, 0);
  const p = f.personalPools('INFJ', '虎');
  const x = f.fortuneOf(d, { birthday: '1998-05-20', mbti: 'INFJ' });
  if (x.good.some((w) => p.good.includes(w))) personalDays++;
}
ok(personalDays > 30 && personalDays < 300,
  '私人词库隔几天用一次，不天天用（365 天里用了 ' + personalDays + ' 天）');

// 72. 带上 MBTI 之后，相邻两天仍然不撞词（16 型全扫一遍）
function adjacentBadMbti(opt) {
  let bad = 0;
  let prev = null;
  for (let i = 0; i < 400; i++) {
    const r = f.readingOf(new Date(2026, 0, 1 + i, 12, 0), opt);
    if (r.good.length !== 2 || r.bad.length !== 2) bad++;
    if (new Set(r.good).size !== 2 || new Set(r.bad).size !== 2) bad++;
    if (r.good.some((x) => r.bad.includes(x))) bad++;
    if (prev) {
      if (r.good.some((x) => prev.good.includes(x))) bad++;
      if (r.bad.some((x) => prev.bad.includes(x))) bad++;
    }
    prev = { good: r.good, bad: r.bad };
  }
  return bad;
}
let allTypeBad = 0;
for (const t of ALL_TYPES) allTypeBad += adjacentBadMbti({ mbti: t });
ok(allTypeBad === 0, '16 型各扫 400 天：宜忌各两条，相邻两天不重复');
ok(adjacentBadMbti({ birthday: '1998-05-20', shichen: 8, gender: 'f', mbti: 'INFJ' }) === 0,
  '生日 + MBTI 一起用时，相邻两天也不重复');

// 72b. 只填生日（有生肖、没 MBTI）的人：生肖词库也真的用得上，且不撞词。
//      生肖按农历年推，挑 12 个不同农历年的生日把 12 个属相都覆盖到。
const ZODIAC_BDAYS = {
  鼠: '1996-06-01', 牛: '1997-06-01', 虎: '1998-06-01', 兔: '1999-06-01',
  龙: '2000-06-01', 蛇: '2001-06-01', 马: '2002-06-01', 羊: '2003-06-01',
  猴: '2004-06-01', 鸡: '2005-06-01', 狗: '2006-06-01', 猪: '2007-06-01',
};
let zodiacCovered = 0;
let zodiacBad = 0;
let zodiacUnused = [];
for (const [animal, bday] of Object.entries(ZODIAC_BDAYS)) {
  const probe = f.fortuneOf(new Date(2026, 5, 1, 12, 0), { birthday: bday });
  if (!probe.profile || probe.profile.zodiac !== animal) continue;   // 农历年跨了公历年，只算真正对上的
  zodiacCovered++;
  const pool = f.personalPools('', animal);
  let used = 0;
  for (let i = 0; i < 200; i++) {
    const d = new Date(2026, 0, 1 + i, 12, 0);
    const x = f.fortuneOf(d, { birthday: bday });
    if (x.good.some((w) => pool.good.includes(w)) || x.bad.some((w) => pool.bad.includes(w))) used++;
  }
  if (used === 0) zodiacUnused.push(animal);
  zodiacBad += adjacentBadMbti({ birthday: bday });
}
ok(zodiacCovered >= 10, '拿 12 个不同年份的生日覆盖到了 ' + zodiacCovered + ' 个属相');
ok(zodiacUnused.length === 0,
  '只填生日的人，生肖词库真的会用上（没被用到的属相：' + (zodiacUnused.join('、') || '无') + '）');
ok(zodiacBad === 0, '只填生日时，各属相连扫 400 天相邻两天都不重复');

// 72c. 混搭以后内容不会太单调：同一份资料看一年，宜忌不能总是那么两三组
const variety = new Set();
for (let i = 0; i < 365; i++) {
  const x = f.fortuneOf(new Date(2026, 0, 1 + i, 12, 0), { birthday: '1998-06-01' });
  variety.add(x.good.join('|') + '//' + x.bad.join('|'));
}
ok(variety.size > 40, '一年下来宜忌组合有变化（出现 ' + variety.size + ' 种）');

// 73. 解读里带类型名，并且给出一张「今日依据」
const rMbti = f.readingOf(new Date(2026, 10, 13, 12, 0), { mbti: 'INFJ' });
ok(rMbti.mbti === 'INFJ' && rMbti.mbtiName === '提倡者', '解读里带类型和中文名（INFJ 提倡者）');
ok(Array.isArray(rMbti.basis) && rMbti.basis.length > 0, '解读里带「今日依据」');
ok(rMbti.basis.every((it) => it.k && it.v), '依据每一条都有名字和内容，页面直接照着列');
// 今日干支那一行只报干支事实，不再带十神推断（2.0.6 起）
ok(rMbti.basis.some((it) => it.k === '今日干支' && it.v.startsWith(rMbti.dayPillar.text)),
  '依据里有今日干支，且只报干支事实');
ok(!rMbti.basis.some((it) => it.k === '今日干支' && it.v.includes('判成「')),
  '今日干支那行不再写「判成某某十神」');
ok(rMbti.basis.some((it) => it.k === '性格类型' && it.v.startsWith('INFJ 提倡者')), '依据里写明性格类型，并说今天合不合拍');
ok(rMbti.basis.some((it) => it.k === '月相'), '依据里有月相');
ok(!rMbti.basis.some((it) => it.k === '星座五行' || it.k === '生肖' || it.k === '日主'),
  '没填生日时，依据里不出现星座、生肖、日主 —— 没算的不装作算过');
const rNoMbti = f.readingOf(new Date(2026, 10, 13, 12, 0), {});
ok(rNoMbti.mbti === '' && rNoMbti.mbtiName === '', '没选类型时这两个字段是空的');
ok(!rNoMbti.basis.some((it) => it.k === '性格类型'), '没选类型时依据里也不出现性格类型');
ok(rNoMbti.mbtiDims === undefined, '四个维度的旧字段已经去掉了，不留两套说法');

// 73b. 资料填全时，依据里每一样都列出来，加减星也说清楚
const fullOpt = { birthday: '1998-05-20', shichen: 8, gender: 'f', mbti: 'INFJ' };
const rFull = f.readingOf(new Date(2026, 10, 13, 12, 0), fullOpt);
const basisKeys = rFull.basis.map((it) => it.k);
ok(['今日干支', '星座五行', '生肖', '日主', '性格类型', '性别', '月相'].every((k) => basisKeys.includes(k)),
  '资料填全时，依据里七项齐全（干支 / 星座 / 生肖 / 日主 / 性格 / 性别 / 月相）');
const genderRow = rFull.basis.find((it) => it.k === '性别').v;
ok(genderRow.startsWith('女 · 感情那条看官杀（夫星）') && /今天是(比劫|印星|食伤|财星|官杀)/.test(genderRow),
  '女命依据里写「感情看官杀（夫星）」，并说今天走没走到');
const rMale = f.readingOf(new Date(2026, 10, 13, 12, 0), { ...fullOpt, gender: 'm' });
ok(rMale.basis.find((it) => it.k === '性别').v.startsWith('男 · 感情那条看财星（妻星）'),
  '男命依据里写「感情看财星（妻星）」');
ok(typeof rFull.starBonus === 'number' && Math.abs(rFull.starBonus) <= 2, '依据里带个人加减，范围 ±2');
ok(rFull.starParts && rFull.starParts.stars === rFull.stars
  && rFull.starParts.base === 4
  && rFull.starParts.personal === rFull.starBonus,
  '星级拆开的那份跟最终星级、个人加减都对得上');
ok(rFull.basis.some((it) => it.group === '星级' && it.k === '算法'
  && it.v.includes('基础 4') && it.v.includes('= ' + rFull.starParts.raw)),
  '依据里把算式摆出来（基础 4 · 月相 · 十神 · 星座 = 合计）');
ok(f.readingOf(new Date(2026, 10, 13, 12, 0), {}).starBonus === 0,
  '通用版没有个人加减，不凭空加分');

// 73b-2. 依据要「看得懂」：行话后面都有人话，星级能对着数字验算。
//        这一块是照着「今日依据太奇怪」改的，别再退回去。
const groups = [...new Set(rFull.basis.map((it) => it.group))];
ok(groups.join('|') === '今天这天|你这边|星级', '依据分三组，顺序是今天这天 → 你这边 → 星级');
ok(rFull.basis.every((it) => it.group && it.k && it.v), '每一行都归了组，名字和内容都不缺');

// 十神那张表还在（宜忌和文案用得上），但 2.0.6 起不再往「今日干支」行里塞：
// 那一行只报干支事实，十神是推断，不摆在「今天这天」里。
ok(Object.keys(f.GOD_GLOSS).length === 5
  && Object.values(f.GOD_GLOSS).every((s) => s && s.length >= 8), '五种十神的白话表还在，没被删掉');
let glossLeak = 0;
for (let i = 0; i < 60; i++) {
  const x = f.readingOf(new Date(2026, 0, 1 + i, 12, 0), fullOpt);
  const row = x.basis.find((it) => it.k === '今日干支');
  if (row.v.includes(f.GOD_GLOSS[x.tenGod])) glossLeak++;
}
ok(glossLeak === 0, '60 天里干支那一行都不再带十神的白话解释');

// 星座五行要把「谁生谁」说清楚，不是只甩一个「我生」
const signRow = rFull.basis.find((it) => it.k === '星座五行').v;
ok(/今天的日干属(土|金|木|水|火)，(土|金|木|水|火)(生|克)(土|金|木|水|火)/.test(signRow)
  || signRow.includes('跟今天同是'), '星座五行那行写明五行之间谁生谁、谁克谁');
ok(signRow.includes('五行属'), '星座五行那行带上自己的五行');
ok(f.RELATION_PLAIN && Object.keys(f.RELATION_PLAIN).length === 5
  && Object.values(f.RELATION_PLAIN).every((s) => s && s.length >= 5), '五种关系都有白话说法');

// 性格要说清楚哪几个维度吃这套，而不是只给一个「合拍」
const mbtiRow = rFull.basis.find((it) => it.k === '性格类型').v;
ok(/四个维度里 \d 个吃今天的节奏（|四个维度全吃|四个维度都不太吃/.test(mbtiRow),
  '性格那行写清四个维度里中几个');
ok(/内向|直觉|判断|情感/.test(mbtiRow), '性格那行点出是哪些维度对上了（用中文名，不甩字母）');
// 全中 / 全不中不能写成「四个维度里 4 个（四个都）」这种绕口的话
let mbtiWordingBad = 0;
const seenCounts = new Set();
for (const t of ALL_TYPES) {
  for (let i = 0; i < 30; i++) {
    const row = f.readingOf(new Date(2026, 0, 1 + i, 12, 0), { ...fullOpt, mbti: t })
      .basis.find((it) => it.k === '性格类型').v;
    seenCounts.add(t + ':' + (/四个维度全吃/.test(row) ? 4 : /四个维度都不太吃/.test(row) ? 0
      : (row.match(/四个维度里 (\d) 个/) || [])[1]));
    if (/（[^）]*四个都/.test(row) || /里 4 个/.test(row) || /里 0 个/.test(row)) mbtiWordingBad++;
  }
}
ok(mbtiWordingBad === 0, '16 型里全中和全不中的，都用了单独的说法，不写「里 4 个 / 里 0 个」');
ok(seenCounts.size >= 3, '16 型扫下来，中 0 个、中间、全中三种说法都出现过');

// 生肖那行要说清宜忌到底是不是从自己的词库里挑的
let zodiacRowBad = 0;
let poolSaid = 0;
for (let i = 0; i < 120; i++) {
  const x = f.readingOf(new Date(2026, 0, 1 + i, 12, 0), fullOpt);
  const row = x.basis.find((it) => it.k === '生肖');
  if (!row || !/今天(宜忌各有一条是从你的|按流日十神挑)/.test(row.v)) zodiacRowBad++;
  if (row && row.v.includes('各有一条')) poolSaid++;
}
ok(zodiacRowBad === 0, '生肖那行说清今天的宜忌是不是掺了自己的词');
ok(poolSaid > 0, '确实有日子用上了私人词库，不是永远写「按流日挑」（120 天里 ' + poolSaid + ' 天）');

// 星级那行能对着数字验算：基础 + 月相 + 十神 + 星座 = 原始分（性格 2.0.6 起不进星级）
const algoRow = rFull.basis.find((it) => it.group === '星级' && it.k === '算法').v;
const nums = (algoRow.match(/[+-]\d+/g) || []).reduce((s, t) => s + Number(t), 0);
ok(4 + nums === rFull.starParts.raw, '星级算式里的加减加起来，正好等于原始分');
ok(!algoRow.includes('性格'), '个性化版算式里没有「性格」这一项');
ok(rFull.basis.find((it) => it.group === '星级' && it.k === '结果').v
  === rFull.stars + ' 星「' + rFull.level + '」', '结果那行跟最终星级、等级一字不差');

// 月相那行要说清照亮多少、加没加星
const moonRow = rFull.basis.filter((it) => it.k === '月相').map((it) => it.v);
ok(moonRow.some((v) => /照亮约 \d+%/.test(v)), '月相那行带照亮比例');
ok(moonRow.some((v) => /(加 1 星|减 1 星|不加减)/.test(v)), '月相那行说清对星级做了什么');

// 夹到 3～5 边界时要说明白，不能悄悄改数
let clampShown = 0;
for (let i = 0; i < 365; i++) {
  const x = f.readingOf(new Date(2026, 0, 1 + i, 12, 0), fullOpt);
  if (!x.starParts.clamped) continue;
  const v = x.basis.find((it) => it.group === '星级' && it.k === '算法').v;
  if (v.includes('超出 3～5，按')) clampShown++;
}
ok(clampShown > 0, '一年里确实有被夹到边界的日子，且都写明了（' + clampShown + ' 天）');

// 通用版没有星座和性格，算式里就不该出现这两项
const genericAlgo = f.readingOf(new Date(2026, 0, 1, 12, 0), {})
  .basis.find((it) => it.group === '星级' && it.k === '算法').v;
ok(!genericAlgo.includes('星座') && !genericAlgo.includes('性格'),
  '通用版的算式里不出现没填的星座和性格');
// 通用版没有日主，十神是推出来的，不进星级也不进算式（2.0.6 起）
ok(!genericAlgo.includes('十神'),
  '通用版的算式里不出现十神（没有日主，不拿推断值加减星）');

// 73b-3. 三种「资料缺一块」要各说各的话，不能一律写成「没填生日」：
//         什么都没填 / 填了生日但没填时辰（日主定不下来）/ 资料齐全。
const noBirth = f.readingOf(new Date(2026, 10, 13, 12, 0), {});
const noHour = f.readingOf(new Date(2026, 10, 13, 12, 0), { birthday: '1998-05-20' });
const noBirthRow = noBirth.basis.find((it) => it.k === '今日干支').v;
const noHourRow = noHour.basis.find((it) => it.k === '今日干支').v;
// 2.0.6 起干支那行只报干支，没填生日就只剩干支本身，不再解释怎么推的十神
ok(noBirthRow === noBirth.dayPillar.text, '什么都没填时，干支那行只报干支，不编推断');
ok(noHourRow.includes('日主还没定下来（缺出生时间）'),
  '填了生日但没填时辰时，说「日主还没定下来、缺出生时间」，不冒充没填生日');
ok(!noHour.basis.some((it) => it.k === '日主'), '日主定不下来时，依据里不列日主那一行');
const badZoneRead = f.readingOf(new Date(2026, 10, 13, 12, 0), { birthday: '1998-05-20', shichen: 4, tz: 'Not/AZone' });
ok(badZoneRead.basis.find((it) => it.k === '今日干支').v.includes('日主还没定下来（出生地时区名不认识）'),
  '时区名填错时，缺的是时区不是时辰，依据里照实说');
ok(rFull.basis.some((it) => it.k === '日主'), '资料齐全时才列日主');

// 73c. 合起来看：同一份资料，几个人的说法确实不同
const baseSame = f.readingOf(new Date(2026, 10, 13, 12, 0), fullOpt);
const otherSign = f.readingOf(new Date(2026, 10, 13, 12, 0), { ...fullOpt, birthday: '1998-08-20' });
ok(baseSame.overall !== otherSign.overall, '换星座，整体那段话跟着变');
// 换性格类型要看一段时间，不能只押一天：性格只影响「抽哪句补充句」，
// 某一天恰好两句都没抽到是正常概率（单看 2026-11-13 就是这样），
// 押在单日上会时红时绿。改成固定 60 天窗口，至少有一天变了就算数。
let mbtiTouched = 0;
for (let i = 0; i < 60; i++) {
  const dt = new Date(2026, 0, 1 + i, 12, 0);
  const infj = f.readingOf(dt, fullOpt);
  const estp = f.readingOf(dt, { ...fullOpt, mbti: 'ESTP' });
  if (infj.overall !== estp.overall || infj.career !== estp.career) mbtiTouched++;
}
ok(mbtiTouched > 0, '换性格类型，解读也跟着变（不是只换个名字）：60 天里 ' + mbtiTouched + ' 天有变化');
ok(baseSame.love !== rMale.love, '换性别，感情那条说法不一样（夫星 / 妻星）');

// 73d. 感情那条不能把事业 / 财运那套话串进来 ——
//      「一个人把事做完」放感情里就变成「别理对方」，读着不像话。
const WORK_TASTE = ['一个人把事做完', '把分工说清楚', '把标准说清楚', '把待办排个序',
  '按步骤走', '按熟悉的流程来', '别急着改流程', '按预算来'];
let loveLeak = 0;
for (const t of ALL_TYPES) {
  for (let i = 0; i < 90; i++) {
    const x = f.readingOf(new Date(2026, 0, 1 + i, 12, 0), { birthday: '1998-05-20', shichen: 4, gender: 'f', mbti: t });
    if (WORK_TASTE.some((w) => x.love.includes(w))) loveLeak++;
  }
}
ok(loveLeak === 0, '16 型 × 90 天：感情那条不会串进工作味的话');
ok(Object.keys(f.MBTI_LOVE).length === 4 && Object.values(f.MBTI_LOVE).every((s) => s.includes('感情上')),
  '感情专用的那几句，每句都点明是在说感情');

/* ---------- 日主可靠性（P0-A / A-1）---------- */

// 74. 日主认不认：只看「字段非空」不够，'未知'、{} 这类都会被当成有值
const dmSet = f.DAY_MASTER_SET;
ok(dmSet instanceof Set && dmSet.size === 10, '合法日主正好 10 个（十天干各带五行）');
ok(Array.from(f.STEMS).every((s, i) => dmSet.has(s + f.STEM_ELEMENT[i])),
  '10 个合法日主就是 STEMS 和 STEM_ELEMENT 拼出来的，没另抄一份名单');

const DM_BAD = [
  [null, 'null'], [undefined, 'undefined'], [{}, '空对象'],
  [{ pillars: null }, 'pillars 为 null'], [{ pillars: {} }, 'pillars 里没 dayMaster'],
  [{ pillars: { dayMaster: '' } }, '空串'], [{ pillars: { dayMaster: null } }, 'null 值'],
  [{ pillars: { dayMaster: undefined } }, 'undefined 值'],
  [{ pillars: { dayMaster: '未知' } }, '不认识的字符串'],
  [{ pillars: { dayMaster: {} } }, '对象值'], [{ pillars: { dayMaster: 0 } }, '数字 0'],
  [{ pillars: { dayMaster: '甲' } }, '只有天干'], [{ pillars: { dayMaster: '木' } }, '只有五行'],
  [{ pillars: { dayMaster: ['甲木'] } }, '数组'],
];
ok(DM_BAD.every(([v]) => f.reliableGodOf(v) === false), '缺失 / 类型不对 / 值不认识，一律算不可靠（' + DM_BAD.length + ' 种）');
ok(Array.from(dmSet).every((dm) => f.reliableGodOf({ pillars: { dayMaster: dm } }) === true),
  '10 个合法日主都算可靠');

// 75. 日主不可靠时，十神不进星级 —— 三种情况都要盖住
const UNRELIABLE = [
  ['没填出生时间', { birthday: '1998-05-20', tz: 'Asia/Shanghai', gender: 'f' }],
  ['子时没说早晚', { birthday: '1998-05-20', shichen: 0, tz: 'Asia/Shanghai', gender: 'f' }],
  ['时区名不认识', { birthday: '1998-05-20', time: '12:00', tz: 'Not/AZone', gender: 'f' }],
];
let unrelBad = 0;
for (const [label, opts] of UNRELIABLE) {
  const p = f.profileOf(opts);
  if (f.reliableGodOf(p) !== false) { unrelBad++; console.log('    ✗ ' + label + ' 应判为不可靠'); }
  for (let i = 0; i < 365; i++) {
    const x = f.fortuneOf(new Date(2026, 0, 1 + i, 12, 0), opts);
    if (x.starParts.god !== 0) { unrelBad++; break; }
  }
}
ok(unrelBad === 0, '没填时间 / 子时没说早晚 / 时区名错：日主不可靠，十神一律不进星级');

// 76. 日主可靠时，十神照旧参与 —— 官杀日仍然扣一星
const relOpt = { birthday: '1998-05-20', time: '12:00', tz: 'Asia/Shanghai', gender: 'f' };
ok(f.reliableGodOf(f.profileOf(relOpt)) === true, '资料齐全时，日主可靠');
let guanShaSeen = 0, relBad = 0;
for (let i = 0; i < 365; i++) {
  const x = f.fortuneOf(new Date(2026, 0, 1 + i, 12, 0), relOpt);
  const want = x.tenGod === '官杀' ? -1 : 0;
  if (x.starParts.god !== want) relBad++;
  if (x.starParts.god === -1) guanShaSeen++;
}
ok(relBad === 0 && guanShaSeen > 0, '日主可靠时十神照旧进星级，官杀日扣一星（一年 ' + guanShaSeen + ' 天）');

// 77. 修复只会让不可靠用户星级往上走，不会掉星
let upBad = 0, riseDays = 0;
for (const [, opts] of UNRELIABLE) {
  for (let i = 0; i < 365; i++) {
    const dt = new Date(2026, 0, 1 + i, 12, 0);
    const x = f.fortuneOf(dt, opts);
    // 修复前的算法：不管日主定没定，都拿推出来的十神加减星。
    // 星座那一项（basis.starBonus）不在这次改动范围内，照旧传进去。
    const before = f.starPartsOf(x.tenGod, x.moon, x.basis.starBonus).stars;
    if (x.stars < before) upBad++;
    if (x.stars > before) riseDays++;
  }
}
ok(upBad === 0, '日主不可靠的用户，星级只升不降');
ok(riseDays > 0, '确实有日子星级变了（不是什么都没改）');

/* ---------- 基线加载（定义在 #78 之前，供 Q11 前后对照使用） ----------

   读一份基线并核哈希。哈希不符就返回 null —— 宁可不做，也不拿错基线得出假结论。 */
function loadBaseline(envName, wantSha, label) {
  const p = process.env[envName] || '';
  if (!p) { console.log('  – 跳过' + label + '：没设 ' + envName); return null; }
  const fs = require('fs'), path = require('path'), crypto = require('crypto');
  const abs = path.resolve(p);
  let buf;
  try {
    buf = fs.readFileSync(abs);
  } catch (e) {
    ok(false, label + ' 文件读取失败（' + (e.code || e.message) + '），本组对照不做');
    return null;
  }
  const sha = crypto.createHash('sha256').update(buf).digest('hex');
  ok(sha === wantSha, label + ' SHA256 与冻结值一致（' + sha.slice(0, 16) + '…）');
  if (sha !== wantSha) { console.log('    · 哈希不符，本组对照不做'); return null; }
  try {
    return require(abs);
  } catch (e) {
    ok(false, label + ' 模块加载失败（' + (e.code || e.message) + '），本组对照不做');
    return null;
  }
}

/* Q11 前基线：Q11 实施之前的 fortune.js，用来证明「宜忌池来源切换」没有
   连带改动幸运色 / 数字 / 台词。普通运行可以不设；完整验收模式必须设。 */
const Q11_BEFORE_SHA = 'f57990a3f4da66b9bdb153961cdcb63aafb25bf20b1afa01f3241b4e343c72ea';
const FULL_ACCEPTANCE = process.env.FORTUNE_FULL_ACCEPTANCE === '1';
const q11Env = process.env.FORTUNE_BASELINE_Q11_BEFORE || '';
const q11Before = loadBaseline('FORTUNE_BASELINE_Q11_BEFORE', Q11_BEFORE_SHA, '基线 Q11-前（Q11 之前）');
if (FULL_ACCEPTANCE && !q11Before && !q11Env) {
  fail++;
  console.log('  ✗ 完整验收模式：未设 FORTUNE_BASELINE_Q11_BEFORE，C2 无法执行');
}

// 78. 宜忌池来源与日主可靠性挂钩（Q11 后替换原复合断言）
//     原断言把「不可靠用户的宜忌仍来自十神池」和「色/数/台词有效」捆在一起，
//     前半条已被 Q11 推翻，故拆成 A/B/C/D 四条各自可证伪的断言。
//     A、B 各自分别检查 good 与 bad；B 跳过私人池日（私人池本来就掺自己的词）。

// 78-A. 日主可靠：good 与 bad 都来自当天对应十神池
const RELIABLE_CASES = [
  ['资料齐全 女', { birthday: '1998-05-20', shichen: 8, tz: 'Asia/Shanghai', gender: 'f' }],
  ['资料齐全 男', { birthday: '1998-05-20', shichen: 8, tz: 'Asia/Shanghai', gender: 'm' }],
  ['用 time 字段', { birthday: '1998-05-20', time: '12:00', tz: 'Asia/Shanghai', gender: 'f' }],
];
let aBad = 0, aDays = 0, aSkip = 0;
for (const [label, opts] of RELIABLE_CASES) {
  if (f.reliableGodOf(f.profileOf(opts)) !== true) { aBad++; console.log('    ✗ ' + label + ' 应判为可靠'); }
  for (let i = 0; i < 120; i++) {
    const x = f.fortuneOf(new Date(2026, 0, 1 + i, 12, 0), opts);
    if (x.basis.personalPool) { aSkip++; continue; }
    aDays++;
    if (!x.good.every((w) => new Set(f.TG_POOLS[x.tenGod].good).has(w))) aBad++;
    if (!x.bad.every((w) => new Set(f.TG_POOLS[x.tenGod].bad).has(w))) aBad++;
  }
}
ok(aBad === 0, '78-A 日主可靠：good / bad 均来自当天十神池（判定 ' + aDays + ' 天，跳过私人池 ' + aSkip + ' 天，违规 ' + aBad + '）');

// 78-B. 日主不可靠：good 与 bad 都来自公共池 GOOD / BAD
const PUBLIC_GOOD = new Set(f.GOOD);
const PUBLIC_BAD = new Set(f.BAD);
let bBad = 0, bDays = 0, bSkip = 0;
for (const [, opts] of UNRELIABLE) {
  for (let i = 0; i < 120; i++) {
    const x = f.fortuneOf(new Date(2026, 0, 1 + i, 12, 0), opts);
    if (x.basis.personalPool) { bSkip++; continue; }
    bDays++;
    if (!x.good.every((w) => PUBLIC_GOOD.has(w))) bBad++;
    if (!x.bad.every((w) => PUBLIC_BAD.has(w))) bBad++;
  }
}
ok(bBad === 0, '78-B 日主不可靠：good / bad 均来自公共池（判定 ' + bDays + ' 天，跳过私人池 ' + bSkip + ' 天，违规 ' + bBad + '）');

// 78-C. 幸运色 / 数字 / 台词不受宜忌池切换影响：
//       必须落在各自池子里（有星座用星座池，没有用通用池），且台词不属于宜忌词库
const MATCH_LINES = [
  '今天这个节奏正合你的性子，想做的事可以往前推一推。',
  '今天这个节奏跟你的性子不太一样，别勉强自己硬来。',
];
const ALL_LINES = new Set([
  ...f.LINES,
  ...f.SIGNS.flatMap((s) => s.lines),
  ...Object.values(f.ZODIAC_TIPS).map((t) => t.line),
  ...MATCH_LINES,
]);
const YIJI_WORDS = new Set([
  ...f.GOOD, ...f.BAD,
  ...Object.values(f.TG_POOLS).flatMap((p) => [...p.good, ...p.bad]),
]);
const LUCK_CASES = [
  ...UNRELIABLE.map(([l, o]) => [l, o]),
  ...RELIABLE_CASES.map(([l, o]) => [l, o]),
  ['通用版', undefined],
  ['只填 MBTI', { mbti: 'INFJ' }],
];
let cBad = 0, cDays = 0;
for (const [, opts] of LUCK_CASES) {
  for (let i = 0; i < 120; i++) {
    const x = f.fortuneOf(new Date(2026, 0, 1 + i, 12, 0), opts);
    cDays++;
    const sg = x.basis && x.basis.sign ? f.SIGNS.find((s) => s.name === x.basis.sign.name) : null;
    const colorPool = sg ? new Set(sg.colors.map((c) => c.name)) : new Set(f.COLORS.map((c) => c.name));
    const numPool = sg ? new Set(sg.numbers) : new Set([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    if (!x.color || !colorPool.has(x.color.name)) cBad++;
    if (!numPool.has(x.number)) cBad++;
    if (!ALL_LINES.has(x.line)) cBad++;
    if (YIJI_WORDS.has(x.line)) cBad++;
  }
}
ok(cBad === 0, '78-C1 幸运色 / 数字 / 台词仍落在各自池子里，不受宜忌池切换影响（' + cDays + ' 天，违规 ' + cBad + '）');

// 78-C2. Q11 前后逐字节对照：同一用例、同一天，color / number / line 必须完全一样。
//        C1 只证明「取值仍然合法」，证明不了「没被改动」——若抽取算法变了，
//        新结果仍是该星座的合法颜色，C1 照样绿。C2 补上「照旧」这一层。
if (q11Before) {
  let c2Diff = 0, c2Days = 0;
  for (const [, opts] of LUCK_CASES) {
    for (let i = 0; i < 365; i++) {
      const dt = new Date(2026, 0, 1 + i, 12, 0);
      const now = f.fortuneOf(dt, opts), old = q11Before.fortuneOf(dt, opts);
      c2Days++;
      if (JSON.stringify(now.color) !== JSON.stringify(old.color)) c2Diff++;
      if (now.number !== old.number) c2Diff++;
      if (now.line !== old.line) c2Diff++;
    }
  }
  ok(c2Diff === 0, '78-C2 色 / 数 / 台词字段值与 Q11 前完全相等（' + c2Days + ' 天，差异 ' + c2Diff + '）');
}

// 78-D. 十神池独有词不得泄漏到不可靠用户的宜忌里
//       「独有」按集合差定义：十神池有、公共池 GOOD/BAD 都没有。共有词不算泄漏。
const TG_ONLY = new Set();
for (const p of Object.values(f.TG_POOLS)) {
  p.good.forEach((w) => { if (!PUBLIC_GOOD.has(w)) TG_ONLY.add(w); });
  p.bad.forEach((w) => { if (!PUBLIC_BAD.has(w)) TG_ONLY.add(w); });
}
let dLeak = 0, dDays = 0;
for (const [, opts] of UNRELIABLE) {
  for (let i = 0; i < 365; i++) {
    const x = f.fortuneOf(new Date(2026, 0, 1 + i, 12, 0), opts);
    dDays++;
    if ([...x.good, ...x.bad].some((w) => TG_ONLY.has(w))) dLeak++;
  }
}
ok(dLeak === 0, '78-D 日主不可靠：十神池独有词（' + TG_ONLY.size + ' 个）零泄漏（' + dDays + ' 天，泄漏 ' + dLeak + ' 天）');

/* ---------- 批次三-A：夫星 / 妻星只在自己能站住时才点名 ---------- */

/* 夫星 / 妻星是拿日主推出来的：女命官杀、男命财星。
   日主定不下来时这颗星本身也是推的，感情那条就不能点名 —— 退回按十神的通用句。
   日主可靠时一个字都不该变，所以下面拿改前的冻结基线逐日对照。 */

const NO_TIME = { birthday: '1998-05-20', tz: 'Asia/Shanghai' };
const WITH_TIME = { birthday: '1998-05-20', shichen: 8, tz: 'Asia/Shanghai' };
const SPECIAL_F = '今天走到你的夫星上';
const SPECIAL_M = '今天走到你的妻星上';
const isSpecial = (s) => s.includes(SPECIAL_F) || s.includes(SPECIAL_M);

// T1. 日主不可靠时，感情那条不再点名夫星 / 妻星（男女各 365 天，共 730 条，要求 0 次）
ok(f.reliableGodOf(f.profileOf({ ...NO_TIME, gender: 'f' })) === false,
  '前提：只填生日不填时间，日主不可靠');
let specialHits = 0, loveChecks = 0;
for (let i = 0; i < 365; i++) {
  const dt = new Date(2026, 0, 1 + i, 12, 0);
  for (const g of ['f', 'm']) {
    const r = f.readingOf(dt, { ...NO_TIME, gender: g });
    loveChecks++;
    if (isSpecial(r.love)) specialHits++;
  }
}
ok(loveChecks === 730 && specialHits === 0,
  'T1 日主不可靠：730 条感情里夫星 / 妻星专用句出现 ' + specialHits + ' 次（要求 0）');

// 反过来确认一遍：不是「改得连可靠用户也不点名了」
ok(f.reliableGodOf(f.profileOf({ ...WITH_TIME, gender: 'f' })) === true,
  '前提：填了时辰，日主可靠');
let femTrigger = 0, maleTrigger = 0;
for (let i = 0; i < 365; i++) {
  const dt = new Date(2026, 0, 1 + i, 12, 0);
  if (f.readingOf(dt, { ...WITH_TIME, gender: 'f' }).love.includes(SPECIAL_F)) femTrigger++;
  if (f.readingOf(dt, { ...WITH_TIME, gender: 'm' }).love.includes(SPECIAL_M)) maleTrigger++;
}
ok(femTrigger > 0 && maleTrigger > 0,
  '日主可靠时夫星 / 妻星照旧点出来（女 ' + femTrigger + ' 天 / 男 ' + maleTrigger + ' 天）');

// T4. 边界输入：不报错，也不冒出夫星 / 妻星
let edgeBad = 0;
const edgeCases = [
  ['性别没填', { ...NO_TIME }],
  ['性别空串', { ...NO_TIME, gender: '' }],
  ['完全没资料', {}],
  ['只有 MBTI', { mbti: 'ENFP' }],
  ['子时没说早晚', { birthday: '1998-05-20', shichen: 0, tz: 'Asia/Shanghai' }],
  ['时区名不认识', { birthday: '1998-05-20', shichen: 8, tz: 'Mars/Olympus' }],
];
for (const [name, opt] of edgeCases) {
  try {
    const r = f.readingOf(new Date(2026, 10, 13, 12, 0), opt);
    if (!r.love || isSpecial(r.love)) { edgeBad++; console.log('    · ' + name + ' 出了夫星 / 妻星或没有感情句'); }
  } catch (e) { edgeBad++; console.log('    · ' + name + ' 抛错：' + e.message); }
}
ok(edgeBad === 0, 'T4 六种边界输入都不抛错、都不出现夫星 / 妻星（' + edgeCases.length + ' 种）');

/* ---------- 冻结基线（都在仓库外，用环境变量指过去） ----------

   两层基线，各管各的：

     FORTUNE_BASELINE_3A        三-A 之前的那份。历史证据，只用来证明
                                「确定性算法和感情主句判断没被后来的改动碰过」。
                                它早于三-C，随机种子跟现在不一样，所以
                                **不能**拿它比任何随机字段。

     FORTUNE_BASELINE_3C_BEFORE 三-C 之前的那份。用来证明三-C 到底改了什么：
                                随机字段重抽、确定性字段一个不动。

   两个都不设，就跳过依赖基线的对照 —— 不静默通过，也不假装验过。 */
const BASE3A_SHA = '8114295bd040f2700d2c7ef0c03cc61202c913c3335cc6228a527d299f55e4de';
const BASE3C_BEFORE_SHA = 'a4fc8df3b79a46b832388fc7956491d9bf36a41622c32f5af72c7684728b817c';

// loadBaseline 定义在上面 #78 之前（Q11 前后对照也要用），这里只调用。
const base3a = loadBaseline('FORTUNE_BASELINE_3A', BASE3A_SHA, '基线 3A（三-A 之前）');
const baseBefore = loadBaseline('FORTUNE_BASELINE_3C_BEFORE', BASE3C_BEFORE_SHA, '基线 3C-前（三-C 之前）');

// 感情那条是「主句 + 补充句」拼起来的。主句由十神和夫星 / 妻星规则决定，
// 补充句由随机流抽。要分开验，先得能可靠地切开 —— 用第一个句号。
const loveMainOf = (s) => s.split('。')[0];
const loveTailOf = (s) => { const i = s.indexOf('。'); return i < 0 ? '' : s.slice(i + 1); };

/* ---------- 批次三-C：性别退出随机种子 ----------

   性别只该决定「感情那条看夫星还是妻星」，不该把宜忌、幸运色、台词、
   各个板块的补充句也一起重抽。种子里的性别去掉之后：
     · 男女的普通随机内容应当完全一致
     · 夫星 / 妻星那句仍然不同（这是命理规则，保留）
     · 没填性别的人一个字节都不该变（种子末尾冒号保留） */

// T5. 男女的普通随机字段逐日一致（8 个，逐个报）
const RANDOM_FIELDS = ['good', 'bad', 'color', 'number', 'line', 'overall', 'career', 'money'];
const fieldVal = (o, k) => (k === 'good' || k === 'bad') ? o[k].join('|')
  : (k === 'color' ? o[k].name : o[k]);
const randomDiff = {};
RANDOM_FIELDS.forEach((k) => { randomDiff[k] = 0; });
for (let i = 0; i < 365; i++) {
  const dt = new Date(2026, 0, 1 + i, 12, 0);
  const fem = f.readingOf(dt, { ...WITH_TIME, gender: 'f' });
  const male = f.readingOf(dt, { ...WITH_TIME, gender: 'm' });
  for (const k of RANDOM_FIELDS) if (fieldVal(fem, k) !== fieldVal(male, k)) randomDiff[k]++;
}
for (const k of RANDOM_FIELDS) {
  ok(randomDiff[k] === 0, 'T5 女 vs 男：' + k + ' 365 天零差异（差异 ' + randomDiff[k] + '）');
}

// T6. 男女的确定性字段逐日一致（含 reliableGod）
const DET_FIELDS = ['stars', 'level', 'label', 'starBonus', 'starParts', 'dayPillar',
  'tenGod', 'tenGodBasis', 'reliableGod', 'moon', 'sign'];
const detDiff = {};
DET_FIELDS.forEach((k) => { detDiff[k] = 0; });
for (let i = 0; i < 365; i++) {
  const dt = new Date(2026, 0, 1 + i, 12, 0);
  const fem = f.readingOf(dt, { ...WITH_TIME, gender: 'f' });
  const male = f.readingOf(dt, { ...WITH_TIME, gender: 'm' });
  for (const k of DET_FIELDS) if (JSON.stringify(fem[k]) !== JSON.stringify(male[k])) detDiff[k]++;
}
for (const k of DET_FIELDS) {
  ok(detDiff[k] === 0, 'T6 女 vs 男：' + k + ' 365 天零差异（差异 ' + detDiff[k] + '）');
}

// T7. 感情：只允许夫星 / 妻星主句不同，补充句必须逐字节一致
let t7LoveDiff = 0, t7StarDays = 0, t7TailDiff = 0, t7MainUnexplained = 0;
for (let i = 0; i < 365; i++) {
  const dt = new Date(2026, 0, 1 + i, 12, 0);
  const fem = f.readingOf(dt, { ...WITH_TIME, gender: 'f' }).love;
  const male = f.readingOf(dt, { ...WITH_TIME, gender: 'm' }).love;
  if (loveTailOf(fem) !== loveTailOf(male)) t7TailDiff++;
  if (fem === male) continue;
  t7LoveDiff++;
  const isStar = loveMainOf(fem).includes('今天走到你的夫星上')
    || loveMainOf(male).includes('今天走到你的妻星上');
  if (isStar) t7StarDays++; else t7MainUnexplained++;
}
ok(t7LoveDiff === 144, 'T7 女 vs 男：感情 365 天里不同 ' + t7LoveDiff + ' 天（预期 144）');
ok(t7StarDays === 144 && t7MainUnexplained === 0,
  'T7 这 ' + t7LoveDiff + ' 天全部由夫星 / 妻星主句造成（专用句 ' + t7StarDays + ' 天 / 无法解释 ' + t7MainUnexplained + ' 天）');
ok(t7TailDiff === 0, 'T7 主句之后的补充句：365 天逐字节一致（差异 ' + t7TailDiff + '）');

// T8. 三类存量用户：三-C 前后全字段零差异
const fullFields = (o) => Object.keys(o);
if (baseBefore) {
  const cmpAll = (opts, label) => {
    let bad = 0; const who = new Set();
    for (let i = 0; i < 365; i++) {
      const dt = new Date(2026, 0, 1 + i, 12, 0);
      const now = f.readingOf(dt, opts), old = baseBefore.readingOf(dt, opts);
      for (const k of fullFields(now)) {
        if (JSON.stringify(now[k]) !== JSON.stringify(old[k])) { bad++; who.add(k); }
      }
    }
    ok(bad === 0, 'T8 ' + label + '：全字段 365 天零差异（差异 ' + bad + (who.size ? '，涉及 ' + [...who].join('、') : '') + '）');
  };
  cmpAll({ ...WITH_TIME }, '不填性别');
  cmpAll(undefined, '通用版');
  cmpAll({ mbti: 'INFJ' }, '仅 MBTI');

  // T9. 三-C 之后的男女，随机内容应当等于「旧版不填性别」的同一个人
  const cmpRandom = (opts, label) => {
    const bad = {};
    RANDOM_FIELDS.forEach((k) => { bad[k] = 0; });
    for (let i = 0; i < 365; i++) {
      const dt = new Date(2026, 0, 1 + i, 12, 0);
      const now = f.readingOf(dt, opts), old = baseBefore.readingOf(dt, { ...WITH_TIME });
      for (const k of RANDOM_FIELDS) if (fieldVal(now, k) !== fieldVal(old, k)) bad[k]++;
    }
    const total = RANDOM_FIELDS.reduce((s, k) => s + bad[k], 0);
    ok(total === 0, 'T9 ' + label + '的 8 个随机字段 == 旧版不填性别的同一个人（合计差异 ' + total + '）');
  };
  cmpRandom({ ...WITH_TIME, gender: 'f' }, '三-C 后女');
  cmpRandom({ ...WITH_TIME, gender: 'm' }, '三-C 后男');
}

// T10. 跨两次改造的锚点：10 个共有确定性字段，三-A 之前 vs 现在，必须一个都没动
//      （reliableGod 是后来才有的，旧基线里没有，不放进跨版本比较 —— 它在 T6 里验）
const SHARED_DET = ['stars', 'level', 'label', 'tenGod', 'tenGodBasis',
  'starBonus', 'starParts', 'dayPillar', 'moon', 'sign'];
//      旧 T3 对「可靠 / 不可靠」两组都做过这项对照，这里把覆盖面照原样保留：
//      不可靠用户的星级走的是另一条分支（十神不进星级），不能只验可靠的那组。
if (base3a) {
  const cmpDet = (base, label) => {
    let bad = 0; const who = new Set();
    for (let i = 0; i < 365; i++) {
      const dt = new Date(2026, 0, 1 + i, 12, 0);
      for (const g of ['f', 'm']) {
        const now = f.readingOf(dt, { ...base, gender: g });
        const old = base3a.readingOf(dt, { ...base, gender: g });
        for (const k of SHARED_DET) {
          if (JSON.stringify(now[k]) !== JSON.stringify(old[k])) { bad++; who.add(k); }
        }
      }
    }
    ok(bad === 0, 'T10 三-A 之前 vs 现在（' + label + '）：' + SHARED_DET.length
      + ' 个共有确定性字段 730 条零差异（差异 ' + bad + (who.size ? '，涉及 ' + [...who].join('、') : '') + '）');
  };
  cmpDet({ ...WITH_TIME }, '日主可靠');
  cmpDet({ ...NO_TIME }, '日主不可靠');
}

// T2. 日主可靠时，男女 love 与「三-C 之前」的同一人逐字节一致
//     —— 三-C 不动感情主句，只动随机补充句；补充句在 T3b 里单独验。
if (baseBefore) {
  let mainDiff = 0;
  for (let i = 0; i < 365; i++) {
    const dt = new Date(2026, 0, 1 + i, 12, 0);
    for (const g of ['f', 'm']) {
      const now = loveMainOf(f.readingOf(dt, { ...WITH_TIME, gender: g }).love);
      const old = loveMainOf(baseBefore.readingOf(dt, { ...WITH_TIME, gender: g }).love);
      if (now !== old) mainDiff++;
    }
  }
  ok(mainDiff === 0, 'T2 日主可靠：女 / 男各 365 天主句与三-C 前逐字节一致（730 条，差异 ' + mainDiff + '）');
}

// T3a. 三-A 的历史回退证据 —— 只比主句，所以对三-C 免疫，仍挂三-A 之前的基线
if (base3a) {
  let back = 0, removed = 0, otherMain = 0;
  for (let i = 0; i < 365; i++) {
    const dt = new Date(2026, 0, 1 + i, 12, 0);
    for (const g of ['f', 'm']) {
      const now = loveMainOf(f.readingOf(dt, { ...NO_TIME, gender: g }).love);
      const old = loveMainOf(base3a.readingOf(dt, { ...NO_TIME, gender: g }).love);
      if (now === old) continue;
      if (!isSpecial(old) && isSpecial(now)) back++;
      else if (isSpecial(old) && !isSpecial(now)) removed++;
      else otherMain++;
    }
  }
  ok(back === 0 && otherMain === 0,
    'T3a 不可靠用户主句变化只有「专用句 → 通用句」这一种（反向 ' + back + ' / 其它 ' + otherMain + '）');
  ok(removed === 147, 'T3a 不可靠用户 730 条里正好 ' + removed + ' 条专用句回退（预期 147）');
}

// T3b. 三-C 只动了随机内容：主句零变化，变化全在补充句上
if (baseBefore) {
  let mainChg = 0, tailChg = 0, bothChg = 0;
  for (let i = 0; i < 365; i++) {
    const dt = new Date(2026, 0, 1 + i, 12, 0);
    for (const g of ['f', 'm']) {
      const now = f.readingOf(dt, { ...NO_TIME, gender: g }).love;
      const old = baseBefore.readingOf(dt, { ...NO_TIME, gender: g }).love;
      if (now === old) continue;
      const m = loveMainOf(now) !== loveMainOf(old);
      const t = loveTailOf(now) !== loveTailOf(old);
      if (m && t) bothChg++; else if (m) mainChg++; else if (t) tailChg++;
    }
  }
  ok(mainChg === 0 && bothChg === 0,
    'T3b 三-C 前后主句零变化（只主句变 ' + mainChg + ' / 主句补充句都变 ' + bothChg + '）');
  ok(tailChg > 0, 'T3b 变化确实发生在补充句上（' + tailChg + ' 条），证明改的是随机种子而不是判断逻辑');
}

// basis 里带上可靠性的判断，页面和测试都不用自己再推一遍
const bRel = f.fortuneOf(new Date(2026, 0, 2, 12, 0), { ...WITH_TIME, gender: 'f' }).basis;
const bUnrel = f.fortuneOf(new Date(2026, 0, 2, 12, 0), { ...NO_TIME, gender: 'f' }).basis;
const bNone = f.fortuneOf(new Date(2026, 0, 2, 12, 0), {}).basis;
ok(bRel.reliableGod === true && bUnrel.reliableGod === false && bNone.reliableGod === false,
  'basis.reliableGod：可靠 true / 不可靠 false / 没资料 false，都不是 undefined');

/* ---------- T11. 直接验种子输入，不靠文案差异反推 ----------

   光看「换 MBTI 幸运色变了」只能说明输出变了，说明不了 MBTI 进了种子 ——
   万一哪天运气好两边恰好抽到同一个颜色，就会误判成「没进种子」。

   所以这里把 hash / rng / 种子拼接原样复刻一份，用它预测幸运色和幸运数字，
   再跟 fortuneOf() 的真实输出对。复刻的串只要差一个字符，预测立刻崩 ——
   反过来，60 天全中，就证明复刻的串确实就是真实输入。

   复刻的拼接顺序必须跟 fortune.js 逐段对应，改源码时这里也要一起改：
     fortune.js:602  hash()        FNV-1a 32 位
     fortune.js:612  rng()         mulberry32
     fortune.js:1498 pak-fortune:  'pak-fortune:' + 日期 + (星座 ? ':'+星座) + (MBTI ? ':'+MBTI) + (资料 ? ':'+seed)
     fortune.js:1541 pak-luck:     'pak-luck:' + 上面那一整串
     fortune.js:1349 profileOf     seed = 生日:时辰:子时早晚:具体时间:时区:   ← 末尾是空冒号，不带性别 */

function hashRef(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rngRef(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// 复刻 fortune.js:1498 → 1541 的拼接
function pakLuckSeed(dt, opts) {
  const key = f.dateKey(dt);
  const p = f.profileOf(opts);
  const sign = p && p.sign ? p.sign.key : '';
  const mbti = f.normalizeMbti(opts && opts.mbti);
  const seed = 'pak-fortune:' + key + (sign ? ':' + sign : '')
    + (mbti ? ':' + mbti : '')
    + (p ? ':' + p.seed : '');
  return 'pak-luck:' + seed;
}

const KAT_DAY = new Date(2026, 0, 2, 12, 0);
const KAT_OPT = { ...WITH_TIME, gender: 'f' };
const seedNoMbti = pakLuckSeed(KAT_DAY, KAT_OPT);
const seedInfj = pakLuckSeed(KAT_DAY, { ...KAT_OPT, mbti: 'INFJ' });
const seedEstp = pakLuckSeed(KAT_DAY, { ...KAT_OPT, mbti: 'ESTP' });

ok(seedInfj !== seedEstp, 'T11 换 MBTI，pak-luck 种子字符串确实不同');
ok(pakLuckSeed(KAT_DAY, { ...KAT_OPT, mbti: 'INFJ' }) === seedInfj,
  'T11 同一个 MBTI 重复算，种子完全一致');
// 这里不能写「不含 ::」—— profile.seed 本身就有 :::（时辰之后那几段本来就空）。
// 直接钉死整串：MBTI 为空时，星座后面紧接着就是生日，中间不多一个冒号。
ok(seedNoMbti === 'pak-luck:pak-fortune:2026-01-02:taurus:1998-05-20:8:::Asia/Shanghai:',
  'T11 MBTI 为空时串里没有 MBTI 段（不留空占位）');
ok(seedInfj === 'pak-luck:pak-fortune:2026-01-02:taurus:INFJ:1998-05-20:8:::Asia/Shanghai:'
  && seedEstp === 'pak-luck:pak-fortune:2026-01-02:taurus:ESTP:1998-05-20:8:::Asia/Shanghai:',
  'T11 整串与 fortune.js 实际拼接逐段一致（星座 → MBTI → 资料种子 → 空性别位）');
ok(seedNoMbti.endsWith('Asia/Shanghai:'),
  'T11 种子末尾是空冒号（性别位留空，没填性别的人跟改前完全一致）');

// 用复刻的种子预测幸运色 / 幸运数字，60 天必须全中
let katColor = 0, katNum = 0, katN = 0;
for (let i = 0; i < 60; i++) {
  const dt = new Date(2026, 0, 1 + i, 12, 0);
  for (const mb of [undefined, 'INFJ', 'ESTP']) {
    const opt = { ...KAT_OPT }; if (mb) opt.mbti = mb;
    const r = f.fortuneOf(dt, opt);
    const rand = rngRef(hashRef(pakLuckSeed(dt, opt)));
    const signRow = r.sign ? f.SIGNS.find((x) => x.key === r.sign.key) : null;
    const colorPool = signRow ? signRow.colors : f.COLORS;
    const numberPool = signRow ? signRow.numbers : [1, 2, 3, 4, 5, 6, 7, 8, 9];
    if (colorPool[Math.floor(rand() * colorPool.length)].name === r.color.name) katColor++;
    if (numberPool[Math.floor(rand() * numberPool.length)] === r.number) katNum++;
    katN++;
  }
}
ok(katColor === katN, 'T11 用复刻种子预测幸运色：' + katColor + ' / ' + katN + ' 全中（证明复刻的串就是真实输入）');
ok(katNum === katN, 'T11 用复刻种子预测幸运数字：' + katNum + ' / ' + katN + ' 全中');

// 输出层辅助证据：60 天里换 MBTI，幸运色 / 数字确实跟着变
let mbColor = 0, mbNum = 0;
for (let i = 0; i < 60; i++) {
  const dt = new Date(2026, 0, 1 + i, 12, 0);
  const a = f.readingOf(dt, { ...KAT_OPT, mbti: 'INFJ' });
  const b = f.readingOf(dt, { ...KAT_OPT, mbti: 'ESTP' });
  if (a.color.name !== b.color.name) mbColor++;
  if (a.number !== b.number) mbNum++;
}
ok(mbColor > 0 && mbNum > 0,
  'T11 辅助证据：60 天里换 MBTI，幸运色变 ' + mbColor + ' 天、幸运数字变 ' + mbNum + ' 天');

// 同 MBTI 连算两次，整份结果完全一致（没有隐藏的随机源）
let katStable = 0;
for (let i = 0; i < 60; i++) {
  const dt = new Date(2026, 0, 1 + i, 12, 0);
  if (JSON.stringify(f.readingOf(dt, { ...KAT_OPT, mbti: 'INFJ' }))
    === JSON.stringify(f.readingOf(dt, { ...KAT_OPT, mbti: 'INFJ' }))) katStable++;
}
ok(katStable === 60, 'T11 同一份输入连算两次，60 / 60 天完全一致');

/* ---------- T12. readingOf() 的全部返回字段里，男女到底哪几处不同 ----------

   T5 只查了 8 个随机字段，那是「挑出来的」。这条反过来查：把 readingOf()
   返回的**每一个键**都摊开比一遍，确保没有哪个字段偷偷带着性别进随机。
   允许不同的只有三处，且都必须说得清来历：
     love    —— 夫星 / 妻星主句（命理规则，T7 已归因）
     basis   —— 「性别」那一行的说明文字
     profile —— 输入回显，只有 gender 这个键本身
   其它任何字段不同，都算三-C 没做到位。 */
{
  const sample = f.readingOf(new Date(2026, 0, 2, 12, 0), { ...WITH_TIME, gender: 'f' });
  const sampleMale = f.readingOf(new Date(2026, 0, 2, 12, 0), { ...WITH_TIME, gender: 'm' });
  const ALL_KEYS = [...new Set([...Object.keys(sample), ...Object.keys(sampleMale)])];
  const ALLOWED = new Set(['love', 'basis', 'profile']);
  const surprising = {};
  for (let i = 0; i < 365; i++) {
    const dt = new Date(2026, 0, 1 + i, 12, 0);
    const fem = f.readingOf(dt, { ...WITH_TIME, gender: 'f' });
    const male = f.readingOf(dt, { ...WITH_TIME, gender: 'm' });
    for (const k of ALL_KEYS) {
      if (JSON.stringify(fem[k]) === JSON.stringify(male[k])) continue;
      if (!ALLOWED.has(k)) surprising[k] = (surprising[k] || 0) + 1;
    }
  }
  const extra = Object.keys(surprising);
  ok(extra.length === 0, 'T12 readingOf() 的 ' + ALL_KEYS.length + ' 个返回字段里，男女不同的只有 love / basis / profile 三处'
    + (extra.length ? '（意外：' + extra.map((k) => k + ' ' + surprising[k] + ' 天').join('、') + '）' : ''));

  // 三处允许的差异，各自验来历，不能一句「允许」就放过
  let basisOnlyGender = true, profileOnlyGender = true, loveDiff = 0;
  for (let i = 0; i < 365; i++) {
    const dt = new Date(2026, 0, 1 + i, 12, 0);
    const fem = f.readingOf(dt, { ...WITH_TIME, gender: 'f' });
    const male = f.readingOf(dt, { ...WITH_TIME, gender: 'm' });
    if (fem.love !== male.love) loveDiff++;
    // basis：除了「性别」那一行，其它每一行都必须一模一样
    const strip = (bs) => JSON.stringify(bs.filter((it) => it.k !== '性别'));
    if (strip(fem.basis) !== strip(male.basis)) basisOnlyGender = false;
    // profile：除了 gender 键，其它每个键都必须一模一样
    const noG = (p) => JSON.stringify(Object.keys(p).filter((k) => k !== 'gender').sort().map((k) => [k, p[k]]));
    if (noG(fem.profile) !== noG(male.profile)) profileOnlyGender = false;
  }
  ok(basisOnlyGender, 'T12 basis 的男女差异只在「性别」那一行，其余依据逐字节一致');
  ok(profileOnlyGender, 'T12 profile 的男女差异只有 gender 键，其余输入回显逐字节一致');
  ok(loveDiff === 144, 'T12 love 的男女差异仍是 144 天（与 T7 一致）');
}

/* T13. readingOf() 顶层键集合对称性 —— 结构层面的检查，与 T12 的值层面互补。

   T12 已经改成「女性 ∪ 男性」取键，值差异跑不掉了；但值比较有个盲区：
   若某字段在男性侧是 undefined、在女性侧也是 undefined，两边 stringify 相等，
   看不出来它到底存不存在。T13 直接比键集合，把「有没有这个字段」钉死。

   四组对比，覆盖性别分支、时辰缺失分支、资料完整性、个性化分支：
     1. 资料齐全 · 女 vs 男
     2. 不填时辰 · 女 vs 男
     3. 有资料 vs 完全没资料
     4. 仅 MBTI vs 通用版
   每组 365 天，每天 12:00，与 T5/T6/T7/T10/T12 同一批日期，结果可横向对照。
   只比键，不比值 —— 值的业务规则由 T5—T12 负责，本组不改动它们的含义。 */
{
  const EXPECTED_KEY_COUNT = 26;
  const keysOf = (o) => Object.keys(o).sort();

  const KEY_PAIRS = [
    { label: '资料齐全 女 vs 男', left: { ...WITH_TIME, gender: 'f' }, right: { ...WITH_TIME, gender: 'm' } },
    { label: '不填时辰 女 vs 男', left: { ...NO_TIME, gender: 'f' }, right: { ...NO_TIME, gender: 'm' } },
    { label: '有资料 vs 完全没资料', left: { ...WITH_TIME }, right: undefined },
    { label: '仅 MBTI vs 通用版', left: { mbti: 'INFJ' }, right: {} },
  ];

  for (const pair of KEY_PAIRS) {
    let setBad = 0, cntBad = 0, firstBad = null;
    const leftOnly = new Set(), rightOnly = new Set();
    for (let i = 0; i < 365; i++) {
      const dt = new Date(2026, 0, 1 + i, 12, 0);
      const L = keysOf(f.readingOf(dt, pair.left));
      const R = keysOf(f.readingOf(dt, pair.right));
      if (JSON.stringify(L) !== JSON.stringify(R)) {
        setBad++;
        if (!firstBad) {
          const ls = new Set(L), rs = new Set(R);
          firstBad = {
            date: f.dateKey(dt),
            leftOnly: L.filter((k) => !rs.has(k)),
            rightOnly: R.filter((k) => !ls.has(k)),
            leftN: L.length,
            rightN: R.length,
          };
        }
        L.forEach((k) => { if (!R.includes(k)) leftOnly.add(k); });
        R.forEach((k) => { if (!L.includes(k)) rightOnly.add(k); });
      }
      if (L.length !== EXPECTED_KEY_COUNT || R.length !== EXPECTED_KEY_COUNT) cntBad++;
    }
    const detail = firstBad
      ? '（首个不一致 ' + firstBad.date + '，左侧独有 [' + firstBad.leftOnly.join('、') + ']'
        + '，右侧独有 [' + firstBad.rightOnly.join('、') + ']'
        + '，键数 ' + firstBad.leftN + ' vs ' + firstBad.rightN + '）'
      : '';
    ok(setBad === 0, 'T13 ' + pair.label + '：顶层键集合 365 天完全一致' + detail);
    ok(cntBad === 0, 'T13 ' + pair.label + '：双方顶层键数 365 天均为 ' + EXPECTED_KEY_COUNT
      + (cntBad ? '（不一致 ' + cntBad + ' 天）' : ''));
  }
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
