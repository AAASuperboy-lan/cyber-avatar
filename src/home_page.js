// 🏠 "家"页（2026-11-08 爸爸：单开一页显示模拟的家，用不同颜色圆点标记每个人实时位置）
//
// 用一张俯视平面图：卧室 / 客厅 / 书房 / 阳台 / 厨房 / 门口
// 三个人各一个颜色点：
//   母亲  粉  女儿  浅蓝  爸爸  金
// 位置来自 data/bridge/status.json 的 place 字段（会随说话和作息自己变）
export function homeHtml() {
  return `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>家</title>
<style>
  html,body{margin:0;height:100%;background:#0a0d12;color:#dfe6ee;overflow:hidden;
    font:14px/1.6 "Microsoft YaHei",system-ui,sans-serif}
  header{position:fixed;top:0;left:0;right:0;display:flex;gap:10px;align-items:center;
    padding:10px 14px;background:linear-gradient(#0a0d12 60%,transparent);z-index:5}
  header b{font-size:16px}
  header .st{font-size:12px;color:#7d8b9c;margin-left:auto}
  canvas{display:block;width:100vw;height:100vh}
  #who{position:fixed;bottom:10px;left:0;right:0;display:flex;gap:18px;justify-content:center;
    font-size:12px;color:#8b98a8;flex-wrap:wrap;padding:0 14px}
  #who i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px}
</style></head><body>
<header><b>家</b><span class="st" id="st">载入中…</span></header>
<canvas id="cv"></canvas>
<div id="who">
  <span><i style="background:#ff9ec4"></i>母亲</span>
  <span><i style="background:#9ecbff"></i>女儿</span>
  <span><i style="background:#ffd479"></i>父亲</span>
</div>
<script>
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
const st = document.getElementById('st');
let W = 0, H = 0, DPR = 1;

// 房间：x,y,w,h 用 0~1 的比例
const ROOMS = [
  { name: '主卧', x: 0.03, y: 0.07, w: 0.28, h: 0.34 },
  { name: '书房', x: 0.33, y: 0.07, w: 0.28, h: 0.34 },
  { name: '客厅', x: 0.63, y: 0.07, w: 0.34, h: 0.34 },
  { name: '小卧', x: 0.03, y: 0.45, w: 0.28, h: 0.29 },
  { name: '浴室', x: 0.33, y: 0.45, w: 0.24, h: 0.29 },
  { name: '厨房', x: 0.59, y: 0.45, w: 0.19, h: 0.29 },
  { name: '阳台', x: 0.80, y: 0.45, w: 0.17, h: 0.29 },
];
// 屋外（门口）

// 2026-11-14：底部控制条（三个人 × 六个地点，点一下就挪过去）
const PLACES = ['主卧', '小卧', '书房', '客厅', '浴室', '厨房', '阳台', '门口'];
let CTRL = null;
function mountCtrl() {
  if (CTRL) return;
  CTRL = document.createElement('div');
  CTRL.id = 'placeBar';
  CTRL.style.cssText = 'position:fixed;left:0;right:0;bottom:0;padding:10px 12px;'
    + 'background:rgba(11,15,20,.94);border-top:1px solid #1e2730;font:12px/1.5 "Microsoft YaHei",sans-serif;'
    + 'color:#9fb0c4;display:flex;flex-direction:column;gap:6px;z-index:9';
  document.body.appendChild(CTRL);
}

function buildBar() {
  mountCtrl();
  CTRL.innerHTML = '';
  for (const [key, label] of [['ming', '我'], ['xiao', '女儿'], ['dad', '父亲']]) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;align-items:center';
    const t = document.createElement('span');
    t.textContent = label;
    t.style.cssText = 'width:26px;color:#cfdae6';
    row.appendChild(t);
    for (const p of PLACES) {
      const b = document.createElement('button');
      b.textContent = p;
      b.style.cssText = 'padding:3px 8px;border-radius:6px;border:1px solid #26313d;'
        + 'background:#131a22;color:#9fb0c4;font-size:12px;cursor:pointer';
      b.onclick = async () => {
        try {
          await fetch('/api/status/set', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ who: key, place: p, placeWhy: '手动', placeManual: key === 'dad' }),
          });
          await refresh();
          flash(b);
        } catch (e) { /* 忽略 */ }
      };
      row.appendChild(b);
    }
    CTRL.appendChild(row);
  }
}
function flash(b) {
  const old = b.style.background;
  b.style.background = '#2b6f8f';
  setTimeout(() => { b.style.background = old; }, 300);
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', buildBar);
} else {
  buildBar();
}

const OUT = { name: '门口', x: 0.045, y: 0.935, w: 0.16, h: 0.05 };

// 地点 → 房间
const MAP = {
  床上: '主卧', 房里: '主卧', 卧室: '主卧', 主卧: '主卧',
  小卧: '小卧', 她屋: '小卧',
  桌前: '书房', 书房: '书房', 客厅: '客厅', 浴室: '浴室', 洗澡: '浴室',
  窗边: '阳台', 阳台: '阳台', 厨房: '厨房', 做饭: '厨房',
  门口: '门口', 外面: '门口',
};

const DOTPOS = {};      // key -> {cx, cy}
let dragging = null;    // { key, x, y }
const COLOR = { ming: '#ff9ec4', xiao: '#9ecbff', dad: '#ffd479' };
const LABEL = { ming: '母亲', xiao: '女儿', dad: '父亲' };

// 🛋 家具：房间名 → 物件（x,y,w,h 都是房间内的 0~1 比例）
const FURNITURE = {
  主卧: [
    { t: 'bed', x: 0.12, y: 0.34, w: 0.56, h: 0.46 },
    { t: 'cabinet', x: 0.76, y: 0.10, w: 0.18, h: 0.26 },
    { t: 'lamp', x: 0.78, y: 0.66, w: 0.12, h: 0.12 },
  ],
  书房: [
    { t: 'desk', x: 0.10, y: 0.14, w: 0.52, h: 0.26 },
    { t: 'chair', x: 0.28, y: 0.46, w: 0.16, h: 0.14 },
    { t: 'shelf', x: 0.70, y: 0.12, w: 0.20, h: 0.52 },
    { t: 'lamp', x: 0.14, y: 0.44, w: 0.10, h: 0.10 },
    { t: 'plant', x: 0.10, y: 0.62, w: 0.14, h: 0.18 },
  ],
  客厅: [
    { t: 'sofa', x: 0.10, y: 0.56, w: 0.44, h: 0.22 },
    { t: 'table', x: 0.28, y: 0.26, w: 0.30, h: 0.18 },
    { t: 'tv', x: 0.64, y: 0.10, w: 0.26, h: 0.10 },
  ],
  小卧: [
    { t: 'bed', x: 0.10, y: 0.42, w: 0.48, h: 0.40 },
    { t: 'desk', x: 0.62, y: 0.12, w: 0.32, h: 0.22 },
    { t: 'chair', x: 0.70, y: 0.40, w: 0.16, h: 0.14 },
    { t: 'shelf', x: 0.10, y: 0.10, w: 0.20, h: 0.22 },
  ],
  浴室: [
    { t: 'sink', x: 0.10, y: 0.12, w: 0.34, h: 0.16 },
    { t: 'tub', x: 0.10, y: 0.40, w: 0.34, h: 0.46 },
    { t: 'plant', x: 0.64, y: 0.16, w: 0.16, h: 0.22 },
  ],
  厨房: [
    { t: 'counter', x: 0.10, y: 0.12, w: 0.78, h: 0.16 },
    { t: 'sink', x: 0.16, y: 0.42, w: 0.22, h: 0.14 },
  ],
  阳台: [
    { t: 'plant', x: 0.16, y: 0.18, w: 0.20, h: 0.28 },
    { t: 'chair', x: 0.54, y: 0.50, w: 0.20, h: 0.16 },
  ],
};

// 把家具画成一个朴素的小方块 + 一点细节（不追求好看，先能认出是什么）
function drawFurniture(cx, cy, cw, ch, f) {
  const x = cx + f.x * cw, y = cy + f.y * ch;
  const w = f.w * cw, h = f.h * ch;
  const styles = {
    bed:     ['#2a3446', '#3b4a63'],
    cabinet: ['#2b3038', '#3a4250'],
    lamp:    ['#4a4426', '#6d6336'],
    desk:    ['#33302a', '#4a443a'],
    chair:   ['#2f2b26', '#464037'],
    shelf:   ['#2c3038', '#3d4450'],
    sofa:    ['#2c3946', '#3e5064'],
    table:   ['#332e28', '#4a423a'],
    tv:      ['#1b2027', '#2a323d'],
    plant:   ['#1f3324', '#2f4c36'],
    counter: ['#2e2e33', '#43434a'],
    sink:    ['#26323a', '#38474f'],
    tub:     ['#22303c', '#324654'],
  };
  const [fill, edge] = styles[f.t] || ['#2a303a', '#3a4450'];
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, 4); else ctx.rect(x, y, w, h);
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = edge; ctx.lineWidth = 1; ctx.stroke();
  if (f.t === 'bed') {   // 枕头
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x + w * 0.06, y + h * 0.08, w * 0.26, h * 0.28, 3);
    else ctx.rect(x + w * 0.06, y + h * 0.08, w * 0.26, h * 0.28);
    ctx.fillStyle = '#4a5468'; ctx.fill();
  }
  if (f.t === 'sofa') {  // 靠背
    ctx.fillStyle = '#46596e';
    ctx.fillRect(x, y, w, h * 0.28);
  }
  if (f.t === 'desk' || f.t === 'table') { // 桌面高光
    ctx.fillStyle = 'rgba(255,255,255,.05)';
    ctx.fillRect(x + 2, y + 2, w - 4, h * 0.35);
  }
}
let S = null;
// 身上最主要的那件（外套 > 上衣 > 下身）
// 🐟 2026-12-05：衣柜加了「无」，空槽不能再当成一件衣服显示出来
function gearNone(v) { return !v || /^(无|不穿|未穿|—|—（.*）)$/.test(String(v)); }
function clothesOf(p) {
  const g = (p && p.gear) || {};
  return [g.外套, g.上衣, g.下身].filter((v) => !gearNone(v))[0] || '';
}
function gearLineOf(p) {
  const g = (p && p.gear) || {};
  const keys = ['外套','上衣','下身','鞋','配饰'];
  return keys.filter((k) => !gearNone(g[k])).map((k) => g[k]).join('·');
}

function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth; H = window.innerHeight;
  cv.width = Math.floor(W * DPR); cv.height = Math.floor(H * DPR);
  cv.style.width = W + 'px'; cv.style.height = H + 'px';
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener('resize', resize);

function roomRect(r) {
  const padX = W * 0.02, padTop = 48, padBottom = 40;
  const w = W - padX * 2, h = H - padTop - padBottom;
  return { x: padX + r.x * w, y: padTop + r.y * h, w: r.w * w, h: r.h * h };
}

function draw() {
  try { drawInner(); } catch (e) {
    console.error(e);
    try {
      ctx.fillStyle = '#e0533a';
      ctx.font = '14px sans-serif';
      ctx.fillText('画点出错: ' + e.message, 16, 28);
    } catch { /* ignore */ }
  }
}

function drawInner() {
  ctx.fillStyle = '#0a0d12';
  ctx.fillRect(0, 0, W, H);

  for (const r of ROOMS.concat([OUT])) {
    const q = roomRect(r);
    const outside = r.name === '门口';
    ctx.fillStyle = outside ? 'rgba(255,255,255,0.02)' : 'rgba(255,255,255,0.035)';
    ctx.strokeStyle = outside ? 'rgba(140,160,190,0.25)' : 'rgba(120,150,190,0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(q.x, q.y, q.w, q.h, 10) : ctx.rect(q.x, q.y, q.w, q.h);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(150,170,195,0.55)';
    ctx.font = '12px "Microsoft YaHei",sans-serif';
    ctx.fillText(r.name, q.x + 10, q.y + 20);
    // 家具
    const fs2 = FURNITURE[r.name];
    if (fs2) for (const f of fs2) drawFurniture(q.x, q.y, q.w, q.h, f);
  }

  if (!S) return;
  const groups = {};
  const people = [
    ['ming', S.ming], ['xiao', S.xiao], ['dad', S.dad],
  ];
  const pulse = (Date.now() % 2000) / 2000;   // 0~1 呼吸
  for (const [key, p] of people) {
    if (!p) continue;
    // 2026-12-07：院子叫「潮庭」，2D 图上放在门口那块（点上的字还是照 place 显示）
    const pl = String(p.place || '');
    const roomName = MAP[pl] || (/潮庭|院子/.test(pl) ? '门口' : '客厅');
    const room = ROOMS.concat([OUT]).find((r) => r.name === roomName) || ROOMS[2];
    const q = roomRect(room);
    const g = (groups[room.name] = groups[room.name] || { n: 0 });
    const idx = g.n++;
    const baseX = q.x + q.w / 2 + (idx - (people.length - 1) / 2) * 46;
    const baseY = q.y + q.h / 2;
    const held = dragging && dragging.key === key;
    const cx = held ? dragging.x : baseX;
    const cy = held ? dragging.y : baseY;
    DOTPOS[key] = { cx, cy };
    // 呼吸光圈
    ctx.beginPath();
    ctx.fillStyle = COLOR[key] + (key === "ming" ? "22" : "18");
    ctx.arc(cx, cy, 18 + pulse * 6, 0, Math.PI * 2);
    ctx.fill();
    // 主点
    ctx.beginPath();
    ctx.fillStyle = COLOR[key];
    ctx.arc(cx, cy, 8, 0, Math.PI * 2);
    ctx.fill();
    // 名字
    ctx.fillStyle = 'rgba(235,242,250,0.95)';
    ctx.font = 'bold 12px "Microsoft YaHei",sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(LABEL[key], cx, cy - 16);
    // 位置 + 衣着（两行小字）
    ctx.fillStyle = 'rgba(160,180,205,0.9)';
    ctx.font = '11px "Microsoft YaHei",sans-serif';
    ctx.fillText(String(p.place || ""), cx, cy + 22);
    const c1 = clothesOf(p);
    if (c1) {
      ctx.fillStyle = 'rgba(130,150,175,0.85)';
      ctx.fillText(c1.length > 10 ? c1.slice(0, 10) : c1, cx, cy + 36);
    }
    ctx.textAlign = 'start';
  }

  requestAnimationFrame(draw);
}

// 🖱 拖动光点改位置（2026-11-14 父亲：我的位置靠我自己来设定）
function nearestDot(x, y) {
  let best = null, bd = 26;
  for (const [k, p] of Object.entries(DOTPOS)) {
    const d = Math.hypot(p.cx - x, p.cy - y);
    if (d < bd) { bd = d; best = k; }
  }
  return best;
}
function localXY(e) {
  const r = cv.getBoundingClientRect();
  const t = e.touches ? e.touches[0] : e;
  return { x: t.clientX - r.left, y: t.clientY - r.top };
}
function roomAt(x, y) {
  for (const r of ROOMS) {
    const q = roomRect(r);
    if (x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h) return r.name;
  }
  return null;
}
async function commitDrop() {
  if (!dragging) return;
  const key = dragging.key;
  const room = roomAt(dragging.x, dragging.y);
  dragging = null;
  if (!room) return;
  try {
    await fetch('/api/status/set', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ who: key, place: room, placeWhy: '手动拖的', placeManual: true }),
    });
    await pull();
  } catch (e) { /* 忽略 */ }
}
cv.addEventListener('mousedown', (e) => {
  const { x, y } = localXY(e);
  const k = nearestDot(x, y);
  if (k) { dragging = { key: k, x, y }; e.preventDefault(); }
});
cv.addEventListener('mousemove', (e) => {
  if (!dragging) return;
  const { x, y } = localXY(e);
  dragging.x = x; dragging.y = y;
});
window.addEventListener('mouseup', commitDrop);
cv.addEventListener('touchstart', (e) => {
  const { x, y } = localXY(e);
  const k = nearestDot(x, y);
  if (k) { dragging = { key: k, x, y }; e.preventDefault(); }
}, { passive: false });
cv.addEventListener('touchmove', (e) => {
  if (!dragging) return;
  const { x, y } = localXY(e);
  dragging.x = x; dragging.y = y;
  e.preventDefault();
}, { passive: false });
cv.addEventListener('touchend', commitDrop);


async function pull() {
  try {
    const r = await fetch('/api/status', { cache: 'no-store' });
    const j = await r.json();
    S = j; try { draw(); } catch (e) { console.error(e); }
    const parts = [];
    if (j.ming) parts.push('母亲在' + j.ming.place + '（' + gearLineOf(j.ming) + '）');
    if (j.xiao) parts.push('女儿在' + j.xiao.place + '（' + gearLineOf(j.xiao) + '）');
    if (j.dad) parts.push('父亲在' + j.dad.place);
    st.textContent = parts.join(' ｜ ') + '　' + new Date().toLocaleTimeString('zh-CN').slice(0, 5);
  } catch (e) { st.textContent = '断线，重试中'; }
}

resize();
pull(); setInterval(pull, 2000);
draw();
</script></body></html>`;
}
