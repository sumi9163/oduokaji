/* ============================================================
   小游戏窗口
   记忆翻牌 / 打地鼠
   牌面和地鼠都用 UI/IP 里抠好的角色图，没有另外画素材
   ============================================================ */

const bodyEl = document.getElementById('body');
const titleEl = document.getElementById('title');
const hammerEl = document.getElementById('hammer');

document.getElementById('close').addEventListener('click', () => window.pet.gameClose());

// 玩完一局，让宠物在气泡里说一句
const tellPet = (text) => { try { window.pet.gameSay(text); } catch {} };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);

// 翻牌用的角色姿势图
const FACES = [
  '../assets/idle.png',
  '../assets/wave.png',
  '../assets/tilt.png',
  '../assets/hip.png',
  '../assets/listen.png',
  '../assets/talk.png',
  '../assets/walk1.png',
  '../assets/hip_front.png',
];

/* 当前这一局的状态，换游戏时要清掉上一个的定时器 */
let cleanup = null;

function stopCurrent() {
  if (cleanup) { cleanup(); cleanup = null; }
  bodyEl.innerHTML = '';
  showHammer(false);
}

/* 锤子跟着鼠标走，只有打地鼠的时候露出来 */
function showHammer(on) {
  hammerEl.classList.toggle('on', on);
  if (on) {
    document.addEventListener('mousemove', moveHammer);
    document.addEventListener('mousedown', swingHammer);
  } else {
    document.removeEventListener('mousemove', moveHammer);
    document.removeEventListener('mousedown', swingHammer);
  }
}
function moveHammer(e) {
  hammerEl.style.left = e.clientX + 'px';
  hammerEl.style.top = e.clientY + 'px';
  // 挪到标题栏或按钮上时把锤子收起来，不然挡着看不见正常光标
  const over = e.target && e.target.closest && e.target.closest('#bar, .btn');
  hammerEl.style.visibility = over ? 'hidden' : 'visible';
}
function swingHammer(e) {
  // 点在标题栏 / 按钮上不抡锤子，免得看着像砸了按钮
  if (e.target && e.target.closest && e.target.closest('#bar, .btn')) return;
  hammerEl.classList.add('swing');
  setTimeout(() => hammerEl.classList.remove('swing'), 110);
}

/* ============================================================
   记忆翻牌
   ============================================================ */
function playMemory() {
  titleEl.textContent = '记忆翻牌';

  // 8 对牌，洗一下
  const deck = [];
  FACES.forEach((src, i) => {
    deck.push({ pair: i, src }, { pair: i, src });
  });
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }

  bodyEl.innerHTML =
    '<div class="head">' +
      '<div class="stat">翻到 <b id="m-pairs">0</b> / 8 对 · 翻了 <b id="m-flips">0</b> 次</div>' +
      '<button class="btn ghost" id="m-reset">重开</button>' +
    '</div>' +
    '<div class="board" id="m-board"></div>';

  const board = document.getElementById('m-board');
  const pairsEl = document.getElementById('m-pairs');
  const flipsEl = document.getElementById('m-flips');

  let pairs = 0, flips = 0;
  let first = null, second = null;
  let locked = false;

  deck.forEach((card) => {
    const btn = document.createElement('button');
    btn.className = 'card';
    btn.innerHTML =
      '<div class="inner">' +
        '<div class="face back">?</div>' +
        '<div class="face front"><img src="' + card.src + '" alt=""></div>' +
      '</div>';
    btn.addEventListener('click', () => flip(btn, card));
    board.appendChild(btn);
  });

  async function flip(btn, card) {
    if (locked || btn.classList.contains('flipped') || btn.classList.contains('done')) return;

    btn.classList.add('flipped');
    flips++;
    flipsEl.textContent = flips;

    if (!first) { first = { btn, card }; return; }

    second = { btn, card };
    locked = true;

    if (first.card.pair === second.card.pair) {
      // 配对成功
      await sleep(320);
      first.btn.classList.add('done');
      second.btn.classList.add('done');
      pairs++;
      pairsEl.textContent = pairs;
      first = second = null;
      locked = false;

      if (pairs === 8) {
        await sleep(400);
        finish();
      }
      return;
    }

    // 没配上，翻回去
    await sleep(760);
    first.btn.classList.remove('flipped');
    second.btn.classList.remove('flipped');
    first = second = null;
    locked = false;
  }

  function finish() {
    const score = flips <= 16 ? '记性真好！' : flips <= 24 ? '不错嘛' : '有点费劲哦';
    bodyEl.insertAdjacentHTML('beforeend',
      '<div class="over">' +
        '<div class="big">' + icon('party') + '</div>' +
        '<div class="line">全部配对成功</div>' +
        '<div class="sub">一共翻了 ' + flips + ' 次 · ' + score + '</div>' +
        '<div class="row">' +
          '<button class="btn" id="m-again">再来一局</button>' +
          '<button class="btn ghost" id="m-quit">不玩了</button>' +
        '</div>' +
      '</div>');
    document.getElementById('m-again').addEventListener('click', () => { stopCurrent(); playMemory(); });
    document.getElementById('m-quit').addEventListener('click', () => window.pet.gameClose());

    tellPet('全部配对成功！<div class="sub">翻了 ' + flips + ' 次 · ' + score + '</div>');
  }

  document.getElementById('m-reset').addEventListener('click', () => { stopCurrent(); playMemory(); });
}

/* ============================================================
   打地鼠
   ============================================================ */
function playMole() {
  titleEl.textContent = '打地鼠';
  showHammer(true);

  bodyEl.innerHTML =
    '<div class="head">' +
      '<div class="stat">还剩 <b id="w-time">30</b> 秒 · 打到 <b id="w-hit">0</b> 只</div>' +
      '<button class="btn ghost" id="w-reset">重开</button>' +
    '</div>' +
    '<div class="moleboard" id="w-board"></div>';

  const board = document.getElementById('w-board');
  const timeEl = document.getElementById('w-time');
  const hitEl = document.getElementById('w-hit');

  const holes = [];

  for (let i = 0; i < 9; i++) {
    const btn = document.createElement('button');
    btn.className = 'hole';
    btn.innerHTML = '<img src="../assets/idle.png" alt="">';
    btn.addEventListener('click', () => whack(i));
    board.appendChild(btn);
    holes.push({ el: btn, up: false, timer: null });
  }

  const TOTAL = 30;          // 一局 30 秒
  let left = TOTAL;
  let hits = 0;
  let running = true;
  let cur = -1;              // 现在冒头的是哪个洞
  let hideTimer = null;
  let popTimer = null;

  const tick = setInterval(() => {
    left--;
    timeEl.textContent = Math.max(0, left);
    if (left <= 0) end();
  }, 1000);

  // 隔一小会儿冒一只，越到后面冒得越快、待得越短
  function schedule() {
    if (!running) return;
    const progress = 1 - left / TOTAL;                  // 0 → 1
    const wait = rand(620, 1100) * (1 - progress * 0.55);
    popTimer = setTimeout(pop, wait);
  }

  function pop() {
    if (!running) return;

    // 先把上一只收回去
    if (cur >= 0) {
      holes[cur].el.classList.remove('up');
      holes[cur].up = false;
      cur = -1;
    }

    const idx = Math.floor(Math.random() * 9);
    cur = idx;
    holes[idx].up = true;
    holes[idx].el.classList.add('up');

    const progress = 1 - left / TOTAL;
    const stay = rand(900, 1500) * (1 - progress * 0.45);
    hideTimer = setTimeout(() => {
      if (!running) return;
      if (cur >= 0 && holes[cur].up) {
        holes[cur].el.classList.remove('up');
        holes[cur].up = false;
        cur = -1;
      }
      schedule();
    }, stay);
  }

  function whack(i) {
    if (!running) return;
    const h = holes[i];
    if (!h.up) return;          // 没冒头，打空
    h.up = false;
    h.el.classList.remove('up');
    h.el.classList.add('hit');
    setTimeout(() => h.el.classList.remove('hit'), 160);
    hits++;
    hitEl.textContent = hits;
    if (cur === i) cur = -1;
  }

  function end() {
    if (!running) return;
    running = false;
    clearInterval(tick);
    clearTimeout(hideTimer);
    holes.forEach((h) => { h.el.classList.remove('up'); h.up = false; });
    showHammer(false);   // 结束了把锤子收起来，不然挡住「再来一局」

    const score = hits >= 18 ? '手速惊人！' : hits >= 12 ? '反应不错嘛' : hits >= 6 ? '还行还行' : '再练练～';
    bodyEl.insertAdjacentHTML('beforeend',
      '<div class="over">' +
        '<div class="big">' + icon(hits >= 12 ? 'trophy' : 'hamster') + '</div>' +
        '<div class="line">打到 ' + hits + ' 只</div>' +
        '<div class="sub">' + score + '</div>' +
        '<div class="row">' +
          '<button class="btn" id="w-again">再来一局</button>' +
          '<button class="btn ghost" id="w-quit">不玩了</button>' +
        '</div>' +
      '</div>');
    document.getElementById('w-again').addEventListener('click', () => { stopCurrent(); playMole(); });
    document.getElementById('w-quit').addEventListener('click', () => window.pet.gameClose());

    tellPet('打中 ' + hits + ' 只地鼠<div class="sub">' + score + '</div>');
  }

  document.getElementById('w-reset').addEventListener('click', () => { stopCurrent(); playMole(); });

  schedule();

  // 这一局的定时器都记下来，换游戏时一起清掉
  cleanup = () => {
    running = false;
    clearInterval(tick);
    clearTimeout(hideTimer);
    clearTimeout(popTimer);
  };
}

/* ============================================================
   入口：主进程告诉我们要玩哪个
   ============================================================ */
window.pet.onGameStart((game) => {
  stopCurrent();
  if (game === 'mole') playMole();
  else playMemory();
});
