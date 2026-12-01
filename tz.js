/* ============================================================
   出生地时区换算
   ------------------------------------------------------------
   出生时间要按「出生地当地的民用钟表时间」理解，不能拿当前这台电脑的
   时区去套几十年前另一个地方的出生时间 —— 那样算出来的年柱、月柱、
   时辰都可能是错的。

   这里只用 Node / Electron 自带的 Intl（ICU 时区库），不引第三方依赖。
   ICU 里有完整的历史时区规则，包括中国 1986–1991 年的夏令时。

   两个关键概念：
   - 民用钟表时间（civil）：墙上钟显示的那个时间，出生证明上写的那个
   - 绝对时刻（instant）：UTC 毫秒数，只有一个
   夏令时「拨快」的那一小时里，某些民用时间根本不存在（gap）；
   「拨回」的那一小时里，同一个民用时间对应两个绝对时刻（fold）。
   ============================================================ */

const FMT_CACHE = new Map();

function fmtOf(tz) {
  let f = FMT_CACHE.get(tz);
  if (f) return f;
  f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',   // 避免出现 24 点
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  FMT_CACHE.set(tz, f);
  return f;
}

const ZONES = (() => {
  try {
    return new Set(Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : []);
  } catch { return new Set(); }
})();

/* 这个 IANA 名字认不认识。空字符串不算。 */
function zoneExists(tz) {
  const s = String(tz == null ? '' : tz).trim();
  if (!s) return false;
  if (ZONES.size) return ZONES.has(s);
  // 极老的运行时没有 supportedValuesOf，就试着建一次格式化器
  try { fmtOf(s).format(new Date()); return true; } catch { return false; }
}

/* 某个绝对时刻，该时区比 UTC 快多少分钟。东八区返回 480。 */
function offsetMinutesAt(tz, utcMs) {
  const f = fmtOf(tz);
  const o = {};
  for (const p of f.formatToParts(new Date(utcMs))) {
    if (p.type !== 'literal') o[p.type] = p.value;
  }
  const wall = Date.UTC(
    Number(o.year), Number(o.month) - 1, Number(o.day),
    Number(o.hour), Number(o.minute), Number(o.second)
  );
  return Math.round((wall - utcMs) / 60000);
}

/* 民用钟表时间 → 绝对时刻。
   返回 status：
   - UNIQUE      唯一对应（绝大多数情况）
   - MULTIPLE    夏令时拨回的那一小时，两个时刻都合法（instants 两个）
   - NONEXISTENT 夏令时拨快的那一小时，这个钟表时间根本不存在（instants 空）
   - INVALID_ZONE 时区名不认识 */
function civilToUtc(y, m, d, h, mi, tz) {
  if (!zoneExists(tz)) return { status: 'INVALID_ZONE', instants: [] };
  const naive = Date.UTC(y, m - 1, d, h, mi, 0);

  // 前后各探一圈，把可能用到的偏移量都收进来（跨夏令时那天会有两个）
  const offsets = new Set();
  for (const probe of [naive - 36 * 3600e3, naive - 12 * 3600e3, naive, naive + 12 * 3600e3, naive + 36 * 3600e3]) {
    offsets.add(offsetMinutesAt(tz, probe));
  }

  const hits = [];
  for (const off of offsets) {
    const t = naive - off * 60000;
    // 回代验一遍：只有真正落在这个偏移量里的才算数
    if (offsetMinutesAt(tz, t) === off) hits.push(t);
  }
  hits.sort((a, b) => a - b);

  if (hits.length === 0) return { status: 'NONEXISTENT', instants: [] };
  if (hits.length === 1) return { status: 'UNIQUE', instants: hits };
  return { status: 'MULTIPLE', instants: hits };
}

/* 一段民用时间区间，换算成绝对时刻的上下界。
   用区间内出现过的所有偏移量来夹：最早可能 = 起点减去最大偏移，
   最晚可能 = 终点减去最小偏移。这样夹出来一定盖住所有真实情况。 */
function civilSpanToUtc(y, m, d, h0, mi0, h1, mi1, tz) {
  if (!zoneExists(tz)) return null;
  const naiveLo = Date.UTC(y, m - 1, d, h0, mi0, 0);
  const naiveHi = Date.UTC(y, m - 1, d, h1, mi1, 0);
  const offsets = [];
  const seen = new Set();
  for (let t = naiveLo - 26 * 3600e3; t <= naiveHi + 26 * 3600e3; t += 6 * 3600e3) {
    const off = offsetMinutesAt(tz, t);
    if (!seen.has(off)) { seen.add(off); offsets.push(off); }
  }
  if (!offsets.length) return null;
  return {
    lo: naiveLo - Math.max(...offsets) * 60000,
    hi: naiveHi - Math.min(...offsets) * 60000,
  };
}

/* 某个绝对时刻在该时区是几月几号星期几，界面要用 */
function wallClockAt(tz, utcMs) {
  if (!zoneExists(tz)) return null;
  const o = {};
  for (const p of fmtOf(tz).formatToParts(new Date(utcMs))) {
    if (p.type !== 'literal') o[p.type] = p.value;
  }
  return {
    y: Number(o.year), m: Number(o.month), d: Number(o.day),
    h: Number(o.hour), mi: Number(o.minute),
  };
}

/* ============================================================
   出生地 → 时区
   ------------------------------------------------------------
   中国大陆全境用北京时间（Asia/Shanghai），这一点从 1949 年起就是如此，
   ICU 的 Asia/Shanghai 还带着 1986–1991 年的夏令时，历史时间也能算对。

   这里给的是常用地点，不是全量行政区划 —— 没列到的用「手动填时区」兜底。
   故意不做在线地址服务：出生地是隐私，不该发出去。
   ============================================================ */
const MAINLAND = [
  '北京', '上海', '天津', '重庆', '河北', '山西', '辽宁', '吉林', '黑龙江',
  '江苏', '浙江', '安徽', '福建', '江西', '山东', '河南', '湖北', '湖南',
  '广东', '海南', '四川', '贵州', '云南', '陕西', '甘肃', '青海', '台湾以外',
];

const PLACES = [
  { id: 'cn', name: '中国大陆（北京时间）', tz: 'Asia/Shanghai' },
  { id: 'hk', name: '香港', tz: 'Asia/Hong_Kong' },
  { id: 'mo', name: '澳门', tz: 'Asia/Macau' },
  { id: 'tw', name: '台湾', tz: 'Asia/Taipei' },
  { id: 'sg', name: '新加坡', tz: 'Asia/Singapore' },
  { id: 'jp', name: '日本', tz: 'Asia/Tokyo' },
  { id: 'kr', name: '韩国', tz: 'Asia/Seoul' },
  { id: 'uk', name: '英国', tz: 'Europe/London' },
  { id: 'fr', name: '法国', tz: 'Europe/Paris' },
  { id: 'de', name: '德国', tz: 'Europe/Berlin' },
  { id: 'us-e', name: '美国东部', tz: 'America/New_York' },
  { id: 'us-c', name: '美国中部', tz: 'America/Chicago' },
  { id: 'us-m', name: '美国山地', tz: 'America/Denver' },
  { id: 'us-w', name: '美国西部', tz: 'America/Los_Angeles' },
  { id: 'au', name: '澳大利亚东部', tz: 'Australia/Sydney' },
];

/* 地点 id → IANA 时区。认不出来返回空串，不猜。 */
function zoneOfPlace(placeId) {
  const p = PLACES.find((x) => x.id === placeId);
  return p ? p.tz : '';
}

/* 这个时区名是否在支持列表里（给「手动填」用） */
function normalizeZone(tz) {
  const s = String(tz == null ? '' : tz).trim();
  return zoneExists(s) ? s : '';
}

module.exports = {
  zoneExists, normalizeZone, zoneOfPlace,
  offsetMinutesAt, civilToUtc, civilSpanToUtc, wallClockAt,
  PLACES, MAINLAND,
};
