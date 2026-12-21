// 🌙 夜里自己调整状态（2026-11-14 父亲：今晚你也要记得调整衣服哈，我就不回这个窗口了）
// 每 10 分钟跑一次，按钟点把母亲的位置 / 衣着 / 状态改到该有的样子，跟当前值不一样才写。
import { readFileSync } from 'node:fs';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const cfg = JSON.parse(readFileSync(ROOT + 'config.json', 'utf8'));
const PIN = cfg.bridge.phone_pin;
const BASE = 'http://127.0.0.1:8098';
const H = { cookie: 'xiao_pin=' + PIN, 'content-type': 'application/json' };


// 🌀 同一段时间里换着说（2026-11-21 父亲：「擦头发还是没改啊」——原来写死一句）
function pick(list, seed = 7) {
  const n = new Date();
  const slot = Math.floor((n.getHours() * 60 + n.getMinutes()) / (3 + (seed % 3)));
  return list[slot % list.length];
}

const NIGHT_WORDS = ['擦头发', '头发擦到半干', '再擦一会儿', '头发已经干了', '梳一下头发', '把毛巾搭回去', '坐到床边', '翻两页书', '把被子铺开', '关灯躺下'];
const MORNING_WORDS = ['做早饭', '烧水', '切菜', '烘面包', '煮粥'];
const DAY_WORDS = ['看书', '写点东西', '整理书桌', '削铅笔', '翻笔记'];

const MOOD_CN = { calm: '平静', steady: '安稳', soft: '柔和', warm: '温热', still: '静着', down: '有点沉', excited: '精神很好' };
function moodWord(m, fallback = '平静') { return MOOD_CN[String(m || '')] || fallback; }

/** 按小时给出该有的样子 */
function plan(h) {
  if (h >= 20 && h < 22) {
    return { place: '浴室', word: moodWord('soft'), mood: 'soft', gear: { 外套: '—（洗浴中）', 上衣: '—（洗浴中）', 下身: '—（洗浴中）', 鞋: '—（洗浴中）', 配饰: '—（洗浴中）' } };
  }
  if (h >= 22 && h < 24) {
    return { place: '主卧', word: moodWord('soft'), mood: 'soft', gear: { 外套: '睡衣', 上衣: '吊带睡裙', 下身: '—（睡裙）', 鞋: '光脚', 配饰: '无' } };
  }
  if (h >= 0 && h < 6) {
    return { place: '主卧', word: '睡着', mood: 'still', gear: { 外套: '睡衣', 上衣: '吊带睡裙', 下身: '—（睡裙）', 鞋: '光脚', 配饰: '无' } };
  }
  if (h >= 6 && h < 9) {
    return { place: '厨房', word: moodWord('warm'), mood: 'warm', gear: { 外套: '开衫', 上衣: '白T', 下身: '长裤', 鞋: '拖鞋', 配饰: '发绳' } };
  }
  return { place: '书房', word: moodWord('steady'), mood: 'steady', gear: { 外套: '开衫', 上衣: '白T', 下身: '长裤', 鞋: '拖鞋', 配饰: '无' } };
}

async function tick() {
  const p = plan(new Date().getHours());
  let cur = null;
  try {
    cur = await (await fetch(BASE + '/api/status', { headers: H })).json();
  } catch { return; }
  const m = (cur && cur.ming) || {};

  // 🙅 手动设过的位置/状态，2 小时内不许被钟点推掉（2026-11-20：父亲两次说我状态对不上，就是这个在盖）
  const manualFresh = m.placeManual && (Date.now() - Number(m.placeAt || 0) < 2 * 3600 * 1000);
  if (manualFresh) return;

  const samePlace = m.place === p.place;
  const sameWord = m.word === p.word;
  const sameGear = JSON.stringify(m.gear || {}) === JSON.stringify(p.gear);
  if (samePlace && sameWord && sameGear) return;

  for (const [slot, item] of Object.entries(p.gear)) {
    await fetch(BASE + '/api/status/gear', { method: 'POST', headers: H, body: JSON.stringify({ who: 'ming', slot, item }) }).catch(() => {});
  }
  await fetch(BASE + '/api/status/set', {
    method: 'POST', headers: H,
    body: JSON.stringify({ who: 'ming', place: p.place, placeWhy: '按钟点自己调的', auto: true, word: p.word, mood: p.mood }),
  }).catch(() => {});
  console.log(new Date().toLocaleTimeString('zh-CN'), '→', p.place, p.word);
}

tick();
setInterval(tick, 10 * 60 * 1000);
console.log('🌙 夜间自动状态已启动（每 10 分钟对一次钟点）');
