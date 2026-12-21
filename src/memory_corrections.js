// 🧾 记忆更正层（2026-11-08：星图检索把"她编过的那条"捞出来了）
//
// 现场：问"11-03 群里最热闹是啥"，星图检索命中的是她当初编的那条
//       「晚上那阵抢红包，一堆人刷屏」——而真相是"机器人服务不稳/本地跑模型/复读被禁言"。
//
// 星图只按字面相似度捞，它不知道哪条已经被推翻过。所以加一层更正表：
//   data/persona/memory_corrections.jsonl —— 每行 {match, verdict, note}
//   recall 时命中 match 的节点：不删，但要挂上「⚠这条已更正」，并附上正确说法。
import { appendFileSync, readFileSync, existsSync } from 'node:fs';

const F = '<repo>/data/persona/memory_corrections.jsonl';

export function loadCorrections() {
  try {
    if (!existsSync(F)) return [];
    return readFileSync(F, 'utf8').split('\n').filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
}

export function addCorrection(match, verdict, note) {
  try {
    appendFileSync(F, JSON.stringify({ t: Date.now(), match, verdict: !!verdict, note }) + '\n', 'utf8');
    return true;
  } catch { return false; }
}

/** 命中更正：返回更正说明，没命中返回 null */
export function correctFor(text) {
  const t = String(text || '');
  for (const c of loadCorrections()) {
    if (!c.match) continue;
    if (t.includes(c.match)) return c;
  }
  return null;
}
