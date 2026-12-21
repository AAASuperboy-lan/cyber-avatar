// 💰 DeepSeek 余额查询（爸爸要的能力：说"查余额 / 我余额还有多少 / DeepSeek 余额"就用它）
// ─────────────────────────────────────────────────────────────────────────────
// 只干三件事：
//   ① **运行时**从桌面「大肥鱼余额挂件」的 config.json 里读 API Key（该文件里字段名实际是 api_key）
//      —— Key 绝不硬编码进代码，也绝不打进日志
//   ② GET https://api.deepseek.com/user/balance，带 Authorization: Bearer <key>
//   ③ 把返回里的 balance_infos（currency / total_balance / granted_balance / topped_up_balance）
//      和 is_available 翻成主人能听懂的一句人话（如"余额 93.46 元，可用"）
// 只用 Node 内置模块（node:fs / node:https / node:path），不引任何 npm 依赖。
// 查询失败一律**如实**回报原因（HTTP 状态码 / 网络原因 / 文件问题），绝不编造余额数字。
import { existsSync, readFileSync } from 'node:fs';
import https from 'node:https';

// 桌面挂件那份配置（可以在调用时用 cfgPath 覆盖，或设环境变量 DEEPSEEK_BALANCE_CONFIG）
export const DEFAULT_CONFIG_PATH = 'C:\\Users\\<user>\\Desktop\\大肥鱼余额挂件\\config.json';
// 余额接口（挂件 config.json 里也存了一份，但我们用官方地址，免得被改坏）
export const BALANCE_URL = 'https://api.deepseek.com/user/balance';
// 常见字段名（桌面那份用的是 api_key；其余是兼容备胎，字段名以文件实际为准）
const KEY_FIELDS = ['api_key', 'apikey', 'apiKey', 'API_KEY', 'deepseek_api_key', 'key', 'token', 'secret'];

/** 配置文件的真实路径：调用方指定 > 环境变量 > 桌面默认位置 */
export function balanceConfigPath(override) {
  const p = String(override || process.env.DEEPSEEK_BALANCE_CONFIG || '').trim();
  return p || DEFAULT_CONFIG_PATH;
}

/** 只露头尾、中间打码，绝不会把完整 Key 写进日志或报错里 */
export function maskKey(key) {
  const s = String(key || '');
  if (s.length <= 8) return s ? '****' : '';
  return `${s.slice(0, 5)}****${s.slice(-3)}`;
}

/**
 * 从配置文件里读 API Key（只读，不改这个文件）
 * 返回 { ok, key, path, error }
 */
export function readKeyFromConfig(cfgPath) {
  const path = balanceConfigPath(cfgPath);
  let raw = '';
  try {
    if (!existsSync(path)) return { ok: false, key: '', path, error: `找不到配置文件：${path}` };
    raw = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');   // 顺手吃掉 BOM（PowerShell 写出来的 json 常带）
  } catch (e) {
    return { ok: false, key: '', path, error: `读配置文件失败：${e.message}` };
  }
  let conf = null;
  try { conf = JSON.parse(raw); }
  catch (e) { return { ok: false, key: '', path, error: `配置文件不是合法 JSON：${e.message}` }; }
  if (!conf || typeof conf !== 'object') return { ok: false, key: '', path, error: '配置文件内容不是对象' };

  // ① 按常见字段名找
  for (const f of KEY_FIELDS) {
    const v = conf[f];
    if (typeof v === 'string' && v.trim()) return { ok: true, key: v.trim(), path, field: f };
  }
  // ② 兜底：任何一层里形如 sk-xxx 的字符串（字段名被改过也不至于瞎）
  for (const v of Object.values(conf)) {
    if (typeof v === 'string' && /^sk-[A-Za-z0-9_-]{8,}$/.test(v.trim())) return { ok: true, key: v.trim(), path, field: '(扫描到的 sk- 开头的值)' };
  }
  return { ok: false, key: '', path, error: `配置里没找到 API Key（找过 ${KEY_FIELDS.join(' / ')}）` };
}

/**
 * 发一次 GET 请求并解析 JSON。**任何异常都转成 { ok:false, error }**，不往外抛。
 * → { ok, status, data, error }
 */
export function httpsGetJson(url, headers = {}, timeoutMs = 12000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    let req = null;
    try {
      req = https.request(url, { method: 'GET', headers, timeout: timeoutMs }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          let data = null;
          try { data = JSON.parse(body); } catch { /* 非 JSON 也能看状态码 */ }
          if (res.statusCode >= 200 && res.statusCode < 300) finish({ ok: true, status: res.statusCode, data });
          else finish({ ok: false, status: res.statusCode, data, error: `接口返回 HTTP ${res.statusCode}${httpHint(res.statusCode)}：${body.slice(0, 200)}` });
        });
        res.on('error', (e) => finish({ ok: false, status: 0, error: `读响应失败：${e.message}` }));
      });
    } catch (e) {
      return finish({ ok: false, status: 0, error: `请求发不出去：${e.message}` });
    }
    req.on('timeout', () => { req.destroy(new Error(`请求超时（${timeoutMs}ms）`)); });
    req.on('error', (e) => finish({ ok: false, status: 0, error: `网络错误：${e.message}` }));
    req.end();
  });
}

/** 把 HTTP 状态码翻成一句原因，省得主人猜 */
function httpHint(code) {
  if (code === 401) return '（API Key 不对或已失效）';
  if (code === 403) return '（这个 Key 没权限看余额）';
  if (code === 402) return '（DeepSeek 说余额不足）';
  if (code === 429) return '（请求太频繁，稍等下再查）';
  if (code >= 500) return '（DeepSeek 服务器那边出问题了）';
  return '';
}

/** 币种 → 口语单位 */
export function currencyUnit(cur) {
  const c = String(cur || '').toUpperCase();
  if (c === 'CNY' || c === 'RMB') return '元';
  if (c === 'USD') return '美元';
  if (c === 'EUR') return '欧元';
  return c || '（币种未知）';
}

/**
 * 查余额：读 Key → 请求接口 → 整理成结构化结果。
 * @param {object} opts { cfgPath, key, timeoutMs, fetchJson } —— fetchJson 只给离线自测注入假数据用
 * 返回 { ok, path, balances:[{currency,totalBalance,grantedBalance,toppedUpBalance}], isAvailable, error }
 */
export async function queryBalance(opts = {}) {
  let key = String(opts.key || '').trim();
  let path = balanceConfigPath(opts.cfgPath);
  if (!key) {
    const r = readKeyFromConfig(opts.cfgPath);
    if (!r.ok) return { ok: false, path: r.path, balances: [], isAvailable: null, error: r.error };
    key = r.key;
    path = r.path;
  }
  const fetchJson = typeof opts.fetchJson === 'function' ? opts.fetchJson : httpsGetJson;
  const res = await fetchJson(BALANCE_URL, { Authorization: `Bearer ${key}`, Accept: 'application/json' }, Number(opts.timeoutMs) || 12000);
  if (!res || !res.ok) {
    // 报错里只带状态码/原因，不带 Key
    const err = (res && res.error) || '请求失败（没有更多信息）';
    return { ok: false, path, balances: [], isAvailable: null, error: err.replace(key, maskKey(key)) };
  }
  const d = res.data || {};
  const infos = Array.isArray(d.balance_infos) ? d.balance_infos : [];
  const balances = infos.map((b) => ({
    currency: String(b.currency || ''),
    totalBalance: String(b.total_balance ?? ''),
    grantedBalance: String(b.granted_balance ?? ''),
    toppedUpBalance: String(b.topped_up_balance ?? ''),
  }));
  return {
    ok: true,
    path,
    keyMasked: maskKey(key),
    isAvailable: d.is_available === true ? true : (d.is_available === false ? false : null),
    balances,
    error: '',
  };
}

/** 结构化结果 → 主人听得懂的一句人话 */
export function formatBalance(r) {
  if (!r || !r.ok) {
    return `查余额没成功：${(r && r.error) || '未知原因'}。\n（查不到就是查不到，我不编数字——等这个原因解决了再看。）`;
  }
  const list = r.balances || [];
  if (!list.length) {
    return `DeepSeek 接口没返回余额明细（is_available=${r.isAvailable}），具体余额我不敢猜。`;
  }
  const parts = list.map((b) => {
    const unit = currencyUnit(b.currency);
    const extra = (b.grantedBalance || b.toppedUpBalance)
      ? `（赠金 ${b.grantedBalance || '0'} ＋ 充值 ${b.toppedUpBalance || '0'}）`
      : '';
    return `余额 ${b.totalBalance} ${unit}${extra}`;
  });
  const state = r.isAvailable === true ? '可用' : (r.isAvailable === false ? '不可用（余额不足或被停用）' : '可用状态未知');
  return `${parts.join('；')}，${state}。`;
}

/** 一步到位：查完直接给口语化文本（agent 工具用这个） */
export async function queryBalanceText(opts = {}) {
  const r = await queryBalance(opts);
  return { ...r, text: formatBalance(r), spoken: formatBalance(r) };
}
