/* 转写准确率自测：用一段「原文已知」的录音算字错率。
   ------------------------------------------------------------
   为什么这么测：讯飞听见的转写要登录才能用，没法把同一段音频丢给它做
   真 A/B。所以换个能复现的办法 —— 拿一段**我们知道每个字是什么**的
   普通话录音，喂给我们自己的引擎，数它错了几个字。
   讯飞对外说「音质清晰、发音标准的普通话，准确率最高达 98%」，
   那就是说这类音频上它字错率约 2%。我们拿同样的音频量一遍，
   就知道自己在这条基准线上差多少。

   音频从哪来：Windows 自带的语音合成（Microsoft Huihui，中文普通话）。
   合成音没有口音、没有背景噪音、没有混响，正好对应它宣传里的
   「音质清晰、发音标准」。这是对**最理想情况**的测量，不是真实会议。

   字错率怎么算：把原文和结果都按字切（去掉标点、空白），
   用编辑距离算「改一个字算一次」，再除以原文字数。
   替换 / 漏字 / 多字都算一次 —— 这是 ASR 的标准算法（CER）。

   跑法：node tools/bench-asr-accuracy.js
   需要临时目录里有引擎、模型和切段模型（tools/test-asr.js 那套），没有会提示。 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TMP = os.tmpdir();
const ENGINE = path.join(TMP, 'dl-engine', 'package');
const MODEL = path.join(TMP, 'models');

/* 测试文本：会议室里真实会出现的句子，覆盖数字、专名、英文缩写、长句。
   故意放几个容易错的：智能照明、小程序、评审、交互逻辑、驱动电源。 */
const SENTENCES = [
  '这次评审主要看智能照明产品的交互逻辑。',
  '小程序端的界面要跟硬件状态保持一致。',
  '驱动电源的供应商下周三之前给出样品。',
  '预算这块我这边再核对一遍，最晚周五回复。',
  '用户体验的核心是减少操作步骤。',
  '如果色温调节有延迟，用户会觉得卡顿。',
  '我们把场景模式分成阅读、观影和夜间三档。',
  '接口文档需要补充异常状态的处理说明。',
  '下周开始做灰度测试，先放百分之十的用户。',
  '数据埋点要覆盖开关机、调光、切场景这几个动作。',
];

/* 把中文切成「字」：标点、空白都丢掉，只留汉字、字母、数字。
   两边用同一套切法，多出来的空格就不会被算成错误。 */
function chars(s) {
  return String(s || '')
    .replace(/[\s　]/g, '')
    .replace(/[，。、；：？！“”‘’（）《》【】…—～·,.;:?!"'()\[\]<>]/g, '')
    .split('')
    .filter((c) => /[一-龥A-Za-z0-9]/.test(c));
}

/* 编辑距离：把 ref 改成 hyp 最少要几步（替换 / 插入 / 删除各算一步）。
   滚动一行的写法，长文本也不会吃内存。 */
function editDistance(ref, hyp) {
  const n = ref.length, m = hyp.length;
  if (!n) return m;
  if (!m) return n;
  let prev = new Array(m + 1);
  let cur = new Array(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    for (let j = 1; j <= m; j++) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    const t = prev; prev = cur; cur = t;
  }
  return prev[m];
}

function cer(refText, hypText) {
  const r = chars(refText), h = chars(hypText);
  if (!r.length) return { cer: 0, ref: 0, dist: 0 };
  const d = editDistance(r, h);
  return { cer: d / r.length, ref: r.length, dist: d };
}

// 用系统语音合成把一段文字读成 wav（16k 单声道 16 位）
function tts(text, outWav) {
  const ps = path.join(TMP, 'bench-tts-' + process.pid + '.ps1');
  const esc = text.replace(/'/g, "''");
  const script = [
    'Add-Type -AssemblyName System.Speech',
    '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
    '$s.SelectVoice("Microsoft Huihui Desktop")',
    '$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000, [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen, [System.Speech.AudioFormat.AudioChannel]::Mono)',
    '$s.SetOutputToWaveFile("' + outWav.replace(/\\/g, '\\\\') + '", $fmt)',
    '$s.Speak("' + esc + '")',
    '$s.Dispose()',
  ].join('\r\n');
  // PowerShell 5.1 读 UTF-8 要靠 BOM，不然中文会变乱码
  fs.writeFileSync(ps, '﻿' + script, 'utf8');
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps], { stdio: 'pipe' });
  try { fs.unlinkSync(ps); } catch {}
}

/* 走程序里真正在用的那条路（asr.js 的 transcribeWav），
   不自己拼识别参数 —— 自己拼一套测出来的是另一份东西。
   asr.js 把引擎和模型放在 userData/asr 下，这里造一个临时 userData，
   把现成的引擎模型拷进去（不重新下载）。 */
function prepareUserData() {
  const vad = path.join(TMP, 'silero_vad.onnx');
  if (!fs.existsSync(ENGINE) || !fs.existsSync(MODEL) || !fs.existsSync(vad)) return null;
  const dir = path.join(TMP, 'bench-userdata-' + process.pid);
  const engineDst = path.join(dir, 'asr', 'engine');
  const modelDst = path.join(dir, 'asr', 'model');
  fs.mkdirSync(engineDst, { recursive: true });
  fs.mkdirSync(modelDst, { recursive: true });
  for (const f of fs.readdirSync(ENGINE)) {
    fs.copyFileSync(path.join(ENGINE, f), path.join(engineDst, f));
  }
  for (const f of fs.readdirSync(MODEL)) {
    fs.copyFileSync(path.join(MODEL, f), path.join(modelDst, f));
  }
  fs.copyFileSync(vad, path.join(dir, 'asr', 'vad.onnx'));
  return dir;
}

// 读 wav（只认 16 位 PCM 单声道，TTS 出来的就是这种）
function readWav(p) {
  const b = fs.readFileSync(p);
  let off = 12;
  let rate = 16000;
  let dataOff = -1, dataLen = 0;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const sz = b.readUInt32LE(off + 4);
    if (id === 'fmt ') rate = b.readUInt32LE(off + 12);
    if (id === 'data') { dataOff = off + 8; dataLen = sz; break; }
    off += 8 + sz + (sz % 2);
  }
  if (dataOff < 0) throw new Error('wav 里没有 data 段');
  const n = Math.floor(dataLen / 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = b.readInt16LE(dataOff + i * 2) / 32768;
  return { samples: out, rate };
}

(async () => {
  const userData = prepareUserData();
  if (!userData) {
    console.log('临时目录里没有引擎或模型，先跑一次 tools/test-asr.js 让它准备好');
    process.exit(2);
  }
  const asr = require(path.join(ROOT, 'asr.js'));

  let allRef = '', allHyp = '';
  const per = [];
  try {
    for (let i = 0; i < SENTENCES.length; i++) {
      const wav = path.join(TMP, 'bench-' + process.pid + '-' + i + '.wav');
      tts(SENTENCES[i], wav);
      const buf = fs.readFileSync(wav);
      const result = await asr.transcribeWav(buf, userData);
      const text = String((result && result.text) || '').replace(/\n/g, '');
      const r = cer(SENTENCES[i], text);
      per.push({ i: i + 1, ref: SENTENCES[i], hyp: text, cer: r.cer, dist: r.dist, n: r.ref });
      allRef += SENTENCES[i];
      allHyp += text;
      try { fs.unlinkSync(wav); } catch {}
      console.log(`[${i + 1}/${SENTENCES.length}] 字错率 ${(r.cer * 100).toFixed(1)}%  (错 ${r.dist} / 共 ${r.ref} 字)`);
      console.log('   原：' + SENTENCES[i]);
      console.log('   识：' + text);
    }

    const total = cer(allRef, allHyp);
    console.log('\n=== 汇总 ===');
    console.log(`共 ${total.ref} 字，错 ${total.dist} 字，字错率 ${(total.cer * 100).toFixed(2)}%`);
    console.log(`换算成「准确率」：${(100 - total.cer * 100).toFixed(2)}%`);
    console.log('（讯飞听见对外宣传：音质清晰、发音标准的普通话，准确率最高达 98%）');
  } finally {
    try { fs.rmSync(userData, { recursive: true, force: true }); } catch {}
  }
})();
