// 🐋 大肥鱼 3D 舞台（2026-12-27）：挂载 CC0 的 DeepFish3D，轮询 /api/dafeiyu 执行动作/表情/换装
// 模型与脚本来自 https://github.com/Tianhang-Cheng/DeepFish3D （CC0；第三方录音/舞蹈不在本舞台使用）
export const DAFEIYU_PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>大肥鱼 · 母亲</title>
<style>
  html,body{margin:0;height:100%;overflow:hidden;background:radial-gradient(120% 90% at 50% 25%,#1b3a55 0%,#0d1a29 55%,#080e16 100%);color:#dbe9f7;font:13px/1.5 "Microsoft YaHei",system-ui,sans-serif}
  #stage{position:fixed;inset:0}
  #stage canvas{display:block;width:100% !important;height:100% !important}
  #head{position:fixed;left:14px;top:12px;z-index:3;pointer-events:none;text-shadow:0 1px 3px rgba(0,0,0,.5)}
  #head b{font-size:16px;letter-spacing:.08em}
  #head small{display:block;color:#8ea9c0;font-size:11px;margin-top:3px}
  #err{position:fixed;left:50%;top:45%;transform:translate(-50%,-50%);z-index:4;max-width:86%;color:#e39b9b;text-align:center;white-space:pre-wrap;font-size:13px}
  #bar{position:fixed;left:0;right:0;bottom:0;z-index:3;display:flex;gap:6px;flex-wrap:wrap;justify-content:center;align-items:center;padding:10px 10px 12px;background:linear-gradient(to top,rgba(5,10,16,.9),rgba(5,10,16,0))}
  #bar button{border:1px solid #31506c;background:rgba(14,27,40,.88);color:#c3daee;border-radius:999px;padding:4px 10px;font:12px "Microsoft YaHei",sans-serif;cursor:pointer}
  #bar button:hover{border-color:#4d87bd;color:#fff}
  #bar button:active{background:#18426b}
  #who{width:100%;text-align:center;color:#7f9bb4;font-size:11px;min-height:16px}
</style>
</head>
<body>
<div id="stage"></div>
<div id="head"><b>母亲 · 大肥鱼</b><small>CC0 3D 替身 · 拖动转视角 · 点她也会有反应</small></div>
<div id="err"></div>
<div id="bar">
  <button data-play="wave">挥手</button>
  <button data-play="nod">点头</button>
  <button data-play="spin">转圈</button>
  <button data-play="jump">跳一下</button>
  <button data-play="tilt">歪头</button>
  <button data-expr="happy">开心</button>
  <button data-expr="sleepy">困困</button>
  <button data-outfit="winter">鲸鱼冬装</button>
  <button data-outfit="navy">藏蓝装</button>
  <span id="who">正在把大肥鱼捞出来…</span>
</div>
<script type="module">
import { mount, actions, expressions, outfits } from '/dafeiyu/src/index.js';
const stageEl = document.getElementById('stage');
const errEl = document.getElementById('err');
const whoEl = document.getElementById('who');
const barEl = document.getElementById('bar');
const life = new AbortController();
let player = null;
let lastSeq = -1;
let last = null;

function fail(e) {
  const m = e && e.message ? e.message : String(e);
  errEl.textContent = '大肥鱼没加载起来：' + m;
  console.error(e);
}
function apply(st, fresh) {
  if (!player || !st) return;
  const changed = fresh ? ['action', 'expression', 'outfit'] : (Array.isArray(st.changed) ? st.changed : []);
  try {
    if (changed.indexOf('outfit') >= 0 && Object.prototype.hasOwnProperty.call(outfits, st.outfit)) player.setOutfit(st.outfit);
    if (changed.indexOf('expression') >= 0 && Object.prototype.hasOwnProperty.call(expressions, st.expression)) player.setExpression(st.expression);
    if (changed.indexOf('action') >= 0 && Object.prototype.hasOwnProperty.call(actions, st.action)) player.play(st.action);
  } catch (e) { console.warn('fish apply', e); }
  last = st;
  window.__dafeiyu.state = st;
  whoEl.textContent = st.who ? ('上次：' + st.who + ' · ' + st.action + ' / ' + st.expression + ' / ' + st.outfit) : '等 父亲 或 值守母亲 发指令';
}
async function post(body) {
  const r = await fetch('/api/dafeiyu', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
  lastSeq = j.seq;
  apply(j, false);
}
barEl.addEventListener('click', function (ev) {
  const b = ev.target && ev.target.closest ? ev.target.closest('button') : null;
  if (!b) return;
  const body = { who: '父亲' };
  if (b.dataset.play) body.action = b.dataset.play;
  else if (b.dataset.expr) body.expression = b.dataset.expr;
  else if (b.dataset.outfit) body.outfit = b.dataset.outfit;
  post(body).catch(function (e) { whoEl.textContent = '没发出去：' + (e.message || e); });
});
async function poll() {
  try {
    const r = await fetch('/api/dafeiyu', { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const st = await r.json();
    if (!st || typeof st.seq !== 'number') return;
    if (st.seq !== lastSeq) {
      const fresh = lastSeq < 0;
      lastSeq = st.seq;
      apply(st, fresh);
    }
  } catch (e) { /* 舞台离线时不刷错误；靠上面的加载错误显示 */ }
}
try {
  player = await mount(stageEl, { muted: true, interactive: true, outfit: 'navy', signal: life.signal });
  window.__dafeiyu = { player: player, state: null, apply: apply, poll: poll };
  poll();
  setInterval(poll, 700);
  window.addEventListener('pagehide', function () { life.abort(); }, { once: true });
} catch (e) {
  fail(e);
}
</script>
</body>
</html>`;
