// 只读诊断：她有多常在"追着问图片"
//   node tools/diag_image_talk.mjs [最多打印几条]
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const N = Number(process.argv[2]) || 15;
const dirs = [join(ROOT, 'data', 'logs'), join(ROOT, 'data', 'logs_archive')];
const files = [];
const walk = (d) => {
  if (!existsSync(d)) return;
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.jsonl')) files.push(p);
  }
};
dirs.forEach(walk);

const RE = /(这图|图片|发的啥|啥图|图里|发的什么|看不清|看不到图|图我|你发的是)/;
const hits = [];
for (const f of files) {
  const gid = basename(f).replace('.jsonl', '');
  const rows = readFileSync(f, 'utf8').split('\n').filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!(r.self || r.ai)) continue;
    if (!RE.test(String(r.text || ''))) continue;
    const near = rows.slice(Math.max(0, i - 3), i);
    if (!near.some((x) => /\[图片\]|\[img:/.test(String(x.text || '')))) continue;
    hits.push({ t: r.t, gid, text: String(r.text) });
  }
}
hits.sort((a, b) => a.t - b.t);
console.log(`她"追着问图片"的发言共 ${hits.length} 条，最近 ${N} 条：`);
for (const h of hits.slice(-N)) console.log(new Date(h.t).toLocaleString('zh-CN'), `[${h.gid}]`, h.text.slice(0, 90));
const byDay = {};
for (const h of hits) {
  const d = new Date(h.t).toISOString().slice(0, 10);
  byDay[d] = (byDay[d] || 0) + 1;
}
console.log('\n按天：', Object.entries(byDay).map(([d, c]) => `${d}=${c}`).join('  '));
