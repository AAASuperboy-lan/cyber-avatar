// 验证「不再抛弃消息」：塞 3 条互不相关的话（时间回拨 30 秒，跳过 8 秒等待），
// 用 --dry 看它是否逐条照顾，然后清掉。
import { readFileSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const FILE = '<repo>/data/bridge/ming.jsonl';
const before = readFileSync(FILE, 'utf8');
const t0 = Date.now() - 30000;
const tests = [
  { t: t0, from: 'dad', text: '第一件：风扇今天又响了几次。' },
  { t: t0 + 1000, from: 'dad', text: '第二件：明天上午我要出门办事。' },
  { t: t0 + 2000, from: 'dad', text: '第三件：霄今晚那个鱼八股改得怎么样？' },
];
writeFileSync(FILE, before.trimEnd() + '\n' + tests.map((x) => JSON.stringify(x)).join('\n') + '\n', 'utf8');

try {
  const { stdout, stderr } = await run('node', ['--max-old-space-size=384', 'tools/ming_duty.mjs', '--once', '--dry', '--verbose'], { cwd: '<repo>' });
  const out = (String(stdout) + String(stderr)).trim();
  console.log(out ? out.slice(0, 500) : '（没有输出）');
} catch (e) {
  console.log('干跑异常：' + String(e.message).slice(0, 150));
}

writeFileSync(FILE, before, 'utf8');
console.log('🧹 测试消息已删（频道恢复原样）');
