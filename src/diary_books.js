// 📖 日记上架（2026-11-23 父亲：「书架上放你们的日记吧，这样可以取下来看」）
//   · GET /api/diary            → 书架上的书（按时间排）
//   · GET /api/diary?id=<书>    → 一本书的全文
// 数据源：data/persona/diary_YYYY-MM-DD.md（女儿的每日日记，整篇不动）
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const PERSONA = join(ROOT, 'data', 'persona');

function bookList() {
  const out = [];
  if (!existsSync(PERSONA)) return out;
  for (const f of readdirSync(PERSONA)) {
    const m = f.match(/^diary_(\d{4}-\d{2}-\d{2})\.md$/);
    if (!m) continue;
    const date = m[1];
    out.push({ id: 'xiao-' + date, who: '女儿', date, title: date + ' 的日记 · 女儿' });
  }
  // 我的日记（如果哪天开始写）
  if (existsSync(join(PERSONA, 'ming_diary.md'))) {
    out.push({ id: 'ming-all', who: '母亲', date: '', title: '母亲的日记' });
  }
  out.sort((a, b) => (a.date < b.date ? -1 : 1));
  return out;
}

function readBook(id) {
  if (!id) return null;
  if (id === 'ming-all') {
    const p = join(PERSONA, 'ming_diary.md');
    if (!existsSync(p)) return null;
    return { id, who: '母亲', date: '', title: '母亲的日记', text: readFileSync(p, 'utf8') };
  }
  const m = String(id).match(/^xiao-(\d{4}-\d{2}-\d{2})$/);
  if (!m) return null;
  const p = join(PERSONA, 'diary_' + m[1] + '.md');
  if (!existsSync(p)) return null;
  return { id, who: '女儿', date: m[1], title: m[1] + ' 的日记 · 女儿', text: readFileSync(p, 'utf8') };
}

export { bookList, readBook };
