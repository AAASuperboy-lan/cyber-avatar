#!/usr/bin/env node
// 🔁 换号脚本（2026-11-05 备好，等爸爸决定换号时一条命令完成）
//
// 她自己的号写在两处配置里：config.owner_qq 和 config.napcat.self_id。
// 换号只需要改这两处 + 重新扫码登录 + 重启她的进程。记忆、日记、群友档案都与号无关。
//
// 用法：node tools\switch_qq.mjs 新号
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CFG = join(ROOT, 'config.json');
const newQQ = String(process.argv[2] || '').trim();

if (!/^\d{6,12}$/.test(newQQ)) {
  console.log('用法：node tools\\switch_qq.mjs 新号（6~12 位数字）');
  process.exit(1);
}

const c = JSON.parse(readFileSync(CFG, 'utf8'));
const oldQQ = String(c.owner_qq || (c.napcat && c.napcat.self_id) || '');
if (oldQQ === newQQ) { console.log('已经是这个号了'); process.exit(0); }

copyFileSync(CFG, CFG + '.bak-switch-' + Date.now());
c.owner_qq = newQQ;
c.napcat = c.napcat || {};
c.napcat.self_id = newQQ;
writeFileSync(CFG, JSON.stringify(c, null, 2) + '\n', 'utf8');
console.log(`配置已换：${oldQQ} → ${newQQ}（备份在同一目录）`);

// 重启她的进程
const ps = spawn('powershell', ['-NoProfile', '-Command',
  "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'src/index.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }",
], { stdio: 'ignore' });
ps.on('exit', () => {
  setTimeout(() => {
    spawn('node', ['--max-old-space-size=768', join(ROOT, 'src', 'index.js')], {
      cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true,
    }).unref();
    console.log('她的进程已重启。接下来：在平板上扫 NapCat 的新二维码，用新号登录。');
    console.log('看二维码：wsl -d napcat-docker docker logs --tail 30 napcat | Select-String 二维码');
  }, 2000);
});
