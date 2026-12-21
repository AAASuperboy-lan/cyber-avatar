#!/usr/bin/env node
// 📚 看她"训练集"的查看器（本地 Qwen 微调用的语料）
// ─────────────────────────────────────────────────────────────
// 训练集是什么：tools/export_qwen_corpus.mjs 从**群聊日志**里挑出**本人的发言**当"要学的答案"、
//   别人的发言当"语境"，打包成 OpenAI/ShareGPT 风格的 messages 数据（一行一条样本）：
//     {"messages":[{role:"system"},{role:"user"},{role:"assistant"}]}
//   system = 她的身份 + 说话风格档案（data/persona/style.md 全文）+ 安全红线
//   user   = 当时群里最近的几条对话（别人的话是语境）
//   assistant = 本人（大号 100000000 / 小号 100000001）当时真发的那句 ← 这就是"要学的话"
//
// 用法：
//   node tools/view_training.mjs                 概览 + 抽 3 条样本
//   node tools/view_training.mjs --n 8           看 8 条
//   node tools/view_training.mjs --grep 喵       只看含"喵"的样本
//   node tools/view_training.mjs --from-end      从最新的往前看
//   node tools/view_training.mjs --stats         只看统计（长度分布/重复情况），不打印样本
//   node tools/view_training.mjs --file val      看 val.jsonl（train / corpus 同理）
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 默认看给本地 Qwen 的那份；--dir data/self_corpus 就是看"她自己的那份语料"
const DIR = join(ROOT, String(flag0('dir', 'data/qwen_training') || 'data/qwen_training').replace(/\//g, '\\'));
function flag0(name, dflt = '') { const i = process.argv.indexOf('--' + name); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt; }

const args = process.argv.slice(2);
const flag = (name, dflt = '') => { const i = args.indexOf('--' + name); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : dflt; };
const N = Number(flag('n', 3)) || 3;
const GREP = String(flag('grep', '') || '');
const FROM_END = !!flag('from-end', false);
const ONLY_STATS = !!flag('stats', false);
const WHICH = String(flag('file', 'corpus') || 'corpus');
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + `…（共 ${t.length} 字）` : t; };
const mb = (n) => (n / 1024 / 1024).toFixed(2) + ' MB';

if (!existsSync(DIR)) { console.log('没有 data/qwen_training —— 先跑：node tools/export_qwen_corpus.mjs'); process.exit(1); }

console.log(`=== ${DIR.slice(DIR.indexOf('data'))} 里有什么 ===`);
for (const f of readdirSync(DIR)) {
  const st = statSync(join(DIR, f));
  console.log(`  ${f.padEnd(14)} ${mb(st.size).padStart(8)}   改动 ${new Date(st.mtimeMs).toLocaleString('zh-CN', { hour12: false })}`);
}

const file = join(DIR, `${WHICH}.jsonl`);
if (!existsSync(file)) { console.log(`\n没有 ${WHICH}.jsonl`); process.exit(1); }
const raw = readFileSync(file, 'utf8').trim();
const lines = raw ? raw.split(/\r?\n/) : [];
let rows = [];
for (const l of lines) { try { rows.push(JSON.parse(l)); } catch { /* 跳过坏行 */ } }

console.log(`\n=== ${WHICH}.jsonl：${rows.length} 条样本（${mb(Buffer.byteLength(raw))}）===`);

// 统计
const asst = rows.map((r) => String((r.messages || []).find((m) => m.role === 'assistant')?.content || ''));
const user = rows.map((r) => String((r.messages || []).find((m) => m.role === 'user')?.content || ''));
const bucket = (arr) => {
  const b = { '≤5 字': 0, '6~15 字': 0, '16~40 字': 0, '>40 字': 0 };
  for (const t of arr) { const n = t.length; if (n <= 5) b['≤5 字']++; else if (n <= 15) b['6~15 字']++; else if (n <= 40) b['16~40 字']++; else b['>40 字']++; }
  return b;
};
const avg = (a) => (a.length ? (a.reduce((s, x) => s + x.length, 0) / a.length).toFixed(1) : '0');
console.log(`  "要学的那句"（assistant）平均 ${avg(asst)} 字，最长 ${Math.max(0, ...asst.map((s) => s.length))} 字`);
console.log('  长度分布：' + Object.entries(bucket(asst)).map(([k, v]) => `${k} ${v} 条`).join(' ｜ '));
console.log(`  语境（user）平均 ${avg(user)} 字`);
const dup = new Map();
for (const t of asst) dup.set(t, (dup.get(t) || 0) + 1);
const dups = [...dup.entries()].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]);
console.log(`  重复的"要学的话"：${dups.length} 种（最多重复 ${dups[0] ? dups[0][1] : 0} 次）` + (dups[0] ? `，比如「${clip(dups[0][0], 24)}」` : ''));
// 🧽 还能再洗的几种（2026-10-11 顺手数出来给他看）
const dupAt = asst.filter((t) => /(@[^\s@]{1,24})\s*[，,]?\s*\1/.test(t));
const stillMark = asst.filter((t) => /\[(图片|表情\d*|face:)/.test(t));
const multiLine = asst.filter((t) => t.includes('\n'));
console.log(`  仍可再洗的：同一人 @ 连写两遍 ${dupAt.length} 条 ｜ 还带 [图片]/[表情] 标记 ${stillMark.length} 条 ｜ 连发多条并成一句 ${multiLine.length} 条`);
if (dupAt[0]) console.log(`    例（@ 连写两遍）：「${clip(dupAt[0], 60)}」`);
if (stillMark[0]) console.log(`    例（还带标记）：「${clip(stillMark[0], 60)}」`);
if (ONLY_STATS) process.exit(0);

// 抽样
let idx = rows.map((_, i) => i);
if (GREP) idx = idx.filter((i) => raw.includes('') && JSON.stringify(rows[i]).includes(GREP));
console.log(`\n=== 抽样（${GREP ? `含「${GREP}」的 ` : ''}${idx.length} 条里取 ${Math.min(N, idx.length)} 条）===`);
const pick = FROM_END ? idx.slice(-Math.min(N, idx.length)).reverse() : idx.slice(0, Math.min(N, idx.length));
for (const i of pick) {
  const r = rows[i];
  const sys = String((r.messages || []).find((m) => m.role === 'system')?.content || '');
  const u = String((r.messages || []).find((m) => m.role === 'user')?.content || '');
  const a = String((r.messages || []).find((m) => m.role === 'assistant')?.content || '');
  console.log(`\n── 第 ${i + 1} 条 ─────────────────────────`);
  console.log('  【system 开头】' + clip(sys.split('【说话风格档案】')[0], 150));
  console.log('  【system 结尾】' + clip(sys.slice(-120), 120));
  console.log('  【user/语境】' + clip(u, 260));
  console.log('  【assistant/要学她这么说话】' + clip(a, 200));
}
console.log('\n（system 里那份完整风格档案就是 data/persona/style.md；要重新生成训练集：node tools/export_qwen_corpus.mjs --months 3 --context 6）');
