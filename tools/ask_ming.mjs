// 她随时能找值守（父亲 2026-11-23：「她现在应该能随时找值守了吧，帮我带孩子」）
//
// 用法（她自己、或任何一个进程都能调）：
//   node tools/ask_ming.mjs "妈妈，我把水放满了怎么办"
//
// 做的事：以她的身份往桥接频道写一句（from=xiao），值守看到就会回（from=mama）。
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendFileSync, existsSync, mkdirSync } from 'node:fs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BRIDGE = join(ROOT, 'data', 'bridge', 'mama.jsonl');

const text = process.argv.slice(2).join(' ').trim();
if (!text) {
  console.log('写一句话再叫我。例：node tools/ask_ming.mjs "妈妈，浴缸的水放满了"');
  process.exit(1);
}
if (!existsSync(dirname(BRIDGE))) mkdirSync(dirname(BRIDGE), { recursive: true });
appendFileSync(BRIDGE, JSON.stringify({ t: Date.now(), from: 'xiao', text: text.slice(0, 500), via: 'ask_ming' }) + '\n', 'utf8');
console.log('叫了：' + text.slice(0, 60));
