/* 把主进程单独跑起来（假装有 Electron），验证三件事：
   1. 右键菜单里真的有「今日运势」，点了会通知宠物；
   2. 聊天里问运势，回的是本地算的，不走 AI；
   3. fortune:today 这个接口给的数据是对的。
   跑法：node tools/test-fortune-ipc.js */
const path = require('path');
const os = require('os');
const fs = require('fs');
const Module = require('module');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

const ROOT = path.join(__dirname, '..');
const dataDir = path.join(os.tmpdir(), 'pak-fortune-ipc-' + process.pid);
fs.mkdirSync(dataDir, { recursive: true });

/* ---------- 假的 Electron ---------- */
const handlers = new Map();
const listeners = new Map();

const fakeElectron = {
  app: {
    requestSingleInstanceLock: () => true,
    getPath: () => dataDir,
    getVersion: () => require(path.join(__dirname, '..', 'package.json')).version,
    whenReady: () => new Promise(() => {}),   // 永远不 ready，省得真去开窗口
    on: () => {},
    quit: () => {},
    isQuitting: false,
  },
  BrowserWindow: function () {},
  ipcMain: {
    handle: (ch, fn) => handlers.set(ch, fn),
    on: (ch, fn) => listeners.set(ch, fn),
    removeHandler: (ch) => handlers.delete(ch),
  },
  screen: {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  },
  Menu: {
    buildFromTemplate: () => ({ popup: () => {} }),
  },
  Tray: function () { this.setToolTip = () => {}; this.setContextMenu = () => {}; this.on = () => {}; this.destroy = () => {}; this.isDestroyed = () => false; },
  shell: {},
  clipboard: {},
  nativeImage: { createFromPath: () => ({}) },
  dialog: {},
};

const origLoad = Module._load;
Module._load = function (req, parent, isMain) {
  if (req === 'electron') return fakeElectron;
  return origLoad.call(this, req, parent, isMain);
};

require(path.join(ROOT, 'main.js'));

// 右键菜单的模板是在点右键时才搭的，而且得有窗口。
// 这里没有真窗口，就退一步：确认菜单监听已注册、源码里有那一项。
ok(typeof listeners.get('pet:menu') === 'function', '注册了右键菜单');
const src = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
ok(/label: '今日运势'/.test(src) && /run: send\('fortune'\)/.test(src), '右键菜单里有「今日运势」，点了会发 fortune 动作');
ok(/label: '每日运势解读'/.test(src) && /openFortuneWindow\(\)/.test(src), '菜单里有「每日运势解读」，点了开解读窗口');
ok(/label: '运势播报'/.test(src), '菜单里有「运势播报」，点了弹小卡片');
// 播报排在解读上面
const bcastAt = src.indexOf("label: '运势播报'");
const readAt = src.indexOf("label: '每日运势解读'");
ok(bcastAt > 0 && readAt > 0 && bcastAt < readAt, '「运势播报」排在「每日运势解读」上面');
// 彩蛋改名叫「Pak Buddy」，挪到右键菜单最上面一栏
// （hint 现在是动态的：没看过更新日志时会多缀一个「 · 新」，所以只认前缀）
const talkAt = src.indexOf("send('talk')");
const talkLabelAt = src.search(/label: 'Pak Buddy',\s*\n?\s*hint: '点我有彩蛋'/);
// 右键菜单改成自绘的了，模板在 petMenuTemplate() 里搭
const menuHeadAt = src.indexOf('function petMenuTemplate()');
const dialogAt = src.indexOf("label: '对话'");
const gameAt = src.indexOf("label: '游戏'");
const firstItemAt = src.indexOf("label: '互动'");
ok(talkLabelAt > 0, '「Pak Buddy」那一项点了还是发 talk 动作');
ok(talkAt > 0 && talkAt < firstItemAt, '「Pak Buddy」排在所有分组上面');
// 模板开头到那一项之间只有 send 辅助函数和注释，不该夹着别的菜单项
ok(menuHeadAt > 0 && talkLabelAt > menuHeadAt && talkLabelAt < firstItemAt, '就在菜单模板的第一项');
ok(!/label: '彩蛋/.test(src), '菜单里不再叫「彩蛋」');
ok(!(talkAt > dialogAt && talkAt < gameAt), '不在「对话」子菜单里');
ok(!/label: '说点什么'/.test(src), '「对话」里不再有「说点什么」');
ok(!/fortuneMenuLabel/.test(src), '子菜单里不再显示「我的资料」');
ok(!/label: '清除资料'/.test(src), '子菜单里不再有「清除资料」');
ok(/openFortuneWindow\(\)/.test(src) && /fortune:setProfile/.test(src), '资料填写入口只留在「每日运势解读」窗口里');
// 菜单文案：右下角那一项换成俏皮说法，自启动用简称
ok(!/label: '回到屏幕右下角'/.test(src), '菜单里不再写「回到屏幕右下角」');
ok((src.match(/label: '溜回右下角'/g) || []).length === 2, '右键菜单和托盘都改成「溜回右下角」');
ok(!/label: '开机自动启动'/.test(src), '菜单里不再写「开机自动启动」');
ok(/label: '自启动'/.test(src), '自启动那一项改叫「自启动」');
// 位置：得在「剪贴板」那一组之后、「大小」之前
const clipAt = src.indexOf("label: '剪贴板'");
const fortuneAt = src.indexOf("label: '今日运势',");
// 托盘菜单里也有一组「大小」，所以从「剪贴板」往后找，才是右键菜单里的那一组
const sizeAt = src.indexOf("label: '大小',\n      submenu: SIZES.map", clipAt);
ok(clipAt > 0 && fortuneAt > clipAt, '「今日运势」排在「剪贴板」下面');
ok(sizeAt < 0 || fortuneAt < sizeAt, '「今日运势」在「大小」上面');

/* ---------- 三餐开饭时间 ---------- */
// 早餐固定 7:50，午餐 12:00，晚餐 17:00
const getAnn = handlers.get('menu:getAnnounce');
const setAnn = handlers.get('menu:setAnnounce');
const menuToday = handlers.get('menu:today');
ok(typeof getAnn === 'function' && typeof setAnn === 'function', '注册了报食谱时间读写接口');
ok(/BREAKFAST_TIME = '07:50'/.test(src), '早餐开饭时间是 7:50');

/* ---------- 聊天里问运势 ---------- */
const chatSend = handlers.get('chat:send');
ok(typeof chatSend === 'function', '注册了 chat:send');

(async () => {
  const r = await chatSend({}, { text: '今天运势怎么样', history: [] });
  ok(r && r.via === 'local', '问运势走本地计算，不会去连 AI');
  ok(/今日运势/.test(r.reply) && /宜：/.test(r.reply) && /忌：/.test(r.reply), '回复里带着等级、宜、忌');
  ok(/幸运色/.test(r.reply) && /幸运数字/.test(r.reply), '回复里带着幸运色和数字');
  ok(r.reply.split('\n').length === 5, '回复是 5 行，气泡里摆得下');

  const r2 = await chatSend({}, { text: '今日运势', history: [] });
  ok(r2.reply === r.reply, '同一天问两次，答案完全一样');

  const r3 = await chatSend({}, { text: '你好', history: [] });
  ok(!/今日运势/.test(r3.reply), '普通聊天不会被误判成问运势');

  /* ---------- fortune:today ---------- */
  const getF = handlers.get('fortune:today');
  ok(typeof getF === 'function', '注册了 fortune:today 接口');
  const f = await getF({});
  ok(f && f.level && f.good.length === 2 && f.bad.length === 2, '接口返回的数据完整');
  ok(f.date === require(path.join(ROOT, 'fortune')).dateKey(new Date()), '返回的是今天的运势');
  ok(f.sign === null, '没设生日时是普通版');

  /* ---------- 生日 / 星座 ---------- */
  const getCfg = handlers.get('fortune:getCfg');
  const setB = handlers.get('fortune:setBirthday');
  ok(typeof getCfg === 'function' && typeof setB === 'function', '注册了生日读写接口');

  const cfg0 = await getCfg({});
  ok(cfg0 && cfg0.birthday === '' && cfg0.sign === null, '一开始没存生日');

  const badR = await setB({}, '1998-02-30');
  ok(badR && badR.ok === false && /没看懂/.test(badR.error), '乱填生日会被拒绝，并告诉你怎么写');

  const saved = await setB({}, '1998-05-20');
  ok(saved && saved.ok === true && saved.birthday === '1998-05-20', '存下生日（1998-05-20）');
  ok(saved.sign && saved.sign.name === '金牛座', '生日算出星座是金牛座');

  const cfg1 = await getCfg({});
  ok(cfg1.birthday === '1998-05-20' && cfg1.sign.name === '金牛座', '生日存住了，重读还在');

  const f2 = await getF({});
  ok(f2.sign && f2.sign.name === '金牛座', '设置后运势带上了星座');
  ok(f2.good.length === 2 && f2.bad.length === 2, '星座版数据依然完整');

  const r4 = await chatSend({}, { text: '今日运势', history: [] });
  ok(/^金牛座 今日运势/.test(r4.reply), '聊天里问运势，回复带星座');

  // 同一天同一星座，问两次完全一样
  const r5 = await chatSend({}, { text: '今天运气如何', history: [] });
  ok(r5.reply === r4.reply, '星座版同一天问两次，答案一样');

  const clearR = await setB({}, '');
  ok(clearR && clearR.ok === false, '清空要单独走「清除资料」接口，不能靠存空值');
  ok((await getCfg({})).birthday === '1998-05-20', '被拒绝的空值不会把已存的生日冲掉');

  /* ---------- 完整资料 / 每日解读 ---------- */
  const setP = handlers.get('fortune:setProfile');
  const clearP = handlers.get('fortune:clearProfile');
  const getRead = handlers.get('fortune:reading');
  ok(typeof setP === 'function' && typeof clearP === 'function', '注册了资料读写接口');
  ok(typeof getRead === 'function', '注册了每日解读接口');

  const badP = await setP({}, { birthday: '1998-02-30', shichen: 4, gender: 'f' });
  ok(badP && badP.ok === false, '资料里的乱日期也会被拒绝');

  const savedP = await setP({}, { birthday: '1998-05-20', shichen: 4, gender: 'f' });
  ok(savedP && savedP.ok === true, '存下完整资料');
  ok(savedP.cfg.shichen === 4 && savedP.cfg.gender === 'f', '时辰和性别都存住了');
  ok(savedP.profile && savedP.profile.lunarText === '一九九八年四月廿五', '资料换算出农历生日');
  ok(savedP.profile.zodiac === '虎' && savedP.profile.sign.name === '金牛座', '资料换算出生肖和星座');
  ok(savedP.profile.pillars.text === '戊寅 丁巳 丁卯 甲辰', '资料换算出四柱八字');

  const cfgP = await getCfg({});
  ok(cfgP.shichen === 4 && cfgP.gender === 'f', '重读资料还在');
  ok(cfgP.profile && cfgP.profile.pillars.hour === '甲辰', 'getCfg 也带着完整资料');

  const rd = await getRead({}, false);
  ok(rd && rd.header === '【娱乐运势，仅供消遣】', '解读开头有【娱乐运势，仅供消遣】');
  ok(rd.overall && rd.love && rd.career && rd.money, '六个板块都有内容');
  ok(rd.color && rd.number && rd.good.length === 2 && rd.bad.length === 2, '幸运色数字和宜忌都在');
  ok(rd.profile && rd.profile.pillars.text === '戊寅 丁巳 丁卯 甲辰', '解读里带着四柱');
  const rd2 = await getRead({}, false);
  ok(JSON.stringify(rd) === JSON.stringify(rd2), '同一天问两次解读，结果一样');
  const rdGen = await getRead({}, true);
  ok(rdGen.profile === null && rdGen.header === rd.header, '通用版不带资料，但格式一样');

  // 聊天里问生肖 / 八字 / 农历，都走本地
  const rAnimal = await chatSend({}, { text: '我属什么', history: [] });
  ok(rAnimal.via === 'local' && rAnimal.reply === '你属虎呀', '聊天里问生肖，本地回答');
  const rBazi = await chatSend({}, { text: '我的八字是什么', history: [] });
  ok(rBazi.via === 'local' && rBazi.reply.includes('戊寅 丁巳 丁卯 甲辰'), '聊天里问八字，本地回答');
  const rLunar = await chatSend({}, { text: '我的农历生日', history: [] });
  ok(rLunar.via === 'local' && rLunar.reply.includes('一九九八年四月廿五'), '聊天里问农历，本地回答');

  /* ---------- 精确时间 / 早晚子时 / 节气边界 ---------- */
  // 填了精确时间：时辰由时间推出来，不用再手选
  const withTime = await setP({}, { birthday: '2024-02-10', time: '23:30', shichen: 5, gender: 'm' });
  ok(withTime.ok === true, '能存精确出生时间');
  ok(withTime.cfg.time === '23:30', '时间原样存住（23:30）');
  ok(withTime.cfg.shichen === 0 && withTime.cfg.ziPeriod === 'LATE', '23:30 自动判成晚子时，手选的时辰被时间覆盖');
  ok(withTime.profile.pillars.astrologicalDate === '2024-02-11', '晚子时的命理日顺延到次日');
  ok(withTime.profile.pillars.day === '乙巳', '晚子时日柱按次日算（乙巳）');
  ok(withTime.profile.pillars.hour === '丙子', '晚子时时柱用次日日干推（丙子）');

  const badTime = await setP({}, { birthday: '2024-02-10', time: '25:99' });
  ok(badTime.ok === false && /时间没看懂/.test(badTime.error), '乱填的时间被拒绝，并提示怎么写');
  ok((await getCfg({})).time === '23:30', '被拒绝的乱时间不会把已存的冲掉');

  // 只知道子时、不知早晚：不猜，标精度不足
  const ziOnly = await setP({}, { birthday: '2024-02-10', shichen: 0, ziPeriod: null });
  ok(ziOnly.ok === true, '只填子时也能存');
  ok(ziOnly.profile.pillars.status.day === 'INSUFFICIENT_PRECISION', '只填子时：日柱标精度不足');
  ok(ziOnly.profile.note && /23 点/.test(ziOnly.profile.note), '提示里告诉用户补具体时间');
  const rBaziZi = await chatSend({}, { text: '我的八字是什么', history: [] });
  ok(/—/.test(rBaziZi.reply), '聊天里问八字，算不出的柱用 — 占位，不编');
  ok(/23 点/.test(rBaziZi.reply), '聊天里也会提示资料不够');

  // 早子时
  const earlyZi = await setP({}, { birthday: '2024-02-11', time: '00:30', gender: 'm' });
  ok(earlyZi.cfg.ziPeriod === 'EARLY' && earlyZi.profile.pillars.astrologicalDate === '2024-02-11', '00:30 是早子时，命理日当天');

  // 节气边界：贴着交节就标待定
  const nearTerm = await setP({}, { birthday: '2024-02-04', time: '16:21', gender: 'm' });
  ok(nearTerm.profile.pillars.status.year === 'UNCERTAIN', '贴着立春出生：年柱标待定');
  ok(nearTerm.profile.pillars.candidates.month.length === 2, '月柱两个候选都留着');
  ok(/交节/.test(nearTerm.profile.note || ''), '提示里说明是交节导致的待定');
  const farTerm = await setP({}, { birthday: '2024-02-04', time: '12:00', gender: 'm' });
  ok(farTerm.profile.pillars.status.year === 'NOMINAL_SIDE', '离交节远：年柱正常确定');
  ok(/还没选出生地/.test(farTerm.profile.note), '没填出生地时明说未校准');

  /* ---------- 出生地 / 历史时区 ---------- */
  const getPlaces = handlers.get('fortune:places');
  ok(typeof getPlaces === 'function', '注册了出生地列表接口');
  const places = await getPlaces({});
  ok(Array.isArray(places) && places.length >= 10, '出生地列表有内容');
  ok(places.some((p) => p.id === 'cn' && p.tz === 'Asia/Shanghai'), '中国大陆对应 Asia/Shanghai');

  // 选了出生地：时区存住，四柱按当地历史时区算
  const withPlace = await setP({}, { birthday: '1988-06-15', time: '12:00', place: 'cn' });
  ok(withPlace.ok === true, '能存出生地');
  ok(withPlace.cfg.place === 'cn' && withPlace.cfg.tz === 'Asia/Shanghai', '地点自动换成 IANA 时区存住');
  ok(withPlace.profile.pillars.timezone.status === 'CALIBRATED', '标成已校准时区');
  ok(withPlace.profile.pillars.timezone.offsetMinutes === 540, '1988-06-15 用上当年的夏令时（+9 小时）');
  ok(withPlace.profile.note === '', '资料齐了就不弹提示');

  // 同一份生日，冬天是 +8，说明不是拿现在的偏移量硬套
  const winter = await setP({}, { birthday: '1988-12-15', time: '12:00', place: 'cn' });
  ok(winter.profile.pillars.timezone.offsetMinutes === 480, '1988-12-15 是 +8 小时（没有夏令时）');

  // 也能只填 IANA 时区名，不选地点
  const manualTz = await setP({}, { birthday: '1988-06-15', time: '12:00', tz: 'Asia/Shanghai' });
  ok(manualTz.ok === true && manualTz.cfg.tz === 'Asia/Shanghai' && manualTz.cfg.place === '', '可以直接填 IANA 时区名');
  ok(manualTz.profile.pillars.text === withPlace.profile.pillars.text, '手填时区和选地点算出来一样');

  // 打包清单里必须有 tz.js，不然装出来的包一开运势就缺文件
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  ok(pkg.build.files.includes('tz.js'), '打包清单里带着 tz.js');

  // 认不出来的要拒绝，不能静默退回本机时区
  const badPlace = await setP({}, { birthday: '1988-06-15', time: '12:00', place: 'atlantis' });
  ok(badPlace.ok === false && /出生地/.test(badPlace.error), '认不出的出生地被拒绝');
  const badTz = await setP({}, { birthday: '1988-06-15', time: '12:00', tz: 'Mars/Olympus' });
  ok(badTz.ok === false && /时区名/.test(badTz.error), '认不出的时区名被拒绝');
  ok((await getCfg({})).tz === 'Asia/Shanghai', '被拒绝的坏值不会冲掉已存的时区');

  // 夏令时拨快的那一小时：钟表上没有这一刻，日柱/时柱可能不唯一，要标待定
  const gap = await setP({}, { birthday: '1986-05-04', time: '02:30', place: 'cn' });
  ok(gap.profile.pillars.timezone.status === 'GAP', '1986-05-04 02:30 落在夏令时空档里');
  ok(gap.profile.pillars.status.hour === 'UNCERTAIN', '空档里时柱标待定，不挑一个当答案');
  ok(gap.profile.pillars.candidates.hour.length === 2, '空档里时柱两个候选都留着');
  ok(/钟表上没有这一刻/.test(gap.profile.note), '提示里说明钟表上没有这一刻');
  const rBaziGap = await chatSend({}, { text: '我的八字是什么', history: [] });
  ok(/癸丑\/甲寅/.test(rBaziGap.reply), '聊天里问八字，待定的时柱把两个候选都写出来');
  ok(/钟表上没有这一刻/.test(rBaziGap.reply), '聊天里也说明为什么待定');

  // 拨回的那一小时：两个时刻可能落在不同命理日
  const fold = await setP({}, { birthday: '1986-09-14', time: '01:30', place: 'cn' });
  ok(fold.profile.pillars.timezone.status === 'FOLD', '1986-09-14 01:30 落在夏令时重复的那一小时里');
  ok(/两个时刻/.test(fold.profile.note), '提示里说明同一个钟表时间对应两个时刻');

  // 不在夏令时区间里的普通时间不能被误标
  const plain = await setP({}, { birthday: '1988-06-16', time: '12:00', place: 'cn' });
  ok(plain.profile.pillars.timezone.status === 'CALIBRATED', '普通时间正常校准');
  ok(plain.profile.pillars.status.day === 'NOMINAL_SIDE' && plain.profile.pillars.status.hour === 'NOMINAL_SIDE', '普通时间日柱时柱都确定');

  /* ---------- 老资料兼容 ---------- */
  // 直接把 v1 格式（没有 time / ziPeriod）写进配置文件，模拟从旧版升级上来的用户
  fs.writeFileSync(path.join(dataDir, 'pet-fortune.json'),
    JSON.stringify({ birthday: '1998-05-20', shichen: 4, gender: 'f' }));
  const oldCfg = await getCfg({});
  ok(oldCfg.birthday === '1998-05-20' && oldCfg.shichen === 4 && oldCfg.gender === 'f', '旧版资料原样读出来');
  ok(oldCfg.time === '' && oldCfg.ziPeriod === null, '旧资料没有的字段按「没填」处理，不瞎补');
  ok(oldCfg.place === '' && oldCfg.tz === '', '旧资料不会自动补造出生地和时区');
  ok(oldCfg.profile.pillars.text === '戊寅 丁巳 丁卯 甲辰', '旧资料算出的四柱跟以前一模一样');
  ok(oldCfg.profile.pillars.timezone.status === 'UNRESOLVED', '旧资料标成时区未校准');
  const oldRead = await getRead({}, false);
  ok(oldRead.profile.pillars.text === '戊寅 丁巳 丁卯 甲辰', '旧资料读出来的解读也一致');

  // v2 格式（有 time，没 place）也要能读
  fs.writeFileSync(path.join(dataDir, 'pet-fortune.json'),
    JSON.stringify({ birthday: '2024-02-10', shichen: 0, time: '23:30', ziPeriod: 'LATE', gender: 'm', v: 2 }));
  const v2Cfg = await getCfg({});
  ok(v2Cfg.time === '23:30' && v2Cfg.ziPeriod === 'LATE', 'v2 格式的时间和早晚子时照样读得出来');
  ok(v2Cfg.place === '' && v2Cfg.tz === '', 'v2 格式没有出生地，按没填处理');
  ok(v2Cfg.profile.pillars.day === '乙巳', 'v2 格式算出的日柱没变（乙巳）');

  /* ---------- MBTI ---------- */
  // 跟生日一起存
  const withMbti = await setP({}, { birthday: '1998-05-20', shichen: 4, gender: 'f', mbti: 'infj' });
  ok(withMbti.ok === true && withMbti.cfg.mbti === 'INFJ', 'MBTI 跟生日一起存，小写自动转大写');
  ok((await getCfg({})).mbti === 'INFJ', '重读资料时 MBTI 还在');
  const rdMbti = await getRead({}, false);
  ok(rdMbti.mbti === 'INFJ' && rdMbti.mbtiName === '提倡者', '解读里带 MBTI 和中文名');
  ok(Array.isArray(rdMbti.basis) && rdMbti.basis.some((it) => it.k === '性格类型'),
    '解读里带「今日依据」，里面写明性格类型');
  ok(rdMbti.basis.some((it) => it.k === '星座五行') && rdMbti.basis.some((it) => it.k === '日主'),
    '填了生日时，依据里星座和日主都在 —— 几样是合起来看的');

  // 认不出的类型不报错，当没填 —— 不因为一个字段挡住整张表
  const junkMbti = await setP({}, { birthday: '1998-05-20', shichen: 4, gender: 'f', mbti: 'ABCD' });
  ok(junkMbti.ok === true && junkMbti.cfg.mbti === '', '乱填的 MBTI 不报错，按没填处理');
  ok(junkMbti.cfg.birthday === '1998-05-20', '乱填 MBTI 不影响生日照常存');

  // 只选 MBTI、不填生日：也能存，也能出运势
  const onlyMbti = await setP({}, { mbti: 'INTJ' });
  ok(onlyMbti.ok === true && onlyMbti.cfg.mbti === 'INTJ', '只填 MBTI 也能存下来');
  ok(onlyMbti.cfg.birthday === '' && onlyMbti.cfg.shichen === null && onlyMbti.cfg.place === '',
    '只填 MBTI 时，生日那一套字段是干净的，不留半截资料');
  ok(onlyMbti.profile === null, '没有生日就不编生肖八字');
  const rdOnlyMbti = await getRead({}, false);
  ok(rdOnlyMbti.mbti === 'INTJ' && rdOnlyMbti.profile === null, '只填 MBTI 也能出解读，只是没有生肖八字');
  ok(rdOnlyMbti.basis.some((it) => it.k === '性格类型')
    && !rdOnlyMbti.basis.some((it) => it.k === '星座五行' || it.k === '生肖' || it.k === '日主'),
    '只填 MBTI 时，依据里只有性格，不编星座生肖');
  const fOnlyMbti = await getF({});
  ok(fOnlyMbti.mbti === 'INTJ' && fOnlyMbti.good.length === 2, 'fortune:today 也认只填 MBTI 的资料');

  // 生日和 MBTI 都不给：拒绝，并告诉用户至少给一样
  const nothing = await setP({}, {});
  ok(nothing.ok === false && /日期没看懂/.test(nothing.error), '两样都没填时拒绝保存，并说清楚');

  // 再填生日时，MBTI 不能丢
  const keepMbti = await setP({}, { birthday: '1990-03-08', mbti: 'INTJ' });
  ok(keepMbti.ok === true && keepMbti.cfg.mbti === 'INTJ', '后补生日时，之前选的 MBTI 还留着');

  const cleared = await clearP({});
  ok(cleared && cleared.ok === true, '能清除资料');
  const cfgEmpty = await getCfg({});
  ok(cfgEmpty.birthday === '' && cfgEmpty.shichen === null && cfgEmpty.gender === '', '清除后资料是空的');
  ok(cfgEmpty.time === '' && cfgEmpty.ziPeriod === null, '清除后时间字段也清干净');
  ok(cfgEmpty.place === '' && cfgEmpty.tz === '', '清除后出生地和时区也清干净');
  ok(cfgEmpty.mbti === '', '清除后 MBTI 也清干净');
  ok((await getRead({}, false)).profile === null, '清除后解读回到通用版');
  ok(/没告诉我生日/.test((await chatSend({}, { text: '我属什么', history: [] })).reply), '清除后问生肖会提示去设置');

  /* ---------- 老文件里没有 mbti 也要读得进来 ---------- */
  fs.writeFileSync(path.join(dataDir, 'pet-fortune.json'),
    JSON.stringify({ birthday: '1998-05-20', shichen: 4, gender: 'f', v: 3 }));
  const v3Cfg = await getCfg({});
  ok(v3Cfg.mbti === '', 'v3 老资料没有 MBTI，按没填处理');
  ok(v3Cfg.birthday === '1998-05-20' && v3Cfg.shichen === 4, 'v3 老资料的其他字段照旧');
  fs.writeFileSync(path.join(dataDir, 'pet-fortune.json'),
    JSON.stringify({ birthday: '1998-05-20', shichen: 4, gender: 'f', mbti: 'not-a-type', v: 4 }));
  ok((await getCfg({})).mbti === '', '文件里写坏的 MBTI 也当没填，不会让整份资料读不出来');

  /* ---------- 三餐开饭时间 ---------- */
  const ann0 = await getAnn({});
  const byKey = Object.fromEntries(ann0.items.map((x) => [x.key, x]));
  ok(byKey.lunch.time === '12:00', '午餐默认 12:00');
  ok(byKey.dinner.time === '17:00', '晚餐默认 17:00');

  const mt = await menuToday({});
  ok(mt.times.b === '07:50', '今日食谱里早餐开饭时间是 7:50');
  ok(mt.times.l === '12:00' && mt.times.d === '17:00', '今日食谱里午餐 12:00、晚餐 17:00');

  // 自己改过的时间要能存住，而且不会被迁移逻辑改回去
  await setAnn({}, { key: 'lunch', on: true, time: '12:30' });
  ok((await getAnn({})).items.find((x) => x.key === 'lunch').time === '12:30', '午餐时间能自己改');
  ok((await menuToday({})).times.l === '12:30', '改完的时间立刻用上');
  const badT = await setAnn({}, { key: 'lunch', on: true, time: '25:99' });
  ok(badT.items.find((x) => x.key === 'lunch').time === '12:30', '乱填的时间不认，保留原来的');

  /* ---------- 快捷入口：企微 / OA ----------
     跟桌面上那个胶囊同一套参数。这里不真的拉程序（拉了会弹出窗口），
     只验证接口接好了、参数对、找不到客户端会退回网页。 */
  const quickOpen = handlers.get('quick:open');
  const quickInfo = handlers.get('quick:info');
  ok(typeof quickOpen === 'function' && typeof quickInfo === 'function', '注册了快捷入口接口');

  const info = await quickInfo({});
  ok(info && typeof info.wecom === 'boolean' && typeof info.oa === 'boolean', '接口会告诉界面客户端装没装');

  // 参数得跟胶囊那边一模一样，不然 OA 会丢掉已登录的会话
  ok(src.includes("'--profile-directory=Default'"), 'OA 用 Default 配置文件打开');
  ok(src.includes('chrome_proxy.exe'), 'OA 用 chrome_proxy 拉起（浏览器开着时参数才生效）');
  ok(src.includes('sso.pak.com.cn/login?app_id=68a344257cb9092047120b29'), 'OA 的 SSO 地址和胶囊一致');
  ok(src.includes('work.weixin.qq.com'), '企微有网页版兜底');

  // 不认识的入口要老实报错，不能随便打开个网页
  const bad = await quickOpen({}, 'nonsense');
  ok(bad && bad.ok === false, '不认识的入口会报错');

  /* ---------- 起一卦 ----------
     只验接口接好了、结果结构对、打包清单带上了 hexagram.js。
     具体卦象由 tools/test-hexagram.js 用固定时刻验，这里不猜。 */
  const castHex = handlers.get('hexagram:cast');
  ok(typeof castHex === 'function', '注册了起卦接口');

  const cast = await castHex({}, '要不要换个工作');
  ok(cast && cast.ok === true, '起卦能返回结果');
  ok(cast.hexagram && typeof cast.hexagram.name === 'string' && cast.hexagram.number >= 1, '结果里有本卦');
  ok(cast.movingLine >= 1 && cast.movingLine <= 6, '动爻在 1～6 之间');
  ok(cast.changed && cast.changed.hexagram && cast.changed.hexagram.name, '结果里有变卦');
  ok(cast.question === '要不要换个工作', '问题带进了结果');
  ok(typeof cast.disclaimer === 'string' && /不预测|不构成/.test(cast.disclaimer), '结果带免责声明');

  // 没传问题时也不能崩
  const castNoQ = await castHex({});
  ok(castNoQ && castNoQ.ok === true && castNoQ.question === '', '不填问题也能起卦');

  ok(src.includes("label: '起一卦'"), '右键菜单里有「起一卦」');
  ok(src.includes('function openHexagramWindow'), '有起一卦的窗口函数');
  ok(src.includes("ipcMain.handle('hexagram:cast'"), '主进程注册了起卦接口');

  const preSrc = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
  ok(preSrc.includes('hexagramCast') && preSrc.includes('hexagramOpen') && preSrc.includes('hexagramClose'),
    '页面能调起卦、开窗、关窗');

  for (const file of ['hexagram.html', 'hexagram.js', 'hexagram.css']) {
    ok(fs.existsSync(path.join(ROOT, 'renderer', file)), `界面文件 ${file} 在`);
  }

  // 新模块必须进打包清单，否则装出来的包一点「起一卦」就缺文件
  ok(pkg.build.files.includes('hexagram.js'), '打包清单里带着 hexagram.js');

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试崩了：', e); process.exit(1); });
