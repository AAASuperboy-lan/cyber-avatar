// ⭐ 星图页面 v2：3D + 遗忘曲线（亮度/大小随时间衰减）+ 重要性分层
// 纯 canvas 3D，零依赖、不联网、不引 CDN
export function starmapHtml() {
  return `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>记忆星图</title>
<style>
  html,body{margin:0;height:100%;background:#04060b;color:#dfe6ee;overflow:hidden;
    font:14px/1.6 "Microsoft YaHei",system-ui,sans-serif}
  header{position:fixed;top:0;left:0;right:0;display:flex;gap:8px;align-items:center;flex-wrap:wrap;
    padding:10px 14px;background:linear-gradient(#04060b 65%,transparent);z-index:5}
  header .t{font-size:15px;font-weight:600;margin-right:6px}
  header button{background:#101826;border:1px solid #22303f;color:#cfd8e3;border-radius:999px;
    padding:5px 12px;font:13px inherit;cursor:pointer}
  header button.on{background:#17406b;border-color:#2f7ac0;color:#dcf0ff}
  header .stat{font-size:12px;color:#78879a;margin-left:auto}
  canvas{display:block;width:100vw;height:100vh;cursor:grab}
  canvas.drag{cursor:grabbing}
  #tip{position:fixed;pointer-events:none;max-width:430px;padding:9px 11px;border-radius:10px;
    background:rgba(8,13,20,.95);border:1px solid #22303f;font-size:13px;line-height:1.55;
    display:none;z-index:9;white-space:pre-wrap}
  #tip b{color:#8ec5ff;font-weight:600}
  #legend{position:fixed;bottom:8px;left:0;right:0;display:flex;gap:16px;flex-wrap:wrap;
    padding:0 14px;font-size:12px;color:#64748b}
  #legend span{display:inline-flex;align-items:center;gap:5px}
  .dot{width:8px;height:8px;border-radius:50%;display:inline-block}
  #legend span{cursor:pointer;user-select:none;transition:opacity .15s}
  #legend span.off{opacity:.28;text-decoration:line-through}
  #q{background:#0e141c;border:1px solid #22303f;color:#cfd8e3;border-radius:999px;
    padding:4px 12px;font:13px inherit;outline:none;width:120px}
  #q:focus{border-color:#2f7ac0;width:190px}
</style></head><body>
<header>
  <span class="t">记忆星图</span>
  <button id="b-tree" class="on">树状</button>
  <button id="b-map">星图</button>
  <input id="q" placeholder="搜记忆…" autocomplete="off">
  <span class="stat" id="stat">载入中…</span>
</header>
<canvas id="cv"></canvas>
<div id="tip"></div>
<div id="legend">
  <span data-kind="group_day"><i class="dot" style="background:#8ec5ff"></i>群日报</span>
  <span data-kind="diary"><i class="dot" style="background:#c69bff"></i>日记</span>
  <span data-kind="chat_session"><i class="dot" style="background:#ff9ec4"></i>私聊一场</span>
  <span data-kind="mind"><i class="dot" style="background:#ffd479"></i>心事</span>
  <span data-kind="dream"><i class="dot" style="background:#9ecbff"></i>梦</span>
  <span data-kind="dsh"><i class="dot" style="background:#a6e22e"></i>DSH 会话</span>
</div>
<script>
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
const tip = document.getElementById('tip');
const statEl = document.getElementById('stat');

let G = null;
let rot = { x: -0.35, y: 0.6 };
let zoom = 1, drag = null, pinned = null, hover = null;
let eye = 2.6, eyeTarget = 2.6;   // 相机离中心多远：越小越"在里面"
let W = 0, H = 0, DPR = 1;
let STAR = new Set();   // ⭐ 中心那批"恒星"（连得最多 + 靠中心）
const HIDDEN = new Set();   // 图例点掉的 kind（2026-12-20）
let QUERY = '';             // 搜索词（高亮对得上的，其余变暗）
let STAT_BASE = '';         // 顶部那行基础统计

function renderStat() {
  let s = STAT_BASE;
  if (QUERY && G && G.nodes) {
    const ql = QUERY.toLowerCase();
    const n = G.nodes.filter((x) => String(x.text || '').toLowerCase().includes(ql)
      || String(x.cluster || '').toLowerCase().includes(ql) || String(x.day || '').includes(QUERY)).length;
    s += ' ｜ 匹配 ' + n + ' 条';
  }
  statEl.textContent = s;
}

const COLOR = {
  diary: '#c69bff', daily: '#8ec5ff', person: '#6fe3c0',
  dad: '#ffd479', ming: '#ff9ec4', mama: '#ff9ec4', xiao: '#9ecbff',
  bili: '#ffb454',   // 🪐 B 站看过的：行星色（暖橙）
  // 🩹 2026-12-20：事件层的 kind 以前没配色，全落成灰蓝 —— 图例上的颜色根本对不上
  group_day: '#8ec5ff', chat_session: '#ff9ec4', mind: '#ffd479', dream: '#9ecbff',
  dsh: '#a6e22e',   // 🧰 DSH 工作台写进来的（2026-12-21）
};

function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth; H = window.innerHeight;
  cv.width = Math.floor(W * DPR); cv.height = Math.floor(H * DPR);
  cv.style.width = W + 'px'; cv.style.height = H + 'px';
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener('resize', resize);

const WHO = new URLSearchParams(location.search).get('who') || '';
if (WHO === 'xiao' || WHO === 'ming') {
  document.title = (WHO === 'xiao' ? '女儿' : '母亲') + '的记忆星图';
  const tt = document.querySelector('header .t'); if (tt) tt.textContent = (WHO === 'xiao' ? '女儿' : '母亲') + '的记忆星图';
}
async function load(name) {
  liveMap = name;
  statEl.textContent = '载入中…';
  const r = await fetch('/api/starmap/' + name + (WHO ? '?who=' + encodeURIComponent(WHO) : ''), { cache: 'no-store' });
  const j = await r.json();
  G = j;
  pinned = null; hover = null; zoom = 1; FOCUS = null;   // 换图时清掉聚焦
  const m = j.meta || {};
  let s = (m.name || name) + ' · ' + m.nodes + ' 颗星 · ' + m.links + ' 条连线';
  if (m.stats) s += ' ｜ 记得牢 ' + m.stats.fresh + '，快忘 ' + m.stats.fading;
  STAT_BASE = s; renderStat();

  // 🌳 2026-12-13 父亲：「星图还是看不懂，最好有树状延伸结构」
  //    树状布局：中心「记忆」→ 一根枝＝一个主题 → 枝上的点＝那件事（按时间从里往外长）。
  G._orig = (j.nodes || []).map((n) => [n.x, n.z]);
  applyMode();

  // ⭐ 谁是"恒星"：连得最多 + 离中心最近的那些（父亲 2026-11-16：中心那部分像恒星）
  try {
    const deg = new Map();
    for (const L of (j.links || [])) {
      const a = L.a != null ? L.a : L.source;
      const b = L.b != null ? L.b : L.target;
      deg.set(a, (deg.get(a) || 0) + 1);
      deg.set(b, (deg.get(b) || 0) + 1);
    }
    const ids = (j.nodes || []).map((n, i) => ({ i, d: deg.get(i) || 0, r: Math.hypot(n.x || 0, n.y || 0, n.z || 0) }));
    ids.sort((p, q) => (q.d - p.d) || (p.r - q.r));
    STAR = new Set(ids.slice(0, 24).map((x) => x.i));
  } catch { STAR = new Set(); }
}

// ---------------- 🌳 树状布局 ----------------
// 中心「记忆」；每个主题一根枝，角度按数量分（多的枝宽一点）；
// 枝上的点按时间从里往外排，连成一条链 —— 看起来就是"从主干伸出去的一条枝条"。
var TREE = null, TREE_MODE = true;
var FOCUS = null;            // 点中哪根枝：只亮这一根，其余淡掉
var BR_COL = ['#8ec5ff', '#c69bff', '#ff9ec4', '#ffd479', '#6fe3c0', '#ffb454', '#9ecbff', '#f0a5ff'];

function layoutTree(g) {
  // 🌳 2026-12-14 换成"径向层级树"（太阳辐射图那种）：
  //    中心 记忆 → 主题（第 1 圈）→ 月份（第 2 圈）→ 那件事（第 3 圈）
  //    同一条枝的角度按叶子数分配，事件按月均匀铺开；连线是平滑曲线，不再是珠子串。
  var nodes = (g && g.nodes) || [];
  var topics = {};
  for (var i = 0; i < nodes.length; i++) {
    var t = String(nodes[i].cluster || '其他');
    var mk = String(nodes[i].day || '').slice(0, 7) || '?';
    if (!topics[t]) topics[t] = { name: t, months: {}, list: [] };
    topics[t].months[mk] = topics[t].months[mk] || [];
    topics[t].months[mk].push(i);
    topics[t].list.push(i);
  }
  var keys = Object.keys(topics).sort(function (a, b) { return topics[b].list.length - topics[a].list.length; });
  var total = nodes.length || 1;
  var R1 = 0.24, R2 = 0.56, R3 = 0.95;
  var GAP = 0.55;                       // 主题之间的总空隙（弧度），按枝数分
  var usable = Math.PI * 2 - GAP;
  var a = -Math.PI / 2;
  var out = { topics: [], curves: [] };

  keys.forEach(function (k, ti) {
    var T = topics[k];
    var span = usable * (T.list.length / total);
    var t0 = a, t1 = a + span;
    var angT = (t0 + t1) / 2;
    var col = BR_COL[ti % BR_COL.length];
    var topicP = { x: Math.cos(angT) * R1, y: 0, z: Math.sin(angT) * R1 };
    var topic = { name: k, count: T.list.length, ang: angT, col: col, p: topicP, months: [], t0: t0, t1: t1, idxs: T.list };

    var mKeys = Object.keys(T.months).sort();
    var sub = span / mKeys.length;
    mKeys.forEach(function (mk, mi) {
      var m0 = t0 + sub * mi, m1 = m0 + sub;
      var angM = (m0 + m1) / 2;
      var idxs = T.months[mk].slice().sort(function (p, q) { return (nodes[p].t || 0) - (nodes[q].t || 0); });
      var mP = { x: Math.cos(angM) * R2, y: 0, z: Math.sin(angM) * R2 };
      topic.months.push({ key: mk, count: idxs.length, ang: angM, p: mP });
      out.curves.push({ a: topicP, b: mP, col: col, w: 1.5, topic: k });
      var n = idxs.length;
      idxs.forEach(function (idx, j) {
        var ang = n > 1 ? (m0 + sub * (j + 0.5) / n) : angM;
        var rr = R3 + ((j % 2) ? 0.012 : 0);
        nodes[idx]._br = k;
        nodes[idx].x = Math.cos(ang) * rr;
        nodes[idx].z = Math.sin(ang) * rr;
        nodes[idx].y = -(0.10 + Number(nodes[idx].imp || 0.4) * 0.16);   // 重要一点的高一点（还是很浅的立体）
        out.curves.push({ a: mP, b: { x: Math.cos(ang) * rr, y: nodes[idx].y, z: Math.sin(ang) * rr }, col: col, w: 0.55, topic: k, idx: idx });
      });
    });
    out.topics.push(topic);
    a = t1 + GAP / keys.length;
  });
  return out;
}

function applyMode() {
  if (!G || !G.nodes) return;
  if (!G._orig) G._orig = G.nodes.map(function (n) { return [n.x, n.z]; });
  if (TREE_MODE) {
    TREE = layoutTree(G);
    // 树状要"俯视"才像一棵树：默认从正上方看（还能拖动，只是起点是平的）
    // 几乎俯视：同心圈才是圆的（还留一点透视，事件高低看得出来）
    rot.x = -1.30; rot.y = 0.0;
    zoom = 0.86;
  } else {
    TREE = null;
    G.nodes.forEach(function (n, i) { n.x = G._orig[i][0]; n.z = G._orig[i][1]; n.y = 0; });
    rot.x = -0.35; rot.y = 0.6;
    zoom = 1;
  }
  try {
    document.getElementById('b-tree').classList.toggle('on', TREE_MODE);
    document.getElementById('b-map').classList.toggle('on', !TREE_MODE);
  } catch (e) { }
}

function project(n) {
  const x0 = n.x * Math.cos(rot.y) - n.z * Math.sin(rot.y);
  const z0 = n.x * Math.sin(rot.y) + n.z * Math.cos(rot.y);
  const y0 = n.y * Math.cos(rot.x) - z0 * Math.sin(rot.x);
  const z1 = n.y * Math.sin(rot.x) + z0 * Math.cos(rot.x);
  const R = Math.min(W, H) * 0.46 * zoom;
  const persp = eye / (eye + z1);
  return { sx: W / 2 + x0 * R * persp, sy: H / 2 + y0 * R * persp - 6, depth: z1, scale: persp };
}

function draw() {
  eye += (eyeTarget - eye) * 0.08;
  ctx.fillStyle = '#04060b';
  ctx.fillRect(0, 0, W, H);
  if (!G || !G.nodes) { requestAnimationFrame(draw); return; }

  const nodes = G.nodes;
  const proj = new Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) proj[i] = project(nodes[i]);

  const RR = Math.min(W, H) * 0.46 * zoom;
  if (!TREE) {
    ctx.strokeStyle = 'rgba(80,120,170,0.10)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(W / 2, H / 2 - 6, RR * 0.42, RR * 0.42, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 🌳 径向层级树：里面三圈（主题 / 月 / 事件），连线画成平滑曲线
  if (TREE && TREE.topics && TREE.topics.length) {
    const c0 = project({ x: 0, y: 0, z: 0 });
    const mid = (p, q, t) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, z: p.z + (q.z - p.z) * t });
    // 🌗 2026-12-20：每根枝铺一块很淡的扇形，结构能看出来；聚焦的那根亮一点
    for (let wi = 0; wi < TREE.topics.length; wi++) {
      const Tt = TREE.topics[wi];
      const rIn = 0.22, rOut = 1.0;
      ctx.beginPath();
      let first = true;
      for (let ai = 0; ai <= 10; ai++) {
        const ang = Tt.t0 + (Tt.t1 - Tt.t0) * (ai / 10);
        const pp = project({ x: Math.cos(ang) * rOut, y: 0, z: Math.sin(ang) * rOut });
        if (!pp) continue;
        if (first) { ctx.moveTo(pp.sx, pp.sy); first = false; } else ctx.lineTo(pp.sx, pp.sy);
      }
      for (let ai = 10; ai >= 0; ai--) {
        const ang = Tt.t0 + (Tt.t1 - Tt.t0) * (ai / 10);
        const pp = project({ x: Math.cos(ang) * rIn, y: 0, z: Math.sin(ang) * rIn });
        if (pp) ctx.lineTo(pp.sx, pp.sy);
      }
      ctx.closePath();
      const lit = (FOCUS === Tt.name);
      ctx.fillStyle = Tt.col + (lit ? '1e' : (FOCUS ? '06' : '10'));
      ctx.fill();
    }
    // 同心参考圈（俯视下是椭圆，用折线近似），让"第几层"看得出来
    [0.24, 0.56].forEach(function (rr, idx) {
      ctx.strokeStyle = idx === 0 ? 'rgba(255,233,176,0.16)' : 'rgba(140,180,230,0.14)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let k = 0; k <= 64; k++) {
        const ang = (k / 64) * Math.PI * 2;
        const pp = project({ x: Math.cos(ang) * rr, y: 0, z: Math.sin(ang) * rr });
        if (!pp) continue;
        if (k === 0) ctx.moveTo(pp.sx, pp.sy); else ctx.lineTo(pp.sx, pp.sy);
      }
      ctx.stroke();
    });
    // 主题节点（第 1 圈）和月份节点（第 2 圈）都画成小点，结构才立得住
    for (let ti = 0; ti < TREE.topics.length; ti++) {
      const T = TREE.topics[ti];
      const tp = project(T.p);
      if (tp) { ctx.fillStyle = T.col; ctx.beginPath(); ctx.arc(tp.sx, tp.sy, 2.6, 0, Math.PI * 2); ctx.fill(); }
      for (let mi = 0; mi < T.months.length; mi++) {
        const mp = project(T.months[mi].p);
        if (!mp) continue;
        ctx.fillStyle = T.col + 'cc';
        ctx.beginPath(); ctx.arc(mp.sx, mp.sy, 1.6, 0, Math.PI * 2); ctx.fill();
      }
    }
    for (let ci = 0; ci < TREE.curves.length; ci++) {
      const c = TREE.curves[ci];
      if (c.idx != null && HIDDEN.has(String(nodes[c.idx].kind || ''))) continue;   // 图例点掉的类别不画线
      const p1 = project(c.a), p2 = project(c.b);
      if (!p1 || !p2) continue;
      const cm = project(mid(c.a, c.b, 0.5));
      const dim = FOCUS && c.topic !== FOCUS;
      ctx.strokeStyle = c.col + (dim ? '12' : (c.w > 1 ? '77' : '44'));
      ctx.lineWidth = c.w;
      ctx.beginPath();
      ctx.moveTo(p1.sx, p1.sy);
      if (cm) ctx.quadraticCurveTo(cm.sx, cm.sy, p2.sx, p2.sy);
      else ctx.lineTo(p2.sx, p2.sy);
      ctx.stroke();
    }
    // 聚焦时把月份名字挂到第 2 圈上
    if (FOCUS) {
      const T = TREE.topics.find(function (t) { return t.name === FOCUS; });
      if (T) {
        ctx.font = '10px "Microsoft YaHei",sans-serif';
        ctx.textAlign = 'center';
        for (let mi = 0; mi < T.months.length; mi++) {
          const M = T.months[mi];
          const mp = project({ x: Math.cos(M.ang) * 0.50, y: 0, z: Math.sin(M.ang) * 0.50 });
          if (!mp) continue;
          const mm = Number(String(M.key).slice(5, 7)) || 0;
          ctx.fillStyle = 'rgba(4,6,11,0.7)';
          ctx.fillRect(mp.sx - 13, mp.sy - 9, 26, 12);
          ctx.fillStyle = T.col + 'dd';
          ctx.fillText(mm + '月', mp.sx, mp.sy);
        }
      }
    }
    // 中心
    if (c0) {
      ctx.fillStyle = '#ffe9b0';
      ctx.beginPath(); ctx.arc(c0.sx, c0.sy, 3.4, 0, Math.PI * 2); ctx.fill();
      ctx.font = '600 12px "Microsoft YaHei",sans-serif';
      ctx.textAlign = 'center';
      const tw2 = ctx.measureText('记忆').width;
      ctx.fillStyle = 'rgba(4,6,11,0.72)';
      ctx.fillRect(c0.sx - tw2 / 2 - 3, c0.sy + 6, tw2 + 6, 15);
      ctx.fillStyle = '#ffe9b0';
      ctx.fillText('记忆', c0.sx, c0.sy + 18);
    }
    // 主题名：写在外圈（撞了就往上/下挪，挤不下只留小点）
    ctx.font = '600 11px "Microsoft YaHei",sans-serif';
    const used = [];
    const hit = (b) => used.some((u) => !(b.x2 < u.x1 || b.x1 > u.x2 || b.y2 < u.y1 || b.y1 > u.y2));
    for (let bj = 0; bj < TREE.topics.length; bj++) {
      const T = TREE.topics[bj];
      if (FOCUS && T.name !== FOCUS) {   // 没聚焦到它：略过标签，只留小点
        const sp = project({ x: Math.cos(T.ang) * 1.06, y: 0, z: Math.sin(T.ang) * 1.06 });
        if (sp) { ctx.fillStyle = T.col + '55'; ctx.beginPath(); ctx.arc(sp.sx, sp.sy, 1.8, 0, Math.PI * 2); ctx.fill(); }
        continue;
      }
      const lp = project({ x: Math.cos(T.ang) * 1.06, y: 0, z: Math.sin(T.ang) * 1.06 });
      if (!lp) continue;
      T._sx = lp.sx; T._sy = lp.sy;
      const label = T.name + ' ' + T.count;
      const rightSide = Math.cos(T.ang) >= 0;
      const tw = ctx.measureText(label).width;
      let placed = false;
      for (const dy of [0, -14, 14, -28, 28, -42]) {
        const x0 = lp.sx + (rightSide ? 6 : -6 - tw);
        const ty = Math.max(74, Math.min(H - 26, lp.sy + dy));
        const box = { x1: x0 - 2, x2: x0 + tw + 2, y1: ty - 12, y2: ty + 3 };
        if (hit(box)) continue;
        used.push(box);
        ctx.textAlign = rightSide ? 'left' : 'right';
        ctx.fillStyle = 'rgba(4,6,11,0.80)';
        ctx.fillRect(box.x1, box.y1, box.x2 - box.x1, box.y2 - box.y1);
        ctx.fillStyle = T.col;
        ctx.fillText(label, x0, ty);
        placed = true;
        break;
      }
      if (!placed) {
        ctx.fillStyle = T.col;
        ctx.beginPath(); ctx.arc(lp.sx, lp.sy, 2, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  if (G.links && !TREE) {
    for (const [a, b, sim] of G.links) {
      const p1 = proj[a], p2 = proj[b];
      if (!p1 || !p2) continue;
      if (HIDDEN.has(String((nodes[a] || {}).kind || '')) || HIDDEN.has(String((nodes[b] || {}).kind || ''))) continue;   // 隐藏类别不画线
      if (TREE && nodes[a] && nodes[b] && nodes[a]._br !== nodes[b]._br) continue;   // 跨枝的线不画
      const strength = ((nodes[a].ret || 0.5) + (nodes[b].ret || 0.5)) / 2;
      const alpha = Math.min(0.45, (0.06 + sim * 0.45) * (0.3 + strength * 0.9)) * (p1.depth > 0 ? 0.5 : 1);
      ctx.strokeStyle = 'rgba(110,160,225,' + alpha.toFixed(3) + ')';
      ctx.lineWidth = 0.6;
      ctx.beginPath(); ctx.moveTo(p1.sx, p1.sy); ctx.lineTo(p2.sx, p2.sy); ctx.stroke();
    }
  }

  const order = proj.map((p, i) => i).sort((i, j) => proj[j].depth - proj[i].depth);
  for (const i of order) {
    const n = nodes[i], p = proj[i];
    if (HIDDEN.has(String(n.kind || ''))) continue;   // 图例点掉的类别不画
    const ret = n.ret == null ? 0.5 : n.ret;
    const imp = n.imp == null ? 0.4 : n.imp;
    const base = 0.9 + imp * 2.2;
    const isPlanet = n.kind === 'bili';                 // 🪐 行星画大一点，带一圈晕
    const r = base * p.scale * (isPlanet ? 1.9 : 1) * (i === hover || i === pinned ? 2.2 : 1);
    const col = COLOR[n.kind] || '#9fb0c4';
    ctx.globalAlpha = Math.max(0.06, Math.min(1, 0.15 + ret * 0.95)) * Math.max(0.35, Math.min(1, 1.15 - p.depth * 0.3));
    if (FOCUS && n._br !== FOCUS) ctx.globalAlpha *= 0.10;
    // 🔍 搜索：对得上的亮，其余变暗
    if (QUERY) {
      const ql = QUERY.toLowerCase();
      const hit = String(n.text || '').toLowerCase().includes(ql) || String(n.cluster || '').toLowerCase().includes(ql) || String(n.day || '').includes(QUERY);
      if (!hit) ctx.globalAlpha *= 0.07;
    }

    // ⭐ 恒星：中心那批连得最多的，画成有光晕和十字光芒的星（树状模式下不需要，会盖住枝条）
    if (STAR.has(i) && !TREE) {
      const sr = Math.max(2.2, r * 2.4);
      const halo = ctx.createRadialGradient(p.sx, p.sy, 0, p.sx, p.sy, sr * 4);
      halo.addColorStop(0, 'rgba(255,246,214,' + (0.85 * ctx.globalAlpha).toFixed(3) + ')');
      halo.addColorStop(0.35, 'rgba(255,214,120,' + (0.28 * ctx.globalAlpha).toFixed(3) + ')');
      halo.addColorStop(1, 'rgba(255,190,80,0)');
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(p.sx, p.sy, sr * 4, 0, Math.PI * 2); ctx.fill();

      ctx.fillStyle = '#fff8e0';
      ctx.beginPath(); ctx.arc(p.sx, p.sy, sr * 0.55, 0, Math.PI * 2); ctx.fill();

      // 十字光芒
      ctx.strokeStyle = 'rgba(255,240,200,' + (0.55 * ctx.globalAlpha).toFixed(3) + ')';
      ctx.lineWidth = Math.max(0.7, sr * 0.16);
      ctx.beginPath();
      ctx.moveTo(p.sx - sr * 3.2, p.sy); ctx.lineTo(p.sx + sr * 3.2, p.sy);
      ctx.moveTo(p.sx, p.sy - sr * 3.2); ctx.lineTo(p.sx, p.sy + sr * 3.2);
      ctx.stroke();
      if (i === hover || i === pinned) {
        ctx.globalAlpha = 0.95; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.arc(p.sx, p.sy, sr + 3, 0, Math.PI * 2); ctx.stroke();
      }
      continue;
    }

    ctx.fillStyle = col;
    ctx.beginPath(); ctx.arc(p.sx, p.sy, Math.max(0.5, r), 0, Math.PI * 2); ctx.fill();
    if (ret > 0.75) {
      ctx.globalAlpha *= 0.35;
      ctx.beginPath(); ctx.arc(p.sx, p.sy, Math.max(1, r * 2), 0, Math.PI * 2); ctx.fill();
    }
    if (i === hover || i === pinned) {
      ctx.globalAlpha = 0.95; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.arc(p.sx, p.sy, Math.max(1.4, r + 1.6), 0, Math.PI * 2); ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  requestAnimationFrame(draw);
}

function pick(mx, my) {
  if (!G || !G.nodes) return null;
  let best = null, bestD = 900;
  for (let i = 0; i < G.nodes.length; i++) {
    const p = project(G.nodes[i]);
    const d = (p.sx - mx) ** 2 + (p.sy - my) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  return bestD < 420 ? best : null;
}

// 🌳 2026-12-20：主题/月份的悬停提示（以前只有事件能悬停看）
function topicTipAt(mx, my) {
  if (!TREE || !TREE.topics) return null;
  for (const T of TREE.topics) {
    const onLabel = (T._sx != null) && Math.hypot(T._sx - mx, T._sy - my) < 26;
    const p0 = project({ x: Math.cos(T.ang) * 0.24, y: 0, z: Math.sin(T.ang) * 0.24 });
    const onDot = p0 && Math.hypot(p0.sx - mx, p0.sy - my) < 12;
    if (onLabel || onDot) return { T };
  }
  for (const T of TREE.topics) {
    for (const M of T.months) {
      const mp = project(M.p);
      if (mp && Math.hypot(mp.sx - mx, mp.sy - my) < 8) return { T, M };
    }
  }
  return null;
}

cv.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, rx: rot.x, ry: rot.y }; cv.classList.add('drag'); });
window.addEventListener('pointermove', (e) => {
  if (drag) {
    rot.y = drag.ry + (e.clientX - drag.x) * 0.006;
    rot.x = Math.max(-1.4, Math.min(1.4, drag.rx + (e.clientY - drag.y) * 0.006));
    tip.style.display = 'none';
    return;
  }
  const i = pick(e.clientX, e.clientY);
  hover = i;
  // 🌳 先看是不是悬在主题/月份上
  const tt = topicTipAt(e.clientX, e.clientY);
  if (tt) {
    const T = tt.T;
    let html = '<b>主题：' + T.name + '</b>  ' + T.count + ' 条';
    if (tt.M) html += '｜' + tt.M.key + ' · ' + tt.M.count + ' 条';
    else {
      const ms = T.months.map((m) => m.key).sort();
      html += '<br>' + (ms.length > 1 ? ms[0] + ' ~ ' + ms[ms.length - 1] : (ms[0] || ''));
      const samples = (T.idxs || []).slice(0, 2).map((ix) => String(G.nodes[ix].text || '').replace(/</g, '&lt;').slice(0, 60)).join(' / ');
      if (samples) html += '<br>' + samples;
    }
    tip.innerHTML = html;
    tip.style.display = 'block';
    tip.style.left = Math.min(window.innerWidth - 450, e.clientX + 14) + 'px';
    tip.style.top = Math.min(window.innerHeight - 140, e.clientY + 14) + 'px';
    return;
  }
  if (i == null) { tip.style.display = 'none'; return; }
  const n = G.nodes[i];
  const ret = Math.round((n.ret == null ? 0.5 : n.ret) * 100);
  const imp = Math.round((n.imp == null ? 0.4 : n.imp) * 100);
  tip.innerHTML = '<b>' + (n.kind || '') + '</b>'
    + (n.t ? '  ' + new Date(n.t).toLocaleString('zh-CN') : '')
    + '\\n记忆强度 ' + ret + '%　重要性 ' + imp + '%'
    + '\\n' + String(n.text || '').replace(/</g, '&lt;');
  tip.style.display = 'block';
  tip.style.left = Math.min(window.innerWidth - 450, e.clientX + 14) + 'px';
  tip.style.top = Math.min(window.innerHeight - 140, e.clientY + 14) + 'px';
});
window.addEventListener('pointerup', () => { drag = null; cv.classList.remove('drag'); });
cv.addEventListener('click', (e) => {
  // ① 先看主题：外圈的标签、内圈的落点，都能点（点一次聚焦，再点一次取消）
  if (TREE && TREE.topics) {
    for (let ti = 0; ti < TREE.topics.length; ti++) {
      const T = TREE.topics[ti];
      const onLabel = (T._sx != null) && Math.hypot(T._sx - e.clientX, T._sy - e.clientY) < 26;
      const p0 = project({ x: Math.cos(T.ang) * 0.24, y: 0, z: Math.sin(T.ang) * 0.24 });
      const onDot = p0 && Math.hypot(p0.sx - e.clientX, p0.sy - e.clientY) < 16;
      if (onLabel || onDot) {
        FOCUS = (FOCUS === T.name) ? null : T.name;
        pinned = null;
        return;
      }
    }
  }
  // ② 再交给具体那颗星
  const i = pick(e.clientX, e.clientY);
  if (i >= 0) { pinned = (i === pinned) ? null : i; return; }
  // ③ 点空处 → 全部亮回来
  FOCUS = null;
});
// 进圈 / 出圈（2026-11-14 父亲：让我能进入星图内圈）
(function addEyeButtons() {
  const bar = document.querySelector('header') || document.body;
  const mk = (label, val) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.onclick = () => { eyeTarget = val; };
    bar.appendChild(b);
    return b;
  };
  mk('进圈', 0.55);
  mk('出圈', 2.6);
  // 🎯 中心视角：站到星团正中间往外看（eye 越小越靠中心，0.12 基本就是"在里面"）
  const bCenter = mk('中心视角', 0.12);
  bCenter.title = '把视点放到正中心，往外看';
  // 回到全景
  const bAll = mk('看全', 2.6);
  bAll.title = '退回外面看全貌';
  window.addEventListener('keydown', (e) => {
    if (e.key === '[') eyeTarget = Math.max(0.25, eyeTarget - 0.15);
    if (e.key === ']') eyeTarget = Math.min(4.0, eyeTarget + 0.15);
  });
})();

cv.addEventListener('wheel', (e) => { e.preventDefault(); zoom = Math.max(0.35, Math.min(4, zoom * (e.deltaY > 0 ? 0.92 : 1.08))); }, { passive: false });

document.getElementById('b-tree').onclick = () => { TREE_MODE = true; applyMode(); };
document.getElementById('b-map').onclick = () => { TREE_MODE = false; applyMode(); };

// 🏷 2026-12-20：图例可以点掉某一类，再点一下回来
document.querySelectorAll('#legend span').forEach(function (el) {
  el.onclick = function () {
    var k = el.getAttribute('data-kind');
    if (HIDDEN.has(k)) HIDDEN.delete(k); else HIDDEN.add(k);
    el.classList.toggle('off', HIDDEN.has(k));
  };
});
// 🔍 搜索：对得上的亮，别处变暗；顶部显示匹配了几条
var qEl = document.getElementById('q');
if (qEl) qEl.oninput = function () { QUERY = String(qEl.value || '').trim(); renderStat(); };

// starmapLivePoll：每 60 秒问一次，数据变了就无声换图（不用手动刷新）
let liveMap = "events";
setInterval(async () => {
  try {
    const r = await fetch('/api/starmap/' + liveMap + (WHO ? '?who=' + encodeURIComponent(WHO) : ''), { cache: 'no-store' });
    const j = await r.json();
    if (!j || !j.meta) return;
    if (!G || !G.meta || j.meta.built !== G.meta.built) {
      const keepRot = rot, keepZoom = zoom;
      G = j;
      rot = keepRot; zoom = keepZoom;
      const mm = j.meta || {};
      let t2 = (mm.name || liveMap) + ' · ' + mm.nodes + ' 颗星 · ' + mm.links + ' 条连线';
      if (mm.stats) t2 += ' ｜ 记得牢 ' + mm.stats.fresh + '，快忘 ' + mm.stats.fading;
      STAT_BASE = t2; renderStat();
    }
  } catch (e) { /* 网络抖一下就算了 */ }
}, 60000);

resize();
// 初始图按网址参数选：?map=chat 直接开对话图
const want = (new URLSearchParams(location.search).get('map') || 'memory');
load('events');
draw();
</script></body></html>`;
}
