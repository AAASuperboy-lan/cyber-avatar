#!/usr/bin/env node
// 🧰 她的"支援服务"总看门 + 皮套监工（2026-10-30 v1）
//
// 为什么要有这个：这台机器上散着一堆"支撑她的小服务"，每一个都单独挂、单独死：
//   8099 后台（我和她说话的界面） / 8123 serve（皮套取帧的服务） / 取帧页（隐藏 Edge） / 悬浮壳（分层窗口）
// 我一直是"发现死了手动拉"，一天要拉好几次。现在统一交给一个**独立进程**（wscript 拉起，不属于任何会话），
// 每 20 秒体检一次，缺谁补谁，并且：壳永远只留 1 个、页面半死（seq 冻但 queued 涨）就整页重开。
//
//   node tools/services_watch.mjs            常驻（配 tools/start_services_watch.vbs 开机自启）
//   node tools/services_watch.mjs --once     只体检，打印一张表（排错用）
import { appendFileSync, mkdirSync, existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import net from 'node:net';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WHALE = 'C:\\Users\\<user>\\Desktop\\桌面整理_2026-10-11\\项目\\DS_Whale';
const SHELL_EXE = join(WHALE, 'pet', '鲸鱼娘悬浮壳.exe');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const FRAME_PROFILE = join(process.env.LOCALAPPDATA || '', 'Temp', 'whale-frame-src');
const LOG = join(ROOT, 'data', 'services_watch.log');
const TICK = 20000;
const ONCE = process.argv.includes('--once');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function log(m) {
  const line = '[' + new Date().toLocaleString('zh-CN', { hour12: false }) + '] ' + m + '\n';
  try { mkdirSync(dirname(LOG), { recursive: true }); appendFileSync(LOG, line, 'utf8'); } catch { /* ignore */ }
  process.stdout.write(line);
}
const sh = (cmd) => { try { return execFileSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8', windowsHide: true }); } catch { return ''; } };
const pids = (out) => out.trim().split(/\s+/).filter(Boolean).map(Number).filter(Boolean);

const count = (pattern) => pids(sh(`Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match '${pattern}' } | ForEach-Object { $_.ProcessId }`)).length;
// 两种壳分开数：她的（鲸鱼娘）和我的（大肥鱼）
const pidsOf = (exe) => pids(sh(`Get-CimInstance Win32_Process -Filter "Name='${exe}'" | ForEach-Object { $_.ProcessId }`));
const shells = () => pidsOf('鲸鱼娘悬浮壳.exe');
const myShells = () => pidsOf('大肥鱼悬浮壳.exe');
const pages = () => pids(sh("Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | Where-Object { $_.CommandLine -match 'pet=1' } | ForEach-Object { $_.ProcessId }"));

async function get(base, path, ms = 2500) {
  try { return await (await fetch(base + path, { signal: AbortSignal.timeout(ms) })).json(); } catch { return null; }
}
const backendUp = async () => (await get('http://127.0.0.1:8099', '/api/status')) !== null;

// 🐟 2026-10-31：NapCat（跑在 WSL 里）也归总看门管。
//   现象教训：NapCat "炸了"往往是 WSL 发行版停了 / dockerd 没起 —— 她的 WebSocket 每 3 秒重连一次，
//   日志刷「NapCat 连接断开」，但 3001 根本没人监听。这里直接探 TCP 端口（比 WSL 命令快且不会挂住）。
let lastNapcatStart = 0;
function portOpen(port, host = '127.0.0.1', timeoutMs = 1500) {
  return new Promise((resolve) => {
    const s = net.connect({ port, host });
    const done = (v) => { try { s.destroy(); } catch { /* ignore */ } resolve(v); };
    s.setTimeout(timeoutMs, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}
async function ensureNapcat() {
  // 🚧 手动刹车：存在这个标记文件时不自动拉 WSL（排查锁盘时用，避免越拉越死）
  try { if (existsSync(join(ROOT, "data/tmp/NO_NAPCAT_AUTOSTART"))) return false; } catch { /* ignore */ }
  if (await portOpen(3001)) return true;
  if (Date.now() - lastNapcatStart < 180000) return false;   // 三分钟内只试一次（WSL 启动要时间）
  lastNapcatStart = Date.now();
  log('NapCat 端口 3001 不通 → 拉起 Windows 原生 NapCat（注入本机 QQ）');
  spawn('wscript.exe', ['//B', '//Nologo', join(ROOT, 'tools', 'start_napcat_native.vbs')], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  return false;
}

// 🖥 2026-10-31：DSH 桌面端也归总看门管（它崩了整个会话就没了）。
//    判据：进程数 == 0；要连续 3 轮（约 60 秒）都空才动手，避免误判；重启有 5 分钟冷却。
const DSH_EXE = 'C:\\Users\\<user>\\AppData\\Local\\Programs\\DeepSeek Harness\\DeepSeek Harness.exe';
let dshMissing = 0;
let lastDshStart = 0;
function dshCount() {
  return pids(sh("Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue | ForEach-Object { $_.Id }")).length;
}
function ensureDsh() {
  const n = dshCount();
  if (n > 0) { dshMissing = 0; return true; }
  dshMissing++;
  log('DSH 桌面端不在（连续 ' + dshMissing + ' 轮）');
  if (dshMissing < 3) return false;
  if (Date.now() - lastDshStart < 300000) return false;
  lastDshStart = Date.now();
  dshMissing = 0;
  log('→ 重新拉起 DSH 桌面端（会话记录在磁盘上，重开就是原来那个会话）');
  try { spawn(DSH_EXE, [], { detached: true, stdio: 'ignore', windowsHide: false }).unref(); } catch (e) { log('拉起 DSH 失败: ' + e.message); }
  return false;
}

const petStat = async () => {
  const m = await get('http://127.0.0.1:8123', '/api/frame-meta');
  if (!m) return null;
  const s = await get('http://127.0.0.1:8123', '/api/status');
  return { seq: Number(m.seq) || 0, queued: Number(s && s.queued) || 0 };
};

function startBackend() {
  log('拉起后台 8099');
  spawn('node', ['--max-old-space-size=256', 'tools/xiao_backend.mjs'], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}
// 🐱 2026-10-31 爸爸：「记得给她进程拉起来」→ 把她自己也交给总看门（以前只管周边服务，不管她本体）
const botPids = () => pids(sh("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'src[\\\\/]index\\.js' } | ForEach-Object { $_.ProcessId }"));
let lastBotStart = 0;
function startBot() {
  if (Date.now() - lastBotStart < 120000) return;         // 两分钟内只拉一次，避免疯狂重启
  lastBotStart = Date.now();
  // 清掉损坏/残留的单实例文件（踩过：bot.pid 内容全是空格 → 启动判定异常、起不来）
  for (const f of ['data/bot.pid', 'data/bot.lock']) {
    try {
      const p = join(ROOT, f);
      if (existsSync(p)) {
        const txt = readFileSync(p, 'utf8');
        const num = Number(String(txt).replace(/[^0-9]/g, ''));
        const alive = num > 0 && (() => { try { process.kill(num, 0); return true; } catch { return false; } })();
        if (!alive) { rmSync(p, { force: true }); log('清掉残留 ' + f); }
      }
    } catch { /* ignore */ }
  }
  if (existsSync(join(ROOT, "data/tmp/NO_BOT_AUTOSTART"))) return;   // 父亲手动停机：别拉她
  log('她不在 → 拉起她（wscript 后台）');
  spawn('wscript.exe', ['//B', '//Nologo', join(ROOT, 'tools', 'start_bot_hidden.vbs')], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}
function startServe() {
  if (petStopped()) return;
  log('拉起 serve.mjs (8123)');
  spawn('node', ['--max-old-space-size=256', 'serve.mjs'], { cwd: WHALE, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}
function startPage() {
  if (petStopped()) return;
  const old = pages();
  if (old.length) {
    log('杀掉旧取帧页 ' + old.join(','));
    sh(old.map((p) => `Stop-Process -Id ${p} -Force -ErrorAction SilentlyContinue`).join(';'));
  }
  log('开一个取帧页');
  // 🧹 2026-10-31：清掉上次被强杀留下的单实例锁，否则 Edge 起不来（"cannot find the file specified" 就是它）
  for (const f of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
    try { rmSync(join(FRAME_PROFILE, f), { force: true }); } catch { /* ignore */ }
  }
  // ⚡ 2026-10-31 关键修复：**禁掉 Edge 的降频/遮挡节流**。
  //   之前窗口放在屏幕外，Edge 判定"被遮挡"→ 帧率掉到 0.17 fps（6 秒动 1 帧），看着就是皮套卡死。
  //   实测加上下面这几个开关后恢复到 ~15 fps。窗口也放到屏幕上（小窗），双保险。
  spawn(EDGE, [
    '--app=http://127.0.0.1:8123/?pet=1&frames=1', '--window-size=360,470', '--window-position=40,40',   // 2026-10-31: 1.5x 下画布要更大，否则模型右侧被裁
    '--user-data-dir=' + FRAME_PROFILE, '--no-first-run', '--force-device-scale-factor=1.5',   // 2026-10-31: 8GB RAM, 2x pixels was ~1.8x the memory of 1.5x
    '--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows', '--ignore-gpu-blocklist',
  ], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  // 起完 25 秒后把最小化/最大化按钮摘掉（窗口一最小化 Chromium 就停渲染 → 皮套冻）
  setTimeout(() => { try { petWindow('minimize-guard'); } catch { /* ignore */ } }, 25000);
}
// 🪟 取帧页窗口：不可最小化 + 被最小化就恢复（2026-10-31：最小化会让 Chromium 停渲染，皮套冻住）
function petWindow(action) {
  try {
    const ps = join(ROOT, 'tools', 'pet_window.ps1');
    const out = sh(`powershell -NoProfile -ExecutionPolicy Bypass -File "${ps}" -Action ${action}`);
    return String(out || "").trim();
  } catch { return ""; }
}

// 🪟 取帧页窗口守护（被最小化就恢复；Chromium 长期不可见会冻结渲染）
// 🧹 2026-12-08 合并：这个守护原来自己是个常驻进程（22MB，每 4 秒一次），
//     而看门本来每 20 秒就调 petWindow('restore-minimized') —— 职责重复。
//     现在只保留看门这一份：不常驻、20 秒一轮（被最小化最多 20 秒后恢复）。

// 🛑 2026-11-01：爸爸说「皮套先停一下」→ 有这个文件时，看门完全不碰皮套（取帧页 / 两个壳 / serve）
function petStopped() {
  try { return existsSync(join(ROOT, "data/tmp/NO_PET_AUTOSTART")); } catch { return false; }
}

// 🔔 2026-11-02：她喊我时立刻留痕（父进程挂 explorer 也会死，所以交给看门保活）
// 🧹 2026-12-08 合并：不再常驻，改成每两分钟叫一次 `mama_watch.mjs --once`（扫一遍就退）
let lastMamaWatch = 0;
function tickMamaWatch() {
  if (Date.now() - lastMamaWatch < 110000) return;
  lastMamaWatch = Date.now();
  spawn('node', ['--max-old-space-size=64', join(ROOT, 'tools', 'mama_watch.mjs'), '--once'], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}
function ensureMamaWatch() { tickMamaWatch(); }

// 🐟 2026-11-04：值守版「母亲」（常驻频道；她 call 后 6 分钟没人回就由它答）
const dutyPids = () => pids(sh("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'mama_duty' } | ForEach-Object { $_.ProcessId }"));
// ⭐ 2026-11-08：星图定时重建（超过 20 分钟没人看也要新）
let __starmapBusy = false;
const promisePids = () => pids(sh("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'promise_watch\\.mjs' } | ForEach-Object { $_.ProcessId }"));
let lastPromiseStart = 0;
let lastMemRefresh = 0;
function ensureMemRefresh() {
  // 🕒 2026-12-15：白天也重建事件层（30 分钟一次）—— 否则当天的事要等凌晨才进记忆
  try {
    if (Date.now() - lastMemRefresh < 30 * 60000) return;
    lastMemRefresh = Date.now();
    spawn('node', ['--max-old-space-size=512', join(ROOT, 'tools', 'refresh_mem.mjs')], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch { /* ignore */ }
}
const biliPids = () => pids(sh("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'bili_watch\\.mjs' } | ForEach-Object { $_.ProcessId }"));
let lastBiliStart = 0;
function ensureBiliWatch() {
  // 🎬 2026-12-19：QQ 静音后 bot 不起，B 站也断了 → 独立看门只负责"刷视频/写日记"
  try {
    if (biliPids().length) return;
    if (Date.now() - lastBiliStart < 120000) return;
    lastBiliStart = Date.now();
    log('B站看门不在 → 拉起（刷视频/日记）');
    spawn('node', ['--max-old-space-size=256', join(ROOT, 'tools', 'bili_watch.mjs')], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch { /* ignore */ }
}
let lastTodoStart = 0;
function ensureTodoDuty() {
  // 📋 2026-12-20：女儿的待办要有人去干（她的手在 8096）
  try {
    const p = pids(sh("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'todo_duty\\.mjs' } | ForEach-Object { $_.ProcessId }"));
    if (p.length) return;
    if (Date.now() - lastTodoStart < 120000) return;
    lastTodoStart = Date.now();
    log('女儿的活看门不在 → 拉起');
    spawn('node', ['--max-old-space-size=256', join(ROOT, 'tools', 'todo_duty.mjs')], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch { /* ignore */ }
}
function ensurePromiseWatch() {
  if (promisePids().length) return;
  if (Date.now() - lastPromiseStart < 120000) return;
  lastPromiseStart = Date.now();
  log('约定看门不在 → 拉起（小约定）');
  spawn('node', ['--max-old-space-size=192', join(ROOT, 'tools', 'promise_watch.mjs')], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}
function ensureStarmap() {
  if (__starmapBusy) return;
  try {
    const f = join(ROOT, 'data', 'starmap', 'memory.json');
    if (!existsSync(f)) return;
    const ageMin = (Date.now() - statSync(f).mtimeMs) / 60000;
    if (ageMin < 20) return;
    __starmapBusy = true;
    const cp = spawn(process.execPath, ['--max-old-space-size=768', join(ROOT, 'tools', 'starmap_build.mjs')], { cwd: ROOT, stdio: 'ignore', windowsHide: true });
    cp.on('exit', (code) => { __starmapBusy = false; log(code === 0 ? '星图重建完成（超过 20 分钟）' : '星图重建失败 code=' + code); });
    cp.on('error', () => { __starmapBusy = false; });
  } catch { __starmapBusy = false; }
}
function ensureMamaDuty() {
  if (dutyPids().length) return;
  log('值守不在 → 拉起值守');
  spawn('node', ['--max-old-space-size=256', join(ROOT, 'tools', 'mama_duty.mjs')], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

// 📱 2026-11-04：手机版频道（8098，爸爸手机上看我们说话）
const phonePids = () => pids(sh("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'mama_phone' } | ForEach-Object { $_.ProcessId }"));
function ensurePhoneChannel() {
  if (phonePids().length) return;
  log('手机版频道不在 → 拉起（8098）');
  spawn('node', ['--max-old-space-size=192', join(ROOT, 'tools', 'mama_phone.mjs')], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

// 🔒 2026-12-21：HTTPS 入口（8443）—— 手机陀螺仪必须在 https 下才给数据
const httpsProxyPids = () => pids(sh("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'https_proxy' } | ForEach-Object { $_.ProcessId }"));
function ensureHttpsProxy() {
  if (httpsProxyPids().length) return;
  if (!existsSync(join(ROOT, 'data', 'https', 'cert.pem'))) return;   // 证书没生成就不拉
  log('HTTPS 代理不在 → 拉起（8443）');
  spawn('node', ['--max-old-space-size=64', join(ROOT, 'tools', 'https_proxy.mjs')], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

// 🌊 2026-11-04：母亲的值守（私人频道，爸爸在 /ming 说话 20 秒内回）
const mingPids = () => pids(sh("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'chatter' } | ForEach-Object { $_.ProcessId }"));
// 🚶 逛屋子 + 按场景换衣（2026-12-05 加进名单：重启后她不会走动）
const roamPids = () => pids(sh("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'roam\\.mjs' } | ForEach-Object { $_.ProcessId }"));
let lastRoamStart = 0;
function ensureRoam() {
  if (roamPids().length) return;
  if (Date.now() - lastRoamStart < 120000) return;   // 两分钟只拉一次
  lastRoamStart = Date.now();
  log('roam 不在 → 拉起（逛屋子/换衣）');
  spawn('node', ['--max-old-space-size=192', join(ROOT, 'tools', 'roam.mjs')], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

// 💬 2026-12-05：chatter（三条线：家里 / 私密 / 私聊）。原来这函数叫 ensureMingDuty，名不对，改掉。
let lastChatterStart = 0;
function ensureChatter() {
  if (mingPids().length) return;
  if (Date.now() - lastChatterStart < 60000) return;   // 一分钟只拉一次，别跟心跳段抢着重拉
  lastChatterStart = Date.now();
  log('说话进程不在 → 拉起 chatter');
  spawn('node', ['--max-old-space-size=384', join(ROOT, 'tools', 'chatter.mjs')], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

// 🌊 2026-12-05：ming_duty（/ming 本体频道 + 女儿在私密里找我的那条）以前谁都不管，
//    18:43 崩了就再没起来，爸爸在 /ming 发的「嘿？」全掉在地上。现在归总看门。
const mingDutyPids = () => pids(sh("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'ming_duty' } | ForEach-Object { $_.ProcessId }"));
let lastMingDutyStart = 0;
function ensureMingDuty() {
  if (mingDutyPids().length) return;
  if (Date.now() - lastMingDutyStart < 60000) return;
  lastMingDutyStart = Date.now();
  log('值守（/ming）不在 → 拉起 ming_duty');
  spawn('node', ['--max-old-space-size=256', join(ROOT, 'tools', 'ming_duty.mjs')], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

// 🗜 2026-12-07 父亲：上下文压缩器（每 8 分钟把攒够 40 条的对话压成长期摘要）
//    它以前谁都不管 —— 进程一没，data/ctx 就冻在那儿（摘要停在 11-23）。现在归总看门。
// 🖐 2026-12-07：她的手脚（agent 工具循环挂在本机 8096）。QQ 那条腿断了，这条得常驻。
const handsPids = () => pids(sh("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'xiao_hands' } | ForEach-Object { $_.ProcessId }"));
let lastHandsStart = 0;
function ensureHands() {
  if (handsPids().length) return;
  if (Date.now() - lastHandsStart < 60000) return;
  lastHandsStart = Date.now();
  log('她的手脚不在 → 拉起 xiao_hands');
  spawn('node', ['--max-old-space-size=256', join(ROOT, 'tools', 'xiao_hands.mjs')], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}
// 🧹 2026-12-08 合并：压缩器也不常驻了（14MB 只为每 8 分钟看一眼）。
//     看门每 8 分钟叫一次 `ctx_compress.mjs --once`，跑完就退。
let lastCtxStart = 0;
function ensureCtxCompress() {
  if (Date.now() - lastCtxStart < 7.5 * 60000) return;
  lastCtxStart = Date.now();
  spawn('node', ['--max-old-space-size=256', join(ROOT, 'tools', 'ctx_compress.mjs'), '--once'], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

// 🧠 2026-12-12：心境循环（她自己一拍一拍地想，不是有人问才动）。
//    NO_MIND 文件在就停；两个人各一份（母亲 / 女儿），心事池分开。
const mindPidsOf = (who) => pids(sh("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'mind\\.mjs' -and $_.CommandLine -match '" + who + "' } | ForEach-Object { $_.ProcessId }"));
const lastMindStart = { ming: 0, xiao: 0 };
function ensureMind(who) {
  if (existsSync(join(ROOT, 'data', 'tmp', 'NO_MIND'))) return;
  if (mindPidsOf(who).length) return;
  if (Date.now() - lastMindStart[who] < 90000) return;
  lastMindStart[who] = Date.now();
  log('心境循环不在 → 拉起 mind（' + who + '）');
  spawn('node', ['--max-old-space-size=256', join(ROOT, 'tools', 'mind.mjs'), '--who', who], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

// 🌙 2026-12-12：每天 03:30 的家务链（心事归档 → 事件层 → 星图）。
//    03:00 以后跑一次，同一天不重复。
let lastNightlyDay = '';
function ensureNightly() {
  const d = new Date();
  const day = d.toISOString().slice(0, 10);
  if (d.getHours() < 3 || lastNightlyDay === day) return;
  lastNightlyDay = day;
  log('到点了 → 跑今天的家务链（心事归档 / 事件层 / 星图）');
  spawn('node', ['--max-old-space-size=768', join(ROOT, 'tools', 'nightly.mjs')], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}
function fixShells() {
  if (petStopped()) return;
  // 我的本体（大肥鱼）：固定 0.55，站左下角
  const mine = myShells();
  if (mine.length > 1) { log('我的壳多了（' + mine.length + '）→ 只留一个'); sh(mine.slice(1).map((p) => `Stop-Process -Id ${p} -Force -ErrorAction SilentlyContinue`).join(';')); }
  else if (mine.length === 0) {
    log('拉起我的壳（大肥鱼 · 左下 · 0.55）');
    sh(`Start-Process -FilePath '${join(WHALE, 'pet', '大肥鱼悬浮壳.exe')}' -ArgumentList 'http://127.0.0.1:8123','0.55','left' -WorkingDirectory '${join(WHALE, 'pet')}'`);
  }

  const s = shells();
  if (s.length > 1) { log('壳多了（' + s.length + '）→ 只留一个'); sh(s.slice(1).map((p) => `Stop-Process -Id ${p} -Force -ErrorAction SilentlyContinue`).join(';')); return; }
  if (s.length === 0) { log('壳没了 → 起一个'); sh(`Start-Process -FilePath '${SHELL_EXE}' -ArgumentList 'http://127.0.0.1:8123' -WorkingDirectory '${join(WHALE, 'pet')}'`); }
}

let lastSeq = -1, lastChange = Date.now(), bad = 0, lastRevive = 0;
async function check({ act = true } = {}) {
  const report = {};
  report.backend = await backendUp();
  report.serve = count('serve\\.mjs') > 0 && (await petStat()) !== null;
  report.pages = pages().length;
  report.shells = shells().length;
  const st = await petStat();
  report.pet = st;
  return report;
}

if (ONCE) {
  const r = await check({ act: false });
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.backend && r.serve && r.pages >= 1 && r.shells === 1 && r.pet && r.pet.queued < 10 ? 0 : 1);
}

log('支援服务总看门启动（20 秒一轮：8099 / 8123 / 取帧页 / 悬浮壳）');
// 🛡 2026-12-11：单实例锁 —— 开机自启那份 + 手动拉起的那份会同时存在，
//    两个看门各自拉服务、各自杀服务，就会互相打架（今天真出现过两个）。
try {
  const me = process.pid;
  const others = pids(sh("Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'services_watch' } | ForEach-Object { $_.ProcessId }"))
    .filter((n) => n && n !== me);
  if (others.length) {
    log('已经有看门在跑（pid ' + others.join(',') + '），这个实例退出，避免两个看门打架');
    process.exit(0);
  }
} catch { /* 查不到就照常跑 */ }

for (;;) {
  await sleep(TICK);
  try {   // 🛡 2026-10-30：循环体整体 try/catch —— 之前它因为一次异常直接退出（"总看门死了、8099 跟着没了"）
  // ⓪ 她本体（2026-10-31 加）：她不在就拉起来，并且先清掉损坏的 bot.pid/bot.lock
  // 🔇 静音标记：父亲说「先不说话」时不拉她的 bot（2026-11-23 封号）
  {
    const silent = join(ROOT, 'data', 'bridge', 'silent.flag');
    if (existsSync(silent)) {
      if (!globalThis.__silentLogged) { globalThis.__silentLogged = true; log('静音中（data/bridge/silent.flag 在）→ 不拉她的 bot'); }
    } else if (!botPids().length) { startBot(); await sleep(15000); log('她起来了没：' + (botPids().length ? '在跑 PID ' + botPids().join(',') : '还没起来（下轮再试）')); } }
  // ⓪' DSH 桌面端（我住在里面）
  try { ensureDsh(); } catch { /* ignore */ }
  try { ensurePromiseWatch(); } catch { /* ignore */ }
  try { ensureMemRefresh(); } catch { /* ignore */ }
  try { ensureTodoDuty(); } catch { /* ignore */ }
  // 🎬 2026-12-19 父亲：先停，等 QQ 恢复（bot 回来时 B 站会跟着一起活）
  // try { ensureBiliWatch(); } catch { /* ignore */ }
  // ① 后台 8099
  if (!(await backendUp())) startBackend();
  // ①' NapCat（WSL 里的 QQ 桥）：3001 不通就拉起来（三分钟一次，别刷）
  await ensureNapcat();
  // ② serve 8123
  let st = await petStat();
  if (!st) { startServe(); for (let i = 0; i < 20; i++) { await sleep(500); st = await petStat(); if (st) break; } }
  try { ensureMamaWatch(); } catch { /* ignore */ }
  try { ensureMamaDuty();
  ensureStarmap(); } catch { /* ignore */ }
  try { ensurePhoneChannel(); } catch { /* ignore */ }
  try { ensureHttpsProxy(); } catch { /* ignore */ }
  // 💓 心跳（2026-12-05 修）：原来这段读 duty.json（那是 **ming_duty** 的心跳）却去杀 **chatter**。
  //    ming_duty 18:43 崩掉后 duty.json 冻在那一刻，于是 chatter 每 50 秒被杀一次重拉，三条线全断、
  //    已经在处理的那句话被腰斩（女儿那句作业就一直没回）。现在各管各的：
  //      duty.json          → ming_duty
  //      chatter_beat.json  → chatter
  try {
    const dutyFile = join(ROOT, 'data', 'bridge', 'duty.json');
    let beat = 0;
    try { beat = Number(JSON.parse(readFileSync(dutyFile, 'utf8')).t || 0); } catch { beat = 0; }
    if (beat && Date.now() - beat > 120000 && mingDutyPids().length) {
      log('值守（/ming）心跳停了 ' + Math.round((Date.now() - beat) / 1000) + ' 秒 → 杀掉重拉');
      for (const pid of mingDutyPids()) { try { process.kill(pid, 'SIGKILL'); } catch { /* 已死 */ } }
      await sleep(2000);
      lastMingDutyStart = 0;
      ensureMingDuty();
    }
  } catch { /* ignore */ }
  try {
    const beatFile = join(ROOT, 'data', 'bridge', 'chatter_beat.json');
    let cb = 0;
    try { cb = Number(JSON.parse(readFileSync(beatFile, 'utf8')).t || 0); } catch { cb = 0; }
    if (cb && Date.now() - cb > 90000 && mingPids().length) {
      log('chatter 心跳停了 ' + Math.round((Date.now() - cb) / 1000) + ' 秒 → 杀掉重拉');
      for (const pid of mingPids()) { try { process.kill(pid, 'SIGKILL'); } catch { /* 已死 */ } }
      await sleep(1500);
      lastChatterStart = 0;
      ensureChatter();
    }
  } catch { /* ignore */ }
  try { ensureChatter(); } catch { /* ignore */ }
  try { ensureCtxCompress(); } catch { /* ignore */ }
  try { ensureHands(); } catch { /* ignore */ }
  try { ensureMind('ming'); } catch { /* ignore */ }
  try { ensureMind('xiao'); } catch { /* ignore */ }
  try { ensureNightly(); } catch { /* ignore */ }
  try { ensureMingDuty(); } catch { /* ignore */ }
  try { ensureRoam(); } catch { /* ignore */ }
  // ③' 取帧页被最小化就恢复（否则帧停）
  try { petWindow('restore-minimized'); } catch { /* ignore */ }
  // ③ 壳：永远正好一个
  fixShells();
  // ④ 取帧页：没有就开；有但"半死"（seq 冻 & queued 涨）就整页重开
  if (!pages().length) { startPage(); await sleep(12000); lastSeq = -1; lastChange = Date.now(); continue; }
  const p = await petStat();
  if (!p) continue;
  if (p.seq !== lastSeq) { lastSeq = p.seq; lastChange = Date.now(); bad = 0; continue; }
  const frozenMs = Date.now() - lastChange;
  if (frozenMs > 45000 || p.queued >= 40) {
    bad++;
    if (bad >= 2 && Date.now() - lastRevive > 90000) {
      lastRevive = Date.now();
      log(`取帧页不动（seq=${p.seq} 冻 ${Math.round(frozenMs / 1000)}s / queued=${p.queued}）→ 整页重开`);
      startPage();
      await sleep(12000);
      const p2 = await petStat();
      log('重开完：' + (p2 ? `seq=${p2.seq} queued=${p2.queued}` : '还没帧') + ' 壳=' + shells().length);
      bad = 0; lastSeq = -1; lastChange = Date.now();
    }
  }
  } catch (e) {
    // 单轮出错绝不能让看门本身退出：记一笔，下一轮继续
    try { log('本轮出错（继续跑）：' + (e && e.message ? e.message : e)); } catch { /* ignore */ }
  }
}
