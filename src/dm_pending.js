// 💌 2026-11-01 蓝屏后遗症：她重启/崩溃时，爸爸发来的私聊会**直接丢掉**（今天 09:54「4个？」就没回）。
// 做法：入站私聊先落盘 pending，回复成功就销号；启动时把"漏掉的最后一句"补答。
// 只补最近 6 小时、只补最后 1 条 —— 宁可少补，不要刷屏。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PENDING = join(ROOT, 'data', 'dm_pending.jsonl');
const TTL_MS = 6 * 3600 * 1000;

function read() {
  try {
    if (!existsSync(PENDING)) return [];
    return readFileSync(PENDING, 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}
function write(arr) {
  mkdirSync(dirname(PENDING), { recursive: true });
  writeFileSync(PENDING, arr.map((x) => JSON.stringify(x)).join('\n') + (arr.length ? '\n' : ''), 'utf8');
}

/** 收到私聊（主人）时记一笔 */
export function noteInboundDm({ userId, text, at = Date.now() }) {
  const arr = read().filter((x) => at - x.at < TTL_MS);
  arr.push({ userId: Number(userId) || 0, text: String(text || '').slice(0, 500), at });
  write(arr.slice(-30));
  return true;
}

/** 回复成功后销号（清掉这个人的待答记录） */
export function clearInboundDm(userId) {
  const uid = Number(userId) || 0;
  write(read().filter((x) => x.userId !== uid));
}

/** 启动时取"还欠着的最后一句" */
export function takePendingDm(maxAgeMs = TTL_MS) {
  const now = Date.now();
  const arr = read().filter((x) => now - x.at < maxAgeMs && x.text);
  return arr.length ? arr[arr.length - 1] : null;
}

export function clearAllPendingDm() { write([]); }
