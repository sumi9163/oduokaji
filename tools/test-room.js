/* 聊天室自测：不开界面，直接跑服务端 + 客户端，验证收发、账号、长轮询。
   跑法：node tools/test-room.js */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { RoomServer, RoomClient, discoverRooms, loadAvatars, rememberAvatar, forgetAvatar, MAX_AVATAR_HISTORY, lanInterfaces,
  parseRemembered, subnetOf, extraSubnets, scanExtraNets,
  bigNetsOf, cleanBigNets, netsByDistance, queryOrder, MAX_QUERY_NETS, queryBigNets, QUERY_PORT,
  cmpVer } = require('../chatroom');

const PORT = 47899;
const FILE = path.join(os.tmpdir(), 'pak-room-test-' + process.pid + '.json');

let pass = 0, fail = 0;
function ok(cond, label) {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const srv = new RoomServer({ name: '测试房间', port: PORT, file: FILE });
  await srv.start();
  console.log('服务端起来了，端口 ' + PORT);

  const base = `http://127.0.0.1:${PORT}`;

  // 1. hello
  const c0 = new RoomClient(base);
  const h = await c0.hello();
  ok(h.tag === 'pak-buddy-room', 'hello 返回正确的标记');
  ok(h.name === '测试房间', 'hello 返回房间名');

  // 2. 注册
  const a = new RoomClient(base);
  await a.register('小明', 'abcd1234');
  ok(!!a.token, '注册后拿到 token');
  ok(a.user === '小明', '注册后用户名正确');

  // 3. 重名注册要被拒
  const dup = new RoomClient(base);
  let dupErr = '';
  try { await dup.register('小明', 'xxxx'); } catch (e) { dupErr = e.message; }
  ok(dupErr.includes('已经有人用了'), '重名注册被拒绝');

  // 4. 密码错要被拒
  const bad = new RoomClient(base);
  let badErr = '';
  try { await bad.login('小明', 'wrongpass'); } catch (e) { badErr = e.message; }
  ok(badErr.includes('密码不对'), '密码错误被拒绝');

  // 5. 正确登录
  const b = new RoomClient(base);
  const bl = await b.login('小明', 'abcd1234');
  ok(!!b.token, '正确密码能登录');
  ok(Array.isArray(bl.messages), '登录时带回聊天记录');

  // 6. 发消息 + 长轮询收到
  const pollP = b.poll();          // 先挂上等
  await sleep(150);
  await a.send('你好呀');
  const got = await pollP;
  const texts = (got.messages || []).map((m) => m.text);
  ok(texts.includes('你好呀'), '长轮询能收到别人发的消息');

  // 7. 自己发的消息也会推给自己
  await a.poll();                  // 先把积压的收掉，让 a 的 cursor 追上进度
  const pollP2 = a.poll();
  await sleep(150);
  await a.send('我自己的话');
  const got2 = await pollP2;
  ok((got2.messages || []).some((m) => m.text === '我自己的话'), '自己发的消息也能收到');

  // 8. 在线名单（现在返回的是 [{name, avatar}]）
  const names = (got2.users || []).map((u) => (typeof u === 'string' ? u : u.name));
  ok(names.includes('小明'), '在线名单里有小明');

  // 9. 系统提示（谁进来了）
  const hist = await a.history();
  ok(hist.messages.some((m) => m.kind === 'system'), '有「谁进来了」的系统提示');

  // 10. 房主免密进来
  const host = new RoomClient(base);
  await host.hostAuth('房主');
  ok(!!host.token, '房主能免密进自己的房间');
  ok(host.user === '房主', '房主名字正确');

  // 11. 坏 token 要被拒
  const fake = new RoomClient(base);
  fake.token = 'not-a-real-token';
  let fakeErr = '';
  try { await fake.send('偷偷发'); } catch (e) { fakeErr = e.message; }
  ok(fakeErr.includes('掉线'), '假 token 发消息被拒绝');

  // 12. 退出后 token 失效
  await b.leave();
  let afterErr = '';
  try { await b.send('退出后还想发'); } catch (e) { afterErr = e.message; }
  ok(afterErr.includes('掉线'), '退出后 token 失效');

  // 13. 头像：注册时选的，消息和在线名单里都要带上
  const av1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const c = new RoomClient(base);
  await c.register('带头像的', 'pass1234', 'preset:wave');
  const cu = await c.history();
  const me = (cu.users || []).find((u) => u.name === '带头像的');
  ok(me && me.avatar === 'preset:wave', '在线名单里带上了现成头像');

  const p3 = c.poll();
  await sleep(150);
  await c.send('看我的头像');
  const g3 = await p3;
  const mineMsg = (g3.messages || []).find((m) => m.text === '看我的头像');
  ok(mineMsg && mineMsg.avatar === 'preset:wave', '消息里带上了发信人的头像');

  // 14. 自己传的图（data: 开头）也要能存下来
  const d2 = new RoomClient(base);
  await d2.register('传图的', 'pass1234', av1x1);
  const d2u = (await d2.history()).users.find((u) => u.name === '传图的');
  ok(d2u && d2u.avatar === av1x1, '自己传的头像能存下来');

  // 15. 乱七八糟的头像要被丢掉，不能塞奇怪的东西进来
  const d3 = new RoomClient(base);
  await d3.register('乱传的', 'pass1234', 'javascript:alert(1)');
  const d3u = (await d3.history()).users.find((u) => u.name === '乱传的');
  ok(d3u && d3u.avatar === '', '非法头像被丢掉');

  // 16. 老账号没头像，登录时挑一个能补上
  const d4 = new RoomClient(base);
  await d4.login('乱传的', 'pass1234', 'preset:tilt');
  const d4u = (await d4.history()).users.find((u) => u.name === '乱传的');
  ok(d4u && d4u.avatar === 'preset:tilt', '老账号登录时能补上头像');

  // 17. 换头像：登录时又挑了一个，要真的换成新的
  const d5 = new RoomClient(base);
  await d5.login('带头像的', 'pass1234', 'preset:hip');
  const d5u = (await d5.history()).users.find((u) => u.name === '带头像的');
  ok(d5u && d5u.avatar === 'preset:hip', '登录时挑新头像能换掉旧的');

  // 18. 登录时没挑头像（空着），原来那个不能被清掉
  const d6 = new RoomClient(base);
  await d6.login('带头像的', 'pass1234', '');
  const d6u = (await d6.history()).users.find((u) => u.name === '带头像的');
  ok(d6u && d6u.avatar === 'preset:hip', '没挑头像时保留原来的，不会被清空');

  /* 19~23. 「用过的头像」：存在本机，下次进房间直接点 */
  const AV_FILE = path.join(os.tmpdir(), 'pak-av-' + process.pid + '.json');
  try { fs.unlinkSync(AV_FILE); } catch {}
  const mk = (n) => 'data:image/png;base64,AAAA' + n;

  ok(loadAvatars(AV_FILE).length === 0, '一开始没有用过的头像');

  rememberAvatar(AV_FILE, mk(1));
  rememberAvatar(AV_FILE, mk(2));
  let list = loadAvatars(AV_FILE);
  ok(list[0] === mk(2) && list[1] === mk(1), '新传的头像排在最前面');

  // 再传一次老图，要挪到最前面，而且不能出现两个
  rememberAvatar(AV_FILE, mk(1));
  list = loadAvatars(AV_FILE);
  ok(list[0] === mk(1) && list.filter((x) => x === mk(1)).length === 1, '重复传同一张不会出现两个，且排到最前');

  // 只记自己传的图，现成的角色图不记
  rememberAvatar(AV_FILE, 'preset:idle');
  ok(loadAvatars(AV_FILE).length === 2, '现成的角色头像不会被记进列表');

  // 最多存 8 个，多的挤掉最老的
  for (let i = 0; i < 12; i++) rememberAvatar(AV_FILE, mk('x' + i));
  list = loadAvatars(AV_FILE);
  ok(list.length === MAX_AVATAR_HISTORY, '最多只留 ' + MAX_AVATAR_HISTORY + ' 个');
  ok(list[0] === mk('x11'), '最新的排在最前面');

  // 删掉一个
  const before = loadAvatars(AV_FILE).length;
  const after = forgetAvatar(AV_FILE, mk('x11'));
  ok(after.length === before - 1 && !after.includes(mk('x11')), '能删掉列表里的某个头像');

  // 存过的能读回来（换个进程也还在）
  ok(loadAvatars(AV_FILE)[0] === mk('x10'), '存到文件里了，重新读还在');
  try { fs.unlinkSync(AV_FILE); } catch {}

  /* 24~27. 清空聊天记录：房主能清，成员不能 */
  const hc = new RoomClient(base);
  await hc.hostAuth('房主甲');          // 走 /host 进来的是房主
  const mc = new RoomClient(base);
  await mc.register('成员乙', 'pass1234');
  await hc.send('清空前的消息');

  const beforeClear = (await hc.history()).messages.length;
  ok(beforeClear > 0, '清空前确实有聊天记录');

  // 成员想清，要被拒
  let memberErr = '';
  try { await mc.clear(); } catch (e) { memberErr = e.message; }
  ok(memberErr.includes('只有房主'), '成员不能清空聊天记录');

  // 房主清，成功
  const cr = await hc.clear();
  ok(cr.ok === true, '房主能清空聊天记录');
  const afterClear = (await hc.history()).messages.length;
  ok(afterClear === 0, '清空后记录没了');

  // 清空之后还能继续聊（编号不能重置，不然老连接会收不到）
  const p9 = mc.poll();
  await sleep(150);
  await hc.send('清空后的新消息');
  const g9 = await p9;
  ok((g9.messages || []).some((m) => m.text === '清空后的新消息'), '清空后还能正常收发消息');

  // 28. 消息落盘，重开服务端还在
  // 注意：前面清过一次记录，「你好呀」已经没了，这里验证清空后新发的消息还在
  srv.stop();
  const srv2 = new RoomServer({ name: '测试房间', port: PORT, file: FILE });
  const persisted = srv2.data.messages.some((m) => m.text === '清空后的新消息');
  ok(persisted, '聊天记录存到了文件里');
  srv2.stop();

  // 29. 完整存档：清空聊天记录之后，老消息在存档里还找得到
  const srv3 = new RoomServer({ name: '测试房间', port: PORT, file: FILE });
  ok(Array.isArray(srv3.data.archive) && srv3.data.archive.length > 0, '完整存档里有记录');
  ok(srv3.data.archive.some((m) => m.text === '你好呀'), '被「清空」掉的老消息，存档里还在');
  ok(srv3.data.archive.length > srv3.data.messages.length, '存档比界面上的记录更全');

  // 30. 只有房主能导出
  await sleep(400);          // 等上一个服务端把端口彻底放开
  await srv3.start();
  const hostC = new RoomClient(`http://127.0.0.1:${PORT}`);
  await hostC.hostAuth('房主', '');
  const memberC = new RoomClient(`http://127.0.0.1:${PORT}`);
  await memberC.register('导出测试员', 'pass1234', '');
  const hostArc = await hostC.archive();
  ok(Array.isArray(hostArc.messages) && hostArc.messages.length > 0, '房主能导出完整存档');
  ok(hostArc.messages.some((m) => m.text === '你好呀'), '导出的是完整记录（含清空前的老消息）');
  let arcErr = '';
  try { await memberC.archive(); } catch (e) { arcErr = String(e && e.message || e); }
  ok(/房主/.test(arcErr), '成员导不了（只有房主能导）');
  srv3.stop();

  /* 34~42. 好友 / 私聊 / 图片 */
  await sleep(400);
  const IMG_DIR = path.join(os.tmpdir(), 'pak-room-img-' + process.pid);
  try { fs.rmSync(IMG_DIR, { recursive: true, force: true }); } catch {}
  const srv5 = new RoomServer({ name: '好友测试房', port: PORT, file: FILE, imgDir: IMG_DIR });
  await srv5.start();
  const base5 = `http://127.0.0.1:${PORT}`;

  const fa = new RoomClient(base5);
  const fb = new RoomClient(base5);
  const fc = new RoomClient(base5);
  // 每台电脑一把钥匙：注册时报上去，加好友时对方就能拿到，以后直接敲门时验签用
  const idA = require('../identity').generate();
  const idB = require('../identity').generate();
  const idC = require('../identity').generate();
  await fa.register('好友甲', 'pass1234', '', idA.pub);
  await fb.register('好友乙', 'pass1234', '', idB.pub);
  await fc.register('路人丙', 'pass1234', '', idC.pub);

  // 34. 对方在线：一加就成，两边名单里都有
  const addRes = await fa.addFriend('好友乙');
  ok(addRes.ok && addRes.online === true, '对方在线时加好友直接成功');
  const fsA = await fa.friends();
  const fsB = await fb.friends();
  ok(fsA.friends.some((f) => f.name === '好友乙'), '自己这边好友名单里有对方');
  ok(fsB.friends.some((f) => f.name === '好友甲'), '对方那边也自动加上了');
  // 34b. 好友名单里带着对方的公钥 —— 直接敲门时靠它验签
  const fAtoB = fsA.friends.find((f) => f.name === '好友乙');
  ok(!!fAtoB && fAtoB.key === idB.pub, '加好友时拿到了对方的公钥');
  const fBtoA = fsB.friends.find((f) => f.name === '好友甲');
  ok(!!fBtoA && fBtoA.key === idA.pub, '对方那边也拿到了我的公钥');
  // 没注册过公钥的老账号 / 乱填的，给空字符串而不是乱码
  const junk = new RoomClient(base5);
  await junk.register('乱填公钥的人', 'pass1234', '', 'abc');
  const fsJ = await junk.friends();
  ok(Array.isArray(fsJ.friends), '乱填公钥不会让接口报错');
  await junk.leave();

  /* 34c. 查公钥：换房间自动补加好友之前，客户端先拿它核对
     「这间房里的这个名字，公钥对不对得上」—— 防同名冒充。 */
  const pubB = await fa.pubOf('好友乙');
  ok(pubB && pubB.pub === idB.pub, '查公钥：拿回来的是这个人的公钥');
  const pubNone = await fa.pubOf('根本没这个人');
  ok(pubNone && pubNone.pub === '', '查不存在的人：给空字符串，不报错');
  let pubErr = '';
  const noTok = new RoomClient(base5);
  try { await noTok.pubOf('好友乙'); } catch (e) { pubErr = e.message; }
  ok(pubErr.includes('掉线') || pubErr.includes('登录'), '没登录查公钥会被拒');

  // 35. 私聊只给收发双方，旁人看不到，也不进房间记录
  await fa.poll(); await fb.poll(); await fc.poll();   // 先追上进度
  const pB = fb.poll();
  const pC = fc.poll();
  await sleep(150);
  await fa.send('悄悄话', { to: '好友乙' });
  const dmB = await pB;
  const dmC = await pC;
  ok((dmB.dms || []).some((m) => m.text === '悄悄话'), '收信人收到了私聊');
  ok(!(dmC.dms || []).some((m) => m.text === '悄悄话'), '第三者收不到别人的私聊');
  ok(!(dmC.messages || []).some((m) => m.text === '悄悄话'), '私聊不会混进房间消息');

  // 36. 不是好友不能私聊
  let dmErr = '';
  try { await fc.send('我也想说', { to: '好友乙' }); } catch (e) { dmErr = e.message; }
  ok(dmErr.includes('还不是好友'), '不是好友不能私聊');

  // 37. 自己不能给自己发私聊
  let selfErr = '';
  try { await fa.send('自言自语', { to: '好友甲' }); } catch (e) { selfErr = e.message; }
  ok(selfErr.includes('不能给自己'), '不能给自己发私聊');

  // 38. 对方不在线：先留一条申请，等他上来再同意
  const off = new RoomClient(base5);
  await off.register('离线的人', 'pass1234');
  await off.leave();                                   // 下线
  await sleep(120);
  const offAdd = await fa.addFriend('离线的人');
  ok(offAdd.ok && offAdd.online === false, '对方不在线时留一条申请');
  const offBack = new RoomClient(base5);
  await offBack.login('离线的人', 'pass1234');
  const offFs = await offBack.friends();
  ok(offFs.requests.some((r) => r.name === '好友甲'), '对方上线后能看到申请');
  const acc = await offBack.acceptFriend('好友甲');
  ok(acc.ok && acc.friends.some((f) => f.name === '好友甲'), '同意申请后成为好友');
  ok((await offBack.friends()).requests.length === 0, '同意后申请就不在了');

  // 39. 删好友之后就不能私聊了
  await fa.removeFriend('好友乙');
  let afterDel = '';
  try { await fa.send('删了还发', { to: '好友乙' }); } catch (e) { afterDel = e.message; }
  ok(afterDel.includes('还不是好友'), '删掉好友后不能再私聊');

  /* 39b. 好友是双向的，被删的那一方不能自己凑回来。
     场景：乙删了甲，可甲那边好友本里还有乙，甲的「换房间自动补加」
     一看到乙在线就会把两人又加成好友 —— 乙就白删了。
     所以服务器要记住「乙亲手删过甲」，甲再想加就被挡下。
     注意方向：乙删甲，挡的是「甲加乙」，不是「乙加甲」。 */
  let reAddErr = '';
  try { await fb.addFriend('好友甲'); } catch (e) { reAddErr = e.message; }
  ok(reAddErr.includes('删掉'), '被删的一方再想加回来会被挡下（不然删了等于没删）');
  ok(!(await fb.friends()).friends.some((f) => f.name === '好友甲'), '挡下之后确实没加成');
  // 删人的那一方主动加回来，就是后悔了，标记要清掉
  const reAdd = await fa.addFriend('好友乙');
  ok(reAdd.ok && reAdd.friends.some((f) => f.name === '好友乙'), '删人的一方主动加回来能加成');
  const backOk = await fb.addFriend('好友甲');
  ok(backOk.ok, '加回来以后，对方那边也不受限制了');
  await fa.removeFriend('好友乙');   // 收拾一下，后面的用例当没这层关系

  // 40. 发图片：消息里只有文件名，图片能按地址取回来
  await fa.poll();                                     // 追上进度
  const pPic = fa.poll();
  await sleep(120);
  await fa.send('', { img: av1x1 });
  const picGot = await pPic;
  const picMsg = (picGot.messages || []).find((m) => m.img);
  ok(!!picMsg, '图片消息发出来了');
  ok(picMsg && !picMsg.text, '只有图片、没文字也可以');
  const imgRes = await fetch(`${base5}/img/${picMsg.img}`);
  const imgBuf = Buffer.from(await imgRes.arrayBuffer());
  ok(imgRes.status === 200 && imgBuf.length > 0, '能按文件名把图片取回来');
  ok((imgRes.headers.get('content-type') || '').startsWith('image/png'), '图片类型是对的');

  // 41. 乱七八糟的「图片」要拒掉
  let badImg = '';
  try { await fa.send('', { img: 'data:text/plain;base64,aGVsbG8=' }); } catch (e) { badImg = e.message; }
  ok(/不是图片|太大/.test(badImg), '不是图片的东西发不出去');
  const trav = await fetch(`${base5}/img/${encodeURIComponent('../pet-room.json')}`);
  ok(trav.status === 404, '想用 ../ 去读别的文件，被挡住');
  const trav2 = await fetch(`${base5}/img/..%2F..%2Fpackage.json`);
  ok(trav2.status === 404, '编码过的路径穿越也被挡住');

  // 42. 私聊也能发图片
  await offBack.poll();
  const pDmPic = offBack.poll();
  await sleep(120);
  await fa.send('', { to: '离线的人', img: av1x1 });
  const dmPic = await pDmPic;
  ok((dmPic.dms || []).some((m) => m.img), '私聊里也能发图片');

  // 43. 房主是免密进来的，没注册过账号，也得能加好友、能私聊
  const hostF = new RoomClient(base5);
  await hostF.hostAuth('房主丁');
  const addHost = await fa.addFriend('房主丁');
  ok(addHost.ok && addHost.online === true, '能加房主为好友（房主没注册账号也算）');
  await hostF.poll();          // 先把「成了好友」那条系统提示收掉，再等私聊
  const pHost = hostF.poll();
  await sleep(150);
  await fa.send('房主你好', { to: '房主丁' });
  const hostDm = await pHost;
  ok((hostDm.dms || []).some((m) => m.text === '房主你好'), '房主能收到私聊');

  // 44. 历史记录里，私聊只给当事人
  const histC = await fc.history();
  ok(!(histC.dms || []).some((m) => m.text === '悄悄话'), '旁人的历史记录里没有别人的私聊');
  const histA = await fa.history();
  ok((histA.dms || []).some((m) => m.text === '悄悄话'), '自己的历史记录里有自己的私聊');

  /* 45~53. 宠物串门
     传的是「宠物名片」，不是整份存档；只有好友之间能串，只有收件人看得见。 */
  await fa.addFriend('好友乙');          // 前面第 39 项把好友删了，这里加回来

  // 把客户端的进度直接对齐到「现在」。
  // 上面那些系统提示（谁进来了、和谁成了好友）会占着消息编号，
  // 不先对齐的话，下面挂着的轮询会被这些旧消息提前叫醒，测出来的东西就对不上。
  const catchUp = (c) => { c.cursor = srv5.data.nextId; c.visitCursor = srv5.visitSeq; };
  [fa, fb, fc, hostF].forEach(catchUp);

  // 45. 不是好友不能串门
  let visitErr = '';
  try {
    await fc.visit('好友乙', 'send', { species: 'cat', variant: 'orange', name: '丙的猫' });
  } catch (e) { visitErr = e.message; }
  ok(visitErr.includes('还不是好友'), '不是好友不能往别人家送宠物');

  // 46. 自己家不用串
  let selfVisit = '';
  try {
    await fa.visit('好友甲', 'send', { species: 'cat', variant: 'orange', name: '我的猫' });
  } catch (e) { selfVisit = e.message; }
  ok(selfVisit.includes('自己家'), '不能把宠物送到自己家');

  // 47. 认不出来的宠物不收
  let badPet = '';
  try {
    await fa.visit('好友乙', 'send', { species: '独角兽', name: '不存在' });
  } catch (e) { badPet = e.message; }
  ok(badPet.includes('没认出来'), '认不出是什么动物的宠物发不出去');
  let noPet = '';
  try { await fa.visit('好友乙', 'send'); } catch (e) { noPet = e.message; }
  ok(noPet.includes('没认出来'), '送宠物却不带名片，也发不出去');

  // 48. 好友之间送宠物：只有收件人收到，房主和旁人都看不到
  const vpB = fb.poll();
  const vpC = fc.poll();
  const vpH = hostF.poll();
  await sleep(150);
  const sent = await fa.visit('好友乙', 'send', {
    species: 'cat', variant: '不存在的花色', name: 'a\nb',
    level: 999, stage: 99, mood: 'x'.repeat(30),
  });
  ok(sent.ok === true, '好友在线时能把宠物送过去');
  // 收件人之外的人没有新消息，得有人说话才会被叫醒
  await fa.send('串门之后说句话');
  const vB = await vpB;
  const vC = await vpC;
  const vH = await vpH;
  ok((vB.visits || []).length === 1, '收件人收到了来串门的宠物');
  const gotPet = (vB.visits || [])[0] && vB.visits[0].pet;
  ok(gotPet && gotPet.species === 'cat', '收到的宠物名片里有物种');
  ok(gotPet && gotPet.variant === 'orange', '不认识的花色换成这只动物的默认花色');
  ok(gotPet && gotPet.name === 'a b', '名字里的换行变成空格');
  ok(gotPet && gotPet.level === 99 && gotPet.stage === 4, '等级和阶段超出范围会被夹到上限');
  ok(gotPet && gotPet.mood.length === 12, '心情文字太长会被截断');
  ok((vB.visits || [])[0].from === '好友甲', '名片上写着是谁家的宠物');
  ok((vC.visits || []).length === 0, '旁人收不到别人的串门');
  ok((vH.visits || []).length === 0, '房主也看不到别人之间的串门');
  ok((vC.messages || []).some((m) => m.text === '串门之后说句话'), '说话能正常叫醒旁人（上面那几项不是假阴性）');

  // 49. 同一个串门消息不会重复送：进度往前走以后就不再收到
  catchUp(fb);                     // 把上一步没取走的旧消息先跳过，免得轮询立刻返回
  const vpB2 = fb.poll();
  await sleep(100);
  await fa.send('再说一句');
  const vB2 = await vpB2;
  ok((vB2.visits || []).length === 0, '已经收到的串门不会重复弹出来');

  // 50. 「把对方家的宠物叫过来」这个动作已经取消了。
  //     那等于让别人隔着一台电脑指挥我家的宠物，我根本没点过。
  let callErr = '';
  try {
    await fa.visit('好友乙', 'call');
  } catch (e) { callErr = e.message; }
  ok(callErr.includes('取消了') || callErr.includes('只能自己过去'),
    '叫对方送过来的老动作被拒了（宠物只能自己过去）');

  // 50b. 自己溜过去（wander）是允许的，带宠物名片
  const vpB3 = fb.poll();
  await sleep(120);
  const wandered = await fa.visit('好友乙', 'wander', { species: 'cat', variant: 'orange', name: '小橘' });
  ok(wandered.ok === true, '宠物可以自己溜到好友家');
  await fa.send('溜过去了');
  const vB3 = await vpB3;
  const wanderVisit = (vB3.visits || [])[0];
  ok(!!wanderVisit && wanderVisit.kind === 'wander', '收到的是一条「它自己溜过来的」');
  ok(!!wanderVisit && !!wanderVisit.pet, 'wander 带宠物名片（得知道是谁家的哪只）');

  // 50c. 叫回来（recall）不需要宠物名片
  // 上一步发的那句话可能还没被取走，轮询会立刻返回一句旧消息。
  // 先把进度对齐，再看这一轮到底收到了什么。
  catchUp(fb);
  const vpB4 = fb.poll();
  await sleep(120);
  const recalled = await fa.visit('好友乙', 'recall');
  ok(recalled.ok === true, '可以叫回来');
  await fa.send('叫回来了');
  const vB4 = await vpB4;
  const recallVisit = (vB4.visits || [])[0];
  ok(!!recallVisit && recallVisit.kind === 'recall', '收到的是一条「把他家的收回去」');
  ok(!!recallVisit && recallVisit.pet === null, 'recall 里没有宠物名片');

  // 50d. poke：在好友家那只身上做了什么，捎句话回去。
  //      带的不是宠物名片，是 { act, name }。
  catchUp(fb);
  const vpB5 = fb.poll();
  await sleep(120);
  const poked = await fa.visit('好友乙', 'poke', { act: 'feed', name: '小橘' });
  ok(poked.ok === true, '「喂了一口」这句话能捎过去');
  await fa.send('喂了');
  const vB5 = await vpB5;
  const pokeVisit = (vB5.visits || [])[0];
  ok(!!pokeVisit && pokeVisit.kind === 'poke', '收到的是一条「在我家那只身上做了什么」');
  ok(!!pokeVisit && !!pokeVisit.pet && pokeVisit.pet.act === 'feed', '带着做了什么');
  ok(!!pokeVisit && pokeVisit.pet.name === '小橘', '带着动的是哪只');
  ok(!!pokeVisit && pokeVisit.pet.species === undefined, 'poke 不会混成宠物名片');

  // 乱写的动作到不了对方那里
  catchUp(fb);
  let badPoke = '';
  try {
    await fa.visit('好友乙', 'poke', { act: '点火', name: '小橘' });
  } catch (e) { badPoke = e.message; }
  ok(badPoke.includes('没说是做了什么'), '乱写的动作被挡在服务器这一层');

  // 51. 好友不在线就串不了
  const gone = new RoomClient(base5);
  await gone.register('出门的人', 'pass1234');
  await fa.addFriend('出门的人');
  await gone.leave();
  await sleep(150);
  let offVisit = '';
  try {
    await fa.visit('出门的人', 'send', { species: 'dog', variant: 'shiba', name: '旺财' });
  } catch (e) { offVisit = e.message; }
  ok(offVisit.includes('不在线'), '好友不在线时送不过去');

  // 52. 串门消息只放在内存里，不写进房间存档
  const disk = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  ok(disk && !('visits' in disk), '串门记录不落盘，房间关了就不在了');

  // 53. 过期的串门不再派发（10 分钟没来领，就当宠物自己回家了）
  srv5.addVisit('好友甲', '好友乙', 'send', { species: 'cat', variant: 'orange', name: '过期的猫' });
  const stale = srv5.visits[srv5.visits.length - 1];
  stale.at = Date.now() - 11 * 60000;
  const payload = srv5.pollPayload('好友乙', 0, 0);
  ok(!(payload.visits || []).some((v) => v.pet && v.pet.name === '过期的猫'), '超过 10 分钟的串门不再派发');

  srv5.stop();
  ok(srv5.visits.length === 0, '房间散了，还在路上的宠物也都回去了');
  try { fs.rmSync(IMG_DIR, { recursive: true, force: true }); } catch {}

  // 31. 网段计算：广播地址和要敲门的地址都得对
  const { broadcastOf, hostsInSubnet, lanInterfaces } = require('../chatroom');
  ok(broadcastOf('172.16.51.94', '255.255.255.0') === '172.16.51.255', '/24 的广播地址算对了');
  ok(broadcastOf('10.1.2.3', '255.255.0.0') === '10.1.255.255', '/16 的广播地址算对了');
  const h24 = hostsInSubnet('192.168.1.10', '255.255.255.0');
  ok(h24.length === 254, '/24 列出 254 个地址');
  ok(h24[0] === '192.168.1.1' && h24[h24.length - 1] === '192.168.1.254', '/24 从 .1 到 .254');
  const h16 = hostsInSubnet('172.16.51.94', '255.255.0.0');
  // 大网段只扫自己所在的 x.y.z.0/24，并且跳过自己（172.16.51.94）→ 253 个
  ok(h16.length === 253 && h16[0] === '172.16.51.1' && !h16.includes('172.16.51.94'),
    '/16 只扫自己这一小段，不扫整个大网');
  ok(lanInterfaces().every((x) => x.broadcast && !x.address.startsWith('169.254.')), '网卡列表里没有没连上的网卡');

  // 32. 主动敲门：不靠广播也能搜到房间
  // 换个端口，避开默认的 47800，确认「按地址问」这条路是通的
  await sleep(400);
  const srv4 = new RoomServer({ name: '敲门测试房', port: PORT, file: FILE });
  await srv4.start();
  const hello4 = await fetch(`http://127.0.0.1:${PORT}/hello`).then((r) => r.json());
  ok(hello4.tag === 'pak-buddy-room' && hello4.name === '敲门测试房', '主动问一个地址能问出房间名');
  srv4.stop();

  // 33. 敲门不能一次性把整个网段全捅出去
  // 254 个地址同一瞬间开连接，防火墙/安全软件会当成扫端口，直接把程序拉黑。
  // 这里数一下同时在跑的连接，超过 64 就说明「分批」其实没生效。
  let live = 0, peak = 0;
  const realFetch = global.fetch;
  global.fetch = (u, o) => {
    live++; if (live > peak) peak = live;
    return realFetch(u, o).finally(() => { live--; });
  };
  try {
    await discoverRooms(600, { port: PORT });
  } finally {
    global.fetch = realFetch;
  }
  ok(peak > 0 && peak <= 64, `敲门时同时最多 ${peak} 个连接（不超过 64）`);

  /* ---------- 跨网段搜索 ----------
     广播出不了路由器，扫网段又只扫自己这一段。隔壁网段的房间
     （公司里很常见：你在 51 段、同事在 40 段）两条路都够不着。
     这里验证「记住地址」和「顺带扫隔壁段」这两条补救。 */

  // 34. 连过的地址各种写法都认得出来
  ok(JSON.stringify(parseRemembered(['172.16.40.128:47800']))
    === JSON.stringify([{ host: '172.16.40.128', port: 47800 }]), '连过的地址：带端口');
  ok(JSON.stringify(parseRemembered(['http://172.16.40.128:47800/']))
    === JSON.stringify([{ host: '172.16.40.128', port: 47800 }]), '连过的地址：带 http 和尾斜杠');
  ok(parseRemembered(['172.16.40.128'])[0].port === 47800, '连过的地址：没写端口就用默认的');
  ok(parseRemembered(['', 'not a url', null]).length === 0, '连过的地址：乱写的丢掉');

  // 35. IP 能截成 /24 网段
  ok(subnetOf('172.16.40.128') === '172.16.40.', '/24 网段截得对');
  ok(subnetOf('::ffff:172.16.40.5') === '172.16.40.', 'IPv6 写法的 IPv4 也能认');
  ok(subnetOf('127.0.0.1') === '', '本机回环不算网段');
  ok(subnetOf('abc') === '', '乱写的不算网段');

  // 36. 该扫哪些隔壁段：三种来源都能凑出来
  ok(JSON.stringify(extraSubnets({ own: ['172.16.51.94'], knownHosts: ['172.16.40.128'] })) === '["172.16.40."]',
    '连过的地址能推出隔壁段');
  ok(JSON.stringify(extraSubnets({ own: ['172.16.51.94'], peers: ['172.16.40.128'] })) === '["172.16.40."]',
    '从连进来的人能推出隔壁段');
  ok(JSON.stringify(extraSubnets({ own: ['172.16.51.94'], manual: ['172.16.40.'] })) === '["172.16.40."]',
    '手动填的网段能算进去');

  // 37. 本机自己那段不重复扫（本来就扫）
  ok(extraSubnets({ own: ['172.16.51.94'], knownHosts: ['172.16.51.20'] }).length === 0,
    '本机所在的段不重复扫');

  // 38. 同一个段从三个来源都提到，也只算一次
  ok(extraSubnets({
    own: ['172.16.51.94'],
    knownHosts: ['172.16.40.128'],
    peers: ['172.16.40.5'],
    manual: ['172.16.40.'],
  }).length === 1, '同一个段重复提到只算一次');

  // 39. 最多扫 3 段 —— 每段 254 个地址，多扫一段就多等一秒多
  const many = extraSubnets({
    own: ['172.16.51.94'],
    knownHosts: ['10.0.1.1', '10.0.2.1', '10.0.3.1', '10.0.4.1'],
  });
  ok(many.length === 3, `最多只扫 3 段（给了 4 段，取了 ${many.length}）`);

  // 40. 手动填的排最前 —— 用户明确说了要连那边
  ok(extraSubnets({
    own: ['172.16.51.94'],
    knownHosts: ['172.16.40.1'],
    peers: ['172.16.41.1'],
    manual: ['172.16.42.'],
  })[0] === '172.16.42.', '手动填的网段排最前');

  // 41. 扫隔壁段能扫到房间（把本机段当「隔壁段」传进去）
  const LAN = lanInterfaces()[0].address;
  const scanFile = path.join(os.tmpdir(), 'pak-scan-test-' + process.pid + '.json');
  const scanSrv = new RoomServer({ name: '隔壁段的房', port: PORT, file: scanFile });
  await scanSrv.start();
  const foundExtra = new Map();
  await scanExtraNets(foundExtra, [subnetOf(LAN)], [PORT], Date.now() + 8000);
  ok(foundExtra.size === 1 && [...foundExtra.values()][0].host === LAN,
    '扫隔壁段能扫到那边的房间');
  scanSrv.stop();
  try { fs.unlinkSync(scanFile); } catch {}

  // 42. 隔壁段没人开房时不能瞎报
  const foundDead = new Map();
  await scanExtraNets(foundDead, ['172.16.40.'], [PORT], Date.now() + 5000);
  ok(foundDead.size === 0, '隔壁段没人开房时不瞎报');

  // 43. 隔壁段扫得慢也不能一直卡着（预算到点就收工）
  const t0 = Date.now();
  await scanExtraNets(new Map(), ['172.16.40.', '172.16.41.', '172.16.42.'], [PORT], Date.now() + 800);
  ok(Date.now() - t0 < 4000, '隔壁段扫太久会提前收工，不让用户干等');

  // 44. 房间会记住「谁从哪个地址连进来」，房间重开还在
  const peerFile = path.join(os.tmpdir(), 'pak-peer-test-' + process.pid + '.json');
  try { fs.unlinkSync(peerFile); } catch {}
  const peerSrv = new RoomServer({ name: '学网段', port: PORT, file: peerFile });
  await peerSrv.start();
  const peerCli = new RoomClient(`http://${LAN}:${PORT}`);
  await peerCli.register('来客', '1234', '', '');
  ok(peerSrv.peerAddresses().includes(LAN), '房主记得住「谁从哪个地址连进来」');
  peerSrv.stop();
  const peerSrv2 = new RoomServer({ name: '学网段', port: PORT, file: peerFile });
  await peerSrv2.start();
  ok(peerSrv2.peerAddresses().includes(LAN), '房间重开以后还记得（存在存档里）');
  peerSrv2.stop();
  try { fs.unlinkSync(peerFile); } catch {}

  /* ---------- 跨网段问话：第一次用、什么都不填也能找到 ----------
     背景：广播出不了路由器（TTL=1，RFC 2644），扫 /24 又只扫自己这一段。
     所以隔壁网段（51 段 vs 40 段）两条老路都够不着。
     新路是 UDP 单播问话 —— 单播路由器照常转发，能过去。 */

  // 45. 大网段取前两段
  ok(JSON.stringify(bigNetsOf([{ address: '172.16.51.94' }])) === '["172.16"]', '从 IP 取出所在的大网段（172.16）');
  ok(JSON.stringify(bigNetsOf([{ address: '192.168.1.5' }])) === '["192.168"]', '家用网也能取对（192.168）');
  ok(bigNetsOf([{ address: '127.0.0.1' }]).length === 0, '回环地址不算网段');
  ok(bigNetsOf([{ address: '169.254.3.4' }]).length === 0, '没连上网的自动地址不算');
  ok(bigNetsOf([{ address: '172.16.51.94' }, { address: '172.16.40.128' }]).length === 1, '同一片大网段的多个地址只算一次');
  ok(bigNetsOf([{ address: '172.16.1.1' }, { address: '10.8.2.2' }]).length === 2, '两片不同的大网段都算上');

  // 46. 网段前缀的合法性
  ok(JSON.stringify(cleanBigNets(['172.16'])) === '["172.16"]', '正常的两段前缀收下');
  ok(cleanBigNets(['172.16.51']).length === 0, '三段的不收（拼出来是非法地址）');
  ok(cleanBigNets(['127.0']).length === 0, '回环网段不收');
  ok(cleanBigNets(['999.1']).length === 0, '超出范围的不收');
  ok(cleanBigNets(['172.16', '172.16']).length === 1, '重复的只留一个');
  ok(cleanBigNets(['', null, undefined, 'abc']).length === 0, '乱七八糟的输入不收');

  // 47. 按距离排队：自己那一段永远排第一
  const distOrder = netsByDistance('172.16', [51]);
  ok(distOrder[0] === '172.16.51', '自己那一段排第一');
  ok(distOrder.length === 254, '整片 254 个网段都排进去');
  ok(distOrder[1] === '172.16.50' || distOrder[1] === '172.16.52', '第二近的是隔壁');

  // 48. 常见网段优先：40 段要排得很靠前（用户 51 段、同事 40 段是真实场景）
  const qOrder = queryOrder('172.16', [51]);
  ok(qOrder[0] === '172.16.51', '问话顺序：自己那一段最先');
  const pos40 = qOrder.indexOf('172.16.40');
  ok(pos40 >= 0 && pos40 <= 10, '40 段排在前 10 位（0.1 秒内就能问到）');
  ok(new Set(qOrder).size === qOrder.length, '问话顺序不重复');
  /* 一轮只问有限几段：254 段全问是 6.5 万个 UDP 包，
     企业网的安全设备会当成端口扫描，可能把这台电脑封掉。
     32 段 = 8128 个包，够覆盖自己这段 + 常见网段 + 附近十几段。 */
  ok(qOrder.length === MAX_QUERY_NETS, `问话段数有上限（${MAX_QUERY_NETS} 段，不是全 254 段）`);
  ok(qOrder.length * 254 <= 10000, '一轮包数控制在 1 万以内，不像端口扫描');
  ok(qOrder.includes('172.16.51') && qOrder.includes('172.16.40'), '自己那段和同事那段都在窗口里');
  /* 邻居段也得排进去。以前「常见网段」一口气排前面（34 个），
     窗口只有 32 格，全占满了，51 的邻居 52、49、53 一个都轮不到。
     可办公网常常是连着分的（51 办公、52 研发），紧挨着的才最可能有人。 */
  ok(qOrder.includes('172.16.52') && qOrder.includes('172.16.49') && qOrder.includes('172.16.53'),
    '紧挨着的邻居段（52/49/53）也排进窗口了');
  const near10 = netsByDistance('172.16', [51]).slice(0, 10);
  const inWin = near10.filter((p) => qOrder.includes(p)).length;
  ok(inWin >= 8, `最近的 10 段里有 ${inWin} 段进了窗口（以前只有 2 段）`);

  // 49. 问话能真的问到房间
  const qFile = path.join(os.tmpdir(), 'pak-q-' + process.pid + '.json');
  try { fs.unlinkSync(qFile); } catch {}
  const qSrv = new RoomServer({ name: '问话房', port: PORT, file: qFile });
  await qSrv.start();
  const qFound = new Map();
  const qT0 = Date.now();
  await queryBigNets(qFound, ['172.16'], [Number(LAN.split('.')[2])], 5000);
  const qMs = Date.now() - qT0;
  const qHit = [...qFound.values()].find((r) => r.name === '问话房');
  ok(!!qHit, '问话能问到开了房的机器');
  ok(qMs < 4000, '找到了就提前收工，不让用户干等');

  /* budgetMs 两种写法都得认。
     调用方传的是「截止时刻」（Date.now() + 6000），老代码和测试传的是
     「还能花多久」（5000）。以前一律再加一次 Date.now()，传时间戳时
     就等于加了两遍，截止时刻跑到几万年以后 —— 永远不到期。 */
  const qFound3 = new Map();
  const qT1 = Date.now();
  await queryBigNets(qFound3, ['172.16'], [Number(LAN.split('.')[2])], Date.now() + 2500, { stopAfterHit: 200 });
  const absMs = Date.now() - qT1;
  ok(absMs < 4000, `传「截止时刻」时不会永远跑下去（${absMs}ms）`);

  qSrv.stop();
  try { fs.unlinkSync(qFile); } catch {}

  // 50. 没人开房时不瞎报
  const qFound2 = new Map();
  await queryBigNets(qFound2, ['172.16'], [Number(LAN.split('.')[2])], 2500, { stopAfterHit: 300 });
  const bogus = [...qFound2.values()].filter((r) => r.name === '问话房');
  ok(bogus.length === 0, '房间关了以后问话不再报它');

  // 51. 关掉的房间不再应答
  ok(QUERY_PORT > 0 && QUERY_PORT !== PORT, '问话端口和房间端口是分开的');

  /* 52. 局域网更新：房主把安装包丢进 update 文件夹，连进来的人能查能下。
     用假的小文件冒充安装包，不下真的那一百多兆。 */
  const upDir = path.join(os.tmpdir(), 'pak-up-test-' + process.pid);
  const dlDir = path.join(os.tmpdir(), 'pak-dl-test-' + process.pid);
  fs.mkdirSync(upDir, { recursive: true });
  fs.mkdirSync(dlDir, { recursive: true });
  const fakeBytes = Buffer.alloc(300 * 1024, 7);   // 300KB 假安装包
  fs.writeFileSync(path.join(upDir, 'Pak Buddy-安装包-9.9.9.exe'), fakeBytes);
  // 干扰项：名字不对的不该被认出来
  fs.writeFileSync(path.join(upDir, '随便一个.exe'), Buffer.from('x'));
  fs.writeFileSync(path.join(upDir, 'Pak Buddy-安装包-1.0.0.txt'), Buffer.from('x'));

  const upFile = path.join(os.tmpdir(), 'pak-room-up-' + process.pid + '.json');
  const upSrv = new RoomServer({ name: '更新房', port: PORT + 1, file: upFile, updateDir: upDir });
  await upSrv.start();
  const upBase = `http://127.0.0.1:${PORT + 1}`;

  ok(cmpVer('1.9.7', '1.9.6') === 1, '版本号比得出 1.9.7 比 1.9.6 新');
  ok(cmpVer('1.10.0', '1.9.9') === 1, '版本号按位比，不是按字符串比');
  ok(cmpVer('1.9', '1.9.0') === 0, '位数不一样也算得出相等');

  const upClient = new RoomClient(upBase);
  const upHello = await upClient.hello();
  ok(!!upHello.update && upHello.update.version === '9.9.9', '连上就知道房里有 9.9.9');
  ok(upHello.update.size === fakeBytes.length, '顺带报出安装包有多大');

  const upd = await upSrv.findUpdate();
  ok(upd && upd.name === 'Pak Buddy-安装包-9.9.9.exe', '只认规范命名的安装包，干扰文件不算');

  const dlDest = path.join(dlDir, 'got.exe');
  let lastPct = 0;
  const dl = await upClient.downloadUpdate(dlDest, (got, total) => {
    if (total) lastPct = Math.round(got / total * 100);
  });
  ok(dl.ok && dl.bytes === fakeBytes.length, '整个安装包都下下来了');
  ok(dl.version === '9.9.9', '下载回来的版本号对得上');
  ok(lastPct === 100, '下载过程中进度能走到 100%');
  ok(fs.readFileSync(dlDest).equals(fakeBytes), '下下来的内容和房主那份一模一样');

  // 没有安装包的时候要老实说没有，不能给个 200 空文件
  const emptyDir = path.join(os.tmpdir(), 'pak-up-empty-' + process.pid);
  fs.mkdirSync(emptyDir, { recursive: true });
  const emptyFile = path.join(os.tmpdir(), 'pak-room-up2-' + process.pid + '.json');
  const emptySrv = new RoomServer({ name: '空房', port: PORT + 2, file: emptyFile, updateDir: emptyDir });
  await emptySrv.start();
  const emptyClient = new RoomClient(`http://127.0.0.1:${PORT + 2}`);
  const eh = await emptyClient.hello();
  ok(eh.update === null, '没有安装包时 hello 里 update 是空的');
  let emptyErr = '';
  try { await emptyClient.downloadUpdate(path.join(dlDir, 'none.exe')); }
  catch (e) { emptyErr = e.message; }
  ok(!!emptyErr, '没有安装包时下载会明确报错');
  emptySrv.stop();
  try { fs.unlinkSync(emptyFile); } catch {}
  try { fs.rmSync(emptyDir, { recursive: true, force: true }); } catch {}

  upSrv.stop();
  try { fs.unlinkSync(upFile); } catch {}
  try { fs.rmSync(upDir, { recursive: true, force: true }); } catch {}
  try { fs.rmSync(dlDir, { recursive: true, force: true }); } catch {}

  /* ---------- 表情包：服务端只多记一个「这是表情」的标记 ---------- */
  const stkFile = path.join(os.tmpdir(), 'pak-room-stk-' + process.pid + '.json');
  const stkImgDir = path.join(os.tmpdir(), 'pak-room-stk-img-' + process.pid);
  const stkSrv = new RoomServer({ name: '表情房', port: PORT + 3, file: stkFile, imgDir: stkImgDir });
  await stkSrv.start();
  const stkClient = new RoomClient(`http://127.0.0.1:${PORT + 3}`);
  await stkClient.register('甲', 'abcd1234', '', '');
  const stkPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  await stkClient.send('', { img: stkPng, sticker: true });
  await stkClient.send('', { img: stkPng });
  // 注册时房间里会先落一条「进来了」的系统消息，所以从后面数
  const stkMsgs = stkSrv.data.messages;
  const imgMsgs = stkMsgs.filter((m) => m.img);
  ok(imgMsgs.length === 2, '两张图都收下了');
  ok(imgMsgs[0] && imgMsgs[0].sticker === true, '带 sticker 标记的会存成表情');
  ok(imgMsgs[1] && !imgMsgs[1].sticker, '普通图片不会被误标成表情');
  // 只有文字没有图时，sticker 标记不该凭空冒出来
  await stkClient.send('光说话', { sticker: true });
  const txtMsg = stkSrv.data.messages[stkSrv.data.messages.length - 1];
  ok(txtMsg && !txtMsg.sticker && !txtMsg.img, '光发文字不会变成表情');
  stkSrv.stop();
  try { fs.unlinkSync(stkFile); } catch {}
  try { fs.rmSync(stkImgDir, { recursive: true, force: true }); } catch {}

  try { fs.unlinkSync(FILE); } catch {}

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('测试崩了：', e);
  process.exit(1);
});
