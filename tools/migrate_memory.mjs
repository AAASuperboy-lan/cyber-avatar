// tools/migrate_memory.mjs —— 把老的"记忆"文件**无损**迁进新的结构化存储
// ─────────────────────────────────────────────────────────────────────────────
// 老结构（散在 data/persona/ 下，三套各写各的）：
//   people_<群号>.md    每人一行、最多 3 条要点的 Markdown 表格
//   memory_<群号>.md    群级流水行（- 时间：… / - [群友] 谁：…（日期））
//   memory.md           全局流水行
// 新结构（**只留这一套**，见 src/memory_store.js）：
//   data/persona/groups/<群号>/<QQ>.md    群友档案（≤20 条，带时间）
//   data/persona/groups/<群号>/group.md   群级记忆（群规/黑话/梗/重要事件）
//   data/persona/groups/<群号>/people.md  派生清单（自动生成，只读）
//   data/persona/global.md                全局记忆（只放与具体群无关的内容）
//
// 特性：
//   · **无损**：老文件里的每一行都会变成新结构里的一条（内容一个字不丢）
//   · **幂等**：老文件已经迁走后再跑，什么都不改（第二次结果与第一次一致）
//   · **迁移前备份**：老文件先原样复制到 data/persona/.migrate_backup/，再搬走
//   · 可重复执行：机器人重启后如果又冒出老文件（老版本进程在写），再跑一次即可
//
// 跑法：
//   node tools/migrate_memory.mjs                 # 迁移真实的 data/persona
//   node tools/migrate_memory.mjs --dry-run       # 只看会迁什么，不动文件
//   node tools/migrate_memory.mjs --dir <目录>    # 迁到指定的 persona 目录（自测用）
//   node tools/migrate_memory.mjs --verify-twice  # 顺带验证幂等（跑两次结果一致）
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import * as S from '../src/memory_store.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---------------- 参数 ----------------
const argv = process.argv.slice(2);
function argOf(name) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : '';
}
const DIR = resolve(ROOT, argOf('--dir') || join('data', 'persona'));
const DRY = argv.includes('--dry-run');
const VERIFY_TWICE = argv.includes('--verify-twice');
const KEEP = argv.includes('--keep-legacy');

S.setStorePaths({ persona: DIR });
const OUT = [];
const say = (s = '') => { OUT.push(s); console.log(s); };

// ---------------- 统计工具 ----------------
function countLegacy() {
  const legacy = S.legacyFiles();
  let peopleRows = 0, groupLines = 0, globalLines = 0;
  const files = [];
  for (const f of legacy.people) {
    const txt = readFileSync(f, 'utf8');
    const rows = txt.split('\n').filter((l) => /^\|\s*(.*?)\s*\|\s*\d{4,}\s*\|/.test(l)).length;
    const points = txt.split('\n')
      .filter((l) => /^\|\s*(.*?)\s*\|\s*\d{4,}\s*\|/.test(l))
      .reduce((a, l) => a + (l.split('|')[4] || '').split('；').map((s) => s.trim()).filter(Boolean).length, 0);
    peopleRows += rows;
    files.push({ kind: 'people', file: f.split(/[\\/]/).pop(), rows, points });
  }
  for (const f of legacy.groups) {
    const n = readFileSync(f, 'utf8').split('\n').filter((l) => l.trim().startsWith('-')).length;
    groupLines += n;
    files.push({ kind: 'group', file: f.split(/[\\/]/).pop(), rows: n });
  }
  for (const f of legacy.global) {
    const n = readFileSync(f, 'utf8').split('\n').filter((l) => l.trim().startsWith('-')).length;
    globalLines += n;
    files.push({ kind: 'global', file: f.split(/[\\/]/).pop(), rows: n });
  }
  return { files, peopleRows, groupLines, globalLines, count: files.length };
}

function countNew() {
  const res = { groups: 0, members: 0, memberEntries: 0, groupEntries: 0, globalEntries: 0, list: [] };
  for (const gid of S.listGroupIds({ cache: false })) {
    const gm = S.readGroupMemory(gid);
    let members = 0, entries = 0;
    for (const m of S.listMembers(gid, { cache: false })) {
      const full = S.readMember(gid, m.qq);
      members++;
      entries += full.entries.length;
    }
    res.groups++;
    res.members += members;
    res.memberEntries += entries;
    res.groupEntries += gm.entries.length;
    res.list.push({ gid, members, memberEntries: entries, groupEntries: gm.entries.length });
  }
  res.globalEntries = S.readGlobalMemory().entries.length;
  return res;
}

/** 整棵 persona 树的指纹（用于验证幂等） */
function treeHash() {
  const parts = [];
  const walk = (dir, depth) => {
    if (depth > 4) return;
    let names = [];
    try { names = readdirSync(dir).sort(); } catch { return; }
    for (const n of names) {
      const p = join(dir, n);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) { parts.push(`D ${relative(DIR, p)}`); walk(p, depth + 1); }
      else { parts.push(`F ${relative(DIR, p)} ${createHash('sha1').update(readFileSync(p)).digest('hex')}`); }
    }
  };
  walk(DIR, 0);
  return createHash('sha1').update(parts.join('\n')).digest('hex');
}

// ---------------- 干活 ----------------
say('=== 记忆迁移：老结构 → 新结构（data/persona/groups/ + global.md） ===');
say(`目标目录：${DIR}`);
say(`模式：${DRY ? '只看不动（--dry-run）' : '真迁移'}${KEEP ? '（保留老文件）' : ''}`);
say('');

const before = countLegacy();
const beforeNew = countNew();
say(`【迁移前】老文件 ${before.count} 个：people 表 ${before.peopleRows} 人 / 群级行 ${before.groupLines} 行 / 全局行 ${before.globalLines} 行`);
for (const f of before.files) {
  say(`  · ${f.file}（${f.kind}）：${f.rows} 行${f.points != null ? ` / ${f.points} 条要点` : ''}`);
}
say(`【迁移前】新结构已有：群 ${beforeNew.groups} 个 / 群友 ${beforeNew.members} 人（${beforeNew.memberEntries} 条）/ 群级 ${beforeNew.groupEntries} 条 / 全局 ${beforeNew.globalEntries} 条`);
say('');

if (!before.count) {
  say('没有发现老文件 —— 没什么要迁的（结构已经只有一套）。');
  say(`【当前新结构】群 ${beforeNew.groups} 个 / 群友 ${beforeNew.members} 人（${beforeNew.memberEntries} 条）/ 群级 ${beforeNew.groupEntries} 条 / 全局 ${beforeNew.globalEntries} 条`);
  for (const g of beforeNew.list) say(`  · 群 ${g.gid}：群友 ${g.members} 人（${g.memberEntries} 条）/ 群级 ${g.groupEntries} 条`);
  writeReport();
  process.exit(0);
}

if (DRY) {
  say('（--dry-run：下面这些会被迁移，但没有真的动文件）');
  say('  备份目录：' + join(DIR, '.migrate_backup'));
  for (const f of before.files) say(`  → ${f.file}（${f.rows} 行）`);
  writeReport();
  process.exit(0);
}

const hashBefore = VERIFY_TWICE ? treeHash() : '';
const t0 = Date.now();
const r = S.migrateLegacy({ remove: !KEEP });
const ms = Date.now() - t0;
const hashAfter1 = VERIFY_TWICE ? treeHash() : '';

say(`【迁移结果】用时 ${ms}ms`);
say(`  · 老文件备份到：${r.backupDir}（${r.files} 个）`);
say(`  · 群：${r.groups} 个`);
say(`  · 群友档案：${r.members} 人（合计 ${r.memberEntries} 条要点）`);
say(`  · 群级记忆：新增/归并 ${r.groupEntries} 条`);
say(`  · 全局记忆：新增/归并 ${r.globalEntries} 条`);
if (r.skipped.length) { say('  · ⚠ 有跳过项：'); for (const s of r.skipped) say('      ' + s); }
for (const d of r.details) say(`  · ${d}`);
say('');

const after = countNew();
say(`【迁移后】新结构：群 ${after.groups} 个 / 群友 ${after.members} 人（${after.memberEntries} 条）/ 群级 ${after.groupEntries} 条 / 全局 ${after.globalEntries} 条`);
for (const g of after.list) say(`  · 群 ${g.gid}：群友 ${g.members} 人（${g.memberEntries} 条）/ 群级 ${g.groupEntries} 条`);
say('');

// 条数前后对比（老结构每一行都要在新结构里有落点）
const legacyTotal = before.peopleRows + before.groupLines + before.globalLines;
const newTotal = after.memberEntries + after.groupEntries + after.globalEntries;
say(`【条数前后对比】老结构 ${legacyTotal} 条（群友行 ${before.peopleRows} + 群级行 ${before.groupLines} + 全局行 ${before.globalLines}）`);
say(`                新结构 ${newTotal} 条（群友要点 ${after.memberEntries} + 群级 ${after.groupEntries} + 全局 ${after.globalEntries}）`);
say(`                → 新 ≥ 老：${newTotal >= legacyTotal ? '✔ 没有丢' : '✘ 可能丢了，去看 .migrate_backup'}` +
  `（新结构含迁移前就已有的 ${beforeNew.memberEntries + beforeNew.groupEntries + beforeNew.globalEntries} 条）`);

if (VERIFY_TWICE) {
  const r2 = S.migrateLegacy({ remove: !KEEP });
  const hashAfter2 = treeHash();
  say('');
  say(`【幂等验证】第二次执行：老文件 ${r2.files} 个、改动 ${r2.groups + r2.members + r2.groupEntries + r2.globalEntries} 项`);
  say(`           第一次迁完：${hashAfter1.slice(0, 12)}…   第二次迁完：${hashAfter2.slice(0, 12)}…   → 幂等=${hashAfter1 === hashAfter2}`);
  say(`           （迁移本身当然会改内容：迁移前 ${hashBefore.slice(0, 12)}… 与迁完后不同是正常的）`);
}

writeReport();
process.exit(0);

function writeReport() {
  try {
    const out = join(ROOT, 'data', 'tmp', 'migrate_memory_report.txt');
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, OUT.join('\n') + '\n', 'utf8');
    say(`（报告已写入 ${relative(ROOT, out)}）`);
  } catch { /* 报告写不了不影响迁移 */ }
}
