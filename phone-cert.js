/* ============================================================
   会议纪要 · 手机上传用的自签证书
   ------------------------------------------------------------
   为什么非要证书：手机浏览器只给「安全页面」开麦克风。
   http://192.168.x.x 在手机眼里不是安全页面，一按录音就报
   「需要 HTTPS」。所以这台电脑得临时当个 https 服务器。

   为什么自己写：现成的证书库（selfsigned / node-forge）都要多带
   几百 KB 到几 MB，而我们要的就是一张「自己签给自己」的证书，
   结构是死的，用 Node 自带的 crypto 拼出来就行，不加任何依赖。

   为什么不用 openssl 命令行：开发机上有，用户机器上不一定有。
   装机后第一次点「手机上传」就报「找不到 openssl」，那太蠢了。

   这张证书只在一个局域网里用，用完服务器就关：
     · 浏览器会弹「不安全」的警告，点「继续前往」就行
     · 它不是给公网用的，也不是用来证明我们是谁的
   ============================================================ */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

/* ---------- DER 拼装 ----------
   X.509 证书就是一串 DER 编码。每个节点都是「类型 + 长度 + 内容」，
   长度小于 128 用一个字节，否则第一个字节写「后面还有几个字节表示长度」。
   规则不多，照着写就行。 */

function derLen(n) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  let v = n;
  while (v > 0) { bytes.unshift(v & 0xff); v = Math.floor(v / 256); }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag, content) {
  const c = Buffer.isBuffer(content) ? content : Buffer.from(content);
  return Buffer.concat([Buffer.from([tag]), derLen(c.length), c]);
}

const seq = (...items) => tlv(0x30, Buffer.concat(items));
const setOf = (...items) => tlv(0x31, Buffer.concat(items));
const intOf = (buf) => tlv(0x02, buf);
const bitStr = (buf, unused = 0) => tlv(0x03, Buffer.concat([Buffer.from([unused]), buf]));
const octStr = (buf) => tlv(0x04, buf);
const utf8Str = (s) => tlv(0x0c, Buffer.from(s, 'utf8'));
const boolTrue = () => tlv(0x01, Buffer.from([0xff]));
const nullVal = () => Buffer.from([0x05, 0x00]);
const explicit = (n, content) => tlv(0xa0 + n, content);

/* OID 的编码方式：第一段和第二段合成一个数（40*第一段+第二段），
   后面的每段用 7 位一组、最高位当「还有下一字节」的标记。 */
function oid(str) {
  const p = String(str).split('.').map(Number);
  const out = [40 * p[0] + p[1]];
  for (const n of p.slice(2)) {
    const stack = [n & 0x7f];
    let v = Math.floor(n / 128);
    while (v > 0) { stack.unshift((v & 0x7f) | 0x80); v = Math.floor(v / 128); }
    out.push(...stack);
  }
  return tlv(0x06, Buffer.from(out));
}

/* 时间是 UTCTime：YYMMDDHHMMSSZ，必须是格林尼治时间、且带 Z。
   只支持 1950~2049 年 —— 证书本来也就用几天，够用。 */
function utcTime(d) {
  const p = (n) => String(n).padStart(2, '0');
  const s = String(d.getUTCFullYear()).slice(2)
    + p(d.getUTCMonth() + 1) + p(d.getUTCDate())
    + p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds()) + 'Z';
  return tlv(0x17, Buffer.from(s, 'ascii'));
}

/* ---------- 扩展项 ---------- */

// 每条扩展 = OID + （可选）「必须懂」标记 + 内容
function ext(oidStr, critical, valueDer) {
  const parts = [oid(oidStr)];
  if (critical) parts.push(boolTrue());
  parts.push(octStr(valueDer));
  return seq(...parts);
}

/* IP 地址要放进 subjectAltName（SAN）。
   浏览器早就不看 CN 了 —— 只写 CN=192.168.1.5 的证书，
   手机照样报「证书与网站不符」。IP 在 SAN 里的写法是
   类型 7（上下文标记 0x87）+ 四个原始字节。 */
function sanExtension(ips) {
  const names = ips.map((ip) => tlv(0x87, Buffer.from(ip.split('.').map(Number))));
  return ext('2.5.29.17', false, seq(...names));
}

/* ---------- 生成一张证书 ----------
   ips：手机可能用哪个地址连进来（这台电脑的所有局域网地址 + 127.0.0.1）
   返回 { key, cert }，都是 PEM 文本，直接丢给 tls.createServer */

function makeCert(ips, opts = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const now = opts.now || new Date();
  const notBefore = new Date(now.getTime() - 24 * 3600 * 1000);   // 往前挪一天，防手机时钟慢
  const notAfter = new Date(now.getTime() + 30 * 24 * 3600 * 1000);

  // 序列号：随便一个正整数，最高位不能是 1（DER 里那是「负数」的标记）
  const serial = Buffer.from(crypto.randomBytes(8));
  serial[0] &= 0x7f;
  if (serial[0] === 0) serial[0] = 1;

  const name = seq(setOf(seq(oid('2.5.4.3'), utf8Str('Pak Buddy 会议纪要'))));
  const sigAlg = seq(oid('1.2.840.113549.1.1.11'), nullVal());   // sha256WithRSAEncryption

  const exts = [
    // 自己给自己签，所以它自己就是根：CA 标记必须打开
    ext('2.5.29.19', true, seq(boolTrue())),
    // 数字签名 + 密钥加密（TLS 握手两样都用得到）
    ext('2.5.29.15', true, bitStr(Buffer.from([0xa0]), 5)),
    // 只当服务器证书用，不当客户端证书
    ext('2.5.29.37', false, seq(oid('1.3.6.1.5.5.7.3.1'))),
    sanExtension(ips),
    // 公钥指纹。有的系统靠它认证书，缺了不影响，加上更稳
    ext('2.5.29.14', false, octStr(crypto.createHash('sha1').update(publicKey).digest())),
  ];

  const tbs = seq(
    explicit(0, intOf(Buffer.from([2]))),      // 版本 v3
    intOf(serial),
    sigAlg,
    name,                                       // 签发者 = 自己
    seq(utcTime(notBefore), utcTime(notAfter)),
    name,                                       // 主体 = 自己
    publicKey,                                  // 公钥（spki 已经是完整结构，别再包一层）
    explicit(3, seq(...exts))
  );

  const sig = crypto.sign('sha256', tbs, crypto.createPrivateKey(privateKey));
  const der = seq(tbs, sigAlg, bitStr(sig));

  const b64 = der.toString('base64').match(/.{1,64}/g).join('\n');
  return {
    key: privateKey,
    cert: '-----BEGIN CERTIFICATE-----\n' + b64 + '\n-----END CERTIFICATE-----\n',
  };
}

/* ---------- 缓存 ----------
   每次开服务器都现生成一对密钥要 100ms 左右，而且手机得重新点一次
   「继续前往」。所以密钥留着复用，只在这台电脑的地址变了的时候
   （换个网、换个 Wi-Fi）重签一张。

   存在 userData/asr-phone/ 下，跟别的数据放一起。 */
function certDir(userData) { return path.join(userData, 'asr-phone'); }

function loadOrMake(userData, ips, opts = {}) {
  const dir = certDir(userData);
  const keyFile = path.join(dir, 'key.pem');
  const certFile = path.join(dir, 'cert.pem');
  const metaFile = path.join(dir, 'meta.json');
  const want = [...new Set(ips)].sort().join(',');

  try {
    const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    // 地址没变、证书还没过期，直接复用
    if (meta && meta.ips === want && meta.expires > Date.now() + 3600 * 1000) {
      const key = fs.readFileSync(keyFile, 'utf8');
      const cert = fs.readFileSync(certFile, 'utf8');
      return { key, cert, reused: true };
    }
  } catch {}

  const made = makeCert([...new Set(ips)], opts);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(keyFile, made.key, { mode: 0o600 });
    fs.writeFileSync(certFile, made.cert, 'utf8');
    fs.writeFileSync(metaFile, JSON.stringify({
      ips: want,
      expires: (opts.now || new Date()).getTime() + 29 * 24 * 3600 * 1000,
    }), 'utf8');
  } catch {}

  return { key: made.key, cert: made.cert, reused: false };
}

module.exports = { makeCert, loadOrMake, certDir };
