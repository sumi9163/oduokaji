/* ============================================================
   「这次更新了什么」
   ------------------------------------------------------------
   内容全由主进程给（main.js 的 CHANGELOG + app.getVersion()），
   这里只负责画出来。两处各写一份版本号早晚会对不上。

   条目文字是主进程写死的常量，不是用户输入，但仍按外部数据处理 ——
   以后要改成读文件也不至于把一段 HTML 直接塞进来。
   ============================================================ */

const $ = (id) => document.getElementById(id);

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

/* 内容会来两遍（主进程推一次、页面自己问一次），内容一样就别重画 ——
   重画会把卡片全部拆了重建，进场动画跟着从头再播一遍，看着像闪了一下。 */
let lastKey = '';

function render(payload) {
  if (!payload) return;
  const key = JSON.stringify(payload);
  if (key === lastKey) return;
  lastKey = key;

  const cur = String(payload.current || '');
  $('nowVer').textContent = cur ? 'v' + cur : '—';

  const entries = Array.isArray(payload.entries) ? payload.entries : [];
  let n = 0;   // 全局序号：卡片依次淡入，跨版本接着数，不会每版重新数
  $('list').innerHTML = entries.map((e) => {
    const v = String(e.version || '');
    const on = v === cur;
    const items = (Array.isArray(e.items) ? e.items : []).map((it) => {
      const o = (it && typeof it === 'object') ? it : { text: it };
      const ic = o.icon ? window.icon(o.icon) : '';
      const i = n++;
      return `<li class="it" style="--i:${i}">` +
        (ic ? `<span class="itIco">${ic}</span>` : '<span class="itIco itIco-none"></span>') +
        `<span class="itTxt">${esc(o.text)}</span>` +
      `</li>`;
    }).join('');
    // 当前这一版的小标题不写版本号 —— 顶上那张卡刚写过，再来一遍就是复读。
    // 以后要是真把旧版本也列进来，那些才按版本号分开写。
    const head = on
      ? '<i class="verDot"></i><span class="verLabel">这次多了这几样</span>'
      : `<i class="verDot"></i><span class="verNum">${esc(v)}</span>`;
    return `<section class="ver${on ? ' on' : ''}">` +
      `<div class="verHead">${head}</div>` +
      `<ul>${items}</ul>` +
    `</section>`;
  }).join('');

  // 卡片是一张一张冒出来的；滚到下面还没轮到的，等滚过去再动
  observeItems();
}

/* 屏幕外那些卡片先别动，滚进来再播动画 —— 不然打开时下面几行
   动画早播完了，滚下去只剩一片静止，反而没意思。 */
let io = null;   // 内容会渲染两遍（推送 + 自己问），上一轮的观察器得先撤掉

function observeItems() {
  if (io) { io.disconnect(); io = null; }
  const items = [...document.querySelectorAll('#list .it')];
  if (!items.length) return;
  if (!('IntersectionObserver' in window)) {
    items.forEach((el) => el.classList.add('in'));
    return;
  }
  io = new IntersectionObserver((rows) => {
    for (const r of rows) {
      if (!r.isIntersecting) continue;
      r.target.classList.add('in');
      io.unobserve(r.target);
    }
  }, { root: $('scroll'), rootMargin: '0px 0px -20px 0px' });
  items.forEach((el) => io.observe(el));
}

/* 内容有两条路：主进程推过来的（窗口已经开着，再点一次菜单）
   和页面自己问的（第一次打开）。哪条先到用哪条；内容一模一样时
   render 自己会跳过，所以两边都到也只会画一次。 */
window.pet.onWhatsNewData(render);
window.pet.whatsNewGet().then(render).catch(() => {});

/* ============================================================
   奇思妙想组（更新日志底下的留言板）
   ------------------------------------------------------------
   数据全在主进程（它才是唯一发 HTTP 的那一头），这里只管画。
   主进程每 6 秒推一次状态；页面自己也会主动问一次。

   两层：主楼 + 回复。回复的回复也挂回同一个主楼下面 ——
   窗口就这么宽，再往下套几层就没法看了。
   ============================================================ */

const FB = {
  state: null,        // 主进程给的完整状态
  editingId: null,    // 正在改哪一条（内联编辑）
  replyTo: 0,         // 正在回复哪个主楼（0 = 不是回复，是开新楼）
  busy: false,
};

/* 时间显示：今天只写「几点几分」，昨天写「昨天」，更早写日期。
   留言板看的是「什么时候说的」，不需要精确到秒。 */
function fbWhen(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (sameDay) return '今天 ' + hm;
  const y = new Date(now.getTime() - 86400000);
  if (d.getFullYear() === y.getFullYear() && d.getMonth() === y.getMonth() && d.getDate() === y.getDate()) {
    return '昨天 ' + hm;
  }
  const sameYear = d.getFullYear() === now.getFullYear();
  const md = `${d.getMonth() + 1}月${d.getDate()}日`;
  return sameYear ? md + ' ' + hm : d.getFullYear() + '年' + md;
}

function renderFb(state) {
  if (!state) return;
  FB.state = state;

  const items = state.items || [];
  const n = items.length;
  const badge = $('wishCount');
  badge.hidden = !n;
  badge.textContent = n > 99 ? '99+ 条' : n + ' 条';

  const ok = !!state.ok;
  const hosting = !!state.hosting;
  $('fbDot').classList.toggle('on', ok);
  $('fbDot').classList.toggle('host', ok && hosting);
  $('fbStatus').textContent = ok
    ? (hosting
      ? (state.shareUrl ? '我开着这块板 · ' + state.shareUrl.replace(/^https?:\/\//, '') : '我开着这块板')
      : '已连上' + (state.ownerName ? ' · ' + state.ownerName : ''))
    : (state.error || '还没连上');
  $('fbStatus').title = ok && hosting ? (state.shareUrl || '') : '';
  $('fbStopBtn').hidden = !hosting;

  // 没连上：说明块占着；连上了就藏起来
  const cached = ok ? 0 : n;
  $('fbEmpty').hidden = ok;
  $('fbEmpty').classList.toggle('compact', !ok && cached > 0);

  // 输入框只在连上时才有 —— 连不上还让人打字，发出去必然失败
  $('fbComposer').hidden = !ok;
  if (!ok) setReplyTo(0);
  // 正回复的那条被别人删了：别让人对着一个已经不存在的楼写
  else if (FB.replyTo && !items.some((x) => x.id === FB.replyTo)) {
    setReplyTo(0);
    toastFb('你要回复的那条已经被删掉了');
  }

  // 没连上但有缓存：把旧留言照样列出来，只是不能改也不能删
  $('fbList').hidden = !ok && !cached;
  if (!ok) {
    $('fbEmptyTip').textContent = cached
      ? `连不上，下面是上次存下的 ${cached} 条，现在写不了。`
      : '';
  }

  renderFbItems(state);
}

/* 一条留言的头部：名字 + 「我」 + 时间 + 改过 + 按钮 */
function fbHeadHtml(it, online, withReply) {
  const when = fbWhen(it.at);
  const edited = it.editedAt ? '<span class="fbEdited">改过</span>' : '';
  // 按钮：能改的才给改，能删的才给删。没连上时一个都不给 —— 点了也发不出去
  const canAct = online && (it.canEdit || it.canRemove || withReply);
  const acts = canAct
    ? '<div class="fbActs">'
      + (withReply ? '<button class="fbAct" data-act="reply" data-id="' + it.id + '">回复</button>' : '')
      + (online && it.canEdit ? '<button class="fbAct" data-act="edit" data-id="' + it.id + '">改</button>' : '')
      + (online && it.canRemove ? '<button class="fbAct del" data-act="del" data-id="' + it.id + '">删</button>' : '')
      + '</div>'
    : '';
  return '<div class="fbHead">'
    + '<span class="fbFrom">' + esc(it.from) + '</span>'
    + (it.mine ? '<span class="fbMe">我</span>' : '')
    + '<span class="fbTime">' + esc(when) + '</span>'
    + edited
    + acts
  + '</div>';
}

function renderFbItems(state) {
  const listEl = $('fbList');
  // 正在改某一条的时候别重画列表 —— 主进程每 6 秒推一次，
  // 一重画就把人正在写的那个输入框拆了，字全没了
  if (FB.editingId != null) return;

  const all = (state.items || []).slice();
  if (!all.length) {
    listEl.innerHTML = '<div class="fbNone">还没有人写。头一条就交给你了。</div>';
    return;
  }
  const online = !!state.ok;

  // 主楼按时间倒序（新的在上面）；回复挂在主楼底下，按时间正序（像聊天记录）
  const roots = all.filter((x) => !x.parent).sort((a, b) => (b.at || 0) - (a.at || 0));
  const kids = new Map();
  for (const x of all) {
    if (!x.parent) continue;
    if (!kids.has(x.parent)) kids.set(x.parent, []);
    kids.get(x.parent).push(x);
  }
  for (const arr of kids.values()) arr.sort((a, b) => (a.at || 0) - (b.at || 0));

  // 回复指向的主楼要是没了（理论上服务端会一起删，这里兜个底），
  // 就把它当主楼画出来，别让一条留言凭空消失
  const orphan = all.filter((x) => x.parent && !roots.some((r) => r.id === x.parent));

  listEl.innerHTML = roots.map((it) => {
    const mine = !!it.mine;
    const replies = kids.get(it.id) || [];
    const replyHtml = replies.length
      ? '<div class="fbReplies">' + replies.map((k) => (
        '<div class="fbReply' + (k.mine ? ' mine' : '') + '" data-id="' + k.id + '">'
          + fbHeadHtml(k, online, true)
          + '<div class="fbText">' + esc(k.text) + '</div>'
        + '</div>'
      )).join('') + '</div>'
      : '';
    return '<div class="fbItem' + (mine ? ' mine' : '') + '" data-id="' + it.id + '">'
      + fbHeadHtml(it, online, true)
      + '<div class="fbText">' + esc(it.text) + '</div>'
      + replyHtml
    + '</div>';
  }).join('') + orphan.map((it) => (
    '<div class="fbItem' + (it.mine ? ' mine' : '') + '" data-id="' + it.id + '">'
      + fbHeadHtml(it, online, false)
      + '<div class="fbText">' + esc(it.text) + '</div>'
    + '</div>'
  )).join('');

  listEl.querySelectorAll('.fbAct').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = Number(btn.dataset.id);
      if (btn.dataset.act === 'edit') startFbEdit(id);
      else if (btn.dataset.act === 'reply') startFbReply(id);
      else confirmFbRemove(id);
    });
  });
}

/* 点「改」→ 原文变成输入框。回车保存，Esc 放弃，点别处也算保存。 */
function startFbEdit(id) {
  if (FB.editingId != null) return;     // 已经在改一条了，先把那条处理完
  const row = $('fbList').querySelector('[data-id="' + id + '"]');
  if (!row) return;
  // 回复里也有 .fbText，得取这一层自己的那颗（:scope 限定在当前这条里）
  const textEl = row.querySelector(':scope > .fbText');
  const it = (FB.state.items || []).find((x) => x.id === id);
  if (!it || !textEl) return;

  const ta = document.createElement('textarea');
  ta.className = 'fbEdit';
  ta.value = it.text;
  ta.maxLength = FB.state.maxText || 500;
  ta.rows = 3;
  textEl.replaceWith(ta);
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  FB.editingId = id;

  let settled = false;
  const finish = async (save) => {
    if (settled) return;
    settled = true;
    FB.editingId = null;
    const v = ta.value.trim();
    if (save && v && v !== it.text) {
      const r = await window.pet.fbUpdate(id, v);
      if (r && r.ok) { renderFb(r.state); return; }
      if (r && r.error) toastFb(r.error);
    }
    renderFb(FB.state);
  };
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  ta.addEventListener('blur', () => finish(true));
}

/* 点「回复」→ 输入框上面多一条「回复 谁」，发出去就是挂在这条底下。
   回复别人的回复，挂回同一个主楼 —— 只留两层。 */
function startFbReply(id) {
  const all = FB.state && FB.state.items || [];
  const it = all.find((x) => x.id === id);
  if (!it) return;
  // 挂在主楼下面，但「回复 谁」写的是你点的那个人 ——
  // 回别人的回复，想找的当然是那个人，不是楼主
  const rootId = it.parent || it.id;
  setReplyTo(rootId, it.from);
  const ta = $('fbInput');
  ta.focus();
  $('wish').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function setReplyTo(id, name) {
  FB.replyTo = Number(id) || 0;
  const bar = $('fbReplyTo');
  bar.hidden = !FB.replyTo;
  $('fbReplyName').textContent = name || '';
  $('fbInput').placeholder = FB.replyTo
    ? '回复 ' + (name || '') + '…'
    : '想说点什么？写得具体一点，改起来才知道改哪儿';
}

/* 删除要确认一下 —— 删了就没了，不像改还能改回来。
   删主楼会连底下的回复一起删，得先说清楚。 */
async function confirmFbRemove(id) {
  const all = (FB.state.items || []);
  const it = all.find((x) => x.id === id);
  if (!it) return;
  const n = all.filter((x) => x.parent === id).length;
  const msg = n
    ? `把这条删掉？底下 ${n} 条回复也会一起删掉，删了就找不回来了。`
    : '把这条删掉？删了就找不回来了。';
  const ok = await askBox(msg, '删掉');
  if (!ok) return;
  const r = await window.pet.fbRemove(id);
  if (r && r.ok) {
    if (FB.replyTo === id) setReplyTo(0);
    renderFb(r.state);
  } else if (r && r.error) toastFb(r.error);
}

let fbToastTimer = null;
function toastFb(msg) {
  let el = $('fbToast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'fbToast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(fbToastTimer);
  fbToastTimer = setTimeout(() => el.classList.remove('on'), 2600);
}

/* ---------- 自己画的确认框 ---------- */
/* Electron 里没有 window.prompt / confirm，只能自己画一个。
   opts 里能带：title 标题、readOnly 输入框只读、extra 左边多一颗按钮。 */
let askResolve = null;
let askExtraFn = null;

function askBox(msg, okText, initial, opts = {}) {
  const modal = $('modal');
  const input = $('mInput');
  const withInput = initial !== undefined && initial !== null;
  $('mTitle').textContent = opts.title || (withInput ? '填写' : '确认一下');
  $('mMsg').textContent = msg;
  $('mTip').textContent = '';
  $('mOk').textContent = okText || '确定';
  input.hidden = !withInput;
  input.value = withInput ? String(initial) : '';
  input.readOnly = !!opts.readOnly;

  // 左边那颗额外按钮（比如「放行防火墙」）。没有就藏起来
  const extra = $('mExtra');
  askExtraFn = opts.extra || null;
  extra.hidden = !askExtraFn;
  if (askExtraFn) extra.textContent = askExtraFn.label;

  modal.hidden = false;
  setTimeout(() => { if (withInput) { input.focus(); input.select(); } else $('mOk').focus(); }, 0);
  return new Promise((resolve) => { askResolve = resolve; });
}

function closeAsk(result) {
  $('modal').hidden = true;
  const r = askResolve;
  askResolve = null;
  askExtraFn = null;
  if (r) r(result);
}

/* ---------- 发一条 ---------- */
async function fbSend() {
  if (FB.busy) return;
  const ta = $('fbInput');
  const text = ta.value.trim();
  if (!text) { ta.focus(); return; }
  FB.busy = true;
  $('fbSend').disabled = true;
  const parent = FB.replyTo || 0;
  const r = await window.pet.fbAdd(text, parent);
  FB.busy = false;
  $('fbSend').disabled = false;
  if (r && r.ok) {
    ta.value = '';
    setReplyTo(0);
    updateFbCounter();
    renderFb(r.state);
    // 整页是一个滚动条，发完把刚写的那条带进视野：
    // 回复就回到它挂着的那个主楼，开新楼就回到最新那条
    const target = parent
      ? $('fbList').querySelector('.fbItem[data-id="' + parent + '"]')
      : $('fbList').querySelector('.fbItem');
    if (target) target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } else if (r && r.error) {
    toastFb(r.error);
  }
}

function updateFbCounter() {
  const ta = $('fbInput');
  const max = (FB.state && FB.state.maxText) || 500;
  $('fbCounter').textContent = ta.value.length + ' / ' + max;
}

/* ---------- 连接 ---------- */
async function fbFind() {
  const btn = $('fbFindBtn');
  btn.disabled = true;
  btn.textContent = '正在找…';
  $('fbEmptyTip').textContent = '在同一个网里问一圈，大概几秒钟。';
  try {
    const r = await window.pet.fbDiscover();
    const found = (r && r.found) || [];
    if (!found.length) {
      $('fbEmptyTip').textContent = '没找到。可以让开板的人把地址告诉你，点右上角设置填进去。';
      return;
    }
    if (found.length === 1) {
      await fbConnectTo(found[0].url);
      return;
    }
    // 找到好几个：列出来让人挑
    $('fbEmptyTip').innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'fbFound';
    for (const f of found) {
      const b = document.createElement('button');
      b.className = 'ghost fbFoundItem';
      b.textContent = (f.name || f.host) + ' · ' + f.url;
      b.addEventListener('click', () => fbConnectTo(f.url));
      wrap.appendChild(b);
    }
    $('fbEmptyTip').appendChild(wrap);
  } finally {
    btn.disabled = false;
    btn.textContent = '自动找一下';
  }
}

async function fbConnectTo(url) {
  $('fbEmptyTip').textContent = '正在连 ' + url + ' …';
  const r = await window.pet.fbConnect(url);
  if (r && r.ok) {
    renderFb(r.state);
    $('fbEmptyTip').textContent = '';
  } else {
    $('fbEmptyTip').textContent = (r && r.error) || '连不上';
  }
}

async function fbStartHost() {
  const btn = $('fbHostBtn');
  btn.disabled = true;
  btn.textContent = '正在开…';
  try {
    const r = await window.pet.fbStartHost({});
    if (r && r.ok) {
      renderFb(r.state);
      const url = (r.state && r.state.shareUrl) || '';
      if (url) showShare(url);
      else toastFb('开好了');
    } else {
      $('fbEmptyTip').textContent = (r && r.error) || '没开起来';
    }
  } finally {
    btn.disabled = false;
    btn.textContent = '在我这台电脑上开';
  }
}

/* 开完服务要把地址给出去。不用 window.prompt —— Electron 里没有，
   而且这里要「选中就能复制」，自画一个框更顺手。 */
async function showShare(url) {
  await askBox(
    '这块板开好了。把下面这个地址告诉同事，他们填进「连接设置」就能连上。\n'
    + '要是同事连不上，多半是这台电脑的防火墙挡着 —— 点左边那颗「放行防火墙」。',
    '知道了', url,
    {
      title: '开好了',
      readOnly: true,
      // 放行防火墙要弹系统确认框，所以不能自动做，得人点一下
      extra: {
        label: '放行防火墙',
        run: async () => {
          $('mTip').textContent = '正在放行…（系统会弹一个确认框，点「是」）';
          const r = await window.pet.roomAllowFirewall();
          $('mTip').textContent = r.ok
            ? '放行好了。让同事再连一次。'
            : '没放行成功：' + (r.error || '未知原因');
        },
      },
    }
  );
}

async function fbStopHost() {
  const ok = await askBox('关掉之后别人就看不到这块板了，已经写下的内容还在。', '关掉');
  if (!ok) return;
  const r = await window.pet.fbStopHost();
  renderFb((r && r.state) || r);
  toastFb('已经关了');
}

/* 右上角设置。
   自己开着服务：把「同事该填的地址」给人看（框里全选中，Ctrl+C 就能复制）。
   连别人的：改地址，留空就断开。 */
async function fbSetup() {
  const st = FB.state || {};
  if (st.hosting) {
    await askBox(
      '你现在开着这块板。把框里这个地址发给同事，他们填进「连接设置」就能连上。'
      + '（地址是按现在这块网卡的地址算的，换网络了可能变。）',
      '知道了', st.shareUrl || '',
      {
        title: '分享给同事',
        readOnly: true,
        extra: {
          label: '放行防火墙',
          run: async () => {
            $('mTip').textContent = '正在放行…（系统会弹一个确认框，点「是」）';
            const r = await window.pet.roomAllowFirewall();
            $('mTip').textContent = r.ok
              ? '放行好了。让同事再连一次。'
              : '没放行成功：' + (r.error || '未知原因');
          },
        },
      }
    );
    return;
  }
  const v = await askBox(
    '填这块板的地址（开板那台电脑的地址），留空就断开连接。',
    '连接', st.url || '', { title: '连接设置' }
  );
  if (v === null) return;
  const url = String(v).trim();
  if (!url) {
    const r = await window.pet.fbDisconnect();
    renderFb(r);
    return;
  }
  await fbConnectTo(url);
}

/* ---------- 事件 ---------- */
$('goWish').addEventListener('click', () => {
  $('wish').scrollIntoView({ behavior: 'smooth', block: 'start' });
});

$('fbFindBtn').addEventListener('click', fbFind);
$('fbHostBtn').addEventListener('click', fbStartHost);
$('fbSetupBtn').addEventListener('click', fbSetup);
$('fbStopBtn').addEventListener('click', fbStopHost);
$('fbSend').addEventListener('click', fbSend);
$('fbReplyCancel').addEventListener('click', () => setReplyTo(0));

$('fbInput').addEventListener('input', updateFbCounter);
$('fbInput').addEventListener('keydown', (e) => {
  // Ctrl+Enter 发送（单独回车是换行，留言常常要分段）
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); fbSend(); }
});

$('mCancel').addEventListener('click', () => closeAsk(null));
$('mExtra').addEventListener('click', () => {
  if (askExtraFn && typeof askExtraFn.run === 'function') askExtraFn.run();
});
$('mOk').addEventListener('click', () => {
  const input = $('mInput');
  closeAsk(input.hidden ? true : input.value);
});
$('mInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); closeAsk($('mInput').value); }
  else if (e.key === 'Escape') { e.preventDefault(); closeAsk(null); }
});

window.pet.onFbState(renderFb);
window.pet.fbState().then(renderFb).catch(() => {});

$('close').addEventListener('click', () => window.pet.whatsNewClose());
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    // 弹窗开着就只关弹窗，别把整个窗口一起关了
    if (!$('modal').hidden) { closeAsk(null); return; }
    window.pet.whatsNewClose();
  }
});
