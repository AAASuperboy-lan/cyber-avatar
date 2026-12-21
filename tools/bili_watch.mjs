// 🎬 B 站日常的独立值守（2026-12-19）
//
// 以前 bili 的活全挂在 src/bot.js 里（她那只 QQ 号）。QQ 静音（silent.flag）以后 bot 不起了，
// B 站也跟着断：最后一条 bili_diary 是 12-05。
// 这个进程只干"刷视频 / 写进日记"——不碰 QQ，也不碰私信和 @ 回复（那些要她的口吻，还是等 bot 回来）。
//
// 每 5 分钟看一眼该不该刷；睡着不刷（和 bot.js 里那条规矩一致）。
import { appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireLockFile } from '../src/single_instance.js';
import { loadConfig } from '../src/config.js';
import { tickBiliRoutine } from '../src/bili_routine.js';
import { isSleeping, isDeepSleep, getSleepState } from '../src/sleep.js';
import { appendPanelLog } from '../src/panel.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOG = join(ROOT, 'data', 'bili_watch.log');

const __lk = acquireLockFile(join(ROOT, 'data', 'bridge', 'bili_watch.lock'), process.pid);
if (!__lk.ok) { console.log('B站看门：已有实例（pid ' + __lk.holder + '），退出'); process.exit(0); }

const log = (s) => {
  const line = '[' + new Date().toLocaleString('zh-CN', { hour12: false }) + '] ' + s;
  try { appendFileSync(LOG, line + '\n', 'utf8'); } catch { /* ignore */ }
  console.log(line);
};

let busy = false;
async function tick() {
  if (busy) return;
  busy = true;
  try {
    const cfg = loadConfig();
    const st = (() => { try { return getSleepState(); } catch { return null; } })();
    const asleep = isSleeping(st) || isDeepSleep(st);
    if (asleep) return;                      // 睡着不刷视频
    const r = await tickBiliRoutine(cfg, { asleep, active: !!(cfg.behavior && cfg.behavior.avatar_active) });
    if (r && r.ok) {
      log('看了《' + String(r.title || '').slice(0, 30) + '》（' + (r.from || '') + '）');
      try { appendPanelLog('🎬 B 站日常：看了《' + String(r.title || '').slice(0, 24) + '》（' + (r.from || '') + '）'); } catch { /* ignore */ }
    } else if (r && r.error) {
      log('这轮没刷：' + String(r.error).slice(0, 120));
    }
  } catch (e) {
    log('出错：' + String((e && e.message) || e).slice(0, 160));
  } finally { busy = false; }
}

log('B 站看门启动（每 5 分钟看一眼；睡着不刷）');
tick();
setInterval(tick, 5 * 60 * 1000);
