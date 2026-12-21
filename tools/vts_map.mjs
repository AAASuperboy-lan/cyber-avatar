#!/usr/bin/env node
// 😼 皮套表情表（2026-11-08）：把 35 个表情按"情绪/状态"归类，给状态栏驱动用
//
// 输出 data/vts/expressions.json：
//   { model, expressions:[{name,file}], mood:{soft:[...],warm:[...],...}, gear:{...} }
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = join(ROOT, 'data', 'vts_raw', 'jk黑猫');
const OUT = join(ROOT, 'data', 'vts', 'expressions.json');

if (!existsSync(BASE)) { console.log('⚠ 没找到模型目录 ' + BASE); process.exit(1); }
mkdirSync(dirname(OUT), { recursive: true });

const files = readdirSync(BASE).filter((f) => f.endsWith('.exp3.json'));
const exprs = files.map((f) => ({ name: f.replace('.exp3.json', ''), file: f }));

const has = (kw) => exprs.filter((e) => e.name.includes(kw)).map((e) => e.file);

// 情绪 → 表情（不确定的都留空数组，宁可不动表情，也不要乱切）
// 干净脸红（不带嘴型的那个）单独取，别用「脸红-痴汉嘴」
const blush = exprs.filter((e) => e.name === '脸红').map((e) => e.file);
const mood = {
  soft: has('星星眼').concat(blush).slice(0, 2),
  warm: has('爱心眼').concat(blush).slice(0, 2),
  laugh: has('吐舌').concat(has('星星眼')).slice(0, 2),
  irritated: has('生气').concat(has('脸黑')).slice(0, 2),
  firm: has('生气').concat(has('死鱼眼')).slice(0, 2),
  tired: has('泪眼汪汪').concat(has('死鱼眼')).slice(0, 2),
  low: has('哭哭').concat(has('泪眼汪汪')).slice(0, 2),
  steady: has('平静v形').concat(has('平静死鱼眼')).slice(0, 2),
  calm: [],
};

// 装备/外观（她能"换装"的部分）
const gear = {
  兽耳: has('兽耳'),
  兽尾: has('兽尾'),
  帽子: has('帽子'),
  眼镜: has('眼镜'),
  围巾: has('围巾'),
  毛衣: has('毛衣'),
  手提包: has('手提包'),
  抱猫: has('抱猫'),
};

const out = {
  built: Date.now(),
  model: 'jk黑猫/jk盐.model3.json',
  expressions: exprs,
  mood,
  gear,
};
writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n', 'utf8');

console.log('表情 ' + exprs.length + ' 个，归类写进 data/vts/expressions.json');
for (const [k, v] of Object.entries(mood)) console.log('  ' + k.padEnd(10) + ' → ' + (v.length ? v.join(' , ') : '（无对应，保持原样）'));
