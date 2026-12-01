const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pet', {
  move: (x, y, silent) => ipcRenderer.send('pet:move', { x, y, silent }),
  zone: (on, extra) => ipcRenderer.invoke('pet:zone', on, extra),
  getPos: () => ipcRenderer.invoke('pet:getPos'),
  getWorkArea: () => ipcRenderer.invoke('pet:getWorkArea'),
  setIgnoreMouse: (ignore) => ipcRenderer.send('pet:setIgnoreMouse', ignore),
  quit: () => ipcRenderer.send('pet:quit'),
  openDevTools: () => ipcRenderer.send('pet:openDevTools'),
  // 传鼠标位置过去，菜单就从鼠标那儿弹出来
  menu: (pos) => ipcRenderer.send('pet:menu', pos),

  // 右键菜单（自绘的那个）。名字带 pet 前缀，别跟食谱窗口的 menuClose 撞了
  petMenuData: (cb) => ipcRenderer.on('petmenu:data', (_e, payload) => cb(payload)),
  // 窗口变宽变高之后会挪位置，新的窗口坐标要告诉我们，子面板才好接着摆
  onPetMenuLayout: (cb) => ipcRenderer.on('petmenu:layout', (_e, l) => cb(l)),
  // 窗口摆好、显示出来了，这时候才开始播入场动画
  onPetMenuShow: (cb) => ipcRenderer.on('petmenu:show', () => cb()),
  petMenuPick: (key) => ipcRenderer.send('petmenu:pick', key),
  petMenuClose: () => ipcRenderer.send('petmenu:close'),
  petMenuResize: (size) => ipcRenderer.send('petmenu:resize', size),
  onAction: (cb) => ipcRenderer.on('pet:action', (_e, act) => cb(act)),
  walkTo: (fromX, toX, y, duration) => ipcRenderer.send('pet:walkTo', { fromX, toX, y, duration }),
  walkStop: () => ipcRenderer.send('pet:walkStop'),
  onWalkDone: (cb) => ipcRenderer.on('pet:walkDone', () => cb()),

  // 待办清单
  todoList: () => ipcRenderer.invoke('todo:list'),
  todoAdd: (text, pri, due) => ipcRenderer.invoke('todo:add', text, pri, due),
  // 会议纪要里挑出来的待办，一次存好几条
  todoAddMany: (items) => ipcRenderer.invoke('todo:addMany', items),
  todoToggle: (id) => ipcRenderer.invoke('todo:toggle', id),
  todoUpdate: (id, text) => ipcRenderer.invoke('todo:update', id, text),
  todoSetPri: (id, pri) => ipcRenderer.invoke('todo:setPri', id, pri),
  todoSetDue: (id, due) => ipcRenderer.invoke('todo:setDue', id, due),
  todoRemove: (id) => ipcRenderer.invoke('todo:remove', id),
  todoClearDone: () => ipcRenderer.invoke('todo:clearDone'),
  todoClose: () => ipcRenderer.send('todo:close'),
  todoOpen: () => ipcRenderer.send('todo:open'),
  onTodosChanged: (cb) => ipcRenderer.on('pet:todosChanged', (_e, list) => cb(list)),
  onTodoRefresh: (cb) => ipcRenderer.on('todo:refresh', () => cb()),

  // 会议纪要：录音拖进来转文字，全程本机
  asrStatus: () => ipcRenderer.invoke('asr:status'),
  asrPickFile: () => ipcRenderer.invoke('asr:pickFile'),
  asrTranscribe: (data, name) => ipcRenderer.invoke('asr:transcribe', data, name),
  asrMinutes: (pieces) => ipcRenderer.invoke('asr:minutes', { pieces }),
  asrAsk: (question, pieces, history, minutes) =>
    ipcRenderer.invoke('asr:ask', { question, pieces, history, minutes }),
  asrCopy: (text) => ipcRenderer.invoke('asr:copy', text),
  asrSave: (text) => ipcRenderer.invoke('asr:save', text),
  asrSaveImage: (data) => ipcRenderer.invoke('asr:saveImage', data),
  asrClose: () => ipcRenderer.send('asr:close'),
  onAsrProgress: (cb) => ipcRenderer.on('asr:progress', (_e, p) => cb(p)),
  onAsrPiece: (cb) => ipcRenderer.on('asr:piece', (_e, piece, info) => cb(piece, info)),
  onAsrSpeakers: (cb) => ipcRenderer.on('asr:speakers', (_e, pieces) => cb(pieces)),
  // 只在「没在转的时候线程出事」才会来。转写中出错走 invoke 的 reject
  onAsrError: (cb) => ipcRenderer.on('asr:error', (_e, msg) => cb(msg)),

  // 手机录音：临时开一台 https 小站，手机扫码进去录
  asrPhoneStart: () => ipcRenderer.invoke('asr:phoneStart'),
  asrPhoneStop: () => ipcRenderer.invoke('asr:phoneStop'),
  asrPhoneStatus: () => ipcRenderer.invoke('asr:phoneStatus'),
  // 手机传上来一段录音（主进程收的，转交过来）
  onAsrPhoneAudio: (cb) => ipcRenderer.on('asr:phoneAudio', (_e, buf, meta) => cb(buf, meta)),

  // 录音库：录音和纪要存在本机
  recList: () => ipcRenderer.invoke('rec:list'),
  recAdd: (data, name, type) => ipcRenderer.invoke('rec:add', { data, name, type }),
  recRead: (id) => ipcRenderer.invoke('rec:read', id),
  recRemove: (id, keepText) => ipcRenderer.invoke('rec:remove', id, keepText),
  recText: (id) => ipcRenderer.invoke('rec:text', id),
  recSaveText: (id, data) => ipcRenderer.invoke('rec:saveText', id, data),
  recUrl: (id) => ipcRenderer.invoke('rec:url', id),
  // 只在 PAK_TEST=1 时有：页面 CSP 拦着 fetch，自测从这里取
  recTestFetch: (url, range) => ipcRenderer.invoke('rec:testFetch', url, range),

  // 每周食谱
  menuGet: (weekStart) => ipcRenderer.invoke('menu:get', weekStart),
  menuSet: (weekStart, day, meal, text) => ipcRenderer.invoke('menu:set', { weekStart, day, meal, text }),
  menuClear: (weekStart) => ipcRenderer.invoke('menu:clear', weekStart),
  menuToday: () => ipcRenderer.invoke('menu:today'),
  menuImportImage: () => ipcRenderer.invoke('menu:importImage'),
  // 拖进来 / 粘贴进来的图（渲染进程读成 data URL 再送过去）
  menuImportData: (dataUrl, name) => ipcRenderer.invoke('menu:importData', { dataUrl, name }),
  // 剪贴板里已经有的图（按钮「粘贴」用）
  menuImportClipboard: () => ipcRenderer.invoke('menu:importData', { fromClipboard: true }),
  // 截屏认菜单：主进程拍下整屏，这里框一块交回去
  menuSnip: () => ipcRenderer.invoke('menu:snip'),
  onSnipImage: (cb) => ipcRenderer.on('snip:image', (_e, url) => cb(url)),
  // 遮罩上那句「框什么」由调用方决定（认菜单 / 传头像框的东西不一样）
  onSnipHint: (cb) => ipcRenderer.on('snip:hint', (_e, text) => cb(text)),
  snipDone: (rect) => ipcRenderer.send('snip:done', rect),
  snipCancel: () => ipcRenderer.send('snip:cancel'),
  menuGetCfg: () => ipcRenderer.invoke('menu:getCfg'),
  menuGetAnnounce: () => ipcRenderer.invoke('menu:getAnnounce'),
  menuSetAnnounce: (key, patch) => ipcRenderer.invoke('menu:setAnnounce', { key, ...patch }),
  menuSetCfg: (canteen) => ipcRenderer.invoke('menu:setCfg', { canteen }),
  menuApplyWeek: (weekStart, week) => ipcRenderer.invoke('menu:applyWeek', { weekStart, week }),
  menuClose: () => ipcRenderer.send('menu:close'),

  // 今日运势（按日期算，同一天固定；存了资料就按个人资料算）
  fortuneToday: () => ipcRenderer.invoke('fortune:today'),
  fortuneReading: (generic) => ipcRenderer.invoke('fortune:reading', !!generic),
  fortuneGetCfg: () => ipcRenderer.invoke('fortune:getCfg'),
  fortunePlaces: () => ipcRenderer.invoke('fortune:places'),
  fortuneSetBirthday: (val) => ipcRenderer.invoke('fortune:setBirthday', val),
  fortuneSetProfile: (cfg) => ipcRenderer.invoke('fortune:setProfile', cfg),
  fortuneClearProfile: () => ipcRenderer.invoke('fortune:clearProfile'),
  fortuneOpen: () => ipcRenderer.send('fortune:open'),
  fortuneClose: () => ipcRenderer.send('fortune:close'),
  // 起一卦（梅花易数，按点下去那一刻起卦；问题不保存）
  hexagramCast: (question) => ipcRenderer.invoke('hexagram:cast', question),
  hexagramOpen: () => ipcRenderer.send('hexagram:open'),
  hexagramClose: () => ipcRenderer.send('hexagram:close'),
  // 这次更新了什么：当前版本 + 各版本改动
  whatsNewGet: () => ipcRenderer.invoke('whatsnew:get'),
  whatsNewClose: () => ipcRenderer.send('whatsnew:close'),
  onWhatsNewData: (cb) => ipcRenderer.on('whatsnew:data', (_e, payload) => cb(payload)),

  // 奇思妙想组：数据在主进程，界面只管画
  fbState: () => ipcRenderer.invoke('whatsnew:fbState'),
  fbAdd: (text, parent) => ipcRenderer.invoke('whatsnew:fbAdd', text, parent),
  fbUpdate: (id, text) => ipcRenderer.invoke('whatsnew:fbUpdate', id, text),
  fbRemove: (id) => ipcRenderer.invoke('whatsnew:fbRemove', id),
  fbDiscover: () => ipcRenderer.invoke('whatsnew:fbDiscover'),
  fbConnect: (url) => ipcRenderer.invoke('whatsnew:fbConnect', url),
  fbDisconnect: () => ipcRenderer.invoke('whatsnew:fbDisconnect'),
  fbStartHost: (opts) => ipcRenderer.invoke('whatsnew:fbStartHost', opts),
  fbStopHost: () => ipcRenderer.invoke('whatsnew:fbStopHost'),
  fbRefresh: () => ipcRenderer.invoke('whatsnew:fbRefresh'),
  fbSetName: (name) => ipcRenderer.invoke('whatsnew:fbSetName', name),
  onFbState: (cb) => ipcRenderer.on('whatsnew:fb', (_e, payload) => cb(payload)),
  // 快捷入口：企微 / OA，点了直接拉起
  quickOpen: (key) => ipcRenderer.invoke('quick:open', key),
  quickInfo: () => ipcRenderer.invoke('quick:info'),

  // 定时提醒
  remindList: () => ipcRenderer.invoke('remind:list'),
  remindAdd: (time, text) => ipcRenderer.invoke('remind:add', time, text),
  remindUpdate: (id, time, text) => ipcRenderer.invoke('remind:update', id, time, text),
  remindToggle: (id) => ipcRenderer.invoke('remind:toggle', id),
  remindRemove: (id) => ipcRenderer.invoke('remind:remove', id),
  remindClose: () => ipcRenderer.send('remind:close'),
  onRemindRefresh: (cb) => ipcRenderer.on('remind:refresh', () => cb()),
  onRemindText: (cb) => ipcRenderer.on('pet:remindText', (_e, text) => cb(text)),
  // 到点报食谱不再走单独的通道：它现在是头顶播报卡片的一种（kind='meal'），
  // 跟着 onAlertRefresh 一起过来。
  onCareChanged: (cb) => ipcRenderer.on('pet:careChanged', (_e, mins) => cb(mins)),
  careGet: () => ipcRenderer.invoke('care:get'),

  // 剪贴板历史
  clipList: () => ipcRenderer.invoke('clip:list'),
  clipCopy: (id) => ipcRenderer.invoke('clip:copy', id),
  clipSaveImage: (id) => ipcRenderer.invoke('clip:saveImage', id),
  clipRemove: (id) => ipcRenderer.invoke('clip:remove', id),
  clipClear: () => ipcRenderer.invoke('clip:clear'),
  clipClose: () => ipcRenderer.send('clip:close'),
  onClipRefresh: (cb) => ipcRenderer.on('clip:refresh', () => cb()),

  // 云养宠
  vpetState: () => ipcRenderer.invoke('vpet:state'),
  vpetAdopt: (cfg) => ipcRenderer.invoke('vpet:adopt', cfg),
  vpetAct: (action) => ipcRenderer.invoke('vpet:act', action),
  vpetRename: (name) => ipcRenderer.invoke('vpet:rename', name),
  vpetReset: () => ipcRenderer.invoke('vpet:reset'),
  vpetClose: () => ipcRenderer.send('vpet:close'),
  vpetSay: (text) => ipcRenderer.send('vpet:say', text),
  onVpetChanged: (cb) => ipcRenderer.on('vpet:changed', (_e, s) => cb(s)),
  // 变身：让桌宠顶着正在养的那只的样子（on = false 就是变回来）
  vpetLookSet: (on) => ipcRenderer.invoke('vpet:lookSet', on),
  onVpetLook: (cb) => ipcRenderer.on('vpet:look', (_e, l) => cb(l)),
  // 桌宠那边：开机问一次自己该长什么样，之后有变化由主进程推过来
  petLookGet: () => ipcRenderer.invoke('pet:lookGet'),
  onPetLook: (cb) => ipcRenderer.on('pet:look', (_e, l) => cb(l)),
  // 变身图读不到（文件没了 / 坏了）：告诉主进程把状态也清掉，
  // 不然云养宠窗口里的按钮还写着「变回去」，点一下却没反应
  petLookFail: () => ipcRenderer.send('pet:lookFail'),
  // 串门：好友的宠物来家里做客
  vpetVisits: () => ipcRenderer.invoke('vpet:visits'),
  vpetVisit: (to) => ipcRenderer.invoke('vpet:visit', { to }),
  vpetVisitBye: (id) => ipcRenderer.invoke('vpet:visitBye', id),
  // 在来客身上做点什么（喂 / 喝水 / 揍）。只演给本机看，另给对方捎句话
  vpetVisitPoke: (id, act) => ipcRenderer.invoke('vpet:visitPoke', { id, act }),
  // 叫回来：把在好友家做客的自家宠物收回来
  vpetRecall: () => ipcRenderer.invoke('vpet:recall'),
  // 只给自动测试用（主进程只有 PAK_TEST=1 时才挂这两条），正常用不到
  vpetWanderNow: () => ipcRenderer.invoke('vpet:wanderNow'),
  vpetOpen: () => ipcRenderer.invoke('vpet:open'),
  asrTestOpen: () => ipcRenderer.invoke('asr:open'),
  whatsNewTestOpen: () => ipcRenderer.invoke('whatsnew:openTest'),
  // 自动测试专用：只截图不弹保存框（正常跑时主进程没这条通道）
  asrTestCardShot: (data) => ipcRenderer.invoke('asr:cardShot', data),
  onVpetSocial: (cb) => ipcRenderer.on('vpet:social', (_e, d) => cb(d)),

  // 好友本：聊天室的好友记在本机，全程序共用
  friendsState: () => ipcRenderer.invoke('friends:state'),
  friendsRemove: (name) => ipcRenderer.invoke('friends:remove', name),
  friendsAllowVisit: (on) => ipcRenderer.invoke('friends:allowVisit', on),
  onFriendsChanged: (cb) => ipcRenderer.on('friends:changed', (_e, d) => cb(d)),

  // 小游戏
  gameClose: () => ipcRenderer.send('game:close'),
  gameSay: (text) => ipcRenderer.send('game:say', text),
  onGameStart: (cb) => ipcRenderer.on('game:start', (_e, game) => cb(game)),
  onGameText: (cb) => ipcRenderer.on('pet:gameText', (_e, text) => cb(text)),

  // 聊天（本地兜底 + 可选接 AI）
  chatStatus: () => ipcRenderer.invoke('chat:status'),
  chatSave: (cfg) => ipcRenderer.invoke('chat:save', cfg),
  chatSend: (text, history) => ipcRenderer.invoke('chat:send', { text, history }),
  chatOpen: () => ipcRenderer.send('chat:open'),
  chatClose: () => ipcRenderer.send('chat:close'),

  // Claude 任务状态
  claudeList: () => ipcRenderer.invoke('claude:list'),
  claudeOpen: () => ipcRenderer.send('claude:open'),
  claudeClose: () => ipcRenderer.send('claude:close'),
  claudeReveal: (dir) => ipcRenderer.send('claude:reveal', dir),
  onClaudeRefresh: (cb) => ipcRenderer.on('claude:refresh', (_e, payload) => cb(payload)),

  // 状态播报（宠物头顶的卡片）
  alertList: () => ipcRenderer.invoke('alert:list'),
  alertAck: (id) => ipcRenderer.send('alert:ack', id),
  alertAckAll: () => ipcRenderer.send('alert:ackAll'),
  onAlertRefresh: (cb) => ipcRenderer.on('pet:alert', (_e, payload) => cb(payload)),

  // Pak 聊天室（局域网）
  roomOpen: () => ipcRenderer.send('room:open'),
  roomClose: () => ipcRenderer.send('room:close'),
  // 收起来：窗口藏起来但房间还连着，随时点桌宠再打开
  roomHide: () => ipcRenderer.send('room:hide'),
  roomState: () => ipcRenderer.invoke('room:state'),
  // 同时进着的几间房：切换 / 未读数 / 窗口重新打开
  roomSwitch: (key) => ipcRenderer.invoke('room:switch', key),
  roomBadge: () => ipcRenderer.invoke('room:badge'),
  onRoomShown: (cb) => ipcRenderer.on('room:shown', (_e, st) => cb(st)),
  // 桌宠头顶那个「几间房几条没看」的小气泡
  onRoomBadge: (cb) => ipcRenderer.on('room:badge', (_e, payload) => cb(payload)),
  // 点桌宠头上的聊天小气泡 → 把聊天室叫出来
  roomShowFromPet: () => ipcRenderer.send('room:open'),
  roomDiscover: () => ipcRenderer.invoke('room:discover'),
  // 连过的房间：搜索时会顺带敲这些地址（跨网段也能找到）
  roomForgetRoom: (url) => ipcRenderer.invoke('room:forgetRoom', url),
  // 隔壁网段：搜索时顺带扫这些网段（广播过不去，只能主动扫）
  roomSetSubnets: (list) => ipcRenderer.invoke('room:setSubnets', list),
  roomAllowFirewall: () => ipcRenderer.invoke('room:allowFirewall'),
  roomHost: (name, port, avatar, myName) => ipcRenderer.invoke('room:host', { name, port, avatar, myName }),
  roomStopHost: () => ipcRenderer.invoke('room:stopHost'),
  roomJoin: (url, name, pass, mode, avatar) => ipcRenderer.invoke('room:join', { url, name, pass, mode, avatar }),
  // 上次在这个房间用的账号：进去时自动填好，不用重打
  roomSavedLogin: (url) => ipcRenderer.invoke('room:savedLogin', url),
  roomForgetLogin: (url) => ipcRenderer.invoke('room:forgetLogin', url),
  roomLeave: (key) => ipcRenderer.invoke('room:leave', key),
  roomSend: (text, opts) => ipcRenderer.invoke('room:send', {
    text,
    img: opts && opts.img,
    to: opts && opts.to,
    sticker: !!(opts && opts.sticker),
    room: opts && opts.room,
  }),
  roomImgUrl: (name, room) => ipcRenderer.invoke('room:imgUrl', name, room),
  roomImgData: (name, room) => ipcRenderer.invoke('room:imgData', name, room),
  roomHistory: (room) => ipcRenderer.invoke('room:history', room),
  roomRememberAvatar: (a) => ipcRenderer.invoke('room:rememberAvatar', a),
  roomForgetAvatar: (a) => ipcRenderer.invoke('room:forgetAvatar', a),
  // 传头像时截一块屏幕（跟认菜单共用框选，只是不认字）
  roomSnip: (hint) => ipcRenderer.invoke('room:snip', hint),
  // 点聊天里的图片：开个专门的大图窗口
  imgOpen: (src) => ipcRenderer.send('imgview:open', src),
  imgClose: () => ipcRenderer.send('imgview:close'),
  onImgShow: (cb) => ipcRenderer.on('imgview:show', (_e, src) => cb(src)),
  // 表情包：存在本机，发出去是普通图片 + 一个「这是表情」的标记
  stickerList: () => ipcRenderer.invoke('sticker:list'),
  stickerAdd: (payload) => ipcRenderer.invoke('sticker:add', payload),
  stickerRemove: (id) => ipcRenderer.invoke('sticker:remove', id),
  stickerRead: (id) => ipcRenderer.invoke('sticker:read', id),
  stickerTouch: (id) => ipcRenderer.invoke('sticker:touch', id),
  roomClear: (room) => ipcRenderer.invoke('room:clear', room),
  roomExport: (room) => ipcRenderer.invoke('room:export', room),
  roomAddFriend: (name, room) => ipcRenderer.invoke('room:addFriend', name, room),
  roomAcceptFriend: (name, room) => ipcRenderer.invoke('room:acceptFriend', name, room),
  roomRemoveFriend: (name, room) => ipcRenderer.invoke('room:removeFriend', name, room),
  onRoomUpdate: (cb) => ipcRenderer.on('room:update', (_e, payload) => cb(payload)),

  // 局域网更新：房主把安装包丢进文件夹，房间里的人就能直接更新
  updateState: () => ipcRenderer.invoke('update:state'),
  updateOpenDir: () => ipcRenderer.invoke('update:openDir'),
  updateRescan: () => ipcRenderer.invoke('update:rescan'),
  updateDownload: () => ipcRenderer.invoke('update:download'),
  updateInstall: (file) => ipcRenderer.invoke('update:install', file),
  updateInstallLocal: () => ipcRenderer.invoke('update:installLocal'),
  onUpdateState: (cb) => ipcRenderer.on('update:state', (_e, payload) => cb(payload)),

  // 远程聊天：桌宠之间靠邮箱互相发消息
  mailOpen: () => ipcRenderer.send('mail:open'),
  mailClose: () => ipcRenderer.send('mail:close'),
  mailState: () => ipcRenderer.invoke('mail:state'),
  mailSave: (cfg) => ipcRenderer.invoke('mail:save', cfg),
  mailVerify: () => ipcRenderer.invoke('mail:verify'),
  mailSend: (to, text) => ipcRenderer.invoke('mail:send', { to, text }),
  mailCheck: () => ipcRenderer.invoke('mail:check'),
  mailRead: () => ipcRenderer.invoke('mail:read'),
  mailClearBox: (which) => ipcRenderer.invoke('mail:clearBox', which),
  mailDel: (box, id) => ipcRenderer.invoke('mail:del', { box, id }),
  mailFriends: (list) => ipcRenderer.invoke('mail:friends', list),
  mailFriendsGet: () => ipcRenderer.invoke('mail:friendsGet'),
  onMailUpdate: (cb) => ipcRenderer.on('mail:update', (_e, payload) => cb(payload)),
  onMailText: (cb) => ipcRenderer.on('pet:mailText', (_e, payload) => cb(payload)),
});
