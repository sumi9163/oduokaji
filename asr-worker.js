/* ============================================================
   会议纪要 · 转写后台线程
   ------------------------------------------------------------
   识别是纯 CPU 的活儿，30 分钟录音要跑 25 秒。放在主进程里跑，
   这 25 秒桌宠就僵住了（点它没反应、菜单弹不出来）。
   所以丢到 worker 线程里，主进程该干嘛干嘛。

   worker 里能加载原生模块 —— 这点单独验过（见 asr.js 文件头的坑 6）。

   消息约定：
     主进程 → 这里   { type: 'transcribe', filePath }
     这里 → 主进程   { type: 'progress', payload }  下载 / 加载 / 转写进度
                     { type: 'piece', piece, info } 每转完一句立刻报
                     { type: 'speakers', pieces }   分辨完谁在说话，补一次完整的
                     { type: 'done', result }       全部转完
                     { type: 'error', message }     出错
   ============================================================ */

const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const path = require('path');

const asr = require(path.join(__dirname, 'asr.js'));

const userData = workerData.userData;

// 下载、加载、自检的进度，原样转给主进程
asr.setProgress((payload) => {
  parentPort.postMessage({ type: 'progress', payload });
});

let busy = false;

parentPort.on('message', async (msg) => {
  if (!msg || msg.type !== 'transcribe') return;
  if (busy) {
    parentPort.postMessage({ type: 'error', message: '正在转写上一段，等它转完' });
    return;
  }

  busy = true;
  try {
    let buf;
    try {
      buf = fs.readFileSync(msg.filePath);
    } catch (e) {
      throw new Error('读不了这个文件：' + (e.code === 'ENOENT' ? '文件不在了' : e.message));
    }

    const result = await asr.transcribeWav(
      buf,
      userData,
      // 每转完一句立刻推：界面先看到字，不用等全部跑完
      (piece, info) => {
        parentPort.postMessage({ type: 'piece', piece, info });
      },
      // 分辨完谁在说话再推一次：界面上把已经显示的字补上人名
      (pieces) => {
        parentPort.postMessage({ type: 'speakers', pieces });
      }
    );

    parentPort.postMessage({ type: 'done', result });
  } catch (e) {
    parentPort.postMessage({ type: 'error', message: String(e && e.message || e) });
  } finally {
    busy = false;
  }
});
