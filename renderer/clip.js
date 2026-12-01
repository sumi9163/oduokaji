/* ============================================================
   剪贴板历史窗口
   点一条就把它放回系统剪贴板，可以直接去别处粘贴
   ============================================================ */

const listEl = document.getElementById('list');
const countEl = document.getElementById('count');
const searchEl = document.getElementById('search');
const lightboxEl = document.getElementById('lightbox');
const bigImgEl = document.getElementById('bigimg');
const bigMetaEl = document.getElementById('bigmeta');

let clips = [];
let tab = 'all';       // all / text / image
let keyword = '';

// 把时间戳说成「刚刚 / 3 分钟前 / 昨天 14:20」这种人话
function when(ts) {
  const d = new Date(ts);
  const diff = Date.now() - ts;
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return Math.floor(diff / 60000) + ' 分钟前';

  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (diff < 86400000) return hh + ':' + mm;

  const mo = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return mo + '-' + dd + ' ' + hh + ':' + mm;
}

function render() {
  const kw = keyword.trim().toLowerCase();
  const show = clips.filter((c) => {
    if (tab !== 'all' && c.type !== tab) return false;
    if (kw) {
      // 图片没有文字可搜，只在按图片筛选时留下
      if (c.type !== 'text') return false;
      if (!c.text.toLowerCase().includes(kw)) return false;
    }
    return true;
  });

  listEl.innerHTML = '';

  if (!show.length) {
    const empty = document.createElement('div');
    empty.id = 'empty';
    if (!clips.length) empty.innerHTML = '还没有记录<br>复制点什么试试';
    else if (kw) empty.innerHTML = '没找到匹配的内容';
    else empty.innerHTML = '这一类还没有记录';
    listEl.appendChild(empty);
  }

  for (const c of show) {
    const li = document.createElement('li');

    if (c.type === 'image') {
      const img = document.createElement('img');
      img.className = 'thumb';
      img.src = c.dataUrl || '';
      img.alt = '图片';
      img.title = '点一下看大图';
      img.addEventListener('click', (e) => {
        e.stopPropagation();
        openBig(c);
      });
      li.appendChild(img);

      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = `${c.w} × ${c.h} · ${when(c.at)}`;
      li.appendChild(meta);
    } else {
      const txt = document.createElement('div');
      txt.className = 'txt';
      txt.textContent = c.text;
      li.appendChild(txt);

      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = `${c.text.length} 字 · ${when(c.at)}`;
      li.appendChild(meta);
    }

    // 右上角按钮：图片能另存为文件，都能删
    const acts = document.createElement('div');
    acts.className = 'acts';

    if (c.type === 'image') {
      const save = document.createElement('button');
      save.className = 'save';
      save.innerHTML = icon('download');
      save.title = '保存成图片文件';
      save.addEventListener('click', (e) => {
        e.stopPropagation();
        saveImage(c.id, li);
      });
      acts.appendChild(save);
    }

    const del = document.createElement('button');
    del.className = 'del';
    del.innerHTML = icon('close');
    del.title = '删掉这条';
    del.addEventListener('click', (e) => {
      e.stopPropagation();
      remove(c.id);
    });
    acts.appendChild(del);
    li.appendChild(acts);

    li.addEventListener('click', () => copy(c.id, li));
    listEl.appendChild(li);
  }

  countEl.textContent = clips.length ? `共 ${clips.length} 条` : '还没有记录';
}

/* ---------- 看大图 ---------- */
function openBig(c) {
  bigImgEl.src = c.dataUrl || '';
  bigMetaEl.textContent = `${c.w} × ${c.h} · ${when(c.at)}`;
  lightboxEl.classList.add('show');
}
function closeBig() {
  lightboxEl.classList.remove('show');
  bigImgEl.src = '';
}
lightboxEl.addEventListener('click', closeBig);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && lightboxEl.classList.contains('show')) closeBig();
});

/* ---------- 操作 ---------- */

async function refresh() {
  clips = await window.pet.clipList();
  render();
}

async function copy(id, li) {
  const ok = await window.pet.clipCopy(id);
  if (!ok) return;

  // 闪一下告诉用户「已经复制好了」
  li.classList.add('copied');
  const flash = document.createElement('div');
  flash.className = 'flash';
  flash.textContent = '已复制，去粘贴吧';
  li.appendChild(flash);
  setTimeout(() => {
    li.classList.remove('copied');
    flash.remove();
  }, 1400);
}

async function saveImage(id, li) {
  const res = await window.pet.clipSaveImage(id);
  if (!res || !res.ok) return;   // 用户取消了，或者存失败，都不吭声

  const flash = document.createElement('div');
  flash.className = 'flash';
  flash.textContent = '已保存';
  li.appendChild(flash);
  setTimeout(() => flash.remove(), 1400);
}

async function remove(id) {
  await window.pet.clipRemove(id);
  await refresh();
}

/* ---------- 事件绑定 ---------- */

searchEl.addEventListener('input', () => { keyword = searchEl.value; render(); });
searchEl.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { searchEl.value = ''; keyword = ''; render(); }
});

for (const btn of document.querySelectorAll('.tab')) {
  btn.addEventListener('click', () => {
    tab = btn.dataset.tab;
    for (const b of document.querySelectorAll('.tab')) b.classList.toggle('on', b === btn);
    render();
  });
}

document.getElementById('close').addEventListener('click', () => window.pet.clipClose());
document.getElementById('clear').addEventListener('click', async () => {
  await window.pet.clipClear();
  await refresh();
});

// 新复制了东西，列表自动跟着更新
window.pet.onClipRefresh(() => refresh());

refresh();
