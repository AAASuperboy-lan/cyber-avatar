#!/usr/bin/env node
// 只读诊断：data/logs 里现在积了哪些天的消息？夜间归档到底会捞到哪一段？
//   node tools/diag_log_days.mjs
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOGS = join(ROOT, 'data', 'logs');
const ARCH = join(ROOT, 'data', 'logs_archive');

const pad2 = (n) => String(n).padStart(2, '0');
const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const hhmm = (ms) => { const d = new Date(ms); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
function msOf(t) {
  const n = Number(t) || 0;
  if (n > 1e12) return n;               // 毫秒
  if (n > 1e9) return n * 1000;         // 秒
  return n;
}

function scan(dir, label) {
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.jsonl')) : [];
  const byDay = new Map();
  const bad = [];
  for (const f of files) {
    const rows = readFileSync(join(dir, f), 'utf8').split('\n').filter(Boolean);
    for (const raw of rows) {
      let o = null;
      try { o = JSON.parse(raw); } catch { bad.push(f + ' 非JSON行'); continue; }
      const t = msOf(o.t);
      if (!t || t < 1e12) { bad.push(`${f} 时间戳异常 t=${o.t}`); continue; }
      const k = dayOf(t);
      if (!byDay.has(k)) byDay.set(k, { n: 0, min: t, max: t, files: new Set() });
      const e = byDay.get(k);
      e.n++; e.min = Math.min(e.min, t); e.max = Math.max(e.max, t); e.files.add(f);
    }
  }
  console.log(`\n== ${label}（${dir}）文件 ${files.length} 个 ==`);
  for (const k of [...byDay.keys()].sort()) {
    const e = byDay.get(k);
    console.log(`  ${k}  ${String(e.n).padStart(5)} 条  ${hhmm(e.min)} → ${hhmm(e.max)}  文件：${[...e.files].join(',')}`);
  }
  if (bad.length) console.log(`  ⚠ 异常 ${bad.length} 条，前 3 条：${bad.slice(0, 3).join(' | ')}`);
  return byDay;
}

const live = scan(LOGS, 'data/logs（还在原地）');
if (existsSync(ARCH)) {
  for (const d of readdirSync(ARCH, { withFileTypes: true })) {
    if (d.isDirectory()) scan(join(ARCH, d.name), `data/logs_archive/${d.name}（已归档）`);
  }
}

// 模拟：今晚（下一个就寝时刻）dayKey=今天 时，会捞到哪一段
const today = dayOf(Date.now());
const start = new Date(`${today}T00:00:00`).getTime();
let n = 0, min = Infinity, max = 0;
for (const f of readdirSync(LOGS).filter((x) => x.endsWith('.jsonl'))) {
  for (const raw of readFileSync(join(LOGS, f), 'utf8').split('\n').filter(Boolean)) {
    let o = null; try { o = JSON.parse(raw); } catch { continue; }
    const t = msOf(o.t);
    if (t >= start && t < start + 86400000) { n++; min = Math.min(min, t); max = Math.max(max, t); }
  }
}
console.log(`\n== 模拟：dayKey=${today} 的归档窗口会捞到 ${n} 条` +
  (n ? `（${hhmm(min)} → ${hhmm(max)}）` : '（空）') + ' ==');
const orphan = [...live.keys()].filter((k) => k !== today);
if (orphan.length) console.log(`⚠ data/logs 里还压着非今天的历史：${orphan.join('、')} —— 这些天如果没被归档过就永远不会进日记/每日记忆`);
