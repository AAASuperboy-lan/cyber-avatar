// 🧵 爸爸 ↔ 女儿 的临时私聊（她的 QQ 被封，NapCat 断了）
//
// 走她本来就有的「本机指令台」：
//   爸爸的话 → data/panel_cmd.jsonl → 她当主人指令处理
//   她的回执 → data/logs/console.jsonl（self:true）
// 全程不经过 QQ，所以号封着也能聊。
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { guardPaste } from './text_guard.js';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'bridge');
export const DM_FILE = join(DIR, 'dm_xiao.jsonl');
export const PANEL_CMD = join(ROOT, 'data', 'panel_cmd.jsonl');
export const CONSOLE_LOG = join(ROOT, 'data', 'logs', 'console.jsonl');
export const RELAY_STATE = join(DIR, 'dm_relay_state.json');

function ensureDir() {
  try { if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true }); } catch { /* ignore */ }
}

export function dmAppend({ from = 'xiao', text, at = Date.now(), file = null }) {
  ensureDir();
  const body = guardPaste(String(text || '')).trim();
  if (!body && !file) return null;
  const rec = { t: at, from, text: body };
  if (file) rec.file = file;
  try { appendFileSync(DM_FILE, JSON.stringify(rec) + '\n', 'utf8'); } catch { return null; }
  return rec;
}

export function dmRead({ since = 0, limit = 200 } = {}) {
  ensureDir();
  if (!existsSync(DM_FILE)) return [];
  const out = [];
  try {
    for (const l of readFileSync(DM_FILE, 'utf8').split('\n').filter(Boolean)) {
      try { const o = JSON.parse(l); if (!since || Number(o.t) >= since) out.push(o); } catch { /* skip */ }
    }
  } catch { return []; }
  return out.slice(-Math.max(1, Math.min(1000, limit)));
}

export function dmPendingFromDad() {
  const all = dmRead({ limit: 400 });
  if (!all.length) return [];
  let lastXiao = -1;
  for (let i = all.length - 1; i >= 0; i--) { if (all[i].from === 'xiao') { lastXiao = i; break; } }
  return all.slice(lastXiao + 1).filter((m) => m.from === 'dad');
}

export function readState() {
  try { return existsSync(RELAY_STATE) ? JSON.parse(readFileSync(RELAY_STATE, 'utf8')) : {}; } catch { return {}; }
}

export function writeState(s) {
  try { ensureDir(); writeFileSync(RELAY_STATE, JSON.stringify(s, null, 2) + '\n', 'utf8'); } catch { /* ignore */ }
}
