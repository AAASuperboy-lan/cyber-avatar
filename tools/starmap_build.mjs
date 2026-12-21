#!/usr/bin/env node
// ⭐ 记忆星图 · 生成器 v2（2026-11-07 爸爸：「3D的星图带记忆遗忘曲线和时间重要性区分」）
//
// 每个节点算两样东西：
//   imp  重要性（来源 + 是否核心）
//   ret  记忆强度（艾宾浩斯遗忘曲线）：ret = 0.5 ^ (经过天数 / 半衰期)
//        半衰期 = 2 + 16 * imp 天  →  重要的事忘得慢，琐事忘得快
//
// 空间映射：
//   半径 = 0.35 + 0.65 * (1 - ret)      ← 越接近遗忘，越被推到外层
//   重要性高 & 记忆新 → 收在里层（核心区）
// 连线：中文双字（bigram）余弦，取每点 top2
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 2026-12-12：界面只显示「事件星图」了；这两张老图退到 legacy/，只给召回当索引
const OUT = join(ROOT, 'data', 'starmap', 'legacy');
const NOW = Date.now();
const DAY = 86400000;

// ---------- 遗忘曲线 ----------
function retention(t, imp, kind) {
  // 群友档案是长期档案，不按遗忘曲线衰减
  if (kind === 'person') return 0.92;
  if (!t) return 0.7;                        // 没有时间信息的：给个偏高的中性值
  const days = Math.max(0, (NOW - t) / DAY);
  const halfLife = 4 + 40 * (imp || 0.4);   // 4~44 天（爸爸要求放慢）
  return Math.pow(0.5, days / halfLife);
}

// ---------- 相似度 ----------
function bigrams(s) {
  const t = String(s || '').replace(/\s+/g, '');
  const map = new Map();
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    map.set(g, (map.get(g) || 0) + 1);
  }
  return map;
}
function cosine(a, b) {
  let dot = 0;
  for (const [g, n] of a) { const m = b.get(g); if (m) dot += n * m; }
  let na = 0, nb = 0;
  for (const n of a.values()) na += n * n;
  for (const n of b.values()) nb += n * n;
  if (!na || !nb) return 0;
  return dot / Math.sqrt(na * nb);
}

// ---------- 布局：黄金螺旋 + 按遗忘程度分层 ----------
function layout(nodes) {
  const N = nodes.length || 1;
  const GA = Math.PI * (3 - Math.sqrt(5));
  nodes.forEach((n, i) => {
    const y = 1 - (i / Math.max(1, N - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const th = GA * i;
    // 核心区：重要 + 记得牢 → 内层；快要忘的 → 外层
    const imp = n.imp || 0.4;
    const ret = n.ret == null ? 0.5 : n.ret;
    const rad = Math.max(0.22, 0.35 + 0.65 * (1 - ret) - 0.18 * imp);
    n.x = Math.cos(th) * r * rad;
    n.y = y * rad;
    n.z = Math.sin(th) * r * rad;
  });
}

/**
 * 🌌 恒星系布局（父亲 2026-11-16 定稿）
 *   ⭐ 恒星群  = 她心里重要的事（很多颗，成团在中心）
 *   🪐 行星×3 = QQ 那边的人 / B 站看过的 / 家里的事
 *   卫星      = 挂在对应行星旁边的具体条目
 *   小行星带  = 剩下的琐碎
 */
function layoutOrbital(nodes) {
  const GA = Math.PI * (3 - Math.sqrt(5));

  const PLANETS = [
    { kind: 'planet_qq', ang: 0.4, r: 0.62 },
    { kind: 'planet_bili', ang: 2.5, r: 1.02 },
    { kind: 'planet_home', ang: 4.5, r: 0.82 },
  ];
  const planetOf = (n) => {
    if (n.kind === 'person' || n.kind === 'person_index') return 'planet_qq';
    if (n.kind === 'bili') return 'planet_bili';
    if (n.kind === 'diary' || n.kind === 'daily') return 'planet_home';
    if (n.kind === 'star') return '';   // 恒星不是卫星
    return '';
  };

  // ① 恒星：她认重要的那些（日记/日常里 imp 高的，去掉行星类）
  const isThing = (n) => n.kind === 'star' || (!n.kind.startsWith('planet_') && n.kind !== 'person' && n.kind !== 'person_index' && n.kind !== 'bili');
  const starPool = nodes.filter((n) => isThing(n) && (n.imp || 0) >= 0.5);
  const stars = (starPool.length ? starPool : nodes.filter(isThing))
    .slice()
    .sort((a, b) => (b.imp || 0) - (a.imp || 0))
    .slice(0, 160);
  const starSet = new Set(stars);

  // ② 恒星群：中心一小团，按黄金角铺开，别堆在一个点上
  stars.forEach((n, i) => {
    const rad = 0.06 + 0.20 * Math.sqrt(i / Math.max(1, stars.length));
    const th = GA * i;
    const y = (Math.random() - 0.5) * 0.10;
    n.x = Math.cos(th) * rad;
    n.z = Math.sin(th) * rad;
    n.y = y;
  });

  // ③ 三颗行星本身
  for (const pl of PLANETS) {
    const n = nodes.find((x) => x.kind === pl.kind);
    if (!n) continue;
    n.x = Math.cos(pl.ang) * pl.r;
    n.z = Math.sin(pl.ang) * pl.r;
    n.y = 0;
  }

  // ④ 卫星：挂到各自行星边上，绕着行星所在的角度散开
  const buckets = { planet_qq: [], planet_bili: [], planet_home: [], belt: [] };
  for (const n of nodes) {
    if (starSet.has(n) || n.kind.startsWith('planet_')) continue;
    const k = planetOf(n);
    if (k) buckets[k].push(n); else buckets.belt.push(n);
  }

  const putSatellites = (kind, spread, lift) => {
    const pl = PLANETS.find((p) => p.kind === kind);
    const list = buckets[kind] || [];
    list.forEach((n, i) => {
      const t = list.length > 1 ? i / list.length : 0;
      const ang = pl.ang + (t - 0.5) * spread + (Math.random() - 0.5) * 0.06;
      const rad = pl.r + 0.05 + Math.random() * lift;
      n.x = Math.cos(ang) * rad;
      n.z = Math.sin(ang) * rad;
      n.y = (Math.random() - 0.5) * 0.12;
    });
  };
  putSatellites('planet_qq', 0.9, 0.16);     // 人最多，摊得开一点
  putSatellites('planet_bili', 0.8, 0.12);
  putSatellites('planet_home', 0.7, 0.10);

  // ⑤ 小行星带：剩下的，外圈一层薄薄的
  buckets.belt.forEach((n, i) => {
    const th = GA * i;
    const rad = 1.16 + Math.random() * 0.14;
    n.x = Math.cos(th) * rad;
    n.z = Math.sin(th) * rad;
    n.y = (Math.random() - 0.5) * 0.16;
  });
}

// ---------- 连线 ----------
function buildLinks(nodes, { topK = 2, minSim = 0.2 } = {}) {
  const grams = nodes.map((n) => bigrams(n.text.slice(0, 200)));
  const inv = new Map();
  grams.forEach((g, idx) => { for (const k of g.keys()) { if (!inv.has(k)) inv.set(k, []); inv.get(k).push(idx); } });

  const cand = new Map();
  grams.forEach((g, i) => {
    for (const k of g.keys()) {
      const list = inv.get(k);
      if (!list || list.length > 60) continue;
      for (const j of list) {
        if (j === i) continue;
        const key = i < j ? i + '|' + j : j + '|' + i;
        cand.set(key, (cand.get(key) || 0) + 1);
      }
    }
  });

  const scored = [];
  for (const [key, shared] of cand) {
    if (shared < 2) continue;
    const [i, j] = key.split('|').map(Number);
    const sim = cosine(grams[i], grams[j]);
    if (sim >= minSim) scored.push({ i, j, sim });
  }
  scored.sort((a, b) => b.sim - a.sim);

  const deg = new Array(nodes.length).fill(0);
  const links = [];
  for (const s of scored) {
    if (deg[s.i] >= topK || deg[s.j] >= topK) continue;
    links.push([s.i, s.j, Math.round(s.sim * 1000) / 1000]);
    deg[s.i]++; deg[s.j]++;
  }
  return links;
}

function addNode(arr, text, kind, t, imp) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  if (s.length < 4) return;
  const i = Math.max(0.05, Math.min(1, Number(imp) || 0.4));
  arr.push({
    text: s.slice(0, 300), kind, t: Number(t) || 0,
    imp: Math.round(i * 100) / 100,
    ret: Math.round(retention(Number(t) || 0, i, kind) * 1000) / 1000,
  });
}

// 🌌 恒星系布局开关（父亲 2026-11-16：先回老版本，周末再调）
const SOLAR = false;

// ---------- 图一：女儿的记忆 ----------
function buildMemory() {
  const nodes = [];
  const pdir = join(ROOT, 'data', 'persona');
  const gdir = join(pdir, 'groups');

  // 日记挪到单独那张图（buildDiary），不并进来

  if (existsSync(gdir)) {
    for (const g of readdirSync(gdir)) {
      const gp = join(gdir, g);
      let isDir = false;
      try { isDir = statSync(gp).isDirectory(); } catch { isDir = false; }
      if (!isDir) continue;
      for (const f of readdirSync(gp)) {
        const dayM = f.match(/^daily_(\d{4}-\d{2}-\d{2})\.md$/);
        if (dayM) {
          const day = dayM[1];
          for (const l of readFileSync(join(gp, f), 'utf8').split('\n')) {
            const m = l.match(/^\s*[-·*]\s+(.{6,})$/);
            if (m) addNode(nodes, m[1], 'daily', Date.parse(day), 0.6);
          }
          continue;
        }
        if (/^\d{4,}\.md$/.test(f)) {
          for (const l of readFileSync(join(gp, f), 'utf8').split('\n')) {
            const m = l.match(/^\s*[-·*]\s+(.{6,})$/);
            if (m) addNode(nodes, m[1], 'person', 0, 0.5);   // 群友档案没有时间 → 中性
          }
        }
      }
    }
  }

  // 📇 2026-11-13：把「人物索引」也收进星图（按人名检索也能捞到）
  try {
    const idxFile = join(pdir, 'people_index.md');
    if (existsSync(idxFile)) {
      const lines = readFileSync(idxFile, 'utf8').split('\n');
      for (const l of lines) {
        if (!l.startsWith('|')) continue;
        const cols = l.split('|').map((c) => c.trim());
        if (cols.length < 6) continue;
        const qq = cols[1];
        if (!/^\d{4,}$/.test(qq)) continue;
        const raw = cols[2] ? cols[2].split(/[、,，]/).map((x) => x.trim()).filter(Boolean) : [];
        const names = raw.map((x) => (x.includes('=') ? x.split('=').pop().trim() : x)).filter(Boolean);
        if (!names.length) continue;
        const groups = cols[3] || '';
        const txt = '【人物】' + names.join(' / ') + '（QQ ' + qq + '）在 ' + groups + ' ' + String(cols[5] || '').slice(0, 80);
        addNode(nodes, txt, 'person_index', Date.parse(cols[4]) || 0, 0.7);
      }
    }
  } catch { /* 索引读不到就算了 */ }

  // 保留优先级：人物/日记/人物索引 先占位，剩余名额给每日记忆
  const CAP = 3000;
  // 三层优先：人物索引 > 日记 > 群友档案 > 其它（每日记忆最后）
  const rank = (n) => (n.kind === 'person_index' ? 0 : n.kind === 'diary' ? 1 : n.kind === 'person' ? 2 : 3);
  const keepFirst = nodes.slice().sort((a, b) => rank(a) - rank(b));
  const rest = nodes.filter((n) => n.kind !== 'person' && n.kind !== 'person_index' && n.kind !== 'diary');
  const capped = keepFirst.concat(rest).slice(0, CAP);

  // B 站看过的挪到单独一张图（buildBili）

  if (SOLAR) {
  // ⭐ 恒星（一）：45 天的手写日记，一条 = 一颗恒星
  try {
    for (const f of readdirSync(pdir)) {
      if (!/^diary_\d{4}-\d{2}-\d{2}\.md$/.test(f)) continue;
      const day = f.match(/\d{4}-\d{2}-\d{2}/)[0];
      const t = Date.parse(day + 'T12:00:00+08:00') || Date.now();
      for (const l of readFileSync(join(pdir, f), 'utf8').split('\n')) {
        const line = l.trim();
        if (!line || line.startsWith('#') || line.startsWith('>')) continue;
        // 列表项直接算；整段就按句号/感叹/问号切开，8 字以上才算
        const bullet = line.match(/^[-·*]\s+(.+)$/);
        const pieces = bullet ? [bullet[1]] : line.split(/[。！？!?；;]+/);
        for (const pc of pieces) {
          const t2 = pc.replace(/\s+/g, ' ').trim();
          if (t2.length >= 8) addNode(capped, t2, 'star', t, 0.85);
        }
      }
    }
  } catch { /* ignore */ }

  // ⭐ 恒星群：她觉得重要的事（日记 + 她自己标过的）
  try {
    const df = join(ROOT, 'data', 'persona', 'xiao_diary.jsonl');
    if (existsSync(df)) {
      for (const l of readFileSync(df, 'utf8').split('\n').filter(Boolean)) {
        let r = null;
        try { r = JSON.parse(l); } catch { continue; }
        const text = (r.place ? r.place + ' · ' : '') + (r.word || '') + (r.note ? ' ｜ ' + r.note : '');
        if (text.trim().length >= 4) addNode(capped, text, 'star', Number(r.t) || Date.now(), 0.7);
      }
    }
  } catch { /* ignore */ }
  try {
    const sf = join(ROOT, 'data', 'persona', 'xiao_stars.jsonl');
    if (existsSync(sf)) {
      for (const l of readFileSync(sf, 'utf8').split('\n').filter(Boolean)) {
        let r = null;
        try { r = JSON.parse(l); } catch { continue; }
        if (r && r.text) addNode(capped, r.text, 'star', Number(r.t) || Date.now(), Number(r.imp) || 0.85);
      }
    }
  } catch { /* ignore */ }

  // 🪐 三颗行星（只有 SOLAR 开着才加）
  addNode(capped, '🪐 QQ 那边的人', 'planet_qq', Date.now(), 1);
  addNode(capped, '🪐 B 站看过的东西', 'planet_bili', Date.now(), 1);
  addNode(capped, '🪐 家里的事', 'planet_home', Date.now(), 1);
  }   // ← if (SOLAR) 结束

  if (SOLAR) layoutOrbital(capped);
  else layout(capped);   // 老版本：黄金螺旋散点
  const links = buildLinks(capped, { topK: 2, minSim: 0.22 });
  const stats = summary(capped);
  return { meta: { name: '女儿的记忆', built: NOW, nodes: capped.length, links: links.length, stats }, nodes: capped, links };
}


// ---------- 图三：她的日记（单独一张，别混进记忆图） ----------
function buildDiary() {
  const nodes = [];
  const pdir = join(ROOT, 'data', 'persona');
  try {
    for (const f of readdirSync(pdir)) {
      if (!/^diary_\d{4}-\d{2}-\d{2}\.md$/.test(f)) continue;
      const day = f.match(/\d{4}-\d{2}-\d{2}/)[0];
      for (const l of readFileSync(join(pdir, f), 'utf8').split('\n')) {
        const line = l.trim();
        if (!line || line.startsWith('#') || line.startsWith('>')) continue;
        // 列表项直接算；整段按句号切开（老日记是整段写的，2026-11-21 修）
        const bullet = line.match(/^[-·*]\s+(.+)$/);
        const pieces = bullet ? [bullet[1]] : line.split(/[。！？!?；;]+/);
        for (const pc of pieces) {
          const text = pc.replace(/\s+/g, ' ').trim();
          if (text.length >= 8) addNode(nodes, text, 'diary', Date.parse(day), 0.9);
        }
      }
    }
  } catch { /* ignore */ }
  try {
    const f = join(ROOT, 'data', 'persona', 'xiao_diary.jsonl');
    if (existsSync(f)) {
      for (const l of readFileSync(f, 'utf8').split('\n').filter(Boolean)) {
        let r = null;
        try { r = JSON.parse(l); } catch { continue; }
        const text = (r.at ? r.at + ' ｜ ' : '') + (r.place || '') + ' · ' + (r.word || '') + (r.note ? ' ｜ ' + r.note : '');
        if (text.trim()) addNode(nodes, text, 'diary', Number(r.t) || Date.now(), 0.8);
      }
    }
  } catch { /* ignore */ }
  const capped = nodes.slice(-2000);
  layout(capped);
  const links = buildLinks(capped, { topK: 2, minSim: 0.24 });
  return { meta: { name: '她的日记', built: NOW, nodes: capped.length, links: links.length, stats: summary(capped) }, nodes: capped, links };
}


// ---------- 图四：B 站看过的（独立一张） ----------
function buildBili() {
  const nodes = [];
  try {
    const bf = join(ROOT, 'data', 'persona', 'bili_diary.md');
    if (existsSync(bf)) {
      for (const line of readFileSync(bf, 'utf8').split('\n')) {
        const m = line.match(/^-\s*(\d{4})[/-](\d{2})[/-](\d{2})\s+([\d:]+)\s+(.+)$/);
        if (!m) continue;
        const text = m[5].trim();
        if (text.length < 6) continue;
        const t = Date.parse(m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + '+08:00') || Date.now();
        addNode(nodes, text, 'bili', t, 0.6);
      }
    }
  } catch { /* ignore */ }
  const capped = nodes.slice(-1500);
  layout(capped);
  const links = buildLinks(capped, { topK: 2, minSim: 0.24 });
  return { meta: { name: 'B 站看过的', built: NOW, nodes: capped.length, links: links.length, stats: summary(capped) }, nodes: capped, links };
}

// ---------- 图二：我们俩的对话 ----------
function buildChat() {
  const nodes = [];
  const read = (p) => (existsSync(p)
    ? readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
    : []);

  for (const m of read(join(ROOT, 'data', 'bridge', 'ming.jsonl'))) {
    const isDad = m.from === 'dad';
    addNode(nodes, m.text, isDad ? 'dad' : 'ming', m.t, isDad ? 0.78 : 0.6);
  }
  for (const m of read(join(ROOT, 'data', 'bridge', 'mama.jsonl'))) {
    const kind = m.from === 'xiao' ? 'xiao' : (m.from === 'dad' ? 'dad' : 'mama');
    addNode(nodes, m.text, kind, m.t, kind === 'dad' ? 0.7 : 0.45);
  }

  const capped = nodes.slice(-1800);
  layout(capped);
  const links = buildLinks(capped, { topK: 2, minSim: 0.2 });
  const stats = summary(capped);
  return { meta: { name: '我们俩的对话', built: NOW, nodes: capped.length, links: links.length, stats }, nodes: capped, links };
}

function summary(nodes) {
  const fresh = nodes.filter((n) => (n.ret || 0) >= 0.7).length;
  const fading = nodes.filter((n) => (n.ret || 0) < 0.25).length;
  const core = nodes.filter((n) => (n.imp || 0) >= 0.75).length;
  return { fresh, fading, core };
}

if (!existsSync(OUT)) mkdirSync(OUT, { recursive: true });

// 🐟 2026-12-07 父亲：重建会把"学到的东西"冲掉 —— memory_rhythm 每天 04:00 调下去的
//    imp、starmap_recall 里"被想起就加固"写的 access/lastAccess，全都活不过下一次重建
//    （看门每 20 分钟就重建一次，所以 chat.json 里 access 至今是 0）。
//    这一段在写盘前把上一份星图里这些字段按正文认领回来，重建只重排布局，不再抹掉记忆。
function keyOf(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 60);
}
function carryOver(nodes, file) {
  try {
    if (!existsSync(file)) return 0;
    const old = JSON.parse(readFileSync(file, 'utf8')).nodes || [];
    const m = new Map();
    for (const n of old) { const k = keyOf(n.text); if (k) m.set(k, n); }
    let hit = 0;
    for (const n of nodes) {
      const o = m.get(keyOf(n.text));
      if (!o) continue;
      if (o.imp != null) n.imp = o.imp;                       // 衰减过的保留
      if (o.access) n.access = o.access;                      // 回忆加固保留
      if (o.lastAccess) n.lastAccess = o.lastAccess;
      if (o.lastDecay) n.lastDecay = o.lastDecay;
      // ret 是"按 imp 和年龄算出来的"，imp 变了要跟着重算
      n.ret = Math.round(retention(Number(n.t) || 0, Number(n.imp) || 0.4, n.kind) * 1000) / 1000;
      hit++;
    }
    return hit;
  } catch { return 0; }
}

const t0 = Date.now();
const mem = buildMemory();
const memKept = carryOver(mem.nodes, join(OUT, 'memory.json'));
mem.meta.stats = summary(mem.nodes);
writeFileSync(join(OUT, 'memory.json'), JSON.stringify(mem), 'utf8');
console.log(`记忆星图：${mem.nodes.length} 星 / ${mem.links.length} 线 ｜ 记得牢 ${mem.meta.stats.fresh}，快忘 ${mem.meta.stats.fading}，核心 ${mem.meta.stats.core}（${Date.now() - t0}ms）｜认领回 ${memKept} 条旧状态`);

const t1 = Date.now();
const chat = buildChat();
const chatKept = carryOver(chat.nodes, join(OUT, 'chat.json'));
chat.meta.stats = summary(chat.nodes);
writeFileSync(join(OUT, 'chat.json'), JSON.stringify(chat), 'utf8');
const biliG = buildBili();
const biliKept = carryOver(biliG.nodes, join(OUT, 'bili.json'));
writeFileSync(join(OUT, 'bili.json'), JSON.stringify(biliG), 'utf8');
console.log(`B 站：${biliG.nodes.length} 星 / ${biliG.links.length} 线（认领回 ${biliKept} 条旧状态）`);
console.log(`对话星图：${chat.nodes.length} 星 / ${chat.links.length} 线 ｜ 记得牢 ${chat.meta.stats.fresh}，快忘 ${chat.meta.stats.fading}，核心 ${chat.meta.stats.core}（${Date.now() - t1}ms）｜认领回 ${chatKept} 条旧状态`);

// 🗒 图三（原「她的日记」）—— 2026-11-23 父亲：日记一篇一篇完整保留，不做成星图
//    日记仍在 data/persona/xiao_diary.jsonl 和 diary_*.md 里，整篇按时间排，不切星
console.log('她的日记：整篇保留，不做星图（父亲 2026-11-23 定的）');
