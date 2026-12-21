// 🌗 记忆遗忘曲线（借 Lysmor 的 memoryrhythm 思路，Node 版）
//   刚经历不丢 → 1~3 天掉得最快 → 被想起过就变牢 → 重要的几乎不掉 → 淡出而不是归零
//
// 🐟 2026-12-07：原来只处理 memory.json（3000 条人物记忆），chat.json 里 1800 条
//    聊天记忆一条都不衰减 —— 最该淡的反而冻着。现在 memory / chat / bili 一起算。
import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 2026-12-12：这三张老图退到 legacy/（界面只显示事件星图了），遗忘曲线跟着改路径
const DIR = join(ROOT, 'data', 'starmap', 'legacy');
const FILES = [
  { key: 'memory', file: join(DIR, 'memory.json') },
  { key: 'chat', file: join(DIR, 'chat.json') },
  { key: 'bili', file: join(DIR, 'bili.json') },
];

const BASE = 0.02;         // 每天基准衰减（原 0.008 太慢，看不出变化）
const MAX_DAILY = 0.05;    // 一天最多掉这么多
const FLOOR = 0.05;        // 不低于这个
const PROTECT_IMP = 0.7;   // 重要到这个程度就不碰
const FRESH_MS = 6 * 3600 * 1000;   // 6 小时内形成的不衰减
const DAY = 86400000;

const log = (s) => console.log(s);

function load(file) {
  if (!existsSync(file)) return null;
  const j = JSON.parse(readFileSync(file, 'utf8'));
  j.nodes = Array.isArray(j.nodes) ? j.nodes : [];
  j.links = Array.isArray(j.links) ? j.links : [];
  return j;
}

/** 一条记忆今天该掉多少（写清楚推导，方便 --explain） */
export function rateFor(n, now = Date.now()) {
  const t = Number(n.t || 0);
  const ageDays = Math.max(0, (now - t) / DAY);
  const imp = Number(n.imp != null ? n.imp : 0.5);

  if (now - t < FRESH_MS) return { rate: 0, why: '6 小时内形成的，不衰减' };
  if (imp >= PROTECT_IMP) return { rate: 0, why: 'importance≥0.7，刻在心里的，不碰' };

  // 遗忘潮：1~3 天最快，之后趋缓
  const wave = ageDays < 2.5 ? 1.5 : (ageDays < 7 ? 1.0 : 0.35);
  // 重要性：越重要越慢
  const impF = 0.25 + (1 - imp) * 1.35;
  // 回忆加固：被想起过就慢（access 字段，若有）
  const acc = Number(n.access || n.access_count || 0);
  const recallF = 1 / (1 + 0.35 * acc);
  // 情绪浓的慢 15%
  const emo = n.emotion || n.affect ? 0.85 : 1;

  let rate = BASE * wave * impF * recallF * emo;
  rate = Math.min(rate, MAX_DAILY);

  // 不低于地板
  const next = Math.max(FLOOR, imp * (1 - rate));
  const capped = Math.max(0, imp - next) > MAX_DAILY ? imp - MAX_DAILY : next;

  return {
    rate: Math.max(0, (imp - capped) / (imp || 1)),
    next: capped,
    why: '龄 ' + ageDays.toFixed(1) + '天 × 潮汐' + wave.toFixed(2) + ' × 重要' + impF.toFixed(2)
      + (acc ? ' × 加固' + recallF.toFixed(2) : '') + (emo < 1 ? ' × 情绪0.85' : ''),
  };
}

/** 算一遍（apply=false 只统计不写） */
export function run({ apply = false, explain = null, only = null } = {}) {
  const now = Date.now();

  if (explain != null) {
    const f = (only && FILES.find((x) => x.key === only)) || FILES[0];
    const j = load(f.file);
    if (!j) return { error: '没有 ' + f.key };
    const n = j.nodes[explain];
    if (!n) return { error: f.key + ' 没有第 ' + explain + ' 条' };
    const r = rateFor(n, now);
    return { file: f.key, node: { imp: n.imp, t: new Date(Number(n.t)).toLocaleString('zh-CN'), text: String(n.text || '').slice(0, 80) }, ...r };
  }

  const perFile = {};
  let total = 0, changed = 0, protectedN = 0, fresh = 0, dropped = 0;
  const samples = [];

  for (const f of FILES) {
    if (only && f.key !== only) continue;
    const j = load(f.file);
    if (!j) { perFile[f.key] = { total: 0, changed: 0, missing: true }; continue; }
    const st = { total: j.nodes.length, changed: 0, protectedN: 0, fresh: 0, dropped: 0 };
    for (const n of j.nodes) {
      const imp = Number(n.imp != null ? n.imp : 0.5);
      const r = rateFor(n, now);
      if (r.rate <= 0) {
        if ((now - Number(n.t || 0)) < FRESH_MS) st.fresh++; else st.protectedN++;
        continue;
      }
      const before = imp;
      const after = Math.max(FLOOR, Math.min(before, r.next));
      if (after < before - 0.0005) {
        st.changed++;
        if (after <= FLOOR + 0.001 && before > FLOOR + 0.001) st.dropped++;
        if (samples.length < 5) samples.push({ file: f.key, text: String(n.text || '').slice(0, 46), before: +before.toFixed(3), after: +after.toFixed(3) });
        if (apply) {
          n.imp = +after.toFixed(4);
          n.lastDecay = now;
        }
      }
    }
    perFile[f.key] = st;
    total += st.total; changed += st.changed; protectedN += st.protectedN;
    fresh += st.fresh; dropped += st.dropped;

    if (apply && st.changed) {
      try { copyFileSync(f.file, f.file + '.bak-' + now); } catch { /* ignore */ }
      j.meta = { ...(j.meta || {}), lastRhythm: now, rhythmApplied: true };
      writeFileSync(f.file, JSON.stringify(j, null, 0), 'utf8');
    }
  }

  return { total, changed, protectedN, fresh, dropped, applied: apply, samples, perFile };
}

// 命令行
if (process.argv[1] && process.argv[1].endsWith('memory_rhythm.mjs')) {
  const apply = process.argv.includes('--apply');
  const ei = process.argv.indexOf('--explain');
  const fi = process.argv.indexOf('--file');
  const explain = ei > 0 ? Number(process.argv[ei + 1]) : null;
  const only = fi > 0 ? String(process.argv[fi + 1]) : null;
  const r = run({ apply, explain, only });
  if (explain != null) log(JSON.stringify(r, null, 2));
  else {
    log('记忆 ' + r.total + ' 条：今天该变 ' + r.changed + ' 条'
      + '（护着 ' + r.protectedN + '，新形成 ' + r.fresh + '，淡到地板 ' + r.dropped + '）'
      + (apply ? '｜已写入（原文件有备份）' : '｜只是算，没写（加 --apply 才写）'));
    for (const k of Object.keys(r.perFile)) {
      const s = r.perFile[k];
      if (s.missing) { log('  ' + k + '：文件不在'); continue; }
      log('  ' + k + '：' + s.total + ' 条 → 变 ' + s.changed + '（护 ' + s.protectedN + '，新 ' + s.fresh + '，见底 ' + s.dropped + '）');
    }
    for (const s of r.samples) log('  [' + s.file + '] ' + s.before + ' → ' + s.after + '  ' + s.text);
  }
}
