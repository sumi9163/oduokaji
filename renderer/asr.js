/* ============================================================
   会议纪要窗口
   ------------------------------------------------------------
   用户拖进来一段录音，这里负责：
     1. 不是 WAV 的（mp3 / m4a / webm…）先转成 16k 单声道 WAV
     2. 交给主进程的转写线程
     3. 转一句画一句
     4. 转完了可以让 AI 提炼成纪要（要点 / 决定 / 待办）

   纪要摆出来有两种看法（顶上一个开关切）：
     图文 —— 按块排：总结一块、讨论一列、决定一列、待办一张张卡。
             要点旁边挂「原文」，点了跳回原文页那一句。
     文本 —— AI 回的原样 Markdown，想整段复制走就用它。
   两份是同一份纪要画出来的，切来切去内容不会变。

   为什么转格式要在页面里做：Chromium 自带一堆解码器（opus / aac / mp3
   都能解），主进程那边只有自己写的 WAV 解析，喂个 m4a 进去只会报错。
   与其在后台塞一个 ffmpeg（又是几十 MB），不如借浏览器现成的能力。

   隐私上要说清楚的两句话：
     - 转文字全程在本机，录音不出这台电脑；
     - 点「整理一下」才会把**文字**发到用户自己配的 AI 服务。
   底部那行说明会跟着这两种状态换，别让用户以为整理也走本机。
   ============================================================ */

const dropEl = document.getElementById('drop');
const pickEl = document.getElementById('pick');
const progEl = document.getElementById('prog');
const progTextEl = document.getElementById('progText');
const progPctEl = document.getElementById('progPct');
const pfillEl = document.getElementById('pfill');
const resultEl = document.getElementById('result');
const resultMetaEl = document.getElementById('resultMeta');
const segListEl = document.getElementById('segList');
const closeEl = document.getElementById('close');
const minutesPaneEl = document.getElementById('minutesPane');
const minutesEmptyEl = document.getElementById('minutesEmpty');
const minutesBodyEl = document.getElementById('minutesBody');
const makeMinutesEl = document.getElementById('makeMinutes');
const minutesNoteEl = document.getElementById('minutesNote');
const minutesHintEl = document.getElementById('minutesHint');
const rawPaneEl = document.getElementById('rawPane');
const minutesFootEl = document.getElementById('minutesFoot');
const todoCountEl = document.getElementById('todoCount');
const toTodosEl = document.getElementById('toTodos');
const openTodosEl = document.getElementById('openTodos');
const pickModalEl = document.getElementById('pickModal');
const pickListEl = document.getElementById('pickList');
const pickOkEl = document.getElementById('pickOk');
const askLogEl = document.getElementById('askLog');
const askEmptyEl = document.getElementById('askEmpty');
const askInputEl = document.getElementById('askInput');
const askSendEl = document.getElementById('askSend');
const askPaneEl = document.getElementById('askPane');
const phonePaneEl = document.getElementById('phonePane');
const phoneWaitEl = document.getElementById('phoneWait');
const phoneWaitTextEl = document.getElementById('phoneWaitText');
const phoneShowEl = document.getElementById('phoneShow');
const phoneErrEl = document.getElementById('phoneErr');
const phoneUrlEl = document.getElementById('phoneUrl');
const phoneStateEl = document.getElementById('phoneState');
const phoneStopBtnEl = document.getElementById('phoneStopBtn');
const qrCanvasEl = document.getElementById('qrCanvas');

const libPaneEl = document.getElementById('libPane');
const libListEl = document.getElementById('libList');
const libEmptyEl = document.getElementById('libEmpty');
const libCountEl = document.getElementById('libCount');
const delModalEl = document.getElementById('delModal');
const delDescEl = document.getElementById('delDesc');
const delOkEl = document.getElementById('delOk');

const rawPlayerEl = document.getElementById('rawPlayer');
const rawPlayEl = document.getElementById('rawPlay');
const rawBarEl = document.getElementById('rawBar');
const rawFillEl = document.getElementById('rawFill');
const rawTimeEl = document.getElementById('rawTime');

// 转写要的采样率，跟主进程那边对齐
const TARGET_RATE = 16000;

/* 多长的录音不显示说话人编号（秒）。跟 asr.js 主进程里的 DIAR_MAX_SEC
   是同一个数 —— 那边决定「不标」，这边负责「老的假编号也别摆出来」。
   改一处就得改另一处，两个文件各有一份注释说明原因（远场录音声纹分不开）。 */
const DIAR_MAX_SEC = 15 * 60;

let working = false;       // 正在下载 / 转写，防止连点
let opening = false;       // 正从录音库往里读（读文字、读音频那两下），防止连点开两条
let startedAt = 0;
let pieces = [];           // 这一段录音逐句的结果，整理纪要时要用
let currentName = '';      // 这段录音的文件名（存成图时当标题用）
let currentDur = 0;        // 录音时长（秒），存成图时写在卡片上
let minutesMd = '';        // AI 整理出来的纪要（Markdown 原文）
let makingMinutes = false; // 正在等 AI 回，防止连点
let activeTab = 'minutes'; // 当前在看哪一页
let pickedTodos = [];      // 从纪要里拆出来的待办（等着用户勾）
let savedCount = 0;        // 这次已经存进去几条，存过就不让重复存
let askHistory = [];       // 这场会的问答记录（追问要用上文）
let asking = false;        // 正在等 AI 回，防止连问

let recList = [];          // 录音库里有什么
let recId = '';            // 现在这一段对应库里哪条（拖进来 / 手机传的）
let libAudio = null;       // 正在播的那个 <audio>（录音库和原文共用，同一时间只播一条）
let libPlayingId = '';     // 正在播哪一条
let libSeekable = false;   // 时长拿到了才让拖进度条
let pendingDel = null;     // 等着确认删除的那条

/* 原文页的播放条。音频对象还是上面那个 libAudio ——
   不另起一套，免得库那边播着、原文这边又播一遍 */
let rawUrl = '';           // 这段录音的播放地址，空字符串 = 没存下来 / 音频被删了
let rawFollow = true;      // 播放时当前这句要不要自动滚到眼前（用户自己滚了就不再抢）
let rawCurSeg = null;      // 现在高亮着的那一行
let rawScrollT = 0;        // 自动滚动后一小段时间内忽略 scroll 事件
let rawFollowTimer = 0;    // 用户自己滚过之后，隔一会儿再恢复自动跟随

/* ---------- 小工具 ---------- */

// 秒数写成 3:07 / 1:02:33
function fmtTime(sec) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

// 文件大小写成人话
function fmtSize(bytes) {
  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + 'KB';
  return (bytes / 1024 / 1024).toFixed(1) + 'MB';
}

function setProgress(text, pct, indeterminate) {
  progEl.hidden = false;
  progTextEl.textContent = text;
  progPctEl.textContent = pct == null ? '' : Math.round(pct) + '%';
  pfillEl.classList.toggle('indet', !!indeterminate);
  if (!indeterminate) pfillEl.style.width = Math.max(0, Math.min(100, pct || 0)) + '%';
}

function hideProgress() {
  progEl.hidden = true;
  pfillEl.classList.remove('indet');
}

function showError(title, detail) {
  hideProgress();
  const old = document.getElementById('err');
  if (old) old.remove();
  const box = document.createElement('div');
  box.id = 'err';
  box.innerHTML = '<b></b><span></span>';
  box.querySelector('b').textContent = title;
  box.querySelector('span').textContent = detail || '';
  dropEl.after(box);
}

function clearError() {
  const old = document.getElementById('err');
  if (old) old.remove();
}

/* ---------- 音频转 WAV ----------
   浏览器能解的格式先解成浮点采样，再降采样到 16k、混成单声道，
   最后自己拼一个 44 字节头的 WAV。
   不走 OfflineAudioContext 的 16k 输出 —— 有些系统上它会静默出空数据，
   自己插值反而稳。 */

function decodeToSamples(arrayBuffer) {
  return new Promise((resolve, reject) => {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return reject(new Error('这台电脑的浏览器内核不支持解码音频'));
    const ctx = new Ctx();
    // 用回调形式，Electron 里两种都支持，回调最保险
    ctx.decodeAudioData(
      arrayBuffer,
      (audio) => { ctx.close(); resolve(audio); },
      () => { ctx.close(); reject(new Error('这个文件解不开，可能不是音频，或者格式太冷门')); }
    );
  });
}

function mixToMono(audio) {
  const n = audio.length;
  const chs = audio.numberOfChannels;
  if (chs === 1) return audio.getChannelData(0);
  const out = new Float32Array(n);
  // 多声道取平均。会议室录音用单声道就够，没必要保留立体声
  for (let c = 0; c < chs; c++) {
    const d = audio.getChannelData(c);
    for (let i = 0; i < n; i++) out[i] += d[i];
  }
  for (let i = 0; i < n; i++) out[i] /= chs;
  return out;
}

function resampleTo(samples, fromRate, toRate) {
  if (fromRate === toRate) return samples;
  const ratio = fromRate / toRate;
  const n = Math.floor(samples.length / ratio);
  const out = new Float32Array(n);
  const last = samples.length - 1;
  for (let i = 0; i < n; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(last, i0 + 1);
    const f = pos - i0;
    out[i] = samples[i0] + (samples[i1] - samples[i0]) * f;
  }
  return out;
}

function encodeWav(samples, rate) {
  const n = samples.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };

  str(0, 'RIFF');
  v.setUint32(4, 36 + n * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);      // fmt 块长度
  v.setUint16(20, 1, true);       // PCM
  v.setUint16(22, 1, true);       // 单声道
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); // 每秒字节数
  v.setUint16(32, 2, true);       // 每帧字节数
  v.setUint16(34, 16, true);      // 位深
  str(36, 'data');
  v.setUint32(40, n * 2, true);

  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buf;
}

/* 把用户给的文件变成主进程能吃的 WAV。
   WAV 直接原样送（省一次解码，也避免转码带来的轻微失真）；
   别的格式才走浏览器解码。 */
async function toWav(raw) {
  const head = new Uint8Array(raw, 0, Math.min(12, raw.byteLength));

  // 'RIFF....WAVE'
  const isWav = head.length >= 12
    && String.fromCharCode(head[0], head[1], head[2], head[3]) === 'RIFF'
    && String.fromCharCode(head[8], head[9], head[10], head[11]) === 'WAVE';

  if (isWav) return { buf: raw, converted: false };

  setProgress('正在转换音频格式…', null, true);
  const audio = await decodeToSamples(raw);
  const mono = mixToMono(audio);
  const pcm = resampleTo(mono, audio.sampleRate, TARGET_RATE);
  return { buf: encodeWav(pcm, TARGET_RATE), converted: true };
}

/* ---------- 把 AI 回的 Markdown 画成界面 ----------
   项目里没有 Markdown 库，也不值得为这一处塞一个进来。
   纪要的结构是固定的（二级标题 / 列表 / 勾选框 / 加粗），
   照着这几种写法自己拼就够了。别的写法当普通段落处理，
   哪怕模型偶尔多写点什么，也只是显示得朴素，不会崩。 */

function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// 行内：**加粗** 和 `代码`
function inline(s) {
  return esc(s)
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

function renderMarkdown(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let list = null;   // 正在拼的列表：'ul' / 'todo'

  const closeList = () => {
    if (list) { out.push(list === 'todo' ? '</div>' : '</ul>'); list = null; }
  };

  for (const raw of lines) {
    const line = raw.trim();

    if (!line) { closeList(); continue; }

    // 标题：## 主要讨论（一级 / 三级也一并认了，免得模型换了层级就成一段文字）
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      closeList();
      const lvl = Math.min(4, h[1].length);
      out.push(`<h${lvl}>${inline(h[2])}</h${lvl}>`);
      continue;
    }

    // 待办：- [ ] 谁 —— 做什么
    const todo = line.match(/^[-*]\s+\[( |x|X)\]\s*(.*)$/);
    if (todo) {
      if (list !== 'todo') { closeList(); out.push('<div class="todos">'); list = 'todo'; }
      const done = todo[1].toLowerCase() === 'x';
      out.push(`<div class="todo${done ? ' done' : ''}"><i class="box"></i><span>${inline(todo[2])}</span></div>`);
      continue;
    }

    // 普通列表
    const li = line.match(/^[-*]\s+(.*)$/);
    if (li) {
      if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; }
      out.push(`<li>${inline(li[1])}</li>`);
      continue;
    }

    // 分隔线
    if (/^-{3,}$/.test(line)) { closeList(); out.push('<hr>'); continue; }

    closeList();
    out.push(`<p>${inline(line)}</p>`);
  }
  closeList();
  return out.join('');
}

/* ---------- 从纪要里把待办抠出来 ----------
   提示词里约好每条写「谁 —— 做什么 —— 什么时候前」，这里按那三段拆。
   拆不出来的（模型偶尔不按格式写）就整条当「做什么」，不丢内容。

   注意：这里只负责拆，不负责判断归属。谁的是谁的活，交给用户勾。 */
function parseTodos(md) {
  const out = [];
  for (const raw of String(md || '').replace(/\r\n?/g, '\n').split('\n')) {
    const m = raw.trim().match(/^[-*]\s+\[( |x|X)\]\s*(.*)$/);
    if (!m) continue;
    // 已经勾过的（会上说「这个已经做完了」）不往待办清单里放
    if (m[1].toLowerCase() === 'x') continue;

    const body = m[2].trim();
    if (!body) continue;

    // 「——」是提示词里约定的分隔符；有人手打可能是一个长破折号，一并认
    const parts = body.split(/\s*——\s*|\s*—{2,}\s*/).map((s) => s.trim()).filter(Boolean);

    let who = '';
    let what = body;
    let when = '';

    if (parts.length >= 3) {
      // 标准形状：谁 —— 做什么 —— 什么时候
      who = parts[0];
      when = parts[parts.length - 1];
      what = parts.slice(1, -1).join(' —— ');
    } else if (parts.length === 2) {
      // 两段有两种可能：「谁 —— 做什么」或者「谁 —— 什么时候」。
      // 后一段看着像日期就当时间（这时没有「做什么」，退回整条当内容）
      if (looksLikeDate(parts[1]) && !looksLikeDate(parts[0])) {
        who = parts[0];
        when = parts[1];
      } else {
        who = parts[0];
        what = parts[1];
      }
    }

    out.push({
      who,
      what,
      when,
      // 「我」是提示词留的信号：说话人自己认领的。
      // 只用来在界面上标一句「像是我」，绝不自动勾上
      mine: /^(我|自己)$/.test(who),
      due: toDate(when),
      raw: body,
    });
  }
  return out;
}

// 2026-11-19 / 11月19日 / 下周三 这种，认个大概
function looksLikeDate(s) {
  return /\d/.test(s) || /(今天|明天|后天|下周|本周|这周|月底|月初|周[一二三四五六日天])/.test(s);
}

// 能算成 2026-11-19 就算，算不出给空（待办清单里就是「不设截止日期」）
function toDate(s) {
  const t = String(s || '').trim();
  const abs = t.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (abs) {
    const [, y, m, d] = abs;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return '';
}

/* ---------- 界面状态 ---------- */

/* 纪要那一页回到「还没整理」的样子。
   换一段录音、重新转一段都走这里，免得两处各写一遍、
   改了一处忘了另一处（上一场会的纪要挂在新录音上就是这么来的） */
function resetMinutes() {
  minutesMd = '';
  makingMinutes = false;
  pickedTodos = [];
  savedCount = 0;
  askHistory = [];
  asking = false;
  askLogEl.innerHTML = '';
  askEmptyEl.hidden = false;
  askInputEl.value = '';
  askSendEl.disabled = false;
  document.getElementById('footNote').textContent = '录音只在本机转文字，不会传出去。';
  minutesBodyEl.innerHTML = '';
  minutesBodyEl.hidden = true;
  document.getElementById('minutesModes').hidden = true;
  minutesEmptyEl.hidden = false;
  minutesNoteEl.hidden = true;
  minutesFootEl.hidden = true;
  openTodosEl.hidden = true;
  toTodosEl.hidden = false;
  makeMinutesEl.disabled = false;
  makeMinutesEl.textContent = '整理一下';
  minutesHintEl.textContent = '把上面这段文字提炼成要点、决定和待办';
  // 纪要没了，图也就没了可画的东西 —— 跟着关掉，别让人点一个只会发呆的按钮
  const img = document.getElementById('saveImg');
  if (img) { img.disabled = true; img.textContent = '存成图'; }
  switchTab('minutes');
}

/* ---------- 纪要的两种看法 ----------
   图文：按块排（总结一块、讨论一列、决定一列、待办一张张卡片），
         跟存成图那张卡片是一个路数，扫一眼就知道会开成什么样。
   文本：AI 原样的 Markdown，想整段复制走、想看到每一条原文的用它。

   两份是同一份纪要画出来的，切来切去内容不会变，
   所以不存在「哪份才是真的」的问题。 */
let minutesMode = 'visual';

/* 在原文里找这条要点是从哪句来的。
   为什么要自己找：AI 回的纪要里没有行号，提示词也没让它带。
   硬要它带，模型经常会编一个对不上的时间戳，比不给还坏。
   所以这里退回本地比对：拿这条要点切成两两相邻的字，
   看原文里哪一句跟它重合得最多。

   认不准就不给按钮 —— 跳错地方比不给跳更气人。 */
function findSource(text) {
  const key = String(text || '').replace(/[\s\p{P}]/gu, '');
  if (key.length < 4) return null;

  const grams = new Set();
  for (let i = 0; i + 1 < key.length; i++) grams.add(key.slice(i, i + 2));
  if (!grams.size) return null;

  let best = null;
  let bestScore = 0;
  let second = 0;

  for (const p of pieces) {
    const s = String(p.text || '').replace(/[\s\p{P}]/gu, '');
    if (!s) continue;
    let hit = 0;
    for (const g of grams) if (s.includes(g)) hit++;
    const score = hit / grams.size;
    if (score > bestScore) { second = bestScore; bestScore = score; best = p; }
    else if (score > second) second = score;
  }

  // 0.5 以上算「说的是同一件事」；还得跟第二名拉开距离，
  // 否则说明好几句话都沾边，指哪句都是瞎猜
  if (!best || bestScore < 0.5 || bestScore - second < 0.15) return null;
  return best;
}

/* 一条要点后面挂个小时间，点了跳到原文那一句。
   按钮上写时间而不是写「原文」：十几条要点各挂一个「原文」，
   满屏都是同样两个字，等于没信息；写成 12:34 反而一眼知道
   这件事是在会开到哪儿的时候说的，想核对再点。 */
function sourceBtn(text) {
  const p = findSource(text);
  if (!p) return '';
  return `<button class="mv-src" data-sec="${Number(p.start) || 0}"
    title="跳到原文这一句">${fmtTime(p.start)}</button>`;
}

/* 一条要点可能自带一个议题名：「旋钮的分工：会上明确按键负责……」
   （提示词要的就是这个形状）。拆出来单独当小标题，
   正文跟在下面 —— 一整段一百多字糊在一起，扫不出有哪几个议题。
   冒号只在前面一小截、后面还有内容时才算议题名，
   免得把「注意：……」这种半句话当成标题。 */
function splitTopic(item) {
  const s = String(item || '').trim();
  const m = s.match(/^([^：:]{2,24})[：:]\s*(.+)$/);
  if (!m) return { head: '', body: s };
  return { head: m[1].trim(), body: m[2].trim() };
}

function visualSection(title, color, items, cls) {
  const list = (items || []).filter((x) => String(x || '').trim());
  if (!list.length) return '';
  return `
    <section class="mv-sec" style="--mv-c:${color}">
      <h3><i class="mv-dot"></i>${esc(title)}</h3>
      <ul class="mv-list ${cls || ''}">${list.map((x) => {
        const { head, body } = splitTopic(x);
        return `
        <li${head ? ' class="mv-topic"' : ''}>
          ${head ? `<span class="mv-th">${esc(head)}</span>` : ''}
          <span class="mv-t">${esc(body)}</span>${sourceBtn(x)}
        </li>`;
      }).join('')}
      </ul>
    </section>`;
}

/* 把纪要画成图文那一版。
   数据从哪来：小节用 card.js 的 parseMinutes（跟存成图完全同一套拆法），
   待办用 parseTodos（跟底下待办栏同一套拆法），
   说话人用 speakerStats。三处都不另起炉灶，
   不然图上和界面上会各说各的。 */
function renderMinutesVisual(md) {
  const parts = parseMinutes(md);
  const todos = parseTodos(md);
  const speakers = speakerStats(pieces);

  // 这几个数只是给纪要标个出处，排成一行淡淡的小字就够，
  // 别做成彩色药丸 —— 药丸有「可以点」的意思，这里点了什么也不会发生
  const facts = [
    currentDur ? cardDuration(currentDur) : '',
    pieces.length ? `${pieces.length} 句` : '',
    speakers.length > 1 ? `${speakers.length} 人说话` : '',
  ].filter(Boolean);

  /* 谁在说话：画成一条「会开到哪一分钟、是谁在说」的时间带。
     为什么不是一根按比例分段的条：比例只告诉你总共谁说得多，
     而翻纪要时真正想找的是「中间那段讨论是谁在讲」——
     时间带一眼能看出后半场是谁接过去了。每个人占一条轨道，按开始时间落点。 */
  const who = speakers.length > 1 ? (() => {
    const total = speakers.reduce((a, s) => a + s.seconds, 0) || 1;
    const span = Math.max(Number(currentDur) || 0, ...pieces.map((p) => Number(p.end) || 0)) || 1;

    // 每人一条轨道：同一个人说的话按时间铺开，像一条断断续续的线
    const lanes = speakers.map((s) => {
      const mine = pieces.filter((p) => p && p.speaker === s.n && Number(p.end) > Number(p.start));
      const marks = mine.map((p) => {
        const left = (Number(p.start) / span) * 100;
        const w = ((Number(p.end) - Number(p.start)) / span) * 100;
        return `<i style="left:${left.toFixed(2)}%;width:${Math.max(w, 0.35).toFixed(2)}%"></i>`;
      }).join('');
      return `
        <div class="mv-lane">
          <span class="mv-lane-name">说话人${esc(s.n)}</span>
          <div class="mv-lane-track" style="--mv-c:${speakerColor(s.n)}">${marks}</div>
          <b class="mv-lane-pct">${Math.round((s.seconds / total) * 100)}%</b>
        </div>`;
    }).join('');

    // 底下标几个时间刻度，让人知道这条带子有多长
    const ticks = [0, 0.5, 1].map((r) => `
      <span style="left:${(r * 100).toFixed(0)}%">${fmtTime(span * r)}</span>`).join('');

    return `
      <div class="mv-who">
        <div class="mv-who-head"><span>谁在说话</span><em>按时间排，越靠右越接近会尾</em></div>
        <div class="mv-lanes">${lanes}</div>
        <div class="mv-axis">${ticks}</div>
      </div>`;
  })() : '';

  const todoHtml = todos.length ? `
    <section class="mv-sec" style="--mv-c:#b0708f">
      <h3><i class="mv-dot"></i>待办 <b class="mv-count">${todos.length}</b></h3>
      <div class="mv-todos">${todos.map((t) => {
        const meta = [];
        if (t.who && !t.mine) meta.push(`<span class="mv-whoTag">${esc(t.who)}</span>`);
        if (t.mine) meta.push('<span class="mv-whoTag mine">像是你说的</span>');
        if (t.when) meta.push(`<span class="mv-whenTag">${esc(t.when)}</span>`);
        return `
          <div class="mv-td">
            <i class="mv-box"></i>
            <div class="mv-td-main">
              <div class="mv-td-what">${esc(t.what || t.raw)}</div>
              ${meta.length ? `<div class="mv-td-meta">${meta.join('')}</div>` : ''}
            </div>
          </div>`;
      }).join('')}</div>
    </section>` : '';

  const summary = String(parts.summary || '').trim();

  /* 版面按「一份会议简报」来排，从上到下是：
       标题 → 出处的几个数 → 一句话结论 → 定了什么 → 讨论了什么 → 待办
     定了的事排在讨论前面：翻纪要的人第一个想知道的是「所以定了啥」，
     讨论过程是回头才看的。原来两块一个样、谁在上谁在下都看不出来。 */
  return `
    <div class="mv-doc">
      <header class="mv-head">
        <div class="mv-title">${esc(titleOf(currentName))}</div>
        ${facts.length ? `<div class="mv-facts">${facts.map((f) => `<span>${esc(f)}</span>`).join('')}</div>` : ''}
      </header>
      ${summary ? `
      <div class="mv-hero">
        <div class="mv-lbl">一句话总结</div>
        <div class="mv-sum">${esc(summary)}</div>
      </div>` : ''}
      ${visualSection('已定的事', '#4f9a72', parts.decisions, 'dec')}
      ${visualSection('主要讨论', '#8a6bb5', parts.points, 'pts')}
      ${todoHtml}
      ${who}
    </div>
  `;
}

/* 摆纪要。mode 不给就用当前选的那个。
   拆不出结构（模型没按格式写、或者只写了一段话）时只有文本版可看 ——
   图文版这时候是一片空白，摆个切不过去的开关只会让人以为坏了。 */
function paintMinutes(mode) {
  if (mode) minutesMode = mode;
  const modesEl = document.getElementById('minutesModes');

  const visualHtml = renderMinutesVisual(minutesMd);
  const canVisual = /mv-hero|mv-sec/.test(visualHtml);
  const useVisual = canVisual && minutesMode === 'visual';

  minutesBodyEl.innerHTML = useVisual ? visualHtml : renderMarkdown(minutesMd);
  minutesBodyEl.hidden = false;
  minutesBodyEl.scrollTop = 0;

  if (modesEl) {
    modesEl.hidden = !canVisual;
    for (const b of modesEl.querySelectorAll('.mmode')) {
      b.classList.toggle('on', b.dataset.mode === (useVisual ? 'visual' : 'text'));
    }
  }
}

/* 把一份纪要摆到界面上：正文、空状态、存成图按钮。
   从库里点开旧录音、AI 刚整理完，两处都走这里 ——
   分开各写一遍，早晚有一处忘了改（上一场会的纪要挂在新录音上
   就是这么来的）。 */
function showMinutes(md) {
  minutesMd = md || '';
  paintMinutes();
  minutesEmptyEl.hidden = true;
  const img = document.getElementById('saveImg');
  if (img) { img.disabled = false; img.textContent = '存成图'; }
}

/* 「这段文字还是不是原来那段」。
   只看句子文字 + 起止时间，不看每个字的时间戳 ——
   浮点上有一丁点差别就会被当成「变了」，把好好的纪要清掉。
   跟 recordings.js 里 saveText 的比法是同一套。 */
function sigOf(list) {
  return (Array.isArray(list) ? list : [])
    .map((p) => `${p && p.start}|${p && p.end}|${p && p.text}`).join('\n');
}

function showDrop() {
  resultEl.hidden = true;
  hideProgress();
  clearError();
  closePickModal();
  closeDelete();
  phonePaneEl.hidden = true;
  libPaneEl.hidden = true;
  stopLibAudio();
  rawUrl = '';
  rawFollow = true;
  paintRawPlayer();
  dropEl.style.display = '';
  segListEl.innerHTML = '';
  pieces = [];
  currentName = '';
  currentDur = 0;
  recId = '';
  resetMinutes();
  working = false;
}

/* ---------- 手机录音 ----------
   临时开一台 https 小站，手机上扫码打开网页录音，录完传到这边。
   为什么要 https：手机浏览器只给安全页面开麦克风（见 phone-upload.js）。
   为什么要二维码：让人在手机上敲 192.168.1.5:47830/?t=一长串 不现实。

   这边只负责把码画出来、把人话写上；服务器那边收不收得着、
   令牌对不对，都在主进程。 */

let phoneRunning = false;
let phoneStarting = false;

// 画二维码。格子画到 canvas 上，一块像素放大成几个像素，
// 别用 CSS 缩放 —— 缩放会让黑白边界糊掉，手机就扫不出来了
function drawQr(text) {
  const ctx = qrCanvasEl.getContext('2d');
  const qr = makeQr(text);

  // 四周留 4 格白边，规范要求，少了扫不出来
  const quiet = 4;
  const cells = qr.size + quiet * 2;
  // 按实际像素算格子大小，取整，避免半像素导致边缘发灰
  const px = Math.max(1, Math.floor(qrCanvasEl.width / cells));
  const span = cells * px;

  // 画布比内容大就居中
  const ox = Math.floor((qrCanvasEl.width - span) / 2);
  const oy = Math.floor((qrCanvasEl.height - span) / 2);

  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, qrCanvasEl.width, qrCanvasEl.height);
  ctx.fillStyle = '#2c2630';

  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (!qr.modules[y][x]) continue;
      ctx.fillRect(ox + (x + quiet) * px, oy + (y + quiet) * px, px, px);
    }
  }
  return qr;
}

function phoneShowError(msg) {
  phoneWaitEl.hidden = true;
  phoneShowEl.hidden = true;
  phoneErrEl.hidden = false;
  phoneErrEl.textContent = msg;
  phoneStopBtnEl.hidden = true;
  phoneStateEl.textContent = '没开成';
  phoneRunning = false;
}

async function openPhonePane() {
  if (working) return;
  phonePaneEl.hidden = false;
  dropEl.style.display = 'none';

  phoneErrEl.hidden = true;
  phoneShowEl.hidden = true;
  phoneWaitEl.hidden = false;
  phoneWaitTextEl.textContent = '正在准备…';
  phoneStateEl.textContent = '手机还没连上';
  phoneStopBtnEl.hidden = true;

  if (phoneStarting) return;
  phoneStarting = true;

  try {
    const r = await window.pet.asrPhoneStart();
    if (!r || !r.ok) {
      phoneShowError((r && r.error) || '没能开起来');
      return;
    }

    phoneRunning = true;
    phoneWaitEl.hidden = true;
    phoneErrEl.hidden = true;
    phoneShowEl.hidden = false;

    try {
      drawQr(r.url);
    } catch (e) {
      // 画码失败不影响使用 —— 下面那行网址还能手打
      phoneShowError('二维码画不出来，照下面的网址在手机上打开：' + r.url);
      return;
    }

    phoneUrlEl.textContent = r.url;
    phoneStateEl.textContent = '等手机连上来';
    phoneStopBtnEl.hidden = false;

    // 多张网卡的话提示一句：手机得连对那个网段
    if (r.ips && r.ips.length > 1) {
      phoneStateEl.textContent = `等手机连上来（这台电脑有 ${r.ips.length} 个地址，手机要和其中一个在同一个网）`;
    }
  } catch (e) {
    phoneShowError(String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
  } finally {
    phoneStarting = false;
  }
}

function closePhonePane() {
  phonePaneEl.hidden = true;
  if (!resultEl.hidden) return;    // 正在转 / 转完了：留着结果页
  dropEl.style.display = '';
}

async function stopPhoneServer() {
  try { await window.pet.asrPhoneStop(); } catch {}
  phoneRunning = false;
  closePhonePane();
}

document.getElementById('phoneBtn').addEventListener('click', openPhonePane);
document.getElementById('phoneClose').addEventListener('click', () => {
  // 只是收起面板，服务器还开着 —— 手机上可能正录到一半，
  // 关掉服务器会让她白录。真要关用下面那个按钮。
  closePhonePane();
});
phoneStopBtnEl.addEventListener('click', stopPhoneServer);

/* ---------- 录音库 ----------
   以前录过的都在这里：能播、能删、能重新转一次文字。
   录音本身存在本机（主进程的 pet-recordings/），这里只画列表。

   为什么不在转完就把文字存下来、而是一路跟着：转写要几十秒，
   中途关窗口就白转了。所以转完立刻存，下次点开这条直接有字。 */

const libBtnEl = document.getElementById('libBtn');
const libCloseEl = document.getElementById('libClose');
const delCancelEl = document.getElementById('delCancel');

// 今天 14:05 / 昨天 09:12 / 11月17日
function fmtDate(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const now = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const hm = p(d.getHours()) + ':' + p(d.getMinutes());
  const same = (a, b) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (same(d, now)) return '今天 ' + hm;
  if (same(d, new Date(now.getTime() - 86400000))) return '昨天 ' + hm;
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + hm;
}

function stopLibAudio() {
  if (libAudio) {
    try { libAudio.pause(); } catch {}
    try { libAudio.src = ''; } catch {}
    libAudio = null;
  }
  libPlayingId = '';
  libSeekable = false;
  // 原文那条播放条也跟着复位：音频是同一个，声音停了按钮不能还挂着「暂停」
  rawPlayEl.innerHTML = icon('play');
  rawBarEl.classList.remove('seekable');
  rawFillEl.style.width = '0%';
  rawTimeEl.textContent = '0:00 / ' + (currentDur ? fmtTime(currentDur) : '0:00');
  setRawSeg(null);
  for (const row of libListEl.querySelectorAll('.libRow.playing')) {
    row.classList.remove('playing');
    const b = row.querySelector('.libPlay');
    if (b) b.innerHTML = icon('play');
  }
}

async function loadLib() {
  let d = null;
  try { d = await window.pet.recList(); } catch { d = null; }
  recList = (d && Array.isArray(d.list)) ? d.list : [];
  paintLib();
}

function paintLib() {
  stopLibAudio();
  libListEl.innerHTML = '';
  libEmptyEl.hidden = false;

  const n = recList.length;
  libCountEl.textContent = n ? `（${n} 段）` : '';
  libEmptyEl.hidden = n > 0;
  libListEl.hidden = n === 0;

  for (const it of recList) libListEl.appendChild(buildLibRow(it));
}

function buildLibRow(it) {
  const row = document.createElement('div');
  row.className = 'libRow';
  row.dataset.id = it.id;

  const top = document.createElement('div');
  top.className = 'libTop';

  const play = document.createElement('button');
  play.className = 'libPlay';
  play.title = '播放';
  play.innerHTML = icon('play');
  if (!it.audio) play.disabled = true;

  const mid = document.createElement('div');
  mid.className = 'libMid';

  /* 点名字 = 打开这条录音。
     转过文字的，直接把上次的字摆出来，不再转一遍；
     没转过的，走老路转一次。以前名字点不动，只有右边那个刷新按钮
     能进结果页，可它的意思是「重新转」—— 想看看旧内容就得先白转一分钟。

     这里不按 it.hasText 决定挂不挂点击：列表是打开面板时画好的，
     这一条刚转完文字、hasText 变了，界面上的行还是旧的。
     真有没有存好的文字，openFromLib 自己去读的时候才知道。 */
  const name = document.createElement('div');
  name.className = 'libName open';
  name.textContent = it.name || '录音';
  name.title = '打开这条录音';
  name.addEventListener('click', () => openFromLib(it));

  const meta = document.createElement('div');
  meta.className = 'libMeta';
  const bits = [fmtDate(it.at)];
  if (it.dur) bits.push(fmtTime(it.dur));
  if (it.size) bits.push(fmtSize(it.size));
  meta.textContent = bits.filter(Boolean).join(' · ');
  if (it.hasText) {
    const tag = document.createElement('span');
    tag.className = 'libTag';
    tag.textContent = '有文字';
    meta.appendChild(tag);
  }
  if (!it.audio) {
    const tag = document.createElement('span');
    tag.className = 'libTag off';
    tag.textContent = '录音已删';
    meta.appendChild(tag);
  }

  mid.appendChild(name);
  mid.appendChild(meta);

  const btns = document.createElement('div');
  btns.className = 'libBtns';

  /* 重新转一次：拿库里那份原始文件，走跟拖进来一样的路。
     这个按钮的意思就是「不管存过什么都再转一遍」，所以传 force ——
     不然它会跟点名字一样直接摆出旧文字，等于按了没反应。 */
  const again = document.createElement('button');
  again.title = '重新转文字';
  again.innerHTML = icon('refresh');
  again.disabled = !it.audio;
  again.addEventListener('click', () => openFromLib(it, { force: true }));

  const del = document.createElement('button');
  del.className = 'danger';
  del.title = '删除';
  del.innerHTML = icon('trash');
  del.addEventListener('click', () => askDelete(it));

  btns.appendChild(again);
  btns.appendChild(del);

  top.appendChild(play);
  top.appendChild(mid);
  top.appendChild(btns);
  row.appendChild(top);

  // 进度条 + 时间
  const bar = document.createElement('div');
  bar.className = 'libBar';
  const fill = document.createElement('div');
  fill.className = 'libFill';
  bar.appendChild(fill);

  const times = document.createElement('div');
  times.className = 'libTimes';
  const cur = document.createElement('span');
  cur.textContent = '0:00';
  const total = document.createElement('span');
  total.textContent = it.dur ? fmtTime(it.dur) : '--:--';
  times.appendChild(cur);
  times.appendChild(total);

  row.appendChild(bar);
  row.appendChild(times);

  play.addEventListener('click', () => toggleLibPlay(it, row, play, fill, cur, total, bar));
  bar.addEventListener('click', (e) => {
    if (libPlayingId !== it.id || !libAudio || !libSeekable) return;
    const r = bar.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    try { libAudio.currentTime = pct * libAudio.duration; } catch {}
  });

  return row;
}

async function toggleLibPlay(it, row, play, fill, cur, total, bar) {
  if (!it.audio) return;

  // 再点一次 = 暂停
  if (libPlayingId === it.id && libAudio) {
    if (libAudio.paused) { libAudio.play().catch(() => {}); play.innerHTML = icon('pause'); }
    else { libAudio.pause(); play.innerHTML = icon('play'); }
    syncRawBar();
    return;
  }

  stopLibAudio();

  let url = '';
  try { url = await window.pet.recUrl(it.id); } catch {}
  if (!url) { showError('放不了这段录音', '文件可能已经被删了'); return; }

  const a = new Audio(url);
  a.preload = 'metadata';
  libAudio = a;
  libPlayingId = it.id;
  libSeekable = false;
  row.classList.add('playing');
  play.innerHTML = icon('pause');

  a.addEventListener('loadedmetadata', () => {
    if (libAudio !== a) return;
    libSeekable = Number.isFinite(a.duration) && a.duration > 0;
    if (libSeekable) {
      total.textContent = fmtTime(a.duration);
      bar.style.cursor = 'pointer';
    }
    syncRawBar();
  });
  a.addEventListener('timeupdate', () => {
    if (libAudio !== a) return;
    if (libSeekable) {
      cur.textContent = fmtTime(a.currentTime);
      fill.style.width = Math.min(100, (a.currentTime / a.duration) * 100) + '%';
    }
    syncRawBar();
    // 只有播的正是原文这一段，才去带原文的高亮。
    // 库里播别的条时原文页是静止的 —— 跟着走会把高亮带到不相干的句子上
    if (it.id === recId) followRawSeg(a.currentTime);
  });
  a.addEventListener('ended', () => {
    if (libAudio !== a) return;
    play.innerHTML = icon('play');
    row.classList.remove('playing');
    cur.textContent = '0:00';
    fill.style.width = '0%';
    libPlayingId = '';
    syncRawBar();
    // 同上：播的是别的条，原文那边的高亮不归这里管
    if (it.id === recId) setRawSeg(null);
  });
  a.addEventListener('error', () => {
    if (libAudio !== a) return;
    showError('放不了这段录音', '文件可能已经被删了');
    stopLibAudio();
  });

  try {
    await a.play();
  } catch (e) {
    showError('放不了这段录音', String(e && e.message || e));
    stopLibAudio();
    return;
  }
  syncRawBar();
}

/* ---------- 原文页的播放条 ----------
   一边听一边对字。跟录音库共用 libAudio，同一时间只响一条：
   从库里播着的时候切到原文，播放条直接显示「正在播」，不用重开一遍。

   地址在 handleFile 里就取好了（rawUrl）。取不到（录音没存进库、
   或者用户只删了音频文件）就把播放条整条藏起来 —— 摆一个按不动的
   按钮在那儿，比不摆更让人糊涂。 */
function setRawSeg(row) {
  if (rawCurSeg === row) return;
  if (rawCurSeg) rawCurSeg.classList.remove('cur');
  rawCurSeg = row || null;
  if (rawCurSeg) rawCurSeg.classList.add('cur');
}

/* 播放位置 → 播放条上的进度和时间。
   只认「正在播的就是原文这一段」：库面板和结果页能同时开着，
   在库里点另一条录音时，声音是响的，但播放条不能跟着动 ——
   它代表的不是那条，跟着走会把原文的高亮带歪。
   例外：recId 为空（这段没存进库）时没有「另一条」可言，谁在播就是它 */
function syncRawBar() {
  const a = rawIsPlaying() ? libAudio : null;
  if (!a) {
    rawPlayEl.innerHTML = icon('play');
    rawFillEl.style.width = '0%';
    rawTimeEl.textContent = '0:00 / ' + (currentDur ? fmtTime(currentDur) : '0:00');
    rawBarEl.classList.remove('seekable');
    return;
  }
  rawPlayEl.innerHTML = icon(a.paused ? 'play' : 'pause');
  const total = libSeekable ? a.duration : currentDur;
  const cur = Number.isFinite(a.currentTime) ? a.currentTime : 0;
  rawTimeEl.textContent = fmtTime(cur) + ' / ' + (total ? fmtTime(total) : '0:00');
  rawFillEl.style.width = (libSeekable && total ? Math.min(100, (cur / total) * 100) : 0) + '%';
  rawBarEl.classList.toggle('seekable', libSeekable);
}

/* 找到「现在说到哪一句」并高亮。
   比 currentTime 大的第一句就是还没说的那句，它的上一句就是正在说的。
   用 row.dataset.start 找，不另存一份下标 —— 重新分辨说话人时
   整个列表会重画，行对象全换了，存下标会指到别的句子上。 */
function followRawSeg(t) {
  if (!pieces.length) return;
  let idx = -1;
  for (let i = 0; i < pieces.length; i++) {
    if (Number(pieces[i].start) > t) break;
    idx = i;
  }
  if (idx < 0) { setRawSeg(null); return; }

  const rows = segListEl.children;
  const row = rows[idx] || null;
  setRawSeg(row);

  // 跟着滚，但只在用户没自己动手的时候。手一滚就停，
  // 不然想往上翻两句就被一直拽回去
  if (!row || !rawFollow) return;
  // 用两个矩形相减算相对位置，不碰 offsetTop —— #segList 不是定位元素，
  // offsetParent 会跑到 body 上，算出来的数是整页坐标
  const list = segListEl.getBoundingClientRect();
  const box = row.getBoundingClientRect();
  const h = list.height;
  const topInList = box.top - list.top;
  // 已经整行都在视野里就别动，免得每句都跳一下
  if (topInList >= 8 && topInList + box.height <= h - 8) return;
  rawScrollT = Date.now();
  segListEl.scrollTop += topInList - h / 3;
}

/* 正在播的是不是「原文这一段」。
   录音库面板和结果页能同时露着，库里可能正在播别的条 ——
   那种时候播放条、点句子都不能去动它，不然动的是别人的录音 */
function rawIsPlaying() {
  return !!(libAudio && (!recId || libPlayingId === recId));
}

/* 切到这句：没在播就直接开播。
   用户点了某一句，多半就是想听这儿，省得再回去按一下播放 */
async function jumpRawTo(sec) {
  if (!rawUrl) return;
  if (!rawIsPlaying()) {
    await startRawPlay(sec);
    return;
  }
  try { libAudio.currentTime = Math.max(0, sec); } catch {}
  if (libAudio.paused) libAudio.play().catch(() => {});
  syncRawBar();
  followRawSeg(sec);
}

async function startRawPlay(sec) {
  if (!rawUrl) return;
  stopLibAudio();

  const a = new Audio(rawUrl);
  a.preload = 'metadata';
  libAudio = a;
  libPlayingId = recId;
  libSeekable = false;
  rawPlayEl.innerHTML = icon('pause');

  a.addEventListener('loadedmetadata', () => {
    if (libAudio !== a) return;
    libSeekable = Number.isFinite(a.duration) && a.duration > 0;
    if (sec != null) { try { a.currentTime = sec; } catch {} }
    syncRawBar();
  });
  a.addEventListener('timeupdate', () => {
    if (libAudio !== a) return;
    syncRawBar();
    followRawSeg(a.currentTime);
  });
  a.addEventListener('ended', () => {
    if (libAudio !== a) return;
    rawPlayEl.innerHTML = icon('play');
    syncRawBar();
    setRawSeg(null);
    libPlayingId = '';
  });
  a.addEventListener('error', () => {
    if (libAudio !== a) return;
    rawUrl = '';
    showError('放不了这段录音', '文件可能已经被删了');
    stopLibAudio();
    paintRawPlayer();
  });

  try {
    await a.play();
  } catch (e) {
    showError('放不了这段录音', String(e && e.message || e));
    stopLibAudio();
    return;
  }
  syncRawBar();
}

// 播放条该不该露、能不能点
function paintRawPlayer() {
  rawPlayerEl.hidden = !rawUrl;
  segListEl.classList.toggle('jumpable', !!rawUrl);
  rawPlayEl.disabled = !rawUrl;
}

rawPlayEl.addEventListener('click', () => {
  if (!rawUrl) return;
  // 正在播的就是这一段：按一下暂停 / 继续
  if (rawIsPlaying()) {
    if (libAudio.paused) { libAudio.play().catch(() => {}); rawPlayEl.innerHTML = icon('pause'); }
    else { libAudio.pause(); rawPlayEl.innerHTML = icon('play'); }
    syncRawBar();
    return;
  }
  // 没在播，或者播的是库里别的条：停掉那条，从这一段开头放
  startRawPlay();
});

rawBarEl.addEventListener('click', (e) => {
  // 只有播的正是这一段才让拖。库里播着别的条时这条进度条代表的是
  // 「这一段的进度」= 0，拖它却会把那条录音拽走
  if (!rawIsPlaying() || !libSeekable) return;
  const r = rawBarEl.getBoundingClientRect();
  const pct = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  try { libAudio.currentTime = pct * libAudio.duration; } catch {}
  syncRawBar();
});

// 用户自己滚列表：不再自动跟随。停在原地两秒后恢复，
// 免得后面整段播放都跟不上了
segListEl.addEventListener('scroll', () => {
  if (Date.now() - rawScrollT < 400) return;   // 自己滚的，不算用户动手
  rawFollow = false;
  clearTimeout(rawFollowTimer);
  rawFollowTimer = setTimeout(() => { rawFollow = true; }, 2000);
});

// 点某一句跳过去
segListEl.addEventListener('click', (e) => {
  if (!rawUrl) return;
  // 正在选文字就别抢 —— 人家在复制，不是在跳转
  const sel = window.getSelection();
  if (sel && !sel.isCollapsed && String(sel).length) return;
  const row = e.target.closest('.seg');
  if (!row) return;
  const sec = Number(row.dataset.start);
  if (!Number.isFinite(sec)) return;
  jumpRawTo(sec);
});

/* 从库里点开一条录音。
   默认是「看上次转好的」：存过文字就直接摆出来，不再转一遍 ——
   一小时会议转一次要一分多钟，每次都白等没有道理。
   要重转得明说（刷新按钮传 force），不然每次点开都从头跑。

   只剩文字、录音已经删掉的那种也能点开：以前这里必须先读到音频，
   那种条目点开只会报「文件可能已经被删了」。 */
async function openFromLib(it, opts) {
  if (working || opening) return;
  const force = !!(opts && opts.force);

  /* working 是「已经在转了」，要进到 beginRecording 才置上；
     中间读文字、读音频那两下 await 有空档，连点两下会进来两次。
     单独一个 opening 把这段空档也挡住。 */
  opening = true;
  try {
    /* 不管列表上标没标「有文字」都去读一下。
       列表是打开面板那一刻画的，这一条刚转完、标还没更新的话，
       信 hasText 就会白白重转一遍。读的是几十 KB 的小文件，不差这一下。 */
    let savedText = null;
    try { savedText = await window.pet.recText(it.id); } catch { savedText = null; }
    const hasSaved = !!(savedText && Array.isArray(savedText.raw) && savedText.raw.length);

    if (hasSaved && !force) {
      libPaneEl.hidden = true;
      showSavedText(it, savedText);
      return;
    }

    let r = null;
    try { r = await window.pet.recRead(it.id); } catch (e) {
      showError('读不了这段录音', String(e && e.message || e));
      return;
    }
    if (!r || !r.ok) {
      showError('读不了这段录音', (r && r.error) || '文件可能已经被删了');
      return;
    }

    const u8 = r.buf instanceof Uint8Array ? r.buf : new Uint8Array(r.buf);
    libPaneEl.hidden = true;

    const name = (r.entry && r.entry.name ? r.entry.name : it.name) + '.' + ((r.entry && r.entry.ext) || it.ext || 'webm');
    /* 只有真存着原文才把旧文字带过去。
       光有纪要、没有原文的（正常操作不会出现，但文件是可以被手改的），
       把旧纪要摆到一份新转出来的文字旁边，又回到「纪要说的话原文里没有」那个坑里。 */
    handleFile({ name, size: u8.byteLength, data: u8, recId: it.id, fromLib: true, savedText: hasSaved ? savedText : null });
  } finally {
    opening = false;
  }
}

/* 把库里存好的文字直接摆出来，不转、不碰音频。
   能摆的只有原文和纪要两样东西，跟转完之后的界面长得一样，
   这样「看旧录音」和「转新录音」不用学两套操作。 */
function showSavedText(it, savedText) {
  if (working) return;
  clearError();

  beginRecording({ name: it.name, size: it.size, recId: it.id });
  try {
    /* 这条路上不转写，进度条就不该挂着。
       窗口刚打开时如果引擎没装，那里会留一行「第一次用要先下载…」，
       看旧文字的时候它没有意义，还会让人以为正在转。 */
    hideProgress();
    attachRawUrl();

    const list = Array.isArray(savedText.raw) ? savedText.raw : [];

    // 时长优先用索引里的：文字文件里不存这个
    currentDur = Number(it.dur) || (list.length ? Number(list[list.length - 1].end) || 0 : 0);

    /* 长录音不显示说话人编号 —— 跟转写那边同一道门槛（见 asr.js 的 DIAR_MAX_SEC）。
       更要紧的是：老版本存下来的长录音里可能有几百个假编号，
       原样摆出来比不摆更误导人。这里只把编号从显示数据里摘掉，
       库里那份文字不动 —— 万一以后声纹模型变好了，还能重新分辨。 */
    const tooLongForSpeakers = currentDur > DIAR_MAX_SEC;
    const hasSpeaker = list.some((p) => p && p.speaker != null);
    if (tooLongForSpeakers && hasSpeaker) {
      pieces = list.map((p) => {
        if (!p || p.speaker == null) return p;
        const c = Object.assign({}, p);
        delete c.speaker;
        return c;
      });
    } else {
      pieces = list;
    }
    redrawSegments(pieces);

    const spk = new Set();
    for (const p of pieces) if (p && p.speaker != null) spk.add(String(p.speaker));
    const who = spk.size > 1 ? ` · ${spk.size} 人说话` : '';
    const durTxt = currentDur ? `${fmtTime(currentDur)} 的录音 · ` : '';
    resultMetaEl.textContent = `${it.name || '录音'} · ${durTxt}${pieces.length} 句${who}`;

    const tooLongNote = tooLongForSpeakers && hasSpeaker
      ? '这段录音超过 15 分钟，说话人分不准，这里不显示编号。'
      : '';
    /* 底下一行说明，三件事都要说到：有没有编号、字是哪来的、纪要是不是发过 AI。
       有纪要的时候「字只在本机」就不成立了 —— 得跟人说清楚（同 runMinutes 那边）。 */
    document.getElementById('footNote').textContent = tooLongNote
      + (savedText.minutes
        ? '这段文字和纪要都是上次存好的。文字只在本机，纪要当时发给过 AI。'
        : '这段文字是上次转好的，直接看就行。想重转，点录音库里那条的刷新按钮。');

    if (savedText.minutes) showMinutes(savedText.minutes);
  } finally {
    // 摆的过程中出什么事，也得把「忙」放开，不然整页点哪儿都没反应
    working = false;
    syncRawBar();
    /* 有纪要时「整理一下」那个按钮本来就藏在纪要正文后面，
       用户看到的是纪要本身。要再整理一遍也允许 —— 文字变了之后
       重出一版是很正常的用法。 */
    makeMinutesEl.disabled = !pieces.length;
    makeMinutesEl.textContent = '整理一下';
    minutesHintEl.textContent = '把上面这段文字提炼成要点、决定和待办';
    // 有纪要就顺手把里面的待办拆出来，不用等再点一次整理
    if (savedText.minutes) paintTodoBar();
  }
  // 有纪要就直接停在纪要页（上次看到哪儿多半还是那儿），没有就停在原文
  switchTab(savedText.minutes ? 'minutes' : 'raw');
}

/* 删一段录音。默认只删音频、把文字留着 ——
   清空间的时候想清的是录音，不是自己开会记下来的东西。 */
function askDelete(it) {
  pendingDel = it;
  delDescEl.textContent = it.hasText
    ? `「${it.name || '录音'}」里有转好的文字。`
    : `「${it.name || '录音'}」还没转过文字，删了就找不回来了。`;
  for (const lb of delModalEl.querySelectorAll('label')) {
    lb.classList.toggle('on', lb.dataset.keep !== '0');
  }
  delModalEl.querySelector('input[value="1"]').checked = true;
  delOkEl.classList.remove('danger');
  delModalEl.hidden = false;
}

function closeDelete() {
  delModalEl.hidden = true;
  pendingDel = null;
}

delModalEl.addEventListener('change', (e) => {
  if (!e.target || e.target.name !== 'delMode') return;
  for (const lb of delModalEl.querySelectorAll('label')) {
    lb.classList.toggle('on', lb.querySelector('input').checked);
  }
  delOkEl.classList.toggle('danger', e.target.value === '0');
});
delModalEl.addEventListener('click', (e) => { if (e.target === delModalEl) closeDelete(); });
delCancelEl.addEventListener('click', closeDelete);

delOkEl.addEventListener('click', async () => {
  if (!pendingDel) return;
  const it = pendingDel;
  const keepText = delModalEl.querySelector('input[name="delMode"]:checked').value === '1';
  delOkEl.disabled = true;
  delOkEl.textContent = '正在删…';

  let r = null;
  try { r = await window.pet.recRemove(it.id, keepText); } catch (e) { r = { ok: false, error: String(e && e.message || e) }; }

  delOkEl.disabled = false;
  delOkEl.textContent = '删除';

  if (!r || !r.ok) {
    showError('没删成', (r && r.error) || '');
    return;
  }
  closeDelete();
  // 删的正好是正在播的那条：先停，不然会接着播一个已经没了的东西
  if (libPlayingId === it.id) stopLibAudio();
  await loadLib();
});

async function openLibPane() {
  if (working) return;
  libPaneEl.hidden = false;
  phonePaneEl.hidden = true;
  dropEl.style.display = 'none';
  await loadLib();
}

function closeLibPane() {
  libPaneEl.hidden = true;
  stopLibAudio();
  if (!resultEl.hidden) return;
  dropEl.style.display = '';
}

libBtnEl.addEventListener('click', openLibPane);
libCloseEl.addEventListener('click', closeLibPane);

/* 把已经转好的文字交给 AI，整理成纪要 */
/* 把主进程抛上来的错话翻成人话。
   原生报错（fetch failed / ECONNREFUSED / 一串英文）直接甩在界面上，
   用户看不懂也不知道该干嘛。只换「认得出是哪种情况」的那几种，
   认不出的原样保留 —— 编一句更顺耳的解释比报错更糟。 */
function tidyAiError(e) {
  const raw = String((e && e.message) || e)
    .replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
    .trim();

  if (/fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|network/i.test(raw)) {
    return '连不上 AI 服务。看看电脑网络通不通，或者到「聊聊天 → 设置」里核对一下接口地址';
  }
  if (/401|403|Unauthorized|invalid api key|api key/i.test(raw)) {
    return 'AI 的钥匙不对或过期了。到「聊聊天 → 设置」里重新填一下';
  }
  if (/404/.test(raw)) {
    return 'AI 服务上找不到这个模型。到「聊聊天 → 设置」里看看模型名填对没有';
  }
  return raw;
}

async function runMinutes() {
  if (makingMinutes) return;
  if (!pieces.length) return;

  makingMinutes = true;
  makeMinutesEl.disabled = true;
  makeMinutesEl.textContent = '正在整理…';
  minutesNoteEl.hidden = true;

  // 记住这次是给哪一段整理的。AI 想得慢，回来说不定用户已经换了一段录音，
  // 那就别把上一场的纪要画到新录音上
  const mine = pieces;

  try {
    const r = await window.pet.asrMinutes(mine);
    // 换了一段录音：这次的结果作废，界面已经归零了，什么都不用动
    if (pieces !== mine) return;
    if (r && r.ok) {
      // 不强制切回图文：用户上次选了文本版，就让他继续看文本版
      showMinutes(r.markdown);
      // 说好的「只在本机」到这一步就不成立了：文字发去 AI 了，得跟人说清楚
      document.getElementById('footNote').textContent =
        '纪要由 AI 整理，这段文字已经发给你配置的 AI 服务了。';
      paintTodoBar();

      // 纪要也存进库：下次点开这条录音，文字和纪要一起回来，
      // 不用再等 AI 整理一遍
      if (recId) window.pet.recSaveText(recId, { minutes: minutesMd }).catch(() => {});
    } else if (r && r.needSetup) {
      // 没配 AI：把该去哪儿配写明白，别只甩个错
      minutesNoteEl.textContent = r.message || 'AI 还没配好';
      minutesNoteEl.hidden = false;
      makeMinutesEl.textContent = '再试一次';
    } else {
      minutesNoteEl.textContent = (r && r.message) || '没整理出来';
      minutesNoteEl.hidden = false;
      makeMinutesEl.textContent = '再试一次';
    }
  } catch (e) {
    minutesNoteEl.textContent = '整理失败：' + tidyAiError(e);
    minutesNoteEl.hidden = false;
    makeMinutesEl.textContent = '再试一次';
  } finally {
    // 中途换了录音的话，按钮的开关已经由新一轮转写管着了，
    // 这里再动一下会把「转写中不许点」给放开
    if (pieces === mine) {
      makingMinutes = false;
      makeMinutesEl.disabled = false;
    }
  }
}

/* ---------- 待办：从纪要里挑自己的活存进清单 ----------
   核心原则：程序不替用户判断哪条是他的。
   转写分不出谁在说话，就算分得出也对不上真名，
   自动归属一定会有错，而且错了用户看不出来。
   所以只做两件事：把待办列清楚、给一点提示；勾不勾由用户决定。 */

function paintTodoBar() {
  pickedTodos = parseTodos(minutesMd);
  savedCount = 0;

  if (!pickedTodos.length) {
    minutesFootEl.hidden = true;
    return;
  }
  minutesFootEl.hidden = false;
  openTodosEl.hidden = true;
  toTodosEl.hidden = false;
  toTodosEl.disabled = false;
  toTodosEl.textContent = '存进待办';
  todoCountEl.textContent = `纪要里有 ${pickedTodos.length} 条待办`;
}

function openPickModal() {
  if (!pickedTodos.length) return;

  pickListEl.innerHTML = '';
  pickedTodos.forEach((t, i) => {
    const row = document.createElement('label');
    row.className = 'pick' + (t.mine ? ' mine' : '');

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = false;          // 全部默认不勾 —— 这是整个方案的关键
    cb.dataset.i = String(i);
    cb.addEventListener('change', updatePickOk);

    const body = document.createElement('div');
    body.className = 'pickBody';

    const txt = document.createElement('div');
    txt.className = 'pickText';
    txt.textContent = t.what || t.raw;

    const meta = document.createElement('div');
    meta.className = 'pickMeta';
    const bits = [];
    if (t.who && !t.mine) bits.push(t.who);
    if (t.when) bits.push(t.when);
    // 「像是我」只是提示，不勾上。点它也不改勾选状态
    if (t.mine) {
      const tag = document.createElement('span');
      tag.className = 'mineTag';
      tag.textContent = '像是你说的';
      tag.title = '转写里这句像是自己认领的。不确定的话就当它不是你的事';
      meta.appendChild(tag);
    }
    if (bits.length) {
      const s = document.createElement('span');
      s.textContent = bits.join(' · ');
      meta.appendChild(s);
    }

    body.appendChild(txt);
    if (meta.childNodes.length) body.appendChild(meta);

    row.appendChild(cb);
    row.appendChild(body);
    pickListEl.appendChild(row);
  });

  pickModalEl.hidden = false;
  updatePickOk();
}

function closePickModal() {
  pickModalEl.hidden = true;
}

function updatePickOk() {
  const n = pickListEl.querySelectorAll('input:checked').length;
  pickOkEl.textContent = `存入勾选的 ${n} 条`;
  pickOkEl.disabled = n === 0;
}

async function savePickedTodos() {
  const items = [];
  for (const cb of pickListEl.querySelectorAll('input:checked')) {
    const t = pickedTodos[Number(cb.dataset.i)];
    if (!t) continue;
    // 存进去的文字：谁负责 + 做什么。时间单独放到截止日期上，
    // 待办清单那边本来就有一栏「什么时候前」，塞在标题里会重复
    const text = t.who && !t.mine ? `${t.who}：${t.what}` : t.what;
    items.push({ text, due: t.due, pri: 'normal' });
  }
  if (!items.length) return;

  pickOkEl.disabled = true;
  pickOkEl.textContent = '正在存…';
  try {
    const r = await window.pet.todoAddMany(items);
    savedCount = (r && r.added) || 0;
    closePickModal();

    // 存完把这条栏换成「已存 N 条 + 去看看」，
    // 免得用户又点一次，把同一批活存两遍
    toTodosEl.hidden = true;
    openTodosEl.hidden = false;
    todoCountEl.textContent = `已存进待办 ${savedCount} 条`;

    // 顺手把清单窗口叫出来，让人看见东西真的进去了
    window.pet.todoOpen();
  } catch (e) {
    pickOkEl.disabled = false;
    pickOkEl.textContent = '没存成，再试一次';
  }
}

toTodosEl.addEventListener('click', () => {
  if (savedCount) return;
  openPickModal();
});
openTodosEl.addEventListener('click', () => window.pet.todoOpen());
document.getElementById('pickCancel').addEventListener('click', closePickModal);
pickOkEl.addEventListener('click', savePickedTodos);
// 点弹窗外面关掉，跟聊天窗口的设置弹窗一个习惯
pickModalEl.addEventListener('click', (e) => {
  if (e.target === pickModalEl) closePickModal();
});

/* ---------- 问问：就着这场会提问 ----------
   跟「整理成纪要」不一样：纪要是一次性提炼，问答是反复追问。
   所以每轮都带着前几轮，才能接着问「那谁负责？」这种省略主语的。
   回答只从录音里找 —— 提示词里已经压住了，界面上也写清楚，
   免得用户把模型的常识当成会上说过的话。 */

function addAskBubble(role, text) {
  const row = document.createElement('div');
  row.className = 'askMsg ' + role;

  const bubble = document.createElement('div');
  bubble.className = 'askBubble';

  if (role === 'ai') {
    // AI 的回答可能带换行和短横线，按行画，别糊成一坨
    for (const line of String(text).split('\n')) {
      const t = line.trim();
      if (!t) continue;
      const p = document.createElement('div');
      const li = t.match(/^[-*]\s+(.*)$/);
      p.className = li ? 'askLi' : 'askP';
      p.innerHTML = inline(li ? li[1] : t);
      bubble.appendChild(p);
    }
  } else {
    bubble.textContent = text;
  }

  row.appendChild(bubble);
  askLogEl.appendChild(row);
  askLogEl.scrollTop = askLogEl.scrollHeight;
  askEmptyEl.hidden = true;
  return row;
}

// 等回答时先放个「正在想」，有结果了再换成正文
function addThinking() {
  const row = document.createElement('div');
  row.className = 'askMsg ai thinking';
  row.innerHTML = '<div class="askBubble"><span class="dots"><i></i><i></i><i></i></span></div>';
  askLogEl.appendChild(row);
  askLogEl.scrollTop = askLogEl.scrollHeight;
  askEmptyEl.hidden = true;
  return row;
}

function autoGrow() {
  askInputEl.style.height = 'auto';
  askInputEl.style.height = Math.min(72, askInputEl.scrollHeight) + 'px';
}

async function sendAsk(text) {
  const q = String(text == null ? askInputEl.value : text).trim();
  if (!q || asking || !pieces.length) return;

  asking = true;
  askSendEl.disabled = true;
  askInputEl.value = '';
  autoGrow();
  askEmptyEl.hidden = true;

  addAskBubble('me', q);
  const thinking = addThinking();

  // 记住是问哪一段的：AI 想得慢，回来说不定用户已经换了录音
  const mine = pieces;

  try {
    const r = await window.pet.asrAsk(q, mine, askHistory, minutesMd);
    thinking.remove();
    if (pieces !== mine) return;   // 换了一段，这次问答作废

    if (r && r.ok) {
      addAskBubble('ai', r.answer || '（没有回答）');
      askHistory.push({ role: 'user', text: q });
      askHistory.push({ role: 'ai', text: r.answer || '' });
    } else if (r && r.needSetup) {
      addAskBubble('ai', r.message || 'AI 还没配好');
    } else {
      addAskBubble('ai', (r && r.message) || '没问出结果');
    }
  } catch (e) {
    thinking.remove();
    if (pieces !== mine) return;
    const msg = String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    addAskBubble('ai', '出错了：' + msg);
  } finally {
    if (pieces === mine) {
      asking = false;
      askSendEl.disabled = false;
      askInputEl.focus();
    }
  }
}

askSendEl.addEventListener('click', () => sendAsk());
askInputEl.addEventListener('input', autoGrow);
askInputEl.addEventListener('keydown', (e) => {
  // 回车发送，Shift+回车换行（跟聊天窗口一个习惯）
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    sendAsk();
  }
});
for (const b of document.querySelectorAll('#askEmpty .chipBtn')) {
  b.addEventListener('click', () => sendAsk(b.dataset.q));
}

/* 纪要 / 问问 / 原文 三个页签 */
function switchTab(name) {
  activeTab = name;
  for (const b of document.querySelectorAll('#tabs .tab')) {
    b.classList.toggle('on', b.dataset.tab === name);
  }
  minutesPaneEl.hidden = name !== 'minutes';
  askPaneEl.hidden = name !== 'ask';
  rawPaneEl.hidden = name !== 'raw';
  /* 播放条只摆在原文页：切走了就停，不然看不见的地方还在响。
     只停「原文这一段」—— 录音库面板能和结果页同时露着，
     在库里播着别的条时切页签，不该把人家正在听的歌掐了 */
  if (name !== 'raw' && rawIsPlaying()) stopLibAudio();
  // 切到问问页就把光标放进去，省得再点一下输入框
  if (name === 'ask') setTimeout(() => askInputEl.focus(), 30);
}

function showResult() {
  dropEl.style.display = 'none';
  resultEl.hidden = false;
}

/* 每个说话人一个颜色。按编号取，编号 1 用第一个色。
   颜色只在「原文」里出现，别太抢眼 —— 一眼能分出换人就行。 */
const SPEAKER_COLORS = [
  '#8a6bb5',  // 紫
  '#4f9a72',  // 绿
  '#c58a5a',  // 橙
  '#5a8bc5',  // 蓝
  '#c0736b',  // 红
  '#7a8a5a',  // 橄榄
];

function speakerColor(n) {
  return SPEAKER_COLORS[(Number(n) - 1) % SPEAKER_COLORS.length] || '#8a6bb5';
}

function addSegment(piece, isNew) {
  const row = document.createElement('div');
  row.className = 'seg' + (isNew ? ' new' : '');
  row.dataset.start = String(piece.start);

  const t = document.createElement('span');
  t.className = 't';
  t.textContent = fmtTime(piece.start);

  const x = document.createElement('span');
  x.className = 'x';
  x.textContent = piece.text;

  row.appendChild(t);

  // 分出了说话人就前面挂个小标签；没分出来就什么都不加，
  // 别显示「说话人？」这种没用的东西
  if (piece.speaker != null) {
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = '说话人' + piece.speaker;
    who.style.color = speakerColor(piece.speaker);
    who.style.borderColor = speakerColor(piece.speaker);
    row.appendChild(who);
  }

  row.appendChild(x);
  segListEl.appendChild(row);
  segListEl.scrollTop = segListEl.scrollHeight;
  return row;
}

/* 分辨完谁在说话后，把整个列表按新结果重画。
   为什么不「就地改标签」：一句话里两个人交替说，会被拆成两条，
   条数都变了，就地改改不干净。整段重画最省事，几十上百条也是一瞬间。 */
function redrawSegments(list) {
  segListEl.innerHTML = '';
  rawCurSeg = null;   // 旧的行已经没了，别再指着一个已经拆掉的元素
  for (const p of list) addSegment(p, false);
  // 正在播这一段的话，把高亮补回到对应的那一句上
  if (rawIsPlaying() && !libAudio.paused) followRawSeg(libAudio.currentTime);
  else segListEl.scrollTop = segListEl.scrollHeight;
}

/* ---------- 主流程 ---------- */

/* 两种来路统一成一种：拖进来的是浏览器的 File，
   选文件回来的是主进程读好的 { name, size, data }。
   这里都转成 { name, size, raw }，后面就只用这一种。 */
async function normalizeFile(file) {
  if (file && typeof file.arrayBuffer === 'function') {
    return { name: file.name, size: file.size, raw: await file.arrayBuffer() };
  }
  if (file && file.data) {
    // 主进程那边是 Buffer，过 IPC 会变成 Uint8Array
    const u8 = file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data);
    return { name: file.name || '录音', size: u8.byteLength, raw: u8.buffer };
  }
  return null;
}

/* 换到一段录音的「空壳」状态：清掉上一段的原文、播放、纪要。
   handleFile（新转一段）和 showSavedText（看库里存好的）都要走这一下 ——
   两处各写一遍，早晚有一处漏掉，上一段的字就留在新录音上了。 */
function beginRecording({ name, size, recId: id }) {
  working = true;
  startedAt = Date.now();
  showResult();
  pieces = [];
  currentName = name || '';
  currentDur = 0;      // 放在 stopLibAudio 前面：它复位播放条时会用到时长
  recId = id || '';
  // 换了一段：上一条的播放先停掉，播放条先藏起来，等拿到新地址再露
  stopLibAudio();
  rawUrl = '';
  rawFollow = true;
  paintRawPlayer();
  segListEl.innerHTML = '';
  resultMetaEl.textContent = size ? `${currentName} · ${fmtSize(size)}` : currentName;
  // 每次开新的一段，纪要那边也回到「还没整理」的样子
  closePickModal();
  resetMinutes();
}

/* 播放地址跟着 recId 走：库里有这条才播得了。
   这一步要 await 一下，但不等它 —— 地址没回来之前播放条就是藏着的，
   不挡转写。回来了再露出来。 */
function attachRawUrl() {
  const wantId = recId;
  if (!wantId) return;
  window.pet.recUrl(wantId).then((u) => {
    // 期间换了录音 / 回到拖拽页：这次作废
    if (recId !== wantId) return;
    rawUrl = u || '';
    paintRawPlayer();
    syncRawBar();
  }).catch(() => {});
}

async function handleFile(file) {
  if (working) return;
  if (!file) return;

  clearError();

  let f;
  try {
    f = await normalizeFile(file);
  } catch (e) {
    showError('读不了这个文件', String(e && e.message || e));
    return;
  }
  if (!f) return;

  // 一个小时的会议录音差不多 60MB（mp3）。给到 500MB 是留给 wav 的余地
  if (f.size > 500 * 1024 * 1024) {
    showError('这个文件太大了', '超过 500MB 的录音请先切成几段再转');
    return;
  }
  if (f.size === 0) {
    showError('这是个空文件', '选一段有声音的录音试试');
    return;
  }

  beginRecording({ name: f.name, size: f.size, recId: file.recId });
  setProgress('正在准备…', null, true);

  /* 这一段的原始文件先存进录音库，再开始转。
     存的是原格式（手机传的 webm、选的 mp3 都原样留着），
     转码后的 WAV 只用来喂识别，不落盘 —— 存一份就够，存两份白占地方。
     从库里点「重新转」来的这条本来就在库里，不用再存一遍。 */
  if (!recId) {
    // 几十 MB 的文件过 IPC 要一两秒，先给句话，别让人以为卡住了
    setProgress('正在存进录音库…', null, true);
    try {
      const add = await window.pet.recAdd(new Uint8Array(f.raw), f.name, '');
      if (add && add.ok) recId = add.id;
    } catch {
      // 存不进去也别拦着转写 —— 文字还是能转出来的，只是下次库里找不到
      recId = '';
    }
  }

  attachRawUrl();

  /* 从录音库点「重新转」进来的：上次整理好的纪要先摆回去。
     得放在 resetMinutes 后面 —— 那个函数会把纪要清空。
     这次重新转写只覆盖原文，纪要这半边不动，除非用户自己再整理一次。 */
  if (file.savedText && file.savedText.minutes) showMinutes(file.savedText.minutes);

  // 转写还没完就别让点整理 —— 这时候 pieces 只有一半，整理出来是残的
  makeMinutesEl.disabled = true;
  makeMinutesEl.textContent = '转写完成后整理';
  minutesHintEl.textContent = '等这段录音转完就能整理';
  // 转的时候停在「原文」页，让人看见字一句句往外蹦；
  // 停在纪要页只会看到一个转圈提示，反而以为卡住了
  switchTab('raw');

  try {
    const { buf } = await toWav(f.raw);

    setProgress('正在转写…', null, true);
    const result = await window.pet.asrTranscribe(buf, f.name);

    // 正常走下来，逐句的结果是转写过程中一点点推过来的，
    // 这里只做收尾：如果一句都没收到（比如全静音），给个提示
    const total = result && result.pieces ? result.pieces.length : 0;
    const sec = ((Date.now() - startedAt) / 1000).toFixed(1);
    const dur = result && result.duration ? result.duration : 0;

    if (!total) {
      hideProgress();
      showError('这段录音里没听出话', '可能是纯音乐、全是噪音，或者声音太小了');
      working = false;
      return;
    }

    /* 收尾对一遍：逐句推过来的 pieces 和最终结果应该一样，
       但最终结果可能已经被「分辨说话人」重排过（一句话被拆成两条），
       以它为准 —— 界面上的列表也跟着重画一次。 */
    if (Array.isArray(result.pieces) && result.pieces !== pieces) {
      pieces = result.pieces;
      redrawSegments(pieces);
    }

    hideProgress();
    currentDur = dur;
    const who = result && result.speakers > 1 ? ` · ${result.speakers} 人说话` : '';
    resultMetaEl.textContent =
      `${f.name} · ${fmtTime(dur)} 的录音 · ${total} 句${who} · 转了 ${sec} 秒`;

    /* 重转出来的字跟原来那份不一样了，刚才摆回去的旧纪要就作废 ——
       它描述的是另一段文字（比如原来标着「说话人2」的那句，这次根本没这句）。
       存盘那边也会把它清掉（见 recordings.js saveText），
       这里同步把界面上的收起来，别让人对着一份对不上号的纪要。 */
    const before = file.savedText && file.savedText.raw;
    if (minutesMd && Array.isArray(before) && before.length && sigOf(before) !== sigOf(pieces)) {
      // resetMinutes 会把纪要页清回「还没整理」；下面 finally 照常切到纪要页
      resetMinutes();
      document.getElementById('footNote').textContent =
        '这次转出来的文字跟上次不一样，旧纪要已经清掉了，需要的话重新整理一遍。';
    }

    // 分离失败（比如没网下不到模型）时说明白：字都在，只是没分人名
    if (result && result.diarError) {
      document.getElementById('footNote').textContent =
        '录音只在本机转文字。这次没能分出说话人：' + result.diarError;
    }

    /* 转完立刻把文字存进库：转写要几十秒，中途关窗口就白转了。
       下次在录音库里点开这一条，字直接就摆在那儿。
       只送 raw，不碰纪要 —— 上次整理好的纪要还在，别被冲掉。 */
    if (recId) {
      window.pet.recSaveText(recId, {
        raw: pieces,
        speakers: result && result.speakers ? result.speakers : 0,
        dur,
      }).catch(() => {});
    }
  } catch (e) {
    showError('没转成', String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
  } finally {
    // 不管成没成，都得放开 —— 不然「换一段」和再拖一个文件都被挡住，
    // 界面看着正常，其实点哪儿都没反应
    working = false;
    // 播放条的总时长按转写结果对齐（地址还没回来时也是这个数）
    syncRawBar();
    // 真的转出字来了才让整理；半截或者失败就别点，不然 AI 拿到的是残的
    if (pieces.length) {
      makeMinutesEl.disabled = false;
      makeMinutesEl.textContent = '整理一下';
      minutesHintEl.textContent = '把上面这段文字提炼成要点、决定和待办';
      // 转完了自动跳到纪要页：下一步该干的就是整理，
      // 不用让人自己在两个页签里找
      switchTab('minutes');
    } else {
      // 没转出字（失败了 / 全是噪音）：别把「等转完就能整理」留在那儿
      makeMinutesEl.textContent = '整理一下';
      minutesHintEl.textContent = '把上面这段文字提炼成要点、决定和待办';
    }
  }
}

/* ---------- 拖拽 ---------- */

let dragDepth = 0;

function hasFiles(e) {
  return [...((e.dataTransfer && e.dataTransfer.types) || [])].includes('Files');
}

window.addEventListener('dragenter', (e) => {
  e.preventDefault();
  if (!hasFiles(e) || working) return;
  dragDepth++;
  dropEl.classList.add('on');
});

window.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
});

window.addEventListener('dragleave', (e) => {
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropEl.classList.remove('on');
});

window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  dropEl.classList.remove('on');
  if (working) return;

  const files = [...((e.dataTransfer && e.dataTransfer.files) || [])];
  if (!files.length) return;
  if (files.length > 1) {
    showError('一次只能转一段', `拖进来 ${files.length} 个文件，先转第一个：${files[0].name}`);
  }
  handleFile(files[0]);
});

/* ---------- 按钮 ---------- */

pickEl.addEventListener('click', async () => {
  if (working) return;
  try {
    const file = await window.pet.asrPickFile();
    if (file) handleFile(file);
  } catch (e) {
    showError('选文件失败', String(e && e.message || e));
  }
});

document.getElementById('again').addEventListener('click', () => {
  if (working) return;
  showDrop();
});

/* 复制 / 存文件跟着当前页签走：在「纪要」页给纪要，在「原文」页给原文。
   但纪要还没整理出来的时候不能什么都不干 —— 那时候退回原文，
   至少不会点了没反应（转完默认就停在纪要页，最容易撞上这个）。 */
/* 原文：从 pieces 拼，不从界面上抠文字 ——
   界面里现在夹着说话人标签，抠出来会混进「说话人1」当正文。
   分出了说话人就带上，这样存下来的文字还能看出谁说的。 */
function rawText() {
  return pieces
    .map((p) => {
      const who = p.speaker != null ? `说话人${p.speaker}：` : '';
      return `[${fmtTime(p.start)}] ${who}${p.text}`;
    })
    .join('\n');
}

function currentText() {
  if (activeTab === 'minutes' && minutesMd) return minutesMd;
  return rawText();
}

/* ---------- 存成图 ----------
   卡片要的东西都在手上：纪要（拆成总结/讨论/决定）、待办、
   说话人分布、录音时长。这里只负责凑数据，排版交给 card.js。 */

// 每个说话人说了多久、说了几句。时长按「这人占的句子时长」加总 ——
// 同一句话被拆成两段时，两段各算各的，加起来就是原句长度，不会重复也不会漏
function speakerStats(list) {
  const m = new Map();
  for (const p of list || []) {
    if (p == null || p.speaker == null) continue;
    const sec = Math.max(0, Number(p.end) - Number(p.start));
    const cur = m.get(p.speaker) || { n: p.speaker, count: 0, seconds: 0 };
    cur.count += 1;
    cur.seconds += sec;
    m.set(p.speaker, cur);
  }
  return [...m.values()]
    .map((s) => ({ ...s, seconds: +s.seconds.toFixed(1) }))
    .sort((a, b) => a.n - b.n);
}

// 「产品评审会.wav」→「产品评审会」。文件名当标题最贴切，
// 用户一眼知道是哪场会，不用自己想
function titleOf(name) {
  const base = String(name || '').replace(/^.*[\\/]/, '');
  const cut = base.replace(/\.[A-Za-z0-9]{1,5}$/, '').trim();
  return cut || '会议纪要';
}

function todayText() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} 星期${week}`;
}

function buildCardData() {
  const parts = parseMinutes(minutesMd);
  const speakers = speakerStats(pieces);

  return {
    title: titleOf(currentName),
    date: todayText(),
    duration: currentDur,
    sentences: pieces.length,
    speakers,
    summary: parts.summary,
    points: parts.points,
    decisions: parts.decisions,
    // 卡片上的待办跟下面那条「存进待办」用的是同一份，不会两处对不上
    todos: pickedTodos.map((t) => ({ who: t.who, what: t.what || t.raw, when: t.when })),
  };
}

function flash(btn, word) {
  const old = btn.textContent;
  btn.textContent = word;
  setTimeout(() => { btn.textContent = old; }, 1200);
}

document.getElementById('copy').addEventListener('click', async () => {
  const text = currentText();
  if (!text) return;
  try {
    await window.pet.asrCopy(text);
    flash(document.getElementById('copy'), '已复制');
  } catch {}
});

document.getElementById('save').addEventListener('click', async () => {
  const text = currentText();
  if (!text) return;
  try {
    const r = await window.pet.asrSave(text);
    if (r && r.ok) flash(document.getElementById('save'), '已保存');
  } catch {}
});

/* 存成图：只能存纪要（原文没有总结、决定这些块，画出来是个空壳）。
   截图在主进程做，这边只管等 —— 生成一张长图要一两秒，
   期间把按钮按住，免得连点生成好几份 */
const saveImgEl = document.getElementById('saveImg');

saveImgEl.addEventListener('click', async () => {
  if (saveImgEl.disabled) return;
  if (!minutesMd) return;

  saveImgEl.disabled = true;
  const old = saveImgEl.textContent;
  saveImgEl.textContent = '正在生成…';

  try {
    const r = await window.pet.asrSaveImage(buildCardData());
    if (r && r.ok) {
      saveImgEl.textContent = '已保存';
      setTimeout(() => { saveImgEl.textContent = old; saveImgEl.disabled = !minutesMd; }, 1200);
      return;
    }
    if (r && r.canceled) {
      saveImgEl.textContent = old;
      saveImgEl.disabled = !minutesMd;
      return;
    }
    saveImgEl.textContent = '没生成出来';
    setTimeout(() => { saveImgEl.textContent = old; saveImgEl.disabled = !minutesMd; }, 1600);
  } catch (e) {
    saveImgEl.textContent = '没生成出来';
    setTimeout(() => { saveImgEl.textContent = old; saveImgEl.disabled = !minutesMd; }, 1600);
  }
});

for (const b of document.querySelectorAll('#tabs .tab')) {
  b.addEventListener('click', () => switchTab(b.dataset.tab));
}

/* 图文 / 文本 切换 */
for (const b of document.querySelectorAll('#minutesModes .mmode')) {
  b.addEventListener('click', () => {
    if (minutesMode === b.dataset.mode) return;
    paintMinutes(b.dataset.mode);
  });
}

/* 「原文」小按钮：跳到原文页那一句，顺手从那儿放。
   先切页签再跳 —— jumpRawTo 会改播放条，
   页签没切过去的话用户只听见响，看不见高亮的是哪句。 */
minutesBodyEl.addEventListener('click', (e) => {
  const btn = e.target.closest('.mv-src');
  if (!btn) return;
  const sec = Number(btn.dataset.sec);
  if (!Number.isFinite(sec)) return;

  switchTab('raw');

  /* 有录音就从那一句开始放；录音已经删了、或者这段没存进库，
     就只跳过去看字 —— 按钮上写的是「原文」，不是「播放」，
     点了跳不过去才叫骗人。 */
  if (rawUrl) jumpRawTo(sec);

  // 那句可能不在屏幕里：把它滚到视野中间，人一眼能找到
  const row = [...segListEl.children].find((r) => Number(r.dataset.start) === sec);
  if (!row) return;
  setRawSeg(row);
  const list = segListEl.getBoundingClientRect();
  const box = row.getBoundingClientRect();
  const top = box.top - list.top;
  if (top < 8 || top + box.height > list.height - 8) {
    segListEl.scrollTop += top - list.height / 3;
  }
});

makeMinutesEl.addEventListener('click', runMinutes);

closeEl.addEventListener('click', () => window.pet.asrClose());

/* ---------- 主进程推过来的进度和结果 ---------- */

window.pet.onAsrProgress((p) => {
  if (!p) return;
  // 已经收工了就别再画进度条。
  // 线程那边是「先推最后一句，再回完成」，两条消息走不同的通道，
  // 偶尔会晚到一步，把刚收起来的进度条又拉出来
  if (!working) return;
  if (p.phase === 'engine' || p.phase === 'model' || p.phase === 'diar') {
    // 下载：有总量就算百分比，没有就让它游走
    const pct = p.total ? (p.done / p.total) * 100 : null;
    setProgress(p.text || '正在下载', pct, pct == null);
  } else if (p.phase === 'load' || p.phase === 'verify' || p.phase === 'diar-load') {
    setProgress(p.text || '正在加载', null, true);
  } else if (p.phase === 'run') {
    const pct = p.total ? (p.done / p.total) * 100 : null;
    setProgress('正在转写…', pct, pct == null);
  } else if (p.phase === 'diar-run') {
    // 分辨谁在说话：这一步可能跑几十秒，进度按块数算
    const pct = p.total ? (p.done / p.total) * 100 : null;
    setProgress('正在分辨谁在说话…', pct, pct == null);
  }
});

window.pet.onAsrPiece((piece, info) => {
  if (!piece) return;
  // 逐句攒起来：整理纪要时整段发给 AI，不用再从界面上抠文字
  pieces.push(piece);
  addSegment(piece, true);
  if (info && info.total) {
    setProgress('正在转写…', (info.done / info.total) * 100, false);
  }
});

/* 分辨完谁在说话，整份结果重发一次（带 speaker 字段）。
   这时候字早就显示完了，只是把「说话人1/2」补上去 ——
   所以用户是先看到字、再看到人名，不用干等分离跑完。
   顶部那行元信息不在这里改：handleFile 收尾时会整条重写，
   这里改了也只是闪一下。 */
window.pet.onAsrSpeakers((list) => {
  if (!Array.isArray(list) || !list.length) return;
  if (!working) return;              // 已经收工 / 换了录音，这次作废
  pieces = list;
  redrawSegments(pieces);
});

/* 这条只在「没在转的时候线程出事」才来（转写中出错走 invoke 的 reject，
   已经在 handleFile 里接住了）。多半是线程在空闲时自己崩了，
   下一次转会自动重起一个，这里只是让用户知道一声。 */
window.pet.onAsrError((msg) => {
  if (working) return;
  showError('语音组件出了点问题', (msg || '') + '。再拖一次试试，不行就重启一下桌宠。');
});

/* 手机传上来一段录音。
   内容跟「选文件」拿到的一样（主进程读好的二进制），
   直接走同一条转码 + 转写的路，不用另写一套。 */
window.pet.onAsrPhoneAudio((buf, meta) => {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (!u8.byteLength) return;

  // 按格式起个像样的文件名，结果栏上写着好看，也能看出是手机传的。
  // 主进程那边已经存进库了，会带 id 和名字回来 —— 用它的，
  // 这样库里那条和界面上这段对得上（删、重新转都靠这个 id）
  const type = String((meta && meta.type) || '');
  let ext = 'webm';
  if (/mp4|aac|m4a/i.test(type)) ext = 'm4a';
  else if (/ogg/i.test(type)) ext = 'ogg';
  else if (/wav/i.test(type)) ext = 'wav';

  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const fallback = `手机录音 ${pad(d.getHours())}:${pad(d.getMinutes())}.${ext}`;
  const name = (meta && meta.name) || fallback;

  // 手机那边传完了就把面板收起来，让出位置给进度条和结果
  phonePaneEl.hidden = true;
  phoneRunning = false;
  phoneStateEl.textContent = '手机还没连上';
  phoneStopBtnEl.hidden = true;

  // recId 带过去，转完的文字才会存回库里那一条
  handleFile({ name, size: u8.byteLength, data: u8, recId: (meta && meta.id) || '' });
});

/* 第一次打开先确认一下引擎装没装：没装就说明白，
   别让人以为点了没反应 */
window.pet.asrStatus().then((st) => {
  if (st && !st.ready) {
    // 不弹错误，只在进度条位置写一行说明，等用户真拖文件时再下
    setProgress('第一次用要先下载语音组件（约 92MB），之后就不用再下了。分出谁在说话还要再下 33MB，用到了才下', null, false);
    pfillEl.style.width = '0%';
    progPctEl.textContent = '';
  }
}).catch(() => {});
