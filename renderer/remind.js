/* ============================================================
   定时提醒窗口
   数据存在主进程里，这里只负责画和改
   ============================================================ */

const listEl = document.getElementById('list');
const timeEl = document.getElementById('time');
const textEl = document.getElementById('text');
const countEl = document.getElementById('count');

let items = [];

/* 距离下次响还有多久，说成人话 */
function until(time) {
  const [h, m] = time.split(':').map(Number);
  const now = new Date();
  let mins = h * 60 + m - (now.getHours() * 60 + now.getMinutes());
  if (mins < 0) mins += 24 * 60;          // 今天过了就是明天
  if (mins === 0) return '就是现在';
  const hh = Math.floor(mins / 60);
  const mm = mins % 60;
  if (hh && mm) return `${hh} 小时 ${mm} 分钟后`;
  if (hh) return `${hh} 小时后`;
  return `${mm} 分钟后`;
}

function render() {
  listEl.innerHTML = '';

  if (!items.length) {
    const empty = document.createElement('div');
    empty.id = 'empty';
    empty.innerHTML = '还没有提醒<br>上面选个时间写一句吧';
    listEl.appendChild(empty);
  }

  for (const r of items) {
    const li = document.createElement('li');
    if (r.on) li.classList.add('on');
    else li.classList.add('off');

    // 时间：点一下改
    const time = document.createElement('div');
    time.className = 'rtime';
    time.textContent = r.time;
    time.title = '点一下改时间';
    time.addEventListener('click', () => editTime(li, r, time));

    // 内容：点一下改
    const text = document.createElement('div');
    text.className = 'rtext';
    text.textContent = r.text;
    text.title = '点一下改内容';
    text.addEventListener('click', () => editText(li, r, text));

    // 开关：临时关掉，不用删
    const sw = document.createElement('div');
    sw.className = 'sw';
    sw.title = r.on ? '关掉这条' : '打开这条';
    sw.addEventListener('click', () => toggle(r.id));

    const del = document.createElement('button');
    del.className = 'del';
    del.innerHTML = icon('close');
    del.title = '删掉这条';
    del.addEventListener('click', () => remove(r.id));

    li.append(time, text, sw, del);
    listEl.appendChild(li);
  }

  const onCount = items.filter((r) => r.on).length;
  countEl.textContent = items.length
    ? `共 ${items.length} 条，${onCount} 条开着`
    : '还没有提醒';
}

/* 点时间 → 变成时间选择框 */
function editTime(li, r, node) {
  const input = document.createElement('input');
  input.type = 'time';
  input.className = 'edit';
  input.value = r.time;
  li.replaceChild(input, node);
  input.focus();

  let settled = false;
  const finish = async (save) => {
    if (settled) return;
    settled = true;
    if (save && input.value && input.value !== r.time) {
      items = await window.pet.remindUpdate(r.id, input.value, r.text);
    }
    render();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

/* 点内容 → 变成文本框 */
function editText(li, r, node) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'edit wide';
  input.maxLength = 60;
  input.value = r.text;
  li.replaceChild(input, node);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);

  let settled = false;
  const finish = async (save) => {
    if (settled) return;
    settled = true;
    const t = input.value.trim();
    if (save && t && t !== r.text) {
      items = await window.pet.remindUpdate(r.id, r.time, t);
    }
    render();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

async function refresh() {
  items = await window.pet.remindList();
  render();
}

async function add() {
  const t = timeEl.value;
  const s = textEl.value.trim();
  if (!t || !s) return;
  textEl.value = '';
  items = await window.pet.remindAdd(t, s);
  render();
}

async function toggle(id) {
  items = await window.pet.remindToggle(id);
  render();
}

async function remove(id) {
  items = await window.pet.remindRemove(id);
  render();
}

/* ---------- 事件绑定 ---------- */

document.getElementById('add').addEventListener('click', add);
textEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });

// 常用短语：点一下把内容填进输入框，时间自己调
for (const btn of document.querySelectorAll('.quick')) {
  btn.addEventListener('click', () => {
    textEl.value = btn.dataset.text;
    textEl.focus();
  });
}

document.getElementById('close').addEventListener('click', () => window.pet.remindClose());

// 宠物那边改了，这边跟着刷新
window.pet.onRemindRefresh(() => refresh());

refresh();
textEl.focus();
