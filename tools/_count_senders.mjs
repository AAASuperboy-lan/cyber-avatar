// 统计导出消息的发言人分布、时间范围，找特定 QQ 的发言
import { readFileSync } from 'node:fs';
const files = process.argv.slice(2);
const want = '100000000';
const bySender = new Map();
const byGroup = new Map();
let min = Infinity, max = 0, total = 0;
const mine = [];
for (const f of files) {
  let lines = [];
  try { lines = readFileSync(f, 'utf8').split('\n').filter(Boolean); } catch { continue; }
  for (const l of lines) {
    let r; try { r = JSON.parse(l); } catch { continue; }
    total++;
    min = Math.min(min, r.t); max = Math.max(max, r.t);
    bySender.set(r.sender_qq, (bySender.get(r.sender_qq) || 0) + 1);
    byGroup.set(r.peer, (byGroup.get(r.peer) || 0) + 1);
    if (r.sender_qq === want) mine.push(r);
  }
}
console.log(`文件: ${files.join(', ')}`);
console.log(`总消息: ${total}`);
if (total) console.log(`时间范围: ${new Date(min * 1000).toLocaleString()} ~ ${new Date(max * 1000).toLocaleString()}`);
console.log(`\n发言最多的 20 人:`);
for (const [s, c] of [...bySender.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(`  ${s}: ${c}`);
console.log(`\n按会话:`);
for (const [g, c] of [...byGroup.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${g}: ${c}`);
console.log(`\n${want} 的发言: ${mine.length} 条`);
for (const r of mine.slice(0, 30)) console.log(`  [${new Date(r.t * 1000).toLocaleString()}] (${r.peer}) ${r.text.slice(0, 80)}`);
