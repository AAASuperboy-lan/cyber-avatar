#!/usr/bin/env node
// 手动补账：把 data/logs 里还压着的"旧日子"各整理一遍
//   node tools/run_memory_backlog.mjs [最多补几天，默认 3]
//
// 为什么需要它：夜间整理只在"夜里那觉"触发（src/sleep.js 的 sleepNow → maybeConsolidate）。
// 她的作息是 01:00 睡，如果那一觉被爸爸叫醒、或者当晚因为 sleptDayKey 已记过而不再睡，
// 那天的整理就要等下一次入睡 —— 中间这几天 data/logs 会一直压着（2026-09-25 压了 2929 条）。
// 这个脚本只处理**比"刚过完的那天"更早**的日子，不会碰今天、也不会把今天标记成"已整理"。
//
// ⚠ 它会真的调模型、真的写 data/persona（① 每日群记忆 / ② 群友记忆）并搬 data/logs → logs_archive。
import { loadConfig } from '../src/config.js';
import * as SL from '../src/sleep.js';

const limit = Number(process.argv[2]) || 3;
const cfg = loadConfig();
console.log(`补账开始：最多 ${limit} 天，日志目录 ${SL.sleepPaths.logs}`);
const done = await SL.consolidateBacklog(null, cfg, { limit });
console.log(done.length ? `补账完成：${done.join('、')}` : '补账完成：没有需要补的日子（data/logs 里只剩今天/刚过完那天）');
