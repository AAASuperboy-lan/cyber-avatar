// 🛰 2026-12-21 父亲：「能不能让我在屋外也能遥控自己的光标位置？」
// 手机/外面打开这张平面图，点哪儿 —— 3D 家里“父亲”的黄色光标就落到哪儿。
// 落点会存进 data/status.json（dad.x / dad.z / remoteAt），3D 家页面下一次轮询就会跟上。
import { HOUSE_MAP } from './house_map.js';

export function cursorPage() {
  // 手机屏上要看得清：不画整片 34×28 的院子，只取房子周围 24×18 的一块；
  // 落点仍可写进整个 GARDEN（-12~22 / -9~19）。
  const G = HOUSE_MAP.garden, SC = 20;
  const VIEW = { x: -8, z: -4, w: 24, d: 18 };
  const W = VIEW.w * SC, H = VIEW.d * SC;
  const X = (x) => ((x - VIEW.x) * SC).toFixed(1);
  const Z = (z) => ((z - VIEW.z) * SC).toFixed(1);
  const rooms = HOUSE_MAP.rooms.map((r) =>
    `<rect x="${X(r.x)}" y="${Z(r.z)}" width="${(r.w * SC).toFixed(1)}" height="${(r.d * SC).toFixed(1)}" rx="4" fill="rgba(122,176,216,.13)" stroke="#4b6a86" stroke-width="1.5"/>`
    + `<text x="${X(r.x + r.w / 2)}" y="${Z(r.z + r.d / 2 + 0.25)}" text-anchor="middle" fill="#a9c8e6" font-size="12" font-family="Microsoft YaHei,sans-serif">${r.name}</text>`
  ).join('');
  const P = HOUSE_MAP.porch;
  const porch = `<rect x="${X(P.x)}" y="${Z(P.z)}" width="${(P.w * SC).toFixed(1)}" height="${(P.d * SC).toFixed(1)}" rx="4" fill="rgba(255,209,102,.10)" stroke="#806a3a" stroke-width="1.2"/>`
    + `<text x="${X(P.x + P.w / 2)}" y="${Z(P.z + P.d / 2 + 0.25)}" text-anchor="middle" fill="#c9b27f" font-size="11" font-family="Microsoft YaHei,sans-serif">门口</text>`;
  const spotBtns = HOUSE_MAP.spots.map((s) =>
    `<button class="spot" data-x="${s.x}" data-z="${s.z}">${s.name}</button>`
  ).join('');
  const mapJson = JSON.stringify({ rooms: HOUSE_MAP.rooms, porch: P, garden: G, view: VIEW });
  return `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>遥控 · 我的光标</title>
<style>
  :root{--bg:#0b1016;--card:#111a23;--line:#26333f;--txt:#cfe0f2;--dim:#8fa3b8;--acc:#4fd18b;--gold:#ffd166}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--txt);font:14px/1.7 "Microsoft YaHei",sans-serif;padding:14px}
  .box{max-width:760px;margin:0 auto}
  h1{font-size:17px;margin:0 0 2px}
  .sub{color:var(--dim);font-size:12px;margin-bottom:10px}
  .meta{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:8px 12px;margin-bottom:8px;font-size:12px;color:#a9bfd4}
  .meta b{color:var(--gold)}
  .spots{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px}
  .spot{cursor:pointer;border:1px solid var(--line);background:#131d27;color:#a9c6e2;border-radius:8px;padding:6px 11px;font:12px "Microsoft YaHei",sans-serif}
  .spot:active{border-color:var(--acc);color:var(--acc)}
  svg{display:block;width:100%;height:auto;border:1px solid var(--line);border-radius:12px;background:#16241c;touch-action:none}
  #msg{margin-top:8px;color:var(--dim);font-size:12px;min-height:20px}
  #msg.ok{color:#8fe0b5}
  .foot{margin-top:10px;font-size:12px;color:#6f8296}
  a{color:#7fb3e0;text-decoration:none}
</style></head><body>
<div class="box">
  <h1>遥控 · 我的光标</h1>
  <div class="sub">点地图上任意位置：屋里、门口、院子都行。我的黄色光标就落到那儿。</div>
  <div class="meta" id="meta">正在读位置…</div>
  <div class="spots">${spotBtns}</div>
  <svg id="map" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${W}" height="${H}" fill="#16241c"/>
    <rect x="${X(G.x)}" y="${Z(G.z)}" width="${(G.w * SC).toFixed(1)}" height="${(G.d * SC).toFixed(1)}" rx="16" fill="none" stroke="#2e4a3a" stroke-width="2" stroke-dasharray="7 5"/>
    ${rooms}
    ${porch}
    <g id="meG" style="display:none">
      <circle r="11" fill="rgba(255,209,102,.18)"/>
      <circle r="5.5" fill="#ffd166" stroke="#0b1016" stroke-width="2"/>
      <text y="-13" text-anchor="middle" fill="#ffd166" font-size="12" font-family="Microsoft YaHei,sans-serif">我</text>
    </g>
  </svg>
  <div id="msg"></div>
  <div class="foot"><a id="homeLink" href="/home">回 3D 家看看</a>　·　这个页面可以加在手机桌面，出门也能开</div>
</div>
<script>
var MAP = ${mapJson};
var SC = 20, GX = MAP.view.x, GZ = MAP.view.z, W = MAP.view.w * SC, H = MAP.view.d * SC;
var svg = document.getElementById('map'), msgEl = document.getElementById('msg'), meta = document.getElementById('meta'), meG = document.getElementById('meG');
var me = { x: null, z: null };
function inside(r, x, z) { return x >= r.x && x <= r.x + r.w && z >= r.z && z <= r.z + r.d; }
function placeOf(x, z) {
  for (var i = 0; i < MAP.rooms.length; i++) if (inside(MAP.rooms[i], x, z)) return MAP.rooms[i].name;
  if (inside(MAP.garden, x, z)) return '潮庭';
  return '';
}
function fallback(place) {
  for (var i = 0; i < MAP.rooms.length; i++) if (MAP.rooms[i].name === place) {
    var r = MAP.rooms[i]; return [r.x + r.w / 2, r.z + r.d / 2];
  }
  if (place === '门口') return [-0.4, 4.6];
  if (place === '潮庭') return [10.1, 12.3];
  return [9.6, 2.9];
}
function drawMe(x, z) {
  me.x = x; me.z = z;
  meG.style.display = '';
  meG.setAttribute('transform', 'translate(' + ((x - GX) * SC).toFixed(1) + ',' + ((z - GZ) * SC).toFixed(1) + ')');
}
function say(t, ok) { msgEl.textContent = t || ''; msgEl.className = ok ? 'ok' : ''; }
function send(x, z) {
  if (!placeOf(x, z)) { say('出院子了，点院墙里面', false); return; }
  var p = placeOf(x, z);
  drawMe(x, z);
  say('正在遥控…', true);
  fetch('/api/dad/cursor', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ x: x, z: z }) })
    .then(function (r) { return r.json(); })
    .then(function (j) {
      if (!j || !j.ok) { say((j && j.error) || '没成功', false); return; }
      drawMe(j.x, j.z);
      say('已遥控：' + (j.place || p) + ' · ' + Number(j.x).toFixed(1) + ', ' + Number(j.z).toFixed(1), true);
    }).catch(function () { say('连不上家里的服务', false); });
}
function tap(e) {
  var r = svg.getBoundingClientRect();
  var vx = (e.clientX - r.left) * W / r.width, vz = (e.clientY - r.top) * H / r.height;
  var x = vx / SC + GX, z = vz / SC + GZ;
  if (e.cancelable) e.preventDefault();
  send(Math.round(x * 100) / 100, Math.round(z * 100) / 100);
}
svg.addEventListener('pointerdown', tap);
Array.prototype.forEach.call(document.querySelectorAll('.spot'), function (b) {
  b.onclick = function () { send(Number(b.getAttribute('data-x')), Number(b.getAttribute('data-z'))); };
});
function pull() {
  fetch('/api/status', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (j) {
    var d = (j && j.dad) || {};
    if (typeof d.x === 'number' && typeof d.z === 'number') drawMe(d.x, d.z);
    else if (d.place) { var s = fallback(d.place); drawMe(s[0], s[1]); }
    var m = (j && j.ming) || {}, x2 = (j && j.xiao) || {};
    meta.innerHTML = '母亲：' + (m.place || '—') + '　·　女儿：' + (x2.place || '—') + '　·　<b>我：' + (d.place || '—') + '</b>'
      + (typeof d.x === 'number' ? '（' + Number(d.x).toFixed(1) + ', ' + Number(d.z).toFixed(1) + '）' : '（还没坐标）');
  }).catch(function () { meta.textContent = '读不到家里的状态'; });
}
pull();
setInterval(pull, 2500);
(function () {
  try {
    var pin = new URLSearchParams(location.search).get('pin') || '';
    if (pin) document.getElementById('homeLink').href = '/home?pin=' + encodeURIComponent(pin);
  } catch (e) {}
})();
</script>
</body></html>`;
}
