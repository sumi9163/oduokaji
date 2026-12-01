/* ============================================================
   Claude 任务状态窗口
   ------------------------------------------------------------
   主进程每秒扫一次 Claude 的窗口登记表和事件文件，
   有变化就推过来；这里只负责画。
   ============================================================ */

const listEl = document.getElementById('list');
const infoEl = document.getElementById('barInfo');

let items = [];
let filter = 'all';       // all / running / done / fail / need
let lastAt = 0;

const STATE_LABEL = {
  running: '执行中',
  done: '任务成功',
  fail: '任务失败',
  need: '需要确认',
  paused: '已暂停',
  idle: '空闲',
  end: '已结束',
};

// 筛选按钮的四个状态跟列表里的状态不是一一对应：
// 「成功」也要把空闲算进去吗？不算 —— 空闲就是没在干活，别混在一起。
const FILTER_MATCH = {
  all: () => true,
  running: (s) => s === 'running',
  done: (s) => s === 'done',
  fail: (s) => s === 'fail',
  need: (s) => s === 'need' || s === 'paused',
};

function ago(ts) {
  if (!ts) return '';
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return '刚刚';
  if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
  if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
  return Math.floor(s / 86400) + ' 天前';
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

/* 主进程每秒推一次状态，但大多数时候内容没变。
   每次都重画的话，卡片会跟着重播一遍淡入动画，看起来一闪一闪的。
   所以先比一下内容：没变就只更新时间，不动卡片。 */
let lastSig = '';
let metaNodes = [];       // [{ node, it }]，时间变了只改这几个字

function rowKey(it) {
  return (it.sid || '') + '|' + (it.pid || '') + '|' + (it.agent || '');
}

function metaText(it) {
  const bits = [];
  // 同一段对话开了好几个窗口时，标题长得一模一样，标一下是第几个
  if (it.sameSid) bits.push(`同一段对话 ${it.sameSid.i}/${it.sameSid.n}`);
  // 上面显示的是任务标题，窗口名放这儿，想找那个窗口时对得上
  if (it.windowName && it.windowName !== it.name) bits.push('窗口 ' + it.windowName);
  if (it.pid) bits.push('进程 ' + it.pid);
  if (it.at) bits.push(ago(it.at));
  if (it.agent === 'codex') bits.push('读本地记录');
  return bits.join(' · ');
}

function render() {
  const n = {
    all: items.length,
    running: items.filter((x) => x.status === 'running').length,
    done: items.filter((x) => x.status === 'done').length,
    fail: items.filter((x) => x.status === 'fail').length,
    need: items.filter((x) => x.status === 'need' || x.status === 'paused').length,
  };
  document.getElementById('nAll').textContent = n.all;
  document.getElementById('nRun').textContent = n.running;
  document.getElementById('nOk').textContent = n.done;
  document.getElementById('nErr').textContent = n.fail;
  document.getElementById('nAsk').textContent = n.need;

  for (const b of document.querySelectorAll('.sm')) {
    b.classList.toggle('on', b.dataset.f === filter);
  }

  infoEl.textContent = items.length
    ? `${items.length} 个窗口 · ${ago(lastAt)}更新`
    : '没有开着的窗口';

  const match = FILTER_MATCH[filter] || FILTER_MATCH.all;
  const show = items.filter((x) => match(x.status));

  // 内容没变就别重画（时间那几行单独更新）
  const sig = filter + '|' + show.map((it) => [
    rowKey(it), it.status, it.name, it.dir, it.text, it.windowName,
    it.sameSid ? it.sameSid.i + '/' + it.sameSid.n : '', it.agent,
  ].join('\u0001')).join('\u0002');
  if (sig === lastSig) {
    // 只改「几分钟前」这几个字，而且真的变了才动 DOM
    for (const { node, it } of metaNodes) {
      const t = metaText(it);
      if (node.textContent !== t) node.textContent = t;
    }
    return;
  }
  lastSig = sig;

  listEl.innerHTML = '';
  metaNodes = [];

  if (!show.length) {
    const box = el('div');
    box.id = 'empty';
    const b = el('b', null, items.length ? '这一栏是空的' : '还没看到 Agent 窗口');
    box.appendChild(b);
    box.appendChild(
      document.createTextNode(
        items.length
          ? '换上面别的状态看看'
          : '开一个 Claude Code 或 Codex 窗口，这里就会自动出现'
      )
    );
    listEl.appendChild(box);
    return;
  }

  show.forEach((it, i) => {
    const row = el('div', 'row');
    row.style.animationDelay = Math.min(i, 8) * 0.03 + 's';

    row.appendChild(el('span', 'dot ' + it.status));

    const body = el('div', 'body');

    const top = el('div', 'top');
    // 谁家的窗口：Claude 还是 Codex，一眼分得开
    top.appendChild(el('span', 'src ' + (it.agent === 'codex' ? 'cx' : 'cc'), it.agent === 'codex' ? 'Codex' : 'Claude'));
    top.appendChild(el('div', 'who', it.name || 'Agent'));
    top.appendChild(el('span', 'tag ' + it.status, STATE_LABEL[it.status] || '空闲'));
    body.appendChild(top);

    body.appendChild(el('div', 'dir', it.dir || it.cwd || ''));

    if (it.text) {
      body.appendChild(el('div', 'note', it.text));
    }

    const meta = metaText(it);
    if (meta) {
      const metaEl = el('div', 'meta', meta);
      body.appendChild(metaEl);
      metaNodes.push({ node: metaEl, it });
    }

    const acts = el('div', 'acts');
    const copyBtn = el('button', null, '复制路径');
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(it.cwd || '');
        copyBtn.textContent = '已复制';
        setTimeout(() => { copyBtn.textContent = '复制路径'; }, 1400);
      } catch {
        copyBtn.textContent = '复制失败';
        setTimeout(() => { copyBtn.textContent = '复制路径'; }, 1400);
      }
    });
    acts.appendChild(copyBtn);

    if (it.cwd) {
      const openBtn = el('button', null, '打开文件夹');
      openBtn.addEventListener('click', () => window.pet.claudeReveal(it.cwd));
      acts.appendChild(openBtn);
    }

    body.appendChild(acts);
    row.appendChild(body);
    listEl.appendChild(row);
  });
}

function apply(payload) {
  if (!payload || !Array.isArray(payload.items)) return;
  items = payload.items;
  lastAt = payload.at || Date.now();
  render();
}

/* ---------- 事件绑定 ---------- */
document.getElementById('close').addEventListener('click', () => window.pet.claudeClose());

for (const b of document.querySelectorAll('.sm')) {
  b.addEventListener('click', () => {
    filter = b.dataset.f;
    render();
  });
}

const helpEl = document.getElementById('help');
document.getElementById('howto').addEventListener('click', () => { helpEl.hidden = false; });
document.getElementById('helpClose').addEventListener('click', () => { helpEl.hidden = true; });
helpEl.addEventListener('click', (e) => { if (e.target === helpEl) helpEl.hidden = true; });

window.pet.onClaudeRefresh(apply);

// 先自己拉一次，别等主进程那一秒
window.pet.claudeList().then(apply).catch(() => render());

// 「几分钟前」会过时，隔半分钟重画一次时间
setInterval(() => { if (items.length) render(); }, 30000);
