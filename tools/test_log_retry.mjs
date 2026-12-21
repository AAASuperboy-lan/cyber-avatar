// 🧪 日志写入"撞锁"自测（2026-10-17）
// 事故：bot_err.log 里出现 4 次
//   `记录失败 EBUSY: resource busy or locked, open '...data\logs\100000002.jsonl'`
//   → 一次撞锁就整条消息丢（记忆统计、token 账目跟着少一条）。
// 修法：utils.appendLineRetry / writeFileRetry（退避重试 + 内存队列补写）。
// 这个测试钉住：① 正常写不丢 ② 写不进去时不抛、进队列 ③ 下次能补写回来 ④ writeFileRetry 同样抗失败
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(ROOT, 'data', 'tmp', 'logretry');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

const U = await import('../src/utils.js');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✔ ' + l); } else { fail++; console.log('  ✘ ' + l + (extra ? '   ' + extra : '')); } };

console.log('== ① 正常追加（不该丢行）==');
{
  const f = path.join(TMP, 'a.jsonl');
  ok(U.appendLineRetry(f, '{"n":1}\n') === true, '第一次写成功');
  ok(U.appendLineRetry(f, '{"n":2}\n') === true, '第二次写成功');
  const lines = fs.readFileSync(f, 'utf8').trim().split('\n');
  ok(lines.length === 2 && lines[0] === '{"n":1}' && lines[1] === '{"n":2}', '两行都在、顺序对', JSON.stringify(lines));
}

console.log('== ② 写不进去（模拟被占用/路径坏）：不抛，进队列 ==');
{
  const bad = path.join(TMP, 'no_such_dir', 'x.jsonl');   // 父目录不存在 → appendFileSync 抛 ENOENT
  let threw = false;
  let r = null;
  try { r = U.appendLineRetry(bad, '{"lost":1}\n'); } catch { threw = true; }
  ok(!threw, '没有抛异常（以前这里是裸 appendFileSync，撞锁/坏路径就整条丢）');
  ok(r === false, '返回 false（明说这次没写进去）');
  ok(U.pendingLogWrites() >= 1, `挂进内存队列等着补写（当前挂起 ${U.pendingLogWrites()} 条）`);
}

console.log('== ③ 下次写日志时把挂起的补回去 ==');
{
  // 把坏路径的目录建出来，再写一条新的 → 上一次挂起的那条应该先被补上
  const dir = path.join(TMP, 'no_such_dir');
  fs.mkdirSync(dir, { recursive: true });
  const f2 = path.join(TMP, 'b.jsonl');
  U.appendLineRetry(f2, '{"n":9}\n');
  const flushed = fs.existsSync(path.join(dir, 'x.jsonl')) ? fs.readFileSync(path.join(dir, 'x.jsonl'), 'utf8').trim() : '';
  ok(flushed.includes('"lost":1'), '挂起的那条被补写回来了', flushed);
  ok(U.pendingLogWrites() === 0, `队列清空（当前 ${U.pendingLogWrites()} 条）`);
}

console.log('== ④ writeFileRetry：整文件重写也抗失败 ==');
{
  const f = path.join(TMP, 'c.md');
  ok(U.writeFileRetry(f, 'hello') === true, '正常写成功');
  ok(fs.readFileSync(f, 'utf8') === 'hello', '内容对');
  let threw = false;
  let r = null;
  try { r = U.writeFileRetry(path.join(TMP, 'nope', 'd.md'), 'x'); } catch { threw = true; }
  ok(!threw && r === false, '写不进去时返回 false、不抛');
}

console.log('== ⑤ 真的被别的进程独占时也能重试成功（Windows 文件锁）==');
{
  // 用一个子进程以"独占"方式打开文件并持有 120ms，主进程这时写 → 前几次会失败、后面重试应成功
  const f = path.join(TMP, 'locked.jsonl');
  fs.writeFileSync(f, '');
  const lockScript = `
    const fs = require('node:fs');
    const fd = fs.openSync(${JSON.stringify(f)}, 'r+');
    fs.writeSync(process.stdout, 'LOCKED');
    setTimeout(() => { fs.closeSync(fd); }, 140);
    setTimeout(() => process.exit(0), 400);
  `;
  const { spawnSync } = await import('node:child_process');
  // 子进程跑起来后立刻写（用 spawn + 立即写，模拟真实抢锁）
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, ['-e', lockScript], { stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise((r) => setTimeout(r, 40));
  const wrote = U.appendLineRetry(f, '{"after_lock":1}\n');
  await new Promise((r) => { child.on('exit', r); setTimeout(r, 800); });
  const txt = fs.readFileSync(f, 'utf8');
  ok(wrote === true, '抢锁期间写入最终成功（重试生效）');
  ok(txt.includes('after_lock'), '内容确实落在文件里', JSON.stringify(txt));
  void spawnSync;
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
