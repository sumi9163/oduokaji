/* ============================================================
   会议录音库：把录音存在自己这台电脑上
   ------------------------------------------------------------
   一条录音 = 一个音频文件 + 一份可选文字 + 索引里的一条记录。
   音频放在 userData/pet-recordings/ 下面，原样存（不转码）。
   文字放在同一个目录，<id>.text.json。

   为什么录音和文字分开存：
   录音大（一小时十几到几十 MB），文字小（几十 KB）。
   分开存，删录音的时候就能只删录音、把纪要留下 —— 多数人
   清空间的时候想清的是录音，不是自己开会记下来的东西。

   为什么存原格式不转 WAV：
   手机传上来的是 webm/m4a，本来就是压缩过的，一小时约 15MB。
   转成 WAV 会涨 20~40 倍，而且转码还要多等几秒。
   两端都能直接播原格式，没必要为了统一而把体积放大。

   为什么文件名用随机 16 位十六进制：
   跟表情包、聊天图片一个规矩。用户给的文件名里可能有斜杠、
   中文标点、超长串，直接当文件名会出各种事。名字单独存在
   索引里，文件本身用不会冲突的 id。

   只做存取，不碰界面，也不碰 Electron，方便单独测。
   ============================================================ */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// 一个录音最长能有多久不设限，但文件大小要有个顶：300MB 跟手机上传那边对齐
const MAX_FILE = 300 * 1024 * 1024;
const MAX_NAME = 60;
const MAX_TEXT = 8 * 1024 * 1024;   // 一份文字（原文 + 纪要）的顶，正常几十 KB

const ID_RE = /^[0-9a-f]{16}$/;

// 只认这几种音频。手机和电脑上常见的就是这些。
const EXT_MIME = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  webm: 'audio/webm',
  flac: 'audio/flac',
  wma: 'audio/x-ms-wma',
};

/* 从 MIME 或文件名猜扩展名。
   手机传上来的只有 Content-Type（audio/webm;codecs=opus 这种），
   电脑上选的只有文件名。两条路都收，最后都归到一个扩展名上。 */
function guessExt(mime, name) {
  const byName = String(name || '').match(/\.([A-Za-z0-9]{1,5})$/);
  if (byName) {
    const e = byName[1].toLowerCase();
    if (EXT_MIME[e]) return e;
  }
  const m = String(mime || '').toLowerCase();
  if (/webm/.test(m)) return 'webm';
  if (/mp4|m4a|aac/.test(m)) return 'm4a';
  if (/ogg|opus/.test(m)) return 'ogg';
  if (/mpeg|mp3/.test(m)) return 'mp3';
  if (/wav/.test(m)) return 'wav';
  if (/flac/.test(m)) return 'flac';
  return '';
}

function cleanName(v, fallback) {
  const s = String(v == null ? '' : v).replace(/[\r\n\t]/g, ' ').trim();
  return s.slice(0, MAX_NAME) || fallback || '录音';
}

/* 存名字的时候把扩展名去掉：格式已经单独记在 ext 里了，
   界面上再挂个「.webm」只是噪音（要拼回文件名的地方自己拼）。
   只去掉认得出来的音频后缀 —— 「1.2.3 讨论」这种别乱切。 */
function nameWithoutExt(name) {
  const m = String(name || '').match(/^(.+)\.([A-Za-z0-9]{1,5})$/);
  if (m && EXT_MIME[m[2].toLowerCase()]) return m[1].trim();
  return String(name || '');
}

/* 一条记录要经得起「手改坏 / 老版本 / 混进怪东西」：
   对不上的一律当没有，别让整个列表崩掉。 */
function cleanEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '');
  const ext = String(raw.ext || '');
  if (!ID_RE.test(id)) return null;
  if (ext && !EXT_MIME[ext]) return null;

  const size = Math.round(Number(raw.size));
  const dur = Number(raw.dur);

  return {
    id,
    ext,
    mime: EXT_MIME[ext] || 'application/octet-stream',
    name: cleanName(raw.name),
    at: Number(raw.at) || 0,
    // dur 是秒。转写完才知道准确值，之前是 0（界面显示「时长未知」）
    dur: Number.isFinite(dur) && dur > 0 ? +dur.toFixed(1) : 0,
    size: Number.isFinite(size) && size > 0 ? Math.min(size, MAX_FILE) : 0,
    src: raw.src === 'phone' ? 'phone' : 'file',
    // 录音文件还在不在。只删录音留文字的时候会变成 false
    audio: raw.audio !== false,
    hasText: !!raw.hasText,
  };
}

function fileOf(dir, entry) {
  return path.join(dir, entry.id + '.' + entry.ext);
}
function textOf(dir, id) {
  return path.join(dir, id + '.text.json');
}

function readList(indexFile) {
  try {
    const d = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
    const list = Array.isArray(d) ? d : (d && Array.isArray(d.list) ? d.list : []);
    return list.map(cleanEntry).filter(Boolean);
  } catch { return []; }
}

function writeList(indexFile, list) {
  fs.mkdirSync(path.dirname(indexFile), { recursive: true });
  fs.writeFileSync(indexFile, JSON.stringify({ list }));
}

/* 存一段录音。buf 是原始音频，原样写盘。
   name 是给人看的名字，mime/type 用来定扩展名。
   返回 { ok, entry, list } 或 { ok:false, error }。 */
function addRecording(dir, indexFile, { buf, name, mime, type, src } = {}) {
  if (!buf || !buf.length) return { ok: false, error: '没收到录音内容' };
  const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  if (bytes.length > MAX_FILE) return { ok: false, error: '这段录音太大了' };

  const ext = guessExt(mime || type, name);
  if (!ext) return { ok: false, error: '这个格式存不了（只收 wav / mp3 / m4a / webm / ogg 这些）' };

  const id = crypto.randomBytes(8).toString('hex');
  const entry = {
    id,
    ext,
    mime: EXT_MIME[ext],
    name: cleanName(nameWithoutExt(name)),
    at: Date.now(),
    dur: 0,
    size: bytes.length,
    src: src === 'phone' ? 'phone' : 'file',
    audio: true,
    hasText: false,
  };

  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(fileOf(dir, entry), bytes);
  } catch (err) {
    return { ok: false, error: '存不下来：' + String(err && err.message || err) };
  }

  const list = readList(indexFile);
  list.unshift(entry);
  try {
    writeList(indexFile, list);
  } catch (err) {
    // 索引写不进去就把刚落的文件删掉，别留个没人认领的孤儿文件
    try { fs.unlinkSync(fileOf(dir, entry)); } catch {}
    return { ok: false, error: '索引写不进去：' + String(err && err.message || err) };
  }
  return { ok: true, entry, list };
}

/* 读一段录音的音频内容（重新转写、下载时用）。
   返回 { ok, buf, entry } 或 { ok:false, error }。 */
function readAudio(dir, indexFile, id) {
  const entry = findEntry(indexFile, id);
  if (!entry) return { ok: false, error: '这段录音不在库里' };
  if (!entry.audio) return { ok: false, error: '这段录音的文件已经删了，只剩文字' };
  try {
    return { ok: true, buf: fs.readFileSync(fileOf(dir, entry)), entry };
  } catch (err) {
    return { ok: false, error: err && err.code === 'ENOENT' ? '录音文件不在了' : String(err && err.message || err) };
  }
}

function findEntry(indexFile, id) {
  if (!ID_RE.test(String(id || ''))) return null;
  return readList(indexFile).find((e) => e.id === id) || null;
}

/* 读一段录音的文字。没有文字返回 null。 */
function readText(dir, id) {
  if (!ID_RE.test(String(id || ''))) return null;
  try {
    const d = JSON.parse(fs.readFileSync(textOf(dir, id), 'utf8'));
    return {
      raw: Array.isArray(d.raw) ? d.raw : [],
      minutes: String(d.minutes || ''),
      speakers: Number(d.speakers) || 0,
    };
  } catch { return null; }
}

/* 存一段录音的文字。dur 顺手把时长补进索引里 ——
   转写跑完才知道准确时长，存文字的时候正好一起更新。

   raw 和 minutes 分开更新：转写跑完只送 raw（这时候还没有纪要），
   AI 整理完只送 minutes。没送的那一半保留原来的，不然
   重新转一次就把上次整理好的纪要冲掉了。 */
function saveText(dir, indexFile, id, { raw, minutes, speakers, dur } = {}) {
  const entry = findEntry(indexFile, id);
  if (!entry) return { ok: false, error: '这段录音不在库里' };

  const old = readText(dir, id) || { raw: [], minutes: '', speakers: 0 };
  /* 说话人数得跟着 raw 一起更新，不能用「新的是 0 就留旧的」——
     重新转写一段长录音时，新结果是「不标说话人」（0 人），
     旧结果里却是几百个假编号。留旧的等于把假编号永久钉死。 */
  const speakersNext = Number.isFinite(Number(speakers)) ? Number(speakers)
    : (Array.isArray(raw) ? 0 : (old.speakers || 0));

  /* 文字被换掉了，旧纪要就得扔 —— 它描述的是另一段文字。
     2026-11-25 实际撞上的：一段 21 秒的录音重转后，原文只剩说话人1，
     纪要里却还写着「说话人2仅回应『想』」，而那个说话人2 根本不存在了。
     以前这里是「没送 minutes 就留旧的」，本意是别冲掉整理好的纪要，
     但没区分「只存了纪要」和「文字换过了」两种情况。
     现在：文字变了（或这次带了新文字进来）就清空纪要，逼着重新整理。

     比对只看「句子文字 + 起止时间」，不看 words ——
     words 里是每个字的时间戳，浮点处理上有一丁点差别就会误判成「变了」，
     把好好的纪要清掉。判断「这段文字还是不是原来那段」，
     看句子本身就够了。 */
  const sig = (list) => (Array.isArray(list) ? list : [])
    .map((p) => `${p && p.start}|${p && p.end}|${p && p.text}`).join('\n');
  const rawChanged = Array.isArray(raw) && sig(raw) !== sig(old.raw);

  const payload = {
    raw: Array.isArray(raw) ? raw : old.raw,
    minutes: typeof minutes === 'string' ? minutes : (rawChanged ? '' : old.minutes),
    speakers: speakersNext,
  };

  const body = JSON.stringify(payload);
  if (Buffer.byteLength(body) > MAX_TEXT) return { ok: false, error: '文字太长了，存不下' };

  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(textOf(dir, id), body);
  } catch (err) {
    return { ok: false, error: '文字存不下来：' + String(err && err.message || err) };
  }

  const list = readList(indexFile);
  const it = list.find((e) => e.id === id);
  if (it) {
    it.hasText = true;
    const d = Number(dur);
    if (Number.isFinite(d) && d > 0) it.dur = +d.toFixed(1);
    writeList(indexFile, list);
  }
  return { ok: true };
}

/* 删一段录音。
   keepText=true  → 只删音频文件，记录和文字留着（entry.audio 变 false）
   keepText=false → 音频和文字一起删，记录也从索引里拿掉
   返回 { ok, list }。 */
function removeRecording(dir, indexFile, id, keepText) {
  const list = readList(indexFile);
  const i = list.findIndex((e) => e.id === id);
  if (i < 0) return { ok: false, error: '这段录音不在库里' };

  const entry = list[i];
  if (entry.audio) {
    try { fs.unlinkSync(fileOf(dir, entry)); } catch {}
  }

  if (keepText && entry.hasText) {
    entry.audio = false;
    list[i] = entry;
    try { writeList(indexFile, list); } catch (err) {
      return { ok: false, error: String(err && err.message || err) };
    }
    return { ok: true, list };
  }

  try { fs.unlinkSync(textOf(dir, id)); } catch {}
  list.splice(i, 1);
  try { writeList(indexFile, list); } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
  return { ok: true, list };
}

/* 解析 Range 头。播放器要拖进度条就必须支持这个 ——
   不支持的话 iOS 上根本播不了，安卓上拖不动。

   返回 null        → 没有 Range，整段发
   返回 {invalid}   → Range 写得不对 / 越界，回 416
   返回 {start,end} → 发这一段，回 206 */
function parseRange(size, header) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m) return null;
  const hasStart = m[1] !== '';
  const hasEnd = m[2] !== '';
  if (!hasStart && !hasEnd) return null;

  if (!hasStart) {
    // bytes=-500 → 最后 500 字节
    const n = Math.min(Number(m[2]), size);
    if (!(n > 0)) return { invalid: true };
    return { start: size - n, end: size - 1 };
  }

  let start = Number(m[1]);
  let end = hasEnd ? Number(m[2]) : size - 1;
  if (end >= size) end = size - 1;
  if (start >= size || start > end) return { invalid: true };
  return { start, end };
}

/* 手机上要播放的地址用这个判断：只认库里真实存在的 id，
   别的（含路径穿越）一律不给。 */
function audioPathFor(dir, indexFile, id) {
  const entry = findEntry(indexFile, id);
  if (!entry || !entry.audio) return null;
  const p = fileOf(dir, entry);
  try {
    if (!fs.statSync(p).isFile()) return null;
  } catch { return null; }
  return { path: p, mime: entry.mime, entry };
}

module.exports = {
  addRecording,
  readAudio,
  readText,
  saveText,
  removeRecording,
  findEntry,
  audioPathFor,
  parseRange,
  readList,
  cleanEntry,
  guessExt,
  EXT_MIME,
  MAX_FILE,
  MAX_NAME,
};
