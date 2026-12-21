// 单实例锁（2026-09-26 断电事故之后抽出来的，方便离线自测）
//
// 为什么不能只看"这个 PID 还活着吗"：
//   关机前 data/bot.pid 里留着上次的 PID（那次是 5284），重启后 **Windows 把这个 PID
//   分配给了另一个系统进程（WmiPrvSE）** → `process.kill(5284, 0)` 不抛异常 →
//   新进程误以为"已经有剑灵在跑" → 干净退出 → **她永远起不来**，直到那个 PID 再被回收。
//   （控制台那边照着旧记录去"停止剑灵"还会去杀那个系统进程 —— 同一个根因。）
//
// 现在综合三件事判断"那是不是真的她"，任一不成立就算残留、可以接管：
//   ① bot.pid 里记的**开机时刻**跟当前是不是同一次开机（os.uptime() 反推；跨了开机 → 一定是残留）
//   ② status.json 里的 pid 跟 bot.pid 一致
//   ③ status.json 是新鲜的（≤ 60 秒）—— 她活着时每几秒写一次；她崩了/被强杀 → 很快就不新鲜
import { readFileSync, writeFileSync, rmSync, existsSync, statSync, openSync, writeSync, closeSync } from 'node:fs';
import os from 'node:os';

export const STATUS_FRESH_SEC = 60;   // status.json 多久算"新鲜"
export const BOOT_TOLERANCE_SEC = 30; // 开机时刻的容差（两种算法之间可能差 1~2 秒）

/** 本次开机的 Unix 秒（≈ 现在 - 开机时长）。跟 status.json / bot.pid 里的 boot 同口径 */
export function bootStamp(now = Date.now(), uptimeSec = os.uptime()) {
  return Math.round(now / 1000 - uptimeSec);
}

/** bot.pid 内容：新格式是 {"pid","at","boot"}，老格式是纯数字（boot=0） */
export function readPidRecord(pidFile) {
  try {
    const raw = readFileSync(pidFile, 'utf8').trim();
    if (!raw) return { pid: 0, boot: 0, raw };
    if (/^\{/.test(raw)) {
      const j = JSON.parse(raw);
      return { pid: Number(j && j.pid) || 0, boot: Number(j && j.boot) || 0, raw };
    }
    return { pid: Number(raw) || 0, boot: 0, raw };   // 老格式
  } catch { return { pid: 0, boot: 0, raw: '' }; }
}

/** status.json 里的 pid + 文件年龄（秒） */
export function readStatusPidAge(statusFile, now = Date.now()) {
  try {
    const st = JSON.parse(readFileSync(statusFile, 'utf8').replace(/^\uFEFF/, ''));
    const mtime = statSync(statusFile).mtimeMs;
    return { pid: Number(st && st.pid) || 0, boot: Number(st && st.boot) || 0, ageSec: (now - mtime) / 1000 };
  } catch { return { pid: 0, boot: 0, ageSec: 1e9 }; }
}

/**
 * 决定这次启动该不该继续。
 * @returns {{action:'none'|'takeover'|'exit', reason:string, message:string, oldPid:number}}
 */
export function decideInstance(opts) {
  const {
    pidFile, statusFile, selfPid,
    now = Date.now(),
    uptimeSec = os.uptime(),
    isAlive = defaultIsAlive,
    pidFileExists = existsSync(pidFile),
  } = opts || {};
  const none = { action: 'none', reason: '', message: '', oldPid: 0 };
  if (!pidFileExists) return none;

  const rec = readPidRecord(pidFile);
  const oldPid = rec.pid;
  if (!oldPid || oldPid === selfPid) return none;

  const alive = isAlive(oldPid);
  const sameBoot = rec.boot > 0 && Math.abs(bootStamp(now, uptimeSec) - rec.boot) <= BOOT_TOLERANCE_SEC;
  const st = readStatusPidAge(statusFile, now);
  const statusMatches = st.pid === oldPid && st.ageSec <= STATUS_FRESH_SEC;

  if (alive && sameBoot && statusMatches) {
    return {
      action: 'exit', reason: 'running', oldPid,
      message: `已经有女儿在运行（PID ${oldPid}，status.json ${Math.round(st.ageSec)} 秒前刚写过），本次启动退出。要重启请先停止它。`,
    };
  }
  if (alive && !sameBoot) {
    return {
      action: 'takeover', reason: 'pid-reused', oldPid,
      message: `data/bot.pid 里的 PID ${oldPid} 虽然"还活着"，但那是**重启前**留下的号，现在被别的进程占了（PID 复用）→ 判定为残留，本次正常启动`,
    };
  }
  if (alive && !statusMatches) {
    return {
      action: 'takeover', reason: 'stale-status', oldPid,
      message: `data/bot.pid 里的 PID ${oldPid} 活着，但 status.json 对不上（里面是 PID ${st.pid}，${st.ageSec > 1e8 ? '读不到' : Math.round(st.ageSec) + ' 秒前'}）→ 判定为残留（多半是 PID 被复用），本次正常启动`,
    };
  }
  return {
    action: 'takeover', reason: 'dead', oldPid,
    message: `data/bot.pid 里是旧 PID ${oldPid}（该进程已不存在，属残留）→ 用本次的 PID 覆盖它`,
  };
}

function defaultIsAlive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** 写下自己的 PID（JSON：pid + 写入时刻 + 本次开机时刻） */
export function claimPidFile(pidFile, pid, now = Date.now(), uptimeSec = os.uptime()) {
  try {
    writeFileSync(pidFile, JSON.stringify({ pid, at: now, boot: bootStamp(now, uptimeSec) }), 'utf8');
    return true;
  } catch { return false; }
}

/** 退出时清掉自己的 PID 文件 */
export function releasePidFile(pidFile) {
  try { rmSync(pidFile, { force: true }); return true; } catch { return false; }
}

/**
 * 🚧 进程级独占锁（`data/bot.lock`）—— 2026-10-01 补的第二道闸。
 *
 * 真事故：昨天 21:46 起来的那个实例一直挂着（status.json 也不写了，像卡死），
 * 而 data/bot.pid 被**后来的**实例覆盖过好几轮 → 那个还活着的实例在"锁"里彻底隐形了。
 * 于是白天我"重启"了三次，每次都是杀掉 bot.pid 里记的那个号再起新的 ——
 * **真正占着 NapCat 的那个（旧代码）一直没被杀掉**，两个实例同时连着同一个 QQ。
 * 根因：bot.pid 只是"一张纸条"，谁都能覆盖；纸条丢了就找不到人了。
 *
 * 所以再加一把**进程级独占锁**：文件用 `'wx'`（不存在才创建）打开，**句柄一直握着不放**，
 * 谁先开谁持有；后者拿到 EEXIST → 读出里面写的 PID：
 *   · 那个 PID 还活着 → 本次启动退出（不管 bot.pid 上写了谁）；
 *   · 那个 PID 已经没了（上次被强杀/断电留下的锁） → 删掉重建，正常启动。
 * @returns {{ok:boolean, fd:number, holder:number, reason:string}}
 */
export function acquireLockFile(lockPath, pid, opts = {}) {
  const isAlive = opts.isAlive || defaultIsAlive;
  const safeAlive = (p) => { try { return !!isAlive(p); } catch { return true; } };  // 探测出错 → 当作活着（保守）
  const attempt = () => {
    try {
      const fd = openSync(lockPath, 'wx');
      try { writeSync(fd, String(pid)); } catch { /* 写不进去也照样持有 */ }
      return { ok: true, fd, holder: 0, reason: '', retry: false };
    } catch (e) {
      if (e && e.code !== 'EEXIST') return { ok: false, fd: -1, holder: 0, reason: `error:${e && e.code}`, retry: false };
      let holder = 0;
      try { holder = Number(readFileSync(lockPath, 'utf8').trim()) || 0; } catch { holder = 0; }
      if (holder && holder !== pid && !safeAlive(holder)) {
        try { rmSync(lockPath, { force: true }); } catch { /* 删不掉就按"被持有"处理 */ }
        return { ok: false, fd: -1, holder, reason: 'stale', retry: true };
      }
      return { ok: false, fd: -1, holder, reason: holder === pid ? 'self' : 'held', retry: false };
    }
  };
  const first = attempt();
  if (first.retry) return attempt();
  return first;
}

/** 放掉独占锁（退出时调；句柄关掉再删文件） */
export function releaseLockFile(lockPath, fd = -1) {
  try { if (fd >= 0) closeSync(fd); } catch { /* ignore */ }
  try { rmSync(lockPath, { force: true }); return true; } catch { return false; }
}

/** 这个 PID 现在还活着吗（默认用 process.kill(pid,0) 探测） */
export function pidAlive(pid, isAlive = defaultIsAlive) {
  return isAlive(Number(pid));
}

/**
 * 等某个 PID 消失。
 *
 * ⚠ 2026-09-28 真事故（"自升级到一半连接全部断掉了"）：自重启时**新进程常常比旧进程先起来**
 *   （旧进程要先 spawn 隐藏启动器、再等 1.5 秒才退出），新进程一看"锁里的 PID 还活着"就干净退出，
 *   紧接着旧进程也退了 → **两边都没了**，她断了 10 分钟没人管。
 *   所以新进程在"判定为已在运行"之后，先给它一段时间等旧实例走掉；等到了就接管（正常交接）。
 * @returns {Promise<boolean>} true = 旧进程已经没了
 */
export async function waitForPidExit(pid, timeoutMs = 15000, { intervalMs = 400, isAlive = defaultIsAlive } = {}) {
  const p = Number(pid) || 0;
  if (!p) return true;
  // 探测函数出错 → 当作"还活着"（保守：宁可本次启动退出，也别误判成交接而去抢锁）
  const alive = () => { try { return !!isAlive(p); } catch { return true; } };
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (!alive()) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return !alive();
}
