#!/usr/bin/env node
// 女儿的后台服务（2026-10-21 爸爸："在 dsh 界面上单开一个区域给女儿，作为 dsh 端的后台，由你完全接管"）
//
// 我（大肥鱼）完全接管这个区域：它是我跟她说话的地方，也是我看她状态的控制台。
//   GET  /                → 后台页面（对话 + 她现在的状态 + 皮套表情按钮）
//   GET  /api/thread?since=  → 对话记录（JSON）
//   POST /api/say        → {from:'mama'|'dad', text} 说一句
//   GET  /api/status     → 她活着没/NapCat/心情/皮套/频道 概览
//   POST /api/pet        → {name} 给她挂个表情（name 空 = 复原）
//
// 为什么单起一个服务而不是塞进她的进程里：她的进程重启频繁，这个后台必须一直活着；
// 而且这套东西要是出错，不能连累她聊 QQ。端口默认 8099。
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readThread, appendLine, describeBridge, bridgeCfg } from '../src/mama_bridge.js';
import { readHouse, appendHouse } from '../src/house_chat.js';
// 💬 2026-11-04：聊天页（和手机端共用同一份 HTML）
import { chatHtml, manifestJson, SERVICE_WORKER } from '../src/chat_page.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (n, d) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.split('=')[1] : d; };
const PORT = Number(arg('port', 8099));
const PET = 'http://127.0.0.1:8123';

const cfg = () => { try { return JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8')); } catch { return {}; } };
const json = (res, code, obj) => {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
};

async function herStatus() {
  let st = {};
  try { st = JSON.parse(readFileSync(join(ROOT, 'data', 'status.json'), 'utf8')); } catch { /* 她没跑 */ }
  let pet = null, model = null;
  try { pet = await (await fetch(`${PET}/api/status`, { signal: AbortSignal.timeout(1200) })).json(); } catch { }
  try { model = await (await fetch(`${PET}/api/info`, { signal: AbortSignal.timeout(1200) })).json(); } catch { }
  let mood = {};
  try { mood = JSON.parse(readFileSync(join(ROOT, 'data', 'mood.json'), 'utf8')); } catch { }
  let petState = {};
  try { petState = JSON.parse(readFileSync(join(ROOT, 'data', 'pet_state.json'), 'utf8')); } catch { }
  return {
    ok: true,
    her: {
      pid: st.pid || 0, uptimeSec: st.uptimeSec || 0, napcat: !!st.napcatConnected,
      sleep: (st.sleep && st.sleep.state) || '?', lastEvent: String(st.lastEvent || '').slice(0, 120),
      groups: Array.isArray(st.groups) ? st.groups.filter((g) => g.allowed).length : 0,
    },
    pet: pet ? { online: true, uptimeSec: pet.uptimeSec, scale: pet.shellScale } : { online: false },
    model: model ? { name: model.model, expressions: (model.expressions || []).length } : null,
    petState,
    bridge: { cfg: bridgeCfg(cfg()), line: describeBridge(cfg()) },
  };
}

const PAGE = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>女儿 · 后台（大肥鱼接管）</title>
<style>
:root{--bg:#0e1116;--card:#161b23;--line:#232b36;--fg:#dfe6ee;--dim:#8b98a8;--acc:#4fa3ff;--me:#2b5c8a;--her:#33405a}
*{box-sizing:border-box}
/* flex 竖排：header 固定高、main 吃剩余空间、bar 固定高；三者都不许溢出 */
html,body{height:100%;overflow:hidden}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.6 "Microsoft YaHei",system-ui,sans-serif;
  display:flex;flex-direction:column;height:100vh;overflow:hidden}
header{display:flex;gap:12px;align-items:center;padding:10px 16px;border-bottom:1px solid var(--line);background:#121722;flex:0 0 auto;z-index:5}
header b{font-size:15px} header .tag{font-size:12px;color:var(--dim);border:1px solid var(--line);border-radius:20px;padding:1px 8px}
main{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:14px;padding:14px;
  flex:1 1 auto;min-height:0;overflow:hidden}
#side{overflow-y:auto;min-height:0} 
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px;margin-bottom:12px}
#logwrap{overflow:hidden}
.card h3{margin:0 0 8px;font-size:13px;color:var(--dim);font-weight:600;letter-spacing:.5px}
/* 2026-11-01：整页不再滚动——只有对话区(#log)自己滚，头部和右侧状态永远可见 */
#logwrap{min-height:0;position:relative}
#log{flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;padding:6px 4px;overscroll-behavior:contain}
#jumpNew{position:absolute;left:50%;transform:translateX(-50%);bottom:10px;z-index:6;display:none;
  background:var(--acc);color:#08131f;border:0;border-radius:999px;padding:6px 14px;font:12px/1.2 "Microsoft YaHei",system-ui,sans-serif;
  cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.35)}
#jumpNew.on{display:block}
.msg{margin:8px 0;display:flex;gap:8px}
.msg .who{flex:0 0 74px;font-size:12px;color:var(--dim);padding-top:4px}
.bubble{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:8px 12px;max-width:min(680px,86%);white-space:pre-wrap;word-break:break-word}
.msg.mama .bubble{background:var(--me);border-color:#3d78b0}
.msg.xiao .bubble{background:var(--her);border-color:#41516e}
.msg.dad .bubble{background:#2f3a2a;border-color:#4a5a3e}
.msg.system .bubble{background:#1d1a16;border-color:#3a3227;color:#c9b79a;font-size:13px}
.bar{flex:0 0 auto;display:flex;gap:8px;padding:10px 14px;border-top:1px solid var(--line);background:#121722;   /* 2026-11-01: was fixed and overlapped the last bubble */}
input[type=text]{flex:1;background:#0b0f14;border:1px solid var(--line);color:var(--fg);border-radius:10px;padding:9px 12px;font:inherit;outline:none}
input[type=text]:focus{border-color:var(--acc)}
button{background:#1d2734;color:var(--fg);border:1px solid var(--line);border-radius:10px;padding:8px 12px;font:inherit;cursor:pointer}
button:hover{border-color:var(--acc);background:#22303f}
button.pri{background:#1b4a78;border-color:#2f6ea8}
.kv{display:flex;justify-content:space-between;gap:8px;font-size:13px;padding:3px 0;border-bottom:1px dashed #1e2530}
.kv span:last-child{color:var(--acc)}
select{width:100%;background:#0b0f14;color:var(--fg);border:1px solid var(--line);border-radius:8px;padding:7px}
.hint{font-size:12px;color:var(--dim)}
</style>
<script>
// 🧭 部署前缀：直接在 8099 上打开时是 ''，被 DSH 挂在 /xiao 下时是 '/xiao'
window.XIAO_PREFIX = (function () {
  try {
    var p = location.pathname || '/';
    if (p.indexOf('/xiao') === 0) return '/xiao';
    return '';
  } catch (e) { return ''; }
})();
// 把所有 /api/... 请求自动补上前缀（只改页面自己发出的请求，逻辑集中一处，别处不用动）
(function () {
  var raw = window.fetch;
  window.fetch = function (input, init) {
    try {
      if (typeof input === 'string' && input.charAt(0) === '/' && window.XIAO_PREFIX) {
        input = window.XIAO_PREFIX + input;
      }
    } catch (e) { /* ignore */ }
    return raw.call(window, input, init);
  };
})();
<\/script></head><body>
<header>
  <b>🐟 女儿 · 后台</b>
  <span class="tag" id="tagHer">她：…</span>
  <span class="tag" id="tagPet">皮套：…</span>
  <span class="tag" id="tagBridge">频道：…</span>
  <span class="tag" id="tagBody" title="女儿和我的渴/饿/憋/干净">身体：…</span>
  <span class="tag" id="tagPrefix" style="opacity:.6"></span>
  <span id="conn" class="tag" style="display:none;color:#ffb4b4;border-color:#5a2b2b">服务未连接，正在重试…</span>
  <span style="flex:1"></span>
  <a href="/chat" target="_blank" style="text-decoration:none"><button type="button">私密频道</button></a>
  <a href="/ming" target="_blank" style="text-decoration:none"><button type="button">私聊</button></a>
  <a href="http://127.0.0.1:8098/starmap" target="_blank" style="text-decoration:none"><button type="button">记忆星图</button></a>
  <button onclick="loadStatus()">刷新状态</button>
  <button onclick="retryNow()">重连</button>
  <button id="btnExit" onclick="exitPanel()" title="关掉后台面板（Esc 也可以）">退出后台</button>
</header>
<main>
  <section class="card" id="logwrap" style="display:flex;flex-direction:column;padding:0">
    <div class="hint" style="padding:10px 12px;border-bottom:1px solid var(--line)">这是我和她的私房话频道（大肥鱼 ↔ 女儿）。她在几秒内会回。</div>
    <div id="log"></div>
    <button id="jumpNew" onclick="jumpToBottom()">↓ 新消息</button>
  </section>
  <aside id="side">
    <div class="card"><h3>她</h3><div id="herKv"></div></div>
    <div class="card"><h3>身体<a href="http://127.0.0.1:8098/body?pin=9523" target="_blank" style="float:right;font:400 12px/1.6 'Microsoft YaHei',sans-serif;color:#4fa3ff;text-decoration:none" title="我自己的身体，跟现实对一下">对齐 ›</a></h3><div id="bodyBox"></div>
      <div class="hint" style="margin-top:8px">她不说，就别问细节。这里的数只是给父亲对的。</div>
    </div>
    <div class="card"><h3>皮套（表情）</h3>
      <select id="expr"></select>
      <div style="display:flex;gap:8px;margin-top:8px"><button class="pri" onclick="setExpr()">挂上</button><button onclick="setExpr(true)">复原</button></div>
      <div class="hint" id="petHint" style="margin-top:8px"></div>
    </div>
    <div class="card"><h3>频道</h3><div id="bridgeKv"></div></div>
  </aside>
</main>
<div class="bar">
  <select id="as" style="width:110px"><option value="mama">🐟 大肥鱼</option><option value="dad">👨 爸爸</option></select>
  <input type="text" id="say" placeholder="跟她说点什么…（回车发送）" autocomplete="off">
  <button class="pri" onclick="send()">说</button>
</div>
<script>
function exitPanel(){
  // 三种情况都照顾到：从 DSH 面板来（关自身即可）、被 iframe 嵌着（先让父层收起）、独立标签页（关窗口）
  try { if (window.parent && window.parent !== window) { window.parent.postMessage({ xiaoExit: true }, '*'); } } catch (e) {}
  setTimeout(function(){
    try { window.close(); } catch (e) {}
    if (!window.closed) { try { history.length > 1 ? history.back() : (location.href = 'about:blank'); } catch (e) {} }
  }, 120);
}
document.addEventListener('keydown', function (e) { if (e.key === 'Escape') exitPanel(); });
let retryTimer = null, retryCount = 0;
function setConn(ok){
  const el = document.getElementById('conn');
  if (!el) return;
  el.style.display = ok ? 'none' : '';
  if (!ok) el.textContent = '服务未连接，正在重试…（第 ' + retryCount + ' 次）';
}
function retryNow(){ retryCount++; setConn(false); try { loadStatus(); } catch (e) {} try { loadBody(); } catch (e) {} }
function scheduleRetry(){
  if (retryTimer) return;
  retryTimer = setInterval(function(){
    retryCount++;
    setConn(false);
    try { loadStatus(); } catch (e) {}
    try { loadBody(); } catch (e) {}
    if (retryCount > 120) { clearInterval(retryTimer); retryTimer = null; }
  }, 3000);
}
</script>
<script>
const who = { mama: '🐟 我', xiao: '🐳 女儿', dad: '👨 爸爸', system: '·' };
let since = 0;
let exprsLoaded = false;
const el = (id) => document.getElementById(id);

function bubble(m) {
  const d = document.createElement('div');
  d.className = 'msg ' + m.from;
  const t = new Date(m.t).toLocaleTimeString('zh-CN', { hour12: false });
  const w = document.createElement('div');
  w.className = 'who';
  w.innerHTML = (who[m.from] || m.from) + '<br>' + t;
  const b = document.createElement('div');
  b.className = 'bubble';
  b.textContent = m.text;
  d.appendChild(w); d.appendChild(b);
  return d;
}

// 📍 2026-11-01：只在"用户本来就贴着底部"时自动滚，否则别抢人的滚动位置
function nearBottom() {
  const box = el('log');
  if (!box) return true;
  return box.scrollHeight - box.scrollTop - box.clientHeight < 80;
}
function jumpToBottom() {
  const box = el('log');
  if (!box) return;
  box.scrollTop = box.scrollHeight;
  const b = el('jumpNew'); if (b) b.classList.remove('on');
}
let autoStick = true;
function maybeAutoScroll() {
  const box = el('log');
  const b = el('jumpNew');
  if (!box) return;
  if (nearBottom() || autoStick) {
    box.scrollTop = box.scrollHeight;
    if (b) b.classList.remove('on');
    autoStick = true;
  } else if (b) {
    b.classList.add('on');
  }
}

async function loadThread(initial) {
  const r = await fetch('/api/thread?since=' + (initial ? 0 : since));
  const j = await r.json();
  if (!j.items.length) return;
  // ⚠ 关键：追加之前先记住"当前贴不贴底"，追加后 scrollHeight 会变，再判断就晚了
  const wasAtBottom = nearBottom() || autoStick;
  for (const m of j.items) { el('log').appendChild(bubble(m)); since = Math.max(since, m.t + 1); }
  // 滚完 400ms 之后再把真实位置回报上来（之前放滚动前，量到的是旧值）
  setTimeout(function () {
    try {
      const b0 = el('log');
      if (!b0) return;
      const q = '/api/ui-probe?stage=scroll-after&top=' + Math.round(b0.scrollTop) +
        '&sh=' + b0.scrollHeight + '&ch=' + b0.clientHeight + '&items=' + b0.children.length;
      fetch(q, { cache: 'no-store' }).catch(function () {});
    } catch (e) { /* ignore */ }
  }, 400);
  if (wasAtBottom) {
    jumpToBottom();
    // 换行/图片/布局稳定后再贴两次，避免最后一条高气泡被切掉一点
    setTimeout(jumpToBottom, 80);
    setTimeout(jumpToBottom, 260);
  } else {
    const b = el('jumpNew'); if (b) b.classList.add('on');
  }
}

function kv(obj, map) {
  return Object.entries(map).map(([k, label]) => {
    const v = typeof obj[k] === 'function' ? obj[k]() : obj[k];
    return '<div class="kv"><span>' + label + '</span><span>' + (v === undefined || v === null || v === '' ? '—' : String(v)) + '</span></div>';
  }).join('');
}

// 🫀 身体（2026-11-28）：跟她那页一个脾气——只给感觉，别的地方不摆数字
const BODY_ROWS = [['thirst', '渴'], ['hunger', '饿'], ['bladder', '憋'], ['clean', '干净']];
function bodyBar(label, v, kind) {
  const p = Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 100);
  let col = '#4fd18b';
  if (kind === 'clean') { if (p <= 30) col = '#d96a6a'; else if (p <= 50) col = '#e0a955'; }
  else { if (p >= 85) col = '#d96a6a'; else if (p >= 60) col = '#e0a955'; }
  return '<div style="display:flex;align-items:center;gap:6px;margin:3px 0;font-size:12px">'
    + '<span style="width:28px;flex:none;color:#8b98a8">' + label + '</span>'
    + '<span style="flex:1;height:5px;border-radius:3px;background:#0b0f14;overflow:hidden">'
    + '<i style="display:block;height:100%;width:' + p + '%;background:' + col + '"></i></span></div>';
}
function bodyCard(name, sub, j) {
  if (!j || !j.ok) return '';
  return '<div style="margin-bottom:10px">'
    + '<div style="display:flex;justify-content:space-between;font-size:12px;color:#dfe6ee;margin-bottom:2px">'
    + '<span>' + name + '</span><span style="color:#8b98a8">' + (sub || '') + '</span></div>'
    + BODY_ROWS.map(function (r) { return bodyBar(r[1], j[r[0]], r[0] === 'clean' ? 'clean' : 'want'); }).join('')
    + (j.line ? '<div style="font-size:12px;color:#8b98a8;margin-top:5px;line-height:1.6">' + j.line + '</div>' : '')
    + '</div>';
}
function bodyTag(j) {
  if (!j || !j.ok) return '身体：…';
  const t = [];
  if (j.bladder >= 0.85) t.push('憋着');
  if (j.thirst >= 0.75) t.push('渴');
  if (j.hunger >= 0.85) t.push('饿');
  if (j.clean <= 0.3) t.push('想洗澡');
  return '身体：' + (t.length ? t.join(' · ') : '还好');
}
async function loadBody() {
  try {
    const rs = await Promise.all([fetch('/api/body?who=xiao'), fetch('/api/body?who=dad')]);
    const js2 = await Promise.all(rs.map(function (r) { return r.json(); }));
    const jx = js2[0], jd = js2[1];
    el('tagBody').textContent = bodyTag(jx);
    el('bodyBox').innerHTML = bodyCard('🐳 女儿', '她自己知道', jx) + bodyCard('🐟 我', '手动对齐', jd);
  } catch (e) { scheduleRetry(); /* 8099 重启的那几秒别把整页留在空状态 */ }
}

async function loadStatus() {
  let j;
  try { j = await (await fetch('/api/status')).json(); } catch (e) { setConn(false); scheduleRetry(); return; }
  // 拉到了就把"服务未连接"收掉（原来是死代码，断了就永远不自己回来）
  setConn(true);
  if (retryTimer) { clearInterval(retryTimer); retryTimer = null; retryCount = 0; }
  const h = j.her || {}, p = j.pet || {};
  el('tagHer').textContent = h.pid ? '她：在跑 PID ' + h.pid : '她：没在跑';
  el('tagPet').textContent = p.online ? '皮套：在线' : '皮套：没开';
  el('tagBridge').textContent = (j.bridge && j.bridge.line || '').replace('大肥鱼频道：', '频道：').slice(0, 34);
  el('herKv').innerHTML = kv(h, { pid: 'PID', napcat: 'NapCat', sleep: '作息', groups: '能说话的群' })
    + '<div class="hint" style="margin-top:8px">' + (h.lastEvent || '') + '</div>';
  el('bridgeKv').innerHTML = kv({ on: j.bridge && j.bridge.cfg && j.bridge.cfg.enabled ? '开' : '关', expr: (j.petState && j.petState.lastExpr) || '默认' },
    { on: '频道开关', expr: '现在挂的表情' });
  el('petHint').textContent = p.online
    ? ('皮套在线 · 模型 ' + ((j.model && j.model.name) || '?') + ' · ' + ((j.model && j.model.expressions) || 0) + ' 个表情 · 大小 ' + (p.scale || 1))
    : '皮套服务没开（先跑 serve.mjs）';
  if (!exprsLoaded && j.model && j.model.expressions) { /* 表情列表单独拉 */
  }
  if (!exprsLoaded) {
    try {
      const info = await (await fetch('http://127.0.0.1:8123/api/info')).json();
      const sel = el('expr');
      sel.innerHTML = '<option value="">（复原/默认）</option>' + (info.expressions || []).map((n) => '<option>' + n + '</option>').join('');
      exprsLoaded = true;
    } catch (e) { /* 皮套没开 */ }
  }
}

async function send() {
  const t = el('say').value.trim();
  if (!t) return;
  el('say').value = '';
  await fetch('/api/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ from: el('as').value, text: t }) });
  await loadThread(false);
}

async function setExpr(reset) {
  const name = reset ? '' : el('expr').value;
  await fetch('/api/pet', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
  setTimeout(loadStatus, 800);
}

document.addEventListener('DOMContentLoaded', async () => {
  try { const tp = el('tagPrefix'); if (tp) tp.textContent = '路径 ' + (window.XIAO_PREFIX || '/'); } catch (e) {}
  // 三件事各自兜住、各自跑：身体那条不能排在聊天/状态后面等（冷启动时 status 会慢好几秒）
  loadBody();
  setTimeout(loadBody, 2500);
  try { await loadThread(true); } catch (e) {}
  try { await loadStatus(); } catch (e) {}
  // 用户自己往上滚就别再自动拉他下去
  try {
    const box0 = el('log');
    if (box0) box0.addEventListener('scroll', () => {
      autoStick = nearBottom();
      const b = el('jumpNew'); if (b && autoStick) b.classList.remove('on');
    });
  } catch (e) { /* ignore */ }
  try { jumpToBottom(); setTimeout(jumpToBottom, 120); } catch (e) { /* ignore */ }
  setInterval(() => loadThread(false), 2000);
  setInterval(loadStatus, 6000);
  setInterval(loadBody, 30000);
  el('say').addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
});
</script>
</body></html>`;

const server = http.createServer(async (req, res) => {
  const u = decodeURIComponent(String(req.url || '/').split('?')[0]);
  const q = new URL(String(req.url || '/'), 'http://x');
  // 🔎 面板探针（2026-10-30）：DSH 里的客户端插件会往这里回报"我加载了/我没加载/apply 报了什么错"，
  //    因为我看不到渲染进程的 console，就用这条同源通道把诊断落成文件。
  if (u === '/api/ui-probe') {
    const info = Object.fromEntries(q.searchParams.entries());
    const line = JSON.stringify({ t: Date.now(), ...info }) + '\n';
    try {
      const fs = await import('node:fs');
      fs.appendFileSync(join(ROOT, 'data', 'ui_probe.log'), line, 'utf8');
    } catch { /* ignore */ }
    return json(res, 200, { ok: true });
  }
  if (u === '/api/ui-probe-log') {
    try {
      const fs = await import('node:fs');
      const p = join(ROOT, 'data', 'ui_probe.log');
      const text = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
      return json(res, 200, { ok: true, lines: text.split('\n').filter(Boolean).slice(-40) });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }
  // 💬 聊天页（像私聊；在 /xiao 前缀下也能用）
  // 🌊 私人频道：转到 8098（同一台机，页面与接口都在那边）
  // ⭐ 记忆星图：转到 8098
  if (u === '/starmap') {
    res.writeHead(302, { location: 'http://127.0.0.1:8098/starmap' });
    res.end();
    return;
  }

  if (u === '/ming') {
    res.writeHead(302, { location: 'http://127.0.0.1:8098/ming' });
    res.end();
    return;
  }

  if (u === '/chat' || u === '/xiao/chat') {
    const prefix = u.startsWith('/xiao') ? '/xiao' : '';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(chatHtml({ apiPrefix: prefix, title: '群聊 · 母亲 · 女儿 · 父亲' }));
    return;
  }
  if (u === '/manifest.webmanifest' || u === '/xiao/manifest.webmanifest') {
    res.writeHead(200, { 'content-type': 'application/manifest+json; charset=utf-8' });
    res.end(manifestJson({ name: '母亲 · 女儿 频道', start_url: u.startsWith('/xiao') ? '/xiao/chat' : '/chat', theme: '#0e1116' }));
    return;
  }
  if (u === '/sw.js' || u === '/xiao/sw.js') {
    res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
    res.end(SERVICE_WORKER);
    return;
  }

  if (u === '/api/thread') {
    const since = Number(q.searchParams.get('since') || 0);
    // 🏠 2026-12-19：跟家页面群聊统一（group_talk）
    return json(res, 200, { ok: true, items: readHouse({ since, limit: 400 }) });
  }
  if (u === '/api/status') {
    try { return json(res, 200, await herStatus()); } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }
  // 🫀 身体（2026-11-28）：面板里也看一眼她和我的渴/饿/憋/干净
  if (u === '/api/body') {
    try {
      const b = await import('../src/body.js');
      const w0 = String(q.searchParams.get('who') || 'xiao');
      const who = (w0 === 'ming' || w0 === 'dad') ? w0 : 'xiao';
      const body = b.readBody(who);
      return json(res, 200, {
        ok: true, who,
        bladder: +Number(body.bladder).toFixed(2),
        thirst: +Number(body.thirst).toFixed(2),
        hunger: +Number(body.hunger).toFixed(2),
        clean: +Number(body.clean).toFixed(2),
        line: b.bodyLine(who),
        heat: who === 'ming' ? b.heatState('ming') : null,
      });
    } catch (e) { return json(res, 500, { ok: false, error: e.message }); }
  }
  if (u === '/api/say' && req.method === 'POST') {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 20000) req.destroy(); });
    req.on('end', () => {
      try {
        const o = JSON.parse(raw || '{}');
        const from = (o.from === 'dad') ? 'dad' : 'mama';
        const line = appendHouse({ from: from === 'dad' ? 'dad' : 'ming', text: o.text });
        json(res, line ? 200 : 400, line ? { ok: true, line } : { ok: false, error: '空内容' });
      } catch (e) { json(res, 400, { ok: false, error: e.message }); }
    });
    return;
  }
  if (u === '/api/pet' && req.method === 'POST') {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', async () => {
      try {
        const o = JSON.parse(raw || '{}');
        const cmds = o.name ? [{ type: 'reset' }, { type: 'expr', name: String(o.name) }] : [{ type: 'reset' }];
        const r = await fetch(`${PET}/api/ctrl`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cmds),
          signal: AbortSignal.timeout(2000),
        });
        json(res, 200, await r.json());
      } catch (e) { json(res, 400, { ok: false, error: e.message }); }
    });
    return;
  }
  if (u === '/' || u === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    return res.end(PAGE);
  }
  res.writeHead(404).end('not found');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`女儿的后台已起：http://127.0.0.1:${PORT}/`);
  console.log('  对话接口 GET /api/thread · 说话 POST /api/say · 状态 GET /api/status · 表情 POST /api/pet');
});
