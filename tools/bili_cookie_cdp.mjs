#!/usr/bin/env node
// 用 CDP（DevTools 协议）从小号所在浏览器里取 cookie —— 绕开 v20 加密。
//
// 为什么需要这条备用路（2026-10-21 实测）：
//   Edge/Chrome 127+ 的 cookie 用了 App-Bound Encryption，库里存的是 "v20" 开头，
//   密钥被 SYSTEM 级 DPAPI 双重包起来（只有它的提权服务能解）——所以 tools/bili_cookie_import.mjs
//   在 v20 库上必然解不出来。但浏览器自己能解：以 --remote-debugging-port 启动同一个配置目录，
//   问它 Storage.getCookies，它把明文吐给我们。
//
// 用法：
//   node tools/bili_cookie_cdp.mjs              # 取 + 验证 + 存（等价于 import --save）
//   node tools/bili_cookie_cdp.mjs --dry        # 只取不存
//   node tools/bili_cookie_cdp.mjs --port=9333 --browser=chrome
//
// ⚠ 会先关掉浏览器再以调试模式拉起（同一个配置目录，登录态不丢），取完再关掉调试实例。
import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'bili_cookie.json');
const WANT = ['SESSDATA', 'bili_jct', 'buvid3', 'DedeUserID', 'DedeUserID__ckMd5'];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry');
const arg = (n, d) => { const e = argv.find((a) => a.startsWith(`--${n}=`)); return e ? e.split('=')[1] : d; };
const PORT = Number(arg('port', 9333));
const BROWSER = arg('browser', 'edge');
const ATTACH = argv.includes('--attach');       // 已经有带调试端口的浏览器在跑，直接连过去

const BIN = BROWSER === 'chrome'
  ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  : 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const UDD = BROWSER === 'chrome'
  ? join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'User Data')
  : join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'User Data');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- 极简 WebSocket 客户端
function wsConnect(wsUrl) {
  return new Promise((resolve, reject) => {
    const u = new URL(wsUrl);
    const key = randomBytes(16).toString('base64');
    const sock = connect(Number(u.port), u.hostname);
    let buf = Buffer.alloc(0);
    let open = false;
    const waiters = [];
    const handlers = [];
    const enc = (str) => {
      const data = Buffer.from(str, 'utf8');
      let head;
      if (data.length < 126) head = Buffer.from([0x81, 0x80 | data.length]);
      else if (data.length < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 0xFE; head.writeUInt16BE(data.length, 2); }
      else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 0xFF; head.writeBigUInt64BE(BigInt(data.length), 2); }
      const mask = randomBytes(4);
      const masked = Buffer.alloc(data.length);
      for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i % 4];
      return Buffer.concat([head, mask, masked]);
    };
    sock.on('error', reject);
    sock.on('connect', () => {
      sock.write(
        `GET ${u.pathname}${u.search} HTTP/1.1\r\n` +
        `Host: ${u.hostname}:${u.port}\r\n` +
        'Upgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
      );
    });
    const pump = () => {
      while (buf.length >= 2) {
        const b0 = buf[0], b1 = buf[1];
        const opcode = b0 & 0x0f;
        let len = b1 & 0x7f, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        const masked = !!(b1 & 0x80);
        const need = off + (masked ? 4 : 0) + len;
        if (buf.length < need) return;
        let payload;
        if (masked) {
          const mask = buf.subarray(off, off + 4);
          payload = Buffer.from(buf.subarray(off + 4, need));
          for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
        } else payload = buf.subarray(off, need);
        buf = buf.subarray(need);
        if (opcode === 0x8) { sock.end(); return; }
        if (opcode === 0x9) { sock.write(enc('')); continue; }          // ping→pong（忽略内容）
        if (opcode === 0x1) {
          const text = payload.toString('utf8');
          for (const h of handlers) h(text);
        }
      }
    };
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (!open) {
        const s = buf.toString('latin1');
        const end = s.indexOf('\r\n\r\n');
        if (end < 0) return;
        if (!/^HTTP\/1\.1 101/.test(s)) { reject(new Error('WS 握手失败：' + s.split('\r\n')[0])); return; }
        open = true;
        buf = buf.subarray(end + 4);
        resolve({
          send(obj) { sock.write(enc(JSON.stringify(obj))); },
          onMessage(fn) { handlers.push(fn); },
          close() { try { sock.end(); } catch { } },
        });
        for (const w of waiters) w();
      }
      pump();
    });
  });
}

async function cdpCall(ws, method, params = {}, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const id = Math.floor(Math.random() * 1e9);
    const t = setTimeout(() => reject(new Error(`${method} 超时`)), timeoutMs);
    const h = (text) => {
      let j;
      try { j = JSON.parse(text); } catch { return; }
      if (j.id !== id) return;
      clearTimeout(t);
      if (j.error) reject(new Error(`${method} 失败：${j.error.message}`));
      else resolve(j.result);
    };
    ws.onMessage(h);
    ws.send({ id, method, params });
  });
}

// ---------------------------------------------------------------- 主流程
if (!existsSync(BIN)) { console.error('找不到浏览器：' + BIN); process.exit(1); }

// 1) 先关掉已在跑的同类浏览器（只关这个品牌的、保留皮套取帧用的临时配置）
const exe = BROWSER === 'chrome' ? 'chrome.exe' : 'msedge.exe';
let child = null;
if (!ATTACH) {
  const psKill = `Get-CimInstance Win32_Process -Filter "Name='${exe}'" | Where-Object { $_.CommandLine -notmatch 'whale-frame-src|127\\.0\\.0\\.1:8123|--headless=new|cyber-avatar' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync('powershell', ['-NoProfile', '-Command', psKill], { stdio: 'ignore', windowsHide: true });
  await sleep(3000);                       // ⚠ 等它真的退出：配置目录还锁着的话新实例会直接自杀

  // 2) 以调试模式拉起同一个配置目录（登录态在库里，浏览器自己解得了 v20）
  // ⚠ 不能加 --headless=new：带 session restore 的配置目录会一次开出多个 target，
  //    无头模式直接报 "Multiple targets are not supported in headless mode."（实测）
  child = spawn(BIN, [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${UDD}`,
    '--profile-directory=Default',
    '--no-first-run', '--no-default-browser-check',
    '--window-size=420,320', '--window-position=-2400,-2400',
    'about:blank',
  ], { stdio: 'ignore', windowsHide: false, detached: false });
}

let wsUrl = '';
for (let i = 0; i < 60; i++) {
  await sleep(500);
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1500) });
    const j = await r.json();
    if (j.webSocketDebuggerUrl) { wsUrl = j.webSocketDebuggerUrl; break; }
  } catch { /* 还没起来 */ }
}
if (!wsUrl) {
  try { child && child.kill(); } catch { }
  console.error('浏览器没起来（调试端口没通）—— 手动带 --remote-debugging-port 起一个，再用 --attach');
  process.exit(1);
}
console.log('· 已连上浏览器调试通道：' + wsUrl.replace(/\/devtools.*/, '/devtools/…'));

// ⚠ 浏览器级 target 上 Storage.getCookies 会返回 **0 条**（实测 Edge 155），
//   必须挂到某个 page target 上、先 Network.enable，再 Network.getAllCookies。
let pageWs = '';
for (let i = 0; i < 20 && !pageWs; i++) {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(2000) });
    const list = await r.json();
    const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (page) pageWs = page.webSocketDebuggerUrl;
  } catch { /* 重试 */ }
  if (!pageWs) await sleep(300);
}
if (!pageWs) { console.error('没有可用的 page target（浏览器没开任何页面）'); try { child && child.kill(); } catch { } process.exit(1); }

const ws = await wsConnect(pageWs);
await cdpCall(ws, 'Network.enable', {});
let res = await cdpCall(ws, 'Network.getAllCookies', {});
let all = res.cookies || [];
// Edge 上 getAllCookies 有时给空数组（实测）→ 换成按 URL 问一次；再不行就真开一个 B 站页面问
if (!all.length) {
  res = await cdpCall(ws, 'Network.getCookies', { urls: ['https://www.bilibili.com/', 'https://api.bilibili.com/', 'https://passport.bilibili.com/'] });
  all = res.cookies || [];
  if (argv.includes('--debug')) console.log('· [debug] getCookies(urls) 返回 ' + all.length + ' 条');
}
if (!all.length) {
  res = await cdpCall(ws, 'Storage.getCookies', {}).catch(() => ({ cookies: [] }));
  all = res.cookies || [];
  if (argv.includes('--debug')) console.log('· [debug] Storage.getCookies 返回 ' + all.length + ' 条');
}
if (!all.length) {
  // 最后一条路：真的把这个 page 导航到 B 站首页，让 cookie 存储为这个域加载一次
  try {
    await cdpCall(ws, 'Page.enable', {});
    await cdpCall(ws, 'Page.navigate', { url: 'https://www.bilibili.com/' });
    if (argv.includes('--debug')) console.log('· [debug] 已导航到 B 站首页，等 6 秒再问');
    await sleep(6000);
    res = await cdpCall(ws, 'Network.getAllCookies', {});
    all = res.cookies || [];
    if (argv.includes('--debug')) console.log('· [debug] 导航后 getAllCookies 返回 ' + all.length + ' 条');
    const ev = await cdpCall(ws, 'Runtime.evaluate', { expression: 'document.cookie', returnByValue: true }).catch(() => null);
    if (argv.includes('--debug')) console.log('· [debug] 页面 document.cookie = ' + JSON.stringify(String(ev && ev.result && ev.result.value || '').slice(0, 120)));
  } catch (e) { if (argv.includes('--debug')) console.log('· [debug] 导航失败：' + e.message); }
}
if (argv.includes('--debug')) {
  console.log('· [debug] page target: ' + pageWs);
  console.log('· [debug] getAllCookies 原始返回：' + JSON.stringify(res).slice(0, 300));
  const doms = {};
  for (const c of all) doms[c.domain] = (doms[c.domain] || 0) + 1;
  console.log(`· [debug] 浏览器交出 ${all.length} 条 cookie，域名分布：` + Object.entries(doms).slice(0, 15).map(([d, n]) => `${d}×${n}`).join(' '));
  const bili = all.filter((c) => String(c.domain || '').includes('bilibili'));
  console.log(`· [debug] 其中 bilibili 域 ${bili.length} 条：` + bili.slice(0, 12).map((c) => `${c.domain}/${c.name}`).join(' '));
}
const got = {};
for (const c of all) {
  if (!/bilibili\.(com|cn)$/.test(String(c.domain || '').replace(/^\./, '')) && !String(c.domain || '').includes('bilibili')) continue;
  if (WANT.includes(c.name) && c.value && !got[c.name]) got[c.name] = c.value;
}
ws.close();
try { child.kill(); } catch { }

if (!got.SESSDATA) {
  console.log('· 浏览器里没有 B 站登录态（也许登录在别的配置目录/别的浏览器）');
  process.exit(1);
}
const cookieHeader = WANT.filter((n) => got[n]).map((n) => `${n}=${got[n]}`).join('; ');
const nav = await (await fetch('https://api.bilibili.com/x/web-interface/nav', {
  headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/', Cookie: cookieHeader },
  signal: AbortSignal.timeout(15000),
})).json();
if (nav.code !== 0 || !nav.data || !nav.data.isLogin) {
  console.log('· cookie 拿到了，但 B 站说没登录（code=' + nav.code + '）→ 可能已过期');
  process.exit(1);
}
const me = nav.data;
console.log(`· 当前登录：「${me.uname}」 UID ${me.mid}　Lv${me.level_info?.current_level}${me.vipStatus === 1 ? '　大会员' : ''}　硬币 ${me.money}`);
console.log(`· 字段：${WANT.filter((n) => got[n]).join(' / ')}`);

if (DRY) { console.log('\n（--dry：没有写文件）'); process.exit(0); }
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({
  saved_at: new Date().toISOString(),
  source: `${BROWSER} via CDP`,
  uid: me.mid, uname: me.uname,
  cookies: Object.fromEntries(WANT.filter((n) => got[n]).map((n) => [n, got[n]])),
}, null, 2) + '\n', 'utf8');
// 记一笔指纹，方便以后核对"这个文件还是不是同一个小号"（不存明文）
console.log(`\n✔ 存好了：data/bili_cookie.json（小号「${me.uname}」，SESSDATA 指纹 ${createHash('sha256').update(got.SESSDATA).digest('hex').slice(0, 8)}）`);
