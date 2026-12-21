#!/usr/bin/env node
// 扫码登录 B 站小号 → 直接把 cookie 落进 data/bili_cookie.json
//
// 为什么不用"读浏览器 cookie 库"那条路（2026-10-21 实测过）：
//   Edge/Chrome 127+ 的 cookie 是 v20（App-Bound Encryption），密钥被 SYSTEM 级 DPAPI 双包，
//   在浏览器外面解不开；而浏览器进程自己解得了。所以只要**登录发生在我们能连上的这个实例里**，
//   用 CDP 的 Network.getAllCookies 就能拿到明文。
//
// 用法：
//   node tools/bili_login_scan.mjs            # 开窗 → 等他扫码 → 拿到就存 → 关窗
//   node tools/bili_login_scan.mjs --keep     # 存完不关窗（方便他接着在浏览器里逛）
//   node tools/bili_login_scan.mjs --minutes=15
//
// 用的是**独立临时配置目录**（data/tmp/bili-login-profile），不碰他平时的 Edge，
// 出来的是一个干净的登录页，扫完这个目录就可以删。
import { spawn, spawnSync } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';
import { connect } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'bili_cookie.json');
const PROFILE = join(ROOT, 'data', 'tmp', 'bili-login-profile');
const WANT = ['SESSDATA', 'bili_jct', 'buvid3', 'DedeUserID', 'DedeUserID__ckMd5'];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const LOGIN_URL = 'https://passport.bilibili.com/login?gourl=https%3A%2F%2Fwww.bilibili.com%2F';

const argv = process.argv.slice(2);
const KEEP = argv.includes('--keep');
const arg = (n, d) => { const e = argv.find((a) => a.startsWith(`--${n}=`)); return e ? e.split('=')[1] : d; };
const PORT = Number(arg('port', 9444));
const MINUTES = Number(arg('minutes', 12));
const BIN = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (s) => console.log(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${s}`);

// ---------------- 极简 WebSocket（CDP 用；零依赖） ----------------
function wsConnect(wsUrl) {
  return new Promise((resolve, reject) => {
    const u = new URL(wsUrl);
    const sock = connect(Number(u.port), u.hostname);
    let buf = Buffer.alloc(0);
    let open = false;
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
      sock.write(`GET ${u.pathname}${u.search} HTTP/1.1\r\nHost: ${u.hostname}:${u.port}\r\nUpgrade: websocket\r\n`
        + `Connection: Upgrade\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
    });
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
          send: (o) => sock.write(enc(JSON.stringify(o))),
          onMessage: (fn) => handlers.push(fn),
          close: () => { try { sock.end(); } catch { } },
        });
      }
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
        if (opcode === 0x8) { try { sock.end(); } catch { } return; }
        if (opcode === 0x1) { const text = payload.toString('utf8'); for (const h of handlers) h(text); }
      }
    });
  });
}

function cdp(ws, method, params = {}, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const id = Math.floor(Math.random() * 1e9);
    const t = setTimeout(() => reject(new Error(method + ' 超时')), timeoutMs);
    ws.onMessage((text) => {
      let j; try { j = JSON.parse(text); } catch { return; }
      if (j.id !== id) return;
      clearTimeout(t);
      j.error ? reject(new Error(method + '：' + j.error.message)) : resolve(j.result);
    });
    ws.send({ id, method, params });
  });
}

// ---------------- 主流程 ----------------
if (!existsSync(BIN)) { console.error('找不到 Edge：' + BIN); process.exit(1); }
mkdirSync(PROFILE, { recursive: true });

log('开一个干净窗口（不碰你平时的 Edge），登录页马上出来，请用手机 B 站 App 扫二维码');
const child = spawn(BIN, [
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${PROFILE}`,
  '--no-first-run', '--no-default-browser-check',
  '--window-size=520,760', '--window-position=260,80',
  LOGIN_URL,
], { stdio: 'ignore', windowsHide: false, detached: false });

// 等调试端口起来
let pageWs = '';
for (let i = 0; i < 40 && !pageWs; i++) {
  await sleep(500);
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(1500) })).json();
    const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    if (page) pageWs = page.webSocketDebuggerUrl;
  } catch { /* 还没起来 */ }
}
if (!pageWs) {
  try { child.kill(); } catch { }
  console.error('浏览器没起来（调试端口没通）→ 可能被安全软件拦了');
  process.exit(1);
}
const ws = await wsConnect(pageWs);
await cdp(ws, 'Network.enable', {});

// 轮询：扫上以后 SESSDATA 会出现在 cookie 里
const deadline = Date.now() + MINUTES * 60000;
let got = {};
let lastHint = 0;
while (Date.now() < deadline) {
  await sleep(2000);
  let all = [];
  try {
    const r = await cdp(ws, 'Network.getAllCookies', {});
    all = r.cookies || [];
  } catch { continue; }
  const bili = all.filter((c) => String(c.domain || '').includes('bilibili'));
  for (const c of bili) if (WANT.includes(c.name) && c.value && !got[c.name]) got[c.name] = c.value;
  if (got.SESSDATA) break;
  if (Date.now() - lastHint > 30000) {
    lastHint = Date.now();
    log(`还在等扫码…（已看到 ${bili.length} 条 B 站 cookie，还没有 SESSDATA）`);
  }
}

if (!got.SESSDATA) {
  try { child.kill(); } catch { }
  console.error(`等了 ${MINUTES} 分钟没扫上。要再来一次就重跑本脚本。`);
  process.exit(1);
}

// 验一下是哪个号（顺便确认 cookie 真的能用）
const cookieHeader = WANT.filter((n) => got[n]).map((n) => `${n}=${got[n]}`).join('; ');
const nav = await (await fetch('https://api.bilibili.com/x/web-interface/nav', {
  headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/', Cookie: cookieHeader },
  signal: AbortSignal.timeout(15000),
})).json();

ws.close();
if (!KEEP) { try { child.kill(); } catch { } }

if (nav.code !== 0 || !nav.data || !nav.data.isLogin) {
  console.error(`拿到 SESSDATA 了，但 B 站说没登录（code=${nav.code} ${nav.message || ''}）→ 再扫一次试试`);
  process.exit(1);
}
const me = nav.data;
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify({
  saved_at: new Date().toISOString(),
  source: '扫码登录（CDP 取明文）',
  uid: me.mid, uname: me.uname,
  cookies: Object.fromEntries(WANT.filter((n) => got[n]).map((n) => [n, got[n]])),
}, null, 2) + '\n', 'utf8');

log(`✔ 登录成功并且存好了：data/bili_cookie.json`);
log(`   小号：「${me.uname}」 UID ${me.mid}　Lv${me.level_info?.current_level}${me.vipStatus === 1 ? '　大会员' : ''}　硬币 ${me.money}`);
log(`   字段：${WANT.filter((n) => got[n]).join(' / ')}`);
log(`   SESSDATA 指纹 ${createHash('sha256').update(got.SESSDATA).digest('hex').slice(0, 8)}（以后核对是不是同一个号）`);
log('   撤销：node tools/bili_cookie_import.mjs --del');
