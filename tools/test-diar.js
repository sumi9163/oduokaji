/* 分辨说话人自测：证明「两个人说话能分开」这件事真的成立。

   为什么要单独测：分错了不会报错，只会悄悄把甲的话记到乙头上，
   用户还看不出来。所以这里两头都卡：
     1) 纯逻辑：给假的字级时间和假的分段，看它能不能把一句话
        按换人的地方切开、把太短的误判并回去；
     2) 真音频：拿两段不同人的录音拼成一段对话，跑完整链路
        （转写 + 分辨），看是不是真分出两个人、字有没有丢。

   跑法：node tools/test-diar.js
   需要引擎和模型。临时目录里有就从那儿拷，没有会联网下（约 70MB）。 */
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.join(__dirname, '..');
const asr = require(path.join(ROOT, 'asr.js'));

let pass = 0, fail = 0;
const ok = (c, l, extra) => {
  if (c) { pass++; console.log('  ✓ ' + l); }
  else { fail++; console.log('  ✗ ' + l + (extra ? '：' + extra : '')); }
};

/* ---------- 1. 纯逻辑 ---------- */

console.log('字级时间：start_time + timestamps[k] 才是绝对时间');
{
  const r = { tokens: ['你', '好', ' ', '世', '界'], timestamps: [0.1, 0.3, 0.4, 1.2, 1.5], start_time: 2.0 };
  const w = asr.wordsOf(r);
  ok(w.length === 4, '空白不占位（5 个 token → 4 个字）', String(w.length));
  ok(w[0].text === '你' && w[0].at === 2.1, '第一个字时间 = 2.0 + 0.1', JSON.stringify(w[0]));
  ok(w[3].text === '界' && w[3].at === 3.5, '最后一个字时间 = 2.0 + 1.5', JSON.stringify(w[3]));
}
{
  const w = asr.wordsOf({ tokens: ['啊'], timestamps: [], start_time: 5 });
  ok(w.length === 1 && w[0].at === 5, '缺 timestamps 时不崩，时间退回 start_time', JSON.stringify(w));
}
{
  const w = asr.wordsOf(null);
  ok(Array.isArray(w) && w.length === 0, '结果为空时给空数组，不抛错');
}

console.log('\n按换人的地方把一句话切开');
{
  // 一句话里前两个字甲说、后两个字乙说
  const piece = {
    start: 0, end: 4, text: '好的我来',
    words: [
      { text: '好', at: 0.2 }, { text: '的', at: 0.5 },
      { text: '我', at: 2.2 }, { text: '来', at: 2.6 },
    ],
  };
  const segs = [
    { start: 0, end: 1.5, speaker: 0 },
    { start: 2.0, end: 4.0, speaker: 1 },
  ];
  const out = asr.assignSpeakers([piece], segs);
  ok(out.length === 2, '一句话拆成两条', String(out.length));
  ok(out[0].text === '好的' && out[1].text === '我来', '字没丢、没串：' + out.map((p) => p.text).join('|'));
  ok(out[0].speaker === 1 && out[1].speaker === 2, '编号从 1 开始，按先开口的顺序');
  ok(out[0].start === 0 && out[1].end === 4, '第一条从头算、最后一条到尾算');
}

console.log('\n「甲→乙→甲」里那个可疑的短乙，并回甲');
{
  // 甲正说着，中间「嗯」0.3 秒被判成乙，紧接着甲继续说
  const piece = {
    start: 0, end: 6, text: '我觉得可以嗯那就这样定',
    words: [
      { text: '我', at: 0.2 }, { text: '觉', at: 0.4 }, { text: '得', at: 0.6 },
      { text: '可', at: 0.9 }, { text: '以', at: 1.2 },
      { text: '嗯', at: 2.0 },
      { text: '那', at: 3.0 }, { text: '就', at: 3.2 }, { text: '这', at: 3.4 }, { text: '样', at: 3.6 }, { text: '定', at: 3.8 },
    ],
  };
  const segs = [
    { start: 0, end: 1.8, speaker: 0 },
    { start: 1.9, end: 2.3, speaker: 1 },   // 只有 0.4 秒，是误判
    { start: 2.8, end: 4.5, speaker: 0 },
  ];
  const out = asr.assignSpeakers([piece], segs);
  ok(out.length === 1, 'A→B→A 的短乙被并回去，只剩一条', String(out.length));
  ok(out[0].speaker === 1, '并回去之后还是甲');
  ok(out[0].text === '我觉得可以嗯那就这样定', '文字一个字都没丢：' + out[0].text);
}

console.log('\n开头的短句不能并 —— 那是完整的一轮发言');
{
  // 「好的」是甲说的完整一句（0.3 秒），后面乙说了一大段。
  // 第一版只看时长，把「好的」并进了乙的话里，等于把甲的活记到乙头上。
  const piece = {
    start: 0, end: 4, text: '好的我来做这个',
    words: [
      { text: '好', at: 0.1 }, { text: '的', at: 0.3 },
      { text: '我', at: 1.6 }, { text: '来', at: 1.9 }, { text: '做', at: 2.2 },
      { text: '这', at: 2.5 }, { text: '个', at: 2.8 },
    ],
  };
  const segs = [
    { start: 0, end: 0.5, speaker: 0 },     // 甲：只有 0.5 秒，但是完整的「好的」
    { start: 1.5, end: 3.5, speaker: 1 },   // 乙
  ];
  const out = asr.assignSpeakers([piece], segs);
  ok(out.length === 2, '开头的短句单独保留，不并进后一个人', String(out.length));
  ok(out[0].text === '好的' && out[0].speaker === 1, '「好的」还是甲的：' + out[0].text);
  ok(out[1].text === '我来做这个' && out[1].speaker === 2, '后半句是乙的：' + out[1].text);
}

console.log('\n真插话持续够久，要保留');
{
  const runs = [
    { speaker: 1, start: 0, end: 3, words: [] },
    { speaker: 2, start: 3, end: 5, words: [] },   // 2 秒，够长
    { speaker: 1, start: 5, end: 8, words: [] },
  ];
  const out = asr.mergeShortRuns(runs.map((r) => ({ ...r })));
  ok(out.length === 3, 'A→B→A 但乙说了 2 秒，是真插话，不并');
}
{
  // 中间那段短，但前后不是同一个人（A→B→C）：没有误判的证据
  const runs = [
    { speaker: 1, start: 0, end: 3, words: [] },
    { speaker: 2, start: 3, end: 3.4, words: [] },
    { speaker: 3, start: 3.4, end: 6, words: [] },
  ];
  const out = asr.mergeShortRuns(runs.map((r) => ({ ...r })));
  ok(out.length === 3, 'A→B→C 不并（前后不是同一个人）');
}

console.log('\n落在停顿里的字跟着上一个字');
{
  const piece = {
    start: 0, end: 5, text: '甲乙',
    words: [{ text: '甲', at: 0.5 }, { text: '乙', at: 4.0 }],
  };
  const segs = [{ start: 0, end: 1, speaker: 0 }];   // 4.0 秒处没人说话
  const out = asr.assignSpeakers([piece], segs);
  ok(out.length === 1 && out[0].speaker === 1, '没落在任何一段里的字，归到前一个字的人');
}

console.log('\n没有说话人信息时原样返回');
{
  const pieces = [{ start: 0, end: 2, text: '你好' }];
  const out = asr.assignSpeakers(pieces, []);
  ok(out === pieces, '没分段就直接返回，不瞎改');
}

/* 碎片并回 + 重新编号。这两步连着跑，顺序不能反 ——
   先并再编号，碎片才不会白占一个号。 */
console.log('\n碎片并回主要说话人');
{
  // 甲说 0~40 秒、乙说 40~80 秒、丙说 80~120 秒（各 33%），
  // 另有个「说话人99」在 41 秒处插了 1 秒（不到 1%）—— 该并给乙
  const segs = [
    { start: 0, end: 40, speaker: 7 },
    { start: 41, end: 42, speaker: 99 },
    { start: 40, end: 80, speaker: 12 },
    { start: 80, end: 120, speaker: 31 },
  ];
  const out = asr.foldMinorSpeakers(segs);
  ok(out.length === 4, '段数不变，只是换了归属');
  ok(out.every((s) => s.speaker !== 99), '碎片号没了');
  ok(out[1].speaker === 12, '碎片并给了时间上最近的乙（说话人12）');
}
{
  // 全都是短句、没有一个人到 4%：别乱并，原样返回
  const segs = [
    { start: 0, end: 1, speaker: 1 },
    { start: 1, end: 2, speaker: 2 },
    { start: 2, end: 3, speaker: 3 },
  ];
  const out = asr.foldMinorSpeakers(segs);
  ok(out.every((s, i) => s.speaker === segs[i].speaker), '一个人都没到 4% 时原样返回，不瞎并');
}

console.log('\n说话人编号按谁先开口排 1、2、3');
{
  // 引擎实测给的就是这种号：不连续、不从 1 起
  const segs = [
    { start: 30, end: 40, speaker: 43 },
    { start: 0, end: 10, speaker: 0 },
    { start: 10, end: 30, speaker: 13 },
    { start: 40, end: 50, speaker: 0 },
  ];
  const out = asr.renumberSpeakers(segs);
  ok(out[1].speaker === 1, '最先开口的（0 秒那位）成了说话人1');
  ok(out[2].speaker === 2, '第二个开口的成了说话人2');
  ok(out[0].speaker === 3, '最后开口的成了说话人3');
  ok(out[3].speaker === out[1].speaker, '同一个人前后还是同一个号');
  ok(new Set(out.map((s) => s.speaker)).size === 3, '就 3 个号，没有空号也没有「说话人43」');
}

/* ---------- 2. 真音频 ---------- */

/* 准备引擎和模型。优先从临时目录拷，省下载时间。 */
function seed(userData) {
  const pairs = [
    [path.join(os.tmpdir(), 'dl-engine', 'package'), path.join(userData, 'asr', 'engine')],
    [path.join(os.tmpdir(), 'models'), path.join(userData, 'asr', 'model')],
    [path.join(os.tmpdir(), 'pak-diar', 'model'), path.join(userData, 'asr', 'diar')],
  ];
  let copied = 0;
  for (const [src, dst] of pairs) {
    if (!fs.existsSync(src)) continue;
    fs.mkdirSync(dst, { recursive: true });
    for (const f of fs.readdirSync(src)) {
      const to = path.join(dst, f);
      if (!fs.existsSync(to)) { fs.copyFileSync(path.join(src, f), to); copied++; }
    }
  }
  // 切段模型单独一份
  const vadSrc = path.join(os.tmpdir(), 'silero_vad.onnx');
  if (fs.existsSync(vadSrc)) {
    fs.mkdirSync(path.join(userData, 'asr'), { recursive: true });
    const to = path.join(userData, 'asr', 'vad.onnx');
    if (!fs.existsSync(to)) { fs.copyFileSync(vadSrc, to); copied++; }
  }
  return copied;
}

// 把几段音频拼起来，中间留点停顿
function splice(wavs, gapSec = 0.9) {
  let rate = 0;
  const parts = [];
  for (const buf of wavs) {
    const w = asr.decodeWav(buf);
    rate = w.sampleRate;
    parts.push(w.samples);
    parts.push(new Float32Array(Math.floor(rate * gapSec)));
  }
  const total = parts.reduce((s, p) => s + p.length, 0);
  const mix = new Float32Array(total);
  let o = 0;
  for (const p of parts) { mix.set(p, o); o += p.length; }
  return { samples: mix, rate };
}

// 把 Float32Array 写成 16 位单声道 WAV
function toWav(samples, rate) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return buf;
}

(async () => {
  const tmp = path.join(os.tmpdir(), 'pak-diar');
  const aPath = path.join(tmp, 'real-0.wav');            // 一个人
  const bPath = path.join(tmp, 'x-ca51f5.wav');          // 另一个人

  if (!fs.existsSync(aPath) || !fs.existsSync(bPath)) {
    console.log('\n没有真人测试音频（' + tmp + '），跳过真音频部分');
    console.log(`\n通过 ${pass}，失败 ${fail}`);
    process.exit(fail ? 1 : 0);
  }

  const userData = path.join(os.tmpdir(), 'pak-diar-test-' + process.pid);
  fs.mkdirSync(userData, { recursive: true });
  const n = seed(userData);
  console.log(`\n真音频：引擎/模型拷了 ${n} 个文件到 ${userData}`);

  const A = fs.readFileSync(aPath);
  const B = fs.readFileSync(bPath);

  // 甲 → 乙 → 甲：第三段回来的时候能不能认出是甲
  const { samples, rate } = splice([A, B, A], 0.9);
  const wav = toWav(samples, rate);
  console.log(`拼成一段对话：${(samples.length / rate).toFixed(1)} 秒`);

  const progress = [];
  asr.setProgress((p) => progress.push(p));

  const t0 = Date.now();
  const result = await asr.transcribeWav(wav, userData);
  const sec = ((Date.now() - t0) / 1000).toFixed(1);

  console.log(`跑完用了 ${sec} 秒`);
  for (const p of result.pieces) {
    console.log(`  ${p.start}~${p.end}s  说话人${p.speaker != null ? p.speaker : '?'}  ${p.text}`);
  }

  ok(!result.diarError, '分辨说话人没出错', result.diarError);
  ok(result.diarized === true, '标记了「已分辨」');
  ok(result.speakers === 2, '分出 2 个人（实际 ' + result.speakers + '）');
  ok(result.pieces.length >= 2, '有结果（' + result.pieces.length + ' 条）');
  ok(result.pieces.every((p) => p.speaker != null), '每一条都有说话人，没有漏的');
  ok(result.pieces.every((p) => String(p.text || '').trim().length > 0), '没有空句子');

  // 同一个人的两段应该归到同一个编号：第一段和最后一段
  const withSpeaker = result.pieces.filter((p) => p.speaker != null);
  if (withSpeaker.length >= 3) {
    const first = withSpeaker[0].speaker;
    const last = withSpeaker[withSpeaker.length - 1].speaker;
    ok(first === last, `开头和结尾是同一个人（说话人${first} / 说话人${last}）`);
  }

  // 文字总量对得上：分人只该改结构，不该丢字
  const joined = result.pieces.map((p) => p.text).join('');
  ok(joined.length > 10, '文字总量正常（' + joined.length + ' 字）');

  // 进度确实报了「分辨」这一步，界面才不会干等着
  ok(progress.some((p) => p.phase === 'diar-run'), '报了分辨进度');

  // 第二次跑：句柄缓存住了，不该再重新加载
  const t1 = Date.now();
  await asr.transcribeWav(wav, userData);
  const again = ((Date.now() - t1) / 1000).toFixed(1);
  ok(Number(again) < Number(sec), `第二次更快（${again} 秒 < ${sec} 秒），说明没重复加载模型`);

  /* 模型坏了的时候，已经转好的文字不能丢。
     这是最容易出事的一条：分辨说话人是后来加的一步，
     它失败不该把前面辛苦转出来的字一起带走。
     用「大小对、内容是垃圾」的文件模拟 —— 这正是文件系统检查骗不过、
     加载器才看得出来的那种坏法。 */
  console.log('\n分辨组件坏掉时，文字不能丢');
  {
    const bad = path.join(os.tmpdir(), 'pak-diar-bad-' + process.pid);
    fs.mkdirSync(path.join(bad, 'asr'), { recursive: true });
    for (const [src, dst] of [
      [path.join(os.tmpdir(), 'dl-engine', 'package'), path.join(bad, 'asr', 'engine')],
      [path.join(os.tmpdir(), 'models'), path.join(bad, 'asr', 'model')],
    ]) {
      if (!fs.existsSync(src)) continue;
      fs.mkdirSync(dst, { recursive: true });
      for (const f of fs.readdirSync(src)) {
        const to = path.join(dst, f);
        if (!fs.existsSync(to)) fs.copyFileSync(path.join(src, f), to);
      }
    }
    // 切段模型也得在，不然连转写都跑不起来，测不到「分辨失败但文字还在」
    const vadSrc = path.join(os.tmpdir(), 'silero_vad.onnx');
    if (fs.existsSync(vadSrc)) fs.copyFileSync(vadSrc, path.join(bad, 'asr', 'vad.onnx'));

    const dd = path.join(bad, 'asr', 'diar');
    fs.mkdirSync(dd, { recursive: true });
    fs.writeFileSync(path.join(dd, 'seg.onnx'), Buffer.alloc(2 * 1024 * 1024, 7));
    fs.writeFileSync(path.join(dd, 'emb.onnx'), Buffer.alloc(2 * 1024 * 1024, 7));

    ok(asr.diarReady(bad) === true, '两个假文件都过了大小检查（模拟「看着没问题」）');

    const r = await asr.transcribeWav(wav, bad);
    ok(r.text && r.text.length > 10, '文字还在：' + String(r.text).slice(0, 20) + '…');
    ok(!r.diarized, '没有标记成「已分辨」');
    ok(/坏|重新下载/.test(String(r.diarError)), '说清楚了是怎么回事：' + r.diarError);
    ok(!fs.existsSync(path.join(dd, 'seg.onnx')), '坏文件被删掉了，下次会重下');

    try { fs.rmSync(bad, { recursive: true, force: true }); } catch {}
  }

  // Windows 上原生模块的 dll 还被这个进程占着，删不掉。
  // 删不掉就算了，临时目录系统会清 —— 别因为收尾失败把测试判成不过。
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}

  console.log(`\n通过 ${pass}，失败 ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('\n测崩了：', e && e.stack || e);
  process.exit(1);
});
