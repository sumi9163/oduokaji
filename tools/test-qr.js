/* 二维码自测：证明「画出来的码真能扫」。
   ------------------------------------------------------------
   为什么需要这个：二维码画错了不会报错，只会「看着像」。第一版就栽过 ——
   定时图案整行刷过去，把三个定位角的边盖掉了，码长得挺正经，
   任何扫码器都认不出来。所以这里做三件事：

   1) 结构检查：三个定位角、定时图案、格式信息位，按规范逐个对；
   2) 往返解码：把码读回来，跟原文一字不差（填格顺序 / 掩码 / 纠错块 /
      交织，任何一处写错都读不回来）；
   3) 纠错码合法性：RS 码字代入生成多项式的根应该全 0。

   第 2 项用的是跟生成器同一套格子布局，所以它自己发现不了
   「布局本身写错」。第 1 项就是为了补这个洞。
   另外当初还用第三方库 jsQR 独立扫过一遍（8/8 通过），
   那个库没进项目 —— 这里不留依赖。

   跑法：node tools/test-qr.js
   ============================================================ */

const { makeQr, MASKS, rsDivisor, rsRemainder, gfMul } = require('../renderer/qr');

let pass = 0, fail = 0;
const ok = (c, l, extra) => {
  if (c) { pass++; console.log('  ✓ ' + l); }
  else { fail++; console.log('  ✗ ' + l + (extra ? '：' + extra : '')); }
};

/* ---------- 规格表（跟生成器里的同一套，故意抄一份） ---------- */
const TOTAL = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
const EC = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const ALIGN = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

/* ---------- 结构检查 ---------- */
function checkStructure(qr) {
  const { size, modules } = qr;
  const errs = [];

  // 三个角的回字：外圈黑、第二圈白、正中 3x3 黑
  for (const [cx, cy] of [[0, 0], [size - 7, 0], [0, size - 7]]) {
    for (let y = 0; y < 7; y++) {
      for (let x = 0; x < 7; x++) {
        const d = Math.max(Math.abs(x - 3), Math.abs(y - 3));
        const want = d !== 2 && d !== 4;
        if (modules[cy + y][cx + x] !== want) errs.push(`定位角(${cx},${cy}) 内 (${x},${y}) 应为${want ? '黑' : '白'}`);
      }
    }
  }

  // 定时图案：第 6 行 / 第 6 列中间那段必须严格黑白相间
  for (let i = 8; i <= size - 9; i++) {
    const want = i % 2 === 0;
    if (modules[6][i] !== want) errs.push(`定时行 (${i},6)`);
    if (modules[i][6] !== want) errs.push(`定时列 (6,${i})`);
  }

  // 格式信息必须能读出一个合法的掩码号（0~7），并且纠错等级是 M(00)
  const fmt = readFormat(modules, size);
  if (fmt.mask < 0 || fmt.mask > 7) errs.push('掩码号不合法');
  if (fmt.ecLevel !== 0) errs.push('纠错等级不是 M');

  return errs;
}

/* ---------- 反向解码 ---------- */
function buildFn(version) {
  const size = version * 4 + 17;
  const fn = [];
  for (let y = 0; y < size; y++) fn.push(new Array(size).fill(false));
  const mark = (x, y) => { if (x >= 0 && y >= 0 && x < size && y < size) fn[y][x] = true; };

  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) mark(cx + dx, cy + dy);
  }
  for (let i = 0; i < size; i++) { mark(6, i); mark(i, 6); }

  const pos = ALIGN[version];
  const last = pos.length - 1;
  for (let i = 0; i < pos.length; i++) for (let j = 0; j < pos.length; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) mark(pos[i] + dx, pos[j] + dy);
  }
  mark(8, size - 8);
  for (let i = 0; i <= 8; i++) { mark(8, i); mark(i, 8); }
  for (let i = 0; i < 8; i++) mark(size - 1 - i, 8);
  for (let i = 0; i < 7; i++) mark(8, size - 1 - i);
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      mark(size - 11 + (i % 3), Math.floor(i / 3));
      mark(Math.floor(i / 3), size - 11 + (i % 3));
    }
  }
  return { size, fn };
}

function readFormat(mods, size) {
  let bits = 0;
  const coords = [];
  for (let i = 0; i <= 5; i++) coords.push([8, i]);
  coords.push([8, 7], [8, 8], [7, 8]);
  for (let i = 9; i < 15; i++) coords.push([14 - i, 8]);
  coords.forEach(([x, y], i) => { bits |= (mods[y][x] ? 1 : 0) << i; });

  const data = (bits ^ 0x5412) >>> 10;
  return { ecLevel: (data >>> 3) & 3, mask: data & 7 };
}

function decode(qr) {
  const { size, modules } = qr;
  const version = (size - 17) / 4;
  const { fn } = buildFn(version);
  const { mask } = readFormat(modules, size);

  const mods = modules.map((r) => r.slice());
  const f = MASKS[mask];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (!fn[y][x] && f(x, y)) mods[y][x] = !mods[y][x];
  }

  const bits = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const up = ((right + 1) & 2) === 0;
        const y = up ? size - 1 - vert : vert;
        if (!fn[y][x]) bits.push(mods[y][x] ? 1 : 0);
      }
    }
  }

  const totalCodewords = TOTAL[version];
  const codewords = [];
  for (let i = 0; i + 8 <= bits.length && codewords.length < totalCodewords; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    codewords.push(v);
  }

  const numBlocks = BLOCKS[version];
  const ecLen = EC[version];
  const totalData = totalCodewords - numBlocks * ecLen;
  const shortLen = Math.floor(totalData / numBlocks);
  const numShort = numBlocks - (totalData % numBlocks);
  const lens = [];
  for (let i = 0; i < numBlocks; i++) lens.push(shortLen + (i < numShort ? 0 : 1));

  const blocks = lens.map(() => []);
  let idx = 0;
  for (let i = 0; i < shortLen + 1; i++) {
    for (let b = 0; b < numBlocks; b++) if (i < lens[b]) blocks[b].push(codewords[idx++]);
  }
  const data = [];
  for (const b of blocks) data.push(...b);

  let bitpos = 0;
  const readBits = (n) => {
    let v = 0;
    for (let i = 0; i < n; i++) {
      v = (v << 1) | ((data[bitpos >> 3] >> (7 - (bitpos & 7))) & 1);
      bitpos++;
    }
    return v;
  };
  const mode = readBits(4);
  if (mode !== 0b0100) throw new Error('模式不是字节模式');
  const len = readBits(version <= 9 ? 8 : 16);
  const bytes = [];
  for (let i = 0; i < len; i++) bytes.push(readBits(8));

  return { text: Buffer.from(bytes).toString('utf8'), version, mask };
}

/* ---------- 开始 ---------- */

const CASES = [
  'https://192.168.1.50:47830/?t=' + 'e'.repeat(32),
  'https://172.16.51.94:47830/?t=' + '5'.repeat(32),
  'a',
  'https://192.168.100.200:18848/phone/record',
  'https://172.31.255.254:47830/?t=' + 'x'.repeat(32),
  '会议纪要 https://192.168.1.5:47830/',
  'https://192.168.0.1:47830/',
  'https://10.10.4.5:47830/?t=' + 'a'.repeat(32),
  'https://127.0.0.1:47830/?t=' + 'c'.repeat(32),
  'https://192.168.1.50:47830/phone?room=' + 'a'.repeat(120),   // 长内容，版本 7+
];

console.log('结构检查（定位角 / 定时图案 / 格式信息）');
for (const t of CASES) {
  const q = makeQr(t);
  const errs = checkStructure(q);
  ok(!errs.length, `版本${q.version} 结构完整（${t.slice(0, 24)}…）`, errs.slice(0, 2).join('；'));
}

console.log('\n往返解码（画出来再读回去，一字不差）');
const masks = new Set();
for (const t of CASES) {
  try {
    const q = makeQr(t);
    const d = decode(q);
    masks.add(d.mask);
    ok(d.text === t, `版本${q.version} 掩码${d.mask}（${t.length} 字符）`, d.text === t ? '' : '读回 ' + JSON.stringify(d.text));
  } catch (e) {
    ok(false, JSON.stringify(t.slice(0, 30)), e.message);
  }
}
ok(masks.size >= 3, `掩码不是固定一种（用到 ${masks.size} 种：${[...masks].sort().join(',')}）`);

console.log('\n纠错码合法性（RS 码字代入生成多项式的根应为 0）');
for (const ver of [1, 3, 5, 7, 10]) {
  const ecLen = EC[ver];
  const div = rsDivisor(ecLen);
  const totalData = TOTAL[ver] - BLOCKS[ver] * ecLen;
  const data = [];
  for (let i = 0; i < totalData; i++) data.push((i * 37 + ver * 13) & 0xff);
  const code = data.concat(rsRemainder(data, div));

  let allZero = true;
  for (let i = 0; i < ecLen; i++) {
    let alpha = 1;
    for (let k = 0; k < i; k++) alpha = gfMul(alpha, 2);
    let s = 0;
    for (const c of code) s = gfMul(s, alpha) ^ c;
    if (s !== 0) allZero = false;
  }
  ok(allZero, `版本${ver} 纠错码 ${ecLen} 字合法`);

  // 改坏一个字节应该能被发现
  const broken = code.slice();
  broken[2] ^= 0x01;
  let caught = false;
  for (let i = 0; i < ecLen; i++) {
    let alpha = 1;
    for (let k = 0; k < i; k++) alpha = gfMul(alpha, 2);
    let s = 0;
    for (const c of broken) s = gfMul(s, alpha) ^ c;
    if (s !== 0) caught = true;
  }
  ok(caught, `版本${ver} 改坏一个字节会被发现`);
}

console.log('\n内容太长时明确报错，不画半个码');
{
  let threw = false;
  try { makeQr('x'.repeat(400)); } catch (e) { threw = /太长/.test(e.message); }
  ok(threw, '超长内容会拒绝');
}

console.log(`\n通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
