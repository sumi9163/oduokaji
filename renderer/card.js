/* ============================================================
   会议纪要 · 图文卡片
   ------------------------------------------------------------
   把整理好的纪要画成一张图：暖米色底、淡紫点缀、大圆角，
   跟「每日运势」那套外观是一家的。存下来能直接发到群里。

   为什么做成一张图而不是一段长截图：
   截图只能截到屏幕那么大，会议纪要动辄几千像素高，截不全。
   所以这里自己排一份固定宽度的「卡片 HTML」，交给主进程
   在一个隐藏窗口里按内容高度渲染、再截图 —— 想多长就多长。

   这里只负责「把数据变成 HTML」，不碰截图。好处是能单独测：
   给一份纪要 + 说话人，产出的 HTML 里该有的字都得在。

   数据形状（都是外面算好传进来的，这里不猜）：
     title     标题，比如「产品评审会」
     date      日期文字，比如「2026-11-17 星期一」
     duration  录音时长，秒
     sentences 总句数
     speakers  说话人分布 [{ n: 1, count: 12, seconds: 210, ratio: 0.4 }]
     summary   一句话总结
     points    主要讨论，字符串数组
     decisions 已定的事，字符串数组
     todos     [{ who, what, when }]
   ============================================================ */

/* 说话人配色，跟原文页那套保持一致 —— 同一个编号在两个地方是同一个颜色，
   用户来回看才不会错乱 */
const CARD_SPEAKER_COLORS = [
  '#8a6bb5', '#4f9a72', '#c58a5a', '#5a8bc5', '#c0736b', '#7a8a5a',
];

function cardSpeakerColor(n) {
  return CARD_SPEAKER_COLORS[(Number(n) - 1) % CARD_SPEAKER_COLORS.length] || '#8a6bb5';
}

function cardEsc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// 秒数写成 1 小时 20 分 / 12 分钟 / 45 秒
function cardDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  if (!s) return '';
  // 不到一分钟直接说秒数。45 秒写成「1 分钟」会让人以为录音有一分钟长
  if (s < 60) return `${s} 秒`;
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  if (h) return m ? `${h} 小时 ${m} 分` : `${h} 小时`;
  return `${m} 分钟`;
}

/* 说话人分布条：一条横向的彩色长条，按各人说话时长比例分段。
   为什么要有这个：一张纪要先看「几个人、谁说得最多」，
   比一堆文字快得多。只有 1 个人时就不画了 —— 没有对比，画了只是装饰。 */
function cardSpeakerBar(speakers) {
  const list = (speakers || []).filter((s) => s && s.seconds > 0);
  if (list.length < 2) return '';

  const total = list.reduce((a, s) => a + s.seconds, 0) || 1;
  const segs = list.map((s) => {
    const pct = (s.seconds / total) * 100;
    return `<i style="width:${pct.toFixed(2)}%;background:${cardSpeakerColor(s.n)}"></i>`;
  }).join('');

  const legend = list.map((s) => `
    <span class="lg">
      <i style="background:${cardSpeakerColor(s.n)}"></i>
      说话人${cardEsc(s.n)}<b>${Math.round((s.seconds / total) * 100)}%</b>
    </span>`).join('');

  return `
    <div class="who-block">
      <div class="who-title">谁在说话</div>
      <div class="who-bar">${segs}</div>
      <div class="who-legend">${legend}</div>
    </div>`;
}

// 一列要点，每条前面一个小圆点
function cardList(items, cls) {
  const list = (items || []).filter((x) => String(x || '').trim());
  if (!list.length) return '';
  return `<ul class="${cls}">${list.map((x) => `<li>${cardEsc(x)}</li>`).join('')}</ul>`;
}

/* 待办：做成一个个带方框的小条，跟窗口里的样子一致。
   谁 / 做什么 / 什么时候三段分开放，扫一眼就知道谁欠什么。 */
function cardTodos(todos) {
  const list = (todos || []).filter((t) => t && String(t.what || '').trim());
  if (!list.length) return '';

  const rows = list.map((t) => {
    const who = String(t.who || '').trim();
    const when = String(t.when || '').trim();
    // 人和时间都没有就整行不画 —— 留个空的小标签行，看着像漏了东西
    const meta = (who || when) ? `
          <div class="td-meta">
            ${who ? `<span class="td-who">${cardEsc(who)}</span>` : ''}
            ${when ? `<span class="td-when">${cardEsc(when)}</span>` : ''}
          </div>` : '';
    return `
      <div class="td">
        <i class="box"></i>
        <div class="td-main">
          <div class="td-what">${cardEsc(t.what)}</div>${meta}
        </div>
      </div>`;
  }).join('');

  return `
    <section class="sec">
      <h2><i class="dot" style="background:#c58aa8"></i>待办</h2>
      <div class="todos">${rows}</div>
    </section>`;
}

/* 生成整张卡片的 HTML。
   opts.width 是卡片宽度（CSS 像素），主进程按这个宽度开窗口。
   字号用绝对值（px）不用 rem —— 截图要的是固定的像素结果，
   不能受窗口缩放影响。 */
function renderCard(data, opts = {}) {
  const d = data || {};
  const width = opts.width || 760;

  const title = String(d.title || '会议纪要').trim();
  const date = String(d.date || '').trim();
  const dur = cardDuration(d.duration);
  const n = Number(d.sentences) || 0;
  const speakerCount = (d.speakers || []).length;

  // 顶部那行小字：日期 · 时长 · 句数 · 几个人
  const facts = [
    date,
    dur ? `录音 ${dur}` : '',
    n ? `${n} 句` : '',
    speakerCount > 1 ? `${speakerCount} 人说话` : '',
  ].filter(Boolean);

  const summary = String(d.summary || '').trim();
  const points = (d.points || []).filter((x) => String(x || '').trim());
  const decisions = (d.decisions || []).filter((x) => String(x || '').trim());

  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="UTF-8">
<style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    width: ${width}px;
    background: linear-gradient(168deg, #fbf6f1 0%, #f7f2ee 52%, #f3f0f6 100%);
    color: #3c3546;
    font-family: "Microsoft YaHei", "PingFang SC", "Hiragino Sans GB", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  /* 顶上一条淡紫到淡粉的细带，跟窗口的标题栏呼应 */
  .ribbon {
    height: 7px;
    background: linear-gradient(100deg, #8a6bb5 0%, #b57f9c 50%, #8a6bb5 100%);
  }
  .inner { padding: 34px 44px 40px; }

  .kicker {
    font-size: 13px; letter-spacing: .28em; text-transform: uppercase;
    color: #a08bbd; margin-bottom: 12px;
  }
  h1 {
    margin: 0 0 14px;
    font-size: 30px; line-height: 1.32; font-weight: 700;
    color: #4a3b5e; letter-spacing: .01em;
  }
  .facts {
    display: flex; flex-wrap: wrap; gap: 8px;
    margin-bottom: 26px;
  }
  .facts span {
    padding: 4px 11px;
    border-radius: 999px;
    background: rgba(138, 107, 181, .1);
    color: #7a5fa8;
    font-size: 12.5px;
    letter-spacing: .02em;
  }

  /* 一句话总结：单独一块，字大一点，是整张卡片的门面 */
  .summary {
    padding: 20px 22px;
    margin-bottom: 26px;
    border-radius: 16px;
    background: rgba(255, 255, 255, .78);
    border: 1px solid rgba(138, 107, 181, .16);
    box-shadow: 0 6px 22px rgba(90, 60, 120, .06);
  }
  .summary .lbl {
    font-size: 12px; letter-spacing: .2em; color: #a08bbd; margin-bottom: 8px;
  }
  .summary .txt {
    font-size: 18px; line-height: 1.62; color: #3c3546; font-weight: 600;
  }

  .sec { margin-bottom: 26px; }
  .sec h2 {
    display: flex; align-items: center; gap: 9px;
    margin: 0 0 12px;
    font-size: 16px; font-weight: 700; color: #5c4a72;
    letter-spacing: .03em;
  }
  .sec h2 .dot {
    width: 8px; height: 8px; border-radius: 50%; flex: none;
  }

  ul { margin: 0; padding: 0; list-style: none; }
  ul li {
    position: relative;
    padding: 7px 0 7px 20px;
    font-size: 14.5px; line-height: 1.72;
    border-bottom: 1px solid rgba(108, 86, 128, .07);
  }
  ul li:last-child { border-bottom: 0; }
  ul li::before {
    content: ""; position: absolute;
    left: 5px; top: 16px;
    width: 5px; height: 5px; border-radius: 50%;
    background: #c9b4dc;
  }

  /* 说话人分布 */
  .who-block {
    padding: 18px 20px;
    margin-bottom: 26px;
    border-radius: 14px;
    background: rgba(255, 255, 255, .62);
    border: 1px solid rgba(108, 86, 128, .1);
  }
  .who-title {
    font-size: 12px; letter-spacing: .16em; color: #9b93a3; margin-bottom: 10px;
  }
  .who-bar {
    display: flex; height: 10px; border-radius: 999px;
    overflow: hidden; background: rgba(108, 86, 128, .08);
  }
  .who-bar i { display: block; height: 100%; }
  .who-legend {
    display: flex; flex-wrap: wrap; gap: 16px; margin-top: 11px;
  }
  .who-legend .lg {
    display: inline-flex; align-items: center; gap: 6px;
    font-size: 12.5px; color: #6f6679;
  }
  .who-legend .lg i {
    width: 9px; height: 9px; border-radius: 50%; flex: none;
  }
  .who-legend .lg b { color: #3c3546; font-weight: 600; }

  /* 待办 */
  .todos { display: flex; flex-direction: column; gap: 9px; }
  .td {
    display: flex; gap: 11px;
    padding: 13px 15px;
    border-radius: 12px;
    background: rgba(255, 255, 255, .8);
    border: 1px solid rgba(108, 86, 128, .11);
  }
  .td .box {
    flex: none; width: 15px; height: 15px; margin-top: 3px;
    border: 1.8px solid #c9b4dc; border-radius: 4px; background: #fff;
  }
  .td-main { flex: 1; min-width: 0; }
  .td-what { font-size: 14.5px; line-height: 1.6; }
  .td-meta {
    display: flex; flex-wrap: wrap; gap: 8px; margin-top: 6px;
  }
  .td-who, .td-when {
    padding: 2px 9px; border-radius: 999px;
    font-size: 11.5px;
  }
  .td-who { background: rgba(138, 107, 181, .12); color: #7a5fa8; }
  .td-when { background: rgba(197, 138, 168, .14); color: #b0708f; }

  .foot {
    margin-top: 30px; padding-top: 16px;
    border-top: 1px solid rgba(108, 86, 128, .12);
    display: flex; justify-content: space-between; align-items: center;
    font-size: 11.5px; color: #a79fae;
  }
  .foot .mark { display: flex; align-items: center; gap: 7px; }
  .foot .mark i {
    width: 7px; height: 7px; border-radius: 50%;
    background: #c9b4dc;
  }
</style></head>
<body>
  <div class="ribbon"></div>
  <div class="inner">
    <div class="kicker">MEETING NOTES</div>
    <h1>${cardEsc(title)}</h1>
    ${facts.length ? `<div class="facts">${facts.map((f) => `<span>${cardEsc(f)}</span>`).join('')}</div>` : ''}

    ${summary ? `
    <div class="summary">
      <div class="lbl">一句话总结</div>
      <div class="txt">${cardEsc(summary)}</div>
    </div>` : ''}

    ${points.length ? `
    <section class="sec">
      <h2><i class="dot" style="background:#8a6bb5"></i>主要讨论</h2>
      ${cardList(points, 'pts')}
    </section>` : ''}

    ${decisions.length ? `
    <section class="sec">
      <h2><i class="dot" style="background:#4f9a72"></i>已定的事</h2>
      ${cardList(decisions, 'dec')}
    </section>` : ''}

    ${cardSpeakerBar(d.speakers)}

    ${cardTodos(d.todos)}

    <div class="foot">
      <span class="mark"><i></i>录音在本机转文字，纪要由 AI 整理</span>
      <span>${cardEsc(date)}</span>
    </div>
  </div>
</body></html>`;
}

/* 从 AI 整理的 Markdown 里拆出卡片要的各块。
   结构是提示词里约定死的（## 一句话总结 / ## 主要讨论 / ## 已定的事 / ## 待办），
   所以按标题切就够了，不用上 Markdown 解析器。
   切不出来的一律留空，卡片上就不画那一块 —— 宁可少一块，不要画个空壳。 */
function parseMinutes(md) {
  const out = { summary: '', points: [], decisions: [], todos: [] };
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');

  let cur = null;           // 当前在哪个小节里
  const buf = [];           // 当前小节的原始行

  const flush = () => {
    if (!cur) return;
    const text = buf.join('\n').trim();
    if (cur === 'summary') {
      // 总结就是一段话，把列表符号、加粗符号去掉
      out.summary = text
        .replace(/^[-*]\s+/gm, '')
        .replace(/\*\*/g, '')
        .replace(/\s*\n\s*/g, ' ')
        .trim();
    } else if (cur === 'points' || cur === 'decisions') {
      /* 一个议题可能占好几行：提示词要的是
           - **议题名**：展开的第一句
             展开的第二句
             展开的第三句
         所以以「-」开头的算新的一条，后面不带「-」的行接到上一条尾巴上。
         早先的写法是每行一条，那样展开的句子会被拆成好几条，
         在卡片上看着像五六个不相干的小点。 */
      for (const raw of buf) {
        const line = raw.trim();
        if (!line) continue;
        const m = line.match(/^[-*]\s+(.*)$/);
        if (m) {
          const item = m[1].replace(/\*\*/g, '').trim();
          // 「无」这种占位不算内容
          if (!item || /^(无|没有|暂无)[。.]?$/.test(item)) continue;
          out[cur].push(item);
        } else if (out[cur].length) {
          // 接续行：并到上一条后面，中间留个空格
          const tail = out[cur][out[cur].length - 1];
          out[cur][out[cur].length - 1] = (tail + ' ' + line.replace(/\*\*/g, '')).trim();
        }
      }
    }
    buf.length = 0;
  };

  for (const raw of lines) {
    const h = raw.trim().match(/^#{1,4}\s+(.*)$/);
    if (h) {
      flush();
      const t = h[1].trim();
      if (/一句话总结|总结|摘要/.test(t)) cur = 'summary';
      else if (/主要讨论|讨论|要点/.test(t)) cur = 'points';
      else if (/已定|决定|结论/.test(t)) cur = 'decisions';
      else cur = null;       // 待办单独走 parseTodos，这里不重复处理
      continue;
    }
    if (cur) buf.push(raw);
  }
  flush();

  return out;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    renderCard,
    parseMinutes,
    cardSpeakerColor,
    cardDuration,
    CARD_SPEAKER_COLORS,
  };
}
