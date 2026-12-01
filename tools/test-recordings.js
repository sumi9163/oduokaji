/* 录音库自测：纯 Node，不碰 Electron。
   ------------------------------------------------------------
   测什么：
   1) 存一段录音 → 文件真的在盘上，索引里多一条；
   2) 存的是原格式，一个字节都不改；
   3) 索引坏了 / 条目混进怪东西，不会把整个库带崩；
   4) 删录音能只删音频留文字，也能一起删干净；
   5) Range 解析（播放器拖进度条全靠它）；
   6) 路径穿越拿不到库外面的东西。

   跑法：node tools/test-recordings.js
   ============================================================ */

const path = require('path');
const os = require('os');
const fs = require('fs');

const R = require('../recordings');

let pass = 0, fail = 0;
const ok = (c, l, x) => {
  if (c) { pass++; console.log('  ✓ ' + l); }
  else { fail++; console.log('  ✗ ' + l + (x ? '：' + x : '')); }
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pak-rec-'));
const dir = path.join(tmp, 'pet-recordings');
const index = path.join(tmp, 'pet-recordings.json');

// 一段假的 webm：EBML 头 + 一些内容。够验「原样存原样取」了
const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(3000, 0x5a)]);

console.log('存一段录音');
let id = '';
{
  const r = R.addRecording(dir, index, { buf: webm, name: '周一例会', mime: 'audio/webm;codecs=opus', src: 'phone' });
  ok(r.ok === true, '存下来了');
  id = r.entry.id;
  ok(/^[0-9a-f]{16}$/.test(id), '文件名是 16 位随机串：' + id);
  ok(r.entry.ext === 'webm', '从 MIME 认出了扩展名');
  ok(r.entry.name === '周一例会', '名字记住了');
  ok(r.entry.size === webm.length, '大小对');
  ok(r.entry.audio === true && r.entry.hasText === false, '初始状态：有音频、没文字');

  const p = path.join(dir, id + '.webm');
  ok(fs.existsSync(p), '文件真的落在盘上');
  ok(fs.readFileSync(p).equals(webm), '存的是原格式，一个字节都没改');

  const list = R.readList(index);
  ok(list.length === 1 && list[0].id === id, '索引里多了一条');
}

console.log('\n名字和扩展名');
{
  const r = R.addRecording(dir, index, { buf: webm, name: '季度复盘.webm', mime: 'audio/webm' });
  ok(r.entry.name === '季度复盘', '存名字时把扩展名去掉（格式单独记着）：' + r.entry.name);
  ok(r.entry.ext === 'webm', '扩展名单独存着');
  const r2 = R.addRecording(dir, index, { buf: webm, name: '1.2.3 需求过一遍', mime: 'audio/webm' });
  ok(r2.entry.name === '1.2.3 需求过一遍', '名字里的点不当地去切');
  const r3 = R.addRecording(dir, index, { buf: webm, name: 'a.b.exe', mime: 'audio/webm' });
  ok(r3.entry.name === 'a.b.exe', '不认识的尾巴不当扩展名');
  R.removeRecording(dir, index, r.entry.id, false);
  R.removeRecording(dir, index, r2.entry.id, false);
  R.removeRecording(dir, index, r3.entry.id, false);
}

console.log('\n扩展名认法');
{
  ok(R.guessExt('', '会议.m4a') === 'm4a', '从文件名认 m4a');
  ok(R.guessExt('audio/mp4', '') === 'm4a', 'audio/mp4 归到 m4a');
  ok(R.guessExt('audio/mpeg', '') === 'mp3', 'audio/mpeg 归到 mp3');
  ok(R.guessExt('audio/ogg;codecs=opus', '') === 'ogg', 'ogg/opus 归到 ogg');
  ok(R.guessExt('application/octet-stream', 'x.exe') === '', '不认识的格式不收');
  ok(R.addRecording(dir, index, { buf: webm, name: 'x.exe', mime: 'application/octet-stream' }).ok === false,
    '不认识的格式存的时候直接拒掉');
  ok(R.addRecording(dir, index, { buf: Buffer.alloc(0), name: '空' }).ok === false, '空的不收');
}

console.log('\n文字和纪要');
{
  const raw = [{ start: 0, end: 2.5, text: '大家好', speaker: 1 }];
  const r1 = R.saveText(dir, index, id, { raw, dur: 187.4 });
  ok(r1.ok === true, '原文存下来了');
  const t1 = R.readText(dir, id);
  ok(t1 && t1.raw.length === 1 && t1.raw[0].text === '大家好', '原文读得回来');
  ok(R.findEntry(index, id).dur === 187.4, '时长顺手补进索引了');
  ok(R.findEntry(index, id).hasText === true, '标上了「有文字」');

  // 只存纪要：原文不能丢
  R.saveText(dir, index, id, { minutes: '# 纪要\n- 定了 A' });
  const t2 = R.readText(dir, id);
  ok(t2.raw.length === 1 && t2.raw[0].text === '大家好', '只存纪要时，原文还在');
  ok(t2.minutes.includes('定了 A'), '纪要也存上了');

  // 只存原文：纪要不能丢（重新转写时就是这样）
  R.saveText(dir, index, id, { raw: [{ start: 0, text: '重新转的' }], dur: 190 });
  const t3 = R.readText(dir, id);
  ok(t3.raw[0].text === '重新转的', '原文更新了');
  ok(t3.minutes.includes('定了 A'), '重新转写没把上次的纪要冲掉');

  ok(R.readText(dir, 'ffffffffffffffff') === null, '没有的那条读出来是 null，不报错');
  ok(R.readText(dir, '../etc/passwd') === null, '乱写的 id 直接当没有');
}

console.log('\n只删录音、留文字');
{
  const r = R.removeRecording(dir, index, id, true);
  ok(r.ok === true, '删掉了');
  ok(!fs.existsSync(path.join(dir, id + '.webm')), '音频文件没了');
  const e = R.findEntry(index, id);
  ok(e && e.audio === false, '记录还在，标着「录音已删」');
  ok(e.hasText === true, '文字还挂着');
  ok(R.readText(dir, id).minutes.includes('定了 A'), '纪要一个字没少');
  ok(R.readAudio(dir, index, id).ok === false, '音频读不出来了，并且是「失败」不是崩');
}

console.log('\n一起删干净');
{
  const r2 = R.addRecording(dir, index, { buf: webm, name: '第二段', mime: 'audio/webm' });
  const id2 = r2.entry.id;
  R.saveText(dir, index, id2, { raw: [{ start: 0, text: 'x' }], minutes: '# y' });

  const r = R.removeRecording(dir, index, id2, false);
  ok(r.ok === true, '删掉了');
  ok(!fs.existsSync(path.join(dir, id2 + '.webm')), '音频没了');
  ok(!fs.existsSync(path.join(dir, id2 + '.text.json')), '文字也没了');
  ok(R.findEntry(index, id2) === null, '索引里的记录也拿掉了');
  ok(R.removeRecording(dir, index, id2, false).ok === false, '再删一次会说「不在库里」，不报错');
}

console.log('\n索引坏掉的时候');
{
  const backup = fs.readFileSync(index, 'utf8');
  fs.writeFileSync(index, '{ 这不是 JSON');
  ok(Array.isArray(R.readList(index)) && R.readList(index).length === 0, '坏掉的索引当成空库，不崩');
  fs.writeFileSync(index, JSON.stringify({
    list: [
      { id: '0123456789abcdef', ext: 'webm', name: '好的' },
      { id: '不是十六进制', ext: 'webm', name: '坏的' },
      { id: 'fedcba9876543210', ext: 'exe', name: '不认识的格式' },
      null,
      '一坨字符串',
    ],
  }));
  const list = R.readList(index);
  ok(list.length === 1 && list[0].id === '0123456789abcdef', '坏条目被挑掉，好的留下');
  ok(list[0].name === '好的', '好的那条内容对');
  fs.writeFileSync(index, backup);
}

console.log('\nRange 解析（拖进度条全靠它）');
{
  ok(R.parseRange(1000, 'bytes=0-99').start === 0 && R.parseRange(1000, 'bytes=0-99').end === 99, 'bytes=0-99');
  ok(R.parseRange(1000, 'bytes=500-').start === 500 && R.parseRange(1000, 'bytes=500-').end === 999, 'bytes=500- 到结尾');
  ok(R.parseRange(1000, 'bytes=-100').start === 900, 'bytes=-100 取最后 100 字节');
  const clamp = R.parseRange(1000, 'bytes=900-5000');
  ok(clamp.start === 900 && clamp.end === 999, '尾巴超出就截到文件末尾');
  ok(R.parseRange(1000, 'bytes=1000-').invalid === true, '起点越界 → 416');
  ok(R.parseRange(1000, 'bytes=500-400').invalid === true, '起点大于终点 → 416');
  ok(R.parseRange(1000, 'bytes=-0').invalid === true, 'bytes=-0 → 416');
  ok(R.parseRange(1000, 'bytes=abc') === null, '看不懂的 Range 当没有，整段发');
  ok(R.parseRange(1000, null) === null, '没有 Range 就整段发');
}

console.log('\n播放地址');
{
  const r = R.addRecording(dir, index, { buf: webm, name: '可播的', mime: 'audio/webm' });
  const got = R.audioPathFor(dir, index, r.entry.id);
  ok(got && got.path.endsWith(r.entry.id + '.webm'), '拿得到真实路径');
  ok(got.mime === 'audio/webm', 'MIME 对得上');
  ok(R.audioPathFor(dir, index, '../../windows/win.ini') === null, '路径穿越拿不到');
  ok(R.audioPathFor(dir, index, 'ffffffffffffffff') === null, '库里没有的 id 拿不到');

  // 文件被人手动删了：也得说「没有」，不能让上层去撞一个不存在的文件
  fs.unlinkSync(got.path);
  ok(R.audioPathFor(dir, index, r.entry.id) === null, '文件不在了也说「没有」');
}

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(`\n通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
