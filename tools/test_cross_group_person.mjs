// 🌐 跨群 · 同一个人 —— 离线自测
// 爸爸 2026-10-14：「全局记忆是指有些人同时有几个群聊，对相同的人只需要在同一个人的记忆里做不同群的区分即可，
//                  这样这种人问她记不记得自己和她之间发生过什么事情的时候她能举一些隔壁群的例子，
//                  但是平时聊天不会把不同群聊搞混。」
//
// 钉住四件事：
//   ① 同一个人跨群 = 同一个人（按 QQ 号认）：他在别的群的档要能摘出来（带群名）
//   ② 本群聊天时，那句话**只在"他本人问起你俩之间的事"时才可以用** —— 平时一个字都不带
//   ③ 别的群里**其他人**的东西，绝不许跟着串进来（跨群零泄漏还是铁律）
//   ④ 两个通道（闲聊 / 干活）都写了这条规矩
//
// 全程离线：临时 persona 目录 + 假群 + 假档案；不联网、不连 QQ。
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'crossgroup');
const PERSONA = join(TMP, 'persona');
rmSync(TMP, { recursive: true, force: true });
for (const d of [TMP, PERSONA]) mkdirSync(d, { recursive: true });

const G1 = '900900111', G2 = '900900222';
const N1 = '假群一', N2 = '假群二';
const SAME = '555000111';        // 两个群都有他
const ONLY1 = '666000222';       // 只在群一
const ONLY2 = '777000333';       // 只在群二
const M_SAME_G1 = 'TOKEN-同一个人-群一里的话';
const M_SAME_G2 = 'TOKEN-同一个人-群二里的话';
const M_ONLY2 = 'TOKEN-只在群二的人-不该串进群一';
const IMP_G1 = '群一里对他的印象：爱抬杠但没恶意';
const IMP_G2 = '群二里对他的印象：那边特别黏人，爱喊老爹';

const CFG = join(TMP, 'config.json');
writeFileSync(CFG, JSON.stringify({
  owner_qq: '100000001', target_qq: '100000000', master_qq: '100000000', spirit_name: '霄',
  deepseek: { api_key: '' }, napcat: { self_id: '100000001' }, sleep: { enabled: false },
  behavior: { avatar_active: true, group_cooldown_seconds: 0, reply_delay_min: 0, reply_delay_max: 0 },
  agent: { enabled: false }, vision: { enabled: false },
  groups: {
    [G1]: { name: N1, allowed: true },
    [G2]: { name: N2, allowed: true },
  },
}, null, 2), 'utf8');
process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_PERSONA_DIR = PERSONA;
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_TASKS_DIR = PERSONA;
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');

const S = await import('../src/memory_store.js');
S.setStorePaths({ persona: PERSONA });

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✔ ' + l); } else { fail++; console.log('  ✘ ' + l + (extra ? '   ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

// ---- 造档案 ----
const day = '2026-10-13';
function arch(gid, qq, name, tokens, imp) {
  const entries = tokens.map((t, i) => ({ ts: new Date(`${day}T1${i}:00:00+08:00`).getTime(), tag: '', text: t }));
  entries.push({ ts: new Date(`${day}T20:00:00+08:00`).getTime(), tag: '印象', text: imp });
  S.writeMember(gid, qq, { name, entries, now: Date.now(), lastTs: Date.now() });
}
arch(G1, SAME, '同一个人（群一版）', [M_SAME_G1], IMP_G1);
arch(G2, SAME, '同一个人（群二版）', [M_SAME_G2], IMP_G2);
arch(G1, ONLY1, '只在群一的人', ['TOKEN-群一独有'], '群一独有印象');
arch(G2, ONLY2, '只在群二的人', [M_ONLY2], '群二独有印象');
S.resetCrossGroupIndex();

const NAMES = { [G1]: N1, [G2]: N2 };

section('① 谁是跨群的人');
{
  const gs = S.groupsOfPerson(SAME).slice().sort();
  ok(gs.length === 2 && gs[0] === G1 && gs[1] === G2, `同一个 QQ 号在 ${gs.join(' / ')} 都有档`, JSON.stringify(gs));
  ok(S.groupsOfPerson(ONLY1).length === 1, '只在群一的人：只有一个群');
  const cross = S.personGroupsAcross(SAME, { excludeGid: G1, names: NAMES, points: 2, maxGroups: 3 });
  ok(cross.length === 1 && cross[0].gid === G2, '从群一的角度看，他在"别的群"= 群二', JSON.stringify(cross.map((c) => c.gid)));
  ok(cross[0].name === N2 && cross[0].nickname.includes('群二版'), `摘出来的是群二的名字(${cross[0].name})和他的群二昵称(${cross[0].nickname})`);
  ok(cross[0].impression.includes('那边特别黏人') && cross[0].points.join(' ').includes(M_SAME_G2), '群二那边的印象和要点都带出来了（举例子用的料）');
  ok(S.personGroupsAcross(ONLY1, { excludeGid: G1, names: NAMES }).length === 0, '只在群一的人：没有"别的群"');
}

section('② 群一的提示词里，跨群那句长什么样 + 使用条件写死了');
{
  const digest = S.memoryDigest(G1, { groupNames: NAMES, now: Date.now() });
  const crossLine = digest.split('\n').find((l) => l.includes('↔')) || '';
  ok(!!crossLine, '① 群一的记忆摘要里有 ↔ 跨群那句');
  ok(crossLine.includes(M_SAME_G2), '② 那句里有他在群二的事（料带上了）');
  ok(crossLine.includes(N2), `③ 标清了是哪个群（${N2}）`);
  ok(/他本人/.test(crossLine) && /平时/.test(crossLine.replace(/\s/g, '')), '④ 写死"平时别带、只有他本人问起才能举例"');
  ok(!digest.includes(M_ONLY2), '★★ 群二**别人**的事一个字都没串进群一（跨群零泄漏）');
  ok(digest.includes(M_SAME_G1), '⑤ 本群（群一）对他的记忆照旧在');

  const digest2 = S.memoryDigest(G2, { groupNames: NAMES, now: Date.now() });
  ok(digest2.split('\n').some((l) => l.includes('↔') && l.includes(N1)), '⑥ 反过来：群二里也能看到"他还在群一"');
  ok(!digest2.includes('TOKEN-群一独有'), '★★ 群一**别人**的事也没串进群二');
}

section('③ 两个通道都写了这条规矩');
{
  const { buildSystemPrompt } = await import('../src/prompt.js');
  const chat = buildSystemPrompt(G1, {});
  ok(/唯一例外/.test(chat) && /你还记不记得/.test(chat), '闲聊通道写了"唯一例外：他本人问起你俩之间的事"');
  ok(/说清是哪个群/.test(chat), '闲聊通道要求"说清是哪个群"');
  ok(/跨群零泄漏/.test(chat), '闲聊通道的铁律还在（零泄漏没被放松）');
  const { buildAgentPersona } = await import('../src/agent.js');
  const task = buildAgentPersona(G1, { owner_qq: '100000001', target_qq: '100000000', master_qq: '100000000', groups: { [G1]: { allowed: true } } }, '霄');
  ok(/跨群·同一个人/.test(task), '干活通道也写了"跨群·同一个人"这条');
  ok(/他本人/.test(task), '干活通道也写死了"只有他本人问起才能举例"');
}

section('④ 人读的合并视图（跨群档案）');
{
  const view = S.personViewText(SAME, { names: NAMES, pointsPerGroup: 5 });
  ok(view.includes(G1) && view.includes(G2), '两个群都在视图里');
  ok(view.includes(N1) && view.includes(N2), '群名标出来了');
  ok(view.includes(IMP_G1) && view.includes(IMP_G2), '两个群各自的印象都在');
  ok(view.includes(M_SAME_G1) && view.includes(M_SAME_G2), '两个群的要点都在（按群分开）');
  ok(/只准说本群的事/.test(view), '视图抬头写明了使用纪律');
  const solo = S.personViewText(ONLY1, { names: NAMES });
  ok(/没有跨群/.test(solo), '只在群里一个人：视图明说"只有这一个群的档案、没有跨群"');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
rmSync(TMP, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
