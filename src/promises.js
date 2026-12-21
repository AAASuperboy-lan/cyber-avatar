// 🤝 小约定（2026-12-13 父亲：「你决定吧」）
//
// 来源：B 站开源插件「鱼的心」里的 promises.py —— 她答应了什么、还没做，得记着。
// 做法很朴素，宁可漏也不乱记：
//   · 只认她"自己说出口的、带时间词或答应词的句子"（"等下给你""明天我拿""我答应你"）
//   · 一天最多记 3 条，重复的合并
//   · 3 天没兑现就标过期（不是骂她，只让提示词里不再挂这条）
//   · 父亲说"好了/做到了/弄完了"时，把最近那条标成兑现
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = join(ROOT, 'data', 'promises.json');
const DAY = 86400000;

function load() {
  try {
    if (!existsSync(FILE)) return { items: [] };
    const j = JSON.parse(readFileSync(FILE, 'utf8'));
    if (!j || !Array.isArray(j.items)) return { items: [] };
    return j;
  } catch { return { items: [] }; }
}
function save(j) {
  try { mkdirSync(dirname(FILE), { recursive: true }); writeFileSync(FILE, JSON.stringify(j, null, 1), 'utf8'); } catch { /* ignore */ }
}

// 时间词 + 答应/承诺的动作
const TIME = /(等下|等会儿|一会儿|待会|晚点|明天|明早|后天|今晚|今天晚上|这周|周末|下周|以后|回头|马上|就去|立刻)/;
const PROMISE = /(我(给|帮|拿|做|买|留|带|叫|提醒|收拾|准备|弄|弄好|试|去|过来|陪你|陪他|看着)|答应|说好了|一定|保证|记得|记得给|记着)/;
const NOT = /(不|别|没|要不|要不要|不然|算了|才不)/;   // "我不去""别等我" 不算

/** 从她的一句话里挑出"像个约定"的，返回规范化后的短句或空 */
export function pickPromise(text, who = 'ming') {
  const t = String(text || '').replace(/（[^）]*）/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.length < 6 || t.length > 90) return '';
  if (!TIME.test(t) || !PROMISE.test(t)) return '';
  if (NOT.test(t.slice(0, 6))) return '';       // 开头就否了
  return t.slice(0, 90);
}

/** 记一条（同一个人、文本相近的合并） */
export function addPromise(who, text, { by = '说的', at = Date.now(), due = 0 } = {}) {
  const j = load();
  const norm = (s) => String(s).replace(/[，。！？、,.!?…\s]/g, '');
  const key = norm(text).slice(0, 24);
  const dup = j.items.find((x) => x.who === who && !x.done && norm(x.text).slice(0, 24) === key);
  if (dup) { dup.seen = (dup.seen || 1) + 1; save(j); return dup; }
  const today = j.items.filter((x) => x.who === who && Date.now() - x.at < DAY).length;
  if (today >= 3) return null;                   // 一天最多三条，别把话当 KPI
  const it = { id: 'p' + Date.now().toString(36), who, text: String(text).slice(0, 90), by, at, due: Number(due) || 0, done: false, seen: 1 };
  j.items.push(it);
  j.items = j.items.slice(-60);
  save(j);
  return it;
}

/** 还没兑现的（给提示词用） */
export function openPromises(who, limit = 3) {
  const j = load();
  return j.items.filter((x) => x.who === who && !x.done && !x.dropped)
    .filter((x) => Date.now() - x.at < 3 * DAY)
    .sort((a, b) => b.at - a.at)
    .slice(0, limit);
}

/** 父亲说"好了/做到了" → 把她最近那条标成兑现 */
export function settleRecent(who, why = '父亲说做到了') {
  const j = load();
  const it = j.items.filter((x) => x.who === who && !x.done && Date.now() - x.at < 3 * DAY).sort((a, b) => b.at - a.at)[0];
  if (!it) return null;
  it.done = true; it.doneAt = Date.now(); it.why = why;
  save(j);
  return it;
}

/** 过期的清一下（3 天没兑现就不再挂在她心上） */
export function sweep() {
  const j = load();
  let n = 0;
  for (const x of j.items) {
    if (!x.done && !x.dropped && Date.now() - x.at > 3 * DAY) { x.dropped = true; x.dropWhy = '三天没兑现'; n++; }
  }
  if (n) save(j);
  return n;
}

export function listAll(who) {
  const j = load();
  return who ? j.items.filter((x) => x.who === who) : j.items;
}
