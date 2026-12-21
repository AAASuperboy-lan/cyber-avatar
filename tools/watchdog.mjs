// tools/watchdog.mjs —— 外面看着她的一只狗（2026-09-28 事故后的补丁）
//
// 事故：她给自己加"查 DeepSeek 余额"的功能，改完代码自重启 —— 新进程比旧进程先起来、
//       被单实例锁挡回干净退出，紧接着旧进程也退了 → **谁都没在跑，她断了 10 分钟**，
//       而且那套"起不来就自动回滚"的代码写在正在自杀的那个进程里，**永远执行不到**。
//
// 这个看门狗就是补上那块：
//   ① 她还在跑吗？（data/status.json 新鲜 + 里面的 pid 活着 + 是同一次开机）→ 在跑就什么都不做
//   ② 不在跑：
//        · 有升级交接单 data/selfupgrade_pending.json → 先给 src/*.js 做语法自检：
//            不过 → 从交接单里的备份目录回滚 src/ + config.json，tries+1（并留一份坏代码当证据）
//            过了 → 说明那一版能加载，清掉交接单
//        · tries ≥ 3 → 不再反复拉起（防无限重启），只写日志喊人
//   ③ 拉起她：走和其它地方同一套隐藏启动（explorer.exe → tools/start_bot_hidden.vbs）
//   ④ 每一步都写 data/panel_log.txt（控制台能看到）
//
// ⚠ 故意**不 import 项目里的任何 src 模块**：升级把代码改坏的时候，它自己还得能跑。
// 用法：node tools/watchdog.mjs [--dry-run] [--why "计划任务"] [--now <ms>]
//      [--status <path>] [--pid <path>] [--pending <path>] [--srcroot <dir>] [--panel <path>]
// 退出码：0=没动 / 10=拉起了 / 20=回滚后拉起 / 30=放弃（要人来）
import { appendFileSync, closeSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function arg(name, dflt = '') {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}
const DRY = process.argv.includes('--dry-run');
const NO_LAUNCH = process.argv.includes('--no-launch');   // 只做判断/回滚/记账，不拉起（自测用）
const WHY = arg('--why', '看门狗');
const NOW = Number(arg('--now', '')) || Date.now();
const STATUS = path.resolve(ROOT, arg('--status', 'data/status.json'));
const PIDFILE = path.resolve(ROOT, arg('--pid', 'data/bot.pid'));
const PENDING = path.resolve(ROOT, arg('--pending', 'data/selfupgrade_pending.json'));
const SRCROOT = path.resolve(ROOT, arg('--srcroot', 'src'));
const PANEL = path.resolve(ROOT, arg('--panel', 'data/panel_log.txt'));
const BROKEN_ROOT = path.resolve(ROOT, arg('--broken-root', 'data/selfupgrade'));
const STALE_SEC = Number(arg('--stale-sec', '')) || 150;      // status.json 超过这么久没更新 = 她没在跑
const ZOMBIE_SEC = Number(arg('--zombie-sec', '')) || 600;    // 心跳停这么久、进程却还活着 = 僵尸（先杀再拉）
const MAX_TRIES = Number(arg('--max-tries', '')) || 3;

const stamp = () => {
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
};
function note(line) {
  const text = `[${stamp()}] 🐕 看门狗（${WHY}）：${line}`;
  try { console.log(text); } catch { }
  // 日志照写（dry-run 也写：面板日志就是给人看的，测试里会把 --panel 指到临时文件）
  try {
    mkdirSync(path.dirname(PANEL), { recursive: true });
    appendFileSync(PANEL, text + '\n', 'utf8');
  } catch { /* ignore */ }
}
function readJson(p) { try { return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } }
function alive(pid) { try { process.kill(Number(pid), 0); return true; } catch { return false; } }
function bootStamp(now = Date.now()) { return Math.round(now / 1000 - os.uptime()); }

/** 她还在跑吗：status.json 新鲜 + pid 活着 + 同一次开机（防 PID 复用骗人） */
export function isRunning() {
  const st = readJson(STATUS);
  if (!st || !st.pid) return { running: false, why: 'status.json 读不到或没有 pid' };
  let ageSec = 1e9;
  try { ageSec = (NOW - statSync(STATUS).mtimeMs) / 1000; } catch { }
  // ⚠ 2026-10-21：加了"僵尸"判定。那天 14:06–18:04 就是这样——进程还在（占着 data/bot.lock），
  //   但 status.json 四个小时没更新、群里一句话不说。老逻辑只会不停"再拉起一个"，
  //   而新实例都被那个僵尸的独占锁挡在门外 → 她一整天半死不活。
  //   现在：心跳停超过 ZOMBIE_SEC 且 PID 还活着 → 判定僵尸，先杀掉再拉。
  if (ageSec > STALE_SEC) {
    const zombie = alive(st.pid) && ageSec > ZOMBIE_SEC;
    return {
      running: false,
      zombie,
      pid: st.pid,
      why: `status.json ${Math.round(ageSec)} 秒没更新（>${STALE_SEC}）${zombie ? `，且 PID ${st.pid} 还活着但没心跳 → 判定僵尸` : ''}`,
    };
  }
  if (!alive(st.pid)) return { running: false, why: `status.json 里的 PID ${st.pid} 已经不在了`, pid: st.pid };
  if (Number(st.boot) > 0 && Math.abs(Number(st.boot) - bootStamp(NOW)) > 60) return { running: false, why: 'status.json 是上一次开机写的（残留）', pid: st.pid };
  return { running: true, why: `在跑（PID ${st.pid}）`, pid: st.pid };
}

/** 给 src 下所有 js 做 node --check；详情写临时文件（不用管道，沙箱下 pipe 会 EPERM） */
export function checkSyntax(srcDir = SRCROOT) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'wd-syntax-'));
  const bad = [];
  let files = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) files.push(p);
    }
  };
  try { walk(srcDir); } catch { rmSync(tmp, { recursive: true, force: true }); return { ok: false, bad: ['src 读不到'], count: 0 }; }
  for (const f of files) {
    const logFile = path.join(tmp, path.basename(f) + '.err.txt');
    const fd = openSync(logFile, 'w');
    let status = 0;
    try { execFileSync(process.execPath, ['--check', f], { stdio: ['ignore', fd, fd] }); }
    catch (e) { status = Number(e.status) || 1; }
    finally { closeSync(fd); }
    if (status !== 0) {
      let detail = '';
      try { detail = readFileSync(logFile, 'utf8').trim().split('\n').slice(0, 2).join(' / '); } catch { }
      bad.push(path.basename(f) + (detail ? `（${detail.slice(0, 120)}）` : ''));
    }
  }
  rmSync(tmp, { recursive: true, force: true });
  return { ok: bad.length === 0, bad, count: files.length };
}

/** 按交接单回滚：先把她那版坏代码留一份证据，再把备份里的 src/ + config.json 盖回去 */
export function rollback(pending, { brokenRoot = BROKEN_ROOT, srcRoot = SRCROOT } = {}) {
  const bak = String((pending && pending.backup) || '');
  if (!bak || !existsSync(bak)) return { ok: false, error: `备份目录不存在：${bak || '(空)'}` };
  const keep = path.join(brokenRoot, 'broken-' + Date.now());
  try {
    mkdirSync(keep, { recursive: true });
    if (existsSync(srcRoot)) cpSync(srcRoot, path.join(keep, 'src'), { recursive: true });
  } catch { /* 留证据失败不影响回滚 */ }
  try {
    cpSync(path.join(bak, 'src'), srcRoot, { recursive: true });
    if (existsSync(path.join(bak, 'config.json'))) copyFileSync(path.join(bak, 'config.json'), path.join(ROOT, 'config.json'));
  } catch (e) { return { ok: false, error: e.message, kept: keep }; }
  return { ok: true, kept: keep };
}

function launch() {
  const vbs = path.join(ROOT, 'tools', 'start_bot_hidden.vbs');
  if (!existsSync(vbs)) return { ok: false, how: 'vbs-missing' };
  if (DRY || NO_LAUNCH) return { ok: true, how: DRY ? 'dry-run' : 'no-launch' };
  try {
    const child = spawn('explorer.exe', [vbs], { detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => { /* 失败只体现在返回值和日志里，不重试 */ });
    child.unref();
    return { ok: true, how: 'explorer+start_bot_hidden.vbs' };
  } catch (e) { return { ok: false, how: 'spawn-failed', error: e.message }; }
}

function main() {
  const me = `${process.pid}`;
  const run = isRunning();
  if (run.running) { note(`她${run.why} → 不用管`); return 0; }

  note(`她没在跑：${run.why}`);

  // 🧟 僵尸：进程活着但没心跳超过 ZOMBIE_SEC —— 它占着 data/bot.lock，不杀它新实例永远起不来
  if (run.zombie && run.pid) {
    if (DRY || NO_LAUNCH) {
      note(`（演练/禁止拉起：本应杀掉僵尸 PID ${run.pid}）`);
    } else {
      try {
        execFileSync('taskkill', ['/PID', String(run.pid), '/F', '/T'], { stdio: 'ignore', windowsHide: true });
        note(`已杀掉僵尸进程 PID ${run.pid}（它占着 bot.lock 但不再干活）`);
      } catch (e) { note(`杀僵尸失败（PID ${run.pid}）：${e.message}`); }
      try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1200); } catch { /* 等它真退出 */ }
    }
  }

  const pending = existsSync(PENDING) ? readJson(PENDING) : null;
  let code = 10;

  if (pending && pending.backup) {
    const chk = checkSyntax();
    if (!chk.ok) {
      const tries = Number(pending.tries) || 0;
      if (tries >= MAX_TRIES) {
        note(`升级那版语法还是不过（${chk.bad.join('；')}），已经试过 ${tries} 次 → 不再自动拉起了，请人工看一下（备份：${pending.backup}）`);
        return 30;
      }
      note(`升级那版语法没过（${chk.bad.slice(0, 3).join('；')}）→ 按交接单回滚到 ${path.basename(String(pending.backup))}`);
      const rb = rollback(pending, { brokenRoot: BROKEN_ROOT, srcRoot: SRCROOT });
      if (!rb.ok) { note(`回滚失败：${rb.error} → 不再自动拉起，请人工处理`); return 30; }
      note(`已回滚（坏代码留证：${path.relative(ROOT, rb.kept || '')}）`);
      if (!DRY) {
        try {
          writeFileSync(PENDING, JSON.stringify({ ...pending, tries: tries + 1, rolledBackAt: Date.now() }, null, 2), 'utf8');
        } catch { /* ignore */ }
      }
      code = 20;
    } else {
      note(`升级那版语法通过（${chk.count} 个文件）→ 应该能加载，清掉交接单`);
      if (!DRY) { try { rmSync(PENDING, { force: true }); } catch { /* ignore */ } }
    }
  }

  const r = launch();
  if (r.ok) note(`已用隐藏方式拉起她（${r.how}）`);
  else note(`拉起失败（${r.how}${r.error ? '：' + r.error : ''}）——请手动双击 启动隐藏.bat`);

  // 留一行"谁拉起来的"，方便和控制台对照（selfupgrade.js 的 start 也会写这个文件，这里只是标记来源）
  if (!DRY) {
    try {
      writeFileSync(path.join(path.dirname(PANEL), 'watchdog_last.json'), JSON.stringify({ at: NOW, action: code === 20 ? 'rollback+start' : 'start', why: WHY, me }, null, 2), 'utf8');
    } catch { /* ignore */ }
  }
  return r.ok ? code : 30;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) process.exit(main());
