// 浏览器能力层：联网搜索 / 读网页正文 / 网页截图 / 页面内求值
// 仅用 Node 内置模块（fetch / WebSocket / child_process），无任何第三方依赖。
//   - searchWeb / openPage      走纯 fetch，快且稳
//   - screenshotPage / evaluateInPage / browserStatus / closeBrowser 走 Chrome DevTools Protocol（headless Edge）
// 安全红线：只允许 http:// 与 https://，file:/ftp:/data:/javascript: 一律拒绝。
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sleep, logErr } from './utils.js';
import { loadConfig } from './config.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BROWSER_DIR = join(ROOT, 'data', 'browser');      // 截图与浏览器用户数据目录都放项目里
const PROFILE_DIR = join(BROWSER_DIR, 'profile');       // 独立 profile，不污染用户自己的浏览器
const DEFAULT_PORT = Number(process.env.BROWSER_CDP_PORT) || 9222;
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const MAX_RESULTS = 8;        // searchWeb 最多返回条数
const DEFAULT_MAX_CHARS = 6000; // openPage 默认截断长度
const SHORT_TEXT = 200;       // 正文短于该长度时，尝试用 CDP 渲染后再取

// ---------------------------------------------------------------- 通用小工具

// 只允许 http/https，**外加本机 file://**（2026-10-11 爸爸："明天看看怎么让她玩一些简单的游戏"）
//   为什么放开 file://：本机小游戏（她自己项目 data 目录下的 html）只能用 file:// 打开；
//   CDP 本身是支持 file:// 的（实测能开、能按键、能截图），挡住的只是这一行校验。
//   ⚠ 仍然不许 data:/javascript:/ftp: 这些能被用来注入的协议；file:// 只放行**本机路径**。
function assertSafeUrl(raw) {
  const s = String(raw ?? '').trim();
  if (!s) throw new Error('URL 为空');
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new Error(`无法解析的 URL: ${s.slice(0, 120)}`);
  }
  if (u.protocol === 'file:') {
    if (u.host && u.host !== 'localhost') throw new Error(`file:// 只能开本机文件: ${s.slice(0, 120)}`);
    return u.toString();
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error(`协议不被允许（只允许 http/https/file）: ${u.protocol}`);
  }
  return u.toString();
}

// HTML 实体基础反转义（&amp; &lt; &gt; &quot; &#39; &nbsp; 走这里，&#nnn; / &#xhh; 走数字解码）
const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  ensp: ' ', emsp: ' ', thinsp: ' ', middot: '·', hellip: '…', mdash: '—', ndash: '–',
  ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', laquo: '«', raquo: '»', deg: '°', times: '×',
};

function unescapeHtml(s) {
  return String(s ?? '').replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);/g, (m, body) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try { return String.fromCodePoint(code); } catch { return m; }
      }
      return m;
    }
    const v = NAMED_ENTITIES[body.toLowerCase()];
    return v === undefined ? m : v;
  });
}

// 去标签 + 反转义（用于搜索结果这种短片段）
function stripTags(html) {
  return unescapeHtml(String(html ?? '').replace(/<[^>]*>/g, ' '));
}

// 合并空白（含全角空格/不换行空格）
function collapse(s) {
  return String(s ?? '').replace(/[\s\u00a0\u3000]+/g, ' ').trim();
}

// 把整页 HTML 变成人可读的正文：先剔除脚本/样式，再去标签，保留段落换行
function htmlToText(html) {
  let h = String(html ?? '');
  h = h.replace(/<!--[\s\S]*?-->/g, ' ');
  h = h.replace(/<(script|style|noscript|template|svg|iframe|head)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  h = h.replace(/<(script|style|noscript|template|svg|iframe|link|meta|head)\b[^>]*\/?>/gi, ' ');
  // 块级标签换成换行，保住段落
  h = h.replace(/<\/?(br|p|div|li|tr|h[1-6]|section|article|header|footer|nav|aside|blockquote|pre|ul|ol|table|hr)\b[^>]*>/gi, '\n');
  h = h.replace(/<[^>]*>/g, ' ');
  h = unescapeHtml(h);
  h = h.replace(/[ \t\u00a0\u3000]+/g, ' ');           // 行内空白合并
  h = h.replace(/ *\n */g, '\n');                       // 去掉行首尾空格
  h = h.replace(/\n{3,}/g, '\n\n');                     // 连续空行压成一段
  return h.trim();
}

// 从 HTML 里取 <title>
function extractTitle(html) {
  const m = String(html ?? '').match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? collapse(stripTags(m[1])) : '';
}

// 时间戳（用于截图文件名，本地时间，形如 20260214-153012-345）
function stamp() {
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`;
}

function uniquePng() {
  let f = join(BROWSER_DIR, `${stamp()}.png`);
  let i = 1;
  while (existsSync(f)) f = join(BROWSER_DIR, `${stamp()}-${i++}.png`);
  return f;
}

function describeError(e) {
  if (!e) return '未知错误';
  if (e.name === 'TimeoutError') return '请求超时';
  if (e.name === 'AbortError') return '请求被中断';
  const msg = e.message || String(e);
  const cause = e.cause?.code || e.cause?.message;
  return cause && !msg.includes(cause) ? `${msg} (${cause})` : msg;
}

// CDP 连接类错误补一句人话：多半是浏览器进程中途退出了
function cdpErrorHint(msg) {
  const s = String(msg);
  if (/CDP 未连接|CDP 连接已关闭|CDP 连接出错/.test(s)) {
    return `${s} —— 浏览器进程可能已退出或调试端口不通`;
  }
  return s;
}

// 带超时的 GET，返回 { ok, status, body, finalUrl }
async function httpGet(url, { timeout = 15000, headers = {} } = {}) {
  const safe = assertSafeUrl(url);
  const res = await fetch(safe, {
    redirect: 'follow',
    signal: AbortSignal.timeout(timeout),
    headers: {
      'user-agent': DEFAULT_UA,
      accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      ...headers,
    },
  });
  const body = await res.text();
  return { ok: res.ok, status: res.status, body, finalUrl: res.url || safe };
}

// ---------------------------------------------------------------- 搜索：HTML 解析

// Bing 的结果链接有时是 /ck/a?...&u=a1<base64> 形式，解出真实地址
function unwrapBingUrl(raw) {
  let u = unescapeHtml(raw).trim();
  if (u.startsWith('//')) u = `https:${u}`;
  try {
    const p = new URL(u);
    if (/(^|\.)bing\.com$/i.test(p.hostname) && p.pathname.startsWith('/ck/a')) {
      const b64 = p.searchParams.get('u') || '';
      if (/^a1/i.test(b64)) {
        const dec = Buffer.from(b64.slice(2).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
        if (/^https?:\/\//i.test(dec)) return dec;
      }
    }
  } catch { /* 保持原样 */ }
  return u;
}

// DuckDuckGo 的跳转链接 //duckduckgo.com/l/?uddg=<encoded>
function unwrapDdgUrl(raw) {
  let u = unescapeHtml(raw).trim();
  if (u.startsWith('//')) u = `https:${u}`;
  try {
    const p = new URL(u);
    if (/duckduckgo\.com$/i.test(p.hostname)) {
      const t = p.searchParams.get('uddg');
      if (t && /^https?:\/\//i.test(t)) return t;
    }
  } catch { /* 保持原样 */ }
  return u;
}

function cleanResults(list, max = MAX_RESULTS) {
  const out = [];
  const seen = new Set();
  for (const r of list) {
    const url = String(r?.url ?? '').trim();
    const title = collapse(r?.title);
    if (!/^https?:\/\//i.test(url)) continue;
    if (!title) continue;
    const key = url.replace(/#.*$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title, url, snippet: collapse(r?.snippet) });
    if (out.length >= max) break;
  }
  return out;
}

// Bing：<li class="b_algo"> 块里取 <h2><a href>标题</a></h2> 与 b_caption 摘要
function parseBing(html) {
  const src = String(html ?? '');
  // 先找出所有 b_algo 结果块的起点（不依赖属性顺序与引号风格）
  const starts = [];
  const reLi = /<li\b([^>]*)>/gi;
  let m;
  while ((m = reLi.exec(src)) !== null) {
    if (/b_algo/i.test(attrValue(m[1], 'class'))) starts.push(m.index);
  }
  const list = [];
  for (let i = 0; i < starts.length; i++) {
    const block = src.slice(starts[i], starts[i + 1] ?? src.length).split(/<\/ol>/i)[0];
    let url = '';
    let title = '';
    const h2 = block.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
    if (h2) {
      const a = h2[1].match(/<a\b([^>]*)>([\s\S]*?)<\/a>/i);
      if (a) { url = attrValue(a[1], 'href'); title = stripTags(a[2]); }
    }
    if (!url) {
      // 站点卡片没有 h2：优先 a.tilk，其次块里第一个外链
      const anchors = [...block.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)];
      const hit = anchors.find((a) => /tilk/i.test(attrValue(a[1], 'class')))
        || anchors.find((a) => /^https?:\/\//i.test(attrValue(a[1], 'href')));
      if (hit) { url = attrValue(hit[1], 'href'); title = stripTags(hit[2]); }
    }
    let snippet = '';
    const cap = elementsByClass(block, /b_caption|b_lineclamp/i, ['div', 'p'])[0];
    if (cap) snippet = stripTags(cap.inner);
    else {
      const p = block.match(/<p\b[^>]*>([\s\S]*?)<\/p>/i);
      if (p) snippet = stripTags(p[1]);
    }
    list.push({ url: unwrapBingUrl(url), title, snippet });
  }
  return cleanResults(list);
}

// 取标签里的某个属性值（双引号/单引号/无引号都认，且不要求属性顺序）
function attrValue(attrs, name) {
  const a = String(attrs ?? '');
  const m = a.match(new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i'))
    || a.match(new RegExp(`${name}\\s*=\\s*'([^']*)'`, 'i'))
    || a.match(new RegExp(`${name}\\s*=\\s*([^\\s>]+)`, 'i'));
  return m ? m[1] : '';
}

// 从 startIdx（紧跟在开始标签之后）取到与之配对的闭合标签之前，做深度配对，
// 这样嵌套的同名标签不会把内容吞掉
function innerOf(src, tag, startIdx) {
  const re = new RegExp(`<${tag}\\b|</${tag}>`, 'gi');
  re.lastIndex = startIdx;
  let depth = 1;
  let m;
  while ((m = re.exec(src)) !== null) {
    if (m[0][1] === '/') {
      depth--;
      if (depth === 0) return src.slice(startIdx, m.index);
    } else {
      depth++;
    }
  }
  return src.slice(startIdx);
}

// 抓出所有 class 命中 nameRe 的元素（不依赖属性书写顺序与引号风格）
// 注意：只扫描“开始标签”，逐个标签名单独处理，
// 否则外层 <div class=result> 会整块吃掉内层的 <a class=result__snippet>
function elementsByClass(html, nameRe, tags = ['a', 'div', 'td', 'span', 'p', 'li']) {
  const src = String(html ?? '');
  const out = [];
  for (const tag of tags) {
    const re = new RegExp(`<${tag}\\b([^>]*)>`, 'gi');
    let m;
    while ((m = re.exec(src)) !== null) {
      if (!nameRe.test(attrValue(m[1], 'class'))) continue;
      out.push({ tag, index: m.index, inner: innerOf(src, tag, re.lastIndex), href: attrValue(m[1], 'href') });
    }
  }
  out.sort((a, b) => a.index - b.index); // 还原文档顺序
  return out;
}

// 标题链接与摘要按文档顺序就近配对（摘要必须出现在该链接之后，且不被重复占用）
function pairResults(anchors, snippets, unwrap) {
  const used = new Set();
  return anchors.map((a) => {
    const hit = snippets.find((s) => s.index > a.index && !used.has(s.index));
    if (hit) used.add(hit.index);
    return { url: unwrap(a.href), title: stripTags(a.inner), snippet: hit ? stripTags(hit.inner) : '' };
  });
}

// DuckDuckGo HTML 版：a.result__a + .result__snippet
function parseDdgHtml(html) {
  const src = String(html ?? '');
  const anchors = elementsByClass(src, /result__a/i, ['a']);
  const snippets = elementsByClass(src, /result__snippet/i, ['a', 'div', 'td', 'span', 'p']);
  return cleanResults(pairResults(anchors, snippets, unwrapDdgUrl));
}

// DuckDuckGo Lite：table 版 a.result-link + td.result-snippet
function parseDdgLite(html) {
  const src = String(html ?? '');
  const anchors = elementsByClass(src, /result-link/i, ['a']);
  const snippets = elementsByClass(src, /result-snippet/i, ['td', 'div', 'span', 'a', 'p']);
  return cleanResults(pairResults(anchors, snippets, unwrapDdgUrl));
}

const ENGINES = [
  { name: 'bing', url: (q) => `https://cn.bing.com/search?q=${encodeURIComponent(q)}`, parse: parseBing },
  { name: 'duckduckgo', url: (q) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, parse: parseDdgHtml },
  { name: 'duckduckgo-lite', url: (q) => `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}`, parse: parseDdgLite },
];

// 搜索网页：逐个引擎尝试，全部失败也不抛异常
export async function searchWeb(query, opts = {}) {
  const q = String(query ?? '').trim();
  if (!q) return { ok: false, engine: 'none', results: [], error: '搜索关键词为空' };
  const timeout = Number(opts.timeout) || 15000;
  const max = Math.min(Number(opts.max) || MAX_RESULTS, MAX_RESULTS);
  const errors = [];
  for (const eng of ENGINES) {
    try {
      const r = await httpGet(eng.url(q), { timeout });
      if (!r.ok) { errors.push(`${eng.name}: HTTP ${r.status}`); continue; }
      const results = eng.parse(r.body).slice(0, max);
      if (results.length) return { ok: true, engine: eng.name, results };
      errors.push(`${eng.name}: 解析到 0 条结果`);
    } catch (e) {
      errors.push(`${eng.name}: ${describeError(e)}`);
    }
  }
  return { ok: false, engine: 'none', results: [], error: errors.join(' | ') };
}

// ---------------------------------------------------------------- CDP：连接管理

let launched = null;  // 本模块启动的浏览器 { pid, port, exe }
let page = null;      // 复用的页面级连接 { cdp, targetId, mode, port }

// 找浏览器可执行文件：环境变量优先，其次 Edge，最后 Chrome
function findBrowserExe() {
  const candidates = [
    process.env.EDGE_PATH,
    process.env.CHROME_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  for (const c of candidates) {
    try { if (c && existsSync(c)) return c; } catch { /* 忽略非法路径 */ }
  }
  return '';
}

async function fetchJson(url, timeout = 3000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeout) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

// 探测 CDP 是否就绪（/json/version 正常即视为就绪）
async function probeCdp(port, timeout = 1500) {
  try {
    const v = await fetchJson(`http://127.0.0.1:${port}/json/version`, timeout);
    return v && v.webSocketDebuggerUrl ? v : null;
  } catch {
    return null;
  }
}

// 受限环境里 Chromium 起来就 FATAL 的典型原因（命名管道被拒），写清楚方便排查
const EXIT_HINT = '常见原因：受限制的沙箱禁止创建命名管道，而 Chromium 多进程 IPC 依赖它'
  + '（表现为启动约 1 秒后 FATAL platform_channel.cc 拒绝访问 0x5）。'
  + '请在有权限的环境运行，或用 BROWSER_EXTRA_ARGS="--single-process --no-zygote" 试着走单进程模式。';

// 启动浏览器（stdio:'ignore' + detached + unref，避免 pipe 带来的 EPERM）
async function ensureBrowser(opts = {}) {
  const port = Number(opts.port) || DEFAULT_PORT;
  // 🪟 2026-10-01：想让爸爸**看得见她操作网页**，就把浏览器开成有窗口的（config.browser.visible=true 或 BROWSER_VISIBLE=1）。
  //   默认还是 headless（不突然弹窗打扰人）。已经是 headless 的实例在跑、而这次要可见 → 关掉重开。
  let wantVisible = opts.visible === true;
  if (opts.visible === undefined) {
    try { wantVisible = !!(loadConfig().browser || {}).visible; } catch { wantVisible = false; }
  }
  if (process.env.BROWSER_VISIBLE === '1') wantVisible = true;
  const existing = await probeCdp(port);
  if (existing) {
    const isHeadless = /HeadlessChrome/i.test(String(existing['User-Agent'] || ''));
    if (wantVisible && isHeadless) {
      await closeBrowser().catch(() => {});
      await sleep(600);
    } else {
      return { ok: true, port, pid: launched?.pid ?? null, exe: launched?.exe || findBrowserExe(), version: existing.Browser || '', headless: isHeadless };
    }
  }
  const exe = findBrowserExe();
  if (!exe) {
    return { ok: false, error: '未找到 Edge/Chrome 可执行文件（可用环境变量 EDGE_PATH / CHROME_PATH 指定）' };
  }
  try {
    mkdirSync(PROFILE_DIR, { recursive: true });
  } catch (e) {
    return { ok: false, error: `创建用户数据目录失败: ${e.message}` };
  }
  const args = [
    ...(wantVisible ? [] : ['--headless=new', '--disable-gpu']),
    '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${port}`,
    `--remote-allow-origins=*`,
    `--user-data-dir=${PROFILE_DIR}`,
    '--hide-scrollbars', '--disable-extensions', '--disable-background-networking',
    '--window-size=1280,800',
  ];
  // 受限环境可用环境变量追加启动参数（例如 --single-process --no-zygote）
  const extra = String(process.env.BROWSER_EXTRA_ARGS || '').trim();
  if (extra) args.push(...extra.split(/\s+/).filter(Boolean));
  args.push('about:blank');

  let child;
  try {
    child = spawn(exe, args, { stdio: 'ignore', detached: true, windowsHide: true });
  } catch (e) {
    return { ok: false, error: `启动浏览器失败: ${e.message}` };
  }
  child.unref();
  if (child.pid) launched = { pid: child.pid, port, exe };

  // 记录进程退出：spawn 的失败是异步 'error' 事件，这里顺带兜住未处理异常
  let exitedAt = 0;
  let exitInfo = '';
  child.on('exit', (code, signal) => { exitedAt = Date.now(); exitInfo = `exit=${code ?? signal}`; });
  child.on('error', (e) => { exitedAt = Date.now(); exitInfo = `error=${e.message}`; });

  const waitMs = Number(opts.startTimeoutMs) || 20000;
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const v = await probeCdp(port);
    if (v) {
      // 连续两次探测都通过才算就绪：避免浏览器正在崩溃时误判为可用
      await sleep(300);
      const v2 = await probeCdp(port);
      if (v2) return { ok: true, port, pid: launched?.pid ?? null, exe, version: v2.Browser || '' };
    }
    // 进程已退出：再给 4 秒宽限（Edge 可能移交给新进程），仍无端口就快速失败
    if (exitedAt && Date.now() - exitedAt > 4000) {
      return {
        ok: false,
        error: `浏览器进程启动后立即退出（${exitInfo}），调试端口 127.0.0.1:${port} 未就绪。${EXIT_HINT}`,
        port, pid: launched?.pid ?? null, exe,
      };
    }
    await sleep(400);
  }
  return { ok: false, error: `浏览器启动超时（${waitMs}ms 内 127.0.0.1:${port} 未就绪）`, port, pid: launched?.pid ?? null, exe };
}

function openWs(ws, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try { ws.close(); } catch { /* 忽略 */ }
      reject(new Error('CDP WebSocket 连接超时'));
    }, timeoutMs);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP WebSocket 连接失败')); }, { once: true });
  });
}

// 一个极简 CDP 客户端：靠 id 匹配响应，支持事件监听与可选 sessionId
function createCdp(ws) {
  let nextId = 1;
  let sessionId = '';
  const pending = new Map();  // id -> { resolve, reject, timer }
  const listeners = new Map(); // method -> Set<fn>
  let closed = false;

  function failAll(err) {
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    pending.clear();
  }

  function emit(method, params) {
    const set = listeners.get(method);
    if (!set) return;
    for (const fn of [...set]) {
      try { fn(params ?? {}); } catch { /* 监听器异常不影响主流程 */ }
    }
  }

  ws.addEventListener('message', (ev) => {
    let msg;
    try {
      msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
    } catch {
      return;
    }
    if (msg.id != null && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(`CDP 命令失败: ${msg.error.message || JSON.stringify(msg.error)}`));
      else p.resolve(msg.result ?? {});
      return;
    }
    if (msg.method) emit(msg.method, msg.params);
  });
  ws.addEventListener('close', () => { closed = true; failAll(new Error('CDP 连接已关闭')); });
  ws.addEventListener('error', () => { closed = true; failAll(new Error('CDP 连接出错')); });

  const cdp = {
    isOpen: () => !closed && ws.readyState === 1,
    setSessionId(id) { sessionId = id || ''; },
    send(method, params = {}, timeout = 30000) {
      return new Promise((resolve, reject) => {
        if (cdp.isOpen() === false) return reject(new Error('CDP 未连接'));
        const id = nextId++;
        const payload = { id, method, params };
        if (sessionId) payload.sessionId = sessionId;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`CDP 命令超时(${timeout}ms): ${method}`));
        }, timeout);
        pending.set(id, { resolve, reject, timer });
        try {
          ws.send(JSON.stringify(payload));
        } catch (e) {
          clearTimeout(timer);
          pending.delete(id);
          reject(e);
        }
      });
    },
    on(method, fn) {
      if (!listeners.has(method)) listeners.set(method, new Set());
      listeners.get(method).add(fn);
      return () => cdp.off(method, fn);
    },
    off(method, fn) {
      listeners.get(method)?.delete(fn);
    },
    waitFor(method, timeoutMs = 10000) {
      return new Promise((resolve) => {
        const fn = (params) => { clearTimeout(timer); cdp.off(method, fn); resolve(params); };
        const timer = setTimeout(() => { cdp.off(method, fn); resolve(null); }, timeoutMs);
        cdp.on(method, fn);
      });
    },
    close() {
      closed = true;
      failAll(new Error('CDP 连接已关闭'));
      try { ws.close(); } catch { /* 忽略 */ }
    },
  };
  return cdp;
}

// 新建标签页：新版 Chromium 的 /json/new 只接受 PUT，旧版用 GET，都不行再走浏览器级 WS
async function newTarget(port, url = 'about:blank') {
  for (const method of ['PUT', 'GET']) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, {
        method,
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) continue;
      const j = await res.json();
      if (j?.webSocketDebuggerUrl) return j;
    } catch { /* 换下一种方式 */ }
  }
  return null;
}

// 建立一条可用的 CDP 连接（优先页面级 target，失败退回浏览器级 + Target.createTarget）
async function connectCdp(opts = {}) {
  const port = Number(opts.port) || DEFAULT_PORT;
  const started = await ensureBrowser({ port, startTimeoutMs: opts.startTimeoutMs });
  if (!started.ok) return { ok: false, error: started.error };

  // 路线 1：/json/new 直接拿页面 target 的 ws 地址
  const target = await newTarget(port, 'about:blank');
  if (target?.webSocketDebuggerUrl) {
    try {
      const ws = new WebSocket(target.webSocketDebuggerUrl);
      await openWs(ws, 10000);
      const cdp = createCdp(ws);
      await cdp.send('Page.enable', {}, 10000).catch(() => {});
      await cdp.send('Runtime.enable', {}, 10000).catch(() => {});
      return { ok: true, cdp, targetId: target.id || '', mode: 'page', port };
    } catch (e) {
      logErr(`CDP 页面连接失败，改用浏览器级连接: ${e.message}`);
    }
  }

  // 路线 2：浏览器级 WS → Target.createTarget → Target.attachToTarget(flatten)
  try {
    const ver = await probeCdp(port);
    if (!ver?.webSocketDebuggerUrl) return { ok: false, error: `无法获取 CDP 浏览器地址（127.0.0.1:${port}）` };
    const ws = new WebSocket(ver.webSocketDebuggerUrl);
    await openWs(ws, 10000);
    const cdp = createCdp(ws);
    const created = await cdp.send('Target.createTarget', { url: 'about:blank' }, 15000);
    const attached = await cdp.send('Target.attachToTarget', { targetId: created.targetId, flatten: true }, 15000);
    cdp.setSessionId(attached.sessionId);
    await cdp.send('Page.enable', {}, 10000).catch(() => {});
    await cdp.send('Runtime.enable', {}, 10000).catch(() => {});
    return { ok: true, cdp, targetId: created.targetId, mode: 'browser', port };
  } catch (e) {
    return { ok: false, error: `建立 CDP 会话失败: ${e.message}` };
  }
}

// 复用同一个标签页；连接断了就重建
async function ensurePage(opts = {}) {
  if (page && page.cdp.isOpen()) return { ok: true, ...page };
  if (page) { try { page.cdp.close(); } catch { /* 忽略 */ } page = null; }
  const conn = await connectCdp(opts);
  if (!conn.ok) return conn;
  if (!conn.cdp.isOpen()) {
    try { conn.cdp.close(); } catch { /* 忽略 */ }
    return { ok: false, error: '浏览器调试连接已失效 —— 浏览器进程可能已退出或调试端口不通' };
  }
  page = conn;
  return conn;
}

// 导航到目标页并等加载：loadEventFired 优先，等不到就 sleep 兜底
async function navigate(cdp, url, opts = {}) {
  const waitMs = Number(opts.waitMs) || 1500;
  const loadWait = Number(opts.loadWaitMs) || 6000;
  const timer = Number(opts.timeout) || 30000;
  const loaded = cdp.waitFor('Page.loadEventFired', loadWait);
  const res = await cdp.send('Page.navigate', { url }, timer);
  if (res?.errorText) throw new Error(`页面加载失败: ${res.errorText}`);
  const fired = await loaded;
  await sleep(fired ? 300 : waitMs);
  return res;
}

// ---------------------------------------------------------------- openPage

// 用 CDP 渲染后取 document.body.innerText（给需要 JS 渲染的页面兜底）
async function cdpInnerText(url, opts = {}) {
  const conn = await ensurePage({ port: opts.port, startTimeoutMs: opts.startTimeoutMs });
  if (!conn.ok) return { ok: false, error: conn.error };
  try {
    await navigate(conn.cdp, url, opts);
    const body = await conn.cdp.send('Runtime.evaluate', {
      expression: 'document.body ? document.body.innerText : ""',
      returnByValue: true,
    }, Number(opts.timeout) || 30000);
    const title = await conn.cdp.send('Runtime.evaluate', { expression: 'document.title', returnByValue: true }, 15000).catch(() => ({}));
    return { ok: true, text: String(body?.result?.value ?? ''), title: String(title?.result?.value ?? '') };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

// 读网页正文：fetch 抓取 → 去脚本样式 → 去标签 → 合并空白 → 截断
export async function openPage(url, opts = {}) {
  const maxChars = Number(opts.maxChars) || DEFAULT_MAX_CHARS;
  let safe;
  try {
    safe = assertSafeUrl(url);
  } catch (e) {
    return { ok: false, url: String(url ?? ''), title: '', text: '', length: 0, error: e.message };
  }

  let finalUrl = safe;
  let title = '';
  let text = '';
  let fetchError = '';
  try {
    const r = await httpGet(safe, { timeout: Number(opts.timeout) || 15000 });
    if (!r.ok) {
      fetchError = `HTTP ${r.status}`;
    } else {
      finalUrl = r.finalUrl;
      title = extractTitle(r.body);
      text = htmlToText(r.body);
    }
  } catch (e) {
    fetchError = describeError(e);
  }

  // 正文太短（多半是 JS 渲染页）→ 尝试用 CDP 渲染再取
  let rendered = false;
  if (text.length < (Number(opts.minChars) || SHORT_TEXT) && opts.render !== false) {
    const r = await cdpInnerText(finalUrl, opts).catch((e) => ({ ok: false, error: e.message }));
    if (r.ok) {
      const rt = String(r.text || '').replace(/[ \t\u00a0\u3000]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      if (rt.length > text.length) {
        text = rt;
        title = r.title || title;
        rendered = true;
      }
    } else if (!text) {
      fetchError = fetchError ? `${fetchError}; CDP 渲染失败: ${r.error}` : `CDP 渲染失败: ${r.error}`;
    }
  }

  if (!text) {
    return { ok: false, url: finalUrl, title, text: '', length: 0, error: fetchError || '未提取到正文' };
  }
  const out = text.length > maxChars ? text.slice(0, maxChars) : text;
  const result = { ok: true, url: finalUrl, title, text: out, length: out.length, rendered, truncated: text.length > maxChars };
  if (fetchError) result.error = `部分失败：${fetchError}`;
  return result;
}

// ---------------------------------------------------------------- 截图 / 求值

// 网页截图，png 存到 data/browser/<时间戳>.png
export async function screenshotPage(url, opts = {}) {
  let safe;
  try {
    safe = assertSafeUrl(url);
  } catch (e) {
    return { ok: false, error: e.message };
  }
  try {
    const conn = await ensurePage({ port: opts.port, startTimeoutMs: opts.startTimeoutMs });
    if (!conn.ok) return { ok: false, error: conn.error };
    const cdp = conn.cdp;
    const width = Number(opts.width) || 1280;
    const height = Number(opts.height) || 800;
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor: Number(opts.scale) || 1, mobile: false,
    }, 15000).catch((e) => logErr(`设置视口失败(忽略): ${e.message}`));

    await navigate(cdp, safe, opts);

    const shot = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: !!opts.fullPage,
    }, Number(opts.timeout) || 30000);
    const data = shot?.data;
    if (!data) return { ok: false, error: '截图返回空数据' };
    const buf = Buffer.from(data, 'base64');
    mkdirSync(BROWSER_DIR, { recursive: true });
    const file = uniquePng();
    writeFileSync(file, buf);
    return { ok: true, path: file, bytes: buf.length };
  } catch (e) {
    return { ok: false, error: cdpErrorHint(describeError(e)) };
  }
}

// 在页面里跑一段表达式并回传结果
export async function evaluateInPage(url, jsExpr, opts = {}) {
  let safe;
  try {
    safe = assertSafeUrl(url);
  } catch (e) {
    return { ok: false, error: e.message };
  }
  const expr = String(jsExpr ?? '').trim();
  if (!expr) return { ok: false, error: '待求值的表达式为空' };
  try {
    const conn = await ensurePage({ port: opts.port, startTimeoutMs: opts.startTimeoutMs });
    if (!conn.ok) return { ok: false, error: conn.error };
    const cdp = conn.cdp;
    await navigate(cdp, safe, opts);
    const r = await cdp.send('Runtime.evaluate', {
      expression: expr,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    }, Number(opts.timeout) || 30000);
    if (r?.exceptionDetails) {
      const d = r.exceptionDetails;
      const detail = d.exception?.description || d.text || '未知异常';
      return { ok: false, error: `页面内求值异常: ${String(detail).split('\n')[0]}` };
    }
    return { ok: true, value: r?.result?.value ?? null };
  } catch (e) {
    return { ok: false, error: cdpErrorHint(describeError(e)) };
  }
}

// ================================================================
// 🖱⌨ 交互控制：在网页里**点击 / 输入文字 / 按键 / 滚动**（2026-10-01 爸爸要的）
// ────────────────────────────────────────────────────────────────
// 爸爸的原话：「让她有控制所有工具的权限，包括在网页中点击和在网页中输入文字
//   （点击和输入文字不只能在网页中使用）」。
// 以前她只有 web_open（读正文）/ web_screenshot（截图），**动不了页面**——
// 所以遇到"点开始匹配""填个表单""玩一把"这种活，她只能老实说"我点不了"。
//
// 做法：CDP 的 Input 域（dispathMouseEvent / insertText / dispatchKeyEvent / mouseWheel），
//   配上页面快照（把可见的**可点元素**按序号+文字+坐标列出来）——
//   她不用"看图找坐标"也能点对按钮（她本来就看不见图）。
// ⚠ 每次动作**不重新导航**（和 screenshotPage/evaluateInPage 不同）：一个页面上的
//   "打开 → 看看有什么 → 点 → 输入 → 回车"是一串连续动作，导航会把状态冲掉。
// ================================================================

/**
 * ⚠ 快照 / 定位 / 聚焦**必须用同一份元素清单**，否则"序号"对不上 ——
 *   真事故（我自己的自测当场抓到）：web_page 列的序号是全量清单（含按钮/链接），
 *   而聚焦脚本只数输入框 → 她按页面给的序号去输入就"找不到输入框"。
 * 所以下面这段 JS 被三个脚本共用。
 */
const ELEMENT_LIST_JS = `
  const VIS_SEL = 'button,a,input,select,textarea,summary,[role=button],[role=link],[role=tab],[onclick],[contenteditable=true],[tabindex],li';
  function listElements() {
    const out = [];
    const seen = new Set();
    function push(el) {
      if (!el || seen.has(el)) return;
      const tag = el.tagName.toLowerCase();
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) return;
      const st = getComputedStyle(el);
      if (st.visibility === 'hidden' || st.display === 'none') return;
      if (tag === 'input' && String(el.type || '') === 'hidden') return;
      const typable = ['input', 'textarea', 'select'].includes(tag) || el.getAttribute('contenteditable') === 'true';
      const label = String(el.innerText || el.value || el.placeholder || el.getAttribute('aria-label') || el.getAttribute('title') || el.name || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
      if (!label && !typable) return;
      seen.add(el);
      out.push({ el: el, tag: tag, typable: typable, label: label, r: r });
    }
    for (const el of document.querySelectorAll(VIS_SEL)) push(el);
    // 🩸 2026-10-08 爸爸："帮她把 DSH 那个会话也选得准" —— 现代前端（React 那种）经常拿
    //   **div 当按钮/列表项**用，它们不在上面的选择器里，于是"快照里根本没这一条"，
    //   web_click 按文字永远"没找到"（实测：DSH 侧边栏的会话行点不了，就是这么回事）。
    //   这里补一轮：**鼠标移上去是手型（cursor:pointer）**的元素也算可点。
    //   ⚠ 只收"带一点文字的小块"（整页容器、超长文本不要），并且限个数量免得把清单撑爆。
    let extra = 0;
    for (const el of document.querySelectorAll('div,span,li')) {
      if (extra >= 120) break;
      let st;
      try { st = getComputedStyle(el); } catch (e) { continue; }
      if (st.cursor !== 'pointer') continue;
      const t = String(el.textContent || '').replace(/\\s+/g, ' ').trim();
      if (!t || t.length > 60) continue;
      const before = out.length;
      push(el);
      if (out.length > before) extra++;
    }
    return out;
  }
`;

/** 页面快照用的 JS：可见元素清单（序号 / 标签 / 类型 / 文字 / 视口坐标）+ 正文摘要 */
const SNAPSHOT_JS = `(() => {
  ${ELEMENT_LIST_JS}
  const items = [];
  for (const it of listElements()) {
    items.push({ i: items.length, tag: it.tag, type: String(it.el.type || ''), label: it.label, typable: it.typable,
      disabled: !!it.el.disabled,
      offscreen: (it.r.bottom < 0 || it.r.top > innerHeight),
      x: Math.round(it.r.left + it.r.width / 2), y: Math.round(it.r.top + it.r.height / 2) });
    if (items.length >= 80) break;
  }
  const body = document.body ? document.body.innerText : '';
  return JSON.stringify({
    url: location.href, title: document.title,
    viewport: { w: innerWidth, h: innerHeight, scrollY: Math.round(scrollY) },
    text: body.replace(/\\n{3,}/g, '\\n\\n').slice(0, 1800),
    elements: items,
  });
})()`;

/** 找到第 index 个（或文字/选择器命中的）元素，滚到视口内并返回它的中心坐标 */
function locateJs({ index = -1, text = '', selector = '' }) {
  const q = JSON.stringify(String(text || ''));
  const sel = JSON.stringify(String(selector || ''));
  return `(() => {
    ${ELEMENT_LIST_JS}
    const all = listElements();
    const pick = (it) => { it.el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = it.el.getBoundingClientRect();
      return JSON.stringify({ ok: true, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), label: it.label, tag: it.tag }); };
    const idx = ${Number(index)};
    const want = ${q};
    const cssSel = ${sel};
    if (cssSel) { const el = document.querySelector(cssSel); return el ? pick({ el: el, label: String(el.innerText || el.value || '').slice(0, 60), tag: el.tagName.toLowerCase() }) : JSON.stringify({ ok: false, error: '选择器没找到元素: ' + cssSel }); }
    if (want) {
      const hit = all.find((it) => it.label.includes(want));
      return hit ? pick(hit) : JSON.stringify({ ok: false, error: '没有文字含「' + want + '」的可点元素' });
    }
    if (idx >= 0) { const it = all[idx]; return it ? pick(it) : JSON.stringify({ ok: false, error: '序号越界: ' + idx + '（当前 ' + all.length + ' 个）' }); }
    return JSON.stringify({ ok: false, error: '要给我 序号 / 文字 / 选择器 / 坐标 里的一个' });
  })()`;
}

/** 把某个元素设为焦点（输入前用）；序号跟 web_page 里的保持一致 */
function focusJs({ index = -1, text = '', selector = '' }) {
  const q = JSON.stringify(String(text || ''));
  const sel = JSON.stringify(String(selector || ''));
  return `(() => {
    ${ELEMENT_LIST_JS}
    const all = listElements();
    const cssSel = ${sel}; const want = ${q}; const idx = ${Number(index)};
    let it = null;
    if (cssSel) { const el = document.querySelector(cssSel); it = el ? { el: el, typable: true, label: String(el.value || '') } : null; }
    else if (want) it = all.find((x) => x.typable && (x.label.includes(want) || String(x.el.placeholder || '').includes(want) || String(x.el.name || '').includes(want)));
    else if (idx >= 0) it = all[idx];
    if (!it) return JSON.stringify({ ok: false, error: '没找到输入框（可用 web_page 看看页面上有什么）' });
    if (!it.typable) return JSON.stringify({ ok: false, error: '第 ' + idx + ' 个是「' + it.label + '」（' + it.tag + '），不是输入框 —— 换个带"能输入"标记的序号' });
    it.el.focus(); if (it.el.click) it.el.click();
    return JSON.stringify({ ok: true, tag: it.tag, placeholder: String(it.el.placeholder || '').slice(0, 40), label: it.label });
  })()`;
}

/** 连上（复用同一个标签页）并按需导航 */
async function withPage(url, opts, fn) {
  const conn = await ensurePage({ port: opts.port, startTimeoutMs: opts.startTimeoutMs });
  if (!conn.ok) return { ok: false, error: conn.error };
  try {
    if (url) {
      const safe = assertSafeUrl(url);
      await navigate(conn.cdp, safe, opts);
    }
    return await fn(conn.cdp);
  } catch (e) {
    return { ok: false, error: cdpErrorHint(describeError(e)) };
  }
}

/** 页面内求值并取回值（内部用） */
async function evalValue(cdp, expr, timeout = 20000) {
  const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true }, timeout);
  if (r?.exceptionDetails) {
    const d = r.exceptionDetails.exception?.description || r.exceptionDetails.text || '未知异常';
    throw new Error(String(d).split('\n')[0]);
  }
  return r?.result?.value ?? null;
}

/**
 * 看当前页面：网址 / 标题 / 可视区大小 / 可点元素清单（序号、文字、可输入否、坐标）/ 正文摘要。
 * 她"看不见图"，所以这就是她在网页里的眼睛。给 url 就先导航过去。
 */
export async function pageSnapshot(url = '', opts = {}) {
  return withPage(url ? String(url) : '', opts, async (cdp) => {
    const raw = await evalValue(cdp, SNAPSHOT_JS, Number(opts.timeout) || 20000);
    let snap;
    try { snap = JSON.parse(String(raw)); } catch { return { ok: false, error: '页面快照解析失败' }; }
    return { ok: true, ...snap };
  });
}

// 🩸 2026-10-08：现代网页（尤其 React 那种）元素是**异步渲染**出来的 ——
//   "点『选择工作区』→ 弹出列表" 中间要等它自己加载（实测点完的瞬间页面上只有「正在加载工作区…」，
//   这一刻去找「Desktop」必然找不到，她和我都栽在这上面）。
//   所以"按文字/选择器找元素"这一步现在会**自动等一会儿重试**几次，别让一次时机不对就判死。
async function locateWithRetry(cdp, args, tries = 6, gapMs = 700) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    let loc;
    try { loc = JSON.parse(String(await evalValue(cdp, locateJs(args), 20000))); } catch (e) { loc = { ok: false, error: describeError(e) }; }
    if (loc && loc.ok) return loc;
    last = loc;
    if (i < tries - 1) await sleep(gapMs);
  }
  return last || { ok: false, error: '没找到（重试了几次）' };
}

async function focusWithRetry(cdp, args, tries = 6, gapMs = 700) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    let t;
    try { t = JSON.parse(String(await evalValue(cdp, focusJs(args), 20000))); } catch (e) { t = { ok: false, error: describeError(e) }; }
    if (t && t.ok) return t;
    last = t;
    // 序号越界/不是输入框这种"页面变了"的情况，等一下再找也没用 → 直接返回（让她自己重新 web_page）
    if (t && /不是输入框|序号越界/.test(String(t.error || ''))) return t;
    if (i < tries - 1) await sleep(gapMs);
  }
  return last || { ok: false, error: '没找到输入框（重试了几次）' };
}

/** 点击：给 序号(index) / 文字(text) / css(selector) / 视口坐标(x,y) 之一 */
export async function clickOnPage({ url = '', index = -1, text = '', selector = '', x = NaN, y = NaN, double = false, button = 'left' } = {}, opts = {}) {
  return withPage(url ? String(url) : '', opts, async (cdp) => {
    let px = Number(x), py = Number(y), label = '';
    if (!Number.isFinite(px) || !Number.isFinite(py)) {
      const loc = await locateWithRetry(cdp, { index, text, selector });
      if (!loc.ok) return { ok: false, error: loc.error };
      px = loc.x; py = loc.y; label = loc.label || '';
    }
    const params = { x: px, y: py, button, clickCount: double ? 2 : 1 };
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py, button: 'none' }, 15000);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...params }, 15000);
    await sleep(30);
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...params }, 15000);
    if (double) {
      await sleep(60);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...params }, 15000);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...params }, 15000);
    }
    return { ok: true, clicked: { x: px, y: py, label, double, button } };
  });
}

/** 在网页里输入文字：可指定输入框（序号/文字/css），不指定就打到当前焦点；submit=true 顺带回车 */
export async function typeOnPage({ url = '', text = '', index = -1, selector = '', focusText = '', clear = false, submit = false } = {}, opts = {}) {
  const body = String(text ?? '');
  if (!body && !clear) return { ok: false, error: '要输入的文字是空的' };
  return withPage(url ? String(url) : '', opts, async (cdp) => {
    let target = null;
    if (index >= 0 || selector || focusText) {
      target = await focusWithRetry(cdp, { index, text: focusText, selector });
      if (!target.ok) return { ok: false, error: target.error };
    }
    if (clear) {
      // 全选 → 删（不依赖模型给对按键）
      await pressCombo(cdp, 'ctrl+a');
      await pressCombo(cdp, 'Backspace');
    }
    if (body) {
      // Input.insertText 走浏览器输入管线（中文/emoji 都能进，且会触发 input 事件）
      await cdp.send('Input.insertText', { text: body }, Number(opts.timeout) || 20000);
    }
    if (submit) await pressCombo(cdp, 'Enter');
    return { ok: true, typed: body, target, submitted: !!submit };
  });
}

/** 按键组合：'Enter' / 'Tab' / 'Escape' / 'ctrl+a' / 'PageDown' / 'ArrowDown' … */
const KEY_MAP = {
  enter: { key: 'Enter', code: 'Enter', vk: 13, text: '\r' },
  tab: { key: 'Tab', code: 'Tab', vk: 9 },
  escape: { key: 'Escape', code: 'Escape', vk: 27 },
  esc: { key: 'Escape', code: 'Escape', vk: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', vk: 8 },
  delete: { key: 'Delete', code: 'Delete', vk: 46 },
  space: { key: ' ', code: 'Space', vk: 32, text: ' ' },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', vk: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', vk: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', vk: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', vk: 39 },
  pagedown: { key: 'PageDown', code: 'PageDown', vk: 34 },
  pageup: { key: 'PageUp', code: 'PageUp', vk: 33 },
  home: { key: 'Home', code: 'Home', vk: 36 },
  end: { key: 'End', code: 'End', vk: 35 },
};
const MODS = { ctrl: 2, control: 2, alt: 1, shift: 8, meta: 4, win: 4 };

/** 按一个组合键（内部用；也支持 'ctrl+a' 这种） */
async function pressCombo(cdp, combo) {
  const parts = String(combo || '').split('+').map((s) => s.trim()).filter(Boolean);
  const main = parts.pop() || 'Enter';
  const mods = parts.map((p) => MODS[p.toLowerCase()]).filter((v) => v != null).reduce((a, b) => a | b, 0);
  const low = main.toLowerCase();
  const def = KEY_MAP[low] || { key: main.length === 1 ? main : main, code: main.length === 1 ? `Key${main.toUpperCase()}` : main, vk: main.length === 1 ? main.toUpperCase().charCodeAt(0) : 0, text: main.length === 1 ? main : undefined };
  const base = { modifiers: mods, key: def.key, code: def.code, windowsVirtualKeyCode: def.vk, nativeVirtualKeyCode: def.vk };
  await cdp.send('Input.dispatchKeyEvent', { type: def.text && !mods ? 'keyDown' : 'rawKeyDown', ...base, ...(def.text && !mods ? { text: def.text } : {}) }, 15000);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, 15000);
}

/** 在网页里按键（支持 'ctrl+a'、'Enter'、'PageDown'） */
export async function pressKeysOnPage({ url = '', keys = 'Enter' } = {}, opts = {}) {
  return withPage(url ? String(url) : '', opts, async (cdp) => {
    const list = String(keys || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean);
    if (!list.length) return { ok: false, error: '没给按键' };
    for (const k of list) { await pressCombo(cdp, k); await sleep(60); }
    return { ok: true, pressed: list };
  });
}

/** 网页里滚动（鼠标滚轮，dy 正数向下） */
// 🩸 2026-10-08 真事故（她实测报回来的）：「web_scroll 连试两次都回『滚动失败：CDP 命令超时(15000ms):
//   Input.dispatchMouseEvent』」—— 而且它滚的是**窗口**，滚不到"内层自己滚的容器"（DSH 的会话区、
//   各种聊天/列表页都是 div 内部滚动，`window.scrollY` 一直是 0）。
//   现在改成：在页面里按坐标找到"那个点下面真正能滚的容器"（从鼠标位置往上找 scrollHeight > clientHeight
//   的祖先），直接改它的 scrollTop —— 又快又不会超时；实在找不到才退回原来的滚轮事件。
const SCROLL_JS = (x, y, d, dx) => `(() => {
  const px = ${x}, py = ${y}, dy = ${d}, ddx = ${dx};
  const tries = [];
  let el = document.elementFromPoint(px, py);
  while (el) { tries.push(el); el = el.parentElement; }
  for (const c of tries) {
    if (!c || c.scrollHeight === undefined) continue;
    if (c.scrollHeight > c.clientHeight + 4) {
      const before = c.scrollTop;
      c.scrollTop = Math.max(0, before + dy);
      if (ddx) c.scrollLeft = Math.max(0, c.scrollLeft + ddx);
      if (c.scrollTop !== before) return 'container:' + c.tagName.toLowerCase() + ' top=' + Math.round(c.scrollTop) + '/' + Math.round(c.scrollHeight - c.clientHeight);
    }
  }
  const beforeY = window.scrollY;
  window.scrollBy(ddx, dy);
  return 'window:' + Math.round(beforeY) + '->' + Math.round(window.scrollY) + ' (页面总高 ' + Math.round(document.body ? document.body.scrollHeight : 0) + ')';
})()`;

export async function scrollPage({ url = '', dy = 400, x = 640, y = 400, dx = 0 } = {}, opts = {}) {
  return withPage(url ? String(url) : '', opts, async (cdp) => {
    const d = Number(dy) || 400;
    const how = await evalValue(cdp, SCROLL_JS(Number(x) || 640, Number(y) || 400, d, Number(dx) || 0), 10000).catch(() => null);
    if (!how) {
      // 万一段 JS 也不行，退回滚轮事件（原路）
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: Number(x) || 640, y: Number(y) || 400, deltaX: Number(dx) || 0, deltaY: d }, 10000);
    }
    await sleep(200);
    const pos = await evalValue(cdp, 'JSON.stringify({y: Math.round(scrollY), h: document.body ? document.body.scrollHeight : 0})', 10000).catch(() => null);
    return { ok: true, scrolled: d, how: how || 'wheel', page: pos ? JSON.parse(String(pos)) : null };
  });
}

/** 把整个页面当成"一串可点元素"念给她听（cdp 版），web_page 工具用的就是它 */
export function describeSnapshot(snap) {
  if (!snap || !snap.ok) return `看不了这个页面：${snap?.error || '未知错误'}`;
  const lines = [`网址：${snap.url}`, `标题：${snap.title || '（无）'}`,
    `可视区：${snap.viewport?.w}×${snap.viewport?.h}（已滚动 ${snap.viewport?.scrollY} px）`];
  if (snap.elements?.length) {
    lines.push('可以点的东西（点的时候用序号或文字）：');
    for (const e of snap.elements) {
      lines.push(`  [${e.i}] ${e.tag}${e.type ? '/' + e.type : ''}${e.disabled ? '（灰的/不可点）' : ''}${e.typable ? '（能输入）' : ''}${e.offscreen ? '（在视口外，点它我会先滚过去）' : ''}：${e.label || '（无文字）'} @ (${e.x},${e.y})`);
    }
  } else lines.push('（这个页面上没找到可点的元素）');
  if (snap.text) lines.push('', '页面上的字（节选）：', snap.text.slice(0, 1200));
  return lines.join('\n');
}

// ---------------------------------------------------------------- 状态 / 关闭
// 浏览器状态：端口活着就算 running
export async function browserStatus() {
  const port = launched?.port || DEFAULT_PORT;
  const exe = launched?.exe || findBrowserExe();
  const v = await probeCdp(port);
  if (v) return { running: true, port, pid: launched?.pid ?? null, exe, browser: v.Browser || '' };
  return { running: false, port, pid: launched?.pid ?? null, exe };
}

// 关闭本模块启动的浏览器：先 Browser.close，再兜底 kill 进程
export async function closeBrowser() {
  if (page) {
    try { page.cdp.close(); } catch { /* 忽略 */ }
    page = null;
  }
  const port = launched?.port || DEFAULT_PORT;
  const pid = launched?.pid ?? null;
  const wasRunning = !!(await probeCdp(port, 1200));

  // 1) 优雅关闭：给 9222 上的浏览器发 Browser.close
  let graceful = false;
  if (wasRunning) {
    try {
      const ver = await probeCdp(port);
      if (ver?.webSocketDebuggerUrl) {
        const ws = new WebSocket(ver.webSocketDebuggerUrl);
        await openWs(ws, 5000);
        const cdp = createCdp(ws);
        await cdp.send('Browser.close', {}, 5000).catch(() => {});
        try { cdp.close(); } catch { /* 忽略 */ }
        graceful = true;
      }
    } catch { /* 走兜底 */ }
  }

  // 2) 等端口消失
  let gone = !wasRunning;
  for (let i = 0; i < 12 && !gone; i++) {
    await sleep(400);
    gone = !(await probeCdp(port, 800));
  }

  // 3) 兜底：杀掉本模块启动的进程（端口没起来但进程残留也要清掉）
  let killed = false;
  if (pid) {
    try { process.kill(pid); killed = true; await sleep(600); } catch { /* 进程早已退出 */ }
  }

  launched = null;
  const running = !!(await probeCdp(port, 1000));
  const out = { ok: !running, closed: wasRunning && !running, graceful, killed, port, pid, running };
  if (running) out.error = `浏览器仍在运行（127.0.0.1:${port}）`;
  return out;
}

// ---------------------------------------------------------------- 内部实现（仅供自测/诊断，业务代码请用上面 6 个 API）
// 暴露出来是为了能在没有网络/没有浏览器的情况下离线验证解析与安全检查逻辑
export const __test__ = {
  assertSafeUrl, unescapeHtml, stripTags, collapse, htmlToText, extractTitle,
  parseBing, parseDdgHtml, parseDdgLite, cleanResults, unwrapBingUrl, unwrapDdgUrl,
  findBrowserExe,
};
