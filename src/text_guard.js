// 🧹 文本守卫（2026-11-08）：拦住"整段粘贴"和超长消息
//
// 现场：爸爸把一整段聊天记录（几十行「00:46 ming …」「00:52 爸 …」）粘进输入框发了出来，
// 于是那条消息被当成"他说的话"写进记录，值守读进去分不清谁说的，编出没发生过的约定。
//
// 规则：
//   ① 一条消息里出现 2 个以上「时间 + 人名」→ 判定为粘贴，只留粘贴前那句，其余归档
//   ② 单条超过 1200 字 → 截断并注明
import { appendFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARCHIVE = join(ROOT, 'data', 'bridge', '_paste_archive.jsonl');
const SEG = /\d{1,2}:\d{2}\s*(爸|ming|母亲|女儿)/g;
const MAX_LEN = 1200;

export function guardPaste(text) {
  let t = String(text || '');
  if (!t) return t;

  const marks = [...t.matchAll(SEG)];
  if (marks.length >= 2) {
    const at = marks[0].index;
    const head = t.slice(0, at).trim();
    try {
      mkdirSync(dirname(ARCHIVE), { recursive: true });
      appendFileSync(ARCHIVE, JSON.stringify({ t: Date.now(), text: t, note: '写入前拦截：整段粘贴' }) + '\n', 'utf8');
    } catch { /* ignore */ }
    const keep = head.length >= 2 ? head : t.slice(0, 200);
    return keep + '\n（后面那截是粘进来的旧聊天，我截掉了）';
  }

  if (t.length > MAX_LEN) {
    try {
      mkdirSync(dirname(ARCHIVE), { recursive: true });
      appendFileSync(ARCHIVE, JSON.stringify({ t: Date.now(), text: t, note: '超长截断' }) + '\n', 'utf8');
    } catch { /* ignore */ }
    t = t.slice(0, MAX_LEN) + '\n（太长，后面略）';
  }
  return t;
}
