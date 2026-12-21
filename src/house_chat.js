// 🏠 家里三人群聊（data/bridge/group_talk.jsonl）的读写
//
// 2026-12-19 父亲：「"家"页面的群聊和群聊页的内容未统一」
//   家页面（3D）的「群聊」读的是 group_talk.jsonl；
//   而 /（8098）和 /chat（8099）那两个聊天页读的是 mama.jsonl（大肥鱼↔女儿的旧私聊，12-12 就不动了）。
//   现在两个聊天页也统一读 group_talk，写也写进同一份。
import { existsSync, readFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = join(ROOT, 'data', 'bridge', 'group_talk.jsonl');

// 页面里「我」可能叫 mama（母亲），群里的人是 ming；统一成群聊里的名字
const norm = (from) => {
  const f = String(from || 'dad');
  if (f === 'mama' || f === 'ming') return 'ming';
  if (f === 'xiao') return 'xiao';
  if (f === 'dad' || f === '父亲' || f === '我') return 'dad';
  return 'dad';
};

export function readHouse({ since = 0, limit = 400 } = {}) {
  if (!existsSync(FILE)) return [];
  const rows = readFileSync(FILE, 'utf8').split('\n').filter(Boolean).map((l) => {
    try { return JSON.parse(l); } catch { return null; }
  }).filter(Boolean);
  const out = since > 0 ? rows.filter((r) => Number(r.t || 0) > since) : rows;
  return out.slice(-limit);
}

export function appendHouse({ from, text } = {}) {
  const t = String(text || '').trim();
  if (!t) return null;
  const line = { t: Date.now(), from: norm(from), text: t.slice(0, 400) };
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    appendFileSync(FILE, JSON.stringify(line) + '\n', 'utf8');
    return line;
  } catch { return null; }
}
