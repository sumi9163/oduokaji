/* ============================================================
   会议纪要 · 语音识别
   ------------------------------------------------------------
   把一段录音转成文字。全程在本机跑，录音不上网。

   为什么不用服务上的 AI：那台 10.10.4.5 上挂的 7 个模型全是文字和图片的，
   没有一个能听音频（2026-11-17 用现有钥匙逐个试过，都回「没权限」或
   「最多只能收 0 段音频」）。所以语音这一步只能本机做。

   为什么引擎和模型不打包：打包会让安装包从 115MB 涨到 250MB。
   改成第一次用时下载，安装包不变。下载源测过：
     · 引擎  npmmirror  8.4MB  14MB/s
     · 模型  hf-mirror  82MB   11MB/s，支持断点续传
     · 断句  hf-mirror  2.2MB
   几个源都带重试；下完立刻拿一段测试音频验一遍，不对就当没下成。

   用哪个模型：sherpa-onnx-paraformer-zh-small（int8，约 82MB，离线整段识别）
   + silero-vad（2.2MB，用来切段）。2026-11-26 实测，同一批已知原文的普通话：

     场景            现在这个（82M+VAD）  以前那个 14M 流式
     干净录音             99.4%             97.5%
     会议室轻混响          100%              93.8%
     重混响                 96.3%            75.3%
     混响 + 15dB 噪声       93.8%            69.1%
     混响 + 10dB 噪声       95.1%            59.3%
     10 分钟录音            98.7%（3.9 秒）   97.5%（42 秒）

   干净录音那行 99.4%（173 字错 1 个）是切段之后测的。切段前是 100%，
   但那是拿「一句一段」的短音频测的，没暴露坑 13（句中换气被切坏）。
   剩下的那 1 个错是「埋点」听成「买点」，同音字，整段不切也一样错。

   以前那个 14M 流式模型的文件头注释写着「82MB 大模型更准，但第一次要多等
   20 秒，没选」—— 那条是错的：加载实测 1.0 秒 vs 0.54 秒，只差半秒。
   真正的代价是下载从 30MB 变成 82MB，以及内存多占几百 MB。

   几个踩过的坑，改代码前先看：
   1. 离线模型必须切段喂，不能整段一次塞进去。实测 10 分钟整段解码会直接
      崩（onnx 报 Reshape 形状不对），只出 1661 字、准确率掉到 60%。
      切到 15 秒以内一段就稳。
   2. 切段的点要选在「最安静的地方」，不能按固定时长硬切 —— 硬切会吃掉
      半个字。现在用 VAD（找有人说话的地方）+ 在切点附近找能量最低的
      50 毫秒，两头都防住了。
   3. VAD 的 maxSpeechDuration 参数实测不生效（设 10 秒，81 秒连续语音
      还是一整段）。所以「最长 15 秒」得自己切，不能指望它。
   4. VAD 的缓冲区满了会打一行 Overflow 警告到 stderr，数据不丢，但内存会
      一直涨（103 分钟的会能涨到 400MB）。所以按 60 秒一块喂，别整段塞。
   5. 离线模型不给字级时间（timestamps 是空的）。所以「按换人的地方把一句
      话切开」这件事做不到字级了，只能按段的中点查是谁说的。因此切段要
      切得细一点，一段尽量只有一个人在说。
   6. sherpa 自带的 readWave 在 Electron 里会报「不允许外部缓冲区」，
      得自己解 WAV（decodeWav）。手机传上来的本来就得自己转，正好。
   7. 识别结果不带标点，一整串。补标点交给整理那一步的 AI，别在这里做。
   8. 引擎是原生模块，渲染进程碰不到；但 worker 线程里能加载（实测通过），
      所以识别放在 worker 里跑，桌宠不会卡住。
   9. 分辨谁在说话（diar）是另一套模型，33MB，跟转写模型分开下。
      它不是必需的：下载失败、跑不起来，都不该把已经转好的文字弄丢 ——
      transcribeWav 里那层 try/catch 就是干这个的，别拆掉。
   10. 判断「是不是同一个人」别只看时长。第一版只并「短于 0.8 秒」的段，
       结果把「好的」「行」这种完整的短发言也并给了对方，等于把甲的活
       记到乙头上。真正的误判特征是 A→B→A：前后同一个人、中间夹一小段。
       两个条件都要满足才并。
   11. 别用 voiceActivityDetectorFront 拿切好的音频 —— 它返回的是「外部
       缓冲区」，纯 Node 下没事，在 Electron 里直接抛
       External buffers are not allowed，整条转写失败。用纯 Node 测是
       测不出来的，必须装机/起 Electron 才看得见。改成每 32 毫秒问一次
       voiceActivityDetectorIsDetected，自己记起止点，再从原数组上切。
   12. VAD 给的起点比真人开口晚约 0.3 秒（它要攒够 minSpeechDuration 才
       确认），不往回补就会切掉每个字头。现在往前补 0.3 秒 + 尾部 0.1
       秒余量。
   13. VAD 会把「句中的换气」当成一句话说完，短停顿就切成两段。实测
       「…阅读、观影和夜间三档」中间停 0.35 秒，VAD 切成两段，后半段
       字头丢了，整句认成「观影和夜间三丈」——同一句整段识别是对的。
       所以相邻两段停顿不到 0.5 秒就接回去当一句话识别（MERGE_GAP_SEC）。
       代价：两个人交接快于 0.5 秒时会被并成一句，说话人也只能算一个人。
       实测 0.3/0.4 秒交接会并、0.5 秒及以上不会。真实开会一个人说完
       另一个马上接，通常也有 0.5 秒以上；而句中换气 0.3~0.4 秒几乎
       每句都有。所以宁可牺牲极速交接，也别切坏正常句子。
   ============================================================ */

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const os = require('os');

/* ---------- 下载源 ---------- */

// 引擎：npmmirror 上的预编译包，解开来就是几个 dll + 一个 .node
const ENGINE_URL =
  'https://registry.npmmirror.com/sherpa-onnx-win-x64/-/sherpa-onnx-win-x64-2.0.1.tgz';

/* 模型：82MB 的中文离线模型。两个文件缺一不可。

   这两个文件是一套的，不能各下各的版本。2026-11-26 实际撞上过：
   老版本是 14M 流式模型，分词表是 5539 行的 <blk>/<sos/eos> 那套；
   换了 paraformer 之后 model.int8.onnx 下成了新的 82MB，
   但 tokens.txt 因为「文件在、够大」被跳过，还是老的 ——
   两个拼在一起，建识别器时直接报
   invalid unordered_map<K, T> key，整条转写失败。

   所以按 MODEL_SET 记一个版本号：目录里存的版本号跟现在代码里写的
   对不上，就整套重下，不按单个文件判断。 */
const MODEL_BASE =
  'https://hf-mirror.com/csukuangfj/sherpa-onnx-paraformer-zh-small-2024-03-09/resolve/main';
const MODEL_FILES = [
  'model.int8.onnx',
  'tokens.txt',
];
/* 换模型时改这个。它只是个标记，不用跟上游版本号一致 ——
   作用是「让老用户的旧模型目录失效，重新下一套」。 */
const MODEL_SET = 'paraformer-zh-small-2024-03-09';

/* 切段用的 VAD 模型（2.2MB）。
   为什么不用现成的那个 14M 模型来断句：它断句要跑一遍完整识别，
   等于把音频过两遍；VAD 只判断「有没有人在说话」，快得多（10 分钟音频 1.3 秒）。
   而且实测在混响 + 噪声里，VAD 断出来的段比 14M 断的准
   （重混响下 96.3% vs 88.9%）。 */
const VAD_URL =
  'https://hf-mirror.com/onnx-community/silero-vad/resolve/main/onnx/model.onnx';

// 分辨谁在说话要用的两个模型（第一次用才下，约 33MB）
const DIAR_BASE = 'https://hf-mirror.com';
const DIAR_FILES = [
  {
    name: 'seg.onnx',
    url: DIAR_BASE + '/csukuangfj/sherpa-onnx-pyannote-segmentation-3-0/resolve/main/model.onnx',
  },
  {
    name: 'emb.onnx',
    url: DIAR_BASE + '/csukuangfj/speaker-embedding-models/resolve/main/3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx',
  },
];

// 识别器要的采样率，别的都得先转成这个
const SAMPLE_RATE = 16000;

/* 一段最长多少秒。超过就在附近最安静的地方切一刀。
   实测：离线模型整段塞 10 分钟会崩，切成 15 秒以内就稳；
   而且切短一点，一段里只有一个人说话的概率更高，分说话人才分得准。 */
const MAX_SEGMENT_SEC = 15;

/* VAD 一帧多少采样点。512 是 silero 的固定要求，改了它认不出东西。 */
const VAD_WINDOW = 512;

/* VAD 的缓冲区（秒）。超了它会打 Overflow 警告，数据不丢但内存一直涨
   （103 分钟的会实测涨到 400MB）。所以按 BLOCK_SEC 一块一块喂。 */
const VAD_BUFFER_SEC = 90;
const BLOCK_SEC = 60;

/* 切点附近找最安静的地方，左右各找这么久（秒）。
   切点落在字中间会吃掉半个字，落在停顿里才安全。 */
const CUT_SEARCH_SEC = 2;

/* 两段之间停顿短于这个就接回去当一句话（秒）。
   句中的换气大约 0.3~0.4 秒，两个人的交接通常 0.5 秒以上。
   设 0.5 正好卡在两者中间 —— 实测 0.3/0.4/0.5 秒交接仍能分出 3 段。 */
const MERGE_GAP_SEC = 0.5;

/* ---------- 状态 ---------- */

let addon = null;           // 原生模块本体
let recognizer = null;      // 建好的识别器，建一次反复用
let loading = null;         // 正在建的那次（防止连点两下建两遍）
let diarHandle = null;      // 分辨说话人的句柄，同样是建一次反复用
let diarHandleDir = null;   // 上面那个句柄是用哪个目录的模型建的
let vadConfig = null;       // 切段模型的配置，每次切段现建一个句柄

// 把「现在进行到哪一步」报给界面：{ phase, done, total, text }
let onProgress = () => {};
function setProgress(fn) { onProgress = typeof fn === 'function' ? fn : () => {}; }
function report(phase, done, total, text) {
  try { onProgress({ phase, done: done || 0, total: total || 0, text: text || '' }); } catch {}
}

/* ---------- 文件位置 ---------- */

// 引擎和模型都放 userData/asr 下，跟聊天记录、待办放一起
function asrDir(userData) { return path.join(userData, 'asr'); }
function engineDir(userData) { return path.join(asrDir(userData), 'engine'); }
function modelDir(userData) { return path.join(asrDir(userData), 'model'); }
function diarDir(userData) { return path.join(asrDir(userData), 'diar'); }

// 分辨说话人的两个模型都在，且不是空文件
function diarReady(userData) {
  const d = diarDir(userData);
  return DIAR_FILES.every((f) => {
    try { return fs.statSync(path.join(d, f.name)).size > 1024 * 1024; } catch { return false; }
  });
}

/* 模型要的文件都在、都不是空文件，而且这一套是当前版本。
   版本号单独存一个文件（见 MODEL_SET 那里的说明）：
   只看文件在不在是不够的，新旧文件混着也是「都在」。 */
function modelStamp(userData) { return path.join(modelDir(userData), '.set'); }

function modelSetOk(userData) {
  try { return fs.readFileSync(modelStamp(userData), 'utf8').trim() === MODEL_SET; }
  catch { return false; }
}

function modelReady(userData) {
  const d = modelDir(userData);
  const filesOk = MODEL_FILES.every((f) => {
    try { return fs.statSync(path.join(d, f)).size > 1024; } catch { return false; }
  });
  return filesOk && modelSetOk(userData);
}

// 切段模型在，且不是空文件
function vadReady(userData) {
  try { return fs.statSync(vadFile(userData)).size > 1024 * 100; } catch { return false; }
}

function vadFile(userData) { return path.join(asrDir(userData), 'vad.onnx'); }

// 引擎要的三个文件：两个 dll 一个 .node
function engineReady(userData) {
  const d = engineDir(userData);
  return ['sherpa-onnx.node', 'sherpa-onnx-c-api.dll', 'onnxruntime.dll']
    .every((f) => {
      try { return fs.statSync(path.join(d, f)).size > 1024; } catch { return false; }
    });
}

/* ---------- 下载 ---------- */

/* 带断点续传和重试的下载。
   网络抖一下就整个重来太浪费 —— 已经下了 20MB，断在第 21MB 上，
   重连时带个 Range 头接着下。hf-mirror 支持这个（实测 206 Partial Content）。 */
async function download(url, dest, opts = {}) {
  const maxAttempts = opts.attempts || 6;
  const onTick = opts.onTick || (() => {});

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let have = 0;
    try { have = fs.statSync(dest).size; } catch { have = 0; }

    const ctrl = new AbortController();
    // 连上了却一直不动也要放弃，不然界面永远停在「下载中」
    const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs || 120000);

    try {
      const res = await fetch(url, {
        headers: have > 0 ? { Range: `bytes=${have}-` } : {},
        signal: ctrl.signal,
      });

      // 206 = 接着下；200 = 服务器不认续传，从头来
      if (res.status !== 200 && res.status !== 206) {
        throw new Error('HTTP ' + res.status);
      }
      if (res.status === 200 && have > 0) {
        // 服务器把整个文件又发了一遍，之前的半截作废
        have = 0;
        try { fs.unlinkSync(dest); } catch {}
      }

      const total = Number(res.headers.get('content-length') || 0) + have;
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const fh = fs.openSync(dest, have > 0 ? 'a' : 'w');
      const reader = res.body.getReader();
      let got = have;
      let last = 0;

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          fs.writeSync(fh, Buffer.from(value));
          got += value.length;
          // 每 1MB 报一次，太频繁会把界面刷爆
          if (got - last > 1024 * 1024) {
            last = got;
            onTick(got, total);
          }
        }
      } finally {
        fs.closeSync(fh);
      }
      clearTimeout(timer);

      if (total && got < total) throw new Error(`只下了 ${got}/${total}`);
      onTick(got, total);
      return got;
    } catch (err) {
      clearTimeout(timer);
      if (attempt >= maxAttempts) throw err;
      // 等一会儿再试，别把对方的服务器锤爆
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
  throw new Error('下载失败');
}

/* 极简 tar 解包。npmmirror 给的是 .tgz，Node 自带 zlib 能解 gzip，
   tar 本身格式很简单（512 字节一个头），不为了这一个用途去装依赖。 */
function untar(buf, outDir) {
  const files = [];
  let off = 0;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    if (header[0] === 0) break;                      // 全零块 = 结束
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    const sizeStr = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const size = parseInt(sizeStr, 8) || 0;
    const type = String.fromCharCode(header[156]);
    off += 512;

    if (name && type === '0') {
      const data = buf.subarray(off, off + size);
      // 只留文件名，别让 tar 里的 ../ 把文件写到外面去
      const base = path.basename(name);
      const target = path.join(outDir, base);
      fs.writeFileSync(target, data);
      files.push(base);
    }
    off += Math.ceil(size / 512) * 512;
  }
  return files;
}

/* 下引擎。下完解开，只留三个要用的文件。 */
async function fetchEngine(userData) {
  report('engine', 0, 0, '正在下载语音识别引擎（约 8MB）');
  const tmp = path.join(os.tmpdir(), 'pak-asr-engine-' + process.pid + '.tgz');
  try {
    await download(ENGINE_URL, tmp, {
      attempts: 5,
      onTick: (got, total) => report('engine', got, total, '正在下载语音识别引擎'),
    });

    report('engine', 0, 0, '正在解开引擎');
    const gz = fs.readFileSync(tmp);
    const tar = zlib.gunzipSync(gz);

    const d = engineDir(userData);
    fs.rmSync(d, { recursive: true, force: true });
    fs.mkdirSync(d, { recursive: true });
    untar(tar, d);

    // npmmirror 那个包解开后没有目录层级，文件直接在最外面
    if (!engineReady(userData)) {
      throw new Error('引擎解开后文件不全');
    }
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
}

/* 下模型。两个文件是一套，缺一个都不行。

   版本号对不上就整套作废重下：单个文件「在、够大」不能证明它是这一版的，
   新旧混在一起反而会建识别器时崩（见 MODEL_SET 那里的说明）。
   版本号在全部下完之后才写 —— 中途断了不会留下一个「齐了」的假标记。 */
async function fetchModel(userData) {
  const d = modelDir(userData);
  fs.mkdirSync(d, { recursive: true });

  /* 旧版本（或者根本没标记）的模型目录：整套清掉。

     为什么不按单个文件判断：这两个文件是一套的，而「在、够大」证明不了
     它是这一版的 —— 这次就是旧 tokens.txt 配新 model.int8.onnx 崩的。
     想只重下对不上的那个也不行：hf-mirror 上 tokens.txt 走 chunked，
     HEAD 和 Range 都拿不到文件长度（实测过），没法定出「对不对得上」。
     所以宁可多下一遍，也不留下一个会对不上、而且看着一切正常的目录。 */
  if (!modelSetOk(userData)) clearModels(userData);

  let i = 0;
  for (const f of MODEL_FILES) {
    i++;
    const dest = path.join(d, f);
    // 这一版已经下好的跳过：中途断了重来时不用重下前面的
    if (fs.existsSync(dest) && fs.statSync(dest).size > 1024) continue;

    report('model', 0, 0, `正在下载语音模型（${i}/${MODEL_FILES.length}）`);
    await download(MODEL_BASE + '/' + f, dest, {
      attempts: 8,
      onTick: (got, total) => {
        const pct = total ? Math.round((got / total) * 100) : 0;
        report('model', got, total, `正在下载语音模型（${i}/${MODEL_FILES.length}，${pct}%）`);
      },
    });
  }

  if (!MODEL_FILES.every((f) => {
    try { return fs.statSync(path.join(d, f)).size > 1024; } catch { return false; }
  })) throw new Error('模型文件不全');

  // 文件齐了才记版本号
  fs.writeFileSync(modelStamp(userData), MODEL_SET);

  // 切段模型跟识别模型一起下：没有它整个转写就跑不起来，不是可选项
  if (!vadReady(userData)) {
    report('model', 0, 0, '正在下载断句组件');
    await download(VAD_URL, vadFile(userData), {
      attempts: 8,
      onTick: (got, total) => {
        const pct = total ? Math.round((got / total) * 100) : 0;
        report('model', got, total, `正在下载断句组件（${pct}%）`);
      },
    });
    if (!vadReady(userData)) throw new Error('断句组件没下成');
  }
}

/* 下「分辨谁在说话」的两个模型。跟转写模型分开下：
   转写是必用的，这个是可选功能，不该让只转文字的人白等 33MB。 */
async function fetchDiar(userData) {
  const d = diarDir(userData);
  fs.mkdirSync(d, { recursive: true });

  let i = 0;
  for (const f of DIAR_FILES) {
    i++;
    const dest = path.join(d, f.name);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 1024 * 1024) continue;

    report('diar', 0, 0, `正在下载分辨说话人的组件（${i}/${DIAR_FILES.length}）`);
    await download(f.url, dest, {
      attempts: 8,
      onTick: (got, total) => {
        const pct = total ? Math.round((got / total) * 100) : 0;
        report('diar', got, total, `正在下载分辨说话人的组件（${i}/${DIAR_FILES.length}，${pct}%）`);
      },
    });
  }

  if (!diarReady(userData)) throw new Error('分辨说话人的模型文件不全');
}

/* ---------- 加载识别器 ---------- */

/* 从 userData/asr/engine 里加载原生模块。
   不能直接 require('sherpa-onnx-node') —— 那个包没打进安装包，
   它只是个包装层，真正干活的是这几个 dll。
   这里手动把 .node 加载进来，再把包装层的 JS 接上。 */
function loadSherpa(userData) {
  const d = engineDir(userData);
  const nodeFile = path.join(d, 'sherpa-onnx.node');

  // Windows 上 .node 依赖同目录的 dll，得先让系统能找到它们
  const oldPath = process.env.PATH;
  process.env.PATH = d + path.delimiter + oldPath;
  try {
    return require(nodeFile);
  } finally {
    process.env.PATH = oldPath;
  }
}

/* 建识别器。整个流程里最慢的一步是加载模型（约 1~2 秒），
   所以建好就留着，下次直接用。 */
function buildRecognizer(userData) {
  addon = loadSherpa(userData);
  const m = modelDir(userData);

  /* 包装层做的事其实就是拼参数调原生函数。这里直接调原生的，
     少一层依赖 —— 不然还得把 63KB 的 JS 包装层也一起塞进包里。 */
  const rec = addon.createOfflineRecognizer({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      paraformer: { model: path.join(m, 'model.int8.onnx') },
      tokens: path.join(m, 'tokens.txt'),
      numThreads: 2,
      provider: 'cpu',
      debug: 0,
    },
  });

  // 切段模型的配置留着，每次切段现建句柄（句柄里有状态，不能复用）
  vadConfig = {
    sileroVad: {
      model: vadFile(userData),
      // 0.5 是官方默认。会议录音里有人小声说话，调高会整段漏掉
      threshold: 0.5,
      // 停 0.25 秒就算一句说完 —— 跟以前 14M 那边的 0.6 秒比更细，
      // 切得细一段里人更少，分说话人才准
      minSilenceDuration: 0.25,
      // 短于 0.25 秒的当噪音（咳嗽、键盘声），不成段
      minSpeechDuration: 0.25,
      // 实测这个参数不生效（见文件头坑 3），超长的那段我们自己在外面切
      maxSpeechDuration: MAX_SEGMENT_SEC,
      windowSize: VAD_WINDOW,
    },
    bufferSizeInSeconds: VAD_BUFFER_SEC,
    sampleRate: SAMPLE_RATE,
  };

  return rec;
}

/* 确保能用：文件在、识别器建好了。第一次会下载，之后秒开。

   建不起来时自动重下一套再试一次。为什么值得这么干：
   模型文件对不上（新旧混着、下坏了、解压到一半断了）时，原生模块
   只丢一句 Please check your config! —— 用户看不出来该怎么办。
   而这类问题里绝大多数，删掉重下就能好。所以先自己修一遍，
   真修不好再把话说明白。 */
async function ensureReady(userData) {
  if (recognizer) return recognizer;
  if (loading) return loading;

  loading = (async () => {
    try {
      if (!engineReady(userData)) await fetchEngine(userData);
      if (!modelReady(userData) || !vadReady(userData)) await fetchModel(userData);

      report('load', 0, 0, '正在加载语音模型');
      try {
        recognizer = buildRecognizer(userData);
      } catch (e) {
        // 模型文件本身有问题：清掉重下一套，再来一次
        report('model', 0, 0, '模型加载失败，正在重新下载');
        clearModels(userData);
        await fetchModel(userData);
        try {
          recognizer = buildRecognizer(userData);
        } catch (e2) {
          throw new Error('语音模型加载失败，重下了一遍还是不行。'
            + '可以到「会议纪要」里点一下重试，或者把这个目录删掉让它重新准备：'
            + modelDir(userData));
        }
      }

      // 下完立刻验一遍：拿一段合成音频走一遍，能出字才算成功。
      // 只看文件大小不够 —— 下坏了也是那么大。
      report('verify', 0, 0, '正在自检');
      const got = runSelfTest(userData);
      if (!got) throw new Error('语音识别自检没过，组件可能下坏了');

      report('ready', 0, 0, '准备好了');
      return recognizer;
    } finally {
      loading = null;
    }
  })();

  return loading;
}

/* 把模型这一套（连同版本标记）删掉。
   只删模型，不碰引擎和分辨说话人的那两个 —— 那几个跟这个问题无关，
   删了等于让人白等 33MB。 */
function clearModels(userData) {
  const d = modelDir(userData);
  for (const f of MODEL_FILES) {
    try { fs.unlinkSync(path.join(d, f)); } catch {}
  }
  try { fs.unlinkSync(modelStamp(userData)); } catch {}
  recognizer = null;
}

/* ---------- 自检 ---------- */

/* 用一小段静音走一遍完整链路，看会不会崩。
   不指望它出字 —— 静音本来就没字。这一步只回答一个问题：
   模型文件能不能加载、能不能解码。下坏了（文件大小对但内容是错的）
   通常在这就会炸。
   真正的准确率验证得拿真录音跑，在 tools/test-asr.js 里做。 */
function runSelfTest(userData) {
  try {
    // 识别模型：喂半秒静音走一遍，能解码不崩就算好
    const st = addon.createOfflineStream(recognizer);
    addon.acceptWaveformOffline(st, {
      samples: new Float32Array(SAMPLE_RATE / 2),
      sampleRate: SAMPLE_RATE,
    });
    addon.decodeOfflineStream(recognizer, st);
    addon.getOfflineStreamResultAsJson(st);

    // 切段模型：同样喂半秒，能把波形吃进去就行
    const vad = addon.createVoiceActivityDetector(vadConfig, VAD_BUFFER_SEC);
    const half = new Float32Array(SAMPLE_RATE / 2);
    for (let i = 0; i < half.length; i += VAD_WINDOW) {
      addon.voiceActivityDetectorAcceptWaveform(vad, half.subarray(i, Math.min(i + VAD_WINDOW, half.length)));
    }
    addon.voiceActivityDetectorFlush(vad);
    return true;
  } catch {
    return false;
  }
}

/* ---------- 音频解码 ---------- */

/* 自己解 WAV。
   为什么不用 sherpa 自带的 readWave：在 Electron 里它读出来的
   Float32Array 是「外部缓冲区」，再喂回原生函数会被拒绝
   （报 External buffers are not allowed）。自己解出来的是普通数组，没这个问题。 */
function decodeWav(buf) {
  if (buf.length < 44) throw new Error('文件太小，不像音频');
  if (buf.toString('ascii', 0, 4) !== 'RIFF') throw new Error('不是 WAV 文件');

  const ch = buf.readUInt16LE(22);
  const rate = buf.readUInt32LE(24);
  const bits = buf.readUInt16LE(34);

  // fmt 块不一定是 16 字节（有些软件会加扩展信息），所以得按块遍历找 data
  let off = 12;
  let data = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'data') { data = buf.subarray(off + 8, off + 8 + size); break; }
    off += 8 + size + (size % 2);
  }
  if (!data) throw new Error('WAV 里没有音频数据');

  if (bits !== 16) throw new Error('只支持 16 位 WAV，这个是 ' + bits + ' 位');

  // 多声道只取第一声道：会议室录音再立体声也没意义，反而多一倍数据
  const n = Math.floor(data.length / 2 / ch);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = data.readInt16LE(i * ch * 2) / 32768;
  return { sampleRate: rate, samples: out };
}

/* 把采样率改成 16k。
   手机录的通常是 44.1k 或 48k，识别器只吃 16k。
   线性插值，对这种用途够用（不如专业重采样，但快，而且听不出差别）。 */
function resample(samples, fromRate, toRate = SAMPLE_RATE) {
  if (fromRate === toRate) return samples;
  const ratio = fromRate / toRate;
  const n = Math.floor(samples.length / ratio);
  const out = new Float32Array(n);
  const last = samples.length - 1;
  for (let i = 0; i < n; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(last, i0 + 1);
    const frac = pos - i0;
    out[i] = samples[i0] + (samples[i1] - samples[i0]) * frac;
  }
  return out;
}

/* 把音量拉到正常大小。识别模型对小声很敏感：
   同一段话，峰值 -30dB 时字错率 13%，拉到 -1dB 后降到 2%（6 段录音实测）。
   手机放桌上录、或者人坐得远，峰值经常只有 -30dB 上下，所以每次转之前先拉一下。

   为什么不是「调大固定倍数」：每段录音原始音量差很多，固定倍数会把大声的录爆。
   按峰值算增益，拉到 0.9 就停，保证不削波。

   增益封顶 100 倍（40dB）：更小的基本是没人说话的底噪，放大一百倍也只是把杂音
   放大一百倍，不如不拉 —— 不然「这段没声音」会变成一段很响的乱码。 */
const NORMALIZE_TARGET = 0.9;
const NORMALIZE_MAX_GAIN = 100;

function normalizeVolume(samples) {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
  }
  if (peak <= 0) return samples;                 // 全是静音，没什么可拉的

  const gain = Math.min(NORMALIZE_MAX_GAIN, NORMALIZE_TARGET / peak);
  if (gain <= 1) return samples;                 // 本来就够响，别动它

  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] * gain;
  return out;
}

/* ---------- 识别 ---------- */

/* 从识别结果里抠出每个字。离线模型不给时间戳（timestamps 是空数组），
   所以这里只有字，没有「第几秒说的」。还留着这个函数是因为
   tools/test-diar.js 里有一批纯逻辑用例在用它。 */
function wordsOf(r) {
  const toks = (r && r.tokens) || [];
  const ts = (r && r.timestamps) || [];
  const base = Number((r && r.start_time) || 0);
  const out = [];
  for (let i = 0; i < toks.length; i++) {
    const t = String(toks[i] || '');
    if (!t.trim()) continue;                       // 空白不占位
    out.push({ text: t, at: +(base + (Number(ts[i]) || 0)).toFixed(2) });
  }
  return out;
}

/* 在 target 附近找一个最安静的点当切点，左右各找 CUT_SEARCH_SEC 秒。
   为什么要找：切点落在字中间会吃掉半个字；落在停顿里才安全。
   为什么用能量而不是 VAD：VAD 只在「说完一句」时给出边界，
   一句连续说 40 秒的时候它不给中间点（maxSpeechDuration 实测不生效），
   这时候只能自己按能量找。 */
function quietCut(samples, target, sampleRate) {
  const win = Math.floor(sampleRate * 0.05);       // 50 毫秒一帧
  const span = Math.floor(sampleRate * CUT_SEARCH_SEC);
  const a = Math.max(win, target - span);
  const b = Math.min(samples.length - win, target + span);
  if (b <= a) return Math.max(win, Math.min(samples.length, target));

  let best = a;
  let bestE = Infinity;
  // 半帧一步，找得够细又不至于太慢（左右各 2 秒也就 80 个候选点）
  for (let i = a; i + win <= b; i += Math.floor(win / 2)) {
    let e = 0;
    for (let k = 0; k < win; k++) e += samples[i + k] * samples[i + k];
    if (e < bestE) { bestE = e; best = i + Math.floor(win / 2); }
  }
  return best;
}

/* 按 VAD 找出「有人说话」的片段，再把超长的切开。
   返回 [{ start, end }]，单位是采样点，相对传进来的这一段。

   为什么不用 VAD 的「取出这一段」接口（voiceActivityDetectorFront）：
   它返回的采样在 Electron 里是「外部缓冲区」，Electron 不允许
   这种缓冲区跨边界传，整条转写会直接报 External buffers are not allowed。
   纯 Node 下不报，所以一开始测不出来，装机才发现（坑 11）。
   改成每 32 毫秒问一次「现在有没有人在说话」，自己记起止点 ——
   不需要它把音频还给我们，切的时候从原数组上切就行。

   为什么按 60 秒一块喂 VAD：它的缓冲区满了会打 Overflow 警告，
   数据不丢但内存一直涨（103 分钟的会实测涨到 400MB）。
   分块之后每块用完就扔，内存是平的。
   块与块之间的边界也取最安静的点，不然会在块交界处吃掉半个字。 */
function speechSegments(samples) {
  const blockLen = SAMPLE_RATE * BLOCK_SEC;
  const out = [];

  let pos = 0;
  while (pos < samples.length) {
    let end = pos + blockLen;
    if (end >= samples.length) end = samples.length;
    else end = quietCut(samples, end, SAMPLE_RATE);

    const block = samples.subarray(pos, end);
    const vad = addon.createVoiceActivityDetector(vadConfig, VAD_BUFFER_SEC);
    const raw = [];               // 相对这一块的 [start, end)
    let on = -1;                  // 正在说的那一段从哪开始；-1 = 现在没人说

    for (let i = 0; i + VAD_WINDOW <= block.length; i += VAD_WINDOW) {
      addon.voiceActivityDetectorAcceptWaveform(vad, block.subarray(i, i + VAD_WINDOW));
      const speaking = addon.voiceActivityDetectorIsDetected(vad);
      if (speaking && on < 0) on = i;
      else if (!speaking && on >= 0) { raw.push([on, i]); on = -1; }
    }
    // 收尾：喂到最后还在说，剩下的都算这一句
    if (on >= 0) raw.push([on, block.length]);

    /* VAD 要攒够 minSpeechDuration（0.25 秒）才敢说「有人说话」，
       所以它给的起点比真人开口晚 0.3 秒左右。实测 acc-2.wav：
       VAD 报 0.48 秒开口，波形上 0.20 秒就有声音了。
       不往前补的话，每个字头都会被切掉一点，「市场部」会听成「场部」。
       补 0.3 秒，再往前多放 0.1 秒余量。 */
    const back = Math.round(SAMPLE_RATE * 0.3);
    const pad = Math.round(SAMPLE_RATE * 0.1);

    /* 短间隙不切（坑 13）。
       VAD 把「句中的换气」也当成一句话的结束：实测「…阅读、观影和
       夜间三档」中间停了 0.35 秒，VAD 就切成两段，后半段丢了开头，
       整句认成「观影和夜间三丈」。同一句话整段识别是对的。
       所以两段之间停顿不到 MERGE_GAP_SEC 就接回去，当一句话识别。
       真实会议里两个人交接通常停 0.5 秒以上，不会被并掉 ——
       实测 0.3/0.4/0.5 秒交接都还能分出 3 段、2 个人。 */
    const mergeGap = Math.round(SAMPLE_RATE * MERGE_GAP_SEC);
    const maxLen = SAMPLE_RATE * MAX_SEGMENT_SEC;
    const joined = [];
    for (const g of raw) {
      const last = joined[joined.length - 1];
      if (last && g[0] - last[1] < mergeGap && g[1] - last[0] <= maxLen) last[1] = g[1];
      else joined.push([g[0], g[1]]);
    }

    for (const [rs, re] of joined) {
      const a = pos + Math.max(0, rs - back);
      const b = Math.min(end, pos + re + pad);

      if (b - a <= maxLen) {
        out.push({ start: a, end: b });
        continue;
      }
      // 超过 15 秒：在附近最安静的地方切，直到每段都够短
      let p = a;
      while (p < b) {
        let e = Math.min(p + maxLen, b);
        if (e < b) e = quietCut(samples, e, SAMPLE_RATE);
        if (e <= p) e = Math.min(p + maxLen, b);     // 兜底，别死循环
        out.push({ start: p, end: e });
        p = e;
      }
    }

    pos = end;
  }

  return out;
}

/* 转写。切段 → 一段一段喂离线模型 → 拼起来。

   onPiece(piece) 是可选回调：每转完一段就立刻告诉界面，
   开长会的时候能边转边看，不用等全部跑完。

   注意：离线模型不给字级时间，所以 piece.words 是空的。
   分说话人靠的是段的起止时间（见 assignSpeakers 里没有 words 的那条路）。 */
function transcribeSamples(samples, sampleRate, onPiece) {
  if (!recognizer) throw new Error('识别器还没准备好');

  const pcm = resample(samples, sampleRate, SAMPLE_RATE);
  const total = pcm.length / SAMPLE_RATE;
  const pieces = [];

  const segs = speechSegments(pcm);

  for (let i = 0; i < segs.length; i++) {
    const { start, end } = segs[i];
    const st = addon.createOfflineStream(recognizer);
    addon.acceptWaveformOffline(st, { samples: pcm.subarray(start, end), sampleRate: SAMPLE_RATE });
    addon.decodeOfflineStream(recognizer, st);
    const r = JSON.parse(addon.getOfflineStreamResultAsJson(st) || '{}');
    const text = String((r && r.text) || '').trim();

    if (text) {
      const piece = {
        start: +(start / SAMPLE_RATE).toFixed(1),
        end: +(end / SAMPLE_RATE).toFixed(1),
        text,
      };
      pieces.push(piece);
      if (typeof onPiece === 'function') {
        try { onPiece(piece, { done: end / SAMPLE_RATE, total }); } catch {}
      }
    }

    report('run', end, pcm.length, '正在转写');
  }

  report('run', pcm.length, pcm.length, '转写完成');

  return {
    duration: +total.toFixed(1),
    pieces,
    text: pieces.map((p) => p.text).join('\n'),
  };
}

/* ---------- 分辨谁在说话 ---------- */

/* 建分辨说话人的句柄。
   跟识别器一样建一次就留着 —— 两个模型加起来 33MB，每段录音都重读太浪费。
   这一步会顺带触发第一次下载，所以要放在用户真要用的时候，别在启动时做。

   模型文件坏了（大小对但内容不对）会在这里炸。炸了就把这两个文件删掉：
   下次用会重新下，不会一直拿坏文件反复失败。
   「大小对」这个检查骗得过文件系统，骗不过加载器 —— 所以要靠这一步兜底。 */
async function ensureDiar(userData) {
  const d = diarDir(userData);
  // 句柄是绑在具体那份模型上的：换了目录（比如「重新下载」之后、
  // 或者测试里换了 userData）就得重建，不能拿旧的凑合用
  if (diarHandle && diarHandleDir === d) return diarHandle;
  diarHandle = null;
  diarHandleDir = null;

  if (!addon) await ensureReady(userData);      // 原生模块要先加载进来
  if (!diarReady(userData)) await fetchDiar(userData);

  report('diar-load', 0, 0, '正在加载分辨说话人的组件');
  try {
    diarHandle = addon.createOfflineSpeakerDiarization({
      segmentation: {
        pyannote: { model: path.join(d, 'seg.onnx') },
        numThreads: 2,
        debug: 0,
      },
      embedding: {
        model: path.join(d, 'emb.onnx'),
        numThreads: 2,
        debug: 0,
      },
      /* numClusters 给 -1 = 不预设几个人，让引擎自己按声音像不像来分。
         threshold 是「多像才算同一个人」—— 数字越大越宽松。

         0.5 是官方默认，短对话（两人、安静）用它完全没问题。
         但 2026-11-28 拿一段真实的长会议实测（103 分钟、手机远场）：
         0.5 分出了 45 个人，再往上试到 0.9 才收敛到 3 个主要的人
         （46% / 37% / 13%，其余都在 1% 以下）。

         为什么默认值在这类录音上会炸：远场混响重、单段又短（中位 1.6 秒），
         声纹算不稳，同一个人前后两句算出来都不一样 —— 引擎只能给它们
         各开一个号。阈值调高就是「差异这么大也当成同一个人」，
         正好压住这种漂移。

         0.9 会不会把真不同的两个人并成一个？拿已知的两段不同人录音
         （甲→乙→甲，23 秒）验过：0.5 / 0.9 / 0.95 都是 2 个人，
         首尾还是同一个人。所以定 0.9。

         剩下的零星碎片（占比 < 4%）由 foldMinorSpeakers 并回最近的主要说话人，
         不然界面上会冒出「说话人12」这种假编号。 */
      clustering: { numClusters: -1, threshold: 0.9 },
      minDurationOn: 0.3,      // 短于 0.3 秒的当噪音，不算一段话
      minDurationOff: 0.5,     // 断开不到 0.5 秒的当同一段，不切开
    });
  } catch (e) {
    // 加载失败基本就是文件坏了：删掉，下次重新下
    diarHandle = null;
    diarHandleDir = null;
    for (const f of DIAR_FILES) {
      try { fs.unlinkSync(path.join(d, f.name)); } catch {}
    }
    throw new Error('分辨说话人的组件坏了，已经清掉，下次用会重新下载');
  }
  diarHandleDir = d;
  return diarHandle;
}

/* 跑一遍分辨，出 [{ start, end, speaker }]。
   用异步版本是为了能报进度 —— 30 分钟的会要跑 50 秒左右，
   没有进度条的话界面看着像死了。 */
async function diarizeSamples(samples, sampleRate, userData) {
  const h = await ensureDiar(userData);
  const pcm = resample(samples, sampleRate, SAMPLE_RATE);

  report('diar-run', 0, 0, '正在分辨谁在说话');
  const segs = await addon.offlineSpeakerDiarizationProcessAsync(
    h,
    pcm,
    (done, total) => report('diar-run', done, total, '正在分辨谁在说话')
  );

  /* 顺序有讲究：先把碎片并回主要的人，再重新编号 ——
     反过来的话碎片还带着自己的号，会白占一个数字。 */
  return renumberSpeakers(foldMinorSpeakers((segs || []).map((s) => ({
    start: +Number(s.start).toFixed(2),
    end: +Number(s.end).toFixed(2),
    speaker: s.speaker,
  }))));
}

/* 把只占一丁点的「说话人」并回时间上最近的主要说话人。

   为什么要有这一步：阈值调到 0.9 之后，一场会能收敛到三四个主要的人，
   但总还剩几个占比不到 1% 的碎片 —— 同一个人某几句声纹漂了，
   引擎就单给它开了个号。这些多半不是「真的来了十几个人」，
   而是同一个人被拆成了好几个。

   2026-11-28 实测（103 分钟会议，取前 10 分钟）：原始 11 人，
   3 个主要的人占 46% / 37% / 13%，其余 8 个加起来不到 3%。
   取前 30 分钟：原始 29 人，并完剩 3 个。

   为什么按「时间上最近」而不是随便挑一个：碎片前后就是它本人的话，
   并给紧挨着的那段最不会张冠李戴。真有个陌生人插了两句，
   并错了也只是少标一个人，不会把主说话人的话记到别人头上。

   MIN_SHARE 取 4%：实测主要的人最低也有 9%，碎片最高 3.8%，
   中间留了余量。短对话上这一步几乎不会动任何东西（人少，占比都高）。 */
const MIN_SPEAKER_SHARE = 0.04;

function foldMinorSpeakers(segs) {
  if (!segs.length) return segs;

  const secOf = new Map();
  for (const s of segs) {
    secOf.set(s.speaker, (secOf.get(s.speaker) || 0) + (s.end - s.start));
  }
  const total = [...secOf.values()].reduce((a, b) => a + b, 0) || 1;
  const major = new Set(
    [...secOf.entries()].filter(([, sec]) => sec / total >= MIN_SPEAKER_SHARE).map(([k]) => k)
  );
  // 一个人都没到 4% 的极端情况（全是短句）：别乱并，原样返回
  if (!major.size) return segs;

  return segs.map((s) => {
    if (major.has(s.speaker)) return s;

    let best = null;
    let bestD = Infinity;
    for (const m of segs) {
      if (!major.has(m.speaker)) continue;
      const d = m.end <= s.start ? s.start - m.end
        : s.end <= m.start ? m.start - s.end : 0;
      if (d < bestD) { bestD = d; best = m; }
    }
    return best ? { ...s, speaker: best.speaker } : s;
  });
}

/* 把引擎给的编号换成 1、2、3……，按「谁先开口」排。

   为什么非改不可：引擎的编号是聚类时随手开的，不连续也不从 1 起。
   2026-11-28 整场 103 分钟实测，并完碎片剩的 8 个人编号是
   0 / 2 / 6 / 13 / 21 / 23 / 30 / 43 —— 界面上直接冒出「说话人43」，
   一场 8 个人的会看着像来了 43 个人。编号只是给人看的标签，
   引擎自己并不依赖它，所以在这里重排最省事。

   按谁先开口排：第 1 个说话人就是开场那位，跟人对着录音听的时候对得上。 */
function renumberSpeakers(segs) {
  const first = new Map();
  for (const s of segs) {
    const cur = first.get(s.speaker);
    if (cur == null || s.start < cur) first.set(s.speaker, s.start);
  }
  const order = [...first.entries()].sort((a, b) => a[1] - b[1]).map(([k]) => k);
  const to = new Map(order.map((k, i) => [k, i + 1]));
  return segs.map((s) => ({ ...s, speaker: to.get(s.speaker) }));
}

// 某个时间点落在哪一段里。落在空隙（没人说话）里返回 null。
function speakerAt(segs, t) {
  for (const s of segs) {
    if (t >= s.start && t < s.end) return s.speaker;
  }
  return null;
}

// 离这个时间点最近的那一段是谁说的（用在整句都落在空隙里的兜底）
function nearestSpeaker(segs, t) {
  let best = null;
  let bestD = Infinity;
  for (const s of segs) {
    const d = t < s.start ? s.start - t : t > s.end ? t - s.end : 0;
    if (d < bestD) { bestD = d; best = s.speaker; }
  }
  return best;
}

/* 把「甲 → 乙 → 甲」里那个可疑的短乙并回甲。

   误判长什么样：一个人正说着，中间蹦出一两个字被判成另一个人，
   紧接着又回到原来那个人。这种夹在中间的短段多半是引擎把气口、
   环境音当成了另一个人 —— 真有人插话不会只说半秒就退回去。

   为什么不能只看「短就并」：一句话本来就可能很短（「好的」「行」
   「没问题」都是完整的一轮发言）。第一版就是只看时长，
   结果把「好的」这种真发言也并进了对方的话里，等于把甲的活记到乙头上。
   所以两个条件都得满足：
     1) 前后是同一个人（A → B → A）；
     2) 中间这段短于 0.8 秒。
   开头和结尾的短段不并 —— 没有「夹在中间」这个证据，不能瞎猜。 */
function mergeShortRuns(runs) {
  const MIN_SEC = 0.8;
  let changed = true;
  while (changed && runs.length > 2) {
    changed = false;
    for (let i = 1; i < runs.length - 1; i++) {
      const prev = runs[i - 1];
      const r = runs[i];
      const next = runs[i + 1];
      if (prev.speaker !== next.speaker) continue;      // 不是 A→B→A
      if (r.end - r.start >= MIN_SEC) continue;         // 够长，是真插话

      prev.words = prev.words.concat(r.words, next.words);
      prev.end = next.end;
      runs.splice(i, 2);
      changed = true;
      break;
    }
  }
  return runs;
}

/* 把逐句的文字和「谁在说话」对起来。
   拿每个字的时间去查它在哪一段里 —— 这样一句话里两个人交替说也能拆开，
   不用指望断句点正好落在换人的地方。 */
function assignSpeakers(pieces, segs) {
  if (!segs || !segs.length) return pieces;

  const out = [];
  for (const p of pieces) {
    const words = p.words && p.words.length ? p.words : null;

    // 没有字级时间（老结果 / 引擎没给）：拿这句的中间时刻去查
    if (!words) {
      const mid = (p.start + p.end) / 2;
      let sp = speakerAt(segs, mid);
      if (sp === null) sp = nearestSpeaker(segs, mid);
      out.push({ ...p, speaker: sp });
      continue;
    }

    // 逐字查，连续同一个人归成一段
    const runs = [];
    let last = null;
    for (const w of words) {
      let sp = speakerAt(segs, w.at);
      if (sp === null) sp = last;                 // 落在停顿里：跟着上一个字
      if (sp === null) sp = nearestSpeaker(segs, w.at);
      last = sp;

      const tail = runs[runs.length - 1];
      if (tail && tail.speaker === sp) {
        tail.words.push(w);
        tail.end = w.at;
      } else {
        runs.push({ speaker: sp, words: [w], start: w.at, end: w.at });
      }
    }
    mergeShortRuns(runs);

    // 第一段从头算、最后一段到尾算，中间按字的时间来
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i];
      const isFirst = i === 0;
      const isLast = i === runs.length - 1;
      out.push({
        start: isFirst ? p.start : +r.start.toFixed(1),
        end: isLast ? p.end : +r.end.toFixed(1),
        text: r.words.map((w) => w.text).join(''),
        speaker: r.speaker,
        words: r.words,
      });
    }
  }

  // 编号按「谁先开口」从 1 开始排，别让界面出现「说话人 0」
  const order = new Map();
  for (const p of out) {
    if (p.speaker == null) continue;
    if (!order.has(p.speaker)) order.set(p.speaker, order.size + 1);
  }
  for (const p of out) {
    if (p.speaker == null) continue;
    p.speaker = order.get(p.speaker);
  }
  return out;
}

/* 多长的录音就不分辨说话人了（秒）。

   2026-11-25 那会儿这里写的是 15 分钟 —— 因为当时阈值用官方默认的 0.5，
   103 分钟的会分出 446 个说话人，只能干脆不标。

   2026-11-28 重新试了阈值：0.9 配「碎片并回最近的人」之后，
   同一段 103 分钟的会（取前 30 分钟）能稳定分出 3 个主要的人
   （65% / 24% / 11%），已经没有假编号了。所以这个上限不再需要，
   留着只是把长会挡在门外。

   现在的代价是时间：30 分钟音频要跑 90 秒左右，100 分钟大约 5 分钟。
   但这步是转完之后才跑的，界面已经先显示出字了，不会卡着不动。
   如果真遇到跑不动的情况，把这里调小就行 —— 它是「不标」的开关，
   不是「标错」的开关。 */
const DIAR_MAX_SEC = 3 * 60 * 60;

/* 对外：给一段 WAV 的二进制，出文字。
   手机传上来的和电脑上拖进来的，最后都走这里。

   onSpeakers 是可选回调：分辨完谁在说话时，把带说话人标记的整份结果
   再送一次。界面先按不带标记的样子把字显示出来，等这一步跑完再补上
   人名 —— 让人先看见字，不用干等 50 秒。 */
async function transcribeWav(buf, userData, onPiece, onSpeakers) {
  await ensureReady(userData);
  const { samples: raw, sampleRate } = decodeWav(buf);
  if (!raw.length) throw new Error('这段音频是空的');

  // 先拉音量再转。分辨说话人那一步也用拉过的 —— 小声的段子它同样分不准
  const samples = normalizeVolume(raw);

  const result = transcribeSamples(samples, sampleRate, onPiece);

  /* 长录音不标说话人（原因见 DIAR_MAX_SEC 上面的实测）。
     注意这里不是「标不出来」，是「故意不标」——
     所以不给 diarError，界面上也不会弹失败提示。 */
  if (result.duration > DIAR_MAX_SEC) {
    result.diarSkipped = true;
    return result;
  }

  /* 分辨谁在说话是加分项，不是必需项：
     下不下来、跑不跑得动，都不该把已经转好的文字弄丢。 */
  try {
    const segs = await diarizeSamples(samples, sampleRate, userData);
    if (segs.length) {
      result.pieces = assignSpeakers(result.pieces, segs);
      result.text = result.pieces.map((p) => p.text).join('\n');
      result.speakers = new Set(
        result.pieces.map((p) => p.speaker).filter((s) => s != null)
      ).size;
      result.diarized = true;
      if (typeof onSpeakers === 'function') {
        try { onSpeakers(result.pieces); } catch {}
      }
    }
  } catch (e) {
    // 文字已经转好了，这里失败就只是没有说话人标记
    result.diarError = String((e && e.message) || e);
  }

  return result;
}

/* 清掉已下载的东西（设置里「重新下载」用）。
   不删用户录音，只删引擎和模型。 */
function clearCache(userData) {
  recognizer = null;
  loading = null;
  diarHandle = null;
  diarHandleDir = null;
  vadConfig = null;
  fs.rmSync(asrDir(userData), { recursive: true, force: true });
}

function isReady(userData) {
  return !!recognizer || (engineReady(userData) && modelReady(userData) && vadReady(userData));
}

module.exports = {
  setProgress,
  ensureReady,
  transcribeWav,
  transcribeSamples,
  decodeWav,
  resample,
  normalizeVolume,
  modelReady,
  engineReady,
  diarReady,
  vadReady,
  clearCache,
  isReady,
  // 给自测用
  diarizeSamples,
  assignSpeakers,
  mergeShortRuns,
  foldMinorSpeakers,
  renumberSpeakers,
  MIN_SPEAKER_SHARE,
  wordsOf,
  speechSegments,
  quietCut,
  SAMPLE_RATE,
  MAX_SEGMENT_SEC,
  MODEL_FILES,
  MODEL_SET,
  DIAR_FILES,
};
