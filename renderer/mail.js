/* ============================================================
   远程聊天窗口
   设置邮箱 → 发消息 → 收件箱 / 发件箱。
   真正的收发在主进程里（email.js），这里只管画和点。
   ============================================================ */

const $ = (id) => document.getElementById(id);

let state = { on: false, address: '', inbox: [], sent: [], unread: 0, lastError: '' };
let tab = 'in';          // in = 收件箱，sent = 发件箱
let friends = [];        // [{ email, name }]  name 是备注

/* ---------- 自己画的弹窗 ----------
   Electron 里 window.prompt / window.confirm 是**用不了**的（会直接报错），
   所以改名、删好友、清空这些都得用这个自己画的。
   withInput 为 true 时弹输入框（改名用）；否则只问一句「确定吗」。
   返回：输入框模式 → 填的内容（取消返回 null）；确认模式 → true（取消返回 false）。 */
let askResolve = null;

function askBox(msg, initial, okText) {
  const modal = $('modal');
  const input = $('mInput');
  const withInput = initial !== null && initial !== undefined;
  $('mMsg').textContent = msg;
  $('mOk').textContent = okText || '确定';
  input.hidden = !withInput;
  input.value = withInput ? String(initial) : '';
  modal.hidden = false;
  setTimeout(() => { if (withInput) { input.focus(); input.select(); } else { $('mOk').focus(); } }, 0);
  return new Promise((resolve) => { askResolve = resolve; });
}

function closeAsk(result) {
  $('modal').hidden = true;
  const r = askResolve;
  askResolve = null;
  if (r) r(result);
}

function askConfirm() {
  if (!askResolve) return;
  closeAsk($('mInput').hidden ? true : $('mInput').value);
}

/* ---------- 画界面 ---------- */
function showSetup() {
  $('setup').hidden = false;
  $('main').hidden = true;
}

function showMain() {
  $('setup').hidden = true;
  $('main').hidden = false;
  $('who').textContent = state.address || '';
  $('myId').textContent = state.address || '';
}

function fmtTime(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function renderList() {
  const ul = $('list');
  ul.innerHTML = '';
  const items = tab === 'in' ? (state.inbox || []) : (state.sent || []);
  $('empty').hidden = items.length > 0;
  $('empty').textContent = tab === 'in'
    ? '收件箱还是空的。朋友的桌宠给你发消息，收到就会出现在这儿。'
    : '发件箱还是空的。你发出去的消息会记在这儿。';

  // 新的排在最上面
  for (const m of [...items].reverse()) {
    const li = document.createElement('li');
    const incoming = tab === 'in';
    if (incoming && !m.read) li.classList.add('unread');
    if (!incoming) li.classList.add('out');

    const whoText = incoming ? (m.fromName || m.from) : ('发给 ' + (nameOfAddr(m.to) || m.to));
    // 左边那枚圆形「首字头像」用 CSS ::before 画，这里只把字传过去
    li.dataset.initial = (whoText.replace(/^发给\s*/, '').trim()[0] || '?').toUpperCase();

    const top = document.createElement('div');
    top.className = 'top';
    if (incoming && !m.read) {
      const dot = document.createElement('span');
      dot.className = 'dot';
      top.appendChild(dot);
    }
    const who = document.createElement('span');
    who.className = 'who2' + (incoming ? '' : ' to');
    who.textContent = whoText;
    who.title = incoming ? (m.from || '') : (m.to || '');
    const time = document.createElement('span');
    time.className = 'time';
    time.textContent = fmtTime(m.at);
    const del = document.createElement('button');
    del.className = 'del';
    del.textContent = '删';
    del.title = '删掉这条消息（只删本机记录，不动邮箱里的信）';
    del.addEventListener('click', () => doDelete(m.id));
    top.append(who, time, del);

    const txt = document.createElement('div');
    txt.className = 'txt';
    txt.textContent = m.text || '';

    li.append(top, txt);
    ul.appendChild(li);
  }
  $('inCount').textContent = (state.inbox || []).length;
}

/* ---------- 好友列表 ---------- */
// 邮箱地址 → 备注名（没备注返回空）
function nameOfAddr(addr) {
  const a = String(addr || '').trim().toLowerCase();
  const f = friends.find((x) => String(x.email || '').toLowerCase() === a);
  return f && f.name ? f.name : '';
}

function renderFriends() {
  const ul = $('friList');
  ul.innerHTML = '';
  $('friCount').textContent = friends.length;
  if (!friends.length) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = '还没有好友。加一个，才能互相收到消息。';
    ul.appendChild(li);
  }
  for (const f of friends) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'fname';
    name.textContent = f.name || '（没备注）';
    const addr = document.createElement('span');
    addr.className = 'faddr';
    addr.textContent = f.email;
    const ren = document.createElement('button');
    ren.className = 'mini';
    ren.textContent = '改名';
    ren.addEventListener('click', () => doRenameFriend(f.email));
    const del = document.createElement('button');
    del.className = 'mini del';
    del.textContent = '删';
    del.addEventListener('click', () => doRemoveFriend(f.email));
    li.append(name, addr, ren, del);
    ul.appendChild(li);
  }
  renderToSelect();
}

// 发消息那行的下拉：从好友里挑
function renderToSelect() {
  const sel = $('toSel');
  const cur = sel.value;
  sel.innerHTML = '';
  const ph = document.createElement('option');
  ph.value = '';
  ph.textContent = friends.length ? '从好友里选…' : '（还没有好友）';
  sel.appendChild(ph);
  for (const f of friends) {
    const o = document.createElement('option');
    o.value = f.email;
    o.textContent = f.name ? `${f.name}（${f.email}）` : f.email;
    sel.appendChild(o);
  }
  sel.value = friends.some((f) => f.email === cur) ? cur : '';
}

async function saveFriends() {
  const r = await window.pet.mailFriends(friends);
  friends = (r && r.friends) || [];
  renderFriends();
}

async function doAddFriend() {
  const email = $('friAddr').value.trim().toLowerCase();
  const name = $('friName').value.trim();
  if (!email || email.indexOf('@') < 0) { $('friTip').textContent = '邮箱地址不对'; $('friTip').className = 'hint err'; return; }
  if (friends.some((f) => f.email === email)) { $('friTip').textContent = '这个地址已经在好友列表里了'; $('friTip').className = 'hint err'; return; }
  friends.push({ email, name });
  await saveFriends();
  $('friAddr').value = '';
  $('friName').value = '';
  $('friTip').textContent = `已添加 ${name || email}`;
  $('friTip').className = 'hint ok';
}

async function doRenameFriend(email) {
  const f = friends.find((x) => x.email === email);
  if (!f) return;
  const v = await askBox(`给 ${email} 起个备注名（留空就取消备注）：`, f.name || '');
  if (v === null) return;
  f.name = v.trim().slice(0, 20);
  await saveFriends();
}

async function doRemoveFriend(email) {
  if (!(await askBox(`把 ${email} 从好友列表里删掉？\n删掉之后，他发来的消息就收不到了。`, null, '删掉'))) return;
  friends = friends.filter((f) => f.email !== email);
  await saveFriends();
}

async function doDelete(id) {
  const r = await window.pet.mailDel(tab, id);
  if (r && r.state) { state = r.state; renderList(); }
}

async function doClearBox() {
  const label = tab === 'in' ? '收件箱' : '发件箱';
  if (!(await askBox(`清空${label}里的所有消息？\n只删本机记录，不动邮箱里的信。`, null, '清空'))) return;
  const r = await window.pet.mailClearBox(tab);
  if (r && r.state) { state = r.state; renderList(); }
}

function render() {
  if (!state.on) { showSetup(); return; }
  showMain();
  renderFriends();
  renderList();
  if (state.lastError) {
    const tip = $('sendTip');
    tip.textContent = (state.paused ? '收信已暂停：' : '收信出错：') + explainError(state.lastError);
    tip.className = 'hint err';
    if (state.paused) {
      // 登录失败时程序会停下来（免得反复重试被服务器限流），
      // 这里说清楚「改好设置就会自动恢复」，免得用户以为坏了。
      const more = document.createElement('div');
      more.className = 'step';
      more.textContent = '程序已停止反复重试（避免被邮箱当成攻击而临时封禁）。改好授权码后点「重新设置」，会自动恢复收信。';
      tip.appendChild(more);
    }
  }
}

async function refresh() {
  state = await window.pet.mailState();
  const g = await window.pet.mailFriendsGet();
  friends = (g && g.friends) || [];
  render();
}

/* ---------- 设置邮箱 ---------- */
function setTip(text, cls) {
  $('setTip').textContent = text || '';
  $('setTip').className = 'hint' + (cls ? ' ' + cls : '');
}

/* 服务器报错往往是英文行话，翻译成人话，并列出该挨个检查什么 */
function explainError(msg) {
  const s = String(msg || '');
  if (/Login fail|password is incorrect|Account is abnormal/i.test(s)) {
    return '邮箱服务器拒绝了登录。按顺序检查：'
      + '① 授权码是不是复制错了——注意它**不是**你的 QQ 密码，是邮箱单独给的一串码；'
      + '② 授权码可能**过期了**（QQ 的授权码会失效），去邮箱网页版**重新生成一个**再填；'
      + '③ 确认邮箱设置里 POP3/SMTP 服务是**开启**状态；'
      + '④ 如果刚试了很多次，等 10 分钟再试（太频繁会被临时限制）。';
  }
  if (/unable to verify|self.signed|certificate/i.test(s)) {
    return '证书问题（一般程序会自动跳过，若反复出现请告诉我）';
  }
  if (/超时/.test(s)) return '连服务器超时了，检查一下网络';
  if (/ENOTFOUND|getaddrinfo/i.test(s)) return '找不到这个邮箱服务器，检查邮箱地址后缀对不对';
  return s;
}

/* 把「测试连接」的结果一步步列出来，卡在哪一步一眼就能看见 */
function showSteps(v) {
  const box = $('setTip');
  box.className = 'hint' + (v.ok ? ' ok' : ' err');
  box.textContent = '';
  const head = document.createElement('div');
  head.textContent = v.ok ? '连上了！现在可以给朋友发消息了。' : '连不上，卡在这一步：';
  box.appendChild(head);
  for (const s of (v.steps || [])) {
    const d = document.createElement('span');
    d.className = 'step good';
    d.textContent = s.name + (s.detail ? '（' + s.detail + '）' : '');
    box.appendChild(d);
  }
  if (!v.ok) {
    const d = document.createElement('span');
    d.className = 'step bad';
    d.textContent = explainError(v.error);
    box.appendChild(d);
  }
}

async function doSave() {
  const address = $('setAddr').value.trim();
  const pass = $('setPass').value;
  if (!address || address.indexOf('@') < 0) { setTip('邮箱地址不对', 'err'); return; }
  if (!pass) { setTip('还没填授权码', 'err'); return; }

  setTip('正在保存…');
  const r = await window.pet.mailSave({ address, pass });
  if (!r.ok) { setTip(r.error || '保存失败', 'err'); return; }

  setTip('保存好了，正在测试连接…');
  const v = await window.pet.mailVerify();
  showSteps(v);
  await refresh();
  if (v.ok) setTimeout(() => { if (state.on) render(); }, 600);
}

async function doTest() {
  const address = $('setAddr').value.trim();
  const pass = $('setPass').value;
  if (address && pass) {
    await window.pet.mailSave({ address, pass });
  }
  setTip('正在测试…');
  const v = await window.pet.mailVerify();
  showSteps(v);
}

/* ---------- 发消息 ---------- */
async function doSend() {
  const to = ($('toSel').value || $('toAddr').value).trim();
  const text = $('sendText').value.trim();
  if (!to) { $('sendTip').textContent = '先选一个好友，或填上邮箱地址'; $('sendTip').className = 'hint err'; return; }
  if (!text) { $('sendTip').textContent = '还没写内容'; $('sendTip').className = 'hint err'; return; }

  $('sendTip').textContent = '正在发…';
  $('sendTip').className = 'hint';
  const r = await window.pet.mailSend(to, text);
  if (!r.ok) { $('sendTip').textContent = '没发出去：' + r.error; $('sendTip').className = 'hint err'; return; }
  $('sendText').value = '';
  $('sendTip').innerHTML = '发出去了 ' + icon('check');
  $('sendTip').className = 'hint ok';
  await refresh();
}

// 把「发消息」那行填的地址，一键加为好友（备注留空，之后可以改）
async function doQuickAdd() {
  const to = ($('toSel').value || $('toAddr').value).trim().toLowerCase();
  if (!to || to.indexOf('@') < 0) { $('sendTip').textContent = '先填一个正确的邮箱地址'; $('sendTip').className = 'hint err'; return; }
  if (friends.some((f) => f.email === to)) { $('sendTip').textContent = `${to} 已经在好友列表里了`; $('sendTip').className = 'hint ok'; return; }
  friends.push({ email: to, name: '' });
  await saveFriends();
  $('sendTip').textContent = `已把 ${to} 加为好友（可在下面「好友列表」里改备注）`;
  $('sendTip').className = 'hint ok';
}

/* ---------- 事件绑定 ---------- */
$('close').addEventListener('click', () => window.pet.mailClose());
$('setGo').addEventListener('click', doSave);
$('setTest').addEventListener('click', doTest);
$('sendGo').addEventListener('click', doSend);
$('addFriend').addEventListener('click', doQuickAdd);
$('friAdd').addEventListener('click', doAddFriend);
$('clearBox').addEventListener('click', doClearBox);
$('sendText').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSend(); });
$('friName').addEventListener('keydown', (e) => { if (e.key === 'Enter') doAddFriend(); });
// 从下拉里选了好友，就清掉手填的地址（免得两个都填了不知道用哪个）
$('toSel').addEventListener('change', () => { if ($('toSel').value) $('toAddr').value = ''; });
$('toAddr').addEventListener('input', () => { if ($('toAddr').value) $('toSel').value = ''; });

// 自己画的弹窗：确定 / 取消 / 回车 / Esc
$('mOk').addEventListener('click', askConfirm);
$('mCancel').addEventListener('click', () => closeAsk(null));
$('mInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') askConfirm(); });
$('modal').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeAsk(null); });

$('copyId').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(state.address || '');
    $('sendTip').textContent = '邮箱ID 复制好了，发给朋友吧';
    $('sendTip').className = 'hint ok';
  } catch {
    $('sendTip').textContent = '复制失败，手动选中复制吧：' + (state.address || '');
    $('sendTip').className = 'hint err';
  }
});

$('reSet').addEventListener('click', () => {
  $('setAddr').value = state.address || '';
  $('setPass').value = '';
  setTip('');
  showSetup();
});

$('tabIn').addEventListener('click', () => {
  tab = 'in';
  $('tabIn').classList.add('on');
  $('tabSent').classList.remove('on');
  renderList();
});
$('tabSent').addEventListener('click', () => {
  tab = 'sent';
  $('tabSent').classList.add('on');
  $('tabIn').classList.remove('on');
  renderList();
});

$('checkNow').addEventListener('click', async () => {
  // 按钮里有个图标，只改文字那一截，别把图标一起冲掉
  const label = $('checkNow').querySelector('.t') || $('checkNow');
  $('checkNow').disabled = true;
  label.textContent = '收信中…';
  try {
    state = await window.pet.mailCheck();
    render();
  } finally {
    $('checkNow').disabled = false;
    label.textContent = '收一次';
  }
});

$('markRead').addEventListener('click', async () => {
  const r = await window.pet.mailRead();
  if (r && r.state) { state = r.state; render(); }
});

// 主进程推来的更新（收到新信 / 发信成功）
window.pet.onMailUpdate((payload) => {
  if (payload) { state = payload; render(); }
});

refresh();
