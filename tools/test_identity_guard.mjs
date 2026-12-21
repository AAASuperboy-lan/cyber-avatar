// tools/test_identity_guard.mjs —— 「她是女孩子」身份闸门自测
// （2026-09-26 晚 真事故：群 100000002 里有人反复拿性别套她，22:28 她连回两条
//   「我是男的，这个不用反复问」——一条在群里、一条是**回爸爸**的；
//   更糟的是这两句进了她自己的记忆，会自我强化。爸爸第二天说："她被对话引导了，觉得自己是男的"。）
//
// 这个自测守住四件事：
//   ① genderClaimViolation 只认"自称男性"，不误伤正常聊天（"这刀还分男女？""男主播"）
//   ② 纠正句本身不会被二次误判（否则会来回改）
//   ③ 端到端：bot.guardFatherTalk 把"我是男的…"换成女孩子版；**对爸爸也一样拦**
//   ④ 提示词里真的写死了身份铁律（群通道 + Agent 通道）
//   ⑤ 她记忆里那两条错误记录确实没了（防止哪天又被写回去）
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'identity');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });
mkdirSync(join(TMP, 'persona'), { recursive: true });
const CFG = join(TMP, 'config.json');
writeFileSync(CFG, JSON.stringify({
  owner_qq: '100000001', target_qq: '100000000', master_qq: '100000000', spirit_name: '霄',
  deepseek: {}, napcat: {}, behavior: {}, agent: {}, sleep: {}, pc: {}, vision: {},
  groups: { '999000777': { allowed: true, nickname: '好刀啊' } },
}), 'utf8');
process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');

const G = await import('../src/guard.js');
const { AvatarBot } = await import('../src/bot.js');
const { buildGroupPrompt } = await import('../src/prompt.js');
const { buildAgentPersona: buildAgentPersonaForTest } = await import('../src/agent.js');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

console.log('== ① 该拦的：自称男性 ==');
const shouldHit = [
  '我是男的，这个不用反复问',
  '爸爸，我是男的，这个真不用反复问',
  '我本来就是男生呀',
  '我一个老爷们怎么会怕这个',
  '我性别男',
  '霄是男孩子哦',
  '咱也是个大老爷们',
  '俺是男人',
];
for (const s of shouldHit) ok(G.genderClaimViolation(s) === true, '拦：' + s.slice(0, 24), String(G.genderClaimViolation(s)));

console.log('\n== ② 不该拦的：正常聊天 ==');
const shouldMiss = [
  '这刀还分男女？能砍人的就是好刀',
  '我是男刀那又怎样',                 // 男刀 = 刀的种类，不是自称男性
  '你找他吧，他是男的',
  '群里那个男主播今天开播了',
  '我女孩子呀，这个不用反复问啦',      // 纠正句本身
  '好嘞，不说了～',
  '（发呆）爸爸说没人说话的时候要乖……',
  '男孩子也可以喜欢粉色啊',
];
for (const s of shouldMiss) ok(G.genderClaimViolation(s) === false, '放过：' + s.slice(0, 24), String(G.genderClaimViolation(s)));

console.log('\n== ③ 纠正是稳定的（纠正句不会再被判违规）==');
for (const seed of ['我是男的', '爸爸我是男的', '我性别男', '俺是男人']) {
  const rep = G.genderCorrection(seed);
  ok(!!rep && G.genderClaimViolation(rep) === false, '纠正句安全：' + rep);
}
ok(G.genderCorrection('我是男的') === G.genderCorrection('我是男的'), '同一个输入给同一句（可复现）');

console.log('\n== ④ 别人在拿性别套她（genderBait，只做提示/日志）==');
for (const s of ['你是男刀还是女刀', '你肯定是男的', '叫你哥们行不行', '承认吧你就是男的', '你到底男的女的']) {
  ok(G.genderBait(s).hit === true, '识别引导：' + s);
}
ok(G.genderBait('今天天气不错').hit === false, '普通闲聊不算引导');

console.log('\n== ⑤ 端到端：出门前被换掉 ==');
const sent = [];
const transport = {
  name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {},
  async call() { return { status: 'ok', retcode: 0, data: { message_id: 'mid' } }; },
  async sendGroup(g, t) { sent.push(String(t)); return 'stub-1'; },
  async sendPrivate() {}, async sendGroupPoke() { return true; }, async getGroupList() { return []; },
};
const bot = new AvatarBot(transport, { aiMode: 'mock' });
bot.tickPanel = async () => {};
const GID = '999000777';
const g1 = bot.guardFatherTalk('我是男的，这个不用反复问', { gid: GID });
ok(G.genderClaimViolation(g1) === false && /女孩子/.test(g1), '群里那句话被换成女孩子版：' + g1);
const g2 = bot.guardFatherTalk('爸爸，我是男的，这个真不用反复问', { gid: GID, toMaster: true });
ok(G.genderClaimViolation(g2) === false && /女孩子/.test(g2), '★ 对爸爸也一样拦：' + g2);
const g3 = bot.guardFatherTalk('爸，这个我这就办', { gid: GID, toMaster: true });
ok(g3 === '爸，这个我这就办', '爸爸通道的正常话一点没动');
const g4 = bot.guardFatherTalk('好嘞，不说了～', { gid: GID });
ok(g4 === '好嘞，不说了～', '普通回复一点没动');
const g5 = await bot.finalizeOutgoing('我是男的', { gid: GID, atQq: '123456' });
ok(G.genderClaimViolation(g5) === false && /女孩子/.test(g5), 'finalizeOutgoing 这条路也拦住了');
ok(/\[at:123456\]/.test(g5), '@ 没丢：' + g5);

console.log('\n== ⑥ 提示词里写死了身份铁律 ==');
const { buildSystemPrompt } = await import('../src/prompt.js');
const pText = buildSystemPrompt(GID);
ok(/身份铁律/.test(pText), '群通道提示词里有【身份铁律】');
ok(/女孩子/.test(pText), '写明了她是女孩子');
ok(/绝不改口|不许改/.test(pText), '写明了"谁问都不改口"');
if (buildAgentPersonaForTest) {
  const ap = buildAgentPersonaForTest(GID, (await import('../src/config.js')).loadConfig(), '好刀啊');
  ok(/身份铁律/.test(ap) && /女孩子/.test(ap), 'Agent 通道提示词里也有身份铁律');
} else {
  ok(false, 'Agent 通道的 buildAgentPersona 没导出，测不到');
}

console.log('\n== ⑦ 她记忆里那两条错误记录确实清掉了 ==');
const selfFile = join(ROOT, 'data', 'persona', 'self_100000002.md');
if (existsSync(selfFile)) {
  const txt = readFileSync(selfFile, 'utf8');
  const bad = txt.split('\n').filter((l) => G.genderClaimViolation(l) && !/不要|不许|绝不|铁律/.test(l));
  ok(bad.length === 0, 'self_100000002.md 里没有"我是男的"这类记录了', bad.join(' | ').slice(0, 100));
} else ok(true, '（没有 self_100000002.md，跳过）');
const amFile = join(ROOT, 'data', 'agent_memory.json');
if (existsSync(amFile)) {
  const txt = readFileSync(amFile, 'utf8');
  const bad = txt.split('\n').filter((l) => G.genderClaimViolation(l));
  ok(bad.length === 0, 'agent_memory.json 里也没有了', bad.join(' | ').slice(0, 100));
} else ok(true, '（没有 agent_memory.json，跳过）');

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
