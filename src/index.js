// 入口：node src/index.js [--mock] [--ai deepseek|mock] [--no-panel]
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { decideInstance, claimPidFile, releasePidFile, waitForPidExit, acquireLockFile, releaseLockFile } from './single_instance.js';
import { createOneBotTransport } from './onebot.js';
import { createMockTransport } from './mock.js';
import { AvatarBot } from './bot.js';
import { startPanelServer } from './panel_server.js';
import { appendPanelLog } from './panel.js';
import { ensureSpiritName } from './spirit.js';
import { runConflictPurges } from './cleanup.js';
import { log, logErr } from './utils.js';
import { installBootLog } from './boot_log.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PID_FILE = join(ROOT, 'data', 'bot.pid');
const STATUS_FILE = join(ROOT, 'data', 'status.json');
const BOOT_FILE = join(ROOT, 'data', 'bot_boot.json');

// 📝 2026-10-17（爸爸："立即重启按钮是坏的，你来修"）：
//   日志改由**自己**追加（启动器不再用 cmd `>>` 重定向）—— 见 src/boot_log.js 里那起事故的来龙去脉：
//   cmd 的 `>>` 会独占 bot_out.log，自重启时新实例一打开就 EBUSY → 新实例压根起不来 → 重启必然失败。
//   放在最前面（第一行日志之前）安装，才不漏掉启动阶段的输出。
try {
  installBootLog({
    outFile: join(ROOT, 'data', 'bot_out.log'),
    errFile: join(ROOT, 'data', 'bot_err.log'),
  });
} catch { /* 日志装不上不影响启动 */ }

// 🩸 2026-10-14：给"自重启"留一个**不依赖旧进程退出**的心跳。
//   背景：旧进程要能确认"新实例真的起来了"才敢退出（那天 explorer 拉 VBS 只是 spawn 成功、
//   VBS 压根没跑，旧进程 1.5 秒后照常退出 → 她直接没了）；可 data/bot.pid 要等交接完成
//   （旧进程先退）才会被新实例认领 —— 拿它当信号就是死锁。所以这里**一启动就先写一行**。
try {
  writeFileSync(BOOT_FILE, JSON.stringify({ pid: process.pid, at: Date.now() }), 'utf8');
} catch { /* 写不了也不影响启动 */ }

const argv = process.argv.slice(2);
const isMock = argv.includes('--mock');
const noPanel = argv.includes('--no-panel');
const aiIdx = argv.indexOf('--ai');
let aiMode = 'deepseek';
if (aiIdx !== -1 && argv[aiIdx + 1]) aiMode = argv[aiIdx + 1];

const cfg = loadConfig();
if (!cfg.owner_qq) {
  log('警告：config.json 里 owner_qq 为空，请填写爸爸 QQ 号后重启（否则私聊指令无法识别为“爸爸”）。');
}

// 单实例锁：已在运行就不许再开（防止两个剑灵同时回话/重复记录）
// 判定逻辑抽在 src/single_instance.js（含 2026-09-26"重启后起不来"那起 PID 复用的完整来龙去脉 + 离线自测）
if (!isMock) {
  const d = decideInstance({ pidFile: PID_FILE, statusFile: STATUS_FILE, selfPid: process.pid });
  if (d.action === 'exit') {
    log(d.message);
    // ⚠ 2026-09-28 真事故（爸爸："自升级到一半连接全部断掉了"）：自重启时新进程常常**比旧进程先起来**
    //   （旧进程要先 spawn 隐藏启动器、再等 1.5 秒才退），新进程看到"锁里的 PID 还在"就干净退出，
    //   紧接着旧进程也退了 → 两边都没了，她断了 10 分钟。这里改成：**先等旧实例走掉**，等到了就接管。
    //   真在跑的老实例（不是自重启）→ 等不到，照旧退出，行为不变。
    log(`data/bot.pid 里是 PID ${d.oldPid}：先等它 15 秒（自重启交接时它马上就会退出）…`);
    const gone = await waitForPidExit(d.oldPid, 15000);
    if (!gone) {
      log('旧实例还在跑 → 本次启动退出（要重启请先停止它）。');
      process.exit(0);
    }
    log(`旧实例（PID ${d.oldPid}）已经退出 → 本次接管（自重启的正常交接）。`);
  } else if (d.message) log(d.message);
}

// 自己写 PID（JSON：pid + 写入时刻 + 本次开机时刻，供上面的"PID 复用"判定用）
// 🚧 2026-10-01 加的第二道闸：**进程级独占锁**（data/bot.lock）。
//   起因：昨天起来的那个实例卡住了但进程还在，bot.pid 又被后来的实例覆盖过几轮 →
//   那个"隐形"的旧实例一直占着 NapCat，重启几次都杀不掉它（两个实例连着同一个 QQ）。
//   bot.pid 只是一张纸条（谁都能覆盖），这个 lock 文件是"谁先开谁持有、句柄不放"，
//   holder 还活着就坚决不再起第二个实例。
let lockFd = -1;
if (!isMock) {
  const lockPath = join(ROOT, 'data', 'bot.lock');
  const lk = acquireLockFile(lockPath, process.pid);
  if (!lk.ok) {
    if (lk.reason === 'held' || lk.reason === 'self') {
      const msg = `已经有一个剑灵进程（PID ${lk.holder}）握着独占锁 data/bot.lock —— 本次启动退出`
        + `（这跟 bot.pid 里写的是谁无关：bot.pid 被覆盖过也照样能挡住重复实例）。`;
      log(msg);
      appendPanelLog(`🚫 ${msg}`);
      process.exit(0);
    }
    logErr(`独占锁 data/bot.lock 打不开（${lk.reason}）→ 继续用 bot.pid 那套判定，先跑起来`);
  } else {
    lockFd = lk.fd;
  }
}
claimPidFile(PID_FILE, process.pid);
// 退出时清 PID 文件 + 放掉独占锁（文件末尾已有 SIGINT/SIGTERM/exit 三处调用 cleanup()）
function cleanup() {
  try { releasePidFile(PID_FILE); } catch { /* ignore */ }
  try { releaseLockFile(join(ROOT, 'data', 'bot.lock'), lockFd); } catch { /* ignore */ }
}

const transport = isMock ? createMockTransport({}) : createOneBotTransport({});

// 🧽 一次性记忆清除（爸爸 2026-09-25 的要求）：把某场冲突从聊天日志 / 归档 / 熟人备忘 /
//    短期记忆 / 日记 / 群状态残留里整段抹掉。**幂等**——没有命中就不写任何文件，
//    所以每次启动顺手跑一遍是安全的；还能兜住"上一个进程的内存缓存把删掉的内容又写回来"。
//    不用 mock 模式也能跑（纯文件操作，不连网、不连 QQ）。
try {
  const purged = runConflictPurges({ root: ROOT, panel: appendPanelLog });
  if (purged.changed) {
    log(`🧽 启动清理完成：日志 ${purged.logsBefore} → ${purged.logsAfter}（删 ${purged.totalRemovedLogs} 条）`);
  }
} catch (e) {
  logErr('启动清理失败（不影响正常聊天）: ' + e.message);
}

// 🪭 剑灵取名：spirit_name 为空时，让它自己取一个（写回 config.json + 面板日志）；名字一旦定下不再改
try {
  const named = await ensureSpiritName({ cfg });
  if (named.created) {
    log(`女儿的名字已定：${named.name}（已写回 config.json；连上 QQ 后会私聊告诉主人）`);
  } else if (!named.name) {
    logErr(`女儿还没取到名字（${named.error || 'spirit_name 为空'}），下次启动会再试`);
  } else {
    log(`女儿的名字：${named.name}`);
  }
} catch (e) {
  logErr('女儿取名流程异常: ' + e.message);
}

// 🪟 静默拉起自检（爸爸 2026-09-26：控制台/命令行窗口一直弹出）
//    · 自动拉起 / 自重启统一走 tools/start_bot_hidden.vbs（explorer→wscript，窗口模式 0 = 全隐藏），
//      见 src/hidden_launch.js；本文件自己**不 spawn 任何进程**，没有任何可见窗口风险。
//    · 这里只做一次"文件在不在"的检查 + 读一眼夜间记忆整理的"整理中"标记，都只写 data/panel_log.txt。
try {
  const { launchPaths } = await import('./hidden_launch.js');
  const { isConsolidating } = await import('./sleep.js');
  if (!existsSync(launchPaths.vbs)) {
    appendPanelLog('⚠ 找不到 tools/start_bot_hidden.vbs → 自动拉起/自重启只能退化到「启动分身.bat」（最小化窗口）');
  }
  const busy = isConsolidating();
  if (busy && busy.stale) {
    appendPanelLog(`🧠 data/sleep.json 里挂着过期的"记忆整理中"标记（${busy.dayKey || '未知日期'}）→ 已按"没在整理"处理`);
  }
} catch (e) { logErr('启动自检失败（不影响正常聊天）: ' + e.message); }

const bot = new AvatarBot(transport, { aiMode });
transport.setHandler((evt) => bot.onEvent(evt));
let panel = null;
if (!noPanel) {
  try { panel = startPanelServer(); } catch (e) { logErr('控制台启动失败: ' + e.message); }
}

// 🌐 全局人物索引（2026-09-29 爸爸：记忆改全局 + 按 QQ 号认人）：开机顺手刷一份给人看的
//    data/persona/people_index.md（只读聚合，不动各群自己的记忆；失败不影响启动）
try {
  const { writePeopleIndex } = await import('./global_view.js');
  const r = writePeopleIndex({ cfg: loadConfig() });
  if (r.ok) log(`🌐 全局人物索引已更新：${r.people} 人 / ${r.groups} 个群 → data/persona/people_index.md`);
  else logErr('全局人物索引写入失败: ' + r.error);
} catch (e) { logErr('全局人物索引异常: ' + e.message); }

log(`模式：${isMock ? '模拟(无QQ)' : 'NapCat 实连'} | AI：${aiMode} | PID=${process.pid} | 数据目录：cyber-avatar/data`);
transport.start();

// 🧬 升级交接单（2026-09-28 事故后加的）：自升级重启时，旧进程在自杀前写下
//    data/selfupgrade_pending.json（备份目录 + 任务 + 回滚次数）。**能走到这里的就说明这一版代码
//    能加载** → 升级算成功：清掉单子 + 告诉爸爸一声。
//    起不来那种情况由外部看门狗 tools/watchdog.mjs 按这张单子做回滚 + 再拉起。
try {
  const pendFile = join(ROOT, 'data', 'selfupgrade_pending.json');
  if (existsSync(pendFile)) {
    const p = JSON.parse(readFileSync(pendFile, 'utf8').replace(/^\uFEFF/, ''));
    rmSync(pendFile, { force: true });
    const tries = Number(p.tries) || 0;
    const msg = tries > 0
      ? `↩ 上一版升级没起来，看门狗已经按交接单回滚到升级前（备份：${basename(String(p.backup || ''))}），我这边已经正常上线。`
      : `✅ 升级重启成功，我已经上线（备份：${basename(String(p.backup || ''))}）。`;
    appendPanelLog(msg);
    try { bot.ownerSay(msg); } catch { /* ignore */ }
  }
} catch (e) { logErr('升级交接单处理失败: ' + e.message); }

process.on('SIGINT', () => { log('收到退出信号，再见～'); transport.stop(); try { panel && panel.close(); } catch {} cleanup(); process.exit(0); });
process.on('SIGTERM', () => { try { transport.stop(); panel && panel.close(); } catch {} cleanup(); process.exit(0); });
process.on('exit', cleanup);
process.on('unhandledRejection', (e) => logErr('未处理异常:', e));
