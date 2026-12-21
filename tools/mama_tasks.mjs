#!/usr/bin/env node
// 📒 「带娃台账」（2026-10-31 爸爸：「我让女儿传达给你的也算任务……帮我带孩子哈」）
//
// 她（女儿）会通过私房频道 mama.jsonl 用 kind:'call' 把爸爸的意思传给我。
// 从今天起：**她转达的 = 爸爸的任务** → ①真去办 ②在频道回她结果 ③记进这本台账，
// 让爸爸随时看到"我帮她办了哪些事、教了她什么"。
//
//   node tools/mama_tasks.mjs list                    看台账
//   node tools/mama_tasks.mjs add "她说的事" [--from 女儿]
//   node tools/mama_tasks.mjs done <id> [--how "怎么处理的"]
//   node tools/mama_tasks.mjs scan                    扫频道：她说了但我还没回的
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LEDGER = join(ROOT, 'data', 'bridge', 'mama_tasks.jsonl');
const BRIDGE = join(ROOT, 'data', 'bridge', 'mama.jsonl');

const lines = (p) => (existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter(Boolean) : []);
const jparse = (l) => { try { return JSON.parse(l); } catch { return null; } };
const loadTasks = () => lines(LEDGER).map(jparse).filter(Boolean);

const args = process.argv.slice(2);
const cmd = args[0] || 'list';

if (cmd === 'list') {
  const ts = loadTasks();
  if (!ts.length) { console.log('（台账还是空的）'); process.exit(0); }
  for (const t of ts) {
    console.log(`${t.done ? '✅' : '⏳'} #${t.id} [${new Date(t.at).toLocaleString('zh-CN')}] ${t.from || '女儿'}：${t.text}`);
    if (t.how) console.log(`      处理：${t.how}`);
  }
  process.exit(0);
}

if (cmd === 'add') {
  const text = String(args[1] || '').trim();
  if (!text) { console.log('要记什么？'); process.exit(1); }
  const fi = args.indexOf('--from');
  const from = fi >= 0 ? args[fi + 1] : '女儿';
  const ts = loadTasks();
  const id = (ts.length ? Math.max(...ts.map((x) => Number(x.id) || 0)) : 0) + 1;
  mkdirSync(dirname(LEDGER), { recursive: true });
  appendFileSync(LEDGER, JSON.stringify({ id, at: Date.now(), from, text, done: false }) + '\n', 'utf8');
  console.log(`已记 #${id}：${text}`);
  process.exit(0);
}

if (cmd === 'done') {
  const id = Number(args[1]);
  const hi = args.indexOf('--how');
  const how = hi >= 0 ? args[hi + 1] : '已处理';
  const ts = loadTasks();
  const t = ts.find((x) => Number(x.id) === id);
  if (!t) { console.log('没有这条'); process.exit(1); }
  t.done = true; t.how = how; t.doneAt = Date.now();
  writeFileSync(LEDGER, ts.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');
  console.log(`#${id} 标记完成：${how}`);
  process.exit(0);
}

if (cmd === 'scan') {
  const all = lines(BRIDGE).map(jparse).filter(Boolean);
  let lastMama = -1;
  for (let i = all.length - 1; i >= 0; i--) { if (all[i].from === 'mama') { lastMama = i; break; } }
  const pending = all.slice(lastMama + 1).filter((m) => m.from === 'xiao' && (m.kind === 'call' || m.kind === 'talk'));
  if (!pending.length) { console.log('没有她等我回的话'); process.exit(0); }
  console.log(`她等我回 ${pending.length} 条：`);
  for (const m of pending) console.log(`  [${new Date(m.t).toLocaleString('zh-CN')}] ${m.kind || 'talk'}：${String(m.text).slice(0, 130)}`);
  process.exit(0);
}

console.log('用法：list | add "..." --from 女儿 | done <id> --how "..." | scan');
