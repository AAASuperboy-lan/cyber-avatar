// 🌌 2026-12-11 父亲：「记忆星图是给我看的，不能那么乱；事件为星，相关事件连线，线别像蜘蛛丝」
//
// 规则：
//   一颗星 = 一个事件（群一天 / 一场私聊 / 一篇日记），不画原文
//   一个主题簇 = 一条时间螺旋：事件按时间顺序排成阿基米德螺旋，相邻两个用一根线连上
//     —— 螺旋本身不会自交，簇和簇之间留够间隔，所以线不会变成蜘蛛网
//   簇之间不画长线（那正是最乱的东西）；要看关系就点星看它的主题
//
// 用法：node tools/mem_starmap.mjs [--dry-run]
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EV = join(ROOT, 'data', 'mem', 'events.jsonl');
const OUT = join(ROOT, 'data', 'starmap', 'events.json');
const dry = process.argv.includes('--dry-run');

if (!existsSync(EV)) { console.error('没有 data/mem/events.jsonl，先跑 node tools/mem_build.mjs'); process.exit(1); }
const events = readFileSync(EV, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => !e.sealed);

// ---------- 分簇：主题优先；少于 6 个的并进"其他" ----------
const raw = new Map();
for (const e of events) {
  const k = (e.topic && e.topic[0]) || '其他';
  if (!raw.has(k)) raw.set(k, []);
  raw.get(k).push(e);
}
const MIN_CLUSTER = 6;
const merged = new Map();
for (const [k, list] of raw) {
  const key = list.length >= MIN_CLUSTER ? k : '其他';
  if (!merged.has(key)) merged.set(key, []);
  merged.get(key).push(...list);
}
const order = [...merged.entries()].sort((a, b) => b[1].length - a[1].length);

// ---------- 簇心：按大小分配扇区，排成一个圈；圆盘半径按相邻间距定，保证不碰 ----------
const RING = 0.60;
const weights = order.map(([, l]) => Math.sqrt(l.length));
const Wsum = weights.reduce((a, b) => a + b, 0);
let acc = -Math.PI / 2;
const centers = new Map();
order.forEach(([k], i) => {
  const sector = (Math.PI * 2 * weights[i]) / Wsum;
  const ang = acc + sector / 2;
  acc += sector;
  centers.set(k, [Math.cos(ang) * RING, Math.sin(ang) * RING]);
});
// 两个相邻簇心之间的弦长 → 每个簇最多分到弦长的一半（再留点空隙）
const radii = new Map();
order.forEach(([k], i) => {
  const [ax, az] = centers.get(k);
  let minChord = Infinity;
  for (const j of [(i + order.length - 1) % order.length, (i + 1) % order.length]) {
    const [bx, bz] = centers.get(order[j][0]);
    minChord = Math.min(minChord, Math.hypot(ax - bx, az - bz));
  }
  radii.set(k, Math.max(0.04, Math.min(0.2, minChord * 0.40)));
});

// ---------- 布点：每个簇一条阿基米德螺旋（按时间），相邻两个连一根线 ----------
const nodes = [], links = [];
// 圈数跟星星数量匹配：每圈放 8~10 颗最顺，圈数太少会绕成一团、弦线会互相穿过去
const turnsFor = (n) => Math.max(0.8, Math.min(2.6, n / 10));
order.forEach(([k, list]) => {
  const [cx, cz] = centers.get(k);
  const rad = radii.get(k);
  list.sort((a, b) => a.t - b.t);
  const base = nodes.length;
  const n = list.length;
  list.forEach((e, i) => {
    const frac = n <= 1 ? 0.5 : i / (n - 1);
    // 🌀 2026-12-14 父亲：「还有迷之螺旋」—— 螺旋换成"一条顺出来的弧"，不再绕圈
    const ang = Math.sin(frac * Math.PI) * 0.55;      // 只在中间鼓一点，不累积角度
    const rr = rad * (0.16 + 0.84 * frac);
    nodes.push({
      id: e.id, text: e.gist, kind: e.kind, day: e.day, t: e.t, topic: e.topic,
      place: e.where, imp: e.imp, ret: 1,
      x: cx + Math.cos(ang) * rr,
      z: cz + Math.sin(ang) * rr,
      y: Math.sin(i * 0.9) * 0.03,
      cluster: k,
    });
    if (i > 0) links.push({ a: base + i - 1, b: base + i, kind: '时间线' });
  });
});

// ---------- 交叉数（平面投影）----------
function crossCount(ns, ls) {
  const P = ns.map((n) => [n.x, n.z]);
  const o = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const seg = (p, q, r, s) => {
    const d1 = o(p, q, r), d2 = o(p, q, s), d3 = o(r, s, p), d4 = o(r, s, q);
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
  };
  let cross = 0;
  for (let i = 0; i < ls.length; i++) {
    for (let j = i + 1; j < ls.length; j++) {
      const A = ls[i], B = ls[j];
      if (A.a === B.a || A.a === B.b || A.b === B.a || A.b === B.b) continue;
      if (seg(P[A.a], P[A.b], P[B.a], P[B.b])) cross++;
    }
  }
  return cross;
}

// 对照：旧星图（memory.json，连线是数组格式）
let oldStat = null;
try {
  const old = JSON.parse(readFileSync(join(ROOT, 'data', 'starmap', 'memory.json'), 'utf8'));
  const on = old.nodes || [];
  const ol = (old.links || []).map((L) => (Array.isArray(L) ? { a: L[0], b: L[1] } : { a: L.a ?? L.source, b: L.b ?? L.target }))
    .filter((L) => Number.isFinite(L.a) && Number.isFinite(L.b));
  oldStat = { nodes: on.length, links: ol.length, cross: crossCount(on, ol) };
} catch { /* 没有就算了 */ }

if (process.env.DBG === '1') {
  const P = nodes.map((n) => [n.x, n.z]);
  const o = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const seg = (p, q, r, s) => { const d1 = o(p, q, r), d2 = o(p, q, s), d3 = o(r, s, p), d4 = o(r, s, q); return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0)); };
  for (let i = 0; i < links.length; i++) for (let j = i + 1; j < links.length; j++) {
    const A = links[i], B = links[j];
    if (A.a === B.a || A.a === B.b || A.b === B.a || A.b === B.b) continue;
    if (seg(P[A.a], P[A.b], P[B.a], P[B.b])) {
      const ca = nodes[A.a].cluster, cb = nodes[B.a].cluster;
      console.log('  交叉: ' + ca + '/' + nodes[A.b].cluster + '  vs  ' + cb + '/' + nodes[B.b].cluster);
    }
  }
}
const cross = crossCount(nodes, links);
const out = {
  meta: {
    name: '事件星图', built: Date.now(), nodes: nodes.length, links: links.length,
    clusters: order.length, cross,
    stats: { fresh: nodes.filter((n) => (n.t || 0) > Date.now() - 7 * 86400e3).length, fading: 0, core: order.length },
  },
  nodes,
  // 页面那边按 [a, b, 相似度] 的数组格式读（原来内存里用对象，方便算交叉）
  links: links.map((l) => [l.a, l.b, 0.9]),
};

console.log('事件星图：' + nodes.length + ' 颗星 / ' + links.length + ' 条线 / ' + order.length + ' 个主题簇');
console.log('线 = 同一主题里时间相邻的两个事件；簇与簇之间不画线');
console.log('平面投影交叉：' + cross + ' 处');
if (oldStat) console.log('对照旧星图：' + oldStat.nodes + ' 颗星 / ' + oldStat.links + ' 条线 → 交叉 ' + oldStat.cross + ' 处');
console.log('主题：' + order.map(([k, l]) => k + '(' + l.length + ')').join(' '));

if (dry) { console.log('\n--dry-run：没写文件'); process.exit(0); }
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(out), 'utf8');
console.log('\n已写 ' + OUT + '（' + Math.round(JSON.stringify(out).length / 1024) + ' KB）');
