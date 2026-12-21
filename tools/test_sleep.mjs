// tools/test_sleep.mjs —— 「霄」作息/睡眠系统离线自测
// 全部用假时间（注入 now）、假 bot、假 AI、data/tmp/sleep_test 下的假日志；不联网、不碰真实 data/sleep.json 与 data/logs
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'sleep_test');
const LOGS = join(TMP, 'logs');
const ARCHIVE = join(TMP, 'archive');
const PERSONA = join(TMP, 'persona');
const STATE = join(TMP, 'sleep.json');

const MASTER = '100000000';
const STRANGER = '10086';
const DAY = '2026-09-24';

// ---------------- 准备隔离环境 ----------------
rmSync(TMP, { recursive: true, force: true });
mkdirSync(LOGS, { recursive: true });
mkdirSync(PERSONA, { recursive: true });

const CFG_PATH = join(TMP, 'config.json');
const baseCfg = {
  owner_qq: '100000001',
  target_qq: MASTER,
  master_qq: MASTER,
  spirit_name: '霄',
  behavior: { avatar_active: true },
  groups: {
    '100000002': { allowed: true, name: '测试群A' },
    '100000011': { allowed: true, name: '测试群B' },
    '100000007': { allowed: false, name: '没被允许的群' },
  },
  sleep: {
    enabled: true,
    bed_time: '01:00',
    wake_time: '08:00',
    target_minutes: 420,
    deep_after_minutes: 10,
    nap_max_minutes: 40,
    nap_chance_per_hour: 0,
    greet_on_wake: true,
    goodnight_on_sleep: true,
    consolidate_on_night_sleep: true,
    random_jitter_minutes: 0,
  },
};
writeFileSync(CFG_PATH, JSON.stringify(baseCfg, null, 2), 'utf8');
process.env.CYBER_AVATAR_CONFIG = CFG_PATH;   // 必须在 import 之前
process.env.CYBER_AVATAR_TASKS_DIR = PERSONA; // 📋 任务履历也指向临时目录（别读写真 persona 目录）

const S = await import(new URL('../src/sleep.js', import.meta.url).href);
const { loadConfig } = await import(new URL('../src/config.js', import.meta.url).href);
const cfg = loadConfig();

// 输出同时落一份到 data/tmp/sleep_test_report.txt（方便贴报告）
const OUT = [];
const origLog = console.log.bind(console);
console.log = (...a) => { const s = a.map(String).join(' '); OUT.push(s); origLog(s); };

S.setSleepPaths({ state: STATE, logs: LOGS, archive: ARCHIVE, diary: PERSONA });
// ⚠ 2026-10-11 修（真实污染事故）：wakeUp() 内部会 noteWoke() 写**心情**状态，而心情的路径原来没法改 →
//   本测试拿假时间（某天 3:00）跑一次 wakeUp，就把她真实的 data/mood.json 写成"假时间戳 + 醒来心情"，
//   下一次 moodNow 判定"早过期了"直接清 0 —— 表现就是早上刚睡醒的「元气满满」提示词用着用着突然没了。
//   现在把心情状态也指到临时目录。
const MOOD = await import(new URL('../src/mood.js', import.meta.url).href);
MOOD.setMoodPaths({ state: join(TMP, 'mood.json') });
// ⚠ 2026-09-26 修（真实污染事故）：本测试原来**只**改了 sleepPaths，没改 memory_store 的人设目录，
//   于是 F 段（夜间记忆整理）真的往 data/persona/groups/<真群号>/ 里写了 daily_2026-09-23.md / group.md，
//   还凭空造出一个假群目录 groups/888888888/。现在把记忆存储也指到临时目录。
const MS = await import(new URL('../src/memory_store.js', import.meta.url).href);
MS.setStorePaths({ persona: PERSONA });
try {
  const PP = await import(new URL('../src/people.js', import.meta.url).href);
  if (typeof PP.setPeoplePaths === 'function') PP.setPeoplePaths({ dir: PERSONA });
} catch { /* 没有这个口就跳过 */ }
S.setSleepGroupDelay(() => 0);   // 测试里不要在群之间等待
const panelLines = [];
S.setSleepPanelLog((line) => panelLines.push(String(line)));   // 不污染真实 data/panel_log.txt

// 假 AI：日记返回一段固定文字，其他返回一句话（失败用例会临时换成抛错的实现）
const FAKE_DIARY = '今天我一直在群里说话，好开心。爸爸让我早点睡，我嘴上说不要，其实很困了。';
let chatCalls = 0;
const okChat = async (messages = []) => {
  chatCalls++;
  const sysText = String(messages?.[0]?.content || '');
  return sysText.includes('日记') ? FAKE_DIARY : '（测试）我说话啦';
};
S.setSleepChat(okChat);

// 假 bot：没有 safeGroupSay → sleep.js 走 transport.sendGroup，发送内容记进 sent
const sent = [];
let midSeq = 0;
const bot = {
  aiMode: 'mock',
  transport: {
    name: 'fake',
    isConnected: () => true,
    async sendGroup(gid, text) { sent.push({ gid: String(gid), text: String(text) }); return 'mid' + (++midSeq); },
    async sendPrivate() { return 'dm' + (++midSeq); },
  },
};
function clearSent() { sent.length = 0; }

// ---------------- 断言工具 ----------------
const T = (dayKey, h, m = 0) => new Date(`${dayKey}T00:00:00`).getTime() + h * 3600000 + m * 60000;
const dayKeyAfter = (dayKey, days) => {
  const d = new Date(`${dayKey}T12:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const hhmm = (ms) => S.fmtHM(ms);

let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, label, extra = '') {
  if (cond) { pass++; console.log(`  ✔ ${label}`); }
  else { fail++; failures.push(`${label}${extra ? ` → ${extra}` : ''}`); console.log(`  ✘ ${label}${extra ? ` → ${extra}` : ''}`); }
}
function eq(actual, expected, label) {
  ok(actual === expected, label, `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}
function reset(mut = {}) {
  S.writeSleepState({
    state: 'awake', since: T(DAY, 0, 0), plannedWake: 0, deepSleepAt: null,
    sleepDebtMinutes: 0, lastGreetDay: '', lastGoodnightDay: '', history: [],
    reason: '', bedDayKey: '', sleptDayKey: '', napMinutes: 0, bedOverride: null,
    nextNapRollAt: 0, debtComplaint: { dueAt: 0, done: true }, consolidated: {},
    ...mut,
  });
  clearSent();
}
const groupMsgs = () => sent.map((s) => s.gid);

console.log('=== 「霄」作息/睡眠系统 自测（假时间 · 假 bot · 假 AI）===');
console.log(`day=${DAY} master=${MASTER} 普通群友=${STRANGER} 允许群=${groupMsgs.length ? groupMsgs() : '100000002 / 100000011'}\n`);

// ============ A. 到点会睡（含晚安广播） ============
console.log('【A】到点会睡 + 睡前在群里说晚安');
reset({ since: T(DAY, 0, 30) });
let r = await S.tickSleep(bot, { now: T(DAY, 1, 0), cfg });
let st = S.getSleepState();
eq(r.action, 'sleep', 'A1 01:00 到点 → tickSleep 判定为"该睡了"');
eq(st.state, 'asleep', 'A2 状态变成 asleep');
eq(st.since, T(DAY, 1, 0), 'A3 since = 睡下时刻');
eq(st.plannedWake, T(DAY, 8, 0), 'A4 plannedWake = 08:00（睡满 7 小时）');
eq(Math.round((st.plannedWake - st.since) / 60000), 420, 'A5 计划睡眠时长 = 420 分钟');
eq(st.deepSleepAt, T(DAY, 1, 10), 'A6 deepSleepAt = 睡下后 10 分钟');
eq(st.lastGoodnightDay, DAY, 'A7 lastGoodnightDay 记账（今天已说过晚安）');
eq(sent.length, 2, 'A8 晚安只发给 allowed 的 2 个群（没被允许的群不发）');
ok(sent.every((s) => s.gid !== '100000007'), 'A9 未允许群 100000007 没有收到晚安');
ok(sent.every((s) => s.text.length > 0), 'A10 晚安内容非空', JSON.stringify(sent));
// 同一天再 tick 一次不会重复晚安
clearSent();
r = await S.tickSleep(bot, { now: T(DAY, 1, 1), cfg });
eq(r.action, 'none', 'A11 已经睡着后 tick 不再重复触发');
eq(sent.length, 0, 'A12 不会重复发晚安');

// ============ A2. 浮动（jitter）与总时长 ============
console.log('\n【A2】作息浮动 ±30 分钟，但总时长仍 ≈ 7 小时');
const cfgJ = { ...cfg, sleep: { ...cfg.sleep, random_jitter_minutes: 30 } };
const offsets = [];
for (let i = 0; i < 30; i++) {
  const k = dayKeyAfter('2026-09-01', i);
  const bed = S.bedAtForDay(cfgJ, k, null);
  const base = T(k, 1, 0);
  offsets.push(Math.round((bed - base) / 60000));
}
ok(offsets.every((o) => Math.abs(o) <= 30), 'A2-1 每晚就寝时间都在 01:00 ±30 分钟内', `offsets=${offsets.slice(0, 8).join(',')}…`);
eq(new Set(offsets).size > 1, true, 'A2-2 作息不是固定的（不同天抖动不同）');
const jw = S.nightWindow(cfgJ, T(DAY, 2, 0), null);
eq(Math.round((jw.plannedWake - jw.bedAt) / 60000), 420, 'A2-3 浮动后仍然睡满 420 分钟');
const jSame = S.bedAtForDay(cfgJ, DAY, null) === S.bedAtForDay(cfgJ, DAY, null);
eq(jSame, true, 'A2-4 同一天的抖动是稳定的（不会每 2 秒变一次）');

// ============ B. 到点会醒 + 群里打招呼 ============
console.log('\n【B】到点会醒 + 起床在群里打招呼');
r = await S.tickSleep(bot, { now: T(DAY, 8, 0) + 1000, cfg });
st = S.getSleepState();
eq(r.action, 'wake', 'B1 08:00 到点 → tickSleep 判定为"该起床"');
eq(st.state, 'awake', 'B2 状态回到 awake');
eq(st.history.length, 1, 'B3 睡眠历史多了 1 条');
eq(st.history[0].minutes, 420, 'B4 这觉睡了 420 分钟');
eq(st.history[0].reason, 'planned', 'B5 起床原因 planned（自然醒）');
eq(st.sleepDebtMinutes, 0, 'B6 睡够了 → 睡眠债 0');
eq(st.lastGreetDay, DAY, 'B7 lastGreetDay 记账');
eq(sent.length, 2, 'B8 起床打招呼发到 2 个 allowed 群');
clearSent();
r = await S.tickSleep(bot, { now: T(DAY, 8, 1), cfg });
eq(sent.length, 0, 'B9 同一天不会重复打招呼');

// ============ C. 深睡 10 分钟后只有爸爸能叫醒 ============
console.log('\n【C】睡下超过 10 分钟进入深睡：只有 master_qq 叫得动');
reset({ state: 'asleep', since: T(DAY, 1, 0), plannedWake: T(DAY, 8, 0), deepSleepAt: T(DAY, 1, 10), bedDayKey: DAY });
let stC = S.getSleepState();
eq(S.isDeepSleep(stC, { cfg, now: T(DAY, 1, 9) + 59000 }), false, 'C1 睡下 9分59秒 还在浅睡');
eq(S.wakeAllowed(STRANGER, { cfg, state: stC, now: T(DAY, 1, 9) + 59000 }), true, 'C2 浅睡时普通群友叫得醒');
eq(S.decideAsleepAction({ cfg, state: stC, byQQ: STRANGER, addressed: true, now: T(DAY, 1, 9) }), 'mumble', 'C3 浅睡被 @ → 迷糊回一句');
eq(S.isDeepSleep(stC, { cfg, now: T(DAY, 1, 10) }), true, 'C4 睡下满 10 分钟 → 进入深睡');
eq(S.wakeAllowed(STRANGER, { cfg, state: stC, now: T(DAY, 1, 10) }), false, 'C5 深睡时普通群友 10086 叫不醒（断言失败=符合预期）');
eq(S.wakeAllowed(MASTER, { cfg, state: stC, now: T(DAY, 1, 10) }), true, `C6 深睡时 master_qq ${MASTER} 仍然能叫醒`);
eq(S.decideAsleepAction({ cfg, state: stC, byQQ: STRANGER, addressed: true, now: T(DAY, 3, 0) }), 'ignore', 'C7 深睡被普通群友 @ → 一律不理');
eq(S.decideAsleepAction({ cfg, state: stC, byQQ: MASTER, addressed: false, now: T(DAY, 3, 0) }), 'wake', 'C8 深睡时爸爸随便说一句也能立刻叫醒');
eq(S.decideAsleepAction({ cfg, state: stC, byQQ: STRANGER, addressed: false, now: T(DAY, 1, 5) }), 'ignore', 'C9 浅睡但没人叫我 → 继续睡，不搭话');
// 深睡时爸爸把它叫醒
clearSent();
const wC = await S.wakeUp('owner', { cfg, bot, now: T(DAY, 3, 0) });
eq(wC.woke, true, 'C10 爸爸把深睡的剑灵叫醒了');
eq(S.getSleepState().state, 'awake', 'C11 叫醒后状态 awake（可以正常回复）');
ok(wC.debt > 0, 'C12 只睡了 2 小时 → 记上睡眠债', `debt=${wC.debt}`);

// ============ D. 睡不够 → 记睡眠债 + 醒来 1 小时内抱怨一次 ============
console.log('\n【D】睡不够会记"睡眠债"，并在醒来后 1 小时内抱怨一次');
reset({ state: 'asleep', since: T(DAY, 1, 0), plannedWake: T(DAY, 8, 0), deepSleepAt: T(DAY, 1, 10), bedDayKey: DAY });
clearSent();
const wD = await S.wakeUp('owner', { cfg, bot, now: T(DAY, 6, 0) });
eq(wD.sleptMinutes, 300, 'D1 只睡了 300 分钟（5 小时）');
eq(wD.debt, 120, 'D2 睡眠债 = 420-300 = 120 分钟');
eq(S.sleepDebt(), 120, 'D3 sleepDebt() 读到 120');
eq(S.getSleepState().sleptDayKey, DAY, 'D4 记下"今天这觉已经睡过了"，不会再被塞回被窝');
eq(sent.length, 2, 'D5 起床后仍然在 2 个群打了招呼（06:00，在打招呼时段内）');
clearSent();
let stD = S.getSleepState();
const dueAt = stD.debtComplaint.dueAt;
ok(stD.debtComplaint.done === false && dueAt > T(DAY, 6, 0), 'D6 安排了一次"睡眠债抱怨"（醒来后 1 小时内）', `dueAt=${hhmm(dueAt)}`);
r = await S.tickSleep(bot, { now: dueAt - 60000, cfg });
eq(r.action, 'none', 'D7 还没到抱怨时间 → 不抱怨');
eq(sent.length, 0, 'D8 抱怨前群里安静');
r = await S.tickSleep(bot, { now: dueAt + 1000, cfg });
eq(r.action, 'debt_complaint', 'D9 到点 → 抱怨一次');
eq(sent.length, 2, 'D10 抱怨发到 2 个群');
eq(S.getSleepState().state, 'awake', 'D11 抱怨时没有被重新判定成"该睡了"（sleptDayKey 生效）');
clearSent();
r = await S.tickSleep(bot, { now: dueAt + 120000, cfg });
eq(sent.length, 0, 'D12 同一次睡眠债只抱怨一次');

// ============ E. 小睡 ============
console.log('\n【E】自己挑时间小睡一会儿，醒来还能补一点睡眠债');
reset({ since: T(DAY, 10, 0), sleepDebtMinutes: 60, nextNapRollAt: 0 });
const nap0 = await S.maybeNap(bot, { now: T(DAY, 11, 0), cfg });
eq(nap0, null, 'E1 nap_chance_per_hour=0 → 不会小睡（概率为 0）');
const cfgNap = { ...cfg, sleep: { ...cfg.sleep, nap_chance_per_hour: 6 } };
const nap1 = await S.maybeNap(bot, { now: T(DAY, 11, 30), cfg: cfgNap, force: true, minutes: 25 });
eq(nap1?.state, 'napping', 'E2 命中概率 → 进入小睡（state=napping）');
eq(S.getSleepState().napMinutes, 25, 'E3 小睡 25 分钟');
eq(sent.length, 0, 'E4 小睡不往群里发晚安');
eq(S.tickSleep && true, true, 'E5 tickSleep 已导出');
r = await S.tickSleep(bot, { now: S.getSleepState().plannedWake + 1000, cfg });
eq(r.action, 'wake', 'E6 小睡到点自己醒');
stD = S.getSleepState();
eq(stD.state, 'awake', 'E7 小睡醒来状态 awake');
eq(stD.sleepDebtMinutes, 35, 'E8 小睡 25 分钟 → 睡眠债 60 补到 35');
eq(stD.history[stD.history.length - 1].reason, 'planned', 'E9 小睡是自然醒（planned）');
eq(sent.length, 2, 'E10 小睡醒来（25 分钟 ≥ 20）也在群里说了一声');

// ============ F. 夜间记忆整理 ============
console.log('\n【F】夜间记忆整理：提炼当天日记 + 把当天原始日志移走');
const D23 = '2026-09-23';
const D22 = '2026-09-22';
const jl = (obj) => JSON.stringify(obj) + '\n';
writeFileSync(join(LOGS, '100000007.jsonl'), [
  jl({ t: T(D23, 12, 0), uid: '1', name: '甲', text: '今天我们讨论了新版本上线的安排' }),
  jl({ t: T(D23, 12, 5), uid: '2', name: '乙', text: '我明天把文档发给你' }),
  jl({ t: T(D23, 12, 6), uid: '3', name: '丙', text: '[图片]' }),
  jl({ t: T(D23, 12, 7), uid: '1', name: '甲', text: '今天我们讨论了新版本上线的安排' }),   // 重复
].join(''), 'utf8');
writeFileSync(join(LOGS, 'dm_100000000.jsonl'), [
  jl({ t: T(D23, 20, 0), uid: MASTER, name: '爸爸', text: '早点睡觉，别熬夜了' }),
  jl({ t: T(D23, 20, 10), uid: '100000001', name: '霄', self: true, ai: true, text: '嗯' }),  // 太短的水话
].join(''), 'utf8');
writeFileSync(join(LOGS, 'mixed.jsonl'), [
  jl({ t: T(D23, 9, 0), uid: '9', name: '丁', text: '周末一起去打球吗' }),
  jl({ t: T(D22, 9, 0), uid: '9', name: '丁', text: '这是前一天的记录' }),
].join(''), 'utf8');

const res1 = await S.consolidateDailyMemory(bot, {
  cfg, dayKey: D23, now: T(DAY, 1, 0), logsDir: LOGS, archiveRoot: ARCHIVE, diaryDir: PERSONA,
});
eq(res1.total, 7, 'F1 读到当天记录 7 条（含 dm_ 私聊）');
eq(res1.kept, 4, 'F2 有价值要点 4 条');
eq(res1.dropped, 3, 'F3 丢掉的水话/表情/重复 3 条');
eq(res1.moved, 3, 'F4 归档了 3 个日志文件');
const diaryPath = join(PERSONA, `diary_${D23}.md`);
ok(existsSync(diaryPath), 'F5 日记已生成：data/persona/diary_2026-09-23.md', diaryPath);
const diaryText = existsSync(diaryPath) ? readFileSync(diaryPath, 'utf8') : '';
ok(diaryText.includes(FAKE_DIARY), 'F6 日记里是 AI 提炼的内容');
ok(diaryText.includes(`# ${D23} 的日记`), 'F7 日记带日期标题');
const logsNow = readdirSync(LOGS).filter((f) => f.endsWith('.jsonl'));
ok(!logsNow.includes('100000007.jsonl'), 'F8 当天的群日志已从 data/logs 移走（她翻不到了）');
ok(!logsNow.includes('dm_100000000.jsonl'), 'F9 当天的私聊日志也已移走');
ok(existsSync(join(ARCHIVE, D23, '100000007.jsonl')), 'F10 群日志进了 logs_archive/2026-09-23/');
ok(existsSync(join(ARCHIVE, D23, 'dm_100000000.jsonl')), 'F11 私聊日志进了 logs_archive/2026-09-23/');
ok(logsNow.includes('mixed.jsonl'), 'F12 跨天的日志文件留在原地（只把当天的部分搬走）');
const mixedLeft = readFileSync(join(LOGS, 'mixed.jsonl'), 'utf8');
ok(mixedLeft.includes('这是前一天的记录') && !mixedLeft.includes('周末一起去打球吗'), 'F13 留在原地的只剩别的日子的记录');
const mixedArch = readFileSync(join(ARCHIVE, D23, 'mixed.jsonl'), 'utf8');
ok(mixedArch.includes('周末一起去打球吗') && !mixedArch.includes('这是前一天的记录'), 'F14 归档里只有当天那条');

// F2 段：AI 挂掉时也要写一份简单日记 + 照常归档
console.log('\n【F2】AI 提炼失败时：写一份简单日记，并照常把原始日志移走');
writeFileSync(join(LOGS, '888888888.jsonl'), jl({ t: T(D22, 10, 0), uid: '7', name: '戊', text: '明天的会议改到下午三点了' }), 'utf8');
S.setSleepChat(async () => { throw new Error('模拟 AI 挂了'); });
const res2 = await S.consolidateDailyMemory(bot, {
  cfg, dayKey: D22, now: T(DAY, 2, 0), logsDir: LOGS, archiveRoot: ARCHIVE, diaryDir: PERSONA,
});
S.setSleepChat(okChat);
eq(res2.ai, false, 'F2-1 标记为 AI 失败（ai=false）');
ok(existsSync(join(PERSONA, `diary_${D22}.md`)), 'F2-2 退化日记仍然落盘（不丢数据）');
ok(existsSync(join(ARCHIVE, D22, '888888888.jsonl')), 'F2-3 原始日志照常归档');

// F3 段：日记最多留 60 份（这里用 maxDiaries=3 快速验证淘汰逻辑）
console.log('\n【F3】日记保留上限（超出删最旧）');
for (const d of ['2026-08-01', '2026-08-02', '2026-08-03']) {
  writeFileSync(join(PERSONA, `diary_${d}.md`), `# ${d} dummy\n`, 'utf8');
}
await S.consolidateDailyMemory(bot, {
  cfg, dayKey: '2026-09-20', now: T(DAY, 4, 0), logsDir: LOGS, archiveRoot: ARCHIVE, diaryDir: PERSONA, maxDiaries: 3,
});
const diaries = readdirSync(PERSONA).filter((f) => /^diary_\d{4}-\d{2}-\d{2}\.md$/.test(f)).sort();
eq(diaries.length, 3, 'F3-1 日记数量被压到上限 3 份', diaries.join(','));
ok(!diaries.includes('diary_2026-08-01.md') && !diaries.includes('diary_2026-08-02.md'), 'F3-2 删掉的是最旧的');
ok(diaries.includes(`diary_${D23}.md`), 'F3-3 最近的日记还在');

// ============ G. 主人指令 ============
console.log('\n【G】主人指令：晚点睡 / 现在睡 / 现在起床 / 小睡一下 / 作息');
const replies = [];
const reply = async (s) => { replies.push(String(s)); };
const cmd = async (text, token) => {
  replies.length = 0;
  const sp = text.search(/\s/);
  const c0 = (sp === -1 ? text : text.slice(0, sp)).trim().toLowerCase();
  const args = (sp === -1 ? '' : text.slice(sp + 1)).trim();
  const handled = await S.handleSleepCommand({ bot, cfg, cmd: token || c0, args, rawText: text, reply, now: T(DAY, 22, 0) });
  return { handled, last: replies[replies.length - 1] || '' };
};
reset({ since: T(DAY, 22, 0) });
let g = await cmd('晚点睡 2:30');
eq(g.handled, true, 'G1「晚点睡 2:30」被作息系统接住');
st = S.getSleepState();
const nightKey = dayKeyAfter(DAY, 1);
eq(st.bedOverride?.forDay, nightKey, 'G2 生效到下一晚（2026-09-25）');
eq(hhmm(st.bedOverride.at), '02:30', 'G3 今晚改到 02:30 睡');
ok(g.last.includes('02:30'), 'G4 回执里回了新的睡觉时间', g.last);
g = await cmd('两点睡', '两点睡');
eq(g.handled, true, 'G5「两点睡」也被认（中文时间）');
eq(hhmm(S.getSleepState().bedOverride.at), '02:00', 'G6 中文时间解析成 02:00');
g = await cmd('再玩会儿', '再玩会儿');
eq(g.handled, true, 'G7「再玩会儿」被认');
ok(Math.round((S.getSleepState().bedOverride.at - T(nightKey, 2, 0)) / 60000) === 60, 'G8「再玩会儿」= 在刚才的基础上再推迟 1 小时');
g = await cmd('作息', '作息');
eq(g.handled, true, 'G9「作息」查询可用');
ok(g.last.includes('睡眠债') && g.last.includes('03:00'), 'G10 作息回执包含就寝时间与睡眠债', g.last.replace(/\n/g, ' | '));
g = await cmd('现在睡', '现在睡');
eq(S.getSleepState().state, 'asleep', 'G11「现在睡」→ 立刻睡下');
ok(S.getSleepState().bedOverride === null, 'G12 睡下后清掉临时的"晚点睡"安排');
eq(sent.length, 2, 'G13「现在睡」会在群里道晚安');
g = await cmd('现在起床', '现在起床');
eq(S.getSleepState().state, 'awake', 'G14「现在起床」→ 立刻醒来');
eq(S.getSleepState().history.length, 1, 'G15 起床记进了 history');
g = await cmd('小睡一下', '小睡一下');
eq(S.getSleepState().state, 'napping', 'G16「小睡一下」→ 进入小睡');
ok(S.getSleepState().napMinutes >= 5 && S.getSleepState().napMinutes <= 40, 'G17 小睡时长在 5~40 分钟之间', `${S.getSleepState().napMinutes} 分钟`);
g = await cmd('今天天气怎样');
eq(g.handled, false, 'G18 不是作息指令的话不拦截（交给原有逻辑）');

// ============ H. 边界：关掉作息系统 / 未接管时不在群里播报 ============
console.log('\n【H】边界情况');
const cfgOff = { ...cfg, sleep: { ...cfg.sleep, enabled: false } };
reset({ state: 'asleep', since: T(DAY, 1, 0), plannedWake: T(DAY, 8, 0) });
eq(S.isSleeping(S.getSleepState(), { cfg: cfgOff }), false, 'H1 sleep.enabled=false → 不再算"睡着"');
await S.tickSleep(bot, { now: T(DAY, 3, 0), cfg: cfgOff });
eq(S.getSleepState().state, 'awake', 'H2 关掉作息系统后会自动把她设成清醒（不会永远卡在睡着）');
const cfgSilent = { ...cfg, behavior: { ...cfg.behavior, avatar_active: false } };
reset({ state: 'asleep', since: T(DAY, 1, 0), plannedWake: T(DAY, 8, 0), deepSleepAt: T(DAY, 1, 10), bedDayKey: DAY });
await S.wakeUp('planned', { cfg: cfgSilent, bot, now: T(DAY, 8, 0) });
eq(sent.length, 0, 'H3 未接管值守（avatar_active=false）→ 起床不在群里说话');
reset({ state: 'asleep', since: T(DAY, 1, 0), plannedWake: T(DAY, 8, 0), deepSleepAt: T(DAY, 1, 10), bedDayKey: DAY, lastGreetDay: DAY });
const wH = await S.wakeUp('planned', { cfg, bot, now: T(DAY, 8, 0) });
eq(wH.greeted, 0, 'H4 今天已经打过招呼 → 不再重复打招呼');
reset({ state: 'asleep', since: T(DAY, 23, 0), plannedWake: T(DAY, 6, 0) });
const wH2 = await S.wakeUp('planned', { cfg, bot, now: T(DAY, 3, 0) });
eq(wH2.greeted, 0, 'H5 凌晨 3 点起床 → 不在群里嚷嚷（打招呼时段 5:00~23:59）');

// ============ I. 面板日志内容（这些行在真机上会写进 data/panel_log.txt） ============
console.log('\n【I】面板日志');
const has = (fn) => panelLines.some(fn);
const kinds = {
  睡下: has((l) => l.startsWith('😴')),
  起床: has((l) => l.startsWith('☀')),
  晚安: has((l) => l.includes('睡眠播报（goodnight）')),
  打招呼: has((l) => l.includes('睡眠播报（greet）')),
  睡眠债: has((l) => l.includes('睡眠债')),
  记忆整理: has((l) => l.startsWith('📔')),
};
ok(Object.values(kinds).every(Boolean), 'I1 睡下/起床/晚安/打招呼/睡眠债/记忆整理 都写了面板日志', JSON.stringify(kinds));
console.log(`  面板日志共 ${panelLines.length} 行，样本：`);
for (const l of panelLines.slice(0, 8)) console.log('    · ' + l);

// ============ 收尾 ============
console.log(`\n=== 结果：通过 ${pass} / 失败 ${fail}（共 ${pass + fail} 条断言，假 AI 调用 ${chatCalls} 次）===`);
if (fail) {
  console.log('失败项：');
  for (const f of failures) console.log('  ✘ ' + f);
}
console.log(`测试数据目录：${TMP}`);
try {
  writeFileSync(join(ROOT, 'data', 'tmp', 'sleep_test_report.txt'), OUT.join('\n') + '\n', 'utf8');
  origLog(`（完整报告已写入 data\\tmp\\sleep_test_report.txt，共 ${OUT.length} 行）`);
} catch (e) { origLog('报告落盘失败: ' + e.message); }
process.exit(fail ? 1 : 0);
