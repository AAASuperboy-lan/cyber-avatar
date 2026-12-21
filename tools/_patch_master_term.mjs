// 批量把"她自己历史发言"里的「主人」改成「爸爸」（只动 self 消息，不动别人的话）
import { readFileSync, writeFileSync, readdirSync, existsSync, copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const LOG = 'data/logs';
const ARCH = 'data/logs_archive';
const AM = 'data/agent_memory.json';
const backupDir = 'data/tmp/patch_master_' + new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
mkdirSync(backupDir, { recursive: true });

let totalChanged = 0;
let filesTouched = 0;

function patchFile(file, label) {
  let raw;
  try { raw = readFileSync(file, 'utf8'); } catch { return; }
  const lines = raw.split('\n');
  let changed = 0;
  const out = lines.map((line) => {
    if (!line.trim()) return line;
    let obj;
    try { obj = JSON.parse(line); } catch { return line; }
    if (!obj || typeof obj.text !== 'string') return line;
    if (!obj.self) return line;                     // 只改她自己说的
    if (!obj.text.includes('主人')) return line;
    obj.text = obj.text.replaceAll('主人', '爸爸');
    changed++;
    return JSON.stringify(obj);
  });
  if (changed) {
    copyFileSync(file, join(backupDir, label.replace(/[\\/]/g, '_')));
    writeFileSync(file, out.join('\n'), 'utf8');
    totalChanged += changed;
    filesTouched++;
    console.log(`  ${label}: 改了 ${changed} 条`);
  }
}

for (const dir of [LOG, ARCH]) {
  if (!existsSync(dir)) continue;
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.jsonl')) patchFile(p, p);
    }
  };
  walk(dir);
}

// 短期记忆里的她自己的话
if (existsSync(AM)) {
  try {
    const j = JSON.parse(readFileSync(AM, 'utf8'));
    let n = 0;
    for (const g of Object.values(j.groups || {})) {
      for (const s of g.says || []) {
        if (s && typeof s.text === 'string' && s.text.includes('主人')) { s.text = s.text.replaceAll('主人', '爸爸'); n++; }
      }
    }
    if (n) { copyFileSync(AM, join(backupDir, 'agent_memory.json')); writeFileSync(AM, JSON.stringify(j, null, 2), 'utf8'); console.log(`  agent_memory.json: 改了 ${n} 条`); totalChanged += n; filesTouched++; }
  } catch (e) { console.log('  agent_memory 处理失败:', e.message); }
}

console.log(`\n合计改动 ${totalChanged} 条，涉及 ${filesTouched} 个文件；备份在 ${backupDir}`);
