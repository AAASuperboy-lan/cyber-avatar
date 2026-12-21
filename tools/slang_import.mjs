// 梗库批量导入（2026-11-22）
//
// 三种用法：
//   1) 看现状：      node tools/slang_import.mjs --list
//   2) 从文件导入：  node tools/slang_import.mjs --group <群号> --file data/tmp/memes.json [--dry]
//   3) 从公共梗库：  node tools/slang_import.mjs --group <群号> --public [--only 冰冰冰,xxx] [--tag 声音梗] [--limit 50] [--dry]
//
// 文件格式（跟 qq_remember_slang 一致）：
//   [{"term":"冰冰冰","meaning":"…","source":"…","tag":"梗"}, {"term":"某个复读梗","tag":"复读"}, …]
//
// 规则：term 必须有；含义 / 来源 / 标成复读梗，三者至少有一个。

import { readFileSync, existsSync } from 'node:fs';
import { addSlang, listSlang, slangOverview } from '../src/slang.js';

const ROOT = '<repo>/';
const PUBLIC = ROOT + 'data/persona/memes_public.json';

const argv = process.argv.slice(2);
const arg = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const has = (name) => argv.includes(name);

if (has('--list') || argv.length === 0) {
  const ov = await slangOverview();
  console.log('各群梗库现状：');
  for (const row of ov) console.log(`  ${row.gid}  ${row.total} 条  ${row.mtime ? new Date(row.mtime).toLocaleString('zh-CN') : '—'}`);
  process.exit(0);
}

const group = arg('--group');
const file = arg('--file');
const dry = has('--dry');
if (!group) {
  console.error('要给 --group <群号>');
  process.exit(1);
}

let list = [];

if (has('--public')) {
  if (!existsSync(PUBLIC)) {
    console.error('还没有公共梗库，先跑 node tools/meme_sync.mjs');
    process.exit(1);
  }
  const all = JSON.parse(readFileSync(PUBLIC, 'utf8'));
  const only = arg('--only', '');
  const tag = arg('--tag', '');
  const limit = Number(arg('--limit', '20')) || 20;
  if (only) {
    const want = only.split(/[,，\s]+/).filter(Boolean);
    for (const w of want) {
      const hit = all.find((m) => m.term === w) || all.find((m) => (m.aliases || []).includes(w));
      if (hit) list.push(hit); else console.log(`（公共库里没有「${w}」，跳过）`);
    }
  } else if (tag) {
    list = all.filter((m) => (m.tags || []).some((t) => t.includes(tag))).slice(0, limit);
  } else {
    list = all.slice(0, limit);
  }
  // 公共库字段 → 梗库字段：含义用释义，来源用出处+用法
  list = list.map((m) => ({
    term: m.term,
    meaning: m.meaning || m.usage || '',
    source: [m.origin, m.usage].filter(Boolean).join('｜').slice(0, 60),
    tag: (m.tags || [])[0] || '梗',
  }));
} else if (file) {
  let raw;
  try {
    raw = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    raw = JSON.parse(raw);
  } catch (e) {
    console.error('读不了这份 json：', e.message);
    process.exit(1);
  }
  list = Array.isArray(raw) ? raw : (raw.items || raw.entries || []);
} else {
  console.error('要么 --file <json>，要么 --public');
  process.exit(1);
}

if (!list.length) {
  console.error('清单是空的');
  process.exit(1);
}

let ok = 0, skip = 0;
const skipped = [];
for (const it of list) {
  const term = String(it.term || it.word || '').trim();
  const meaning = String(it.meaning || '').trim();
  const source = String(it.source || '').trim();
  const tag = String(it.tag || '').trim();
  const isEcho = /复读|跟读|刷屏/.test(tag);
  if (!term || (!meaning && !source && !isEcho)) {
    skip++;
    skipped.push(term || '(没写词)');
    continue;
  }
  if (dry) { console.log(`[dry] ${term} = ${meaning.slice(0, 40) || source || '（复读梗）'}`); ok++; continue; }
  const r = await addSlang(group, { term, meaning, source, tag: tag || '梗' });
  if (r && r.ok) ok++; else { skip++; skipped.push(term); }
}

const now = await listSlang(group);
console.log(`${dry ? '[试运行] ' : ''}写入 ${ok} 条，跳过 ${skip} 条｜群 ${group} 现在共 ${now.length} 条`);
if (skipped.length) console.log('跳过的：' + skipped.slice(0, 20).join('、'));
