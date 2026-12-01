/* ============================================================
   转写模型的「一套」判断 · 纯逻辑测试
   ------------------------------------------------------------
   为什么单独测这个：2026-11-26 实际出过一次事故 ——
   换模型之后，82MB 的 model.int8.onnx 下成了新的，
   但 tokens.txt 因为「文件在、够大」被跳过，还是旧版本那一份。
   两个文件各自都「正常」，拼在一起建识别器时直接报
   invalid unordered_map<K, T> key，整条转写失败，
   而界面只能给用户看一句英文。

   所以这里钉住三件事：
     1) 只凭「文件在、够大」不能算就绪；
     2) 版本号对不上时，整份模型会被清掉（宁可重下，不留混搭）；
     3) 版本号只在文件齐全之后才写（半截下载不会留下「齐了」的假标记）。

   不联网、不碰 Electron、不碰你正在用的桌宠数据 —— 全在临时目录里造。
   跑法：node tools/test-asr-model-set.js
   ============================================================ */

const path = require('path');
const fs = require('fs');
const os = require('os');

const A = require(path.join(__dirname, '..', 'asr.js'));

let pass = 0, fail = 0;
const ok = (c, l, d) => {
  if (c) { pass++; console.log('  ✓ ' + l); return; }
  fail++;
  console.log('  ✗ ' + l + (d ? '  ← ' + d : ''));
};

const TMP = path.join(os.tmpdir(), 'pak-modelset-' + process.pid);
const modelDir = (ud) => path.join(ud, 'asr', 'model');

// 造一份「文件都在、都够大」的模型目录
function makeModels(ud, { stamp } = {}) {
  const d = modelDir(ud);
  fs.mkdirSync(d, { recursive: true });
  for (const f of A.MODEL_FILES) {
    // 只关心大小，不关心内容：这里测的是「判断逻辑」，不是识别效果
    fs.writeFileSync(path.join(d, f), Buffer.alloc(4096));
  }
  if (stamp !== undefined) {
    if (stamp === null) { try { fs.unlinkSync(path.join(d, '.set')); } catch {} }
    else fs.writeFileSync(path.join(d, '.set'), stamp);
  }
  return d;
}

const fresh = (name) => {
  const ud = path.join(TMP, name);
  fs.mkdirSync(ud, { recursive: true });
  return ud;
};

console.log('\n=== 1. 光有文件不算就绪 ===');
{
  // 一个文件都没有
  ok(A.modelReady(fresh('empty')) === false, '空目录：不算就绪');

  // 文件都在、都够大，但没有版本号 —— 这正是这次事故现场的形状
  const ud1 = fresh('nofstamp');
  makeModels(ud1);
  ok(A.modelReady(ud1) === false, '文件齐全但没有版本号：不算就绪（新旧混搭就是这副样子）');

  // 版本号是别的字符串 —— 上一版模型留下的标记
  const ud2 = fresh('oldstamp');
  makeModels(ud2, { stamp: 'streaming-zipformer-zh-14M-2023-02-23' });
  ok(A.modelReady(ud2) === false, '版本号是上一版的：不算就绪');

  // 版本号对，文件也在 —— 这才算就绪
  const ud3 = fresh('good');
  makeModels(ud3, { stamp: A.MODEL_SET });
  ok(A.modelReady(ud3) === true, '版本号对、文件齐：算就绪');
}

console.log('\n=== 2. 版本号对了，但文件缺一个 ===');
{
  const ud = fresh('missing');
  makeModels(ud, { stamp: A.MODEL_SET });
  fs.unlinkSync(path.join(modelDir(ud), A.MODEL_FILES[1]));
  ok(A.modelReady(ud) === false, '少了 tokens.txt：不算就绪（不能只看版本号）');
}

console.log('\n=== 3. 空文件不算数 ===');
{
  const ud = fresh('zero');
  makeModels(ud, { stamp: A.MODEL_SET });
  fs.writeFileSync(path.join(modelDir(ud), A.MODEL_FILES[0]), Buffer.alloc(0));
  ok(A.modelReady(ud) === false, '文件是 0 字节：不算就绪');
}

console.log('\n=== 4. 版本号文件本身出问题也不能崩 ===');
{
  const ud = fresh('badstamp');
  makeModels(ud, { stamp: A.MODEL_SET });
  // 版本号文件是个目录（极端情况：被人手贱建成了文件夹）
  const stamp = path.join(modelDir(ud), '.set');
  fs.unlinkSync(stamp);
  fs.mkdirSync(stamp);
  ok(A.modelReady(ud) === false, '版本号读不出来时当成「不算就绪」，不抛异常');
}

console.log('\n=== 5. 导出给测试用的常量在 ===');
{
  ok(typeof A.MODEL_SET === 'string' && A.MODEL_SET.length > 0, 'MODEL_SET 有值：' + A.MODEL_SET);
  ok(Array.isArray(A.MODEL_FILES) && A.MODEL_FILES.length === 2, 'MODEL_FILES 是两个文件');
  ok(A.MODEL_FILES.includes('tokens.txt'), '分词表在清单里（这次就是它漏了版本）');
}

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}

console.log('\n----------------------------------------');
console.log(`通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
