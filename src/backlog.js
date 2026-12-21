// 🚨 堆积报警（2026-11-28 父亲）：收件箱没人取、待办太久没动，就说一声
// 不靠定时任务：谁读到就报警（家页面 + 我的值守日志）
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CC = join(ROOT, 'data', 'console_chat');
const TODOS = join(ROOT, 'data', 'life', 'todos.json');

function readJsonl(f) {
  try {
    if (!existsSync(f)) return [];
    return readFileSync(f, 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

/** 收件箱里还没被取走的条数（按 offset.json 的 at 判） */
export function inboxPending() {
  const inbox = readJsonl(join(CC, 'inbox.jsonl'));
  let mark = 0;
  try { mark = Number(JSON.parse(readFileSync(join(CC, 'offset.json'), 'utf8')).at || 0); } catch { mark = 0; }
  return inbox.filter((x) => Number(x.t || x.at || 0) > mark).length;
}

/** data/inbox 里 24 小时内落盘、还没在清单里点过的文件 */
export function filesWaiting(hours = 24) {
  const dir = join(ROOT, 'data', 'inbox');
  if (!existsSync(dir)) return [];
  const since = Date.now() - hours * 3600 * 1000;
  const out = [];
  for (const f of readdirSync(dir)) {
    if (f.startsWith('_')) continue;
    try {
      const st = statSync(join(dir, f));
      if (st.isFile() && st.mtimeMs >= since) out.push({ name: f, at: st.mtimeMs, kb: Math.round(st.size / 1024) });
    } catch { /* ignore */ }
  }
  return out;
}

/** 待办里超过 N 小时还没做的 */
export function staleTodos(hours = 24) {
  try {
    if (!existsSync(TODOS)) return [];
    const j = JSON.parse(readFileSync(TODOS, 'utf8'));
    const since = Date.now() - hours * 3600 * 1000;
    return (j.items || []).filter((x) => !x.done && Number(x.created || 0) && Number(x.created) < since)
      .map((x) => ({ id: x.id, text: x.text, hours: Math.round((Date.now() - x.created) / 3600000) }));
  } catch { return []; }
}

/** 一次取全部告警（给家页面 / 值守用） */
export function backlogAlerts() {
  const alerts = [];
  const inb = inboxPending();
  if (inb > 0) alerts.push({ kind: 'inbox', level: inb > 5 ? 'bad' : 'warn', text: '收件箱有 ' + inb + ' 条没取' });
  const files = filesWaiting(24);
  if (files.length) alerts.push({ kind: 'files', level: 'warn', text: 'data/inbox 里有 ' + files.length + ' 个新文件没动（' + files[0].name + '）' });
  const todos = staleTodos(24);
  if (todos.length) alerts.push({ kind: 'todos', level: 'warn', text: '塞给我的任务有 ' + todos.length + ' 条超过 24 小时没动' });
  return alerts;
}
