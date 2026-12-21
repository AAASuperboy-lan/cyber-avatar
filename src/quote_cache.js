import { readFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// 🧾 引用索引（2026-10-30 爸爸：「她现在没法看到引用的内容」）
//
// 现象：消息落盘时只有 `[回复 mid=123456 原话未取到]` —— 一个纯 ID，她不知道对方在回哪句话，答非所问。
// 原因：QQ 的 reply 段只给 message_id，不给原话；我们**以前没把 mid → 原话 存索引**。
//
// 做法：所有入站消息写日志的时候顺手记进这个**内存索引**（按会话分开：群号 / dm_<QQ>），
// 收到带 reply 的消息时用 mid 回查，把原话拼进她的上下文。
// 内存索引重启就空 —— 没关系：只影响"重启前的老消息"，新消息都能查到。
const MAX_PER_CHAT = 300;
const TTL_MS = 6 * 3600 * 1000;      // 只留 6 小时内的（引用一般不会更久）

const store = new Map();
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'quote_cache');
const loaded = new Set();

function persistPath(chatKey) {
  return join(DIR, String(chatKey).replace(/[^a-zA-Z0-9_-]/g, '_') + '.jsonl');
}

/** 第一次用到这个会话时，把磁盘上的补回内存（只留 TTL 内的） */
function ensureLoaded(chatKey) {
  const key = String(chatKey);
  if (loaded.has(key)) return;
  loaded.add(key);
  try {
    const p = persistPath(key);
    if (!existsSync(p)) return;
    const map = chatOf(key);
    const now = Date.now();
    for (const line of readFileSync(p, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let r = null;
      try { r = JSON.parse(line); } catch { continue; }
      if (!r || !r.mid || !r.text) continue;
      if (now - Number(r.at || 0) > TTL_MS) continue;
      map.set(String(r.mid), { text: String(r.text).slice(0, 300), name: String(r.name || '').slice(0, 40), at: Number(r.at) || now, recalled: !!r.recalled });
    }
  } catch { /* 读不到就算了 */ }
}

function persist(chatKey, mid, rec) {
  try {
    mkdirSync(DIR, { recursive: true });
    appendFileSync(persistPath(chatKey), JSON.stringify({ mid: String(mid), ...rec }) + '\n', 'utf8');
  } catch { /* 落盘失败不影响内存 */ }
}             // chatKey -> Map(mid -> {text, name, at})

function chatOf(chatKey) {
  const key = String(chatKey || '');
  if (!store.has(key)) store.set(key, new Map());
  return store.get(key);
}

/** 记一条（消息落盘时调用） */
export function rememberQuoted(chatKey, mid, text, name, at = Date.now()) {
  ensureLoaded(chatKey);
  const m = String(mid || '').trim();
  if (!m) return false;
  const body = String(text || '').trim();
  if (!body) return false;
  const map = chatOf(chatKey);
  map.set(m, { text: body.slice(0, 300), name: String(name || '').slice(0, 40), at });
  persist(chatKey, m, { text: body.slice(0, 300), name: String(name || '').slice(0, 40), at });
  // 清理：超量先删最老，超时整条删
  if (map.size > MAX_PER_CHAT) {
    let oldestKey = null, oldestAt = Infinity;
    for (const [k, v] of map) if (v.at < oldestAt) { oldestAt = v.at; oldestKey = k; }
    if (oldestKey) map.delete(oldestKey);
  }
  for (const [k, v] of map) if (at - v.at > TTL_MS) map.delete(k);
  return true;
}

/** 按 mid 回查原话（给 segmentsToText 的 lookup 用） */
export function lookupQuoted(chatKey, mid) {
  ensureLoaded(chatKey);
  const map = store.get(String(chatKey || ''));
  if (!map) return null;
  const hit = map.get(String(mid || '').trim());
  if (!hit) return null;
  if (Date.now() - hit.at > TTL_MS) return null;
  return { text: hit.text, name: hit.name };
}

/** 自测用：清空 */
export function resetQuoteIndex() { store.clear(); }

/** 自测/诊断：当前索引规模 */
export function quoteIndexStats() {
  const out = {};
  for (const [k, map] of store) out[k] = map.size;
  return out;
}

/** 这条被撤回了：标一下，别让她再引用里面的字（2026-11-21） */
export function markRecalled(chatKey, mid) {
  ensureLoaded(chatKey);
  const map = chatOf(chatKey);
  const rec = map.get(String(mid));
  if (rec) { rec.recalled = true; persist(chatKey, mid, { ...rec, recalled: true }); return true; }
  persist(chatKey, mid, { text: '', name: '', at: Date.now(), recalled: true });
  return false;
}
