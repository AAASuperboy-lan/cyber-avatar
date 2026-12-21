#!/usr/bin/env node
// 🐳 一条命令把皮套拉齐（serve → 取帧页 → 悬浮壳），缺谁起谁，最后自检。
// 2026-10-21 加的：这三个进程是三个独立东西，重启电脑/被杀之后经常只剩一半，
// 爸爸看到的现象就是"皮套没打开"。
//
//   node tools/pet_up.mjs             # 起齐 + 自检
//   node tools/pet_up.mjs --status    # 只看状态，不启动
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WHALE = 'C:\\Users\\<user>\\Desktop\\桌面整理_2026-10-11\\项目\\DS_Whale';
const SHELL = join(WHALE, 'pet', '鲸鱼娘悬浮壳.exe');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const FRAME_PROFILE = join(process.env.LOCALAPPDATA || '', 'Temp', 'whale-frame-src');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ONLY_STATUS = process.argv.includes('--status');

async function get(p, ms = 2000) {
  try { const r = await fetch('http://127.0.0.1:8123' + p, { signal: AbortSignal.timeout(ms) }); return await r.json(); }
  catch { return null; }
}
function ps(cmd) {
  try { return execFileSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8', windowsHide: true }); }
  catch { return ''; }
}
const serveUp = async () => (await get('/api/status')) !== null;
const shellUp = () => /鲸鱼/.test(ps("Get-Process | Where-Object { $_.ProcessName -match '鲸鱼' } | ForEach-Object { $_.ProcessName }"));
const srcUp = () => /pet=1/.test(ps("Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | ForEach-Object { $_.CommandLine }"));

function startDetached(file, args, cwd) {
  const c = spawn(file, args, { cwd, detached: true, stdio: 'ignore', windowsHide: false });
  c.unref();
}

const report = [];
let s1 = await serveUp();
report.push(`serve.mjs(8123): ${s1 ? '在跑' : '没跑'}`);
if (!s1 && !ONLY_STATUS) {
  startDetached('node', ['serve.mjs'], WHALE);
  for (let i = 0; i < 20 && !s1; i++) { await sleep(500); s1 = await serveUp(); }
  report.push(`  → 已拉起：${s1 ? 'OK' : '还是不通'}`);
}

let s2 = srcUp();
report.push(`取帧页(pet=1): ${s2 ? '在跑' : '没跑'}`);
if (!s2 && !ONLY_STATUS && existsSync(EDGE)) {
  startDetached(EDGE, [
    '--app=http://127.0.0.1:8123/?pet=1&frames=1', '--window-size=380,540', // dsf1, '--window-position=-3200,-3200',
    `--user-data-dir=${FRAME_PROFILE}`, '--no-first-run', '--force-device-scale-factor=1',
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
  ], WHALE);
  for (let i = 0; i < 30; i++) { await sleep(600); if (srcUp()) { s2 = true; break; } }
  report.push(`  → 已拉起：${s2 ? 'OK' : '没起来'}`);
}

let s3 = shellUp();
report.push(`悬浮壳: ${s3 ? '在跑' : '没跑'}`);
if (!s3 && !ONLY_STATUS && existsSync(SHELL)) {
  // ⚠ 壳是 winexe，用 node 的 spawn(detached) 在这台机器上起不来（实测：立刻消失），
  //   必须走 Start-Process 才算"用户态启动" —— 跟手动双击一个效果。
  try {
    execFileSync('powershell', ['-NoProfile', '-Command',
      `Start-Process -FilePath '${SHELL}' -ArgumentList 'http://127.0.0.1:8123' -WorkingDirectory '${join(WHALE, 'pet')}'`],
      { windowsHide: true });
  } catch { /* 起不来下面自检会说 */ }
  for (let i = 0; i < 12; i++) { await sleep(600); if (shellUp()) { s3 = true; break; } }
  report.push(`  → 已拉起：${s3 ? 'OK' : '没起来'}`);
}

// 自检：帧有没有在动
const m1 = await get('/api/frame-meta');
await sleep(2500);
const m2 = await get('/api/frame-meta');
const moving = m1 && m2 && m2.seq > m1.seq;
report.push(`帧: seq ${m1 ? m1.seq : '?'} → ${m2 ? m2.seq : '?'} ${moving ? '（在动 ✓）' : '（没动 ✗）'}`);

console.log(report.join('\n'));
console.log(`\n结论：${s1 && s2 && s3 && moving ? '皮套齐了，画面上应该看得见她' : '还差东西 —— 看上面哪一行没 OK'}`);
process.exit(s1 && s2 && s3 && moving ? 0 : 1);
