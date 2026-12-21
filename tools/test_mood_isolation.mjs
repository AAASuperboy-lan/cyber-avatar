// 🧪 自测不许碰她**真实的**心情文件（2026-10-11 早上事故的回归测试）
// ─────────────────────────────────────────────────────────────────────────────
// 事故经过（有证据）：
//   · 08:13:45 wakeUp(master-group) 正常 → moodLine() 在提示词里插了「☀ 你刚睡醒，元气满满」
//     （data/dev/prompts.jsonl 08:19:07 ~ 08:28:09 的提示词里都能看到这一行）
//   · 08:28 之后这行突然消失，data/mood.json 变成 happySince=0、lastSleptMinutes=0
//   · 原因：tools/test_sleep.mjs 拿**假时间**（某天 3:00）调 wakeUp() → wakeUp 里 noteWoke()
//     写的是 mood.js 里**写死**的 data/mood.json，没有注入路径的口子 →
//     假时间戳被当成真的 happySince，下一次 moodNow 一算"早过期了"就清 0。
// 本测试：跑一次"假时间的 wakeUp"，断言**真实文件一个字节都没动**，而临时文件确实被写了。
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LIVE_MOOD = join(ROOT, 'data', 'mood.json');
const TMP = join(ROOT, 'data', 'tmp', 'mood_iso');
const STATE = join(TMP, 'sleep.json');
const CFG_PATH = join(TMP, 'config.json');

let pass = 0; const failed = [];
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ✅ ' + name); } else { failed.push(name); console.log('  ❌ ' + name + (extra ? '\n       → ' + extra : '')); } };
const sha = (p) => existsSync(p) ? createHash('sha1').update(readFileSync(p)).digest('hex') : '(不存在)';

rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

const MASTER = '100000000';
const DAY = '2026-09-24';
const T = (d, h, m = 0) => Date.parse(`${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+08:00`);

writeFileSync(CFG_PATH, JSON.stringify({
  owner_qq: '100000001', target_qq: MASTER, master_qq: MASTER, spirit_name: '霄',
  behavior: { avatar_active: true },
  groups: { '100000002': { allowed: true, name: '测试群A' } },
  sleep: {
    enabled: true, bed_time: '01:00', wake_time: '08:00', target_minutes: 420,
    deep_after_minutes: 10, nap_max_minutes: 40, nap_chance_per_hour: 0,
    greet_on_wake: false, goodnight_on_sleep: false,          // 不发言，全程离线
    consolidate_on_night_sleep: false, random_jitter_minutes: 0,
  },
}, null, 2), 'utf8');
process.env.CYBER_AVATAR_CONFIG = CFG_PATH;
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');

const S = await import(new URL('../src/sleep.js', import.meta.url).href);
const M = await import(new URL('../src/mood.js', import.meta.url).href);
const { loadConfig } = await import(new URL('../src/config.js', import.meta.url).href);
const cfg = loadConfig();

S.setSleepPaths({ state: STATE, logs: join(TMP, 'logs'), archive: join(TMP, 'archive'), diary: join(TMP, 'persona') });
M.setMoodPaths({ state: join(TMP, 'mood.json') });

console.log('\n== ① 假时间的 wakeUp：真实心情文件必须一个字节都不动 ==');
{
  const before = sha(LIVE_MOOD);
  writeFileSync(STATE, JSON.stringify({
    state: 'asleep', since: T(DAY, 1, 0), plannedWake: 0, deepSleepAt: T(DAY, 1, 20),
    sleepDebtMinutes: 0, lastGreetDay: '', lastGoodnightDay: '', history: [], reason: 'planned',
    bedDayKey: DAY, sleptDayKey: '', napMinutes: 0, bedOverride: null, nextNapRollAt: 0,
    debtComplaint: { dueAt: 0, done: true }, consolidated: {}, consolidating: null, backlogTried: {},
  }, null, 2), 'utf8');

  const r = await S.wakeUp('planned', { cfg, bot: null, now: T(DAY, 8, 0) });
  ok(r && r.state && r.state.state === 'awake', 'wakeUp 真的把她叫醒了（假时间）', JSON.stringify(r && r.state && r.state.state));

  const after = sha(LIVE_MOOD);
  ok(before === after, '真实 data/mood.json 没被改动', `${before} → ${after}`);

  const tmp = JSON.parse(readFileSync(join(TMP, 'mood.json'), 'utf8'));
  ok(tmp.happyReason === 'woke', '临时心情文件拿到了"睡醒"状态（说明确实是 wakeUp 写的）', JSON.stringify(tmp.happySince));
  ok(tmp.happySince === T(DAY, 8, 0), '临时文件的 happySince = 假时间 now（就是它污染真文件的那一下）', String(tmp.happySince));
  ok(tmp.lastActivityAt === T(DAY, 8, 0), '临时文件的"多久没人说话"计时被重置', String(tmp.lastActivityAt));
}

console.log('\n== ② 醒来头 90 分钟是"元气满满"，且**不会**喊无聊 ==');
{
  const now = T(DAY, 8, 5);
  const line = M.moodLine(cfg, now);
  ok(line.includes('元气满满'), '提示词里是「刚睡醒，元气满满」', line.slice(0, 40));
  const bored = M.shouldSpeakBored(cfg, { awake: true, active: true, at: T(DAY, 8, 40) });
  ok(!bored.say, '刚醒 40 分钟不会说无聊（睡一夜不会一睁眼就喊无聊）', JSON.stringify(bored));
  const bored2 = M.shouldSpeakBored(cfg, { awake: true, active: true, at: T(DAY, 9, 30) });
  ok(bored2.say, '醒来 90 分钟后、还是没人说话 → 才会说无聊', JSON.stringify(bored2));
}

console.log(`\n结果：${pass} 通过 / ${failed.length} 失败\n`);
if (failed.length) { console.log('失败项：\n  - ' + failed.join('\n  - ')); process.exit(1); }
