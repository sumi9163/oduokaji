/* ============================================================
   Pak 聊天室窗口
   三块界面轮着显示：大厅（开/找房间）→ 登录 → 聊天。
   真正的收发消息在主进程里，这里只管画和点。
   ============================================================ */

const $ = (id) => document.getElementById(id);

const lobbyEl = $('lobby');
const authEl = $('auth');
const chatEl = $('chat');

/* ---------- 自己画的弹窗 ----------
   Electron 里 window.confirm / alert 是**用不了**的（会直接报错），
   所以「清空聊天记录」的确认和失败提示都得用这个自己画的。
   askBox(提示语) → 点确定返回 true，点取消返回 false；
   showBox(提示语) → 只显示一句话，点确定关掉。 */
let askResolve = null;

function openBox(msg, okText, withCancel) {
  $('mMsg').textContent = msg;
  $('mOk').textContent = okText || '确定';
  $('mCancel').hidden = !withCancel;
  $('modal').hidden = false;
  setTimeout(() => $('mOk').focus(), 0);
  return new Promise((resolve) => { askResolve = resolve; });
}
function closeBox(result) {
  $('modal').hidden = true;
  const r = askResolve;
  askResolve = null;
  if (r) r(result);
}
function askBox(msg, okText) { return openBox(msg, okText, true); }
function showBox(msg) { return openBox(msg, '知道了', false); }

let state = { hosting: false, connected: false, user: '', roomName: '', users: [], friends: [], requests: [], lan: '', port: 47800, lastRoom: '', rooms: [], active: '' };
let hostAddrs = [];           // 自己的房间地址（有网卡几个就几个），复制按钮用
let joinTarget = '';          // 正在连的地址
let joinMode = 'login';       // login / register
let roomKey = '';             // 现在这界面显示的是哪一间（主进程那边用它认房间）
let lastUsers = [];
let renderedAvatars = [];     // 已经画出来的消息头像位置，名单一变就回来刷

/* ---------- 房间消息 / 私聊 分开存 ----------
   房间消息大家都看得见；私聊只有自己和对方看得见，所以各存各的。
   好友私聊按「对方名字」分开，点谁就翻谁那一摞。 */
let roomStore = [];           // 房间里的消息（按收到的顺序）
let roomIds = new Set();      // 房间消息 id，去重用
let dmStore = new Map();      // 好友名字 → [消息, ...]
let dmIds = new Set();        // 私聊消息 id，去重用
let unread = new Map();       // 好友名字 → 没看过的条数
let view = 'room';            // room = 大厅，dm = 和某个好友私聊
let dmPeer = '';              // 正在私聊的人
let paintedIds = new Set();   // 当前界面已经画过的消息 id

const isFriend = (name) => (state.friends || []).some((f) => f.name === name);
const isOnline = (name) => lastUsers.some((u) => u.name === name);

/* ---------- 头像 ----------
   只用「自己传的图」（data:image/... 开头的）。传过的会存在本机，
   下次进房间直接点一下就能用，不用重新找图、重新裁。 */
let pickedAvatar = '';         // 当前选中的头像（登录/注册用）
let hostAvatar = '';           // 开房间时选的头像
let avatarHistory = [];        // 用过的头像（最新的在最前面）

function avatarSrc(a) {
  const s = String(a || '');
  if (s.startsWith('data:')) return s;
  // 老账号以前选过现成的角色头像，还能照常显示；只是现在不再提供这种选项了
  if (s.startsWith('preset:')) return '../assets/' + s.slice(7) + '.png';
  return '';
}

/* 画「用过的头像」。点一下选中，右上角的 × 是从列表里删掉。
   列表空了就显示一句提示，让人知道该传一张了。 */
function renderPicker(boxId, emptyId, getSel, setSel) {
  const box = $(boxId);
  const sel = getSel();
  box.innerHTML = '';
  $(emptyId).hidden = avatarHistory.length > 0;

  for (const data of avatarHistory) {
    const cell = document.createElement('div');
    cell.className = 'avCell';

    const img = document.createElement('img');
    img.className = 'avOpt';
    img.src = data;
    img.title = '用这个头像';
    if (data === sel) img.classList.add('on');
    img.addEventListener('click', () => {
      setSel(data);
      for (const el of box.querySelectorAll('.avOpt')) el.classList.remove('on');
      img.classList.add('on');
    });

    const del = document.createElement('button');
    del.className = 'avDel';
    del.type = 'button';
    del.innerHTML = icon('close');
    del.title = '从用过的头像里删掉';
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      const r = await window.pet.roomForgetAvatar(data);
      avatarHistory = (r && r.avatarHistory) || avatarHistory.filter((x) => x !== data);
      if (getSel() === data) setSel('');
      renderPicker(boxId, emptyId, getSel, setSel);
    });

    cell.append(img, del);
    box.appendChild(cell);
  }
}

// 传了新头像：先存盘，再放到最前面重新画一遍。
// 存盘要当场做 —— 以前是等进房间才存，传完直接关窗口就白传了。
async function addToHistory(data, boxId, emptyId, getSel, setSel) {
  setSel(data);
  avatarHistory = [data, ...avatarHistory.filter((x) => x !== data)];
  renderPicker(boxId, emptyId, getSel, setSel);
  try {
    const r = await window.pet.roomRememberAvatar(data);
    if (r && Array.isArray(r.avatarHistory)) {
      avatarHistory = r.avatarHistory;
      renderPicker(boxId, emptyId, getSel, setSel);
    }
  } catch { /* 存不下就先用着，进房间时还会再存一次 */ }
}

// 读成一张图片对象
function fileToImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读不了这个文件'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('这好像不是一张图片'));
      img.onload = () => resolve(img);
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/* ---------- 头像裁剪 ----------
   打开一个方框，让用户自己拖、自己缩，选哪一块当头像。
   方框里看到什么样，头像就是什么样。 */
const CROP_VIEW = 220;      // 裁剪框在屏幕上的大小
const AVATAR_OUT = 96;      // 存下来的头像尺寸

let cropState = null;       // { img, zoom, ox, oy, onOk }

function openCrop(img, onOk) {
  // 初始缩放：让短边刚好铺满方框
  const base = Math.max(CROP_VIEW / img.width, CROP_VIEW / img.height);
  cropState = { img, base, zoom: 1, ox: 0, oy: 0, onOk };
  $('cropZoom').value = 1;
  $('cropMask').hidden = false;
  drawCrop();
}

function cropScale() {
  return cropState.base * cropState.zoom;
}

// 把图片限制在方框内：不能拖到露出空白
function clampCrop() {
  const s = cropState;
  const w = s.img.width * cropScale();
  const h = s.img.height * cropScale();
  const maxX = Math.max(0, (w - CROP_VIEW) / 2);
  const maxY = Math.max(0, (h - CROP_VIEW) / 2);
  s.ox = Math.max(-maxX, Math.min(maxX, s.ox));
  s.oy = Math.max(-maxY, Math.min(maxY, s.oy));
}

function drawCrop() {
  const s = cropState;
  if (!s) return;
  clampCrop();
  const c = $('cropView');
  const ctx = c.getContext('2d');
  const sc = cropScale();
  const w = s.img.width * sc;
  const h = s.img.height * sc;
  // 图片中心对齐方框中心，再按拖动的偏移挪
  const x = (CROP_VIEW - w) / 2 + s.ox;
  const y = (CROP_VIEW - h) / 2 + s.oy;
  ctx.clearRect(0, 0, CROP_VIEW, CROP_VIEW);
  ctx.drawImage(s.img, x, y, w, h);
}

// 按当前框里的样子，导出 96x96 的头像
function cropToAvatar() {
  const s = cropState;
  const sc = cropScale();
  const w = s.img.width * sc;
  const h = s.img.height * sc;
  const x = (CROP_VIEW - w) / 2 + s.ox;
  const y = (CROP_VIEW - h) / 2 + s.oy;
  // 方框左上角对应到原图上的位置
  const sx = -x / sc;
  const sy = -y / sc;
  const side = CROP_VIEW / sc;

  const out = document.createElement('canvas');
  out.width = AVATAR_OUT;
  out.height = AVATAR_OUT;
  out.getContext('2d').drawImage(s.img, sx, sy, side, side, 0, 0, AVATAR_OUT, AVATAR_OUT);
  return out.toDataURL('image/jpeg', 0.85);
}

function closeCrop() {
  cropState = null;
  $('cropMask').hidden = true;
}

// 拖动
$('cropView').addEventListener('pointerdown', (e) => {
  if (!cropState) return;
  const s = cropState;
  s.drag = { x: e.clientX, y: e.clientY, ox: s.ox, oy: s.oy };
  e.target.setPointerCapture(e.pointerId);
});
$('cropView').addEventListener('pointermove', (e) => {
  const s = cropState;
  if (!s || !s.drag) return;
  s.ox = s.drag.ox + (e.clientX - s.drag.x);
  s.oy = s.drag.oy + (e.clientY - s.drag.y);
  drawCrop();
});
const endDrag = () => { if (cropState) cropState.drag = null; };
$('cropView').addEventListener('pointerup', endDrag);
$('cropView').addEventListener('pointercancel', endDrag);

// 滚轮缩放
$('cropView').addEventListener('wheel', (e) => {
  if (!cropState) return;
  e.preventDefault();
  const z = Math.max(1, Math.min(4, cropState.zoom * (e.deltaY < 0 ? 1.08 : 0.93)));
  cropState.zoom = z;
  $('cropZoom').value = z;
  drawCrop();
}, { passive: false });

// 滑块缩放
$('cropZoom').addEventListener('input', () => {
  if (!cropState) return;
  cropState.zoom = Number($('cropZoom').value) || 1;
  drawCrop();
});

$('cropOk').addEventListener('click', () => {
  if (!cropState) return;
  const data = cropToAvatar();
  const cb = cropState.onOk;
  closeCrop();
  cb(data);
});
$('cropCancel').addEventListener('click', closeCrop);

/* ---------- 三块界面切换 ---------- */
function showLobby() {
  lobbyEl.hidden = false;
  authEl.hidden = true;
  chatEl.hidden = true;
}
function showAuth() {
  lobbyEl.hidden = true;
  authEl.hidden = false;
  chatEl.hidden = true;
}
function showChat() {
  lobbyEl.hidden = true;
  authEl.hidden = true;
  chatEl.hidden = false;
  $('msgInput').focus();
}

/* ---------- 大厅 ---------- */
/* 大厅里那张「我的好友」卡：读的是本机好友本，不是当前房间的名单。
   房间关了、程序重启了，这里照样看得到人。 */
async function renderMyFriends() {
  const ul = $('myFriends');
  if (!ul) return;
  let d = null;
  try { d = await window.pet.friendsState(); } catch { d = null; }
  const list = (d && d.friends) || [];
  ul.innerHTML = '';
  $('myFriendsEmpty').hidden = list.length > 0;
  $('myFriendsCard').hidden = false;
  for (const f of list) {
    const li = document.createElement('li');
    li.className = 'myFriend';
    li.innerHTML =
      `<span class="mfAv">${escHtml((f.name || '?').slice(0, 1))}</span>` +
      `<span class="mfName">${escHtml(f.name)}</span>` +
      `<span class="mfWhen">${f.lastSeen ? '上次见 ' + timeAgo(f.lastSeen) : '还没见过'}</span>` +
      `<button class="mfDel" title="从好友本里删掉">${icon('close')}</button>`;
    li.querySelector('.mfDel').addEventListener('click', async (e) => {
      e.stopPropagation();
      const yes = await askBox(`把「${f.name}」从好友本里删掉？\n下次再想聊天，得重新加一次。`, '删掉');
      if (!yes) return;
      await window.pet.friendsRemove(f.name);
      renderMyFriends();
    });
    ul.appendChild(li);
  }
}

function escHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function timeAgo(ts) {
  const d = Date.now() - Number(ts || 0);
  if (d < 60000) return '刚刚';
  if (d < 3600000) return Math.floor(d / 60000) + ' 分钟前';
  if (d < 86400000) return Math.floor(d / 3600000) + ' 小时前';
  return Math.floor(d / 86400000) + ' 天前';
}

async function refreshUpdate() {
  upState = await window.pet.updateState();
  renderUpdate();
}

/* ---------- 多房间标签 ----------
   同时进着两间以上才显示。点一下切过去，标签上的 × 退掉那一间。
   切房间不重连，只是告诉主进程「现在看这间」。 */
function renderTabs() {
  const box = $('tabs');
  if (!box) return;
  const list = Array.isArray(state.rooms) ? state.rooms : [];
  box.hidden = list.length < 2;
  box.innerHTML = '';
  for (const r of list) {
    const tab = document.createElement('div');
    tab.className = 'tabRoom' + (r.active ? ' on' : '');
    tab.title = r.url || r.name || '';

    if (r.error) {
      const dot = document.createElement('span');
      dot.className = 'trDot';
      dot.textContent = '●';
      dot.title = '掉线了：' + r.error;
      tab.appendChild(dot);
    }

    const nm = document.createElement('span');
    nm.className = 'trName';
    nm.textContent = r.name || r.url || '房间';
    tab.appendChild(nm);

    if (r.unread) {
      const n = document.createElement('span');
      n.className = 'trNum';
      n.textContent = r.unread > 99 ? '99+' : String(r.unread);
      tab.appendChild(n);
    }

    const x = document.createElement('button');
    x.className = 'trX';
    x.title = '退出这间房';
    x.innerHTML = icon('close');
    x.addEventListener('click', async (e) => {
      e.stopPropagation();
      await window.pet.roomLeave(r.key);
      await refreshState();
      // 退的是正在看的这间，主进程会切到别间；切不过去就回大厅
      if (!state.connected) showLobby();
      else enterChat();
    });
    tab.appendChild(x);

    tab.addEventListener('click', async () => {
      if (r.active) return;
      const res = await window.pet.roomSwitch(r.key);
      state = res.state || await window.pet.roomState();
      roomKey = state.active || r.key;
      renderTabs();
      await enterChat();
    });
    box.appendChild(tab);
  }
}

/* stay = true：刷完别自动跳进聊天界面。
   点「再进一间」回大厅时要用 —— 否则一刷新又被拽回原来那间房。 */
async function refreshState(stay) {
  state = await window.pet.roomState();
  roomKey = state.active || '';
  renderTabs();
  refreshUpdate();
  renderMyFriends();
  if (Array.isArray(state.avatarHistory)) {
    avatarHistory = state.avatarHistory;
    drawPickers();
  }
  // 房间名和你的名字分别记着，重开窗口时还填回去
  $('hostRoom').value = $('hostRoom').value || state.roomName || '';
  $('hostName').value = $('hostName').value || state.lastName || '';
  // 有好几个网卡时把地址都列出来，别人试哪个能连上就用哪个
  const addrs = (state.lanList && state.lanList.length ? state.lanList : [state.lan])
    .filter(Boolean).map((a) => `${a}:${state.port}`);
  $('hostTip').textContent = state.hosting
    ? `房间开着，地址：${addrs.join('  或  ')}`
    : `本机地址 ${addrs.join('  或  ')}`;
  $('manualUrl').value = $('manualUrl').value || state.lastRoom || '';
  renderKnown();
  renderSubnets();
  if (state.connected && !stay) enterChat();
}

/* ---------- 隔壁网段 ----------
   界面上把「要扫哪些网段」摊开，用户能看见、能自己加。
   自动学到的（从连过的人身上）标一下来源，免得用户以为自己填过。 */
function renderSubnets() {
  const ul = $('subnetList');
  if (!ul) return;
  const all = Array.isArray(state.extraSubnets) ? state.extraSubnets : [];
  const manual = Array.isArray(state.manualSubnets) ? state.manualSubnets : [];
  ul.innerHTML = '';
  for (const net of all) {
    const li = document.createElement('li');
    const n = document.createElement('span');
    n.className = 'sname';
    n.textContent = net + '0/24';
    li.appendChild(n);
    if (!manual.includes(net)) {
      const tag = document.createElement('span');
      tag.className = 'stag';
      tag.textContent = '自动';
      li.appendChild(tag);
    }
    ul.appendChild(li);
  }
  const tip = $('subnetTip');
  if (tip) {
    tip.textContent = all.length
      ? `搜索时会顺带扫这 ${all.length} 段（每段 254 个地址，多花一两秒）`
      : '现在只搜你自己这一段。跟同事不在同一段的话，在上面填上他那一段。';
  }
}

async function addSubnet() {
  const input = $('subnetInput');
  if (!input) return;
  const v = input.value.trim();
  if (!v) return;
  const next = [...(state.manualSubnets || []), v];
  const r = await window.pet.roomSetSubnets(next);
  if (!r || !r.ok) {
    $('subnetTip').textContent = '这个网段填得不对，应该是 172.16.40 这种';
    return;
  }
  state.manualSubnets = r.manualSubnets || [];
  state.extraSubnets = r.extraSubnets || [];
  input.value = '';
  renderSubnets();
}

/* ---------- 连过的房间 ----------
   手动连成功过的地址。隔壁网段的房间广播听不到、扫网段也扫不到，
   但这里记着，点一下就能连；搜索时主进程也会顺带敲它们。 */
function renderKnown() {
  const box = $('knownBox');
  const ul = $('knownList');
  if (!box || !ul) return;
  const list = Array.isArray(state.knownRooms) ? state.knownRooms : [];
  box.hidden = !list.length;
  ul.innerHTML = '';
  for (const addr of list) {
    const li = document.createElement('li');
    const a = document.createElement('div');
    a.className = 'kaddr';
    a.textContent = addr;
    const x = document.createElement('button');
    x.className = 'kx';
    x.textContent = '×';
    x.title = '不记这个地址了';
    x.addEventListener('click', async (ev) => {
      ev.stopPropagation();          // 别让点叉子也触发「连过去」
      const r = await window.pet.roomForgetRoom(addr);
      if (r && r.ok) {
        state.knownRooms = r.knownRooms || [];
        renderKnown();
      }
    });
    li.append(a, x);
    li.addEventListener('click', () => startJoin('http://' + addr));
    ul.appendChild(li);
  }
}

async function doHost() {
  const room = $('hostRoom').value.trim() || 'Pak 聊天室';   // 房间名：别人搜到的名字
  const name = $('hostName').value.trim() || '房主';          // 你的名字：聊天时显示这个
  $('hostTip').textContent = '正在开…';
  const r = await window.pet.roomHost(room, state.port, hostAvatar, name);
  if (!r.ok) {
    $('hostTip').textContent = '开不起来：' + r.error;
    return;
  }
  state = r.state;
  enterChat();
}

async function doScan() {
  $('scanTip').textContent = '正在搜索…（本网段 + 附近网段一起找，大概几秒）';
  $('found').innerHTML = '';
  const r = await window.pet.roomDiscover();
  const rooms = r.rooms || [];
  if (!rooms.length) {
    const known = (state.knownRooms || []).length;
    const scanned = (state.extraSubnets || []).length;
    $('scanTip').textContent = known || scanned
      // 已经多扫了几段还是没找到：多半是对方没开房
      ? `没搜到开着的房间。${scanned ? `隔壁 ${scanned} 段也问过了，` : ''}${known ? '连过的地址也敲过了，' : ''}可能对方还没开。`
      : '没搜到。附近三十多段都问过了 —— 要么对方还没开房，要么他在更远的网段。让他把房间地址发给你（他那边点「复制地址」），填在下面直接连。';
    $('manualBox').open = true;      // 搜不到就把「手动填地址」摊开，省得人找不到
    return;
  }
  $('scanTip').textContent = `搜到 ${rooms.length} 个`;
  for (const room of rooms) {
    const li = document.createElement('li');
    const name = document.createElement('div');
    name.className = 'rname';
    name.textContent = room.name;
    const addr = document.createElement('div');
    addr.className = 'raddr';
    addr.textContent = `${room.host}:${room.port} · ${room.users} 人在线`;
    li.append(name, addr);
    li.addEventListener('click', () => startJoin(room.url));
    $('found').appendChild(li);
  }
}

async function startJoin(url) {
  joinTarget = url;
  $('authRoom').textContent = '要连的房间：' + url;
  $('authName').value = '';
  $('authPass').value = '';
  setMode('login');          // 默认停在「登录」，第一次来的人点上面的「注册新账号」
  showAuth();
  $('authName').focus();

  /* 这个房间以前进过的话，把上次的账号密码填回去 ——
     同一个房间每次都要重打一遍太麻烦。填好了点一下就进。
     先弹面板再去问，慢一点也不至于让人对着空白等。 */
  let saved = null;
  try { saved = await window.pet.roomSavedLogin(url); } catch {}
  // 问的这段时间里用户可能已经点了别的房间，那就别拿旧结果盖上去
  if (!saved || !saved.name || joinTarget !== url) return;
  $('authName').value = saved.name;
  $('authPass').value = saved.pass || '';
  if (saved.pass) {
    $('authTip').textContent = '上次登录的账号已经填好了，点「进去」就行。';
    $('authGo').textContent = `以 ${saved.name} 的身份进去`;
    $('authGo').focus();     // 密码都有了，光标直接落在按钮上
  }
}

// 切换「登录 / 注册」两个页签
function setMode(mode) {
  joinMode = mode;
  const reg = mode === 'register';
  $('tabLogin').classList.toggle('on', !reg);
  $('tabReg').classList.toggle('on', reg);
  $('authGo').textContent = reg ? '注册并进去' : '进去';
  $('authTip').textContent = reg
    ? '第一次来就选这个。用户名 1~20 个字，密码至少 4 位。'
    : '已经有账号就直接登录。第一次来请点上面的「注册新账号」。';
  $('authErr').textContent = '';
}

async function doAuth() {
  const name = $('authName').value.trim();
  const pass = $('authPass').value;
  if (!name) { $('authErr').textContent = '用户名不能空着'; return; }
  if (pass.length < 4) { $('authErr').textContent = '密码至少 4 位'; return; }

  $('authErr').textContent = '正在连…';
  const r = await window.pet.roomJoin(joinTarget, name, pass, joinMode, pickedAvatar);
  if (!r.ok) { $('authErr').textContent = r.error; return; }
  state = r.state;
  enterChat();
}

/* ---------- 聊天 ---------- */
async function enterChat() {
  state = await window.pet.roomState();
  roomKey = state.active || roomKey;
  renderTabs();
  $('who').textContent = state.user ? `${state.user} · ${state.hosting ? '房主' : '成员'}` : '';
  $('msgs').innerHTML = '';
  lastUsers = [];
  renderedAvatars = [];
  avatarSig = null;
  roomStore = [];
  roomIds = new Set();
  dmStore = new Map();
  dmIds = new Set();
  unread = new Map();
  imgUrls.clear();
  view = 'room';
  dmPeer = '';
  roomUnread = 0;
  paintRoomUnread();
  paintDmBar();

  // 登录时服务器已经把最近的聊天记录一起给了，铺上就行
  const h = await window.pet.roomHistory(roomKey);
  applyState({ ...state, friends: h.friends || state.friends, requests: h.requests || state.requests });
  renderUsers(h.users || []);
  renderFriends();
  addMessages(h.dms || [], 'dm');
  // 私聊的未读：刚进来时历史私聊不算「没看过」，点开哪个算哪个
  unread = new Map();
  renderFriends();
  addMessages(h.messages || [], 'room');
  paintMessages(false, true);

  // 房主多显示一块「房间地址」，方便告诉同事；「导出 / 清空聊天记录」也只有房主有
  $('hostBox').hidden = !state.hosting;
  $('clearBtn').hidden = !state.hosting;
  $('exportBtn').hidden = !state.hosting;
  if (state.hosting) {
    // 有几个网卡就把几个地址都摆出来，别人试哪个通就用哪个
    const list = (state.lanList && state.lanList.length ? state.lanList : [state.lan]).filter(Boolean);
    hostAddrs = list.map((a) => `${a}:${state.port}`);
    $('hostAddr').textContent = hostAddrs.join('\n');
  }
  showChat();
}

/* 小头像：有图就画图，没图就拿名字首字顶着 */
function miniAvatar(name, avatar) {
  const src = avatarSrc(avatar);
  if (src) {
    const img = document.createElement('img');
    img.className = 'avMini';
    img.src = src;
    return img;
  }
  const ph = document.createElement('span');
  ph.className = 'avMini avPh';
  ph.textContent = (name || '?').slice(0, 1);
  return ph;
}

function renderUsers(users) {
  // 服务器现在给的是 [{name, avatar}]，兼容一下老格式（纯名字的数组）
  const list = (users || []).map((u) => (typeof u === 'string' ? { name: u, avatar: '' } : u));
  lastUsers = list;
  $('userCount').textContent = list.length;
  const ul = $('users');
  ul.innerHTML = '';
  for (const u of list) {
    const li = document.createElement('li');
    const self = u.name === state.user;
    const friend = isFriend(u.name);
    if (self) li.classList.add('me');
    li.title = self ? '这是你' : friend ? '点一下私聊' : '点一下加好友';

    li.appendChild(miniAvatar(u.name, u.avatar));

    const nm = document.createElement('span');
    nm.className = 'uname';
    nm.textContent = u.name;
    li.appendChild(nm);

    // 不是好友的人右边挂个小「+」，让人知道点一下能加
    if (!self && !friend) {
      const plus = document.createElement('span');
      plus.className = 'addMini';
      plus.innerHTML = icon('plus');
      li.appendChild(plus);
    }

    if (!self) li.addEventListener('click', () => onUserClick(u.name));
    ul.appendChild(li);
  }
  // 名单是最新的了，把聊天记录里的头像也照着刷一遍
  refreshMessageAvatars();
  paintDmBar();
}

/* 点在线名单里的一个人：
   已经是好友 → 直接开私聊；还不是 → 问一句要不要加好友。 */
async function onUserClick(name) {
  if (name === state.user) return;
  if (isFriend(name)) { openDm(name); return; }
  const yes = await askBox(`加「${name}」为好友？\n加了好友才能私聊、发图片。`, '加好友');
  if (!yes) return;
  const r = await window.pet.roomAddFriend(name, roomKey);
  if (!r.ok) { toast('没加成：' + r.error); return; }
  applyState(r.state);
  renderFriends();
  renderUsers(lastUsers);
  toast(r.online === false
    ? `已经给「${name}」留了申请，等他上线同意就行`
    : (r.already ? '你们已经是好友了' : `和「${name}」成为好友了`));
}

/* ---------- 好友名单 ---------- */
function applyState(st) {
  if (st) state = st;
}

function renderFriends() {
  const fs = state.friends || [];
  const rq = state.requests || [];
  $('friendCount').textContent = fs.length;
  $('friendEmpty').hidden = fs.length > 0 || rq.length > 0;

  // 上面一截：别人发来的好友申请
  const reqBox = $('reqBox');
  const reqList = $('reqList');
  reqList.innerHTML = '';
  reqBox.hidden = rq.length === 0;
  for (const r of rq) {
    const li = document.createElement('li');
    li.className = 'req';

    const nm = document.createElement('span');
    nm.className = 'rqName';
    nm.textContent = r.name;
    nm.title = r.name;

    const yes = document.createElement('button');
    yes.className = 'mini ok';
    yes.innerHTML = icon('check');
    yes.title = '同意';
    yes.addEventListener('click', async (e) => {
      e.stopPropagation();
      yes.disabled = true;
      const res = await window.pet.roomAcceptFriend(r.name, roomKey);
      if (!res.ok) { toast('没加成：' + res.error); yes.disabled = false; return; }
      applyState(res.state);
      renderFriends();
      renderUsers(lastUsers);
      toast(`和「${r.name}」成为好友了`);
    });

    const no = document.createElement('button');
    no.className = 'mini no';
    no.innerHTML = icon('close');
    no.title = '拒绝';
    no.addEventListener('click', async (e) => {
      e.stopPropagation();
      no.disabled = true;
      const res = await window.pet.roomRemoveFriend(r.name, roomKey);
      if (!res.ok) { toast('没删掉：' + res.error); no.disabled = false; return; }
      applyState(res.state);
      renderFriends();
      renderUsers(lastUsers);
    });

    li.append(nm, yes, no);
    reqList.appendChild(li);
  }

  // 下面：好友名单。点谁就翻谁的私聊
  const ul = $('friends');
  ul.innerHTML = '';
  for (const f of fs) {
    const li = document.createElement('li');
    li.className = 'friend' + (view === 'dm' && dmPeer === f.name ? ' on' : '');
    li.title = f.online ? '点一下私聊' : '他现在不在线，消息等他上来能收到';
    li.appendChild(miniAvatar(f.name, f.avatar));

    const nm = document.createElement('span');
    nm.className = 'uname';
    nm.textContent = f.name;
    li.appendChild(nm);

    const n = unread.get(f.name) || 0;
    if (n) {
      const b = document.createElement('span');
      b.className = 'badge';
      b.textContent = n > 99 ? '99+' : String(n);
      li.appendChild(b);
    }

    const dot = document.createElement('span');
    dot.className = 'dot' + (f.online ? ' on' : '');
    li.appendChild(dot);

    // 鼠标移上去才出现的 ×：删好友。删了之后就不能再私聊了。
    const del = document.createElement('button');
    del.className = 'friendDel';
    del.type = 'button';
    del.innerHTML = icon('close');
    del.title = '删掉这个好友';
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      const yes = await askBox(`删掉好友「${f.name}」？\n删了之后你们就不能私聊了，可以再加回来。`, '删掉');
      if (!yes) return;
      const res = await window.pet.roomRemoveFriend(f.name, roomKey);
      if (!res.ok) { toast('没删掉：' + res.error); return; }
      applyState(res.state);
      dmStore.delete(f.name);
      unread.delete(f.name);
      if (view === 'dm' && dmPeer === f.name) backToRoom();
      renderFriends();
      renderUsers(lastUsers);
      toast(`已经和「${f.name}」不是好友了`);
    });

    li.addEventListener('click', () => openDm(f.name));
    li.appendChild(del);
    ul.appendChild(li);
  }
}

/* ---------- 私聊 ---------- */
function openDm(name) {
  if (!isFriend(name)) return;
  view = 'dm';
  dmPeer = name;
  unread.set(name, 0);
  paintDmBar();
  renderFriends();
  paintMessages(true, true);
  $('msgInput').focus();
}

function backToRoom() {
  view = 'room';
  dmPeer = '';
  roomUnread = 0;
  paintRoomUnread();
  paintDmBar();
  renderFriends();
  paintMessages(true, true);
  $('msgInput').focus();
}

function paintDmBar() {
  const dm = view === 'dm';
  $('dmBar').hidden = !dm;
  if (!dm) {
    $('msgInput').placeholder = '说点什么…';
    return;
  }
  $('dmWho').textContent = `和 ${dmPeer} 私聊`;
  $('dmOff').hidden = isOnline(dmPeer);
  $('msgInput').placeholder = `给 ${dmPeer} 发消息…`;
}

function fmtTime(ts) {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/* 头像一律以「当前在线名单」为准，消息里存的那份只当兜底。
   这样谁换了头像，连以前发过的老消息也跟着换。 */
function avatarFor(name, fallback) {
  const u = lastUsers.find((x) => x.name === name);
  return (u && u.avatar) || fallback || '';
}

/* 往一个位置画头像（有图就画图，没图就画个名字首字顶着） */
function drawAvatar(wrap, name, raw) {
  wrap.innerHTML = '';
  const src = avatarSrc(raw);
  if (src) {
    const img = document.createElement('img');
    img.className = 'av';
    img.src = src;
    wrap.appendChild(img);
  } else {
    const ph = document.createElement('span');
    ph.className = 'av avPh';
    ph.textContent = (name || '?').slice(0, 1);
    wrap.appendChild(ph);
  }
}

/* 名单变了（谁换了头像、谁进来了），回头把已经画出来的消息头像也刷一遍。
   只有「谁用什么头像」真的变了才重画，不然每次轮询都要重刷一遍，白白闪一下。 */
let avatarSig = null;
function refreshMessageAvatars() {
  const sig = JSON.stringify(lastUsers.map((u) => [u.name, u.avatar || '']));
  if (sig === avatarSig) return;
  avatarSig = sig;
  paintMessages(true);
}

/* 在私聊界面时，大厅来了新消息就在「回大厅」上挂个数字，
   免得人一直待在私聊里，错过大家说话。 */
let roomUnread = 0;
function paintRoomUnread() {
  $('dmBack').textContent = roomUnread ? `回大厅 (${roomUnread})` : '回大厅';
}

/* ---------- 消息收进来 ----------
   房间消息和私聊分开存。私聊按「对方是谁」分摞，点谁看谁。
   同一个编号只收一次（服务器可能因为重连把老消息再给一遍）。 */
function addMessages(list, which) {
  if (!Array.isArray(list) || !list.length) return;
  let added = false;
  for (const m of list) {
    if (!m || m.id == null) continue;
    if (which === 'dm') {
      if (dmIds.has(m.id)) continue;
      dmIds.add(m.id);
      const peer = m.from === state.user ? m.to : m.from;
      if (!peer) continue;
      if (!dmStore.has(peer)) dmStore.set(peer, []);
      dmStore.get(peer).push(m);
      if (!(view === 'dm' && dmPeer === peer)) {
        unread.set(peer, (unread.get(peer) || 0) + 1);
      }
      added = true;
    } else {
      if (roomIds.has(m.id)) continue;
      roomIds.add(m.id);
      roomStore.push(m);
      if (view === 'dm' && m.kind !== 'system') roomUnread++;
      added = true;
    }
  }
  if (roomStore.length > 300) roomStore = roomStore.slice(-300);
  if (!added) return;
  renderFriends();
  paintRoomUnread();
  paintMessages();
}

// 当前这个界面该显示哪一摞
function currentMessages() {
  if (view === 'dm') return dmStore.get(dmPeer) || [];
  return roomStore;
}

/* 往聊天区画一条消息。prev 是上一条，用来判断「还是同一个人」好连在一起。 */
function drawMessage(ul, m, prev) {
  if (m.kind === 'system') {
    const li = document.createElement('li');
    li.className = 'sys';
    li.textContent = `${m.from} ${m.text}`;
    ul.appendChild(li);
    return;
  }

  const li = document.createElement('li');
  const mine = m.from === state.user;
  li.className = 'msg' + (mine ? ' mine' : '');
  li.dataset.from = m.from;
  if (prev && prev.classList.contains('msg') && prev.dataset.from === m.from) {
    li.classList.add('cont');
  }

  // 头像：自己发的放右边，别人的放左边。
  // 优先用「这个人现在的头像」，找不到才退回消息里存的那份。
  const av = document.createElement('div');
  av.className = 'avWrap';
  drawAvatar(av, m.from, avatarFor(m.from, m.avatar));
  renderedAvatars.push({ wrap: av, from: m.from, fallback: m.avatar });

  const body = document.createElement('div');
  body.className = 'body';
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = `${m.from} · ${fmtTime(m.at)}`;

  const bubble = document.createElement('div');
  bubble.className = 'bubble';

  if (m.img) {   // 表情（m.sticker）也走这里，只是画得小、不套气泡
    // 图片：服务器只给文件名，地址回头问主进程要
    const isStk = !!m.sticker;
    bubble.classList.add(isStk ? 'stk' : 'pic');
    const img = document.createElement('img');
    img.alt = isStk ? '表情' : '图片';
    img.className = isStk ? 'chatStk' : 'chatPic';
    img.title = '点开看大图';
    // 「存为表情」要拿原图，记一下服务器上的文件名
    img.dataset.imgName = m.img;
    imgUrl(m.img).then((u) => {
      if (u) img.src = u;
      else img.alt = isStk ? '表情加载失败' : '图片加载失败';
    });
    img.addEventListener('click', () => openImgView(img.src));
    // 包一层，右下角挂「存为表情」—— 别人的图也能存下来，这就是表情包来源
    const wrap = document.createElement('div');
    wrap.className = 'picWrap';
    wrap.appendChild(img);
    const save = document.createElement('button');
    save.className = 'stkSave';
    save.title = '存为表情';
    save.setAttribute('aria-label', '存为表情');
    save.innerHTML = window.icon('save-pic');
    save.addEventListener('click', (e) => {
      e.stopPropagation();          // 别顺带把大图窗口也点开
      saveAsSticker(img, save);
    });
    wrap.appendChild(save);
    bubble.appendChild(wrap);
    // 图片和文字都有时，文字跟在图下面
    if (m.text) {
      const cap = document.createElement('div');
      cap.className = 'cap';
      cap.textContent = m.text;
      bubble.appendChild(cap);
    }
  } else {
    bubble.textContent = m.text;
  }

  body.append(meta, bubble);
  if (mine) li.append(body, av);
  else li.append(av, body);
  ul.appendChild(li);
}

/* 把当前这一摞画出来。
   reset = true 时整块重画（切界面、头像变了）；
   否则只补还没画过的，新消息才有一段出现的小动画。
   stick = true 表示画完一定滚到底（换界面时用），
   否则只在本来就贴着底的时候才跟着滚 —— 人往上翻老消息时不能把他拽下来。 */
function paintMessages(reset, stick) {
  const ul = $('msgs');
  const atBottom = ul.scrollHeight - ul.scrollTop - ul.clientHeight < 60;
  if (reset) {
    ul.innerHTML = '';
    paintedIds = new Set();
    renderedAvatars = [];
  }
  const list = currentMessages();
  let prev = ul.lastElementChild;
  for (const m of list) {
    if (paintedIds.has(m.id)) continue;
    paintedIds.add(m.id);
    drawMessage(ul, m, prev);
    prev = ul.lastElementChild;
  }
  if (atBottom || stick) ul.scrollTop = ul.scrollHeight;
}

/* ---------- 发图片 ----------
   聊天图片不能太大（服务器一张最多收 400KB），所以先在本地压一压：
   长边缩到 1280 以内，再一点点降画质，直到塞得下为止。
   压完是 data:image/jpeg;base64,... 的一串，直接交给主进程。 */
const PIC_MAX = 400 * 1024;   // 和服务器那边的上限对齐
const PIC_SIDE = 1280;        // 长边最多这么大，再大就缩

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onerror = () => reject(new Error('这好像不是一张图片'));
    img.onload = () => resolve(img);
    img.src = url;
  });
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读不了这个文件'));
    reader.onload = () => resolve(String(reader.result || ''));
    reader.readAsDataURL(file);
  });
}

// 缩到 PIC_SIDE 以内，并按 quality 导出 jpeg
function shrinkTo(img, side, quality) {
  const scale = Math.min(1, side / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  // jpeg 没有透明通道，先铺一层白，免得透明的地方变黑
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return c.toDataURL('image/jpeg', quality);
}

// 从文件压出一张能发的图。实在压不下去就返回空串。
async function compressForChat(file) {
  const raw = await readAsDataUrl(file);
  return compressDataUrl(raw);
}

// 同上，只是直接收一串 data:image/...（截图给的就是这个，没有文件）
async function compressDataUrl(raw) {
  const img = await loadImage(raw);
  // 小图又本来就是 jpg/png，压一次就够了
  let best = '';
  const sides = [PIC_SIDE, 960, 720, 540];
  const qualities = [0.82, 0.7, 0.58, 0.45];
  for (const side of sides) {
    for (const q of qualities) {
      const out = shrinkTo(img, side, q);
      best = out;
      // base64 比原始字节大约多 1/3，留点余量
      if (out.length * 0.75 <= PIC_MAX * 0.95) return out;
    }
  }
  return best && best.length * 0.75 <= PIC_MAX ? best : '';
}

async function doSendImage() {
  const file = $('imgFile').files && $('imgFile').files[0];
  if (!file) return;
  $('imgFile').value = '';
  let data = '';
  try {
    data = await compressForChat(file);
  } catch (err) {
    toast('这张图发不了：' + (err && err.message || err));
    return;
  }
  sendPackedImage(data);
}

// 压好的图发出去：私聊发给对面，大厅发给大家。
// sticker = true 时对方会当小表情显示，而不是当照片铺开。
async function sendPackedImage(data, sticker) {
  if (!data) { toast('这张图太大了，压不到能发的大小'); return false; }
  const to = view === 'dm' ? dmPeer : '';
  const opts = { img: data, sticker: !!sticker, room: roomKey };
  if (to) opts.to = to;
  const r = await window.pet.roomSend('', opts);
  if (!r.ok) { toast((sticker ? '表情' : '图片') + '没发出去：' + r.error); return false; }
  return true;
}

/* 截图发到聊天里：跟头像那个截图是同一套框选，只是框完不裁成方的，
   直接把框住的那块发出去。截图时聊天室窗口会先让开，不然截到的就是它自己。 */
async function doSendSnip() {
  const btn = $('snipBtn');
  if (btn && btn.disabled) return;
  if (btn) btn.disabled = true;
  try {
    const r = await window.pet.roomSnip('按住鼠标框出要发的画面');
    // 用户自己按了 Esc 取消，不用报错吓他
    if (!r || !r.ok) {
      if (!(r && r.canceled)) toast((r && r.error) || '没截成，再试一次');
      return;
    }
    const data = await compressDataUrl(r.dataUrl);
    await sendPackedImage(data);
  } catch (err) {
    toast('截图出错了：' + (err && err.message || err));
  } finally {
    if (btn) btn.disabled = false;
  }
}

/* ---------- 表情包 ----------
   表情存在自己电脑上（主进程管文件），这里只管面板怎么画、怎么发。
   发出去跟普通图片是同一条路，只是多带一个 sticker 标记，
   对方那边就按小表情显示 —— 老版本收到也不报错，只是当照片看。 */
let stkList = [];              // 本机存着的表情（新的在前）
let stkBusy = false;           // 加图 / 存图的时候别让人连点

/* 表情要保留透明底（很多表情是透明 png），所以不能用画头像那套铺白底压 jpg 的办法。
   webp 带透明通道，压得也比 png 小，优先用它。 */
function drawScaled(img, side) {
  const scale = Math.min(1, side / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  return { c, w, h };
}

// 压成能存的表情：长边最多 640，尽量保真，塞进 300KB 以内
async function compressSticker(raw) {
  const img = await loadImage(raw);
  const sides = [640, 512, 384, 256];
  const qualities = [0.92, 0.82, 0.7];
  let best = null;
  for (const side of sides) {
    const { c, w, h } = drawScaled(img, side);
    for (const q of qualities) {
      // webp 带透明，还比 png 小得多
      const out = c.toDataURL('image/webp', q);
      if (!/^data:image\/webp;/.test(out)) break;    // 这版内核不认 webp，退回 png
      best = { dataUrl: out, w, h };
      if (out.length * 0.75 <= 300 * 1024 * 0.92) return best;
    }
  }
  if (best) return best;
  // 没有 webp 就退回 png（透明也在）。png 不压画质，只能靠缩尺寸控制大小
  for (const side of [384, 256, 160]) {
    const { c, w, h } = drawScaled(img, side);
    const out = c.toDataURL('image/png');
    if (out.length * 0.75 <= 300 * 1024) return { dataUrl: out, w, h };
  }
  return { dataUrl: '', w: 0, h: 0 };
}

// 面板上摆的小图：96px 的 webp，一张几 KB，存在索引里不心疼
async function makeThumb(dataUrl) {
  try {
    const img = await loadImage(dataUrl);
    const { c } = drawScaled(img, 96);
    const webp = c.toDataURL('image/webp', 0.78);
    return /^data:image\/webp;/.test(webp) ? webp : c.toDataURL('image/png');
  } catch { return ''; }
}

function renderStickers() {
  const grid = $('stkGrid');
  const empty = $('stkEmpty');
  if (!grid || !empty) return;
  grid.innerHTML = '';
  empty.hidden = stkList.length > 0;
  for (const it of stkList) {
    const btn = document.createElement('button');
    btn.className = 'stkItem';
    btn.title = it.name || '表情';
    btn.dataset.id = it.id;
    if (it.thumb) {
      const im = document.createElement('img');
      im.src = it.thumb;
      im.alt = it.name || '表情';
      btn.appendChild(im);
    } else {
      // 索引里的缩略图丢了，也别让格子空着 —— 用名字顶上
      btn.textContent = (it.name || '表情').slice(0, 2);
    }
    btn.addEventListener('click', () => doSendSticker(it.id));

    const del = document.createElement('button');
    del.className = 'stkDel';
    del.textContent = '×';
    del.title = '删掉这张';
    del.setAttribute('aria-label', '删掉这张');
    del.addEventListener('click', async (e) => {
      e.stopPropagation();            // 别顺带发出去
      const r = await window.pet.stickerRemove(it.id);
      if (r && r.ok) {
        stkList = r.list || [];
        renderStickers();
      }
    });
    btn.appendChild(del);
    grid.appendChild(btn);
  }
}

async function refreshStickers() {
  try {
    stkList = (await window.pet.stickerList()) || [];
  } catch { stkList = []; }
  renderStickers();
}

function toggleStkPanel(show) {
  const p = $('stkPanel');
  if (!p) return;
  const next = typeof show === 'boolean' ? show : p.hidden;
  p.hidden = !next;
  $('stkBtn').classList.toggle('on', next);
  if (next) refreshStickers();
}

// 把一张图存进表情包（自己的图、别人的图、挑的文件都走这里）
async function saveStickerFromData(raw, name) {
  if (stkBusy) return false;
  stkBusy = true;
  try {
    const packed = await compressSticker(raw);
    if (!packed || !packed.dataUrl) throw new Error('这张图太大了，压不到能存的大小');
    const thumb = await makeThumb(packed.dataUrl);
    const r = await window.pet.stickerAdd({
      dataUrl: packed.dataUrl,
      thumb,
      name,
      w: packed.w,
      h: packed.h,
    });
    if (!r || !r.ok) throw new Error((r && r.error) || '存不下来');
    stkList = r.list || [];
    renderStickers();
    return { ok: true, duplicated: !!r.duplicated };
  } finally {
    stkBusy = false;
  }
}

/* 聊天里那张图点「存为表情」。
   图是从房主服务器上取的，跨域，画到画布上会被「污染」、读不出来，
   所以不直接用 <img> 里的地址，回头问主进程要一份原始的图。 */
async function saveAsSticker(img, btn) {
  const name = img && img.dataset && img.dataset.imgName;
  if (!name) { toast('这张图存不了'); return; }
  if (btn) btn.disabled = true;
  try {
    const r = await window.pet.roomImgData(name, roomKey);
    if (!r || !r.ok) throw new Error((r && r.error) || '取不到这张图');
    const saved = await saveStickerFromData(r.dataUrl, '聊天里存的');
    toast(saved && saved.duplicated ? '这张表情你已经存过了' : '已存进表情包');
  } catch (err) {
    toast('没存成：' + (err && err.message || err));
  } finally {
    if (btn) btn.disabled = false;
  }
}

// 从电脑里挑一张图加进表情包
async function addStickerFile(file) {
  if (!file) return;
  try {
    await saveStickerFromData(await readAsDataUrl(file), file.name.replace(/\.[^.]+$/, '') || '表情');
    toast('已加进表情包');
  } catch (err) {
    toast('加不进去：' + (err && err.message || err));
  }
}

// 发一张表情。发完面板收起来，不挡着聊天
async function doSendSticker(id) {
  const r = await window.pet.stickerRead(id);
  if (!r || !r.ok) { toast((r && r.error) || '这张表情发不了'); return; }
  const ok = await sendPackedImage(r.dataUrl, true);
  if (ok) {
    window.pet.stickerTouch(id);
    toggleStkPanel(false);
  }
}

// 图片地址缓存：同一张图不用每次都问主进程
const imgUrls = new Map();
function imgUrl(name) {
  if (imgUrls.has(name)) return Promise.resolve(imgUrls.get(name));
  return window.pet.roomImgUrl(name, roomKey).then((u) => {
    imgUrls.set(name, u || '');
    return u || '';
  });
}

/* 点图片看大图。
   以前是在聊天室窗口里铺一层，可这个窗口只有四百来像素宽，
   图再大也只能显示那么点。现在交给主进程单开一个窗口，
   能按屏幕大小显示、还能滚轮缩放。 */
function openImgView(src) {
  if (!src) return;
  window.pet.imgOpen(src);
}

/* 往聊天区塞一句本地提示（发失败了之类），不占服务器编号 */
/* ---------- 新版本 ----------
   房主把安装包丢进 userData\update，房间里所有人都会看到顶上那条横幅。
   点「更新」→ 从房主那儿下 → 下完拉起安装程序 → 程序自己退出。 */
let upState = { current: '', available: '', size: 0, dir: '', dl: { busy: false, got: 0, total: 0, error: '' } };
let upReadyFile = '';   // 下好、还没装的安装包路径

function fmtMB(n) {
  const v = Number(n) || 0;
  if (!v) return '';
  return (v / 1048576).toFixed(v >= 104857600 ? 0 : 1) + ' MB';
}

function renderUpdate() {
  const bar = $('upBar');
  const hostNow = $('upHostNow');
  if (!bar) return;

  const dl = upState.dl || {};
  // 房主那边：说清楚现在分享的是哪个版本，没有就说没找到
  if (hostNow) {
    if (state.hosting) {
      if (upState.available) {
        hostNow.textContent = `正在分享 ${upState.available}${upState.size ? '（' + fmtMB(upState.size) + '）' : ''}`;
        hostNow.classList.remove('warn');
      } else {
        hostNow.textContent = '文件夹里还没有能分享的安装包。';
        hostNow.classList.add('warn');
      }
    }
  }

  // 只有「本机比房里那个旧」才挂横幅；房主自己通常就是最新的，看不见这条
  const has = !!upState.available;
  bar.hidden = !has;
  if (!has) { $('upText').textContent = ''; $('upProg').textContent = ''; return; }

  const go = $('upGo');
  if (state.hosting) {
    // 房主：安装包本来就在他电脑上，不用从自己这儿下一遍
    $('upText').textContent = `本机比 ${upState.available} 旧，可以直接装`;
    $('upProg').textContent = '';
    go.textContent = dl.busy ? '下载中' : '安装';
    go.disabled = !!dl.busy;
    return;
  }
  if (dl.busy) {
    $('upText').textContent = `正在下载 ${upState.available}…`;
    const pct = dl.total ? Math.min(100, Math.round(dl.got / dl.total * 100)) : 0;
    $('upProg').textContent = dl.total
      ? `${pct}%  ${fmtMB(dl.got)} / ${fmtMB(dl.total)}`
      : fmtMB(dl.got);
    go.textContent = '下载中';
    go.disabled = true;
  } else if (upReadyFile) {
    $('upText').textContent = `${upState.available} 已经下好了，装上就生效。`;
    $('upProg').textContent = '';
    go.textContent = '安装';
    go.disabled = false;
  } else if (dl.error) {
    $('upText').textContent = `有新版本 ${upState.available}，刚才没下成：${dl.error}`;
    $('upProg').textContent = '';
    go.textContent = '重试';
    go.disabled = false;
  } else {
    $('upText').textContent = `房主分享了新版本 ${upState.available}${upState.size ? '（' + fmtMB(upState.size) + '）' : ''}`;
    $('upProg').textContent = '';
    go.textContent = '更新';
    go.disabled = false;
  }
}

async function doUpdateGo() {
  // 房主：安装包就在本机，直接拉起那份，不用下载
  if (state.hosting) {
    const r = await window.pet.updateInstallLocal();
    if (!r.ok) { toast('装不起来：' + r.error); return; }
    toast('安装程序起来了，这个窗口马上会关掉');
    return;
  }
  // 已经下好了：直接拉起安装程序
  if (upReadyFile) {
    const r = await window.pet.updateInstall(upReadyFile);
    if (!r.ok) { toast('装不起来：' + r.error); return; }
    toast('安装程序起来了，这个窗口马上会关掉');
    return;
  }
  $('upGo').disabled = true;
  const r = await window.pet.updateDownload();
  if (!r.ok) {
    toast('没下成：' + r.error);
    return;
  }
  upReadyFile = r.file;
  renderUpdate();
  // 下完就直接装，少点一次 —— 反正用户点「更新」就是想装上
  const ins = await window.pet.updateInstall(upReadyFile);
  if (!ins.ok) toast('装不起来：' + ins.error);
  else toast('安装程序起来了，这个窗口马上会关掉');
}

function toast(text) {
  const li = document.createElement('li');
  li.className = 'sys';
  li.textContent = text;
  $('msgs').appendChild(li);
  $('msgs').scrollTop = $('msgs').scrollHeight;
}

async function doSend() {
  const input = $('msgInput');
  const text = input.value.trim();
  if (!text) return;
  input.value = '';
  const to = view === 'dm' ? dmPeer : '';
  const r = await window.pet.roomSend(text, { to: to || undefined, room: roomKey });
  if (!r.ok) toast('没发出去：' + r.error);
  input.focus();
}

// 导出完整聊天记录（房主专用）。存成一份 txt，随时能翻。
async function doExport() {
  const r = await window.pet.roomExport(roomKey);
  if (!r.ok) { if (r.error !== '取消了') await showBox(r.error); return; }
  await showBox(`已保存 ${r.count} 条聊天记录到：\n${r.file}`);
}

// 清空聊天记录（房主专用）
async function doClear() {
  if (!(await askBox('确定清空这个房间的聊天记录吗？清掉就找不回来了。', '清空'))) return;
  const r = await window.pet.roomClear(roomKey);
  if (!r.ok) { await showBox('清空失败：' + r.error); return; }
  // 本机也立刻清掉，不用等服务器推回来。
  // 只清房间消息，私聊是两个人之间的事，不跟着房间记录一起清。
  roomStore = [];
  roomIds = new Set();
  if (view === 'room') paintMessages(true);
}

/* 退出现在看的这间。自己开的房会连端口一起收掉，别人的房只是断开。
   还有别的房连着的话，自动切过去接着聊；一间都不剩了才回大厅。 */
async function doLeave() {
  await window.pet.roomLeave(roomKey);
  state = await window.pet.roomState();
  roomKey = state.active || '';
  // 换房间了，更新提示和「已下好」的状态都清掉
  upReadyFile = '';
  renderTabs();
  if (state.connected) {
    toast('退出了，已经切到另一间');
    await enterChat();
    return;
  }
  $('who').textContent = '';
  showLobby();
  await refreshState();
  renderMyFriends();
}

// 好友本在别处变了（云养宠里删了人、房间里加了人），大厅这张卡跟着刷新
window.pet.onFriendsChanged(() => {
  if (!state.connected) renderMyFriends();
});

/* ---------- 事件绑定 ---------- */
$('close').addEventListener('click', () => window.pet.roomClose());
// 收起来：窗口藏起来，房间不断开，桌宠头上挂未读数
$('min').addEventListener('click', () => window.pet.roomHide());
// 大厅里「再进一间」：回大厅去开 / 找下一间，已经进着的房不受影响
$('newRoomBtn').addEventListener('click', () => { showLobby(); refreshState(true); });
$('hostBtn').addEventListener('click', doHost);
$('scanBtn').addEventListener('click', doScan);
$('fwBtn').addEventListener('click', async () => {
  $('fwTip').textContent = '正在放行…（系统会弹一个确认框，点「是」）';
  $('fwBtn').disabled = true;
  const r = await window.pet.roomAllowFirewall();
  $('fwBtn').disabled = false;
  $('fwTip').textContent = r.ok
    ? '放行好了。让同事再试一次。'
    : '没放行成功：' + (r.error || '未知原因');
});
$('manualGo').addEventListener('click', () => {
  let u = $('manualUrl').value.trim();
  if (!u) return;
  if (!/^https?:\/\//.test(u)) u = 'http://' + u;
  startJoin(u);
});
$('subnetAdd').addEventListener('click', addSubnet);
$('subnetInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') addSubnet(); });
$('copyAddr').addEventListener('click', async () => {
  const text = hostAddrs.join('\n');
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    $('copyTip').textContent = '复制好了。发给同事，他粘在「手动填地址」里就能进来';
    $('copyTip').className = 'hint ok';
  } catch {
    $('copyTip').textContent = '复制没成功，你手动选中上面那行复制吧';
    $('copyTip').className = 'hint err';
  }
});
$('authGo').addEventListener('click', doAuth);
$('authBack').addEventListener('click', () => { showLobby(); refreshState(true); });
$('tabLogin').addEventListener('click', () => setMode('login'));
$('tabReg').addEventListener('click', () => setMode('register'));

/* ---------- 头像选择器 ---------- */
function drawPickers() {
  renderPicker('avatarPick', 'avatarEmpty', () => pickedAvatar, (v) => { pickedAvatar = v; });
  renderPicker('hostAvatarPick', 'hostAvatarEmpty', () => hostAvatar, (v) => { hostAvatar = v; });
}
drawPickers();

/* ---------- 传头像的三条路 ----------
   选文件、截一块屏幕、把图直接拖进来 —— 三条路最后都汇到同一个
   useImage()：先打开裁剪界面调位置和大小，调好了才当头像。 */

// 头像来源：'pick' 是登录页那个，'host' 是开房间那个
const AV_SOURCES = {
  pick: { boxId: 'avatarPick', emptyId: 'avatarEmpty', get: () => pickedAvatar, set: (v) => { pickedAvatar = v; } },
  host: { boxId: 'hostAvatarPick', emptyId: 'hostAvatarEmpty', get: () => hostAvatar, set: (v) => { hostAvatar = v; } },
};

// 一张图（Image 对象或 data URL）→ 裁剪 → 存进「用过的头像」
function useImage(src, which) {
  const s = AV_SOURCES[which];
  if (!s) return;
  const img = src instanceof Image ? src : new Image();
  const go = () => openCrop(img, (data) => addToHistory(data, s.boxId, s.emptyId, s.get, s.set));
  if (src instanceof Image) return go();
  img.onerror = () => toast('这张图读不出来，换一张试试');
  img.onload = go;
  img.src = src;
}

function avError(msg) {
  const el = $('authErr');
  if (el) el.textContent = msg || '';
}

/* 选文件：点按钮开系统选框 */
function wireUpload(btnId, fileId, which) {
  $(btnId).addEventListener('click', () => $(fileId).click());
  $(fileId).addEventListener('change', async () => {
    const file = $(fileId);
    const f = file.files && file.files[0];
    if (!f) return;
    try {
      useImage(await fileToImage(f), which);
    } catch (err) {
      avError(String(err && err.message || err));
    }
    file.value = '';
  });
}
wireUpload('avatarUpload', 'avatarFile', 'pick');
wireUpload('hostAvatarUpload', 'hostAvatarFile', 'host');

/* 截图：截一块屏幕当头像。
   主进程会把聊天室窗口先藏起来再拍，不然遮罩底下就是它自己。
   框完拿到的是一张 PNG 的 data URL，跟选文件那条路一样进裁剪。 */
async function snipAvatar(which) {
  const btn = $(which === 'host' ? 'hostAvatarSnip' : 'avatarSnip');
  if (btn && btn.disabled) return;
  if (btn) btn.disabled = true;
  try {
    const r = await window.pet.roomSnip();
    if (!r || !r.ok) {
      // 用户自己按了 Esc 取消，不用报错吓他
      if (r && r.canceled) return;
      avError((r && r.error) || '没截成，再试一次');
      return;
    }
    avError('');
    useImage(r.dataUrl, which);
  } catch (err) {
    avError('截图出错了：' + (err && err.message || err));
  } finally {
    if (btn) btn.disabled = false;
  }
}
$('avatarSnip').addEventListener('click', () => snipAvatar('pick'));
$('hostAvatarSnip').addEventListener('click', () => snipAvatar('host'));

/* ---------- 拖图片进来 ----------
   拖进窗口任意位置都算。正在裁剪 / 弹窗开着的时候不接，
   免得把图丢进一个看不见的地方。 */
const IMG_RE = /^image\/(png|jpe?g|webp|bmp)$/i;

function firstImageFile(dt) {
  const files = dt && dt.files ? [...dt.files] : [];
  for (const f of files) if (IMG_RE.test(f.type)) return f;
  // 有些程序拖过来只有 items 没有 files
  const items = dt && dt.items ? [...dt.items] : [];
  for (const it of items) {
    if (it.kind === 'file' && IMG_RE.test(it.type)) return it.getAsFile();
  }
  return null;
}

// 现在能不能接图：头像那块得看得见，而且没开着别的浮层
function canDropAvatar() {
  if (!$('cropMask').hidden) return false;
  if (!$('dropMask')) return false;
  const pick = $('avatarBox');
  const host = $('hostAvatarPick');
  return !!((pick && !pick.hidden && !pick.closest('[hidden]')) || (host && !host.closest('[hidden]')));
}

// 拖进来的图归哪一边：看得见哪个就用哪个
function dropTarget() {
  const host = $('hostAvatarPick');
  if (host && !host.closest('[hidden]')) return 'host';
  return 'pick';
}

let dragDepth = 0;

window.addEventListener('dragenter', (e) => {
  if (![...(e.dataTransfer && e.dataTransfer.types || [])].includes('Files')) return;
  if (!canDropAvatar()) return;
  e.preventDefault();
  dragDepth++;
  $('dropMask').hidden = false;
});

window.addEventListener('dragover', (e) => {
  if (!canDropAvatar()) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
});

window.addEventListener('dragleave', (e) => {
  if (!canDropAvatar()) return;
  e.preventDefault();
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) $('dropMask').hidden = true;
});

window.addEventListener('drop', async (e) => {
  dragDepth = 0;
  $('dropMask').hidden = true;
  if (!canDropAvatar()) return;
  e.preventDefault();

  const file = firstImageFile(e.dataTransfer);
  if (!file) {
    avError('拖进来的是文件，不是图片。拖一张 png / jpg 试试');
    return;
  }
  if (file.size > 24 * 1024 * 1024) {
    avError('这张图太大了（超过 24 MB），换张小点的试试');
    return;
  }
  try {
    avError('');
    useImage(await fileToImage(file), dropTarget());
  } catch (err) {
    avError(String(err && err.message || err));
  }
});
$('authPass').addEventListener('keydown', (e) => { if (e.key === 'Enter') doAuth(); });
$('sendBtn').addEventListener('click', doSend);
$('msgInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSend(); });
$('dmBack').addEventListener('click', backToRoom);
// 发图片：按钮只是帮人点开选文件的框，选完就压、就发
$('imgBtn').addEventListener('click', () => $('imgFile').click());
$('imgFile').addEventListener('change', doSendImage);

// 表情包：点笑脸开面板；加一张挑文件；× 收起
$('stkBtn').addEventListener('click', () => toggleStkPanel());
$('stkClose').addEventListener('click', () => toggleStkPanel(false));
$('stkAdd').addEventListener('click', () => $('stkFile').click());
$('stkFile').addEventListener('change', async () => {
  const f = $('stkFile').files && $('stkFile').files[0];
  $('stkFile').value = '';
  await addStickerFile(f);
});
// 换界面（进房间 / 回大厅 / 切私聊）就把面板收起来，免得挂在半空
$('msgInput').addEventListener('focus', () => { if (!$('stkPanel').hidden) toggleStkPanel(false); });
// 面板开着时，鼠标点到别处（聊天记录上）就收起，不用非得点那个 ×
document.addEventListener('mousedown', (e) => {
  if ($('stkPanel').hidden) return;
  if ($('stkPanel').contains(e.target) || $('stkBtn').contains(e.target)) return;
  toggleStkPanel(false);
});
$('snipBtn').addEventListener('click', doSendSnip);
$('exportBtn').addEventListener('click', doExport);
$('clearBtn').addEventListener('click', doClear);
$('leaveBtn').addEventListener('click', doLeave);

// 新版本：房主打开放安装包的文件夹 / 重新扫一遍；其他人点「更新」
$('upGo').addEventListener('click', doUpdateGo);
$('upOpenDir').addEventListener('click', async () => {
  const r = await window.pet.updateOpenDir();
  if (!r.ok) toast('打不开文件夹：' + r.error);
});
$('upRescan').addEventListener('click', async () => {
  const r = await window.pet.updateRescan();
  await refreshUpdate();
  if (r.found) toast(`找到 ${r.found.version} 了，房间里的人马上会看到`);
  else toast('文件夹里还没有能分享的安装包');
});

window.pet.onUpdateState((payload) => {
  // 换版本了，之前下好的那个就不算数了
  if (payload.available !== upState.available) upReadyFile = '';
  upState = payload;
  renderUpdate();
});

// 自己画的弹窗：确定 / 取消 / Esc
$('mOk').addEventListener('click', () => closeBox(true));
$('mCancel').addEventListener('click', () => closeBox(false));
$('modal').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeBox(false); });

/* 别的房间来了新消息：当前这界面不画它，只把标签上的未读数刷一下。
   真正切过去的时候，enterChat 会重新拉一遍那间房的历史，不会丢。 */
async function refreshRoomsMeta() {
  try {
    const st = await window.pet.roomState();
    state.rooms = st.rooms || [];
    renderTabs();
  } catch {}
}

// 主进程推来的新消息 / 私聊 / 好友名单 / 在线名单
window.pet.onRoomUpdate((payload) => {
  // 不是现在看的这间：只刷新标签，别把消息画到眼前这间来
  if (payload.room && payload.room !== roomKey) {
    if (payload.error) toast(`「${(state.rooms.find((r) => r.key === payload.room) || {}).name || '另一间房'}」掉线了`);
    refreshRoomsMeta();
    return;
  }
  if (payload.error) {
    toast('掉线了：' + payload.error);
    refreshRoomsMeta();
    return;
  }
  // 好友名单先更新：私聊消息要按好友名分摞，得先知道谁是谁的好友
  if (payload.friends || payload.requests) {
    applyState({
      ...state,
      friends: payload.friends || state.friends,
      requests: payload.requests || state.requests,
    });
    renderFriends();
    renderUsers(lastUsers);
  }
  if (payload.users) renderUsers(payload.users);
  addMessages(payload.dms || [], 'dm');
  addMessages(payload.messages || [], 'room');
});

// 窗口重新打开（从桌宠头上的小气泡点进来）时，主进程会把最新状态推过来
window.pet.onRoomShown(async (st) => {
  if (st && Array.isArray(st.rooms)) state.rooms = st.rooms;
  // refreshState 里已经会按 connected 跳进聊天界面了，这里别再叫一次
  // （叫两次会把历史记录铺两遍）
  await refreshState();
  if (!state.connected) showLobby();
});

refreshState();
