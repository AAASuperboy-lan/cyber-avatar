// 🧵 母亲的一本账（2026-11-15 父亲：「先把 QQ 和频道统一」）
//
// 以前是两个脑子：
//   频道    data/bridge/ming.jsonl       值守·母亲在写
//   QQ      data/bridge/ming_qq.jsonl    母亲自己那个号在写
// 两边互相看不见对方说过什么 → 她在 QQ 上不记得刚在频道聊过的话。
//
// 现在：一台账。所有入口都往 ming_all.jsonl 追加，读的时候按时间合并。
// 老的三个文件继续保留（不删，don't break history），统一账本只记新的。
import { appendFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'bridge');
const ALL = join(DIR, 'ming_all.jsonl');
const CHANNEL = join(DIR, 'ming.jsonl');   // 老：频道
const QQ = join(DIR, 'ming_qq.jsonl');     // 老：她的 QQ 号

function ensure() { try { mkdirSync(DIR, { recursive: true }); } catch { /* ignore */ } }

function readJsonl(p) {
  try {
    if (!existsSync(p)) return [];
    return readFileSync(p, 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter(Boolean);
  } catch { return []; }
}

/**
 * 记一句
 * @param {{from?:'ming'|'dad'|'xiao', src?:'channel'|'qq'|'qq_group'|'web', text:string, kind?:string, tag?:string}} p
 */
export function remember({ from = 'ming', src = 'channel', text, kind = 'talk', tag = '', at = Date.now() }) {
  ensure();
  const body = String(text || '').trim();
  if (!body) return null;
  const rec = { t: at, from, src, kind, tag, text: body.slice(0, 2000) };
  try { appendFileSync(ALL, JSON.stringify(rec) + '\n', 'utf8'); } catch { /* ignore */ }
  return rec;
}

/** 最近的对话（合并所有入口，按时间正序） */
export function recent({ limit = 20, since = 0 } = {}) {
  const rows = [];
  for (const r of readJsonl(ALL)) rows.push(r);
  // 老文件也并进来（统一账本上线之前的历史）
  for (const r of readJsonl(CHANNEL)) rows.push({ t: r.t, from: r.from, src: 'channel', kind: r.kind || 'talk', text: r.text });
  for (const r of readJsonl(QQ)) rows.push({ t: r.t, from: r.who === 'me' ? 'ming' : 'dad', src: r.k === 'channel' ? 'qq' : 'qq', kind: 'talk', text: r.text });

  const seen = new Set();
  const uniq = [];
  for (const r of rows) {
    const k = r.t + '|' + String(r.text).slice(0, 40);
    if (seen.has(k)) continue;
    seen.add(k);
    if (since && r.t < since) continue;
    uniq.push(r);
  }
  uniq.sort((a, b) => a.t - b.t);
  return uniq.slice(-limit);
}

/** 渲染成一段话（给提示词用） */
export function recentBlock({ limit = 12 } = {}) {
  const rows = recent({ limit });
  if (!rows.length) return '';
  const who = { ming: '我', dad: '他', xiao: '女儿' };
  const srcName = { channel: '', qq: '（QQ）', qq_group: '（QQ群）', web: '（面板）' };
  return rows.map((r) => (who[r.from] || r.from) + (srcName[r.src] || '') + '：' + r.text).join('\n');
}
