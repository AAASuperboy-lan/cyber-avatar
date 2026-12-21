// 重做某一天的记忆（爸爸 2026-10-01：昨天那份"每日总结/日记"是坏的，重跑一遍给他看）
//
// 为什么需要它：2026-09-30 夜里那次归档因为"孤立代理项 → DeepSeek 400 + 兜底模型被删（404）"
// 整晚退化：① 每日群记忆"今天的事 0 条"，日记只写了一个群，群记忆里还长出一条垃圾。
// 现在根因修好了，用**当天归档下来的原始日志**（data/logs_archive/<day>/*.jsonl）重跑一遍新流程。
//
// 安全性：
//   · 先把 data/persona/diary_<day>.md、data/persona/groups/**（daily_<day>.md / group.md / <QQ>.md）
//     备份到 data/tmp/mem_backup_<day>_<时间戳>/，出问题可以整个拷回来；
//   · 待整理的日志是**拷贝**到临时目录再喂进去（归档动作只作用于那份拷贝，真日志不动）；
//   · 不碰 sleep.json 的"整理中"标记（flag:false）。
// 用法：node tools/redo_day_memory.mjs 2026-09-30 [--clean-placeholder]
import { cpSync, existsSync, mkdirSync, readdirSync, copyFileSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DAY = (process.argv[2] || '').trim();
if (!/^\d{4}-\d{2}-\d{2}$/.test(DAY)) {
  console.error('用法：node tools/redo_day_memory.mjs 2026-09-30 [--clean-placeholder]');
  process.exit(2);
}
const CLEAN = process.argv.includes('--clean-placeholder');

const PERSONA = join(ROOT, 'data', 'persona');
const ARCHIVE = join(ROOT, 'data', 'logs_archive', DAY);
const TMP = join(ROOT, 'data', 'tmp', `redo_${DAY}`);
const BACKUP = join(ROOT, 'data', 'tmp', `mem_backup_${DAY}_${new Date().toISOString().replace(/[:.]/g, '-')}`);

if (!existsSync(ARCHIVE)) { console.error(`❌ 找不到 ${ARCHIVE}（这一天没有归档日志，没法重做）`); process.exit(1); }

// ---------- 1) 备份 ----------
mkdirSync(BACKUP, { recursive: true });
let backed = 0;
try {
  const diary = join(PERSONA, `diary_${DAY}.md`);
  if (existsSync(diary)) { copyFileSync(diary, join(BACKUP, `diary_${DAY}.md`)); backed++; }
  const groupsDir = join(PERSONA, 'groups');
  if (existsSync(groupsDir)) {
    for (const gid of readdirSync(groupsDir)) {
      const gdir = join(groupsDir, gid);
      try { if (!statSync(gdir).isDirectory()) continue; } catch { continue; }
      const out = join(BACKUP, 'groups', gid);
      mkdirSync(out, { recursive: true });
      for (const f of readdirSync(gdir)) {
        if (f === `daily_${DAY}.md` || f === 'group.md' || /^\d{4,}\.md$/.test(f) || f === 'people.md') {
          copyFileSync(join(gdir, f), join(out, f));
          backed++;
        }
      }
    }
  }
} catch (e) { console.error('备份失败：' + e.message); process.exit(1); }
console.log(`✅ 已备份 ${backed} 个记忆文件 → ${BACKUP}`);

// ---------- 2) 清掉旧流程漏下来的占位垃圾（group.md 里的「（今天没有新见到的）」）----------
if (CLEAN) {
  let cleaned = 0;
  const groupsDir = join(PERSONA, 'groups');
  for (const gid of (existsSync(groupsDir) ? readdirSync(groupsDir) : [])) {
    const f = join(groupsDir, gid, 'group.md');
    if (!existsSync(f)) continue;
    const lines = readFileSync(f, 'utf8').split('\n');
    const kept = lines.filter((l) => !/（今天没有新见到的）|（今天没有值得记下来的事）|（今天没记下谁）/.test(l));
    if (kept.length !== lines.length) {
      writeFileSync(f, kept.join('\n'), 'utf8');
      cleaned += lines.length - kept.length;
      console.log(`   🧹 群 ${gid} 的群记忆清掉 ${lines.length - kept.length} 行占位垃圾`);
    }
  }
  console.log(`🧹 共清掉 ${cleaned} 行`);
}

// ---------- 3) 把当天的归档日志拷进临时 logs，按新流程重跑 ----------
rmSync(TMP, { recursive: true, force: true });
const logsDir = join(TMP, 'logs');
mkdirSync(logsDir, { recursive: true });
let copied = 0;
for (const f of readdirSync(ARCHIVE)) {
  if (!f.endsWith('.jsonl')) continue;
  copyFileSync(join(ARCHIVE, f), join(logsDir, f));
  copied++;
}
console.log(`📥 拷了 ${copied} 份当天的日志到临时目录，开始重跑（真日志不动）…\n`);

const { setSleepPaths, consolidateDailyMemory } = await import('../src/sleep.js');
setSleepPaths({ logs: logsDir, archive: join(TMP, 'archive'), diary: PERSONA });

const dayStart = new Date(`${DAY}T00:00:00+08:00`).getTime();
const res = await consolidateDailyMemory(null, {
  dayKey: DAY,
  now: dayStart + 86400000 + 15 * 60 * 1000,      // 当作"第二天凌晨"跑的
  flag: false,                                     // 不碰真 sleep.json
});

console.log(`\n===== 重跑完成（${DAY}）=====`);
console.log(`当天记录 ${res.total} 条 / 保留要点 ${res.kept} / 丢弃 ${res.dropped}`);
console.log(`日记：${res.diaryPath}`);
const diaryTxt = existsSync(res.diaryPath) ? readFileSync(res.diaryPath, 'utf8') : '';
const heads = diaryTxt.split('\n').filter((l) => /^#{1,6}\s*群\s*\d+/.test(l)).map((l) => l.trim());
console.log(`日记里的群分节（${heads.length} 个）：\n  ${heads.join('\n  ')}`);
console.log('各群当日记忆：');
for (const gid of Object.keys(res.archive || {})) {
  const f = join(PERSONA, 'groups', gid, `daily_${DAY}.md`);
  const ok = existsSync(f);
  console.log(`  群 ${gid}：${ok ? `${statSync(f).size} 字节` : '❌ 没写出来'}` +
    (ok ? `（事 ${res.archive[gid].dailyEvents} / 群规梗 ${res.archive[gid].dailyFacts} / 人物 ${res.archive[gid].dailyPeople}${res.archive[gid].quiet ? ' · 今天安静' : ''}）` : ''));
}
console.log(`任务日志：${res.tasks.length ? res.tasks.join(' ／ ') : '（当天没有任务）'}`);
console.log(`\n备份在：${BACKUP}`);
console.log(`要还原：把备份里的 diary_${DAY}.md 和 groups\\ 拷回 ${PERSONA}`);
