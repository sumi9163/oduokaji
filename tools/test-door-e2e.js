/* 整条路的真机验证：在同一台机器上真开两扇门、真走局域网广播，验证「不用聊天室也能串门」。
   跑法：node tools/test-door-e2e.js */
const identity = require('../identity');
const door = require('../visitdoor');
const friends = require('../friends');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function ok(c, l) { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } }

(async () => {
  const idA = identity.generate();
  const idB = identity.generate();

  // 两个人的好友本：各自记着对方的名字 + 公钥（这是加好友时从聊天室拿的）
  const bookA = friends.blankBook();
  const bookB = friends.blankBook();
  friends.mergeRoomFriends(bookA, [{ name: '乙', key: idB.pub }], 'http://x', 1);
  friends.mergeRoomFriends(bookB, [{ name: '甲', key: idA.pub }], 'http://x', 1);

  const keyOf = (book) => (name, pub) => {
    const e = friends.get(book, name);
    if (!e || !e.key) return '';
    return e.key === pub ? e.key : '';
  };

  const gotB = [];
  const doorA = new door.PetDoor({ me: { name: '甲', pub: idA.pub, priv: idA.priv }, friendKey: keyOf(bookA), port: 47851 });
  const doorB = new door.PetDoor({
    me: { name: '乙', pub: idB.pub, priv: idB.priv },
    friendKey: keyOf(bookB),
    port: 47852,
    onVisit: (v) => {
      gotB.push(v);
      if (v.addr && v.door) friends.rememberAddress(bookB, v.from, v.addr, v.door);
      return { ok: true };
    },
  });
  const pA = await doorA.start();
  const pB = await doorB.start();
  console.log(`甲的门 ${pA}，乙的门 ${pB}`);

  // 两边都在喊话（用同一个广播端口，模拟同一个局域网）
  const presA = new door.PetPresence({
    me: { name: '甲', pub: idA.pub, priv: idA.priv },
    port: 47862,
    onShout: (raw, rinfo) => {
      const r = door.checkShout(raw, { friendKey: keyOf(bookA) });
      if (r.ok) friends.rememberAddress(bookA, r.name, rinfo.address, r.port);
    },
  });
  const presB = new door.PetPresence({
    me: { name: '乙', pub: idB.pub, priv: idB.priv },
    port: 47862,
    onShout: (raw, rinfo) => {
      const r = door.checkShout(raw, { friendKey: keyOf(bookB) });
      if (r.ok) friends.rememberAddress(bookB, r.name, rinfo.address, r.port);
    },
  });
  presA.setDoorPort(pA);
  presB.setDoorPort(pB);
  presA.start();
  presB.start();

  // 等一轮喊话 + 收包
  await sleep(1500);

  const eB = friends.get(bookA, '乙');
  console.log('甲这边记到的乙的门牌：', eB && eB.addr, eB && eB.port, '新鲜：', !!(eB && Date.now() - eB.addrAt < 45000));
  const freshB = !!(eB && eB.addr && eB.port && Date.now() - eB.addrAt < friends.ADDR_FRESH_MS);
  ok(freshB, '甲听见了乙的喊话，记下了门牌（不用开聊天室）');

  if (freshB) {
    // 甲直接敲乙的门，递一张宠物名片
    const env = door.makeVisit({
      from: '甲', to: '乙', kind: 'send',
      pet: { species: 'cat', variant: 'orange', name: '小橘', level: 5, stage: 2, mood: 'happy' },
      at: Date.now(), nonce: 'e2e-nonce-000001', door: pA, pub: idA.pub, priv: idA.priv,
    });
    const r = await door.knock(eB.addr, eB.port, env);
    ok(r.ok === true, '甲直接敲开了乙的门');
    ok(gotB.length === 1 && gotB[0].from === '甲', '乙收到了，知道是甲家的');
    ok(gotB[0].pet && gotB[0].pet.name === '小橘', '宠物名片收到了');
    const eA = friends.get(bookB, '甲');
    ok(!!(eA && eA.addr && eA.port === pA), '乙顺手记下了甲的门牌（以后能直接敲回去）');

    // 乙把自己的宠物送过去（同一方向，不是把甲家的拽过来）
    if (eA && eA.addr) {
      const back = door.makeVisit({
        from: '乙', to: '甲', kind: 'send',
        pet: { species: 'dog', variant: 'shiba', name: '旺财', level: 3, stage: 1, mood: 'happy' },
        at: Date.now(), nonce: 'e2e-nonce-000002', door: pB, pub: idB.pub, priv: idB.priv,
      });
      const r2 = await door.knock(eA.addr, eA.port, back);
      ok(r2.ok === true, '乙能反向敲回甲家（送自己家的宠物过去）');
    }

    // poke：甲在乙家那只身上做了点什么，捎句话过去。不带宠物，只带 { act, name }
    {
      const poke = door.makeVisit({
        from: '甲', to: '乙', kind: 'poke',
        pet: { act: 'beat', name: '旺财' },
        at: Date.now(), nonce: 'e2e-nonce-poke01', door: pA, pub: idA.pub, priv: idA.priv,
      });
      const rp = await door.knock(eB.addr, eB.port, poke);
      ok(rp.ok === true, '「揍了一顿」这句话敲得进乙家');
      const got = gotB[gotB.length - 1];
      ok(got && got.kind === 'poke' && got.pet && got.pet.act === 'beat', '乙收到了：动了哪只、做了什么');
      ok(got && got.pet.name === '旺财', '捎过来的话里带着是哪只');
    }

    // 「把对方家的宠物叫过来」这个动作，签名过了也不认
    {
      const bad = door.makeVisit({
        from: '甲', to: '乙', kind: 'call', pet: null,
        at: Date.now(), nonce: 'e2e-nonce-call01', door: pA, pub: idA.pub, priv: idA.priv,
      });
      const r3 = await door.knock(eB.addr, eB.port, bad);
      ok(r3.ok === false, '老版本那种「叫对方送过来」的请求，门不认');
      // 到此为止乙家只该收到两条：甲送来的宠物 + 那句 poke
      ok(gotB.length === 2, '它没有让乙家多出任何一只宠物');
    }
  }

  // 冒充：路人拿自己的钥匙冒名敲乙的门
  const evil = identity.generate();
  const fake = door.makeVisit({
    from: '甲', to: '乙', kind: 'send',
    pet: { species: 'dino', variant: 'trex', name: '冒名的' },
    at: Date.now(), nonce: 'e2e-nonce-evil01', door: 47851, pub: evil.pub, priv: evil.priv,
  });
  const rf = await door.knock('127.0.0.1', pB, fake);
  ok(rf.ok === false, '冒名的敲不开乙的门');
  ok(gotB.length === 2, '冒名的宠物没进来');

  presA.stop(); presB.stop(); doorA.stop(); doorB.stop();
  console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
  process.exitCode = fail ? 1 : 0;
  await sleep(300);   // 让关掉的 socket 收个尾，硬退会让 libuv 在 Windows 上报一句假错
})();
