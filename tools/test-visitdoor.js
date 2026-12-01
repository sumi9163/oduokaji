/* 串门通道自测：不开界面，验证「直接敲门」这条路真的通、而且别人冒充不了。
   跑法：node tools/test-visitdoor.js */
const fs = require('fs');
const os = require('os');
const path = require('path');
const identity = require('../identity');
const door = require('../visitdoor');

let pass = 0, fail = 0;
function ok(cond, label) {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = path.join(os.tmpdir(), 'pak-identity-test-' + process.pid + '.json');
function clean() { try { fs.unlinkSync(TMP); } catch {} try { fs.unlinkSync(TMP + '.tmp'); } catch {} }

console.log('身份钥匙：');

// 1. 生成、验签、公钥和私钥对得上
{
  const me = identity.generate();
  ok(identity.validPub(me.pub), '生成出来的公钥认得出来');
  ok(me.fp.length === 16, '指纹是 16 位');
  ok(identity.sign(me.priv, '你好') !== '', '能签名');
  ok(identity.verify(me.pub, '你好', identity.sign(me.priv, '你好')), '自己的签名自己验得过去');
  ok(!identity.verify(me.pub, '你好啊', identity.sign(me.priv, '你好')), '内容改一个字就验不过');
  ok(!identity.verify(me.pub, '你好', identity.sign(me.priv, '别的')), '换一份签名就验不过');

  // 另一个人拿自己的私钥签，用这把公钥验不过
  const other = identity.generate();
  ok(!identity.verify(me.pub, '你好', identity.sign(other.priv, '你好')), '别人签的，用我的公钥验不过');

  ok(identity.verify('乱写的', '你好', '乱写的') === false, '乱写公钥不会崩，只返回验不过');
  ok(identity.verify(me.pub, '你好', '') === false, '没有签名就是不过');
  ok(identity.verify(me.pub, '你好', null) === false, '签名是 null 也不会崩');
  ok(!identity.validPub('') && !identity.validPub('abc'), '太短的不算公钥');
  ok(identity.fingerprint(me.pub) === identity.fingerprint(me.pub), '同一把公钥指纹稳定');
  ok(identity.fingerprint(me.pub) !== identity.fingerprint(other.pub), '不同公钥指纹不同');
}

// 2. 身份文件：存下来能读回同一把；坏了就重新生成
{
  clean();
  const a = identity.loadOrCreate(TMP);
  ok(fs.existsSync(TMP), '第一次会写出身份文件');
  const b = identity.loadOrCreate(TMP);
  ok(a.pub === b.pub, '再读一次还是同一把（不会每次启动都换身份）');

  fs.writeFileSync(TMP, '{ 这不是 json');
  const c = identity.loadOrCreate(TMP);
  ok(identity.validPub(c.pub), '文件坏了也能重新生成一把能用的');

  fs.writeFileSync(TMP, JSON.stringify({ priv: '不是私钥' }));
  const d = identity.loadOrCreate(TMP);
  ok(identity.validPub(d.pub) && d.pub !== c.pub, '私钥不成样子就换一把新的');
  clean();
}

console.log('\n喊话（告诉好友我在这儿）：');

const A = identity.generate();   // 甲
const B = identity.generate();   // 乙
const EVIL = identity.generate(); // 冒充的人

// 3. 正常喊话能被好友验过
{
  const at = Date.now();
  const shout = door.makeShout({ name: '甲', pub: A.pub, port: 47820, at, priv: A.priv });
  const r = door.checkShout(shout, {
    friendKey: (name, pub) => (name === '甲' && pub === A.pub ? A.pub : ''),
    now: at,
  });
  ok(r.ok === true, '好友的喊话验得过去');
  ok(r.name === '甲' && r.port === 47820, '验出来是谁、门牌多少');
}

// 4. 冒充：别人拿自己的私钥签，报甲的名字
{
  const at = Date.now();
  const fake = door.makeShout({ name: '甲', pub: EVIL.pub, port: 47821, at, priv: EVIL.priv });
  const r = door.checkShout(fake, {
    // 好友本里记的是甲的真公钥
    friendKey: (name, pub) => (name === '甲' ? A.pub : ''),
    now: at,
  });
  ok(r.ok === false, '拿别人的名字 + 自己的公钥，验不过');
}

// 5. 改内容：把端口改成自己的，签名就对不上
{
  const at = Date.now();
  const shout = door.makeShout({ name: '甲', pub: A.pub, port: 47820, at, priv: A.priv });
  shout.port = 47999;
  const r = door.checkShout(shout, { friendKey: () => A.pub, now: at });
  ok(r.ok === false, '改了门牌端口，签名就废了');
}

// 6. 过期 / 未来的喊话不收
{
  const now = Date.now();
  const old = door.makeShout({ name: '甲', pub: A.pub, port: 47820, at: now - 5 * 60000, priv: A.priv });
  ok(door.checkShout(old, { friendKey: () => A.pub, now }).ok === false, '5 分钟前的喊话不收（防止录下来重放）');
  const future = door.makeShout({ name: '甲', pub: A.pub, port: 47820, at: now + 5 * 60000, priv: A.priv });
  ok(door.checkShout(future, { friendKey: () => A.pub, now }).ok === false, '时间差太远的也不收');
}

// 7. 不是好友：一律当没听见
{
  const at = Date.now();
  const shout = door.makeShout({ name: '路人', pub: EVIL.pub, port: 47820, at, priv: EVIL.priv });
  ok(door.checkShout(shout, { friendKey: () => '', now: at }).ok === false, '不是好友的喊话不认');
  ok(door.checkShout(null, { friendKey: () => A.pub, now: at }).ok === false, '空消息不崩');
  ok(door.checkShout({ tag: '别的软件' }, { friendKey: () => A.pub, now: at }).ok === false, '别的软件的广播不认');
}

console.log('\n敲门（把宠物递过去）：');

function mkVisit({ from = '甲', to = '乙', kind = 'send', pet = null, doorPort = 47820, priv = A.priv, pub = A.pub, at = Date.now(), nonce = 'nonce-abcdef123456' } = {}) {
  return door.makeVisit({ from, to, kind, pet, at, nonce, door: doorPort, pub, priv });
}

// 8. 正常敲门
{
  const v = mkVisit({ pet: { species: 'cat', variant: 'orange', name: '小橘' } });
  const r = door.checkVisit(v, { friendKey: (n, p) => (n === '甲' && p === A.pub ? A.pub : ''), now: Date.now() });
  ok(r.ok === true, '好友敲的门验得过去');
  ok(r.from === '甲' && r.kind === 'send', '验出来是谁、要干嘛');
  ok(r.door === 47820, '带着对方那扇门的端口（好敲回去）');
  ok(r.pet && r.pet.species === 'cat', '宠物名片一起带过来了');
}

// 9. 冒充 / 改内容
{
  const v = mkVisit();
  v.pet = { species: 'dino', variant: 'trex', name: '霸王龙' };
  const r = door.checkVisit(v, { friendKey: () => A.pub, now: Date.now() });
  ok(r.ok === false, '路上把宠物名片换掉，签名就对不上');

  const v2 = mkVisit();
  v2.from = '乙';
  ok(door.checkVisit(v2, { friendKey: () => A.pub, now: Date.now() }).ok === false, '改成别人的名字，签名就废了');

  const v3 = mkVisit({ priv: EVIL.priv, pub: EVIL.pub });
  ok(door.checkVisit(v3, { friendKey: () => A.pub, now: Date.now() }).ok === false, '别人拿自己的钥匙冒名敲门，验不过');
}

// 9b. 三种动作：送过去 / 自己溜过去 / 叫回来。
//     「叫对方把宠物送过来」（call）已经取消了 —— 那是隔着电脑指挥别人家的宠物。
{
  const send = mkVisit({ kind: 'send', pet: { species: 'cat', variant: 'orange', name: '小橘' } });
  const r1 = door.checkVisit(send, { friendKey: () => A.pub, now: Date.now() });
  ok(r1.ok === true && r1.kind === 'send', '「送过去」认得');

  const wander = mkVisit({ kind: 'wander', nonce: 'nonce-wander-1234', pet: { species: 'cat', variant: 'orange', name: '小橘' } });
  const r2 = door.checkVisit(wander, { friendKey: () => A.pub, now: Date.now() });
  ok(r2.ok === true && r2.kind === 'wander', '「自己溜过去」认得');

  const recall = mkVisit({ kind: 'recall', nonce: 'nonce-recall-1234', pet: null });
  const r3 = door.checkVisit(recall, { friendKey: () => A.pub, now: Date.now() });
  ok(r3.ok === true && r3.kind === 'recall', '「叫回来」认得');

  const bounce = mkVisit({ kind: 'bounce', nonce: 'nonce-bounce-1234', pet: null });
  const r5 = door.checkVisit(bounce, { friendKey: () => A.pub, now: Date.now() });
  ok(r5.ok === true && r5.kind === 'bounce', '「对方不收，原路退回」认得');

  const call = mkVisit({ kind: 'call', nonce: 'nonce-call-123456' });
  const r4 = door.checkVisit(call, { friendKey: () => A.pub, now: Date.now() });
  ok(r4.ok === false, '「叫对方家的宠物过来」不认（这个功能取消了）');

  const bogus = mkVisit({ kind: '拉过来', nonce: 'nonce-bogus-123456' });
  ok(door.checkVisit(bogus, { friendKey: () => A.pub, now: Date.now() }).ok === false,
    '乱写的动作不认');
}

// 9b-2. poke：好友在我家对做客的那只做了点什么，捎句话回来。
//       它不是宠物名片，塞在 pet 字段里（多一个签名字段会把老版本全堵死）。
{
  const feed = mkVisit({ kind: 'poke', nonce: 'nonce-poke-feed1', pet: { act: 'feed', name: '小橘' } });
  const r1 = door.checkVisit(feed, { friendKey: () => A.pub, now: Date.now() });
  ok(r1.ok === true && r1.kind === 'poke', '「喂了一口」捎得过来');
  ok(!!r1.pet && r1.pet.act === 'feed' && r1.pet.name === '小橘', '带回来做了什么、动的是哪只');

  const beat = mkVisit({ kind: 'poke', nonce: 'nonce-poke-beat1', pet: { act: 'beat', name: '小橘' } });
  ok(door.checkVisit(beat, { friendKey: () => A.pub, now: Date.now() }).ok === true, '「揍了一顿」捎得过来');

  // 签名原文一个字都不能变：老版本照旧验得过，不然送宠物那条路会一起断
  const legacy = ['pet-visit', '甲', '乙', 'send', 1700000000000, 'golden-nonce-01', 47820,
    { species: 'cat', variant: 'orange', name: '小橘' }];
  const legacyEnv = door.makeVisit({
    from: '甲', to: '乙', kind: 'send', at: 1700000000000, nonce: 'golden-nonce-01',
    door: 47820, pet: legacy[7], pub: A.pub, priv: A.priv,
  });
  ok(identity.verify(A.pub, JSON.stringify(legacy), legacyEnv.sig),
    '签名的字段和顺序没变（老版本照旧验得过）');

  ok(door.POKE_ACTS.has('feed') && door.POKE_ACTS.has('water') && door.POKE_ACTS.has('beat'),
    '只认喂 / 喝水 / 揍这三个动作');
  ok(!door.POKE_ACTS.has('eat'), '乱写的动作不认');
}

// 9c. 待多久由「为什么去的」决定，两边用的是同一份表
{
  ok(door.stayOf('send') === door.SEND_STAY_MS, '主人送过去的，按 send 的时长');
  ok(door.stayOf('wander') === door.WANDER_STAY_MS, '自己溜过去的，按 wander 的时长');
  ok(door.WANDER_STAY_MS > door.SEND_STAY_MS, '自己溜出去的多玩一阵');
  ok(door.stayOf('recall') === door.SEND_STAY_MS, '认不出来的动作也有个默认值，不会算出 NaN');
}

// 10. 过期、没签名的
{
  const old = mkVisit({ at: Date.now() - 10 * 60000 });
  ok(door.checkVisit(old, { friendKey: () => A.pub, now: Date.now() }).ok === false, '10 分钟前的敲门不收');

  const noSig = mkVisit();
  delete noSig.sig;
  ok(door.checkVisit(noSig, { friendKey: () => A.pub, now: Date.now() }).ok === false, '没签名的敲门不收');

  const noNonce = mkVisit({ nonce: '' });
  ok(door.checkVisit(noNonce, { friendKey: () => A.pub, now: Date.now() }).ok === false, '没有编号的敲门不收');
}

// 11. 门真的能开、能收、重复的不重复进
(async () => {
  console.log('\n真开一扇门：');
  const got = [];
  const d = new door.PetDoor({
    me: { name: '乙', pub: B.pub, priv: B.priv },
    friendKey: (name, pub) => (name === '甲' && pub === A.pub ? A.pub : ''),
    onVisit: (v) => { got.push(v); return { ok: true }; },
    port: 47831,
  });
  const port = await d.start();
  ok(port === 47831, '门开在指定端口上');

  // 对个暗号
  const hello = await fetch(`http://127.0.0.1:${port}/pet/hello`).then((r) => r.json());
  ok(hello.tag === 'pak-buddy-pet' && hello.name === '乙', '敲门之前能先问清楚这是谁家');
  ok(hello.pub === B.pub && hello.fp === identity.fingerprint(B.pub), '对方报的公钥和指纹对得上');

  // 跨网段时走的那条路：广播听不见，直接朝记下的地址问一声
  const ask = await door.askDoor('127.0.0.1', port);
  ok(ask.ok === true && ask.pub === B.pub, '主动问一声，问着了，公钥也带回来');
  ok(ask.name === '乙' && ask.port === port, '顺带知道这是谁家、门在哪个端口');
  const askWrong = await door.askDoor('127.0.0.1', port + 1, 800);
  ok(askWrong.ok === false, '端口上没人，问不着就老实说问不着，不抛异常');
  ok(door.helloUrl('::1', 47820) === 'http://[::1]:47820/pet/hello', 'IPv6 地址会加方括号');
  ok(door.helloUrl('10.0.0.5', 47820) === 'http://10.0.0.5:47820/pet/hello', 'IPv4 地址照常拼');

  // 好友真的敲一下
  const env = mkVisit({ pet: { species: 'cat', variant: 'orange', name: '小橘' } });
  const r1 = await door.knock('127.0.0.1', port, env);
  ok(r1.ok === true, '好友敲门，门开了');
  ok(got.length === 1 && got[0].from === '甲', '主人收到了，知道是谁来的');
  ok(got[0].pet && got[0].pet.name === '小橘', '宠物名片收到了');
  ok(got[0].addr === '127.0.0.1', '顺手记下了对方的地址（以后好敲回去）');

  // 同一条签名再放一遍：不重复进
  const r2 = await door.knock('127.0.0.1', port, env);
  ok(r2.ok === true && r2.dup === true, '同一条消息重复送，认得出是重复的');
  ok(got.length === 1, '重复的那条没有让宠物再进一次');

  // 不是好友敲门：门不开
  const bad = door.makeVisit({
    from: '路人', to: '乙', kind: 'send', pet: { species: 'cat', variant: 'orange', name: '野猫' },
    at: Date.now(), nonce: 'nonce-evil-123456', door: 47820, pub: EVIL.pub, priv: EVIL.priv,
  });
  const r3 = await door.knock('127.0.0.1', port, bad);
  ok(r3.ok === false && String(r3.error).includes('好友'), '不是好友，门不开');
  ok(got.length === 1, '陌生人的宠物没进得来');
  ok(r3.refused !== true, '「不是好友」不算「对方明确不收」（那是门没开，不是人家拒绝）');

  // 对方明确不收（比如关掉了「允许好友的宠物来串门」）：
  // 门是通的、人也验过了，所以不能报成「连不上」，得单独标出来
  const dNo = new door.PetDoor({
    me: { name: '乙', pub: B.pub, priv: B.priv },
    friendKey: (name, pub) => (name === '甲' && pub === A.pub ? A.pub : ''),
    onVisit: () => ({ ok: false, error: '他关掉了串门开关' }),
    port: 47836,
  });
  const pNo = await dNo.start();
  const envNo = mkVisit({ nonce: 'nonce-refuse-12345' });
  const rNo = await door.knock('127.0.0.1', pNo, envNo);
  ok(rNo.ok === false && rNo.refused === true, '对方明确不收时，回的是 refused，不是「连不上」');
  ok(String(rNo.error).includes('关掉'), '把他给的理由原样带回来');
  dNo.stop();

  // 门没开的时候敲：要给出人话，不是抛异常
  d.stop();
  const r4 = await door.knock('127.0.0.1', port, env, 800);
  ok(r4.ok === false && /连不上|开门/.test(r4.error), '门关着时敲，给出能看懂的话');
  ok(d.port === 0, '门关了端口就归零');

  // 端口被占：自动往后找一扇空门
  const d1 = new door.PetDoor({ me: { name: '乙', pub: B.pub, priv: B.priv }, port: 47841 });
  const p1 = await d1.start();
  const d2 = new door.PetDoor({ me: { name: '乙', pub: B.pub, priv: B.priv }, port: 47841 });
  const p2 = await d2.start();
  ok(p1 === 47841, '第一扇门开在 47841');
  ok(p2 === 47842, '端口被占，自动换到 47842');
  d1.stop();
  d2.stop();

  console.log('\n喊话通道：');
  const heard = [];
  const p = new door.PetPresence({
    me: { name: '乙', pub: B.pub, priv: B.priv },
    port: 47832,
    onShout: (raw) => heard.push(raw),
  });
  p.setDoorPort(47831);
  p.start();
  await sleep(300);
  ok(p.sock !== null, '喊话的通道起来了');
  // 自己发的广播本机不一定收得到（看系统），这里直接验「造出来的喊话能被验过」
  const shout = door.makeShout({ name: '甲', pub: A.pub, port: 47820, at: Date.now(), priv: A.priv });
  const vr = door.checkShout(shout, { friendKey: (n, pub) => (n === '甲' && pub === A.pub ? A.pub : '') });
  ok(vr.ok === true, '喊话内容能被好友验过（本机收不到广播是系统的事，不影响判断逻辑）');
  p.stop();
  ok(p.sock === null, '停了以后通道关掉');

  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exit(fail ? 1 : 0);
})();
