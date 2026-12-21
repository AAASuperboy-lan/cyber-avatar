// 🧹 清掉开发者页的"内部判定噪音"（爸爸 2026-10-16）
//
// 为什么用 node 而不是 PowerShell：爸爸今天用 PS 清这个文件时把 108 行清成了 0 行 ✗。
// 这里只做三件事，且**只丢两类行**，其它一行不动：
//   ① 先备份成 prompts.jsonl.bak-2026-10-16-清内部判定
//   ② 逐行 JSON.parse → 丢掉 (label === '未标注通道' 或 /^\s*内部判定/ 匹配 label) **且** system 字符数 < 200 的行
//   ③ fs.writeFileSync 写回（UTF-8 无 BOM），并打印"清了哪些、剩哪些、抽样"
import { readFileSync, writeFileSync, copyFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const F = join(ROOT, 'data', 'dev', 'prompts.jsonl');
const BAK = F + '.bak-2026-10-16-清内部判定';

const before = readFileSync(F, 'utf8').replace(/^\uFEFF/, '');
copyFileSync(F, BAK);                                  // ① 备份（原文件一个字节不改）

const lines = before.split('\n');
const keep = [];
const dropped = [];
const parseErr = [];
for (const raw of lines) {
  const line = raw.replace(/\r$/, '');
  if (!line.trim()) continue;                          // 空行不写回（原文件本来也没有）
  let j = null;
  try { j = JSON.parse(line); } catch { parseErr.push(line.slice(0, 80)); keep.push(line); continue; }
  const label = String(j.label || '');
  const sysChars = (j && j.chars && Number(j.chars.system)) || 0;
  const isNoise = (label === '未标注通道' || /^\s*内部判定/.test(label)) && sysChars < 200;
  if (isNoise) { dropped.push({ t: j.t, label, sysChars, kind: j.kind }); continue; }
  keep.push(line);
}
if (parseErr.length) console.log('⚠ 有没法解析的行（原样保留）：', parseErr.length, parseErr.slice(0, 3));

const out = keep.join('\n') + '\n';                    // ③ 写回（UTF-8，Node 的 utf8 不带 BOM）
writeFileSync(F, out, { encoding: 'utf8' });

const readBack = readFileSync(F, 'utf8');
const bom = readBack.charCodeAt(0) === 0xFEFF;
const kept = readBack.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const sysLens = kept.map((x) => Number((x.chars && x.chars.system) || 0));

console.log('=== 清内部判定噪音 ===');
console.log('备份 →', BAK, '(', statSync(BAK).size, '字节 )');
console.log('清掉 =', dropped.length, '条 | 剩下 =', kept.length, '条 | 文件 =', statSync(F).size, '字节 | BOM =', bom);
console.log('\n被清掉的行：');
for (const d of dropped) console.log('  -', new Date(d.t).toLocaleTimeString('zh-CN', { hour12: false }), '| label=', JSON.stringify(d.label), '| system=', d.sysChars, '字符 | kind=', d.kind);
const head = kept[0], tail = kept[kept.length - 1];
const big = sysLens.filter((n) => n > 2000).length;
console.log('\n抽样（证明本体提示词没被截断/没被删）：');
console.log('  首条：', JSON.stringify(head.label), '| system', head.chars.system, '字符 | user', head.chars.rest, '字符');
console.log('  末条：', JSON.stringify(tail.label), '| system', tail.chars.system, '字符 | user', tail.chars.rest, '字符');
console.log('  其中 system > 2000 字符的本体提示词 =', big, '条 | 最小 system =', Math.min(...sysLens), '字符 | 最大 =', Math.max(...sysLens));
const anyNoise = kept.some((x) => (String(x.label) === '未标注通道' || /^\s*内部判定/.test(String(x.label))) && Number((x.chars && x.chars.system) || 0) < 200);
console.log('  剩下还有内部判定噪音吗 →', anyNoise ? '⚠ 还有' : '✔ 没有了');
