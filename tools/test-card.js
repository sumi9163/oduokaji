/* ============================================================
   图文纪要卡片 · 纯逻辑测试
   ------------------------------------------------------------
   这一层不碰窗口、不碰截图，只测「数据 → HTML」这一段：
   该有的字在不在、该拆的块拆没拆对、空的东西有没有画成空壳。

   真正的截图在 test-card-shot.js 里测 —— 那一步要开真窗口，
   跑得慢，所以分开。这里跑得快，改排版时可以反复跑。

   跑法：node tools/test-card.js
   ============================================================ */

const path = require('path');
const card = require(path.join(__dirname, '..', 'renderer', 'card.js'));

let pass = 0;
let fail = 0;
const failures = [];

function ok(cond, name, detail) {
  if (cond) { pass++; return; }
  fail++;
  failures.push({ name, detail });
  console.log('  ✗ ' + name + (detail ? '  ← ' + detail : ''));
}

function eq(a, b, name) {
  ok(a === b, name, `期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`);
}

/* 只查正文，不查样式表。
   样式里的小节注释也带中文字，不剥掉的话「没待办就不画待办块」
   这种断言会被自己的注释绊倒 —— 那不是真的问题。 */
function bodyOf(html) {
  return String(html).replace(/<style>[\s\S]*?<\/style>/i, '');
}

function has(html, s, name) {
  ok(bodyOf(html).includes(s), name, `正文里找不到 ${JSON.stringify(s)}`);
}

function hasNot(html, s, name) {
  ok(!bodyOf(html).includes(s), name, `正文里不该有 ${JSON.stringify(s)}`);
}

console.log('\n=== 1. parseMinutes：按标题拆块 ===');
{
  const md = `## 一句话总结
这次会定下了下个版本的时间，也把登录改版交给了小王。

## 主要讨论
- 登录页现在太旧，用户反馈找不到注册入口
- 下个版本要不要带上消息推送
- 测试环境老挂，影响联调

## 已定的事
- 登录改版放进下个版本
- 消息推送先不做

## 待办
- [ ] 小王 —— 出登录改版的设计稿 —— 2026-11-20
- [ ] 待定 —— 查测试环境为什么老挂 —— 时间未定
`;

  const r = card.parseMinutes(md);
  eq(r.summary, '这次会定下了下个版本的时间，也把登录改版交给了小王。', '总结抠出来了');
  eq(r.points.length, 3, '主要讨论 3 条');
  eq(r.points[0], '登录页现在太旧，用户反馈找不到注册入口', '第一条讨论内容对');
  eq(r.decisions.length, 2, '已定的事 2 条');
  eq(r.decisions[1], '消息推送先不做', '第二条决定内容对');
  eq(r.todos.length, 0, '待办不在这里拆（另有 parseTodos）');
}

console.log('\n=== 2. parseMinutes：各种不规矩的写法 ===');
{
  // 「无」是提示词约定的占位，不该画成一条内容
  const r1 = card.parseMinutes(`## 已定的事
无

## 待办
无`);
  eq(r1.decisions.length, 0, '「无」不算一条决定');
  eq(r1.todos.length, 0, '「无」不算一条待办');

  // 全空的纪要：每块都空，不能崩
  const r2 = card.parseMinutes('');
  eq(r2.summary, '', '空输入总结为空');
  eq(r2.points.length, 0, '空输入没有讨论');
  eq(r2.decisions.length, 0, '空输入没有决定');

  // 标题用了别的说法（模型偶尔不照抄）
  const r3 = card.parseMinutes(`## 摘要
一句话说完。
## 讨论要点
- 甲
## 结论
- 乙`);
  eq(r3.summary, '一句话说完。', '「摘要」也认成总结');
  eq(r3.points.length, 1, '「讨论要点」也认成主要讨论');
  eq(r3.decisions.length, 1, '「结论」也认成已定的事');

  // 加粗符号要剥掉，卡片上是纯文字
  const r4 = card.parseMinutes(`## 主要讨论
- **重点**：这里要说清楚`);
  eq(r4.points[0], '重点：这里要说清楚', '加粗符号剥掉了');

  /* 提示词现在要的是「一条议题占好几行」：
       - **议题名**：第一句
         第二句
         第三句
     这几行得拼回同一条，不能拆成三条不相干的小点。 */
  const r5 = card.parseMinutes(`## 主要讨论
- **虚拟灯光的呈现方式**：会上明确虚拟灯光只是辅助。
  有人担心花影会和实景冲突，建议先用两盏灯试。
  最后倾向于先做一小块样板。

- **旋钮的成本**：供应商报价七八十元。`);
  eq(r5.points.length, 2, '跨行议题拼成 2 条，不是拆成 5 条');
  eq(r5.points[0],
    '虚拟灯光的呈现方式：会上明确虚拟灯光只是辅助。 有人担心花影会和实景冲突，建议先用两盏灯试。 最后倾向于先做一小块样板。',
    '三条续行都并进第一条，中间留空格');
  eq(r5.points[1], '旋钮的成本：供应商报价七八十元。', '空行不打断，第二条还是独立的一条');
}

console.log('\n=== 3. renderCard：该有的都在 ===');
{
  const data = {
    title: '产品评审会',
    date: '2026-11-17 星期一',
    duration: 7500,        // 2 小时 5 分
    sentences: 412,
    speakers: [
      { n: 1, count: 200, seconds: 3600 },
      { n: 2, count: 212, seconds: 3900 },
    ],
    summary: '定下了下个版本的时间，登录改版交给小王。',
    points: ['登录页太旧', '测试环境老挂'],
    decisions: ['登录改版进下个版本'],
    todos: [
      { who: '小王', what: '出登录改版设计稿', when: '2026-11-20' },
      { who: '待定', what: '查测试环境', when: '时间未定' },
    ],
  };

  const html = card.renderCard(data, { width: 760 });

  has(html, '产品评审会', '标题在');
  has(html, '2026-11-17 星期一', '日期在');
  has(html, '2 小时 5 分', '时长写成「2 小时 5 分」');
  has(html, '412 句', '句数在');
  has(html, '2 人说话', '说话人数在');
  has(html, '定下了下个版本的时间', '总结在');
  has(html, '登录页太旧', '讨论要点在');
  has(html, '登录改版进下个版本', '决定在');
  has(html, '小王', '待办的人在');
  has(html, '出登录改版设计稿', '待办的事在');
  has(html, '2026-11-20', '待办的时间在');
  has(html, '说话人1', '说话人1 在图例里');
  has(html, '说话人2', '说话人2 在图例里');
  // 宽度写在样式里，这条特意查整页而不是正文
  ok(html.includes('width: 760px'), '卡片宽度按参数来');

  // 说话人分布条：两个人按比例分段，宽度加起来接近 100%
  const widths = [...html.matchAll(/<i style="width:([\d.]+)%;background:/g)].map((m) => Number(m[1]));
  eq(widths.length, 2, '分布条分成 2 段');
  ok(Math.abs(widths.reduce((a, b) => a + b, 0) - 100) < 0.1,
    '两段加起来 100%', '实际 ' + widths.reduce((a, b) => a + b, 0));

  // 48% 和 52%：3600/(3600+3900)
  ok(Math.abs(widths[0] - 48.0) < 0.1, '第一段占 48%', '实际 ' + widths[0]);
  ok(Math.abs(widths[1] - 52.0) < 0.1, '第二段占 52%', '实际 ' + widths[1]);
}

console.log('\n=== 4. renderCard：空的东西不画空壳 ===');
{
  // 只有一个人说话：不画分布条（没有对比，画了只是装饰）
  const one = card.renderCard({
    title: '一个人讲的会',
    speakers: [{ n: 1, count: 30, seconds: 600 }],
    summary: '就他一个人说。',
  });
  hasNot(one, '谁在说话', '一个人时不画分布条');
  hasNot(one, '主要讨论', '没讨论就不画这一块');
  hasNot(one, '已定的事', '没决定就不画这一块');
  hasNot(one, '待办', '没待办就不画这一块');
  has(one, '就他一个人说。', '总结还是画了');

  // 完全空的数据：不能崩，至少要有一张能看的空卡片
  const empty = card.renderCard({});
  has(empty, '会议纪要', '没标题时用「会议纪要」兜底');
  ok(empty.includes('<!DOCTYPE html>'), '空数据也产出完整页面');

  // 时长 0 不写成「0 秒」
  hasNot(empty, '录音 0 秒', '没时长就不写时长');
}

console.log('\n=== 5. 转义：纪要里的尖括号不能把页面搞坏 ===');
{
  const html = card.renderCard({
    title: '<script>alert(1)</script>',
    summary: 'A & B < C',
    points: ['<img src=x onerror=alert(1)>'],
    todos: [{ who: '"><b>', what: 'x', when: '' }],
  });
  hasNot(html, '<script>alert(1)</script>', '标题里的 script 被转义');
  has(html, '&lt;script&gt;', '转义成了实体');
  hasNot(html, '<img src=x', '要点里的 img 被转义');
  has(html, 'A &amp; B &lt; C', '总结里的 & 和 < 都转义了');
  hasNot(html, '"><b>', '待办里的人名被转义');
}

console.log('\n=== 6. 时长格式 ===');
{
  eq(card.cardDuration(0), '', '0 秒写成空');
  eq(card.cardDuration(45), '45 秒', '45 秒');
  eq(card.cardDuration(60), '1 分钟', '60 秒 = 1 分钟');
  eq(card.cardDuration(3599), '60 分钟', '3599 秒 = 60 分钟');
  eq(card.cardDuration(3600), '1 小时', '整点小时不写 0 分');
  eq(card.cardDuration(3900), '1 小时 5 分', '1 小时 5 分');
  eq(card.cardDuration(-5), '', '负数当没有');
}

console.log('\n=== 7. 说话人颜色：编号连着取，超出循环 ===');
{
  eq(card.cardSpeakerColor(1), '#8a6bb5', '1 号是紫色');
  eq(card.cardSpeakerColor(2), '#4f9a72', '2 号是绿色');
  eq(card.cardSpeakerColor(7), '#8a6bb5', '第 7 个绕回紫色');
  eq(card.cardSpeakerColor(0), '#8a6bb5', '0 号兜底紫色');
}

console.log('\n=== 8. 纪要里没讨论、没决定，只有待办 ===');
{
  const html = card.renderCard({
    title: '临时碰头',
    todos: [{ who: '小李', what: '发会议邀请', when: '明天' }],
  });
  has(html, '发会议邀请', '待办画出来了');
  hasNot(html, '一句话总结', '没总结就不画总结块');
  hasNot(html, '主要讨论', '没讨论就不画讨论块');
}

console.log('\n=== 9. 待办里「谁」和「什么时候」都没有 ===');
{
  const html = card.renderCard({
    title: 'x',
    todos: [{ who: '', what: '就一件事', when: '' }],
  });
  has(html, '就一件事', '只有内容也画出来');
  hasNot(html, 'td-meta', '没有人和时间就不画那行小标签');
}

console.log('\n----------------------------------------');
console.log(`通过 ${pass}，失败 ${fail}`);
if (fail) {
  for (const f of failures) console.log('  ✗ ' + f.name + '  ' + (f.detail || ''));
  process.exit(1);
}
console.log('全部通过');
