// 🧾 我刚做过什么 / 我刚换了地方（父亲 2026-11-28）
//   没说话的时候做的事也要记得；换了位置，开口就要带上这个前提，别接上之前的话。
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOUSE = join(ROOT, 'data', 'house.json');

const WHO_TAG = { ming: ['ming', '母亲'], xiao: ['xiao', '女儿'], dad: ['dad', '父亲'] };

function readHouse() {
  try { return JSON.parse(readFileSync(HOUSE, 'utf8')); } catch { return {}; }
}

/**
 * @param {'ming'|'xiao'|'dad'} who
 * @param {{n?:number, hours?:number}} opts
 * @returns {string} 给提示词用；没东西就空串
 */
export function recentSelfBlock(who = 'ming', { n = 5, hours = 8 } = {}) {
  const h = readHouse();
  const tags = WHO_TAG[who] || [who];
  const since = Date.now() - hours * 3600 * 1000;
  const rawMine = (h.log || [])
    .filter((r) => tags.includes(String(r.who || '')) && Number(r.t || 0) >= since);

  // 去重：同一分钟 + 同房间 + 同事件，只留一条（位置和用家具会记两遍）
  const seen = new Set();
  const dedup = [];
  for (const r of rawMine) {
    const min = Math.floor(Number(r.t || 0) / 60000);
    const key = min + '|' + String(r.room || '') + '|' + String(r.what || '');
    if (seen.has(key)) continue;
    seen.add(key);
    dedup.push(r);
  }
  const mine = dedup.slice(-n);
  if (!mine.length) return '';

  const lines = [];
  lines.push('【我最近做的（没说话的时候也在过日子，这些是真做过的）】');
  for (const r of mine) {
    const t = new Date(r.t).toLocaleTimeString('zh-CN', { hour12: false }).slice(0, 5);
    lines.push('- ' + t + ' 在' + r.room + ' ' + (r.what || ''));
  }
  return lines.join('\n');
}

/**
 * 刚换地方的话，给一句"要带上这个前提"
 * @param {object} me status 里的自己（要 place / placeAt / placeWhy）
 */
export function movedBlock(me = {}) {
  const at = Number(me.placeAt || 0);
  if (!at) return '';
  const mins = Math.round((Date.now() - at) / 60000);
  if (mins > 20) return '';
  return '【我刚换了地方】' + mins + ' 分钟前到了' + (me.place || '（未知）')
    + (me.word ? '，正在' + me.word : '')
    + '。开口时自然带上这件事（比如"我刚过来""这边有点冷"），别接着之前那件事说，好像中间没动过。';
}
