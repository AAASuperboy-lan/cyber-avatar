// 群友记忆到底有没有发挥作用？（爸爸 2026-10-01 问的）
//
// 只看代码不算数，这里用**真数据**回答三件事：
//   ① 她在真实群里聊天时，提示词里到底有没有【群友记忆】这一段、里面是谁、多长（直接拼真提示词来看）
//   ② 磁盘上那些 groups\<群号>\<QQ>.md 里写的是什么（是模型归纳过的要点，还是"聊到：…"这种原始兜底）
//   ③ "跨群认人"那层（按 QQ 聚合）里，有多少人同时在多个群出现过
// 全程**只读**（不写任何真记忆文件）。
// 用法：node tools/diag_people_wired.mjs [群号]
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PERSONA = join(ROOT, 'data', 'persona');
const GROUPS = join(PERSONA, 'groups');

const { loadConfig, resetCache } = await import('../src/config.js');
const P = await import('../src/people.js');
const { buildSystemPrompt } = await import('../src/prompt.js');
const { memoryDigest, STORE_LIMITS } = await import('../src/memory_store.js');
resetCache();
const cfg = loadConfig();

const wantGid = process.argv[2] || '';
const gids = (wantGid ? [wantGid] : readdirSync(GROUPS).filter((d) => /^\d{4,}$/.test(d) && statSync(join(GROUPS, d)).isDirectory()));

console.log(`上限（写在代码里）：提示词里【群友记忆】最多 ${STORE_LIMITS.prompt_members} 人 / 每人最多 ${STORE_LIMITS.prompt_member_points} 条 / 这段最多 ${STORE_LIMITS.prompt_member_chars} 字；整个记忆摘要合计 ≤${STORE_LIMITS.prompt_chars} 字\n`);

// ---------- ① 真提示词里有没有 ----------
console.log('===== ① 真提示词里的【群友记忆】（她聊天时真正看到的那一段）=====');
for (const gid of gids) {
  const name = (cfg.groups && cfg.groups[gid] && (cfg.groups[gid].name || cfg.groups[gid].group_name)) || '';
  let prompt = '';
  try { prompt = buildSystemPrompt(gid); } catch (e) { prompt = `（拼提示词失败：${e.message}）`; }
  const seg = (prompt.match(/【群友记忆】[\s\S]*?(?=\n【|\n*$)/) || [''])[0].trim();
  const membersOnDisk = existsSync(join(GROUPS, gid))
    ? readdirSync(join(GROUPS, gid)).filter((f) => /^\d{4,}\.md$/.test(f)).length : 0;
  console.log(`\n── 群 ${gid}${name ? `（${name}）` : ''}：磁盘上 ${membersOnDisk} 份群友档案，提示词里带上 ${seg ? seg.split('\n').length - 1 : 0} 人 ──`);
  console.log(seg ? seg.split('\n').slice(0, 12).join('\n') : '（这一段是空的！）');
}

// ---------- ② 档案里到底写了什么 ----------
console.log('\n\n===== ② 群友档案的内容质量（模型归纳 vs 原始兜底）=====');
let total = 0, modelLike = 0, fallbackLike = 0, empty = 0;
const samples = [];
for (const gid of gids) {
  const dir = join(GROUPS, gid);
  const files = readdirSync(dir).filter((f) => /^\d{4,}\.md$/.test(f));
  for (const f of files) {
    const txt = readFileSync(join(dir, f), 'utf8');
    const pts = txt.split('\n').filter((l) => /^- \d{4}-/.test(l)).map((l) => l.replace(/^- \d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})? ｜\s*/, ''));
    total++;
    if (!pts.length) { empty++; continue; }
    const joined = pts.join('；');
    if (/^(聊到|问过)[：:]/.test(joined)) fallbackLike++; else modelLike++;
    if (samples.length < 6 && pts.length >= 2) samples.push({ gid, qq: f.replace('.md', ''), pts });
  }
}
console.log(`统计：${total} 份档案 → 有实质要点 ${total - empty} 份（其中模型归纳过的 ${modelLike}，只有"聊到：…"这种原始兜底的 ${fallbackLike}），空档案 ${empty} 份`);
for (const s of samples) {
  console.log(`\n  群 ${s.gid} · ${s.qq}：`);
  for (const p of s.pts.slice(0, 6)) console.log(`    · ${p}`);
}

// ---------- ③ 跨群认人 ----------
console.log('\n\n===== ③ 跨群认人：同一个 QQ 在几个群出现过 =====');
const byQq = new Map();
for (const gid of gids) {
  for (const f of readdirSync(join(GROUPS, gid)).filter((x) => /^\d{4,}\.md$/.test(x))) {
    const qq = f.replace('.md', '');
    if (!byQq.has(qq)) byQq.set(qq, []);
    byQq.get(qq).push(gid);
  }
}
const multi = [...byQq.entries()].filter(([, gs]) => gs.length > 1).sort((a, b) => b[1].length - a[1].length);
console.log(`共 ${byQq.size} 个 QQ 有档案；其中 ${multi.length} 个同时在 ≥2 个群出现过（这层就是"跨群认人"的底料）`);
for (const [qq, gs] of multi.slice(0, 8)) console.log(`  ${qq}：出现在 ${gs.length} 个群（${gs.join('、')}）`);

// ---------- ④ 注入的摘要长度（会不会被挤掉）----------
console.log('\n\n===== ④ 记忆摘要在真实群里的实际长度（上限 900 字）=====');
for (const gid of gids) {
  let d = '';
  try { d = memoryDigest(gid); } catch (e) { d = ''; }
  const seg = (d.match(/【群友记忆】[\s\S]*?(?=\n【|$)/) || [''])[0].trim();
  console.log(`  群 ${gid}：整段摘要 ${d.length} 字；其中【群友记忆】${seg ? seg.length : 0} 字 / ${seg ? seg.split('\n').length - 1 : 0} 人`);
}
