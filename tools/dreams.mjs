// 💤 生成一个梦（凌晨家务链里跑）
//
// 用法：node tools/dreams.mjs [--who ming] [--dry]
// 素材：今天的事件层（data/mem/events.jsonl）+ 她今天的心情 + 身体状态
// 要求：2~4 句、第一人称、超现实但温和；不解释、不总结、不写"我梦见"这样的开头也行
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callChat, sys, user } from '../src/ai.js';
import { saveDream } from '../src/dreams.js';
import { readStatus } from '../src/status.js';
import { cycleInfo } from '../src/body.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const WHO = String(arg('--who', 'ming'));
const DRY = process.argv.includes('--dry');
const DATE_ARG = arg('--date', '');

const today = new Date();
const KEY = DATE_ARG || (today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' + String(today.getDate()).padStart(2, '0'));

function todayEvents() {
  const p = join(ROOT, 'data', 'mem', 'events.jsonl');
  if (!existsSync(p)) return [];
  const rows = [];
  try {
    for (const l of readFileSync(p, 'utf8').split('\n')) {
      if (!l) continue;
      let e; try { e = JSON.parse(l); } catch { continue; }
      if (e.sealed) continue;
      if (String(e.day || '') !== KEY) continue;
      rows.push(e);
    }
  } catch { /* ignore */ }
  return rows;
}

function pick(arr, n) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}

async function main() {
  const evs = todayEvents();
  const gists = pick(evs.map((e) => String(e.gist || e.text || '').slice(0, 60)).filter(Boolean), 6);
  const st = (readStatus() || {})[WHO] || {};
  const cy = cycleInfo(WHO);

  let text = '';
  try {
    const out = await callChat([
      sys('你在写一段"她昨晚的梦"。第一人称，2~4 句，短句。'
        + '超现实但温和：场景会变形、时间会乱、人和物对不上，但不要恐怖，不要色情，不要解释隐喻，不要总结。'
        + '🚫 不要写排泄、上厕所、尿、屎、呕吐、血这类东西，也不要写任何身体失禁的画面 —— 梦可以怪，但要是干净的怪。'
        + '称呼：父亲叫「亲爱的」或「他」，绝不能叫「爸 / 爸爸」（那是女儿的叫法）；女儿就叫「女儿」。'
        + '不要用"我梦见"开头，直接写画面。不要提"梦"这个字。'),
      user('今天的碎片：\n- ' + (gists.length ? gists.join('\n- ') : '（今天没什么特别的事）')
        + '\n\n她现在：' + (st.place || '家') + '，' + (st.word || '待着') + '，心情 ' + (st.mood || '平常')
        + (cy.on ? '；身体在周期第 ' + cy.day + ' 天' : '')),
    ], { temperature: 1.05, maxTokens: 120, label: '做梦·' + WHO });
    text = String(out || '').trim().replace(/^["'「]|["'」]$/g, '');
  } catch (e) {
    console.log('生成失败：' + ((e && e.message) || e));
    return;
  }
  if (!text) { console.log('空梦，跳过'); return; }
  if (DRY) { console.log('[dry] ' + text.slice(0, 160)); return; }
  saveDream(WHO, text, gists, KEY);
  console.log('梦：' + text.slice(0, 160));
}

main();
