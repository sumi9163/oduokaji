/* 好友本自测：不碰界面、不碰 Electron，只测「记住谁是我的好友」这件事。
   跑法：node tools/test-friends.js */
const fs = require('fs');
const os = require('os');
const path = require('path');
const F = require('../friends');

let pass = 0, fail = 0;
function ok(cond, label) {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label); }
}

const TMP = path.join(os.tmpdir(), 'pak-friends-test-' + process.pid + '.json');
function clean() { try { fs.unlinkSync(TMP); } catch {} try { fs.unlinkSync(TMP + '.tmp'); } catch {} }

console.log('好友本：');

// 1. 空白好友本
{
  const b = F.blankBook();
  ok(b.allowVisit === true, '新好友本默认允许好友串门');
  ok(Object.keys(b.friends).length === 0, '新好友本是空的');
}

// 2. 名字收拾
ok(F.cleanName('  小明  ') === '小明', '名字去掉首尾空格');
ok(F.cleanName('小\r\n明') === '小  明', '名字里的换行变成空格（不会把界面撑破）');
ok(F.cleanName('') === '', '空名字不算数');
ok(F.cleanName('   ') === '', '只有空格也不算数');
ok(F.cleanName('x'.repeat(21)) === '', '超过 20 个字的名字不认');
ok(F.cleanName(null) === '' && F.cleanName(undefined) === '', 'null / undefined 不报错');
ok(F.cleanName('__proto__') === '__proto__', '危险名字先原样返回，由调用方挡');

// 3. 房间地址只认 http / https
ok(F.cleanRoom('http://192.168.1.5:47800') === 'http://192.168.1.5:47800', 'http 地址收下');
ok(F.cleanRoom('https://a.b') === 'https://a.b', 'https 地址收下');
ok(F.cleanRoom('javascript:alert(1)') === '', 'javascript: 这种不要');
ok(F.cleanRoom('file:///c:/windows') === '', 'file: 这种不要');
ok(F.cleanRoom('不是地址') === '', '乱七八糟的字符串不要');
ok(F.cleanRoom('') === '' && F.cleanRoom(null) === '', '空的不要');

// 4. 合并聊天室给的好友名单
{
  const b = F.blankBook();
  const changed = F.mergeRoomFriends(b, [{ name: '阿甲' }, { name: '阿乙' }], 'http://10.0.0.2:47800', 1000);
  ok(changed === true, '第一次合并有变化');
  ok(!!b.friends['阿甲'] && !!b.friends['阿乙'], '两个人都记进来了');
  ok(b.friends['阿甲'].since === 1000, '记下「什么时候认识的」');
  ok(b.friends['阿甲'].lastSeen === 1000, '记下「最近一次见到」');
  ok(b.friends['阿甲'].rooms[0] === 'http://10.0.0.2:47800', '记下「在哪个房间认识的」');

  // 同样的名单、同样的时间 → 没有变化，不用写盘
  ok(F.mergeRoomFriends(b, [{ name: '阿甲' }], 'http://10.0.0.2:47800', 1000) === false,
    '没有新东西时返回「没变化」');

  // 过一会儿又见到 → lastSeen 往前走
  ok(F.mergeRoomFriends(b, [{ name: '阿甲' }], 'http://10.0.0.2:47800', 2000) === true,
    '再次见到算有变化');
  ok(b.friends['阿甲'].lastSeen === 2000, 'lastSeen 更新到最近一次');
  ok(b.friends['阿甲'].since === 1000, '「什么时候认识的」不会被改掉');

  // 只加不删：房间里的名单变短了，本机这份不能跟着少
  F.mergeRoomFriends(b, [{ name: '阿甲' }], 'http://10.0.0.2:47800', 3000);
  ok(!!b.friends['阿乙'], '房间名单变短，本机好友不会被顺手删掉');

  // 换个房间认识同一个人 → 两个房间都记着
  F.mergeRoomFriends(b, [{ name: '阿甲' }], 'http://10.0.0.9:47800', 4000);
  ok(b.friends['阿甲'].rooms.length === 2, '同一个人在两个房间加过，两个地址都记着');

  // 空名单 / 坏数据不能崩
  ok(F.mergeRoomFriends(b, null, 'http://x', 5000) === false, '名单不是数组时安全返回');
  ok(F.mergeRoomFriends(null, [{ name: 'x' }], 'http://x', 5000) === false, '好友本为空时安全返回');
  ok(F.mergeRoomFriends(b, [{ name: '' }, null, { name: '   ' }], 'http://x', 6000) === false,
    '空名字、null 条目被跳过');
}

// 5. 危险名字 / 原型污染
{
  const b = F.blankBook();
  F.mergeRoomFriends(b, [{ name: '__proto__' }, { name: 'constructor' }, { name: 'prototype' }], 'http://x', 1);
  ok(Object.keys(b.friends).length === 0, '__proto__ / constructor 这类名字一律不收');
  ok(({}).polluted === undefined, '原型没被污染');
}

// 6. 删好友
{
  const b = F.blankBook();
  F.mergeRoomFriends(b, [{ name: '阿甲' }], 'http://x', 1);
  ok(F.forget(b, '阿甲') === true, '删好友成功');
  ok(!b.friends['阿甲'], '删完就真没了');
  ok(F.forget(b, '阿甲') === false, '删不存在的人返回「没删到」');
  ok(F.forget(b, '__proto__') === false, '删 __proto__ 这种名字不生效');
  ok(F.forget(null, '阿甲') === false, '好友本为空时删人不崩');
}

// 7. 串门开关
{
  const b = F.blankBook();
  ok(F.setAllowVisit(b, false) === true, '关掉串门有变化');
  ok(b.allowVisit === false, '开关真的关上了');
  ok(F.setAllowVisit(b, false) === false, '再关一次不算变化');
  ok(F.setAllowVisit(b, true) === true && b.allowVisit === true, '能重新打开');
  ok(F.setAllowVisit(null, true) === false, '好友本为空时设开关不崩');
}

// 8. 名单排序：最近见过的排前面，同时间按名字
{
  const b = F.blankBook();
  F.mergeRoomFriends(b, [{ name: '乙' }], 'http://x', 100);
  F.mergeRoomFriends(b, [{ name: '甲' }], 'http://x', 200);
  F.mergeRoomFriends(b, [{ name: '丙' }], 'http://x', 200);
  const names = F.list(b).map((x) => x.name);
  ok(names[0] === '甲' || names[0] === '丙', '最近见过的排最前面');
  ok(names[names.length - 1] === '乙', '最早见过的排最后');
  ok(names.length === 3, '三个人都在名单里');
  ok(F.list(null).length === 0, '好友本为空时名单是空的');
}

// 9. 存盘 / 读盘
{
  clean();
  const b = F.blankBook();
  F.mergeRoomFriends(b, [{ name: '阿甲' }], 'http://10.0.0.2:47800', 1234);
  F.setAllowVisit(b, false);
  ok(F.saveBook(TMP, b) === true, '存盘成功');
  ok(fs.existsSync(TMP), '文件真的写出来了');
  ok(!fs.existsSync(TMP + '.tmp'), '临时文件已经换过去了，没留下半截');

  const back = F.loadBook(TMP);
  ok(!!back.friends['阿甲'], '读回来好友还在');
  ok(back.friends['阿甲'].rooms[0] === 'http://10.0.0.2:47800', '房间地址也还在');
  ok(back.friends['阿甲'].since === 1234, '认识时间也还在');
  ok(back.allowVisit === false, '串门开关也记住了');

  const raw = JSON.parse(fs.readFileSync(TMP, 'utf8'));
  ok(raw && typeof raw === 'object' && raw.friends && typeof raw.friends === 'object', '存的是正经 JSON');
  ok(!('name' in (raw.friends['阿甲'] || {})) || raw.friends['阿甲'].name === '阿甲', '存的条目结构正常');

  // 存盘失败（目录不存在）要返回 false，而不是抛异常
  const badPath = path.join(TMP + '-no-such-dir', 'x.json');
  ok(F.saveBook(badPath, b) === false, '存不进去时返回 false，不崩');

  // 覆盖旧文件
  const b2 = F.blankBook();
  F.mergeRoomFriends(b2, [{ name: '阿乙' }], 'http://x', 9);
  ok(F.saveBook(TMP, b2) === true, '能覆盖旧的好友本');
  const back2 = F.loadBook(TMP);
  ok(!back2.friends['阿甲'] && !!back2.friends['阿乙'], '覆盖之后只剩新内容');
}

// 10. 坏文件不能让程序起不来
{
  clean();
  ok(F.loadBook(TMP).friends && Object.keys(F.loadBook(TMP).friends).length === 0, '文件不存在时给一个空的');
  fs.writeFileSync(TMP, '{ 这不是 json');
  const a = F.loadBook(TMP);
  ok(a && a.friends && Object.keys(a.friends).length === 0, '文件坏了也只给空的，不崩');
  fs.writeFileSync(TMP, 'null');
  ok(F.loadBook(TMP).friends !== null, '文件里写 null 也不崩');
  fs.writeFileSync(TMP, JSON.stringify({ friends: '不是对象' }));
  ok(Object.keys(F.loadBook(TMP).friends).length === 0, 'friends 字段类型不对也能扛住');
  fs.writeFileSync(TMP, JSON.stringify({
    allowVisit: 'yes',
    friends: {
      '正常的人': { rooms: ['http://a', 'javascript:bad', 'http://a'], since: -5, lastSeen: 'abc' },
      '': { rooms: [] },
      '超长的名字超长的名字超长的名字超长的名字超': {},
      '__proto__': { rooms: ['http://evil'] },
    },
  }));
  const m = F.loadBook(TMP);
  ok(m.allowVisit === true, 'allowVisit 不是布尔值时回到默认（允许）');
  ok(!!m.friends['正常的人'], '正常的条目读得出来');
  ok(m.friends['正常的人'].rooms.length === 1 && m.friends['正常的人'].rooms[0] === 'http://a',
    '房间地址去重，坏地址丢掉');
  ok(m.friends['正常的人'].since === 0 && m.friends['正常的人'].lastSeen === 0,
    '负数和乱写的数字变成 0');
  ok(!m.friends[''], '空名字的条目丢掉');
  ok(!m.friends['超长的名字超长的名字超长的名字超长的名字'], '超长名字的条目丢掉');
  ok(!('__proto__' in m.friends) || !m.friends['__proto__'].rooms, '__proto__ 条目被丢掉');
  ok(({}).polluted === undefined, '原型仍然没被污染');
  clean();
}

// 11. 人数上限：好友本不能无限长
{
  const b = F.blankBook();
  const many = [];
  for (let i = 0; i < F.MAX_FRIENDS + 30; i++) many.push({ name: '人' + i });
  F.mergeRoomFriends(b, many, 'http://x', 1);
  ok(Object.keys(b.friends).length === F.MAX_FRIENDS, `好友本最多记 ${F.MAX_FRIENDS} 个人`);
}

// 12. 房间上限：一个人在再多房间里加过，也只记最近几个
{
  const b = F.blankBook();
  for (let i = 0; i < F.MAX_ROOMS + 4; i++) {
    F.mergeRoomFriends(b, [{ name: '到处跑的人' }], `http://10.0.0.${i}:47800`, 1000 + i);
  }
  ok(b.friends['到处跑的人'].rooms.length === F.MAX_ROOMS, `每个人最多记 ${F.MAX_ROOMS} 个房间`);
  ok(b.friends['到处跑的人'].rooms[b.friends['到处跑的人'].rooms.length - 1] ===
    `http://10.0.0.${F.MAX_ROOMS + 3}:47800`, '留下的是最近的那几个房间');
}

// 13. get()
{
  const b = F.blankBook();
  F.mergeRoomFriends(b, [{ name: '阿甲' }], 'http://x', 1);
  ok(F.get(b, '阿甲').name === '阿甲', '按名字能取到好友');
  ok(F.get(b, ' 阿甲 ') !== null, '名字前后有空格也认得');
  ok(F.get(b, '不存在') === null, '没有的人返回 null');
  ok(F.get(b, '__proto__') === null, 'get 也不会摸到原型上的东西');
  ok(F.get(b, 'toString') === null, 'get 不会把原型方法当成好友');
}

// 14. 公钥：加好友时记下来，以后串门拿它验签
{
  const b = F.blankBook();
  const key = require('../identity').generate().pub;
  F.mergeRoomFriends(b, [{ name: '阿甲', key }], 'http://x', 1);
  ok(b.friends['阿甲'].key === key, '聊天室给了公钥，就记下来');
  ok(F.list(b)[0].key === key, '名单里也带着公钥');

  // 已经有公钥了，再给一把不一样的不能顶掉
  const other = require('../identity').generate().pub;
  F.mergeRoomFriends(b, [{ name: '阿甲', key: other }], 'http://x', 2);
  ok(b.friends['阿甲'].key === key, '已有公钥不会被后来的人顶掉（防同名冒充）');

  // 长得不像公钥的不收
  const b2 = F.blankBook();
  F.mergeRoomFriends(b2, [{ name: '阿乙', key: 'abc' }], 'http://x', 1);
  ok(!b2.friends['阿乙'].key, '乱写的「公钥」不记');
  F.mergeRoomFriends(b2, [{ name: '阿丙', key: '<script>' }], 'http://x', 1);
  ok(!b2.friends['阿丙'].key, '带尖括号的「公钥」不记');

  ok(F.byKey(b, key) && F.byKey(b, key).name === '阿甲', '按公钥能找回是谁');
  ok(F.byKey(b, other) === null, '没记过的公钥找不到人');
  ok(F.byKey(b, '') === null && F.byKey(null, key) === null, '空公钥 / 空好友本不崩');
}

// 15. 门牌：听见好友喊话就记下来，过一会儿就作废
{
  const b = F.blankBook();
  const key = require('../identity').generate().pub;
  F.mergeRoomFriends(b, [{ name: '阿甲', key }], 'http://x', 1000);

  ok(F.rememberAddress(b, '阿甲', '192.168.1.7', 47820, 5000) === true, '记下好友的门牌');
  ok(b.friends['阿甲'].addr === '192.168.1.7', '地址记对了');
  ok(b.friends['阿甲'].port === 47820, '端口记对了');
  ok(b.friends['阿甲'].addrAt === 5000, '记下是什么时候听到的');

  const e = F.list(b)[0];
  ok(e.addr === '192.168.1.7' && e.port === 47820, '名单里带着门牌');

  // 2 秒内重复喊：不算变化，不用写盘
  ok(F.rememberAddress(b, '阿甲', '192.168.1.7', 47820, 6000) === false, '同一个人同一门牌，短时间内不重复记');

  // 换了个地址（比如换了网络）要更新
  ok(F.rememberAddress(b, '阿甲', '10.0.0.9', 47821, 40000) === true, '换网络后门牌跟着换');
  ok(b.friends['阿甲'].addr === '10.0.0.9' && b.friends['阿甲'].port === 47821, '新门牌记上了');

  // 不是好友的人喊话，一律不记
  ok(F.rememberAddress(b, '路人', '192.168.1.9', 47820, 5000) === false, '不是好友的人喊话不记门牌');

  // 门牌不像样就不记
  ok(F.rememberAddress(b, '阿甲', '', 47820, 9000) === false, '空地址不记');
  ok(F.rememberAddress(b, '阿甲', 'http://x/y', 47820, 9000) === false, '带路径的地址不记');
  ok(F.rememberAddress(b, '阿甲', '192.168.1.7', 0, 9000) === false, '端口是 0 不记');
  ok(F.rememberAddress(b, '阿甲', '192.168.1.7', 70000, 9000) === false, '端口超范围不记');
  ok(F.rememberAddress(null, '阿甲', '1.2.3.4', 47820, 9000) === false, '好友本为空时不崩');

  // 过期判定：45 秒内算新鲜，超过就不算。
  // 这里得用真实时间，list() 是按「现在」算的。
  const now = Date.now();
  F.rememberAddress(b, '阿甲', '192.168.1.7', 47820, now);
  ok(F.list(b)[0].fresh === true, '刚听到的门牌算「新鲜」，能直接敲');
  F.rememberAddress(b, '阿甲', '192.168.1.8', 47820, now - 50000);
  ok(F.list(b)[0].fresh === false, '超过 45 秒没再听到，门牌就作废了');
}

// 16. 门牌存盘以后还在
{
  clean();
  const b = F.blankBook();
  const key = require('../identity').generate().pub;
  F.mergeRoomFriends(b, [{ name: '阿甲', key }], 'http://x', 1000);
  F.rememberAddress(b, '阿甲', '192.168.1.7', 47820, 2000);
  F.saveBook(TMP, b);
  const back = F.loadBook(TMP);
  ok(back.friends['阿甲'].addr === '192.168.1.7', '门牌存盘后还在');
  ok(back.friends['阿甲'].port === 47820, '端口存盘后还在');
  ok(back.friends['阿甲'].key === key, '公钥存盘后还在');
  clean();
}

// 17. 坏门牌读出来不会崩
{
  clean();
  fs.writeFileSync(TMP, JSON.stringify({
    friends: {
      '坏门牌的人': { rooms: [], addr: 'x'.repeat(500), port: -3, addrAt: 'abc', key: 'nope' },
      '好门牌的人': { rooms: [], addr: '10.1.2.3', port: 47820, addrAt: 100 },
    },
  }));
  const b = F.loadBook(TMP);
  ok(b.friends['坏门牌的人'].addr.length <= 64, '超长地址会被截断');
  ok(b.friends['坏门牌的人'].port === 0, '负数端口变成 0');
  ok(b.friends['坏门牌的人'].addrAt === 0, '乱写的时间变成 0');
  ok(b.friends['坏门牌的人'].key === '', '不像公钥的字段丢掉');
  ok(b.friends['好门牌的人'].addr === '10.1.2.3' && b.friends['好门牌的人'].port === 47820, '好的门牌照常读出来');
  clean();
}

// 18. 聊天室里看见的 IP：跨网段时靠它主动去问
{
  clean();
  const b = F.blankBook();
  F.mergeRoomFriends(b, [{ name: '跨网段的人', key: require('../identity').generate().pub, ip: '172.16.40.128' }], 'http://x', 1);
  ok(b.friends['跨网段的人'].ip === '172.16.40.128', '聊天室给的 IP 记下来了');

  // 不在线的没给 IP（服务器那边只给在线的人），不能因此把记下的抹掉
  F.mergeRoomFriends(b, [{ name: '跨网段的人', key: b.friends['跨网段的人'].key, ip: '' }], 'http://x', 2);
  ok(b.friends['跨网段的人'].ip === '172.16.40.128', '下次没带 IP 时，原来记的不丢');

  // 换了个地址（换工位 / 换网卡）→ 跟着更新
  F.mergeRoomFriends(b, [{ name: '跨网段的人', ip: '10.8.0.5' }], 'http://x', 3);
  ok(b.friends['跨网段的人'].ip === '10.8.0.5', '换了地址会跟着更新');

  // 乱写的不收
  F.mergeRoomFriends(b, [{ name: '乱写的', ip: 'http://evil/x?a=1' }], 'http://x', 4);
  ok(b.friends['乱写的'].ip === '', '带路径的假地址不收');

  // 存盘读盘还在
  ok(F.saveBook(TMP, b), '存盘成功');
  const b2 = F.loadBook(TMP);
  ok(b2.friends['跨网段的人'].ip === '10.8.0.5', '存盘以后 IP 还在');

  // 界面列表里也带出来
  const row = F.list(b2).find((x) => x.name === '跨网段的人');
  ok(row && row.ip === '10.8.0.5', '给界面的名单里带着 IP');
  clean();
}

/* 10. 拉黑名单：删掉的人不能被「换房间自动补加」又加回来。
   这是 1.9.16 加的：换聊天室时会把本机好友本里的人自动补加进新房间，
   可要是你刚删了某人，自动补加又把他加回来，那就成了删不掉。 */
{
  clean();
  const b = F.blankBook();
  ok(Array.isArray(b.blocked) && b.blocked.length === 0, '新好友本的拉黑名单是空的');

  F.mergeRoomFriends(b, [{ name: '老王' }, { name: '老李' }], 'http://a', 100);
  ok(!F.isBlocked(b, '老王'), '没删过的人不算拉黑');

  ok(F.forget(b, '老王') === true, '删掉老王');
  ok(!b.friends['老王'], '好友本里已经没有老王了');
  ok(F.isBlocked(b, '老王') === true, '删掉的人记进了拉黑名单');
  ok(F.isBlocked(b, '老李') === false, '没删的人不在拉黑名单里');

  // 服务器那边还挂着老王（删的只是本机这份），下一轮轮询不能再把他加回来
  F.mergeRoomFriends(b, [{ name: '老王' }], 'http://b', 200);
  ok(!b.friends['老王'], '服务器名单里有他，也不会把删掉的人加回来');

  // 换个房间也一样
  F.mergeRoomFriends(b, [{ name: '老王' }], 'http://c', 300);
  ok(!b.friends['老王'], '换一间房还是加不回来');

  // 后悔了，手动重新加 —— 得能放出来
  ok(F.unblock(b, '老王') === true, '手动加好友能把拉黑解除');
  ok(F.isBlocked(b, '老王') === false, '解除以后不再是拉黑');
  F.mergeRoomFriends(b, [{ name: '老王' }], 'http://d', 400);
  ok(!!b.friends['老王'], '解除以后能正常加回来');
  ok(F.unblock(b, '从没删过的人') === false, '没拉黑的人解除时返回 false，不报错');

  // 存盘 / 读盘
  F.forget(b, '老李');
  ok(F.saveBook(TMP, b) === true, '带拉黑名单也能存盘');
  const back = F.loadBook(TMP);
  ok(F.isBlocked(back, '老李') === true, '读回来拉黑名单还在');
  ok(F.isBlocked(back, '老王') === false, '读回来解除过的不在拉黑名单里');

  // 老版本的文件没有 blocked 字段，得能正常读，不能崩
  fs.writeFileSync(TMP, JSON.stringify({ allowVisit: true, friends: { 甲: { name: '甲' } } }));
  const old = F.loadBook(TMP);
  ok(Array.isArray(old.blocked) && old.blocked.length === 0, '老文件没有拉黑名单也能读');
  ok(!!old.friends['甲'], '老文件里的好友还在');

  // 拉黑名单里的脏数据要被收拾掉
  fs.writeFileSync(TMP, JSON.stringify({
    friends: {},
    blocked: ['正常人', '', '   ', null, 123, '__proto__', '正常人'],
  }));
  const dirty = F.loadBook(TMP);
  ok(dirty.blocked.length === 1 && dirty.blocked[0] === '正常人', '拉黑名单里的空值、重复、危险键都被清掉');

  clean();
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
