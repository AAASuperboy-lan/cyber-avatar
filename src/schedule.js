// 📅 她们自己的日程表（2026-11-28 父亲）
//   · data/schedule/<who>.json 一人一份
//   · 从对话里提到的时刻自动记（"23:00 在浴室等我"）
//   · 提示词里给【今天的安排】，她们自己能看见
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'schedule');

const day = () => new Date().toISOString().slice(0, 10);
const file = (who) => join(DIR, String(who) + '.json');

function load(who) {
  try {
    if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true });
    if (!existsSync(file(who))) return { who, items: [] };
    const j = JSON.parse(readFileSync(file(who), 'utf8'));
    j.items = (j.items || []).filter((x) => x.day >= day() || !x.done);
    return j;
  } catch { return { who, items: [] }; }
}
function save(j) {
  try {
    if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true });
    writeFileSync(file(j.who), JSON.stringify(j, null, 2), 'utf8');
  } catch { /* ignore */ }
}

/** 加一条：at 形如 "23:00"，day 默认今天 */
export function addItem(who, { at, text, day: d, by }) {
  const j = load(who);
  const t = String(text || '').trim();
  if (!t) return null;
  const item = {
    id: (j.items.at(-1)?.id || 0) + 1,
    day: d || day(),
    at: String(at || '').trim(),
    text: t.slice(0, 80),
    by: by || '自己',
    done: false,
    created: Date.now(),
  };
  j.items.push(item);
  save(j);
  return item;
}

export function listItems(who) {
  const j = load(who);
  return j.items.slice().sort((a, b) => String(a.day + a.at).localeCompare(String(b.day + b.at)));
}

export function markDone(who, id) {
  const j = load(who);
  const it = j.items.find((x) => Number(x.id) === Number(id));
  if (it) { it.done = true; save(j); }
  return !!it;
}

/** 给提示词用：今天还没做的事 */
export function scheduleBlock(who) {
  const items = listItems(who).filter((x) => !x.done && x.day === day());
  if (!items.length) return '';
  return '【今天的安排（你自己记的）】\n' + items.map((x) => '- ' + (x.at ? x.at + ' ' : '') + x.text).join('\n');
}

/** 从一段话里认时间 + 要做的事（"23:00 在浴室等我"） */
export function extractFromText(text) {
  const s = String(text || '');
  const out = [];
  const re = /(\d{1,2})[:：](\d{2})/g;
  let m;
  while ((m = re.exec(s))) {
    const at = String(m[1]).padStart(2, '0') + ':' + m[2];
    const tail = s.slice(m.index + m[0].length, m.index + m[0].length + 40).replace(/^[，,。\s]+/, '');
    if (tail) out.push({ at, text: tail.slice(0, 40) });
  }
  return out;
}
