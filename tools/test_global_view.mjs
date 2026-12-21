// 全局视野自测（2026-09-29 爸爸要的）
//   「记忆部分改为全局记忆，同时知道关于所有群聊的消息·记忆和群友。现在区分人应该用 QQ 号，
//     但是在聊天中只会提到该群友的昵称，这样子可以跨群认人。同时保留为每个群创建单独的群记忆
//     和当日总记忆的功能。」
// 这个自测守住：
//   ① 同一个 QQ 号在多个群的档案会被**并成一个人**（昵称按群分别记着 → 跨群认人）
//   ② 每个群的群级记忆 / 每日记忆照旧各写各的（这里只读不动）
//   ③ 提示词里真的注入了【全局视野】，而且写着"认得人 ≠ 能把别群的事说出来"
//   ④ 顺手生成的 data/persona/people_index.md（按 QQ 聚合的人物索引）内容对得上
// 用法：node tools/test_global_view.mjs
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'globalview');
const PERSONA = join(TMP, 'persona');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(PERSONA, { recursive: true });

const QQ_A = '123456789';   // 在两个群里都出现的人
const QQ_B = '987654321';
const G1 = '900000111';
const G2 = '900000222';

function writeGroup(gid, name) {
  const dir = join(PERSONA, 'groups', gid);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'group.md'), [
    `# 群 ${gid} 的群级记忆（群规 / 黑话 / 梗 / 重要事件）`,
    '',
    `> 霄自己攒的（夜间记忆归档 + 她随口记，可人工修正）｜更新于 2026-09-29 01:00:00｜共 2 条（上限 60）`,
    '> **只属于本群**：别的群的任何人、任何事都不会写进这个文件。',
    '',
    `- ${name}的群规：晚上不许刷屏`,
  ].join('\n'), 'utf8');
  writeFileSync(join(dir, 'daily_2026-09-28.md'), [
    `# 群 ${gid} · 2026-09-28 每日群记忆（① 按天按群）`,
    '',
    `> 霄自己写的（夜间记忆归档，可人工修正）｜更新于 2026-09-29 01:00:00｜今天的事 2 条 · 群规/黑话/梗 1 条 · 今日人物 3 人`,
    '',
    '## 今天群里发生了什么',
    `- ${name}今天在聊 ${gid === G1 ? '黑神话悟空攻略' : '虚拟主播'}`,
    `- ${name}有人问了个数学题`,
  ].join('\n'), 'utf8');
  // 群友档案（按 QQ 命名 —— 这就是"用 QQ 号区分人"）
  writeFileSync(join(dir, `${QQ_A}.md`), [
    `# 群友档案 · ${gid === G1 ? '张三' : '刀哥'}（${QQ_A}） · 群 ${gid}`,
    '',
    `> 霄自己写的（她攒的，可人工修正）｜更新于 2026-09-28 20:00:00｜最近说话 ${gid === G1 ? '2026-09-28 20:00:00' : '2026-09-28 22:30:00'}｜共 2 条要点（上限 20）`,
    '> **只属于本群**：这份档案只在这个群里有效，别的群同名/同号的人都跟他没关系。',
    '',
    `- 喜欢${gid === G1 ? '聊游戏攻略' : '看虚拟主播'}`,
  ].join('\n'), 'utf8');
  writeFileSync(join(dir, `${QQ_B}.md`), [
    `# 群友档案 · 李四（${QQ_B}） · 群 ${gid}`,
    '',
    `> 霄自己写的（她攒的，可人工修正）｜更新于 2026-09-28 19:00:00｜最近说话 2026-09-28 19:00:00｜共 1 条要点（上限 20）`,
    '',
    '- 爱问数学题',
  ].join('\n'), 'utf8');
}
writeGroup(G1, '中枢');
writeGroup(G2, '优势四群');

process.env.CYBER_AVATAR_PERSONA_DIR = PERSONA;
process.env.CYBER_AVATAR_CONFIG = join(TMP, 'config.json');
writeFileSync(join(TMP, 'config.json'), JSON.stringify({
  owner_qq: '100000001', master_qq: '100000000', spirit_name: '霄',
  groups: { [G1]: { allowed: true, name: '中枢' }, [G2]: { allowed: true, name: '优势四群' } },
}), 'utf8');

const GV = await import('../src/global_view.js');
let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };
const cfg = JSON.parse(readFileSync(join(TMP, 'config.json'), 'utf8'));

console.log('== ① 按 QQ 号认人：同一个人在多个群并成一个 ==');
const people = GV.globalPeople({});
console.log('  认识的人：' + people.map((p) => `${p.qq}[${Object.values(p.names).join('/')}]@${p.groups.join(',')}`).join(' | '));
ok(people.length === 2, '两个人（QQ 号去重）', String(people.length));
const a = people.find((p) => p.qq === QQ_A);
ok(!!a, '找得到 ' + QQ_A);
ok(a && a.groups.length === 2, '★ 他在两个群里 → 记着两个群', a ? a.groups.join(',') : '');
ok(a && a.names[G1] === '张三' && a.names[G2] === '刀哥', '★ 同一个人在不同群的昵称都知道（跨群认人的关键）', a ? JSON.stringify(a.names) : '');
ok(a && a.lastAt === '2026-09-28 22:30:00', '取最近一次说话时间', a ? a.lastAt : '');
ok(a && a.points.length >= 1, '带着她对这人的印象要点', a ? a.points.join(' / ') : '');

console.log('\n== ② 每个群自己的记忆照旧（每天/每群一份，没被动过）==');
const gs = GV.globalGroups({ cfg });
ok(gs.length === 2, '两个群都在', String(gs.length));
const g1 = gs.find((g) => g.gid === G1);
ok(g1 && g1.latestDay === '2026-09-28', '拿到了最近一天的每日群记忆', g1 ? g1.latestDay : '');
ok(g1 && g1.daily.length >= 1 && /黑神话/.test(g1.daily.join('')), '每日群记忆的内容读到了', g1 ? g1.daily.join(' / ') : '');
ok(g1 && g1.group.length >= 1, '群级长期记忆也读到了', g1 ? g1.group.join(' / ') : '');
ok(existsSync(join(PERSONA, 'groups', G1, 'daily_2026-09-28.md')), '群 1 的当日记忆文件还在（只读聚合，没删没改）');

console.log('\n== ③ 提示词里的【全局视野】 ==');
const block = GV.renderGlobalBlock({ cfg });
console.log('  ── 片段 ──');
console.log(block.split('\n').slice(0, 8).map((l) => '  | ' + l).join('\n'));
ok(/【全局视野/.test(block), '有【全局视野】段');
ok(block.includes(QQ_A), '★ 里面有 QQ 号（按号认人）');
ok(/张三/.test(block) && /刀哥/.test(block), '两个群的昵称都列出来');
ok(/认得人 ≠ 能把别群的事说出来|不许把 A 群/.test(block), '★ 写清了边界：认得人但不许把别群的事说出来');
ok(/黑神话|虚拟主播/.test(block), '带着各群最近的近况');
ok(block.length <= GV.GLOBAL_LIMITS.blockChars + 50, '长度受限（' + block.length + ' 字符，上限 ' + GV.GLOBAL_LIMITS.blockChars + '）');

console.log('\n== ④ 真提示词里注入进去了（不是只写了个函数）==');
const { buildSystemPrompt } = await import('../src/prompt.js');
const sys = buildSystemPrompt(G1);
ok(/【全局视野/.test(sys), '★ 群聊提示词里有【全局视野】');
ok(/按 QQ 号|用 QQ 号认人|QQ 号认人|看 \*\*QQ 号\*\*/.test(sys), '群聊提示词里写明"用 QQ 号认人"');
ok(/不串门|一个字都不许说|零泄漏/.test(sys), '同时写明了"内容不串门"');
const { buildAgentPersona } = await import('../src/agent.js');
const ap = buildAgentPersona(G1, cfg, '好刀啊');
ok(/【全局视野/.test(ap), '★ Agent 通道的人设里也有【全局视野】');
const con = buildAgentPersona('console', cfg, '控制台');
ok(/控制台对话窗口/.test(con), '控制台通道的人设单独写了（不是当成 QQ 群）');
ok(/【全局视野/.test(con), '控制台通道同样有全局视野（她能跨群认人）');

console.log('\n== ⑤ 给人看的全局人物索引 ==');
const w = GV.writePeopleIndex({ cfg });
ok(w.ok === true, '写出了 people_index.md', JSON.stringify(w));
const idx = readFileSync(w.file, 'utf8');
ok(idx.includes(QQ_A) && idx.includes('张三') && idx.includes('刀哥'), '索引里按 QQ 聚合了各群昵称');
ok(/按 QQ 号认人/.test(idx), '标题里写明按 QQ 号认人');

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
