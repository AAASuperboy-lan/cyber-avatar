#!/usr/bin/env node
// 🪟 取帧页窗口守护（2026-10-31 爸爸：「框一最小化皮套就不动了」）
//
// 实测：强制最小化后 5 秒内还有 60 帧（没立刻停），但 Chromium 会在窗口长期不可见后
// 逐步冻结/深度节流 → 用户看到的就是"定格"。所以策略是**根本不让它保持最小化**：
//   每 4 秒看一眼，被最小化就恢复；顺便把最小化/最大化按钮摘掉（幂等）。
// 想藏起来请用悬浮壳右键的「隐藏取帧页」（挪到屏幕外，实测仍 14fps 渲染）。
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOG = join(ROOT, 'data', 'pet_window_guard.log');
const PS = join(ROOT, 'tools', 'pet_window.ps1');
const TICK = 4000;

function log(msg) {
  const line = '[' + new Date().toLocaleString('zh-CN', { hour12: false }) + '] ' + msg + '\n';
  try { mkdirSync(dirname(LOG), { recursive: true }); appendFileSync(LOG, line, 'utf8'); } catch { /* ignore */ }
}

function run(action) {
  try {
    return String(execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', PS, '-Action', action], {
      encoding: 'utf8', windowsHide: true, timeout: 15000,
    }) || '').trim();
  } catch (e) { return 'ERR ' + (e.message || ''); }
}

log('取帧页窗口守护启动（每 4 秒检查一次：被最小化就恢复）');
let stripped = 0;
for (;;) {
  // 每 15 轮（约 1 分钟）重新摘一次最小化按钮：页面重开、窗口重建都会把样式带回来
  if (stripped % 15 === 0) {
    const r = run('noMinimize');
    if (/style/.test(r)) log('摘掉最小化按钮：' + r);
  }
  stripped++;
  const r = run('hide-if-minimized');
  if (r === 'hidden-after-minimize') log('你按了最小化 → 已挪到屏幕外(仍在渲染)，要看回来请右键悬浮壳「显示取帧页」');
  await new Promise((res) => setTimeout(res, TICK));
}
