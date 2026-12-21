#!/usr/bin/env node
// 📥 收件箱读写（挂在本体页那个「塞给我」框后面）
//   node tools\inbox_queue.mjs              看（pending 在前）
//   node tools\inbox_queue.mjs done <t> <备注>
//   node tools\inbox_queue.mjs note <t> <备注>
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const F = join(ROOT, 'data', 'bridge', 'inbox.jsonl');

const load = () => (existsSync(F)
  ? readFileSync(F, 'utf8').split('\n').filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
  : []);
const save = (rows) => writeFileSync(F, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

const [cmd, a1, ...rest] = process.argv.slice(2);
const rows = load();

if (!cmd || cmd === 'list') {
  if (!rows.length) { console.log('收件箱是空的。'); process.exit(0); }
  const sorted = rows.slice().sort((a, b) => (a.state === 'pending' ? -1 : 0) - (b.state === 'pending' ? -1 : 0));
  for (const r of sorted) {
    console.log(new Date(r.t).toLocaleString('zh-CN') + '  [' + r.state + ']  ' + r.text + (r.note ? '\n    → ' + r.note : ''));
  }
  process.exit(0);
}

const t = Number(a1);
const hit = rows.find((r) => r.t === t);
if (!hit) { console.log('没这条'); process.exit(1); }

if (cmd === 'done') {
  hit.state = 'done';
  hit.doneAt = Date.now();
  if (rest.length) hit.note = rest.join(' ');
  save(rows);
  console.log('已标 done：' + hit.text);
} else if (cmd === 'note') {
  hit.note = rest.join(' ');
  if (hit.state === 'pending') hit.state = 'picked';
  save(rows);
  console.log('记下了');
} else {
  console.log('用法：list | done <t> [备注] | note <t> <备注>');
}
