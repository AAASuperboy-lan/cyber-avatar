#!/usr/bin/env node
// 🩹 修复"群友档案只剩一天"：从**每日群记忆**里把每个人每天的那一条捞回来，补进他的档案。
// ─────────────────────────────────────────────────────────────
// 背景（爸爸 2026-10-11："记忆页我看不到以前的记忆 / 对群友性格的应该要结合以前的记忆"）：
//   白天那条"熟人备忘压缩"路径原来是**硬截断 60 条**，活跃群友一天就说满 → 前几天的要点当天被挤掉。
//   实测：`groups/100000002/100000021.md` 头写着「共 60 条要点（上限 60）｜覆盖 1 天（最早 2026-10-11）」。
//   要点本身**丢了**，但同一天的内容还在别处：`daily_<日期>.md` 的「今天每个人在群里怎么样」里有每个人一句。
//   这个工具就用它把"跨天"补回来：每个人每天补 1 条（带**当天日期**、标 [日结]），不调用任何模型。
//
// 用法：
//   node tools/repair_member_history.mjs --dry        # 只看会改什么（默认就是 dry）
//   node tools/repair_member_history.mjs --apply      # 真写（先自动备份 data/persona）
//   node tools/repair_member_history.mjs --apply --gid 100000002   # 只修一个群
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PERSONA = join(ROOT, 'data', 'persona');
const GROUPS = join(PERSONA, 'groups');
const apply = process.argv.includes('--apply');
const onlyGid = (() => { const i = process.argv.indexOf('--gid'); return i >= 0 ? String(process.argv[i + 1] || '') : ''; })();

const S = await import(new URL('../src/memory_store.js', import.meta.url).href);
S.setStorePaths({ persona: PERSONA });

/** 解析一份 daily_<日期>.md：拿「今天每个人在群里怎么样」小节里 "名字(QQ)：一句话" */
function parseDailyPeople(text) {
  const out = [];
  // ⚠ 文件**开头那句简介**里也有"今天每个人在群里怎么样"这几个字（实测第一次就撞上它 → 一条都没解析出来），
  //   所以必须认**二级标题**那一行，不是随便 indexOf。
  const m2 = String(text).match(/^##\s*今天每个人在群里怎么样\s*$([\s\S]*?)(?=^##\s|\Z)/m);
  const body = m2 ? m2[1] : '';
  for (const line of body.split('\n')) {
    const m = line.match(/^-\s*(.+?)\((\d{5,})\)\s*[：:]\s*(.+)$/);
    if (!m) continue;
    const text2 = m[3].replace(/\s+/g, ' ').trim();
    if (text2.length < 4) continue;
    out.push({ name: m[1].trim(), qq: m[2], text: text2 });
  }
  return out;
}

const gids = readdirSync(GROUPS).filter((g) => statSync(join(GROUPS, g)).isDirectory() && (!onlyGid || g === onlyGid));
let backup = '';
if (apply) {
  backup = join(ROOT, 'data', `persona_backup_repair_${new Date().toISOString().slice(0, 16).replace(/[:T-]/g, '')}`);
  cpSync(PERSONA, backup, { recursive: true });
  console.log('先备份 → ' + backup);
}

let touchedPeople = 0, addedPoints = 0, dayGain = 0;
const report = [];
for (const gid of gids) {
  const dir = join(GROUPS, gid);
  const dailies = readdirSync(dir).filter((f) => /^daily_\d{4}-\d{2}-\d{2}\.md$/.test(f)).sort();
  if (!dailies.length) continue;
  // 每人每天一条
  const perDay = new Map();                            // qq -> [{date, name, text}]
  for (const f of dailies) {
    const date = f.replace(/daily_|\.md/g, '');
    for (const p of parseDailyPeople(readFileSync(join(dir, f), 'utf8'))) {
      const arr = perDay.get(p.qq) || [];
      if (!arr.some((x) => x.date === date)) arr.push({ date, name: p.name, text: p.text });
      perDay.set(p.qq, arr);
    }
  }
  for (const [qq, rows] of perDay) {
    const cur = S.readMember(gid, qq);
    if (!cur.entries.length) continue;                 // 只有已有档案的人才补（她认得的人）
    const beforeDays = new Set(cur.entries.filter((e) => e.tag !== '印象').map((e) => S.fmtTime(e.ts).slice(0, 10))).size;
    const incoming = [];
    for (const r of rows) {
      const ts = S.parseStamp(`${r.date} 23:00:00`) || Date.now();
      const line = `那天在群里：${r.text}`;
      if (cur.entries.some((e) => S.sameFact(e.text, line))) continue;
      if (incoming.some((e) => S.sameFact(e.text, line))) continue;
      incoming.push({ ts, tag: '日结', text: line });
    }
    if (!incoming.length) continue;
    const merged = S.keepRecentWithoutLosingInfo(
      S.mergeEntryList(cur.entries, incoming, S.STORE_LIMITS.member_entries + 60),
      S.STORE_LIMITS.member_entries,
    );
    const afterDays = new Set(merged.filter((e) => e.tag !== '印象').map((e) => S.fmtTime(e.ts).slice(0, 10))).size;
    touchedPeople++;
    addedPoints += incoming.length;
    dayGain += Math.max(0, afterDays - beforeDays);
    if (report.length < 12) report.push(`  ${gid}/${qq}（${cur.name || ''}）：覆盖 ${beforeDays} 天 → ${afterDays} 天，补 ${incoming.length} 条`);
    if (apply) S.writeMember(gid, qq, { name: cur.name, entries: merged, now: Date.now() });
  }
  if (apply) S.rebuildMemberIndex(gid, Date.now());
}

console.log('\n补历史结果：');
for (const r of report) console.log(r);
if (touchedPeople > 12) console.log(`  …（还有 ${touchedPeople - 12} 人）`);
console.log(`\n涉及 ${touchedPeople} 人，补进 ${addedPoints} 条"日结"要点，覆盖天数合计 +${dayGain} 天`);
console.log(apply ? '✔ 已写入（原始 persona 已备份）' : '（dry run：什么都没写；要真写加 --apply）');
