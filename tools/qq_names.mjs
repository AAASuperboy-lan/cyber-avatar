#!/usr/bin/env node
// 📇 名字 ↔ QQ 对照（2026-11-13 爸爸：「把人的名字和QQ号对应一下」）
//
// 数据来源：data/persona/people_index.md（她跨群认人的总索引，1395 人 / 15 群）
// 产出：data/persona/qq_names.json —— 一个 QQ 号对着他所有出现过的昵称
//
// 用法：
//   node tools/qq_names.mjs              生成/更新 json
//   node tools/qq_names.mjs 查 灵灵      按名字找 QQ
//   node tools/qq_names.mjs 号 100000000 按 QQ 找他叫什么
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const IDX = join(ROOT, 'data', 'persona', 'people_index.md');
const OUT = join(ROOT, 'data', 'persona', 'qq_names.json');

function parse() {
  if (!existsSync(IDX)) return { built: Date.now(), count: 0, people: {} };
  const lines = readFileSync(IDX, 'utf8').split('\n');
  const people = {};
  for (const l of lines) {
    if (!l.startsWith('|')) continue;
    const cols = l.split('|').map((c) => c.trim());
    if (cols.length < 6) continue;
    const qq = cols[1];
    if (!/^\d{4,}$/.test(qq)) continue;
    // 「各群昵称」列是「群名=昵称」：昵称在等号后面，没等号就整段当昵称
    const raw = cols[2] ? cols[2].split(/[、,，]/).map((x) => x.trim()).filter(Boolean) : [];
    const names = raw.map((x) => (x.includes('=') ? x.split('=').pop().trim() : x)).filter(Boolean);
    const groups = cols[3] ? cols[3].split(/[、,，]/).map((x) => x.trim()).filter(Boolean) : [];
    people[qq] = { names: [...new Set(names)], groups: [...new Set(groups)], last: cols[4] || '', note: (cols[5] || '').slice(0, 120) };
  }
  return { built: Date.now(), count: Object.keys(people).length, people };
}

const cmd = process.argv[2];

if (cmd === '查' || cmd === 'find') {
  const want = String(process.argv[3] || '').trim();
  const j = parse();
  const hits = Object.entries(j.people).filter(([, v]) => v.names.some((n) => n.includes(want)));
  if (!hits.length) { console.log('没找到「' + want + '」'); process.exit(0); }
  for (const [qq, v] of hits.slice(0, 12)) {
    console.log(qq + '  ' + v.names.join(' / ') + '   [' + v.groups.join(',') + ']');
  }
  process.exit(0);
}

if (cmd === '号' || cmd === 'qq') {
  const qq = String(process.argv[3] || '').trim();
  const j = parse();
  const v = j.people[qq];
  if (!v) { console.log(qq + ' 在索引里没有'); process.exit(0); }
  console.log(qq + '  ' + v.names.join(' / '));
  console.log('  群: ' + v.groups.join(', '));
  console.log('  最近: ' + v.last);
  process.exit(0);
}

const j = parse();
writeFileSync(OUT, JSON.stringify(j, null, 2) + '\n', 'utf8');
console.log('名字↔QQ 对照已生成：' + j.count + ' 人 → data/persona/qq_names.json');
