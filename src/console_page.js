// 🖥 女儿的控制台（网页版，2026-11-21 父亲：「把女儿的控制台做出网页版的，等我们调整完
//    再打包成 exe，网址通过私密频道发我」）
//
// 这一页就是原来那个 WinForms 控制台窗口的网页替身，只干三件事：
//   ① 跟她说话（写 data/console_chat/inbox.jsonl，她 2 秒 tick 读）
//   ② 看她回的话 + 她做过的事（outbox / session.json）
//   ③ 一眼看见她现在在哪、在干什么（本机 /api/status）
//
// 不新建通道、不另起一套记忆：用的还是 console_chat 那本账。

import { readTail, consoleSessionSnapshot, appendInbox } from './console_chat.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function hhmm(t) {
  const d = new Date(Number(t) || Date.now());
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 时间线（inbox 我 / outbox 她 + 她的任务回报） */
export function consoleTimeline(n = 120) {
  let rows = [];
  try { rows = readTail(n); } catch { rows = []; }
  return rows.map((r) => ({
    t: Number(r.t) || 0,
    at: hhmm(r.t),
    side: r.side === 'her' ? 'her' : 'me',
    kind: String(r.kind || 'chat'),
    text: String(r.text || ''),
  }));
}

export function consoleMeta() {
  let snap = {};
  try { snap = consoleSessionSnapshot(); } catch { snap = {}; }
  return snap;
}

export function consoleSay(text) {
  const body = String(text || '').trim();
  if (!body) return null;
  return appendInbox(body, { from: 'master' });
}

export function consolePageHtml() {
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>女儿 · 控制台</title>
<style>
  :root { --bg:#0f1115; --panel:#161a21; --line:#242a34; --txt:#e6e8ee; --dim:#8b93a3; --acc:#5cc8ff; --ok:#4ade80; --warn:#fbbf24; }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--txt); font:14px/1.6 "Microsoft YaHei",system-ui,sans-serif; height:100vh; display:flex; flex-direction:column; }
  header { display:flex; align-items:center; gap:14px; padding:10px 16px; border-bottom:1px solid var(--line); background:var(--panel); }
  header h1 { font-size:15px; margin:0; font-weight:600; letter-spacing:.5px; }
  .badge { font-size:12px; color:var(--dim); border:1px solid var(--line); border-radius:999px; padding:2px 10px; }
  .badge b { color:var(--acc); font-weight:600; }
  #dot { width:8px; height:8px; border-radius:50%; background:var(--dim); }
  #dot.on { background:var(--ok); box-shadow:0 0 8px var(--ok); }
  main { flex:1; display:flex; min-height:0; }
  #thread { flex:1; overflow:auto; padding:16px 18px; display:flex; flex-direction:column; gap:10px; }
  .row { display:flex; gap:8px; align-items:flex-start; }
  .row.me { flex-direction:row-reverse; }
  .who { font-size:11px; color:var(--dim); min-width:34px; text-align:center; padding-top:4px; }
  .bubble { max-width:min(680px,72%); padding:8px 12px; border-radius:10px; background:#1d232c; white-space:pre-wrap; word-break:break-word; }
  .row.me .bubble { background:#1b3341; }
  .row.her .bubble { background:#20242c; }
  .kind-task { border-left:2px solid var(--acc); }
  .kind-system { color:var(--dim); font-style:italic; }
  .time { font-size:11px; color:var(--dim); padding-top:6px; }
  aside { width:300px; border-left:1px solid var(--line); background:var(--panel); padding:14px; overflow:auto; font-size:12.5px; }
  aside h2 { font-size:12px; color:var(--dim); font-weight:600; margin:14px 0 6px; letter-spacing:.5px; }
  aside h2:first-child { margin-top:0; }
  aside .kv { display:flex; justify-content:space-between; gap:8px; padding:3px 0; border-bottom:1px dashed #20252e; }
  aside .kv span:last-child { color:var(--acc); text-align:right; }
  aside .task { color:var(--warn); white-space:pre-wrap; }
  form { border-top:1px solid var(--line); background:var(--panel); padding:10px 14px; display:flex; gap:10px; }
  textarea { flex:1; resize:none; height:46px; background:#11151b; color:var(--txt); border:1px solid var(--line); border-radius:8px; padding:10px 12px; font:14px/1.4 inherit; }
  textarea:focus { outline:none; border-color:var(--acc); }
  button { background:var(--acc); color:#04131c; border:0; border-radius:8px; padding:0 20px; font-weight:700; cursor:pointer; }
  button:disabled { opacity:.5; cursor:default; }
  .hint { color:var(--dim); font-size:11px; padding:0 14px 8px; }
</style></head>
<body>
<header>
  <span id="dot"></span>
  <h1>女儿 · 控制台</h1>
  <span class="badge" id="where">状态读取中…</span>
  <span class="badge" id="meta"></span>
</header>
<main>
  <div id="thread"></div>
  <aside>
    <h2>她现在的活</h2>
    <div class="task" id="task">—</div>
    <h2>账本</h2>
    <div id="snap"></div>
    <h2>怎么用</h2>
    <div style="color:#8b93a3">下面输入框说话，她那边 2 秒内读到；这里看到的是她回的话和她做过的事。清屏不影响她的记忆。</div>
  </aside>
</main>
<form id="f">
  <textarea id="msg" placeholder="跟她说…"></textarea>
  <button id="send" type="submit">说</button>
</form>
<div class="hint" id="hint"></div>
<script>
  const $ = (id) => document.getElementById(id);
  const thread = $('thread');
  let lastCount = -1, busy = false;

  function el(tag, cls, txt) { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }

  function draw(rows) {
    if (rows.length === lastCount) return;
    const atBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80;
    lastCount = rows.length;
    thread.textContent = '';
    for (const r of rows) {
      const row = el('div', 'row ' + (r.side === 'me' ? 'me' : 'her'));
      row.appendChild(el('div', 'who', r.side === 'me' ? '爸爸' : '女儿'));
      const b = el('div', 'bubble kind-' + r.kind, r.text);
      row.appendChild(b);
      row.appendChild(el('div', 'time', r.at));
      thread.appendChild(row);
    }
    if (atBottom) thread.scrollTop = thread.scrollHeight;
  }

  async function tick() {
    try {
      const r = await fetch('/api/console/thread', { cache: 'no-store' });
      const d = await r.json();
      draw(d.rows || []);
      $('dot').className = 'on';
      if (d.status) $('where').textContent = (d.status.place || '?') + ' · ' + (d.status.word || '');
      if (d.meta) {
        $('task').textContent = d.meta.task || '没在做事';
        $('meta').textContent = '轮次 ' + (d.meta.rounds || 0) + ' ｜ 工具 ' + (d.meta.tools || 0) + ' ｜ 启动 ' + (d.meta.boots || 0);
        const s = $('snap'); s.textContent = '';
        const rows2 = [['作业本', (d.meta.turns || 0) + ' 轮'], ['引擎', d.meta.engine || '—'], ['更新', d.meta.updated ? new Date(d.meta.updated).toLocaleTimeString('zh-CN') : '—']];
        for (const [k, v] of rows2) { const kv = el('div', 'kv'); kv.appendChild(el('span', null, k)); kv.appendChild(el('span', null, String(v))); s.appendChild(kv); }
      }
    } catch (e) { $('dot').className = ''; $('hint').textContent = '连不上本地服务：' + e.message; }
  }

  $('f').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const box = $('msg');
    const text = box.value.trim();
    if (!text || busy) return;
    busy = true; $('send').disabled = true;
    try {
      const r = await fetch('/api/console/say', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      box.value = '';
      lastCount = -1;
      await tick();
    } catch (e) { $('hint').textContent = '没发出去：' + e.message; }
    busy = false; $('send').disabled = false;
    box.focus();
  });

  $('msg').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); $('f').requestSubmit(); }
  });

  tick();
  setInterval(tick, 2500);
</script>
</body></html>`;
}

// ── 外壳：一整个控制台（左边导航、右边 iframe，老页面全带上）───────────────
export const CONSOLE_TABS = [
  { id: 'work',   name: '工作台',    url: '/console/work' },
  { id: 'settings', name: '设置',     url: '/console/settings' },
  { id: 'home',   name: '家（3D）',  url: '/home' },
  { id: 'home2d', name: '家（2D）',  url: '/home2d' },
  { id: 'star',   name: '星图 · 女儿',  url: '/starmap?who=xiao' },
  { id: 'mem',    name: '记忆 · 女儿',  url: '/memory?who=xiao' },
  { id: 'pet',    name: '皮套',      url: '/pet' },
  { id: 'ming',   name: '私密频道',  url: '/ming' },
  { id: 'dm',     name: '私聊',      url: '/dm' },
  { id: 'gomoku', name: '五子棋',    url: '/gomoku' },
  { id: 'qqqr',   name: 'QQ 扫码',   url: '/qqqr' },
  { id: 'root',   name: '主频道',    url: '/' },
];

export function consoleShellHtml() {
  const tabs = CONSOLE_TABS.map((t) => `<a class="tab" data-id="${t.id}" data-url="${t.url}" href="#${t.id}">${t.name}</a>`).join('');
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>女儿 · 控制台</title>
<style>
  :root { --bg:#0f1115; --panel:#161a21; --line:#242a34; --txt:#e6e8ee; --dim:#8b93a3; --acc:#5cc8ff; --ok:#4ade80; }
  * { box-sizing:border-box; }
  html,body { height:100%; margin:0; }
  body { background:var(--bg); color:var(--txt); font:13.5px/1.6 "Microsoft YaHei",system-ui,sans-serif; display:flex; }
  nav { width:150px; flex:0 0 150px; background:var(--panel); border-right:1px solid var(--line); display:flex; flex-direction:column; padding:10px 8px; gap:4px; overflow:auto; }
  body.nav-closed nav { display:none; }
  nav .brand { font-size:14px; font-weight:700; padding:6px 8px 10px; letter-spacing:.5px; }
  nav .brand small { display:block; font-size:11px; color:var(--dim); font-weight:400; letter-spacing:0; }
  .tab { display:block; padding:7px 10px; border-radius:7px; color:#c3c9d4; text-decoration:none; font-size:13px; }
  .tab:hover { background:#1d232c; color:#fff; }
  .tab.on { background:#1b3341; color:var(--acc); font-weight:600; }
  #wrap { flex:1; display:flex; flex-direction:column; min-width:0; }
  header { display:flex; align-items:center; gap:10px; padding:7px 14px; border-bottom:1px solid var(--line); background:var(--panel); font-size:12px; color:var(--dim); }
  #dot { width:8px; height:8px; border-radius:50%; background:var(--dim); }
  #dot.on { background:var(--ok); box-shadow:0 0 8px var(--ok); }
  #where b { color:var(--acc); font-weight:600; }
  #sideToggle { background:#1d232c; color:#c3c9d4; border:1px solid var(--line); border-radius:6px; padding:3px 9px; cursor:pointer; font-size:13px; line-height:1.4; }
  #sideToggle:hover { color:#fff; border-color:#3a4656; }
  #hdrRight { margin-left:auto; display:flex; gap:6px; align-items:center; }
  #reload, #themeToggle { background:#1d232c; color:#c3c9d4; border:1px solid var(--line); border-radius:6px; padding:3px 10px; cursor:pointer; font-size:12px; }
  #reload:hover, #themeToggle:hover { color:#fff; border-color:#3a4656; }
  iframe { flex:1; width:100%; border:0; background:var(--bg); }
</style></head>
<body>
<nav>
  <div class="brand">女儿 · 控制台<small>调好了再打包 exe</small></div>
  ${tabs}
</nav>
<div id="wrap">
  <header>
    <button id="sideToggle" title="收起侧边栏" aria-label="收起侧边栏" aria-expanded="true">☰</button>
    <span id="dot"></span>
    <span id="where">状态读取中…</span>
    <span id="hdrRight">
      <button id="themeToggle" title="切换到亮色模式" aria-label="切换主题">☀ 亮色</button>
      <button id="reload">刷新本页</button>
    </span>
  </header>
  <iframe id="view" src="about:blank"></iframe>
</div>
<script>
  const tabs = Array.from(document.querySelectorAll('.tab'));
  const view = document.getElementById('view');
  const pin = new URLSearchParams(location.search).get('pin') || '';
  function open(id) {
    const t = tabs.find((x) => x.dataset.id === id) || tabs[0];
    tabs.forEach((x) => x.classList.toggle('on', x === t));
    let u = t.dataset.url || t.getAttribute('href').slice(1);
    if (u === 'root') u = '/';
    view.src = u + (u.includes('?') ? '&' : '?') + 'pin=' + encodeURIComponent(pin);
    localStorage.setItem('console_tab', t.dataset.id);
  }
  tabs.forEach((t) => t.addEventListener('click', (e) => { e.preventDefault(); open(t.dataset.id); }));
  open(location.hash.slice(1) || localStorage.getItem('console_tab') || 'work');
  document.getElementById('reload').onclick = () => location.reload();
  const sideToggle = document.getElementById('sideToggle');
  function applyNavState(closed) {
    document.body.classList.toggle('nav-closed', closed);
    sideToggle.title = closed ? '展开侧边栏' : '收起侧边栏';
    sideToggle.setAttribute('aria-label', sideToggle.title);
    sideToggle.setAttribute('aria-expanded', closed ? 'false' : 'true');
  }
  applyNavState(localStorage.getItem('console_nav_closed') === '1');
  sideToggle.onclick = () => {
    const closed = !document.body.classList.contains('nav-closed');
    localStorage.setItem('console_nav_closed', closed ? '1' : '0');
    applyNavState(closed);
  };
  const themeToggle = document.getElementById('themeToggle');
  let theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
  function applyTheme(t) {
    theme = t === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    if (themeToggle) {
      themeToggle.textContent = theme === 'light' ? '🌙 暗色' : '☀ 亮色';
      themeToggle.title = theme === 'light' ? '切换到暗色模式' : '切换到亮色模式';
      themeToggle.setAttribute('aria-label', themeToggle.title);
    }
    try {
      const d = view.contentDocument;
      if (d) d.documentElement.dataset.theme = theme;
    } catch (e) { }
  }
  applyTheme(theme);
  themeToggle.onclick = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    localStorage.setItem('xiao_theme', next);
    applyTheme(next);
  };
  window.addEventListener('storage', (e) => {
    if (e.key === 'xiao_theme') applyTheme(e.newValue === 'light' ? 'light' : 'dark');
  });
  async function tick() {
    try {
      const r = await fetch('/api/status', { cache: 'no-store' });
      const d = await r.json();
      const x = d.xiao || {};
      document.getElementById('dot').className = 'on';
      document.getElementById('where').innerHTML = '位置 <b>' + (x.place || '?') + '</b> ｜ 在干 <b>' + (x.word || '?') + '</b>';
    } catch { document.getElementById('dot').className = ''; }
  }
  tick(); setInterval(tick, 5000);
</script>
</body></html>`;
}
