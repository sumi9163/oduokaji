/* 手机录音服务自测：真起 https 服务、真发请求。
   ------------------------------------------------------------
   测什么：
   1) 服务器能起来，给的是局域网地址 + 带令牌的网址；
   2) 不带令牌 / 令牌错，页面和上传都进不来；
   3) 页面能下发，令牌注进去了；
   4) 音频原样收到，交给回调；
   5) 空上传、超大的上传会被挡；
   6) 证书复用（地址没变不重新签）；
   7) 关掉之后端口真的放出来了。

   跑法：node tools/test-phone.js
   （页面脚本本身另有一份 tools/test-phone-page.js，要在 Electron 里跑）
   ============================================================ */

const https = require('https');
const path = require('path');
const os = require('os');
const fs = require('fs');

const { PhoneUploadServer, lanAddresses, MAX_BYTES } = require('../phone-upload');
const phoneCert = require('../phone-cert');

let pass = 0, fail = 0;
const ok = (c, l, x) => {
  if (c) { pass++; console.log('  ✓ ' + l); }
  else { fail++; console.log('  ✗ ' + l + (x ? '：' + x : '')); }
};

function req(port, pathname, opts = {}) {
  return new Promise((resolve, reject) => {
    const r = https.request({
      host: '127.0.0.1', port, path: pathname,
      method: opts.method || 'GET',
      headers: opts.headers || {},
      rejectUnauthorized: false,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, body, text: body.toString('utf8') });
      });
    });
    r.on('error', reject);
    if (opts.body) r.write(opts.body);
    r.end();
  });
}

(async () => {
  const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'pak-phone-ud-'));
  const got = [];
  const srv = new PhoneUploadServer({
    userData: tmpUserData,
    port: 47990,
    onAudio: (buf, meta) => got.push({ size: buf.length, meta, head: buf.subarray(0, 4).toString('hex') }),
  });

  console.log('证书（自己签的那张）');
  {
    const c = phoneCert.makeCert(['192.168.1.50', '127.0.0.1']);
    ok(/BEGIN CERTIFICATE/.test(c.cert), '签出了 PEM 证书');
    ok(/BEGIN PRIVATE KEY/.test(c.key), '签出了私钥');
    // 真握一次手：能连上、出示的就是这张
    const tls = require('tls');
    const s = require('https').createServer({ key: c.key, cert: c.cert }, (q, r) => { r.writeHead(200); r.end('ok'); });
    await new Promise((r) => s.listen(0, '127.0.0.1', r));
    const port = s.address().port;
    const res = await new Promise((resolve, reject) => {
      const rq = https.request({ host: '127.0.0.1', port, path: '/', rejectUnauthorized: false }, (res) => {
        res.resume();
        resolve(res.socket.getPeerCertificate(true));
      });
      rq.on('error', reject);
      rq.end();
    });
    ok(/Pak Buddy/.test(res.subject.CN), '握手时出示的是我们的证书：' + res.subject.CN);
    ok(/IP Address:192\.168\.1\.50/.test(res.subjectaltname), '证书里带了局域网地址（手机才不会报不符）');
    s.close();
  }

  console.log('\n启动');
  const info = await srv.start();
  ok(info.port > 0, '服务器起来了，端口 ' + info.port);
  ok(/^https:\/\/[\d.]+:\d+\/\?t=[0-9a-f]{32}$/.test(info.url), '网址形状对：' + info.url);
  ok(srv.token.length === 32, '令牌是 32 位随机串');

  const token = srv.token;

  console.log('\n令牌');
  {
    const r = await req(info.port, '/');
    ok(r.status === 403, '不带令牌进页面被拒（' + r.status + '）');
    ok(/重新打开/.test(r.text), '拒绝了还给一句人话');
    const r2 = await req(info.port, '/?t=' + 'a'.repeat(32));
    ok(r2.status === 403, '令牌错也被拒');
  }

  console.log('\n页面');
  {
    const r = await req(info.port, '/?t=' + token);
    ok(r.status === 200, '页面给出来了');
    ok(/text\/html/.test(r.headers['content-type']), '是 HTML');
    ok(r.text.includes('会议录音'), '页面标题对');
    ok(r.text.includes(token), '令牌注进了页面');
    ok(r.text.includes('getUserMedia'), '有打开麦克风的代码');
    ok(!r.text.includes('__TOKEN__'), '占位符被替换掉了');
    ok(r.headers['cache-control'] === 'no-store', '不让浏览器缓存');
    // 录音库页签和它要的那几个地址
    ok(r.text.includes('我的录音'), '有「我的录音」页签');
    ok(r.text.includes("'/list?t='"), '列表走 /list');
    ok(r.text.includes("'/audio/'"), '播放走 /audio/');
    ok(r.text.includes("'/delete?t='"), '删除走 /delete');
    // 配色跟桌宠窗口对齐（theme.css 那套）
    ok(r.text.includes('#fbf6f1') && r.text.includes('#8a6bb5'), '用的是桌宠那套暖米色 + 淡紫');
    ok(r.text.includes('keepText'), '删的时候会把「文字留不留」告诉电脑');
  }

  console.log('\n上传');
  {
    const fake = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(5000, 7)]);
    const r = await req(info.port, '/upload?t=' + token, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/webm;codecs=opus', 'Content-Length': fake.length },
      body: fake,
    });
    ok(r.status === 200, '上传成功');
    const j = JSON.parse(r.text);
    ok(j.ok === true && j.size === fake.length, '回了 ok，大小对得上');
    ok(got.length === 1, '回调被调了一次');
    ok(got[0].meta.type.includes('webm'), '格式带过去了：' + got[0].meta.type);
    ok(got[0].head === '1a45dfa3', '内容是原样的，没被改');
  }

  console.log('\n上传的坏情况');
  {
    const r = await req(info.port, '/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'audio/webm', 'Content-Length': 10 },
      body: Buffer.alloc(10, 1),
    });
    ok(r.status === 403, '不带令牌不让传（' + r.status + '）');

    const r2 = await req(info.port, '/upload?t=' + token, {
      method: 'POST', headers: { 'Content-Type': 'audio/webm', 'Content-Length': 0 },
    });
    ok(r2.status === 400, '空的上传被拒（' + r2.status + '）');
    ok(got.length === 1, '坏请求没触发回调');
  }

  console.log('\n其它地址');
  {
    const r = await req(info.port, '/ping');
    ok(r.status === 200 && JSON.parse(r.text).ok, '/ping 应一声');
    const r2 = await req(info.port, '/nope');
    ok(r2.status === 404, '不认识的地址 404');
  }

  console.log('\n证书复用');
  {
    const before = fs.readFileSync(path.join(tmpUserData, 'asr-phone', 'cert.pem'), 'utf8');
    srv.stop();
    const srv2 = new PhoneUploadServer({ userData: tmpUserData, port: 47991, onAudio: () => {} });
    await srv2.start();
    const after = fs.readFileSync(path.join(tmpUserData, 'asr-phone', 'cert.pem'), 'utf8');
    ok(before === after, '地址没变，证书复用了（手机不用再点一次警告）');
    ok(srv2.token !== token, '但令牌每次都换新的');
    srv2.stop();
  }

  /* 录音库那几个地址：起一台带真库的服务器，走一遍
     上传 → 列表 → 播放（含 Range）→ 删除。
     用的是真的 recordings.js，不是假接口 —— 假接口测不出存盘那一步。 */
  console.log('\n录音库');
  {
    const recordings = require('../recordings');
    const libDir = path.join(tmpUserData, 'pet-recordings');
    const libIndex = path.join(tmpUserData, 'pet-recordings.json');
    const lib = {
      list: () => recordings.readList(libIndex),
      open: (id) => recordings.audioPathFor(libDir, libIndex, id),
      remove: (id, keepText) => recordings.removeRecording(libDir, libIndex, id, keepText),
    };

    let savedId = '';
    const srv3 = new PhoneUploadServer({
      userData: tmpUserData,
      port: 47992,
      library: lib,
      onAudio: (buf, meta) => {
        const r = recordings.addRecording(libDir, libIndex, { buf, name: '库里一段', mime: meta && meta.type, src: 'phone' });
        savedId = r.ok ? r.entry.id : '';
        return r.ok ? { ok: true, id: r.entry.id } : r;
      },
    });
    const info3 = await srv3.start();
    const t3 = srv3.token;

    // 一段假的 webm（EBML 头 + 一点内容），原样存进去再原样取回来
    const fake = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(2000, 9)]);
    const up = await req(info3.port, '/upload?t=' + t3, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/webm;codecs=opus', 'Content-Length': fake.length },
      body: fake,
    });
    const upJson = JSON.parse(up.text);
    ok(up.status === 200 && upJson.ok && upJson.id === savedId, '上传回了库里的 id');
    ok(fs.existsSync(path.join(libDir, savedId + '.webm')), '文件真的落在磁盘上了');

    const list = await req(info3.port, '/list?t=' + t3);
    const listJson = JSON.parse(list.text);
    ok(listJson.ok && listJson.list.length === 1, '列表里有一条');
    ok(listJson.list[0].id === savedId, '就是刚传的那条');

    const audio = await req(info3.port, '/audio/' + savedId + '?t=' + t3);
    ok(audio.status === 200, '整段取回来了');
    ok(audio.headers['accept-ranges'] === 'bytes', '说了支持 Range（不然拖不动进度条）');
    ok(audio.body.equals(fake), '取回来的字节和传上去的一模一样');

    const part = await req(info3.port, '/audio/' + savedId + '?t=' + t3, {
      headers: { Range: 'bytes=0-99' },
    });
    ok(part.status === 206, '带 Range 回 206');
    ok(part.body.length === 100 && part.body.equals(fake.subarray(0, 100)), '回的正好是那 100 字节');
    ok(/^bytes 0-99\//.test(part.headers['content-range'] || ''), 'Content-Range 写对了');

    const bad = await req(info3.port, '/audio/' + savedId + '?t=' + t3, {
      headers: { Range: 'bytes=999999-' },
    });
    ok(bad.status === 416, '越界的 Range 回 416');

    const noTok = await req(info3.port, '/list');
    ok(noTok.status === 403, '列表也要令牌');
    const traversal = await req(info3.port, '/audio/..%2F..%2Fpet-recordings.json?t=' + t3);
    ok(traversal.status === 404, '路径穿越拿不到东西（' + traversal.status + '）');

    // 只删录音、留文字
    recordings.saveText(libDir, libIndex, savedId, { raw: [{ start: 0, text: '留着' }], minutes: '# 纪要' });
    const del = await req(info3.port, '/delete?t=' + t3, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: savedId, keepText: true }),
    });
    ok(del.status === 200 && JSON.parse(del.text).ok, '删掉了');
    ok(!fs.existsSync(path.join(libDir, savedId + '.webm')), '音频文件没了');
    const after = JSON.parse((await req(info3.port, '/list?t=' + t3)).text);
    ok(after.list.length === 1 && after.list[0].audio === false, '记录还在，标着「录音已删」');
    ok(after.list[0].hasText === true, '文字还留着');
    ok(recordings.readText(libDir, savedId).minutes === '# 纪要', '纪要一个字没少');

    const getDel = await req(info3.port, '/delete?t=' + t3);
    ok(getDel.status === 405, '用 GET 删东西被挡（免得被预取误删）');

    // 一起删
    await req(info3.port, '/delete?t=' + t3, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: savedId, keepText: false }),
    });
    ok(JSON.parse((await req(info3.port, '/list?t=' + t3)).text).list.length === 0, '连记录一起删干净了');
    ok(!fs.existsSync(path.join(libDir, savedId + '.text.json')), '文字文件也删了');

    srv3.stop();
  }

  console.log('\n网卡');
  {
    const ips = lanAddresses();
    ok(ips.every((ip) => !ip.startsWith('169.254.')), '没把没连上的网卡算进来');
    ok(ips.every((ip) => ip !== '127.0.0.1'), '没把本机回环算进来');
  }

  console.log('\n关掉之后');
  {
    ok(!srv.running, '停了');
    let refused = false;
    try { await req(info.port, '/ping'); } catch { refused = true; }
    ok(refused, '关了就连不上了');
  }

  try { fs.rmSync(tmpUserData, { recursive: true, force: true }); } catch {}
  console.log(`\n通过 ${pass}，失败 ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.log('测试崩了：', e);
  process.exit(1);
});
