// 🚪 「我出门了」（2026-12-14 父亲）
//
// 他要一个能设的状态：人在外面时，她们别一直惦记着找他，可以自己聊两句。
// 但不能一直聊 —— 烧钱。所以这里只管"在不在家"，聊天预算在 chatter 里算。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = join(ROOT, 'data', 'bridge', 'away.json');

export function readAway() {
  try {
    if (!existsSync(FILE)) return { away: false, since: 0, note: '' };
    const j = JSON.parse(readFileSync(FILE, 'utf8'));
    return { away: !!j.away, since: Number(j.since) || 0, note: String(j.note || '') };
  } catch { return { away: false, since: 0, note: '' }; }
}

export function setAway(on, note = '') {
  const j = { away: !!on, since: on ? Date.now() : 0, note: String(note).slice(0, 60) };
  try { mkdirSync(dirname(FILE), { recursive: true }); writeFileSync(FILE, JSON.stringify(j, null, 1), 'utf8'); } catch { /* ignore */ }
  return j;
}

/** 给她/她们的提示词用：他人不在家 */
export function awayLine(who = 'ming') {
  const a = readAway();
  if (!a.away) return '';
  const mins = a.since ? Math.round((Date.now() - a.since) / 60000) : 0;
  const dur = mins < 60 ? mins + ' 分钟' : Math.round(mins / 60) + ' 小时';
  if (who === 'xiao') {
    return '【爸爸】出门了，已经出去 ' + dur + '（不在家）。'
      + '别一直找爸爸、别等他回来才做事；该干什么干什么。'
      + '家里就你和你妈，想说话就跟她说两句，但别一直聊。';
  }
  return '【父亲】他出门了，已经出去 ' + dur + '（不在家）。'
    + '别一直找他、别等他回来才做事；该干什么干什么。'
    + '家里就你和女儿，想说话就跟她说两句，但别一直聊。';
}

/** 两个人自己聊的预算：一小时最多几次 */
const BUDGET_FILE = join(ROOT, 'data', 'bridge', 'selftalk.json');
export function takeSelfTalk(maxPerHour = 4) {
  let j = { win: 0, n: 0 };
  try { if (existsSync(BUDGET_FILE)) j = JSON.parse(readFileSync(BUDGET_FILE, 'utf8')); } catch { /* ignore */ }
  const now = Date.now();
  if (!j.win || now - j.win > 3600e3) { j = { win: now, n: 0 }; }
  if (j.n >= maxPerHour) return { ok: false, left: 0 };
  j.n += 1;
  try { writeFileSync(BUDGET_FILE, JSON.stringify(j), 'utf8'); } catch { /* ignore */ }
  return { ok: true, left: maxPerHour - j.n };
}
