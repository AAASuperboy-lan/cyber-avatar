#!/usr/bin/env node
// 🧽 一次性记忆清除：按 src/cleanup.js 里的 PURGES 清单，把某场冲突从她所有记忆里抹掉。
//
// 用法：
//   node tools/cleanup_conflict.mjs            # 先看（dry-run，不落盘）
//   node tools/cleanup_conflict.mjs --apply    # 真删，并写一行面板日志
//
// 判据（只删这场冲突，绝不误伤同群其它聊天）：
//   · 她自己在这个时间窗里说的每一句；
//   · 对方在这个窗里"@了她 / 回复了她 / 被她回复 / 内容是冲突关键词"的每一句；
//   · 主人本人的发言、无关第三方（例如同期发广告的人）、纯图片/纯符号一律不动。
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runConflictPurges, PURGES } from '../src/cleanup.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const apply = process.argv.slice(2).includes('--apply');

const fmt = (ms) => {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

let panel = null;
if (apply) {
  const mod = await import('../src/panel.js');
  panel = mod.appendPanelLog;
}

console.log(`模式：${apply ? '真删（--apply）' : '预演（dry-run，不落盘）'}｜ROOT=${ROOT}`);
for (const s of PURGES) console.log(`清除清单：${s.id} 群 ${s.groupId} ${s.from} ~ ${s.to}｜${s.note}`);

const res = runConflictPurges({ root: ROOT, panel, dryRun: !apply, silent: true });

for (const item of res.items) {
  console.log(`\n=== 「${item.id}」群 ${item.groupId} ===`);
  for (const lg of item.logs) {
    console.log(`  日志 ${lg.path}`);
    console.log(`    ${lg.before} → ${lg.after}（删 ${lg.removed} 条）`
      + `${lg.reasons ? `  [自己 ${lg.reasons.self}｜@她 ${lg.reasons.atHer}｜回复她 ${lg.reasons.replyToHer}｜关键词 ${lg.reasons.keyword}｜她回复过 ${lg.reasons.sheReplied}]` : ''}`);
    for (const r of lg.records || []) {
      console.log(`      - ${fmt(Number(r.t) > 1e12 ? Number(r.t) : Number(r.t) * 1000)} ${r.self ? '【她自己】' : `${r.name}(${r.uid})`}：${String(r.text).slice(0, 90)}`);
    }
  }
  if (item.memory) console.log(`  短期记忆 ${item.memory.path}：says ${item.memory.saysBefore} → -${item.memory.saysRemoved}，task 清 ${item.memory.tasksCleared}`);
  for (const p of item.people) {
    console.log(`  熟人备忘 ${p.path}：要点 ${p.pointsBefore}，删 ${p.pointsRemoved}`);
    for (const r of p.removed) console.log(`      - ${r.name}：${r.point}`);
  }
  for (const d of item.diary) console.log(`  日记 ${d.path}：删 ${d.sentencesRemoved} 句`);
  if (item.config) console.log(`  config：self_msgs ${item.config.selfMsgsBefore} → -${item.config.selfMsgsRemoved}，accuse_streak 清 ${item.config.accuseCleared.length}`);
  console.log(`  小计：日志删 ${item.removed} 条；${item.changed ? '有改动' : '无命中（已清理过/不存在）'}`);
}

console.log(`\n合计：日志 ${res.logsBefore} → ${res.logsAfter}（删 ${res.totalRemovedLogs} 条）`);
console.log(apply ? '✔ 已落盘' : '（预演结束；要真删请加 --apply）');
