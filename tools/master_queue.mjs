#!/usr/bin/env node
// 📥 本体队列的读写小工具（给人用，不跑常驻）
//   node tools\master_queue.mjs            看队列（pending 在前）
//   node tools\master_queue.mjs done <t>   把某条标成 done
//   node tools\master_queue.mjs note <t> <文字>  记一句"我怎么处理的"
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const F = join(ROOT, 'data', 'bridge', 'master_cmd.jsonl');

function load() {
  if (!existsSync(F)) return [];
  return readFileSync(F, 'utf8').split('\n').filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
function save(rows) {
  writeFileSync(F, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
}

const [cmd, a1, ...rest] = process.argv.slice(2);
const rows = load();

if (!cmd || cmd === 'list') {
  if (!rows.length) { console.log('队列是空的。'); process.exit(0); }
  for (const r of rows) {
    console.log(new Date(r.t).toLocaleString('zh-CN') + '  [' + r.state + ']  ' + r.text + (r.note ? '\n    → ' + r.note : ''));
  }
  process.exit(0);
}

if (cmd === 'done') {
  const t = Number(a1);
  const hit = rows.find((r) => r.t === t);
  if (!hit) { console.log('没这条'); process.exit(1); }
  hit.state = 'done';
  hit.doneAt = Date.now();
  if (rest.length) hit.note = rest.join(' ');
  save(rows);
  console.log('已标 done：' + hit.text);
  process.exit(0);
}

if (cmd === 'note') {
  const t = Number(a1);
  const hit = rows.find((r) => r.t === t);
  if (!hit) { console.log('没这条'); process.exit(1); }
  hit.note = rest.join(' ');
  if (hit.state === 'pending') hit.state = 'picked';
  save(rows);
  console.log('记下了：' + hit.note);
  process.exit(0);
}

console.log('用法：list | done <t> [note] | note <t> <文字>');
