// 查公共梗库（6792 条）：给女儿和自己用的口子
//   node tools/meme_lookup.mjs 冰冰冰
//   node tools/meme_lookup.mjs 冰 --limit 8
import { readFileSync, existsSync } from 'node:fs';

const FILE = '<repo>/data/persona/memes_public.json';
const q = (process.argv[2] || '').trim();
const limitArg = process.argv.indexOf('--limit');
const limit = limitArg > 0 ? Number(process.argv[limitArg + 1]) || 5 : 5;

if (!q) {
  console.error('用法：node tools/meme_lookup.mjs <词> [--limit N]');
  process.exit(1);
}
if (!existsSync(FILE)) {
  console.error('还没有公共梗库，先跑 node tools/meme_sync.mjs');
  process.exit(1);
}

const all = JSON.parse(readFileSync(FILE, 'utf8'));
const low = q.toLowerCase();
const scored = [];
for (const m of all) {
  const t = m.term.toLowerCase();
  let s = 0;
  if (t === low) s = 100;
  else if ((m.aliases || []).some((a) => String(a).toLowerCase() === low)) s = 95;
  else if (t.includes(low)) s = 60;
  else if (m.meaning && m.meaning.toLowerCase().includes(low)) s = 20;
  if (s) scored.push([s, m]);
}
scored.sort((a, b) => b[0] - a[0]);
if (!scored.length) {
  console.log(`公共梗库里没有「${q}」。这也是一种答案：不知道就说不知道，别编。`);
  process.exit(0);
}

for (const [, m] of scored.slice(0, limit)) {
  console.log(`\n【${m.term}】${(m.tags || []).length ? '  #' + m.tags.slice(0, 4).join(' #') : ''}`);
  if (m.meaning) console.log('  释义：' + m.meaning.replace(/\s+/g, ' ').slice(0, 200));
  if (m.usage) console.log('  怎么用：' + m.usage.replace(/\s+/g, ' ').slice(0, 160));
  if (m.origin) console.log('  出处：' + m.origin.replace(/\s+/g, ' ').slice(0, 120));
}
console.log(`\n（共 ${scored.length} 条相关，列了前 ${Math.min(limit, scored.length)} 条）`);
