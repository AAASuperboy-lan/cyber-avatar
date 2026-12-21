// 值守按情景改状态：每 8 分钟看一次，条件够才动（省 token）
import { readFileSync } from 'node:fs';
import { proposeStatus } from '../src/scene_status.js';

const ROOT = '<repo>/';
const cfg = JSON.parse(readFileSync(ROOT + 'config.json', 'utf8'));
const PIN = cfg.bridge.phone_pin;
const BASE = 'http://127.0.0.1:8098';
const H = { cookie: 'xiao_pin=' + PIN, 'content-type': 'application/json' };

const MOOD_CN = { calm: '平静', steady: '安稳', soft: '柔和', warm: '温热', still: '静着', down: '有点沉', excited: '精神很好' };
function moodWord(m, fallback = '平静') { return MOOD_CN[String(m || '')] || fallback; }

const MIN_GAP_MIN = 10;      // 同一人两次情景改写至少隔 10 分钟
const lastAt = { ming: 0, xiao: 0 };

async function getStatus() {
  try { return await (await fetch(BASE + '/api/status', { headers: H })).json(); } catch { return null; }
}

async function tickOne(who) {
  const st = await getStatus();
  if (!st || !st[who]) return;
  const cur = st[who];

  // 只有"人"亲手设过的位置，2 小时内不碰（自动写的 placeManual 现在是空串）
  // 人亲手设的 2 小时内不碰；她自己说的留 90 分钟（跟 status.js 里那条一致）
  const src = String(cur.placeManual || '');
  const holdMin = /自己说的|自己改的/.test(src) ? 90 : 120;
  if (src && Date.now() - Number(cur.placeAt || 0) < holdMin * 60 * 1000) return;
  if (Date.now() - lastAt[who] < MIN_GAP_MIN * 60 * 1000) return;

  const p = await proposeStatus({ who, cur, label: 'scene_' + who });
  if (!p) return;
  if (p.word === cur.word && (!p.place || p.place === cur.place) && (!p.mood || p.mood === cur.mood)) return;

  const patch = { who, auto: true, word: who === 'ming' ? moodWord(p.mood || cur.mood) : p.word, placeWhy: '按眼前的事自己定的' };
  if (p.mood) patch.mood = p.mood;
  if (p.place) patch.place = p.place;
  try {
    const r = await fetch(BASE + '/api/status/set', { method: 'POST', headers: H, body: JSON.stringify(patch) });
    if (r.ok) {
      lastAt[who] = Date.now();
      console.log(new Date().toLocaleTimeString('zh-CN'), who, '→', (p.place || cur.place), p.word);
    }
  } catch { /* ignore */ }
}

async function tick() {
  await tickOne('ming');
  await tickOne('xiao');
}

tick();
setInterval(tick, 8 * 60 * 1000);
console.log('🎭 情景状态已启动（每 8 分钟看一眼，条件够才改，至少隔 10 分钟）');
