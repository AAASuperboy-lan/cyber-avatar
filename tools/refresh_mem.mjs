// 🕒 白天也重建事件层：不然当天的事要等凌晨三点才进记忆
// 用法：node tools/refresh_mem.mjs       （mem_build → mem_starmap）
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendFileSync } from 'node:fs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOG = join(ROOT, 'data', 'mem_refresh.log');
const log = (s) => {
  const line = '[' + new Date().toLocaleString('zh-CN', { hour12: false }) + '] ' + s;
  try { appendFileSync(LOG, line + '\n', 'utf8'); } catch { /* ignore */ }
};
const run = (label, tool) => {
  const t0 = Date.now();
  try {
    execFileSync(process.execPath, ['--max-old-space-size=512', join(ROOT, 'tools', tool)], { cwd: ROOT, encoding: 'utf8', timeout: 120000 });
    log('✓ ' + label + '（' + (Date.now() - t0) + 'ms）');
  } catch (e) {
    log('✗ ' + label + '：' + String((e && e.message) || e).slice(0, 160));
  }
};
run('重建事件层', 'mem_build.mjs');
run('重排事件星图', 'mem_starmap.mjs');
