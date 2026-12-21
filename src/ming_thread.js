// 🌊 母亲的私人频道（2026-11-04 爸爸：做个你的频道版本吧，平时可以用来聊天）
//
// 和「母亲·女儿」那条不同：
//   · 这里只有 **爸爸 ↔ 母亲**，不掺女儿的话
//   · 存在 data/bridge/ming.jsonl
//   · 我不在的时候由 tools/ming_duty.mjs 顶上（同一个模型、同一套人设与交接，几十秒内回）
import { readFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { guardPaste } from './text_guard.js';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'bridge');
const FILE = join(DIR, 'ming.jsonl');

function ensureDir() {
  try { if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true }); } catch { /* ignore */ }
}

/** 追加一句（from: dad / ming / system）
 *  📎 2026-12-13 父亲：「完善类似 QQ 的功能，传图片、传文件」—— 带 file 的消息允许没有文字。 */
export function mingAppend({ from = 'ming', text, kind = 'talk', at = Date.now(), file = null }) {
  ensureDir();
  const body = guardPaste(String(text || '')).trim();
  if (!body && !file) return null;
  const rec = { t: at, from, kind, text: body };
  if (file) rec.file = file;
  const line = JSON.stringify(rec) + '\n';
  try { appendFileSync(FILE, line, 'utf8'); } catch { return null; }
  return rec;
}

/** 读整条（since 给时间戳就只取更新的） */
export function mingRead({ since = 0, limit = 200 } = {}) {
  ensureDir();
  if (!existsSync(FILE)) return [];
  let lines = [];
  try { lines = readFileSync(FILE, 'utf8').split('\n').filter(Boolean); } catch { return []; }
  const out = [];
  for (const l of lines) {
    try { const o = JSON.parse(l); if (!since || Number(o.t) >= since) out.push(o); } catch { /* skip */ }
  }
  return out.slice(-Math.max(1, Math.min(1000, limit)));
}

/** 爸爸说了但没人回的（他最后说话之后） */
export function mingPending() {
  const all = mingRead({ limit: 400 });
  if (!all.length) return [];
  let lastMing = -1;
  for (let i = all.length - 1; i >= 0; i--) { if (all[i].from === 'ming') { lastMing = i; break; } }
  return all.slice(lastMing + 1).filter((m) => m.from === 'dad');
}

export function mingLastAt(from) {
  const all = mingRead({ limit: 200 });
  for (let i = all.length - 1; i >= 0; i--) if (all[i].from === from) return Number(all[i].t) || 0;
  return 0;
}

export const mingFile = FILE;
