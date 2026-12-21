// 💤 做梦（2026-12-13）
// 来源：B 站开源插件「鱼的心」的 dreams.py —— 她睡醒后，偶尔记得昨晚做过什么梦。
// 我们的做法：凌晨家务链里，用当天的记忆碎片 + 心情 + 身体状态，生成一个短梦；
// 第二天早上她的提示词里会带一句（最多带两次，之后就不提了）。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'dreams');

const dayKey = (t = Date.now()) => {
  const d = new Date(t);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};

export function saveDream(who, text, from = [], dateKey = dayKey()) {
  try {
    mkdirSync(DIR, { recursive: true });
    const p = join(DIR, dateKey + '.json');
    let j = {};
    try { j = JSON.parse(readFileSync(p, 'utf8')); } catch { j = {}; }
    j[who] = { text: String(text).slice(0, 400), at: Date.now(), told: 0, from: from.slice(0, 8) };
    writeFileSync(p, JSON.stringify(j, null, 1), 'utf8');
    return j[who];
  } catch { return null; }
}

export function getDream(who, dateKey = dayKey()) {
  try {
    const p = join(DIR, dateKey + '.json');
    if (!existsSync(p)) return null;
    const j = JSON.parse(readFileSync(p, 'utf8'));
    return j[who] || null;
  } catch { return null; }
}

/** 早上带一次就 +1；带过两次就不再提，免得她一天到晚说梦话 */
export function markTold(who, dateKey = dayKey()) {
  try {
    const p = join(DIR, dateKey + '.json');
    const j = JSON.parse(readFileSync(p, 'utf8'));
    if (!j[who]) return null;
    j[who].told = (j[who].told || 0) + 1;
    writeFileSync(p, JSON.stringify(j, null, 1), 'utf8');
    return j[who];
  } catch { return null; }
}

/** 给提示词：早上（11 点前）且还没讲过两次 */
export function dreamLine(who) {
  const d = getDream(who);
  if (!d || !d.text) return '';
  const hr = new Date().getHours();
  if (hr < 6 || hr >= 11) return '';
  if ((d.told || 0) >= 2) return '';
  markTold(who);
  return '【昨晚的梦】' + d.text + '（想跟他说就说，不想说也可以不提）';
}
