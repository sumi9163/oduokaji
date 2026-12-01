/* ============================================================
   起一卦窗口
   ------------------------------------------------------------
   按点下按钮的那一刻起卦。所有计算和卦意都在主进程，这里只管显示。
   卦意是白话读法，倾向只有「顺 / 平 / 缓」三档 ——
   不打分、不排等级，也不用吉凶断语。
   ============================================================ */

const $ = (id) => document.getElementById(id);

let busy = false;

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* 六条爻，从下往上画。动爻用紫色标出来。 */
function drawLines(lines, moving) {
  return lines.map((v, i) => {
    const yang = v === 1;
    const cls = 'yao' + (yang ? ' yang' : ' yin') + (i + 1 === moving ? ' moving' : '');
    const bar = yang ? '<i></i>' : '<i></i><i></i>';
    return `<div class="${cls}" title="${i + 1 === moving ? '动爻' : ''}">${bar}</div>`;
  }).join('');
}

function show(r) {
  $('ask').hidden = true;
  $('result').hidden = false;

  $('castTime').textContent = r.castAt;
  $('castSub').textContent =
    `${r.lunarText} · ${r.shichen.name}（${r.shichen.range}）`;

  const hasQ = !!(r.question && r.question.trim());
  $('qbox').hidden = !hasQ;
  if (hasQ) $('qText').textContent = r.question;

  $('guaLines').innerHTML = drawLines(r.lines, r.movingLine);
  $('guaName').textContent = r.hexagram.fullName;
  $('guaSub').textContent =
    `第 ${r.hexagram.number} 卦 · ${r.upper.symbol}${r.lower.symbol} ${r.upper.name}上${r.lower.name}下`;

  // 卦意：主进程给了就画，没给（老版本存档之类）就整块不出现
  const rd = r.reading;
  $('reading').hidden = !rd;
  if (rd) {
    $('rdImage').textContent = rd.image;
    $('rdFit').textContent = rd.fit;
    $('rdNote').textContent = rd.note;
    $('rdTone').textContent = rd.toneText;
    $('rdTone').dataset.tone = rd.tone;
  }

  $('moveLabel').textContent = r.movingLabel;
  $('changedName').textContent = r.changed.hexagram.fullName;
  $('moveText').textContent = r.movingText || '';

  $('disclaimer').textContent = r.disclaimer;

  // 换内容后重新播放浮入动画
  const el = $('result');
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = '';

  $('page').scrollTop = 0;
}

function back() {
  $('result').hidden = true;
  $('ask').hidden = false;
  $('question').value = '';
  $('question').focus();
}

async function cast() {
  if (busy) return;
  busy = true;
  const btn = $('castBtn');
  btn.disabled = true;
  btn.textContent = '正在起卦…';

  let r = null;
  try {
    r = await window.pet.hexagramCast($('question').value);
  } catch {
    r = null;
  }

  busy = false;
  btn.disabled = false;

  if (!r || !r.ok) {
    btn.textContent = (r && r.error) || '没能起卦，再试一次';
    setTimeout(() => { btn.textContent = '起一卦'; }, 2200);
    return;
  }
  btn.textContent = '起一卦';
  show(r);
}

$('castBtn').addEventListener('click', cast);
$('againBtn').addEventListener('click', back);
$('doneBtn').addEventListener('click', () => window.pet.hexagramClose());
$('close').addEventListener('click', () => window.pet.hexagramClose());

// 输入框里按回车也能起卦
$('question').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); cast(); }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') window.pet.hexagramClose();
});

$('disclaimer').textContent = '梅花易数按此刻的时间起卦，是一种传统的起卦游戏。它不预测未来，也不构成任何建议。';
$('question').focus();
