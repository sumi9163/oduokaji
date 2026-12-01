/* ============================================================
   剪贴板兼容层
   ============================================================
   老版本 Electron（33）用的是同步那套：readText / readImage / writeText / writeImage。
   新版本 Electron（44）换成了网页版那套：read / write + ClipboardItem，全是 Promise。
   这里统一成三个异步函数，两个版本都能跑，上层不用管底下是哪套。

   读出来统一长这样：
     { type: 'image', png: Buffer, w, h }   一张图
     { type: 'text',  text: '...' }         一段文字
     { type: '' }                           空的（或者读不了）
   ============================================================ */
const { clipboard, nativeImage, ClipboardItem } = require('electron');

// 有 readImage 就是老 API；新 API 里这个方法被拿掉了
const isNewApi = typeof clipboard.readImage !== 'function';

async function read() {
  try {
    if (isNewApi) {
      const items = await clipboard.read();
      let text = '';
      for (const it of items) {
        const types = (it && it.types) || [];
        // 图优先（跟老版本行为一致）
        const imgType = types.find((t) => /^image\//.test(t));
        if (imgType) {
          const blob = await it.getType(imgType);
          const buf = Buffer.from(await blob.arrayBuffer());
          const img = nativeImage.createFromBuffer(buf);
          if (!img.isEmpty()) {
            const s = img.getSize();
            return { type: 'image', png: img.toPNG(), w: s.width, h: s.height };
          }
        }
        const txtType = types.find((t) => /^text\//.test(t));
        if (txtType && !text) {
          const blob = await it.getType(txtType);
          text = await blob.text();
        }
      }
      return text ? { type: 'text', text } : { type: '' };
    }

    // 老 API：同步的
    const img = clipboard.readImage();
    if (img && !img.isEmpty()) {
      const s = img.getSize();
      return { type: 'image', png: img.toPNG(), w: s.width, h: s.height };
    }
    const txt = clipboard.readText();
    return txt ? { type: 'text', text: txt } : { type: '' };
  } catch {
    return { type: '' };
  }
}

async function writeText(text) {
  if (isNewApi) {
    const item = new ClipboardItem({ 'text/plain': new Blob([String(text)], { type: 'text/plain' }) });
    await clipboard.write([item]);
  } else {
    clipboard.writeText(String(text));
  }
}

async function writeImage(pngBuffer) {
  if (isNewApi) {
    const item = new ClipboardItem({ 'image/png': new Blob([pngBuffer], { type: 'image/png' }) });
    await clipboard.write([item]);
  } else {
    clipboard.writeImage(nativeImage.createFromBuffer(pngBuffer));
  }
}

module.exports = { read, writeText, writeImage, isNewApi };
