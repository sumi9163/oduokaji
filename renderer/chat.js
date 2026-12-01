/* ============================================================
   聊聊天窗口
   ------------------------------------------------------------
   左边是它，右边是你。没配 AI 就走本地台词，配了才联网。
   聊天记录只放在这个页面里，关掉窗口就清空。
   ============================================================ */

const $ = (id) => document.getElementById(id);

let history = [];              // [{ role:'user'|'assistant', content }]
let status = { ready: false, enabled: false, baseUrl: '', model: '', hasKey: false };
let busy = false;
let draft = '';

/* ---------- 小工具 ---------- */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function tip(el, text, kind) {
  el.textContent = text || '';
  el.className = 'tip' + (kind ? ' ' + kind : '');
}

function scrollToEnd() {
  const log = $('log');
  log.scrollTop = log.scrollHeight;
}

/* ---------- 状态标签 ---------- */
function paintStatus() {
  const chip = $('state');
  if (status.ready) {
    chip.textContent = 'AI 陪聊';
    chip.className = 'chip ai';
  } else {
    chip.textContent = '本地陪聊';
    chip.className = 'chip local';
  }
}

/* ---------- 渲染一条消息 ---------- */
function addMsg(role, text, note) {
  $('welcome').hidden = true;

  const wrap = document.createElement('div');
  wrap.className = 'msg ' + (role === 'user' ? 'me' : 'pet');

  const av = document.createElement('div');
  av.className = 'avatar';
  av.innerHTML = role === 'user' ? esc('你') : icon('sparkle');

  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.textContent = text;
  if (note) {
    const n = document.createElement('span');
    n.className = 'note';
    n.textContent = note;
    bubble.appendChild(n);
  }

  wrap.appendChild(av);
  wrap.appendChild(bubble);
  $('log').appendChild(wrap);
  scrollToEnd();
  return wrap;
}

/* 等回复时的三个点 */
function addTyping() {
  $('welcome').hidden = true;
  const wrap = document.createElement('div');
  wrap.className = 'msg pet';
  wrap.id = 'typingRow';
  wrap.innerHTML =
    '<div class="avatar">' + icon('sparkle') + '</div>' +
    '<div class="bubble"><span class="typing"><i></i><i></i><i></i></span></div>';
  $('log').appendChild(wrap);
  scrollToEnd();
  return wrap;
}

function removeTyping() {
  const el = $('typingRow');
  if (el) el.remove();
}

/* ---------- 发送 ---------- */
async function send(text) {
  const msg = String(text || '').trim();
  if (!msg || busy) return;

  busy = true;
  $('sendBtn').disabled = true;
  $('input').value = '';
  draft = '';
  autoGrow();

  addMsg('user', msg);
  history.push({ role: 'user', content: msg });
  addTyping();

  let res = { reply: '（没收到回复）', via: 'local' };
  try {
    res = await window.pet.chatSend(msg, history.slice(0, -1));
  } catch {
    res = { reply: '我这边出了点小问题，等会儿再聊？', via: 'local' };
  }

  removeTyping();
  const reply = res.reply || '……';
  addMsg('pet', reply, res.note);
  history.push({ role: 'assistant', content: reply + (res.note ? '\n' + res.note : '') });

  busy = false;
  $('sendBtn').disabled = false;
  $('input').focus();
}

/* ---------- 输入框 ---------- */
function autoGrow() {
  const el = $('input');
  el.style.height = 'auto';
  el.style.height = Math.min(120, el.scrollHeight) + 'px';
}

$('input').addEventListener('input', () => {
  draft = $('input').value;
  autoGrow();
});

$('input').addEventListener('keydown', (e) => {
  // 回车发送，Shift+回车换行
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    send($('input').value);
  }
});

$('sendBtn').addEventListener('click', () => send($('input').value));

/* 开场那几句，点一下就发出去 */
document.querySelectorAll('.chipBtn').forEach((b) => {
  b.addEventListener('click', () => send(b.dataset.say));
});

/* ---------- 清空 ---------- */
$('clearBtn').addEventListener('click', () => {
  history = [];
  $('log').querySelectorAll('.msg').forEach((m) => m.remove());
  $('welcome').hidden = false;
  $('input').value = '';
  draft = '';
  autoGrow();
  $('input').focus();
});

/* ---------- 设置 ---------- */
function openSettings() {
  $('setUrl').value = status.baseUrl || '';
  $('setModel').value = status.model || '';
  $('setKey').value = '';
  $('setKey').placeholder = status.hasKey ? '已保存，留空不改' : '没填就是本地陪聊';
  $('setOn').checked = !!status.enabled;
  $('mClearKey').hidden = !status.hasKey;
  tip($('setTip'), '');
  $('modal').hidden = false;
  setTimeout(() => $('setUrl').focus(), 30);
}

$('setBtn').addEventListener('click', openSettings);
$('mCancel').addEventListener('click', () => { $('modal').hidden = true; });
$('modal').addEventListener('click', (e) => {
  if (e.target === $('modal')) $('modal').hidden = true;
});

async function saveSettings(clearKey) {
  const r = await window.pet.chatSave({
    baseUrl: $('setUrl').value,
    model: $('setModel').value,
    key: $('setKey').value,
    enabled: $('setOn').checked,
    clearKey,
  });
  status = await window.pet.chatStatus();
  paintStatus();
  $('modal').hidden = true;

  if (clearKey) {
    addMsg('pet', '钥匙清掉了。想再用 AI 就重新填一把');
  } else {
    addMsg('pet', status.ready
      ? '设置好啦，我现在能接 AI 了'
      : '记下了。想用 AI 的话，地址、模型名、钥匙都要填全，并勾上「启用 AI」');
  }
}

$('mSave').addEventListener('click', () => saveSettings(false));
$('mClearKey').addEventListener('click', () => saveSettings(true));

/* ---------- 窗口 ---------- */
$('close').addEventListener('click', () => window.pet.chatClose());

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('modal').hidden) $('modal').hidden = true;
  else window.pet.chatClose();
});

/* ---------- 启动 ---------- */
(async function init() {
  try { status = await window.pet.chatStatus(); } catch {}
  paintStatus();

  // 开场先不塞消息，让「我在呀」和那几句快捷话留在页面上；
  // 一说第一句，它就自己收起来。
  autoGrow();
  $('input').focus();
})();
