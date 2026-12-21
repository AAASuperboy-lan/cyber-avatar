// 单实例锁自测（2026-09-26 真事故：重启电脑之后剑灵起不来）
// 现场：关机前 data/bot.pid 留着 PID 5284；重启后 Windows 把 5284 分给了系统进程 WmiPrvSE；
//       旧判据只看"PID 还活着吗" → 以为剑灵在跑 → 新进程干净退出 → 她永远起不来。
// 这个自测把每种现场都摆一遍，确认"该拦的拦、该放行的放行"。
// 用法：node tools/test_single_instance.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const { decideInstance, readPidRecord, bootStamp, claimPidFile, releasePidFile, STATUS_FRESH_SEC } =
  await import('../src/single_instance.js');

let pass = 0, fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? '  → ' + extra : '')); }
};

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'locktest-'));
const PID = path.join(TMP, 'bot.pid');
const ST = path.join(TMP, 'status.json');
const NOW = 1790431800000;          // 固定"现在"，让判定可复现
const UPTIME = 1200;                // 这次已开机 1200 秒
const BOOT = bootStamp(NOW, UPTIME); // 本次开机时刻
const OTHER_BOOT = BOOT - 86400;     // 上一次开机（昨天）

const writePid = (obj) => fs.writeFileSync(PID, typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8');
const writeStatus = (obj, ageSec = 0) => {
  fs.writeFileSync(ST, JSON.stringify(obj), 'utf8');
  const t = new Date(NOW - ageSec * 1000);
  fs.utimesSync(ST, t, t);           // 把 mtime 拨到"ageSec 秒前"
};
const decide = (isAliveSet) => decideInstance({
  pidFile: PID, statusFile: ST, selfPid: 999999, now: NOW, uptimeSec: UPTIME,
  isAlive: (p) => isAliveSet.includes(p),
});

console.log('== 1. 什么都没跑（没有 bot.pid）==');
fs.rmSync(PID, { force: true });
let d = decide([]);
ok(d.action === 'none' && d.message === '', '照常启动，不废话');

console.log('\n== 2. 事故现场：PID 被系统进程复用（跨了开机）==');
writePid({ pid: 5284, at: NOW - 86400000, boot: OTHER_BOOT });   // 关机前留下的
writeStatus({ pid: 5284, boot: OTHER_BOOT, updatedAt: NOW }, 0); // status 还是上次开机写的（内容对得上）
d = decide([5284]);                                              // 5284 现在"活着" —— 但那是 WmiPrvSE
ok(d.action === 'takeover' && d.reason === 'pid-reused', '判定：残留（PID 复用）→ 允许启动', d.reason);
ok(/PID 复用/.test(d.message), '日志说清了原因', d.message.slice(0, 60));

console.log('\n== 3. 她真的在跑（同一次开机 + PID 活着 + status 新鲜且对得上）==');
writePid({ pid: 5284, at: NOW - 5000, boot: BOOT });
writeStatus({ pid: 5284, boot: BOOT, updatedAt: NOW }, 3);       // 3 秒前刚写过
d = decide([5284]);
ok(d.action === 'exit', '判定：已在运行 → 本次启动退出（不会出现两个剑灵）', d.action);
ok(/已经有霄在运行/.test(d.message) && /PID 5284/.test(d.message), '日志点明是谁在跑', d.message);

console.log('\n== 4. 她崩了/被强杀（PID 文件没清掉，status 不新鲜）→ 必须能起来 ==');
writePid({ pid: 5284, at: NOW - 900000, boot: BOOT });
writeStatus({ pid: 5284, boot: BOOT, updatedAt: NOW - 900000 }, STATUS_FRESH_SEC + 30);
d = decide([5284]);                                              // PID 号还被别的进程占着
ok(d.action === 'takeover' && d.reason === 'stale-status', '判定：status 过期 → 允许接管', d.reason);

console.log('\n== 5. status.json 里的 PID 跟 bot.pid 不一致 ==');
writePid({ pid: 5284, at: NOW - 5000, boot: BOOT });
writeStatus({ pid: 777, boot: BOOT, updatedAt: NOW }, 1);
d = decide([5284]);
ok(d.action === 'takeover' && d.reason === 'stale-status', '判定：对不上 → 允许接管', d.reason);

console.log('\n== 6. 正常退出留下了残留 PID 文件（进程已经没了）==');
writePid({ pid: 5284, at: NOW - 60000, boot: BOOT });
writeStatus({ pid: 5284, boot: BOOT, updatedAt: NOW }, 30);
d = decide([]);                                                  // 进程不存在
ok(d.action === 'takeover' && d.reason === 'dead', '判定：死号残留 → 允许启动', d.reason);

console.log('\n== 7. 老格式（纯数字）PID 文件 ==');
writePid('5284\n');
ok(readPidRecord(PID).pid === 5284 && readPidRecord(PID).boot === 0, '老格式仍能读出 PID，boot=0');
writeStatus({ pid: 5284, updatedAt: NOW }, 1);
d = decide([5284]);
ok(d.action === 'takeover', 'boot 缺失 → 不敢认它是在跑的那一个（宁可放行，也不卡死她）', d.reason);

console.log('\n== 8. bot.pid 是自己（同一个进程重复判断）==');
writePid({ pid: 999999, at: NOW, boot: BOOT });
d = decide([999999]);
ok(d.action === 'none', '自己不是"别人"，不自我拦截');

console.log('\n== 9. 读写 PID 文件 ==');
releasePidFile(PID);
ok(!fs.existsSync(PID), 'releasePidFile 删掉文件');
claimPidFile(PID, 12345, NOW, UPTIME);
const rec = readPidRecord(PID);
ok(rec.pid === 12345 && Math.abs(rec.boot - BOOT) <= 2, 'claimPidFile 写出 {pid, at, boot}（boot 与本次开机一致）', JSON.stringify(rec));
ok(JSON.parse(fs.readFileSync(PID, 'utf8')).at === NOW, '带写入时刻 at');

console.log('\n== 10. bot.pid 是垃圾内容（断电写坏）==');
fs.writeFileSync(PID, Buffer.alloc(64, 0));
ok(readPidRecord(PID).pid === 0, '坏文件 → pid=0（当作没有锁，能起来）');
d = decide([5284]);
ok(d.action !== 'exit', '坏文件不会被误判成"已在运行"（本次照常启动）', d.action);

console.log('\n== 11. 自重启交接：等旧进程走掉再接管（2026-09-28 事故）==');
// 现场：自升级自重启时，新进程比旧进程先起来（旧进程要先 spawn 隐藏启动器、再等 1.5 秒才退出）
//       → 新进程看到"锁里的 PID 还活着"就干净退出，紧接着旧进程也退了 → 两边都没了，她断线 10 分钟。
//       现在新进程会先等旧实例退出（waitForPidExit），等到了就接管。
{
  const { waitForPidExit } = await import('../src/single_instance.js');
  let alive = true;
  setTimeout(() => { alive = false; }, 300);            // 模拟"旧进程 300 毫秒后退出"
  const t0 = Date.now();
  const gone = await waitForPidExit(4242, 5000, { intervalMs: 50, isAlive: () => alive });
  ok(gone === true, '旧进程退出后 → waitForPidExit 返回 true（可以接管）', String(gone));
  ok(Date.now() - t0 < 3000, '没有傻等满 5 秒（它一退就走）', (Date.now() - t0) + 'ms');

  const gone2 = await waitForPidExit(4243, 600, { intervalMs: 50, isAlive: () => true });
  ok(gone2 === false, '旧进程一直在跑 → 返回 false（本次启动退出，行为不变）', String(gone2));

  ok((await waitForPidExit(0, 100, { isAlive: () => true })) === true, 'pid=0 → 直接算"没有旧进程"');
  ok((await waitForPidExit(4244, 500, { intervalMs: 50, isAlive: () => { throw new Error('x'); } })) === false,
    '探测函数抛错时不当成"已退出"（保守）');
}

console.log('\n== 12. 独占锁 data/bot.lock（2026-10-01 事故：两个实例同时连着同一个 QQ）==');
// 现场：昨天 21:46 起的实例卡住了但进程还在，data/bot.pid 被后来的实例覆盖过几轮 →
//       那个还活着的实例在"纸条"上彻底隐形，重启三次都杀不掉它，两个实例同时连 NapCat。
// 现在多一把"谁先开谁持有"的进程级锁：holder 还活着就坚决不起第二个，跟 bot.pid 写了谁无关。
{
  const { acquireLockFile, releaseLockFile } = await import('../src/single_instance.js');
  const LOCK = path.join(TMP, 'bot.lock');
  fs.rmSync(LOCK, { force: true });

  const a = acquireLockFile(LOCK, 1111, { isAlive: (p) => p === 1111 });
  ok(a.ok && a.fd >= 0, '第一个进程拿到锁（文件被创建）', JSON.stringify({ ok: a.ok, reason: a.reason }));
  ok(fs.readFileSync(LOCK, 'utf8').trim() === '1111', '锁文件里写着持有者 PID');

  const b = acquireLockFile(LOCK, 2222, { isAlive: (p) => p === 1111 || p === 2222 });
  ok(!b.ok && b.holder === 1111, '★ 第二个进程被挡住（持有者还活着，不管 bot.pid 写的是谁）', JSON.stringify(b));
  ok(fs.readFileSync(LOCK, 'utf8').trim() === '1111', '被挡住时不会篡改锁文件');

  // 持有者被强杀（进程没了，锁文件还在）→ 下一个进程要能接管
  const c = acquireLockFile(LOCK, 3333, { isAlive: (p) => p === 3333 });
  ok(c.ok, '★ holder 已经不存在（强杀/断电留下的锁）→ 能接管', JSON.stringify({ ok: c.ok, reason: c.reason }));
  ok(fs.readFileSync(LOCK, 'utf8').trim() === '3333', '接管后锁文件换成自己的 PID');

  releaseLockFile(LOCK, c.fd);
  ok(!fs.existsSync(LOCK), '放锁后文件被删掉（下次启动不会被自己挡住）');
  const e = acquireLockFile(LOCK, 4444, { isAlive: () => false });
  ok(e.ok && e.holder === 0, '没人持有 → 直接拿到', JSON.stringify({ ok: e.ok, holder: e.holder }));
  releaseLockFile(LOCK, e.fd);
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
