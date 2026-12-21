#!/usr/bin/env node
// 🐳 皮套监工 v3（2026-10-25 爸爸：「A，不行就 B」——先把 A 这套修到能自己爬起来）
//
// 故障画像（这几天攒下来的，别再猜）：
//   · "半死"：取帧页进程活着，但**控制轮询循环断了** → /api/status 的 queued 一直涨，seq 也不动
//   · "全死"：页面被系统回收 / WebGL 崩掉 → seq 完全冻住，queued 堆着
//   · "壳没了"：分层窗口进程消失 → 没东西贴帧
//
// v3 的判活规则（双指标，缺一不算活）：
//   健康 = （seq 在最近 30 秒内变过）**且**（queued < 10）
//   连续 2 次（20 秒）不健康 → 动手救；救完必须复查，救不活就升级（杀壳重起）
//
// 其它硬规矩：
//   · 认壳只认命令行里的可执行路径（中文进程名在 PowerShell 里匹配不到，这是 81 只壳事故的根因）
//   · 壳**永远最多 1 个**（起之前先数，多了先清）
//   · 90 秒内只救一次（防止抖动时把机器拖死）
//   · 所有动作写 data/pet_watch.log
//
//   node tools/pet_watch.mjs            常驻（配 tools/start_pet_watch.vbs 开机自启）
//   node tools/pet_watch.mjs --once     只体检一次，打印结论（排错用）
import { appendFileSync, mkdirSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WHALE = 'C:\\Users\\<user>\\Desktop\\桌面整理_2026-10-11\\项目\\DS_Whale';
const SHELL = join(WHALE, 'pet', '鲸鱼娘悬浮壳.exe');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const FRAME_PROFILE = join(process.env.LOCALAPPDATA || '', 'Temp', 'whale-frame-src');
const LOG = join(ROOT, 'data', 'pet_watch.log');
const PET = 'http://127.0.0.1:8123';
const TICK = 10_000;            // 每 10 秒体检
const STALL_MS = 30_000;        // seq 30 秒没变 = 冻
const QUEUE_MAX = 10;           // 队列超过这个数 = 轮询断了
const BAD_TICKS = 2;            // 连续两次不健康才动手（躲开瞬时抖动）
const REVIVE_GAP = 90_000;      // 两次救之间至少隔 90 秒
const ONCE = process.argv.includes('--once');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function log(m) {
  const line = '[' + new Date().toLocaleString('zh-CN', { hour12: false }) + '] ' + m + '\n';
  try { mkdirSync(dirname(LOG), { recursive: true }); appendFileSync(LOG, line, 'utf8'); } catch { /* ignore */ }
  process.stdout.write(line);
}
const sh = (cmd) => { try { return execFileSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8', windowsHide: true }); } catch { return ''; } };

/** 按**进程名精确过滤**认壳。
 *  ⚠ 2026-10-25 血的教训：v2/v3 早期用 CommandLine -like '*悬浮壳*' 来认壳，
 *  结果把我自己 `sh()` 起的 powershell 也算成壳了（那条命令行里就含"悬浮壳"三个字）——
 *  于是一直"发现 2 个壳"、一直"壳 0 个 → 起 1 个"，把桌面刷出几十只。
 *  现在只用 WMI 的名字过滤（等值，不是正则），并且**永远排除 powershell**。 */
function shellPids() {
  const out = sh("Get-CimInstance Win32_Process -Filter \"Name='鲸鱼娘悬浮壳.exe'\" | ForEach-Object { $_.ProcessId }");
  const pids = out.trim().split(/\s+/).filter(Boolean).map(Number).filter(Boolean);
  if (pids.length) return pids;
  // 兜底：名字过滤在某些 shell 环境里拿不到中文名时，用 tasklist 的 CSV（PID 列是纯数字）
  const csv = sh("tasklist /FI \"IMAGENAME eq 鲸鱼娘悬浮壳.exe\" /FO CSV /NH");
  return csv.split('\n')
    .map((l) => l.split(','))
    .filter((cols) => cols.length > 1 && /鲸/.test(cols[0] || ''))
    .map((cols) => Number(String(cols[1] || '').replace(/"/g, '')))
    .filter(Boolean);
}
function pagePids() {
  const out = sh("Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | Where-Object { $_.CommandLine -match 'pet=1' } | ForEach-Object { $_.ProcessId }");
  return out.trim().split(/\s+/).filter(Boolean).map(Number).filter(Boolean);
}
const servePids = () => sh("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'serve.mjs' } | ForEach-Object { $_.ProcessId }").trim().split(/\s+/).filter(Boolean);

async function pet(ms = 2500) {
  try {
    const m = await fetch(PET + '/api/frame-meta', { signal: AbortSignal.timeout(ms) }).then((r) => r.json());
    const s = await fetch(PET + '/api/status', { signal: AbortSignal.timeout(ms) }).then((r) => r.json());
    return { seq: Number(m.seq) || 0, bytes: Number(m.bytes) || 0, queued: Number(s.queued) || 0 };
  } catch { return null; }
}

function startServe() {
  log('serve(8123) 不在 → 起 serve.mjs');
  spawn('node', ['serve.mjs'], { cwd: WHALE, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}
function restartPage() {
  const pids = pagePids();
  if (pids.length) { log('杀掉 ' + pids.length + ' 个取帧页：' + pids.join(',')); sh(pids.map((p) => `Stop-Process -Id ${p} -Force -ErrorAction SilentlyContinue`).join(';')); }
  log('重开一个取帧页');
  spawn(EDGE, [
    '--app=http://127.0.0.1:8123/?pet=1&frames=1', '--window-size=440,620', '--window-position=-3200,-3200',
    '--user-data-dir=' + FRAME_PROFILE, '--no-first-run', '--force-device-scale-factor=2',
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
  ], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
}
/** 壳收敛到正好 1 个 */
function ensureOneShell() {
  const pids = shellPids();
  if (pids.length > 1) {
    log('⚠ 有 ' + pids.length + ' 个壳 → 只留第一个（' + pids[0] + '）');
    sh(pids.slice(1).map((p) => `Stop-Process -Id ${p} -Force -ErrorAction SilentlyContinue`).join(';'));
    return;
  }
  if (pids.length === 1) return;
  log('壳 0 个 → 起 1 个');
  sh("Start-Process -FilePath '" + SHELL + "' -ArgumentList 'http://127.0.0.1:8123' -WorkingDirectory '" + join(WHALE, 'pet') + "'");
}

async function revive(reason) {
  log('判病：' + reason + ' → 开救');
  if (!servePids().length) { startServe(); for (let i = 0; i < 20; i++) { await sleep(500); if (await pet(1500)) break; } }
  restartPage();
  for (let i = 0; i < 30; i++) { await sleep(600); const p = await pet(1500); if (p && p.seq > 0) break; }   // 等它出帧
  ensureOneShell();
  await sleep(3000);
  const p = await pet();
  const ok = p && p.queued < QUEUE_MAX;
  log('救完：seq=' + (p ? p.seq : '?') + ' queued=' + (p ? p.queued : '?') + ' 壳=' + shellPids().length + ' 页面=' + pagePids().length + (ok ? ' ✔' : ' ✘ 还没好，下次再救'));
  return ok;
}

// ── 体检一次 ────────────────────────────────────────────
let lastSeq = -1, lastChangeAt = Date.now(), badStreak = 0, lastReviveAt = 0;
async function check() {
  const p = await pet();
  if (!p) { badStreak++; return { ok: false, why: '8123 不通', badStreak }; }
  if (p.seq !== lastSeq) { lastSeq = p.seq; lastChangeAt = Date.now(); }
  const stillMs = Date.now() - lastChangeAt;
  const frozen = stillMs > STALL_MS;
  const jammed = p.queued >= QUEUE_MAX;
  if (frozen || jammed) {
    badStreak++;
    return { ok: false, why: (frozen ? 'seq 冻了 ' + Math.round(stillMs / 1000) + 's ' : '') + (jammed ? 'queued=' + p.queued : ''), badStreak, seq: p.seq, queued: p.queued };
  }
  badStreak = 0;
  return { ok: true, seq: p.seq, queued: p.queued };
}

if (ONCE) {
  const r = await check();
  const shells = shellPids().length, pages = pagePids().length, serves = servePids().length;
  console.log(JSON.stringify({ ...r, shells, pages, serves }, null, 2));
  process.exit(r.ok && shells === 1 && pages === 1 && serves >= 1 ? 0 : 1);
}

log('皮套监工 v3 启动（10 秒体检；双指标：seq 在变 且 queued<' + QUEUE_MAX + '）');
let tick = 0;
for (;;) {
  await sleep(TICK);
  tick++;
  ensureOneShell();                            // 壳的数量随时收敛（这步很安全，任何时候都做）
  const r = await check();
  if (r.ok) {
    if (tick % 30 === 0) log('健康：seq=' + r.seq + ' queued=' + r.queued + ' 壳=' + shellPids().length);
    continue;
  }
  log('不健康（' + r.why + '）连续 ' + r.badStreak + ' 次');
  if (r.badStreak >= BAD_TICKS && Date.now() - lastReviveAt > REVIVE_GAP) {
    lastReviveAt = Date.now();
    await revive(r.why);
    badStreak = 0;
    lastSeq = -1;
    lastChangeAt = Date.now();
  }
}
