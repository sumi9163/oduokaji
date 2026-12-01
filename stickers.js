/* ============================================================
   表情包：存在自己这台电脑上
   ------------------------------------------------------------
   一张表情 = 一个图片文件 + 索引里的一条记录。
   文件放在 userData/pet-stickers/ 下面，索引是一份 JSON。

   为什么不全塞进 JSON：表情用久了会有几十张，
   每张几十 KB 的 base64 全堆在一个文件里，读一次就卡一下。
   现在 JSON 里只留一张小缩略图（几 KB），面板上摆缩略图，
   真正发出去的时候才去读原图。

   只做存取，不碰界面，也不碰 Electron，方便单独测。
   ============================================================ */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { decodeImage } = require('./chatroom');

const MAX_STICKERS = 120;          // 最多存这么多张，再多就顶掉最老的
const MAX_FILE = 300 * 1024;       // 单张上限（服务器那边是 400KB，留点余量）
const MAX_THUMB = 14 * 1024;       // 缩略图上限，太大就不要（界面能自己画占位）
const MAX_NAME = 24;
const ID_RE = /^[0-9a-f]{16}$/;
const EXT_MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' };

function cleanName(v) {
  const s = String(v == null ? '' : v).replace(/[\r\n\t]/g, ' ').trim();
  return s.slice(0, MAX_NAME);
}

// 缩略图只认 data:image/...，而且不能太大，不然索引文件会越来越胖
function cleanThumb(v) {
  const s = String(v || '');
  if (!/^data:image\/(png|jpeg|webp);base64,/i.test(s)) return '';
  return s.length * 0.75 <= MAX_THUMB ? s : '';
}

function num(v, max) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(n, max);
}

/* 一条记录要经得起「手改坏 / 老版本 / 混进怪东西」：
   对不上的一律当没有，别让整个面板崩掉。 */
function cleanEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '');
  const ext = String(raw.ext || '');
  if (!ID_RE.test(id)) return null;
  if (!EXT_MIME[ext]) return null;
  return {
    id,
    ext,
    name: cleanName(raw.name),
    at: Number(raw.at) || 0,
    w: num(raw.w, 100000),
    h: num(raw.h, 100000),
    thumb: cleanThumb(raw.thumb),
  };
}

function readList(indexFile) {
  try {
    const d = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
    const list = Array.isArray(d) ? d : (d && Array.isArray(d.list) ? d.list : []);
    return list.map(cleanEntry).filter(Boolean).slice(0, MAX_STICKERS);
  } catch { return []; }
}

function writeList(indexFile, list) {
  fs.mkdirSync(path.dirname(indexFile), { recursive: true });
  fs.writeFileSync(indexFile, JSON.stringify({ list: list.slice(0, MAX_STICKERS) }));
}

function fileOf(dir, entry) {
  return path.join(dir, entry.id + '.' + entry.ext);
}

/* 加一张表情。dataUrl 是图，thumb 是面板上用的小图。
   返回 { ok, list } 或 { ok:false, error }。 */
function addSticker(dir, indexFile, { dataUrl, thumb, name, w, h } = {}) {
  const dec = decodeImage(dataUrl);
  if (!dec) return { ok: false, error: '这不是能用的图片（只收 png / jpg / webp）' };
  if (dec.buf.length > MAX_FILE) return { ok: false, error: '这张图太大了，压小一点再加' };

  const id = crypto.randomBytes(8).toString('hex');
  const entry = {
    id,
    ext: dec.ext,
    name: cleanName(name) || '表情',
    at: Date.now(),
    w: num(w, 100000),
    h: num(h, 100000),
    thumb: cleanThumb(thumb),
  };

  const list = readList(indexFile);
  // 同一张图已经存过就不重复存（比较的是文件内容，不是名字）
  const same = list.find((it) => {
    try { return fs.readFileSync(fileOf(dir, it)).equals(dec.buf); } catch { return false; }
  });
  if (same) return { ok: true, list, duplicated: true };

  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(fileOf(dir, entry), dec.buf);
  } catch (err) {
    return { ok: false, error: '存不下来：' + String(err && err.message || err) };
  }

  list.unshift(entry);
  // 超出上限的，连文件一起清掉，别让硬盘只增不减
  const dropped = list.splice(MAX_STICKERS);
  for (const it of dropped) { try { fs.unlinkSync(fileOf(dir, it)); } catch {} }
  writeList(indexFile, list);
  return { ok: true, list, entry };
}

function removeSticker(dir, indexFile, id) {
  const key = String(id || '');
  const list = readList(indexFile);
  const hit = list.find((it) => it.id === key);
  if (!hit) return { ok: true, list };
  try { fs.unlinkSync(fileOf(dir, hit)); } catch {}
  writeList(indexFile, list.filter((it) => it.id !== key));
  return { ok: true, list: list.filter((it) => it.id !== key) };
}

// 发出去之前读原图，拼成 data URL
function readSticker(dir, indexFile, id) {
  const hit = readList(indexFile).find((it) => it.id === String(id || ''));
  if (!hit) return { ok: false, error: '这张表情已经不在了' };
  let buf;
  try { buf = fs.readFileSync(fileOf(dir, hit)); }
  catch { return { ok: false, error: '这张表情的文件找不到了，删掉重新加一张吧' }; }
  if (!buf.length || buf.length > MAX_FILE) return { ok: false, error: '这张表情坏掉了，删掉重新加一张吧' };
  return { ok: true, dataUrl: `data:${EXT_MIME[hit.ext]};base64,${buf.toString('base64')}`, entry: hit };
}

// 刚用过的挪到最前面，下次打开面板一眼就看见
function touchSticker(indexFile, id) {
  const key = String(id || '');
  const list = readList(indexFile);
  const i = list.findIndex((it) => it.id === key);
  if (i < 0) return list;
  const [hit] = list.splice(i, 1);
  list.unshift(hit);
  writeList(indexFile, list);
  return list;
}

module.exports = {
  MAX_STICKERS, MAX_FILE, MAX_THUMB,
  readList, addSticker, removeSticker, readSticker, touchSticker,
};
