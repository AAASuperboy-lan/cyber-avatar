// ☀️ 天气能力：查“我这边”（或主人点名的）城市的实时天气 + 未来几天预报。
//
// 数据源（都免费、都不需要 Key）：
//   ① 主源 wttr.in —— https://wttr.in/城市?format=j1 返回 JSON；不给城市时它按请求方 IP 自动定位。
//   ② 备用源 open-meteo —— geocoding-api.open-meteo.com 找经纬度 → api.open-meteo.com 拿预报。
//      （只在主源挂了、或返回里没有当前天气时才降级；没有城市名的“自动定位”走不了备用源。）
//
// 城市从哪来（优先级）：工具参数 city → config.weather.city → 都不给就让 wttr.in 按 IP 自动定位。
// 只用 Node 内置 fetch（Node 18+），不引任何 npm 依赖；失败时**原样把原因带回去**，绝不编天气数字。

const WTTR_BASE = 'https://wttr.in';
const OM_GEO = 'https://geocoding-api.open-meteo.com/v1/search';
const OM_FORECAST = 'https://api.open-meteo.com/v1/forecast';
const DEFAULT_TIMEOUT_MS = 12000;

// wttr.in 用的 WW 天气代码 → 中文（没登记的退回接口给的原话）
const WW_ZH = {
  113: '晴', 116: '多云', 119: '阴天', 122: '阴天（云很厚）', 143: '有雾', 248: '有雾', 260: '冻雾',
  176: '局部有雨', 263: '小毛毛雨', 266: '毛毛雨', 281: '冻毛毛雨', 284: '强冻毛毛雨',
  293: '小雨', 296: '小雨', 299: '中雨', 302: '中雨', 305: '大雨', 308: '大雨',
  311: '小冻雨', 314: '冻雨', 317: '小雨夹雪', 320: '雨夹雪',
  323: '小雪', 326: '小雪', 329: '中雪', 332: '中雪', 335: '大雪', 338: '大雪',
  350: '冰粒', 353: '小阵雨', 356: '阵雨', 359: '暴雨', 362: '小阵雨夹雪', 365: '阵雨夹雪',
  368: '小阵雪', 371: '大阵雪', 374: '小冰粒', 377: '冰粒',
  200: '雷阵雨', 386: '雷阵雨', 389: '强雷阵雨', 392: '雷夹雪', 395: '强雷夹雪',
  227: '风吹雪', 230: '暴雪',
};

// open-meteo 用的 WMO 天气代码 → 中文
const WMO_ZH = {
  0: '晴', 1: '晴间多云', 2: '多云', 3: '阴天', 45: '有雾', 48: '雾凇',
  51: '小毛毛雨', 53: '毛毛雨', 55: '大毛毛雨', 56: '冻毛毛雨', 57: '强冻毛毛雨',
  61: '小雨', 63: '中雨', 65: '大雨', 66: '小冻雨', 67: '冻雨',
  71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒',
  80: '小阵雨', 81: '阵雨', 82: '强阵雨', 85: '小阵雪', 86: '大阵雪',
  95: '雷阵雨', 96: '雷暴伴冰雹', 99: '强雷暴伴冰雹',
};

const DIR16 = {
  N: '北风', NNE: '东北偏北风', NE: '东北风', ENE: '东北偏东风',
  E: '东风', ESE: '东南偏东风', SE: '东南风', SSE: '东南偏南风',
  S: '南风', SSW: '西南偏南风', SW: '西南风', WSW: '西南偏西风',
  W: '西风', WNW: '西北偏西风', NW: '西北风', NNW: '西北偏北风',
};
const DIR8 = ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风'];
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** WW 天气代码 → 中文 */
export function describeWW(code, fallback) {
  const n = Number(code);
  if (WW_ZH[n]) return WW_ZH[n];
  const raw = String(fallback || '').trim();
  if (raw) return raw;                    // 接口给的原话，照实转述，不猜
  return Number.isFinite(n) ? `未知（天气代码 ${n}）` : '未知';
}

/** WMO 天气代码 → 中文 */
export function describeWMO(code) {
  const n = Number(code);
  if (WMO_ZH[n]) return WMO_ZH[n];
  return Number.isFinite(n) ? `未知（天气代码 ${n}）` : '未知';
}

/** 风向度数 → 八方位中文风 */
function degToZh(deg) {
  const n = Number(deg);
  if (!Number.isFinite(n)) return '';
  return DIR8[Math.round((((n % 360) + 360) % 360) / 45) % 8];
}

/** 相对今天说“今天/明天/后天/周X” */
function dayLabel(dateStr) {
  const s = String(dateStr || '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return s || '某天';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((d - today) / 86400000);
  if (diff === 0) return '今天';
  if (diff === 1) return '明天';
  if (diff === 2) return '后天';
  if (diff === -1) return '昨天';
  return WEEK[d.getDay()];
}

/** 城市从哪来：参数 city → config.weather.city → 空（=按 IP 自动定位） */
export function resolveCity({ city, cfg } = {}) {
  const fromArg = String(city ?? '').trim();
  if (fromArg) return { city: fromArg, from: '主人点的城市' };
  const fromCfg = String((((cfg || {}).weather) || {}).city ?? '').trim();
  if (fromCfg) return { city: fromCfg, from: '配置 weather.city' };
  return { city: '', from: '自动定位（按 IP 猜当前位置）' };
}

// ---- 网络：一次请求，把失败原因说清楚（超时 / HTTP / 不是 JSON / 连不上）----
async function fetchJson(url, { fetchImpl, timeoutMs } = {}) {
  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== 'function') return { err: '这个 Node 没有内置 fetch（需要 Node 18 以上）' };
  const ms = Math.max(1000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    // wttr.in 对默认 UA 有时会甩 HTML，带个 curl UA 更稳
    const res = await doFetch(url, {
      headers: { 'User-Agent': 'curl/8.4.0', Accept: 'application/json' },
      signal: ctl.signal,
    });
    if (!res || typeof res.ok !== 'boolean') return { err: '响应对象不合法（拿不到 ok/status）' };
    if (!res.ok) return { err: `HTTP ${res.status}${res.statusText ? ' ' + res.statusText : ''}` };
    const text = await res.text();
    try {
      return { json: JSON.parse(text) };
    } catch {
      return { err: `返回的不是 JSON（开头是：${String(text).slice(0, 80).replace(/\s+/g, ' ')}）` };
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return { err: `超时（${ms}ms 没响应）` };
    const code = (e && e.cause && e.cause.code) || (e && e.code);
    return { err: `${code ? code + '：' : ''}${(e && e.message) || String(e)}` };
  } finally {
    clearTimeout(timer);
  }
}

const pick = (arr) => (Array.isArray(arr) ? String((arr[0] || {}).value ?? '').trim() : '');
const num = (v) => {
  if (String(v ?? '').trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const temp = (v) => {
  const n = num(v);
  return n === null ? '' : `${Math.round(n)}℃`;
};

/** 解析 wttr.in 的 ?format=j1 JSON → 结构化（拿不到就返回 { err }） */
export function parseWttr(json) {
  const cur = Array.isArray(json && json.current_condition) ? json.current_condition[0] : null;
  if (!cur) return { err: '接口返回里没有当前天气（城市名可能没被识别出来）' };
  const area = Array.isArray(json.nearest_area) ? (json.nearest_area[0] || {}) : {};
  const days = (Array.isArray(json.weather) ? json.weather : []).map((d) => {
    const hourly = Array.isArray(d.hourly) ? d.hourly : [];
    const rain = hourly.reduce((mx, h) => Math.max(mx, num(h.chanceofrain) || 0), 0);
    const codeHint = hourly.length ? hourly[0].weatherCode : d.weatherCode;
    const astro = Array.isArray(d.astronomy) ? (d.astronomy[0] || {}) : {};
    return {
      date: String(d.date || '').slice(0, 10),
      desc: describeWW(codeHint, ''),
      max: num(d.maxtempC),
      min: num(d.mintempC),
      rain,
      sunrise: String(astro.sunrise || '').trim(),
      sunset: String(astro.sunset || '').trim(),
    };
  });
  const windRaw = String(cur.winddir16Point || '').trim();
  const speed = num(cur.windspeedKmph);
  return {
    source: 'wttr.in',
    place: pick(area.areaName),
    region: pick(area.region),
    country: pick(area.country),
    time: String(cur.observation_time || '').trim(),
    desc: describeWW(cur.weatherCode, pick(cur.weatherDesc) || pick(cur.lang_zh)),
    tempC: temp(cur.temp_C),
    feelsC: temp(cur.FeelsLikeC),
    humidity: num(cur.humidity) === null ? '' : `${cur.humidity}%`,
    wind: [DIR16[windRaw] || windRaw || '风向未知', speed === null ? '风速未知' : `${speed} km/h`].join(' '),
    days,
  };
}
// __PART2__
