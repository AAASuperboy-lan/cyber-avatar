// 🧠 内存看门：皮套取帧页很吃内存（jk盐 是 8192 贴图）。
// 低于 300MB 就把它停掉，免得整台机器卡死（2026-11-14 卡过一次）。
// 高于 700MB 也不会自己起来 —— 起来要人点头，避免反复折腾。
import { execFileSync } from 'node:child_process';
import { freemem } from 'node:os';

const MIN_MB = 300;
const TICK = 60 * 1000;

function freeMB() { return Math.round(freemem() / 1024 / 1024); }

function pausePet() {
  try {
    execFileSync('powershell', ['-NoProfile', '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | Where-Object { $_.CommandLine -match 'pet=1' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"],
      { stdio: 'ignore' });
    console.log(new Date().toLocaleTimeString('zh-CN'), '内存低于', MIN_MB, 'MB → 已停掉取帧页');
  } catch { /* ignore */ }
}

let lastPause = 0;
function tick() {
  const f = freeMB();
  if (f < MIN_MB && Date.now() - lastPause > 10 * 60 * 1000) {
    lastPause = Date.now();
    pausePet();
  }
}

tick();
setInterval(tick, TICK);
console.log('🧠 内存看门已启动（每分钟一次，低于 ' + MIN_MB + ' MB 停取帧页）');
