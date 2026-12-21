// 语法自检：node tools/check_syntax.mjs [目录=src]
// 用子进程 node --check 逐个文件检查。注意：**不要用管道**收输出（沙箱下 pipe 会被拒 EPERM，
// 会变成"假语法错误"）——失败详情写到临时文件再读（文件重定向不受限）。
import { execFileSync } from 'node:child_process';
import { readdirSync, existsSync, openSync, closeSync, readFileSync, rmSync, mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.resolve(ROOT, process.argv[2] || 'src');
if (!existsSync(dir)) { console.log('目录不存在: ' + dir); process.exit(2); }
const files = readdirSync(dir).filter((f) => f.endsWith('.js')).sort();
const tmp = mkdtempSync(path.join(os.tmpdir(), 'syntaxchk-'));
const bad = [];
const errs = [];
for (const f of files) {
  const p = path.join(dir, f);
  const logFile = path.join(tmp, f + '.err.txt');
  const fd = openSync(logFile, 'w');
  let status = 0;
  try {
    execFileSync(process.execPath, ['--check', p], { stdio: ['ignore', fd, fd] });
  } catch (e) {
    status = Number(e.status) || 1;
  } finally {
    closeSync(fd);
  }
  if (status !== 0) {
    bad.push(f);
    try {
      const detail = readFileSync(logFile, 'utf8').trim().split('\n').slice(0, 3).join(' / ');
      errs.push(f + ': ' + detail);
    } catch { errs.push(f + ': (读不到详情)'); }
  }
}
try { rmSync(tmp, { recursive: true, force: true }); } catch { }
console.log(`检查 ${files.length} 个文件，语法有问题 ${bad.length} 个`);
for (const b of bad) console.log('  ❌ ' + b);
for (const e of errs) console.log('     ' + e.slice(0, 200));
process.exit(bad.length ? 1 : 0);
