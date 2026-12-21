#!/usr/bin/env node
// 🌐 生成/刷新「同一个人跨群」的合并视图：data/persona/people/<QQ>.md
//
// 爸爸 2026-10-14："对相同的人只需要在同一个人的记忆里做不同群的区分即可" —— 这个文件就是那份
// "同一个人的记忆"：按群分段（群名 + 该群昵称 + 该群的印象 + 该群的要点），一眼看得出哪句话是哪个群说的。
// 它是**派生视图**（只读、可从各群档案重新生成），原始数据仍在 groups/<群号>/<QQ>.md。
//
// 用法：
//   node tools/person_views.mjs            # 给所有"出现在 2 个及以上群"的人各写一份
//   node tools/person_views.mjs --qq 123,456
//   node tools/person_views.mjs --all      # 连只有一个群的人也写（默认只写真跨群的）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const S = await import('../src/memory_store.js');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
const names = {};
for (const [gid, g] of Object.entries(cfg.groups || {})) names[gid] = (g && g.name) || '';

const argv = process.argv.slice(2);
const val = (f, d = '') => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const ONLY = val('--qq', '').split(',').map((s) => s.trim()).filter(Boolean);
const INCLUDE_SOLO = argv.includes('--all');

const outDir = path.join(ROOT, 'data', 'persona', 'people');
fs.mkdirSync(outDir, { recursive: true });

// 谁在几个群有档：直接扫目录（跟 memory_store 的索引同一个口径）
const map = new Map();
const base = path.join(ROOT, 'data', 'persona', 'groups');
for (const e of fs.readdirSync(base, { withFileTypes: true })) {
  if (!e.isDirectory() || !/^\d+$/.test(e.name)) continue;
  for (const f of fs.readdirSync(path.join(base, e.name))) {
    const m = f.match(/^(\d{4,})\.md$/);
    if (!m) continue;
    const arr = map.get(m[1]) || [];
    arr.push(e.name);
    map.set(m[1], arr);
  }
}

const targets = ONLY.length
  ? ONLY
  : [...map.entries()].filter(([, gs]) => INCLUDE_SOLO || gs.length > 1).map(([qq]) => qq);

let wrote = 0;
const skipped = [];
for (const qq of targets) {
  const gs = (map.get(qq) || []).slice().sort();
  if (!gs.length) { skipped.push(qq + '(没档案)'); continue; }
  const text = S.personViewText(qq, { names, pointsPerGroup: 8, maxGroups: 30 });
  const file = path.join(outDir, qq + '.md');
  fs.writeFileSync(file, text + '\n', 'utf8');
  wrote++;
  const head = text.split('\n').find((l) => l.startsWith('> ')) || '';
  console.log(`  ✔ ${qq} → ${path.relative(ROOT, file)}　${gs.length} 个群　${head.replace(/^> /, '').slice(0, 60)}`);
}
if (skipped.length) console.log('  跳过：' + skipped.join('、'));
console.log(`\n共写 ${wrote} 份（${outDir}）`);
