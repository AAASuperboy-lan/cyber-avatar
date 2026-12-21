// 📖 闲书（2026-12-13 父亲：「闲书也没有更多内容」）
//
// 她书架上的那几篇（data/persona/闲书_*.md），3D 书房/卧室书架会自动读进去。
// 现在只有三篇，12-23 之后就没再加过。这个工具负责偶尔写一篇新的。
//
// 用法：node tools/story.mjs [--force] [--dry]
// 节奏：最近一篇不到 5 天就不写（一天写一篇就不叫"闲"了）
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callChat, sys, user } from '../src/ai.js';
import { readStatus } from '../src/status.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'persona');
const FORCE = process.argv.includes('--force');
const DRY = process.argv.includes('--dry');
const GAP_DAYS = 5;

function latest() {
  let best = 0, name = '';
  try {
    for (const f of readdirSync(DIR)) {
      if (!f.startsWith('闲书_') || !f.endsWith('.md')) continue;
      const m = statSync(join(DIR, f)).mtimeMs;
      if (m > best) { best = m; name = f; }
    }
  } catch { /* ignore */ }
  return { at: best, name };
}

const SEEDS = [
  '等水开的那几分钟', '沙发上一个坐出来的坑', '关不严的窗', '冰箱里那盒剩菜', '被移到墙角的椅子',
  '半夜醒来看见的门缝', '晾在外面的衣服', '下雨前的风', '同一个杯子用了很多年', '楼下的路灯在闪',
];

async function main() {
  const L = latest();
  const days = L.at ? (Date.now() - L.at) / 86400000 : 999;
  if (!FORCE && days < GAP_DAYS) { console.log('最近那篇才 ' + Math.round(days) + ' 天，先不写'); return; }
  const seed = SEEDS[Math.floor(Math.random() * SEEDS.length)];
  const st = (readStatus() || {}).ming || {};

  let text = '';
  try {
    const out = await callChat([
      sys('你在写母亲的一篇"闲书"：她自己随手写的短东西，放在书架上给别人看的那种。'
        + '必须是第一人称：「我」就是母亲她自己；不许用「她」指代自己，也不许写成别人站在旁边看她（那种视角一律算错）。'
        + '写到父亲就叫他「亲爱的」或「他」。女儿是你 20 岁的女儿（猫娘），和你们一直住在一起，不是来做客的客人——别把她说成"来我家那天"。'
        + '家里没有别的宠物。语气要安静、具体、不煽情。'
        + '从一件很小的日常起头（一件家具、一段走廊、一次等水开），写具体的看见和想到的，'
        + '不要鸡汤，不要总结"人生就是这样"，不要在结尾升华，不要用感叹号。'
        + '600~900 字。第一行只写标题（八个字以内），第二行开始正文。'),
      user('今天想写的由头：' + seed + '\n她现在：' + (st.place || '家') + '，' + (st.word || '待着')),
    ], { temperature: 1.0, maxTokens: 900, label: '闲书·ming' });
    text = String(out || '').trim();
  } catch (e) { console.log('生成失败：' + ((e && e.message) || e)); return; }
  if (!text) { console.log('空白，跳过'); return; }

  const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
  const title = (lines.shift() || seed).replace(/^#+\s*/, '').replace(/[《》「」]/g, '').slice(0, 12);
  const body = lines.join('\n\n');
  if (DRY) { console.log('[dry] ' + title + '\n\n' + body.slice(0, 260)); return; }
  const file = join(DIR, '闲书_' + title + '.md');
  writeFileSync(file, title + '\n\n' + body + '\n\n—— 母亲\n', 'utf8');
  console.log('写好了一篇：闲书_' + title + '.md（' + body.length + ' 字）');
}

main();
