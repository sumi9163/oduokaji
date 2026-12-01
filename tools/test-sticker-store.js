/* 表情包存取（不碰界面，直接测 stickers.js）：
   加、去重、读、删、上限、坏文件不崩。
   跑法：node tools/test-sticker-store.js */
const path = require('path');
const fs = require('fs');
const os = require('os');
const st = require('../stickers');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
// 换一个字节就是另一张图，用来测去重
const PNG2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFhQGAhKmMIQAAAABJRU5ErkJggg==';
const THUMB = 'data:image/webp;base64,AAAA';

const tag = 'pak-stk-store-' + process.pid;
const dir = path.join(os.tmpdir(), tag);
const idx = path.join(dir, 'pet-stickers.json');

try {
  fs.mkdirSync(dir, { recursive: true });

  ok(st.readList(idx).length === 0, '一开始是空的');

  const a = st.addSticker(dir, idx, { dataUrl: PNG, thumb: THUMB, name: '笑', w: 240, h: 240 });
  ok(a.ok && a.list.length === 1, '加一张能加进去');
  ok(a.entry && a.entry.ext === 'png', '扩展名认对了');
  ok(a.entry && a.entry.w === 240 && a.entry.h === 240, '宽高记下来了');
  ok(a.entry && a.entry.thumb === THUMB, '缩略图留下了');
  ok(fs.readdirSync(dir).filter((f) => /^[0-9a-f]{16}\.png$/.test(f)).length === 1, '图片文件按 id 命名存好了');

  const b = st.addSticker(dir, idx, { dataUrl: PNG, thumb: THUMB, name: '重名' });
  ok(b.ok && b.duplicated === true, '同一张图再存一次会被认出来');
  ok(b.list.length === 1, '重复的不会存成两张');

  const c = st.addSticker(dir, idx, { dataUrl: PNG2, thumb: THUMB, name: '哭' });
  ok(c.ok && c.list.length === 2, '不同的图能存第二张');
  ok(c.list[0].name === '哭', '新加的排在最前面');

  // 缩略图太大 / 格式不对 → 丢掉，但不影响这张表情本身
  const d = st.addSticker(dir, idx, { dataUrl: PNG2, thumb: 'data:image/svg+xml;base64,AAAA', name: 'x' });
  ok(d.ok && d.duplicated === true, '缩略图不合规的那张还是按重复处理');
  const big = st.addSticker(dir, idx, { dataUrl: PNG2, thumb: 'data:image/png;base64,' + 'A'.repeat(40000), name: 'y' });
  ok(big.ok && big.duplicated === true, '超大缩略图不会把索引撑爆（还是认成同一张）');

  const r = st.readSticker(dir, idx, c.entry.id);
  ok(r.ok && r.dataUrl === PNG2, '读回来就是当初存的那张');
  ok(r.entry && r.entry.name === '哭', '连名字一起回来');

  const t = st.touchSticker(idx, a.entry.id);
  ok(t[0].id === a.entry.id, '用过的那张挪到最前面');

  const del = st.removeSticker(dir, idx, a.entry.id);
  ok(del.ok && del.list.length === 1, '删掉一张');
  ok(!fs.readdirSync(dir).some((f) => f.startsWith(a.entry.id)), '文件也一起删了');

  // 不是图片的、太小的、乱来的，一律不收
  ok(!st.addSticker(dir, idx, { dataUrl: 'hello' }).ok, '不是图片的不收');
  ok(!st.addSticker(dir, idx, { dataUrl: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' }).ok, 'gif 不收');
  ok(!st.addSticker(dir, idx, { dataUrl: 'data:image/png;base64,!!!!' }).ok, '坏 base64 不收');

  // 索引被手改坏了：读出来当空的，不能崩
  fs.writeFileSync(idx, '{这不是 json');
  ok(st.readList(idx).length === 0, '索引文件坏了也不会崩，当成空的');

  // 记录里混进怪东西：对不上的整条丢掉，好的留下
  fs.writeFileSync(idx, JSON.stringify({ list: [
    { id: 'nothex', ext: 'png' },
    { id: '0123456789abcdef', ext: 'exe' },
    { id: 'fedcba9876543210', ext: 'png', name: '好的' },
    'string',
    null,
  ] }));
  const clean = st.readList(idx);
  ok(clean.length === 1 && clean[0].name === '好的', '混进来的坏记录被筛掉，好记录还在');

  // 读一张已经被删掉的
  const miss = st.readSticker(dir, idx, 'aaaaaaaaaaaaaaaa');
  ok(!miss.ok && !!miss.error, '读不存在的表情会好好报错');

  // 超过上限：老的连文件一起清掉。
  // 前面手改索引把真实记录抹了，硬盘上会留个孤儿文件，先扫干净再测上限。
  fs.writeFileSync(idx, JSON.stringify({ list: [] }));
  for (const f of fs.readdirSync(dir)) {
    if (/^[0-9a-f]{16}\./.test(f)) fs.unlinkSync(path.join(dir, f));
  }
  for (let i = 0; i < st.MAX_STICKERS + 5; i++) {
    const u = 'data:image/png;base64,' + Buffer.from(
      Buffer.concat([Buffer.from(PNG.split(',')[1], 'base64'), Buffer.from([i & 255])])
    ).toString('base64');
    st.addSticker(dir, idx, { dataUrl: u, thumb: '', name: 'n' + i });
  }
  const list = st.readList(idx);
  ok(list.length === st.MAX_STICKERS, `最多只留 ${st.MAX_STICKERS} 张（现在 ${list.length}）`);
  const files = fs.readdirSync(dir).filter((f) => /^[0-9a-f]{16}\./.test(f));
  ok(files.length === st.MAX_STICKERS, `超出上限的文件也清掉了（剩 ${files.length} 个）`);
  ok(list[0].name === 'n' + (st.MAX_STICKERS + 4), '最新的那张在最前面');
} finally {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
