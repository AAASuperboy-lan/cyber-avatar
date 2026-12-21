// 🌙 2026-12-12：每天一次的家务链（由总看门在凌晨叫一次）
//
//   ① 把母亲、女儿各自的心事整理成记忆条目（1~4 条，data/mind/digest_*.jsonl）
//   ② 重建事件层（data/mem/events.jsonl —— 心事会变成 kind='mind' 的事件）
//   ③ 重排事件星图（data/starmap/events.json）
//
// 手动跑：node tools/nightly.mjs
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendFileSync } from 'node:fs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOG = join(ROOT, 'data', 'nightly.log');
const log = (s) => {
  const line = '[' + new Date().toLocaleString('zh-CN', { hour12: false }) + '] ' + s;
  console.log(line);
  try { appendFileSync(LOG, line + '\n', 'utf8'); } catch { /* ignore */ }
};

const run = (label, tool, args = []) => {
  const t0 = Date.now();
  try {
    const out = execFileSync(process.execPath, ['--max-old-space-size=768', join(ROOT, 'tools', tool), ...args], { cwd: ROOT, encoding: 'utf8', timeout: 180000 });
    const tail = String(out || '').trim().split('\n').slice(-2).join(' ／ ');
    log('✓ ' + label + '（' + (Date.now() - t0) + 'ms）' + (tail ? '：' + tail.slice(0, 160) : ''));
  } catch (e) {
    log('✗ ' + label + ' 失败：' + String((e && e.message) || e).slice(0, 200));
  }
};

run('母亲的心事归档', 'mind_digest.mjs', ['--who', 'ming']);
run('女儿的心事归档', 'mind_digest.mjs', ['--who', 'xiao']);
run('重建事件层', 'mem_build.mjs');
run('做梦（母亲）', 'dreams.mjs', ['--who', 'ming']);
run('写日记', 'diary.mjs');
run('闲书（不够新才写）', 'story.mjs');
run('重排事件星图', 'mem_starmap.mjs');
log('今天的家务链跑完了');
