/* 只给 tools/shot-design.js 用的假 preload：
   把主进程那一整套接口换成本地示例数据，页面照常跑，截出来的就是真界面。

   用法：主进程建窗口时用 additionalArguments 传 --shot=<页面名>，
   这里按名字给那一页配数据。没配到的页面给一份「通用空壳」，
   至少不会因为某个接口不存在而白屏。
*/
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const SHOT = (process.argv.find((a) => a.startsWith('--shot=')) || '--shot=x').slice(7);
/* 一个页面拍好几张（asr-minutes / asr-lib、game-memory / game-mole）时，
   数据按页面名给，不按这一张的名字给 */
const PAGE = SHOT.split('-')[0];

/* 拿素材当示例图片用（剪贴板里那张图、留言板头像之类） */
function dataUrl(file, mime) {
  try {
    const buf = fs.readFileSync(path.join(ROOT, 'assets', file));
    return `data:${mime || 'image/png'};base64,` + buf.toString('base64');
  } catch { return ''; }
}

const now = Date.now();
const DAY = 86400000;

/* ============================================================
   各页面的示例数据
   ============================================================ */

/* ---------- 待办 ---------- */
const TODOS = [
  { id: 't1', text: '把批次 4 的方案发给设计组确认', pri: 'high', due: '2026-11-25', done: false },
  { id: 't2', text: '整理会议纪要里的三条待办', pri: 'high', due: '2026-11-26', done: false },
  { id: 't3', text: '回一下 OA 上的请假审批', pri: 'normal', due: '2026-11-27', done: false },
  { id: 't4', text: '周五前把测试报告补齐', pri: 'normal', due: '2026-11-20', done: false },
  { id: 't5', text: '给 Agent 状态窗口加个筛选', pri: 'low', due: '', done: false },
  { id: 't6', text: '把上周的录音归档', pri: 'low', due: '2026-11-24', done: true },
  { id: 't7', text: '确认下周食堂菜单', pri: 'normal', due: '2026-11-28', done: true },
];

/* ---------- Agent 状态 ---------- */
const AGENTS = [
  {
    sid: 's1', status: 'running', agent: 'claude', name: '重构会话存储层',
    dir: '桌面宠物', cwd: 'C:\\Users\\Administrator\\Desktop\\桌面宠物',
    text: '正在改 recordings.js 的写入逻辑', windowName: 'claude', pid: 18422, at: now - 90e3,
  },
  {
    sid: 's2', status: 'need', agent: 'claude', name: '产品定义工作台 · 批次 4',
    dir: 'pdw', cwd: 'C:\\Users\\Administrator\\Desktop\\产品定义工作台',
    text: '等你确认 31 个编辑点里哪几个先做', windowName: 'claude', pid: 22011, at: now - 5 * 60e3,
    sameSid: { i: 1, n: 2 },
  },
  {
    sid: 's3', status: 'done', agent: 'claude', name: '会议纪要 · 音量归一',
    dir: '桌面宠物', cwd: 'C:\\Users\\Administrator\\Desktop\\桌面宠物',
    text: '字错率 14.0% → 1.9%，4 档音量 4 段样本', pid: 17802, at: now - 40 * 60e3,
  },
  {
    sid: 's4', status: 'fail', agent: 'codex', name: '打包 2.2.2 安装包',
    dir: '桌面宠物', cwd: 'C:\\Users\\Administrator\\Desktop\\桌面宠物',
    text: 'Electron 版本错位：开发 33 / 打包 44', pid: 9310, at: now - 2 * 3600e3,
  },
  {
    sid: 's5', status: 'paused', agent: 'claude', name: '运势 2.1 设计规则落地',
    dir: '桌面宠物', cwd: 'C:\\Users\\Administrator\\Desktop\\桌面宠物',
    text: '冻结已签署，等实施授权', pid: 7741, at: now - 26 * 3600e3,
  },
  {
    sid: 's6', status: 'idle', agent: 'claude', name: '工业设计知识库整理',
    dir: 'Obsidian Vault', cwd: 'C:\\Users\\Administrator\\Documents\\Obsidian Vault',
    text: '', pid: 14520, at: now - 3 * DAY,
  },
];

/* ---------- 剪贴板 ---------- */
const CLIPS = [
  { id: 'c1', type: 'text', text: '接口地址：http://172.16.51.94:47810  账号还是原来那个', at: now - 40e3 },
  { id: 'c2', type: 'image', text: '', dataUrl: dataUrl('avatar-head.png'), w: 256, h: 178, at: now - 3 * 60e3 },
  { id: 'c3', type: 'text', text: '批次 4 的 31 个编辑点：\n- 待办窗口的日期胶囊\n- 提醒窗口的时间框\n- 剪贴板的分段控件', at: now - 12 * 60e3 },
  { id: 'c4', type: 'text', text: '会议纪要 2026-11-25 产品周会', at: now - 48 * 60e3 },
  { id: 'c5', type: 'text', text: 'PakClaw-Max-2.0-Turbo', at: now - 26 * 3600e3 },
];

/* ---------- 提醒 ---------- */
const REMINDS = [
  { id: 'r1', time: '10:30', text: '站起来走两步，接杯水', on: true },
  { id: 'r2', time: '12:00', text: '午餐时间，别又拖到一点', on: true },
  { id: 'r3', time: '15:30', text: '看看 Agent 有没有卡住', on: true },
  { id: 'r4', time: '17:45', text: '把今天的纪要存一下', on: true },
  { id: 'r5', time: '19:00', text: '下班了，桌宠也要休息', on: false },
];

/* ---------- 每周食谱 ---------- */
const MENU_DAYS = [
  { key: 'mon', label: '周一', date: '2026-11-23', isToday: false, b: '豆浆、鸡蛋饼', l: '番茄炒蛋\n清蒸鲈鱼\n炒时蔬', d: '土豆炖牛腩\n蒜蓉西兰花' },
  { key: 'tue', label: '周二', date: '2026-11-24', isToday: false, b: '小米粥、烧麦', l: '红烧肉\n酸辣土豆丝\n紫菜蛋花汤', d: '香菇滑鸡\n上汤娃娃菜' },
  { key: 'wed', label: '周三', date: '2026-11-25', isToday: true, b: '豆浆、油条', l: '宫保鸡丁\n麻婆豆腐\n炒青菜\n冬瓜排骨汤', d: '糖醋里脊\n蚝油生菜' },
  { key: 'thu', label: '周四', date: '2026-11-26', isToday: false, b: '燕麦粥、水煮蛋', l: '黑椒牛柳\n干煸豆角\n番茄蛋汤', d: '清蒸鲳鱼\n蒜蓉油麦菜' },
  { key: 'fri', label: '周五', date: '2026-11-27', isToday: false, b: '豆浆、包子', l: '咖喱鸡块\n鱼香肉丝\n炒河粉', d: '椒盐虾\n凉拌黄瓜' },
  { key: 'sat', label: '周六', date: '2026-11-28', isToday: false, b: '白粥、咸菜', l: '卤肉饭\n紫菜汤', d: '水煮鱼\n清炒豆苗' },
  { key: 'sun', label: '周日', date: '2026-11-29', isToday: false, b: '', l: '照烧鸡腿饭', d: '' },
];

/* ---------- 聊天室 ---------- */
const ROOM_USERS = [
  { name: '小周', avatar: '' }, { name: '阿May', avatar: '' },
  { name: '老李', avatar: '' }, { name: '我', avatar: '' },
];
const ROOM_MSGS = [
  { id: 'm1', from: '小周', text: '纪要那个功能我试了一下，真的不出本机？', at: now - 22 * 60e3 },
  { id: 'm2', from: '老李', text: '是的，转文字全在本地跑。只有点「整理一下」才把文字发去 AI。', at: now - 21 * 60e3 },
  { id: 'm3', from: '阿May', text: '那手机录的那段呢？', at: now - 20 * 60e3 },
  { id: 'm4', from: '老李', text: '手机扫码录，录完直接飞回电脑，走的是同一个 Wi-Fi。', at: now - 19 * 60e3 },
  { id: 'm5', from: '我', text: '我把今天的纪要整理好了，待办也挑进去了', at: now - 8 * 60e3 },
  { id: 'm6', from: '小周', text: '牛，那我下午就不用抄了 👍', at: now - 7 * 60e3 },
  { id: 'm7', from: '阿May', text: '顺便问一句，下周菜单传了吗？', at: now - 3 * 60e3 },
  { id: 'm8', from: '我', text: '传了，周五那道椒盐虾可以期待一下', at: now - 2 * 60e3 },
];

/* ---------- 远程聊天 ---------- */
const MAIL = {
  on: true,
  address: 'pakbuddy@qq.com',
  inbox: [
    { id: 'e1', from: 'zhou@company.cn', fromName: '小周', to: 'pakbuddy@qq.com', text: '纪要整理得太快了，我照着待办一条条清掉了', at: now - 26 * 60e3, read: false },
    { id: 'e2', from: 'may@company.cn', fromName: '阿May', to: 'pakbuddy@qq.com', text: '明天上午十点评审，别忘了带方案', at: now - 3 * 3600e3, read: false },
    { id: 'e3', from: 'li@company.cn', fromName: '老李', to: 'pakbuddy@qq.com', text: '安装包我放共享盘了，房主那份也更新一下', at: now - 26 * 3600e3, read: true },
  ],
  sent: [
    { id: 'e4', from: 'pakbuddy@qq.com', to: 'zhou@company.cn', text: '收到，下午把测试报告补上', at: now - 20 * 60e3 },
    { id: 'e5', from: 'pakbuddy@qq.com', to: 'may@company.cn', text: '方案发你邮箱了，有问题随时喊我', at: now - 2 * 3600e3 },
  ],
  unread: 2,
  lastError: '',
  lastCheck: now - 60e3,
  paused: false,
};
const MAIL_FRIENDS = [
  { email: 'zhou@company.cn', name: '小周' },
  { email: 'may@company.cn', name: '阿May' },
  { email: 'li@company.cn', name: '老李' },
];

/* ---------- 更新日志 / 留言板 ---------- */
const WHATS_NEW = {
  current: '2.2.2',
  entries: [{
    version: '2.2.2',
    items: [
      { icon: 'mic', text: '会议纪要：小声的录音也能转准了。同一段话，以前字错率 14%，现在 1.9% —— 手机放桌上录的那种也能用' },
      { icon: 'chat', text: '奇思妙想组：更新日志翻到底多了块留言板，想加什么、哪里别扭，都往上面写' },
      { icon: 'download', text: '局域网一键更新：房主把安装包往文件夹里一放，同一间房的人点一下就下好装好' },
      { icon: 'paw', text: '云养宠：好友的宠物来串门，能喂、能喝水、还能揍一顿（只是演给你看）' },
      { icon: 'users', text: '多房间聊天室：最多同时连 6 间房，收起来也不断线' },
      { icon: 'sparkle', text: '顺手修了几个小 bug，然后，开发者吃掉了一份绵绵冰！' },
    ],
  }],
};

const FB = {
  ok: true, hosting: false, ownerName: '奇思妙想组', shareUrl: '', error: '',
  items: [
    { id: 1, parent: 0, from: '小周', text: '能不能让待办支持拖拽排序？现在只能按加的先后排', at: now - 5 * 3600e3, mine: false, canEdit: false, canRemove: false },
    { id: 2, parent: 1, from: '老李', text: '同求，而且想按截止日期自动排', at: now - 4 * 3600e3, mine: false, canEdit: false, canRemove: false },
    { id: 3, parent: 0, from: '阿May', text: '会议纪要那个「问问」太好用了，能不能把答案也存进纪要里', at: now - 26 * 3600e3, mine: false, canEdit: false, canRemove: false },
    { id: 4, parent: 0, from: '我', text: '希望桌宠能记住我上次挑的是哪几条待办', at: now - 2 * DAY, editedAt: now - 2 * DAY + 60e3, mine: true, canEdit: true, canRemove: true },
  ],
};

/* ---------- 云养宠 ---------- */
let vpetMod = null, fortuneMod = null, hexMod = null, tzMod = null;
try { vpetMod = require(path.join(ROOT, 'vpet.js')); } catch {}
try { fortuneMod = require(path.join(ROOT, 'fortune.js')); } catch {}
try { hexMod = require(path.join(ROOT, 'hexagram.js')); } catch {}
try { tzMod = require(path.join(ROOT, 'tz.js')); } catch {}

const VPET_STATE = (() => {
  if (!vpetMod) return { on: false };
  const s = vpetMod.adopt('cat', 'calico', '奶盖');
  s.born = now - 45 * DAY;       // 养了 46 天
  s.xp = 1240;
  s.bond = 62;
  s.stats = { food: 62, water: 78, mood: 92, clean: 70 };
  s.streak = 12;
  s.careDays = 46;
  s.counts = { feed: 88, water: 141, play: 63, pet: 210, clean: 37 };
  s.dayXp = 40;
  return vpetMod.summary(s);
})();

const VPET_VISITS = [
  { id: 'v1', from: '小周', kind: 'send', at: now - 60e3, pet: { species: 'dino', variant: 'trike', name: '小角', stage: 5, mood: 'happy' } },
  { id: 'v2', from: '老李', kind: 'wander', at: now - 30e3, pet: { species: 'roach', variant: 'german', name: '小强', stage: 3, mood: 'happy' } },
];

const VPET_FRIENDS = {
  friends: [
    { name: '小周', online: true, canVisit: true, via: 'room', fresh: true },
    { name: '阿May', online: true, canVisit: true, via: 'door', fresh: true },
    { name: '老李', online: false, canVisit: false, via: '', fresh: false },
  ],
  allowVisit: true, inRoom: true, roomName: '产品组', user: '我',
};

/* ---------- 运势 ---------- */
const FORTUNE_CFG = {
  birthday: '1995-08-17', shichen: 6, time: '12:30', ziPeriod: null,
  place: 'cn', tz: 'Asia/Shanghai', gender: 'f', mbti: 'INTJ',
};

/* 星座跟 main.js 的 signOfBirthday 一个意思，从 fortune.js 里现算 */
function signOfBirthday(birthday) {
  if (!fortuneMod || !birthday) return null;
  const b = fortuneMod.parseBirthday(birthday);
  if (!b) return null;
  const s = fortuneMod.zodiacOf(b.m, b.d);
  return s ? { key: s.key, name: s.name, element: s.element, symbol: fortuneMod.SYMBOLS[s.key] } : null;
}

/* ---------- 状态播报卡片（桌宠头顶那张） ---------- */
const ALERT_ITEMS = [
  {
    id: 9001, kind: 'need', title: '需要你确认', ico: 'hand',
    name: '产品定义工作台 · 批次 4', agent: 'claude', agentLabel: 'Claude',
    project: 'pdw', cwd: 'C:\\Users\\Administrator\\Desktop\\产品定义工作台',
    text: '31 个编辑点里有 3 处要你定：日期胶囊、时间框、分段控件，先做哪一组？',
    meal: null, at: now - 20e3, left: 280e3,
  },
];

/* ============================================================
   通用：一堆「什么都不做」的回调登记
   ============================================================ */
const noop = () => {};
const ok = async () => ({ ok: true });
const emptyArr = async () => [];

// 页面会注册各种 onXxx 回调，这里把最后注册的那个存起来，after 脚本能手动触发
const HOOKS = {};
window.__shotHooks = HOOKS;
function reg(name) {
  return (cb) => { HOOKS[name] = cb; };
}

/* ============================================================
   按页面拼 window.pet
   ============================================================ */
const common = {
  onAction: reg('action'),
  onWalkDone: reg('walkDone'),
  onGameText: reg('gameText'),
  onMailText: reg('mailText'),
  onRemindText: reg('remindText'),
  onAlertRefresh: reg('alertRefresh'),
  onCareChanged: reg('careChanged'),
  onTodosChanged: reg('todosChanged'),
  onPetLook: reg('petLook'),
  onRoomBadge: reg('roomBadge'),
  onClaudeRefresh: reg('claudeRefresh'),
  onTodoRefresh: reg('todoRefresh'),
  onClipRefresh: reg('clipRefresh'),
  onRemindRefresh: reg('remindRefresh'),
  onMailUpdate: reg('mailUpdate'),
  onWhatsNewData: reg('whatsNewData'),
  onFbState: reg('fbState'),
  onRoomShown: reg('roomShown'),
  onRoomUpdate: reg('roomUpdate'),
  onUpdateState: reg('updateState'),
  onFriendsChanged: reg('friendsChanged'),
  onVpetChanged: reg('vpetChanged'),
  onVpetLook: reg('vpetLook'),
  onVpetSocial: reg('vpetSocial'),
  onGameStart: reg('gameStart'),
  onAsrProgress: reg('asrProgress'),
  onAsrPiece: reg('asrPiece'),
  onAsrSpeakers: reg('asrSpeakers'),
  onAsrError: reg('asrError'),
  onAsrPhoneAudio: reg('asrPhoneAudio'),
  onPetMenuLayout: reg('petMenuLayout'),
  onPetMenuShow: reg('petMenuShow'),
  move: noop, setIgnoreMouse: noop, quit: noop, menu: noop, walkTo: noop, walkStop: noop,
  zone: ok,
  getPos: async () => ({ x: 1200, y: 700 }),
  getWorkArea: async () => ({ x: 0, y: 0, width: 1920, height: 1040 }),
  careGet: async () => 45,
  petLookGet: async () => ({ on: false }),
  petLookFail: noop,
  roomBadge: async () => ({ total: 3, rooms: [{ key: 'a' }], visible: false }),
  alertList: async () => ({ items: ALERT_ITEMS, ttl: 5 * 60 * 1000 }),
  alertAck: noop, alertAckAll: noop,
  chatOpen: noop,
  roomShowFromPet: noop,
  /* 菜名一行一个：menuCardHtml 会按换行 / 顿号拆成一行一行 */
  menuToday: async () => ({
    label: '周三',
    b: '豆浆\n油条',
    l: '宫保鸡丁\n麻婆豆腐\n炒青菜\n冬瓜排骨汤',
    d: '糖醋里脊\n蚝油生菜',
    times: { b: '07:30', l: '12:00', d: '17:00' },
    nearest: { key: 'l', name: '午餐', text: '宫保鸡丁\n麻婆豆腐\n炒青菜\n冬瓜排骨汤' },
  }),
  fortuneToday: async () => (fortuneMod ? fortuneMod.fortuneOf(undefined, FORTUNE_CFG) : {}),
};

const perPage = {
  /* ---------- 待办 ---------- */
  todo: {
    todoList: async () => TODOS,
    todoAdd: async () => TODOS, todoToggle: async () => TODOS, todoUpdate: async () => TODOS,
    todoSetPri: async () => TODOS, todoSetDue: async () => TODOS, todoRemove: async () => TODOS,
    todoClearDone: async () => TODOS, todoClose: noop, todoOpen: noop,
  },

  /* ---------- Agent 状态 ---------- */
  claude: {
    claudeList: async () => ({ items: AGENTS, at: now }),
    claudeClose: noop, claudeReveal: noop,
  },

  /* ---------- 剪贴板 ---------- */
  clip: {
    clipList: async () => CLIPS,
    clipCopy: async () => true, clipRemove: async () => true,
    clipClear: async () => true, clipSaveImage: async () => ({ ok: false }),
    clipClose: noop,
  },

  /* ---------- 提醒 ---------- */
  remind: {
    remindList: async () => REMINDS,
    remindAdd: async () => REMINDS, remindToggle: async () => REMINDS,
    remindUpdate: async () => REMINDS, remindRemove: async () => REMINDS,
    remindClose: noop,
  },

  /* ---------- 每周食谱 ---------- */
  menu: {
    menuGet: async () => ({ weekStart: '2026-11-23', days: MENU_DAYS }),
    menuSet: async () => ({ weekStart: '2026-11-23', days: MENU_DAYS }),
    menuClear: async () => ({ weekStart: '2026-11-23', days: MENU_DAYS }),
    menuGetCfg: async () => ({ canteen: 'a', options: [{ key: 'a', name: 'A栋食堂（大饭堂）' }, { key: 'a1', name: 'A1食堂（高职饭堂）' }] }),
    menuSetCfg: async () => ({ canteen: 'a', options: [] }),
    menuGetAnnounce: async () => ({ items: [
      { key: 'lunch', name: '午餐', on: true, time: '12:00' },
      { key: 'dinner', name: '晚餐', on: true, time: '17:00' },
    ] }),
    menuSetAnnounce: async () => ({ items: [] }),
    menuApplyWeek: async () => ({ weekStart: '2026-11-23', days: MENU_DAYS }),
    menuImportClipboard: async () => ({ ok: false }),
    menuImportData: async () => ({ ok: false }),
    menuImportImage: async () => ({ ok: false }),
    menuSnip: async () => ({ ok: false }),
    menuClose: noop,
  },

  /* ---------- 聊天室 ---------- */
  room: {
    roomState: async () => ({
      hosting: true, connected: true, user: '我', avatar: '',
      roomName: '产品组', host: 'http://172.16.51.94:47800',
      users: ROOM_USERS,
      friends: [{ name: '小周', online: true }, { name: '阿May', online: true }],
      requests: [],
      lan: '172.16.51.94', lanList: ['172.16.51.94'], port: 47800,
      lastRoom: '', lastName: '', knownRooms: [], extraSubnets: [], manualSubnets: [],
      avatarHistory: [],
      rooms: [
        { key: 'a', name: '产品组', url: 'http://172.16.51.94:47800', user: '我', hosting: true, connected: true, unread: 0, error: '', users: 4, active: true },
        { key: 'b', name: '设计组', url: 'http://172.16.51.72:47800', user: '我', hosting: false, connected: true, unread: 2, error: '', users: 6, active: false },
      ],
      active: 'a', hidden: false,
    }),
    roomHistory: async () => ({ messages: ROOM_MSGS, dms: [], users: ROOM_USERS, friends: [], requests: [] }),
    friendsState: async () => ({
      friends: [
        { name: '小周', online: true, canVisit: true, via: 'room' },
        { name: '阿May', online: true, canVisit: true, via: 'door' },
        { name: '老李', online: false, canVisit: false, via: '' },
      ],
      allowVisit: true, roomName: '产品组', inRoom: true, user: '我', myName: '奶盖',
    }),
    updateState: async () => ({ current: '2.2.2', available: '', size: 0, dir: '', dl: {} }),
    stickerList: async () => [],
    roomImgUrl: async () => '', roomImgData: async () => '',
    roomClose: noop, roomHide: noop, roomSwitch: async () => ({}),
    roomJoin: async () => ({}), roomHost: async () => ({}), roomLeave: async () => ({}),
    roomDiscover: async () => ({ rooms: [] }), roomSend: async () => ({ ok: true }),
    roomClear: async () => ({}), roomExport: async () => ({}), roomSnip: async () => ({}),
    roomAcceptFriend: async () => ({}), roomAddFriend: async () => ({}),
    roomRemoveFriend: async () => ({}), roomRememberAvatar: async () => ({}),
    roomForgetAvatar: async () => ({}), roomForgetRoom: async () => ({}),
    roomSetSubnets: async () => ({}), roomSavedLogin: async () => ({}),
    roomAllowFirewall: async () => ({}),
    friendsRemove: async () => ({}),
    imgOpen: noop, stickerAdd: async () => ({}), stickerRead: async () => '',
    stickerRemove: async () => ({}), stickerTouch: async () => ({}),
    updateDownload: async () => ({}), updateInstall: async () => ({}),
    updateInstallLocal: async () => ({}), updateOpenDir: async () => ({}),
    updateRescan: async () => ({}),
  },

  /* ---------- 远程聊天 ---------- */
  mail: {
    mailState: async () => MAIL,
    mailFriendsGet: async () => ({ friends: MAIL_FRIENDS }),
    mailFriends: async () => ({ friends: MAIL_FRIENDS }),
    mailCheck: async () => MAIL, mailRead: async () => ({ state: MAIL }),
    mailSend: async () => ({ ok: true, state: MAIL }),
    mailDel: async () => ({ state: MAIL }),
    mailSave: async () => ({ ok: true, state: MAIL }),
    mailClearBox: async () => ({ state: MAIL }),
    mailVerify: async () => ({ ok: true }),
    mailClose: noop,
  },

  /* ---------- 更新日志 + 留言板 ---------- */
  whatsnew: {
    whatsNewGet: async () => WHATS_NEW,
    fbState: async () => FB,
    fbAdd: async () => ({ ok: true }), fbUpdate: async () => ({ ok: true }),
    fbRemove: async () => ({ ok: true }), fbConnect: async () => ({ ok: true }),
    fbDisconnect: async () => ({ ok: true }), fbDiscover: async () => ({ rooms: [] }),
    fbStartHost: async () => ({ ok: true }), fbStopHost: async () => ({ ok: true }),
    whatsNewClose: noop, roomAllowFirewall: async () => ({}),
  },

  /* ---------- 云养宠 ---------- */
  vpet: {
    vpetState: async () => ({
      kinds: vpetMod ? vpetMod.KINDS : [],
      state: VPET_STATE,
      look: { on: false },
      friends: VPET_FRIENDS,
      visits: VPET_VISITS,
      trip: null,
    }),
    vpetVisits: async () => VPET_VISITS,
    vpetAct: async () => ({ ok: true, state: VPET_STATE }),
    vpetAdopt: async () => ({ ok: true }), vpetRename: async () => ({ ok: true }),
    vpetReset: async () => ({ ok: true }), vpetLookSet: async () => ({ ok: true }),
    vpetVisit: async () => ({ ok: true }), vpetVisitPoke: async () => ({ ok: true, sent: false }),
    vpetRecall: async () => ({ ok: true }),
    friendsAllowVisit: async () => ({ ok: true }),
    vpetSay: noop, vpetClose: noop, roomOpen: noop,
  },

  /* ---------- 今日运势 ---------- */
  fortune: {
    fortunePlaces: async () => (tzMod ? tzMod.PLACES : []),
    fortuneGetCfg: async () => ({
      ...FORTUNE_CFG,
      sign: signOfBirthday(FORTUNE_CFG.birthday),
      profile: fortuneMod ? fortuneMod.profileOf(FORTUNE_CFG) : null,
    }),
    fortuneReading: async () => (fortuneMod ? fortuneMod.readingOf(undefined, FORTUNE_CFG) : {}),
    fortuneSetProfile: async () => ({ ok: true }), fortuneClearProfile: async () => ({ ok: true }),
    fortuneClose: noop,
  },

  /* ---------- 起一卦 ---------- */
  hexagram: {
    hexagramCast: async (q) => (hexMod ? hexMod.castAt(new Date(), { question: String(q || '') }) : { ok: false }),
    hexagramClose: noop,
  },

  /* ---------- 小游戏 ---------- */
  game: { gameSay: noop, gameClose: noop },

  /* ---------- 聊聊天 ---------- */
  chat: {
    chatStatus: async () => ({ ready: true, enabled: true, baseUrl: 'https://api.example.com/v1', model: 'PakClaw-Max-2.0', hasKey: true }),
    chatSend: async (msg) => {
      const replies = {
        '今天下午还有会吗？': { reply: '下午三点有一个评审，我把待办里那条「方案发给设计组」也挂上了。', via: 'ai' },
        '那我先把纪要整理出来': { reply: '好，我把上午那段录音的要点先理一遍，待办那几条你挑一下就行。', via: 'ai' },
      };
      return replies[msg] || { reply: '我在呢，说说看～', via: 'local' };
    },
    chatSave: async () => ({ ok: true }),
    chatClose: noop,
  },

  /* ---------- 会议纪要 ---------- */
  asr: {
    asrStatus: async () => ({ ready: true }),
    asrPickFile: async () => ({ ok: false }),
    asrTranscribe: async () => ({ ok: false }),
    asrMinutes: async () => ({ ok: false }),
    asrAsk: async () => ({ ok: false }),
    asrCopy: noop, asrSave: noop, asrSaveImage: noop,
    asrClose: noop, asrPhoneStart: async () => ({}), asrPhoneStop: async () => ({}),
    recList: async () => ({
      list: [
        { id: 'a1', name: '产品周会 11-25', ext: 'm4a', at: now - 2 * 3600e3, dur: 1830, size: 25 * 1024 * 1024, hasText: true, audio: true, src: 'file' },
        { id: 'a2', name: '设计评审 11-24', ext: 'm4a', at: now - DAY, dur: 1122, size: 15 * 1024 * 1024, hasText: true, audio: true, src: 'file' },
        { id: 'a3', name: '手机录音 11-22', ext: 'm4a', at: now - 3 * DAY, dur: 640, size: 4 * 1024 * 1024, hasText: false, audio: true, src: 'phone' },
      ],
    }),
    recAdd: async () => ({ ok: false }), recRead: async () => new Uint8Array(0),
    recRemove: async () => ({ ok: true }), recText: async () => ({}),
    recSaveText: async () => ({ ok: true }), recUrl: async () => '',
    todoAddMany: async () => TODOS, todoOpen: noop,
  },

  /* ---------- 右键菜单 ---------- */
  petmenu: {
    petMenuData: reg('petMenuData'),
    petMenuPick: noop, petMenuClose: noop, petMenuResize: noop,
  },
};

window.pet = Object.assign({}, common, perPage[PAGE] || {});

/* ============================================================
   几个页面是「主进程推数据过来才开始画」，这里在页面脚本挂好之后推一次
   ============================================================ */
function fire(name, ...args) {
  const cb = HOOKS[name];
  if (typeof cb === 'function') { try { cb(...args); } catch (e) { console.error(e); } }
}

/* 菜单树：跟 main.js 的 petMenuTemplate 一个结构，只是内容换成示例 */
const MENU_TREE = [
  { key: 'talk', label: 'Pak Buddy', hint: '点我有彩蛋', top: true },
  { type: 'separator' },
  { key: 'interact', label: '互动', icon: 'chat', items: [
    { key: 'chat', label: '聊聊天', icon: 'chat' },
    { key: 'hello', label: '打招呼', icon: 'hand' },
    { key: 'pet', label: '摸摸头', icon: 'paw' },
    { key: 'dance', label: '跳个舞', icon: 'party' },
    { key: 'walk', label: '散散步', icon: 'stretch' },
    { key: 'sleep', label: '去睡觉', icon: 'moon' },
  ] },
  { key: 'talkto', label: '对话', icon: 'chat', items: [
    { key: 'friend', label: '好友', icon: 'users' },
    { key: 'mail', label: '远程聊天', icon: 'mail' },
    { key: 'room', label: 'Pak 聊天室', icon: 'users' },
  ] },
  { key: 'game', label: '游戏', icon: 'trophy', items: [
    { key: 'gameRps', label: '猜拳', icon: 'scissors' },
    { key: 'gameGuess', label: '猜数字', icon: 'search' },
    { key: 'memory', label: '记忆翻牌', icon: 'copy' },
    { key: 'mole', label: '打地鼠', icon: 'hammer' },
  ] },
  { key: 'recipe', label: '食谱', icon: 'bowl', items: [
    { key: 'readMenu', label: '食谱播报', icon: 'bowl' },
    { key: 'menuWin', label: '本周食谱', icon: 'calendar' },
  ] },
  { key: 'todo', label: '待办', icon: 'check-circle', items: [
    { key: 'todoWin', label: '待办清单', icon: 'check-circle' },
    { key: 'readTodos', label: '念给我听', icon: 'chat' },
  ] },
  { key: 'remind', label: '提醒', icon: 'alarm', items: [
    { key: 'remindWin', label: '提醒列表', icon: 'alarm' },
    { key: 'remindNow', label: '即刻提醒', icon: 'sunrise' },
    { key: 'care', label: '久坐喝水提醒', icon: 'droplet', items: [
      { key: 'care30', label: '30 分钟', radio: true, checked: false },
      { key: 'care45', label: '45 分钟', radio: true, checked: true },
      { key: 'care60', label: '60 分钟', radio: true, checked: false },
    ] },
  ] },
  { key: 'clip', label: '剪贴板', icon: 'clipboard' },
  { key: 'vpet', label: '云养宠', icon: 'paw' },
  { key: 'asr', label: '会议纪要', icon: 'mic' },
  { key: 'claude', label: 'Agent 状态', icon: 'users', items: [
    { key: 'claude-all', label: '查看全部状态', icon: 'users' },
    { type: 'separator' },
    { key: 'a1', label: '执行中　重构会话存储层', hint: '桌面宠物', dot: '●' },
    { key: 'a2', label: '需要确认　产品定义工作台 · 批次 4', hint: 'pdw', dot: '!' },
    { key: 'a3', label: '任务成功　会议纪要 · 音量归一', hint: '桌面宠物', dot: '✓' },
    { key: 'a4', label: '任务失败　打包 2.2.2 安装包', hint: '桌面宠物', dot: '✕' },
    { key: 'a5', label: '已暂停　运势 2.1 设计规则落地', hint: '桌面宠物', dot: 'Ⅱ' },
  ] },
  { key: 'fortune', label: '今日运势', icon: 'sparkle', items: [
    { key: 'fortuneSay', label: '运势播报', icon: 'sparkle' },
    { key: 'fortuneWin', label: '每日运势解读', icon: 'star' },
    { key: 'hexagramWin', label: '起一卦', icon: 'moon' },
  ] },
  { key: 'quick', label: '快捷入口', icon: 'grid', items: [
    { key: 'quickWecom', label: '企业微信', icon: 'chat' },
    { key: 'quickOA', label: 'OA', icon: 'briefcase' },
  ] },
  { type: 'separator' },
  { key: 'size', label: '大小', icon: 'stretch', items: [
    { key: 'sizeSmall', label: '小', radio: true, checked: false },
    { key: 'sizeMedium', label: '中', radio: true, checked: true },
    { key: 'sizeLarge', label: '大', radio: true, checked: false },
  ] },
  { key: 'top', label: '窗口置顶', icon: 'flag', toggle: true, checked: true },
  { key: 'corner', label: '溜回右下角', icon: 'door' },
  { key: 'autostart', label: '自启动', icon: 'refresh', toggle: true, checked: true },
  { key: 'whatsnew', label: '更新日志', hint: 'v2.2.2', icon: 'sparkle' },
  { type: 'separator' },
  { key: 'quit', label: '退出', icon: 'logout', danger: true },
];

function pushMenu() {
  fire('petMenuData', {
    tree: MENU_TREE,
    anchor: { x: 120, y: 40 },
    main: { x: 0, y: 0, w: 248, h: 700 },
    workArea: { x: 0, y: 0, width: 268, height: 820 },
    win: { x: 0, y: 0 },
    dir: 1,
    reserved: 1,
    shadow: 10,
    gap: 12,
    avatar: '../assets/avatar-head.png',
  });
  // 菜单量完高度才播入场动画，晚一拍再放
  setTimeout(() => fire('petMenuShow'), 60);
}

window.addEventListener('load', () => {
  if (PAGE === 'petmenu') { setTimeout(pushMenu, 80); return; }
  if (PAGE === 'whatsnew') { setTimeout(() => fire('whatsNewData', WHATS_NEW), 60); }
});
