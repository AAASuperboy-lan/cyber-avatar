// 🧪 心情/无聊（爸爸 2026-10-11："醒着时 1 小时没人说话会表达无聊；有人搭话哪怕 AI 也很开心；聊一会儿回到平常"，
//    外加："晚上到凌晨睡觉期间保持安静，第 2 天早上元气满满地醒来"）
// 用法：node tools/test_mood.mjs
import { moodCfg, moodNow, moodLine, shouldSpeakBored, noteActivity, noteBoredSpoken, noteWoke, writeMoodState, readMoodState, setMoodPaths } from '../src/mood.js';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// ⚠ 必须先把状态文件改到 data/tmp —— 否则自测直接改她**真实的心情**（2026-10-11 早上就是这么把
//   "元气满满"用假时间戳写坏、下一次判定就"过期"清 0 的，见 src/mood.js setMoodPaths 注释）
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MOOD_TMP = join(ROOT, 'data', 'tmp', 'mood_test.json');
mkdirSync(dirname(MOOD_TMP), { recursive: true });
setMoodPaths({ state: MOOD_TMP });

let pass = 0; const failed = [];
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ✅ ' + name); } else { failed.push(name); console.log('  ❌ ' + name + (extra ? '\n       → ' + extra : '')); } };
const MIN = 60000;
const T0 = Date.parse('2026-10-11T10:00:00+08:00');

console.log('\n== ① 只有"醒着 + 接管中"才可能说无聊 ==');
{
  writeMoodState({ lastActivityAt: T0, boredShownAt: 0, boredCountToday: 0, happySince: 0, dayKey: '2026-10-11' });
  const asleep = shouldSpeakBored(null, { awake: false, active: true, at: T0 + 90 * MIN });
  ok(asleep.say === false && asleep.why === 'asleep', '睡着时不说（爸爸重点强调的"醒着"）', JSON.stringify(asleep));
  const standby = shouldSpeakBored(null, { awake: true, active: false, at: T0 + 90 * MIN });
  ok(standby.say === false && standby.why === 'not-active', '待命（未接管）时也不说', JSON.stringify(standby));
}

console.log('\n== ② 1 小时没人说话 → 说；没到 1 小时 → 不说 ==');
{
  writeMoodState({ lastActivityAt: T0, boredShownAt: 0, boredCountToday: 0, happySince: 0, dayKey: '2026-10-11' });
  const early = shouldSpeakBored(null, { awake: true, active: true, at: T0 + 45 * MIN });
  ok(early.say === false && early.why === 'not-yet', '45 分钟还不到 → 不说', JSON.stringify(early));
  const time = shouldSpeakBored(null, { awake: true, active: true, at: T0 + 61 * MIN });
  ok(time.say === true, '61 分钟 → 该说了', JSON.stringify(time));
}

console.log('\n== ③ 说完之后的冷却 & 每天上限 ==');
{
  writeMoodState({ lastActivityAt: T0, boredShownAt: 0, boredCountToday: 0, happySince: 0, dayKey: '2026-10-11' });
  noteBoredSpoken(T0 + 61 * MIN);
  const again = shouldSpeakBored(null, { awake: true, active: true, at: T0 + 100 * MIN });
  ok(again.say === false && again.why === 'cooldown', '刚说完 40 分钟 → 冷却中（默认至少隔 90 分钟）', JSON.stringify(again));
  const later = shouldSpeakBored(null, { awake: true, active: true, at: T0 + 61 * MIN + 95 * MIN });
  ok(later.say === true, '过了 95 分钟 → 可以再说', JSON.stringify(later));
  writeMoodState({ boredCountToday: 5, boredShownAt: 0, lastActivityAt: T0 });
  const capped = shouldSpeakBored(null, { awake: true, active: true, at: T0 + 200 * MIN });
  ok(capped.say === false && capped.why === 'daily-cap', '一天说够 5 次 → 不再说', JSON.stringify(capped));
}

console.log('\n== ④ 无聊憋着时有人搭话 → 特别开心，之后慢慢回到平常 ==');
{
  writeMoodState({ lastActivityAt: T0, boredShownAt: T0 + 61 * MIN, boredCountToday: 1, happySince: 0, dayKey: '2026-10-11' });
  noteActivity({ at: T0 + 80 * MIN, directed: true });
  const just = moodNow(null, T0 + 81 * MIN);
  ok(just.state === 'happy-strong' && just.reason === 'bored-broken', '刚被搭话 → 特别开心', JSON.stringify(just));
  ok(moodLine(null, T0 + 81 * MIN).includes('心情特别好'), '提示词里写了"心情特别好"', moodLine(null, T0 + 81 * MIN).slice(0, 40));
  const later = moodNow(null, T0 + 80 * MIN + 30 * MIN);
  ok(later.state === 'happy-mild', '半小时后 → 降成"心情不错"（逐渐平和）', JSON.stringify(later));
  // 「聊一会儿心情会逐渐平和回到平常」= 这段时间**一直有人在说话**（idle 很小）
  for (let m = 5; m <= 70; m += 5) noteActivity({ at: T0 + 80 * MIN + m * MIN, directed: false });
  const normal = moodNow(null, T0 + 80 * MIN + 70 * MIN);
  ok(normal.state === 'normal', '一直在聊（70 分钟后）→ 回到平常', JSON.stringify(normal));
  // 对照：如果聊完就没人了，一个多小时后确实应该重新"无聊"（这是对的，不是 bug）
  const boredAgain = moodNow(null, T0 + 80 * MIN + 130 * MIN);
  ok(boredAgain.state === 'bored', '（对照）安静 1 小时以上 → 重新变"无聊"', JSON.stringify(boredAgain.state));
}

console.log('\n== ⑤ ★ 睡一夜醒来：不能一睁眼就喊无聊，而且元气满满 ==');
{
  // 晚上 23:00 睡下，早上 7:00 醒 —— 这 8 小时"没人说话"，如果不重置计时就会立刻触发无聊
  const bed = Date.parse('2026-10-11T23:00:00+08:00');
  writeMoodState({ lastActivityAt: bed, boredShownAt: 0, boredCountToday: 0, happySince: 0, dayKey: '2026-10-11' });
  const wouldFire = shouldSpeakBored(null, { awake: true, active: true, at: bed + 8 * 60 * MIN });
  ok(wouldFire.say === true, '（对照）不重置的话，睡 8 小时后一醒来就会触发', JSON.stringify(wouldFire.why));
  noteWoke(bed + 8 * 60 * MIN, { nap: false, sleptMinutes: 480 });      // ← 醒来这一刻
  const afterWoke = shouldSpeakBored(null, { awake: true, active: true, at: bed + 8 * 60 * MIN + 1 * MIN });
  ok(afterWoke.say === false, '★ 醒来后不会立刻说无聊（计时已重置）', JSON.stringify(afterWoke));
  const m = moodNow(null, bed + 8 * 60 * MIN + 5 * MIN);
  ok(m.state === 'happy-strong' && m.reason === 'woke', '醒来是"元气满满"', JSON.stringify(m));
  ok(moodLine(null, bed + 8 * 60 * MIN + 5 * MIN).includes('元气满满'), '提示词里写了"元气满满"', moodLine(null, bed + 8 * 60 * MIN + 5 * MIN).slice(0, 30));
  const laterAM = moodNow(null, bed + 8 * 60 * MIN + 100 * MIN);
  ok(laterAM.state === 'happy-mild' || laterAM.state === 'normal', '一个多小时后开始回平常', JSON.stringify(laterAM));
  const st = readMoodState();
  ok(st.happyReason === 'woke', '状态里记着"是被睡醒打断的"', st.happyReason);
}

console.log('\n== ⑥ 平常时提示词一个字都不加 ==');
{
  writeMoodState({ lastActivityAt: T0, boredShownAt: 0, boredCountToday: 0, happySince: 0, dayKey: '2026-10-11' });
  ok(moodLine(null, T0 + 5 * MIN) === '', '刚聊完 5 分钟 → 空串（不占提示词）', JSON.stringify(moodLine(null, T0 + 5 * MIN)));
}

console.log('\n== ⑦ 关掉开关就完全不参与 ==');
{
  const off = { behavior: { mood: { enabled: false } } };
  writeMoodState({ lastActivityAt: T0, boredShownAt: 0, boredCountToday: 0, happySince: 0, dayKey: '2026-10-11' });
  ok(shouldSpeakBored(off, { awake: true, active: true, at: T0 + 200 * MIN }).say === false, 'enabled=false → 不说', '');
  ok(moodLine(off, T0 + 200 * MIN) === '', 'enabled=false → 提示词也不加', '');
}

console.log(`\n结果：${pass} 通过 / ${failed.length} 失败\n`);
if (failed.length) { console.log('失败项：\n  - ' + failed.join('\n  - ')); process.exit(1); }
process.exit(0);
