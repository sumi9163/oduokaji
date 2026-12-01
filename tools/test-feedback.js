/* 奇思妙想组（更新日志底下的留言板）的测试。
   这块东西的性质是「一台机器当服务，同网段的人读写同一份数据」，
   所以最该验的不是界面长什么样，而是：
   1. 发 / 改 / 删 能走通，重启之后内容还在；
   2. 签名对不上就写不进去（名字能重名，人不能冒充）；
   3. 只能改自己写的；删除了自己写的，服务主人还能删别人的；
   4. 对外发的列表里不能带公钥和签名（那两样是校验用的，泄出去等于给冒充留后门）；
   5. 正文清洗：首尾空白、连续空行、超长截断；
   6. 拉列表是增量的（没变就只回一句「没变」）；
   7. 回复只有两层，删主楼连回复一起删；
   8. 界面 / 主进程 / 打包清单都接上了。
   跑法：node tools/test-feedback.js */

const path = require('path');
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const fb = require(path.join(ROOT, 'feedback.js'));
const identity = require(path.join(ROOT, 'identity.js'));

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

/* 每个用例一份独立的临时目录，互不干扰 */
const TMP = path.join(os.tmpdir(), 'pak-fb-test-' + process.pid);
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

const alice = identity.generate();
const bob = identity.generate();
const eve = identity.generate();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  /* ---------- 正文清洗 ---------- */
  console.log('\n[正文清洗]');
  ok(fb.cleanText('  hi  ') === 'hi', '去掉首尾空白');
  ok(fb.cleanText('a\r\nb') === 'a\nb', '换行统一成 \\n');
  ok(fb.cleanText('a\n\n\n\nb') === 'a\n\nb', '连续空行压成一个空行（中间分段还留着）');
  ok(fb.cleanText('x'.repeat(900)).length === fb.MAX_TEXT, '超长截断到 ' + fb.MAX_TEXT + ' 字');
  ok(fb.cleanText('   \n  ') === '', '全是空白等于空');
  ok(fb.cleanText(null) === '' && fb.cleanText(undefined) === '', 'null / undefined 不炸');
  ok(fb.cleanName(' 张三 \n') === '张三', '名字去掉换行和空白');
  ok(fb.cleanName('x'.repeat(50)).length === 20, '名字最多 20 字');

  /* ---------- 签名文本 ---------- */
  console.log('\n[签名覆盖范围]');
  ok(fb.signText('add', ['a', 'bc']) !== fb.signText('add', ['ab', 'c']), '不同字段组合拼不出同一串（有分隔符）');
  ok(fb.signText('add', [1]) !== fb.signText('update', [1]), '动作不同签名文本不同（改动作验不过）');
  ok(fb.signText('remove', [1]) !== fb.signText('remove', [2]), '删不同的条签名文本不同');

  /* ---------- 起服务 ---------- */
  console.log('\n[服务起停]');
  const dataFile = path.join(TMP, 'data.json');
  const srv = new fb.FeedbackServer({
    port: 0,                       // 让系统分配，别跟真在跑的服务抢端口
    beaconPort: 0,                 // 测试环境不开广播
    file: dataFile,
    ownerPub: alice.pub,
    ownerName: '服务这台',
  });
  let port = 0;
  try {
    port = await srv.start();
    ok(port > 0, '服务起来了，端口 ' + port);
  } catch (err) {
    ok(false, '服务没起来：' + (err && err.message));
  }
  const base = 'http://127.0.0.1:' + port;
  const cli = new fb.FeedbackClient(base);

  if (port) {
    /* ---------- 敲门 ---------- */
    console.log('\n[敲门]');
    const hello = await cli.hello();
    ok(hello.tag === fb.TAG, '回话带对了标记');
    ok(hello.name === '服务这台', '回话带着服务主人的名字');
    ok(hello.count === 0, '新库是空的');

    /* ---------- 发一条 ---------- */
    console.log('\n[发一条]');
    const a1 = await cli.add('小爱', '第一版太挤了', alice.priv);
    ok(a1.ok === true && a1.item && a1.item.id === 1, '发成功，id = 1');
    const a2 = await cli.add('小明', '能不能加个夜间模式', bob.priv);
    ok(a2.ok === true && a2.item.id === 2, '第二个人也能发，id = 2');

    const list1 = await cli.list(0);
    ok(list1.changed === true && list1.items.length === 2, '列表里有 2 条');
    ok(list1.items[0].from === '小爱' && list1.items[0].text === '第一版太挤了', '内容和名字都对');
    ok(list1.ownerName === '服务这台', '列表带着服务主人的名字');
    ok(typeof list1.ownerFp === 'string' && list1.ownerFp.length === 16, '列表带着服务主人指纹（16 位）');

    /* ---------- 列表不能泄漏公钥和签名 ---------- */
    console.log('\n[列表字段卫生]');
    const leaked = list1.items.filter((x) => 'pub' in x || 'sig' in x);
    ok(leaked.length === 0, '列表里没有 pub / sig（这两样只在服务端用）');
    const keys = Object.keys(list1.items[0]).sort().join(',');
    ok(keys === 'at,fp,from,id,text', '主楼只有 id/from/text/at/fp 这几样：' + keys);
    ok(list1.items[0].fp === identity.fingerprint(alice.pub), '指纹对得上发的人');

    /* ---------- 增量拉取 ---------- */
    console.log('\n[增量拉取]');
    const again = await cli.list(list1.ver);
    ok(again.changed === false, '版本没变就只回「没变」');
    ok(again.items === undefined, '「没变」时不重复发整份列表');

    /* ---------- 改 ---------- */
    console.log('\n[改]');
    const u1 = await cli.update(1, '第一版太挤了，改一下排版吧', alice.priv);
    ok(u1.ok === true && u1.ver > list1.ver, '作者能改自己的，版本号往上走');
    const list2 = await cli.list(0);
    const it1 = list2.items.find((x) => x.id === 1);
    ok(it1.text === '第一版太挤了，改一下排版吧', '改完的内容存下来了');
    ok(!!it1.editedAt, '带上了「改过」的时间');

    /* 别人改不了 */
    let e2 = null;
    try { await cli.update(1, '我替你改', bob.priv); } catch (err) { e2 = err; }
    ok(!!e2 && /只能改自己写的/.test(e2.message), '别人改不了：' + (e2 && e2.message));

    /* 拿旧签名去改别的字段：签名对不上 */
    const sigFor1 = identity.sign(alice.priv, fb.signText('update', [1, '第一版太挤了，改一下排版吧']));
    const pub = identity.publicFromPrivate(alice.priv);
    const forge = await fetch(base + '/fb/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 1, text: '偷偷换掉', pub, sig: sigFor1 }),
    }).then((r) => r.json());
    ok(!!forge.error && /签名对不上/.test(forge.error), '正文改了但签名没重签 → 验不过：' + forge.error);

    /* ---------- 冒充 ---------- */
    console.log('\n[冒充]');
    /* 留言板上的名字只是给人看的，谁都能叫「小爱」—— 这跟真名一样，
       拦不住也没必要拦。真正管用的是钥匙：重名的人动不了你的留言。 */
    const eveSig = identity.sign(eve.priv, fb.signText('add', ['小爱', '我也叫小爱']));
    const impostor = await fetch(base + '/fb/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: '小爱', text: '我也叫小爱', pub: identity.publicFromPrivate(eve.priv), sig: eveSig }),
    }).then((r) => r.json());
    ok(impostor.ok === true, '同名发帖是允许的（名字只是给人看的）');
    ok(!!impostor.item && impostor.item.pub !== alice.pub, '但服务端记的是另一把钥匙');

    const listDup = await cli.list(0);
    const two = listDup.items.filter((x) => x.from === '小爱');
    ok(two.length === 2 && two[0].fp !== two[1].fp, '两条同名留言的指纹不一样，界面上分得清谁是谁');

    // 拿着别人的公钥、用自己的签名 → 验不过（等于说「我是他」但拿不出他的钥匙）
    const wrongKey = await fetch(base + '/fb/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: '小爱', text: '我是小爱本人', pub: alice.pub, sig: eveSig }),
    }).then((r) => r.json());
    ok(!!wrongKey.error && /签名对不上/.test(wrongKey.error), '报别人的公钥、签自己的名 → 被挡下');

    // 同名的人改不动原作者的留言
    let eDup = null;
    try { await cli.update(1, '被同名的人改掉了', eve.priv); } catch (err) { eDup = err; }
    ok(!!eDup && /只能改自己写的/.test(eDup.message), '同名的另一个人改不动这条：' + (eDup && eDup.message));

    // 收尾：把这条同名留言删掉，后面的条数判断别被它带偏
    await cli.remove(impostor.item.id, eve.priv);

    /* ---------- 空内容 ---------- */
    console.log('\n[空内容]');
    const emptySig = identity.sign(alice.priv, fb.signText('add', ['小爱', '']));
    const empty = await fetch(base + '/fb/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: '小爱', text: '   ', pub: alice.pub, sig: emptySig }),
    }).then((r) => r.json());
    ok(!!empty.error, '全是空白发不出去：' + empty.error);

    const noName = await fetch(base + '/fb/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: '', text: 'hi', pub: alice.pub, sig: 'x' }),
    }).then((r) => r.json());
    ok(!!noName.error && /名字/.test(noName.error), '没名字发不出去：' + noName.error);

    /* ---------- 删 ---------- */
    console.log('\n[删]');
    // 普通的另一个人（不是作者、也不是服务主人）删不了
    let e3 = null;
    try { await cli.remove(2, eve.priv); } catch (err) { e3 = err; }
    ok(!!e3 && /只能删自己写的/.test(e3.message), '第三个人删不了别人的：' + (e3 && e3.message));

    const d1 = await cli.remove(2, bob.priv);
    ok(d1.ok === true, '作者能删自己的');
    let gone = null;
    try { await cli.remove(2, bob.priv); } catch (err) { gone = err; }
    ok(!!gone && /已经不在了/.test(gone.message), '删过的不在了：' + (gone && gone.message));

    // 服务主人能删任何一条
    const a3 = await cli.add('小明', '再写一条', bob.priv);
    const d2 = await cli.remove(a3.item.id, alice.priv);
    ok(d2.ok === true, '服务主人能删别人的（照聊天室房主清记录的规矩）');

    /* ---------- 重启不丢 ---------- */
    console.log('\n[重启]');
    srv.stop();
    await sleep(120);
    const srv2 = new fb.FeedbackServer({
      port: 0, beaconPort: 0, file: dataFile,
      ownerPub: alice.pub, ownerName: '服务这台',
    });
    const port2 = await srv2.start();
    const cli2 = new fb.FeedbackClient('http://127.0.0.1:' + port2);
    const list3 = await cli2.list(0);
    ok(list3.items.length === 1, '重启后只剩那条没删的（实际 ' + list3.items.length + ' 条）');
    ok(list3.items[0].text === '第一版太挤了，改一下排版吧', '内容和改完的一致');
    ok(list3.items[0].id === 1, 'id 也还是原来那个');
    ok(list3.ownerFp === identity.fingerprint(alice.pub), '主人身份没变（重启不换主人）');

    const a4 = await cli2.add('小明', '重启之后还能写', bob.priv);
    // 重启前最大的是 a3，而且它已经删了。要是 nextId 没存下来，
    // 这里会从 2 重新数，撞上还活着的那条 1 号
    ok(a4.ok === true && a4.item.id > a3.item.id,
      '重启后接着发，id 接着往下走不重复（新的 ' + a4.item.id + ' > 删掉前最大的 ' + a3.item.id + '）');

    // 服务主人身份不跟着「谁先连上」变
    const srv3 = new fb.FeedbackServer({
      port: 0, beaconPort: 0, file: dataFile,
      ownerPub: bob.pub, ownerName: '想抢位的人',
    });
    const port3 = await srv3.start();
    const cli3 = new fb.FeedbackClient('http://127.0.0.1:' + port3);
    const list4 = await cli3.list(0);
    ok(list4.ownerFp === identity.fingerprint(alice.pub), '换个人拿同一份数据起服务，主人身份也不变（以库里记的为准）');
    srv3.stop();

    /* ---------- 回复 ---------- */
    /* 单开一份库：回复会把条数搅乱，跟上面「重启后还剩几条」那几条断言
       混在一起就说不清了 */
    console.log('\n[回复]');
    const srvR = new fb.FeedbackServer({
      port: 0, beaconPort: 0, file: path.join(TMP, 'data-reply.json'),
      ownerPub: alice.pub, ownerName: '回复测试',
    });
    const portR = await srvR.start();
    const cliR = new fb.FeedbackClient('http://127.0.0.1:' + portR);

    const root = await cliR.add('小爱', '更新日志太长了', alice.priv);
    ok(root.item.parent === undefined, '主楼不带 parent 字段');

    const r1 = await cliR.add('小明', '我也觉得，能收起来就好了', bob.priv, root.item.id);
    ok(r1.ok === true && r1.item.parent === root.item.id, '回复挂在主楼下面（parent = ' + root.item.id + '）');
    const r2 = await cliR.add('小爱', '收起来这个想法不错', alice.priv, r1.item.id);
    ok(r2.item.parent === root.item.id, '回复回复，也记成同一个主楼（最多两层，不会越套越深）');

    const listR = await cliR.list(0);
    ok(listR.items.find((x) => x.id === root.item.id).parent === undefined, '列表里主楼还是不带 parent');
    ok(listR.items.filter((x) => x.parent === root.item.id).length === 2, '主楼下面挂了两条回复');
    ok(Object.keys(listR.items.find((x) => x.parent)).sort().join(',') === 'at,fp,from,id,parent,text',
      '回复对外的字段只多一个 parent');

    // 回复也要签名：拿一条普通留言的签名改成回复，验不过
    const plainSig = identity.sign(bob.priv, fb.signText('add', ['小明', '冒充回复']));
    const fakeReply = await fetch('http://127.0.0.1:' + portR + '/fb/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: '小明', text: '冒充回复', pub: bob.pub, sig: plainSig, parent: root.item.id }),
    }).then((r) => r.json());
    ok(!!fakeReply.error && /签名对不上/.test(fakeReply.error), '拿普通留言的签名冒充回复 → 被挡下');

    // 回复一条不存在的
    let eGhost = null;
    try { await cliR.add('小明', '回个空气', bob.priv, 99999); } catch (err) { eGhost = err; }
    ok(!!eGhost && /已经不在了/.test(eGhost.message), '回复不存在的那条 → 报错：' + (eGhost && eGhost.message));

    // 删主楼要把回复一起带走，不然剩一堆挂空的
    await cliR.remove(root.item.id, alice.priv);
    const listR2 = await cliR.list(0);
    ok(listR2.items.length === 0, '删主楼时底下的回复一起删了（剩 ' + listR2.items.length + ' 条）');
    srvR.stop();

    /* ---------- 上限 ---------- */
    console.log('\n[条数上限]');
    ok(fb.MAX_ITEMS === 500, '最多留 500 条');

    /* ---------- 广播发现 ---------- */
    console.log('\n[广播发现]');
    const beaconPort = 40000 + Math.floor(Math.random() * 2000);
    const srv4 = new fb.FeedbackServer({
      port: 0, beaconPort, file: path.join(TMP, 'data2.json'),
      ownerPub: alice.pub, ownerName: '广播测试',
    });
    const port4 = await srv4.start();
    await sleep(80);
    // 直接往广播端口问一句，模拟「自动找」
    const dgram = require('dgram');
    const answer = await new Promise((resolve) => {
      const s = dgram.createSocket('udp4');
      const t = setTimeout(() => { try { s.close(); } catch {} resolve(null); }, 1500);
      s.on('message', (buf) => {
        clearTimeout(t);
        try { s.close(); } catch {}
        try { resolve(JSON.parse(buf.toString('utf8'))); } catch { resolve(null); }
      });
      s.on('error', () => { clearTimeout(t); resolve(null); });
      const probe = Buffer.from(JSON.stringify({ tag: fb.TAG, probe: true }), 'utf8');
      s.send(probe, 0, probe.length, beaconPort, '127.0.0.1');
    });
    ok(!!answer && answer.tag === fb.TAG, '问一句有人应');
    ok(!!answer && answer.port === port4, '应的时候报的是真端口（' + port4 + '）');
    ok(!!answer && answer.name === '广播测试', '应的时候带着服务主人的名字');

    // 别人家的服务问了不该应
    const stranger = await new Promise((resolve) => {
      const s = dgram.createSocket('udp4');
      const t = setTimeout(() => { try { s.close(); } catch {} resolve(null); }, 700);
      s.on('message', (buf) => { clearTimeout(t); try { s.close(); } catch {}; resolve(buf.toString()); });
      s.on('error', () => { clearTimeout(t); resolve(null); });
      const probe = Buffer.from(JSON.stringify({ tag: 'someone-else', probe: true }), 'utf8');
      s.send(probe, 0, probe.length, beaconPort, '127.0.0.1');
    });
    ok(stranger === null, '标记不对的问话不回（免得认错别人家的服务）');
    srv4.stop();

    srv2.stop();
  }

  /* ---------- 开机先干什么 ---------- */
  console.log('\n[开机自动连固定的那块板]');
  const isOwn = (u) => u === fb.DEFAULT_BOARD;
  const notOwn = () => false;
  ok(fb.DEFAULT_BOARD === 'http://172.16.51.94:47810', '固定那块板的地址写死了（' + fb.DEFAULT_BOARD + '）');
  ok(fb.DEFAULT_BOARD_HOST === 'CHINAMI-F0OA8PB', '还记着那台电脑的机器名（换 IP 也认得出）：' + fb.DEFAULT_BOARD_HOST);
  ok(fb.planBoot({ autoHost: true }, { isOwnHost: notOwn }) === 'connect',
    '第一次装、什么都没有 → 直接连固定那块板（不再自己开一块）');
  ok(fb.planBoot({ autoHost: true, url: 'http://127.0.0.1:47810' }, { isOwnHost: notOwn }) === 'connect',
    '老版本自己开过板（记着 127.0.0.1）→ 改连固定那块');
  ok(fb.planBoot({ autoHost: true, url: 'http://1.2.3.4:47810' }, { isOwnHost: notOwn }) === 'connect',
    '手动连过别的板 → 连那个（不趁人家关机自己开一块）');
  ok(fb.planBoot({ autoHost: true }, { isOwnHost: isOwn }) === 'host',
    '这台就是固定开板那台（地址对上本机网卡）→ 自己开');
  ok(fb.planBoot({ autoHost: true, noHost: true }, { isOwnHost: isOwn }) === 'none',
    '开板那台本人点过「关掉」→ 下次开机不再替他开回来');
  ok(fb.planBoot({ autoHost: true, noHost: true }, { isOwnHost: notOwn }) === 'connect',
    '别人点过「关掉」不影响我这台：该连固定那块还是连');
  ok(fb.planBoot({ autoHost: true, hostHere: true }, { isOwnHost: notOwn }) === 'host',
    '有人手动在这台点过「开板」→ 下次开机还在这台开');
  ok(fb.planBoot({ autoHost: false, url: 'http://1.2.3.4:47810' }) === 'connect', '点过「关掉」但填了地址 → 连那个');
  ok(fb.planBoot({ autoHost: false, url: '' }) === 'none', '点过「关掉」又没地址 → 什么都不做');
  ok(fb.planBoot({ autoHost: false, url: 'http://127.0.0.1:47810' }) === 'none',
    '点过「关掉」、地址是老版本留下的 127.0.0.1 → 也不去白连');
  ok(fb.planBoot(null) === 'none', '配置读不出来也不炸');
  // 判断不看「本机有没有旧数据」：老版本自动开板留下的那份不再算数
  ok(fb.planBoot({ autoHost: true }, { isOwnHost: notOwn, hasData: true }) === 'connect',
    '本机留着老版本的板数据也不自己开（固定那块板才是唯一数据源）');
  ok(fb.isLocalUrl('http://127.0.0.1:47810') && fb.isLocalUrl('http://localhost:47810'), 'isLocalUrl 认本机地址');
  ok(!fb.isLocalUrl(fb.DEFAULT_BOARD) && !fb.isLocalUrl(''), 'isLocalUrl 不把别人的地址当本机');

  /* ---------- 主进程接上了 ---------- */
  console.log('\n[主进程接线]');
  const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  for (const ch of ['whatsnew:fbState', 'whatsnew:fbAdd', 'whatsnew:fbUpdate',
    'whatsnew:fbRemove', 'whatsnew:fbDiscover', 'whatsnew:fbConnect',
    'whatsnew:fbDisconnect', 'whatsnew:fbStartHost', 'whatsnew:fbStopHost']) {
    ok(mainSrc.includes("'" + ch + "'"), ch + ' 挂上了');
  }
  ok(/require\('\.\/feedback'\)/.test(mainSrc), 'main.js 引了 feedback.js');
  ok(/feedbackBoot\(\)/.test(mainSrc), '开机时会自动接上');
  ok(/planBoot\(cfg, \{ isOwnHost: feedbackIsOwnHost \}\)/.test(mainSrc),
    '开机按 planBoot 的判断走，并且告诉它「固定那块板是不是本机」');
  ok(/function feedbackIsOwnHost/.test(mainSrc) && /lanAddresses\(\)\.includes\(host\)/.test(mainSrc),
    '判断「是不是本机」时拿本机网卡地址比（不能只认 127.0.0.1）');
  ok(/me\.toLowerCase\(\) === String\(feedback\.DEFAULT_BOARD_HOST \|\| ''\)\.toLowerCase\(\)/.test(mainSrc),
    '开板那台换了 IP 也认得出（按机器名）');
  ok(/feedback\.DEFAULT_BOARD/.test(mainSrc), '开机连的是固定那块板');
  ok(/autoHost: d\.autoHost === undefined \? true : !!d\.autoHost/.test(mainSrc),
    '没设置过就是自动连（装好打开就连固定那块）');
  ok(/hostHere: !!d\.hostHere/.test(mainSrc), '记着「有人在这台手动开过板」');
  ok(/noHost: !!d\.noHost/.test(mainSrc), '记着「开板那台本人点过关掉」');
  ok(/saveFeedbackCfg\(\{ port, name, autoHost: true, hostHere: true, noHost: false \}\)/.test(mainSrc),
    '手动开板后记住这台是服务端，并清掉之前「关掉」的意思');
  ok(/saveFeedbackCfg\(\{ url: '', hostHere: false, noHost: true \}\)/.test(mainSrc),
    '点「关掉」记成 noHost（开板那台不会下次又自己开回来）');
  ok(/stopFeedbackTimer\(\)/.test(mainSrc), '窗口关了就把定时器停掉');

  const preSrc = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
  ok(/fbAdd/.test(preSrc) && /onFbState/.test(preSrc), 'preload 里把接口暴露给页面了');

  /* ---------- 页面 ---------- */
  console.log('\n[页面]');
  const html = fs.readFileSync(path.join(ROOT, 'renderer', 'whatsnew.html'), 'utf8');
  ok(/id="wish"/.test(html), '更新日志窗口里有一块「奇思妙想组」');
  ok(!/id="tabFb"/.test(html) && !/id="paneFb"/.test(html), '不再分成两个页签（改成往下滚就到底）');
  ok(html.indexOf('id="list"') < html.indexOf('id="wish"'), '板子在更新内容下面（往下滚才看到）');
  ok(/id="fbInput"/.test(html) && /maxlength="500"/.test(html), '有输入框，长度跟服务端上限一致');
  ok(/id="fbList"/.test(html), '有留言列表');
  ok(/id="fbReplyTo"/.test(html), '有「正在回复谁」那一条');
  ok(/id="modal"/.test(html), '自己画的弹窗（Electron 里没有 window.prompt）');

  const js = fs.readFileSync(path.join(ROOT, 'renderer', 'whatsnew.js'), 'utf8');
  ok(/function renderFb/.test(js), '页面能画状态');
  ok(/function startFbEdit/.test(js) && /fbUpdate/.test(js), '能改');
  ok(/function confirmFbRemove/.test(js) && /fbRemove/.test(js), '能删（先确认一下）');
  ok(/function fbSend/.test(js) && /const parent = FB\.replyTo \|\| 0;/.test(js) && /fbAdd\(text, parent\)/.test(js),
    '能发（带不带 parent 都走同一个口）');
  ok(/function startFbReply/.test(js) && /fbReplies/.test(js), '能回复，回复挂在主楼底下画');
  ok(/rootId = it\.parent \|\| it\.id/.test(js), '回复的回复挂回主楼（只留两层）');
  ok(/canEdit/.test(js) && /canRemove/.test(js), '按钮按「能不能改 / 能不能删」来给，不是一律给');
  ok(/esc\(it\.text\)/.test(js) && /esc\(k\.text\)/.test(js), '留言和回复的正文都当外部数据转义');

  const css = fs.readFileSync(path.join(ROOT, 'renderer', 'whatsnew.css'), 'utf8');
  ok(/\.fbItem\s*\{/.test(css) && /\.fbText\s*\{/.test(css), '留言卡片有样式');
  ok(/\.fbReplies\s*\{/.test(css) && /\.fbReply\s*\{/.test(css), '回复有缩进的样式（跟主楼分得开）');
  ok(/user-select:\s*text/.test(css), '留言正文能选中复制（页面整体是禁选的）');

  /* ---------- 打包 ---------- */
  console.log('\n[打包]');
  const pkg = require(path.join(ROOT, 'package.json'));
  ok(pkg.build.files.includes('feedback.js'), '打包清单里有 feedback.js（漏了装完会报模块找不到）');

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
})().catch((err) => {
  console.log('\n✗ 测试自己挂了：' + (err && err.stack || err));
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
  process.exit(1);
});
