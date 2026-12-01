/* ============================================================
   每日运势窗口
   ------------------------------------------------------------
   六个固定板块：整体 / 感情 / 事业学业 / 财运 / 幸运色数字 / 宜忌。
   外加一张月相卡（月相 / 月亮星座 / 照亮比例）。
   资料（公历生日、时辰、性别）存在主进程那边，这里只负责显示和编辑。
   所有内容都是本机算的，不联网。
   ============================================================ */

const $ = (id) => document.getElementById(id);

const SHICHEN = [
  { v: '', label: '不确定' },
  { v: '0', label: '子时 23:00–00:59' },
  { v: '1', label: '丑时 01:00–02:59' },
  { v: '2', label: '寅时 03:00–04:59' },
  { v: '3', label: '卯时 05:00–06:59' },
  { v: '4', label: '辰时 07:00–08:59' },
  { v: '5', label: '巳时 09:00–10:59' },
  { v: '6', label: '午时 11:00–12:59' },
  { v: '7', label: '未时 13:00–14:59' },
  { v: '8', label: '申时 15:00–16:59' },
  { v: '9', label: '酉时 17:00–18:59' },
  { v: '10', label: '戌时 19:00–20:59' },
  { v: '11', label: '亥时 21:00–22:59' },
];

const EMPTY_CFG = {
  birthday: '', shichen: null, time: '', ziPeriod: null,
  place: '', tz: '', gender: '', mbti: '',
};

/* MBTI 下拉：先空着，再 16 型。顺序按四个维度的常见分组排，
   找起来比字母序顺眼。 */
const MBTI_LIST = [
  ['', '先不填'],
  ['INTJ', 'INTJ 建筑师'], ['INTP', 'INTP 逻辑学家'],
  ['ENTJ', 'ENTJ 指挥官'], ['ENTP', 'ENTP 辩论家'],
  ['INFJ', 'INFJ 提倡者'], ['INFP', 'INFP 调停者'],
  ['ENFJ', 'ENFJ 主人公'], ['ENFP', 'ENFP 竞选者'],
  ['ISTJ', 'ISTJ 物流师'], ['ISFJ', 'ISFJ 守卫者'],
  ['ESTJ', 'ESTJ 总经理'], ['ESFJ', 'ESFJ 执政官'],
  ['ISTP', 'ISTP 鉴赏家'], ['ISFP', 'ISFP 探险家'],
  ['ESTP', 'ESTP 企业家'], ['ESFP', 'ESFP 表演者'],
];

function fillMbti(sel) {
  sel.innerHTML = MBTI_LIST.map(([v, label]) => `<option value="${v}">${label}</option>`).join('');
}

let state = {
  cfg: { ...EMPTY_CFG },
  reading: null,
  generic: false,
};

function fillShichen(sel) {
  sel.innerHTML = SHICHEN.map((s) => `<option value="${s.v}">${s.label}</option>`).join('');
}

/* 出生地列表由主进程给（那边和时区表是同一份，不会对不上） */
let PLACES = [];
function fillPlaces(sel) {
  sel.innerHTML = ['<option value="">先不填</option>']
    .concat(PLACES.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`))
    .join('');
}

function syncForm(prefix, cfg) {
  $(prefix + 'Bday').value = cfg.birthday || '';
  $(prefix + 'Time').value = cfg.time || '';
  $(prefix + 'Hour').value = cfg.shichen == null ? '' : String(cfg.shichen);
  $(prefix + 'Zi').value = cfg.ziPeriod || '';
  $(prefix + 'Place').value = cfg.place || '';
  // 选了地点就已经有明确时区了，不用再让用户看时区名；手动填的才显示出来
  $(prefix + 'Tz').value = cfg.place ? '' : (cfg.tz || '');
  $(prefix + 'Gender').value = cfg.gender || '';
  $(prefix + 'Mbti').value = cfg.mbti || '';
  syncZiRow(prefix);
  syncTzRow(prefix);
}

/* 选了出生地就把手动时区框藏起来，免得两个来源打架 */
function syncTzRow(prefix) {
  const hasPlace = !!$(prefix + 'Place').value;
  $(prefix + 'TzWrap').hidden = hasPlace;
  if (hasPlace) $(prefix + 'Tz').value = '';
}

/* 只有选了「子时」才问是 23 点还是 0 点。
   填了精确时间就整行藏起来 —— 时间已经说清楚了，不用再问一遍。 */
function syncZiRow(prefix) {
  const hasTime = !!($(prefix + 'Time').value || '').trim();
  const isZi = $(prefix + 'Hour').value === '0';
  $(prefix + 'ZiWrap').hidden = !isZi || hasTime;
  if (hasTime) $(prefix + 'Zi').value = '';
}

/* 精确时间一填，时辰下拉就跟着自动变，免得两边对不上 */
function syncHourFromTime(prefix) {
  const t = parseTime($(prefix + 'Time').value);
  if (!t) { syncZiRow(prefix); return; }
  $(prefix + 'Hour').value = String(shichenIndex(t.h));
  syncZiRow(prefix);
}

function parseTime(v) {
  const s = String(v == null ? '' : v).trim();
  let m = /^(\d{1,2}):(\d{2})$/.exec(s);
  let h, mi;
  if (m) { h = Number(m[1]); mi = Number(m[2]); }
  else {
    m = /^(\d{2})(\d{2})$/.exec(s);
    if (!m) return null;
    h = Number(m[1]); mi = Number(m[2]);
  }
  return h >= 0 && h <= 23 && mi >= 0 && mi <= 59 ? { h, mi } : null;
}

function shichenIndex(h) {
  if (h === 23 || h < 1) return 0;
  return Math.floor((h + 1) / 2);
}

/* 收集表单里的资料，两个表单共用 */
function readForm(prefix) {
  const time = ($(prefix + 'Time').value || '').trim();
  const hourVal = $(prefix + 'Hour').value;
  return {
    birthday: $(prefix + 'Bday').value,
    time,
    shichen: hourVal === '' ? null : Number(hourVal),
    ziPeriod: $(prefix + 'Zi').value || null,
    place: $(prefix + 'Place').value || '',
    tz: ($(prefix + 'Tz').value || '').trim(),
    gender: $(prefix + 'Gender').value,
    mbti: $(prefix + 'Mbti').value || '',
  };
}

function tip(el, text, kind) {
  el.textContent = text || '';
  el.className = 'tip';
  if (kind) {
    // 同样的错连点两次也要再抖一下：先让浏览器重排，再挂类名
    void el.offsetWidth;
    el.className = 'tip ' + kind;
  }
}

/* ---------- 显示解读 ---------- */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function render(r) {
  state.reading = r;
  $('setup').hidden = true;
  $('loading').hidden = true;
  $('reading').hidden = false;

  const p = r.profile;
  // 星座用线条小图标画出来，不再用 ♈ 这类字符
  $('heroOrb').innerHTML = r.sign ? icon('zodiac-' + r.sign.key) : icon('sparkle');
  $('heroName').textContent = r.sign ? r.sign.name : '今日运势';
  // 这里只放今天的日期和生肖，别混在一起看着像「今天是农历几号」
  const subParts = [r.label];
  if (p && p.zodiac) subParts.push(`属${p.zodiac}`);
  $('heroSub').textContent = subParts.join(' · ');

  $('heroLevel').textContent = r.level;
  // 星星一颗一颗弹出来，慢一点才有仪式感
  const stars = [];
  for (let i = 0; i < 5; i++) {
    const on = i < r.stars;
    stars.push(
      `<span class="${on ? 'on' : 'off'}" style="animation-delay:${0.16 + i * 0.07}s">${icon(on ? 'star' : 'star-outline')}</span>`
    );
  }
  $('heroStars').innerHTML = stars.join('');

  // 资料不够算完整四柱时，明说缺什么，不装作算出来了
  $('note').textContent = (p && p.note) || '';
  $('note').hidden = !(p && p.note);

  // 日主没定下来时，今天的宜忌用词和几个板块的主句是按当天干支估的 —— 说清楚，
  // 但不吓人：其它几块照常显示。通用版没有八字，不提这茬。
  // 判断只用计算层给的可靠性和「有没有资料」两样，页面不自己重推一遍规则。
  const limited = !!(p && !r.reliableGod);
  $('godLimit').textContent = limited
    ? '日柱还没定准，今天宜忌的用词和几个板块的主句会按当天干支估算，参考时可以把这部分看得宽一些。星级、月相、幸运色和幸运数字仍会照常显示。'
    : '';
  $('godLimit').hidden = !limited;

  // 月相：单独一块，跟下面的建议分开看
  const m = r.moon;
  $('moonCard').hidden = !m;
  if (m) {
    $('moonPhase').textContent = m.phase;
    $('moonSign').innerHTML = icon('zodiac-' + m.sign.key) + ' ' + esc(m.sign.name);
    $('moonIllum').textContent = '约 ' + m.illumination + '%';
    $('moonHint').textContent = m.note
      + '。月相按当天正午近似算的，照亮比例是个约数；它和今日干支，再加上你的星座五行，一起决定上面几颗星。';
  }

  $('secOverall').textContent = r.overall;
  $('secLove').textContent = r.love;
  $('secCareer').textContent = r.career;
  $('secMoney').textContent = r.money;

  $('luckSwatch').style.background = r.color.hex;
  $('luckSwatch').style.color = r.color.hex; // 外圈光晕跟着色走
  $('luckColor').textContent = r.color.name;
  $('luckNumber').textContent = String(r.number);

  $('listGood').innerHTML = r.good.map((x) => `<li>${esc(x)}</li>`).join('');
  $('listBad').innerHTML = r.bad.map((x) => `<li>${esc(x)}</li>`).join('');
  $('quote').textContent = r.line;

  $('genericBtn').hidden = !p;
  $('editBtn').textContent = p ? '修改资料' : '填写资料';
  $('barDate').textContent = r.label;
  $('page').scrollTop = 0;
  playIn();
}

/* 每次换一份解读，卡片都重新浮一遍。
   先摘掉类名、强制重排，再挂回去，动画才会重播。 */
function playIn() {
  const el = $('reading');
  el.classList.remove('in');
  void el.offsetWidth;
  el.classList.add('in');
}

async function load(generic, opts) {
  state.generic = !!generic;
  const withLoading = !!(opts && opts.loading);
  if (withLoading) {
    $('setup').hidden = true;
    $('reading').hidden = true;
    $('loading').hidden = false;
  }
  const t0 = performance.now();
  const r = await window.pet.fortuneReading(state.generic);
  if (withLoading) {
    // 本机算得飞快，留一点时间让水晶球转完，别一闪而过
    const left = 760 - (performance.now() - t0);
    if (left > 0) await new Promise((res) => setTimeout(res, left));
  }
  if (r) render(r);
}

async function loadCfg() {
  try {
    const c = await window.pet.fortuneGetCfg();
    if (c) state.cfg = c;
  } catch {}
  syncForm('f', state.cfg);
  syncForm('e', state.cfg);
}

/* ---------- 首次设置 ---------- */
$('setupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('setupSave');
  const form = readForm('f');
  if (!String(form.birthday || '').trim() && !form.mbti) {
    tip($('setupTip'), '填个生日，或者选一个 MBTI，至少给一样', 'err');
    return;
  }
  btn.disabled = true;
  tip($('setupTip'), '正在保存…');
  const r = await window.pet.fortuneSetProfile(readForm('f'));
  btn.disabled = false;
  if (!r || !r.ok) {
    tip($('setupTip'), (r && r.error) || '日期没看懂，像 1998-05-20 这样写', 'err');
    return;
  }
  state.cfg = r.cfg;
  tip($('setupTip'), '', '');
  await load(false, { loading: true });
});

$('setupSkip').addEventListener('click', () => {
  load(true, { loading: true });
});

/* ---------- 修改资料 ---------- */
function openEdit() {
  syncForm('e', state.cfg);
  tip($('editTip'), '');
  $('modal').hidden = false;
  setTimeout(() => $('eBday').focus(), 30);
}

$('editBtn').addEventListener('click', openEdit);
$('mCancel').addEventListener('click', () => { $('modal').hidden = true; });
$('modal').addEventListener('click', (e) => {
  if (e.target === $('modal')) $('modal').hidden = true;
});

$('editForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const r = await window.pet.fortuneSetProfile(readForm('e'));
  if (!r || !r.ok) {
    tip($('editTip'), (r && r.error) || '日期没看懂，像 1998-05-20 这样写', 'err');
    return;
  }
  state.cfg = r.cfg;
  $('modal').hidden = true;
  await load(false, { loading: true });
});

$('mClear').addEventListener('click', async () => {
  await window.pet.fortuneClearProfile();
  state.cfg = { ...EMPTY_CFG };
  $('modal').hidden = true;
  await load(true, { loading: true });
});

/* 时间 / 时辰 / 子时 / 出生地 联动 */
['f', 'e'].forEach((p) => {
  $(p + 'Time').addEventListener('input', () => syncHourFromTime(p));
  $(p + 'Hour').addEventListener('change', () => syncZiRow(p));
  $(p + 'Place').addEventListener('change', () => syncTzRow(p));
});

$('genericBtn').addEventListener('click', () => {
  load(true, { loading: true });
});

/* ---------- 窗口 ---------- */
$('close').addEventListener('click', () => window.pet.fortuneClose());
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('modal').hidden) $('modal').hidden = true;
  else window.pet.fortuneClose();
});

/* ---------- 背景星点 ---------- */
/* 位置写死一组，每颗亮的时间错开，看起来才像在眨眼 */
function sprinkleStars() {
  const box = $('stars');
  const SPOTS = [
    [7, 9, 2.2], [18, 22, 1.6], [31, 6, 2.6], [44, 17, 1.8], [58, 8, 2.2],
    [71, 25, 1.5], [84, 12, 2.4], [93, 33, 1.7], [12, 41, 1.9], [26, 56, 2.3],
    [39, 36, 1.4], [52, 63, 2.1], [66, 47, 1.8], [79, 59, 2.5], [90, 71, 1.6],
    [5, 68, 2.0], [22, 79, 1.5], [35, 88, 2.2], [48, 74, 1.7], [63, 85, 1.9],
    [76, 92, 1.4], [88, 46, 2.0], [15, 94, 1.6], [57, 29, 1.5],
  ];
  box.innerHTML = SPOTS.map(([x, y, s], i) => {
    const size = i % 5 === 0 ? 3 : 2;
    const delay = ((i * 0.53) % 3.4).toFixed(2);
    const dur = (2.8 + (i % 4) * 0.55).toFixed(2);
    return `<i style="left:${x}%;top:${y}%;width:${size}px;height:${size}px;` +
      `animation-delay:${delay}s;animation-duration:${dur}s"></i>`;
  }).join('');
}

/* ---------- 启动 ---------- */
(async function init() {
  fillShichen($('fHour'));
  fillShichen($('eHour'));
  fillMbti($('fMbti'));
  fillMbti($('eMbti'));
  try {
    PLACES = (await window.pet.fortunePlaces()) || [];
  } catch { PLACES = []; }
  fillPlaces($('fPlace'));
  fillPlaces($('ePlace'));
  $('barDate').textContent = '';
  sprinkleStars();
  await loadCfg();
  // 生日或 MBTI 任填一样就算「有资料」—— MBTI 自己也能单独出运势
  if (state.cfg.birthday || state.cfg.mbti) {
    await load(false, { loading: true });
  } else {
    // 没资料：先给设置页；想看通用版点「先看通用版」
    $('setup').hidden = false;
    $('reading').hidden = true;
    $('loading').hidden = true;
  }
})();
