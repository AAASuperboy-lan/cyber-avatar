// tools/test_consolidate_days.mjs —— 夜间"记忆整理"到底整理了**哪一天**（离线自测）
// ─────────────────────────────────────────────────────────────────────────────
// 背景（真实事故，2026-09-26 发现）：
//   她的作息是 01:00 睡。原来整理用的 dayKey 是 `sleep.json.bedDayKey` = **就寝时刻所在的那一天**，
//   于是 00:54 触发时窗口 [今天00:00, 明天00:00) 里只有 54 分钟的记录 —— 日记只写了凌晨那点事，
//   然后这一天被标记"已整理"，**白天 01:00~24:00 的几千条消息永远进不了日记 / 每日群记忆 / 群友记忆**。
//   实测现场：09-25 那天 2929 条群聊一直压在 data/logs 里没人管；logs_archive/2026-09-25 只有 00:00~00:34 的 171 条。
//
// 这个自测守住修好后的三条：
//   ① 整理的是"刚过完的那一天"（00:54 就寝 → 前一天）
//   ② **一整天都在窗口里**：同一天 00:30 和 23:50 的发言都进同一个 daily_<那天>.md（这是事故的核心）
//   ③ 补账 + 归档追加：data/logs 里压着的旧日子会被补上；同一天再次归档是**追加**，不覆盖旧内容
//
// 全程离线：临时目录 data/tmp/consoldays、假模型（绝不联网）、假 bot（不发任何 QQ 消息）。
// 跑法：node tools/test_consolidate_days.mjs   （全绿退出码 0，有失败退出码 1）
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'consoldays');
const PERSONA = join(TMP, 'persona');
const LOGS = join(TMP, 'logs');
const ARCHIVE = join(TMP, 'archive');
rmSync(TMP, { recursive: true, force: true });
for (const d of [TMP, PERSONA, LOGS, ARCHIVE]) mkdirSync(d, { recursive: true });

const CFG_PATH = join(TMP, 'config.json');
writeFileSync(CFG_PATH, JSON.stringify({
  owner_qq: '100000001',
  target_qq: '100000000',
  master_qq: '100000000',
  spirit_name: '霄',
  deepseek: { api_key: '' },                 // 🔒 空 key：任何漏掉的真实调用只会报错，绝不会联网
  local_llm: { enabled: false },
  napcat: { self_id: '100000001', ws_url: 'ws://127.0.0.1:3001' },
  behavior: { avatar_active: true },
  agent: { enabled: false },
  groups: {},                                // 没有允许发言的群 → 睡觉播报一句都不会发
  sleep: { enabled: true, bed_time: '01:00', wake_time: '08:00', target_minutes: 420, consolidate_on_night_sleep: true, backlog_limit: 3 },
}, null, 2), 'utf8');
process.env.CYBER_AVATAR_CONFIG = CFG_PATH;
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_TASKS_DIR = PERSONA;
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');

const S = await import(new URL('../src/memory_store.js', import.meta.url).href);
S.setStorePaths({ persona: PERSONA });
try {
  const P = await import(new URL('../src/people.js', import.meta.url).href);
  if (typeof P.setPeoplePaths === 'function') P.setPeoplePaths({ dir: PERSONA });
} catch { /* people.js 没有这个口就跳过 */ }
const SL = await import(new URL('../src/sleep.js', import.meta.url).href);
SL.setSleepPaths({ state: join(TMP, 'sleep.json'), logs: LOGS, archive: ARCHIVE, diary: PERSONA });
SL.setSleepPanelLog(() => { });              // 不污染真实面板日志
SL.setSleepGroupDelay(() => 0);

let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log('  ✔ ' + label); } else { fail++; console.log('  ✘ ' + label); } };
const section = (t) => console.log('\n== ' + t + ' ==');
const rd = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');
const lines = (p) => rd(p).split('\n').filter((s) => s.trim());

const GA = '900000111';        // A 群
const GB = '900000222';        // B 群（跨群隔离）
const QA = '111111111';        // A 群的人
const QB = '222222222';        // B 群的人
const T = (y, m, d, h, mi) => new Date(y, m - 1, d, h, mi, 0, 0).getTime();

// ---- 假模型：日记 → 一句假日记（带上它看到的所有标记）；归档 → 规定的两字段 JSON ----
SL.setSleepChat(async (messages) => {
  const sys = String(messages[0] && messages[0].content || '');
  const body = String(messages[messages.length - 1] && messages[messages.length - 1].content || '');
  const toks = (body.match(/TOK-[A-Z0-9-]+/g) || []);
  if (/夜间记忆归档/.test(sys)) {
    const qq = (body.match(/【QQ (\d+)/) || [])[1] || QA;
    return JSON.stringify({
      daily: {
        summary: '假模型：今天群里就这样',
        events: toks,                                   // 把看到的标记原样写进"今天发生了什么"
        facts: [],
        people: [{ qq, name: '假昵称', text: '他今天在群里挺活跃' }],
      },
      members: { [qq]: ['假模型给的归并要点'] },
    });
  }
  return '（假日记）' + toks.join(' ');
});

// ---- 现场还原：data/logs 里压着 09-24 / 09-25 / 09-26 三天的记录 ----
function rec(gid, t, uid, name, text) {
  return JSON.stringify({ t, ai: false, uid, name, text, self: false, mid: String(Math.floor(t / 1000)) });
}
writeFileSync(join(LOGS, `${GA}.jsonl`), [
  rec(GA, T(2026, 9, 24, 23, 10), QA, '甲', 'TOK-PREV-2310 前一天晚上的话'),
  rec(GA, T(2026, 9, 25, 0, 30), QA, '甲', 'TOK-EARLY-0930 凌晨的话'),
  rec(GA, T(2026, 9, 25, 23, 50), QA, '甲', 'TOK-LATE-2350 深夜的话'),
  rec(GA, T(2026, 9, 26, 0, 40), QA, '甲', 'TOK-TODAY-0040 今天凌晨的话'),
].join('\n') + '\n', 'utf8');
writeFileSync(join(LOGS, `${GB}.jsonl`), [
  rec(GB, T(2026, 9, 25, 12, 0), QB, '乙', 'TOK-G222-1200 别群的话'),
].join('\n') + '\n', 'utf8');
writeFileSync(join(LOGS, 'dm_100000000.jsonl'), [
  rec('dm', T(2026, 9, 25, 21, 0), '100000000', 'A', 'TOK-DM-2100 私聊里的话'),
].join('\n') + '\n', 'utf8');

// ---- ① 选哪一天 ----
section('① 整理的是"刚过完的那一天"');
ok(SL.justEndedDayKey(T(2026, 9, 26, 0, 54)) === '2026-09-25', '00:54 就寝 → 整理的是前一天 2026-09-25（原来是当天）');
ok(SL.justEndedDayKey(T(2026, 9, 26, 4, 30)) === '2026-09-25', '04:30 才睡 → 仍然算前一天 2026-09-25');
ok(SL.justEndedDayKey(T(2026, 9, 26, 23, 0)) === '2026-09-26', '23:00 早睡 → 整理当天 2026-09-26（那天已过 23 小时）');

// ---- 真跑一次夜间入睡（假 bot、没有允许发言的群） ----
const cfg = JSON.parse(rd(CFG_PATH));
const NOW = T(2026, 9, 26, 0, 54);
await SL.sleepNow('night', { cfg, bot: null, now: NOW, silent: true });

// ---- ② 一整天都在窗口里（事故的核心） ----
section('② 同一天 00:30 与 23:50 的发言都进了同一个"每日群记忆"');
const dailyA = join(PERSONA, 'groups', GA, 'daily_2026-09-25.md');
const dailyB = join(PERSONA, 'groups', GB, 'daily_2026-09-25.md');
const dailyPrev = join(PERSONA, 'groups', GA, 'daily_2026-09-24.md');
ok(existsSync(dailyA), `① 每日群记忆文件已生成：groups/${GA}/daily_2026-09-25.md`);
const dA = rd(dailyA);
ok(dA.includes('TOK-EARLY-0930'), '白天凌晨 00:30 的话在里面（TOK-EARLY-0930）');
ok(dA.includes('TOK-LATE-2350'), '深夜 23:50 的话也在里面（TOK-LATE-2350）★ 事故修复的关键');
ok(dA.includes('今天群里发生了什么'), 'daily 文件有「今天群里发生了什么」小节');
ok(dA.includes('今天每个人在群里怎么样'), 'daily 文件有「今天每个人在群里怎么样」小节');

// ---- ③ 原始记录搬进归档，两段都在 ----
section('③ 原始记录归档到 logs_archive/2026-09-25/');
const archA = join(ARCHIVE, '2026-09-25', `${GA}.jsonl`);
ok(existsSync(archA), 'logs_archive/2026-09-25/900000111.jsonl 存在');
const aA = rd(archA);
ok(aA.includes('TOK-EARLY-0930') && aA.includes('TOK-LATE-2350'), '归档文件里 00:30 与 23:50 两段都在');

// ---- ④ data/logs 只留下"不是那天的" ----
section('④ data/logs 里的当天记录被搬走，别的日子一条不丢');
const liveA = lines(join(LOGS, `${GA}.jsonl`));
ok(liveA.length === 1 && liveA[0].includes('TOK-TODAY-0040'), '09-25 与 09-24 的记录都搬走了，只剩 09-26 那条（TOK-TODAY-0040）');
ok(!existsSync(join(ARCHIVE, '2026-09-25', 'dm_100000000.jsonl')) || rd(join(ARCHIVE, '2026-09-25', 'dm_100000000.jsonl')).includes('TOK-DM-2100'),
  '私聊记录照常进归档（日记里也看得到），但**不进**任何群的档案');

// ---- ⑤ 跨群零泄漏 ----
section('⑤ 跨群零泄漏');
ok(!dA.includes('TOK-G222-1200'), 'A 群的每日记忆里搜不到 B 群的话（TOK-G222-1200）');
const dB = rd(dailyB);
ok(dB.includes('TOK-G222-1200') && !dB.includes('TOK-EARLY-0930'), 'B 群的每日记忆只有 B 群自己的内容');
ok(!rd(join(PERSONA, 'groups', GA, 'daily_2026-09-25.md')).includes('222222222'), 'A 群的 daily 里没有 B 群群友的 QQ');

// ---- ⑥ 补账 ----
section('⑥ 补账：data/logs 里压着的旧日子会被补上');
ok(existsSync(dailyPrev), '09-24 也补出了 groups/900000111/daily_2026-09-24.md');
ok(rd(dailyPrev).includes('TOK-PREV-2310'), '09-24 的每日群记忆里有那天晚上的话（TOK-PREV-2310）');
const st = JSON.parse(rd(join(TMP, 'sleep.json')) || '{}');
ok(!!(st.consolidated && st.consolidated['2026-09-25']), 'sleep.json 记下 2026-09-25 已整理');
ok(!(st.backlogTried && st.backlogTried['2026-09-24']), '补成功的日子不会留在 backlogTried（不会夜夜空转）');

// ---- ⑦ 同一天再次归档 = 追加，不覆盖 ----
section('⑦ 同一天再次归档：追加而不是覆盖');
const before = rd(archA);
writeFileSync(join(LOGS, `${GA}.jsonl`), rd(join(LOGS, `${GA}.jsonl`)) +
  rec(GA, T(2026, 9, 25, 9, 15), QA, '甲', 'TOK-REPLAY-0915 补回来的一条') + '\n', 'utf8');
await SL.consolidateDailyMemory(null, {
  cfg, now: NOW, dayKey: '2026-09-25', flag: false,
  logsDir: LOGS, archiveRoot: ARCHIVE, diaryDir: PERSONA, peopleDir: PERSONA,
});
const after = rd(archA);
ok(after.includes('TOK-EARLY-0930') && after.includes('TOK-LATE-2350'), '上一次归档的两段内容还在（没被覆盖）★');
ok(after.includes('TOK-REPLAY-0915'), '新补的那条也进去了');
ok(after.length > before.length, `归档文件是追加变大的（${before.length} → ${after.length} 字节）`);
ok(rd(dailyA).includes('TOK-REPLAY-0915'), '每日群记忆同步更新到那条新记录');

// ---- ⑧ 日记 ----
section('⑧ 日记落在"刚过完的那一天"');
const diary = join(PERSONA, 'diary_2026-09-25.md');
ok(existsSync(diary), 'diary_2026-09-25.md 存在（不是 diary_2026-09-26.md）');
const dd = rd(diary);
ok(/TOK-(EARLY-0930|LATE-2350|REPLAY-0915)/.test(dd), '日记正文里确实有那天群里的内容（⑦ 重跑过一次，所以是当天最后一次的内容）');
ok(!dd.includes('TOK-TODAY-0040'), '日记里没有第二天凌晨的内容（日期没错位）');
ok(!existsSync(join(PERSONA, 'diary_2026-09-26.md')), '没有提前给"还没过完的那一天"写日记（09-26 留到下次夜里整理）');

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
