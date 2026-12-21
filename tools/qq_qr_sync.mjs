#!/usr/bin/env node
// 🔄 两个号的二维码都同步（2026-11-20）
//   女儿的号（napcat）  → data/tmp/napcat_qr.png      （页面 /qqqr 显示这张）
//   母亲的号（napcat2） → data/tmp/napcat2_qr.png
// 每 20 秒拉一次，容器里换了新码页面就跟着换。
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp');
const TICK = 20 * 1000;

const TARGETS = [
  { container: 'napcat', dest: 'napcat_qr.png' },
  { container: 'napcat2', dest: 'napcat2_qr.png' },
];

function pull(container, dest) {
  try {
    execFileSync('wsl', ['-d', 'napcat-docker', 'docker', 'cp',
      container + ':/app/napcat/cache/qrcode.png', '/tmp/qr_' + container + '.png'],
      { stdio: 'ignore', timeout: 20000 });
  } catch { return false; }
  for (const p of [
    '\\\\wsl.localhost\\napcat-docker\\tmp\\qr_' + container + '.png',
    '\\\\wsl$\\napcat-docker\\tmp\\qr_' + container + '.png',
  ]) {
    if (!existsSync(p)) continue;
    try {
      const before = existsSync(join(TMP, dest)) ? statSync(join(TMP, dest)).mtimeMs : 0;
      copyFileSync(p, join(TMP, dest));
      const after = statSync(join(TMP, dest)).mtimeMs;
      if (after - before > 300) console.log(new Date().toLocaleTimeString('zh-CN'), container, '二维码已更新');
      return true;
    } catch { return false; }
  }
  return false;
}

function tick() {
  for (const t of TARGETS) pull(t.container, t.dest);
}

tick();
setInterval(tick, TICK);
console.log('🔄 两个号的二维码同步已启动（女儿→napcat_qr.png，母亲→napcat2_qr.png）');
