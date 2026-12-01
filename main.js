const {
  app, BrowserWindow, ipcMain, screen, Menu, Tray, shell, clipboard, nativeImage, dialog,
  desktopCapturer, safeStorage, protocol,
} = require('electron');
const { Readable } = require('stream');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { Worker } = require('worker_threads');
const {
  RoomServer, RoomClient, discoverRooms, parseRemembered, extraSubnets,
  loadAvatars, saveAvatars, rememberAvatar, forgetAvatar, DEFAULT_PORT, cmpVer,
} = require('./chatroom');
const mail = require('./email');
const fortune = require('./fortune');           // 今日运势（纯本地算，不联网）
const tzlib = require('./tz');                  // 出生地时区换算（只用系统自带 ICU）
const hexagram = require('./hexagram');         // 梅花易数起卦（纯本地，不存不传）
const vpet = require('./vpet');                 // 云养宠：数值和成长规则（纯本地）
const friends = require('./friends');           // 好友本：聊天室的好友记在本机，全程序共用
const identity = require('./identity');         // 本机身份钥匙：串门时证明「真的是我」
const feedback = require('./feedback');         // 奇思妙想组留言板（内网一台机器当服务，不联网）
const stickers = require('./stickers');         // 表情包：存在本机，聊天室里发
const door = require('./visitdoor');            // 串门专用：直接敲门，不用开聊天室
const clipApi = require('./clipboard-compat');   // 剪贴板新旧两套 API 的兼容层
const phoneUpload = require('./phone-upload');   // 手机录音上传：临时开个 https 小站
const recordings = require('./recordings');      // 录音库：录音和纪要存在本机

/* 录音要能在窗口里直接播，就得有个「本机文件」的地址。
   以前没有这个协议：本地文件一律主进程读成二进制、转 base64 塞 data: URL。
   图片小，几十 KB 还行；一段一小时的录音几十 MB，base64 还要再涨三分之一，
   而且 <audio> 拿 data: URL 拖不动进度条。
   所以在最开头登记一个 pak-audio://，只有它自己能读本机录音目录。 */
/* corsEnabled 是给自测用的：页面是 file:// 起的，拿 fetch 去取 pak-audio://
   算跨源，不开这个会被浏览器拦成「Failed to fetch」。
   真用的时候走的是 <audio src>，本来就不受同源限制，
   所以这个开关不影响正常播放。 */
// 得在 app ready 之前登记，所以放在文件最上面。
// 几个只用 Node 跑的自测会把 electron 换成一个空壳，那里没有 protocol ——
// 那种环境下跳过就行，反正也不会真开窗口
if (protocol && typeof protocol.registerSchemesAsPrivileged === 'function') {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'pak-audio',
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, bypassCSP: false },
    },
  ]);
}

// 单实例：重复启动时唤回已有宠物
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win && !win.isDestroyed()) { win.show(); win.focus(); }
  });
}

let win = null;
let tray = null;
let todoWin = null;        // 待办清单小窗口
let clipWin = null;        // 剪贴板历史小窗口
let remindWin = null;      // 定时提醒小窗口
let menuWin = null;        // 每周食谱小窗口
let gameWin = null;        // 小游戏窗口（记忆翻牌 / 打地鼠）
let roomWin = null;        // Pak 聊天室窗口
let imgViewWin = null;     // 点聊天图片弹出来的大图窗口
let mailWin = null;        // 远程聊天窗口（收件箱 / 发件箱）
let fortuneWin = null;     // 每日运势解读窗口
let hexagramWin = null;    // 起一卦窗口
let vpetWin = null;        // 云养宠窗口
let chatWin = null;        // 聊聊天窗口
let whatsNewWin = null;    // 「这次更新了什么」窗口
let claudeWin = null;      // Claude 任务状态窗口
let asrWin = null;         // 会议纪要窗口
let petMenuWin = null;     // 右键菜单（自己画的，不是系统那种）
let petMenuTree = null;    // 这次菜单的内容（去掉函数，只剩能传过去的部分）
let petMenuHandlers = new Map();  // 菜单项 id → 点了要干什么
let petMenuPlace = null;   // 菜单怎么摆的：鼠标在哪、往哪边翻，窗口变高时按这个重算
let petMenuShowTimer = null;      // 迟迟量不出高度时的兜底显示
let petMenuShow = null;           // 把菜单窗口亮出来（页面量完高度后调）
let clipWatch = null;      // 剪贴板轮询定时器
// 自测用：记下「本来要拉起什么」，但不真拉。不然跑一遍测试会弹一堆窗口。
const quickCalls = [];
let silentMoveUntil = 0;   // 这段时间内的移动不写磁盘（走路时每秒要挪 60 次）
let petSize = { w: 170, h: 210 };
let zoneOpen = false;      // 现在是不是开着聊天/游戏那种「临时撑高」的小窗口
let zoneMoved = 0;         // 这次实际往上挪了多少（缩回时按这个量落回去）
let zoneExtraH = 0;        // 现在撑高了多少（换高度时要比一比）

// 三档尺寸
// 窗口高度 = 角色高度 + 顶部气泡区(96px)，保证气泡不会被窗口裁掉
const SIZES = [
  { key: 'small', label: '小', w: 200, h: 220 },
  { key: 'medium', label: '中', w: 260, h: 292 },
  { key: 'large', label: '大', w: 330, h: 360 },
];
let sizeKey = 'medium';

// 记住上次位置和尺寸
const stateFile = path.join(app.getPath('userData'), 'pet-state.json');
/* 开机那一刻有没有状态文件。用来区分「头一回装」和「从旧版本升上来」——
   光看里面有没有 whatsNewTold 不够：2.0.5 那会儿根本没这个字段，
   老用户升级上来会跟新装的一样「什么都没有」，就被当成头一回装静悄悄跳过了。 */
const hadStateAtLaunch = (() => { try { return fs.existsSync(stateFile); } catch { return false; } })();
function loadState() {
  try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; }
}
function saveState(patch) {
  try {
    const cur = loadState();
    fs.writeFileSync(stateFile, JSON.stringify({ ...cur, ...patch }));
  } catch {}
}

function sizeOf(key) {
  return SIZES.find((s) => s.key === key) || SIZES[1];
}

/* ---------- 久坐 / 喝水提醒 ----------
   以前这两句是随机蹦的，没什么用。
   改成真的按间隔提醒：默认 45 分钟一次，可以关掉，也能调间隔。
   设置跟位置一样存在 pet-state.json 里。 */
const CARE_CHOICES = [
  { key: 0, label: '关掉' },
  { key: 30, label: '30 分钟' },
  { key: 45, label: '45 分钟' },
  { key: 60, label: '1 小时' },
  { key: 90, label: '1.5 小时' },
];

function careMinutes() {
  const v = loadState().care;
  return typeof v === 'number' ? v : 45;      // 默认 45 分钟
}
function setCareMinutes(mins) {
  saveState({ care: mins });
  if (win && !win.isDestroyed()) win.webContents.send('pet:careChanged', mins);
}

/* ---------- 开机自启 ----------
   用系统自带的「登录时启动」设置，不往注册表里乱写。
   开发时跑的是 electron.exe，直接让它自启会打不开项目；
   所以只在打包成正式程序后才能真正生效，开发环境下菜单里会说明。 */
function canAutoStart() {
  return app.isPackaged;
}

function autoStartOn() {
  if (!canAutoStart()) return false;
  try { return app.getLoginItemSettings().openAtLogin; } catch { return false; }
}

function setAutoStart(on) {
  if (!canAutoStart()) return false;
  try {
    app.setLoginItemSettings({
      openAtLogin: on,
      path: process.execPath,
      args: on ? ['--autostart'] : [],
    });
    return true;
  } catch { return false; }
}

/* ---------- 待办清单 ----------
   存在 userData 里，关掉程序也不会丢。 */
const todosFile = path.join(app.getPath('userData'), 'pet-todos.json');

function loadTodos() {
  try {
    const arr = JSON.parse(fs.readFileSync(todosFile, 'utf8'));
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}
function saveTodos(list) {
  try { fs.writeFileSync(todosFile, JSON.stringify(list)); } catch {}
}
// 清单变了就通知宠物窗口，好让它应一声
function broadcastTodos() {
  if (win && !win.isDestroyed()) win.webContents.send('pet:todosChanged', loadTodos());
  if (todoWin && !todoWin.isDestroyed()) todoWin.webContents.send('todo:refresh');
}

/* ---------- 每周食谱 ----------
   按「周」存：键是那一周周一的日期（比如 2026-10-12），
   一周七天，每天早/中/晚三顿。
   这样翻到哪一周就只读哪一周，文件也不会越滚越大。 */
const menuFile = path.join(app.getPath('userData'), 'pet-menu.json');

const MENU_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const MENU_DAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const MENU_MEALS = ['b', 'l', 'd'];

/* 一格最多存多少字。
   以前是 60，那是按「最多五六个菜」估的；现在一顿常有一汤五菜、
   菜名又长（「鸡蛋炒（汤）面+米粉」），60 字不够，会把后面的菜切掉。
   提到 120，五六个长菜名也放得下。 */
const MENU_CELL_MAX = 120;

function loadMenu() {
  try {
    const d = JSON.parse(fs.readFileSync(menuFile, 'utf8'));
    return d && typeof d === 'object' && !Array.isArray(d) ? d : {};
  } catch { return {}; }
}
function saveMenu(d) {
  try { fs.writeFileSync(menuFile, JSON.stringify(d)); } catch {}
}

/* 认菜单照片时读哪个食堂。
   一张菜单上常常并排放着好几个食堂的菜（比如 A栋 和 A1高职），
   得告诉 AI 认哪一组，不然它只会给你第一列。
   单独存一个小文件，跟每周食谱的数据分开放。 */
const menuCfgFile = path.join(app.getPath('userData'), 'pet-menu-cfg.json');

const MENU_CANTEENS = [
  { key: 'a', name: 'A栋食堂（大饭堂）', hint: 'A栋食堂、大饭堂' },
  { key: 'a1', name: 'A1食堂（高职饭堂）', hint: 'A1食堂、高职饭堂' },
];

function loadMenuCfg() {
  try {
    const d = JSON.parse(fs.readFileSync(menuCfgFile, 'utf8'));
    const k = d && d.canteen;
    return { canteen: MENU_CANTEENS.some((c) => c.key === k) ? k : 'a' };
  } catch { return { canteen: 'a' }; }
}
function saveMenuCfg(d) {
  try { fs.writeFileSync(menuCfgFile, JSON.stringify(d)); } catch {}
}

/* 生日 / 时辰 / 性别（用来算农历、生肖、星座、四柱八字）。
   只存在自己电脑上，不联网、不发给任何人。
   不填也能用，只是运势不按个人资料算。 */
const fortuneCfgFile = path.join(app.getPath('userData'), 'pet-fortune.json');

/* 存盘格式一路加字段，只加不改，老文件永远读得进来：
   v1  只有 birthday / shichen / gender
   v2  多了精确出生时间 time 和早晚子时 ziPeriod
   v3  多了出生地 place 和 IANA 时区 tz
   v4  多了 MBTI 类型 mbti（用户自己选的，不替人测）
   缺的字段一律按「用户没提供」处理，绝不替用户编。 */
const FORTUNE_CFG_VERSION = 4;

function loadFortuneCfg() {
  try {
    const d = JSON.parse(fs.readFileSync(fortuneCfgFile, 'utf8')) || {};
    const b = fortune.parseBirthday(d.birthday);
    const time = fortune.parseBirthTime(d.time);
    return {
      birthday: b ? b.key : '',
      shichen: fortune.normalizeShichen(d.shichen),
      time: time ? time.key : '',
      ziPeriod: fortune.normalizeZiPeriod(d.ziPeriod),
      place: typeof d.place === 'string' ? d.place : '',
      tz: typeof d.tz === 'string' ? d.tz : '',
      gender: d.gender === 'f' || d.gender === 'm' ? d.gender : '',
      mbti: fortune.normalizeMbti(d.mbti),
    };
  } catch {
    return { birthday: '', shichen: null, time: '', ziPeriod: null, place: '', tz: '', gender: '', mbti: '' };
  }
}
function saveFortuneCfg(d) {
  try {
    fs.writeFileSync(fortuneCfgFile, JSON.stringify({ ...d, v: FORTUNE_CFG_VERSION }));
  } catch {}
}
function signOfBirthday(birthday) {
  const b = birthday ? fortune.parseBirthday(birthday) : null;
  if (!b) return null;
  const s = fortune.zodiacOf(b.m, b.d);
  return s ? { key: s.key, name: s.name, element: s.element, symbol: fortune.SYMBOLS[s.key] } : null;
}
// 完整资料：农历、生肖、星座、四柱
function fortuneProfile() {
  const cfg = loadFortuneCfg();
  return cfg.birthday ? fortune.profileOf(cfg) : null;
}
// 今天的运势：存了生日就带上个人资料，选了 MBTI 也带上（两个都能单独用）
function fortuneToday() {
  const cfg = loadFortuneCfg();
  return fortune.fortuneOf(undefined, cfg.birthday || cfg.mbti ? cfg : undefined);
}
// 每日运势解读（六个板块）
function fortuneReading(generic) {
  const cfg = loadFortuneCfg();
  return fortune.readingOf(undefined, !generic && (cfg.birthday || cfg.mbti) ? cfg : undefined);
}
/* 本地时间的 YYYY-MM-DD。
   不能用 toISOString()——那是格林尼治时间，咱们晚上八点以后会算成第二天。 */
function ymd(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
// 这一天所在那一周的周一（把周一当一周的头一天）
function mondayOf(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));   // 周日=0 要当成第 7 天
  return x;
}
function addDays(d, n) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() + n);
  return x;
}
// 今天是周几（0 = 周一）
function todayIndex() {
  return (new Date().getDay() + 6) % 7;
}

/* ---------- 定时提醒 ----------
   存一条条「几点几分提醒我干什么」，到点让宠物喊一声。
   只认「时:分」，每天到点都会响，不做一次性的复杂逻辑。 */
const remindFile = path.join(app.getPath('userData'), 'pet-reminders.json');
let remindTimer = null;

function loadReminders() {
  try {
    const arr = JSON.parse(fs.readFileSync(remindFile, 'utf8'));
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}
function saveReminders(list) {
  try { fs.writeFileSync(remindFile, JSON.stringify(list)); } catch {}
}
function broadcastReminders() {
  if (remindWin && !remindWin.isDestroyed()) remindWin.webContents.send('remind:refresh');
}

// 到点了就让宠物喊一声
function fireReminder(r) {
  if (win && !win.isDestroyed()) {
    win.webContents.send('pet:remindText', r.text);
    win.webContents.send('pet:action', 'remind');
  }
}

/* 每分钟看一次表，对上了就响。
   记下「今天已经响过哪几条」，免得同一分钟里反复响。 */
let firedToday = {};   // { '2026-09-24': { 'r1': true } }

function tickReminders() {
  const now = new Date();
  const hhmm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  const today = now.toDateString();

  if (firedToday.day !== today) { firedToday = { day: today }; }

  for (const r of loadReminders()) {
    if (r.on === false) continue;      // 关掉的别响
    if (r.time !== hhmm) continue;
    if (firedToday[r.id]) continue;
    firedToday[r.id] = true;
    fireReminder(r);
  }
}

function startRemindWatch() {
  if (remindTimer) return;
  remindTimer = setInterval(tickReminders, 20000);   // 20 秒看一眼，够准了
}

/* ---------- 到点报食谱 ----------
   默认中午 12:00 报午餐，下午 17:00 报晚餐，时间可以在食谱窗口里改。
   早餐固定 7:50，只用来显示「开饭时间」，不参与到点播报。
   到点不在气泡里念一句就完事，而是在宠物头顶摊一张食谱卡片，
   停五分钟，点「知道啦」就收；五分钟没点也会自己收，不会赖着不走。
   卡片走的是「状态播报」那套，所以右键菜单里也能看到还剩几条没看。
   右键菜单和食谱窗口里都能单独关掉其中一顿。 */
const BREAKFAST_TIME = '07:50';
const MENU_ANNOUNCE = [
  { key: 'lunch', meal: 'l', name: '午餐', time: '12:00' },
  { key: 'dinner', meal: 'd', name: '晚餐', time: '17:00' },
];

/* 旧版本的默认时间是 11:30 / 16:30。
   升级后如果设置里还是这两个值，说明没自己改过，就跟着换成新的；
   自己改过的时间一律保持原样。只跑一次，靠 menuAnnounceV 记着。 */
const MENU_ANNOUNCE_OLD = { lunch: '11:30', dinner: '16:30' };
(function migrateMenuAnnounceTimes() {
  const st = loadState();
  if (st.menuAnnounceV === 2) return;
  const v = st.menuAnnounce;
  const patch = { menuAnnounceV: 2 };
  if (v && typeof v === 'object') {
    const next = { ...v };
    let changed = false;
    for (const a of MENU_ANNOUNCE) {
      const raw = v[a.key];
      if (raw && typeof raw === 'object' && raw.time === MENU_ANNOUNCE_OLD[a.key]) {
        next[a.key] = { ...raw, time: a.time };
        changed = true;
      }
    }
    if (changed) patch.menuAnnounce = next;
  }
  saveState(patch);
})();

let menuAnnounceTimer = null;
let menuFiredToday = {};    // { day: '...', lunch: true, dinner: true }

/* 读设置。老版本存的是 { lunch: true, dinner: false } 这种布尔值，
   这里顺手兼容一下，别让升级后设置丢了。 */
function menuAnnounceCfg() {
  const v = loadState().menuAnnounce;
  const out = {};
  for (const a of MENU_ANNOUNCE) {
    const raw = v && typeof v === 'object' ? v[a.key] : undefined;
    if (raw && typeof raw === 'object') {
      out[a.key] = {
        on: raw.on !== false,
        time: /^([01]\d|2[0-3]):[0-5]\d$/.test(String(raw.time || '')) ? raw.time : a.time,
      };
    } else {
      out[a.key] = { on: raw !== false, time: a.time };
    }
  }
  return out;
}

/* 改某一顿的开关或时间。时间必须是 HH:MM，别的一律不认。 */
function setMenuAnnounce(key, patch) {
  const cur = menuAnnounceCfg();
  if (!cur[key]) return cur;
  if (patch && typeof patch.on === 'boolean') cur[key].on = patch.on;
  if (patch && /^([01]\d|2[0-3]):[0-5]\d$/.test(String(patch.time || ''))) {
    // 时间改了，今天就算已经报过也重新算 —— 不然改成 12:00 就永远等不到了
    if (cur[key].time !== patch.time) delete menuFiredToday[key];
    cur[key].time = patch.time;
  }
  saveState({ menuAnnounce: cur });
  return cur;
}

/* 到点了：把这一顿的食谱摊到宠物头顶。
   内容在这儿拼好，宠物窗口只管画，不用再回头问一遍食谱。
   走的是「状态播报」那条路，所以五分钟、倒计时、「知道啦」都是现成的。 */
function fireMenuAnnounce(a) {
  const meals = todayMeals();
  const m = meals.find((x) => x.key === a.meal) || { key: a.meal, name: a.name, text: '', time: a.time };
  const w = menuWeek();
  const day = w.days.find((d) => d.isToday);

  // 宠物被收起来了也弹出来：这是「到点提醒」，看不见就白报了。
  // showInactive 只显示、不抢焦点，不会打断你正在打的字。
  if (win && !win.isDestroyed() && !win.isVisible()) win.showInactive();

  pushAlert({
    name: a.name,
    project: '',
    text: '',
    meal: {
      key: m.key,
      name: a.name,
      day: day ? day.label : '今天',
      time: m.time,
      text: m.text || '',
    },
  }, 'meal');
}

function tickMenuAnnounce() {
  const now = new Date();
  const hhmm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  const today = now.toDateString();

  if (menuFiredToday.day !== today) menuFiredToday = { day: today };

  const cfg = menuAnnounceCfg();
  for (const a of MENU_ANNOUNCE) {
    const c = cfg[a.key];
    if (!c.on) continue;                // 关掉的这顿不报
    if (c.time !== hhmm) continue;
    if (menuFiredToday[a.key]) continue;
    menuFiredToday[a.key] = true;
    fireMenuAnnounce(a);
  }
}

function startMenuAnnounceWatch() {
  if (menuAnnounceTimer) return;
  menuAnnounceTimer = setInterval(tickMenuAnnounce, 20000);
}

/* ---------- 剪贴板历史 ----------
   文字和图片都收，最多留 50 条，存在 userData 里。
   图片存成 PNG 文件，历史里只记文件名，免得 JSON 撑爆。 */
const clipFile = path.join(app.getPath('userData'), 'pet-clips.json');
const clipDir = path.join(app.getPath('userData'), 'pet-clips');
const CLIP_MAX = 50;

function ensureClipDir() {
  try { fs.mkdirSync(clipDir, { recursive: true }); } catch {}
}

function loadClips() {
  try {
    const arr = JSON.parse(fs.readFileSync(clipFile, 'utf8'));
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}
function saveClips(list) {
  try { fs.writeFileSync(clipFile, JSON.stringify(list)); } catch {}
}

// 图片落盘，返回文件名
function saveClipImage(img) {
  ensureClipDir();
  const name = 'img-' + Date.now() + '-' + Math.floor(Math.random() * 1000) + '.png';
  try { fs.writeFileSync(path.join(clipDir, name), img.toPNG()); } catch { return null; }
  return name;
}

function clipImagePath(name) { return path.join(clipDir, name); }

// 删历史时顺手把图片文件也清掉
function removeClipFiles(items) {
  for (const it of items) {
    if (it.type === 'image' && it.file) {
      try { fs.unlinkSync(clipImagePath(it.file)); } catch {}
    }
  }
}

// 存一条新记录（重复的挪到最前面，不重复存）
function pushClip(item) {
  let list = loadClips();

  if (item.type === 'text') {
    list = list.filter((x) => !(x.type === 'text' && x.text === item.text));
  } else if (item.type === 'image') {
    // 同一张图（按尺寸+大小粗判）不重复存
    const dup = list.find((x) => x.type === 'image' && x.w === item.w && x.h === item.h && x.bytes === item.bytes);
    if (dup) {
      try { fs.unlinkSync(clipImagePath(item.file)); } catch {}
      item.file = dup.file;
      list = list.filter((x) => x.id !== dup.id);
    }
  }

  list.unshift(item);

  // 超出上限的老记录，连图片一起删掉
  if (list.length > CLIP_MAX) {
    removeClipFiles(list.slice(CLIP_MAX));
    list = list.slice(0, CLIP_MAX);
  }

  saveClips(list);
  broadcastClips();
  return list;
}

function broadcastClips() {
  if (clipWin && !clipWin.isDestroyed()) clipWin.webContents.send('clip:refresh');
}

// 切换尺寸：保持「脚底中心」不动，看起来像原地缩放
function applySize(key, { persist = true } = {}) {
  if (!win || win.isDestroyed()) return;
  const s = sizeOf(key);
  const [ox, oy] = win.getPosition();
  const oldW = petSize.w, oldH = petSize.h;

  petSize = { w: s.w, h: s.h };
  sizeKey = s.key;
  // 改尺寸会把窗口恢复成用户选的那档，等于把「临时撑高」也一并收掉了。
  // 状态得跟着归零，否则之后关小窗口时会按旧记录再往下挪一截，宠物会莫名跳一下。
  zoneOpen = false;
  zoneMoved = 0;

  const cx = ox + oldW / 2;              // 原来的水平中心
  const bottom = oy + oldH;              // 原来的脚底
  let nx = Math.round(cx - s.w / 2);
  let ny = Math.round(bottom - s.h);

  // 别缩到屏幕外
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  nx = Math.max(workArea.x, Math.min(workArea.x + workArea.width - s.w, nx));
  ny = Math.max(workArea.y, Math.min(workArea.y + workArea.height - s.h, ny));

  win.setBounds({ x: nx, y: ny, width: s.w, height: s.h });
  if (persist) saveState({ x: nx, y: ny, size: s.key });
}

function createWindow() {
  const st = loadState();
  const { workArea } = screen.getPrimaryDisplay();

  const s = sizeOf(st.size);
  sizeKey = s.key;
  petSize = { w: s.w, h: s.h };
  const x = typeof st.x === 'number' ? st.x : workArea.x + workArea.width - petSize.w - 40;
  const y = typeof st.y === 'number' ? st.y : workArea.y + workArea.height - petSize.h - 20;

  win = new BrowserWindow({
    width: petSize.w,
    height: petSize.h,
    x, y,
    transparent: true,
    frame: false,
    resizable: false,
    hasShadow: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    fullscreenable: false,
    maximizable: false,
    minimizable: false,
    title: 'Pak Buddy',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // 关掉后台限速：否则窗口被判定为「后台」时，动画帧会被压到每秒几次，
      // 换脚节奏就乱了，动作看着一卡一卡
      backgroundThrottling: false,
    },
  });

  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // 位置变化时记录（走路等连续移动期间跳过，避免频繁写磁盘）
  let moveSaveTimer = null;
  win.on('moved', () => {
    if (!win || win.isDestroyed() || Date.now() < silentMoveUntil) return;
    clearTimeout(moveSaveTimer);
    moveSaveTimer = setTimeout(() => {
      if (!win || win.isDestroyed()) return;
      const [wx, wy] = win.getPosition();
      saveState({ x: wx, y: wy, size: sizeKey });
    }, 400);
  });

  /* ---------- 尺寸守卫 ----------
     坑：屏幕缩放不是 100% 时（笔记本常见的 125% / 150%），
     拖动窗口的过程中 Windows 会把窗口尺寸当成物理像素来算，
     每挪一下窗口就胖一点点，拖久了能涨到原来的两三倍。
     实测 100% 缩放没事，150% 缩放拖一次就从 263x292 涨到 308x320。

     两道保险：
     1. will-resize 里直接拦下来 —— 窗口本来就不该被改大小，
        在动手之前拦住，比事后掰回来更干净，也不会闪。
     2. 万一还有漏网的（比如系统绕过了事件），resize 之后再摆回去。 */
  let fixingSize = false;

  win.on('will-resize', (e) => {
    e.preventDefault();
    // 拦下来之后系统可能已经改了一半，下一帧再确认一次
    setImmediate(keepSize);
  });

  function keepSize() {
    if (fixingSize || !win || win.isDestroyed()) return;
    const b = win.getBounds();
    if (b.width === petSize.w && b.height === petSize.h) return;
    fixingSize = true;
    try {
      win.setBounds({ x: b.x, y: b.y, width: petSize.w, height: petSize.h });
    } catch {}
    fixingSize = false;
  }
  win.on('resize', keepSize);

  win.on('closed', () => { win = null; });
}

/* ---------- 待办清单窗口 ----------
   一个普通的小窗口，贴着宠物弹出来，可以增删勾选。 */
function openTodoWindow() {
  if (todoWin && !todoWin.isDestroyed()) {
    todoWin.show();
    todoWin.focus();
    return;
  }

  const W = 320, H = 500;
  // 弹在宠物旁边，别盖住它
  let x = 100, y = 100;
  if (win && !win.isDestroyed()) {
    const [px, py] = win.getPosition();
    const { workArea } = screen.getDisplayNearestPoint({ x: px, y: py });
    x = Math.round(px - W - 12);
    if (x < workArea.x) x = Math.round(px + petSize.w + 12);
    x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - W, x));
    y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - H, py));
  }

  todoWin = new BrowserWindow({
    width: W,
    height: H,
    x, y,
    frame: false,
    resizable: true,
    minWidth: 260,
    minHeight: 360,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: '待办清单',
    backgroundColor: '#faf5f1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  todoWin.setAlwaysOnTop(true, 'screen-saver');
  todoWin.loadFile(path.join(__dirname, 'renderer', 'todo.html'));
  todoWin.on('closed', () => { todoWin = null; });
}

/* ---------- 会议纪要窗口 ----------
   拖一段录音进来，本机转成文字。识别放在 worker 线程里跑，
   30 分钟的会要跑 20 多秒，放主进程会把这 20 秒的桌宠冻住。 */
function openAsrWindow() {
  if (asrWin && !asrWin.isDestroyed()) {
    asrWin.show();
    asrWin.focus();
    return;
  }

  const W = 460, H = 620;
  let x = 100, y = 100;
  if (win && !win.isDestroyed()) {
    const [px, py] = win.getPosition();
    const { workArea } = screen.getDisplayNearestPoint({ x: px, y: py });
    x = Math.round(px - W - 12);
    if (x < workArea.x) x = Math.round(px + petSize.w + 12);
    x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - W, x));
    y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - H, py));
  }

  asrWin = new BrowserWindow({
    width: W,
    height: H,
    x, y,
    frame: false,
    resizable: true,
    minWidth: 380,
    minHeight: 460,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: '会议纪要',
    backgroundColor: '#faf5f1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  asrWin.setAlwaysOnTop(true, 'screen-saver');
  asrWin.loadFile(path.join(__dirname, 'renderer', 'asr.html'));
  asrWin.on('closed', () => {
    asrWin = null;
    // 窗口关了就把转写线程收掉，别让它一个人在后台占着 CPU 和内存
    stopAsrWorker();
    // 手机上传的小站也一起关，别留个 https 端口在后台
    stopPhoneServer();
  });
}

/* ---------- 转写线程 ----------
   线程是懒启动的：第一次要转的时候才建，建的时候顺便把引擎和模型
   也加载了。建好就留着，同一场会里连转几段不用重复加载。 */
let asrWorker = null;

function startAsrWorker() {
  if (asrWorker) return asrWorker;

  const w = new Worker(path.join(__dirname, 'asr-worker.js'), {
    workerData: { userData: app.getPath('userData') },
  });

  const sendToWin = (channel, ...args) => {
    if (asrWin && !asrWin.isDestroyed()) asrWin.webContents.send(channel, ...args);
  };

  w.on('message', (msg) => {
    if (!msg) return;
    // 注意 done 和 error 不往界面推：那两条是用来了结 asrTranscribe 那个
    // Promise 的，结果直接从 invoke 的返回值回去。两边都送会到两遍。
    if (msg.type === 'progress') sendToWin('asr:progress', msg.payload);
    else if (msg.type === 'piece') sendToWin('asr:piece', msg.piece, msg.info);
    else if (msg.type === 'speakers') sendToWin('asr:speakers', msg.pieces);
  });

  /* 线程出事时：正等着结果的话，让那次转写失败（界面会弹错误）；
     没有在转的话，就没人接这个错，直接告诉窗口一声。 */
  const die = (msg) => {
    if (asrPending) failPending(msg);
    else sendToWin('asr:error', msg);
    asrWorker = null;
  };

  w.on('error', (e) => {
    console.error('[asr] 转写线程出错：', e);
    die('转写线程出错了：' + (e && e.message || e));
  });

  w.on('exit', (code) => {
    // 正常退出（terminate 之后）code 是 1，但那时 asrWorker 已经被清掉了，
    // 这个监听器也就不再关心了
    if (code !== 0 && asrWorker === w) die('转写线程意外退出（代码 ' + code + '）');
    else if (asrWorker === w) asrWorker = null;
  });

  // unref：桌宠退出时别被这个线程拖着不走
  w.unref();

  asrWorker = w;
  return w;
}

/* 正在等结果的那一次，给它一个「失败」的结局。
   线程死了、或者窗口关了，消息就再也不会来了 —— 不主动了结的话，
   这个 Promise 会一直挂着，界面停在「正在转写」上永远不动，
   下一段录音也会被当成「上一段还没转完」拒掉。 */
function failPending(message) {
  if (!asrPending) return;
  const p = asrPending;
  asrPending = null;
  try { fs.unlinkSync(p.tmp); } catch {}
  if (p.reject) p.reject(new Error(message));
}

function stopAsrWorker() {
  failPending('窗口关了，这次转写中断了');
  if (!asrWorker) return;
  try { asrWorker.terminate(); } catch {}
  asrWorker = null;
}

/* 等线程把这一段的最后一条消息送回来。
   线程收到 transcribe 后，要么回 done 要么回 error，正好可以当结束信号。 */
let asrPending = null;

function asrTranscribe(fileBuf) {
  return new Promise((resolve, reject) => {
    if (asrPending) {
      reject(new Error('正在转上一段，等它转完'));
      return;
    }

    const w = startAsrWorker();
    const tmp = path.join(os.tmpdir(), 'pak-asr-' + Date.now() + '-' + process.pid + '.wav');

    try {
      fs.writeFileSync(tmp, Buffer.from(fileBuf));
    } catch (e) {
      reject(new Error('录音存不下来：' + e.message));
      return;
    }

    const finish = (fn, arg) => {
      if (!asrPending) return;
      asrPending = null;
      w.removeListener('message', onMsg);
      try { fs.unlinkSync(tmp); } catch {}
      fn(arg);
    };

    const onMsg = (msg) => {
      if (!msg) return;
      if (msg.type === 'done') finish(resolve, msg.result);
      else if (msg.type === 'error') finish(reject, new Error(msg.message));
    };

    w.on('message', onMsg);
    asrPending = { tmp, reject };
    w.postMessage({ type: 'transcribe', filePath: tmp });
  });
}

/* ---------- 剪贴板窗口 ---------- */
function openClipWindow() {
  if (clipWin && !clipWin.isDestroyed()) {
    clipWin.show();
    clipWin.focus();
    return;
  }

  const W = 350, H = 470;
  let x = 100, y = 100;
  if (win && !win.isDestroyed()) {
    const [px, py] = win.getPosition();
    const { workArea } = screen.getDisplayNearestPoint({ x: px, y: py });
    x = Math.round(px - W - 12);
    if (x < workArea.x) x = Math.round(px + petSize.w + 12);
    x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - W, x));
    y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - H, py));
  }

  clipWin = new BrowserWindow({
    width: W,
    height: H,
    x, y,
    frame: false,
    resizable: true,
    minWidth: 280,
    minHeight: 340,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: '剪贴板',
    backgroundColor: '#faf5f1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  clipWin.setAlwaysOnTop(true, 'screen-saver');
  clipWin.loadFile(path.join(__dirname, 'renderer', 'clip.html'));
  clipWin.on('closed', () => { clipWin = null; });
}

/* ---------- 定时提醒窗口 ---------- */
function openRemindWindow() {
  if (remindWin && !remindWin.isDestroyed()) {
    remindWin.show();
    remindWin.focus();
    return;
  }

  const W = 320, H = 460;
  let x = 100, y = 100;
  if (win && !win.isDestroyed()) {
    const [px, py] = win.getPosition();
    const { workArea } = screen.getDisplayNearestPoint({ x: px, y: py });
    x = Math.round(px - W - 12);
    if (x < workArea.x) x = Math.round(px + petSize.w + 12);
    x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - W, x));
    y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - H, py));
  }

  remindWin = new BrowserWindow({
    width: W,
    height: H,
    x, y,
    frame: false,
    resizable: true,
    minWidth: 260,
    minHeight: 340,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: '定时提醒',
    backgroundColor: '#faf5f1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  remindWin.setAlwaysOnTop(true, 'screen-saver');
  remindWin.loadFile(path.join(__dirname, 'renderer', 'remind.html'));
  remindWin.on('closed', () => { remindWin = null; });
}

/* ---------- 每周食谱窗口 ----------
   一周一张表，横着是周一到周日，竖着是早/中/晚。
   窗口比别的大一些，不然七个格子挤不下。 */
function openMenuWindow() {
  if (menuWin && !menuWin.isDestroyed()) {
    menuWin.show();
    menuWin.focus();
    return;
  }

  // 一顿饭常常五六个菜，一个菜一行，格子会比以前高、也比以前宽才看得清。
  // 高度按「三顿饭 × 五个菜」留够，省得一打开就得滚动。
  const W = 900, H = 690;
  let x = 100, y = 100;
  if (win && !win.isDestroyed()) {
    const [px, py] = win.getPosition();
    const { workArea } = screen.getDisplayNearestPoint({ x: px, y: py });
    x = Math.round(px - W - 12);
    if (x < workArea.x) x = Math.round(px + petSize.w + 12);
    x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - W, x));
    y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - H, py));
  }

  menuWin = new BrowserWindow({
    width: W,
    height: H,
    x, y,
    frame: false,
    resizable: true,
    minWidth: 560,
    // 上面有翻周区和工具区、下面有提示栏，太矮的话表格只剩一条缝
    minHeight: 520,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: '每周食谱',
    backgroundColor: '#faf5f1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  menuWin.setAlwaysOnTop(true, 'screen-saver');
  menuWin.loadFile(path.join(__dirname, 'renderer', 'menu.html'));
  menuWin.on('closed', () => {
    menuWin = null;
    // 截图遮罩要是还开着，跟着一起收掉
    if (snipWin && !snipWin.isDestroyed()) closeSnip(null);
  });
}

/* ---------- 小游戏窗口 ----------
   记忆翻牌和打地鼠要一块正经的地方摆牌面 / 摆洞，
   宠物头顶的气泡太小了，所以单独开一个窗口。
   猜拳和猜数字不用开窗，直接在气泡里玩（见 renderer/pet.js）。 */
function openGameWindow(game) {
  if (gameWin && !gameWin.isDestroyed()) {
    gameWin.show();
    gameWin.focus();
    // 已经开着就换个游戏，不用关掉重开
    gameWin.webContents.send('game:start', game);
    return;
  }

  const W = 380, H = 470;
  let x = 100, y = 100;
  if (win && !win.isDestroyed()) {
    const [px, py] = win.getPosition();
    const { workArea } = screen.getDisplayNearestPoint({ x: px, y: py });
    x = Math.round(px - W - 12);
    if (x < workArea.x) x = Math.round(px + petSize.w + 12);
    x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - W, x));
    y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - H, py));
  }

  gameWin = new BrowserWindow({
    width: W,
    height: H,
    x, y,
    frame: false,
    resizable: true,
    minWidth: 300,
    minHeight: 380,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: '小游戏',
    backgroundColor: '#faf5f1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // 打地鼠靠定时器走秒、冒头，窗口不在前台时不能被系统限速，
      // 否则秒数不跳、地鼠也不出来（宠物窗口也开了这个）
      backgroundThrottling: false,
    },
  });

  gameWin.setAlwaysOnTop(true, 'screen-saver');
  gameWin.loadFile(path.join(__dirname, 'renderer', 'game.html'));
  // 页面加载完再把要玩哪个游戏告诉它，不然消息发早了收不到
  gameWin.webContents.once('did-finish-load', () => {
    if (gameWin && !gameWin.isDestroyed()) gameWin.webContents.send('game:start', game);
  });
  gameWin.on('closed', () => { gameWin = null; });
}

/* ---------- Pak 聊天室窗口 ----------
   聊天记录要能滚动、要能打字，气泡里塞不下，所以单独开一个窗口。
   窗口可以「收起来」：hide 掉而不是关掉，房间照常连着、消息照常收，
   桌宠头上挂个小气泡告诉你几间房、几条没看。点一下就能再打开。 */
function openRoomWindow() {
  if (roomWin && !roomWin.isDestroyed()) {
    roomWin.show();
    roomWin.focus();
    // 人已经把窗口叫出来了，正在看的那间就算看过了，桌宠头上别还挂着数字
    const s = activeSession();
    if (s) s.unread = 0;
    roomWin.webContents.send('room:shown', roomState());
    pushRoomBadge();
    return;
  }

  const W = 420, H = 560;
  let x = 100, y = 100;
  if (win && !win.isDestroyed()) {
    const [px, py] = win.getPosition();
    const { workArea } = screen.getDisplayNearestPoint({ x: px, y: py });
    x = Math.round(px - W - 12);
    if (x < workArea.x) x = Math.round(px + petSize.w + 12);
    x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - W, x));
    y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - H, py));
  }

  roomWin = new BrowserWindow({
    width: W,
    height: H,
    x, y,
    frame: false,
    resizable: true,
    minWidth: 340,
    minHeight: 420,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'Pak 聊天室',
    backgroundColor: '#faf5f1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  roomWin.setAlwaysOnTop(true, 'screen-saver');
  // 人把窗口叫出来了，正在看的那间就算看过了，桌宠头上别还挂着数字
  {
    const s = activeSession();
    if (s) s.unread = 0;
  }
  roomWin.loadFile(path.join(__dirname, 'renderer', 'room.html'));
  // 窗口藏起来 / 又显示出来时，让桌宠那边知道要不要挂未读气泡
  roomWin.on('show', () => pushRoomBadge());
  roomWin.on('hide', () => pushRoomBadge());
  // 新建窗口的那一刻不会有 show 事件（构造出来就已经显示了），
  // 得自己推一次，否则桌宠肩上的气泡会卡在上一次的旧状态。
  roomWin.webContents.once('did-finish-load', () => pushRoomBadge());
  // 关掉窗口就散场：房主关了窗口，别人也就连不上了，
  // 所以顺手把房间和连接都收掉，别让端口一直占着。
  // 注意「收起来」走的是 hide()，不会触发这里 —— 收起时房间还连着。
  roomWin.on('closed', () => {
    roomWin = null;
    // 大图窗口是从聊天室点开的，聊天室关了它也没意义，一起收掉，
    // 免得屏幕上留着一个没主的黑框
    if (imgViewWin && !imgViewWin.isDestroyed()) imgViewWin.close();
    roomStopHost();
    // 同时进着的每一间都退掉
    for (const s of [...rooms.values()]) {
      if (s.client) { try { s.client.leave(); } catch {} }
      s.client = null;
    }
    rooms.clear();
    activeKey = '';
    roomUpdate = null;
    pushUpdate();
    pushFriends();
    pushRoomBadge();
  });
}

/* 把聊天室收起来（不关）。房间照常连着，消息照收，
   桌宠头上挂个未读数，点一下就能再打开。 */
function hideRoomWindow() {
  if (!roomWin || roomWin.isDestroyed()) return { ok: true, hidden: true };
  // 收起之前把正在看的那间标成已读 —— 人已经看过了
  const s = activeSession();
  if (s) s.unread = 0;
  roomWin.hide();
  pushRoomBadge();
  // 让宠物冒个泡，告诉人「收哪儿去了」，不然窗口凭空消失会让人以为关掉了
  const n = roomUnreadTotal();
  const many = rooms.size;
  sayBubble(many > 1
    ? `聊天室收起来啦（${many} 间${n ? `，${n} 条没看` : ''}）。点我头上那个小气泡就能再打开`
    : '聊天室收起来啦。点我头上那个小气泡就能再打开');
  return { ok: true, hidden: true };
}

/* ---------- 看大图窗口 ----------
   聊天室只有四百来像素宽，图点开也就那么点大。单独开一个窗口，
   按屏幕大小显示，还能滚轮缩放、拖动看细节。
   窗口开多大：跟着图片的长宽比来，最大占屏幕 88%，最小给个够看的尺寸。 */
function openImgViewWindow(src) {
  const url = String(src || '');
  if (!url) return;

  // 已经开着就直接换图，不用关了再开
  if (imgViewWin && !imgViewWin.isDestroyed()) {
    imgViewWin.webContents.send('imgview:show', url);
    imgViewWin.show();
    imgViewWin.focus();
    return;
  }

  // 截图的地址里就带着尺寸；网络图先按屏幕比例给个默认大小，图加载后它会自己适应
  const { workArea } = screen.getPrimaryDisplay();
  const W = Math.round(workArea.width * 0.78);
  const H = Math.round(workArea.height * 0.78);

  imgViewWin = new BrowserWindow({
    width: W,
    height: H,
    // 摆在屏幕正中间，比贴着宠物好看
    x: Math.round(workArea.x + (workArea.width - W) / 2),
    y: Math.round(workArea.y + (workArea.height - H) / 2),
    frame: false,
    resizable: true,
    minWidth: 320,
    minHeight: 260,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: '看大图',
    backgroundColor: '#1a1620',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  imgViewWin.setAlwaysOnTop(true, 'screen-saver');
  imgViewWin.loadFile(path.join(__dirname, 'renderer', 'imgview.html'));
  imgViewWin.webContents.once('did-finish-load', () => {
    if (imgViewWin && !imgViewWin.isDestroyed()) imgViewWin.webContents.send('imgview:show', url);
  });
  imgViewWin.on('closed', () => { imgViewWin = null; });
}

/* ============================================================
   每日运势解读窗口
   ------------------------------------------------------------
   气泡里放不下六个板块，单独开一个窗口，像个小 App。
   窗口只是展示和填资料，算还是主进程算。
   ============================================================ */
/* ---------- 云养宠窗口 ----------
   形象、状态、按钮都在窗口里；数值怎么变由 vpet.js 算。 */
function openVpetWindow() {
  if (vpetWin && !vpetWin.isDestroyed()) {
    vpetWin.show();
    vpetWin.focus();
    vpetWin.webContents.send('vpet:changed', vpetSummaryNow());
    vpetWin.webContents.send('vpet:look', vpetLookNow());
    return;
  }

  const W = 390, H = 620;
  let x = 100, y = 100;
  if (win && !win.isDestroyed()) {
    const [px, py] = win.getPosition();
    const { workArea } = screen.getDisplayNearestPoint({ x: px, y: py });
    x = Math.round(px - W - 12);
    if (x < workArea.x) x = Math.round(px + petSize.w + 12);
    x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - W, x));
    y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - H, py));
  }

  vpetWin = new BrowserWindow({
    width: W, height: H, x, y,
    frame: false,
    resizable: true,
    minWidth: 330, minHeight: 520,
    maxWidth: 620, maxHeight: 900,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: '云养宠',
    backgroundColor: '#faf5f1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  vpetWin.setAlwaysOnTop(true, 'screen-saver');
  vpetWin.loadFile(path.join(__dirname, 'renderer', 'vpet.html'));
  vpetWin.on('closed', () => { vpetWin = null; });
}

function openFortuneWindow() {
  if (fortuneWin && !fortuneWin.isDestroyed()) {
    fortuneWin.show();
    fortuneWin.focus();
    return;
  }

  const W = 430, H = 660;
  let x = 100, y = 100;
  if (win && !win.isDestroyed()) {
    const [px, py] = win.getPosition();
    const { workArea } = screen.getDisplayNearestPoint({ x: px, y: py });
    x = Math.round(px - W - 12);
    if (x < workArea.x) x = Math.round(px + petSize.w + 12);
    x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - W, x));
    y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - H, py));
  }

  fortuneWin = new BrowserWindow({
    width: W, height: H, x, y,
    frame: false,
    resizable: true,
    minWidth: 360, minHeight: 480,
    maxWidth: 640, maxHeight: 980,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: '每日运势',
    backgroundColor: '#faf5f1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  fortuneWin.setAlwaysOnTop(true, 'screen-saver');
  fortuneWin.loadFile(path.join(__dirname, 'renderer', 'fortune.html'));
  fortuneWin.on('closed', () => { fortuneWin = null; });
}

/* 起一卦：梅花易数，按点下去那一刻起卦。
   这是个小游戏，不是预测 —— 卦意是白话读法，倾向只有「顺 / 平 / 缓」三档，
   不打分、不排等级，问题也不保存。 */
function openHexagramWindow() {
  if (hexagramWin && !hexagramWin.isDestroyed()) {
    hexagramWin.show();
    hexagramWin.focus();
    return;
  }

  /* 高度按「起卦后整屏不用滚」定的：顶栏 40 + 结果那一屏约 690
     （卦画、卦意、动爻说明、两个按钮）。屏幕矮的时候按工作区收，
     收不下的部分让窗口自己出滚动条，总比把按钮顶到屏幕外面强。 */
  const W = 380;
  let x = 100, y = 100;
  let workArea = screen.getPrimaryDisplay().workArea;
  if (win && !win.isDestroyed()) {
    const [px, py] = win.getPosition();
    workArea = screen.getDisplayNearestPoint({ x: px, y: py }).workArea;
    x = Math.round(px - W - 12);
    if (x < workArea.x) x = Math.round(px + petSize.w + 12);
    x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - W, x));
  }
  const H = Math.max(440, Math.min(760, workArea.height - 40));
  y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - H, y));

  hexagramWin = new BrowserWindow({
    width: W, height: H, x, y,
    frame: false,
    resizable: true,
    minWidth: 320, minHeight: 440,
    maxWidth: 560, maxHeight: 860,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: '起一卦',
    backgroundColor: '#faf5f1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  hexagramWin.setAlwaysOnTop(true, 'screen-saver');
  hexagramWin.loadFile(path.join(__dirname, 'renderer', 'hexagram.html'));
  hexagramWin.on('closed', () => { hexagramWin = null; });
}

/* ============================================================
   「这次更新了什么」
   ------------------------------------------------------------
   程序里原来没有任何地方显示自己的版本号 —— app.getVersion() 只被拿去
   跟局域网里的新版本比一下，界面上一次都没露过脸。装完之后想知道
   「我这版是啥、改了什么」只能去翻安装包文件名。
   这里补上：菜单里一格，点开一个窗口，把当前版本和改动列出来。

   文字写死在下面的 CHANGELOG 里，不从文件读。发版本来就要改
   package.json 的版本号，两处挨着改不容易漏；读 JSON 还得管打包白名单。
   ============================================================ */

/* 每个版本改了什么。新的写最上面，跟 current 对上就是「当前版本」。
   写的时候只写用户看得见的变化，别写内部实现。

   只列当前这一版。以前攒着好几版一起列，翻起来像在看族谱；
   现在只看「这次装上来多了什么」，想看更早的版本去翻安装包说明。
   每条可以带一个 icon（图标库里的名字），窗口里按图标画成小卡片。 */
const CHANGELOG = [
  {
    /* 2.2.3 只是重新打包（会议纪要的整理提示词加厚了），
       没有用户能看见的新功能，所以条目原样留着。
       版本号必须跟着 package.json 走：这里写 2.2.2 而程序是 2.2.3 的话，
       更新日志窗口顶上写 v2.2.3、下面分节标题写 2.2.2，看着像装错了。 */
    version: '2.2.3',
    items: [
      {
        icon: 'chat',
        text: '奇思妙想组：更新日志往下翻到底，多了块留言板。想加点什么、哪里别扭，都往上面写；谁都能写，自己写的能改能删，还能接着别人的话回复',
      },
      {
        icon: 'download',
        text: '局域网一键更新：房主把安装包往文件夹里一放，同一间房的小伙伴就会收到提示；点一下，从房主那台电脑下载，下完自动装好。不用发文件，也不用登网盘',
      },
      {
        icon: 'mic',
        text: '会议纪要：拖一段录音进来，本机把它转成文字，录音不出门。AI 顺手理出要点、决定和待办，能存成图片，待办勾一下就能进清单。手机扫个码也能录，录完自己飞回来',
      },
      {
        icon: 'paw',
        text: '云养宠：好友的宠物来串门，点一下冒出三颗小按钮——喂食、喝水、揍一顿。揍完头上鼓个包、身上蹭点泥，几秒后自己好。放心，只是演给你看，对方存档一个字都不动，只捎一句「你家那只在我这儿挨揍了」',
      },
      {
        icon: 'users',
        text: '多房间聊天室：最多同时连 6 间房，收起来也不断线。桌宠肩上挂个小气泡，写着几间房、几条没看，点一下重新打开。只算别人的消息，自己发的不算',
      },
      {
        icon: 'sparkle',
        text: '顺手修了几个小 bug，然后，开发者吃掉了一份绵绵冰！',
      },
    ],
  },
];

/* 这次更新看过没有。两个标记分工不一样：
     whatsNewSeen —— 更新说明窗口点开过（决定菜单右边还缀不缀「新」）
     whatsNewTold —— 开机那句气泡已经说过（决定还说不说）
   分开是因为「头顶冒过一句」不等于「人真的看了」。 */
function hasUnseenWhatsNew() {
  return String(loadState().whatsNewSeen || '') !== app.getVersion();
}

function whatsNewPayload() {
  const cur = app.getVersion();
  return {
    current: cur,
    entries: CHANGELOG.map((e) => ({
      version: e.version,
      items: e.items.map((it) => ({ icon: it.icon || '', text: String(it.text || '') })),
    })),
  };
}

/* 打开说明窗口。打开就算看过了 —— 菜单右边那个「新」消掉。 */
function openWhatsNewWindow() {
  saveState({ whatsNewSeen: app.getVersion() });

  if (whatsNewWin && !whatsNewWin.isDestroyed()) {
    whatsNewWin.webContents.send('whatsnew:data', whatsNewPayload());
    whatsNewWin.webContents.send('whatsnew:fb', feedbackPayload());
    whatsNewWin.show();
    whatsNewWin.focus();
    startFeedbackTimer();
    feedbackRefresh().catch(() => {});
    return;
  }

  // 高度按「这一版的五条改动刚好全露出来」定的：顶栏 56 + 版本卡 92 + 五张
  // 小卡片约 500 + 页脚 39。以后条数多了会自然出滚动条，不用再改这里。
  // 但屏幕矮的时候 700 会超出屏幕，页脚被切掉 —— 所以再压一层：
  // 最多只到这块屏幕的可用高度，装不下就把中间那块列表改成滚动。
  const W = 400, H0 = 700;
  let H = H0;
  let x = 100, y = 100;
  if (win && !win.isDestroyed()) {
    const [px, py] = win.getPosition();
    const { workArea } = screen.getDisplayNearestPoint({ x: px, y: py });
    H = Math.min(H0, workArea.height);
    x = Math.round(px - W - 12);
    if (x < workArea.x) x = Math.round(px + petSize.w + 12);
    x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - W, x));
    y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - H, py));
  } else {
    H = Math.min(H0, screen.getPrimaryDisplay().workArea.height);
  }

  whatsNewWin = new BrowserWindow({
    width: W, height: H, x, y,
    frame: false,
    resizable: true,
    minWidth: 320, minHeight: 380,
    maxWidth: 560, maxHeight: 900,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: '更新日志',
    backgroundColor: '#faf5f1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  whatsNewWin.setAlwaysOnTop(true, 'screen-saver');
  whatsNewWin.loadFile(path.join(__dirname, 'renderer', 'whatsnew.html'));
  whatsNewWin.webContents.once('did-finish-load', () => {
    if (!whatsNewWin || whatsNewWin.isDestroyed()) return;
    whatsNewWin.webContents.send('whatsnew:data', whatsNewPayload());
    whatsNewWin.webContents.send('whatsnew:fb', feedbackPayload());
  });
  // 窗口开着的时候才需要勤问；关掉就把定时器停了，别一直空转
  startFeedbackTimer();
  whatsNewWin.on('closed', () => {
    whatsNewWin = null;
    stopFeedbackTimer();
  });
}

/* ============================================================
   奇思妙想组（反馈留言板）
   ------------------------------------------------------------
   在「更新日志」窗口里，滚到最底下就是这一块，像评论区一样能写、
   能回、能改能删。数据存在「开服务」的那台电脑上
   （feedback.js 里的 FeedbackServer），别人都是客户端。

   为什么不做成网页那种「谁都能实时发」：那要一台公网服务器。
   现在走的是公司内网 —— 一台机器开着服务，同一个网里的人都能连，
   打开软件就能看到全部留言、就能写。不用进聊天室、不用账号。

   没连上的时候：显示上次拉到的内容（缓存），底下标一句「现在连不上」，
   写不了，但看得到。这样服务那台机器关机也不至于白屏。
   ============================================================ */
const feedbackFile = path.join(app.getPath('userData'), 'pet-feedback-data.json');
const feedbackCfgFile = path.join(app.getPath('userData'), 'pet-feedback.json');
const feedbackCacheFile = path.join(app.getPath('userData'), 'pet-feedback-cache.json');

let feedbackSrv = null;        // 自己正在当服务（没开就是 null）
let feedbackCli = null;        // 正在连的那块板
let feedbackTimer = null;      // 定时拉新的
let feedbackState = {
  ok: false,                  // 连上了没有
  hosting: false,             // 自己是不是服务端
  url: '',                    // 连的哪个地址
  ownerName: '',              // 服务那台机器的主人叫什么
  ownerFp: '',                // 服务端公钥指纹：跟自己一样就是「我是服务端」
  items: [],
  ver: 0,
  error: '',
  updatedAt: 0,               // 这批数据是什么时候拉到的
};

function loadFeedbackCfg() {
  try {
    const d = JSON.parse(fs.readFileSync(feedbackCfgFile, 'utf8'));
    return {
      url: typeof d.url === 'string' ? d.url : '',
      remembered: Array.isArray(d.remembered) ? d.remembered : [],
      // 默认自动连：装好打开就连固定的那块板（feedback.DEFAULT_BOARD）。
      // 不再「谁先装谁开板」—— 见 feedback.js 的 planBoot。
      // 点「关掉」会把这里存成 false，之后不再自动连。
      autoHost: d.autoHost === undefined ? true : !!d.autoHost,
      // 有人手动点过「在我这台电脑上开」：这台就留作服务端
      hostHere: !!d.hostHere,
      // 开板那台本人点过「关掉」：别下次开机又替他开回来
      noHost: !!d.noHost,
      port: Number(d.port) || feedback.DEFAULT_PORT,
      name: typeof d.name === 'string' ? d.name : '',
    };
  } catch {
    return {
      url: '', remembered: [], autoHost: true, hostHere: false, noHost: false,
      port: feedback.DEFAULT_PORT, name: '',
    };
  }
}

function saveFeedbackCfg(patch) {
  try {
    fs.writeFileSync(feedbackCfgFile, JSON.stringify({ ...loadFeedbackCfg(), ...patch }));
  } catch {}
}

function loadFeedbackCache() {
  try {
    const d = JSON.parse(fs.readFileSync(feedbackCacheFile, 'utf8'));
    if (d && Array.isArray(d.items)) return d;
  } catch {}
  return { items: [], ownerName: '', updatedAt: 0, url: '' };
}

function saveFeedbackCache() {
  try {
    fs.writeFileSync(feedbackCacheFile, JSON.stringify({
      items: feedbackState.items,
      ownerName: feedbackState.ownerName,
      updatedAt: feedbackState.updatedAt,
      url: feedbackState.url,
    }));
  } catch {}
}

/* 我在这块留言板上叫什么。跟聊天室一个规矩：用本机的名字，
   没设过就叫「我」—— 名字只是给人看的，认人靠的是签名。 */
function feedbackMyName() {
  const cfg = loadFeedbackCfg();
  return feedback.cleanName(cfg.name) || feedback.cleanName(myPetName()) || '我';
}

function feedbackPayload() {
  const myFp = myIdentity.fp;
  const port = (feedbackSrv && feedbackSrv.port) || feedback.DEFAULT_PORT;
  return {
    ...feedbackState,
    myFp,
    maxText: feedback.MAX_TEXT,
    // 自己开着服务时，把「告诉同事哪个地址」算好 —— 127.0.0.1 只有自己能连
    shareUrl: feedbackState.hosting ? 'http://' + lanAddress() + ':' + port : '',
    // 能改能删的判断放在这里一次算好，界面照着画按钮就行。
    // 回复也有「改 / 删」，规矩跟主楼一样（自己的能改，楼主的板能删）
    items: feedbackState.items.map((it) => ({
      ...it,
      mine: it.fp === myFp,
      canEdit: it.fp === myFp,
      canRemove: it.fp === myFp || feedbackState.ownerFp === myFp,
    })),
  };
}

function pushFeedback() {
  const payload = feedbackPayload();
  if (whatsNewWin && !whatsNewWin.isDestroyed()) {
    whatsNewWin.webContents.send('whatsnew:fb', payload);
  }
  return payload;
}

/* 拉一次。成功了就更新状态、写缓存；失败了保留旧内容，只把 error 记下来。 */
async function feedbackRefresh() {
  if (!feedbackCli) {
    // 还没连：看看有没有缓存，有就先拿出来给人看
    const cache = loadFeedbackCache();
    if (cache.items.length && !feedbackState.items.length) {
      feedbackState = {
        ...feedbackState,
        items: cache.items,
        ownerName: cache.ownerName,
        updatedAt: cache.updatedAt,
        url: cache.url,
      };
    }
    feedbackState.ok = false;
    if (!feedbackState.error) feedbackState.error = '还没连上这块板';
    return pushFeedback();
  }
  try {
    const d = await feedbackCli.list(feedbackState.ver);
    if (d.changed) {
      feedbackState.items = d.items || [];
      feedbackState.ownerName = d.ownerName || '';
      feedbackState.ownerFp = d.ownerFp || '';
      feedbackState.ver = d.ver || 0;
      feedbackState.updatedAt = Date.now();
      saveFeedbackCache();
    }
    feedbackState.ok = true;
    feedbackState.error = '';
  } catch (err) {
    feedbackState.ok = false;
    feedbackState.error = String((err && err.message) || err) || '连不上这块板';
  }
  return pushFeedback();
}

function startFeedbackTimer() {
  stopFeedbackTimer();
  // 只在更新日志窗口开着的时候问 —— 窗口没开没人看，问了也白问。
  // 开机自动连上以后也是这个规矩，不会在后台一直空转
  if (!whatsNewWin || whatsNewWin.isDestroyed()) return;
  // 6 秒问一次。留言板不是聊天，不需要更快 —— 问太勤反而费电
  feedbackTimer = setInterval(() => {
    if (!feedbackCli) return;
    feedbackRefresh().catch(() => {});
  }, 6000);
}

function stopFeedbackTimer() {
  if (feedbackTimer) { clearInterval(feedbackTimer); feedbackTimer = null; }
}

/* 连一个地址。连上就把地址记住，下次开机自己试。 */
async function feedbackConnect(url) {
  const clean = String(url || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(clean)) return { ok: false, error: '地址要带 http:// 开头' };
  try {
    const c = new feedback.FeedbackClient(clean);
    const hello = await c.hello();
    if (!hello || hello.tag !== feedback.TAG) {
      return { ok: false, error: '这个地址连不上这块板' };
    }
    feedbackCli = c;
    feedbackState = {
      ...feedbackState, ok: true, hosting: false, url: clean,
      ownerName: hello.name || '', error: '',
    };
    // 记住这个地址，下次开机自动连。
    // 连的是本机（自己刚开的板）就保留 hostHere；连别人的板说明这块板
    // 不在这台电脑上了，把 hostHere 清掉，下次开机老老实实连过去
    const cfg = loadFeedbackCfg();
    const remembered = [...new Set([clean, ...(cfg.remembered || [])])].slice(0, 10);
    saveFeedbackCfg({ url: clean, remembered, ...(feedback.isLocalUrl(clean) ? {} : { hostHere: false }) });
    feedbackState.ver = 0;      // 从头拉一遍完整列表
    await feedbackRefresh();
    startFeedbackTimer();
    return { ok: true, state: feedbackPayload() };
  } catch (err) {
    return { ok: false, error: '连不上：' + String((err && err.message) || err) };
  }
}

function feedbackDisconnect() {
  stopFeedbackTimer();
  feedbackCli = null;
  feedbackState = { ...feedbackState, ok: false, hosting: false, url: '', error: '还没连上这块板' };
  return pushFeedback();
}

/* 自己开服务。开完顺便把自己也连上 —— 本机地址，跟别人走同一套接口，
   免得服务端和客户端两套逻辑对不上。 */
async function feedbackStartHost(opts = {}) {
  if (feedbackSrv) return { ok: true, state: feedbackPayload(), reused: true };
  const cfg = loadFeedbackCfg();
  const port = Number(opts.port) || cfg.port || feedback.DEFAULT_PORT;
  const name = feedback.cleanName(opts.name) || cfg.name || myPetName();

  const srv = new feedback.FeedbackServer({
    port,
    file: feedbackFile,
    ownerPub: myIdentity.pub,
    ownerName: name,
    // 别人写了 / 改了 / 删了：立刻拉一遍推给自己，不用干等 6 秒那一轮
    onEvent: () => { feedbackRefresh().catch(() => {}); },
  });
  try {
    await srv.start();
  } catch (err) {
    const msg = String((err && err.message) || err);
    const hint = /EADDRINUSE/.test(msg)
      ? `端口 ${port} 被占用了，换一个试试`
      : '服务没开起来：' + msg;
    return { ok: false, error: hint };
  }
  feedbackSrv = srv;
  /* hostHere：手动在这台电脑上开了板。下次开机还是它开 ——
     不记这个的话，关掉再打开就跑去连固定的那块，这块板就没人管了。
     noHost 清掉：人主动又把板开起来了，之前「关掉」那个意思就不算数了。 */
  saveFeedbackCfg({ port, name, autoHost: true, hostHere: true, noHost: false });

  const r = await feedbackConnect('http://127.0.0.1:' + port);
  feedbackState.hosting = true;
  feedbackState.ownerFp = myIdentity.fp;
  pushFeedback();
  return r.ok ? { ok: true, state: feedbackPayload() } : r;
}

function feedbackStopHost() {
  if (feedbackSrv) { feedbackSrv.stop(); feedbackSrv = null; }
  /* 只关「在我这台电脑上开」这个动作，不动 autoHost ——
     否则连固定那块板的人一点「关掉」就再也不自动连了。
     老版本这里同时把 autoHost 存成 false；那种配置读出来是
     autoHost:false + url 为空，planBoot 里照旧什么都不做。

     noHost：开板那台本人点了关。这台要是正好是固定开板那台，
     下次开机别又替他开回来 —— 那是他的意思，得算数。 */
  saveFeedbackCfg({ url: '', hostHere: false, noHost: true });
  feedbackState = { ...feedbackState, hosting: false, ownerFp: '' };
  feedbackDisconnect();
  return { ok: true, state: feedbackPayload() };
}

/* 这个地址是不是本机（拿本机每块网卡的地址比）。
   feedback.js 里只能认 127.0.0.1 / localhost；固定那块板记的是
   内网地址（172.16.x.x），得在这儿跟网卡地址对一下。

   固定那块板还额外认机器名：那台换了 IP（DHCP 重新分配）的时候，
   地址对不上了，但机器名还是它。不认机器名的话，开板那台会以为
   自己不是，转头去连一个连不上的地址，别人也就连不上板了。 */
function feedbackIsOwnHost(url) {
  let host = '';
  try { host = new URL(String(url || '')).hostname; } catch { return false; }
  if (!host) return false;
  if (host === '127.0.0.1' || host.toLowerCase() === 'localhost') return true;
  let me = '';
  try { me = os.hostname(); } catch {}
  if (host === me) return true;
  // 问的是固定那块板、而本机机器名就是开板那台 → 换了 IP 也还是它
  if (String(url || '') === feedback.DEFAULT_BOARD && me
      && me.toLowerCase() === String(feedback.DEFAULT_BOARD_HOST || '').toLowerCase()) return true;
  return lanAddresses().includes(host);
}

/* 开机时自动接上。
   默认连固定的那块板（feedback.DEFAULT_BOARD），不用点任何按钮。
   谁在开、连不上怎么办，判断都在 feedback.planBoot 里：
   固定那块板开在本机（或有人手动在这台开过）就自己开，其余连过去。 */
async function feedbackBoot() {
  const cfg = loadFeedbackCfg();
  const plan = feedback.planBoot(cfg, { isOwnHost: feedbackIsOwnHost });

  if (plan === 'host') {
    const r = await feedbackStartHost({ port: cfg.port, name: cfg.name });
    if (r.ok) return;
    // 开不起来（端口被同机的另一份程序占着）：那边正好开着板就连过去
    const alt = (cfg.url && feedback.isLocalUrl(cfg.url) ? cfg.url : '')
      || feedback.DEFAULT_BOARD;
    if (alt && (await feedbackConnect(alt)).ok) return;
  } else if (plan === 'connect') {
    // 记着的地址优先（手动连过别人的板）；否则就是固定的那块
    const url = (cfg.url && !feedback.isLocalUrl(cfg.url) ? cfg.url : '') || feedback.DEFAULT_BOARD;
    if (await feedbackConnect(url).then((x) => x.ok)) return;
    /* 连不上固定的那块：不自己另开一块（那会变成第二块板）。
       退回老办法 —— 同网问一圈，问到了就连（比如开板那台换了 IP）。 */
    let found = [];
    try { found = await feedback.discoverFeedback(1500, []); } catch { found = []; }
    for (const f of found) {
      if (await feedbackConnect(f.url).then((x) => x.ok)) return;
    }
  }
  // 都没成：先把缓存拿出来，让人至少看得到上次的内容
  await feedbackRefresh();
}

/* 装完新版本第一次打开，让宠物在头顶说一句，不然没人会想起来去点菜单。
   只在新版本上冒一次（whatsNewTold），而且头一回装不冒 —— 刚装上的人
   还没见过旧版本，说「我升级了」很奇怪。 */
function checkWhatsNewToast() {
  const cur = app.getVersion();
  // 头一回装：开机时连状态文件都没有，哪来的「升级」。
  // 直接当已经看过、已经说过，静悄悄过去
  if (!hadStateAtLaunch) {
    saveState({ whatsNewSeen: cur, whatsNewTold: cur });
    return;
  }
  // 老用户（2.0.5 及更早）升级上来时没有 whatsNewTold 这个字段，
  // 但状态文件在，说明他以前用过 —— 该说就说
  const st = loadState();
  if (st.whatsNewTold === cur) return;
  saveState({ whatsNewTold: cur });
  sayBubble(`我升级到 ${cur} 啦，右键点我 →「更新日志」看看改了啥`, 7000);
}

/* ============================================================
   聊聊天窗口
   ------------------------------------------------------------
   原来是在宠物头顶的气泡里聊天，地方太小、看不了几轮。
   现在单独开一个窗口，外观跟每日运势一致。
   聊天记录只放在页面里，关掉窗口就清空。
   ============================================================ */
function openChatWindow() {
  if (chatWin && !chatWin.isDestroyed()) {
    chatWin.show();
    chatWin.focus();
    return;
  }

  const W = 420, H = 580;
  let x = 100, y = 100;
  if (win && !win.isDestroyed()) {
    const [px, py] = win.getPosition();
    const { workArea } = screen.getDisplayNearestPoint({ x: px, y: py });
    x = Math.round(px - W - 12);
    if (x < workArea.x) x = Math.round(px + petSize.w + 12);
    x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - W, x));
    y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - H, py));
  }

  chatWin = new BrowserWindow({
    width: W, height: H, x, y,
    frame: false,
    resizable: true,
    minWidth: 340, minHeight: 440,
    maxWidth: 620, maxHeight: 900,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: '聊聊天',
    backgroundColor: '#faf5f1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  chatWin.setAlwaysOnTop(true, 'screen-saver');
  chatWin.loadFile(path.join(__dirname, 'renderer', 'chat.html'));
  chatWin.on('closed', () => { chatWin = null; });
}

/* ============================================================
   Claude 任务状态
   ------------------------------------------------------------
   两路信息合在一起看：
   1. Claude 自己维护的窗口登记表（~/.claude/sessions/*.json）：
      哪个窗口还活着、在忙还是闲着；
   2. 钩子脚本写的事件（userData/claude-events.jsonl）：
      开始干活、干完、失败、要你点确认。
   两路都不联网，只读本地文件。读到新事件就弹卡片提醒。
   ============================================================ */
const claudeDir = path.join(os.homedir(), '.claude');
const claudeSessionsDir = path.join(claudeDir, 'sessions');
const claudeEventFile = path.join(app.getPath('userData'), 'claude-events.jsonl');

// 状态名：菜单和窗口里都显示这几个字
const CLAUDE_STATE = {
  running: { label: '执行中', mark: '●' },
  done: { label: '任务成功', mark: '✓' },
  fail: { label: '任务失败', mark: '✕' },
  need: { label: '需要确认', mark: '!' },
  paused: { label: '已暂停', mark: 'Ⅱ' },
  idle: { label: '空闲', mark: '·' },
  end: { label: '已结束', mark: '·' },
};

let claudeTimer = null;
let claudeSnap = { items: [], at: 0 };      // 最近一次扫出来的结果，右键菜单直接用
let claudeEvents = [];                       // 事件文件里最近的内容
let claudeEventSig = '';                     // 文件没变就不重读
let claudeSeen = new Set();                  // 已经提醒过的事件，避免重复弹
let claudeReady = false;                     // 启动后的第一轮只登记，不补弹旧消息
let codexLastState = new Map();              // Codex 会话 id → 上一秒的状态，用来抓「刚干完」

/* 状态播报：出错 / 干完 / 要确认时，在宠物头顶弹一张卡片，
   每条待五分钟，你点「知道了」才算看过。
   只有头顶这一处，不再另开小窗。 */
let alerts = [];                             // { id, item, kind, at }
let alertSeq = 0;
let alertTimer = null;
// 自测时可以把「五分钟」改短，跑起来快一点
const ALERT_TTL_MS = Number(process.env.PAK_ALERT_TTL_MS) || 5 * 60 * 1000;

// 进程还活着吗（0 号信号只检查，不真的发）
function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e && e.code === 'EPERM';   // 没权限说明进程在，只是问不动
  }
}

/* ------------------------------------------------------------
   进程名单
   ------------------------------------------------------------
   光凭 pid 判断不保险：窗口关掉以后，这个号会被系统分给别的程序。
   之前就见过一条一天前的 Claude 记录，pid 被 RuntimeBroker 捡走了，
   于是它一直挂在列表里，看着像还开着。
   所以每 15 秒问一次系统，把「进程名 + 启动时间」记下来对一对。
   ------------------------------------------------------------ */
const procTable = new Map();     // pid → { name, ticks }
const PROC_SCAN_MS = 15000;
let procTableAt = 0;
let procScanning = false;
let procScanTimer = null;

function scanProcesses() {
  if (procScanning) return;

  // 自测用：直接喂一张假名单，不真去问系统
  if (process.env.PAK_FAKE_PROCS != null) {
    procTable.clear();
    for (const part of process.env.PAK_FAKE_PROCS.split(';')) {
      const [id, name, ticks] = part.split('|');
      const pid = Number(id);
      if (pid) procTable.set(pid, { name: String(name || '').toLowerCase(), ticks: Number(ticks) || 0 });
    }
    procTableAt = Date.now();
    return;
  }

  procScanning = true;
  const { execFile } = require('child_process');
  const ps = '$ErrorActionPreference="SilentlyContinue"; Get-Process | ForEach-Object { try { '
    + '"$($_.Id)|$($_.ProcessName)|$($_.StartTime.Ticks)" } catch { "$($_.Id)|$($_.ProcessName)|" } }';
  execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps],
    { windowsHide: true, timeout: 15000 }, (err, stdout) => {
      procScanning = false;
      if (err) return;
      const m = new Map();
      for (const line of String(stdout || '').split(/\r?\n/)) {
        const [id, name, ticks] = line.trim().split('|');
        const pid = Number(id);
        if (!pid) continue;
        m.set(pid, { name: String(name || '').toLowerCase(), ticks: Number(ticks) || 0 });
      }
      if (!m.size) return;
      procTable.clear();
      for (const [k, v] of m) procTable.set(k, v);
      procTableAt = Date.now();
    });
}

/* 名单太旧（比如刚开机还没扫完）就返回 null，退回老办法判断 */
function procInfo(pid) {
  if (!procTableAt || Date.now() - procTableAt > 60000) return null;
  return procTable.get(pid) || null;
}

/* Codex 的窗口没法像 Claude 那样登记，只能看它这个程序开没开。
   没开的时候，翻出来的对话记录都是以前留下的，不该显示。 */
function codexRunning() {
  if (!procTableAt || Date.now() - procTableAt > 60000) return true;   // 还没扫到，先别拦
  for (const info of procTable.values()) {
    if (/^(codex|chatgpt)(\.exe)?$/.test(info.name)) return true;
  }
  return false;
}

// 启动时先扫一次（假名单是同步的，自测里立刻就能用）
scanProcesses();

// 自测用的小后门：可以中途换一张假进程名单，验证「Codex 关掉后列表清空」
if (process.env.PAK_TEST_HOOKS === '1') {
  global.__pakTest = {
    scanProcesses, readCodexSessions, claudeSnapshot,
    // 状态播报：自测时直接塞一条、看看过期和确认
    pushAlert, ackAlert, ackAllAlerts, alertPayload,
    alerts: () => alerts,
    // 菜单树：自测直接拿真的菜单来查，不去源码里搜字符串
    claudeMenuItems: () => { claudeSnap = claudeSnapshot(); return claudeMenuItemsData(); },
    // 判断「这轮干了多久」：短问答不打扰，长任务要提醒
    runDuration,
    // 云养宠：自测时直接开窗口，不用去点右键菜单
    openVpetWindow, vpetLookNow, pushVpetLook,
    // 菜单树：查「变身中」时有没有留一条变回来的路
    petMenuTemplate,
    // 这次更新了什么：自测直接拿真实数据，不去源码里搜字符串
    whatsNewPayload, hasUnseenWhatsNew, checkWhatsNewToast, CHANGELOG,
    // 快捷入口：自测时直接调，看看参数对不对
    openQuickEntry,
    quickCalls,
    // 连过的房间：自测时直接看记了什么
    knownRooms, rememberRoom, forgetRoom,
  };
}

function shortPath(p) {
  if (!p) return '';
  const home = os.homedir();
  if (p === home) return '主目录';
  if (p.toLowerCase().startsWith(home.toLowerCase())) return '~' + p.slice(home.length);
  return p;
}

function baseName(p) {
  if (!p) return '';
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

/* 读窗口登记表。文件名就是 pid，内容里也有 pid，两边对不上就跳过。 */
function readClaudeSessions() {
  let files = [];
  try { files = fs.readdirSync(claudeSessionsDir); } catch { return []; }

  const out = [];
  for (const f of files) {
    if (!f.endsWith('.json')) continue;
    let d;
    try {
      d = JSON.parse(fs.readFileSync(path.join(claudeSessionsDir, f), 'utf8'));
    } catch { continue; }

    const pid = Number(d.pid) || Number(f.replace(/\.json$/, ''));
    if (!pid) continue;

    // 先看系统名单：这个号现在还是不是 Claude，启动时间对不对得上。
    // 对不上说明窗口早关了，只是号被别的程序捡走了。
    const info = procInfo(pid);
    if (info) {
      if (!/^claude(\.exe)?$/.test(info.name)) continue;
      const want = Number(d.procStart) || 0;
      if (want && info.ticks && Math.abs(info.ticks - want) > 10000) continue;   // 允许一点点误差
    } else if (!pidAlive(pid)) {
      continue;
    }

    out.push({
      pid,
      sid: String(d.sessionId || ''),
      cwd: String(d.cwd || ''),
      name: String(d.name || '') || 'Claude',
      status: d.status === 'busy' ? 'busy' : 'idle',
      updatedAt: Number(d.updatedAt) || 0,
      statusUpdatedAt: Number(d.statusUpdatedAt) || 0,
      startedAt: Number(d.startedAt) || 0,
    });
  }

  // 同一个会话可能开了好几个窗口（同一段对话在几个壳里开着）。
  // 每个窗口都单独列一行 —— 你关的是窗口，不是会话。
  // 但它们的标题一模一样，所以标一句「同一段对话 2/3」，免得看着像重复。
  const bySid = new Map();
  for (const s of out) {
    if (!s.sid) continue;
    let g = bySid.get(s.sid);
    if (!g) { g = []; bySid.set(s.sid, g); }
    g.push(s);
  }
  for (const g of bySid.values()) {
    if (g.length < 2) continue;
    // 按开的先后编号，每次刷新顺序都一样，不会跳来跳去
    g.sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0) || a.pid - b.pid);
    g.forEach((s, i) => { s.sameSid = { i: i + 1, n: g.length }; });
  }

  // 排序统一放在 claudeSnapshot 里做（Claude 和 Codex 混在一起排）
  const list = out;

  // 登记表里只有 administrator-dd 这种机器名，看不出在做什么。
  // 换成 Claude 自己起的标题（就是选项卡上那个名字）。
  for (const s of list) {
    s.windowName = s.name;
    const title = s.sid ? readClaudeTitle(s.sid, s.cwd) : '';
    if (title) s.name = title;
  }
  return list;
}

/* ============================================================
   Claude 的任务标题
   ------------------------------------------------------------
   Claude 给每段对话起过一个标题（选项卡上显示的那个），
   写在对话记录里，形如 {"type":"ai-title","aiTitle":"..."}。
   记录文件可能几百 MB，所以只从结尾读一小段。
   ============================================================ */
const claudeProjectsDir = path.join(claudeDir, 'projects');
const CLAUDE_TITLE_TAIL = 64 * 1024;
const CLAUDE_TITLE_RECHECK_MS = 3000;
const CLAUDE_TITLE_MISS_MS = 15000;
const claudeTitles = new Map();   // 会话 id → { file, sig, title, at }

/* 目录名就是路径里的 \ / : 换成横线，比如
   C:\Users\Administrator → C--Users-Administrator */
function projectDirName(cwd) {
  return String(cwd || '').replace(/[\\/:]/g, '-');
}

/* 对话记录在哪：一般是 projects/<目录名>/<会话 id>.jsonl。
   猜不准就挨个项目目录找一遍（项目目录通常没几个）。 */
function findClaudeTranscript(sid, cwd) {
  const hit = claudeTitles.get(sid);
  if (hit && hit.file) {
    try { if (fs.statSync(hit.file).isFile()) return hit.file; } catch {}
  }

  const name = sid + '.jsonl';
  const guess = path.join(claudeProjectsDir, projectDirName(cwd), name);
  try { if (fs.statSync(guess).isFile()) return guess; } catch {}

  let dirs = [];
  try { dirs = fs.readdirSync(claudeProjectsDir); } catch { return ''; }
  for (const d of dirs) {
    const p = path.join(claudeProjectsDir, d, name);
    try { if (fs.statSync(p).isFile()) return p; } catch {}
  }
  return '';
}

function readClaudeTitle(sid, cwd) {
  const now = Date.now();
  const hit = claudeTitles.get(sid);

  // 找不到记录时也别每秒都翻一遍项目目录，记下「没有」，过一会儿再找
  if (hit && !hit.file && now - hit.at < CLAUDE_TITLE_MISS_MS) return '';

  const file = findClaudeTranscript(sid, cwd);
  if (!file) {
    claudeTitles.set(sid, { file: '', sig: '', title: '', at: now });
    return '';
  }

  let st;
  try { st = fs.statSync(file); } catch { return ''; }

  const sig = st.size + ':' + Math.round(st.mtimeMs);
  // 记录一直在追加，别每秒都去读一遍：
  // 标题几乎不变，三秒看一次足够；一直没读到标题的，隔久一点再试。
  if (hit && hit.file === file) {
    const wait = hit.title ? CLAUDE_TITLE_RECHECK_MS : CLAUDE_TITLE_MISS_MS;
    if (now - hit.at < wait) return hit.title;
  }
  if (hit && hit.sig === sig) return hit.title;

  let title = '';
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    // 先看最后 64KB；没有就往前多找 1MB（标题一般隔几轮就写一次，
    // 只有末尾正好是一大段工具输出时才需要多读）
    for (const want of [CLAUDE_TITLE_TAIL, 1024 * 1024]) {
      const len = Math.min(st.size, want);
      const tail = readChunk(fd, st.size - len, len);
      const re = /"aiTitle"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
      let m, last = null;
      while ((m = re.exec(tail))) last = m[1];
      if (last) {
        try { title = JSON.parse('"' + last + '"'); } catch { title = last; }
        break;
      }
      if (len === st.size) break;
    }
  } catch {} finally {
    if (fd != null) { try { fs.closeSync(fd); } catch {} }
  }

  // 结尾那一小段里没找到（标题在更前面）就沿用上次读到的，别把名字弄丢
  title = String(title || (hit && hit.title) || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  claudeTitles.set(sid, { file, sig, title, at: now });

  if (claudeTitles.size > 200) {
    const keep = [...claudeTitles].slice(-100);
    claudeTitles.clear();
    for (const [k, v] of keep) claudeTitles.set(k, v);
  }
  return title;
}

/* ============================================================
   Codex 任务状态
   ------------------------------------------------------------
   Codex 没有像 Claude 那样的窗口登记表，但每段对话都留着一份
   本地记录：~/.codex/sessions/年/月/日/rollout-*.jsonl。
   里面写着这一轮什么时候开始、什么时候结束、有没有被中断。
   只读最近几小时动过的文件，而且只读开头和结尾，不整份加载。
   ============================================================ */
const codexSessionsDir = path.join(os.homedir(), '.codex', 'sessions');
const CODEX_LOOKBACK_MS = 6 * 60 * 60 * 1000;   // 六小时内动过的才算「开着的」
const CODEX_STALE_MS = 10 * 60 * 1000;          // 十分钟没动静就别再显示「执行中」
const codexCache = new Map();                   // 文件路径 → { sig, info }
let codexNames = new Map();                     // 会话 id → 标题
let codexIndexSig = '';

/* Codex 自己维护的标题表。读不到也没关系，就用第一句话当标题。 */
function readCodexNames() {
  const f = path.join(os.homedir(), '.codex', 'session_index.jsonl');
  let sig = '';
  try {
    const st = fs.statSync(f);
    sig = st.size + ':' + Math.round(st.mtimeMs);
  } catch {
    codexNames = new Map();
    return codexNames;
  }
  if (sig === codexIndexSig) return codexNames;
  codexIndexSig = sig;

  const m = new Map();
  try {
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try {
        const d = JSON.parse(line);
        if (d.id) m.set(String(d.id), String(d.thread_name || ''));
      } catch {}
    }
  } catch {}
  codexNames = m;
  return m;
}

function readChunk(fd, start, len) {
  const b = Buffer.alloc(len);
  const n = fs.readSync(fd, b, 0, len, start);
  return b.toString('utf8', 0, n);
}

/* 只读一份对话记录的开头和结尾：
   开头有会话 id 和目录，结尾有这一轮最后干了什么。 */
function parseCodexRollout(file, size) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return null; }
  try {
    const headLen = Math.min(size, 32 * 1024);
    const headLines = readChunk(fd, 0, headLen).split('\n');
    if (headLen < size) headLines.pop();   // 最后一行可能只有半截

    let sid = '', cwd = '', firstSaid = '';
    for (const line of headLines) {
      if (!line.trim()) continue;
      let d;
      try { d = JSON.parse(line); } catch { continue; }
      if (d.type === 'session_meta') {
        sid = String(d.payload?.session_id || d.payload?.id || '');
        cwd = String(d.payload?.cwd || '');
      } else if (!firstSaid && d.type === 'event_msg' && d.payload?.type === 'user_message') {
        firstSaid = String(d.payload.message || '');
      }
      if (sid && firstSaid) break;
    }

    const tailLen = Math.min(size, 96 * 1024);
    const tailLines = readChunk(fd, size - tailLen, tailLen).split('\n');
    if (tailLen < size) tailLines.shift();   // 第一行可能只有半截

    let base = 'idle', text = '', startedAt = 0, endedAt = 0;
    for (const line of tailLines) {
      if (!line.trim()) continue;
      let d;
      try { d = JSON.parse(line); } catch { continue; }
      if (d.type !== 'event_msg') continue;

      const t = d.payload?.type;
      const at = Date.parse(d.timestamp) || 0;
      if (t === 'task_started') {
        base = 'running';
        startedAt = at;
        text = '';
      } else if (t === 'task_complete') {
        base = 'done';
        endedAt = at;
        const last = d.payload.last_agent_message;
        if (last) text = String(last);
      } else if (t === 'turn_aborted') {
        base = 'paused';
        endedAt = at;
      } else if (t === 'agent_message') {
        const msg = String(d.payload.message || '');
        // 工具调用的回显不算「最后说了什么」
        if (msg && !/^\[(external_agent_tool|tool)/.test(msg)) text = msg;
      }
    }

    return { sid, cwd, firstSaid, base, text, startedAt, endedAt };
  } finally {
    try { fs.closeSync(fd); } catch {}
  }
}

function readCodexSessions() {
  // Codex 没开着的时候，那些记录都是以前留下的，不算「开着的窗口」
  if (!codexRunning()) return [];

  const cutoff = Date.now() - CODEX_LOOKBACK_MS;
  const files = [];
  (function walk(dir, depth) {
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < 4) walk(p, depth + 1);
        continue;
      }
      if (!e.name.endsWith('.jsonl')) continue;
      let st;
      try { st = fs.statSync(p); } catch { continue; }
      if (st.mtimeMs < cutoff) continue;
      files.push({ p, st });
    }
  })(codexSessionsDir, 0);

  const names = readCodexNames();
  const now = Date.now();
  const bySid = new Map();

  for (const { p, st } of files) {
    const sig = st.size + ':' + Math.round(st.mtimeMs);
    let hit = codexCache.get(p);
    if (!hit || hit.sig !== sig) {
      hit = { sig, info: parseCodexRollout(p, st.size) };
      codexCache.set(p, hit);
    }
    const info = hit.info;
    if (!info || !info.sid) continue;

    // 同一个对话可能留下好几份记录（压缩、分叉），只留最新的
    const old = bySid.get(info.sid);
    if (old && old.updatedAt >= st.mtimeMs) continue;

    // 十分钟没写过东西，就算还标着「开始」，也别再骗人说在干活
    let base = info.base;
    if (base === 'running' && now - st.mtimeMs > CODEX_STALE_MS) base = 'idle';

    const title = (names.get(info.sid) || info.firstSaid || '').replace(/\s+/g, ' ').trim();

    bySid.set(info.sid, {
      pid: 0,
      agent: 'codex',
      sid: info.sid,
      cwd: info.cwd.replace(/^\\\\\?\\/, ''),
      name: title ? title.slice(0, 30) : 'Codex',
      status: base === 'running' ? 'busy' : 'idle',
      base,
      updatedAt: st.mtimeMs,
      statusUpdatedAt: st.mtimeMs,
      startedAt: info.startedAt || 0,
      // 这一轮干了多久，用来判断短问答要不要弹卡片
      runMs: info.endedAt && info.startedAt ? info.endedAt - info.startedAt : 0,
      text: info.text || '',
    });
  }

  // 缓存别无限长：只留这次还看得见的
  if (codexCache.size > 300) {
    const alive = new Set(files.map((f) => f.p));
    for (const k of codexCache.keys()) if (!alive.has(k)) codexCache.delete(k);
  }

  const list = [...bySid.values()];
  list.sort((a, b) => b.updatedAt - a.updatedAt);
  return list;
}

/* 这条事件是不是已经过去了。
   办法是看对话记录文件：如果它在事件之后又被写过，说明 Claude 早接着干活了，
   「等你点确认」「失败」这些状态就过期了。
   文件时间戳按路径缓存一下，每秒扫一次时不至于反复读盘。 */
const transcriptMtime = new Map();   // 路径 → { mt, at }
function transcriptChangedAfter(ev) {
  if (!ev.tp) return false;
  const now = Date.now();
  let hit = transcriptMtime.get(ev.tp);
  // 5 秒内复用上次的结果，别每秒都去敲磁盘
  if (!hit || now - hit.at > 5000) {
    let mt = 0;
    try { mt = fs.statSync(ev.tp).mtimeMs; } catch {}
    hit = { mt, at: now };
    transcriptMtime.set(ev.tp, hit);
    if (transcriptMtime.size > 200) {
      const first = transcriptMtime.keys().next().value;
      transcriptMtime.delete(first);
    }
  }
  return hit.mt > ev.at + 3000;
}

/* 读事件文件。文件变大或变新才重新读，平时不碰磁盘内容。 */
function readClaudeEvents() {
  let sig = '';
  try {
    const st = fs.statSync(claudeEventFile);
    sig = st.size + ':' + Math.round(st.mtimeMs);
  } catch {
    claudeEventSig = '';
    claudeEvents = [];
    return [];
  }
  if (sig === claudeEventSig) return claudeEvents;
  claudeEventSig = sig;

  try {
    const lines = fs.readFileSync(claudeEventFile, 'utf8').split('\n');
    const list = [];
    for (const line of lines) {
      if (!line.trim()) continue;
      try { list.push(JSON.parse(line)); } catch {}
    }
    claudeEvents = list.slice(-400);
  } catch {}
  return claudeEvents;
}

// 同一个会话的最后一条事件
function lastEventFor(sid) {
  for (let i = claudeEvents.length - 1; i >= 0; i--) {
    if (claudeEvents[i].sid === sid) return claudeEvents[i];
  }
  return null;
}

/* 一个窗口现在算什么状态。
   事件比登记表更细（能分出成功 / 失败 / 要确认），
   但事件可能已经旧了 —— 所以只在它比登记表更新时才算数。 */
function stateOf(s, ev) {
  // 「等你确认 / 失败」这类状态最容易被时间甩下：
  // 你点了允许、Claude 接着干，事件却还留在文件里。
  // 所以再问一句对话记录有没有新动静 —— 有就说明早过去了。
  const stale = ev && (ev.kind === 'need' || ev.kind === 'paused' || ev.kind === 'fail')
    && transcriptChangedAfter(ev);

  const fresh = ev && ev.at >= (s.statusUpdatedAt || 0) && !stale;
  if (fresh) {
    if (ev.kind === 'fail') return 'fail';
    if (ev.kind === 'need') return 'need';
    if (ev.kind === 'paused') return 'paused';
    // 收到「这一轮结束」就是结束，不用管登记表那边还没跟上
    if (ev.kind === 'done') return 'done';
    if (ev.kind === 'run') return 'running';
    if (ev.kind === 'end') return 'end';
  }
  // Codex 那边的状态是直接从对话记录里读出来的，比登记表还准
  if (s.base === 'done') return 'done';
  if (s.base === 'paused') return 'paused';
  return s.status === 'busy' ? 'running' : 'idle';
}

function claudeSnapshot() {
  const sessions = [...readClaudeSessions(), ...readCodexSessions()];
  readClaudeEvents();

  const items = sessions.map((s) => {
    const ev = lastEventFor(s.sid);
    const state = stateOf(s, ev);
    const dir = shortPath(s.cwd);
    return {
      pid: s.pid,
      sid: s.sid,
      // Claude / Codex 一眼分得开
      agent: s.agent || 'claude',
      agentLabel: s.agent === 'codex' ? 'Codex' : 'Claude',
      name: s.name,
      // 窗口登记表里的机器名，标题读不到时可以拿来兜底
      windowName: s.windowName || s.name,
      // 同一段对话开了好几个窗口时，标出这是第几个
      sameSid: s.sameSid || null,
      cwd: s.cwd,
      dir,
      // 就在主目录下干活时，显示「主目录」比显示用户名清楚
      project: dir === '主目录' ? '主目录' : (baseName(s.cwd) || '主目录'),
      status: state,
      statusLabel: (CLAUDE_STATE[state] || CLAUDE_STATE.idle).label,
      mark: (CLAUDE_STATE[state] || CLAUDE_STATE.idle).mark,
      text: ev ? String(ev.text || '') : String(s.text || ''),
      at: ev ? Number(ev.at) || 0 : (s.statusUpdatedAt || s.updatedAt || 0),
      busy: s.status === 'busy',
      runMs: s.runMs || 0,
    };
  });

  // 最近动过的排前面；同一段对话的几个窗口挨在一起，按 1/3、2/3、3/3 的顺序
  const groupAt = new Map();
  for (const it of items) {
    const k = it.sid || 'pid:' + it.pid;
    if (!groupAt.has(k) || it.at > groupAt.get(k)) groupAt.set(k, it.at);
  }
  items.sort((a, b) => {
    const ka = a.sid || 'pid:' + a.pid;
    const kb = b.sid || 'pid:' + b.pid;
    if (ka !== kb) return (groupAt.get(kb) || 0) - (groupAt.get(ka) || 0);
    return ((a.sameSid && a.sameSid.i) || 0) - ((b.sameSid && b.sameSid.i) || 0);
  });
  return { items, at: Date.now() };
}

/* 哪些事件要弹卡片：干完、失败、要确认。
   「空闲」不弹 —— Claude 每次回完话都会空闲，弹起来没完没了，
   只在列表里把状态改掉就行。 */
function notifyKind(kind) {
  return kind === 'done' || kind === 'fail' || kind === 'need';
}

/* 这一轮干了多久。用来判断「刚问一句就答完」要不要弹卡片：
   十几秒内结束的多半是你正盯着看的短问答，弹出来反而打扰。 */
const CLAUDE_MIN_TASK_MS = 10000;
function runDuration(sid, endAt) {
  for (let i = claudeEvents.length - 1; i >= 0; i--) {
    const e = claudeEvents[i];
    // 结束事件本身也在文件里，得跳过它，不然一上来就撞见自己、
    // 当成「上一轮已经收过尾」，每次都算成 0 秒，永远不提醒
    if (e.sid !== sid || e.at >= endAt) continue;
    if (e.kind === 'run' || e.kind === 'start') return endAt - e.at;
    if (e.kind === 'done' || e.kind === 'fail') return 0;   // 上一轮已经收过尾
  }
  return Infinity;   // 找不到起点，按长任务算，别漏提醒
}

/* 提醒直接进播报队列，由宠物头顶那张卡片显示。
   同时来好几条就排在一起，卡片上写「还有 N 条」，
   收掉一条自动换下一条，不会抢来抢去。 */
function queueClaudeNote(item, kind) {
  pushAlert(item, kind);
}

function tickClaude() {
  const firstTick = !claudeReady;   // 启动后的第一轮只登记状态，不补弹
  const snap = claudeSnapshot();
  claudeSnap = snap;

  // 新事件 → 排队提醒
  for (const ev of claudeEvents) {
    if (!notifyKind(ev.kind)) continue;
    const key = ev.at + '|' + ev.kind + '|' + ev.sid;
    if (claudeSeen.has(key)) continue;
    claudeSeen.add(key);

    // 启动后的第一轮只是把旧事件登记一下，别一开机就弹一堆
    if (!claudeReady) continue;
    // 太旧的不补弹（比如宠物没开时发生的事）
    if (Date.now() - ev.at > 120000) continue;
    // 十几秒就答完的短问答不弹：你人就在窗口前，弹出来是打扰
    if (ev.kind === 'done' && runDuration(ev.sid, ev.at) < CLAUDE_MIN_TASK_MS) continue;

    const item = snap.items.find((x) => x.sid === ev.sid) || {
      sid: ev.sid, name: 'Claude', project: baseName(ev.cwd) || '主目录', cwd: ev.cwd,
      status: ev.kind, statusLabel: '', mark: '', text: ev.text || '', pid: 0,
    };
    queueClaudeNote({ ...item, text: ev.text || item.text }, ev.kind);
  }
  claudeReady = true;

  // Codex 关掉了就把记着的状态清掉：下次再开，别把老会话当成「刚干完」
  if (!codexRunning()) codexLastState.clear();

  // Codex 没有钩子也能看：状态是从对话记录里读出来的，
  // 这里比对上一秒，发现「从干活变成结束」就提醒一次。
  for (const it of snap.items) {
    if (it.agent !== 'codex') continue;
    const prev = codexLastState.get(it.sid);
    codexLastState.set(it.sid, it.status);
    if (firstTick || prev === undefined) continue;      // 启动那一轮只登记
    if (prev !== 'running') continue;                   // 只认「干着干着停了」
    if (it.status !== 'done' && it.status !== 'paused') continue;
    // 刚开头就结束的短问答不弹，跟 Claude 那边一个规矩
    if (it.runMs && it.runMs < CLAUDE_MIN_TASK_MS) continue;

    queueClaudeNote(
      { ...it, text: it.text || '' },
      it.status === 'paused' ? 'paused' : 'done'
    );
  }
  if (codexLastState.size > 200) {
    codexLastState = new Map([...codexLastState].slice(-100));
  }

  // 提醒记录别越攒越多
  if (claudeSeen.size > 800) claudeSeen = new Set([...claudeSeen].slice(-400));

  if (claudeWin && !claudeWin.isDestroyed()) {
    claudeWin.webContents.send('claude:refresh', snap);
  }
}

function startClaudeWatch() {
  if (claudeTimer) return;
  tickClaude();
  claudeTimer = setInterval(tickClaude, 1000);
  // 进程名单 15 秒刷新一次：太快没必要，太慢会显示已经关掉的窗口
  if (!procScanTimer) procScanTimer = setInterval(scanProcesses, PROC_SCAN_MS);
}

function stopClaudeWatch() {
  clearInterval(claudeTimer);
  claudeTimer = null;
  clearInterval(procScanTimer);
  procScanTimer = null;
  clearInterval(alertTimer);
  alertTimer = null;
  alerts = [];
}

/* ============================================================
   状态播报
   ------------------------------------------------------------
   出错、干完、要你确认的时候，在宠物头顶弹一张卡片，每条待五分钟。
   你点「知道了」才算看过；五分钟后没点也会自己收起来，
   不会一直赖在屏幕上。只有头顶这一处，不另开窗口。
   ============================================================ */
const ALERT_LOOK = {
  fail: { title: '任务失败', ico: 'x-circle' },
  done: { title: '任务完成', ico: 'check-circle' },
  need: { title: '需要你确认', ico: 'hand' },
  paused: { title: '已暂停', ico: 'coffee' },
  // 到点报食谱也用这张卡片，只是里面画的是一张菜单
  meal: { title: '开饭啦', ico: 'bowl' },
};

function alertPayload() {
  const now = Date.now();
  return {
    at: now,
    ttl: ALERT_TTL_MS,
    items: alerts.map((a) => ({
      id: a.id,
      kind: a.kind,
      title: (ALERT_LOOK[a.kind] || ALERT_LOOK.done).title,
      ico: (ALERT_LOOK[a.kind] || ALERT_LOOK.done).ico,
      name: a.item.name || '',
      agent: a.item.agent || 'claude',
      agentLabel: a.item.agent === 'codex' ? 'Codex' : 'Claude',
      project: a.item.project || '主目录',
      cwd: a.item.cwd || '',
      text: String(a.item.text || ''),
      // 饭点播报要带上这一顿的菜单，宠物那边直接画，不用再问一次
      meal: a.item.meal || null,
      at: a.at,
      left: Math.max(0, a.at + ALERT_TTL_MS - now),
    })),
  };
}

/* 把当前提醒推给宠物窗口，让它画在头顶。
   只有这一个显示的地方，没有第二个窗口。 */
function pushAlertRefresh() {
  if (!win || win.isDestroyed()) return;
  try {
    win.webContents.send('pet:alert', alertPayload());
  } catch {}
}

// 菜单里点「状态播报（N 条没看）」时，把头顶的卡片再叫出来
function showAlertsOnPet() {
  if (!alerts.length) return;
  if (win && !win.isDestroyed()) {
    win.showInactive();
    win.webContents.send('pet:action', 'claudeTask');
  }
  pushAlertRefresh();
}

/* 同一条会话刚报过「需要确认」，紧接着又报「完成」，
   说明那个确认已经过去了，把旧卡片撤掉，别让人白跑一趟。 */
function dropStaleAlerts(sid, kind) {
  if (!sid || (kind !== 'done' && kind !== 'fail')) return;
  const before = alerts.length;
  alerts = alerts.filter((a) => !(
    a.item.sid === sid && (a.kind === 'need' || a.kind === 'paused')
  ));
  if (alerts.length !== before) pushAlertRefresh();
}

// 播报只报这几种：出错、干完、要确认，加上到点的食谱。
// 「已暂停」还是只在宠物头顶冒一下，不算非看不可的事。
const ALERT_KINDS = new Set(['fail', 'done', 'need', 'meal']);

function pushAlert(item, kind) {
  if (!ALERT_KINDS.has(kind)) return;
  dropStaleAlerts(item.sid, kind);

  // 同一条提醒别重复堆：同一个窗口、同一种状态、内容也一样，就并成一条
  const dup = alerts.find((a) =>
    a.kind === kind && a.item.sid && a.item.sid === item.sid &&
    String(a.item.text || '') === String(item.text || ''));
  if (dup) {
    dup.at = Date.now();
    showAlertsOnPet();
    pushAlertRefresh();
    return;
  }

  alerts.push({ id: ++alertSeq, item: { ...item }, kind, at: Date.now() });
  if (alerts.length > 8) alerts = alerts.slice(-8);

  // 头顶卡片由宠物窗口自己画：先推内容，再让它冒出来
  pushAlertRefresh();
  if (win && !win.isDestroyed()) win.webContents.send('pet:action', 'claudeTask');
  ensureAlertTimer();
}

function ensureAlertTimer() {
  if (alertTimer) return;
  alertTimer = setInterval(() => {
    const now = Date.now();
    alerts = alerts.filter((a) => a.at + ALERT_TTL_MS > now);

    // 五分钟到了、又没别的提醒了，头顶卡片自己收起来
    if (!alerts.length) {
      clearInterval(alertTimer);
      alertTimer = null;
      pushAlertRefresh();       // 空列表 = 让宠物把卡片收掉
      return;
    }
    // 剩的时间在往下走，推一次让卡片上的倒计时跟上
    pushAlertRefresh();
  }, 1000);
}

function ackAlert(id) {
  const before = alerts.length;
  alerts = alerts.filter((a) => a.id !== id);
  if (alerts.length === before) return;
  pushAlertRefresh();           // 没了就是空列表，宠物会把卡片收掉
}

function ackAllAlerts() {
  alerts = [];
  pushAlertRefresh();
}

function openClaudeWindow() {
  if (claudeWin && !claudeWin.isDestroyed()) {
    claudeWin.show();
    claudeWin.focus();
    return;
  }

  const W = 430, H = 560;
  let x = 100, y = 100;
  if (win && !win.isDestroyed()) {
    const [px, py] = win.getPosition();
    const { workArea } = screen.getDisplayNearestPoint({ x: px, y: py });
    x = Math.round(px - W - 12);
    if (x < workArea.x) x = Math.round(px + petSize.w + 12);
    x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - W, x));
    y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - H, py));
  }

  claudeWin = new BrowserWindow({
    width: W, height: H, x, y,
    frame: false,
    resizable: true,
    minWidth: 360, minHeight: 420,
    maxWidth: 680, maxHeight: 900,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'Agent 状态',
    backgroundColor: '#faf5f1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  claudeWin.setAlwaysOnTop(true, 'screen-saver');
  claudeWin.loadFile(path.join(__dirname, 'renderer', 'claude.html'));
  claudeWin.on('closed', () => { claudeWin = null; });
}

ipcMain.handle('claude:list', () => {
  claudeSnap = claudeSnapshot();
  return claudeSnap;
});
ipcMain.on('claude:open', () => openClaudeWindow());
ipcMain.on('claude:close', () => { if (claudeWin && !claudeWin.isDestroyed()) claudeWin.close(); });
ipcMain.on('claude:reveal', (_e, dir) => {
  if (!dir) return;
  try { shell.openPath(dir); } catch {}
});

/* ---------- 状态播报（画在宠物头顶） ---------- */
ipcMain.handle('alert:list', () => alertPayload());
ipcMain.on('alert:ack', (_e, id) => ackAlert(Number(id) || 0));
ipcMain.on('alert:ackAll', () => ackAllAlerts());

/* ============================================================
   远程聊天窗口（收件箱 / 发件箱）
   ============================================================ */
function openMailWindow() {
  if (mailWin && !mailWin.isDestroyed()) {
    mailWin.show();
    mailWin.focus();
    return;
  }

  const W = 460, H = 600;
  let x = 100, y = 100;
  if (win && !win.isDestroyed()) {
    const [px, py] = win.getPosition();
    const { workArea } = screen.getDisplayNearestPoint({ x: px, y: py });
    x = Math.round(px - W - 12);
    if (x < workArea.x) x = Math.round(px + petSize.w + 12);
    x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - W, x));
    y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - H, py));
  }

  mailWin = new BrowserWindow({
    width: W, height: H, x, y,
    frame: false,
    resizable: true,
    minWidth: 380, minHeight: 460,
    maxWidth: 720, maxHeight: 900,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: '远程聊天',
    backgroundColor: '#faf5f1',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  mailWin.setAlwaysOnTop(true, 'screen-saver');
  mailWin.loadFile(path.join(__dirname, 'renderer', 'mail.html'));
  mailWin.on('closed', () => { mailWin = null; });
}

/* ============================================================
   Pak 聊天室
   ============================================================
   谁点「开聊天室」，谁的电脑就临时当服务器，同一个网里的人连进来聊。
   服务端和客户端的实现都在 chatroom.js 里，这里只管开窗口和转消息。 */
const roomFile = path.join(app.getPath('userData'), 'pet-room.json');

function loadRoomCfg() {
  try {
    const d = JSON.parse(fs.readFileSync(roomFile, 'utf8'));
    return d && typeof d === 'object' ? d : {};
  } catch { return {}; }
}
function saveRoomCfg(patch) {
  try { fs.writeFileSync(roomFile, JSON.stringify({ ...loadRoomCfg(), ...patch })); } catch {}
}

/* ---------- 记住聊天室账号 ----------
   同一个房间，每次进去都要重打一遍用户名和密码，太麻烦。
   登录成功一次就记下来，下次自动填好，点一下「进去」就行。

   密码不能明文放在硬盘上 —— 电脑被人翻到就等于把账号送人了。
   用系统自带的加密（Windows 上是 DPAPI，跟浏览器存密码是同一套），
   解出来的钥匙只有这台电脑、这个用户能用。 */
function saveRoomLogin(url, name, pass) {
  try {
    const cfg = loadRoomCfg();
    const saved = cfg.savedLogins && typeof cfg.savedLogins === 'object' ? cfg.savedLogins : {};
    // 最多记 10 个房间，最近连的排前面
    const entry = { name, at: Date.now() };
    if (pass && safeStorage.isEncryptionAvailable()) {
      entry.pass = safeStorage.encryptString(pass).toString('base64');
    }
    delete saved[url];
    const list = [[url, entry], ...Object.entries(saved)].slice(0, 10);
    saveRoomCfg({ savedLogins: Object.fromEntries(list) });
  } catch {}
}

/* 取出某个房间上次用的账号。密码解不开（换了电脑 / 系统加密不可用）就只给名字。 */
function loadRoomLogin(url) {
  try {
    const saved = loadRoomCfg().savedLogins;
    const e = saved && saved[url];
    if (!e) return null;
    let pass = '';
    if (e.pass && safeStorage.isEncryptionAvailable()) {
      try { pass = safeStorage.decryptString(Buffer.from(e.pass, 'base64')); } catch { pass = ''; }
    }
    return { name: String(e.name || ''), pass };
  } catch { return null; }
}

/* ---------- 连过的房间 ----------
   广播只在自己网段里飘，扫网段也只扫自己这一段。隔壁网段的房间
   （比如你 51 段、对方 40 段）两条路都够不着，自动搜索永远搜不到。
   所以把「手动连成功过的地址」记下来，以后搜索时顺带敲一遍 ——
   走的是普通 TCP，跨网段也能通。最多留 8 个，最近连的排前面。 */
const MAX_KNOWN_ROOMS = 8;

function knownRooms() {
  const list = loadRoomCfg().knownRooms;
  return Array.isArray(list) ? list.filter((x) => typeof x === 'string' && x) : [];
}

/* 本机自己的地址不记：自己开房时程序内部是用 127.0.0.1 连自己的，
   记下来既没用，搜索时还会跟广播找到的同名房间撞成两条。 */
function isOwnAddress(host) {
  const h = String(host || '').toLowerCase();
  if (!h) return true;
  if (h === 'localhost' || h === '::1' || /^127\./.test(h)) return true;
  return lanAddresses().includes(h);
}

function rememberRoom(url) {
  // 只记 host:port，不记用户名密码 —— 这里存的只是「去哪儿敲门」
  const s = String(url || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  if (!s || !/^[^\s:/]+(:\d+)?$/.test(s)) return;
  if (isOwnAddress(s.split(':')[0])) return;
  const list = knownRooms().filter((x) => x !== s);
  list.unshift(s);
  saveRoomCfg({ knownRooms: list.slice(0, MAX_KNOWN_ROOMS) });
}

function forgetRoom(url) {
  const s = String(url || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const list = knownRooms().filter((x) => x !== s);
  saveRoomCfg({ knownRooms: list });
}

/* ---------- 要顺带扫的隔壁网段 ----------
   广播出不了路由器，扫网段又只扫自己这一段。隔壁网段（你 51 段、
   同事 40 段）的房间就永远搜不到 —— 除非有人告诉程序「那边有人」。

   三个来源，谁有就用谁：
   1) 设置里手动填的网段（最直接，用户说了算）
   2) 手动连过的房间地址（连过就说明那边有人）
   3) 从别的网段连进过我房间的人（房主这边最清楚）
   最多扫 3 段，再多就太慢了。

   注意第 3 条以前只在「自己正开着房」时才算（roomServer 不为空才有
   peerAddresses）。可这些地址本来就存在硬盘上（pet-room-data.json），
   房间关了照样在。现在没开房也直接读存档 —— 不然一关房，
   这条最可靠的线索就没了。 */
function peerHosts() {
  // 开着房就问活着的服务端；没开房就读上次存下的那份
  if (roomServer) return roomServer.peerAddresses();
  try {
    const dataFile = roomFile.replace(/\.json$/, '-data.json');
    const d = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    if (d && Array.isArray(d.peers)) {
      return d.peers.filter((x) => typeof x === 'string' && x);
    }
  } catch {}
  return [];
}

function scanSubnets() {
  const cfg = loadRoomCfg();
  const manual = Array.isArray(cfg.extraSubnets)
    ? cfg.extraSubnets.map((x) => String(x || '').trim()).filter(Boolean)
    : [];
  const knownHosts = parseRemembered(knownRooms()).map((it) => it.host);
  return extraSubnets({
    own: lanAddresses(),
    knownHosts,
    peers: peerHosts(),
    manual,
  });
}

/* ============================================================
   远程聊天（桌宠之间靠邮箱互相发消息）
   ============================================================
   每只桌宠绑一个邮箱。你发给朋友，其实是让邮箱发一封信出去；
   朋友的桌宠每隔一会儿去自己邮箱里收一次，收到就在头顶冒出来。
   收发邮件的底层在 email.js 里，这里管「配置 / 定时收 / 发 / 存记录」。 */

const mailFile = path.join(app.getPath('userData'), 'pet-mail.json');
const MAIL_POLL_MS = 15000;      // 每 15 秒去看一眼有没有新信
const MAIL_KEEP = 300;           // 收件箱 / 发件箱各最多留 300 条
const BUBBLE_MS = 5000;          // 新消息在头顶冒 5 秒就收

// 配置和消息记录都存这一个文件
function loadMail() {
  const readOne = (f) => {
    try {
      const d = JSON.parse(fs.readFileSync(f, 'utf8'));
      return d && typeof d === 'object' && !Array.isArray(d) ? d : null;
    } catch { return null; }
  };
  // 主文件坏了就读备份。宁可读到旧一点，也别当成「一封都没有」。
  return readOne(mailFile) || readOne(mailFile + '.bak') || {};
}
function saveMail(patch) {
  try {
    const next = { ...loadMail(), ...patch };
    // 先写临时文件，再留一份备份，最后整体替换。
    // 直接写的话，万一写到一半程序被关掉（比如强制结束进程），
    // 收件箱文件会坏掉，所有聊天记录就都读不出来了。
    const tmp = mailFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(next));
    try { if (fs.existsSync(mailFile)) fs.copyFileSync(mailFile, mailFile + '.bak'); } catch {}
    fs.renameSync(tmp, mailFile);
  } catch {}
}

// 对外的配置（不把授权码发给界面，省得明文到处跑）
function mailCfg() {
  const d = loadMail();
  return d.cfg && typeof d.cfg === 'object' ? d.cfg : {};
}
function mailPublicCfg() {
  const c = mailCfg();
  return {
    address: c.address || '',
    hasPass: !!c.pass,
    servers: c.servers || null,
    popHost: (c.pop && c.pop.host) || '',
    popPort: (c.pop && c.pop.port) || 995,
    smtpHost: (c.smtp && c.smtp.host) || '',
    smtpPort: (c.smtp && c.smtp.port) || 465,
  };
}
function mailState() {
  const d = loadMail();
  return {
    on: !!(mailCfg().address && mailCfg().pass),
    address: mailCfg().address || '',
    inbox: d.inbox || [],
    sent: d.sent || [],
    unread: (d.inbox || []).filter((m) => !m.read).length,
    lastError: d.lastError || '',
    lastCheck: d.lastCheck || 0,
    paused: !!d.authStopped,     // 因为登录失败，收信暂时停了（改好设置会自动恢复）
  };
}

// 把「谁发来的」转成一个好认的名字
function mailDisplayName(m) {
  if (m.fromName) return m.fromName;
  const at = String(m.from || '').indexOf('@');
  return at > 0 ? m.from.slice(0, at) : (m.from || '有人');
}

/* 每隔 15 秒去邮箱里看看有没有新信。
   只把「小宠物发出来的」信放进收件箱；服务器上的信一律不删。 */
let mailTimer = null;
let mailBusy = false;

function mailStart() {
  mailStop();
  const c = mailCfg();
  if (!c.address || !c.pass || !c.pop) return;
  saveMail({ authStopped: false });   // 重新开始收信，清掉「因登录失败而暂停」的标记
  // 不再在启动时筛一遍收件箱 —— 那等于拿「标题像不像」去删用户已经收到的记录，
  // 宁可多留一条，也不能误删。
  mailTimer = setInterval(mailPoll, MAIL_POLL_MS);
  setTimeout(mailPoll, 1500);        // 刚设置好，马上先收一次
}
function mailStop() {
  if (mailTimer) { clearInterval(mailTimer); mailTimer = null; }
}

async function mailPoll() {
  if (mailBusy) return;
  const c = mailCfg();
  if (!c.address || !c.pass || !c.pop) return;
  mailBusy = true;
  try {
    const d = loadMail();
    const seen = new Set(d.seen || []);
    // 好友名单：邮箱地址 → 备注名（没备注就用空字符串）
    const friendMap = new Map();
    for (const f of (d.friends || [])) {
      const email = String((f && f.email) || f || '').trim().toLowerCase();
      if (email) friendMap.set(email, String((f && f.name) || '').trim());
    }

    const got = await mail.pop3Fetch(
      { host: c.pop.host, port: c.pop.port, secure: c.pop.secure !== false, user: c.address, pass: c.pass },
      { skipUids: [...seen], limit: 30 }   // 不删服务器上的信，uid 去重就够了
    );

    /* 先把这一轮收到的整理好，等会儿再合并进收件箱。
       只认「小宠物发出来的」信（带 X-Pak-Buddy 戳），
       账单、广告、验证码不进收件箱。
       注意：好友名单只管显示名，不再用来丢信 ——
       以前不在名单里的一律扔掉，等把对方加成好友时信早就没了。 */
    const fresh = [];
    for (const m of got) {
      seen.add(m.uid);
      // 认两个标记：发信时盖的戳，或者老版本用的固定标题
      const isPet = m.pak || String(m.subject || '').trim() === 'Pak Buddy 消息';
      if (!isPet) continue;
      const from = String(m.from || '').toLowerCase();
      const remark = friendMap.get(from) || '';
      fresh.push({
        id: 'i' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
        uid: m.uid,
        from: m.from,
        fromName: remark || mailDisplayName(m),
        subject: m.subject,
        text: m.text,
        // 按信自己的发送时间排序，而不是收信时间
        at: m.dateTs || Date.now(),
        read: false,
      });
    }

    /* 重新读一遍文件再合并。
       收信要花几秒，这期间用户可能删了消息、标了已读、或者清空了收件箱，
       拿开头那份旧数据写回去会把这些操作冲掉。 */
    const cur = loadMail();
    const inbox = Array.isArray(cur.inbox) ? cur.inbox.slice() : [];
    const have = new Set(inbox.map((x) => x && x.uid).filter(Boolean));
    let added = 0;
    for (const m of fresh) {
      if (have.has(m.uid)) continue;     // 同一封信只收一次
      inbox.push(m);
      have.add(m.uid);
      added++;
    }
    inbox.sort((a, b) => (a.at || 0) - (b.at || 0));
    while (inbox.length > MAIL_KEEP) inbox.shift();

    // 编号也合并一下：这期间别人可能刚存过
    const seenAll = new Set([...(cur.seen || []), ...seen]);
    saveMail({ seen: [...seenAll].slice(-5000), inbox, lastError: '', lastCheck: Date.now() });

    if (added) {
      mailSendToWin('mail:update', mailState());
      // 在头顶冒一下最新那条（冒 5 秒就收）
      const last = inbox[inbox.length - 1];
      petBubble(`${last.fromName}：${(last.text || '').slice(0, 60)}`, BUBBLE_MS);
    }
  } catch (err) {
    const msg = String(err && err.message || err);
    saveMail({ lastError: msg, lastCheck: Date.now() });
    mailSendToWin('mail:update', mailState());
    // 登录被拒（授权码不对 / 没开服务）时，别再每 15 秒去撞一次——
    // 那样只会触发服务器的「登录太频繁」限制，越试越锁死。
    // 停下来，等用户改好设置（改设置会重新启动收信）。
    if (err && err.authFailed) {
      mailStop();
      saveMail({ authStopped: true });
    }
  } finally {
    mailBusy = false;
  }
}

/* 让宠物在头顶说一句话（复用游戏那套气泡）。
   注意顺序：先把内容发过去，再触发动作。
   反过来的话，界面一收到动作就立刻去读内容，那时内容还没到，
   读到的会是上一条（第一条则读到空），头顶就冒不出这句话。 */
function petBubble(text, ms) {
  if (win && !win.isDestroyed()) {
    win.webContents.send('pet:mailText', { text, ms: ms || BUBBLE_MS });
    win.webContents.send('pet:action', 'mailSay');
  }
}

function mailSendToWin(channel, payload) {
  if (mailWin && !mailWin.isDestroyed()) mailWin.webContents.send(channel, payload);
}

// 发一条消息给某个邮箱地址
async function mailSend({ to, text }) {
  const c = mailCfg();
  if (!c.address || !c.pass || !c.smtp) return { ok: false, error: '还没设置邮箱' };
  const dest = String(to || '').trim();
  if (!dest || dest.indexOf('@') < 0) return { ok: false, error: '收件人邮箱不对' };
  const body = String(text || '').trim();
  if (!body) return { ok: false, error: '还没写内容' };

  try {
    await mail.smtpSend(
      { host: c.smtp.host, port: c.smtp.port, secure: c.smtp.secure !== false, user: c.address, pass: c.pass },
      { to: dest, subject: 'Pak Buddy 消息', text: body }
    );
    const d = loadMail();
    const sent = d.sent || [];
    sent.push({ id: 's' + Date.now() + '-' + Math.random().toString(36).slice(2, 8), to: dest, text: body, at: Date.now() });
    while (sent.length > MAIL_KEEP) sent.shift();
    saveMail({ sent });
    mailSendToWin('mail:update', mailState());
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
}

// 本机在局域网里的地址，开完房间要显示给房主看。
// 一台电脑可能插着网线又连着 Wi-Fi，会有好几个地址；全给出去，
// 别人试哪个能连上就用哪个。第一个是优先推荐的。
function lanAddresses() {
  const nets = os.networkInterfaces();
  const cands = [];
  for (const list of Object.values(nets)) {
    for (const n of list || []) {
      if (n.family !== 'IPv4' || n.internal) continue;
      if (n.address.startsWith('169.254.')) continue;    // 没连上的网卡
      if (cands.includes(n.address)) continue;
      cands.push(n.address);
    }
  }
  // 172.16 / 192.168 / 10. 这些是内网地址，排前面
  const priv = cands.filter((a) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a));
  const rest = cands.filter((a) => !priv.includes(a));
  return [...priv, ...rest];
}
function lanAddress() {
  return lanAddresses()[0] || '127.0.0.1';
}

/* ---------- 用过的头像 ----------
   读写逻辑在 chatroom.js 里（能单独测），这里只管存哪个文件。 */
const avatarFile = path.join(app.getPath('userData'), 'pet-avatars.json');

/* ---------- 多房间会话 ----------
   以前整个程序只认一间房：一个客户端、一个服务端、一条轮询。
   现在可以同时进好几间（界面用标签页切换），所以每间房是一个「会话」，
   自己带着客户端、好友名单、未读数、轮询。

   自己开的房间仍然只允许一间 —— 开两间要抢端口、还要各存一份数据，
   不值当。能同时进多间，指的是进别人的房。

   activeKey 是界面上正在看的那一间。老的调用不带房间号时，
   默认都作用在这一间上，大部分地方就不用改。 */
const MAX_ROOMS = 6;
const rooms = new Map();       // 房间地址 → 会话
let activeKey = '';
let roomServer = null;         // 自己开的房间（没开就是 null）

function roomKeyOf(url) {
  return String(url || '').trim().replace(/\/+$/, '').toLowerCase();
}

function activeSession() {
  return rooms.get(activeKey) || null;
}

/* 按房间号找会话，不传就是现在正看着的那间。
   界面上的消息、发图片、加好友都带上房间号 —— 同时开着几间时，
   不带的话就会发错房。 */
function sessionFor(key) {
  return key ? (rooms.get(roomKeyOf(key)) || null) : activeSession();
}

/* 当前房间的客户端。没连上、或者已经掉线就返回 null ——
   老代码到处都是 `if (!roomClient || !roomClient.token)`，这里保持一样的语义。 */
function activeClient() {
  const s = activeSession();
  return (s && s.client && s.client.token) ? s.client : null;
}

/* 任意一间连着的房。串门那条「借聊天室」的老路用它：只要有一间房能
   把消息送到对方那儿就行，不一定是界面上正在看的那间。 */
function anyClient() {
  for (const s of rooms.values()) if (s.client && s.client.token) return s.client;
  return null;
}

function roomSendToWin(channel, payload) {
  if (roomWin && !roomWin.isDestroyed()) roomWin.webContents.send(channel, payload);
}

function roomIsVisible() {
  return !!(roomWin && !roomWin.isDestroyed() && roomWin.isVisible());
}

/* 所有房间里没看过的消息加起来，给桌宠头上的小红点用。 */
function roomUnreadTotal() {
  let n = 0;
  for (const s of rooms.values()) n += s.unread || 0;
  return n;
}

function pushRoomBadge() {
  const payload = {
    total: roomUnreadTotal(),
    rooms: [...rooms.values()].map((s) => ({
      key: s.key, name: s.name || s.client.base, unread: s.unread || 0,
    })),
    visible: roomIsVisible(),
  };
  if (win && !win.isDestroyed()) win.webContents.send('room:badge', payload);
  return payload;
}

// 房间状态：自己开没开、连没连上、在线都有谁
function roomState() {
  const s = activeSession();
  const c = s ? s.client : null;
  const inRoom = !!(c && c.token);
  return {
    hosting: !!(s && s.hosting),
    connected: inRoom,
    user: c ? c.user : '',
    avatar: c ? (c.avatar || '') : '',
    roomName: s ? (s.name || '') : (loadRoomCfg().roomName || ''),
    host: c ? c.base : '',
    users: s ? (s.users || []) : [],
    // 好友和待处理的申请。房主直接问本机服务端，成员等下一次轮询推过来。
    friends: s ? s.social.friends : [],
    requests: s ? s.social.requests : [],
    lan: lanAddress(),
    lanList: lanAddresses(),
    port: roomServer ? roomServer.port : (Number(loadRoomCfg().port) || 47800),
    lastRoom: loadRoomCfg().lastRoom || '',
    lastName: loadRoomCfg().lastName || '',
    // 连过的地址：界面上单列一块，搜不到的时候还能点它直接连
    knownRooms: knownRooms(),
    // 搜索时会顺带扫的隔壁网段（x.y.z. 结尾），界面显示出来让人知道扫了哪
    extraSubnets: scanSubnets(),
    // 用户自己填的那几个（和上面不同：上面还包括从连过的人身上学到的）
    manualSubnets: Array.isArray(loadRoomCfg().extraSubnets) ? loadRoomCfg().extraSubnets : [],
    avatarHistory: loadAvatars(avatarFile),
    // 同时进着的房间。界面按这个画标签页，带未读数。
    rooms: [...rooms.values()].map((x) => ({
      key: x.key,
      name: x.name || x.client.base,
      url: x.client.base,
      user: x.client.user,
      hosting: !!x.hosting,
      connected: !!(x.client && x.client.token),
      unread: x.unread || 0,
      error: x.error || '',
      users: (x.users || []).length,
      active: x.key === activeKey,
    })),
    active: activeKey,
    hidden: !roomIsVisible(),
  };
}

/* ---------- 好友本 ----------
   聊天室的好友存在房主电脑上，房间一关就看不到。
   这里在本机留一份，房间关了、程序重启了，好友还在，
   云养宠串门和右键菜单的好友列表都读这一份。 */
const friendFile = path.join(app.getPath('userData'), 'pet-friends.json');
let friendBook = friends.loadBook(friendFile);
let friendDirty = false;         // 有没有还没写盘的变化

/* 好友本变了。同一个人的地址可能连着来好几条（他换网卡、反复喊话），
   所以先攒一会儿再写盘，不要每来一条就写一次文件。 */
let friendSaveTimer = null;
function markFriendBook() {
  friendDirty = true;
  if (friendSaveTimer) return;
  friendSaveTimer = setTimeout(() => {
    friendSaveTimer = null;
    saveFriendBook();
  }, 800);
}

/* 马上写盘。加好友、删好友是用户亲手点的，不能等那 800 毫秒 ——
   程序这时候被关掉，好友就白加了。 */
function saveFriendBook() {
  if (friendSaveTimer) { clearTimeout(friendSaveTimer); friendSaveTimer = null; }
  friendDirty = false;
  friends.saveBook(friendFile, friendBook);
}

/* ---------- 本机身份 ----------
   一对钥匙：私钥只在这台电脑上，公钥可以随便给。
   串门时对方拿公钥验一下签名，才知道真的是你，不是别人冒名。 */
const identityFile = path.join(app.getPath('userData'), 'pet-identity.json');
const myIdentity = identity.loadOrCreate(identityFile);

/* 我对外叫什么。好友是按名字认人的，所以用「在聊天室里用的那个名字」；
   从没进过房间就用上次的名字，再没有就随便给一个。 */
function myPetName() {
  const c = anyClient();
  return (c && c.user) || loadRoomCfg().lastName || '我';
}

/* 拿某个人的公钥去验签。
   认人只按名字：名字必须是好友本里的人，而且他报上来的公钥得和记着的那把一致。
   名字对、公钥不对 → 直接不认（有人拿同名冒充）。

   公钥只从聊天室来，不从「路上听见谁喊」来。
   原因：喊话是自说自话，谁都能喊一句「我是小明」；而聊天室那边，
   人要先用账号密码登进去，服务器给的公钥才算数。
   所以新版本第一次用之前，两个人得一起进一次聊天室 —— 那一下就互相记上了。
   没有公钥的一律不认，宁可退回聊天室那条路，也不给冒名留空子。 */
function friendKeyFor(name, pub) {
  const e = friends.get(friendBook, name);
  if (!e || !e.key) return '';
  return e.key === pub ? e.key : '';
}

/* 某间房报回来的好友名单，并进本机好友本。
   session 不传就当成「现在正在看的这间」。 */
function applySocial(d, session) {
  if (!d) return;
  const s = session || activeSession();
  if (!s) return;
  if (Array.isArray(d.friends)) s.social.friends = d.friends;
  if (Array.isArray(d.requests)) s.social.requests = d.requests;
  // 房间里的好友并进本机好友本。只加不删：
  // 房间数据被清过、或者临时没连上，都不该把本机的好友抹掉。
  const room = s.client ? s.client.base : '';
  if (friends.mergeRoomFriends(friendBook, s.social.friends, room)) {
    markFriendBook();
  }
  pushFriends();
}

/* ---------- 换房间自动补加好友 ----------
   好友关系是存在「每间房服务器」上的（房主那台电脑的 pet-room-data.json），
   所以进了另一间房，那边的名单是空的 —— 明明是老好友，却要重新加一遍。
   本机好友本里其实一直记着他，这里就拿它来补：进房、或者有人上线时，
   只要「本机好友本里有他 + 他也在这间房在线」，就自动加成本房间的好友。

   两道保险，不能省：
     1) 先查这间房里这个人的公钥，必须和好友本里记的那把一模一样。
        名字可以重名，公钥才是身份 —— 不核对的话，别人在这间房注册个
        同名账号，就能顶替你好友的位置。
     2) 好友本里没有公钥的老好友不自动加（没法核对），还是手动加；
        你亲手删过的人也不加（friends.isBlocked），否则删了又自动回来。
   每个人只试一次，失败（比如对方刚下线）不反复重试，免得每轮轮询都打接口。 */
async function autoAddRoomFriends(session) {
  const s = session;
  if (!s || !s.client || !s.client.token) return 0;
  const c = s.client;
  if (!s.autoAddTried) s.autoAddTried = new Set();
  if (s.autoAdding) return 0;

  const already = new Set((s.social.friends || []).map((f) => f && f.name));
  // 先把「这轮要试谁」挑出来，再一个个问。挑的时候都是本机已有的判断，不打接口。
  const todo = [];
  for (const u of (s.users || [])) {
    const name = u && u.name;
    if (!name || name === c.user || already.has(name)) continue;
    if (s.autoAddTried.has(name)) continue;
    const e = friends.get(friendBook, name);
    if (!e || !e.key) continue;                         // 不是本机好友，或者没对过钥匙
    if (friends.isBlocked(friendBook, name)) continue;  // 我亲手删过，别再自动加回来
    todo.push({ name, key: e.key });
  }
  if (!todo.length) return 0;

  s.autoAdding = true;
  let added = 0;
  try {
    for (const { name, key } of todo) {
      // 每试一个人之前都确认还在这间房、还是这个连接 —— 中途换房/退房就停
      if (rooms.get(s.key) !== s || s.client !== c) break;
      s.autoAddTried.add(name);
      try {
        /* 排队期间可能刚被删掉（挑选名单和真正发请求之间隔着几次网络往返）。
           拉黑是同步写在内存里的，所以这里再核一次就能挡住。 */
        if (friends.isBlocked(friendBook, name)) continue;
        const who = await c.pubOf(name);
        if (!who || who.pub !== key) continue;   // 同名但不是同一个人，不加
        // 查公钥又等了一次网络，发请求前最后再核一遍
        if (friends.isBlocked(friendBook, name)) continue;
        const d = await c.addFriend(name);
        applySocial(d, s);
        added++;
      } catch {}
    }
  } finally {
    s.autoAdding = false;
  }
  if (added) {
    saveFriendBook();
    pushFriends();
    // 马上告诉聊天室窗口，别等下一轮轮询（那要等二十多秒）——
    // 补加完，好友名单和在线名单里的「+」应该立刻消失。
    roomSendToWin('room:update', {
      room: s.key,
      messages: [],
      users: s.users || [],
      friends: s.social.friends,
      requests: s.social.requests,
    });
    console.log(`[好友] 在这间房自动补加了 ${added} 位老朋友`);
  }
  return added;
}

/* 好友本 + 各个房间里谁在线，合成一份给界面用的名单。
   online 是「和我在同一间聊天室、并且在线」——现在同时可能进着好几间，
   哪一间里在线都算。
   reachable 是「他家的门开着」—— 只要开着桌宠就会隔几秒喊一声，
   听见了就能直接串门，不用两个人在同一个房间里。
   canVisit = 两条路有一条通就行。 */
function friendStateForUi() {
  const online = new Set();
  let inRoom = false;
  let myUser = '';
  let roomName = '';
  for (const s of rooms.values()) {
    if (!(s.client && s.client.token)) continue;
    inRoom = true;
    if (!myUser) myUser = s.client.user;
    if (!roomName && s.name) roomName = s.name;
    for (const f of (s.social.friends || [])) if (f && f.online) online.add(f.name);
  }
  return {
    friends: friends.list(friendBook).map((f) => {
      const reachable = !!f.fresh;
      return {
        ...f,
        online: online.has(f.name),
        reachable,
        // 串门有两条路：同一个房间里在线，或者他家门开着
        canVisit: reachable || online.has(f.name),
        via: reachable ? 'door' : (online.has(f.name) ? 'room' : ''),
        inRoom,
      };
    }),
    allowVisit: !!friendBook.allowVisit,
    roomName: roomServer ? roomServer.name : (roomName || loadRoomCfg().roomName || ''),
    inRoom,
    user: myUser,
    myName: myPetName(),
    myPub: myIdentity.pub,
    myFp: myIdentity.fp,
    doorPort: petDoor ? petDoor.port : 0,
  };
}

function pushFriends() {
  const st = friendStateForUi();
  for (const w of [vpetWin, roomWin, win]) {
    if (w && !w.isDestroyed()) w.webContents.send('friends:changed', st);
  }
  if (vpetWin && !vpetWin.isDestroyed()) pushVpetSocial();
  return st;
}

/* 长轮询循环：一直挂着问服务器「有新消息吗」，
   有就推给窗口，没有就等 25 秒再来一轮。
   每间房各跑各的，互不耽误。 */
async function roomPollLoop(session) {
  const s = session || activeSession();
  if (!s || s.polling) return;
  s.polling = true;
  try {
    while (s.client && s.client.token && rooms.get(s.key) === s) {
      // 记下这一轮问的是哪个连接。中途要是换了房间，回来的结果就不算数了。
      const c = s.client;
      try {
        const d = await c.poll();
        if (s.client !== c || rooms.get(s.key) !== s) continue;   // 换房间了，这轮作废
        c.cursor = d.cursor || c.cursor;
        // 更新提示只看正在看的这间：别的房间有新版本不该弹横幅
        if (s.key === activeKey) applyUpdateInfo(d.update);
        applySocial(d, s);
        s.users = d.users || s.users;
        s.error = '';
        // 老朋友要是这会儿才上线，也补上。自己会去重，没得补就直接返回。
        if (s.users && s.users.length) autoAddRoomFriends(s);
        // 只数「别人说的」：自己发出去的消息不该算成没看过的
        const mine = c.user;
        const fromOthers = (list) => (list || []).filter((m) => m && m.from !== mine).length;
        const fresh = fromOthers(d.messages) + fromOthers(d.dms);
        // 窗口开着、看的正是这间，才算「看过了」；否则记成未读，桌宠头上冒红点
        const before = s.unread;
        if (!(roomIsVisible() && s.key === activeKey)) s.unread += fresh;
        // 正在看着这间：之前攒下的未读这时候也算看过了，清掉
        else s.unread = 0;
        roomSendToWin('room:update', {
          room: s.key,
          messages: d.messages || [],
          dms: d.dms || [],
          users: d.users || [],
          friends: s.social.friends,
          requests: s.social.requests,
        });
        // 未读数变了才推：光看「这轮有没有新消息」不够 ——
        // 窗口刚打开、把攒下的未读清零那一轮，其实一条新消息都没有。
        if (s.unread !== before) pushRoomBadge();
        // 有宠物来串门了
        for (const v of (d.visits || [])) handleVisit(v);
      } catch (err) {
        // 是旧连接报的错（比如原来那间房已经散了），忽略，接着问新房间
        if (s.client !== c || rooms.get(s.key) !== s) continue;
        // 真的是这间房掉线了，告诉窗口一声，然后停下
        s.error = String(err && err.message || err);
        roomSendToWin('room:update', { room: s.key, messages: [], users: [], error: s.error });
        pushRoomBadge();
        break;
      }
    }
  } finally {
    s.polling = false;
  }
}

/* 把一间房收干净：停轮询、退出登录、从表里拿掉。 */
async function dropRoom(key) {
  const s = rooms.get(key);
  if (!s) return false;
  rooms.delete(key);
  s.dead = true;                 // 轮询循环看到这个就不接着问了
  if (s.hosting) {
    // 房主自己关了这间，端口也跟着收掉
    if (roomServer) { roomServer.stop(); roomServer = null; }
    roomUpdate = null;
    pushUpdate();
  }
  if (s.client) {
    const c = s.client;
    s.client = null;
    try { await c.leave(); } catch {}
  }
  if (activeKey === key) activeKey = rooms.size ? [...rooms.keys()][0] : '';
  pushRoomBadge();
  return true;
}

/* roomName 是「房间名」（别人搜到的名字），myName 是「你自己的名字」（聊天时显示）。
   这两个是分开的：房间可以叫「闲聊群」，你自己的名字照样能叫「小明」。 */
async function roomStartHost(roomName, port, avatar, myName) {
  if (roomServer) return { ok: true, state: roomState() };
  // 自己开的房也算一间会话，跟进的房走同一套代码
  const srv = new RoomServer({
    name: roomName || 'Pak 聊天室',
    port: Number(port) || DEFAULT_PORT,
    file: roomFile.replace(/\.json$/, '-data.json'),
    imgDir: path.join(app.getPath('userData'), 'room-img'),
    // 房主往这个文件夹丢安装包，房间里的人就能直接更新
    updateDir,
    // 房里有人说话 / 进出，就推给窗口（房主自己也看得到）
    onEvent: (ev) => {
      const key = roomKeyOf(`http://127.0.0.1:${srv.port}`);
      if (ev && ev.type === 'message') {
        // 只负责「马上推到界面上」，不在这里数未读 ——
        // 房主自己也走长轮询，轮询那边会数一次；这里再数就成双份了。
        roomSendToWin('room:update', { room: key, messages: [ev.msg], users: srv.users() });
      } else if (ev && ev.type === 'dm') {
        // 私聊只有收发双方该看到。这里判断一下是谁的那条，
        // 不是房主本人的就别推给他 —— 房主不该看得到别人的悄悄话。
        const s = rooms.get(key);
        const me = s && s.client ? s.client.user : '';
        const m = ev.msg;
        if (m && me && (m.from === me || m.to === me)) {
          roomSendToWin('room:update', { room: key, messages: [], dms: [m], users: srv.users() });
        }
      }
    },
  });
  try {
    await srv.start();
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
  roomServer = srv;
  // 记的是「你自己的名字」，不是房间名 —— 这两个容易混，混了下次进来
  // 名字那一栏就会填成房间名。
  saveRoomCfg({ port: srv.port, roomName: srv.name, lastName: myName || '房主' });
  rememberAvatar(avatarFile, avatar);
  // 房主自己也当成「连进这个房间的人」，走同一套逻辑 ——
  // 这样房主和成员看到的东西完全一样，不用两套代码。
  const r = await roomJoin(`http://127.0.0.1:${srv.port}`, myName || '房主', '', 'host', avatar);
  if (!r.ok) {
    // 自己都没进去，房间留着也没用，收掉，别让端口一直占着
    roomStopHost();
    return { ok: false, error: r.error };
  }
  const s = rooms.get(roomKeyOf(`http://127.0.0.1:${srv.port}`));
  if (s) s.hosting = true;
  return { ok: true, state: roomState() };
}

function roomStopHost() {
  if (!roomServer) return;
  const port = roomServer.port;
  roomServer.stop();
  roomServer = null;
  // 房主的那间会话跟着收掉（它本来就是本机 127.0.0.1 那间）
  dropRoom(roomKeyOf(`http://127.0.0.1:${port}`));
}

/* 进一间房。已经进着的不会重进，只把它切到前面来 ——
   用户从搜索列表点自己已经在的房，不该把连接断开重来。 */
async function roomJoin(url, name, pass, mode, avatar) {
  const base = String(url || '').trim().replace(/\/+$/, '');
  const key = roomKeyOf(base);
  const existing = rooms.get(key);
  if (existing && existing.client && existing.client.token) {
    activeKey = key;
    existing.unread = 0;
    pushRoomBadge();
    return { ok: true, state: roomState(), reused: true };
  }
  // 房间数有上限：太多条轮询会一直挂着，占资源也看不出谁是谁
  if (rooms.size >= MAX_ROOMS) {
    return { ok: false, error: `同时最多进 ${MAX_ROOMS} 间房，先退一间再进` };
  }

  const c = new RoomClient(base);
  let d;
  let info = null;
  try {
    // /hello 是唯一会告诉我们「这间房叫什么名字」的地方，
    // /login、/register、/host 都不带房间名 —— 标签页上要用它。
    info = await c.hello();
    // 顺手把本机公钥报上去：加好友时对方会拿到它，以后串门直接敲门时用来验签
    if (mode === 'register') d = await c.register(name, pass, avatar, myIdentity.pub);
    else if (mode === 'host') d = await c.hostAuth(name, avatar, myIdentity.pub);
    else d = await c.login(name, pass, avatar, myIdentity.pub);
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }

  const session = {
    key,
    name: (info && info.name) || '',
    client: c,
    hosting: mode === 'host',
    social: { friends: [], requests: [] },
    users: (d && d.users) || [],
    unread: 0,
    error: '',
    polling: false,
    dead: false,
  };
  rooms.set(key, session);
  activeKey = key;
  applySocial(d, session);        // 登录时服务器就把好友名单一起给了
  saveRoomCfg({ lastRoom: base, lastName: name });
  // 登录成功才记账号：密码打错的话不该被记住
  saveRoomLogin(base, name, pass);
  rememberRoom(base);      // 连成功过就记住，以后自动搜索能跨网段找到它
  // 进房间可能换了个名字，喊话要跟着改成新名字，不然好友认不出是谁
  syncPetDoorName();
  rememberAvatar(avatarFile, avatar);   // 用过的头像记下来，下次直接点
  if (key === activeKey) checkRoomUpdate();   // 一进来就看这间房有没有新版本
  // 本机好友本里的老朋友，这间房要是还没有，就自动补上 ——
  // 不然换一间房就得重新加一遍。不 await：别让进房等在这上面。
  autoAddRoomFriends(session);
  roomPollLoop(session);
  pushRoomBadge();
  return { ok: true, state: roomState() };
}

/* 退房。不传 key 就退现在正看着的那间。 */
async function roomLeave(key) {
  const k = key ? roomKeyOf(key) : activeKey;
  if (!k || !rooms.has(k)) {
    pushRoomBadge();
    return { ok: true, state: roomState() };
  }
  const s = rooms.get(k);
  if (s.hosting) {
    roomStopHost();      // 房主退房 = 房间散了，端口收掉
  } else {
    await dropRoom(k);
  }
  // 离开房间就不再是「这间房的人」了，更新提示跟着撤掉
  if (k === activeKey) {
    roomUpdate = null;
    pushUpdate();
  }
  // 来串门的宠物不跟着房间走：房间散了，客人还在客厅里坐着。
  pushFriends();
  pushVpet();
  return { ok: true, state: roomState() };
}

/* 切换正在看的房间。标签页点一下就调这个。 */
function roomSwitch(key) {
  const k = roomKeyOf(key);
  if (!rooms.has(k)) return { ok: false, error: '这间房已经不在列表里了', state: roomState() };
  activeKey = k;
  rooms.get(k).unread = 0;
  pushRoomBadge();
  return { ok: true, state: roomState() };
}

/* ============================================================
   局域网更新
   ------------------------------------------------------------
   房主那台电脑把新安装包丢进 userData\update 文件夹，房间就自动
   变成「更新源」：连在这间房的人进来时比对一下版本号，发现自己旧了
   就在聊天室顶上挂一条横幅，点一下就从房主那儿把安装包下下来，
   下完自动拉起安装程序、自己退出。
   不联网、不要服务器、不用账号 —— 全走已有的这条局域网连接。 */
const updateDir = path.join(app.getPath('userData'), 'update');
const updateDownDir = path.join(app.getPath('userData'), 'update-download');

// 当前这间房提供的更新。没有就是 null。
let roomUpdate = null;
// 这次已经提示过哪个版本了。同一个版本只弹一次，别每 25 秒唠叨一遍。
let updateTold = '';
// 下载进度：{ busy, got, total, version, error }
let updateDl = { busy: false, got: 0, total: 0, version: '', error: '' };

function pushUpdate() {
  const payload = {
    current: app.getVersion(),
    available: roomUpdate ? roomUpdate.version : '',
    size: roomUpdate ? roomUpdate.size : 0,
    dir: updateDir,
    dl: { ...updateDl },
  };
  roomSendToWin('update:state', payload);
  return payload;
}

// 让宠物在头顶说一句（有新版的时候提醒一下）
function sayBubble(text) {
  if (win && !win.isDestroyed()) {
    win.webContents.send('pet:gameText', text);
    win.webContents.send('pet:action', 'gameSay');
  }
}

/* 服务器报回来的版本信息，比一下本机旧不旧。
   up 是 { version, size } 或者 null。每轮轮询都会带回来一份，
   所以房主中途把安装包丢进文件夹，别人下一轮就知道了，不用重进房间。 */
function applyUpdateInfo(up) {
  const next = up && up.version && cmpVer(up.version, app.getVersion()) > 0
    ? { version: up.version, size: Number(up.size) || 0 }
    : null;
  const changed = (next ? next.version : '') !== (roomUpdate ? roomUpdate.version : '');
  roomUpdate = next;
  if (changed) pushUpdate();
  // 头一回发现新版本，让宠物在头顶说一句，不然横幅挂在聊天室里没人注意
  if (next && updateTold !== next.version) {
    updateTold = next.version;
    sayBubble(`有新版本 ${next.version} 啦，在聊天室里点一下就能更新`);
  }
  return roomUpdate;
}

/* 主动问一次（下载前确认版本用）。平时靠轮询顺带带回来，不用单独问。 */
async function checkRoomUpdate() {
  const c = activeClient();
  if (!c) {
    if (roomUpdate) { roomUpdate = null; pushUpdate(); }
    return null;
  }
  try {
    const d = await c.hello();
    if (activeClient() !== c) return null;      // 中途换了房间，这个结果不算数
    return applyUpdateInfo(d && d.update);
  } catch {
    return roomUpdate;   // 问不到就当没变，别把已有的提示抹掉
  }
}

/* 把安装包下到本机。下完返回文件路径，失败抛错。 */
async function downloadRoomUpdate() {
  if (updateDl.busy) throw new Error('正在下了，稍等一下');
  const c = activeClient();
  if (!c) throw new Error('还没连上房间');
  const up = await checkRoomUpdate();
  if (!up) throw new Error('这间房没有新版本');

  const dest = path.join(updateDownDir, `Pak Buddy-安装包-${up.version}.exe`);
  try { fs.mkdirSync(updateDownDir, { recursive: true }); } catch {}

  updateDl = { busy: true, got: 0, total: up.size || 0, version: up.version, error: '' };
  pushUpdate();

  let lastPush = 0;
  try {
    const r = await c.downloadUpdate(dest, (got, total) => {
      updateDl.got = got;
      if (total) updateDl.total = total;
      // 进度别每一小块都推一次，40 毫秒一刷就够了
      const now = Date.now();
      if (now - lastPush > 400) { lastPush = now; pushUpdate(); }
    });
    updateDl = { busy: false, got: r.bytes, total: r.bytes, version: up.version, error: '' };
    pushUpdate();
    return { ok: true, file: dest, version: up.version, bytes: r.bytes };
  } catch (err) {
    updateDl = { busy: false, got: 0, total: 0, version: up.version, error: String(err && err.message || err) };
    pushUpdate();
    // 下了一半的文件留着没用，删掉，下次重来
    try { fs.unlinkSync(dest); } catch {}
    throw err;
  }
}

/* 装：先把安装程序拉起来，然后自己退出 —— 不退出的话安装程序
   改不动正在运行的文件，会卡在「程序正在运行」那一步。 */
function runRoomUpdate(file) {
  const exe = String(file || '');
  if (!exe || !fs.existsSync(exe)) return { ok: false, error: '安装包不见了，重新下一次' };
  try {
    const { spawn } = require('child_process');
    // detached + unref：启动以后就不归我们管了，我们退出它照样跑
    const p = spawn(exe, [], { detached: true, stdio: 'ignore' });
    p.unref();
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
  // 给安装程序一点时间把自己拉起来，再退出，免得它以为我们还在跑
  setTimeout(() => { app.isQuitting = true; app.quit(); }, 900);
  return { ok: true };
}

// 老版本下下来没用上的安装包，开机清一次，别把硬盘堆满
function cleanOldDownloads(keep) {
  try {
    for (const n of fs.readdirSync(updateDownDir)) {
      const p = path.join(updateDownDir, n);
      if (keep && path.resolve(p) === path.resolve(keep)) continue;
      try { fs.unlinkSync(p); } catch {}
    }
  } catch {}
}

/* ============================================================
   宠物串门
   ------------------------------------------------------------
   好友的宠物来家里做客：只传一张「宠物名片」（种类 / 样子 / 名字 /
   第几阶段 / 心情），不传整份存档 —— 等级和亲密度是人家自己养的，
   不该在别人电脑上被改，也不该把两边的照顾算到一起。

   怎么走到对方家的：
     1) 每台开着桌宠的电脑自己开一扇「小门」，每 8 秒喊一声门牌号；
     2) 好友听见了就记进本机好友本，所以只要两边都开着桌宠、在同一个网里，
        不用开聊天室、不用进同一个房间，随时就能直接敲门；
     3) 实在听不到（比如对方防火墙挡了广播），只要你俩在同一个聊天室里，
        还能走聊天室那条老路。
   敲门带签名，对方用好友本里存的公钥验，验过了才收 —— 光知道名字没用。

   规矩：宠物只有「自己走过去」这一种走法。没有「把好友家的宠物叫过来」——
   那等于隔着一台电脑指挥别人家的宠物，主人根本没点过。
   而且同一只宠物同时只能在一边：在别人家做客的时候，它就不在家。

   串门消息不写盘，也不进聊天记录，房主也看不到。
   ============================================================ */
/* 屏幕上同时来几只：不设上限。
   以前是 3 只，第 4 只一来就把最早那只请回去。用户要的是「好友的宠物
   可以不限数量」，所以这里不再往外赶人 —— 界面那边会把整排一起缩小
   （视角拉远），人多就整体变小，都放得下。

   只留一个很高的兜底：万一有人（或者出了 bug）一直往里塞，
   不能让内存和界面无限涨。正常串门根本到不了这个数。 */
const MAX_VISITS_HARD = 60;

const activeVisits = new Map();    // 编号 → { id, from, pet, kind, at, stayMs }

/* 自家宠物现在在哪儿。null = 在家。
   { to, kind, at, stayMs } = 在好友 to 家做客。
   这是「同一只宠物不能同时在两个地方」的唯一依据：出门前看这里，
   在别人家就不许再送第二家；回来（玩够了 / 主人叫回来 / 对方送回来）才清掉。
   存盘 —— 程序重启以后不能以为它还蹲在家里，又送一次。 */
const tripFile = path.join(app.getPath('userData'), 'pet-vpet-trip.json');
let myTrip = loadTrip();
let tripTimer = null;

function loadTrip() {
  try {
    const d = JSON.parse(fs.readFileSync(tripFile, 'utf8'));
    const to = friends.cleanName(d && d.to);
    const kind = d && d.kind === 'wander' ? 'wander' : 'send';
    const at = Number(d && d.at) || 0;
    if (!to || !at) return null;
    const stayMs = Number(d && d.stayMs) || door.stayOf(kind);
    if (Date.now() - at >= stayMs) return null;   // 早该回来了
    return { to, kind, at, stayMs };
  } catch { return null; }
}

function saveTrip() {
  try {
    if (!myTrip) { try { fs.unlinkSync(tripFile); } catch {} return; }
    fs.writeFileSync(tripFile, JSON.stringify(myTrip));
  } catch {}
}

function tripLeftMs() {
  return myTrip ? Math.max(0, myTrip.stayMs - (Date.now() - myTrip.at)) : 0;
}

// 它回家了。text 是要不要冒个泡（叫回来的那句由调用方自己说，免得重复）
function endTrip(text) {
  if (!myTrip) return;
  myTrip = null;
  saveTrip();
  clearTimeout(tripTimer);
  tripTimer = null;
  pushVpetSocial();
  if (text) petBubble(text, 5000);
}

// 到点自己回家。和对方屏幕上「客人走了」用的是同一个时长，两边不会对不上
function startTripTimer() {
  clearTimeout(tripTimer);
  tripTimer = null;
  if (!myTrip) return;
  tripTimer = setTimeout(() => {
    const s = loadVpet();
    const who = s ? vpet.summary(s).name : '它';
    const where = myTrip ? myTrip.to : '';
    endTrip(`${who}从 ${where} 家回来啦`);
  }, tripLeftMs() + 50);
}

// 给界面用的「它现在在哪」
function tripForUi() {
  if (!myTrip) return null;
  return { to: myTrip.to, kind: myTrip.kind, at: myTrip.at, leftMs: tripLeftMs() };
}

// 把当前还在做客的宠物整理给界面
function visitList() {
  const now = Date.now();
  const out = [];
  for (const [id, v] of activeVisits) {
    const stay = Number(v.stayMs) || door.stayOf(v.kind);
    if (now - v.at >= stay) { activeVisits.delete(id); continue; }
    out.push({
      id,
      from: v.from,
      pet: v.pet,
      kind: v.kind || 'send',
      at: v.at,
      leftMs: stay - (now - v.at),
    });
  }
  return out.sort((a, b) => a.at - b.at);
}

function pushVisits() {
  const list = visitList();
  pushVpetSocial();
  return list;
}

/* 收到一条串门消息。只有三种，全是「对方家的宠物动了」：
     send   —— 他点了「去串门」，把他家宠物送过来了
     wander —— 他自己偷偷溜过来的，主人没点
     recall —— 主人点「叫回来」，要把在别人家做客的自家宠物收回去
   以前还有个 call（叫我们把他家宠物送过去），去掉了：
   那等于让别人隔着一台电脑指挥我家的宠物，我根本没点过。 */
/* 好友在我家对做客的那只做了点什么，捎回来一句话。
   只是通知：对方那边的数值一个字都没动，我这边也不动 ——
   别人家的宠物，该由它主人自己喂。
   字段是外面传进来的，显示到屏幕上之前先清一遍：截短、去掉换行。 */
function pokeLine(pet) {
  const p = pet && typeof pet === 'object' ? pet : {};
  const act = String(p.act || '');
  const who = String(p.name == null ? '' : p.name).replace(/[\r\n\t]/g, ' ').trim().slice(0, 10);
  if (act === 'feed') return `喂了${who || '你家那只'}一口好吃的`;
  if (act === 'water') return `给${who || '你家那只'}添了水`;
  if (act === 'beat') return `把${who || '你家那只'}揍了一顿`;
  return '';
}

function handleVisit(v) {
  if (!v || !v.from) return { ok: false, error: '没说是谁家的' };

  /* poke 落在「宠物主人」这里：好友在他家摸了我家那只，捎句话过来。
     不往 activeVisits 里塞 —— 它只是句话，不是一只宠物进来了。 */
  if (v.kind === 'poke') {
    const what = pokeLine(v.pet);
    if (!what) return { ok: false, error: '没说是做了什么' };
    petBubble(`${v.from} ${what}～`, 5000);
    return { ok: true };
  }

  /* bounce 落在「送出去的那一方」这里：对方说不收，他家没让我的宠物进门。
     得把我这边「它出门了」的记录撤掉，不然界面上一直挂着它在人家家。 */
  if (v.kind === 'bounce') {
    if (myTrip && myTrip.to === v.from) {
      const s = loadVpet();
      const who = s ? vpet.summary(s).name : '它';
      endTrip(`${v.from} 没让${who}进门，它回来了`);
    }
    return { ok: true };
  }

  /* 叫回来：对方说他家宠物在我这儿，现在要收回去。
     我这边只是把屏幕上那只撤掉 —— 宠物本来就是他的，他收走天经地义。 */
  if (v.kind === 'recall') {
    const gone = [];
    for (const [id, old] of activeVisits) {
      if (old.from === v.from) { gone.push(old); activeVisits.delete(id); }
    }
    if (!gone.length) return { ok: true };
    pushVisits();
    const who = gone[0].pet ? gone[0].pet.name : '宠物';
    petBubble(`${v.from} 把他家的${who}叫回去了`, 4500);
    return { ok: true };
  }

  // 送过来 / 自己溜过来：这两种都是「别人家的宠物到我家」
  if ((v.kind !== 'send' && v.kind !== 'wander') || !v.pet) return { ok: false, error: '没带宠物来' };
  if (!friendBook.allowVisit) {
    petBubble(`${v.from} 的宠物想过来串门，不过你关掉了这个功能。`, 5000);
    /* 明确回一句「我不收」。
       光靠这个返回值只够「直接敲门」那条路用 —— 走聊天室的话，
       宠物是排进房间队列的，我们这边说不收，人家那边收不到。
       所以再补一条 bounce（原路退回）：对方收到就把它记成在家了，
       界面上不会挂着一只「在别人家」其实根本没到的宠物。
       发不到也无所谓，本来就是尽力而为。 */
    sendBackTo(v.from).catch(() => {});
    return { ok: false, error: '对方关掉了「允许好友的宠物来串门」' };
  }

  // 同一只宠物短时间内重复发（比如网络重试），只留最新那条
  for (const [id, old] of activeVisits) {
    if (old.from === v.from && old.pet && old.pet.name === v.pet.name) activeVisits.delete(id);
  }
  // 不往外赶人（见 MAX_VISITS_HARD 的说明）；只有到那个离谱的兜底数才清
  while (activeVisits.size >= MAX_VISITS_HARD) {
    const first = [...activeVisits.keys()][0];
    activeVisits.delete(first);
  }

  const id = `${v.from}-${v.pet.name}-${Date.now()}`;
  activeVisits.set(id, {
    id, from: v.from, pet: v.pet, kind: v.kind,
    at: Date.now(), stayMs: door.stayOf(v.kind),
  });
  pushVisits();

  // 自己溜过来的和主人送过来的，说的话不一样 —— 主人送的那只他知道，
  // 偷偷跑来的这只他多半还不知道，得说清楚。
  const label = v.kind === 'wander'
    ? `${v.from} 的${v.pet.name}自己偷偷溜过来啦`
    : `${v.from} 的${v.pet.name}来串门啦`;
  petBubble(label, 6000);
  // 云养宠窗口开着就刷新一下；没开就先在头顶冒个泡，宠物等在那儿
  if (vpetWin && !vpetWin.isDestroyed()) {
    vpetWin.show();
    pushVpet();
  }
  return { ok: true };
}

/* 把自家宠物送到某个好友家。kind = 'send'（主人点的）或 'wander'（它自己溜出去的）。
   没有「把对方家的宠物叫过来」这个方向 —— 只送自己家的。

   先试「直接敲门」：只要听见过他家喊话、门牌还新鲜，就不需要聊天室。
   听不见（比如广播被防火墙挡了）再退回聊天室那条道，两边在同一个房间就行。 */
async function roomVisitSend(to, kind, petData) {
  const name = friends.cleanName(to);
  if (!name) return { ok: false, error: '要送给谁？' };
  const e = friends.get(friendBook, name);
  if (!e) return { ok: false, error: '这个不在你的好友本里' };

  const k = kind === 'wander' ? 'wander' : 'send';
  const s = petData || loadVpet();
  if (!s) return { ok: false, error: '你还没养宠物呢' };
  // 同一只宠物同时只能在一边。已经在别人家做客，就先叫回来，别两头都有它。
  if (myTrip) {
    return {
      ok: false,
      error: myTrip.to === name
        ? `它已经在 ${name} 家啦`
        : `它还在 ${myTrip.to} 家做客呢，先叫回来再去别家`,
    };
  }
  const sum = vpet.summary(s);
  const card = {
    species: sum.species,
    variant: sum.variant,
    name: sum.name,
    level: sum.level,
    stage: sum.stage,
    mood: sum.mood,
  };

  // ① 直接敲门
  // 得先有对方的公钥才敲得开 —— 公钥是加好友时从聊天室拿的。
  // 老版本加的好友（那时还没这功能）没有公钥，得先一起进一次聊天室补上。
  const canKnock = !!e.key;
  const fresh = canKnock && e.addr && e.port && Date.now() - Number(e.addrAt || 0) < friends.ADDR_FRESH_MS;
  let via = '';
  const knockAt = async (addr, port) => {
    const env = door.makeVisit({
      from: myPetName(),
      to: name,
      kind: k,
      pet: card,
      at: Date.now(),
      nonce: crypto.randomBytes(12).toString('hex'),
      door: petDoor ? petDoor.port : 0,
      pub: myIdentity.pub,
      priv: myIdentity.priv,
    });
    return door.knock(addr, port, env);
  };

  if (fresh) {
    const r = await knockAt(e.addr, e.port);
    if (r.ok) via = 'door';
    else if (r.refused) {
      // 门是通的、人也验过了，只是他明确不收（关掉了串门开关）。
      // 这种要如实告诉用户，别把宠物记成「已出门」——
      // 不然界面上写着它在人家家，人家屏幕上其实什么都没有。
      return { ok: false, error: r.error || `${name} 现在不收宠物` };
    } else {
      // 门牌确实打不通（他关了程序 / 换了网络 / 这个地址被别的设备占了）——
      // 作废，别再拿它试。等他下次喊话会重新记一个。
      // 注意：签名不对（400）、或者他那边不认我这个好友（403），都不清门牌 ——
      // 清了也修不好，反而会来回折腾。
      const unreachable = !r.code || r.code === 404;
      if (unreachable) {
        e.addr = '';
        e.port = 0;
        e.addrAt = 0;
        markFriendBook();
        pushFriends();
      }
    }
  }

  /* ①b 广播没听见，但聊天室里记过他的 IP：直接朝那个地址敲。
     跨网段的时候广播出不了网段，这条路是唯一能通的。
     先问一声「你在吗」，确认这个地址上住的真是他（公钥对得上）再递宠物，
     免得 IP 换了主人，把宠物塞到陌生人屏幕上。 */
  if (!via && canKnock && e.ip) {
    const hit = await findDoorAt(e.ip, e.key);
    if (hit) {
      const r = await knockAt(e.ip, hit.port);
      if (r.ok) {
        via = 'door';
        friends.rememberAddress(friendBook, name, e.ip, hit.port);
        markFriendBook();
        pushFriends();
      } else if (r.refused) {
        return { ok: false, error: r.error || `${name} 现在不收宠物` };
      }
    }
  }

  // ② 退回聊天室那条道。同时进着好几间房时，挨间试 ——
  // 只要有一间能把他送到就行，不一定是界面上正在看的那间。
  if (!via) {
    const clients = [...rooms.values()].map((s) => s.client).filter((c) => c && c.token);
    if (!clients.length) {
      return {
        ok: false,
        error: canKnock
          ? '没连上他家。要串门得两边都开着桌宠、连在同一个网络上；实在不行就一起进同一个聊天室。'
          : '还没和他「对过钥匙」。一起进一次聊天室，以后就能直接串门了。',
      };
    }
    let lastErr = null;
    for (const c of clients) {
      try {
        await c.visit(name, k, card);
        via = 'room';
        break;
      } catch (err) { lastErr = err; }
    }
    if (!via) return { ok: false, error: String(lastErr && lastErr.message || lastErr) };
  }

  // 送出去了，记下「它现在在别人家」—— 从现在起它不在家，
  // 到点自己回来，或者主人点「叫回来」。
  myTrip = { to: name, kind: k, at: Date.now(), stayMs: door.stayOf(k) };
  saveTrip();
  startTripTimer();
  pushVpetSocial();
  return { ok: true, pet: sum.name, via };
}

/* 告诉某个好友一条「没有宠物的通知」：recall（我家的回来了）或 bounce（你家的我不收）。
   两条路都试一下：门牌新鲜就敲门，否则借聊天室。
   敲门那条要能敲开；聊天室那条得两边都在同一个房间才送得到。
   谁都没送到就返回 false —— 调用方据此决定要不要说「可能还没通知到」。 */
async function notifyFriend(to, kind) {
  const name = friends.cleanName(to);
  if (!name) return false;
  const e = friends.get(friendBook, name);
  if (!e) return false;
  const k = kind === 'bounce' ? 'bounce' : 'recall';

  const env = () => door.makeVisit({
    from: myPetName(),
    to: name,
    kind: k,
    pet: null,
    at: Date.now(),
    nonce: crypto.randomBytes(12).toString('hex'),
    door: petDoor ? petDoor.port : 0,
    pub: myIdentity.pub,
    priv: myIdentity.priv,
  });

  if (e.key && e.addr && e.port && Date.now() - Number(e.addrAt || 0) < friends.ADDR_FRESH_MS) {
    const r = await door.knock(e.addr, e.port, env());
    if (r.ok) return true;
  }
  for (const s of rooms.values()) {
    const c = s.client;
    if (!c || !c.token) continue;
    try {
      await c.visit(name, k, null);
      return true;
    } catch {}
  }
  return false;
}

function sendBackTo(to) { return notifyFriend(to, 'bounce'); }

/* 告诉某个好友「我在你家那只身上做了什么」。
   和 recall / bounce 一样两条路都试：门牌新鲜就敲门，否则借聊天室。
   内容塞在 pet 字段里（{ act, name }）—— 见 visitdoor.js 里 VISIT_KINDS 的说明，
   多一个签名字段会把老版本验签全堵死。
   送不到不算失败：本地的动画该演已经演完了，对方只是少听一句话。 */
async function sendPoke(to, act, petName) {
  const name = friends.cleanName(to);
  if (!name) return false;
  if (!door.POKE_ACTS.has(act)) return false;
  const e = friends.get(friendBook, name);
  if (!e) return false;

  const payload = { act, name: String(petName || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 10) };

  if (e.key && e.addr && e.port && Date.now() - Number(e.addrAt || 0) < friends.ADDR_FRESH_MS) {
    const env = door.makeVisit({
      from: myPetName(),
      to: name,
      kind: 'poke',
      pet: payload,
      at: Date.now(),
      nonce: crypto.randomBytes(12).toString('hex'),
      door: petDoor ? petDoor.port : 0,
      pub: myIdentity.pub,
      priv: myIdentity.priv,
    });
    const r = await door.knock(e.addr, e.port, env);
    if (r.ok) return true;
  }
  for (const s of rooms.values()) {
    const c = s.client;
    if (!c || !c.token) continue;
    try {
      await c.visit(name, 'poke', payload);
      return true;
    } catch {}
  }
  return false;
}

/* 主人点「叫回来」：把在别人家做客的自家宠物收回来。
   给对方发一条 recall，他那边把屏幕上这只撤掉；
   发不到也无所谓 —— 我这边先把它记成在家，它本来就是我家的。 */
async function recallPet() {
  if (!myTrip) return { ok: false, error: '它现在就在家呀' };
  const trip = myTrip;
  const sent = await notifyFriend(trip.to, 'recall');
  const s = loadVpet();
  const who = s ? vpet.summary(s).name : '它';
  endTrip(`${who}从 ${trip.to} 家回来啦`);
  return { ok: true, sent, msg: `${who} 叫回来了` };
}

/* ---------- 自己溜出去 ----------
   养着养着，它会趁你不注意偷偷跑到某个好友家去 —— 就是串门，
   只是不是主人点的。所以：
     · 只在好友家门牌新鲜（人家程序开着）的时候才溜得出去；
     · 半夜不去（它自己也困）；
     · 同一时间只可能在一个人家，而且它已经出门了就不再溜；
     · 每次回来以后隔一阵才可能再溜，不会一直往外跑。
   溜出去以后，界面上会写着「在谁家」，点「叫回来」就收回来。 */
const WANDER_GAP_MS = [25 * 60000, 70 * 60000];  // 两次之间隔多久（毫秒）
let wanderTimer = null;
let lastWanderTo = '';

function scheduleWander() {
  clearTimeout(wanderTimer);
  wanderTimer = null;
  const [lo, hi] = WANDER_GAP_MS;
  wanderTimer = setTimeout(wanderTick, lo + Math.random() * (hi - lo));
}

/* force 只给测试用：跳过「困了就别去」和「上次去过的那家先歇一歇」，
   别的判断（有没有养、是不是已经出门了、门牌新不新鲜）照旧 ——
   那几条是真正的规则，测试也该受它们约束。 */
async function wanderTick({ force = false } = {}) {
  try {
    const s = loadVpet();
    // 没养、已经出门了、或者它正困着 —— 这次不溜
    if (!s) return { ok: false, reason: '还没养宠物' };
    if (myTrip) return { ok: false, reason: '它已经在别人家了' };
    if (!force && vpet.summary(s).mood === 'sleepy') return { ok: false, reason: '它困了' };

    // 只能溜到「家门开着」的好友家：门牌新鲜，而且加好友时对过钥匙。
    // 门牌是对方每 8 秒喊一次报上来的，不新鲜就说明人家关了程序。
    const cands = friends.list(friendBook).filter((f) => f.key && f.fresh && (force || f.name !== lastWanderTo));
    if (!cands.length) return { ok: false, reason: '没有开着门的好友' };

    const pick = cands[Math.floor(Math.random() * cands.length)];
    const r = await roomVisitSend(pick.name, 'wander');
    if (!r.ok) return { ok: false, reason: r.error || '没溜出去' };
    lastWanderTo = pick.name;
    petBubble(`${r.pet} 偷偷溜去 ${pick.name} 家玩了，想它了就说一声`, 6000);
    return { ok: true, to: pick.name, pet: r.pet };
  } finally {
    // 不管溜没溜成，都排下一次 —— 不然一次没条件就再也不试了。
    // 测试里调一次就重排一次，不影响判断。
    if (!force) scheduleWander();
  }
}

/* ---------- 自家的门 + 喊话 ----------
   程序一起来就开，不用等用户点开聊天室。
   门只收「好友本里的人签过名的」宠物，别人敲不开。 */
let petDoor = null;
let petPresence = null;
let addrPushTimer = null;

// 门牌变了就通知界面，但别每 8 秒都推一次 —— 攒一下再推
function scheduleFriendsPush() {
  if (addrPushTimer) return;
  addrPushTimer = setTimeout(() => {
    addrPushTimer = null;
    pushFriends();
  }, 1200);
}

function startPetDoor() {
  if (petDoor) return;
  petDoor = new door.PetDoor({
    me: { name: myPetName(), pub: myIdentity.pub, priv: myIdentity.priv },
    friendKey: (name, pub) => friendKeyFor(name, pub),
    onVisit: (v) => {
      // 能走到这里，说明公钥和好友本里记的那把对得上，签名也验过了。
      // 他敲得进来，说明这个地址是通的 —— 记下来，以后要送过去、
      // 或者他家宠物在我们这儿要叫回去时，不用等他喊话也能直接敲。
      // 端口用他自己在签名里报的那扇门，不是我们这扇门的端口。
      if (v.addr && v.door && friends.rememberAddress(friendBook, v.from, v.addr, v.door)) {
        markFriendBook();
        scheduleFriendsPush();
      }
      // handleVisit 的返回值要原样递回去：「我不收」和「我收下了」是两回事，
      // 敲门那头靠这个决定要不要把宠物记成「已出门」。
      return handleVisit({ from: v.from, kind: v.kind, pet: v.pet }) || { ok: true };
    },
  });
  petDoor.start().then((port) => {
    if (!petPresence) return;
    petPresence.setDoorPort(port);
    if (!port) {
      // 端口全被占了，门没开成。喊话会停（没门牌就不喊），
      // 但聊天室那条路还在，不影响原来能串的门。
      console.log('[串门] 门没开成：端口都被占用了');
    }
  });

  petPresence = new door.PetPresence({
    me: { name: myPetName(), pub: myIdentity.pub, priv: myIdentity.priv },
    onShout: (raw, rinfo) => {
      // 只认好友的喊话，而且签名得对
      const r = door.checkShout(raw, {
        friendKey: (name, pub) => friendKeyFor(name, pub),
      });
      if (!r.ok) return;
      // 同一个人可能在多张网卡上喊，地址用实际收到包的那个（rinfo.address）
      if (friends.rememberAddress(friendBook, r.name, rinfo.address, r.port)) {
        markFriendBook();
        scheduleFriendsPush();
      }
    },
  });
  petPresence.start();
  startCrossSubnetProbe();
}

/* ---------- 跨网段：主动去问一声 ----------
   广播出不了自己所在的网段。公司网络里 .51 段和 .40 段是两个世界，
   对方喊破喉咙这边也听不见。但聊天室服务器知道每个人从哪个 IP 连进来，
   那个 IP 我们已经记进好友本了（friends.js 的 e.ip）。

   所以每隔一阵，挨个去问那些「有 IP、但广播没听见」的好友：
   敲一下他的门，问一句「你在吗」。问着了就把地址记成新鲜的，
   跟听见广播是一个效果。问不着就作罢，不影响别的。
   只读，不递东西进去；问到的人也不一定收我的宠物（那是另一回事）。 */
const PROBE_MS = 20000;          // 多久问一轮
const PROBE_TIMEOUT = 2500;      // 单个地址最多等这么久
// 对方的门可能因为端口被占往后挪了几位（visitdoor.js 会连试 8 个），
// 跨网段又听不见他喊话、不知道挪到哪去了，所以这几个都得问一遍。
// 前三个是真正常见的，多等一会儿；后面的多半是空的，对方机器在的话
// 会立刻回「这个端口没人」，不用等满
const PROBE_PORTS = Array.from({ length: 8 }, (_, i) => door.DEFAULT_DOOR_PORT + i);
const probeTimeoutFor = (port) => (port < door.DEFAULT_DOOR_PORT + 3 ? PROBE_TIMEOUT : 900);

/* 朝一个地址挨个端口问过去，找他家那扇门。
   只认公钥对得上的：这个 IP 可能已经被别的设备拿去了，
   别人家的门开着不算他开着。找到了返回 { port, name, pub }，没有返回 null。 */
async function findDoorAt(addr, pub) {
  const asked = await Promise.all(
    PROBE_PORTS.map((port) => door.askDoor(addr, port, probeTimeoutFor(port)).then((r) => ({ port, r }))),
  );
  const got = asked.find(({ r }) => r.ok && r.pub === pub);
  return got ? { ...got.r, port: got.port } : null;
}
let probeTimer = null;
let probing = false;
// 每问一次没问着，就多等一阵再问 —— 不然一个下线的好友会被每 20 秒敲一次，
// 朋友多了光等他超时就把这一轮占满了。
const probeMiss = new Map();      // 名字 → { n: 连输几次, at: 下次可以问的时间 }

function startCrossSubnetProbe() {
  clearInterval(probeTimer);
  probeMiss.clear();
  probeTimer = setInterval(probePeers, PROBE_MS);
  setTimeout(probePeers, 3000);       // 刚起来先问一轮，别等 20 秒
}

async function probePeers() {
  if (probing || !petDoor) return;
  probing = true;
  try {
    // 只问「有 IP、而且现在广播没听见」的人。
    // 广播听见的已经有门牌了，不用多此一举。
    const now = Date.now();
    const cands = friends.list(friendBook).filter((f) => {
      if (!f.key || !f.ip) return false;
      if (f.fresh) return false;                       // 广播已经听见了
      const m = probeMiss.get(f.name);
      if (m && now < m.at) return false;               // 还没到下一轮
      return true;
    });
    if (!cands.length) return;

    for (const f of cands) {
      // 几个端口一起问，别一个一个排队等 —— 他要是没开程序，
      // 一个地址就要等到超时，几个好友排下来这一轮就没完没了。
      // 问不着也只是没人应，不会打扰到谁。
      const hit = await findDoorAt(f.ip, f.key);
      if (!hit) {
        // 没问着：这个人可能没开程序。隔一阵再来，别每轮都白等超时。
        const m = probeMiss.get(f.name) || { n: 0, at: 0 };
        m.n = Math.min(6, m.n + 1);
        m.at = now + Math.min(5 * 60000, 20000 * m.n);
        probeMiss.set(f.name, m);
        continue;
      }
      probeMiss.delete(f.name);
      // 问着了：把这个地址记成新鲜的，界面上的绿点就亮起来
      if (friends.rememberAddress(friendBook, f.name, f.ip, hit.port)) {
        markFriendBook();
        scheduleFriendsPush();
      }
    }
  } catch {
    // 探测失败无所谓，下一轮再来
  } finally {
    probing = false;
  }
}

/* 名字变了（进房间用了新名字），门和喊话都要跟着改。
   门不用重开，只换对外报的名字。 */
function syncPetDoorName() {
  const name = myPetName();
  if (petDoor) petDoor.me.name = name;
  if (petPresence) petPresence.me.name = name;
  if (petPresence) petPresence.shout();
}

function stopPetDoor() {
  if (petPresence) { petPresence.stop(); petPresence = null; }
  if (petDoor) { petDoor.stop(); petDoor = null; }
  clearInterval(probeTimer);
  probeTimer = null;
  clearTimeout(addrPushTimer);
  addrPushTimer = null;
  clearTimeout(wanderTimer);
  wanderTimer = null;
  clearTimeout(tripTimer);
  tripTimer = null;
}

/* ---------- 放行防火墙 ----------
   别人连不进来，十有八九是 Windows 防火墙把「听」的那一头挡了。
   这里给当前这个 exe 加两条允许规则（TCP 收消息、UDP 发广播），
   三个网络类型都放行。改防火墙要管理员权限，所以会弹一次系统确认框
    —— 用户点「是」才会生效，程序不会偷偷改。
   不用管理员权限跑程序时，弹框出来后这一下会失败，我们如实告诉用户。 */
function allowFirewall() {
  const { execFile } = require('child_process');
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      return resolve({ ok: false, error: '只有 Windows 需要这一步' });
    }
    const exe = process.execPath;
    const add = (name, proto) =>
      `New-NetFirewallRule -DisplayName '${name}' -Direction Inbound -Action Allow ` +
      `-Program '${exe.replace(/'/g, "''")}' -Protocol ${proto} -Profile Any -ErrorAction Stop | Out-Null`;
    // 先删掉可能存在的同名旧规则，再加新的（重复加会报错）
    const del = (name) => `Remove-NetFirewallRule -DisplayName '${name}' -ErrorAction SilentlyContinue`;
    // 名字里带「聊天室」是历史原因，没改成别的 —— 改了就得让已经放行过的人
    // 再点一次系统确认框，而且万一点了「否」，原来能用的规则还会被删掉。
    // 这两条按「程序」放行，聊天室和串门小门都吃得上。
    const tcp = 'Pak Buddy 聊天室 (TCP)';
    const udp = 'Pak Buddy 聊天室 (UDP)';
    const script = [
      del(tcp), del(udp),
      add(tcp, 'TCP'), add(udp, 'UDP'),
    ].join('; ');

    // 脚本先写到临时文件再提权执行：这样不用跟一堆引号较劲，
    // 路径里带空格、带中文都不会出岔子。
    let scriptFile;
    try {
      scriptFile = path.join(os.tmpdir(), `pak-firewall-${process.pid}.ps1`);
      // 一定要带 BOM。Windows 自带的 PowerShell 5.1 碰到没有 BOM 的脚本，
      // 会按本地编码去读，路径里的「外来版」这种中文就全乱了，
      // 结果加了一条指向不存在文件的规则，等于没加。
      fs.writeFileSync(scriptFile, '﻿' + script, 'utf8');
    } catch (err) {
      return resolve({ ok: false, error: String(err && err.message || err) });
    }

    // 脚本路径一定要用双引号包起来再传：路径里带空格（比如用户名带空格）时，
    // 不包引号会被拆成好几个参数，脚本根本跑不起来，而且还不报错。
    const ps = [
      '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-Command',
      `Start-Process powershell -Verb RunAs -Wait -WindowStyle Hidden ` +
        `-ArgumentList '-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',` +
        `'"${scriptFile.replace(/"/g, '`"')}"'`,
    ];

    // 真正的结果要回头查规则在不在：Start-Process 只要 UAC 点了同意就返回成功，
    // 脚本里面有没有出错它不知道。所以跑完再查一遍，别给用户报假的好消息。
    const verify = () => {
      const p = [
        '-NoProfile', '-NonInteractive',
        '-Command',
        `if (Get-NetFirewallRule -DisplayName '${tcp}' -ErrorAction SilentlyContinue) { 'ok' } else { 'missing' }`,
      ];
      return new Promise((res) => {
        execFile('powershell.exe', p, { windowsHide: true, timeout: 20000 }, (err, stdout) => {
          res(!err && String(stdout).includes('ok'));
        });
      });
    };

    const done = (result) => {
      try { fs.unlinkSync(scriptFile); } catch {}
      resolve(result);
    };

    try {
      execFile('powershell.exe', ps, { windowsHide: true, timeout: 120000 }, async (err) => {
        if (err) {
          return done({ ok: false, error: '没加成（可能没点同意，或者当前账号没有管理员权限）' });
        }
        const ok = await verify();
        done(ok ? { ok: true } : { ok: false, error: '系统确认框点了同意，但规则没写进去，请重试一次' });
      });
    } catch (err) {
      done({ ok: false, error: String(err && err.message || err) });
    }
  });
}

/* ---------- 盯着剪贴板 ----------
   Electron 没有「剪贴板变了」的事件，只能定时看一眼。
   每秒看一次，够用又不费电。
   读写都走 clipboard-compat，新旧两套 API 都认。 */
let lastClipSig = '';

// 读一次剪贴板，返回一个能比大小的「指纹」和内容本身
async function clipSnapshot() {
  const c = await clipApi.read();
  if (c.type === 'image') return { sig: 'img:' + c.w + 'x' + c.h + ':' + c.png.length, clip: c };
  if (c.type === 'text') return { sig: 'txt:' + c.text, clip: c };
  return { sig: '', clip: c };
}

async function clipSignature() {
  return (await clipSnapshot()).sig;
}

function startClipWatch() {
  if (clipWatch) return;

  // 启动时先记下当前内容，别一上来就存一条旧的
  clipSignature().then((s) => { lastClipSig = s; });

  clipWatch = setInterval(async () => {
    try {
      const { sig, clip } = await clipSnapshot();
      if (!sig || sig === lastClipSig) return;
      lastClipSig = sig;

      if (clip.type === 'image') {
        const file = saveClipImage(nativeImage.createFromBuffer(clip.png));
        if (!file) return;
        pushClip({
          id: 'c' + Date.now() + Math.floor(Math.random() * 1000),
          type: 'image',
          file,
          w: clip.w,
          h: clip.h,
          bytes: clip.png.length,
          at: Date.now(),
        });
        return;
      }
      if (clip.type === 'text' && clip.text.trim()) {
        pushClip({
          id: 'c' + Date.now() + Math.floor(Math.random() * 1000),
          type: 'text',
          text: clip.text,
          at: Date.now(),
        });
      }
    } catch {}
  }, 1000);
}

function buildTray() {
  // 用素材里的小图做托盘图标
  const iconPath = path.join(__dirname, 'assets', 'idle.png');
  let icon = iconPath;
  try {
    const { nativeImage } = require('electron');
    const img = nativeImage.createFromPath(iconPath);
    if (!img.isEmpty()) icon = img.resize({ width: 16, height: 16 });
  } catch {}
  // 重建托盘（比如换了尺寸）前先把旧的销毁掉，否则每换一次就多留一个图标
  if (tray && !tray.isDestroyed()) tray.destroy();
  try {
    tray = new Tray(icon);
  } catch {
    tray = null;
    return;
  }
  const menu = Menu.buildFromTemplate([
    { label: '显示 / 隐藏', click: () => { if (win) win.isVisible() ? win.hide() : win.show(); } },
    {
      label: '大小',
      submenu: SIZES.map((s) => ({
        label: s.label,
        type: 'radio',
        checked: sizeKey === s.key,
        click: () => { applySize(s.key); buildTray(); },
      })),
    },
    { label: '溜回右下角', click: () => {
        if (!win) return;
        const { workArea } = screen.getPrimaryDisplay();
        const nx = workArea.x + workArea.width - petSize.w - 40;
        const ny = workArea.y + workArea.height - petSize.h - 20;
        win.setPosition(nx, ny);
        saveState({ x: nx, y: ny, size: sizeKey });
      } },
    { type: 'separator' },
    { label: '退出', click: () => { app.isQuitting = true; app.quit(); } },
  ]);
  tray.setToolTip('Pak Buddy');
  tray.setContextMenu(menu);
  tray.on('click', () => { if (win) win.isVisible() ? win.hide() : win.show(); });
}

app.whenReady().then(() => {
  // 本机录音的播放地址。得在窗口加载之前挂上，
  // 不然第一次打开会议纪要时 <audio> 会先撞上一个 404
  try { registerAudioProtocol(); } catch (e) { console.error('[rec] 音频协议没挂上：', e); }
  createWindow();
  buildTray();
  startClipWatch();
  startRemindWatch();
  startMenuAnnounceWatch();
  startClaudeWatch();   // 盯着 Claude 的任务状态
  mailStart();          // 设置过邮箱的话，开始定时收信
  // 上次下下来没装成的旧安装包，开机清掉，别一直占着一百多兆
  cleanOldDownloads('');
  // 串门的小门：一起来就开着，不用等用户进聊天室。
  // 只收好友本里的人签过名的宠物，别人敲不开。
  startPetDoor();
  // 上次关程序时它还在别人家做客的话，接着算时间（到点自己回来）
  startTripTimer();
  // 排上「自己溜出去」那班。第一次要等二十多分钟，不会一开机就往外跑。
  scheduleWander();
  // 升级到新版本后头一回打开：让宠物说一句「我升级了」。
  // 要等主窗口把页面加载完才说得出去，不然气泡发给了还没准备好的页面。
  // 再往后拖四秒多：开机时它 0.9 秒就挥手打招呼、那句要停三秒多，
  // 这句话要是紧跟着发，会被招呼顶掉，用户一个字都看不见。
  if (win && !win.isDestroyed()) win.webContents.once('did-finish-load', () => setTimeout(checkWhatsNewToast, 4600));
  else setTimeout(checkWhatsNewToast, 5200);

  // 奇思妙想组：开过服务的接着开，连过的地址自己试一次。
  // 放在最后，连不上也不耽误别的功能起来。
  feedbackBoot().catch(() => {});
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// 退出前把房间关了、邮件定时器停了，别让端口一直占着、别让后台还在跑
app.on('before-quit', () => {
  // 好友本还攒着没写的话，退出前补一次，不然这次记的地址就丢了
  if (friendDirty) saveFriendBook();
  roomStopHost();
  mailStop();
  stopClaudeWatch();
  stopFeedbackTimer();
  if (feedbackSrv) { feedbackSrv.stop(); feedbackSrv = null; }   // 这块板的服务也收掉，别占着端口
  stopPetDoor();        // 把门关上，别让端口一直占着
  stopPhoneServer();    // 手机录音那个小站也关掉
  // 同时进着的每一间都要退，不然对面以为你还在
  for (const s of rooms.values()) {
    if (s.client) { try { s.client.leave(); } catch {} }
    s.client = null;
  }
  rooms.clear();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});

// 渲染进程请求：移动窗口（用于走路 / 跳跃）
ipcMain.on('pet:move', (_e, { x, y, silent }) => {
  if (!win || win.isDestroyed()) return;
  // silent：连续移动期间（走路）暂时不记录位置，避免每秒写 60 次磁盘
  // 非 silent 的移动是「落点」，要立刻恢复记录，否则走完的位置存不下来
  silentMoveUntil = silent ? Date.now() + 400 : 0;
  win.setPosition(Math.round(x), Math.round(y));
});

/* ---------- 走路：在主进程里逐帧挪窗口 ----------
   渲染进程的动画帧会被系统限速（实测每秒只跑 5 次），
   挪窗口放在这里用定时器驱动，才能每秒挪 60 次，看着才顺。 */
let walkTimer = null;

function stopWalk() {
  if (walkTimer) { clearInterval(walkTimer); walkTimer = null; }
  silentMoveUntil = 0;
}

ipcMain.on('pet:walkTo', (_e, { fromX, toX, y, duration }) => {
  if (!win || win.isDestroyed()) return;
  stopWalk();

  const t0 = Date.now();
  silentMoveUntil = t0 + duration + 800;   // 走路期间不写磁盘

  walkTimer = setInterval(() => {
    if (!win || win.isDestroyed()) return stopWalk();

    const elapsed = Date.now() - t0;
    const t = Math.min(1, elapsed / duration);
    const x = Math.round(fromX + (toX - fromX) * t);

    // 一步一颠：用正弦波算，身体是平滑地上下浮，不是瞬间跳 2px
    // 每 150 毫秒一个完整起伏（抬起→落下）
    const bob = Math.abs(Math.sin((elapsed / 150) * Math.PI)) * 2.5;

    win.setPosition(x, Math.round(y - bob));

    if (t >= 1) {
      stopWalk();
      win.setPosition(Math.round(toX), Math.round(y));
      win.webContents.send('pet:walkDone');
    }
  }, 16);
});

ipcMain.on('pet:walkStop', () => stopWalk());

/* 玩游戏时把窗口临时撑高，给气泡腾地方。
   走的是 applySize 那套「脚底不动」的算法，但只改高度、不记进设置 ——
   游戏结束会缩回去，不该把临时尺寸当成用户选的尺寸存下来。 */
/* 玩游戏时把窗口往上撑高，给气泡里的按钮腾地方。
   尺寸和位置都由主进程算 —— 渲染进程里的 window.outerHeight
   在窗口被改过之后不会立刻更新，拿它算会算错。 */
const GAME_ZONE_H = 150;

ipcMain.handle('pet:zone', (_e, on, extra) => {
  if (!win || win.isDestroyed()) return null;
  const grow = on ? (Number(extra) || GAME_ZONE_H) : 0;
  // 已经撑开、而且高度一样，就不用动
  if (on === zoneOpen && (!on || grow === zoneExtraH)) return win.getBounds();

  const s = sizeOf(sizeKey);              // 用户选的那档尺寸，不是当前撑开后的
  // 撑高多少由调用方决定（游戏 150、聊天 200、运势卡片 210）。
  // 已经撑开但要换高度时（比如聊天中途播报运势），先落回原位再按新高度撑。
  const [x, y0] = win.getPosition();
  const y = zoneOpen ? y0 + zoneMoved : y0;   // 回到没撑开时的高度
  zoneOpen = on;
  zoneExtraH = grow;

  const h = on ? s.h + grow : s.h;
  const { workArea } = screen.getDisplayNearestPoint({ x, y });

  // 撑高时往上长（脚底不动）；缩回时按「当初实际挪了多少」落回去。
  // 贴屏幕最上边时往上长会被顶住、挪不了那么多，所以不能按 grow 硬落，
  // 否则一收窗口宠物就莫名往下跳一截。
  const ny = on ? Math.max(workArea.y, y - grow) : y;
  zoneMoved = on ? (y - ny) : 0;

  petSize = { w: s.w, h };
  silentMoveUntil = Date.now() + 600;      // 这次改尺寸别写磁盘
  win.setBounds({ x, y: ny, width: s.w, height: h });
  return { x, y: ny, w: s.w, h };
});

ipcMain.handle('pet:getPos', () => {
  if (!win || win.isDestroyed()) return { x: 0, y: 0 };
  const [x, y] = win.getPosition();
  return { x, y };
});

ipcMain.handle('pet:getWorkArea', () => {
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  return d.workArea;
});

ipcMain.on('pet:setIgnoreMouse', (_e, ignore) => {
  if (!win || win.isDestroyed()) return;
  win.setIgnoreMouseEvents(ignore, { forward: true });
});

ipcMain.on('pet:quit', () => { app.isQuitting = true; app.quit(); });

/* ---------- 原生右键菜单（不受小窗口裁剪影响） ---------- */
let isTop = true;

/* 菜单内容整理成「纯数据 + 一张 id→函数 的表」。
   自绘菜单窗口只认识数据，点了哪一项就把 id 传回来，主进程再查表执行。
   这样两边不耦合，也不用把函数序列化过去。 */
/* 「好友」这一项的内容每次弹菜单现算：
   谁在线、能不能串门，都是当下才知道的。 */
function friendMenuNode() {
  const st = friendStateForUi();
  const items = [];

  if (!st.friends.length) {
    items.push({ key: 'friendNone', label: '还没有好友', icon: 'users', disabled: true, run: () => {} });
  } else {
    for (const f of st.friends.slice(0, 12)) {
      // 能串门 = 他家的门开着（直接敲），或者你俩在同一个聊天室里
      const can = !!f.canVisit;
      const sub = [];
      // 宠物只有一个方向：自己过去。没有「把对方家的叫过来」——
      // 那等于隔着电脑指挥别人家的宠物，人家主人根本没点过。
      const away = myTrip && myTrip.to === f.name;
      sub.push({
        key: 'visitSend:' + f.name,
        label: !state_on() ? '送我的宠物过去（还没养）'
          : (myTrip ? (away ? '它正在他家玩呢' : `它还在 ${myTrip.to} 家`)
            : '送我的宠物过去'),
        icon: 'paw',
        disabled: !can || !state_on() || !!myTrip,
        run: () => vpetVisitFromMenu(f.name, 'send'),
      });
      items.push({
        key: 'friend:' + f.name,
        label: f.name,
        icon: 'users',
        // 菜单里的 dot 是个文字符号，不是状态点，所以在线与否写在灰色小字里
        // 没有公钥的人，再怎么等他开着桌宠也送不过去 —— 这一条得说清楚，
        // 不然用户会一直以为对方只是没开桌宠。
        hint: !f.key ? '还没对过钥匙，一起进一次聊天室就行'
          : (f.via === 'door' ? '正开着桌宠，可以串门'
            : (can ? '在同一个聊天室，可以串门' : '没开桌宠（或者不在同一个网络）')),
        items: sub,
      });
    }
  }

  return { key: 'friends', label: '好友', icon: 'users', items };
}

function state_on() {
  return !!loadVpet();
}

async function vpetVisitFromMenu(name) {
  const r = await roomVisitSend(name, 'send');
  if (r.ok) petBubble(`${r.pet} 去 ${name} 家串门了～`, 4000);
  else petBubble(r.error || '没送出去', 4000);
}

function petMenuTemplate() {
  const send = (act) => () => {
    if (win && !win.isDestroyed()) win.webContents.send('pet:action', act);
  };

  return [
    // 顶上那一块单独画（头像 + 「点我说话」），不算普通菜单项
    {
      key: 'talk', label: 'Pak Buddy', hint: '点我有彩蛋', top: true,
      run: send('talk'),
    },
    { type: 'separator' },
    {
      key: 'interact', label: '互动', icon: 'chat',
      items: [
        { key: 'chat', label: '聊聊天', icon: 'chat', run: send('chat') },
        { key: 'hello', label: '打招呼', icon: 'hand', run: send('hello') },
        { key: 'pet', label: '摸摸头', icon: 'paw', run: send('pet') },
        { key: 'dance', label: '跳个舞', icon: 'party', run: send('dance') },
        { key: 'walk', label: '散散步', icon: 'stretch', run: send('walk') },
        { key: 'event', label: '滚一边', icon: 'ball', run: send('event') },
        { key: 'sleep', label: '去睡觉', icon: 'moon', run: send('sleep') },
        { key: 'wake', label: '叫醒它', icon: 'sunrise', run: send('wake') },
      ],
    },
    {
      key: 'talkto', label: '对话', icon: 'chat',
      items: [
        // 好友本是全程序共用的，菜单里也能直接看到、直接串门。
        // 放在「对话」最上面：想找人说句话，先看谁在。
        friendMenuNode(),
        { key: 'mail', label: '远程聊天', icon: 'mail', run: () => openMailWindow() },
        { key: 'room', label: 'Pak 聊天室', icon: 'users', run: () => openRoomWindow() },
      ],
    },
    {
      key: 'game', label: '游戏', icon: 'trophy',
      items: [
        { key: 'gameRps', label: '猜拳', icon: 'scissors', run: send('gameRps') },
        { key: 'gameGuess', label: '猜数字', icon: 'search', run: send('gameGuess') },
        { type: 'separator' },
        { key: 'memory', label: '记忆翻牌', icon: 'copy', run: () => openGameWindow('memory') },
        { key: 'mole', label: '打地鼠', icon: 'hammer', run: () => openGameWindow('mole') },
      ],
    },
    {
      key: 'recipe', label: '食谱', icon: 'bowl',
      items: [
        { key: 'readMenu', label: '食谱播报', icon: 'bowl', run: send('readMenu') },
        { key: 'menuWin', label: '本周食谱', icon: 'calendar', run: () => openMenuWindow() },
      ],
    },
    {
      key: 'todo', label: '待办', icon: 'check-circle',
      items: [
        { key: 'todoWin', label: '待办清单', icon: 'check-circle', run: () => openTodoWindow() },
        { key: 'readTodos', label: '念给我听', icon: 'chat', run: send('readTodos') },
      ],
    },
    {
      key: 'remind', label: '提醒', icon: 'alarm',
      items: [
        { key: 'remindWin', label: '提醒列表', icon: 'alarm', run: () => openRemindWindow() },
        { key: 'remindNow', label: '即刻提醒', icon: 'sunrise', run: send('remind') },
        { type: 'separator' },
        {
          key: 'care', label: '久坐喝水提醒', icon: 'droplet',
          items: CARE_CHOICES.map((c) => ({
            key: 'care' + c.key,
            label: c.label,
            radio: true,
            checked: careMinutes() === c.key,
            run: () => setCareMinutes(c.key),
          })),
        },
      ],
    },
    // 剪贴板不分子菜单，点一下直接开窗口（清空在窗口里有按钮）
    { key: 'clip', label: '剪贴板', icon: 'clipboard', run: () => openClipWindow() },
    // 云养宠原来塞在「游戏」里，不好找；它其实是个养着玩的窗口，
    // 不是一局一局的小游戏，挪出来跟剪贴板这种「点开就有东西」的并排
    { key: 'vpet', label: '云养宠', icon: 'paw', run: () => openVpetWindow() },
    // 变着身的时候，菜单里留一条直接变回来的路。
    // 不然把云养宠窗口一关，桌面上那只就一直顶着别的样子，找不着地方换回来。
    // 这条必须紧贴云养宠，所以排在会议纪要前面。
    ...(vpetLookNow().on
      ? [{ key: 'vpetUnlook', label: '变回 Pak Buddy', icon: 'refresh', run: () => {
          saveState({ vpetLook: false });
          pushVpetLook();
        } }]
      : []),
    // 会议纪要排在云养宠这一段之后：也是「点开就有东西」的独立窗口
    { key: 'asr', label: '会议纪要', icon: 'mic', run: () => openAsrWindow() },
    // Agent 状态：一眼看清每个窗口在干嘛，点进去看全部
    { key: 'claude', label: 'Agent 状态', icon: 'users', items: claudeMenuItemsData() },
    {
      key: 'fortune', label: '今日运势', icon: 'sparkle',
      items: [
        { key: 'fortuneSay', label: '运势播报', icon: 'sparkle', run: send('fortune') },
        { key: 'fortuneWin', label: '每日运势解读', icon: 'star', run: () => openFortuneWindow() },
        { type: 'separator' },
        { key: 'hexagramWin', label: '起一卦', icon: 'moon', run: () => openHexagramWindow() },
      ],
    },
    // 快捷入口就摆在「今日运势」正下方，跟桌面那个胶囊一套参数，点一下直达
    {
      key: 'quick', label: '快捷入口', icon: 'grid',
      items: [
        { key: 'quickWecom', label: '企业微信', icon: 'chat', run: () => openQuickEntry('wecom') },
        { key: 'quickOA', label: 'OA', icon: 'briefcase', run: () => openQuickEntry('oa') },
      ],
    },
    { type: 'separator' },
    {
      key: 'size', label: '大小', icon: 'stretch',
      items: SIZES.map((s) => ({
        key: 'size' + s.key,
        label: s.label,
        radio: true,
        checked: sizeKey === s.key,
        run: () => applySize(s.key),
      })),
    },
    {
      key: 'top', label: '窗口置顶', icon: 'flag', toggle: true, checked: isTop,
      run: () => {
        isTop = !isTop;
        if (win && !win.isDestroyed()) win.setAlwaysOnTop(isTop, 'screen-saver');
      },
    },
    {
      key: 'corner', label: '溜回右下角', icon: 'door',
      run: () => {
        if (!win || win.isDestroyed()) return;
        const { workArea } = screen.getPrimaryDisplay();
        const nx = workArea.x + workArea.width - petSize.w - 40;
        const ny = workArea.y + workArea.height - petSize.h - 20;
        win.setPosition(nx, ny);
        saveState({ x: nx, y: ny, size: sizeKey });
      },
    },
    {
      key: 'autostart', label: '自启动', icon: 'refresh', toggle: true, checked: autoStartOn(),
      run: () => {
        const next = !autoStartOn();
        // 开发环境里设不了，让宠物说一句解释一下，别让用户以为坏了
        if (!setAutoStart(next)) {
          if (win && !win.isDestroyed()) win.webContents.send('pet:action', 'autoStartUnavailable');
        }
      },
    },
    // 版本号和更新说明。跟上面「大小 / 置顶 / 自启动」同属「关于这个程序本身」，
    // 所以接在这一段末尾；下面那条分隔线之后是「退出」，单独一段。
    // 有新内容没看过时右边缀一个「新」
    {
      key: 'whatsnew',
      label: '更新日志',
      // 右边那点位置只放得下短字。不用小圆点 —— 菜单里 dot 那个字段
      // 会顶掉左边的图标，是 Agent 状态那几行专用的
      hint: 'v' + app.getVersion() + (hasUnseenWhatsNew() ? ' · 新' : ''),
      icon: 'sparkle',
      run: () => openWhatsNewWindow(),
    },
    { type: 'separator' },
    { key: 'quit', label: '退出', icon: 'logout', danger: true, run: () => { app.isQuitting = true; app.quit(); } },
  ];
}

/* 自绘菜单用的 Agent 列表：跟原生那份内容一样，只是换成纯数据 */
function claudeMenuItemsData() {
  const items = claudeSnap.items;
  const rows = items.length
    ? items.slice(0, 12).map((it) => ({
        key: 'claude-' + (it.sid || it.pid || it.name) + '-' + it.at,
        label: `${it.statusLabel}　${it.agent === 'codex' ? '[Codex] ' : ''}${it.name}`
          + `${it.sameSid ? `（同一段对话 ${it.sameSid.i}/${it.sameSid.n}）` : ''}`,
        hint: it.project,
        dot: it.mark,
        disabled: false,
        run: () => openClaudeWindow(),
      }))
    : [{ key: 'claude-none', label: '还没有开着的 Agent 窗口', disabled: true }];

  if (items.length > 12) {
    rows.push({ key: 'claude-more', label: `…… 还有 ${items.length - 12} 个`, disabled: true });
  }

  const head = [{ key: 'claude-all', label: '查看全部状态', icon: 'users', run: () => openClaudeWindow() }];
  // 有没看过的播报时，菜单里直接给个入口：点一下就在宠物头顶再摊开。
  // 到点的食谱也走这条道，所以分开数，别让人以为「状态播报」里混了菜名。
  if (alerts.length) {
    const mealN = alerts.filter((a) => a.kind === 'meal').length;
    const otherN = alerts.length - mealN;
    const what = mealN && !otherN ? `食谱播报（${mealN} 条没看）`
      : mealN ? `播报（${otherN} 条状态 · ${mealN} 条食谱）`
      : `状态播报（${otherN} 条没看）`;
    head.push({
      key: 'claude-alerts', label: what, icon: mealN && !otherN ? 'bowl' : 'alarm',
      run: () => showAlertsOnPet(),
    });
  }
  return [...head, { type: 'separator' }, ...rows];
}

/* 菜单最深有几层（含主面板）。窗口一开始就要按最深那层留够宽度，
   见 openPetMenu 里那段注释。 */
function menuDepth(nodes) {
  let best = 1;
  for (const n of nodes) {
    if (!n || !n.items) continue;
    best = Math.max(best, 1 + menuDepth(n.items));
  }
  return best;
}

/* 把菜单树摊平，收集所有「点了要做什么」 */
function collectMenuRuns(nodes, map) {
  for (const n of nodes) {
    if (!n) continue;
    if (n.run) map.set(n.key, n.run);
    if (n.items) collectMenuRuns(n.items, map);
  }
  return map;
}

/* 去掉函数，只留能发给渲染进程的部分 */
function serializeMenu(nodes) {
  return nodes.map((n) => {
    if (!n) return null;
    const out = {};
    for (const k of ['key', 'label', 'hint', 'icon', 'type', 'checked', 'radio', 'toggle', 'danger', 'disabled', 'top', 'dot']) {
      if (n[k] !== undefined) out[k] = n[k];
    }
    if (n.items) out.items = serializeMenu(n.items);
    return out;
  }).filter(Boolean);
}

function closePetMenu() {
  clearTimeout(petMenuShowTimer);
  petMenuShowTimer = null;
  petMenuShow = null;
  if (petMenuWin && !petMenuWin.isDestroyed()) petMenuWin.close();
  petMenuWin = null;
  petMenuTree = null;
  petMenuHandlers = new Map();
  petMenuPlace = null;
}

/* 菜单多大由内容决定，主进程先量个大概，好在弹出来之前把位置算对，
   免得先弹在错的角上再跳一下。渲染进程量准了之后会再报一次。

   菜单是级联的：左边一列（主面板）从头到尾不动，鼠标停在哪项，
   右边就弹出下一层；再深一层再往右弹一块。所以窗口宽度会随着
   展开的层数变，但主面板在屏幕上的位置必须钉死。 */
const PET_MENU_W = 248;      // 一块面板多宽（不含四周的阴影留白）
const PET_MENU_GAP = 12;     // 两块面板之间的缝
const PET_MENU_SHADOW = 10;  // 每块卡片四周给阴影留的透明边
const PET_MENU_STEP = PET_MENU_W + PET_MENU_GAP;

/* 主面板贴哪儿：默认从鼠标往右下长，右边放不下就往左翻，
   下边放不下就往上翻。算一次就定下来，后面子面板往哪边长
   都不会把主面板带跑。 */
function mainPanelPos(anchor, h) {
  const { workArea } = screen.getDisplayNearestPoint({ x: anchor.x, y: anchor.y });
  let x = anchor.x;
  let y = anchor.y;
  if (x + PET_MENU_W > workArea.x + workArea.width) x = anchor.x - PET_MENU_W;
  if (y + h > workArea.y + workArea.height) y = anchor.y - h;
  x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - PET_MENU_W, x));
  y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - h, y));
  return { x: Math.round(x), y: Math.round(y), workArea };
}

function openPetMenu(anchor) {
  closePetMenu();

  const tree = petMenuTemplate();
  petMenuTree = serializeMenu(tree);
  petMenuHandlers = collectMenuRuns(tree, new Map());

  // 先按内容估个高度，好在弹出来之前就把位置算对。
  // 数字跟 petmenu.css 里对齐：一行 31、分隔线 11、顶栏约 63、列表上下留白 11。
  let h = 74;
  for (const n of tree) {
    if (!n) continue;
    // 顶栏那一项在页面里画成头像卡片，不再单独占一行
    if (n.top) continue;
    if (n.type === 'separator') { h += 11; continue; }
    h += 31;
  }
  h = Math.min(h, 640);

  const main = mainPanelPos(anchor, h);
  const S = PET_MENU_SHADOW;

  /* 窗口一上来就按「最深的菜单」把宽度留够，之后展开/收起都不再改尺寸。
     为什么：往左弹时主面板要往右挪、窗口要往左长，这两件事隔着一次 IPC
     （实测差 20 毫秒）。那 20 毫秒里主面板已经挪到窗口外面，屏幕上就是
     整块菜单闪一下再冒出来 —— 用户看到的频闪就是这个。

     所以这里先把层数算出来，连同方向一起定好，窗口一次建到最终大小。 */
  const reserved = Math.max(1, menuDepth(tree) - 1);
  const roomRight = main.workArea.x + main.workArea.width - (main.x + PET_MENU_W);
  const roomLeft = main.x - main.workArea.x;
  const need = reserved * PET_MENU_STEP + S;
  const dir = roomRight >= need ? 1 : (roomLeft >= need ? -1 : (roomRight >= roomLeft ? 1 : -1));

  /* 两个方向占的总宽一样，都是「主面板 + 预留几层子面板」，只是主面板靠哪边：
     往右弹它贴窗口左边，往左弹它贴窗口右边。以前只给往左弹留宽度，
     往右弹时子面板伸到窗口外，被裁掉一截。 */
  const w = PET_MENU_W + S * 2 + reserved * PET_MENU_STEP;
  const x = dir < 0 ? main.x - S - reserved * PET_MENU_STEP : main.x - S;
  const y = main.y - S;
  petMenuPlace = { anchor, mainX: main.x, mainY: main.y, mainH: h, workArea: main.workArea, dir, reserved };

  const w0 = new BrowserWindow({
    width: w,
    height: h + S * 2,
    x,
    y,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    title: 'Pak Buddy 菜单',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  petMenuWin = w0;
  w0.setAlwaysOnTop(true, 'screen-saver');
  w0.loadFile(path.join(__dirname, 'renderer', 'petmenu.html'));

  /* 先把内容送过去，等它量出真实高度、窗口摆好了再显示。
     否则会先弹出一个高度不对的框，再「啪」地缩一下。 */
  w0.webContents.once('did-finish-load', () => {
    if (w0.isDestroyed()) return;
    w0.webContents.send('petmenu:data', {
      tree: petMenuTree,
      // 鼠标在哪、主面板钉在哪、屏幕能用到多大：页面靠这三个自己决定
      // 子面板往左还是往右弹，以及窗口总共要长多大
      anchor,
      main: { x: main.x, y: main.y, w: PET_MENU_W, h },
      workArea: main.workArea,
      shadow: PET_MENU_SHADOW,
      gap: PET_MENU_GAP,
      // 方向和各层宽度在这里就定死，页面不再自己算 —— 两边算出来要是
      // 不一致，主面板就会在展开时被挪一下，那又闪了
      dir,
      reserved,
      // 窗口现在在屏幕上的位置：往左弹时它比主面板靠左一大截，
      // 页面拿它算子面板的上下位置
      win: { x: Math.round(x), y: Math.round(y) },
    });
  });

  const showMenu = () => {
    if (w0.isDestroyed() || w0.isVisible()) return;
    clearTimeout(petMenuShowTimer);
    petMenuShowTimer = null;
    w0.show();
    w0.focus();
    // 显示出来了，让页面开始播入场动画
    w0.webContents.send('petmenu:show');
  };
  // 页面量准高度后会自己叫一声；万一它没叫，这里兜底，别一直不显示
  petMenuShow = showMenu;
  petMenuShowTimer = setTimeout(showMenu, 300);

  // 点到别处 / 切走就收起来
  w0.on('blur', () => {
    // 点菜单里会开别的窗口，那一下也会 blur；稍等一下再判断，
    // 免得刚点完就被自己关掉。
    setTimeout(() => {
      if (w0.isDestroyed()) return;
      if (!w0.isFocused() && petMenuWin === w0) closePetMenu();
    }, 120);
  });
  // 只清自己那一份：否则连着开两次时，旧窗口关掉会把新窗口的记录也抹了，
  // 新菜单就再也关不掉了（实测能卡在屏幕上）。
  w0.on('closed', () => {
    if (petMenuWin === w0) closePetMenu();
  });
}

ipcMain.on('pet:menu', (_e, pos) => {
  if (!win || win.isDestroyed()) return;
  // 优先用鼠标位置；拿不到就贴着宠物窗口右上角弹
  let anchor = pos && typeof pos.x === 'number' ? pos : null;
  if (!anchor) {
    const [wx, wy] = win.getPosition();
    anchor = { x: wx + petSize.w - 20, y: wy + 40 };
  }
  openPetMenu(anchor);
});

/* 这几个消息只认「当前这个菜单窗口」发来的。
   连着开两次菜单时，上一个窗口的延迟消息可能晚一步到，
   不认人就会误伤新开的那个。 */
function fromPetMenu(e) {
  return !!petMenuWin && !petMenuWin.isDestroyed() && e.sender === petMenuWin.webContents;
}

/* 菜单窗口那边点了某一项 / 要收起来 */
ipcMain.on('petmenu:pick', (e, key) => {
  if (!fromPetMenu(e)) return;
  const fn = petMenuHandlers.get(key);
  closePetMenu();
  // 先收菜单再执行：有些项会开新窗口，菜单还杵在上面挡着不好看
  if (fn) setTimeout(fn, 0);
});

ipcMain.on('petmenu:close', (e) => {
  if (fromPetMenu(e)) closePetMenu();
});

/* 菜单窗口量准了自己的大小，报回来重新摆一下。
   渲染进程会说清楚「主面板在窗口里离左边多远」——因为级联往右弹和
   往左弹，主面板在窗口里的位置是不一样的。这里按主面板在屏幕上的
   固定位置反推窗口该在哪儿，所以左边那一列从头到尾不会挪一下。 */
ipcMain.on('petmenu:resize', (e, size) => {
  if (!fromPetMenu(e) || !size || !petMenuPlace) return;
  const S = PET_MENU_SHADOW;
  const wantW = Math.max(80, Math.round(Number(size.w) || 0));
  const wantH = Math.max(80, Math.round(Number(size.h) || 0));
  const mainOff = Math.max(0, Math.round(Number(size.mainOff) || 0));
  if (!wantW || !wantH) return;

  // 页面第一次量完大小，说明摆好了，可以显示了
  if (petMenuShow) petMenuShow();

  const { workArea, mainX, mainY } = petMenuPlace;
  // 最多长到屏幕那么大，再大就靠面板自己滚
  const w = Math.min(wantW, workArea.width);
  const h = Math.min(wantH, workArea.height);

  // 主面板钉死在 mainX/mainY，窗口左边就跟着 mainOff 走
  let x = mainX - mainOff;
  let y = mainY - S;
  x = Math.max(workArea.x, Math.min(workArea.x + workArea.width - w, x));
  y = Math.max(workArea.y, Math.min(workArea.y + workArea.height - h, y));

  // 真被屏幕边挤过的话，主面板实际就不在原处了，按实际的记下来，
  // 下次展开/收起才不会越挤越偏
  const realMainX = Math.round(x) + mainOff;
  const realMainY = Math.round(y) + S;
  petMenuPlace.mainX = realMainX;
  petMenuPlace.mainY = realMainY;

  const b = petMenuWin.getBounds();
  if (Math.abs(b.width - w) < 2 && Math.abs(b.height - h) < 2 &&
      Math.abs(b.x - x) < 2 && Math.abs(b.y - y) < 2) return;

  petMenuWin.setBounds({ x: Math.round(x), y: Math.round(y), width: w, height: h });

  // 窗口挪了/变大了，页面里主面板的位置也得跟着更新（它要据此摆子面板）
  petMenuWin.webContents.send('petmenu:layout', {
    winX: Math.round(x), winY: Math.round(y), w, h,
    mainX: realMainX, mainY: realMainY, shadow: S,
  });
});

ipcMain.on('pet:openDevTools', () => { if (win) win.webContents.openDevTools({ mode: 'detach' }); });

/* ---------- 定时提醒：读写 ---------- */
// 时间统一存成 "HH:MM"，比较的时候好对上
function normalizeReminders(list) {
  return list
    .filter((r) => r && typeof r.time === 'string' && /^\d{2}:\d{2}$/.test(r.time))
    .map((r) => ({
      id: r.id || 'r' + Math.random().toString(36).slice(2, 9),
      time: r.time,
      text: String(r.text || '').trim() || '该做点什么啦',
      on: r.on !== false,          // 默认开着
    }))
    .sort((a, b) => a.time.localeCompare(b.time));
}

ipcMain.handle('remind:list', () => normalizeReminders(loadReminders()));

ipcMain.handle('remind:add', (_e, time, text) => {
  const t = String(time || '').trim();
  const s = String(text || '').trim();
  if (!/^\d{2}:\d{2}$/.test(t) || !s) return normalizeReminders(loadReminders());
  const list = normalizeReminders(loadReminders());
  list.push({ id: 'r' + Date.now() + Math.floor(Math.random() * 1000), time: t, text: s, on: true });
  const out = normalizeReminders(list);
  saveReminders(out); broadcastReminders(); return out;
});

ipcMain.handle('remind:update', (_e, id, time, text) => {
  const list = normalizeReminders(loadReminders());
  const it = list.find((x) => x.id === id);
  if (it) {
    if (/^\d{2}:\d{2}$/.test(String(time || ''))) it.time = time;
    if (String(text || '').trim()) it.text = String(text).trim();
  }
  const out = normalizeReminders(list);
  saveReminders(out); broadcastReminders(); return out;
});

// 开关某一条，不用删掉重加
ipcMain.handle('remind:toggle', (_e, id) => {
  const list = normalizeReminders(loadReminders());
  const it = list.find((x) => x.id === id);
  if (it) it.on = !it.on;
  saveReminders(list); broadcastReminders(); return list;
});

ipcMain.handle('remind:remove', (_e, id) => {
  const out = normalizeReminders(loadReminders()).filter((x) => x.id !== id);
  saveReminders(out); broadcastReminders(); return out;
});

ipcMain.on('remind:close', () => { if (remindWin && !remindWin.isDestroyed()) remindWin.close(); });

// 宠物启动时问一下久坐提醒设的是多少
ipcMain.handle('care:get', () => careMinutes());

/* 到点报食谱的设置：食谱窗口里读和改 */
ipcMain.handle('menu:getAnnounce', () => ({
  items: MENU_ANNOUNCE.map((a) => ({ key: a.key, name: a.name, ...menuAnnounceCfg()[a.key] })),
}));
ipcMain.handle('menu:setAnnounce', (_e, arg) => {
  const key = arg && arg.key;
  if (MENU_ANNOUNCE.some((a) => a.key === key)) {
    setMenuAnnounce(key, { on: arg.on, time: arg.time });
  }
  return { items: MENU_ANNOUNCE.map((a) => ({ key: a.key, name: a.name, ...menuAnnounceCfg()[a.key] })) };
});

/* ---------- 待办清单：读写 ---------- */
const TODO_PRI = ['high', 'normal', 'low'];
// 截止日期只认 2026-10-24 这种写法，而且得是日历上真有的日子；
// 别的（空、乱填的、2 月 30 号这种）一律当成「没设」
function cleanDue(due) {
  const s = String(due || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
  const [y, m, d] = s.split('-').map(Number);
  if (y < 1900 || y > 2999) return '';
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? s : '';
}

// 老数据没有优先级 / 截止日期字段，读出来时补上默认值，免得界面上显示成空的
function normalizeTodos(list) {
  return list.map((t) => ({
    ...t,
    pri: TODO_PRI.includes(t.pri) ? t.pri : 'normal',
    due: cleanDue(t.due),
  }));
}

ipcMain.handle('todo:list', () => normalizeTodos(loadTodos()));

ipcMain.handle('todo:add', (_e, text, pri, due) => {
  const t = String(text || '').trim();
  if (!t) return normalizeTodos(loadTodos());
  const list = loadTodos();
  list.push({
    id: Date.now() + '-' + Math.floor(Math.random() * 1000),
    text: t,
    done: false,
    pri: TODO_PRI.includes(pri) ? pri : 'normal',
    due: cleanDue(due),
  });
  saveTodos(list);
  broadcastTodos();
  return normalizeTodos(list);
});

/* 一次加好几条（会议纪要挑出来的待办走这条）。
   为什么不在界面里循环调 todo:add：那样每加一条都会存一次文件、
   广播一次，桌宠会连着应好几声。这里存一次、广播一次。 */
ipcMain.handle('todo:addMany', (_e, items) => {
  const arr = Array.isArray(items) ? items : [];
  const list = loadTodos();
  let added = 0;
  for (const it of arr) {
    const t = String((it && it.text) || '').trim();
    if (!t) continue;
    list.push({
      id: Date.now() + '-' + Math.floor(Math.random() * 100000) + '-' + added,
      text: t,
      done: false,
      pri: TODO_PRI.includes(it.pri) ? it.pri : 'normal',
      due: cleanDue(it.due),
    });
    added++;
  }
  if (!added) return { added: 0, list: normalizeTodos(list) };
  saveTodos(list);
  broadcastTodos();
  return { added, list: normalizeTodos(list) };
});

ipcMain.handle('todo:toggle', (_e, id) => {
  const list = loadTodos();
  const it = list.find((x) => x.id === id);
  if (it) it.done = !it.done;
  saveTodos(list);
  broadcastTodos();
  return normalizeTodos(list);
});

// 改文字
ipcMain.handle('todo:update', (_e, id, text) => {
  const t = String(text || '').trim();
  const list = loadTodos();
  const it = list.find((x) => x.id === id);
  if (it && t) it.text = t;
  saveTodos(list);
  broadcastTodos();
  return normalizeTodos(list);
});

// 改优先级
ipcMain.handle('todo:setPri', (_e, id, pri) => {
  const list = loadTodos();
  const it = list.find((x) => x.id === id);
  if (it && TODO_PRI.includes(pri)) it.pri = pri;
  saveTodos(list);
  broadcastTodos();
  return normalizeTodos(list);
});

// 改截止日期（传空字符串就是取消）
ipcMain.handle('todo:setDue', (_e, id, due) => {
  const list = loadTodos();
  const it = list.find((x) => x.id === id);
  if (it) it.due = cleanDue(due);
  saveTodos(list);
  broadcastTodos();
  return normalizeTodos(list);
});

ipcMain.handle('todo:remove', (_e, id) => {
  const list = loadTodos().filter((x) => x.id !== id);
  saveTodos(list);
  broadcastTodos();
  return normalizeTodos(list);
});

ipcMain.handle('todo:clearDone', () => {
  const list = loadTodos().filter((x) => !x.done);
  saveTodos(list);
  broadcastTodos();
  return normalizeTodos(list);
});

ipcMain.on('todo:close', () => { if (todoWin && !todoWin.isDestroyed()) todoWin.close(); });
// 会议纪要存完待办，顺手把清单窗口叫出来，让人看见东西真的进去了
ipcMain.on('todo:open', () => openTodoWindow());

/* ---------- 会议纪要：选文件 / 转写 / 复制 / 保存 ---------- */

const ASR_AUDIO_EXT = ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'opus', 'webm', 'flac', 'wma'];

ipcMain.handle('asr:status', () => {
  // 只回答「装没装」，不加载引擎 —— 加载要 1 秒，开窗口不该等这个
  try {
    const asr = require('./asr');
    const userData = app.getPath('userData');
    return { ready: asr.engineReady(userData) && asr.modelReady(userData) && asr.vadReady(userData) };
  } catch {
    return { ready: false };
  }
});

ipcMain.handle('asr:pickFile', async () => {
  const r = await dialog.showOpenDialog(asrWin && !asrWin.isDestroyed() ? asrWin : undefined, {
    title: '选一段录音',
    properties: ['openFile'],
    filters: [
      { name: '音频', extensions: ASR_AUDIO_EXT },
      { name: '所有文件', extensions: ['*'] },
    ],
  });
  if (r.canceled || !r.filePaths || !r.filePaths[0]) return null;

  const p = r.filePaths[0];
  const buf = fs.readFileSync(p);
  // 渲染进程拿不到完整路径（沙箱里读不了本地文件），
  // 所以这边读成二进制再送过去，那边照着转
  return { name: path.basename(p), size: buf.length, data: buf };
});

ipcMain.handle('asr:transcribe', async (_e, arrayBuf) => {
  if (!arrayBuf) throw new Error('没收到音频数据');
  return asrTranscribe(arrayBuf);
});

ipcMain.handle('asr:copy', (_e, text) => {
  clipboard.writeText(String(text || ''));
  return true;
});

ipcMain.handle('asr:save', async (_e, text) => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    + `-${pad(d.getHours())}${pad(d.getMinutes())}`;

  const { canceled, filePath } = await dialog.showSaveDialog(asrWin && !asrWin.isDestroyed() ? asrWin : undefined, {
    title: '保存会议记录',
    defaultPath: path.join(app.getPath('documents'), `会议记录-${stamp}.txt`),
    filters: [{ name: '文本文件', extensions: ['txt'] }],
  });
  if (canceled || !filePath) return { ok: false };

  try {
    fs.writeFileSync(filePath, String(text || ''), 'utf8');
    return { ok: true, path: filePath };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

/* 把纪要画成一张图存下来。
   ------------------------------------------------------------
   为什么要走「隐藏窗口 + 截图」这条路：
   纪要动辄几千像素高，比屏幕还高。系统截图只能截到屏幕那么大，
   Page.captureScreenshot 带 captureBeyondViewport 在这里会卡死（实测过）。
   所以反过来：开一个隐藏窗口，加载一个空白页，把卡片数据塞进去让它自己画，
   量出实际高度，用 setContentSize 把窗口撑到那么高（这个能超过屏幕），
   最后 capturePage 整张截下来。

   两个坑记在这：
   1. 窗口创建时的高度会被屏幕裁到工作区大小（要 2400 给 1392），
      所以高度必须建完再 setContentSize，不能在构造参数里给。
   2. show:false 的窗口 capturePage 照样能出真内容（解码 PNG 逐像素验过），
      不用为了截图把它闪一下。

   卡片宽度固定 760：群里转发时手机上看得清，又不至于宽到要点开原图。 */
const CARD_WIDTH = 760;
const CARD_MAX_H = 20000;   // 兜底：再长的会也就这么高，防止量错高度撑爆内存

async function captureMinutesCard(data) {
  let cardWin = null;
  try {
    cardWin = new BrowserWindow({
      width: CARD_WIDTH,
      height: 800,
      show: false,
      frame: false,
      backgroundColor: '#fbf6f1',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        // 隐藏窗口默认会被当成「被遮住」而降频，字体测量和绘制都会拖慢
        backgroundThrottling: false,
      },
    });

    await cardWin.loadFile(path.join(__dirname, 'renderer', 'card.html'));

    const payload = { ...data, width: CARD_WIDTH };
    await cardWin.webContents.executeJavaScript(
      `window.__renderCard(${JSON.stringify(payload)})`,
    );

    // 等一帧：字体换行、圆角阴影这些要等布局算完，立刻量会量矮
    await cardWin.webContents.executeJavaScript(
      `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`,
    );

    const needH = await cardWin.webContents.executeJavaScript(
      `Math.ceil(document.documentElement.scrollHeight)`,
    );
    const h = Math.max(200, Math.min(CARD_MAX_H, Math.ceil(Number(needH) || 0)));
    cardWin.setContentSize(CARD_WIDTH, h);

    // 撑高之后布局会重算一次，再等一帧
    await cardWin.webContents.executeJavaScript(
      `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`,
    );

    const image = await cardWin.capturePage();
    if (!image || image.isEmpty()) throw new Error('截图是空的');
    return { image, height: h };
  } finally {
    if (cardWin && !cardWin.isDestroyed()) cardWin.destroy();
  }
}

ipcMain.handle('asr:saveImage', async (_e, data) => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    + `-${pad(d.getHours())}${pad(d.getMinutes())}`;

  let shot;
  try {
    shot = await captureMinutesCard(data || {});
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }

  const { canceled, filePath } = await dialog.showSaveDialog(asrWin && !asrWin.isDestroyed() ? asrWin : undefined, {
    title: '保存会议纪要图',
    defaultPath: path.join(app.getPath('documents'), `会议纪要-${stamp}.png`),
    filters: [{ name: '图片', extensions: ['png'] }],
  });
  if (canceled || !filePath) return { ok: false, canceled: true };

  try {
    fs.writeFileSync(filePath, shot.image.toPNG());
    return { ok: true, path: filePath, height: shot.height };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

/* 把转写文字交给 AI 整理成纪要。
   跟聊天共用同一套接口地址 / 模型 / 钥匙，用户在「聊聊天 → 设置」里配一次就行。
   注意：这一段文字会发到配置的那个服务上，所以界面里得说清楚。 */
/* 待办那一节的格式是跟界面约好的：界面要按「谁 —— 做什么 —— 什么时候」
   拆成三截，填进待办清单。所以提示词里这三段的写法不能随便改，
   改了界面就拆不出来（会整条塞进「做什么」里，虽然不会崩）。
   「我」是留给界面的信号：谁写「我」，界面上那条就标一句「像是我」，
   但仍然默认不勾 —— 归属要用户自己确认。 */
function minutesSystem() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];

  return `你是一名资深会议记录员。用户会给你一段会议录音的逐句转写文字，每行前面是时间戳。
你要交出的是一份**没听过录音的人也能看懂的完整纪要** —— 他拿到这份就应当知道
会上发生了什么、为什么这么定、接下来谁做什么，不需要再去听录音。

请整理成一份会议纪要，用 Markdown，严格按这个结构：

## 一句话总结
（80~150 字。要交代四件事：这场会是干什么的、背景或起因是什么、
  主要卡在哪、最后定成什么样。写成能独立看懂的一段话，
  别写成「本次会议讨论了若干问题」这种空壳）

## 主要讨论
（5~8 个议题，按会上实际讨论的先后顺序排。每个议题一行，格式是「- **议题名**：展开」。
 展开写 3~5 句、100~200 字，要把这几件事说清楚：
   · 这个议题是怎么被提出来的（谁提的、为什么提）
   · 会上具体是怎么说的 —— 观点、方案、顾虑、反对意见，能引原话就引
   · 有没有拿数据、例子、竞品、成本来比
   · 最后收敛到什么程度：定了、没定、还是先记下来回去想
 有具体数字、型号、时间、人名、产品名、报价、尺寸就写进去 —— 这些是纪要里最值钱的东西。
 宁可把一个议题写透，也不要每件事都只沾一句。
 例：
 - **虚拟灯光的呈现方式**：会上明确虚拟灯光只是辅助，实拍的光效才是重点。
   有人担心聚光灯打出来的花影会和实景冲突，建议先用两盏灯试，确认边缘过渡自然再铺开。
   也有人提出虚拟灯光可以补实拍打不到的角度，但被指出预算里没有这一项。
   最后倾向于先在主展示区做一小块样板，看效果再决定要不要扩大。）

## 已定的事
（会上已经拍板的决定，一条一句话到两句话。每条写清楚三件事：
  定了什么 —— 为什么这么定（如果会上说了理由）—— 定了之后谁去做。
 没有理由或没指定人，就不用硬凑。没有就写「无」）

## 待办
（格式：- [ ] 谁 —— 做什么 —— 什么时候前）
（「谁」：没人认领的写「待定」；说话人明确说「我来做」「我明天出」这类自己认领的，写「我」）
（「做什么」：写具体，不要写「跟进一下」这种看不出干了啥的。
  会上说了具体做法的就带上，比如「按暖白/冷白两档重做色温条」）
（「什么时候前」：能算出具体日期的写成 2026-11-19 这种格式；说不清就写「时间未定」）
（今天是 ${today}，星期${week}。说「下周三」就按下一周的周三算）
（没有待办就写「无」）

要求：
- 只写录音里说过的内容，不要编造，不要补充录音里没有的建议、数字和人名
- 但不要漏：录音里说到的背景、数字、顾虑、举例、反对意见、没定下来的问题，
  都要写进对应的议题里。看纪要的人没听过录音，全靠你这份
- 会上没聊透、悬着的问题，也要如实写进议题里（「这块没定，回去再想」），
  不要为了好看把没结论的说成有结论
- 转写可能有错别字（同音字），按上下文理解，别照抄明显错的字
- 不要输出时间戳

关于说话人：
- 如果每行前面标了「说话人N」，那是机器按嗓音分出来的，只能说明「这几个字是同一个人说的」，
  不等于真名。写待办的时候，「谁」这一栏写「说话人N」，不要自己给人起名字
- 如果没标，说明分不出来，写「有人」，别瞎猜是谁
- 同一个说话人的编号在一场会里是一致的`;
}

/* 整理纪要专门用这个模型，跟聊天用的分开。

   为什么非分不可（2026-11-27 实测，同一场 103 分钟会议的真实转写、1101 句、
   3.2 万字，同一个服务、同一个提示词，连测 5 次）：
   - PakClaw-Max-2.0-claude（聊天在用的思考模型）：93.7 / 123.8 / 154.9 / 183.6 秒。
     它先「想」6000～9800 token 才动笔，思考量每次都不同，所以慢得没个准。
     程序原来只肯等 180 秒 —— 用户看到的就是「整理失败」，而服务其实答得出来。
   - PakClaw-Max-2.0-Turbo：7.7 / 9.5 / 11.0 秒，且不想（reasoning_tokens 为 0）。
     四次输出跟思考模型的信息量相当（都拆出了旋钮分工、双灯协同、六幺八节奏），
     没有出现编造。快不是拿质量换的。

   兜底仍保留用户配的那个模型：这个服务上没装 Turbo 的时候（换了地址），
   慢是慢点，至少还能用 —— 跟认菜单照片那边的思路一致。 */
const MINUTES_MODELS = ['PakClaw-Max-2.0-Turbo'];
/* Turbo 原来实测 8～11 秒，所以给了 90 秒。
   2026-11-28 把提示词要求加厚之后（每个议题 100~200 字、5~8 个议题），
   同一场 103 分钟的会实测 44～69 秒 —— 输出的字翻了一倍，时间也跟着涨。
   90 秒只剩二十来秒余量，服务一忙就会误判成「太慢」，用户又看到「整理失败」。
   给到 150 秒：仍然比思考模型（最长 184 秒）快一截，又留够了余量。 */
const MINUTES_FAST_TIMEOUT_MS = 150000;
// 兜底那个是思考模型，实测最长 184 秒，给 5 分钟
const MINUTES_SLOW_TIMEOUT_MS = 300000;

async function aiMinutesOnce(model, lines, timeoutMs) {
  const cfg = loadChatCfg();
  const key = loadChatKey();
  const endpoint = buildEndpoint(cfg.baseUrl);
  if (!endpoint || !key) throw new Error('还没配置好 AI');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + key,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: minutesSystem() },
          { role: 'user', content: lines },
        ],
        /* 思考 + 正文都算在这份额度里。2026-11-25 实测（103 分钟会议的真实转写）：
           额度 2000 时，一场 480 轮、约 1.2 万字的会，思考吃掉 2484 token，
           正文一个字没写出来 —— 用户看到的就是「服务没有返回内容」。
           320 轮时 finish_reason 已经是 length，正文被截断。
           给到 16000：够长会议思考（实测 2500～2800）+ 写完正文，又不至于离谱。
           32000 是这个服务能收的上限（见下面视觉那处的注释）。 */
        max_tokens: 16000,
        temperature: 0.3,
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const err = new Error('服务返回 ' + res.status + (body ? '：' + body.slice(0, 160) : ''));
      // 404/400 多半是这个模型在这个服务上没有，换下一个试
      err.tryModel = res.status === 404 || res.status === 400;
      throw err;
    }
    const data = await res.json();
    const ch = data && data.choices && data.choices[0];
    const text = String((ch && ch.message && ch.message.content) || '').trim();
    if (!text) {
      // 额度被「思考」吃光了，得把真实原因说出来，别只丢一句「没有内容」
      const err = new Error(ch && ch.finish_reason === 'length'
        ? 'AI 想得太久，把额度用完了，没来得及写纪要。再点一次试试'
        : '服务没有返回内容');
      err.tryModel = ch && ch.finish_reason === 'length';
      throw err;
    }
    return text;
  } finally {
    clearTimeout(timer);
  }
}

ipcMain.handle('asr:minutes', async (_e, payload) => {
  const pieces = (payload && Array.isArray(payload.pieces)) ? payload.pieces : [];
  if (!pieces.length) throw new Error('还没有转写结果');

  // 没配好就明说去哪儿配，别甩一句「未授权」让人摸不着头脑
  if (!chatReady()) {
    const c = loadChatCfg();
    const why = !c.enabled ? 'AI 功能还没打开'
      : !c.baseUrl || !c.model ? 'AI 接口还没填完'
      : 'AI 的钥匙还没填';
    return { ok: false, needSetup: true, message: why + '。到桌宠右键 →「聊聊天」→ 右上角设置里配一下就能用。' };
  }

  const fmt = (s) => {
    const t = Math.max(0, Math.round(s));
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  };
  // 逐句带上时间戳，模型能看出「谁先说的什么」，也方便它理解前后文。
  // 分出了说话人就再带个「说话人N」，让 AI 知道哪几句是同一个人说的 ——
  // 这样「他说」「我这边」这类指代才接得上。
  const lines = pieces
    .map((p) => {
      const who = p.speaker != null ? ` 说话人${p.speaker}` : '';
      return `[${fmt(p.start)}]${who} ${String(p.text || '').trim()}`;
    })
    .join('\n');

  const cfg = loadChatCfg();

  /* 转写没分出说话人时，AI 偶尔还是会把「谁」写成「说话人（团队）」。
     提示词里说好没标就写「有人」，这里兜一下 ——
     只动待办那一行的「谁」，正文一个字不碰。 */
  const hasSpeakers = pieces.some((p) => p.speaker != null);
  const tidyWho = (md) => (hasSpeakers ? md : String(md).replace(
    /^([ \t]*[-*][ \t]+\[[ xX]\][ \t]*)说话人[^\n—]*(?=\s*—)/gm,
    '$1有人 ',
  ));

  // 依次试：先快模型，不行再退回用户配的那个（可能是慢的思考模型）
  const tries = MINUTES_MODELS.map((model) => ({ model, timeout: MINUTES_FAST_TIMEOUT_MS }));
  if (!MINUTES_MODELS.includes(cfg.model)) {
    tries.push({ model: cfg.model, timeout: MINUTES_SLOW_TIMEOUT_MS });
  }

  let lastErr = null;
  for (const t of tries) {
    try {
      return { ok: true, markdown: tidyWho(await aiMinutesOnce(t.model, lines, t.timeout)) };
    } catch (e) {
      if (e && e.name === 'AbortError') {
        // 这个模型就是慢，等下去也没用，换下一个
        lastErr = new Error(t.model === cfg.model
          ? '等了 5 分钟还没回。这段可能太长，先试试只转一部分，或者稍后再点一次'
          : 'AI 服务这会儿太慢，等了 2 分半还没回。稍后再点一次试试');
        continue;
      }
      lastErr = e;
      // 没配好 / 参数错这类问题换模型也没用，直接抛
      if (!e || !e.tryModel) throw e;
    }
  }
  throw lastErr || new Error('没整理出来');
});

/* 就着这场会提问。
   关键是「只按录音里说的答」—— 不然模型会拿常识补出一堆会上没说的事，
   用户没法分辨哪句是真听来的、哪句是编的。所以提示词里明确要求：
   录音里没有就说没有，不要推测。
   带上前几轮问答，才能接着问「那谁负责？」这种省略主语的追问。 */
const ASK_SYSTEM = `你是一名会议助理。下面是一场会议的逐句转写文字（可能带错别字），以及已经整理好的纪要。

回答用户的问题时，严格遵守：
- 只根据这段录音的内容回答。录音里没说的，直接说「录音里没提到」
- 不要用常识或推测补充录音里没有的信息
- 如果问题涉及具体时间、人名、数字，尽量引用原话里的说法
- 转写可能有同音错别字，按上下文理解，不要照抄明显错的字
- 回答简短直接，一般两三句话；需要列举时用短句分行
- 不要输出时间戳
- 文字前面标了「说话人N」的话，那只是机器按嗓音分的编号，不是真名。
  可以用它区分「有几个人在说」「这句话是谁说的」，但不要给编号安上人名`;

ipcMain.handle('asr:ask', async (_e, payload) => {
  const question = String((payload && payload.question) || '').trim();
  const pieces = (payload && Array.isArray(payload.pieces)) ? payload.pieces : [];
  const history = (payload && Array.isArray(payload.history)) ? payload.history : [];
  const minutes = String((payload && payload.minutes) || '');

  if (!question) throw new Error('没收到问题');
  if (!pieces.length) throw new Error('还没有转写结果');

  if (!chatReady()) {
    const c = loadChatCfg();
    const why = !c.enabled ? 'AI 功能还没打开'
      : !c.baseUrl || !c.model ? 'AI 接口还没填完'
      : 'AI 的钥匙还没填';
    return { ok: false, needSetup: true, message: why + '。到桌宠右键 →「聊聊天」→ 右上角设置里配一下就能用。' };
  }

  const fmt = (s) => {
    const t = Math.max(0, Math.round(s));
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  };
  const transcript = pieces
    .map((p) => {
      const who = p.speaker != null ? ` 说话人${p.speaker}` : '';
      return `[${fmt(p.start)}]${who} ${String(p.text || '').trim()}`;
    })
    .join('\n');

  // 转写和纪要放在第一条用户消息里当「资料」，
  // 后面才是问答历史。这样资料只传一次，追问时不用重复塞。
  const context = `【转写】\n${transcript}\n\n【纪要】\n${minutes || '（还没整理）'}`;
  const msgs = [
    { role: 'system', content: ASK_SYSTEM },
    { role: 'user', content: context },
    // 只带最近几轮，带太多会变慢，而且早期的追问多半已经不需要了
    ...history.slice(-6).map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: String(m.text || '') })),
    { role: 'user', content: question },
  ];

  const cfg = loadChatCfg();
  const key = loadChatKey();
  const endpoint = buildEndpoint(cfg.baseUrl);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
      body: JSON.stringify({
        model: cfg.model,
        messages: msgs,
        /* 同样要给思考留地方（见上面纪要那处的实测）。
           问答本身短，但「想」这一下跟问题长短没关系，800 一样会被吃光。
           4000 够它想完再写一小段答案。 */
        max_tokens: 4000,
        temperature: 0.2,   // 问答要的是「照着资料说」，不是发挥
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error('服务返回 ' + res.status + (body ? '：' + body.slice(0, 160) : ''));
    }
    const data = await res.json();
    const text = String(data?.choices?.[0]?.message?.content || '').trim();
    if (!text) throw new Error('服务没有返回内容');
    return { ok: true, answer: text };
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('等了 2 分钟还没回，稍后再问一次');
    throw new Error(String(e && e.message || e));
  } finally {
    clearTimeout(timer);
  }
});

/* ---------- 会议纪要：手机录音上传 ----------
   临时开一台 https 小服务器，手机扫码打开网页录音，录完传到这边。

   为什么不直接在这边转：手机传上来的多半是 webm/opus 或 mp4/aac，
   主进程只有自己写的 WAV 解析。渲染进程里的 Chromium 什么都能解，
   所以这里只负责「收下来」，转码和转写还是走拖文件那条老路。 */
let phoneSrv = null;

function stopPhoneServer() {
  if (!phoneSrv) return;
  phoneSrv.stop();
  phoneSrv = null;
}

ipcMain.handle('asr:phoneStart', async () => {
  if (!asrWin || asrWin.isDestroyed()) return { ok: false, error: '会议纪要窗口没开' };

  // 已经开着就只报一遍现状，不用重新起
  if (phoneSrv && phoneSrv.running) {
    return { ok: true, url: phoneSrv.url, port: phoneSrv.port, ips: phoneSrv.ips };
  }

  const srv = new phoneUpload.PhoneUploadServer({
    userData: app.getPath('userData'),
    // 手机上传的录音直接进库：先存，再交给窗口去转文字。
    // 存失败就把失败原样回给手机，别让手机显示「传上去了」而电脑上什么也没有。
    library: recLibrary,
    onAudio: (buf, meta) => {
      const d = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const r = recordings.addRecording(recDir, recIndexFile, {
        buf,
        name: `手机录音 ${pad(d.getHours())}:${pad(d.getMinutes())}`,
        mime: meta && meta.type,
        src: 'phone',
      });
      if (!r.ok) return r;

      // 窗口在这期间被关了：录音已经存下来了，只是没人立刻转它
      if (asrWin && !asrWin.isDestroyed()) {
        asrWin.webContents.send('asr:phoneAudio', buf, { ...meta, id: r.entry.id, name: r.entry.name + '.' + r.entry.ext });
      }
      return { ok: true, id: r.entry.id };
    },
  });

  try {
    const info = await srv.start();
    phoneSrv = srv;
    return { ok: true, url: info.url, port: info.port, ips: info.ips };
  } catch (e) {
    try { srv.stop(); } catch {}
    return { ok: false, error: String(e && e.message || e) };
  }
});

ipcMain.handle('asr:phoneStop', () => {
  stopPhoneServer();
  return { ok: true };
});

// 窗口关了、程序退了，都得把服务器收掉，别留个端口在后台
ipcMain.handle('asr:phoneStatus', () => ({
  running: !!(phoneSrv && phoneSrv.running),
  url: phoneSrv ? phoneSrv.url : '',
}));

ipcMain.on('asr:close', () => {
  stopPhoneServer();
  if (asrWin && !asrWin.isDestroyed()) asrWin.close();
});

/* ---------- 录音库 ----------
   录音和它转出来的文字都留在本机：
     userData/pet-recordings.json  索引（哪几段、什么名字、多久）
     userData/pet-recordings/      音频文件 + <id>.text.json 文字
   存原格式不转码，手机传上来什么样就存什么样。规则都在 recordings.js。 */
const recIndexFile = path.join(app.getPath('userData'), 'pet-recordings.json');
const recDir = path.join(app.getPath('userData'), 'pet-recordings');

// 手机那台小站通过这个接口读写库，phone-upload.js 自己不碰 Electron
const recLibrary = {
  list: () => recordings.readList(recIndexFile),
  open: (id) => recordings.audioPathFor(recDir, recIndexFile, id),
  remove: (id, keepText) => recordings.removeRecording(recDir, recIndexFile, id, keepText),
};

/* 窗口里要直接播本机录音。地址长这样：pak-audio://rec/<16位id>
   只认库里真有的 id，别的（含 ../ 之类）一律 404。
   支持 Range：拖进度条、iOS 上播都得靠它。 */
function registerAudioProtocol() {
  protocol.handle('pak-audio', async (request) => {
    let u;
    try { u = new URL(request.url); } catch { return new Response('', { status: 400 }); }
    if (u.hostname !== 'rec') return new Response('', { status: 404 });

    const id = u.pathname.replace(/^\/+/, '');
    const got = recordings.audioPathFor(recDir, recIndexFile, id);
    if (!got) return new Response('', { status: 404 });

    let size;
    try { size = fs.statSync(got.path).size; } catch { return new Response('', { status: 404 }); }

    const head = {
      'Content-Type': got.mime || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      // <audio> 从 file:// 页面取这个协议算跨源，得放行
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
    };

    if (String(request.method || 'GET').toUpperCase() === 'OPTIONS') {
      return new Response(null, { status: 204, headers: head });
    }

    const range = recordings.parseRange(size, request.headers.get('range'));
    if (range && range.invalid) {
      return new Response(null, { status: 416, headers: { ...head, 'Content-Range': `bytes */${size}` } });
    }

    const start = range ? range.start : 0;
    const end = range ? range.end : size - 1;
    const len = Math.max(0, end - start + 1);

    if (String(request.method || 'GET').toUpperCase() === 'HEAD') {
      return new Response(null, {
        status: range ? 206 : 200,
        headers: {
          ...head,
          'Content-Length': String(len),
          ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
        },
      });
    }

    // 边读边发，不把整段几十 MB 读进内存
    const stream = fs.createReadStream(got.path, { start, end });
    return new Response(Readable.toWeb(stream), {
      status: range ? 206 : 200,
      headers: {
        ...head,
        'Content-Length': String(len),
        ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
      },
    });
  });
}

/* 本地选的 / 拖进来的录音也进库。
   注意存的是**原始文件**，不是转码后的 WAV —— 原始的体积小得多，
   而且重新转写时还要靠它。 */
ipcMain.handle('rec:add', (_e, payload) => {
  const p = payload || {};
  const r = recordings.addRecording(recDir, recIndexFile, {
    buf: p.data,
    name: p.name,
    mime: p.type,
    src: 'file',
  });
  if (!r.ok) return r;
  return { ok: true, id: r.entry.id, entry: r.entry };
});

ipcMain.handle('rec:list', () => ({ ok: true, list: recordings.readList(recIndexFile) }));

// 读回音频（重新转写用）。返回 Buffer，过 IPC 会变成 Uint8Array
ipcMain.handle('rec:read', (_e, id) => recordings.readAudio(recDir, recIndexFile, id));

ipcMain.handle('rec:remove', (_e, id, keepText) =>
  recordings.removeRecording(recDir, recIndexFile, String(id || ''), keepText !== false));

ipcMain.handle('rec:text', (_e, id) => recordings.readText(recDir, String(id || '')));

ipcMain.handle('rec:saveText', (_e, id, data) =>
  recordings.saveText(recDir, recIndexFile, String(id || ''), data || {}));

ipcMain.handle('rec:url', (_e, id) => {
  const e = recordings.findEntry(recIndexFile, String(id || ''));
  if (!e || !e.audio) return '';
  return 'pak-audio://rec/' + e.id;
});

/* ---------- 云养宠：读写 ----------
   数据存在 userData 里。规则（饿得快不快、几级长大）在 vpet.js。 */
const vpetFile = path.join(app.getPath('userData'), 'pet-vpet.json');

function loadVpetRaw() {
  try { return JSON.parse(fs.readFileSync(vpetFile, 'utf8')); } catch { return null; }
}
function saveVpetRaw(s) {
  try { fs.writeFileSync(vpetFile, JSON.stringify(s)); } catch {}
}
// 读出来顺手结算离线时间，并写回去（不然每次读都从同一个旧时间点开始饿）
function loadVpet() {
  const raw = loadVpetRaw();
  if (!raw) return null;
  const s = vpet.normalize(raw);
  if (!s) return null;
  saveVpetRaw(s);
  return s;
}
function vpetSummaryNow() {
  const s = loadVpet();
  return s ? vpet.summary(s) : { on: false };
}
function pushVpet() {
  const st = vpetSummaryNow();
  if (vpetWin && !vpetWin.isDestroyed()) vpetWin.webContents.send('vpet:changed', st);
  return st;
}

/* ---------- 变身 ----------
   云养宠窗口里点「变身」，桌宠就顶着正在养的那只的样子。
   这里只管两件事：记着变没变（存在 pet-state.json 里，关掉再开还在），
   以及把「现在该长什么样」推给桌宠窗口。
   画成什么样、怎么摆，由 renderer/pet.js 自己决定。 */
function vpetLookNow() {
  if (!loadState().vpetLook) return { on: false };
  // 只用 normalize 校验一下，不走 loadVpet —— 那个每次都会把存档写回磁盘，
  // 而这里会被右键菜单频繁调用，没必要为看一眼名字就去写盘
  const s = vpet.normalize(loadVpetRaw());
  if (!s) return { on: false };
  return { on: true, species: s.species, variant: s.variant, name: s.name };
}
function pushVpetLook() {
  const look = vpetLookNow();
  if (win && !win.isDestroyed()) win.webContents.send('pet:look', look);
  if (vpetWin && !vpetWin.isDestroyed()) vpetWin.webContents.send('vpet:look', look);
  return look;
}
// 好友名单 / 串门名单变了，单独推一条，不用整只宠物重画
function pushVpetSocial() {
  if (!vpetWin || vpetWin.isDestroyed()) return;
  vpetWin.webContents.send('vpet:social', {
    friends: friendStateForUi(),
    visits: visitList(),
    trip: tripForUi(),
  });
}

ipcMain.handle('vpet:state', () => ({
  kinds: vpet.KINDS,
  state: vpetSummaryNow(),
  // 串门要的东西一起给：好友名单、谁在线、现在有谁在客厅里、自家那只在不在家
  friends: friendStateForUi(),
  visits: visitList(),
  trip: tripForUi(),
  // 桌宠现在有没有变成这只的样子，窗口里的「变身」按钮照着画
  look: vpetLookNow(),
}));

/* 变身 / 变回来。
   变身要的是「正在养的那只」，所以这里现读一次存档，
   不靠界面传 species 过来 —— 界面上显示的可能是别的东西。 */
ipcMain.handle('vpet:lookSet', (_e, on) => {
  const want = !!on;
  if (want) {
    const s = loadVpet();
    if (!s) return { ok: false, error: '还没有养宠物', look: { on: false } };
  }
  saveState({ vpetLook: want });
  return { ok: true, look: pushVpetLook() };
});

// 桌宠窗口启动时问一次：我该长什么样
ipcMain.handle('pet:lookGet', () => vpetLookNow());

// 变身图读不出来（文件没了 / 坏了）：把状态也清掉，别留个点不动的「变回去」
ipcMain.on('pet:lookFail', () => {
  if (!loadState().vpetLook) return;
  saveState({ vpetLook: false });
  pushVpetLook();
});

ipcMain.handle('vpet:adopt', (_e, cfg) => {
  const c = cfg || {};
  const s = vpet.adopt(c.species, c.variant, c.name);
  if (!s) return { ok: false, error: '没认出这种小动物' };
  saveVpetRaw(s);
  // 变了身又换了一只：桌宠得跟着换成新的样子，不能还顶着上一只
  pushVpetLook();
  return { ok: true, state: vpet.summary(s) };
});

ipcMain.handle('vpet:act', (_e, action) => {
  const s = loadVpet();
  if (!s) return { ok: false, reason: 'no-pet', msg: '还没有养宠物。', state: { on: false } };
  const r = vpet.act(s, action);
  // 把结算后的数值存回去（离线结算 + 这次操作的结果）
  if (r.data) saveVpetRaw(r.data);
  else saveVpetRaw(s);
  return r;
});

ipcMain.handle('vpet:rename', (_e, name) => {
  const s = loadVpet();
  if (!s) return { ok: false, error: '还没有养宠物' };
  const n = String(name || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 10);
  if (!n) return { ok: false, error: '名字不能是空的' };
  s.name = n;
  saveVpetRaw(s);
  return { ok: true, state: vpet.summary(s) };
});

ipcMain.handle('vpet:reset', () => {
  try { fs.unlinkSync(vpetFile); } catch {}
  // 不把 vpetLook 清掉：那是「变身开着」这个意向本身。
  // 宠物暂时没了，vpetLookNow 自然给 on:false，桌宠先变回原样；
  // 回头再领养一只，变身自动接上，顶着新的那只 —— 跟「换一只」时
  // 桌宠跟着换样子是一个道理，不用再点一次。
  const look = pushVpetLook();
  return { ok: true, state: { on: false }, look };
});

ipcMain.on('vpet:close', () => { if (vpetWin && !vpetWin.isDestroyed()) vpetWin.close(); });

// 宠物在头顶说一句（领养成功、升级时用）
ipcMain.on('vpet:say', (_e, text) => {
  if (win && !win.isDestroyed()) {
    win.webContents.send('pet:gameText', text);
    win.webContents.send('pet:action', 'gameSay');
  }
});

/* ---------- 每周食谱：读写 ---------- */
// 把某一周整理成界面直接能画的样子
function menuWeek(weekStart) {
  const all = loadMenu();
  const mon = weekStart ? new Date(weekStart + 'T00:00:00') : mondayOf(new Date());
  const key = ymd(mon);
  const saved = all[key] || {};
  const todayKey = ymd(new Date());

  const days = MENU_DAYS.map((d, i) => {
    const date = ymd(addDays(mon, i));
    const cell = saved[d] || {};
    return {
      key: d,
      label: MENU_DAY_NAMES[i],
      date,
      isToday: date === todayKey,
      b: String(cell.b || ''),
      l: String(cell.l || ''),
      d: String(cell.d || ''),
    };
  });

  return { weekStart: key, days };
}

ipcMain.handle('menu:get', (_e, weekStart) => menuWeek(weekStart));

/* 清空某一周。只删这一周，别的周不动 —— 免得手一滑把整本食谱都抹了。 */
ipcMain.handle('menu:clear', (_e, weekStart) => {
  const all = loadMenu();
  const key = String(weekStart || ymd(mondayOf(new Date())));
  delete all[key];
  saveMenu(all);
  return menuWeek(key);
});

ipcMain.handle('menu:set', (_e, { weekStart, day, meal, text }) => {
  if (!MENU_DAYS.includes(day) || !MENU_MEALS.includes(meal)) return menuWeek(weekStart);
  const all = loadMenu();
  const key = String(weekStart || ymd(mondayOf(new Date())));
  if (!all[key] || typeof all[key] !== 'object') all[key] = {};
  if (!all[key][day] || typeof all[key][day] !== 'object') all[key][day] = {};
  const t = String(text || '').trim().slice(0, MENU_CELL_MAX);
  if (t) all[key][day][meal] = t;
  else delete all[key][day][meal];       // 清空就把格子删掉，别留一堆空壳
  saveMenu(all);
  return menuWeek(key);
});

/* 今天的三餐 + 大概的饭点。
   午饭晚饭的时间跟着「到点报食谱」里改过的走，早餐固定 7:50。 */
function todayMeals() {
  const w = menuWeek();
  const day = w.days.find((d) => d.isToday);
  const cfg = menuAnnounceCfg();
  return [
    { key: 'b', name: '早上', text: day ? day.b : '', time: BREAKFAST_TIME },
    { key: 'l', name: '中午', text: day ? day.l : '', time: cfg.lunch.time },
    { key: 'd', name: '晚上', text: day ? day.d : '', time: cfg.dinner.time },
  ];
}

/* 现在最该吃哪一顿：
   刚开饭（饭后 90 分钟内）就还是这一顿，过了就等下一顿；
   三顿都过完了，就念晚饭。 */
function pickMealNow(meals, nowMin) {
  const toMin = (s) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || ''));
    return m ? Number(m[1]) * 60 + Number(m[2]) : -1;
  };
  const WINDOW = 90;
  const current = meals.find((m) => nowMin >= toMin(m.time) && nowMin <= toMin(m.time) + WINDOW);
  if (current) return current;
  return meals.find((m) => toMin(m.time) > nowMin) || meals[meals.length - 1];
}

// 宠物要念今天吃什么，问这个
ipcMain.handle('menu:today', () => {
  const now = new Date();
  const meals = todayMeals();
  const nearest = pickMealNow(meals, now.getHours() * 60 + now.getMinutes());
  const w = menuWeek();
  const day = w.days.find((d) => d.isToday);
  return {
    label: day ? day.label : '',
    b: day ? day.b : '',
    l: day ? day.l : '',
    d: day ? day.d : '',
    times: { b: meals[0].time, l: meals[1].time, d: meals[2].time },
    nearest: { key: nearest.key, name: nearest.name, text: nearest.text },
  };
});

ipcMain.on('menu:close', () => { if (menuWin && !menuWin.isDestroyed()) menuWin.close(); });

/* 今日运势：按当天日期算，同一天永远是同一份。
   存了生日就按生日对应的资料算。 */
ipcMain.handle('fortune:today', () => fortuneToday());

ipcMain.handle('fortune:reading', (_e, generic) => fortuneReading(!!generic));

ipcMain.handle('fortune:getCfg', () => {
  const cfg = loadFortuneCfg();
  return { ...cfg, sign: signOfBirthday(cfg.birthday), profile: fortuneProfile() };
});

/* 出生地列表。就这几个常用地点，没列到的自己填 IANA 时区名。 */
ipcMain.handle('fortune:places', () => tzlib.PLACES.map((p) => ({ id: p.id, name: p.name, tz: p.tz })));

/* 存资料。日期看不懂就直说，别悄悄存个错的。
   时辰、精确时间、性别都可以留空，留空就只算能算的那几柱。
   填了精确时间就以时间为准，时辰由它推出来，免得两个输入打架。 */
ipcMain.handle('fortune:setProfile', (_e, arg) => {
  const mbti = fortune.normalizeMbti(arg && arg.mbti);
  const b = fortune.parseBirthday(arg && arg.birthday);
  if (!b) {
    /* 只选了 MBTI、没填生日：也让它存下来 —— MBTI 本来就能单独用。
       生日那一套（时辰 / 地点 / 时区）全部清空，不留半截资料。 */
    const raw = String((arg && arg.birthday) || '').trim();
    if (!raw && mbti) {
      const cfg = { birthday: '', shichen: null, time: '', ziPeriod: null, place: '', tz: '', gender: '', mbti };
      saveFortuneCfg(cfg);
      return { ok: true, cfg, sign: null, profile: null };
    }
    return { ok: false, error: '日期没看懂，试试 1998-05-20 这样写' };
  }
  const rawTime = String((arg && arg.time) || '').trim();
  const time = rawTime ? fortune.parseBirthTime(rawTime) : null;
  if (rawTime && !time) {
    return { ok: false, error: '时间没看懂，试试 23:30 或 9:05 这样写' };
  }

  let shichen = fortune.normalizeShichen(arg && arg.shichen);
  let ziPeriod = fortune.normalizeZiPeriod(arg && arg.ziPeriod);
  if (time) {
    const t = fortune.shichenOfTime(time.h, time.mi);
    shichen = t.index;
    ziPeriod = t.ziPeriod;
  } else if (shichen !== 0) {
    ziPeriod = null;   // 只有子时才分早晚
  }

  // 出生地：选了地点就由地点给时区；也可以只填 IANA 时区名。
  // 填了但认不出来就报错，不静默退回本机时区 —— 那会算出一份看着像模像样的错结果。
  const placeId = String((arg && arg.place) || '').trim();
  const rawTz = String((arg && arg.tz) || '').trim();
  let tz = tzlib.zoneOfPlace(placeId);
  if (!tz && rawTz) tz = rawTz;
  if (placeId && !tzlib.zoneOfPlace(placeId)) {
    return { ok: false, error: '出生地没认出来，重新选一个，或者直接填时区名（如 Asia/Shanghai）' };
  }
  if (tz && !tzlib.zoneExists(tz)) {
    return { ok: false, error: '时区名没认出来，试试 Asia/Shanghai 这种写法' };
  }

  const cfg = {
    birthday: b.key,
    shichen,
    time: time ? time.key : '',
    ziPeriod,
    place: placeId,
    tz: tz || '',
    gender: arg && (arg.gender === 'f' || arg.gender === 'm') ? arg.gender : '',
    // MBTI 是自选的，认不出来就当没填；不报错，免得因为这一个字段挡住整张表
    mbti,
  };
  saveFortuneCfg(cfg);
  return { ok: true, cfg, sign: signOfBirthday(b.key), profile: fortuneProfile() };
});

/* 兼容旧接口：只改生日 */
ipcMain.handle('fortune:setBirthday', (_e, val) => {
  const b = fortune.parseBirthday(val);
  if (!b) {
    return { ok: false, error: '日期没看懂，试试 1998-05-20 这样写' };
  }
  const cur = loadFortuneCfg();
  saveFortuneCfg({ ...cur, birthday: b.key });
  return { ok: true, birthday: b.key, sign: signOfBirthday(b.key) };
});

ipcMain.handle('fortune:clearProfile', () => {
  saveFortuneCfg({ birthday: '', shichen: null, time: '', ziPeriod: null, place: '', tz: '', gender: '', mbti: '' });
  return { ok: true };
});

ipcMain.on('fortune:open', () => openFortuneWindow());
ipcMain.on('fortune:close', () => { if (fortuneWin && !fortuneWin.isDestroyed()) fortuneWin.close(); });

/* 起一卦：起卦时刻由主进程取，页面那边做不了手脚；
   问题只在内存里过一下，不落盘、不发送。 */
ipcMain.handle('hexagram:cast', (_e, question) => hexagram.castAt(new Date(), { question }));
ipcMain.on('hexagram:open', () => openHexagramWindow());
ipcMain.on('hexagram:close', () => { if (hexagramWin && !hexagramWin.isDestroyed()) hexagramWin.close(); });

// 「这次更新了什么」：页面加载完问一次要内容，关窗就收掉
ipcMain.handle('whatsnew:get', () => whatsNewPayload());
ipcMain.on('whatsnew:close', () => { if (whatsNewWin && !whatsNewWin.isDestroyed()) whatsNewWin.close(); });

/* ---------- 奇思妙想组 ----------
   读写都在主进程里走 HTTP，渲染进程只负责画。 */
ipcMain.handle('whatsnew:fbState', () => feedbackPayload());

ipcMain.handle('whatsnew:fbAdd', async (_e, text, parent) => {
  if (!feedbackCli) return { ok: false, error: '还没连上，先连一下' };
  const t = feedback.cleanText(text);
  if (!t) return { ok: false, error: '写点什么再发吧' };
  try {
    await feedbackCli.add(feedbackMyName(), t, myIdentity.priv, Number(parent) || 0);
    await feedbackRefresh();
    return { ok: true, state: feedbackPayload() };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('whatsnew:fbUpdate', async (_e, id, text) => {
  if (!feedbackCli) return { ok: false, error: '还没连上这块板' };
  const t = feedback.cleanText(text);
  if (!t) return { ok: false, error: '写点什么再保存吧' };
  try {
    await feedbackCli.update(Number(id), t, myIdentity.priv);
    await feedbackRefresh();
    return { ok: true, state: feedbackPayload() };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle('whatsnew:fbRemove', async (_e, id) => {
  if (!feedbackCli) return { ok: false, error: '还没连上这块板' };
  try {
    await feedbackCli.remove(Number(id), myIdentity.priv);
    await feedbackRefresh();
    return { ok: true, state: feedbackPayload() };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

// 找服务：先问上次连过的地址，再广播找一圈
ipcMain.handle('whatsnew:fbDiscover', async () => {
  const cfg = loadFeedbackCfg();
  const hosts = [];
  for (const u of [cfg.url, ...(cfg.remembered || [])]) {
    try { if (u) hosts.push(new URL(u).hostname); } catch {}
  }
  try {
    const found = await feedback.discoverFeedback(2500, hosts);
    return { ok: true, found };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err), found: [] };
  }
});

ipcMain.handle('whatsnew:fbConnect', (_e, url) => feedbackConnect(url));
ipcMain.handle('whatsnew:fbDisconnect', () => feedbackDisconnect());
ipcMain.handle('whatsnew:fbStartHost', (_e, opts) => feedbackStartHost(opts || {}));
ipcMain.handle('whatsnew:fbStopHost', () => feedbackStopHost());
ipcMain.handle('whatsnew:fbRefresh', () => feedbackRefresh());

ipcMain.handle('whatsnew:fbSetName', (_e, name) => {
  const n = feedback.cleanName(name);
  if (!n) return { ok: false, error: '名字不能是空的' };
  saveFeedbackCfg({ name: n });
  if (feedbackSrv) feedbackSrv.ownerName = n;
  return { ok: true, state: feedbackPayload() };
});

/* ---------- 快捷入口：企微 / OA ----------
   和桌面上那个「胶囊」用的是同一套参数，点了就直达，不用再找快捷方式。

   企微：先拉客户端；没装（或者挪了地方）就退回网页版。
   OA：走 Chrome 的 Default 配置文件打开 SSO 登录页 —— 这样浏览器里
       已经登过的会话能直接用，不用重新输账号密码。
       用 chrome_proxy.exe 而不是 chrome.exe：后者在浏览器已经开着的时候
       只会转手给现有窗口，带过去的参数不一定生效。
   路径都按「本机实际有没有」判断，找不到就退回默认浏览器，不硬来。 */
const WECOM_EXES = [
  'C:\\Program Files (x86)\\WXWork\\WXWork.exe',
  'C:\\Program Files\\WXWork\\WXWork.exe',
];
const WECOM_WEB = 'https://work.weixin.qq.com/';
const CHROME_PROXY = 'C:\\Users\\Administrator\\AppData\\Local\\google\\Chrome\\Application\\chrome_proxy.exe';
const OA_SSO_URL =
  'https://sso.pak.com.cn/login?app_id=68a344257cb9092047120b29&protocol=oidc' +
  '&finish_login_url=%2Finteraction%2Foidc%2F42bee13a-8431-4f42-a364-fb674adf2389%2Flogin' +
  '&login_page_context=';

function launchDetached(exe, args) {
  const argv = Array.isArray(args) ? args : [];
  if (process.env.PAK_QUICK_DRYRUN === '1') {
    quickCalls.push({ exe, args: argv });
    // 自测时打一行出来，端到端测试靠它确认点击真的传到了主进程
    console.log('[quick-dryrun] ' + exe + ' ' + argv.join(' '));
    return;
  }
  const { spawn } = require('child_process');
  const p = spawn(exe, argv, { detached: true, stdio: 'ignore' });
  p.unref();
}

function openQuickEntry(key) {
  try {
    if (key === 'wecom') {
      const exe = WECOM_EXES.find((p) => fs.existsSync(p));
      if (exe) {
        launchDetached(exe, []);
        return { ok: true, via: 'app' };
      }
      shell.openExternal(WECOM_WEB);
      return { ok: true, via: 'web' };
    }

    if (key === 'oa') {
      if (fs.existsSync(CHROME_PROXY)) {
        launchDetached(CHROME_PROXY, [
          '--profile-directory=Default',
          '--ignore-profile-directory-if-not-exists',
          OA_SSO_URL,
        ]);
        return { ok: true, via: 'app' };
      }
      shell.openExternal(OA_SSO_URL);
      return { ok: true, via: 'web' };
    }

    return { ok: false, error: '不认识的入口' };
  } catch (err) {
    // 客户端起不来也别让人干等着：退回网页，至少能进去
    try {
      if (key === 'wecom') shell.openExternal(WECOM_WEB);
      else if (key === 'oa') shell.openExternal(OA_SSO_URL);
      return { ok: true, via: 'web', fallback: true };
    } catch {
      return { ok: false, error: String(err && err.message || err) };
    }
  }
}

ipcMain.handle('quick:open', (_e, key) => openQuickEntry(String(key || '')));
// 入口能不能用（客户端装了没有），界面据此决定要不要标一句「走网页版」
ipcMain.handle('quick:info', () => ({
  wecom: WECOM_EXES.some((p) => fs.existsSync(p)),
  oa: fs.existsSync(CHROME_PROXY),
}));

/* 聊聊天：开窗口 / 关窗口 */
ipcMain.on('chat:open', () => openChatWindow());
ipcMain.on('chat:close', () => { if (chatWin && !chatWin.isDestroyed()) chatWin.close(); });

// 认菜单照片时读哪个食堂
ipcMain.handle('menu:getCfg', () => ({ canteen: loadMenuCfg().canteen, options: MENU_CANTEENS }));
ipcMain.handle('menu:setCfg', (_e, arg) => {
  const canteen = arg && arg.canteen;
  const ok = MENU_CANTEENS.some((c) => c.key === canteen);
  if (ok) saveMenuCfg({ canteen });
  return { canteen: loadMenuCfg().canteen, options: MENU_CANTEENS };
});

/* ---------- 每周食谱：拍张菜单照片，让 AI 认字填表 ---------- */

/* 认菜单照片专门用这个模型，跟聊天用的分开。

   为什么非分不可（2026-11-03 实测，同一张菜单图、同一个服务）：
   - PakClaw-Max-2.0-claude（聊天在用的）：先「想」1.5 万字，
     70 秒时还在想，给足额度也要 3 分钟以上，长提示词到 400 秒都没出正文。
     用户看到的就是「拖进去 / 截屏后半天都在识别」。

   为什么头一个是 Max-2.0-Turbo 而不是 flash-2.0-Turbo（2026-11-03 第二次数，
   同一张「A栋 / A1 两个食堂并排」的菜单图，42 个菜对答案）：
   - PakClaw-flash-2.0-Turbo：命中 2/42，三天全取成大饭堂那两列，
     「莴笋炒肉」认成「黄笋炒肉」。快是快，但选错了列还漏字，
     用户看到的就是「不区分高职和大饭堂了，菜名还漏字」。
   - PakClaw-flash-2.0：41/42。
   - PakClaw-Max-2.0-Turbo：42/42，连测 4 次全对（含压到 1400px/82 之后），
     10～65 秒，服务忙的时候慢一点。
   所以快模型里只有它是准的。单食堂的简单图 flash-turbo 也能认，
   但真实菜单大多是并排好几列，不能拿它赌。

   想关掉思考是关不掉的：thinking / reasoning_effort / reasoning.max_tokens
   这几种参数这个服务都不认，传了照样想。所以只能换模型。

   万一这个服务上没配这些模型（换了个地址），认不出来时自动退回聊天那个模型，
   慢是慢点，至少还能用。 */
const VISION_MODELS = ['PakClaw-Max-2.0-Turbo', 'PakClaw-flash-2.0'];
// Max-Turbo 实测 10～65 秒（服务忙的时候波动大），给到 90 秒再判它卡住。
// 兜底那个是思考模型，本来就慢，给宽一点。
const VISION_TIMEOUT_MS = 90000;
const VISION_SLOW_TIMEOUT_MS = 180000;

async function aiVision(prompt, dataUrls) {
  const cfg = loadChatCfg();
  const key = loadChatKey();
  const endpoint = buildEndpoint(cfg.baseUrl);
  if (!endpoint || !cfg.model || !key) throw new Error('还没配好 AI');

  // 依次试：先快模型，都不行再用聊天那个（可能是慢的思考模型）
  const tries = VISION_MODELS.map((model) => ({ model, timeout: VISION_TIMEOUT_MS }));
  tries.push({ model: cfg.model, timeout: VISION_SLOW_TIMEOUT_MS });

  let lastErr = null;
  for (const t of tries) {
    try {
      return await aiVisionOnce(prompt, dataUrls, t.model, t.timeout);
    } catch (err) {
      lastErr = err;
      // 没配好 / 参数错这类问题换模型也没用，直接抛
      if (!err || !err.tryModel) throw err;
    }
  }
  throw lastErr || new Error('AI 没读出来');
}

async function aiVisionOnce(prompt, dataUrls, model, timeoutMs) {
  const cfg = loadChatCfg();
  const key = loadChatKey();
  const endpoint = buildEndpoint(cfg.baseUrl);

  // 一张也行、几张也行，统一按数组处理
  const list = (Array.isArray(dataUrls) ? dataUrls : [dataUrls]).filter(Boolean);

  const once = async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs || VISION_TIMEOUT_MS);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + key,
        },
        body: JSON.stringify({
          model,
          messages: [{
            role: 'user',
            content: [
              { type: 'text', text: prompt },
              ...list.map((u) => ({ type: 'image_url', image_url: { url: u } })),
            ],
          }],
          // 思考 + 正文都算在这份额度里，给足，别让它想一半就断了。
          // 快模型几乎不思考，额度大也不会变慢；慢模型（兜底时）也能写完。
          // 32000 是这个服务能收的上限。
          max_tokens: Math.min(32000, 8000 + list.length * 12000),
          // 认字要准，别让它自由发挥
          temperature: 0.2,
        }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const err = new Error('服务返回 ' + res.status + (body ? '：' + body.slice(0, 120) : ''));
        // 404/400 多半是这个模型在这个服务上没有，换下一个模型试
        err.tryModel = res.status === 404 || res.status === 400;
        err.retryable = res.status >= 500;
        throw err;
      }
      const data = await res.json();
      const ch = data && data.choices && data.choices[0];
      const text = (ch && ch.message && ch.message.content) || '';

      // 正文是空的，多半是额度被「思考」吃光了。这时候别只说一句
      // 「没读出来」让人干瞪眼，把真实原因说清楚。
      if (!String(text).trim()) {
        const reason = ch && ch.finish_reason;
        const err = new Error(reason === 'length'
          ? 'AI 想得太久，把额度用完了，没来得及写答案。换张小一点的图，或者再试一次'
          : 'AI 没有返回内容' + (reason ? '（' + reason + '）' : ''));
        err.retryable = true;
        err.tryModel = reason === 'length';     // 这个模型想太久，换快的那个
        throw err;
      }
      return String(text).trim();
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    return await once();
  } catch (err) {
    // 超时 / 服务端抽风 / 空回答 —— 都值得再试一次。别的错（比如没配钥匙）直接抛。
    const retry = err && (err.name === 'AbortError' || err.retryable);
    if (!retry) throw err;
    // 超时这种「这个模型就是慢」的情况，重试一次大概率还是慢，交给外层换模型
    if (err.name === 'AbortError') { err.tryModel = true; throw err; }
    return await once();
  }
}

/* 从 AI 的回话里把 JSON 抠出来。
   模型经常不老实：有时候裹一层 ```json，有时候前面先客套两句。
   所以不能直接 JSON.parse，得先把最外层的 {} 找出来。 */
function parseMenuJson(text) {
  let s = String(text || '').trim();
  s = s.replace(/^```[a-zA-Z]*\s*/, '').replace(/```\s*$/, '').trim();
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;

  let d;
  try { d = JSON.parse(s.slice(a, b + 1)); } catch { return null; }
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;

  const out = {};
  for (const day of MENU_DAYS) {
    const src = d[day];
    const cell = { b: '', l: '', d: '' };
    if (src && typeof src === 'object') {
      for (const m of MENU_MEALS) {
        cell[m] = menuCellText(src[m]);
      }
    }
    out[day] = cell;
  }
  return out;
}

/* 把 AI 给的一格整理成「菜、菜、菜」这种字符串。
   现在提示词要的是数组（一道菜一个元素），但换个服务、换个模型
   可能还是回一个字符串，两种都收，别让整份结果白瞎。 */
function menuCellText(v) {
  if (Array.isArray(v)) {
    return v
      .map((x) => String(x == null ? '' : x).trim())
      .filter(Boolean)
      .join('、')
      .slice(0, MENU_CELL_MAX);
  }
  if (typeof v === 'string') return v.trim().slice(0, MENU_CELL_MAX);
  return '';
}

// 数一数这份表里填了几顿。0 就是「一个字都没读出来」。
function countMeals(week) {
  let n = 0;
  for (const day of MENU_DAYS) {
    const c = week && week[day];
    if (!c) continue;
    for (const m of MENU_MEALS) if (c[m]) n++;
  }
  return n;
}

/* 让 AI 认菜单照片。

   这里有个踩过的坑，别再改回去：
   之前为了让它答得快，加了一句「不要在思考过程里反复推敲、不要逐字分析」。
   结果它字面照做 —— 跳过看图，直接把上面那个空模板原样抄回来，
   表现就是「读不出来」（其实一个字都没看）。
   所以：不要叫它「别思考」，要叫它「认真看、必须填」。
   实测这两种说法差别就是 0 顿 和 21 顿。 */
/* 按「读哪个食堂」拼出提示词。
   菜单上常常并排放着好几个食堂（A栋 / A1高职），得点名要哪一组，
   不然它只会给你最左边那一列。
   早餐不分食堂，只有一列，所以不管选哪个食堂，早餐都照读。 */
function menuVisionPrompt(canteenKey) {
  const c = MENU_CANTEENS.find((x) => x.key === canteenKey) || MENU_CANTEENS[0];

  // 提示词别写太长：实测同一张图，长提示词会让思考型模型多想好几倍时间，
  // 短提示词 3 分钟能出结果，长提示词 6 分钟都出不来。规则压成几行就够。
  //
  // 每格要的是「数组」不是「一个字符串」（2026-11-03 踩的坑）：
  // 之前让它用「、」隔开，快模型为了省字把分隔符全吞了，
  // 回来是一串「开口红糖馒头鸡蛋炒(汤)面+米粉黄豆浆」，
  // 界面上就再也拆不成一行一个菜。改成数组，它没法糊在一起。
  return `读这张食堂菜单照片，只输出 JSON，不要解释，不要用 \`\`\` 包裹：
{"mon":{"b":[],"l":[],"d":[]},"tue":{"b":[],"l":[],"d":[]},"wed":{"b":[],"l":[],"d":[]},"thu":{"b":[],"l":[],"d":[]},"fri":{"b":[],"l":[],"d":[]},"sat":{"b":[],"l":[],"d":[]},"sun":{"b":[],"l":[],"d":[]}}
b 早餐 l 午餐 d 晚餐，一天一格。每格是一个数组，一道菜一个元素，菜名原样照抄，不要合并、不要省略。
照片里同一天有好几组（不同食堂）时，午餐晚餐只取「${c.hint}」那一组；
找不到「${c.hint}」就留空数组，不要拿别的食堂的菜来凑。
照片里没有的格子留空数组 []，认不出的字不要瞎猜，宁可留空。

三个必须做到的要求：
1. 先看清表头，把每一列属于哪个食堂对上号，再读那一列。别默认读最左边那两列。
2. 菜名一个字都不能少：表格里有几道菜就写几个元素，宁可写得慢，也不要漏掉汤、漏掉最后一个字。
3. 看不清的字照原样保留能看清的部分，不要用同音字去猜、不要自己改写成别的菜。`;
}

/* 把一张图交给 AI 认，返回填表用的那一周。
   几条上传路子（选文件 / 截屏 / 拖进来 / 粘贴）最后都走这里 ——
   压缩、认字、检查结果只写一份，免得各写一套、慢慢走样。 */
async function ocrMenuImage(img, label) {
  // 压一下再发：原图动辄好几兆，又慢又费钱，认字也用不着那么清楚
  const size = img.getSize();
  const MAX = 1400;
  if (size.width > MAX || size.height > MAX) {
    img = size.width >= size.height ? img.resize({ width: MAX }) : img.resize({ height: MAX });
  }
  const url = 'data:image/jpeg;base64,' + img.toJPEG(82).toString('base64');

  let text;
  try {
    text = await aiVision(menuVisionPrompt(loadMenuCfg().canteen), url);
  } catch (err) {
    return { ok: false, error: 'AI 没读出来：' + String(err && err.message || err) };
  }

  const week = parseMenuJson(text);
  if (!week) {
    return { ok: false, error: 'AI 读出来的东西看不懂，换张清楚点的照片试试', raw: text.slice(0, 300) };
  }
  // 认出来了，但一格菜名都没有 —— 多半是照片太糊、或者图里压根没有菜单。
  // 这跟「读不懂」是两回事，得分开说，不然用户不知道该改哪儿。
  if (countMeals(week) === 0) {
    return {
      ok: false,
      error: '照片里没认出菜名。可能是拍得太糊、反光，或者图里没有菜单文字。换张清楚点的试试',
      raw: text.slice(0, 300),
    };
  }
  return { ok: true, week, file: label, count: 1 };
}

ipcMain.handle('menu:importImage', async () => {
  if (!chatReady()) {
    return { ok: false, error: '还没配好 AI。先跟宠物聊天那里填好地址、模型和钥匙，再来用这个' };
  }

  const r = await dialog.showOpenDialog(menuWin && !menuWin.isDestroyed() ? menuWin : null, {
    title: '挑一张菜单照片',
    filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }],
    properties: ['openFile'],
  });
  if (r.canceled || !r.filePaths || !r.filePaths.length) return { ok: false, canceled: true };

  const file = r.filePaths[0];
  let img = null;
  try { img = nativeImage.createFromPath(file); } catch {}
  if (!img || img.isEmpty()) return { ok: false, error: '这张图打不开，换一张试试' };
  return ocrMenuImage(img, path.basename(file));
});

/* 拖进来 / 粘贴进来的图：渲染进程先读成 data URL 再送过来。
   这里只认图片，别的一律挡掉；太大的也不收 —— IPC 传几十兆会卡。 */
const MAX_IMPORT_CHARS = 24 * 1024 * 1024;

ipcMain.handle('menu:importData', async (_e, arg) => {
  if (!chatReady()) {
    return { ok: false, error: '还没配好 AI。先跟宠物聊天那里填好地址、模型和钥匙，再来用这个' };
  }

  const o = arg || {};
  let img = null;
  let label = '图片';

  if (o.fromClipboard) {
    const c = await clipApi.read();
    if (c.type !== 'image') {
      return { ok: false, error: '剪贴板里没有图片。先截个图（Win+Shift+S），再回来按 Ctrl+V' };
    }
    try { img = nativeImage.createFromBuffer(c.png); } catch {}
    label = '剪贴板里的图';
  } else {
    const url = String(o.dataUrl || '');
    if (!url) return { ok: false, error: '没收到图片' };
    if (!/^data:image\/(png|jpe?g|webp|bmp);base64,/i.test(url)) {
      return { ok: false, error: '这个不是图片，换一张试试' };
    }
    if (url.length > MAX_IMPORT_CHARS) {
      return { ok: false, error: '图片太大了（超过 24 MB），换张小点的试试' };
    }
    try { img = nativeImage.createFromDataURL(url); } catch {}
    label = o.name ? String(o.name).slice(0, 80) : '拖进来的图片';
  }

  if (!img || img.isEmpty()) return { ok: false, error: '这张图打不开，换一张试试' };
  return ocrMenuImage(img, label);
});

/* 截屏认菜单：把整个屏幕拍下来，铺一层半透明遮罩让用户框一块，
   框完只把那一块交给 AI。不用装别的工具，也不依赖系统截图快捷键。 */
let snipWin = null;
let snipResolve = null;      // 正在等用户框选的那个 Promise

function closeSnip(rect) {
  const w = snipWin;
  const done = snipResolve;
  // 先把状态清掉再关窗口：closed 事件里也会看一眼，
  // 不清的话可能被叫两次，Promise 就 resolve 两回了
  snipWin = null;
  snipResolve = null;
  if (w && !w.isDestroyed()) { try { w.close(); } catch {} }
  if (done) done(rect || null);
}

ipcMain.on('snip:done', (_e, rect) => closeSnip(rect));
ipcMain.on('snip:cancel', () => closeSnip(null));

/* 截屏框选：拍下整块屏，让用户框一块，返回那一块的 nativeImage。
   框取消 / 截不了 / 框得太小，都返回 { ok:false, error }。

   menu:snip（认菜单）和 room:snip（传头像）用的是同一套，
   所以参数都从外面传进来 —— 谁调用谁决定「截哪块屏」「先藏哪个窗口」。
   hint 是遮罩上那句提示，两个场景要框的东西不一样，说法得跟着变。 */
async function snipScreen({ nearWin = null, hideWin = null, hint = '' } = {}) {
  if (snipWin && !snipWin.isDestroyed()) return { ok: false, error: '已经在截了，先在屏幕上框一块' };

  // 截哪块屏：优先截「调用它的那个窗口」所在的那块
  let display = screen.getPrimaryDisplay();
  if (nearWin && !nearWin.isDestroyed()) {
    const b = nearWin.getBounds();
    display = screen.getDisplayNearestPoint({
      x: Math.round(b.x + b.width / 2),
      y: Math.round(b.y + b.height / 2),
    });
  }

  // 窗口先让开，不然它盖在要截的东西上面
  const wasVisible = !!(hideWin && !hideWin.isDestroyed() && hideWin.isVisible());
  if (wasVisible) hideWin.hide();
  // 等一帧，确保窗口真的从屏幕上消失了再拍
  await new Promise((r) => setTimeout(r, 120));

  // 只截「工作区」：Windows 不允许无边框窗口盖住任务栏，
  // 遮罩要是按整块屏开，系统会把它压矮一截，图就跟着纵向挤扁，
  // 框选位置也会偏。截图和遮罩都对齐工作区，两边像素一一对应。
  const area = display.workArea || display.bounds;

  let shot = null;
  try {
    const scale = display.scaleFactor || 1;
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: {
        width: Math.round(display.size.width * scale),
        height: Math.round(display.size.height * scale),
      },
    });
    const src = sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
    if (src && !src.thumbnail.isEmpty()) shot = src.thumbnail;
    if (shot) {
      // 整屏图里抠出工作区那一块（任务栏在上面 / 左边时也要对）
      const full = shot.getSize();
      const ox = Math.max(0, Math.round((area.x - display.bounds.x) * scale));
      const oy = Math.max(0, Math.round((area.y - display.bounds.y) * scale));
      const ow = Math.min(full.width - ox, Math.round(area.width * scale));
      const oh = Math.min(full.height - oy, Math.round(area.height * scale));
      if (ow > 0 && oh > 0 && (ox || oy || ow !== full.width || oh !== full.height)) {
        shot = shot.crop({ x: ox, y: oy, width: ow, height: oh });
      }
    }
  } catch {}

  if (!shot) {
    if (wasVisible && hideWin && !hideWin.isDestroyed()) { hideWin.show(); hideWin.focus(); }
    return { ok: false, error: '截不了屏。可以先按 Win+Shift+S 截图，再回来按 Ctrl+V 粘贴' };
  }

  const imgUrl = 'data:image/png;base64,' + shot.toPNG().toString('base64');

  snipWin = new BrowserWindow({
    x: area.x,
    y: area.y,
    width: area.width,
    height: area.height,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    backgroundColor: '#000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  snipWin.setAlwaysOnTop(true, 'screen-saver');
  snipWin.loadFile(path.join(__dirname, 'renderer', 'snip.html'));

  // 图太大，等页面准备好再用 IPC 送过去，别塞进 URL
  snipWin.webContents.once('did-finish-load', () => {
    if (snipWin && !snipWin.isDestroyed()) {
      snipWin.webContents.send('snip:image', imgUrl);
      if (hint) snipWin.webContents.send('snip:hint', hint);
    }
  });

  const rect = await new Promise((resolve) => {
    snipResolve = resolve;
    snipWin.on('closed', () => {
      // 用户按了 Esc 或者被系统关掉
      const done = snipResolve;
      snipResolve = null;
      snipWin = null;
      if (done) done(null);
    });
  });

  if (wasVisible && hideWin && !hideWin.isDestroyed()) {
    hideWin.show();
    hideWin.focus();
  }

  if (!rect) return { ok: false, canceled: true };

  // 框选的坐标是图片像素，这里再夹一遍，别越界
  const full = shot.getSize();
  const x = Math.max(0, Math.min(full.width - 1, Math.round(rect.x || 0)));
  const y = Math.max(0, Math.min(full.height - 1, Math.round(rect.y || 0)));
  const w = Math.max(1, Math.min(full.width - x, Math.round(rect.w || 0)));
  const h = Math.max(1, Math.min(full.height - y, Math.round(rect.h || 0)));
  if (w < 24 || h < 24) return { ok: false, error: '框得太小了，重新截一次，把要的那块框全一点' };

  let img = null;
  try { img = shot.crop({ x, y, width: w, height: h }); } catch {}
  if (!img || img.isEmpty()) return { ok: false, error: '截图读不出来，再截一次试试' };
  return { ok: true, img };
}

ipcMain.handle('menu:snip', async () => {
  if (!chatReady()) {
    return { ok: false, error: '还没配好 AI。先跟宠物聊天那里填好地址、模型和钥匙，再来用这个' };
  }
  const r = await snipScreen({ nearWin: menuWin, hideWin: menuWin, hint: '按住鼠标框出菜单' });
  if (!r.ok) return r;
  return ocrMenuImage(r.img, '刚截的图');
});

/* 传头像时「截一块屏幕」：跟认菜单共用同一套框选，
   只是不认字，直接把框出来的那块交回去当图片用。
   聊天室窗口先藏起来，不然遮罩底下就是它自己。 */
ipcMain.handle('room:snip', async (_e, hint) => {
  const r = await snipScreen({
    nearWin: roomWin, hideWin: roomWin,
    hint: String(hint || '').slice(0, 40) || '按住鼠标框出想要的画面',
  });
  if (!r.ok) return r;
  return { ok: true, dataUrl: 'data:image/png;base64,' + r.img.toPNG().toString('base64') };
});

/* 把 AI 读出来的内容填进表格。
   只覆盖它读到东西的格子，原来填着、它没读到的保持不动 ——
   免得认漏一格就把你之前写的抹掉了。 */
ipcMain.handle('menu:applyWeek', (_e, { weekStart, week }) => {
  const all = loadMenu();
  const key = String(weekStart || ymd(mondayOf(new Date())));
  if (!all[key] || typeof all[key] !== 'object') all[key] = {};

  for (const day of MENU_DAYS) {
    const src = week && week[day];
    if (!src || typeof src !== 'object') continue;
    if (!all[key][day] || typeof all[key][day] !== 'object') all[key][day] = {};
    for (const m of MENU_MEALS) {
      const v = String(src[m] || '').trim().slice(0, MENU_CELL_MAX);
      if (v) all[key][day][m] = v;
    }
  }

  saveMenu(all);
  return menuWeek(key);
});

/* ---------- 剪贴板：读写 ---------- */
// 列表给渲染进程时，图片换成 data URL，渲染进程直接能显示
ipcMain.handle('clip:list', () => {
  return loadClips().map((it) => {
    if (it.type === 'image') {
      let dataUrl = '';
      try {
        const buf = fs.readFileSync(clipImagePath(it.file));
        dataUrl = 'data:image/png;base64,' + buf.toString('base64');
      } catch {}
      return { ...it, dataUrl };
    }
    return it;
  });
});

// 把某条重新放回系统剪贴板
ipcMain.handle('clip:copy', async (_e, id) => {
  const it = loadClips().find((x) => x.id === id);
  if (!it) return false;
  try {
    if (it.type === 'text') {
      await clipApi.writeText(it.text);
    } else {
      const buf = fs.readFileSync(clipImagePath(it.file));
      await clipApi.writeImage(buf);
    }
    // 自己写进去的，别当成新内容又存一遍
    lastClipSig = await clipSignature();
    return true;
  } catch { return false; }
});

// 把图片另存为文件（弹系统保存框）
ipcMain.handle('clip:saveImage', async (_e, id) => {
  const it = loadClips().find((x) => x.id === id);
  if (!it || it.type !== 'image') return { ok: false };

  const src = clipImagePath(it.file);
  const stamp = new Date(it.at || Date.now());
  const pad = (n) => String(n).padStart(2, '0');
  const name = `剪贴板图片-${stamp.getFullYear()}${pad(stamp.getMonth() + 1)}${pad(stamp.getDate())}-${pad(stamp.getHours())}${pad(stamp.getMinutes())}${pad(stamp.getSeconds())}.png`;

  const { canceled, filePath } = await dialog.showSaveDialog(clipWin || win, {
    title: '保存图片',
    defaultPath: path.join(app.getPath('pictures'), name),
    filters: [{ name: 'PNG 图片', extensions: ['png'] }],
  });
  if (canceled || !filePath) return { ok: false };

  try {
    fs.copyFileSync(src, filePath);
    return { ok: true, path: filePath };
  } catch { return { ok: false }; }
});

ipcMain.handle('clip:remove', (_e, id) => {
  const list = loadClips();
  const it = list.find((x) => x.id === id);
  if (it) removeClipFiles([it]);
  saveClips(list.filter((x) => x.id !== id));
  broadcastClips();
  return true;
});

ipcMain.handle('clip:clear', () => {
  removeClipFiles(loadClips());
  saveClips([]);
  broadcastClips();
  return true;
});

ipcMain.on('clip:close', () => { if (clipWin && !clipWin.isDestroyed()) clipWin.close(); });

/* ---------- 小游戏窗口 ---------- */
ipcMain.on('game:close', () => { if (gameWin && !gameWin.isDestroyed()) gameWin.close(); });

// 玩完一局让宠物在气泡里应一声（赢了 / 输了 / 平局）
ipcMain.on('game:say', (_e, text) => {
  if (win && !win.isDestroyed()) {
    win.webContents.send('pet:gameText', text);
    win.webContents.send('pet:action', 'gameSay');
  }
});

/* ============================================================
   聊天（本地兜底 + 可选接 AI）
   ------------------------------------------------------------
   不填接口地址 / 钥匙时：完全本地，不联网，按关键词回台词。
   填了之后：把你说的话发给那个 AI 服务，用它的回复。
   钥匙用 Windows 自带的加密（DPAPI）存，不写死在代码里，
   而且只有主进程能读到 —— 网页部分碰不到。
   ============================================================ */
const chatFile = path.join(app.getPath('userData'), 'pet-chat.json');
const chatSecretFile = path.join(app.getPath('userData'), 'pet-chat-secret.bin');

// 钥匙加密用的「盐」，随便一串固定值即可（DPAPI 本身按当前 Windows 账号加密）
const SECRET_SALT = 'pak-buddy-chat-v1';

function encryptSecret(plain) {
  const key = crypto.scryptSync(SECRET_SALT, 'pak-buddy', 32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]);
}

function decryptSecret(buf) {
  try {
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const enc = buf.subarray(28);
    const key = crypto.scryptSync(SECRET_SALT, 'pak-buddy', 32);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

// 设置（不含钥匙）：接口地址、模型名、是否启用
function loadChatCfg() {
  try {
    const c = JSON.parse(fs.readFileSync(chatFile, 'utf8'));
    return {
      baseUrl: typeof c.baseUrl === 'string' ? c.baseUrl : '',
      model: typeof c.model === 'string' ? c.model : '',
      enabled: !!c.enabled,
    };
  } catch {
    return { baseUrl: '', model: '', enabled: false };
  }
}
function saveChatCfg(cfg) {
  try {
    const cur = loadChatCfg();
    fs.writeFileSync(chatFile, JSON.stringify({ ...cur, ...cfg }));
  } catch {}
}

// 钥匙单独存，加密
function loadChatKey() {
  try { return decryptSecret(fs.readFileSync(chatSecretFile)); } catch { return ''; }
}
function saveChatKey(key) {
  try {
    if (!key) { try { fs.unlinkSync(chatSecretFile); } catch {} return; }
    fs.writeFileSync(chatSecretFile, encryptSecret(key));
  } catch {}
}

// 当前是否已经配好，可以走 AI
function chatReady() {
  const c = loadChatCfg();
  return !!(c.enabled && c.baseUrl && c.model && loadChatKey());
}

/* ---------- 本地兜底：按关键词回台词 ---------- */
function localReply(text) {
  const t = String(text || '').trim();
  const has = (...ws) => ws.some((w) => t.includes(w));

  if (!t) return '你想说什么呀？';

  // 时间 / 日期：这个不靠 AI 也能答对
  const now = new Date();
  if (has('几点', '时间', '现在几点')) {
    return `现在是 ${now.getHours()} 点 ${String(now.getMinutes()).padStart(2, '0')} 分`;
  }
  if (has('几号', '日期', '今天星期', '星期几', '周几')) {
    const wd = ['日', '一', '二', '三', '四', '五', '六'][now.getDay()];
    return `今天是 ${now.getMonth() + 1} 月 ${now.getDate()} 号，星期${wd}`;
  }

  // 打招呼
  if (has('你好', '您好', '哈喽', 'hello', 'hi', '在吗', '在不在')) {
    return pickLocal(['你好呀，我在的', '嗨，找我聊天吗', '在呢在呢，说吧']);
  }
  // 名字 / 身份
  if (has('你叫什么', '你是谁', '你的名字', '你是什么')) {
    return '我是 Pak Buddy，你的桌面小宠物～';
  }
  if (has('你会什么', '能做什么', '会做什么', '有什么功能')) {
    return '我会陪你聊天、记待办、定提醒、玩小游戏';
  }
  // 情绪
  if (has('谢谢', '感谢', '多谢')) return pickLocal(['不客气～', '嘿嘿，应该的', '能帮上你就好']);
  if (has('再见', '拜拜', '晚安', '睡了')) return pickLocal(['拜拜，我在这儿等你', '晚安，做个好梦', '那我先眯一会儿～']);
  if (has('开心', '高兴', '好耶')) return pickLocal(['看你开心我也开心～', '那真是太好啦']);
  if (has('难过', '不开心', '累', '烦', 'emo', '压力')) {
    return pickLocal(['抱抱，歇一会儿吧', '别太勉强自己啦', '我陪你待一会儿']);
  }
  // 娱乐
  if (has('笑话', '讲个笑话', '逗我')) {
    return pickLocal([
      '有只猫去钓鱼，结果钓上来一条鱼，鱼说：你谁啊？猫说：我是猫。鱼说：那你别钓我了，我怕。',
      '为什么程序员总分不清万圣节和圣诞节？因为 Oct 31 == Dec 25。',
      '我问冰箱：你冷吗？冰箱说：我不冷，我保鲜。',
    ]);
  }
  if (has('唱歌', '唱首歌')) return '啦啦啦～我五音不全，还是别唱了';
  if (has('天气')) return '我这儿看不到窗外，你拉开窗帘看看吧～';
  // 问运势：按日期算，同一天答案固定
  if (has('运势', '运气', '幸运')) return fortune.fortuneText(fortuneToday());
  // 问生肖 / 八字 / 农历：都按存下的资料本地算，不劳烦 AI
  if (has('生肖', '属什么', '八字', '四柱', '农历')) {
    const p = fortuneProfile();
    if (!p) return '你还没告诉我生日～右键点「今日运势 → 每日运势解读」，在里面填一下就好';
    if (has('生肖', '属什么')) return `你属${p.zodiac}呀`;
    if (has('八字', '四柱')) {
      const dm = p.pillars.dayMaster ? `\n日主${p.pillars.dayMaster}` : '';
      const nt = p.note ? `\n（${p.note}）` : '';
      return `你的四柱是：${fortune.pillarsText(p.pillars)}${dm}${nt}`;
    }
    return `你的农历生日是：${p.lunarText}`;
  }
  // 问自己的星座：存了生日就直接说
  if (has('星座')) {
    const s = signOfBirthday(loadFortuneCfg().birthday);
    return s
      ? `你是${s.name}呀`
      : '你还没告诉我生日～右键点「今日运势 → 每日运势解读」，在里面填一下就好';
  }
  // 问吃什么：有排食谱就报现在最该吃的那一顿，没排就随口答
  if (has('吃什么', '吃啥', '午饭', '晚饭', '早饭', '早餐')) {
    const meals = todayMeals();
    const meal = pickMealNow(meals, now.getHours() * 60 + now.getMinutes());
    if (meal.text) return `${meal.name}吃：${meal.text}`;
    return pickLocal(['吃点热乎的吧', '要不来碗面？', '别又点外卖啦，好好吃一顿']);
  }

  // 没匹配上
  return pickLocal([
    '这个我还不太懂，你教教我？',
    '嗯…我有点没听懂',
    '你再说一遍好不好？',
    '这个话题我还没学会，等我变聪明一点～',
  ]);
}
function pickLocal(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

/* ---------- 接 AI：OpenAI 兼容格式 ---------- */
// 把 baseUrl 补成完整的 chat/completions 地址
function buildEndpoint(baseUrl) {
  let u = String(baseUrl || '').trim().replace(/\/+$/, '');
  if (!u) return '';
  if (/\/chat\/completions$/.test(u)) return u;
  return u + '/chat/completions';
}

async function aiReply(history) {
  const cfg = loadChatCfg();
  const key = loadChatKey();
  const endpoint = buildEndpoint(cfg.baseUrl);
  if (!endpoint || !cfg.model || !key) throw new Error('还没配置好');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);   // 30 秒还没回就当超时
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + key,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages: [
          { role: 'system', content: '你是 Pak Buddy，一只住在用户电脑桌面上的小宠物。说话简短、亲切、口语化，一般不超过两三句话，可以用一点可爱的语气，但不要卖萌过度。' },
          // 只带最近几轮，带太多会让模型想得越久、回得越慢
          ...history.slice(-8),
        ],
        /* 限制回复长度：不限制的话模型会写一大段，又慢又长，气泡里也放不下。
           但 300 太小 —— 思考型模型光「想」就要几百 token（见纪要那处的实测），
           额度被想光就一句话都不回，气泡直接空着。1500 够想完再写两三句。 */
        max_tokens: 1500,
        temperature: 0.8,
      }),
      signal: ctrl.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error('服务返回 ' + res.status + (body ? '：' + body.slice(0, 120) : ''));
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content;
    if (!text) throw new Error('服务没有返回内容');
    return String(text).trim();
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- IPC ---------- */
ipcMain.handle('chat:status', () => {
  const cfg = loadChatCfg();
  return { ready: chatReady(), enabled: cfg.enabled, baseUrl: cfg.baseUrl, model: cfg.model, hasKey: !!loadChatKey() };
});

ipcMain.handle('chat:save', (_e, { baseUrl, model, key, enabled, clearKey }) => {
  saveChatCfg({ baseUrl: String(baseUrl || '').trim(), model: String(model || '').trim(), enabled: !!enabled });
  // 清空钥匙必须由界面明确点「清除钥匙」触发（clearKey），
  // 保存别的设置时钥匙框留空 = 不改动，别顺手把钥匙删了。
  if (clearKey) saveChatKey('');
  else if (typeof key === 'string' && key.trim()) saveChatKey(key.trim());
  return { ready: chatReady() };
});

ipcMain.handle('chat:send', async (_e, { text, history }) => {
  const msg = String(text || '').trim();
  if (!msg) return { reply: '', via: 'local' };

  // 问今天吃什么：直接查食谱，别让 AI 瞎编。
  // 只报一顿：说清楚了哪顿就报哪顿，没说就报现在最该吃的，
  // 跟右键「食谱播报」一个口径。
  if (/吃什么|吃啥|食谱|午饭|晚饭|早饭|早餐/.test(msg)) {
    const meals = todayMeals();
    let meal = null;
    if (/早饭|早餐/.test(msg)) meal = meals[0];
    else if (/午饭|午餐/.test(msg)) meal = meals[1];
    else if (/晚饭|晚餐/.test(msg)) meal = meals[2];
    if (!meal) meal = pickMealNow(meals, new Date().getHours() * 60 + new Date().getMinutes());
    if (meal.text) return { reply: `${meal.name}吃：${meal.text}`, via: 'local' };
  }

  // 问运势：本地算，不劳烦 AI，也免得它随口编
  if (/运势|运气|幸运/.test(msg)) {
    return { reply: fortune.fortuneText(fortuneToday()), via: 'local' };
  }

  // 问生肖 / 八字 / 农历：也走本地，AI 不知道你的生日
  if (/生肖|属什么|八字|四柱|农历/.test(msg)) {
    const p = fortuneProfile();
    if (!p) {
      return { reply: '你还没告诉我生日～右键点「今日运势 → 每日运势解读」，在里面填一下就好', via: 'local' };
    }
    if (/生肖|属什么/.test(msg)) return { reply: `你属${p.zodiac}呀`, via: 'local' };
    if (/八字|四柱/.test(msg)) {
      const dm = p.pillars.dayMaster ? `\n日主${p.pillars.dayMaster}` : '';
      const nt = p.note ? `\n（${p.note}）` : '';
      return { reply: `你的四柱是：${fortune.pillarsText(p.pillars)}${dm}${nt}`, via: 'local' };
    }
    return { reply: `你的农历生日是：${p.lunarText}`, via: 'local' };
  }

  // 问自己的星座：也走本地，AI 不知道你的生日
  if (/星座/.test(msg)) {
    const s = signOfBirthday(loadFortuneCfg().birthday);
    return {
      reply: s
        ? `你是${s.name}呀`
        : '你还没告诉我生日～右键点「今日运势 → 每日运势解读」，在里面填一下就好',
      via: 'local',
    };
  }

  // 没配好就走本地，绝不联网
  if (!chatReady()) return { reply: localReply(msg), via: 'local' };

  const hist = Array.isArray(history) ? history : [];
  try {
    const reply = await aiReply([...hist, { role: 'user', content: msg }]);
    return { reply, via: 'ai' };
  } catch (err) {
    // 联网失败：不报错给用户看，悄悄退回本地台词，并说明一下
    return { reply: localReply(msg), via: 'local', note: '（AI 没连上，先用本地回复）', error: String(err && err.message || err) };
  }
});

/* ---------- Pak 聊天室 ---------- */
ipcMain.on('room:open', () => openRoomWindow());
ipcMain.on('room:close', () => { if (roomWin && !roomWin.isDestroyed()) roomWin.close(); });
// 收起来（不是关掉）：房间继续连着，桌宠头上挂未读数
ipcMain.on('room:hide', () => hideRoomWindow());

ipcMain.handle('room:state', () => roomState());

/* ---------- 局域网更新 ---------- */
// 现在有没有新版本、下到哪了。聊天室界面一打开就问一次。
ipcMain.handle('update:state', () => pushUpdate());

// 打开「放安装包」的文件夹。房主要把新包丢进去，得先找得着。
ipcMain.handle('update:openDir', async () => {
  try { fs.mkdirSync(updateDir, { recursive: true }); } catch {}
  const r = await shell.openPath(updateDir);
  return r ? { ok: false, error: r } : { ok: true };
});

// 把这个文件夹里的安装包分享出去（其实就是再扫一遍，扫到就立刻生效）
ipcMain.handle('update:rescan', () => {
  if (roomServer) roomServer.upCache = null;   // 别等 5 秒缓存，房主点了就重新扫
  const up = roomServer ? roomServer.findUpdate() : null;
  if (up && activeClient()) applyUpdateInfo({ version: up.version, size: up.size });
  return { ok: true, found: up ? { version: up.version, size: up.size } : null };
});

// 下新版本
ipcMain.handle('update:download', async () => {
  try {
    return await downloadRoomUpdate();
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

// 下好了，装
ipcMain.handle('update:install', (_e, file) => runRoomUpdate(file));

/* 房主自己装：安装包就在本机 update 文件夹里，不用从自己这儿下一遍。
   直接拿那份本地的拉起安装程序。 */
ipcMain.handle('update:installLocal', () => {
  const up = roomServer ? roomServer.findUpdate() : null;
  if (!up) return { ok: false, error: '文件夹里没找到安装包' };
  return runRoomUpdate(path.join(updateDir, up.name));
});

/* 上次在这个房间用的账号。界面拿它自动填，省得每次重打。
   没有记录（第一次来）就返回空，界面照常让人填。 */
ipcMain.handle('room:savedLogin', (_e, url) => loadRoomLogin(String(url || '')));

/* 用户不想再记住这个房间的账号，点「不用了」就清掉。 */
ipcMain.handle('room:forgetLogin', (_e, url) => {
  try {
    const cfg = loadRoomCfg();
    const saved = cfg.savedLogins && typeof cfg.savedLogins === 'object' ? cfg.savedLogins : {};
    if (saved[String(url || '')]) {
      delete saved[String(url || '')];
      saveRoomCfg({ savedLogins: saved });
    }
  } catch {}
  return { ok: true };
});

// 自动搜索：听 2.6 秒，看同一个网里有没有人开着聊天室
ipcMain.handle('room:discover', async () => {
  try {
    // 房主可能改过端口，敲门时把上次用的端口也问一遍
    const port = Number(loadRoomCfg().port) || DEFAULT_PORT;
    /* 敲门名单：连过的地址 + 来过我房间的人。
       第二类是关键 —— 同事连进来过，他的地址就存在硬盘上了，
       可我们只知道他的 IP，不知道他房间开在哪个端口。
       扫整个网段要 2 秒多，直接敲他这一台几毫秒就出结果。 */
    const remembered = parseRemembered(knownRooms());
    const seen = new Set(remembered.map((it) => it.host + ':' + it.port));
    for (const ip of peerHosts()) {
      // 端口按「默认端口 + 上次用过的端口」各敲一次，房主改过端口也找得到
      for (const p of new Set([DEFAULT_PORT, port])) {
        const key = ip + ':' + p;
        if (!seen.has(key)) { seen.add(key); remembered.push({ host: ip, port: p }); }
      }
    }
    return {
      rooms: await discoverRooms(3200, {
        port,
        // 连过的地址也一起敲：跨网段的房间只能靠这条找到
        remembered,
        // 隔壁网段也扫一遍：第一次连、还没记住地址时，靠这条找到
        extraNets: scanSubnets(),
      }),
    };
  } catch (err) {
    return { rooms: [], error: String(err && err.message || err) };
  }
});

// 从「连过的房间」里划掉一个（那台机器已经不用了 / 地址变了）
ipcMain.handle('room:forgetRoom', (_e, url) => {
  forgetRoom(url);
  return { ok: true, knownRooms: knownRooms() };
});

/* 用户自己填「还要扫哪些网段」。
   收的是 x.y.z. 这种 /24 前缀，或者 172.16.40.128 这种地址（自动截成前缀）。
   最多 3 个 —— 每个 254 个地址，多一个就多等一秒多。 */
ipcMain.handle('room:setSubnets', (_e, list) => {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    let s = String(raw || '').trim().replace(/\/+$/, '');
    if (!s) continue;
    // 三种写法都收：172.16.40 / 172.16.40. / 172.16.40.128
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) s = s.split('.').slice(0, 3).join('.') + '.';
    else if (/^\d{1,3}(\.\d{1,3}){2}$/.test(s)) s += '.';
    if (!/^\d{1,3}(\.\d{1,3}){2}\.$/.test(s)) continue;     // 只认 /24
    if (s.startsWith('127.') || out.includes(s)) continue;
    out.push(s);
    if (out.length >= 3) break;
  }
  saveRoomCfg({ extraSubnets: out });
  return { ok: true, manualSubnets: out, extraSubnets: scanSubnets() };
});

ipcMain.handle('room:host', async (_e, { name, port, avatar, myName }) => roomStartHost(name, port, avatar, myName));
ipcMain.handle('room:allowFirewall', () => allowFirewall());
ipcMain.handle('room:stopHost', () => { roomStopHost(); return { ok: true, state: roomState() }; });
ipcMain.handle('room:join', (_e, { url, name, pass, mode, avatar }) => roomJoin(url, name, pass, mode, avatar));
ipcMain.handle('room:leave', (_e, key) => roomLeave(key));
// 切到另一间房（标签页点一下）。不重连，只是换个「正在看」的。
ipcMain.handle('room:switch', (_e, key) => roomSwitch(key));
// 窗口最小化 / 重新打开时，界面要知道该显示哪间、有没有未读
ipcMain.handle('room:badge', () => pushRoomBadge());

// 从「用过的头像」里删掉一个
// 传完新头像就记下来。以前要等真正进房间才存，结果有人传完直接关窗口，
// 下次打开就找不到了 —— 存盘这一步挪到传完的当下。
ipcMain.handle('room:rememberAvatar', (_e, a) => {
  return { ok: true, avatarHistory: rememberAvatar(avatarFile, a) };
});
ipcMain.handle('room:forgetAvatar', (_e, a) => {
  return { ok: true, avatarHistory: forgetAvatar(avatarFile, a) };
});

// 清空聊天记录。只有自己开的房间才能清（别人开的房间，得由房主来清）。
ipcMain.handle('room:clear', async (_e, key) => {
  const s = sessionFor(key);
  if (!roomServer || !s || !s.hosting) return { ok: false, error: '这个房间不是你开的，得让房主来清' };
  try {
    if (s.client && s.client.token) await s.client.clear();
    else roomServer.clearMessages();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

/* 导出完整聊天记录（只有房主能用）。
   把存档拼成一份能直接看的文本，让用户挑个地方存下来。 */
ipcMain.handle('room:export', async (_e, key) => {
  const s = sessionFor(key);
  if (!roomServer || !s || !s.hosting) return { ok: false, error: '这个房间不是你开的，只有房主能导出聊天记录' };
  try {
    const d = (s.client && s.client.token)
      ? await s.client.archive()
      : { room: roomServer.name, messages: roomServer.data.archive };
    const msgs = (d && d.messages) || [];
    if (!msgs.length) return { ok: false, error: '这个房间还没有聊天记录' };

    const pad = (n) => String(n).padStart(2, '0');
    const line = (t) => {
      const x = new Date(t);
      return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())} ${pad(x.getHours())}:${pad(x.getMinutes())}:${pad(x.getSeconds())}`;
    };
    const body = msgs.map((m) => {
      if (m.kind === 'system') return `[${line(m.at)}] —— ${m.text}`;
      return `[${line(m.at)}] ${m.from}：${m.text}`;
    }).join('\n');
    const roomName = (d && d.room) || roomServer.name || 'Pak 聊天室';
    const text = `Pak 聊天室聊天记录\n房间：${roomName}\n导出时间：${line(Date.now())}\n共 ${msgs.length} 条\n${'='.repeat(40)}\n\n${body}\n`;

    const stamp = line(Date.now()).replace(/[-: ]/g, '').slice(0, 14);
    const r = await dialog.showSaveDialog(roomWin || undefined, {
      title: '保存聊天记录',
      defaultPath: path.join(app.getPath('documents'), `Pak聊天记录-${stamp}.txt`),
      filters: [{ name: '文本文件', extensions: ['txt'] }],
    });
    if (r.canceled || !r.filePath) return { ok: false, error: '取消了' };
    fs.writeFileSync(r.filePath, text, 'utf8');
    return { ok: true, file: r.filePath, count: msgs.length };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

/* 发消息。text 是文字，img 是 data:image/... 的图片，to 是私聊对象（不填就是发房间）。
   房主和成员都走同一条路：发给服务器，再由服务器推给该看的人（包括自己）。 */
ipcMain.handle('room:send', async (_e, { text, img, to, sticker, room } = {}) => {
  const s = sessionFor(room);
  const c = s && s.client;
  if (!c) return { ok: false, error: '还没进房间' };
  try {
    await c.send(text || '', { img, to, sticker: !!sticker });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

/* ---------- 表情包 ----------
   存在本机（userData/pet-stickers.json + pet-stickers/ 文件夹），
   发出去还是走普通图片那条路，所以对端什么都不用改也能收到。 */
const stickerFile = path.join(app.getPath('userData'), 'pet-stickers.json');
const stickerDir = path.join(app.getPath('userData'), 'pet-stickers');

ipcMain.handle('sticker:list', () => stickers.readList(stickerFile));
ipcMain.handle('sticker:add', (_e, payload) => stickers.addSticker(stickerDir, stickerFile, payload || {}));
ipcMain.handle('sticker:remove', (_e, id) => stickers.removeSticker(stickerDir, stickerFile, id));
ipcMain.handle('sticker:read', (_e, id) => stickers.readSticker(stickerDir, stickerFile, id));
ipcMain.handle('sticker:touch', (_e, id) => ({ ok: true, list: stickers.touchSticker(stickerFile, id) }));

/* 取一张聊天图片的原始内容（data URL）。
   界面上要给「存为表情」压缩它，可图在房主服务器上，跨域画到画布会读不出来，
   所以由主进程去取，取回来是一串干净的数据。 */
ipcMain.handle('room:imgData', async (_e, name, room) => {
  const s = sessionFor(room);
  const c = s && s.client;
  if (!c) return { ok: false, error: '还没进房间' };
  const n = String(name || '');
  if (!/^[0-9a-f]{16}\.(png|jpg|webp)$/.test(n)) return { ok: false, error: '这张图不行' };
  try {
    const res = await fetch(c.imgUrl(n), { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return { ok: false, error: '取不到这张图' };
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length || buf.length > 8 * 1024 * 1024) return { ok: false, error: '这张图太大或坏了' };
    const ext = n.split('.').pop();
    const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    return { ok: true, dataUrl: `data:${mime};base64,${buf.toString('base64')}` };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

// 图片地址：消息里只存文件名，界面按这个地址去服务器取
ipcMain.handle('room:imgUrl', (_e, name, room) => {
  const s = sessionFor(room);
  const c = s && s.client;
  if (!c) return '';
  return c.imgUrl(String(name || ''));
});

// 点聊天里的图：开个专门的大图窗口
ipcMain.on('imgview:open', (_e, src) => openImgViewWindow(src));
ipcMain.on('imgview:close', () => { if (imgViewWin && !imgViewWin.isDestroyed()) imgViewWin.close(); });

/* ---------- 好友 ---------- */
// 加好友。对方在线就直接成，不在线就留条申请。
ipcMain.handle('room:addFriend', async (_e, name, room) => {
  const s = sessionFor(room);
  const c = s && s.client;
  if (!c || !c.token) return { ok: false, error: '还没进房间' };
  try {
    const d = await c.addFriend(name);
    // 用户亲手点「加好友」了，说明删完又后悔了 —— 从拉黑名单里放出来，
    // 不然以后进别的房间还是不会自动补加。
    friends.unblock(friendBook, name);
    applySocial(d, s);
    // 用户亲手加的，别等攒批那 800 毫秒，马上落盘
    saveFriendBook();
    return { ok: true, already: !!d.already, online: d.online !== false, state: roomState() };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

/* ---------- 好友本（全程序共用） ---------- */
ipcMain.handle('friends:state', () => friendStateForUi());

ipcMain.handle('friends:remove', (_e, name) => {
  if (friends.forget(friendBook, name)) saveFriendBook();
  pushFriends();
  return { ok: true, state: friendStateForUi() };
});

// 「允许好友的宠物来串门」开关
ipcMain.handle('friends:allowVisit', (_e, on) => {
  if (friends.setAllowVisit(friendBook, on)) saveFriendBook();
  pushFriends();
  return { ok: true, allowVisit: !!friendBook.allowVisit };
});

/* ---------- 串门 ---------- */
ipcMain.handle('vpet:visits', () => visitList());

ipcMain.handle('vpet:visit', async (_e, { to } = {}) => {
  const r = await roomVisitSend(to, 'send');
  if (!r.ok) return r;
  // via 一起带回去：'door' 是直接敲门，'room' 是借聊天室。界面不一定用，出问题时好查。
  return { ok: true, via: r.via, msg: `${r.pet} 已经到 ${to} 家啦` };
});

// 叫回来：把在别人家做客的自家宠物收回来
ipcMain.handle('vpet:recall', async () => recallPet());

/* 只给自动测试用的口子：立刻跑一次「自己溜出去」。
   真按计时器等要二十多分钟，测试没法等。
   用 PAK_TEST=1 启动才挂上，正常跑的时候这条通道根本不存在。 */
if (process.env.PAK_TEST === '1') {
  ipcMain.handle('vpet:wanderNow', () => wanderTick({ force: true }));
  // 截图 / 测试时直接把云养宠窗口叫出来，省得去点右键菜单
  ipcMain.handle('vpet:open', () => { openVpetWindow(); return { ok: true }; });
  // 会议纪要同理：菜单是自绘的，测试点不动，留个直接开窗口的口子
  ipcMain.handle('asr:open', () => { openAsrWindow(); return { ok: true }; });
  // 更新日志（含奇思妙想组）同理
  ipcMain.handle('whatsnew:openTest', () => { openWhatsNewWindow(); return { ok: true }; });

  /* 自测专用：绕开页面自己的 CSP 去取一个 pak-audio:// 地址。
     页面里 fetch 会被 CSP 拦（default-src 'self'），但正常播放走的是
     <audio src>，不受影响 —— 所以要验协议本身，只能从这边发。
     net.fetch 同样走 protocol.handle，验的还是那套代码。 */
  ipcMain.handle('rec:testFetch', async (_e, url, range) => {
    const { net } = require('electron');
    try {
      const r = await net.fetch(String(url), {
        headers: range ? { Range: String(range) } : {},
      });
      const b = Buffer.from(await r.arrayBuffer());
      return {
        ok: true,
        status: r.status,
        len: b.length,
        head: b.subarray(0, 4).toString('hex'),
        contentRange: r.headers.get('content-range') || '',
        acceptRanges: r.headers.get('accept-ranges') || '',
      };
    } catch (err) {
      return { ok: false, error: String(err && err.message || err) };
    }
  });

  /* 存图那条路要弹「保存到哪儿」的对话框，自动测试点不了。
     这个口子只做前半段（渲染 + 截图），把图原样给回去，
     测试自己解 PNG 看画出来的是不是真东西。
     不落盘、不弹框，正常跑的时候这条通道根本不存在。 */
  ipcMain.handle('asr:cardShot', async (_e, data) => {
    try {
      const shot = await captureMinutesCard(data || {});
      const png = shot.image.toPNG();
      const size = shot.image.getSize();
      return {
        ok: true,
        height: shot.height,
        width: size.width,
        pxHeight: size.height,
        png: png.toString('base64'),
      };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
}

// 把来串门的宠物送回去（用户自己点的）
ipcMain.handle('vpet:visitBye', (_e, id) => {
  activeVisits.delete(String(id || ''));
  return { ok: true, visits: pushVisits() };
});

/* 在来客身上做点什么：喂一口 / 添点水 / 揍一顿。
   只演给本机看，外加给对方捎一句话 —— 人家存档里的数值一个字都不动。
   动作名不在这三个里就当场拒掉，别让它顺着网络跑出去。 */
ipcMain.handle('vpet:visitPoke', async (_e, { id, act } = {}) => {
  const a = String(act || '');
  if (!door.POKE_ACTS.has(a)) return { ok: false, error: '不认识这个动作' };
  const v = activeVisits.get(String(id || ''));
  if (!v) return { ok: false, error: '它已经回家啦' };
  const petName = v.pet ? v.pet.name : '';
  const sent = await sendPoke(v.from, a, petName).catch(() => false);
  return { ok: true, sent: !!sent };
});

ipcMain.handle('room:acceptFriend', async (_e, name, room) => {
  const s = sessionFor(room);
  const c = s && s.client;
  if (!c || !c.token) return { ok: false, error: '还没进房间' };
  try {
    const d = await c.acceptFriend(name);
    applySocial(d, s);
    return { ok: true, state: roomState() };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

// 删好友 / 拒绝申请
ipcMain.handle('room:removeFriend', async (_e, name, room) => {
  const s = sessionFor(room);
  const c = s && s.client;
  if (!c || !c.token) return { ok: false, error: '还没进房间' };
  try {
    /* 先拉黑，再去问服务器删。顺序不能反：
       服务器那边一删完，这间房的轮询立刻就醒了，看到「甲已经不是好友」
       就会当成「换房间该补加的老朋友」去加回来 —— 那时候拉黑还没写上，
       删了等于白删。所以本机这份必须先落定。 */
    friends.block(friendBook, name);
    saveFriendBook();
    const d = await c.removeFriend(name);
    applySocial(d, s);
    // 在本机好友本里也删掉（同时会补一次拉黑，前面已经记过了，不重复）
    friends.forget(friendBook, name);
    saveFriendBook();
    pushFriends();
    return { ok: true, state: roomState() };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
});

// 刚进房间时拉一次最近的聊天记录。
// 房主直接读本机存的那份；成员问服务器要（登录时其实已经带回来了，
// 这里再拉一次是为了窗口重开、或者中途刷新时也能补上）。
ipcMain.handle('room:history', async (_e, room) => {
  const s = sessionFor(room);
  const social = s ? s.social : { friends: [], requests: [] };
  if (roomServer && s && s.hosting) {
    const me = s.client ? s.client.user : '';
    return {
      messages: roomServer.data.messages.slice(-100),
      dms: roomServer.data.dms
        .filter((m) => me && (m.from === me || m.to === me))
        .slice(-200),
      users: roomServer.users(),
      friends: social.friends,
      requests: social.requests,
    };
  }
  const c = s && s.client;
  if (c && c.token) {
    try {
      const d = await c.history();
      applySocial(d, s);
      return {
        messages: d.messages || [],
        dms: d.dms || [],
        users: d.users || [],
        friends: s.social.friends,
        requests: s.social.requests,
      };
    } catch {
      return { messages: [], dms: [], users: [], friends: s.social.friends, requests: s.social.requests };
    }
  }
  return { messages: [], dms: [], users: [], friends: social.friends, requests: social.requests };
});

/* ---------- 远程聊天 ---------- */
ipcMain.on('mail:open', () => openMailWindow());
ipcMain.on('mail:close', () => { if (mailWin && !mailWin.isDestroyed()) mailWin.close(); });

ipcMain.handle('mail:state', () => mailState());

// 保存邮箱设置。授权码留空表示「不改」，这样重填地址时不用重新输一遍。
ipcMain.handle('mail:save', (_e, cfg) => {
  const d = loadMail();
  const prev = d.cfg || {};
  const address = String(cfg && cfg.address || '').trim();
  // 授权码从网页复制过来常带空格 / 换行，清掉，不然登录必被拒
  const pass = cfg && cfg.pass !== undefined && cfg.pass !== ''
    ? String(cfg.pass).replace(/\s+/g, '')
    : (prev.pass || '');

  // 服务器地址：用户填了就用，没填就按邮箱后缀猜
  let servers = cfg && cfg.servers ? cfg.servers : null;
  if (!servers) servers = mail.guessServers(address);
  if (!servers && prev.servers) servers = prev.servers;

  const next = {
    address,
    pass,
    servers,
    pop: cfg && cfg.pop ? cfg.pop : (servers ? servers.pop : prev.pop),
    smtp: cfg && cfg.smtp ? cfg.smtp : (servers ? servers.smtp : prev.smtp),
  };
  saveMail({ cfg: next, lastError: '' });
  mailStart();
  return { ok: true, state: mailState(), guessed: !!(servers && !(cfg && cfg.servers)) };
});

// 测试能不能连上（只登一下收信服务器，不发信）
ipcMain.handle('mail:verify', async () => {
  const c = mailCfg();
  if (!c.address || !c.pass || !c.pop) return { ok: false, error: '先填邮箱地址和授权码', steps: [] };
  try {
    const r = await mail.verify({ host: c.pop.host, port: c.pop.port, secure: c.pop.secure !== false, user: c.address, pass: c.pass });
    saveMail({ lastError: '' });
    return { ok: true, steps: r.steps || [] };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err), steps: (err && err.steps) || [] };
  }
});

ipcMain.handle('mail:send', (_e, payload) => mailSend(payload || {}));

// 手动催一下「现在就去收一次」
ipcMain.handle('mail:check', async () => {
  await mailPoll();
  return mailState();
});

// 全部标成已读
ipcMain.handle('mail:read', () => {
  const d = loadMail();
  const inbox = (d.inbox || []).map((m) => ({ ...m, read: true }));
  saveMail({ inbox });
  mailSendToWin('mail:update', mailState());
  return { ok: true, state: mailState() };
});

// 清空收件箱 / 发件箱（只清本机这份记录，不动邮箱里的信）
ipcMain.handle('mail:clearBox', (_e, which) => {
  const d = loadMail();
  if (which === 'sent') saveMail({ sent: [] });
  else if (which === 'inbox') saveMail({ inbox: [] });
  else saveMail({ inbox: [], sent: [] });
  mailSendToWin('mail:update', mailState());
  return { ok: true, state: mailState() };
});

// 删掉某一条消息（收件箱 / 发件箱里点「删」）
ipcMain.handle('mail:del', (_e, { box, id } = {}) => {
  const d = loadMail();
  const key = box === 'sent' ? 'sent' : 'inbox';
  const list = d[key] || [];
  const next = list.filter((m) => m.id !== id);
  saveMail({ [key]: next });
  mailSendToWin('mail:update', mailState());
  return { ok: true, state: mailState() };
});

/* 好友名单：只收名单里这些地址发来的信。
   每条是 { email, name }——name 是备注（比如「小明」，不填就用邮箱前缀）。 */
function cleanFriends(list) {
  const out = [];
  const seen = new Set();
  for (const f of Array.isArray(list) ? list : []) {
    const email = String((f && f.email) || f || '').trim().toLowerCase();
    if (!email.includes('@') || seen.has(email)) continue;
    seen.add(email);
    out.push({ email, name: String((f && f.name) || '').trim().slice(0, 20) });
  }
  return out;
}

ipcMain.handle('mail:friends', (_e, list) => {
  const clean = cleanFriends(list);
  saveMail({ friends: clean });
  mailSendToWin('mail:update', mailState());
  return { ok: true, friends: clean };
});

ipcMain.handle('mail:friendsGet', () => ({ friends: loadMail().friends || [] }));







