/* ============================================================
   桌宠的身份钥匙
   ------------------------------------------------------------
   每台电脑第一次运行时生成一对钥匙（公钥 + 私钥），存在本机。
   私钥只在自己电脑上，谁都不发；公钥可以随便给 —— 它只能用来「验」，不能用来「签」。

   串门时对方会拿这把公钥验一下签名：
   验得过去，才说明这次敲门真的是这个人发的，不是别人冒名顶替。
   换电脑、重装、或者删掉这个文件，等于换了个人 —— 好友得重新加一次。

   只有逻辑，不碰 Electron，方便单独测。
   ============================================================ */

const crypto = require('crypto');
const fs = require('fs');

// 公钥是 SPKI DER 的 base64，ed25519 大概 60 个字符。留点余量。
const PUB_RE = /^[A-Za-z0-9+/]{40,200}={0,2}$/;

function validPub(pub) {
  return PUB_RE.test(String(pub || ''));
}

// 由私钥算出对应的公钥。存文件里那份公钥不可信（可能被人手改过），一律现算。
function publicFromPrivate(privPem) {
  return crypto.createPublicKey(privPem).export({ type: 'spki', format: 'der' }).toString('base64');
}

// 给公钥起个短名字（16 位十六进制）。广播里只喊这个，不喊完整公钥，省点流量。
function fingerprint(pub) {
  return crypto.createHash('sha256').update(String(pub || '')).digest('hex').slice(0, 16);
}

function generate() {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const priv = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const pub = publicFromPrivate(priv);
  return { pub, priv, fp: fingerprint(pub) };
}

/* 读本机的身份文件；没有、坏了、或者里面的私钥不成样子，就重新生成一把。
   先写临时文件再换过去，免得写到一半被强制关掉，留下半截文件。 */
function loadOrCreate(file) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (d && typeof d.priv === 'string' && d.priv.includes('PRIVATE KEY')) {
      const pub = publicFromPrivate(d.priv);
      if (validPub(pub)) return { pub, priv: d.priv, fp: fingerprint(pub) };
    }
  } catch {}
  const id = generate();
  try {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ pub: id.pub, priv: id.priv }), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch {}
  return id;
}

function sign(privPem, text) {
  const key = crypto.createPrivateKey(privPem);
  return crypto.sign(null, Buffer.from(String(text), 'utf8'), key).toString('base64');
}

/* 验签。公钥是别人给的，可能乱七八糟，所以整段包起来 —— 验不过就是不过，不抛异常。 */
function verify(pub, text, sig) {
  try {
    if (!validPub(pub)) return false;
    const key = crypto.createPublicKey({ key: Buffer.from(String(pub), 'base64'), format: 'der', type: 'spki' });
    return crypto.verify(null, Buffer.from(String(text), 'utf8'), key, Buffer.from(String(sig || ''), 'base64'));
  } catch {
    return false;
  }
}

module.exports = {
  validPub, fingerprint, generate, loadOrCreate, sign, verify, publicFromPrivate,
};
