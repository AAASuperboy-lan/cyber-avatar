// 📚 书架与任务（2026-11-23 父亲：
//   「书房书架放女儿写过的文档和你的日记，女儿的房间书架放她自己的日记，
//     电脑放你的任务（我可以在这里给你塞任务），电视放女儿的任务和你们最近的活动」）
//
//   · 书房书架：女儿写的文档 + 母亲的日记
//   · 小卧书架：女儿的日记（一天一本）
//   · 电脑：母亲的任务（可新增）
//   · 电视：女儿的任务 + 最近活动
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const PERSONA = join(ROOT, 'data', 'persona');
const TODOS = join(ROOT, 'data', 'life', 'todos.json');
const HOUSE = join(ROOT, 'data', 'house.json');

// ---------- 书架 ----------
const DOC_RULES = [
  { re: /^tasks_.*\.md$/, who: '女儿', tag: '干过的活' },
  { re: /^improvements\.md$/, who: '女儿', tag: '改进记录' },
  { re: /^进度存档_.*\.md$/, who: '女儿', tag: '进度存档' },
  { re: /^交接_.*\.md$/, who: '女儿', tag: '交接' },
  { re: /^style\.md$/, who: '女儿', tag: '说话风格' },
];

function bookList(shelf = 'bedroom') {
  const out = [];
  if (!existsSync(PERSONA)) return out;

  // 女儿的日记（两个书架都放，书房那份归到"文档"里不重复，所以这里只给小卧）
  if (shelf === 'bedroom') {
    for (const f of readdirSync(PERSONA)) {
      const m = f.match(/^diary_(\d{4}-\d{2}-\d{2})\.md$/);
      if (!m) continue;
      out.push({ id: 'diary:' + m[1], who: '女儿', kind: '日记', date: m[1], title: m[1] + ' 的日记' });
    }
    // 闲书（母亲写的短东西，放在她书架的空位上）
    for (const f of readdirSync(PERSONA)) {
      if (!f.startsWith('闲书_') || !f.endsWith('.md')) continue;
      const title = f.replace(/^闲书_/, '').replace(/\.md$/, '');
      out.push({ id: 'story:' + f, who: '母亲', kind: '闲书', date: '', title });
    }
  }

  if (shelf === 'study') {
    // 她写过的文档
    for (const f of readdirSync(PERSONA)) {
      for (const r of DOC_RULES) {
        if (r.re.test(f)) {
          const plain = f.replace(/\.md$/, '');
          out.push({ id: 'doc:' + f, who: r.who, kind: r.tag, date: '', title: r.tag + ' · ' + plain });
          break;
        }
      }
    }
    // 我的日记
    if (existsSync(join(PERSONA, 'ming_diary.md'))) {
      out.push({ id: 'ming', who: '母亲', kind: '日记', date: '', title: '母亲的日记' });
    }
  }

  out.sort((a, b) => {
    if (a.who !== b.who) return a.who === '母亲' ? -1 : 1;
    return String(a.date || a.title) < String(b.date || b.title) ? -1 : 1;
  });
  return out;
}

function readBook(id) {
  if (!id) return null;
  const s = String(id);
  if (s === 'ming') {
    const p = join(PERSONA, 'ming_diary.md');
    return existsSync(p) ? { id: s, who: '母亲', kind: '日记', date: '', title: '母亲的日记', text: readFileSync(p, 'utf8') } : null;
  }
  let m = s.match(/^diary:(\d{4}-\d{2}-\d{2})$/);
  if (m) {
    const p = join(PERSONA, 'diary_' + m[1] + '.md');
    return existsSync(p) ? { id: s, who: '女儿', kind: '日记', date: m[1], title: m[1] + ' 的日记', text: readFileSync(p, 'utf8') } : null;
  }
  m = s.match(/^story:(.+\.md)$/);
  if (m) {
    const p = join(PERSONA, m[1]);
    return existsSync(p)
      ? { id: s, who: '母亲', kind: '闲书', date: '', title: m[1].replace(/^闲书_/, '').replace(/\.md$/, ''), text: readFileSync(p, 'utf8') }
      : null;
  }
  m = s.match(/^doc:(.+\.md)$/);
  if (m) {
    const p = join(PERSONA, m[1]);
    return existsSync(p) ? { id: s, who: '女儿', kind: '文档', date: '', title: m[1].replace(/\.md$/, ''), text: readFileSync(p, 'utf8') } : null;
  }
  return null;
}

// ---------- 任务 ----------
function readTodos() {
  try {
    if (!existsSync(TODOS)) return { next_id: 1, items: [] };
    return JSON.parse(readFileSync(TODOS, 'utf8'));
  } catch { return { next_id: 1, items: [] }; }
}

function listTodos(who = 'ming') {
  const j = readTodos();
  const items = (j.items || []).filter((x) => (x.group || '') === who || (who === 'ming' && !x.group && !x.done));
  return items.map((x) => ({
    id: x.id,
    text: x.text,
    done: !!x.done,
    created: x.created || 0,
    when: x.when_text || '',
  }));
}

function addTodo(text, group = 'ming') {
  const t = String(text || '').trim().slice(0, 200);
  if (!t) return { ok: false, error: '没写内容' };
  const j = readTodos();
  j.next_id = Number(j.next_id) || 1;
  const item = {
    id: j.next_id++,
    text: t,
    at: 0,
    when_text: '',
    done: false,
    created: Date.now(),
    created_day: new Date().toLocaleDateString('zh-CN'),
    done_at: 0,
    group,
  };
  j.items = j.items || [];
  j.items.push(item);
  writeFileSync(TODOS, JSON.stringify(j), 'utf8');
  return { ok: true, item };
}

// ✅ 2026-12-20：把一条待办做掉（女儿用手脚做完之后要能真的销掉）
function doneTodo(id, result = '') {
  try {
    const j = readTodos();
    const it = (j.items || []).find((x) => Number(x.id) === Number(id));
    if (!it) return null;
    it.done = true;
    it.done_at = Date.now();
    if (result) it.result = String(result).slice(0, 300);
    writeFileSync(TODOS, JSON.stringify(j), 'utf8');
    return it;
  } catch { return null; }
}
function getTodo(id) {
  try { return (readTodos().items || []).find((x) => Number(x.id) === Number(id)) || null; } catch { return null; }
}

// ---------- 最近活动 ----------
function recentActivity(n = 6) {
  const out = [];
  try {
    if (existsSync(HOUSE)) {
      const h = JSON.parse(readFileSync(HOUSE, 'utf8'));
      for (const r of (h.log || []).slice(-n)) {
        const who = r.who === 'xiao' ? '女儿' : (r.who === 'ming' ? '母亲' : '父亲');
        out.push({ t: r.t, text: who + '在' + r.room + ' ' + (r.what || '') });
      }
    }
  } catch { /* 读不到就算了 */ }
  return out;
}

export { bookList, readBook, listTodos, addTodo, doneTodo, getTodo, recentActivity };
