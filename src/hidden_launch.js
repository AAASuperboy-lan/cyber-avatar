// 🪟 静默启动（爸爸 2026-09-26：控制台/命令行窗口"一直弹出"）
// ─────────────────────────────────────────────────────────────
// 原则（三条，缺一不可）：
//   ① **一次调用最多开一个窗口**：所有路径要么是 GUI 进程（explorer.exe / wscript.exe），
//      要么显式带 windowsHide，绝不 spawn 可见的 cmd.exe/powershell.exe；
//   ② **失败不重试**：一次调用只按顺序尝试（VBS → 退化 bat），任何一种方式返回后立刻收手，
//      失败只写 data/panel_log.txt（调用方再在界面上红字），绝不弹窗、绝不循环重试；
//   ③ **"启动中"锁 + 冷却**：同一个 key（默认 'bot'）60 秒内只尝试一次 —— 防住"控制台每 2 秒
//      检查一次、误判后反复拉起"导致窗口连闪。冷却状态同时落盘 data/launching.json，
//      控制台（C#）可以直接读它来共用同一把锁。
//
// 启动方式（按爸爸指定的优先级）：
//   1) tools/start_bot_hidden.vbs  ← explorer.exe 拉起（VBS 里 sh.Run cmd, 0 = 隐藏窗口，无窗口）
//   2) wscript.exe //B //Nologo（同一份 VBS，纯 GUI 宿主，同样无窗口；explorer 那步失败才用）
//   3) 退化：项目根的「启动分身.bat」用 cmd /c start "" /min + windowsHide（最小化且隐藏，最后一招）
//   注：「启动分身.bat」被人**手动双击**时仍然是可见窗口（那是主人主动操作，不动它）。
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { logErr } from './utils.js';
import { appendPanelLog } from './panel.js';
import { isConsolidating } from './sleep.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const launchPaths = {
  vbs: join(ROOT, 'tools', 'start_bot_hidden.vbs'),   // 已有的隐藏启动器（爸爸点名要用它）
  runVbs: join(ROOT, 'tools', 'run_hidden.vbs'),      // 通用隐藏执行器（跑任意命令，窗口模式 0）
  bat: join(ROOT, '启动分身.bat'),                     // 手动双击那条（可见窗口，只当兜底）
  index: join(ROOT, 'src', 'index.js'),
  state: join(ROOT, 'data', 'launching.json'),        // 冷却状态的落盘（控制台可读同一把锁）
};
export function setLaunchPaths(p = {}) {
  Object.assign(launchPaths, p);
  return { ...launchPaths };
}

export const LAUNCH_COOLDOWN_MS = 60 * 1000;   // 同一个 key 60 秒内只尝试一次

// key → 上次尝试时间（进程内）。落盘一份给控制台，两边共用同一把锁。
const lastTry = new Map();

/** 距离下次允许尝试还有多少毫秒（0 = 现在可以试） */
export function launchCooldownLeft(key = 'bot', now = Date.now(), cooldownMs = LAUNCH_COOLDOWN_MS) {
  const t = Number(lastTry.get(String(key)) || 0);
  if (!t) return 0;
  return Math.max(0, t + cooldownMs - Number(now));
}

/** 自测用：清掉内存里的冷却锁 */
export function resetLaunchCooldown() { lastTry.clear(); }

function noteTry(key, why, how, ok) {
  lastTry.set(String(key), Date.now());
  try {
    mkdirSync(dirname(launchPaths.state), { recursive: true });
    writeFileSync(launchPaths.state, JSON.stringify({
      at: Date.now(), key: String(key), why: String(why || ''), how: String(how || ''), ok: !!ok,
    }, null, 2), 'utf8');
  } catch { /* ignore */ }
}

/** 读落盘的"启动中"状态（控制台/自测可读；读取失败一律当作没有） */
export function readLaunchState() {
  try {
    if (!existsSync(launchPaths.state)) return null;
    return JSON.parse(readFileSync(launchPaths.state, 'utf8').replace(/^\uFEFF/, ''));
  } catch { return null; }
}

/**
 * 分离式静默 spawn：detached + stdio:'ignore' + windowsHide。
 * 'error' 事件必须兜住（spawn 的失败是异步的，不兜会变成未处理异常）。
 */
function spawnSilent(file, args) {
  const child = spawn(file, args, { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => { /* 失败由返回值和面板日志体现，绝不重试 */ });
  child.unref();
  return child;
}

function tryOr(fn) {
  try { fn(); return { ok: true, error: '' }; }
  catch (e) { return { ok: false, error: e.message }; }
}

/**
 * 用 VBS 隐藏执行：**wscript 优先**，explorer 作退路（两者都无窗口）。
 * 🩸 2026-10-17 实测（两次自重启）：走 explorer.exe 那条**11 秒内都没看到新实例**
 *   （面板日志连续的「explorer 那条没等到新实例（现在心跳 PID=无）→ 改用 wscript」），
 *   而 wscript 每次都 1~2 秒就把实例拉起来了 —— 顺序换过来，自重启从 ~23 秒缩到 ~3 秒。
 * @returns {{ok:boolean, how:string, error:string}}
 */
export function runVbsHidden(vbsPath = launchPaths.vbs, vbsArgs = [], { why = '' } = {}) {
  if (!existsSync(vbsPath)) return { ok: false, how: 'vbs-missing', error: `找不到 ${basename(vbsPath)}` };
  const a = tryOr(() => spawnSilent('wscript.exe', ['//B', '//Nologo', vbsPath, ...vbsArgs]));
  if (a.ok) return { ok: true, how: `wscript+vbs:${basename(vbsPath)}`, error: '' };
  const b = tryOr(() => spawnSilent('explorer.exe', [vbsPath, ...vbsArgs]));
  if (b.ok) return { ok: true, how: `explorer+vbs:${basename(vbsPath)}`, error: '' };
  logErr(`${why || '隐藏启动'}失败（wscript: ${a.error}；explorer: ${b.error}）`);
  return { ok: false, how: 'vbs-failed', error: `${a.error} / ${b.error}` };
}

/**
 * 隐藏跑一个程序 / 脚本（走 tools/run_hidden.vbs：内部 sh.Run "<程序> <参数>", 0 = 窗口隐藏）。
 * 传 .bat/.cmd 也行（WScript.Shell.Run 会交给 cmd 执行，并且窗口是隐藏的）。
 */
export function runProgramHidden(program, args = [], { why = '' } = {}) {
  return runVbsHidden(launchPaths.runVbs, [String(program), ...args.map(String)], { why });
}

/**
 * 把剑灵**隐藏**拉起来（自重启 / 控制台自动拉起都用这一条）。
 * @param {{why?:string, key?:string, cooldownMs?:number, allowBatFallback?:boolean, ignoreSleep?:boolean}} opts
 * @returns {{ok:boolean, how:string, reason:string, error:string}}
 */
export function launchBotHidden(opts = {}) {
  const why = String(opts.why || '拉起剑灵');
  const key = String(opts.key || 'bot');
  const cooldownMs = Number(opts.cooldownMs ?? LAUNCH_COOLDOWN_MS);

  // ③ "启动中"锁 + 冷却：60 秒内已经试过一次 → 这次直接放弃（不重试、不叠窗口）
  const left = launchCooldownLeft(key, Date.now(), cooldownMs);
  if (left > 0) {
    appendPanelLog(`⏳ ${why}：${Math.ceil(left / 1000)} 秒前刚试过一次（60 秒内只尝试一次，本次不再拉起）`);
    return { ok: false, how: 'cooldown', reason: 'cooldown', error: `冷却中（还有 ${Math.ceil(left / 1000)} 秒）` };
  }

  // 🧠 记忆整理（睡觉）进行中：绝不拉起/重启（和 data/selfupgrade.json 的 ongoing 一个道理）
  if (opts.ignoreSleep !== true) {
    try {
      const busy = isConsolidating();
      if (busy && busy.busy) {
        appendPanelLog(`🧠 ${why}：记忆整理进行中（${busy.dayKey || ''}），本次不拉起/不重启`);
        noteTry(key, why, 'sleep-consolidating', false);
        return { ok: false, how: 'consolidating', reason: 'consolidating', error: '记忆整理进行中' };
      }
    } catch (e) { logErr('检查记忆整理状态失败（按没在整理处理）: ' + e.message); }
  }

  const r = runVbsHidden(launchPaths.vbs, [], { why });
  if (r.ok) {
    noteTry(key, why, r.how, true);
    appendPanelLog(`🚀 ${why}：已用隐藏方式拉起（${r.how}，无窗口、只此一次）`);
    return { ok: true, how: r.how, reason: '', error: '' };
  }

  // 退化：项目根的「启动分身.bat」（最小化 + windowsHide，最后一招；仍然只试这一次）
  if (opts.allowBatFallback !== false && existsSync(launchPaths.bat)) {
    const bat = tryOr(() => spawnSilent('cmd.exe', ['/c', 'start', '', '/min', launchPaths.bat]));
    if (bat.ok) {
      noteTry(key, why, 'bat-min', true);
      appendPanelLog(`🚀 ${why}：VBS 不可用（${r.error}），已退化用「启动分身.bat」最小化隐藏拉起（只此一次）`);
      return { ok: true, how: 'bat-min', reason: '', error: '' };
    }
    noteTry(key, why, 'bat-failed', false);
    appendPanelLog(`⚠ ${why}：隐藏方式都失败了（VBS：${r.error}；bat：${bat.error}）——不重试，请手动双击 启动分身.bat`);
    return { ok: false, how: 'bat-failed', reason: 'failed', error: `${r.error} / ${bat.error}` };
  }

  noteTry(key, why, 'failed', false);
  appendPanelLog(`⚠ ${why}：隐藏拉起失败（${r.error}）——不重试，请手动双击 启动分身.bat`);
  return { ok: false, how: 'vbs-failed', reason: 'failed', error: r.error };
}

// ================= 🩸 2026-10-14「重启剑灵」之后她直接没了 =================
//   真现场：22:24:11 面板指令「重启剑灵」→ launching.json 写着 ok:true、日志写着"已用隐藏方式拉起"，
//   可 panel_log 里**连 "[hidden] start_bot_hidden.vbs" 那行痕迹都没有**（上一次是 20:31）——
//   也就是 explorer.exe 那条**spawn 成功 ≠ VBS 真跑了**。旧进程 1.5 秒后照常退出，新进程压根不存在
//   → 两边都没了（这次是手动 `node tools/launch_bot.mjs` 救回来的）。
//   所以自重启这条路必须**回头验一次**：新实例起来会认领 data/bot.pid；
//   没认领就按顺序退到 wscript → 直接用 node（windowsHide，同样无窗口）——每次调用各试一遍，
//   不弹窗、不循环重试；**全都失败就绝不退旧进程**（宁可她自己继续跑，也不许两边都空着）。
export function pidFilePid() {
  try {
    const f = join(ROOT, 'data', 'bot.pid');
    if (!existsSync(f)) return 0;
    const o = JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
    return Number(o && o.pid) || 0;
  } catch { return 0; }
}

/** 新实例的"我起来了"心跳（src/index.js 一启动就写）——**不依赖旧进程先退出**，所以不会跟交接死锁 */
export function bootFilePid() {
  try {
    const f = join(ROOT, 'data', 'bot_boot.json');
    if (!existsSync(f)) return 0;
    const o = JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
    return Number(o && o.pid) || 0;
  } catch { return 0; }
}

/** 这个 pid 现在还活着吗（信号 0 只探活、不真发信号） */
function pidAlive(pid) {
  const p = Number(pid) || 0;
  if (!p) return false;
  try { process.kill(p, 0); return true; } catch { return false; }
}

const sleepMs = (ms) => new Promise((r) => { const t = setTimeout(r, ms); if (t && t.unref) t.unref(); });

/** 等一个新实例冒头（bot_boot.json 的心跳 pid 变了 / bot.pid 变了，**且那个 pid 还活着**）→ 新 pid（0 = 没等到） */
export async function waitNewInstance(beforePid, ms = 6000) {
  const end = Date.now() + ms;
  const before = Number(beforePid || 0);
  while (Date.now() < end) {
    await sleepMs(400);
    // ⚠ 必须判活：心跳文件可能是**已经死掉的实例**留下的（实测 currentInstancePid 就被这种旧心跳骗过），
    //   拿它当"新实例起来了"会误判成成功 → 旧进程退出 → 两边都没了，正好是要避免的那种事故。
    for (const p of [bootFilePid(), pidFilePid()]) {
      if (p && p !== before && p !== process.pid && pidAlive(p)) return p;
    }
  }
  return 0;
}

/** 拉起之前先记下"现在是谁"（心跳优先、pid 文件兜底，都要求还活着；都没有 = 0） */
export function currentInstancePid() {
  for (const p of [bootFilePid(), pidFilePid()]) {
    if (p && p !== process.pid && pidAlive(p)) return p;
  }
  return 0;
}

/** 最后一道兜底：直接用 node（隐藏窗口、独立进程）拉起 —— 就是 tools/launch_bot.mjs 那条实测能用的路
 *  ⚠ 2026-10-17：以前这里 `openSync('a')` 打开 bot_out.log 当 stdout —— 旧实例正握着这份日志时
 *    会直接 EBUSY 抛错，**新进程压根没被创建**（自重启三次全灭的真凶之一）。
 *    现在：打不开就退到 'ignore'（她自己的 src/boot_log.js 会把日志补上），绝不因为日志把启动搞黄。 */
function spawnNodeHidden() {
  let outs = ['ignore', 'ignore'];
  try {
    const out = openSync(join(ROOT, 'data', 'bot_out.log'), 'a');
    const err = openSync(join(ROOT, 'data', 'bot_err.log'), 'a');
    outs = [out, err];
  } catch (e) {
    // 日志被占用 → 照常拉起（她启动后自己写日志）
    try { appendPanelLog(`ℹ 拉起时日志被占用（${String(e.code || e.message)}）→ 不带日志直接起，她自己会写`); } catch { /* ignore */ }
  }
  try {
    const child = spawn(process.execPath, [launchPaths.index], {
      cwd: ROOT, detached: true, stdio: ['ignore', outs[0], outs[1]], windowsHide: true,
    });
    child.on('error', () => { /* 失败由调用方按"没等到新实例"处理 */ });
    child.unref();
    return child.pid || 0;
  } catch (e) { logErr('直接用 node 拉起失败: ' + e.message); return 0; }
}

/**
 * 自重启专用：拉起 → **验一次** → 没起来升级到 wscript → 再没起来直接 node。
 * 跟 launchBotHidden 的差别只有"会不会回头确认"，冷却 / 记忆整理 / 不弹窗三条完全一致。
 * ⚠ 调用方必须 await，并且**只在 verified=true 时才退旧进程**。
 */
export async function launchBotHiddenVerified(opts = {}) {
  const why = String(opts.why || '拉起剑灵');
  const before = currentInstancePid();
  // ⚠ 等待窗口必须**比这个程序的启动时间宽**：实测 node 起来 → 加载完模块 → 写心跳要 **5～6 秒**
  //   （第一次写这套逻辑时窗口给了 5 秒，正好差 0.6 秒判成"没起来"，重启变成空转）。
  const r = launchBotHidden(opts);
  if (!r.ok) return { ...r, verified: false };
  let pid = await waitNewInstance(before, 11000);
  if (pid) return { ...r, verified: true, newPid: pid };

  appendPanelLog(`↩ ${why}：explorer 那条没等到新实例（现在心跳 PID=${currentInstancePid() || '无'}）→ 改用 wscript 再拉一次`);
  tryOr(() => spawnSilent('wscript.exe', ['//B', '//Nologo', launchPaths.vbs]));
  pid = await waitNewInstance(before, 11000);
  if (pid) return { ok: true, how: 'wscript+vbs', verified: true, newPid: pid, reason: '', error: '' };

  appendPanelLog(`↩ ${why}：wscript 也没等到新实例 → 直接用 node（隐藏窗口）拉起`);
  spawnNodeHidden();
  pid = await waitNewInstance(before, 11000);
  if (pid) return { ok: true, how: 'node-hidden', verified: true, newPid: pid, reason: '', error: '' };

  appendPanelLog(`⚠ ${why}：三种隐藏方式都没把新实例拉起来（心跳 PID=${currentInstancePid() || '无'}）`
    + `—— 旧进程继续跑，请手动双击「启动分身.bat」`);
  return { ok: false, how: 'all-failed', verified: false, reason: 'failed', error: '三种方式都没起来' };
}

/** 隐藏跑一个 .bat / 程序（NapCat、刷新风格这类控制台按钮用） */export function launchBatHidden(batPath, args = [], opts = {}) {
  const why = String(opts.why || `运行 ${basename(String(batPath))}`);
  const key = String(opts.key || `bat:${basename(String(batPath))}`);
  const cooldownMs = Number(opts.cooldownMs ?? LAUNCH_COOLDOWN_MS);
  if (!existsSync(batPath)) return { ok: false, how: 'missing', error: `找不到 ${basename(String(batPath))}` };
  const left = launchCooldownLeft(key, Date.now(), cooldownMs);
  if (left > 0) {
    appendPanelLog(`⏳ ${why}：${Math.ceil(left / 1000)} 秒前刚点过一次（60 秒内只执行一次）`);
    return { ok: false, how: 'cooldown', error: `冷却中（还有 ${Math.ceil(left / 1000)} 秒）` };
  }
  const r = runProgramHidden(batPath, args, { why });
  if (r.ok) { noteTry(key, why, r.how, true); return { ok: true, how: r.how, error: '' }; }
  // 退化：cmd /c start "" /min + windowsHide（最小化、不闪窗；这是这台机器上实测能用起的形状）
  const fb = tryOr(() => spawnSilent('cmd.exe', ['/c', 'start', '', '/min', batPath, ...args.map(String)]));
  noteTry(key, why, 'cmd-start-min', fb.ok);
  if (!fb.ok) appendPanelLog(`⚠ ${why}：隐藏执行失败（${r.error} / ${fb.error}）——不重试`);
  return { ok: fb.ok, how: 'cmd-start-min', error: fb.ok ? '' : `${r.error} / ${fb.error}` };
}
