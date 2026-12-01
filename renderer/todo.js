/* ============================================================
   待办清单窗口
   数据存在主进程的 userData 里，这里只负责画和改
   ============================================================ */

const listEl = document.getElementById('list');
const inputEl = document.getElementById('input');
const searchEl = document.getElementById('search');
const countEl = document.getElementById('count');
const pfillEl = document.getElementById('pfill');
const ptextEl = document.getElementById('ptext');
const dueEl = document.getElementById('due');
const dueClearEl = document.getElementById('dueClear');

let todos = [];
let newPri = 'normal';   // 添加时选的紧急程度
let tab = 'all';         // 当前筛选：all / todo / done
let keyword = '';        // 搜索词

/* 三档紧急程度，点小标签按这个顺序轮着换 */
const PRI_CYCLE = ['high', 'normal', 'low'];
const PRI_NAME = { high: '急', normal: '普通', low: '不急' };

/* ---------- 截止日期 ---------- */
// 今天零点，用来算「还有几天」
function todayStart() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

// 差几天：负数=已经过了，0=今天，1=明天
function dayDiff(due) {
  const [y, m, d] = String(due).split('-').map(Number);
  if (!y || !m || !d) return 0;
  const target = new Date(y, m - 1, d);
  target.setHours(0, 0, 0, 0);
  return Math.round((target - todayStart()) / 86400000);
}

// 日期写成「今天 / 明天 / 逾期2天 / 10-24」这种人话
function fmtDue(due) {
  const n = dayDiff(due);
  if (n < 0) return `逾期${-n}天`;
  if (n === 0) return '今天';
  if (n === 1) return '明天';
  if (n <= 7) return `${n}天后`;
  const [y, m, d] = String(due).split('-');
  return y === String(new Date().getFullYear()) ? `${m}-${d}` : due;
}

function dueClass(due) {
  const n = dayDiff(due);
  if (n < 0) return 'overdue';
  if (n === 0) return 'today';
  if (n <= 2) return 'soon';
  return 'later';
}

function render() {
  // 进度条：做完的占多少
  const done = todos.filter((t) => t.done).length;
  const pct = todos.length ? Math.round((done / todos.length) * 100) : 0;
  pfillEl.style.width = pct + '%';
  ptextEl.textContent = todos.length
    ? `今天完成 ${done}/${todos.length}　${pct}%`
    : '还没有待办';

  // 先按筛选和搜索挑出要显示的
  const kw = keyword.trim().toLowerCase();
  const show = todos.filter((t) => {
    if (tab === 'todo' && t.done) return false;
    if (tab === 'done' && !t.done) return false;
    if (kw && !t.text.toLowerCase().includes(kw)) return false;
    return true;
  });

  listEl.innerHTML = '';

  if (!show.length) {
    const empty = document.createElement('div');
    empty.id = 'empty';
    if (!todos.length) empty.textContent = '还没有待办，上面写一条吧';
    else if (kw) empty.textContent = '没找到匹配的待办';
    else if (tab === 'done') empty.textContent = '还没有做完的';
    else empty.textContent = '都做完啦，歇会儿吧';
    listEl.appendChild(empty);
  }

  for (const t of show) {
    const li = document.createElement('li');
    if (t.done) li.classList.add('done');
    const pri = t.pri || 'normal';

    // 优先级圆点：点一下 急 → 普通 → 不急 → 急
    const dot = document.createElement('div');
    dot.className = 'dot ' + pri;
    dot.title = `紧急程度：${PRI_NAME[pri]}（点一下换一档）`;
    dot.addEventListener('click', () => cyclePri(t));

    const box = document.createElement('div');
    box.className = 'box';
    box.title = t.done ? '标为没做' : '标为做完';
    box.addEventListener('click', () => toggle(t.id));

    const txt = document.createElement('div');
    txt.className = 'txt';
    txt.textContent = t.text;
    txt.title = '点一下就能改文字';
    // 点文字直接改：不用先打勾再重画，也就不会出现「第二下点空」的问题。
    // 打勾交给前面的方框，各管各的，互不打架。
    txt.addEventListener('click', () => startEdit(t, txt));

    // 文字下面这一行：截止日期 + 紧急程度，两个都能点着改
    const meta = document.createElement('div');
    meta.className = 'meta';

    if (t.due) {
      const chip = document.createElement('button');
      chip.className = 'due ' + dueClass(t.due);
      chip.innerHTML = icon('calendar') + `<span>${fmtDue(t.due)}</span>`;
      chip.title = `截止日期：${t.due}（点一下改，改成空的就不设了）`;
      chip.addEventListener('click', () => startDueEdit(t, chip));
      meta.appendChild(chip);
    } else {
      const addDue = document.createElement('button');
      addDue.className = 'due none';
      addDue.innerHTML = icon('calendar') + '<span>设日期</span>';
      addDue.title = '给这条待办设个截止日期';
      addDue.addEventListener('click', () => startDueEdit(t, addDue));
      meta.appendChild(addDue);
    }

    const priChip = document.createElement('button');
    priChip.className = 'priTag ' + pri;
    priChip.textContent = PRI_NAME[pri];
    priChip.title = `紧急程度：${PRI_NAME[pri]}（点一下换一档）`;
    priChip.addEventListener('click', () => cyclePri(t));
    meta.appendChild(priChip);

    const del = document.createElement('button');
    del.className = 'del';
    del.innerHTML = icon('close');
    del.title = '删掉这条';
    del.addEventListener('click', () => remove(t.id));

    const mid = document.createElement('div');
    mid.className = 'mid';
    mid.append(txt, meta);

    li.append(dot, box, mid, del);
    listEl.appendChild(li);
  }

  const left = todos.filter((t) => !t.done).length;
  // 已经过期还没做的，单独提醒一句
  const overdue = todos.filter((t) => !t.done && t.due && dayDiff(t.due) < 0).length;
  if (!todos.length) countEl.textContent = '还没有待办';
  else if (overdue) countEl.innerHTML = `还剩 ${left} 条没做 · <b class="od">${overdue} 条已过期</b>`;
  else countEl.textContent = `还剩 ${left} 条没做`;
}

/* 点文字 → 原地变成输入框，回车保存，Esc 放弃 */
function startEdit(t, txt) {
  const input = document.createElement('input');
  input.className = 'edit';
  input.value = t.text;
  input.maxLength = 200;
  // 文字现在在 .mid 里面，替换它自己就行
  txt.replaceWith(input);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);

  let settled = false;
  const finish = async (save) => {
    if (settled) return;
    settled = true;
    const text = input.value.trim();
    if (save && text && text !== t.text) {
      todos = await window.pet.todoUpdate(t.id, text);
    }
    render();
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

/* 点日期小标签 → 原地变成日期框；选好就存，清空就是取消日期 */
function startDueEdit(t, chip) {
  const input = document.createElement('input');
  input.type = 'date';
  input.className = 'dueEdit';
  input.value = t.due || '';
  chip.replaceWith(input);
  input.focus();
  // 有些系统上点日期框不会自动弹出日历，这里手动喊一下
  try { input.showPicker(); } catch {}

  let settled = false;
  const finish = async (save) => {
    if (settled) return;
    settled = true;
    if (save) todos = await window.pet.todoSetDue(t.id, input.value || '');
    render();
  };

  input.addEventListener('change', () => finish(true));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

async function refresh() {
  todos = await window.pet.todoList();
  render();
}

async function add() {
  const text = inputEl.value.trim();
  if (!text) return;
  inputEl.value = '';
  const due = dueEl.value || '';
  todos = await window.pet.todoAdd(text, newPri, due);
  // 日期一般只给这一条用，加完就清掉，免得下一条误带上
  dueEl.value = '';
  syncDueClear();
  render();
  inputEl.focus();
}

async function toggle(id) {
  todos = await window.pet.todoToggle(id);
  render();
}

async function remove(id) {
  todos = await window.pet.todoRemove(id);
  render();
}

async function cyclePri(t) {
  const i = PRI_CYCLE.indexOf(t.pri || 'normal');
  const next = PRI_CYCLE[(i + 1) % PRI_CYCLE.length];
  todos = await window.pet.todoSetPri(t.id, next);
  render();
}

/* ---------- 事件绑定 ---------- */

// 添加区那个日期框：选了日期才显示「×」，点它清掉
function syncDueClear() {
  dueClearEl.hidden = !dueEl.value;
}
dueEl.addEventListener('change', syncDueClear);
// 点日历小图标也直接弹出日历（不然得精确点到右边那行小字）
document.getElementById('dueBox').addEventListener('click', (e) => {
  if (e.target === dueEl) return;
  dueEl.focus();
  try { dueEl.showPicker(); } catch {}
});
dueClearEl.addEventListener('click', () => {
  dueEl.value = '';
  syncDueClear();
  inputEl.focus();
});

document.getElementById('add').addEventListener('click', add);
inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });

// 选紧急程度
for (const btn of document.querySelectorAll('.pri')) {
  btn.addEventListener('click', () => {
    newPri = btn.dataset.pri;
    for (const b of document.querySelectorAll('.pri')) b.classList.toggle('on', b === btn);
    inputEl.focus();
  });
}

// 搜索
searchEl.addEventListener('input', () => { keyword = searchEl.value; render(); });
searchEl.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { searchEl.value = ''; keyword = ''; render(); }
});

// 筛选
for (const btn of document.querySelectorAll('.tab')) {
  btn.addEventListener('click', () => {
    tab = btn.dataset.tab;
    for (const b of document.querySelectorAll('.tab')) b.classList.toggle('on', b === btn);
    render();
  });
}

document.getElementById('clearDone').addEventListener('click', async () => {
  todos = await window.pet.todoClearDone();
  render();
});
document.getElementById('close').addEventListener('click', () => window.pet.todoClose());

// 宠物那边改了清单，这边跟着刷新
window.pet.onTodoRefresh(() => refresh());

refresh();
inputEl.focus();
