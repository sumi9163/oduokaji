/* 两个识别模型比准确率：现在用的 14M 流式 vs 临时目录里那个 82MB 离线模型。
   ------------------------------------------------------------
   为什么要比：讯飞听见对外说「发音标准的普通话准确率最高 98%」。
   我们现在的模型在同一批合成普通话上是 91.9%（见 bench-asr-accuracy.js）。
   差的那几个点，到底是「模型选小了」还是「这条路线就这样」——
   拿那个 82MB 的离线模型跑同一批句子就能看出来。

   两个模型的区别（决定了它们各适合什么场景）：
     · 14M 流式（zipformer，int8）：边听边出字，30MB，现在装的就是它。
       代价是模型小、每听一句就断，上下文短。
     · 82MB 离线（paraformer）：整段听完再出字，没有「边听边猜」的限制。
       代价是慢、占内存，而且要整段先读进来。

   跑法：node tools/bench-asr-models.js
   需要临时目录里有引擎（dl-engine/package）和两个模型目录
   （models2 = 14M，models = paraformer）。缺哪个就只跑另一个。 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const TMP = os.tmpdir();
const ENGINE = path.join(TMP, 'dl-engine', 'package');
const MODEL_SMALL = path.join(TMP, 'models2');
const MODEL_BIG = path.join(TMP, 'models');

// 跟 bench-asr-accuracy.js 用同一批句子，结果才能对照着看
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

function chars(s) {
  return String(s || '')
    .replace(/[\s　]/g, '')
    .replace(/[，。、；：？！“”‘’（）《》【】…—～·,.;:?!"'()\[\]<>]/g, '')
    .split('')
    .filter((c) => /[一-龥A-Za-z0-9]/.test(c));
}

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

function tts(text, outWav) {
  const ps = path.join(TMP, 'benchm-tts-' + process.pid + '.ps1');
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
  fs.writeFileSync(ps, '﻿' + script, 'utf8');
  execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps], { stdio: 'pipe' });
  try { fs.unlinkSync(ps); } catch {}
}

function readWav(p) {
  const b = fs.readFileSync(p);
  let off = 12, rate = 16000, dataOff = -1, dataLen = 0;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const sz = b.readUInt32LE(off + 4);
    if (id === 'fmt ') rate = b.readUInt32LE(off + 12);
    if (id === 'data') { dataOff = off + 8; dataLen = sz; break; }
    off += 8 + sz + (sz % 2);
  }
  const n = Math.floor(dataLen / 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = b.readInt16LE(dataOff + i * 2) / 32768;
  return { samples: out, rate };
}

// 14M 流式：走程序里真正在用的那条路
function loadSmall() {
  if (!fs.existsSync(MODEL_SMALL)) return null;
  const dir = path.join(TMP, 'benchm-ud-' + process.pid);
  const eng = path.join(dir, 'asr', 'engine');
  const mod = path.join(dir, 'asr', 'model');
  fs.mkdirSync(eng, { recursive: true });
  fs.mkdirSync(mod, { recursive: true });
  for (const f of fs.readdirSync(ENGINE)) fs.copyFileSync(path.join(ENGINE, f), path.join(eng, f));
  for (const f of fs.readdirSync(MODEL_SMALL)) fs.copyFileSync(path.join(MODEL_SMALL, f), path.join(mod, f));
  const asr = require(path.join(ROOT, 'asr.js'));
  return {
    name: '14M 流式（现在装的）',
    userData: dir,
    run: async (wavBuf) => {
      const r = await asr.transcribeWav(wavBuf, dir);
      return String((r && r.text) || '').replace(/\n/g, '');
    },
  };
}

// 82MB 离线 paraformer：整段听完再出字
function loadBig() {
  const model = path.join(MODEL_BIG, 'model.int8.onnx');
  const tokens = path.join(MODEL_BIG, 'tokens.txt');
  if (!fs.existsSync(model) || !fs.existsSync(tokens)) return null;
  process.env.PATH = ENGINE + path.delimiter + process.env.PATH;
  const sherpa = require(path.join(ENGINE, 'sherpa-onnx.node'));
  const rec = sherpa.createOfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: {
      paraformer: { model },
      tokens,
      numThreads: 2,
      provider: 'cpu',
      debug: 0,
    },
  });
  return {
    name: '82MB 离线 paraformer',
    run: async (wavBuf) => {
      const { samples, rate } = readWavFromBuf(wavBuf);
      const st = sherpa.createOfflineStream(rec);
      sherpa.acceptWaveformOffline(st, { samples, sampleRate: rate });
      sherpa.decodeOfflineStream(rec, st);
      const j = JSON.parse(sherpa.getOfflineStreamResultAsJson(st) || '{}');
      return String((j && j.text) || '');
    },
  };
}

function readWavFromBuf(b) {
  let off = 12, rate = 16000, dataOff = -1, dataLen = 0;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const sz = b.readUInt32LE(off + 4);
    if (id === 'fmt ') rate = b.readUInt32LE(off + 12);
    if (id === 'data') { dataOff = off + 8; dataLen = sz; break; }
    off += 8 + sz + (sz % 2);
  }
  const n = Math.floor(dataLen / 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = b.readInt16LE(dataOff + i * 2) / 32768;
  return { samples: out, rate };
}

(async () => {
  const engines = [loadSmall(), loadBig()].filter(Boolean);
  if (!engines.length) {
    console.log('临时目录里没有可用的模型，先跑一次 tools/test-asr.js');
    process.exit(2);
  }

  // 先把音频合成好，两个模型听的是同一批文件
  const wavs = [];
  for (let i = 0; i < SENTENCES.length; i++) {
    const p = path.join(TMP, 'benchm-' + process.pid + '-' + i + '.wav');
    tts(SENTENCES[i], p);
    wavs.push({ path: p, buf: fs.readFileSync(p), ref: SENTENCES[i] });
  }

  const summary = [];
  try {
    for (const eng of engines) {
      console.log('\n########## ' + eng.name + ' ##########');
      let allRef = '', allHyp = '';
      const t0 = Date.now();
      for (let i = 0; i < wavs.length; i++) {
        const w = wavs[i];
        const text = await eng.run(w.buf);
        const r = cer(w.ref, text);
        allRef += w.ref;
        allHyp += text;
        console.log(`[${i + 1}] ${(r.cer * 100).toFixed(1)}%  识：${text}`);
      }
      const cost = ((Date.now() - t0) / 1000).toFixed(1);
      const total = cer(allRef, allHyp);
      console.log(`小计：错 ${total.dist} / 共 ${total.ref} 字，字错率 ${(total.cer * 100).toFixed(2)}%，准确率 ${(100 - total.cer * 100).toFixed(2)}%，用时 ${cost}s`);
      summary.push({ name: eng.name, acc: 100 - total.cer * 100, dist: total.dist, n: total.ref, cost });
    }
  } finally {
    for (const w of wavs) { try { fs.unlinkSync(w.path); } catch {} }
  }

  console.log('\n=== 汇总 ===');
  for (const s of summary) {
    console.log(`${s.name}：准确率 ${s.acc.toFixed(2)}%（错 ${s.dist}/${s.n} 字，${s.cost}s）`);
  }
  console.log('讯飞听见宣传：发音标准的普通话最高 98%');
})();
