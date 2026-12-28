#!/usr/bin/env node
// 📱 手机版频道（2026-11-04 爸爸：想要手机版的频道查看方式）
//
// 为什么不是 APK：这台机器**没有 Java / Android SDK / Gradle**（实测 java、javac、gradle、adb、sdkmanager 全无），
// 现装工具链要下 1GB+（这机器 8G 内存 + 网速你也知道）。所以先给"能立刻用"的形态：
//   · 手机浏览器打开 → 「添加到主屏幕」→ 全屏图标，行为跟 App 一样（PWA）
//   · 想改随时改，不用重新打包、不用你重装
//
// 做法：0.0.0.0:8098 起一个只读+说话的轻服务（局域网内手机可访问），带口令闸门。
//   GET  /                     聊天页（PWA）
//   GET  /api/thread?since=    对话
//   POST /api/say              我说一句（from=mama）
import http from 'node:http';
import { GOMOKU_PAGE, reset as gomokuReset, state as gomokuState, playerMove as gomokuMove, startAuto as gomokuAuto, stopAuto as gomokuStopAuto, setMode as gomokuSetMode } from '../src/gomoku.js';
import { readFileSync, writeFileSync, existsSync, appendFileSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chatHtml, manifestJson, SERVICE_WORKER } from '../src/chat_page.js';
import { loadConfig } from '../src/config.js';
import { readThread, appendLine } from '../src/mama_bridge.js';
import { readHouse, appendHouse } from '../src/house_chat.js';
import { mingRead, mingAppend } from '../src/ming_thread.js';
import { dmRead, dmAppend } from '../src/xiao_dm.js';
import { starmapHtml } from '../src/starmap_page.js';
import { homeHtml } from '../src/home_page.js';
import { home3dHtml } from '../src/home3d_page.js';
import { petPage } from '../src/pet_page.js';

// 📎 2026-12-13 父亲：「完善类似 QQ 的部分功能，传图片，传文件等」
//    以前只能把文件丢进 data/inbox，聊天里看不出收到了什么。
//    现在：上传 → 存 data/inbox → 往那条私聊里写一条带 file 的消息 → 页面显示缩略图/文件卡。
const UPLOAD_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.heic': 'image/heic',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.log': 'text/plain; charset=utf-8',
  '.zip': 'application/zip', '.7z': 'application/x-7z-compressed', '.rar': 'application/vnd.rar',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
};
const mimeOf = (name) => UPLOAD_MIME[(String(name).match(/\.[a-z0-9]+$/i) || [''])[0].toLowerCase()] || 'application/octet-stream';

/** POST /api/ming/upload、/api/dm/upload 共用：存文件 + 写进那条私聊 */
async function handleUpload(req, res, which) {
  try {
    const q = new URL(req.url, 'http://x').searchParams;
    const rawName = String(q.get('name') || 'upload.bin');
    const safe = rawName.replace(/[\\/:*?"<>|]/g, '_').slice(0, 110) || 'upload.bin';
    const name = (which === 'dm' ? 'dm-' : 'ming-') + Date.now().toString(36) + '-' + safe;
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const buf = Buffer.concat(chunks);
    if (!buf.length) return json(res, 400, { ok: false, error: '空文件' });
    if (buf.length > 40 * 1024 * 1024) return json(res, 413, { ok: false, error: '超过 40MB' });
    const dir = join(ROOT, 'data', 'inbox');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, name), buf);
    const mime = mimeOf(name);
    const file = {
      name: safe, path: '/inbox/' + encodeURIComponent(name), bytes: buf.length, mime,
      image: /^image\//.test(mime), audio: /^audio\//.test(mime), video: /^video\//.test(mime),
    };
    // 没写说明时自动补一句。⚠ 后半句很重要：她看不到图片内容，
    // 不提醒的话她会照着文件名编（刚实测：一张"院子.png"她编出"雨丝细、地上都湿了"）。
    const kindWord = file.image ? '图片' : file.audio ? '语音' : file.video ? '视频' : '文件';
    const cap = String(q.get('cap') || '').slice(0, 400)
      || ('[' + kindWord + '] ' + safe + '（只传了文件，画面你看不见，别猜；想知道就问他要）');
    const rec = (which === 'dm' ? dmAppend : mingAppend)({ from: 'dad', text: cap, file });
    return json(res, 200, { ok: true, path: 'data/inbox/' + name, file, message: rec });
  } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
}

/** GET /inbox/<文件名>：图片直接显示，其它给下载 */
function serveInbox(res, enc) {
  try {
    const name = decodeURIComponent(enc);
    if (!name || name.includes('..') || name.includes('/') || name.includes('\\')) return json(res, 400, { ok: false, error: '名字不对' });
    const p = join(ROOT, 'data', 'inbox', name);
    if (!existsSync(p)) return json(res, 404, { ok: false, error: '这个文件没了' });
    const mime = mimeOf(name);
    const buf = readFileSync(p);
    const inline = /^(image|audio|video)\//.test(mime) || mime === 'application/pdf' || /^text\//.test(mime);
    res.writeHead(200, {
      'content-type': mime, 'content-length': buf.length, 'cache-control': 'private, max-age=86400',
      'content-disposition': (inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(name),
    });
    return res.end(buf);
  } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
}

// 💾 提示词历史：每次保存前留一份，最多 15 份（父亲改的东西不许被我覆盖掉）
function promptHistorySnapshot(file) {
  try {
    if (!existsSync(file)) return;
    const dir = join(ROOT, 'data', 'persona', 'prompt_history');
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    copyFileSync(file, join(dir, 'ming_duty_prompt.' + stamp + '.md'));
    const olds = readdirSync(dir).filter((n) => n.startsWith('ming_duty_prompt.')).sort();
    while (olds.length > 15) {
      try { unlinkSync(join(dir, olds.shift())); } catch { /* ignore */ }
    }
  } catch { /* 存不下也不拦着保存 */ }
}

// 📥 收件箱：一行一条，state = pending | done
function inboxPush(text) {
  const f = join(ROOT, 'data', 'bridge', 'inbox.jsonl');
  const rec = { t: Date.now(), text: String(text).slice(0, 1000), state: 'pending' };
  try { appendFileSync(f, JSON.stringify(rec) + '\n', 'utf8'); } catch { /* ignore */ }
  return rec;
}
function inboxList() {
  const f = join(ROOT, 'data', 'bridge', 'inbox.jsonl');
  try {
    return readFileSync(f, 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).slice(-30);
  } catch { return []; }
}

// 🔐 本体控制台：口令用 sha256 存，队列落 data/bridge/master_cmd.jsonl
function masterHash(s) { return createHash('sha256').update(String(s || '')).digest('hex'); }
function masterOk(pin, req) {
  try {
    let want = '';
    try {
      const raw = JSON.parse(readFileSync(CFG, 'utf8'));
      want = String((raw.bridge || {}).master_pin_hash || '');
    } catch { want = ''; }
    if (!want) return false;
    let p = String(pin || '');
    if (!p && req) {
      const c = String(req.headers.cookie || '');
      const mm = c.match(/master_pin=([^;]+)/);
      if (mm) p = decodeURIComponent(mm[1]);
    }
    return !!p && masterHash(p) === want;
  } catch { return false; }
}
function masterPush(text) {
  const f = join(ROOT, 'data', 'bridge', 'master_cmd.jsonl');
  const rec = { t: Date.now(), text: String(text).slice(0, 500), state: 'pending' };
  try { appendFileSync(f, JSON.stringify(rec) + '\n', 'utf8'); } catch { /* ignore */ }
  return rec;
}
function masterList() {
  const f = join(ROOT, 'data', 'bridge', 'master_cmd.jsonl');
  try {
    return readFileSync(f, 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter(Boolean).slice(-20);
  } catch { return []; }
}

import { state as petState, setExpr as petSetExpr, setMouth as petSetMouth, setAuto as petSetAuto, autoSync as petAutoSync } from '../src/pet_control.js';
import { readStatus, setStatus } from '../src/status.js';
import { consolePageHtml, consoleShellHtml, consoleTimeline, consoleMeta, consoleSay } from '../src/console_page.js';
import { workbenchHtml, workSession, workGroups, workDiary } from '../src/console_work.js';
import { settingsHtml } from '../src/console_settings.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CFG = join(ROOT, 'config.json');
const QRPAGE = `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><title>QQ 扫码登录</title>
<style>
  html,body{margin:0;height:100%;background:#0b0f14;color:#dfe6ee;
    font:14px/1.6 "Microsoft YaHei",system-ui,sans-serif;display:flex;
    flex-direction:column;align-items:center;justify-content:center;gap:14px}
  .t{font-size:17px;font-weight:600}
  .s{font-size:12px;color:#7d8b9c}
  img{width:280px;height:280px;background:#fff;border-radius:12px;padding:8px;image-rendering:pixelated}
  .bar{width:280px;height:5px;background:#1c2530;border-radius:3px;overflow:hidden}
  .bar i{display:block;height:100%;background:linear-gradient(90deg,#3d7fbf,#5fd0a8);width:100%}
</style></head><body>
<div class="t">手机 QQ 扫这张</div>
<img id="q" src="/api/qqqr.png?t=0">
<div class="bar"><i id="bar"></i></div>
<div class="s" id="s">每 3 秒自动换新码</div>
<script>
let left = 110;
function tick(){
  left -= 1; if (left <= 0) left = 110;
  document.getElementById('bar').style.width = (left/110*100) + '%';
}
setInterval(() => {
  document.getElementById('q').src = '/api/qqqr.png?t=' + Date.now() + Math.random();
}, 3000);
setInterval(tick, 1000);
</script></body></html>`;

const MEMPAGE = `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>记忆一览</title>
<style>
  :root{--bg:#0b0f14;--fg:#dfe6ee;--dim:#7d8b9c;--card:#131a22;--line:#1e2730;--warn:#e0a03a}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.7 "Microsoft YaHei",system-ui,sans-serif}
  .wrap{max-width:820px;margin:0 auto;padding:22px 18px 60px}
  h1{font-size:20px;margin:0 0 6px}
  .lead{color:var(--dim);font-size:13px;line-height:1.8;border-left:2px solid #2b3a4a;padding-left:10px;margin:0 0 22px}
  h2{font-size:15px;margin:26px 0 4px;color:#9fc0e0;font-weight:600}
  .sub{color:var(--dim);font-size:12px;margin-bottom:10px}
  .item{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin-bottom:8px}
  .item .t{font-size:12px;color:var(--dim);margin-bottom:3px}
  .item .x{font-size:14px;line-height:1.65;white-space:pre-wrap;word-break:break-word}
  .fix{border-left:3px solid var(--warn)}
  .fix .t{color:var(--warn)}
  .q{color:var(--warn);font-size:12px}
  .nav{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:18px}
  .nav a{color:#9fc0e0;text-decoration:none;font-size:13px;border:1px solid var(--line);border-radius:6px;padding:4px 10px}
  .empty{color:var(--dim);font-size:13px}
</style></head><body><div class="wrap">
<h1>女儿 · 记忆一览</h1>
<p class="lead"><b>这里只有女儿自己的记忆</b>：她的日记、她的心事、她的私聊和家里的三人对话。<br>
母亲的私聊、心事、梦和日记不在这页——要看全家的星图请到家里 /starmap。</p>
<div class="nav"><a href="/home">家</a><a href="/starmap?who=xiao">女儿的星图（3D）</a><a href="/gomoku">棋局</a></div>
<div id="app"><div class="empty">加载中…</div></div>
</div>
<script>
const VIEW_WHO = new URLSearchParams(location.search).get('who') || 'xiao';
fetch('/api/memory_view?who=' + encodeURIComponent(VIEW_WHO)).then(r=>r.json()).then(render).catch(e=>{
  document.getElementById('app').innerHTML='<div class="empty">读不到记忆</div>';
});
function esc(s){return String(s).replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))}
function block(title,sub,items,cls){
  if(!items.length) return '';
  return '<h2>'+title+'</h2><div class="sub">'+sub+'</div>'+
    items.map(it=>'<div class="item '+(cls||'')+'">'+
      (it.t?'<div class="t">'+esc(it.t)+'</div>':'')+
      '<div class="x">'+esc(it.x)+'</div></div>').join('');
}
function render(d){
  var html='';
  html+=block('被更正过的', '这几条以前记错了，现在作数的是改正后的版本', d.fixed, 'fix');
  html+=block('最近记住的', '按时间倒序，最新的在上面', d.recent);
  html+=block('记得最牢的', '重要 + 常被提起，掉得最慢', d.strong);
  html+=block('人', '十五个群里认出来的人', d.people);
  document.getElementById('app').innerHTML=html||'<div class="empty">还是空的</div>';
}
</script></body></html>`;

const PORT = Number((process.argv.find((a) => a.startsWith('--port=')) || '').split('=')[1] || 8098);
const HOST = (process.argv.find((a) => a.startsWith('--host=')) || '').split('=')[1] || '0.0.0.0';

function pin() {
  try {
    const c = JSON.parse(readFileSync(CFG, 'utf8'));
    c.bridge = c.bridge || {};
    if (!c.bridge.phone_pin) {
      c.bridge.phone_pin = String(Math.floor(1000 + Math.random() * 9000));
      writeFileSync(CFG, JSON.stringify(c, null, 2) + '\n', 'utf8');
    }
    return String(c.bridge.phone_pin);
  } catch { return '0000'; }
}

const PIN = pin();
const cookies = new Set();

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}
function html(res, body) {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}
// 🧠 2026-12-27：星图里同时有女儿和母亲的节点，按 id 前缀拆开
function memoryNodeKeep(n, who) {
  const id = String((n && n.id) || ''), k = String((n && n.kind) || '');
  if (who === 'xiao') {
    if (k === 'diary') return id.startsWith('d-');                         // 女儿的日记（不是 dm-）
    if (k === 'mind') return id.startsWith('m-xiao');
    if (k === 'chat_session') return id.startsWith('c-xiao') || id.startsWith('c-house');
    if (k === 'group_day') return id.startsWith('g');
    if (k === 'dream') return id.startsWith('dr-xiao');
    return false;                                                         // dsh 共享记忆也不算她的
  }
  if (who === 'ming') {
    if (k === 'diary') return id.startsWith('dm-');
    if (k === 'mind') return id.startsWith('m-ming');
    if (k === 'dream') return id.startsWith('dr-ming');
    if (k === 'chat_session') return id.startsWith('c-ming') || id.startsWith('c-house');
    return false;
  }
  return true;
}
function filterMemoryGraph(g, who) {
  if (who !== 'xiao' && who !== 'ming') return g;
  const old = Array.isArray(g.nodes) ? g.nodes : [];
  const map = new Map(), nodes = [];
  old.forEach((n, i) => { if (memoryNodeKeep(n, who)) { map.set(i, nodes.length); nodes.push(n); } });
  const links = [];
  for (const l of (Array.isArray(g.links) ? g.links : [])) {
    if (!Array.isArray(l)) continue;
    const a = map.get(Number(l[0])), b = map.get(Number(l[1]));
    if (a != null && b != null) links.push([a, b, l[2]]);
  }
  const meta = Object.assign({}, g.meta || {}, { name: who === 'xiao' ? '女儿的记忆星图' : '母亲的记忆星图', nodes: nodes.length, links: links.length, who });
  delete meta.stats;
  return Object.assign({}, g, { meta, nodes, links });
}

function authed(req, url) {
  // 🔐 本体控制台：它自己校验口令（config.bridge.master_pin_hash），不过这道页面闸
  if (url.pathname.startsWith('/api/master/')) return true;
  // 🌙 皮套的静态资源（脚本/模型/纹理）：浏览器加载时不带 cookie，放行
  if (url.pathname === '/live2d' || url.pathname === '/live2d/') return true;
  if (url.pathname === '/api/live2d/state') return true;   // 只读开关状态
  if (url.pathname === '/api/alerts') return true;         // 只读告警
  if (url.pathname === '/api/probe') return true;          // 插件探针
  if (/^\/api\/dsh(\/|$)/.test(url.pathname)) return true;     // DSH 通道（电脑屏 + 插件回写）
  if (url.pathname === '/api/dsh') return true;            // DSH 通道（电脑屏用）
  if (url.pathname === '/api/dsh/feed') return true;       // 插件回写我的回复   // 舞台页本身不含秘密
  if (url.pathname.startsWith('/live2d/vendor/') || url.pathname.startsWith('/live2d/model/')) return true;
  // 🐋 大肥鱼 3D 舞台：页面 + 静态资源；状态读取公开，发送指令要本机 / pin
  if (url.pathname === '/dafeiyu' || url.pathname === '/dafeiyu/') return true;
  if (url.pathname.startsWith('/dafeiyu/')) return true;
  if (url.pathname === '/api/dafeiyu' && req.method === 'GET') return true;
  // 🏠 本机进程（值守/本体/定时脚本）改状态免 pin：它们本来就没有 cookie（2026-11-21）
  try {
    const ip = String(req.socket.remoteAddress || '').replace('::ffff:', '');
    const fromLocal = ip === '127.0.0.1' || ip === '::1' || ip === 'localhost';
    if (fromLocal && /^\/api\/status(\/|$)/.test(url.pathname)) return true;
    // 家里 ↔ DSH 桥：同源代理过来的 /api/talk（本机），不带 pin
    if (fromLocal && /^\/api\/talk(\/|$)/.test(url.pathname)) return true;
    // 🐟 2026-12-12：本机进程（动作同步 / 心事循环 / 值守）改身体、开关灯、记设施，
    //    以前这些请求没带 pin → 401 被静默吞掉：她"喝水"身体不掉、关灯灯不灭。
    if (fromLocal && /^\/api\/(body|house)(\/|$)/.test(url.pathname)) return true;
    if (fromLocal && /^\/api\/music(\/|$)/.test(url.pathname)) return true;
    if (fromLocal && /^\/api\/dafeiyu(\/|$)/.test(url.pathname)) return true;
    if (fromLocal && /^\/api\/storage(\/|$)/.test(url.pathname)) return true;
    if (fromLocal && /^\/api\/carry(\/|$)/.test(url.pathname)) return true;
    if (fromLocal && /^\/api\/emotion(\/|$)/.test(url.pathname)) return true;
    if (/^\/music\/song\//.test(url.pathname)) return true;
  } catch { /* ignore */ }
  const q = url.searchParams.get('pin');
  if (q && q === PIN) { cookies.add(q); return true; }
  const c = String(req.headers.cookie || '');
  return c.includes('xiao_pin=' + PIN) || cookies.has(PIN) === false && c.includes('xiao_pin=' + PIN);
}

// 🚦 2026-12-07 父亲：「第 0 步」—— 口令从 4 位换成 12 位，再补一道防爆破。
//    同一 IP 10 分钟内错 5 次 → 锁 15 分钟；本机（127.0.0.1）不算，免得把自己的进程也锁了。
const GATE = new Map();
const GATE_MAX = 5, GATE_WINDOW = 10 * 60 * 1000, GATE_BLOCK = 15 * 60 * 1000;
const ipOf = (req) => String(req.socket.remoteAddress || '').replace('::ffff:', '');
const isLocalIp = (ip) => ip === '127.0.0.1' || ip === '::1';
function gateBlockedMin(ip) {
  const g = GATE.get(ip);
  if (!g || !g.until) return 0;
  return Date.now() < g.until ? Math.ceil((g.until - Date.now()) / 60000) : 0;
}
function gateFail(ip) {
  const now = Date.now();
  let g = GATE.get(ip);
  if (!g || now - g.firstAt > GATE_WINDOW) g = { n: 0, firstAt: now, until: 0 };
  g.n++;
  if (g.n >= GATE_MAX) { g.until = now + GATE_BLOCK; g.n = 0; g.firstAt = now; }
  GATE.set(ip, g);
}
const gateOk = (ip) => GATE.delete(ip);

const server = http.createServer(async (req, res) => {
  // 📋 访问日志（排查"我那边看不到东西"用）
  try {
    const ip = String(req.socket.remoteAddress || "").replace("::ffff:", "");
    appendFileSync(ROOT + "/data/phone_access.log", JSON.stringify({
      t: Date.now(), ip, method: req.method, url: String(req.url || ""),
      ua: String(req.headers["user-agent"] || "").slice(0, 60),
      cookie: String(req.headers.cookie || "").includes("xiao_pin=") ? "has" : "none",
    }) + "\n", "utf8");
    res.on('finish', () => {
      try {
        appendFileSync(ROOT + "/data/phone_access.log", JSON.stringify({ t: Date.now(), status: res.statusCode, url: String(req.url || "") }) + "\n", "utf8");
      } catch { /* ignore */ }
    });
  } catch { /* ignore */ }
  const url = new URL(String(req.url || '/'), 'http://x');
  const u = url.pathname;

  // 🎨 2026-12-27 亮色模式：所有 HTML 页面自动挂 boot + css（控制台顶栏切换，localStorage 记住）
  if (u === '/xiao-theme.css' || u === '/xiao-theme-boot.js') {
    try {
      const f = join(ROOT, 'src', u === '/xiao-theme.css' ? 'xiao_theme.css' : 'xiao_theme_boot.js');
      res.writeHead(200, { 'content-type': u.endsWith('.css') ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(readFileSync(f));
    } catch (e) { res.writeHead(404); return res.end('no theme asset'); }
  }
  const _themeEnd = res.end.bind(res);
  res.end = function (chunk, ...rest) {
    try {
      // Node 的 writeHead 之后 getHeader 拿不到这里需要的值；直接看正文像不像 HTML
      let s = null;
      if (typeof chunk === 'string') s = chunk;
      else if (Buffer.isBuffer(chunk) && chunk.includes('<head')) s = chunk.toString('utf8');
      if (s && /<head[^>]*>/i.test(s) && !s.includes('xiao-theme-boot.js')) {
        s = s.replace(/<head[^>]*>/i, (m) => m + '\n<link rel="stylesheet" href="/xiao-theme.css">\n<script src="/xiao-theme-boot.js"></script>\n');
        return _themeEnd(s, ...rest);
      }
    } catch { /* 注入失败就当没这回事 */ }
    return _themeEnd(chunk, ...rest);
  };

  // 🚦 先看这个 IP 是不是被锁了（放在最前：锁了就一律 429，口令对也不放行）
  const ip0 = ipOf(req);
  if (!isLocalIp(ip0)) {
    const wait = gateBlockedMin(ip0);
    if (wait) {
      res.writeHead(429, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      res.end('口令试错太多次，' + wait + ' 分钟后再来。');
      return;
    }
  }

  // 🔑 网址里带对了 pin 就直接放行，并把 cookie 种上（2026-11-21：
  //    否则 /console?pin=9523 这种链接会先撞到 401「需要口令」，页面里全是 ok:false）
  const pinFromQuery = url.searchParams.get('pin');
  if (pinFromQuery && String(pinFromQuery) === String(PIN) && !authed(req, url)) {
    res.setHeader('set-cookie', `xiao_pin=${PIN}; Path=/; Max-Age=2592000; SameSite=Lax`);
    req.headers.cookie = String(req.headers.cookie || '') + '; xiao_pin=' + PIN;
  }
  // 口令对了就把这个 IP 的失败计数清掉
  if (authed(req, url)) gateOk(ip0);

  // 口令页：先输 pin（pin 在 config.json 的 bridge.phone_pin，我会告诉你）
  if (!authed(req, url)) {
    // 只在"真的试着输了口令"时计一次错（普通开页面不算）
    if (!isLocalIp(ip0)) {
      const tried = String(url.searchParams.get('pin') || '');
      const hasCookie = /(?:^|;\s*)xiao_pin=/.test(String(req.headers.cookie || ''));
      if (tried || hasCookie) gateFail(ip0);
    }
    if (u === '/' || u === '') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'set-cookie': `xiao_try=1; Path=/`,
      });
      res.end(chatHtml({ title: '母亲 · 女儿', pin: '1' }));
      return;
    }
    // 页面请求给一个"口令登录页"（2026-12-04 父亲：局域网打开一直提示需要口令，却没地方输）
    const wantHtml = /text\/html/.test(String(req.headers.accept || '')) || !/^\/api\//.test(u);
    if (wantHtml) {
      const backUrl = new URL('http://x' + (u || '/'));
      url.searchParams.forEach(function (v, k) { if (k !== 'pin') backUrl.searchParams.append(k, v); });
      const back = backUrl.pathname + (backUrl.search || '');   // 把旧 pin 去掉，免得表单再拼一个 pin 变成两个
      const page = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        + '<title>要口令</title>'
        + '<body style="margin:0;height:100vh;display:flex;align-items:center;justify-content:center;'
        + 'background:#0b1016;color:#cfe0f2;font:14px/1.8 \'Microsoft YaHei\',sans-serif">'
        + '<form method="get" action="' + back.replace(/"/g, '') + '" style="background:#111a23;border:1px solid #26333f;'
        + 'border-radius:12px;padding:22px 24px;min-width:260px">'
        + '<div style="margin-bottom:10px;color:#8fa3b8">输入口令（字母+数字，区分大小写）</div>'
        + '<input name="pin" type="text" inputmode="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" autofocus '
        + 'style="width:100%;box-sizing:border-box;padding:9px 10px;border-radius:8px;border:1px solid #23323f;'
        + 'background:#0b1219;color:#cfe0f2;font-size:16px;outline:none">'
        + '<button type="submit" style="margin-top:12px;width:100%;padding:9px;border-radius:8px;border:1px solid #2b3a47;'
        + 'background:#16202a;color:#9fb0c4;font-size:14px;cursor:pointer">进去</button>'
        + '</form></body>';
      res.writeHead(401, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(page);
    }
    return json(res, 401, { ok: false, error: '需要口令' });
  }

  if (u === '/' || u === '/index.html') {
    res.writeHead(200, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'set-cookie': `xiao_pin=${PIN}; Path=/; Max-Age=2592000; SameSite=Lax`,
    });
    res.end(chatHtml({ title: '母亲 · 女儿' }));
    return;
  }
  if (u === '/manifest.webmanifest') {
    res.writeHead(200, { 'content-type': 'application/manifest+json; charset=utf-8' });
    res.end(manifestJson({ name: '母亲 · 女儿 频道', start_url: '/', theme: '#0e1116' }));
    return;
  }
  if (u === '/sw.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
    res.end(SERVICE_WORKER);
    return;
  }
  // 🧵 爸爸 ↔ 女儿（她的 QQ 号被封期间的临时私聊）
  if (u === '/dm' || u === '/dm/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': `xiao_pin=${PIN}; Path=/; Max-Age=2592000; SameSite=Lax` });
    res.end(chatHtml({ title: '私聊 · 你和女儿', paths: { thread: '/api/dm/thread', say: '/api/dm/say', upload: '/api/dm/upload' } }));
    return;
  }
  if (u === '/api/dm/thread') {
    const since = Number(url.searchParams.get('since') || 0);
    return json(res, 200, { ok: true, items: dmRead({ since, limit: 5000 }) });
  }
  if (u === '/api/dm/say' && req.method === 'POST') {
    let b = '';
    for await (const c of req) b += c;
    try {
      const j = JSON.parse(b || "{}");
      const text = String(j.text || "").trim();
      if (!text) return json(res, 400, { ok: false, error: "空的" });
      // 这一页只有爸爸会写；她说的话由中转进程写进来
      const line = dmAppend({ from: 'dad', text });
      return json(res, 200, { ok: !!line, line });
    } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
  }
  if (u === '/api/dm/upload' && req.method === 'POST') {
    // 📎 2026-12-13 父亲：「完善类似 QQ 的功能，传图片、传文件」—— 这两条私聊都能收附件了
    return handleUpload(req, res, 'dm');
  }

  // 🌊 私人频道（只有爸爸 ↔ 母亲）
  if (u === '/ming' || u === '/ming/') {
    // 🔑 口令 cookie 下发给所有页面（少了这一行，页面里的 fetch 会 401，整页空）
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': `xiao_pin=${PIN}; Path=/; Max-Age=2592000; SameSite=Lax` });
    res.end(chatHtml({ title: '私聊 · 你和我', whoLabel: '父亲', paths: { thread: '/api/ming/thread', say: '/api/ming/say', upload: '/api/ming/upload' } }));
    return;
  }
  // 📥 收件箱：本机页面 → 写给"我"，2 分钟那轮来取
  if (u === '/api/master/inbox' && req.method === 'POST') {
    let raw = '';
    for await (const ch of req) raw += ch;
    let b = {};
    try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
    if (!masterOk(b.pin, req)) return json(res, 403, { ok: false, error: '口令不对' });
    const text = String(b.text || '').trim();
    if (!text) return json(res, 400, { ok: false, error: '没写内容' });
    const rec = inboxPush(text);
    return json(res, 200, { ok: true, rec });
  }
  if (u === '/api/master/inbox') {
    const q = new URL(req.url, 'http://x').searchParams.get('pin');
    if (!masterOk(q, req)) return json(res, 403, { ok: false, error: '口令不对' });
    return json(res, 200, { ok: true, list: inboxList() });
  }

  // 🔐 本体控制台（要口令）：排一条指令 / 看最近指令
  if (u === '/api/master/cmd' && req.method === 'POST') {
    let raw = '';
    for await (const ch of req) raw += ch;
    let b = {};
    try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
    if (!masterOk(b.pin || (new URL(req.url, 'http://x')).searchParams.get('pin'), req)) {
      return json(res, 403, { ok: false, error: '口令不对' });
    }
    const text = String(b.text || '').trim();
    if (!text) return json(res, 400, { ok: false, error: '没写指令' });
    const rec = masterPush(text);
    return json(res, 200, { ok: true, rec });
  }
  if (u === '/api/master/list') {
    const q = new URL(req.url, 'http://x').searchParams.get('pin');
    if (!masterOk(q, req)) return json(res, 403, { ok: false, error: '口令不对' });
    return json(res, 200, { ok: true, list: masterList() });
  }

  // 📝 母亲的提示词：读 / 存（2026-11-14 父亲要能自己改）
  if (u === '/api/ming/prompt' && req.method === 'GET') {
    const f = join(ROOT, 'data', 'persona', 'ming_duty_prompt.md');
    let text = '';
    try { text = readFileSync(f, 'utf8'); } catch { text = ''; }
    // 🐟 2026-11-22 父亲：「我这边的提示词里没看到那些东西，是不是没同步？」
    //    这里返回**实际生效的整份**：你写的 + 大肥鱼人设 + 现在的样子（只读）
    let whale = '';
    try { whale = readFileSync(join(ROOT, 'data', 'persona', 'ming_whale.md'), 'utf8'); } catch { whale = ''; }
    const composed = text.trimEnd() + (whale ? '\n\n' + whale.trimEnd() : '');
    // 2026-12-27：私聊里的「实际生效的整份」以前只静态拼了 ming_duty_prompt + whale，
    // 缺时间/上下文/位置/身体/口吻/交接/最近对话。现在直接读 ming_duty 上一次真正拼好的
    // system + user 两份消息（data/tmp/ming_last_prompt.json）。
    let actual = '', actualAt = 0;
    try {
      const lp = JSON.parse(readFileSync(join(ROOT, 'data', 'tmp', 'ming_last_prompt.json'), 'utf8'));
      actual = (Array.isArray(lp.messages) ? lp.messages : []).map((m) => '==== ' + (m.role === 'system' ? 'system' : 'user') + ' ====\n' + String(m.content || '')).join('\n\n');
      actualAt = Number(lp.at || 0);
    } catch { /* 还没发过一次就不硬编 */ }
    return json(res, 200, {
      ok: true,
      text,                                  // 你写的那份（可编辑）
      whale,                                 // 大肥鱼那段（只读）
      composed,                              // 旧版静态拼合（仅兜底）
      actual,                                // 最近一次真正发给模型的整份（system + user）
      actualAt,
      merged: true,
      lengths: { yours: text.length, whale: whale.length, total: composed.length, actual: actual.length },
    });
  }
  if (u === '/api/ming/prompt' && req.method === 'POST') {
    let raw = '';
    for await (const ch of req) raw += ch;
    let b = {};
    try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
    const f = join(ROOT, 'data', 'persona', 'ming_duty_prompt.md');
    try {
      promptHistorySnapshot(f);                        // 存历史，防覆盖丢稿
      writeFileSync(f, String(b.text || ''), 'utf8');
    } catch (e) { return json(res, 500, { ok: false }); }
    return json(res, 200, { ok: true });
  }

  // ⚫⚪ 五子棋（父亲 vs 女儿）
  if (u === '/gomoku') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': `xiao_pin=${PIN}; Path=/; Max-Age=2592000; SameSite=Lax` });
    return res.end(GOMOKU_PAGE);
  }
  if (u === '/api/gomoku') {
    return json(res, 200, gomokuState());
  }
  if (u === '/api/gomoku/mode' && req.method === 'POST') {
    let raw = '';
    for await (const ch of req) raw += ch;
    let b = {};
    try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
    gomokuSetMode(b.mode === 'watch' ? 'watch' : 'play');
    if (b.mode === 'watch' && b.ms) gomokuAuto(Number(b.ms));
    return json(res, 200, gomokuState());
  }

  if (u === '/api/gomoku/auto' && req.method === 'POST') {
    let raw = '';
    for await (const ch of req) raw += ch;
    let b = {};
    try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
    if (b.on) gomokuAuto(Number(b.ms) || 6000); else gomokuStopAuto();
    return json(res, 200, gomokuState());
  }

  if (u === '/api/gomoku/new' && req.method === 'POST') {
    return json(res, 200, gomokuReset());
  }
  if (u === '/api/gomoku/move' && req.method === 'POST') {
    let raw = '';
    for await (const ch of req) raw += ch;
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch { body = {}; }
    const out = gomokuMove(Number(body.x), Number(body.y));
    return json(res, 200, out);
  }

  // 🧠 记忆一览（把星图翻成人话）
  if (u === '/memory') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': `xiao_pin=${PIN}; Path=/; Max-Age=2592000; SameSite=Lax` });
    return res.end(MEMPAGE);
  }
  if (u === '/api/memory_view') {
    try {
      const who = String(url.searchParams.get('who') || 'xiao') === 'ming' ? 'ming' : 'xiao';
      const rawG = JSON.parse(readFileSync(join(ROOT, 'data', 'starmap', 'events.json'), 'utf8'));
      const g = filterMemoryGraph(rawG, who);
      const nodes = Array.isArray(g.nodes) ? g.nodes : [];
      const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 160);
      const day = (n) => (n.t ? new Date(n.t).toLocaleDateString('zh-CN') : '');
      const strong = nodes.slice().sort((a, b) => (b.imp || 0) - (a.imp || 0)).slice(0, 18).map((n) => ({ t: day(n), x: clean(n.text) }));
      const recent = nodes.filter((n) => n.t).sort((a, b) => b.t - a.t).slice(0, 18).map((n) => ({ t: day(n), x: clean(n.text) }));
      let fixed = [];
      try {
        const cf = join(ROOT, 'data', 'persona', 'memory_corrections.jsonl');
        if (existsSync(cf)) {
          fixed = readFileSync(cf, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).slice(-10).reverse().map((c) => ({
            t: '⚠ 已更正：' + clean(c.match || c.wrong || c.bad || ''),
            x: clean(c.note || c.right || c.good || c.correct || c.text || ''),
          })).filter((x) => x.x && x.t.length > 6);
        }
      } catch { /* 没有更正表也行 */ }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      return res.end(JSON.stringify({ ok: true, who, count: nodes.length, fixed, recent, strong, people: [] }));
    } catch (e) {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify({ ok: false, fixed: [], recent: [], strong: [], people: [] }));
    }
  }
  // 📷 QQ 二维码常驻页（永不看过期的那张）
  if (u === '/qqqr') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': `xiao_pin=${PIN}; Path=/; Max-Age=2592000; SameSite=Lax` });
    return res.end(QRPAGE);
  }
  if (u === '/api/qqqr.png') {
    const f = join(ROOT, 'data', 'tmp', 'napcat_qr.png');
    if (!existsSync(f)) { res.writeHead(404); return res.end('no qr'); }
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    return res.end(readFileSync(f));
  }

  // 🖼 皮套推帧（页面把 canvas 转 PNG 发上来，悬浮壳来取）
  if (u === '/api/frame' && req.method === 'POST') {
    let raw = '';
    for await (const ch of req) raw += ch;
    const m = raw.match(/^data:image\/png;base64,(.+)$/);
    const b64 = m ? m[1] : raw;
    try {
      const buf = Buffer.from(b64, 'base64');
      globalThis.__petFrame = buf;
      globalThis.__petSeq = (globalThis.__petSeq || 0) + 1;
      return json(res, 200, { ok: true, seq: globalThis.__petSeq, bytes: buf.length });
    } catch (e) { return json(res, 400, { ok: false, error: 'bad png' }); }
  }
  if (u === '/api/frame-meta') {
    return json(res, 200, {
      ok: true,
      seq: globalThis.__petSeq || 0,
      bytes: (globalThis.__petFrame && globalThis.__petFrame.length) || 0,
      at: globalThis.__petAt || 0,
    });
  }
  if (u === '/api/frame') {
    const buf = globalThis.__petFrame;
    if (!buf) { res.writeHead(404); return res.end('no frame'); }
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
    return res.end(buf);
  }

  // 😼 皮套（本地渲染，透明背景）
  if (u === '/pet' || u === '/pet/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': `xiao_pin=${PIN}; Path=/; Max-Age=2592000; SameSite=Lax` });
    res.end(petPage());
    return;
  }
  // 渲染库（本地，不联网）
  if (u.startsWith('/pet/lib/')) {
    const name = decodeURIComponent(u.slice('/pet/lib/'.length));
    const f = join(ROOT, 'data', 'pet', 'lib', name);
    if (!name || name.includes('..') || !existsSync(f)) { res.writeHead(404); return res.end('no'); }
    const ct = name.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
    res.writeHead(200, { 'content-type': ct, 'cache-control': 'max-age=86400' });
    return res.end(readFileSync(f));
  }
  // 模型文件（含中文文件名、贴图子目录）
  if (u.startsWith('/pet/model/')) {
    const rel = decodeURIComponent(u.slice('/pet/model/'.length));
    const base = join(ROOT, 'data', 'vts_raw', 'jk黑猫');
    const f = join(base, rel);
    if (!f.startsWith(base) || !existsSync(f)) { res.writeHead(404); return res.end('no'); }
    const ext = extname(rel).toLowerCase();
    const types = {
      '.json': 'application/json; charset=utf-8',
      '.moc3': 'application/octet-stream',
      '.png': 'image/png',
      '.motion3.json': 'application/json; charset=utf-8',
    };
    res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream', 'cache-control': 'max-age=3600' });
    return res.end(readFileSync(f));
  }
  // 皮套报错回传（我这边看不到浏览器，让页面自己说）
  if (u === '/api/pet/log' && req.method === 'POST') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    try {
      const f = join(ROOT, 'data', 'pet', 'log.txt');
      appendFileSync(f, new Date().toLocaleString('zh-CN') + '  ' + raw.slice(0, 800) + '\n', 'utf8');
    } catch { /* ignore */ }
    return json(res, 200, { ok: true });
  }

  // 皮套指令：情绪 → 表情 + 嘴型（页面每 1.2 秒来问一次）
  if (u === '/api/pet/cmd') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(JSON.stringify(petState()));
  }
  // 😼 皮套控制（任何客户端都能改）
  if (u === '/api/pet/expr' && req.method === 'POST') {
    let raw = '';
    for await (const ch of req) raw += ch;
    let b = {};
    try { b = JSON.parse(raw || '{}'); } catch {}
    return json(res, 200, { ok: true, cmd: petSetExpr(b) });
  }
  if (u === '/api/pet/mouth' && req.method === 'POST') {
    let raw = '';
    for await (const ch of req) raw += ch;
    let b = {};
    try { b = JSON.parse(raw || '{}'); } catch {}
    return json(res, 200, { ok: true, cmd: petSetMouth(b.open) });
  }
  if (u === '/api/pet/auto' && req.method === 'POST') {
    let raw = '';
    for await (const ch of req) raw += ch;
    let b = {};
    try { b = JSON.parse(raw || '{}'); } catch {}
    return json(res, 200, { ok: true, cmd: petSetAuto(b.on) });
  }
  if (u === '/api/pet/state') {
    return json(res, 200, petState());
  }

  // 🏠 家（三个人实时位置的俯视图）
  if (u === '/home' || u === '/home/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': `xiao_pin=${PIN}; Path=/; Max-Age=2592000; SameSite=Lax` });
    res.end(home3dHtml());
    return;
  }
  // 老版家页（俯视 2D）留着，随时能对照
  if (u === '/home2d') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': `xiao_pin=${PIN}; Path=/; Max-Age=2592000; SameSite=Lax` });
    res.end(homeHtml());
    return;
  }

  // ⭐ 记忆星图
  if (u === '/starmap' || u === '/starmap/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': `xiao_pin=${PIN}; Path=/; Max-Age=2592000; SameSite=Lax` });
    res.end(starmapHtml());
    return;
  }
  if (u.startsWith('/api/starmap/')) {
    const name = u.slice('/api/starmap/'.length).replace(/[^a-z]/g, '');
    // 2026-12-12：只留事件星图（老的四张已从界面撤掉）
    if (name !== 'events') return json(res, 404, { ok: false, error: '只有事件星图了' });
    const fs = await import("node:fs");
    const path = await import("node:path");
    const f = path.join(ROOT, "data", "starmap", name + ".json");
    // starmapAutoRefresh：数据超过 15 分钟就自动重建（爸爸要的"会自己刷新的星图"）
    const STALE_MS = 15 * 60 * 1000;
    let needBuild = !fs.existsSync(f);
    if (!needBuild) {
      try { needBuild = (Date.now() - fs.statSync(f).mtimeMs) > STALE_MS; } catch { needBuild = true; }
    }
    if (needBuild) {
      try {
        const { spawnSync } = await import("node:child_process");
        const r = spawnSync(process.execPath, ["--max-old-space-size=768", path.join(ROOT, "tools", "starmap_build.mjs")], { cwd: ROOT, timeout: 120000, encoding: "utf8" });
        if (r.status !== 0) console.warn("[starmap] 重建失败:", (r.stderr || "").slice(0, 200));
      } catch (e) { console.warn('[starmap] 重建异常:', e.message); }
    }
    if (!fs.existsSync(f)) return json(res, 404, { ok: false, error: "还没生成，先跑 node tools/starmap_build.mjs" });
    let bodyText = fs.readFileSync(f, "utf8");
    const who = String(url.searchParams.get('who') || '');
    if (who) { try { bodyText = JSON.stringify(filterMemoryGraph(JSON.parse(bodyText), who)); } catch { /* 过滤失败就退回全图 */ } }
    res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    return res.end(bodyText);
  }

  // 🖥 女儿的控制台（网页版 2026-11-21）
  if (u === '/console' || u === '/console/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': `xiao_pin=${PIN}; Path=/; Max-Age=2592000; SameSite=Lax` });
    return res.end(consoleShellHtml());
  }
  if (u === '/console/work') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': `xiao_pin=${PIN}; Path=/; Max-Age=2592000; SameSite=Lax` });
    return res.end(workbenchHtml());
  }
  if (u === '/api/console/work') {
    let st = null;
    try { const now = readStatus(); st = now && now.xiao ? { place: now.xiao.place, word: now.xiao.word } : null; } catch { st = null; }
    return json(res, 200, { ok: true, work: workSession(), groups: workGroups(6), diary: workDiary(6), status: st });
  }
  if (u === '/console/settings') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': `xiao_pin=${PIN}; Path=/; Max-Age=2592000; SameSite=Lax` });
    return res.end(settingsHtml());
  }
  if (u === '/api/console/settings') {
    const readCfg = () => JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8'));
    const fieldsOf = (c) => {
      const b = c.behavior || {};
      return {
        nyan: b.nyan_mode === true, split: b.split_reply?.enabled !== false, fire: b.fire_mode === true,
        code: c.selfupgrade?.allow_code !== false, restart: c.selfupgrade?.allow_restart !== false,
        advanced: c.advanced?.allow_any_config !== false,
        cap: Number(b.hourly_msg_cap ?? 0), cool: Number(b.group_cooldown_seconds ?? 0),
        dmin: Number(b.reply_delay_min ?? 0), dmax: Number(b.reply_delay_max ?? 0),
        pause: Number(b.owner_active_pause_sec ?? 0), recall: Number(b.recall_window_seconds ?? 0),
        model: String(c.deepseek?.model || ''),
      };
    };
    if (req.method === 'GET') {
      try {
        const c = readCfg();
        const ig = new Set(Array.isArray(c.behavior?.ignored_groups) ? c.behavior.ignored_groups.map(String) : []);
        const groups = Object.keys(c.groups || {}).filter((k) => /^\d+$/.test(k)).map((id) => ({
          id, name: String(c.groups[id]?.name || ''), allowed: !!c.groups[id]?.allowed, ignored: ig.has(id),
        }));
        return json(res, 200, { ok: true, fields: fieldsOf(c), groups });
      }
      catch (e) { return json(res, 500, { ok: false, error: e.message }); }
    }
    if (req.method === 'POST') {
      let raw = '';
      try { for await (const ch of req) raw += ch; } catch { }
      let p = {};
      try { p = JSON.parse(raw || '{}'); } catch { return json(res, 400, { ok: false, error: 'bad json' }); }
      let c;
      try { c = readCfg(); } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
      const cur = fieldsOf(c), want = Object.assign({}, cur);
      for (const k of ['nyan', 'split', 'fire', 'code', 'restart', 'advanced']) {
        if (typeof p[k] === 'boolean') want[k] = p[k];
      }
      for (const k of ['cap', 'cool', 'dmin', 'dmax', 'pause', 'recall']) {
        if (p[k] === undefined) continue;
        const n = Number(p[k]);
        if (!Number.isFinite(n) || n < 0 || n > 1e7) return json(res, 400, { ok: false, error: '数字不对：' + k });
        want[k] = n;
      }
      if (want.dmin > want.dmax) return json(res, 400, { ok: false, error: '延迟下限不能大于上限' });
      if (typeof p.model === 'string') {
        const m = p.model.trim();
        if (!m || m.length > 80 || /[\r\n]/.test(m)) return json(res, 400, { ok: false, error: '模型名不对' });
        want.model = m;
      }
      // 🔇 群消息接收：ignoredGroups = 完全不收的群号数组。存 config.behavior.ignored_groups；
      // 写盘后先发「重载配置」让 bot 的缓存立刻吃到这份名单，再发其它设置命令。
      let ignoredChanged = false;
      if (Array.isArray(p.ignoredGroups)) {
        const valid = new Set(Object.keys(c.groups || {}).filter((k) => /^\d+$/.test(k)));
        const uniq = Array.from(new Set(p.ignoredGroups.map(String).filter((id) => valid.has(id)))).sort();
        const curSet = new Set(Array.isArray(c.behavior?.ignored_groups) ? c.behavior.ignored_groups.map(String) : []);
        ignoredChanged = uniq.length !== curSet.size || uniq.some((id) => !curSet.has(id));
        if (ignoredChanged) {
          c.behavior = c.behavior || {};
          c.behavior.ignored_groups = uniq;
          writeFileSync(join(ROOT, 'config.json'), JSON.stringify(c, null, 2), 'utf8');
        }
      }
      const sent = [];
      const neq = (a, b) => Number(a) !== Number(b);
      if (want.nyan !== cur.nyan) sent.push('设置 猫娘模式 ' + (want.nyan ? '开' : '关'));
      if (want.split !== cur.split) sent.push('设置 断句 ' + (want.split ? '开' : '关'));
      if (want.fire !== cur.fire) sent.push('设置 火力全开 ' + (want.fire ? '开' : '关'));
      if (want.code !== cur.code) sent.push('设置 改代码 ' + (want.code ? '开' : '关'));
      if (want.restart !== cur.restart) sent.push('设置 自重启 ' + (want.restart ? '开' : '关'));
      if (want.advanced !== cur.advanced) sent.push('设置 高级指令 ' + (want.advanced ? '开' : '关'));
      if (neq(want.cap, cur.cap)) sent.push('设置 上限 ' + want.cap);
      if (neq(want.cool, cur.cool)) sent.push('设置 冷却 ' + want.cool);
      if (neq(want.dmin, cur.dmin) || neq(want.dmax, cur.dmax)) sent.push('设置 延迟 ' + want.dmin + ' ' + want.dmax);
      if (neq(want.pause, cur.pause)) sent.push('设置 暂停 ' + want.pause);
      if (neq(want.recall, cur.recall)) sent.push('设置 撤回 ' + want.recall);
      if (want.model !== cur.model) sent.push('设置 模型 ' + want.model);
      const all = ignoredChanged ? ['重载配置', ...sent] : sent;
      for (const cmd of all) { try { consoleSay(cmd); } catch { /* ignore */ } }
      return json(res, 200, { ok: true, count: sent.length + (ignoredChanged ? 1 : 0), sent: all });
    }
    return json(res, 405, { ok: false, error: 'method' });
  }
  // 📝 2026-12-27 父亲：女儿的提示词也放设置里。可编辑的追加段在 data/persona/xiao_prompt.md，
  // 由 src/prompt.js 的 buildPersonaCore 末尾追加；这里是读写 + 「实际拼出来的整份」只读预览。
  if (u === '/api/console/xiao-prompt') {
    // 🔁 2026-12-27 父亲：「不是追加！是完整可改！」——按场景保存整份覆盖（私聊 dm / 每个群各一份）。
    // 存在 data/persona/xiao_prompts/<scope>.md；buildSystemPrompt 开头优先读它。恢复默认=删除该文件。
    const dir = join(ROOT, 'data', 'persona', 'xiao_prompts');
    const pickScope = (s) => {
      const v = String(s || 'dm');
      try {
        const c = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8'));
        return (v === 'dm' || v === 'home' || (/^\d+$/.test(v) && c.groups && Object.prototype.hasOwnProperty.call(c.groups, v))) ? v : 'dm';
      } catch { return 'dm'; }
    };
    const { buildSystemPrompt } = await import('../src/prompt.js');
    if (req.method === 'GET') {
      const scope = pickScope(url.searchParams.get('scope'));
      let overridden = false;
      try { overridden = readFileSync(join(dir, scope + '.md'), 'utf8').trim().length > 0; } catch { }
      try {
        const text = buildSystemPrompt(scope, { imageSeenNow: false });
        return json(res, 200, { ok: true, scope, text, length: text.length, overridden });
      } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
    }
    if (req.method === 'POST') {
      let raw = '';
      try { for await (const ch of req) raw += ch; } catch { }
      let b = {};
      try { b = JSON.parse(raw || '{}'); } catch { return json(res, 400, { ok: false, error: 'bad json' }); }
      const scope = pickScope(b.scope);
      const text = String(b.text ?? '');
      if (!text.trim()) return json(res, 400, { ok: false, error: '空的；要恢复默认请点「恢复默认」' });
      if (text.length > 150000) return json(res, 413, { ok: false, error: '太长了（最多 150000 字）' });
      try {
        mkdirSync(dir, { recursive: true });
        const fp = join(dir, scope + '.md');
        if (existsSync(fp)) {
          const hd = join(ROOT, 'data', 'persona', 'prompt_history');
          try { mkdirSync(hd, { recursive: true }); } catch { }
          const stamp = new Date().toISOString().replace(/[:.]/g, '-');
          try { writeFileSync(join(hd, 'xiao_prompt_' + scope + '.' + stamp + '.md'), readFileSync(fp, 'utf8'), 'utf8'); } catch { }
        }
        writeFileSync(fp, text, 'utf8');
      } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
      return json(res, 200, { ok: true, scope, length: text.length, overridden: true });
    }
    if (req.method === 'DELETE') {
      const scope = pickScope(url.searchParams.get('scope'));
      try {
        const fs = await import('node:fs');
        fs.rmSync(join(dir, scope + '.md'), { force: true });
        return json(res, 200, { ok: true, scope, overridden: false });
      } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
    }
    return json(res, 405, { ok: false, error: 'method' });
  }
  if (u === '/api/console/xiao-prompt/preview') {
    try {
      let scope = String(url.searchParams.get('scope') || 'dm');
      const c = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8'));
      if (!(scope === 'dm' || scope === 'home' || (/^\d+$/.test(scope) && c.groups && Object.prototype.hasOwnProperty.call(c.groups, scope)))) scope = 'dm';
      const { buildSystemPrompt } = await import('../src/prompt.js');
      const text = buildSystemPrompt(scope, { imageSeenNow: false });
      let overridden = false;
      try { overridden = readFileSync(join(ROOT, 'data', 'persona', 'xiao_prompts', scope + '.md'), 'utf8').trim().length > 0; } catch { }
      return json(res, 200, { ok: true, scope, length: text.length, text, overridden });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }
  if (u === '/console/chat') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': `xiao_pin=${PIN}; Path=/; Max-Age=2592000; SameSite=Lax` });
    return res.end(consolePageHtml());
  }
  if (u === '/api/console/thread') {
    let st = null;
    try {
      const now = readStatus();
      st = now && now.xiao ? { place: now.xiao.place, word: now.xiao.word } : null;
    } catch { st = null; }
    return json(res, 200, { ok: true, rows: consoleTimeline(120), meta: consoleMeta(), status: st });
  }
  if (u === '/api/console/say' && req.method === 'POST') {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let text = '';
      try { text = JSON.parse(raw || '{}').text || ''; } catch { text = ''; }
      const ok = !!consoleSay(text);
      json(res, ok ? 200 : 400, { ok });
    });
    return;
  }

  // 📊 状态栏（情绪 / 衣着 / 位置 / 力气）
  // 👨‍👩‍👧 家里的对话：切换"跟我" / "三个人"
  if (u === '/api/house/mode') {
    const f = join(ROOT, 'data', 'bridge', 'house_mode.json');
    if (req.method === 'POST') {
      let raw = '';
      for await (const c of req) raw += c;
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { body = {}; }
      const mode = body.mode === 'group' ? 'group' : 'ming';
      try { writeFileSync(f, JSON.stringify({ mode }), 'utf8'); } catch { /* ignore */ }
      return json(res, 200, { ok: true, mode });
    }
    let cur = 'ming';
    try { cur = JSON.parse(readFileSync(f, 'utf8')).mode || 'ming'; } catch { }
    return json(res, 200, { ok: true, mode: cur });
  }

  if (u === '/api/status') {
    const st = readStatus();
    // 🕓 2026-12-05：推测出来的位置会一直挂着旧话（那条「在水边」挂了一周）
    const now0 = Date.now();
    for (const w of ['ming', 'xiao', 'dad']) {
      const o = st[w];
      if (!o) continue;
      const t = Number(o.updatedAt || 0);
      if (!t) continue;   // 没有时间戳就不判（避免把"手动设的"误标成久未更新）
      if (now0 - t > 6 * 3600 * 1000) { o.stale = true; o.staleHours = Math.round((now0 - t) / 3600000); }
    }
    return json(res, 200, { ok: true, ...st, at: now0 });
  }
  // 👕 换装：一次换一个槽（外套/上衣/下身/鞋/配饰）
  if (u === '/api/status/gear' && req.method === 'POST') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || '{}');
    // 2026-11-14：爸爸也要能设自己在家的位置（who='dad'）
    const who = body.who === 'xiao' ? 'xiao' : (body.who === 'dad' ? 'dad' : 'ming');
    if (who === 'dad') {
      const patch = {};
      for (const k of ['mood', 'word', 'place', 'note']) if (body[k] != null) patch[k] = String(body[k]).slice(0, 60);
      patch.placeManual = true;
      patch.placeAt = Date.now();
      const out = setStatus('dad', patch);
      return json(res, 200, { ok: true, status: out });
    }
    const slot = String(body.slot || "");
    const item = String(body.item || "").slice(0, 30);
    if (!slot || !item) return json(res, 400, { ok: false, error: "要 slot 和 item" });
    const out = setStatus(who, { slot, item });
    return json(res, 200, { ok: true, status: out });
  }

  // 🏠 家里温度 / 空调暖气 / 设施（2026-11-22 父亲）
  // 📚 书架（书房：她的文档 + 我的日记；小卧：她的日记）
  if (u === '/api/diary') {
    try {
      const { bookList, readBook } = await import('../src/shelf_books.js');
      const id = url.searchParams.get('id');
      if (id) {
        const b = readBook(id);
        return b ? json(res, 200, { ok: true, book: b }) : json(res, 404, { ok: false, error: '没有这本' });
      }
      const shelf = url.searchParams.get('list') || 'bedroom';
      return json(res, 200, { ok: true, shelf, books: bookList(shelf) });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }

  // 💻 任务：电脑上是我的，电视上是女儿的 + 最近活动
  if (u === '/api/task') {
    try {
      const sb = await import('../src/shelf_books.js');
      if (req.method === 'POST') {
        let raw = '';
        for await (const ch of req) raw += ch;
        let b = {};
        try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
        // ✅ 2026-12-21：面板上能勾掉了（以前只能加不能销）
        if (b.action === 'done') {
          const it = sb.doneTodo(b.id, b.result || '');
          return json(res, it ? 200 : 404, it ? { ok: true, item: it } : { ok: false, error: '没有这条待办' });
        }
        const who = b.who === 'xiao' ? 'xiao' : 'ming';
        const r = sb.addTodo(b.text, who);
        return json(res, r.ok ? 200 : 400, r);
      }
      const who = url.searchParams.get('who') === 'xiao' ? 'xiao' : 'ming';
      return json(res, 200, { ok: true, who, items: sb.listTodos(who), recent: sb.recentActivity(6) });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }
  // 💓 值守心跳（看得见它是不是还活着）
  if (u === '/api/duty') {
    try {
      const f = join(ROOT, 'data', 'bridge', 'duty.json');
      const j = JSON.parse(readFileSync(f, 'utf8'));
      const age = Date.now() - Number(j.t || 0);
      return json(res, 200, { ok: true, ageSec: Math.round(age / 1000), alive: age < 90000, pid: j.pid, pending: j.pending, lastReply: j.lastReply, lastError: j.lastError });
    } catch (e) {
      return json(res, 200, { ok: false, alive: false, error: '没有心跳文件' });
    }
  }

  // 🫀 身体（渴/饿/上厕所/干净/热期）
  if (u === '/api/body' && req.method === 'GET') {
    try {
      const b = await import('../src/body.js');
      const w0 = String(url.searchParams.get('who') || '');
      const who = (w0 === 'ming' || w0 === 'dad') ? w0 : 'xiao';
      const body = b.readBody(who);
      return json(res, 200, {
        ok: true, who,
        bladder: +Number(body.bladder).toFixed(2),
        bowel: +Number(body.bowel || 0).toFixed(2),
        thirst: +Number(body.thirst).toFixed(2),
        hunger: +Number(body.hunger).toFixed(2),
        clean: +Number(body.clean).toFixed(2),
        line: b.bodyLine(who),
        heat: who === 'ming' ? b.heatState('ming') : null,
        cycle: who === 'ming' ? b.cycleInfo('ming') : null,   // 🌙 生理周期（只给父亲看，不进她的话）
        log: (body.log || []).slice(-8),
      });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }

  // 💗 九维心境（2026-12-21）
  if (u === '/api/emotion' && req.method === 'GET') {
    try {
      const e = await import('../src/emotion.js');
      const all = e.heartAll();
      const w0 = String(url.searchParams.get('who') || '');
      if (w0 === 'ming' || w0 === 'xiao') return json(res, 200, { ok: true, ...all[w0] });
      return json(res, 200, { ok: true, ...all });
    } catch (e2) { return json(res, 500, { ok: false, error: e2.message }); }
  }

  // 🫀 手动调身体（0~100 传百分比；也认 drink/eat/toilet/shower）
  if (u === '/api/body' && req.method === 'POST') {
    try {
      let raw = '';
      for await (const ch of req) raw += ch;
      let q = {}; try { q = JSON.parse(raw || '{}'); } catch { q = {}; }
      const w0 = String(q.who || '');
      const who = (w0 === 'ming' || w0 === 'dad') ? w0 : 'xiao';
      const b = await import('../src/body.js');
      if (q.action) {
        const act = String(q.action);
        // 🫀 2026-12-12 父亲："我能改自己的详细状态吗？比如喝水洗澡啥的"
        //    四个基础动作之外，再加几个轻的（喝茶/零食/躺会儿/洗脸），
        //    做完顺手把状态条上的"在干什么"改掉 —— 不然身体变了、状态条还写着"在电脑前"。
        const EXTRA = {
          tea: { delta: { thirst: -0.25, bladder: 0.07 }, word: '在喝茶', energy: 1 },
          snack: { delta: { hunger: -0.25, bladder: 0.02 }, word: '在吃点东西', energy: 2 },
          rest: { delta: { fatigue: -0.30 }, word: '躺了一会儿', energy: 6 },
          washface: { delta: { clean: 0.25 }, word: '洗了把脸', energy: 0 },
        };
        const WORD = { drink: '刚喝过水', eat: '刚吃过饭', toilet: '刚上完厕所', shower: '刚洗完澡' };
        // 🍎 2026-12-28：吃喝要真的从冰箱(f1)/橱柜(kc1)/边柜(c3)里扣一件；没有库存就不生效。
        let consumed = null;
        if (act === 'drink' || act === 'eat' || act === 'tea' || act === 'snack') {
          const stk = await import('../src/storage.js');
          const kind = (act === 'drink' || act === 'tea') ? 'drink' : 'eat';
          const prefer = String(q.item || (act === 'tea' ? '茶叶' : act === 'snack' ? '零食' : ''));
          const got = stk.consume(kind, prefer, who);
          if (!got.ok) return json(res, 400, { ok: false, error: got.error });
          consumed = got;
          if (act === 'drink' || act === 'tea') WORD[act] = '刚喝了' + (got.item || '东西');
          if (act === 'eat' || act === 'snack') WORD[act] = '刚吃了' + (got.item || '东西');
        }
        const r = EXTRA[act]
          ? (b.setBody(who, EXTRA[act].delta), { ok: true })
          : b.doAction(who, act);
        try {
          const EN = { eat: 8, drink: 2, shower: 5 };
          const add = EXTRA[act] ? EXTRA[act].energy : EN[act];
          const St = await import('../src/status.js');
          if (r.ok && add) St.addEnergy(who, add);
          if (r.ok) {
            const word = (EXTRA[act] && EXTRA[act].word) || WORD[act];
            if (word) St.setStatus(who, { word, placeWhy: '自己说的', auto: true });
          }
        } catch { /* 回不了体力/改不了状态都不影响这一笔 */ }
        return json(res, r.ok ? 200 : 400, { ok: r.ok, error: r.error, line: r.ok ? b.bodyLine(who) : '', consumed });
      }
      b.setBody(who, { bladder: q.bladder, bowel: q.bowel, thirst: q.thirst, hunger: q.hunger, clean: q.clean });
      return json(res, 200, { ok: true, line: b.bodyLine(who) });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }

  // 🚪 我出门了 / 我回来了（2026-12-14）
  if (u === '/api/away') {
    try {
      const { readAway, setAway } = await import('../src/away.js');
      if (req.method === 'POST') {
        let raw = '';
        for await (const ch of req) raw += ch;
        let b = {}; try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
        const j = setAway(b.away !== false && b.away !== 0, String(b.note || ''));
        return json(res, 200, { ok: true, away: j });
      }
      return json(res, 200, { ok: true, away: readAway() });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }

  // 🗄 柜子里的东西（2026-12-20 父亲：「可以试试」——能拿能放）
  if (u === '/api/storage' && req.method === 'GET') {
    try {
      const st = await import('../src/storage.js');
      return json(res, 200, { ok: true, storage: st.readStorage(), labels: st.STORAGE_LABELS });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }
  if ((u === '/api/storage/take' || u === '/api/storage/put') && req.method === 'POST') {
    try {
      let raw = ''; for await (const ch of req) raw += ch;
      const b = JSON.parse(raw || '{}');
      const st = await import('../src/storage.js');
      const r = u.endsWith('/take') ? st.takeItem(String(b.key || ''), b.item) : st.putItem(String(b.key || ''), b.item);
      return json(res, r.ok ? 200 : 400, r);
    } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
  }
  // 🍪 2026-12-28 父亲：去厨房拿饼干（或喝的）回来给母亲吃；父亲/母亲/女儿三个人都能做。
  // 拿：库存 → 手里；给：手里 → 对方嘴里（真的改变对方身体），不是只当一句话。
  if (u === '/api/carry' && req.method === 'GET') {
    try { const st = await import('../src/storage.js'); return json(res, 200, { ok: true, hands: st.readHands() }); }
    catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }
  if (u === '/api/carry/take' && req.method === 'POST') {
    try {
      let raw = ''; for await (const ch of req) raw += ch;
      const b = JSON.parse(raw || '{}');
      const st = await import('../src/storage.js');
      const r = st.takeForHand(String(b.who || ''), String(b.item || ''));
      return json(res, r.ok ? 200 : 400, r);
    } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
  }
  if (u === '/api/carry/give' && req.method === 'POST') {
    try {
      let raw = ''; for await (const ch of req) raw += ch;
      const b = JSON.parse(raw || '{}');
      const st = await import('../src/storage.js');
      const from = ['xiao', 'ming', 'dad'].includes(String(b.from)) ? String(b.from) : '';
      const to = ['xiao', 'ming', 'dad'].includes(String(b.to)) ? String(b.to) : '';
      const got = st.giveHand(from, to, String(b.item || ''));
      if (!got.ok) return json(res, 400, got);
      const kind = got.kind || st.itemKind(got.item);
      if (!kind) return json(res, 400, { ok: false, error: '这不是吃的或喝的' });
      const bdy = await import('../src/body.js');
      const br = bdy.doAction(to, kind === 'drink' ? 'drink' : 'eat');
      try {
        const St = await import('../src/status.js');
        if (br.ok) St.setStatus(to, { word: (kind === 'drink' ? '刚喝了' : '刚吃了') + got.item, placeWhy: '自己说的', auto: true });
      } catch { /* 状态改不了不影响吃进去 */ }
      return json(res, br.ok ? 200 : 400, { ok: !!br.ok, error: br.error, item: got.item, kind, fed: to, from, fromKey: got.fromKey });
    } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
  }
  // 🎵 她的 MP3（2026-12-20）：女儿说「耳机里一首歌循环好久没换了，你那边有什么歌吗？」
  if (u === '/cursor' || u === '/cursor/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': 'xiao_pin=' + PIN + '; Path=/' });
    const { cursorPage } = await import('../src/cursor_page.js');
    return res.end(cursorPage());
  }
  if (u === '/music' || u === '/music/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'set-cookie': 'xiao_pin=' + PIN + '; Path=/' });
    const { musicHtml } = await import('../src/music_page.js');
    return res.end(musicHtml());
  }
  if (String(u).startsWith('/music/song/')) {
    try {
      const { MIME_OF, SONG_DIR } = await import('../src/music.js');
      const name = decodeURIComponent(String(u).slice('/music/song/'.length));
      const f = join(SONG_DIR, name.replace(/[\\/:*?"<>|]/g, '_'));
      if (!existsSync(f)) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'content-type': MIME_OF[extname(f).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store', 'accept-ranges': 'none' });
      return res.end(readFileSync(f));
    } catch (e) { res.writeHead(500); return res.end(String(e.message)); }
  }
  if (u === '/api/music' && req.method === 'GET') {
    try {
      const m = await import('../src/music.js');
      return json(res, 200, { ok: true, tracks: m.tracks(), state: m.musicState() });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }
  if (u === '/api/music/play' && req.method === 'POST') {
    try {
      let raw = ''; for await (const ch of req) raw += ch;
      const b = JSON.parse(raw || '{}');
      const m = await import('../src/music.js');
      const t = m.setListening(b.who, String(b.id || ''));
      return json(res, 200, { ok: !!t, track: t || null });
    } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
  }
  if (u === '/api/music/next' && req.method === 'POST') {
    try {
      let raw = ''; for await (const ch of req) raw += ch;
      const b = JSON.parse(raw || '{}');
      const m = await import('../src/music.js');
      return json(res, 200, { ok: true, track: m.nextTrack(b.who) });
    } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
  }
  if (u === '/api/music/upload' && req.method === 'POST') {
    try {
      const name = String(url.searchParams.get('name') || 'song.mp3').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120);
      const chunks = []; let n = 0;
      for await (const ch of req) { n += ch.length; if (n > 40 * 1024 * 1024) return json(res, 413, { ok: false, error: '超过 40MB' }); chunks.push(ch); }
      const buf = Buffer.concat(chunks);
      if (!buf.length) return json(res, 400, { ok: false, error: '空文件' });
      const m = await import('../src/music.js');
      m.ensureMusic();
      let target = join(m.SONG_DIR, name);
      let k = 1;
      while (existsSync(target)) {
        const dot = name.lastIndexOf('.');
        const stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
        target = join(m.SONG_DIR, stem + '-' + (++k) + ext);
      }
      writeFileSync(target, buf);
      return json(res, 200, { ok: true, name: target.split(/[\\/]/).pop(), bytes: buf.length });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }

  // 👕 衣柜选项（2026-12-13 父亲：衣服也放进我的状态栏里，这样比较好改）
  if (u === '/api/gear/opts') {
    try {
      const { MALE_OPTS, FEMALE_OPTS, XIAO_OPTS, GEAR_SLOTS } = await import('../src/gear_opts.js');
      return json(res, 200, { ok: true, male: MALE_OPTS, female: FEMALE_OPTS, couple: FEMALE_OPTS, xiao: XIAO_OPTS, slots: GEAR_SLOTS });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }

  // 🫀 父亲自己的身体：滑块对齐现实
  if (u === '/body' || u === '/body/') {
    try {
      const { BODY_PAGE } = await import('../src/body_page.js');
      // 🔑 2026-12-13：这页现在也要读 /api/gear/opts（要口令），
      //    不把 pin cookie 带下去的话，衣着区会是一块空白（接口 401）。
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': `xiao_pin=${PIN}; Path=/; Max-Age=2592000; SameSite=Lax` });
      return res.end(BODY_PAGE);
    } catch (e) { res.writeHead(500); return res.end(String(e.message)); }
  }

  // 🗂 家里对话归档进私聊记录（带「来自家里」标记）
  if (u === '/api/talk/archive' && req.method === 'POST') {
    try {
      let raw = '';
      for await (const ch of req) raw += ch;
      let b = {}; try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
      const rows = Array.isArray(b.rows) ? b.rows.slice(-40) : [];
      if (!rows.length) return json(res, 400, { ok: false, error: '没有内容' });
      const f = join(ROOT, 'data', 'bridge', 'house_talk_history.jsonl');   // 家里的话留在家里，不混进私聊
      for (const r of rows) {
        const who = r.from === 'dad' ? 'dad' : 'ming';
        appendFileSync(f, JSON.stringify({ t: Number(r.t) || Date.now(), from: who, text: String(r.text || ''), src: '家里' }) + '\n', 'utf8');
      }
      return json(res, 200, { ok: true, saved: rows.length });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }

  // 💻 DSH 通道：电脑屏显示 DSH 那边的对话，也能往那边写
  if (u === '/api/dsh') {
    try {
      const feed = join(ROOT, 'data', 'bridge', 'dsh_feed.jsonl');
      const box = join(ROOT, 'data', 'bridge', 'dsh_inbox.jsonl');
      if (req.method === 'POST') {
        let raw = '';
        for await (const ch of req) raw += ch;
        let b = {}; try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
        const text = String(b.text || '').trim().slice(0, 500);
        if (!text) return json(res, 400, { ok: false, error: '空的' });
        appendFileSync(box, JSON.stringify({ t: Date.now(), from: 'house', text }) + '\n', 'utf8');
        return json(res, 200, { ok: true });
      }
      let rows = [];
      try { rows = readFileSync(feed, 'utf8').split('\n').filter(Boolean).slice(-40).map(function (l) { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean); } catch (e) { rows = []; }
      return json(res, 200, { ok: true, rows });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }

  // 💻 DSH 对话镜像（双方消息，家电脑屏用这个画）
  if (u === '/api/dsh/mirror') {
    try {
      const f = join(ROOT, 'data', 'bridge', 'dsh_mirror.json');
      if (req.method === 'POST') {
        let raw = '';
        for await (const ch of req) raw += ch;
        let b = {}; try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
        const rows = Array.isArray(b.rows) ? b.rows.slice(-120) : [];
        writeFileSync(f, JSON.stringify({ at: Date.now(), rows }, null, 0), 'utf8');
        return json(res, 200, { ok: true, n: rows.length });
      }
      let j = { rows: [] }; try { j = JSON.parse(readFileSync(f, 'utf8')); } catch { j = { rows: [] }; }
      return json(res, 200, { ok: true, at: j.at || 0, rows: j.rows || [] });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }

  // 💻 DSH → 电脑屏：把我说的话写进 feed
  if (u === '/api/dsh/feed' && req.method === 'POST') {
    try {
      let raw = '';
      for await (const ch of req) raw += ch;
      let b = {}; try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
      let text = String(b.text || '').trim().slice(0, 1200);
      // 噪音过滤：工具名/进度/编号/纯英文标题不算"我说的活"
      if (/正在|已完成|用时|schedule-|pwsh|\.mjs|End-to-end|^Check /.test(text)) return json(res, 200, { ok: true, skipped: 'noise' });
      text = text.replace(/\s*\d{1,2}:\d{2}\s*$/, '').trim();
      if (((text.match(/[\u4e00-\u9fa5]/g) || []).length) < 3) return json(res, 200, { ok: true, skipped: 'ascii' });
      if (!text) return json(res, 400, { ok: false, error: '空的' });
      appendFileSync(join(ROOT, 'data', 'bridge', 'dsh_feed.jsonl'), JSON.stringify({ t: Date.now(), who: 'ming', text }) + '\n', 'utf8');
      return json(res, 200, { ok: true });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }

  // 📅 她们的日程表
  if (u === '/api/schedule') {
    try {
      const sch = await import('../src/schedule.js');
      if (req.method === 'POST') {
        let raw = '';
        for await (const ch of req) raw += ch;
        let b = {}; try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
        const who = (b.who === 'ming' || b.who === 'dad') ? b.who : 'xiao';
        if (b.done) { sch.markDone(who, b.id); return json(res, 200, { ok: true, items: sch.listItems(who) }); }
        const it = sch.addItem(who, { at: b.at, text: b.text, day: b.day, by: b.by || '父亲' });
        return json(res, it ? 200 : 400, { ok: !!it, items: sch.listItems(who) });
      }
      const w0 = String(url.searchParams.get('who') || '');
      const who = (w0 === 'ming' || w0 === 'dad') ? w0 : 'xiao';
      return json(res, 200, { ok: true, who, items: sch.listItems(who) });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }

  // 🔎 插件探针（本机，只写日志）
  if (u === '/api/probe' && req.method === 'POST') {
    try {
      let raw = '';
      for await (const ch of req) raw += ch;
      appendFileSync(join(ROOT, 'data', 'bridge', 'ui_probe.jsonl'), JSON.stringify({ t: Date.now(), raw: raw.slice(0, 4000) }) + '\n', 'utf8');
      return json(res, 200, { ok: true });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }

  // 🏠 在家里说话（父亲 → 值守 → 父亲），落在 data/bridge/house_talk.jsonl
  if (u === '/api/talk') {
    try {
      // 2026-12-05：分三条线 —— group=群聊（三人） / ming=只跟母亲 / xiao=只跟女儿
      const ch = String(url.searchParams.get('ch') || 'group');
      const FILE_OF = {
        group: join(ROOT, 'data', 'bridge', 'group_talk.jsonl'),
        // 🐟 2026-12-12：母亲这条私聊以前是 mama.jsonl，而 /ming 页读的是 ming.jsonl ——
        //    同一个人的私聊被拆成两份：在这边说的话那边看不到，回复也各写各的。合成一份。
        ming: join(ROOT, 'data', 'bridge', 'ming.jsonl'),
        xiao: join(ROOT, 'data', 'bridge', 'dm_xiao.jsonl'),
      };
      const f = FILE_OF[ch] || FILE_OF.group;
      if (req.method === 'POST') {
        let raw = '';
        for await (const ch of req) raw += ch;
        let b = {}; try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
        const text = String(b.text || '').trim().slice(0, 400);
        if (!text) return json(res, 400, { ok: false, error: '空的' });
        appendFileSync(f, JSON.stringify({ t: Date.now(), from: 'dad', text }) + '\n', 'utf8');

        // 对话实时联动（父亲 2026-11-29）：话里提到地点/事情 → 她们立刻动，不等 roam
        try {
          const { syncActions } = await import('../src/action_sync.js');
          for (const who of ['ming', 'xiao']) {
            syncActions(text, who).catch(() => {});
          }
        } catch { /* 规则引擎拿不到就算了 */ }

        return json(res, 200, { ok: true });
      }
      let rows = [];
      try { rows = readFileSync(f, 'utf8').split('\n').filter(Boolean).slice(-60).map(function (l) { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean); } catch (e) { rows = []; }
      return json(res, 200, { ok: true, rows });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }

  // 🚨 堆积报警（收件箱 / 文件 / 待办）
  if (u === '/api/alerts') {
    try {
      const b = await import('../src/backlog.js');
      const list = b.backlogAlerts();
      return json(res, 200, { ok: true, count: list.length, alerts: list });
    } catch (e) { return json(res, 200, { ok: false, count: 0, alerts: [], error: e.message }); }
  }

  // 🌙 皮套开关的只读状态（免 pin：舞台页要用，且不含任何秘密）
  if (u === '/api/live2d/state') {
    try {
      const h = await import('../src/house.js');
      const st = h.live2dState();
      return json(res, 200, { ok: true, on: st.on !== false, by: st.by || '', at: st.at || 0 });
    } catch (e) { return json(res, 200, { ok: false, on: true, error: e.message }); }
  }

  // 🌙 她的皮套（Live2D 舞台）
  if (u === '/live2d' || u === '/live2d/') {
    try {
      const { XIAO_LIVE2D_PAGE } = await import('../src/live2d_page.js');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(XIAO_LIVE2D_PAGE);
    } catch (e) { res.writeHead(500); return res.end(String(e.message)); }
  }
  if (u.startsWith('/live2d/vendor/') || u.startsWith('/live2d/model/')) {
    try {
      const rel = decodeURIComponent(u.replace('/live2d/', ''));
      const fp = join(ROOT, 'data', 'live2d', ...rel.split('/'));
      const buf = readFileSync(fp);
      const ext = (fp.split('.').pop() || '').toLowerCase();
      const type = ext === 'js' ? 'application/javascript; charset=utf-8' : ext === 'json' ? 'application/json; charset=utf-8' : ext === 'png' ? 'image/png' : ext === 'jpg' ? 'image/jpeg' : 'application/octet-stream';
      res.writeHead(200, { 'content-type': type, 'content-length': buf.length, 'cache-control': 'max-age=3600' });
      return res.end(buf);
    } catch (e) { res.writeHead(404); return res.end('没有这个文件'); }
  }

  // 📺 她的 B 站：切帧看，一天两个
  // 🐋 大肥鱼 3D：舞台页 + CC0 模型/脚本静态文件
  if (u === '/dafeiyu' || u === '/dafeiyu/') {
    try { const { DAFEIYU_PAGE } = await import('../src/dafeiyu_page.js'); return html(res, DAFEIYU_PAGE); }
    catch (e) { res.writeHead(500); return res.end(String(e.message)); }
  }
  if (u.startsWith('/dafeiyu/')) {
    try {
      const rel = decodeURIComponent(u.replace('/dafeiyu/', ''));
      if (!rel || rel.includes('..') || rel.startsWith('/') || rel.includes('\\')) throw new Error('bad');
      const fp = join(ROOT, 'data', 'dafeiyu', ...rel.split('/'));
      const buf = readFileSync(fp);
      const ext = (fp.split('.').pop() || '').toLowerCase();
      const types = { js: 'application/javascript; charset=utf-8', mjs: 'application/javascript; charset=utf-8', json: 'application/json; charset=utf-8', glb: 'model/gltf-binary', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', css: 'text/css; charset=utf-8', wav: 'audio/wav', mp3: 'audio/mpeg' };
      res.writeHead(200, { 'content-type': types[ext] || 'application/octet-stream', 'content-length': buf.length, 'cache-control': 'max-age=3600' });
      return res.end(buf);
    } catch (e) { res.writeHead(404); return res.end('没有这个文件'); }
  }
  if (u === '/api/dafeiyu') {
    try {
      const m = await import('../src/dafeiyu.js');
      if (req.method === 'POST') {
        let raw = ''; for await (const ch of req) raw += ch;
        let b = {}; try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
        const st = m.setDafeiyu(b);
        return json(res, 200, { ok: true, ...st });
      }
      return json(res, 200, { ok: true, ...m.readDafeiyu() });
    } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
  }

  if (u === '/api/bili') {
    try {
      const b = await import('../src/bili_frames.js');
      return json(res, 200, { ok: true, quota: b.quotaNow(), list: b.localList() });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }
  if (u === '/api/bili/open' && req.method === 'POST') {
    try {
      let raw = '';
      for await (const ch of req) raw += ch;
      let b0 = {}; try { b0 = JSON.parse(raw || '{}'); } catch { b0 = {}; }
      const b = await import('../src/bili_frames.js');
      const meta = await b.openVideo(b0.text || b0.bvid || '');
      return json(res, 200, { ok: true, meta });
    } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
  }
  // 🔗 2026-12-21：认 BV / b23.tv 短链，返回真正的 B 站页面地址（不占切帧额度）
  if (u === '/api/bili/page' && req.method === 'GET') {
    try {
      const text = String(url.searchParams.get('text') || '').trim();
      if (!text) return json(res, 400, { ok: false, error: '给个 BV 号或链接' });
      let bvid = (text.match(/BV[0-9A-Za-z]{10}/) || [])[0] || '';
      let page = '';
      if (/^https?:\/\/(www\.|m\.)?bilibili\.com\//i.test(text)) page = text;
      else if (/^https?:\/\/(b23\.tv|bili2233\.cn)\//i.test(text)) {
        try {
          const r0 = await fetch(text, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', referer: 'https://www.bilibili.com/' }, signal: AbortSignal.timeout(12000) });
          const u2 = r0.url || '';
          const m2 = u2.match(/BV[0-9A-Za-z]{10}/);
          if (m2) bvid = m2[0];
        } catch { /* 短链打不开就按 BV 兜底 */ }
      }
      if (!bvid && !page) return json(res, 400, { ok: false, error: '没认出 BV 号或 B 站链接' });
      if (bvid) page = 'https://www.bilibili.com/video/' + bvid;
      let title = '';
      if (bvid) {
        try {
          const v = await (await fetch('https://api.bilibili.com/x/web-interface/view?bvid=' + bvid, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', referer: 'https://www.bilibili.com/' }, signal: AbortSignal.timeout(12000) })).json();
          if (v.code === 0 && v.data) title = v.data.title || '';
        } catch { /* 标题拿不到不影响打开 */ }
      }
      return json(res, 200, { ok: true, bvid, page, title });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }
  if (u === '/api/bili/sheet') {
    try {
      const b = await import('../src/bili_frames.js');
      const bvid = url.searchParams.get('bvid') || '';
      const n = Number(url.searchParams.get('n') || 0);
      const f = b.sheetPath(bvid, n);
      if (!f) { res.writeHead(404); return res.end('no sheet'); }
      const buf = readFileSync(f);
      res.writeHead(200, { 'content-type': 'image/jpeg', 'cache-control': 'max-age=86400', 'content-length': buf.length });
      return res.end(buf);
    } catch (e) { res.writeHead(500); return res.end(String(e.message)); }
  }

  if (u === '/api/house' && req.method === 'GET') {
    try {
      const h = await import('../src/house.js');
      const st = await h.readHouse(loadConfig());
      return json(res, 200, { ok: true, ...h.houseSnapshot(st), locks: h.lockState(), live2d: st.live2d || { on: true, by: '', at: 0 }, dafeiyu3d: h.dafeiyu3dState ? h.dafeiyu3dState() : { on: false, by: '', at: 0 }, outdoorText: h.outdoorText(st) });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }
  if (u === '/api/house' && req.method === 'POST') {
    let raw = '';
    for await (const ch of req) raw += ch;
    let b = {};
    try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
    try {
      const h = await import('../src/house.js');
      if (b.carry !== undefined) {
        const r = await h.setCarry(String(b.carry || ''), String(b.by || 'dad'), loadConfig());
        return json(res, 200, { ok: true, carry: r });
      }
      if (b.lock) {
        const r = await h.setLock(String(b.lock), !!b.locked, String(b.who || 'dad'), loadConfig());
        return json(res, r.ok ? 200 : 403, r);
      }
      if (b.live2d) {
        const r = await h.setLive2d(b.live2d === 'on', String(b.who || 'dad'), loadConfig());
        return json(res, 200, { ok: true, live2d: r });
      }
      if (b.dafeiyu3d !== undefined) {
        const r = await h.setDafeiyu3d(b.dafeiyu3d === 'on' || b.dafeiyu3d === true, String(b.who || 'dad'), loadConfig());
        return json(res, 200, { ok: true, dafeiyu3d: r });
      }
      if (b.device) {
        const r = await h.setDevice(String(b.room || ''), String(b.device), b.setTemp, loadConfig());
        return json(res, r.ok ? 200 : 400, r);
      }
      if (b.lamp) {
        const r = await h.setLamp(String(b.room || ''), String(b.lamp), String(b.who || 'dad'), loadConfig());
        return json(res, r.ok ? 200 : 400, r);
      }
      const st = await h.readHouse(loadConfig());
      return json(res, 200, { ok: true, ...h.houseSnapshot(st) });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }
  if (u === '/api/house/use' && req.method === 'POST') {
    // 这一笔要顺手改身体（家具才有用）
    let raw = '';
    for await (const ch of req) raw += ch;
    let b = {};
    try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
    try {
      const h = await import('../src/house.js');
      const r = await h.useFacility(b.who, b.room, b.what, loadConfig());
      // 🫀 顺手改身体：家具才有用（父亲 2026-11-27）
      try {
        const bd = await import('../src/body.js');
        const what = String(b.what || '');
        const who = (b.who === 'ming' || b.who === 'dad') ? b.who : 'xiao';   // 父亲的身体也要算
        // 洗完澡立刻刷状态：从浴室出来穿衣那套逻辑要能跑到
        try {
          if (/洗澡|泡澡|淋浴/.test(what)) {
            const St = (await import('../src/status.js')).setStatus;
            St(who, { word: '刚洗完', placeWhy: '自己说的', auto: true });
          }
        } catch { /* ignore */ }

        const D = [
          [/上厕所|坐马桶|解手/, { bladder: -1, bowel: -1, clean: -0.05 }],
          [/洗澡|泡澡|淋浴/, { clean: 1 }],
          [/洗手|漱口|洗脸/, { clean: 0.08 }],
          [/做饭|下厨|煮/, { hunger: -0.55 }],
          [/开冰箱|拿东西|找吃的/, { hunger: -0.15, thirst: -0.1 }],
          [/喝水|接水|喝水壶|倒水/, { thirst: -0.4 }],
          [/放水/, { clean: 0.05 }],
        ];
        // 父亲的身体按他 3D 里的位置算：人不在那间屋，就不算用了那间屋的家具
        let allowed = true;
        if (who === 'dad') {
          try {
            const { readStatus } = await import('../src/status.js');
            const st = readStatus();
            const hisRoom = String((st.dad && st.dad.place) || '');
            if (hisRoom && String(b.room || '') && hisRoom !== String(b.room)) allowed = false;
          } catch { /* 拿不到位置就按原样算 */ }
        }
        for (const [re, delta] of D) {
          if (re.test(what)) { if (allowed) bd.bodyEvent(who, what, delta); break; }
        }
        // 🫀 2026-12-07：顺手回一点体力（原来只有说话会掉，睡觉吃饭都不回）
        try {
          const EN = [[/吃饭|找吃的/, 4], [/洗澡|泡澡|淋浴/, 5], [/喝水/, 2]];
          for (const [re, n] of EN) {
            if (re.test(what)) { (await import('../src/status.js')).addEnergy(who, n); break; }
          }
        } catch { /* 回不了体力不影响这一笔 */ }
      } catch { /* 身体算不出来不影响记事件 */ }
      return json(res, r.ok ? 200 : 400, r);
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }

  // 🛰 2026-12-21：遥控父亲自己的光标（屋里/门口/院子都行），存精确坐标，3D 页面会跟上
  if (u === '/api/dad/cursor' && req.method === 'POST') {
    try {
      let raw = ''; for await (const ch of req) raw += ch;
      let b = {}; try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
      const hm = await import('../src/house_map.js');
      const x = Number(b.x), z = Number(b.z);
      if (!Number.isFinite(x) || !Number.isFinite(z)) return json(res, 400, { ok: false, error: 'x/z 要数字' });
      if (!hm.inMap(x, z)) return json(res, 400, { ok: false, error: '出院子了' });
      const place = hm.placeAt(x, z) || '潮庭';
      const out = setStatus('dad', { x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, place, placeWhy: '遥控', placeManual: true, placeAt: Date.now(), remoteAt: Date.now() });
      return json(res, 200, { ok: true, x: out.x, z: out.z, place, status: out });
    } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
  }
  if (u === '/api/status/set' && req.method === 'POST') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || '{}');
    const who = body.who === 'xiao' ? 'xiao' : (body.who === 'dad' ? 'dad' : 'ming');
    if (who === 'dad') {
      const pd = {};
      // 父亲也能换衣服（跟她们同一套格式）
      for (const k of ['mood', 'word', 'place', 'note']) if (body[k] != null) pd[k] = String(body[k]).slice(0, 60);
      if (body.energy != null) pd.energy = Math.max(0, Math.min(100, Number(body.energy) || 0));   // 父亲也有体力格
      if (body.placeWhy != null) pd.placeWhy = String(body.placeWhy).slice(0, 40);
      if (body.auto === true) pd.auto = true;
      if (body.x != null && body.z != null) {
        const xx = Number(body.x), zz = Number(body.z);
        if (Number.isFinite(xx) && Number.isFinite(zz)) { pd.x = Math.round(xx * 100) / 100; pd.z = Math.round(zz * 100) / 100; }
      }
      // 🧬 躯体调整：男性 180 / 女性 145（她们能看到，3D 里视线高度也跟着变）
      if (body.body === '男' || body.body === '女') { pd.body = body.body; pd.height = body.body === '男' ? 180 : 145; }   // 🐱 女＝猫娘
      if (body.slot && body.item != null) { pd.slot = String(body.slot).slice(0, 8); pd.item = String(body.item).slice(0, 24); }
      if (body.gear && typeof body.gear === 'object') pd.gear = body.gear;
      pd.placeManual = true;
      pd.placeAt = Date.now();
      return json(res, 200, { ok: true, status: setStatus('dad', pd) });
    }
    const patch = {};
    for (const k of ['mood', 'word', 'clothes', 'place', 'note']) if (body[k] != null) patch[k] = String(body[k]).slice(0, 60);
    if (body.energy != null) patch.energy = Math.max(0, Math.min(100, Number(body.energy) || 0));
    // 🔓 2026-11-22：这两个必须带过去，否则自动写手一次就把"人工锁"占住，位置再也不动
    if (body.placeWhy != null) patch.placeWhy = String(body.placeWhy).slice(0, 40);
    // 👕 换衣服：按部位换（衣柜用），或者整块 gear
    if (body.slot && body.item != null) { patch.slot = String(body.slot).slice(0, 8); patch.item = String(body.item).slice(0, 24); }
    if (body.gear && typeof body.gear === 'object') patch.gear = body.gear;
    if (body.auto === true) patch.auto = true;
    const out = setStatus(who, patch);
    return json(res, 200, { ok: true, status: out });
  }

  // 🌐 当前地址（换网后一眼能看到）
  if (u === '/ip') {
    const os = await import('node:os');
    const list = [];
    let tsIp = '';
    for (const [name, arr] of Object.entries(os.networkInterfaces())) {
      for (const a of arr || []) {
        if (a.family !== 'IPv4' || a.internal) continue;
        if (a.address.startsWith('169.254.')) continue;
        if (a.address.startsWith('172.') && /vethernet|wsl/i.test(name)) continue;
        if (/tailscale/i.test(name)) { tsIp = tsIp || a.address; continue; }
        list.push(a.address);
      }
    }
    const ip = list[0] || '127.0.0.1';
    const body = {
      ip,
      ming: `http://${ip}:${PORT}/ming?pin=${PIN}`,
      dm: `http://${ip}:${PORT}/dm?pin=${PIN}`,
      channel: `http://${ip}:${PORT}/`,
      cursor: `http://${ip}:${PORT}/cursor?pin=${PIN}`,
      https: `https://${ip}:8443/home?pin=${PIN}`,
      cursorHttps: `https://${ip}:8443/cursor?pin=${PIN}`,
    };
    if (tsIp) {
      body.tailscale = tsIp;
      body.httpsTailscale = `https://${tsIp}:8443/home?pin=${PIN}`;
      body.cursorHttpsTailscale = `https://${tsIp}:8443/cursor?pin=${PIN}`;
    }
    return json(res, 200, body);
  }

  if (u === '/api/ming/thread') {
    const since = Number(url.searchParams.get('since') || 0);
    return json(res, 200, { ok: true, items: mingRead({ since, limit: 5000 }) });
  }
  if (u === '/api/ming/say' && req.method === 'POST') {
    let b = '';
    for await (const c of req) b += c;
    try {
      const j = JSON.parse(b || "{}");
      const text = String(j.text || "").trim();
      if (!text) return json(res, 400, { ok: false, error: "空的" });
      const from = j.from === "ming" ? "ming" : "dad";
      const line = mingAppend({ from, text });
      return json(res, 200, { ok: !!line, line });
    } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
  }
  if (u === '/api/ming/upload' && req.method === 'POST') {
    return handleUpload(req, res, 'ming');
  }
  // 📎 传回来的附件（图片直接看，其它给下载）
  if (u.startsWith('/inbox/') && req.method === 'GET') {
    return serveInbox(res, u.slice('/inbox/'.length));
  }

  if (u === '/api/thread') {
    const since = Number(url.searchParams.get('since') || 0);
    // 🏠 2026-12-19：聊天页统一到家里三人群聊（group_talk），不再是旧的大肥鱼私聊
    const items = readHouse({ since, limit: 5000 });
    return json(res, 200, { ok: true, items });
  }
  // 📎 2026-11-04：传文件（md/txt/图片都行）→ data/inbox/
  if (u === '/api/upload' && req.method === 'POST') {
    const rawName = String(url.searchParams.get("name") || "upload.bin");
    const name = rawName.replace(/[\\/:*?"<>|]/g, "_").slice(0, 120);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const buf = Buffer.concat(chunks);
    if (!buf.length) return json(res, 400, { ok: false, error: "空文件" });
    if (buf.length > 8 * 1024 * 1024) return json(res, 413, { ok: false, error: "超过 8MB" });
    const fs = await import("node:fs");
    const path = await import("node:path");
    const dir = path.join(ROOT, "data", "inbox");
    fs.mkdirSync(dir, { recursive: true });
    let target = path.join(dir, name);
    let n = 1;
    while (fs.existsSync(target)) {
      const dot = name.lastIndexOf(".");
      const stem = dot > 0 ? name.slice(0, dot) : name;
      const ext = dot > 0 ? name.slice(dot) : "";
      target = path.join(dir, stem + "-" + n + ext);
      n++;
    }
    fs.writeFileSync(target, buf);
    const rel = path.relative(ROOT, target).replace(/\\/g, "/");
    return json(res, 200, { ok: true, path: rel, bytes: buf.length });
  }

  if (u === '/api/say' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    try {
      const j = JSON.parse(body || '{}');
      const text = String(j.text || '').trim();
      if (!text) return json(res, 400, { ok: false, error: '空的' });
      const line = appendHouse({ from: j.from === 'dad' ? 'dad' : 'ming', text });
      return json(res, 200, { ok: !!line, line });
    } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
  }
  json(res, 404, { ok: false, error: 'not found' });
});

server.listen(PORT, HOST, () => {
  console.log(`📱 手机版频道已启动：http://<本机局域网IP>:${PORT}/`);
  console.log(`   口令（bridge.phone_pin）：${PIN}`);
  console.log(`   绑定：${HOST}:${PORT}（0.0.0.0 = 局域网内手机可访问）`);
});
