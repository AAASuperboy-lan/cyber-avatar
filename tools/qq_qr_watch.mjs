#!/usr/bin/env node
// 🔄 QQ 二维码常驻看守（2026-11-13 爸爸：我刷码花的时间超过 2 分钟）
//
// 问题：重启容器 20 多秒 + 取码 + 打开，留给他扫码的时间不到 90 秒。
// 做法：后台每 3 秒把容器里最新的 qrcode.png 抽出来，页面一直刷新这个文件。
//       他要扫的时候，屏幕上永远是最新的那一张。
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'tmp', 'napcat_qr.png');
const LOG = join(ROOT, 'data', 'qq_qr_watch.log');

function log(m) {
  try {
    const ts = new Date().toLocaleString('zh-CN', { hour12: false });
    writeFileSync(LOG, ts + '  ' + m + '\n', { flag: 'a' });
  } catch { /* ignore */ }
}

function wsl(args) {
  return execFileSync('wsl', ['-d', 'napcat-docker', ...args], { encoding: null, timeout: 30000 });
}

let lastSize = -1;
let lastAt = 0;

log('二维码看守启动（每 8 秒，wsl 超时放宽到 30 秒）');

for (;;) {
  try {
    // 直接从容器里读（不落 /tmp，两步并一步）
    const buf = wsl(['docker', 'exec', 'napcat', 'cat', '/app/napcat/cache/qrcode.png']);
    if (buf && buf.length > 300) {
      const changed = buf.length !== lastSize || Date.now() - lastAt > 90000;
      if (changed) {
        writeFileSync(OUT, buf);
        lastSize = buf.length;
        lastAt = Date.now();
        log('更新二维码 ' + buf.length + ' 字节');
      }
    }
  } catch (e) {
    if (Date.now() - lastAt > 60000) log('取码失败: ' + String(e.message).slice(0, 80));
  }
  await new Promise((r) => setTimeout(r, 8000));
}
