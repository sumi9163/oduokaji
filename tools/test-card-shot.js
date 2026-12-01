/* ============================================================
   图文纪要卡片 · 真截图测试
   ------------------------------------------------------------
   这一段测的是「隐藏窗口里画出来的东西，截下来是不是真有内容」。

   为什么不能只看「返回了 ok」：
   capturePage 在窗口还没画完时会返回一张全白的图，不报错。
   所以这里把 PNG 解出来逐像素数 —— 得有足够多的深色像素（文字）、
   得有不止一种颜色（配色在），宽度得对，高度得跟内容走。

   为什么用 base64 传回来再自己解：
   测试要断言的是「图上有什么」，不是「文件存到哪了」。
   解 PNG 的代码写在下面，只支持非隔行 8 位 RGB/RGBA ——
   Chromium 截出来的就是这个，别的一般用不上。

   跑法：
     node tools/test-card-shot.js                      （开发版 Electron 33）
     PAK_EXE=<Electron 44 的 electron.exe> node tools/test-card-shot.js
   ============================================================ */

const path = require('path');
const fs = require('fs');
const os = require('os');
const zlib = require('zlib');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PAK_EXE = process.env.PAK_EXE || '';
const ELECTRON = PAK_EXE || path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const IS_ELECTRON = /electron(\.exe)?$/i.test(path.basename(ELECTRON));
const ARGS = IS_ELECTRON ? ['.'] : [];
const PORT = Number(process.env.PAK_PORT || 47921);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
const ok = (c, l, d) => {
  if (c) { pass++; console.log('  ✓ ' + l); }
  else { fail++; console.log('  ✗ ' + l + (d ? '  ← ' + d : '')); }
};

/* ---------- 最小 PNG 解码 ----------
   只认 8 位、非隔行的 RGB(2) / RGBA(6)。
   Chromium 的 capturePage 给的就是这种，别的形状直接报错，
   别装作解开了。 */
function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG');

  let off = 8;
  let w = 0, h = 0, bitDepth = 0, colorType = 0, interlace = 0;
  const idat = [];

  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }

  if (bitDepth !== 8) throw new Error('只支持 8 位，实际 ' + bitDepth);
  if (interlace !== 0) throw new Error('不支持隔行');
  const ch = colorType === 2 ? 3 : colorType === 6 ? 4 : 0;
  if (!ch) throw new Error('不支持的颜色类型 ' + colorType);

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * ch;
  const out = Buffer.alloc(w * h * ch);

  // 逐行反滤波。PNG 的每行开头有一个滤波类型字节
  for (let y = 0; y < h; y++) {
    const ft = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const dst = out.subarray(y * stride, (y + 1) * stride);
    const prev = y ? out.subarray((y - 1) * stride, y * stride) : null;

    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? dst[i - ch] : 0;
      const b = prev ? prev[i] : 0;
      const c = (prev && i >= ch) ? prev[i - ch] : 0;
      let v = src[i];
      if (ft === 1) v += a;
      else if (ft === 2) v += b;
      else if (ft === 3) v += (a + b) >> 1;
      else if (ft === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
      }
      dst[i] = v & 0xff;
    }
  }
  return { w, h, ch, px: out };
}

// 像素 (x,y) 的颜色
function at(img, x, y) {
  const i = (y * img.w + x) * img.ch;
  return [img.px[i], img.px[i + 1], img.px[i + 2]];
}

// 一张图里有多少个「深色」像素（字），有多少种颜色
function stats(img) {
  let dark = 0, light = 0;
  const colors = new Set();
  // 隔几个像素采一次就够了，几百万像素全扫太慢
  const step = Math.max(1, Math.floor(Math.sqrt((img.w * img.h) / 120000)));
  for (let y = 0; y < img.h; y += step) {
    for (let x = 0; x < img.w; x += step) {
      const [r, g, b] = at(img, x, y);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum < 120) dark++;
      if (lum > 200) light++;
      colors.add((r >> 3) << 10 | (g >> 3) << 5 | (b >> 3));
    }
  }
  return { dark, light, colors: colors.size, sampled: Math.ceil(img.w / step) * Math.ceil(img.h / step) };
}

/* 某一竖条里最深的那一行的亮度 —— 用来确认「这一块真的有字」。
   从 top 扫到 bottom，返回最小亮度。全白会返回 255 附近。 */
function darkestInBand(img, top, bottom, left, right) {
  let min = 255;
  for (let y = Math.max(0, top); y < Math.min(img.h, bottom); y += 2) {
    for (let x = Math.max(0, left); x < Math.min(img.w, right); x += 2) {
      const [r, g, b] = at(img, x, y);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum < min) min = lum;
    }
  }
  return min;
}

/* ---------- 调试连接 ---------- */

async function pages(port) {
  try { return await (await fetch(`http://127.0.0.1:${port}/json`)).json(); }
  catch { return []; }
}

async function attach(port, re, timeoutMs = 40000) {
  let page = null;
  for (let i = 0; i < timeoutMs / 250; i++) {
    await sleep(250);
    const list = await pages(port);
    page = list.find((t) => t.type === 'page' && re.test(t.url));
    if (page) break;
  }
  if (!page) throw new Error('没等到页面（' + re + '）');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const send = (method, params, ms = 90000) => new Promise((res, rej) => {
    const i = ++id;
    const t = setTimeout(() => { pending.delete(i); rej(new Error('调试请求超时：' + method)); }, ms);
    pending.set(i, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  await new Promise((r) => (ws.onopen = r));
  await send('Runtime.enable');

  const evalJs = async (expr, ms = 90000) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, ms);
    if (r.result && r.result.exceptionDetails) {
      throw new Error('页面里报错：' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  return { evalJs, close: () => { try { ws.close(); } catch {} } };
}

/* ---------- 测试数据 ---------- */

function longData() {
  const points = [
    '登录页现在太旧，好几个用户反馈找不到注册入口',
    '下个版本要不要带上消息推送，产品和技术还没谈拢',
    '测试环境老挂，联调经常等半天',
    '新来的同事下周一入职，需要有人带一下',
    '客服那边说这周的投诉量翻了一倍，主要是物流慢',
  ];
  const decisions = [
    '登录改版放进下个版本，不单独发版',
    '消息推送这版先不做',
  ];
  const todos = [
    { who: '说话人1', what: '出登录改版的设计稿', when: '2026-11-20' },
    { who: '待定', what: '查一下测试环境为什么老挂', when: '时间未定' },
    { who: '说话人2', what: '安排新同事的入职培训', when: '下周' },
  ];
  return {
    title: '产品评审会',
    date: '2026-11-17 星期一',
    duration: 7500,
    sentences: 412,
    speakers: [
      { n: 1, count: 200, seconds: 3600 },
      { n: 2, count: 180, seconds: 3200 },
      { n: 3, count: 32, seconds: 700 },
    ],
    summary: '定下了下个版本的时间线，登录改版交给设计那边，消息推送这版先不做。',
    points,
    decisions,
    todos,
  };
}

/* ---------- 主流程 ---------- */

(async () => {
  const userData = path.join(os.tmpdir(), 'pak-cardshot-' + process.pid);
  fs.mkdirSync(userData, { recursive: true });

  const child = spawn(ELECTRON, [...ARGS, '--user-data-dir=' + userData, '--remote-debugging-port=' + PORT], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PAK_TEST: '1' },
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});

  let pet = null;
  try {
    pet = await attach(PORT, /index\.html/);
    ok(true, '桌宠起来了');

    console.log('\n=== 1. 一张完整的长卡片 ===');
    const r1 = await pet.evalJs(`window.pet.asrTestCardShot(${JSON.stringify(longData())})`, 120000);
    if (!r1 || !r1.ok) {
      ok(false, '截图没成功', r1 && r1.error);
      throw new Error('截图失败，后面没法测');
    }
    ok(true, `截图成功：${r1.width}×${r1.pxHeight}`);

    const png = Buffer.from(r1.png, 'base64');
    ok(png.length > 10000, 'PNG 有分量（' + (png.length / 1024).toFixed(0) + 'KB）');

    const img = decodePng(png);
    ok(img.w === 760, '图宽 760', '实际 ' + img.w);
    ok(img.h >= 400, '图比 400 高，内容真的画出来了', '实际 ' + img.h);
    ok(Math.abs(img.h - r1.pxHeight) <= 2, '解出来的高度跟回报的一致');

    const s = stats(img);
    // 一张白板大概 0 个深色像素。有字的话至少几千个
    ok(s.dark > 2000, `深色像素够多（文字在）：${s.dark} 个`);
    ok(s.colors > 20, `颜色数够多（配色在）：${s.colors} 种`);
    ok(s.light > s.sampled * 0.5, '底子是浅色的', `浅色占 ${(s.light / s.sampled * 100).toFixed(0)}%`);

    // 顶上那条渐变带：最上面几行不应该是纯白
    const top = at(img, Math.floor(img.w / 2), 3);
    ok(top[0] < 250 || top[1] < 250 || top[2] < 250,
      '顶上有一条彩色渐变带', `RGB ${top.join(',')}`);

    // 分块确认：每一段里都该有深色的字
    const bands = [
      ['标题区', 20, 120],
      ['总结块', 130, 260],
      ['讨论要点', 270, 520],
      ['说话人条', 520, 650],
      ['待办区', 650, 900],
    ];
    for (const [name, top2, bot] of bands) {
      if (bot >= img.h) continue;
      const d = darkestInBand(img, top2, bot, 30, img.w - 30);
      ok(d < 150, `${name}里有字`, `最暗 ${d.toFixed(0)}`);
    }

    console.log('\n=== 2. 内容一多，图就变高（不是截一半） ===');
    const short = {
      title: '短会',
      date: '2026-11-17 星期一',
      duration: 600,
      sentences: 12,
      speakers: [{ n: 1, count: 12, seconds: 600 }],
      summary: '就一件事。',
    };
    const r2 = await pet.evalJs(`window.pet.asrTestCardShot(${JSON.stringify(short)})`, 120000);
    ok(r2 && r2.ok, '短卡片也截出来了', r2 && r2.error);
    if (r2 && r2.ok) {
      const img2 = decodePng(Buffer.from(r2.png, 'base64'));
      ok(img2.h < img.h, `短的确实更矮：${img2.h} < ${img.h}`);
      const s2 = stats(img2);
      ok(s2.dark > 50, '短卡片上也有字', `深色 ${s2.dark}`);
    }

    console.log('\n=== 3. 超长内容：图能比屏幕还高 ===');
    // 60 条讨论，图肯定超过屏幕高度。这正是当初选 setContentSize 的原因
    const many = longData();
    many.points = Array.from({ length: 60 }, (_, i) => `第 ${i + 1} 条讨论内容，用来把卡片撑得很长很长`);
    many.todos = Array.from({ length: 20 }, (_, i) => ({
      who: '说话人' + ((i % 3) + 1),
      what: `第 ${i + 1} 件要办的事`,
      when: '2026-12-0' + ((i % 9) + 1),
    }));
    const r3 = await pet.evalJs(`window.pet.asrTestCardShot(${JSON.stringify(many)})`, 180000);
    ok(r3 && r3.ok, '超长卡片截出来了', r3 && r3.error);
    if (r3 && r3.ok) {
      const img3 = decodePng(Buffer.from(r3.png, 'base64'));
      const screenH = await pet.evalJs('window.screen.availHeight');
      ok(img3.h > 1500, `长卡片确实很长：${img3.h}px`);
      ok(img3.h > screenH, `比屏幕还高（${img3.h} > 屏幕 ${screenH}），没被截断`);
      // 最后一条待办得画出来 —— 截断了的话下面就是白的
      const bottomBand = darkestInBand(img3, img3.h - 260, img3.h - 40, 40, img3.w - 40);
      ok(bottomBand < 160, '最后一条待办画出来了（底部不是白的）', `最暗 ${bottomBand.toFixed(0)}`);
    }

    console.log('\n=== 4. 空数据不崩 ===');
    const r4 = await pet.evalJs(`window.pet.asrTestCardShot({})`, 60000);
    ok(r4 && r4.ok, '空数据也能截出图', r4 && r4.error);
    if (r4 && r4.ok) {
      const img4 = decodePng(Buffer.from(r4.png, 'base64'));
      ok(img4.w === 760, '空卡片宽度也对');
      const s4 = stats(img4);
      ok(s4.colors > 3, '空卡片也不是纯白', `${s4.colors} 种颜色`);
    }

    // 留一张给人工看
    const outDir = path.join(os.tmpdir(), 'pak-cardshot');
    fs.mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, 'card.png');
    fs.writeFileSync(outFile, Buffer.from(r1.png, 'base64'));
    console.log('\n样张：' + outFile);
  } catch (e) {
    ok(false, '测试中途出错', e.message);
  } finally {
    if (pet) pet.close();
    try { child.kill(); } catch {}
    await sleep(600);
    // Windows 上原生模块的 dll 还被进程占着，删不掉就算了，临时目录
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
    console.log('\n----------------------------------------');
    console.log(`通过 ${pass}，失败 ${fail}`);
    process.exit(fail ? 1 : 0);
  }
})();
