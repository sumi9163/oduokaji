/* ============================================================
   会议纪要 · 手机录音上传
   ------------------------------------------------------------
   开会时手机放桌上录音，比抱着笔记本方便。所以这里临时开一台
   https 小服务器，手机连上同一个 Wi-Fi、扫码打开网页就能录，
   录完点上传，这边直接进会议纪要窗口。

   几个绕不开的约束（改代码前先看）：
   1. 必须是 https。手机浏览器只给「安全页面」开麦克风，
      http://192.168.x.x 一按录音就报「需要 HTTPS」。
      证书是自己签的（phone-cert.js），手机上会弹一次警告，
      点「继续前往」就好。
   2. 必须有令牌。局域网里谁都能访问这个端口，不带令牌就能传，
      等于谁都能往你屏幕上塞音频。网址里带一个随机会话号，
      每次开都不一样。
   3. 手机传上来的多半是 webm/opus（安卓）或 mp4/aac（苹果）。
      不在手机上转码 —— 手机内存小，一小时的会转 WAV 要几百 MB。
      原样传上来，交给桌面这边 Chromium 解（它什么都能解）。
   4. 只在需要时开着。用户关掉面板、或者 30 分钟没人动，就自己关。
      一直开着个 https 端口不是好事。

   这个文件不碰 Electron，方便单独测（tools/test-phone.js）。
   ============================================================ */

const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const phoneCert = require('./phone-cert');

const DEFAULT_PORT = 47830;
const PORT_TRIES = 8;
const MAX_BYTES = 300 * 1024 * 1024;   // 一小时 opus 约 15MB，300MB 是留给高码率的
const IDLE_MS = 30 * 60 * 1000;        // 30 分钟没动静就自己关

/* ---------- 网卡 ----------
   跟聊天室用的是同一套判断：跳过没连上的网卡（169.254 开头那些）。 */
function lanAddresses() {
  const os = require('os');
  const out = [];
  let nets;
  try { nets = os.networkInterfaces(); } catch { return out; }
  for (const list of Object.values(nets)) {
    for (const n of list || []) {
      if (!n || n.family !== 'IPv4' || n.internal) continue;
      if (n.address.startsWith('169.254.')) continue;
      out.push(n.address);
    }
  }
  return out;
}

/* ---------- 手机那页 ----------
   全部内联。手机打开的是一个独立网页，没有构建步骤，也不能引用
   项目里的文件 —— 这台服务器只服务这一个页面。 */
const PHONE_PAGE = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#fbf6f1">
<title>会议录音</title>
<style>
  /* 配色跟桌宠窗口一致（theme.css）：暖米色底、淡紫主色、深灰紫正文。
     手机页是服务器单独发的，引不到项目里的 theme.css，
     所以这套变量在这里抄了一份，改的时候两边一起改。 */
  :root {
    color-scheme: light;
    --ink: #3c3546;
    --ink2: #6f6679;
    --ink3: #9b93a3;
    --line: rgba(108, 86, 128, .12);
    --card: rgba(255, 255, 255, .84);
    --accent: #8a6bb5;
    --accent-deep: #7a5fa8;
    --accent-soft: #c9b4dc;
    --good: #4f9a72;
    --bad: #c0736b;
  }
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  html { height: 100%; }
  body {
    margin: 0; min-height: 100%; color: var(--ink);
    font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    /* 跟桌宠窗口同一套底色：暖米色渐变 + 两团淡紫柔光 */
    background:
      radial-gradient(120% 60% at 12% 0%, #f6ecf3 0%, transparent 60%),
      radial-gradient(110% 55% at 92% 8%, #eeeaf8 0%, transparent 62%),
      linear-gradient(170deg, #fbf6f1 0%, #f7f2ee 55%, #f4f1f6 100%);
    background-attachment: fixed;
    user-select: none;
    -webkit-user-select: none;
    display: flex; flex-direction: column;
    padding-bottom: env(safe-area-inset-bottom);
  }
  [hidden] { display: none !important; }

  /* ---- 顶栏 + 页签 ---- */
  header {
    position: sticky; top: 0; z-index: 5;
    background: rgba(255, 255, 255, .72);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--line);
    padding-top: env(safe-area-inset-top);
  }
  .titleRow {
    display: flex; align-items: center; gap: 7px;
    padding: 12px 18px 8px;
  }
  .titleRow .star {
    width: 13px; height: 13px; flex: none;
    background: linear-gradient(120deg, #8a6bb5, #b57f9c);
    -webkit-mask: url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M12 2l2 6 6 2-6 2-2 6-2-6-6-2 6-2z'/%3E%3C/svg%3E") center/contain no-repeat;
    mask: url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M12 2l2 6 6 2-6 2-2 6-2-6-6-2 6-2z'/%3E%3C/svg%3E") center/contain no-repeat;
  }
  h1 { font-size: 16px; font-weight: 650; margin: 0; letter-spacing: .02em; }

  nav { display: flex; gap: 6px; padding: 0 14px 10px; }
  nav button {
    flex: 1; padding: 8px 0; border: 0; border-radius: 10px;
    background: transparent; color: var(--ink2);
    font: inherit; font-size: 14px; font-weight: 600; cursor: pointer;
    transition: background .18s, color .18s;
  }
  nav button.on { background: rgba(138, 107, 181, .14); color: var(--accent-deep); }

  /* ---- 录音页 ---- */
  #recPane {
    flex: 1; display: flex; flex-direction: column;
    align-items: center; justify-content: center;
    padding: 26px 22px calc(30px + env(safe-area-inset-bottom));
  }
  .sub { color: var(--ink2); font-size: 13px; margin: 0 0 26px; text-align: center; }

  .recWrap { position: relative; width: 168px; height: 168px; display: grid; place-items: center; }
  .ring {
    position: absolute; inset: 0; border-radius: 50%;
    border: 2px solid var(--accent-soft); opacity: 0; pointer-events: none;
  }
  body.on .ring { animation: pulse 2s ease-out infinite; }
  body.on .ring:nth-child(2) { animation-delay: .6s; }
  body.on .ring:nth-child(3) { animation-delay: 1.2s; }
  @keyframes pulse {
    0%   { transform: scale(.72); opacity: .8; }
    100% { transform: scale(1.18); opacity: 0; }
  }
  #rec {
    position: relative; width: 116px; height: 116px; border-radius: 50%;
    border: none; background: rgba(138, 107, 181, .13); color: var(--accent-deep);
    display: grid; place-items: center; cursor: pointer;
    transition: transform .12s ease, background .2s ease;
    box-shadow: 0 6px 20px rgba(138, 107, 181, .18);
  }
  #rec:active { transform: scale(.95); }
  body.on #rec { background: linear-gradient(120deg, #8a6bb5, #a97bb2); color: #fff; }
  #rec svg { width: 44px; height: 44px; }
  body.on #rec .micIcon { display: none; }
  #rec .stopIcon { display: none; }
  body.on #rec .stopIcon { display: block; }

  #clock { font-size: 30px; font-variant-numeric: tabular-nums; font-weight: 300;
           letter-spacing: 1px; margin-top: 22px; color: var(--ink2); }
  #clock.dim { color: var(--ink3); }

  #hint { margin-top: 8px; font-size: 13px; color: var(--ink2); min-height: 20px; text-align: center; }
  #hint.warn { color: var(--bad); }

  #actions { margin-top: 28px; display: flex; flex-direction: column; gap: 12px; width: 100%; max-width: 340px; }
  button.big {
    width: 100%; padding: 15px; border-radius: 14px; border: none;
    font: inherit; font-size: 16px; font-weight: 600; cursor: pointer;
    background: linear-gradient(120deg, #8a6bb5, #a97bb2); color: #fff;
    transition: opacity .2s ease, filter .2s ease;
    box-shadow: 0 5px 14px rgba(138, 107, 181, .24);
  }
  button.big:disabled { opacity: .38; cursor: default; box-shadow: none; }
  button.big.ghost {
    background: rgba(255, 255, 255, .72); color: var(--ink2);
    border: 1px solid var(--line); font-weight: 500; box-shadow: none;
  }
  button.big:active:not(:disabled) { opacity: .84; }

  #bar { width: 100%; max-width: 340px; height: 6px; border-radius: 3px; background: rgba(138, 107, 181, .13);
         overflow: hidden; margin-top: 6px; display: none; }
  #bar.show { display: block; }
  #fill { height: 100%; width: 0%; background: var(--accent); transition: width .2s ease; }

  #done { display: none; flex-direction: column; align-items: center; gap: 8px; margin-top: 4px; }
  #done.show { display: flex; }
  #done .tick { width: 54px; height: 54px; border-radius: 50%; background: rgba(79, 154, 114, .14);
                display: grid; place-items: center; color: var(--good); font-size: 27px; }

  /* ---- 我的录音 ---- */
  #libPane {
    flex: 1; display: flex; flex-direction: column;
    padding: 14px 14px calc(18px + env(safe-area-inset-bottom));
    min-height: 0;
  }
  #libHead {
    display: flex; align-items: center; gap: 8px;
    padding: 0 4px 10px; flex: none;
  }
  #libCount { font-size: 13px; color: var(--ink2); }
  #libHead .grow { flex: 1; }
  #libRefresh {
    border: 1px solid var(--line); background: rgba(255, 255, 255, .72);
    color: var(--ink2); font: inherit; font-size: 12.5px;
    padding: 6px 13px; border-radius: 9px; cursor: pointer;
  }
  #libRefresh:active { background: #fff; }

  #libList { flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; }

  .rec {
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 14px;
    box-shadow: 0 6px 22px rgba(90, 60, 120, .06);
    padding: 12px 13px;
    margin-bottom: 10px;
    display: flex; flex-direction: column; gap: 9px;
  }
  .recTop { display: flex; align-items: flex-start; gap: 10px; }
  .recPlay {
    flex: none; width: 42px; height: 42px; border-radius: 50%; border: 0;
    background: linear-gradient(120deg, #8a6bb5, #a97bb2); color: #fff;
    display: grid; place-items: center; cursor: pointer;
    box-shadow: 0 4px 12px rgba(138, 107, 181, .26);
    transition: transform .12s ease;
  }
  .recPlay:active { transform: scale(.93); }
  .recPlay.playing { background: linear-gradient(120deg, #6f5a96, #8f6899); }
  .recPlay svg { width: 19px; height: 19px; }
  .recPlay .pauseIco { display: none; }
  .recPlay.playing .playIco { display: none; }
  .recPlay.playing .pauseIco { display: block; }

  .recMid { flex: 1; min-width: 0; }
  .recName {
    font-size: 14px; font-weight: 600; line-height: 1.45;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .recMeta { font-size: 12px; color: var(--ink3); margin-top: 2px; }
  .recTag {
    display: inline-block; font-size: 11px; padding: 1px 7px; border-radius: 6px;
    background: rgba(138, 107, 181, .12); color: var(--accent-deep);
    margin-left: 5px; vertical-align: 1px;
  }
  .recTag.text { background: rgba(79, 154, 114, .14); color: var(--good); }

  .recBar {
    height: 4px; border-radius: 2px; background: rgba(138, 107, 181, .13);
    overflow: hidden; cursor: pointer;
  }
  .recBarFill { height: 100%; width: 0%; background: var(--accent); border-radius: 2px; }
  .recTime {
    display: flex; justify-content: space-between;
    font-size: 11.5px; color: var(--ink3); font-variant-numeric: tabular-nums;
    margin-top: -4px;
  }
  .recDel {
    flex: none; width: 34px; height: 34px; border-radius: 9px; border: 0;
    background: transparent; color: var(--ink3);
    display: grid; place-items: center; cursor: pointer;
    transition: background .16s, color .16s;
  }
  .recDel:active { background: rgba(192, 115, 107, .14); color: var(--bad); }
  .recDel svg { width: 17px; height: 17px; }

  .recOff { font-size: 12px; color: var(--ink3); font-style: normal; }

  #libEmpty {
    flex: 1; display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: 9px;
    color: var(--ink3); text-align: center; padding: 30px 20px;
  }
  #libEmpty .ico { font-size: 34px; opacity: .5; }
  #libEmpty b { color: var(--ink2); font-size: 14px; font-weight: 600; }
  #libEmpty span { font-size: 12.5px; line-height: 1.7; }

  /* ---- 说明弹窗 ---- */
  #intro {
    display: none; position: fixed; inset: 0; z-index: 20;
    background: rgba(50, 36, 62, .32);
    backdrop-filter: blur(3px); -webkit-backdrop-filter: blur(3px);
    align-items: center; justify-content: center; padding: 22px;
  }
  #intro.show { display: flex; }
  #intro .card {
    background: #fdfaf7; border-radius: 18px; padding: 24px 22px; max-width: 340px;
    box-shadow: 0 20px 50px rgba(50, 30, 70, .3);
  }
  #intro h2 { font-size: 17px; margin: 0 0 10px; }
  #intro p { margin: 0 0 10px; font-size: 14px; color: var(--ink2); line-height: 1.65; }
  #intro button { margin-top: 6px; }

  /* ---- 删除确认 ---- */
  #delModal {
    display: none; position: fixed; inset: 0; z-index: 25;
    background: rgba(50, 36, 62, .32);
    backdrop-filter: blur(3px); -webkit-backdrop-filter: blur(3px);
    align-items: center; justify-content: center; padding: 22px;
  }
  #delModal.show { display: flex; }
  #delModal .card {
    background: #fdfaf7; border-radius: 18px; padding: 22px 20px; max-width: 330px; width: 100%;
    box-shadow: 0 20px 50px rgba(50, 30, 70, .3);
  }
  #delModal h3 { font-size: 16px; margin: 0 0 6px; }
  #delModal p { margin: 0 0 14px; font-size: 13.5px; color: var(--ink2); line-height: 1.65; }
  #delModal .pick { display: flex; flex-direction: column; gap: 9px; }
  #delModal label {
    display: flex; gap: 9px; align-items: flex-start;
    padding: 11px 12px; border: 1px solid var(--line); border-radius: 11px;
    font-size: 13.5px; color: var(--ink2); cursor: pointer;
    background: rgba(255, 255, 255, .6);
  }
  #delModal label.on { border-color: var(--accent-soft); background: rgba(138, 107, 181, .09); }
  #delModal input { margin: 3px 0 0; accent-color: var(--accent); flex: none; }
  #delModal .btns { display: flex; gap: 9px; margin-top: 16px; }
  #delModal .btns button { flex: 1; padding: 12px; border-radius: 11px; border: 0; font: inherit; font-size: 14.5px; font-weight: 600; cursor: pointer; }
  #delCancel { background: rgba(255, 255, 255, .72); color: var(--ink2); border: 1px solid var(--line) !important; font-weight: 500 !important; }
  #delOk { background: linear-gradient(120deg, #8a6bb5, #a97bb2); color: #fff; }
  #delOk.danger { background: linear-gradient(120deg, #b4643c, #c0736b); }
</style>
</head>
<body>

  <header>
    <div class="titleRow">
      <span class="star"></span>
      <h1>会议录音</h1>
    </div>
    <nav>
      <button id="tabRec" class="on">录音</button>
      <button id="tabLib">我的录音</button>
    </nav>
  </header>

  <!-- ===== 录音页 ===== -->
  <div id="recPane">
    <div class="sub">录完点上传，文字会出现在电脑上</div>

    <div class="recWrap">
      <div class="ring"></div><div class="ring"></div><div class="ring"></div>
      <button id="rec" aria-label="开始录音">
        <svg class="micIcon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
             stroke-linecap="round" stroke-linejoin="round">
          <rect x="9" y="2.5" width="6" height="11" rx="3"></rect>
          <path d="M5 11a7 7 0 0 0 14 0"></path>
          <path d="M12 18v3.5"></path>
        </svg>
        <svg class="stopIcon" viewBox="0 0 24 24" fill="currentColor">
          <rect x="6.5" y="6.5" width="11" height="11" rx="2.5"></rect>
        </svg>
      </button>
    </div>

    <div id="clock" class="dim">00:00</div>
    <div id="hint">点一下开始录</div>

    <div id="bar"><div id="fill"></div></div>

    <div id="done">
      <div class="tick">✓</div>
      <div style="font-size:15px;color:var(--good);font-weight:600">传上去了</div>
      <div style="font-size:13px;color:var(--ink2);text-align:center">回到电脑上就能看到文字</div>
    </div>

    <div id="actions">
      <button id="upload" class="big" disabled>上传到电脑</button>
      <button id="again" class="big ghost" hidden>再录一段</button>
    </div>
  </div>

  <!-- ===== 我的录音 ===== -->
  <div id="libPane" hidden>
    <div id="libHead">
      <span id="libCount">…</span>
      <span class="grow"></span>
      <button id="libRefresh">刷新</button>
    </div>
    <div id="libList"></div>
    <div id="libEmpty" hidden>
      <span class="ico">🎙️</span>
      <b>还没有录音</b>
      <span>在「录音」页录一段，传上来就存进这里了</span>
    </div>
  </div>

  <div id="intro">
    <div class="card">
      <h2>先说两件事</h2>
      <p>录音会传到<b>开网页的那台电脑</b>上，存在那边，只在那边转成文字，不会再传到别处。</p>
      <p>别锁屏、别切到别的 App 太久 —— 有些手机会把后台录音掐掉。</p>
      <button id="introOk" class="big">知道了</button>
    </div>
  </div>

  <div id="delModal">
    <div class="card">
      <h3>删掉这段录音？</h3>
      <p id="delDesc"></p>
      <div class="pick">
        <label class="on" data-keep="1">
          <input type="radio" name="delMode" value="1" checked>
          <span><b>只删录音文件</b><br>转出来的文字和纪要留着</span>
        </label>
        <label data-keep="0">
          <input type="radio" name="delMode" value="0">
          <span><b>录音和文字一起删</b><br>删了就找不回来了</span>
        </label>
      </div>
      <div class="btns">
        <button id="delCancel">取消</button>
        <button id="delOk">删除</button>
      </div>
    </div>
  </div>

<script>
(function () {
  var TOKEN = '__TOKEN__';
  var recBtn = document.getElementById('rec');
  var clock = document.getElementById('clock');
  var hint = document.getElementById('hint');
  var uploadBtn = document.getElementById('upload');
  var againBtn = document.getElementById('again');
  var bar = document.getElementById('bar');
  var fill = document.getElementById('fill');
  var done = document.getElementById('done');
  var intro = document.getElementById('intro');

  var tabRec = document.getElementById('tabRec');
  var tabLib = document.getElementById('tabLib');
  var recPane = document.getElementById('recPane');
  var libPane = document.getElementById('libPane');
  var libList = document.getElementById('libList');
  var libEmpty = document.getElementById('libEmpty');
  var libCount = document.getElementById('libCount');
  var libRefresh = document.getElementById('libRefresh');

  var delModal = document.getElementById('delModal');
  var delDesc = document.getElementById('delDesc');
  var delOk = document.getElementById('delOk');
  var delCancel = document.getElementById('delCancel');

  var media = null;      // 麦克风
  var recorder = null;   // 录音器
  var chunks = [];
  var blob = null;       // 录好的那段
  var startedAt = 0;
  var ticker = null;
  var uploading = false;

  var list = [];         // 录音库
  var playing = null;    // 正在播的那条 { id, audio, row }
  var pendingDel = null; // 等着确认删除的那条

  function fmt(ms) {
    var s = Math.floor(ms / 1000);
    var m = Math.floor(s / 60);
    var h = Math.floor(m / 60);
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return h ? h + ':' + p(m % 60) + ':' + p(s % 60) : p(m) + ':' + p(s % 60);
  }
  // 秒数写成 3:07 / 1:02:33
  function fmtSec(sec) {
    var s = Math.max(0, Math.round(sec || 0));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var ss = s % 60;
    function p(n) { return n < 10 ? '0' + n : '' + n; }
    return h ? h + ':' + p(m) + ':' + p(ss) : m + ':' + p(ss);
  }
  function fmtSize(b) {
    if (!b) return '';
    if (b < 1024 * 1024) return Math.round(b / 1024) + 'KB';
    return (b / 1024 / 1024).toFixed(1) + 'MB';
  }
  // 今天 14:05 / 昨天 09:12 / 11月17日
  function fmtDate(ms) {
    if (!ms) return '';
    var d = new Date(ms);
    var now = new Date();
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    var hm = p(d.getHours()) + ':' + p(d.getMinutes());
    var same = function (a, b) {
      return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    };
    if (same(d, now)) return '今天 ' + hm;
    var y = new Date(now.getTime() - 86400000);
    if (same(d, y)) return '昨天 ' + hm;
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + hm;
  }

  function say(text, warn) {
    hint.textContent = text;
    hint.className = warn ? 'warn' : '';
  }

  /* ================= 录音 ================= */

  // 挑一个这台手机能录的格式。安卓多半是 webm/opus，苹果是 mp4/aac。
  // 都不支持的话就让浏览器自己决定，传上去那边也能解。
  function pickMime() {
    var l = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      'audio/aac',
      'audio/ogg;codecs=opus',
    ];
    if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
    for (var i = 0; i < l.length; i++) {
      if (MediaRecorder.isTypeSupported(l[i])) return l[i];
    }
    return '';
  }

  async function start() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      say('这个浏览器不支持录音，换 Safari 或 Chrome 试试', true);
      return;
    }
    try {
      // 会议室录音：开降噪和自动增益，别让坐得远的人听不见
      media = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      var msg = String(e && e.name || '');
      if (msg === 'NotAllowedError' || msg === 'SecurityError') {
        say('没给麦克风权限。到浏览器设置里允许这个网站用麦克风', true);
      } else if (msg === 'NotFoundError') {
        say('没找到麦克风', true);
      } else {
        say('打不开麦克风：' + (e && e.message || e), true);
      }
      return;
    }

    var mime = pickMime();
    try {
      recorder = mime ? new MediaRecorder(media, { mimeType: mime, audioBitsPerSecond: 32000 })
                      : new MediaRecorder(media);
    } catch (e) {
      say('录音器起不来：' + (e && e.message || e), true);
      stopTracks();
      return;
    }

    chunks = [];
    blob = null;
    done.classList.remove('show');
    uploadBtn.disabled = true;
    uploadBtn.textContent = '上传到电脑';
    againBtn.hidden = true;
    bar.classList.remove('show');

    recorder.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    recorder.onstop = function () {
      blob = new Blob(chunks, { type: recorder.mimeType || mime || 'audio/webm' });
      stopTracks();
      document.body.classList.remove('on');
      clearInterval(ticker);
      if (!blob.size) {
        say('这段没录上，再试一次', true);
        return;
      }
      say('录好了，' + fmt(Date.now() - startedAt) + '，点下面上传');
      clock.classList.remove('dim');
      uploadBtn.disabled = false;
      againBtn.hidden = false;
    };

    // 每 5 秒存一小块，手机中途出问题也不至于全丢
    recorder.start(5000);
    startedAt = Date.now();
    document.body.classList.add('on');
    clock.classList.remove('dim');
    say('正在录…点方块停下');
    ticker = setInterval(function () { clock.textContent = fmt(Date.now() - startedAt); }, 250);
  }

  function stopTracks() {
    if (media) {
      media.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
      media = null;
    }
  }

  function stop() {
    if (recorder && recorder.state !== 'inactive') {
      try { recorder.stop(); } catch (e) {}
    }
    document.body.classList.remove('on');
  }

  recBtn.addEventListener('click', function () {
    if (recorder && recorder.state === 'recording') stop();
    else start();
  });

  uploadBtn.addEventListener('click', function () {
    if (!blob || uploading) return;
    uploading = true;
    uploadBtn.disabled = true;
    againBtn.disabled = true;
    uploadBtn.textContent = '正在上传…';
    bar.classList.add('show');
    fill.style.width = '0%';
    say('正在传，别关页面');

    var xhr = new XMLHttpRequest();
    xhr.open('POST', '/upload?t=' + encodeURIComponent(TOKEN));
    xhr.setRequestHeader('Content-Type', blob.type || 'application/octet-stream');
    xhr.upload.onprogress = function (e) {
      if (e.lengthComputable) {
        var pct = Math.round((e.loaded / e.total) * 100);
        fill.style.width = pct + '%';
        uploadBtn.textContent = '正在上传 ' + pct + '%';
      }
    };
    xhr.onload = function () {
      uploading = false;
      againBtn.disabled = false;
      bar.classList.remove('show');
      var res = {};
      try { res = JSON.parse(xhr.responseText || '{}'); } catch (e) {}
      if (xhr.status === 200 && res.ok === true) {
        done.classList.add('show');
        say('传上去了，电脑上应该已经出来了');
        uploadBtn.textContent = '再传一次';
        uploadBtn.disabled = false;
        // 传上去就已经存进电脑的录音库了，列表跟着刷新一下
        loadLib();
      } else {
        say(res.error || '没传上去', true);
        uploadBtn.textContent = '重试';
        uploadBtn.disabled = false;
      }
    };
    xhr.onerror = function () {
      uploading = false;
      againBtn.disabled = false;
      bar.classList.remove('show');
      say('连不上电脑。确认手机和电脑在同一个 Wi-Fi，网页别关', true);
      uploadBtn.textContent = '重试';
      uploadBtn.disabled = false;
    };
    xhr.send(blob);
  });

  againBtn.addEventListener('click', function () {
    blob = null;
    chunks = [];
    done.classList.remove('show');
    uploadBtn.disabled = true;
    uploadBtn.textContent = '上传到电脑';
    againBtn.hidden = true;
    clock.textContent = '00:00';
    clock.classList.add('dim');
    say('点一下开始录');
  });

  // 页面要关的时候，正在录就先停掉，不然麦克风会一直占着
  window.addEventListener('pagehide', function () { stop(); });

  /* ================= 录音库 ================= */

  function setTab(which) {
    var isLib = which === 'lib';
    tabRec.classList.toggle('on', !isLib);
    tabLib.classList.toggle('on', isLib);
    recPane.hidden = isLib;
    libPane.hidden = !isLib;
    // 切到录音库就把正在录的先停掉 —— 页面被切走了，
    // 用户看不见录音状态，录下去只会是一段没人管的音频
    if (isLib && recorder && recorder.state === 'recording') {
      say('切到录音库时录音已停止，录好的那段还在「录音」页等着上传', true);
      stop();
    }
    if (isLib) loadLib();
  }
  tabRec.addEventListener('click', function () { setTab('rec'); });
  tabLib.addEventListener('click', function () { setTab('lib'); });
  libRefresh.addEventListener('click', function () { loadLib(); });

  function loadLib() {
    fetch('/list?t=' + encodeURIComponent(TOKEN), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        list = (d && Array.isArray(d.list)) ? d.list : [];
        paintLib();
      })
      .catch(function () {
        libCount.textContent = '连不上电脑';
      });
  }

  function stopPlayback() {
    if (playing) {
      try { playing.audio.pause(); } catch (e) {}
      try { playing.audio.src = ''; } catch (e) {}
      playing = null;
    }
    for (var i = 0; i < libList.children.length; i++) {
      var b = libList.children[i].querySelector('.recPlay');
      if (b) b.classList.remove('playing');
    }
  }

  function paintLib() {
    stopPlayback();
    libList.innerHTML = '';

    var n = list.length;
    libCount.textContent = n ? (n + ' 段录音') : '';
    libEmpty.hidden = n > 0;
    libList.hidden = n === 0;

    list.forEach(function (it) {
      libList.appendChild(buildRow(it));
    });
  }

  function buildRow(it) {
    var row = document.createElement('div');
    row.className = 'rec';
    row.dataset.id = it.id;

    // ---- 上排：播放键 + 名字/信息 + 删除 ----
    var top = document.createElement('div');
    top.className = 'recTop';

    var play = document.createElement('button');
    play.className = 'recPlay';
    play.setAttribute('aria-label', '播放');
    play.innerHTML =
      '<svg class="playIco" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>' +
      '<svg class="pauseIco" viewBox="0 0 24 24" fill="currentColor"><rect x="7" y="5" width="3.6" height="14" rx="1.2"/><rect x="13.4" y="5" width="3.6" height="14" rx="1.2"/></svg>';
    if (!it.audio) {
      play.disabled = true;
      play.style.opacity = '.35';
      play.style.cursor = 'default';
    }

    var mid = document.createElement('div');
    mid.className = 'recMid';

    var name = document.createElement('div');
    name.className = 'recName';
    name.textContent = it.name || '录音';
    name.title = it.name || '';

    var meta = document.createElement('div');
    meta.className = 'recMeta';
    var bits = [fmtDate(it.at)];
    if (it.dur) bits.push(fmtSec(it.dur));
    if (it.size) bits.push(fmtSize(it.size));
    meta.textContent = bits.filter(Boolean).join(' · ');

    if (it.hasText) {
      var tag = document.createElement('span');
      tag.className = 'recTag text';
      tag.textContent = '已转文字';
      meta.appendChild(tag);
    }
    if (!it.audio) {
      var off = document.createElement('span');
      off.className = 'recOff';
      off.textContent = '（录音已删）';
      meta.appendChild(off);
    }

    mid.appendChild(name);
    mid.appendChild(meta);

    var del = document.createElement('button');
    del.className = 'recDel';
    del.setAttribute('aria-label', '删除');
    del.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M9 7V5.2A1.2 1.2 0 0 1 10.2 4h3.6A1.2 1.2 0 0 1 15 5.2V7"/><path d="M6.5 7l.8 12.1a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4L17.5 7"/></svg>';
    del.addEventListener('click', function () { askDelete(it); });

    top.appendChild(play);
    top.appendChild(mid);
    top.appendChild(del);

    row.appendChild(top);

    // ---- 下排：进度条 + 时间 ----
    var track = document.createElement('div');
    track.className = 'recBar';
    var trackFill = document.createElement('div');
    trackFill.className = 'recBarFill';
    track.appendChild(trackFill);

    var times = document.createElement('div');
    times.className = 'recTime';
    var cur = document.createElement('span');
    cur.textContent = '0:00';
    var total = document.createElement('span');
    total.textContent = it.dur ? fmtSec(it.dur) : '--:--';
    times.appendChild(cur);
    times.appendChild(total);

    var barBox = document.createElement('div');
    barBox.appendChild(track);
    barBox.appendChild(times);
    row.appendChild(barBox);

    if (!it.audio) {
      track.style.opacity = '.35';
      track.style.cursor = 'default';
      times.style.opacity = '.5';
    }

    // ---- 播放逻辑 ----
    var audio = null;
    var seekable = false;

    function ensureAudio() {
      if (audio) return audio;
      audio = new Audio('/audio/' + encodeURIComponent(it.id) + '?t=' + encodeURIComponent(TOKEN));
      audio.preload = 'metadata';
      audio.addEventListener('loadedmetadata', function () {
        seekable = isFinite(audio.duration) && audio.duration > 0;
        if (seekable) {
          total.textContent = fmtSec(audio.duration);
          track.style.cursor = 'pointer';
        }
      });
      audio.addEventListener('timeupdate', function () {
        if (!seekable) return;
        cur.textContent = fmtSec(audio.currentTime);
        trackFill.style.width = Math.min(100, (audio.currentTime / audio.duration) * 100) + '%';
      });
      audio.addEventListener('ended', function () {
        play.classList.remove('playing');
        cur.textContent = '0:00';
        trackFill.style.width = '0%';
        if (playing && playing.id === it.id) playing = null;
      });
      audio.addEventListener('error', function () {
        play.classList.remove('playing');
        say('这段录音放不了，可能文件已经删了', true);
      });
      return audio;
    }

    play.addEventListener('click', function () {
      if (!it.audio) return;

      // 点了正在播的那条 = 暂停
      if (playing && playing.id === it.id) {
        try { playing.audio.pause(); } catch (e) {}
        play.classList.remove('playing');
        playing = null;
        return;
      }

      // 点了别的 = 先把上一个停掉，再播这条
      if (playing) {
        try { playing.audio.pause(); } catch (e) {}
        var prevBtn = libList.querySelector('.rec[data-id="' + playing.id + '"] .recPlay');
        if (prevBtn) prevBtn.classList.remove('playing');
        playing = null;
      }

      var a = ensureAudio();
      var p = a.play();
      if (p && p.catch) {
        p.catch(function (e) {
          play.classList.remove('playing');
          say('放不了：' + (e && e.message || e), true);
        });
      }
      play.classList.add('playing');
      playing = { id: it.id, audio: a, row: row };
    });

    track.addEventListener('click', function (e) {
      if (!it.audio) return;
      var a = ensureAudio();
      if (!seekable) return;
      var r = track.getBoundingClientRect();
      var pct = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      try { a.currentTime = pct * a.duration; } catch (err) {}
    });

    return row;
  }

  /* ---- 删除 ---- */
  function askDelete(it) {
    pendingDel = it;
    delDesc.textContent = it.hasText
      ? '「' + (it.name || '录音') + '」里有转好的文字。'
      : '「' + (it.name || '录音') + '」还没转过文字，删了就没别的副本了。';
    // 没文字的话，「只删录音」和「一起删」其实是一回事，
    // 但没必要把界面搞复杂，照样给两个选项
    delModal.querySelectorAll('label').forEach(function (lb) {
      lb.classList.toggle('on', lb.dataset.keep === '1');
    });
    delModal.querySelector('input[value="1"]').checked = true;
    delOk.classList.remove('danger');
    delModal.classList.add('show');
  }

  delModal.addEventListener('change', function (e) {
    if (e.target && e.target.name === 'delMode') {
      delModal.querySelectorAll('label').forEach(function (lb) {
        lb.classList.toggle('on', lb.querySelector('input').checked);
      });
      delOk.classList.toggle('danger', e.target.value === '0');
    }
  });
  delModal.addEventListener('click', function (e) {
    if (e.target === delModal) closeDel();
  });
  delCancel.addEventListener('click', closeDel);

  function closeDel() {
    delModal.classList.remove('show');
    pendingDel = null;
  }

  delOk.addEventListener('click', function () {
    if (!pendingDel) return;
    var it = pendingDel;
    var keepText = delModal.querySelector('input[name="delMode"]:checked').value === '1';
    delOk.disabled = true;
    delOk.textContent = '正在删…';

    fetch('/delete?t=' + encodeURIComponent(TOKEN), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: it.id, keepText: keepText }),
    })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        delOk.disabled = false;
        delOk.textContent = '删除';
        if (!d || !d.ok) {
          say((d && d.error) || '没删成', true);
          return;
        }
        closeDel();
        // 删的正好是正在播的那条：先停掉再刷新，不然会接着播一个已经没了的东西
        if (playing && playing.id === it.id) stopPlayback();
        loadLib();
      })
      .catch(function () {
        delOk.disabled = false;
        delOk.textContent = '删除';
        say('连不上电脑，没删成', true);
      });
  });

  /* ---- 第一次进来弹一次说明。用 sessionStorage 记着，刷新页面不再弹。 ---- */
  try {
    if (!sessionStorage.getItem('pak-phone-intro')) {
      intro.classList.add('show');
      document.getElementById('introOk').addEventListener('click', function () {
        intro.classList.remove('show');
        try { sessionStorage.setItem('pak-phone-intro', '1'); } catch (e) {}
      });
    }
  } catch (e) {}

  // 一进来先把列表拉好，切页签时不用等
  loadLib();
})();
</script>
</body>
</html>`;

/* ---------- 服务器 ---------- */

class PhoneUploadServer {
  /* onAudio(buf, meta) —— 收到一段录音时调用。meta 带格式和大小。
     返回值如果带 id，会一并回给手机，手机才能把刚传的和列表里那条对上。

     library 是录音库的接口（由主进程注入，这个文件不碰 Electron）：
       list()                    → [{ id, name, at, dur, size, hasText }]
       open(id)                  → { path, mime } 或 null（播放用）
       remove(id, keepText)      → { ok } / { ok:false, error }

     onStatus(state)  —— 'started' / 'stopped' / 'error'，给界面看 */
  constructor(opts = {}) {
    this.userData = opts.userData || '';
    this.wantPort = Number(opts.port) || DEFAULT_PORT;
    this.onAudio = typeof opts.onAudio === 'function' ? opts.onAudio : () => {};
    this.onStatus = typeof opts.onStatus === 'function' ? opts.onStatus : () => {};
    this.library = opts.library || null;
    this.server = null;
    this.port = 0;
    this.token = '';
    this.ips = [];
    this.idleTimer = null;
    this.lastSeen = 0;
    // 正在往外流的响应。流没结束时不能因为「空闲」把连接掐掉
    this.streams = 0;
  }

  get running() { return !!this.server; }

  // 手机该打开哪个地址。优先给局域网地址，127 只在本机测时用得上
  get url() {
    if (!this.port) return '';
    const ip = this.ips[0] || '127.0.0.1';
    return `https://${ip}:${this.port}/?t=${this.token}`;
  }

  touch() {
    this.lastSeen = Date.now();
    clearTimeout(this.idleTimer);
    // 没人动了就自己关，别一直挂着个 https 端口。
    // 但正有人在听录音（streams > 0）时不能关 —— 一段半小时的录音
    // 播到一半连接被掐掉，手机上会莫名其妙停住。
    this.idleTimer = setTimeout(() => {
      if (!this.server) return;
      if (this.streams > 0) { this.touch(); return; }
      if (Date.now() - this.lastSeen >= IDLE_MS - 1000) {
        this.stop();
        this.onStatus('stopped', { reason: 'idle' });
      }
    }, IDLE_MS);
    if (this.idleTimer.unref) this.idleTimer.unref();
  }

  start() {
    if (this.server) return Promise.resolve({ url: this.url, port: this.port });

    return new Promise((resolve, reject) => {
      let attempt = 0;

      const listen = (port) => {
        this.ips = lanAddresses();
        // 证书里要把所有可能用到的地址都签进去：手机可能连有线网卡那个 IP，
        // 也可能连 Wi-Fi 那个。少签一个，手机就报「证书与网站不符」。
        const certIps = this.ips.length ? this.ips.slice() : ['127.0.0.1'];
        certIps.push('127.0.0.1');
        let creds;
        try {
          creds = this.userData
            ? phoneCert.loadOrMake(this.userData, certIps)
            : phoneCert.makeCert(certIps);
        } catch (e) {
          reject(new Error('生成证书失败：' + (e && e.message || e)));
          return;
        }

        const srv = https.createServer({ key: creds.key, cert: creds.cert }, (req, res) => {
          this.handle(req, res).catch((err) => {
            try { sendJson(res, 500, { error: String(err && err.message || err) }); } catch {}
          });
        });

        srv.on('error', (err) => {
          if (err && err.code === 'EADDRINUSE' && attempt < PORT_TRIES - 1) {
            attempt++;
            listen(port + 1);
            return;
          }
          this.server = null;
          this.port = 0;
          reject(err.code === 'EADDRINUSE'
            ? new Error(`端口 ${this.wantPort}~${this.wantPort + PORT_TRIES - 1} 都被占用了`)
            : err);
        });

        srv.listen(port, '0.0.0.0', () => {
          this.server = srv;
          this.port = port;
          this.token = crypto.randomBytes(16).toString('hex');
          this.touch();
          this.onStatus('started', { port, ips: this.ips });
          resolve({ url: this.url, port, ips: this.ips });
        });
      };

      listen(this.wantPort);
    });
  }

  stop() {
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
    const s = this.server;
    this.server = null;
    this.port = 0;
    this.token = '';
    if (s) {
      try { s.close(); } catch {}
      // 还挂着的连接也断掉，不然 close 要等到它们自己超时
      try { s.closeAllConnections && s.closeAllConnections(); } catch {}
    }
  }

  async handle(req, res) {
    const url = new URL(req.url, 'https://localhost');
    const p = url.pathname;
    const method = String(req.method || 'GET').toUpperCase();

    // 手机那边每个请求都算「还在用」，空闲计时重新开始。
    // 放在鉴权之后 —— 不然谁都能拿着错的令牌把服务器一直续命。
    if (p === '/ping') {
      this.touch();
      return sendJson(res, 200, { ok: true, app: 'pak-buddy-phone' });
    }

    /* 不认识的地址直接 404，别走到鉴权那儿去 ——
       否则敲错一个路径会得到「链接过期了」，把人引到错的地方找问题 */
    const known = p === '/' || p === '/index.html' || p === '/list' ||
      p.startsWith('/audio/') || p === '/delete' || p === '/upload';
    if (!known) return sendJson(res, 404, { error: '没有这个地址' });

    // 播放地址必须用查询串带令牌：<audio src> 没法加自定义请求头
    const t = url.searchParams.get('t') || '';
    if (t !== this.token) {
      if (p === '/' || p === '/index.html') {
        return sendText(res, 403, '链接过期了。回电脑上重新打开「手机录音」拿新链接。');
      }
      return sendJson(res, 403, { ok: false, error: '链接过期了，回电脑上重新开一个' });
    }
    this.touch();

    if (p === '/' || p === '/index.html') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(PHONE_PAGE.split('__TOKEN__').join(this.token));
      return;
    }

    // ---- 录音库：列表 ----
    if (p === '/list') {
      if (method !== 'GET') return sendJson(res, 405, { ok: false, error: '方法不对' });
      if (!this.library) return sendJson(res, 200, { ok: true, list: [] });
      let list = [];
      try { list = this.library.list() || []; } catch { list = []; }
      return sendJson(res, 200, { ok: true, list });
    }

    // ---- 录音库：播放 / 下载 ----
    if (p.startsWith('/audio/')) {
      if (method !== 'GET' && method !== 'HEAD') return sendJson(res, 405, { ok: false, error: '方法不对' });
      const id = p.slice('/audio/'.length);
      const got = this.library ? this.library.open(id) : null;
      if (!got) return sendJson(res, 404, { ok: false, error: '这段录音不在了' });
      return this.sendAudio(req, res, got, method === 'HEAD');
    }

    // ---- 录音库：删除 ----
    if (p === '/delete') {
      // 必须是 POST：用 GET 删东西的话，浏览器预取、链接被分享
      // 都可能把录音误删掉
      if (method !== 'POST') return sendJson(res, 405, { ok: false, error: '方法不对' });
      return this.handleDelete(req, res);
    }

    if (p === '/upload') {
      const type = String(req.headers['content-type'] || 'application/octet-stream');
      let size = 0;
      const parts = [];
      let tooBig = false;

      await new Promise((resolve, reject) => {
        req.on('data', (chunk) => {
          if (tooBig) return;
          size += chunk.length;
          if (size > MAX_BYTES) {
            tooBig = true;
            // 继续把数据读掉（丢掉），否则连接不会正常结束
            parts.length = 0;
            return;
          }
          parts.push(chunk);
        });
        req.on('end', resolve);
        req.on('error', reject);
      });

      if (tooBig) {
        return sendJson(res, 413, { ok: false, error: '这段录音太大了（超过 300MB），请分成几段录' });
      }
      if (!size) return sendJson(res, 400, { ok: false, error: '没收到录音内容' });

      const buf = Buffer.concat(parts);
      let saved = null;
      try {
        saved = this.onAudio(buf, { type, size });
      } catch (e) {
        return sendJson(res, 500, { ok: false, error: String(e && e.message || e) });
      }
      // 保存失败（磁盘满、格式不认）时别跟手机说「传上去了」，
      // 不然手机那边显示成功、电脑上什么也没有
      if (saved && saved.ok === false) {
        return sendJson(res, 500, { ok: false, error: saved.error || '存不下来' });
      }
      const id = (saved && saved.id) || '';
      return sendJson(res, 200, id ? { ok: true, size, id } : { ok: true, size });
    }

    sendJson(res, 404, { error: '没有这个地址' });
  }

  /* 发一段音频。支持 Range，播放器才能拖进度条。
     用流而不是一次读进内存 —— 一段一小时的高码率录音可能几十 MB，
     手机同时在听的时候没必要在电脑上再占一份。 */
  sendAudio(req, res, got, headOnly) {
    let size;
    try { size = require('fs').statSync(got.path).size; } catch {
      return sendJson(res, 404, { ok: false, error: '这段录音不在了' });
    }

    const range = require('./recordings').parseRange(size, req.headers.range);

    const head = {
      'Content-Type': got.mime || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    };

    if (range && range.invalid) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}`, 'Content-Length': 0 });
      return res.end();
    }

    if (range) {
      const len = range.end - range.start + 1;
      res.writeHead(206, {
        ...head,
        'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
        'Content-Length': len,
      });
      if (headOnly) return res.end();
      return this.pipeFile(got.path, res, range.start, len);
    }

    res.writeHead(200, { ...head, 'Content-Length': size });
    if (headOnly) return res.end();
    return this.pipeFile(got.path, res, 0, size);
  }

  pipeFile(filePath, res, start, len) {
    const fs = require('fs');
    this.streams++;
    const done = () => {
      this.streams = Math.max(0, this.streams - 1);
      this.touch();
    };

    let stream;
    try {
      stream = fs.createReadStream(filePath, { start, end: start + len - 1 });
    } catch (e) {
      done();
      try { res.end(); } catch {}
      return;
    }
    stream.on('error', () => { try { res.destroy(); } catch {} });
    // 手机中途拖进度条会主动断开，这时候要把读文件的流也关掉，
    // 不然它会一直读下去
    res.on('close', () => { try { stream.destroy(); } catch {} });
    res.on('finish', done);
    stream.pipe(res);
  }

  /* 删除一段录音。keepText=true 只删音频，文字留着。 */
  async handleDelete(req, res) {
    let body = '';
    await new Promise((resolve) => {
      req.on('data', (c) => { if (body.length < 4096) body += c; });
      req.on('end', resolve);
      req.on('error', resolve);
    });

    let id = '';
    let keepText = true;
    try {
      const d = JSON.parse(body || '{}');
      id = String(d.id || '');
      keepText = d.keepText !== false;   // 默认留文字
    } catch {
      return sendJson(res, 400, { ok: false, error: '请求看不懂' });
    }

    if (!this.library) return sendJson(res, 500, { ok: false, error: '录音库没准备好' });

    let r;
    try { r = this.library.remove(id, keepText); } catch (e) {
      return sendJson(res, 500, { ok: false, error: String(e && e.message || e) });
    }
    if (!r || !r.ok) return sendJson(res, 404, { ok: false, error: (r && r.error) || '没删成' });
    return sendJson(res, 200, { ok: true });
  }
}

function sendJson(res, code, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res, code, text) {
  const body = Buffer.from(String(text), 'utf8');
  res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': body.length });
  res.end(body);
}

module.exports = {
  PhoneUploadServer,
  lanAddresses,
  PHONE_PAGE,
  DEFAULT_PORT,
  MAX_BYTES,
  IDLE_MS,
};
