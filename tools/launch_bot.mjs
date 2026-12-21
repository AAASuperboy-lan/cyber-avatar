// tools/launch_bot.mjs —— 把剑灵以「独立进程」方式启动（不随启动它的终端/托管任务退出）
// 用法：node tools/launch_bot.mjs
// 日志：data/bot_out.log、data/bot_err.log（追加写）
import { spawn } from 'node:child_process';
import { openSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PID_FILE = join(ROOT, 'data', 'bot.pid');

// 已经有一个活着的话就别重复启动（index.js 里也有一道锁，这里提前拦一下）
if (existsSync(PID_FILE)) {
  const old = Number(String(readFileSync(PID_FILE, 'utf8')).trim());
  if (old) {
    try { process.kill(old, 0); console.log(`剑灵已经在运行（PID ${old}），不重复启动。`); process.exit(0); }
    catch { /* 旧进程已不在，继续 */ }
  }
}

const out = openSync(join(ROOT, 'data', 'bot_out.log'), 'a');
const err = openSync(join(ROOT, 'data', 'bot_err.log'), 'a');
const child = spawn(process.execPath, ['src/index.js'], {
  cwd: ROOT,
  detached: true,               // 独立进程组：父进程退出也不带走它
  windowsHide: true,
  stdio: ['ignore', out, err],  // 不用管道（沙箱里管道会被拒）
});
child.unref();
console.log(`已独立启动剑灵：PID=${child.pid}（日志 data/bot_out.log）`);
