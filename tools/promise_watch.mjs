// 🕰 小约定的看门（2026-12-13）
// 每 5 分钟看一眼她们最近说的话，把"像个约定"的挑出来记着；过期的清掉。
// 由 services_watch 拉起（单实例锁）。
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireLockFile } from '../src/single_instance.js';
import { pickPromise, addPromise, sweep } from '../src/promises.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOG = join(ROOT, 'data', 'promises.log');
const STATE = join(ROOT, 'data', 'promises_state.json');
const TICK = 5 * 60 * 1000;

const __lk = acquireLockFile(join(ROOT, 'data', 'bridge', 'promise_watch.lock'), process.pid);
if (!__lk.ok) { console.log('约定看门：已有实例（pid ' + __lk.holder + '），退出'); process.exit(0); }

const log = (s) => {
  const line = '[' + new Date().toLocaleString('zh-CN', { hour12: false }) + '] ' + s;
  try { appendFileSync(LOG, line + '\n', 'utf8'); } catch { /* ignore */ }
  console.log(line);
};
const readJson = (p, d) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return d; } };

// 三条线：她的私聊、跟女儿的线、家里三人
const FILES = {
  ming: ['ming.jsonl', 'mama.jsonl', 'group_talk.jsonl'],
  xiao: ['dm_xiao.jsonl', 'group_talk.jsonl'],
};

function rowsSince(file, since) {
  const p = join(ROOT, 'data', 'bridge', file);
  if (!existsSync(p)) return [];
  try {
    return readFileSync(p, 'utf8').split('\n').filter(Boolean).slice(-150)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter((r) => r && Number(r.t || 0) > since);
  } catch { return []; }
}

function tick() {
  const st = readJson(STATE, {});
  for (const who of ['ming', 'xiao']) {
    const since = Number(st[who] || 0) || Date.now() - 10 * 60000;
    let newest = since;
    for (const f of FILES[who]) {
      for (const r of rowsSince(f, since)) {
        if (r.from !== who) continue;
        newest = Math.max(newest, Number(r.t || 0));
        const picked = pickPromise(r.text, who);
        if (!picked) continue;
        const it = addPromise(who, picked);
        if (it) log(who + ' 记下：' + picked.slice(0, 40));
      }
    }
    st[who] = newest;
  }
  const n = sweep();
  if (n) log('过期清掉 ' + n + ' 条');
  try { writeFileSync(STATE, JSON.stringify(st), 'utf8'); } catch { /* ignore */ }
}

log('约定看门启动（每 5 分钟看一眼）');
try { tick(); } catch (e) { log('第一轮出错：' + ((e && e.message) || e)); }
setInterval(() => { try { tick(); } catch (e) { log('这一轮出错：' + ((e && e.message) || e)); } }, TICK);
