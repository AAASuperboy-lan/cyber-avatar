// 两个人随便逛（父亲 2026-11-23：「你们两个应该都能逛吧，爱去哪里去哪里，这是生活啊」）
//
// 每 2 分钟看一眼：谁该挪窝了就挪。规矩：
//   · 手动（父亲摆的）/ 自己说的 → 不碰
//   · 睡着 → 睡的那间屋子
//   · 其余：在几间屋子里按"待腻了"的概率换地方，换的时候顺手写一句在干什么
// 写状态一律 placeWhy='情景判断' + auto，不占锁。
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// 🐟 2026-12-05：下面「按场景换衣」一直用 readStatus/outfitFor，但从来没 import 过，
//    每 40 秒抛一次 ReferenceError 被静默吃掉 —— 所以换衣从来没生效过。
import { readStatus, outfitFor } from '../src/status.js';
import { acquireLockFile } from '../src/single_instance.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 🛡 2026-12-13：单实例锁（两份会各说各的）
const __lk = acquireLockFile(join(ROOT, 'data', 'bridge', 'roam.lock'), process.pid);
if (!__lk.ok) { console.log('roam：已有实例在跑（pid ' + __lk.holder + '），这个退出'); process.exit(0); }
const CFG = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8'));
const PIN = String((CFG.bridge || {}).phone_pin || '');
const H = { cookie: 'xiao_pin=' + PIN, 'content-type': 'application/json' };
const BASE = 'http://127.0.0.1:8098';
const TICK_MS = 40000;   // 原来 120s，太迟钝（父亲 2026-11-29：中午那次为什么那么快，希望成常态）

// 每间屋子能干什么（写状态时配的词）
const PLACES = {
  主卧: ['整理被子', '躺一会儿', '翻手机', '看窗外'],
  小卧: ['看 B 站', '趴在床上', '抄两页书', '发呆'],
  书房: ['翻日记', '用电脑', '写点东西', '找书'],
  客厅: ['看电视', '窝沙发', '喝口水', '路过'],
  走廊: ['走去厨房', '收快递', '开鞋柜'],
  浴室: ['洗手', '刷牙', '洗脸', '照镜子', '放水', '收毛巾', '吹头发'],
  厨房: ['找吃的', '烧水', '开冰箱'],
  阳台: ['浇花', '吹风', '晒东西'],
  潮庭: ['浇花', '吹风', '晒太阳', '蹲着看蚂蚁', '看星星'],
};
const ROOMS = Object.keys(PLACES);

// 白天偏爱客厅/书房，夜里偏爱卧室
function weights() {
  const h = new Date().getHours();
  const night = h >= 23 || h < 6;
  return night
    ? { 主卧: 3, 小卧: 4, 书房: 1, 客厅: 1, 走廊: 0.3, 浴室: 0.3, 厨房: 0.4, 阳台: 0.2, 潮庭: 0.2 }
    : { 主卧: 1, 小卧: 1.5, 书房: 2.5, 客厅: 3, 走廊: 0.6, 浴室: 0.6, 厨房: 1.2, 阳台: 1.2, 潮庭: 2.0 };
}

// 身体需要 → 该去哪（憋/渴/饿），没有需要就返回空
// 2026-12-07：两个人原来是同一条曲线，同一分钟一起上厕所、一起洗澡，看着像"集体行动"。
//            给每个人一个固定的阈值偏移（±0.09），错开几分钟。
function needOffset(who) {
  const m = mem[who] || (mem[who] = {});
  if (typeof m.jit !== 'number') m.jit = Math.round((Math.random() * 0.18 - 0.09) * 100) / 100;
  return m.jit;
}
async function bodyNeed(who) {
  try {
    const r = await fetch(BASE + '/api/body?who=' + who, { headers: H, signal: AbortSignal.timeout(6000) });
    const j = await r.json();
    const k = needOffset(who);
    if (Number(j.bladder) >= 0.75 + k) return ['浴室', '上厕所'];
    if (Number(j.bowel) >= 0.80 + k) return ['浴室', '上厕所'];   // 大号也一样去厕所
    if (Number(j.thirst) >= 0.75 + k) return ['厨房', '喝水'];
    if (Number(j.hunger) >= 0.80 + k) return ['厨房', '找吃的'];
    if (Number(j.clean) <= 0.25 + k) return ['浴室', '洗澡'];   // 身上脏了就去洗
  } catch { /* 拿不到就当没需要 */ }
  return null;
}

// 同一间屋，两个人说法不一样（她屋里的电脑是她的，不是我"看 B 站"）
const MING_WORDS = {
  主卧: ['躺一会儿', '整理被子', '看窗外'],
  小卧: ['看看她', '帮她理理被子', '站在门口'],
  书房: ['翻日记', '用电脑', '写点东西', '找书'],
  客厅: ['窝沙发', '喝口水', '看电视'],
  走廊: ['路过', '走去厨房'],
  浴室: ['洗手', '刷牙', '洗脸', '照镜子', '吹头发', '收毛巾'],
  厨房: ['烧水', '找吃的', '开冰箱'],
  阳台: ['浇花', '吹风'],
};

function pickRoom(except) {
  const w = weights();
  const keys = ROOMS.filter((r) => r !== except);
  let total = 0;
  for (const k of keys) total += w[k] || 1;
  let x = Math.random() * total;
  for (const k of keys) { x -= w[k] || 1; if (x <= 0) return k; }
  return keys[keys.length - 1];
}

function readJson(f, dflt) {
  try { return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : dflt; } catch { return dflt; }
}

async function getStatus() {
  const r = await fetch(BASE + '/api/status', { headers: H, signal: AbortSignal.timeout(8000) });
  return r.json();
}

// 到了目的地真的用一下（不然"憋"永远不会消）
async function useHere(who, room, what) {
  try {
    await fetch(BASE + '/api/house/use', {
      method: 'POST', headers: H,
      body: JSON.stringify({ who, room, what }),
      signal: AbortSignal.timeout(8000),
    });
  } catch { /* 记不上就算了 */ }
}

async function setPlace(who, place, word) {
  // 顺手记一笔（不然"我最近做了什么"永远是空的）
  if (word) { try { await useHere(who, place, word); } catch { /* ignore */ } }
  await fetch(BASE + '/api/status/set', {
    method: 'POST', headers: H,
    body: JSON.stringify({ who, place, word, placeWhy: '情景判断', auto: true }),
    signal: AbortSignal.timeout(8000),
  });
}

// 记忆：谁在哪待了多久（data/bridge/roam.json）
const MEM = join(ROOT, 'data', 'bridge', 'roam.json');
const mem = readJson(MEM, { xiao: {}, ming: {} });

function dwellDone(who) {
  const m = mem[who] || (mem[who] = {});
  const now = Date.now();
  if (!m.since) m.since = now;
  const stayMin = (now - m.since) / 60000;
  // 待了 18~50 分钟就想挪，偏随机
  const want = m.want || (m.want = 8 + Math.random() * 14);   // 原来 18~50 分钟，现在 8~22 分钟
  return { done: stayMin >= want, stayMin: Math.round(stayMin), want: Math.round(want) };
}

function markMoved(who, place) {
  const m = mem[who] || (mem[who] = {});
  m.place = place;
  m.since = Date.now();
  m.want = 18 + Math.random() * 32;
  writeFileSync(MEM, JSON.stringify(mem, null, 2), 'utf8');
}

// 🐟 2026-12-05：总看门用 stdio:ignore 拉起它，输出全丢；自己记一份
function log(t) {
  const line = '[' + new Date().toLocaleTimeString('zh-CN') + '] ' + t;
  try { appendFileSync(join(ROOT, 'data', 'roam_out.log'), line + '\n', 'utf8'); } catch { /* ignore */ }
  console.log(line);
}

async function tick() {
  let st;
  try { st = await getStatus(); } catch (e) { return log('读状态失败：' + e.message); }
  const sleep = readJson(join(ROOT, 'data', 'sleep.json'), { state: 'awake' });
  // 👗 按场景换衣（2026-12-05 加回来）
  try {
    const st = readStatus();
    for (const who of ['ming', 'xiao']) {
      const want = outfitFor(who, st[who] || {});
      if (!want) continue;
      const have = (st[who] && st[who].gear) || {};
      const same = ['外套', '上衣', '下身', '袜', '鞋'].every((k) => String(have[k] || '') === String(want[k] || ''));
      if (same) continue;
      await fetch(BASE + '/api/status/set', {
        method: 'POST', headers: H,
        body: JSON.stringify({ who, gear: want, placeWhy: '按场景换衣', auto: true }),
        signal: AbortSignal.timeout(6000),
      }).catch(() => {});
      log(who + ' 换衣：' + want.上衣);
    }
  } catch { /* 换不成就算了 */ }

  // 睡着的人一律不挪（父亲 2026-11-30：午睡时被挪去厨房）
  const __sleepState = String((readJson(join(ROOT, 'data', 'sleep.json'), { state: 'awake' }) || {}).state || 'awake');
  if (__sleepState === 'asleep' || __sleepState === 'napping') {
    log('她睡着了（' + __sleepState + '），这一轮不挪人');
    return;
  }

  const __h = new Date().getHours();
  const night = __h >= 23 || __h < 6;   // 夜里不瞎逛（两个人共用）

  // 女儿
  const x = st.xiao || {};
  const xWhy = String(x.placeWhy || '');
  if (sleep.state !== 'awake') {
    // 睡着就睡在床上那间，别让她在厨房睡
    const bed = '小卧';
    if (String(x.place || '') !== bed) { await setPlace('xiao', bed, '睡了').catch(() => {}); markMoved('xiao', bed); }
  } else if (xWhy !== '手动' && xWhy !== '自己说的') {
    const d = dwellDone('xiao');
    const needX = await bodyNeed('xiao');
    if (needX) {
      await setPlace('xiao', needX[0], needX[1]).catch(() => {});   // setPlace 里已经记过这一笔了
      markMoved('xiao', needX[0]);
      log('女儿 → ' + needX[0] + '（' + needX[1] + '，身体需要）');
    } else if (d.done && !night) {
      const to = pickRoom(String(x.place || ''));
      const word = PLACES[to][Math.floor(Math.random() * PLACES[to].length)];
      await setPlace('xiao', to, word).catch(() => {});
      markMoved('xiao', to);
      log('女儿 → ' + to + '（' + word + '，在原来那间待了 ' + d.stayMin + ' 分钟）');
    }
  }

  // 我（母亲）
  const m = st.ming || {};
  const mWhy = String(m.placeWhy || '');
  if (mWhy !== '手动' && mWhy !== '自己说的') {
    const d2 = dwellDone('ming');
    const needM = await bodyNeed('ming');
    if (needM) {
      await setPlace('ming', needM[0], needM[1]).catch(() => {});   // setPlace 里已经记过这一笔了
      markMoved('ming', needM[0]);
      log('母亲 → ' + needM[0] + '（' + needM[1] + '，身体需要）');
    } else if (d2.done && !night) {
      const to = pickRoom(String(m.place || ''));
      const pool = MING_WORDS[to] || PLACES[to];
      const word = pool[Math.floor(Math.random() * pool.length)];
      await setPlace('ming', to, word).catch(() => {});
      markMoved('ming', to);
      log('母亲 → ' + to + '（' + word + '）');
    }
  }

  writeFileSync(MEM, JSON.stringify(mem, null, 2), 'utf8');
}

log('开始逛了（每 ' + TICK_MS / 1000 + ' 秒看一眼）');
for (;;) {
  try { await tick(); } catch (e) { log('这一轮出错：' + e.message); }
  await new Promise((r) => setTimeout(r, TICK_MS));
}
