#!/usr/bin/env node
// 🔄 把 napcat2（母亲的号）容器里的二维码，每 20 秒同步到 data/tmp/napcat_qr.png
// 页面 /qqqr 每 3 秒刷一次图，这样就不会再"页面上一张、容器里另一张"。
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEST = join(ROOT, 'data', 'tmp', 'napcat_qr.png');
const TICK = 20 * 1000;
let lastAt = '';

function sync() {
  try {
    execFileSync('wsl', ['-d', 'napcat-docker', 'docker', 'cp',
      'napcat2:/app/napcat/cache/qrcode.png', '/tmp/qr_live.png'], { stdio: 'ignore', timeout: 20000 });
  } catch { return; }
  for (const p of ['\\\\wsl.localhost\\napcat-docker\\tmp\\qr_live.png', '\\\\wsl$\\napcat-docker\\tmp\\qr_live.png']) {
    if (existsSync(p)) {
      try {
        copyFileSync(p, DEST);
        const now = new Date().toLocaleTimeString('zh-CN');
        if (now !== lastAt) { lastAt = now; console.log(now, '二维码已同步'); }
      } catch { /* ignore */ }
      return;
    }
  }
}

sync();
setInterval(sync, TICK);
console.log('🔄 母亲号的二维码同步已启动（每 20 秒）');
