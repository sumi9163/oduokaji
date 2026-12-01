/* ============================================================
   二维码生成（纯 JS，不依赖任何库）
   ------------------------------------------------------------
   为什么要自己写：项目里没有二维码库，为了显示一个网址去装一个
   几十 KB 的包不值当 —— 而这东西的规则是死的，照着规范拼就行。

   只用得上最简单的一种：字节模式（网址里有小写字母，字母数字模式
   编不了），纠错等级 M（坏了约 15% 还能扫出来，手机屏反光也扛得住），
   版本 1~10 自适应（最多约 213 个字符，网址绰绰有余）。

   用法：
     const m = makeQr('https://192.168.1.5:8848/');   // { size, modules }
     modules[y][x] === true 就是黑格

   几个容易写错的地方（改之前先看）：
   1. 格式信息（纠错等级 + 掩码号）要异或 0x5412，这是规范里规定的
      反白处理，漏了的话扫码器读出来是错的格式号，整个码就废了。
   2. 数据填格子是「从右下角开始，两列一竖条，蛇形往上/往下」，
      不是从左到右一行行填。中间还要跳过第 6 列（那是定位用的竖线）。
   3. 掩码有 8 种，必须挨个试、按罚分挑最低的。固定用某一种，
      遇到某些内容会出现大片同色，扫码器认不出。
   ============================================================ */

/* ---------- 纠错等级 M 的规格表（版本 1~10） ----------
   版本 = 码的边长，公式是 17 + 4 * 版本。
   每个版本要记三样：总码字数、每个纠错块的纠错码字数、块数。 */
const TOTAL_CODEWORDS = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
const EC_PER_BLOCK_M = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const BLOCKS_M = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];

// 校正图案的中心坐标（版本 1 没有，所以是空数组）
const ALIGN_POS = [
  [], [],
  [6, 18], [6, 22], [6, 26], [6, 30],
  [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
];

/* ---------- GF(256) 乘法 ----------
   纠错码是在伽罗瓦域上算的：加减法就是异或，乘法按多项式取模。
   0x11d 是 QR 规范定的生成多项式。 */
function gfMul(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

// 生成多项式：把 (x - α^0)(x - α^1)…(x - α^(degree-1)) 乘开，存系数
function rsDivisor(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMul(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = gfMul(root, 0x02);
  }
  return result;
}

// 算余数，就是这段数据的纠错码
function rsRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift();
    result.push(0);
    for (let i = 0; i < divisor.length; i++) result[i] ^= gfMul(divisor[i], factor);
  }
  return result;
}

/* ---------- 选版本 ----------
   数据要装得下：4 位模式 + 8 位长度（版本 10 起是 16 位）+ 正文。
   装不下就往上加版本。 */
function pickVersion(byteLen) {
  for (let v = 1; v <= 10; v++) {
    const cap = TOTAL_CODEWORDS[v] - BLOCKS_M[v] * EC_PER_BLOCK_M[v];
    const headerBits = 4 + (v <= 9 ? 8 : 16);
    if (cap * 8 - headerBits >= byteLen * 8) return v;
  }
  throw new Error('内容太长了，二维码装不下（最多约 200 个字）');
}

/* ---------- 拼数据码字 ----------
   1. 模式 0100（字节模式）
   2. 长度
   3. 每个字节 8 位
   4. 结束符 0000（不够 4 位就填几位）
   5. 补到整字节
   6. 交替补 0xEC / 0x11 直到装满 */
function makeDataCodewords(bytes, version) {
  const bits = [];
  const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };

  push(0b0100, 4);
  push(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) push(b, 8);

  const capacityBits = (TOTAL_CODEWORDS[version] - BLOCKS_M[version] * EC_PER_BLOCK_M[version]) * 8;
  // 结束符最多 4 位，但装不下的部分就别加了
  push(0, Math.min(4, capacityBits - bits.length));
  // 补齐到整字节
  if (bits.length % 8 !== 0) push(0, 8 - (bits.length % 8));

  const out = [];
  for (let i = 0; i < bits.length; i += 8) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
    out.push(v);
  }

  // 交替填充字节，这是规范定死的两个值
  let pad = 0xec;
  while (out.length < capacityBits / 8) {
    out.push(pad);
    pad = pad === 0xec ? 0x11 : 0xec;
  }
  return out;
}

/* ---------- 分块 + 纠错 + 交织 ----------
   一个版本的数据要切成几块，每块单独算纠错码，
   最后按「第一块第 1 个、第二块第 1 个…」这样交错着排。
   这样某个位置被污损时，各块都坏一点，纠错能力才均衡。 */
function addErrorCorrection(data, version) {
  const numBlocks = BLOCKS_M[version];
  const ecLen = EC_PER_BLOCK_M[version];
  const divisor = rsDivisor(ecLen);
  const totalData = data.length;

  // 块长不一定整除：短块有几个、长块多一个字节
  const shortLen = Math.floor(totalData / numBlocks);
  const numShort = numBlocks - (totalData % numBlocks);

  const blocks = [];
  let off = 0;
  for (let i = 0; i < numBlocks; i++) {
    const len = shortLen + (i < numShort ? 0 : 1);
    const d = data.slice(off, off + len);
    off += len;
    blocks.push({ data: d, ec: rsRemainder(d, divisor) });
  }

  // 交错：先按列取数据，再按列取纠错码
  const out = [];
  const maxData = shortLen + 1;
  for (let i = 0; i < maxData; i++) {
    for (const b of blocks) if (i < b.data.length) out.push(b.data[i]);
  }
  for (let i = 0; i < ecLen; i++) {
    for (const b of blocks) out.push(b.ec[i]);
  }
  return out;
}

/* ---------- 画格子 ---------- */
function makeMatrix(version) {
  const size = version * 4 + 17;
  const modules = [];
  const fn = [];   // 哪些格子是「功能图案」，不能往上写数据
  for (let y = 0; y < size; y++) {
    modules.push(new Array(size).fill(false));
    fn.push(new Array(size).fill(false));
  }

  const set = (x, y, dark) => {
    modules[y][x] = !!dark;
    fn[y][x] = true;
  };

  // 三个角的回字定位图案（外圈 7x7，中间 3x3 实心）
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        set(x, y, dist !== 2 && dist !== 4);
      }
    }
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);

  /* 定时图案：第 6 行第 6 列的黑白相间，用来让扫码器对齐格子。
     只画中间那一段 —— 两头是定位图案的地盘，整行刷过去会把定位角的
     边盖掉（曾经真这么写过：码看着挺像，任何扫码器都认不出来）。 */
  for (let i = 8; i <= size - 9; i++) {
    set(i, 6, i % 2 === 0);
    set(6, i, i % 2 === 0);
  }

  // 校正图案：只有大一点的版本才有，用在被拍歪时校正变形
  const pos = ALIGN_POS[version];
  const last = pos.length - 1;
  for (let i = 0; i < pos.length; i++) {
    for (let j = 0; j < pos.length; j++) {
      // 三个角上已经有定位图案了，跳过
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) continue;
      const cx = pos[i], cy = pos[j];
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
        }
      }
    }
  }

  // 右下角那个固定黑点，规范要求
  set(8, size - 8, true);

  return { size, modules, fn, set };
}

/* 格式信息：纠错等级 + 掩码号，加 10 位校验，再异或 0x5412 */
function drawFormatInfo(m, mask) {
  const data = (0b00 << 3) | mask;   // 等级 M 的编号是 00
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const bits = ((data << 10) | rem) ^ 0x5412;
  const bit = (i) => ((bits >>> i) & 1) !== 0;
  const { size, set } = m;

  // 第一份：左上角周围
  for (let i = 0; i <= 5; i++) set(8, i, bit(i));
  set(8, 7, bit(6));
  set(8, 8, bit(7));
  set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));

  // 第二份：右上 + 左下，分散开，坏一块还有另一块
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
}

/* 版本信息：版本 7 起才有，18 位，两处各放一份 */
function drawVersionInfo(m, version) {
  if (version < 7) return;
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  const bits = (version << 12) | rem;
  const { size, set } = m;
  for (let i = 0; i < 18; i++) {
    const b = ((bits >>> i) & 1) !== 0;
    const a = size - 11 + (i % 3);
    const c = Math.floor(i / 3);
    set(a, c, b);
    set(c, a, b);
  }
}

/* 把码字按蛇形填进格子。
   从最右一列开始，两列一组，一组内先右后左，
   竖着走：偶数号列组往上，奇数号往下。第 6 列要跳过。 */
function drawCodewords(m, codewords) {
  const { size, modules, fn } = m;
  let i = 0;
  const totalBits = codewords.length * 8;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;   // 跳过定时图案那一列
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!fn[y][x] && i < totalBits) {
          modules[y][x] = ((codewords[i >>> 3] >>> (7 - (i & 7))) & 1) !== 0;
          i++;
        }
        // 数据不够时剩下的格子留白（规范要求），不用管
      }
    }
  }
}

// 8 种掩码。选对了才不会有大片同色，扫码器才好认
const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x, y) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function applyMask(m, maskIdx) {
  const { size, modules, fn } = m;
  const f = MASKS[maskIdx];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!fn[y][x] && f(x, y)) modules[y][x] = !modules[y][x];
    }
  }
}

/* 罚分：同色连成一片、2x2 方块、像定位图案的条、黑白比例失衡，都扣分。
   规范给了具体算法，照着算，挑分数最低的那种掩码。 */
function penalty(modules, size) {
  let score = 0;

  const runScore = (get) => {
    let s = 0;
    for (let a = 0; a < size; a++) {
      let run = 1;
      for (let b = 1; b < size; b++) {
        if (get(a, b) === get(a, b - 1)) {
          run++;
          if (run === 5) s += 3;
          else if (run > 5) s += 1;
        } else run = 1;
      }
    }
    return s;
  };
  score += runScore((a, b) => modules[a][b]);   // 横着
  score += runScore((a, b) => modules[b][a]);   // 竖着

  // 2x2 同色块，每块扣 3
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const c = modules[y][x];
      if (c === modules[y][x + 1] && c === modules[y + 1][x] && c === modules[y + 1][x + 1]) score += 3;
    }
  }

  // 长得像定位图案的条（1:1:3:1:1），容易被误认，扣 40
  const pat1 = [true, false, true, true, true, false, true, false, false, false, false];
  const pat2 = [false, false, false, false, true, false, true, true, true, false, true];
  const match = (arr, pat, start) => {
    for (let i = 0; i < 11; i++) if (arr[start + i] !== pat[i]) return false;
    return true;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x <= size - 11; x++) {
      const row = modules[y].slice(x, x + 11);
      if (match(row, pat1, 0) || match(row, pat2, 0)) score += 40;
      const col = [];
      for (let k = 0; k < 11; k++) col.push(modules[x + k][y]);
      if (match(col, pat1, 0) || match(col, pat2, 0)) score += 40;
    }
  }

  // 黑格比例越偏离 50% 扣得越多
  let dark = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (modules[y][x]) dark++;
  const pct = (dark * 100) / (size * size);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;

  return score;
}

/* ---------- 对外 ---------- */

/* 文字转 UTF-8 字节。
   页面里没有 Buffer（那是 Node 的东西），所以用 TextEncoder；
   它不存在的时候（老内核）退回手写编码，中文也不会变成问号。 */
function utf8Bytes(text) {
  const s = String(text);
  if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(s));
  if (typeof Buffer !== 'undefined') return Array.from(Buffer.from(s, 'utf8'));
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c >= 0xd800 && c <= 0xdbff) {
      // 代理对：两个 16 位拼成一个字
      const lo = s.charCodeAt(++i);
      const cp = 0x10000 + ((c - 0xd800) << 10) + (lo - 0xdc00);
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

// 文字 → { size, modules }。modules[y][x] === true 就是黑格
function makeQr(text) {
  const bytes = utf8Bytes(text);
  const version = pickVersion(bytes.length);

  const data = makeDataCodewords(bytes, version);
  const codewords = addErrorCorrection(data, version);

  // 八种掩码各试一遍，留罚分最低的
  let best = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const m = makeMatrix(version);
    drawFormatInfo(m, mask);
    drawVersionInfo(m, version);
    drawCodewords(m, codewords);
    applyMask(m, mask);
    drawFormatInfo(m, mask);   // 掩码会把格式信息也翻掉，重画一次盖回来

    const s = penalty(m.modules, m.size);
    if (s < bestScore) { bestScore = s; best = m; }
  }

  return { size: best.size, modules: best.modules, version };
}

// 浏览器里直接当全局函数用，测试里也能 require
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { makeQr, rsDivisor, rsRemainder, gfMul, pickVersion, MASKS, penalty };
}
