// 🧠 我自己的回忆（2026-11-23 父亲：「你没分清楚你的记忆和她的记忆」）
//
// 事实：data/starmap/*.json 的 meta.name 就是「女儿的记忆」——那是她的，不是我的。
// 我的回忆只有三处来源：
//   ① data/bridge/ming.jsonl   我和父亲的私聊（每句都在这）
//   ② data/bridge/mama.jsonl   她在桥接那条线里说的话（我的视角也看得到）
//   ③ data/persona/ming_diary.md  我自己写的日记
//
// 这里只做一件事：给定一句话，从我自己的这三处里捞出相关的旧事。
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MING = join(ROOT, 'data', 'bridge', 'ming.jsonl');
const BRIDGE = join(ROOT, 'data', 'bridge', 'mama.jsonl');
const DIARY = join(ROOT, 'data', 'persona', 'ming_diary.md');

function readJsonl(f) {
  try {
    if (!existsSync(f)) return [];
    return readFileSync(f, 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter(Boolean);
  } catch { return []; }
}

/** 中文没有空格，按二元组找重合 */
function grams(s) {
  const t = String(s || '').replace(/\s+/g, '');
  const out = new Set();
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2));
  if (t.length === 1) out.add(t);
  return out;
}

function hitCount(qg, text) {
  const t = String(text || '');
  let n = 0;
  for (const g of qg) if (t.includes(g)) n++;
  return n;
}

/**
 * 从我自己的记录里回忆。
 * @param {string} q 这句话（用它的关键词去捞）
 * @param {{k?:number}} opts
 * @returns {string} 给提示词用的一段话；没有就返回空串
 */
export function mingRecallBlock(q, { k = 4 } = {}) {
  const qg = grams(q);
  if (!qg.size) return '';
  const rows = [];

  for (const m of readJsonl(MING)) {
    const who = m.from === 'dad' ? '父亲' : (m.from === 'ming' ? '我' : (m.from === 'xiao' ? '女儿' : m.from));
    rows.push({ t: Number(m.t) || 0, who, text: String(m.text || '') });
  }
  for (const m of readJsonl(BRIDGE)) {
    const who = m.from === 'mama' ? '我' : (m.from === 'xiao' ? '女儿' : '父亲');
    rows.push({ t: Number(m.t) || 0, who, text: String(m.text || '') });
  }
  if (existsSync(DIARY)) {
    const lines = readFileSync(DIARY, 'utf8').split('\n');
    let section = '';
    for (const line of lines) {
      const h = line.match(/^##\s+(.+)$/);
      if (h) { section = h[1].trim(); continue; }
      const t = line.trim();
      if (!t || t.startsWith('#') || t.startsWith('>') || t === '---') continue;
      rows.push({ t: 0, who: '日记', text: t, section });
    }
  }

  const scored = rows
    .map((r) => ({ ...r, score: hitCount(qg, r.text) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || (b.t || 0) - (a.t || 0))
    .slice(0, k);

  if (!scored.length) return '';
  const lines = scored.map((r) => {
    const when = r.t ? new Date(r.t).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : (r.section || '日记');
    const who = r.who === '日记' ? '我写的' : r.who;
    return '- [' + when + '] ' + who + '：' + String(r.text).replace(/\s+/g, ' ').slice(0, 120);
  });
  return lines.join('\n');
}

export default mingRecallBlock;
