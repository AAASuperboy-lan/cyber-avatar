// 实测剑灵的「编程 agent」：跑一个真实小任务，确认三层降级、产物、日志
// 用法：node tools/test_coding_agent.mjs ["自定义任务"]
import { runCodeAgent, codingStatus, readCodingLog } from '../src/coding_agent.js';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const task = process.argv.slice(2).join(' ').trim() || '在 data\\coding\\ 下写一个 hello.mjs，输出 hello';

console.log('===== 任务 =====');
console.log(task);

const t0 = Date.now();
let out = '';
try {
  out = await runCodeAgent(task);
} catch (e) {
  out = `runCodeAgent 抛异常：${e.stack || e.message}`;
}
console.log('===== runCodeAgent 返回 =====');
console.log(out);
console.log(`===== 耗时 ${Date.now() - t0}ms =====`);

const target = join(ROOT, 'data', 'coding', 'hello.mjs');
console.log('----- 产物 data/coding/hello.mjs -----');
console.log('存在:', existsSync(target));
if (existsSync(target)) console.log('内容:\n' + readFileSync(target, 'utf8'));

console.log('----- data/coding_log.jsonl 最近 3 条 -----');
for (const e of readCodingLog(3)) console.log(JSON.stringify(e));

console.log('----- codingStatus() -----');
console.log(await codingStatus());
