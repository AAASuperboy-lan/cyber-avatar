// 把群友档案还原回"我重做 09-30 记忆之前"的状态（2026-10-01 事故修复）
//
// 爸爸发现："这对群友记忆怎么就一天啊" → 查证结果：
//   我今天为了重做 09-30 的记忆跑了 4 次归档，每次都用
//   `mergeEntryList([], 模型给的要点, 20)` 覆盖写 —— 两个后果：
//     ① 所有条目的日期被改写成"重跑那一刻" → 档案看上去只有一天；
//     ② 模型没提到的旧条目整份丢掉 → 353 份档案的要点从 **2687 条掉到 2058 条（少 629 条）**，
//        覆盖多天的档案从 233 份掉到 117 份。
//   逻辑已经修好（沿用旧日期 + 没覆盖到的旧条目补回来 + 覆盖率裁剪），
//   这里再把**被压掉的内容**从当时的备份还原回来（只还原 <QQ>.md 群友档案，
//   daily_<日期>.md / group.md 保持现在这份更好的版本）。
//
// 用法：node tools/restore_member_archives.mjs [备份目录]
//   不带参数 → 自动找 data/tmp/mem_backup_2026-09-30_* 里**最早**的那个
//   --dry 只看会改什么，不写
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PERSONA = join(ROOT, 'data', 'persona');
const TMP = join(ROOT, 'data', 'tmp');
const DRY = process.argv.includes('--dry');
const HEADERS_ONLY = process.argv.includes('--headers-only');

// ---------- 只刷文件头（把"覆盖 N 天（最早 …）"补上；正文一行不动，零风险）----------
if (HEADERS_ONLY) {
  const GDIR = join(PERSONA, 'groups');
  let n = 0, changed = 0;
  for (const gid of readdirSync(GDIR)) {
    const dir = join(GDIR, gid);
    let files = [];
    try { files = readdirSync(dir).filter((f) => /^\d{4,}\.md$/.test(f)); } catch { continue; }
    for (const f of files) {
      const p = join(dir, f);
      const txt = readFileSync(p, 'utf8');
      const dates = [...txt.matchAll(/^- (\d{4}-\d{2}-\d{2})/gm)].map((m) => m[1]).sort();
      if (!dates.length) continue;
      const days = new Set(dates).size;
      const span = `｜覆盖 ${days} 天（最早 ${dates[0]}）`;
      const lines = txt.split('\n');
      const i = lines.findIndex((l) => l.startsWith('> 女儿自己写的'));
      if (i < 0) continue;
      n++;
      if (lines[i].includes('覆盖')) continue;
      lines[i] = lines[i].replace(/（上限 \d+）/, (m) => `${m}${span}`);
      // 顺手把说明行换成新版说法（正文条目一个字节不动）
      const j = lines.findIndex((l) => l.includes('新的在上'));
      if (j >= 0) lines[j] = '> 新的在上；同一条事实**沿用第一次记下的日期**（不会因为每晚重写就变成"今天"），有新情况会**更新旧条目**。';
      if (!DRY) writeFileSync(p, lines.join('\n'), 'utf8');
      changed++;
    }
  }
  console.log(`扫描 ${n} 份群友档案；${DRY ? '会补' : '已补'}「覆盖 N 天」的 ${changed} 份（正文一行没动）`);
  process.exit(0);
}

let backupRoot = process.argv.slice(2).find((a) => !a.startsWith('--'));
if (!backupRoot) {
  const cands = readdirSync(TMP)
    .filter((d) => d.startsWith('mem_backup_2026-09-30_'))
    .sort();                                    // 目录名带时间戳 → 排序后第一个就是最早的
  if (!cands.length) { console.error('❌ 找不到 data/tmp/mem_backup_2026-09-30_* 备份'); process.exit(1); }
  backupRoot = join(TMP, cands[0]);
}
const bkGroups = join(backupRoot, 'groups');
if (!existsSync(bkGroups)) { console.error('❌ 备份里没有 groups/：' + bkGroups); process.exit(1); }
console.log(`备份：${backupRoot}`);
console.log(DRY ? '（--dry：只看会改什么，不写文件）\n' : '');

// 先给"现在这份"也留个备份，万一还想回去
const safe = join(TMP, `member_before_restore_${new Date().toISOString().replace(/[:.]/g, '-')}`);
if (!DRY) {
  for (const gid of readdirSync(join(PERSONA, 'groups'))) {
    const src = join(PERSONA, 'groups', gid);
    const md = readdirSync(src).filter((f) => /^\d{4,}\.md$/.test(f));
    if (!md.length) continue;
    mkdirSync(join(safe, gid), { recursive: true });
    for (const f of md) cpSync(join(src, f), join(safe, gid, f));
  }
  console.log(`（现在这份档案也留了一份：${safe}）\n`);
}

const stat = (txt) => {
  const dates = [...txt.matchAll(/^- (\d{4}-\d{2}-\d{2})/gm)].map((m) => m[1]);
  return { n: dates.length, days: new Set(dates).size };
};
let restored = 0, gainEntries = 0, gainDays = 0, same = 0;
for (const gid of readdirSync(bkGroups)) {
  const srcDir = join(bkGroups, gid);
  let st;
  try { if (!statSync(srcDir).isDirectory()) continue; } catch { continue; }
  const dstDir = join(PERSONA, 'groups', gid);
  mkdirSync(dstDir, { recursive: true });
  for (const f of readdirSync(srcDir)) {
    if (!/^\d{4,}\.md$/.test(f)) continue;                 // 只还原群友档案
    const src = join(srcDir, f), dst = join(dstDir, f);
    const b = stat(readFileSync(src, 'utf8'));
    const a = existsSync(dst) ? stat(readFileSync(dst, 'utf8')) : { n: 0, days: 0 };
    if (b.n === a.n && b.days === a.days) { same++; continue; }
    if (!DRY) cpSync(src, dst);
    restored++;
    gainEntries += Math.max(0, b.n - a.n);
    gainDays += Math.max(0, b.days - a.days);
    if (restored <= 6) console.log(`  群 ${gid} · ${f.replace('.md', '')}：${a.n} 条/${a.days} 天 → ${b.n} 条/${b.days} 天`);
  }
}
console.log(`\n${DRY ? '会还原' : '已还原'} ${restored} 份档案（内容一致跳过 ${same} 份）；` +
  `找回要点 ${gainEntries} 条、多覆盖 ${gainDays} 个"天"`);
console.log(DRY ? '（加 --dry 之外再跑一次才真的写）' : '完成。要退回：把上面那份 member_before_restore_* 拷回 data/persona/groups/ 即可。');

// 顺手重建 people.md 派生清单（它跟档案是同源的）
if (!DRY) {
  const { setStorePaths, rebuildMemberIndex } = await import('../src/memory_store.js');
  setStorePaths({ persona: PERSONA });
  let n = 0;
  for (const gid of readdirSync(join(PERSONA, 'groups'))) {
    try { rebuildMemberIndex(gid); n++; } catch { /* 没有档案的群会跳过 */ }
  }
  console.log(`people.md 派生清单已重建（${n} 个群）`);
}
