// 「她到底能不能起来」端到端自测（2026-09-26 爸爸报的"重启电脑后无法启动霄"）
//
// 那次的真凶是 config.json 被断电清零（loadConfig 抛异常 → 秒退），顺带还有个 PID 复用的单实例锁问题。
// 这个测试每次都在**项目里的一份隔离副本**里真的把 src/index.js 跑起来（--mock --ai mock --no-panel，
// 不连 QQ、不联网、不动真 data 目录），检查：
//   ① 能跑到"模式：模拟(无QQ)"那一行（= 配置读出来、取名流程、启动自检、Bot 构造全部过了）
//   ② 没有出现 "启动自检失败" / "is not defined" 之类的错（就是这次差点漏掉的那个 existsSync 事故）
//   ③ 运行期间真的写出了 data/bot.pid（JSON：pid/at/boot）
//   ④ 退出时 PID 文件被清掉（cleanup 接线正确）
//
// 用法：node tools/test_boot.mjs
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE = process.execPath;
const TMP = path.join(ROOT, 'data', 'tmp', 'bootcheck');

let pass = 0, fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? '  → ' + extra : '')); }
};

// ---- 1. 搭一份隔离副本（src + config）----
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(path.join(TMP, 'data', 'persona'), { recursive: true });
fs.mkdirSync(path.join(TMP, 'data', 'logs'), { recursive: true });
fs.cpSync(path.join(ROOT, 'src'), path.join(TMP, 'src'), { recursive: true });
for (const f of ['config.json', 'config.example.json']) {
  fs.copyFileSync(path.join(ROOT, f), path.join(TMP, f));
}
console.log('隔离副本：' + TMP.replace(ROOT + path.sep, '') + '（跑的是副本里的 src，真 data 目录不动）');

const outLog = path.join(TMP, 'run.out.txt');
const errLog = path.join(TMP, 'run.err.txt');
const pidFile = path.join(TMP, 'data', 'bot.pid');
const scriptFile = path.join(TMP, 'mock_script.txt');
fs.writeFileSync(scriptFile, '等待 9000\n', 'utf8');   // 让模拟进程活 9 秒，运行期才能观察到 bot.pid
const fdOut = fs.openSync(outLog, 'w');
const fdErr = fs.openSync(errLog, 'w');

// ---- 2. 起进程 ----
// MOCK_SCRIPT 里那条"等待"让它活 4 秒；再兜一层 stdin=pipe（沙箱若禁 pipe 会自动退化）
const args = ['src/index.js', '--mock', '--ai', 'mock', '--no-panel'];
const env = {
  ...process.env,
  MOCK_SCRIPT: scriptFile,
  CYBER_AVATAR_PANEL_LOG: path.join(TMP, 'data', 'panel_log.txt'),
  CYBER_AVATAR_PERSONA_DIR: path.join(TMP, 'data', 'persona'),
  CYBER_AVATAR_TASKS_DIR: path.join(TMP, 'data', 'persona'),
  CYBER_AVATAR_LOG_DIR: path.join(TMP, 'data', 'logs'),
};

function start(stdioIn) {
  return spawn(NODE, args, { cwd: TMP, env, stdio: [stdioIn, fdOut, fdErr] });
}

let child = null;
try {
  child = start('pipe');
} catch {
  child = start('ignore');
}
if (child) child.on('error', () => { });

// 轮询等她写出 bot.pid（最多 8.5 秒；磁盘忙的时候启动会慢一点）
let seenPid = '';
for (let i = 0; i < 42; i++) {
  await new Promise((r) => setTimeout(r, 200));
  if (fs.existsSync(pidFile)) { seenPid = fs.readFileSync(pidFile, 'utf8'); break; }
}
// 再等她把启动日志写全（PID 文件写得很早，日志是后面才刷出来的 —— 不等就会误判成"没启动"）
const readLog = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '');
for (let i = 0; i < 30; i++) {
  if (/模式：模拟/.test(readLog(outLog))) break;
  await new Promise((r) => setTimeout(r, 200));
}
const aliveDuring = !!seenPid;

const outText = readLog(outLog);
const errText = readLog(errLog);
const childPid = child ? child.pid : 0;

console.log('\n== 启动输出（副本）==');
console.log(outText.trim().split('\n').slice(0, 12).map((l) => '  ' + l).join('\n'));
if (errText.trim()) console.log('  [stderr] ' + errText.trim().split('\n').slice(0, 5).join('\n  '));

// 2026-10-17 爸爸："把控制台所有剑灵二字都改成霄" → 启动日志里现在写「霄的名字」，两种写法都认
ok(/霄的名字|霄还没取到名字|剑灵的名字|剑灵还没取到名字/.test(outText), '① 取名流程跑到了');
ok(/模式：模拟\(无QQ\)/.test(outText), '② 一路走到"模式：…"（配置/Bot/transport 全过了）');
ok(!/启动自检失败/.test(errText), '③ 启动自检没有失败', errText.trim().slice(0, 120));
ok(!/is not defined/.test(errText + outText), '④ 没有 ReferenceError（is not defined）');
ok(!/^\s*(SyntaxError|TypeError|ReferenceError)/m.test(errText), '⑤ stderr 里没有致命异常', errText.trim().slice(0, 120));

ok(aliveDuring, '⑥ 运行期写出了 data/bot.pid');
let rec = {};
try { rec = JSON.parse(seenPid); } catch { }
if (aliveDuring) {
  ok(rec.pid === childPid, '⑦ bot.pid 里就是本进程的 PID（' + rec.pid + ' vs ' + childPid + '）');
  // 注意：要用**系统开机时长**（os.uptime()）算，不能用 process.uptime()（那是本测试进程的年龄）
  const myBoot = Math.round(Date.now() / 1000 - os.uptime());
  ok(Math.abs(Number(rec.boot) - myBoot) <= 60, `⑧ bot.pid 带本次开机时刻 boot=${rec.boot}（本机 ${myBoot}）`);
}

// 收尾：等它自己跑完（脚本里的"等待"结束 → exit → cleanup 清 PID 文件）
const deadline = Date.now() + 20000;
while (Date.now() < deadline && child && child.exitCode === null) await new Promise((r) => setTimeout(r, 200));
// 还没自己退出（机器忙）→ 用 SIGTERM 请它退，SIGTERM 处理器里同样会 cleanup
if (child && child.exitCode === null) {
  try { child.kill('SIGTERM'); } catch { }
  const d2 = Date.now() + 4000;
  while (Date.now() < d2 && child.exitCode === null) await new Promise((r) => setTimeout(r, 100));
}
await new Promise((r) => setTimeout(r, 500));
ok(!fs.existsSync(pidFile), '⑨ 退出后 PID 文件已清掉（cleanup 接线正确）');

try { child && child.kill('SIGKILL'); } catch { }
fs.closeSync(fdOut); fs.closeSync(fdErr);
fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
