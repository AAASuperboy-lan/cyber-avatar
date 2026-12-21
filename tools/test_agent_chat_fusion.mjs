// tools/test_agent_chat_fusion.mjs —— 🧩「agent 与 chat 融合」自测（离线：不连 QQ、不调真模型）
//
// 背景（爸爸 2026-10-07）：
//   "感觉 agent 部分和 chat 融合的还不够好"
//   选了三个症状：① 语气突然变了（一干活就助手腔）② 她知道的事不一样 ③ 回复忽长忽短像两个人
//   硬约束：· 干活过程不能被 chat 的情感影响
//           · **任务完成时的结果和回复要一整段完整**（"不然拆太碎了"）
//           · 群友有疑惑可以热心帮，但最多联网搜索、尽量不调工具
//
// 这个自测守住的四件事：
//   ①② 两条腿**同一份人设 + 同一份"她记得的事"**（不再各写一套、不再一边认识人一边不认识）
//   ③ "她真动手了"→ 汇报整段发（带内部标记 [不拆句]）；闲聊照旧按 15 字/句拆
//   ④ 内部标记**绝不到 QQ、也不留在日志/记忆里**；群友提问的"最多搜一下"口径写进了两条腿
//
// 用法：node tools/test_agent_chat_fusion.mjs
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'fusion');
const LOGS = join(TMP, 'logs');
const PERSONA = join(TMP, 'persona');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(LOGS, { recursive: true });
mkdirSync(PERSONA, { recursive: true });

const CFG_PATH = join(TMP, 'config.json');
process.env.CYBER_AVATAR_CONFIG = CFG_PATH;
process.env.CYBER_AVATAR_LOG_DIR = LOGS;
process.env.CYBER_AVATAR_PERSONA_DIR = PERSONA;
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_TASKS_DIR = PERSONA;

const G1 = '999000111';
const OTHER_QQ = '100000001';
const MASTER_QQ = '2284999999';
// 用**真的 config.json 做底**再覆盖（这样共享上下文里那些开关/群结构跟线上一致），
// 但只写到临时文件里 —— 绝不动线上 config.json。
const realCfg = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
const testCfg = {
  ...realCfg,
  owner_qq: MASTER_QQ, master_qq: MASTER_QQ, target_qq: MASTER_QQ,
  deepseek: { ...(realCfg.deepseek || {}), api_key: 'test-key-not-real' },   // 🔒 假 key：漏了注入也只会报错，不打真接口
  agent: { ...(realCfg.agent || {}), enabled: true },
  behavior: { ...(realCfg.behavior || {}), avatar_active: true, group_cooldown_seconds: 0, split_reply: { enabled: true, max_chars: 15, max_parts: 6 } },
  groups: { [G1]: { allowed: true, nickname: '霄', self_nickname: '霄' } },
};
writeFileSync(CFG_PATH, JSON.stringify(testCfg, null, 2), 'utf8');
writeFileSync(process.env.CYBER_AVATAR_PANEL_LOG, '', 'utf8');
// 给她一份"这个群的人和事"，用来验证**干活那条腿也拿得到**（原来拿不到）
mkdirSync(join(PERSONA, 'groups', G1), { recursive: true });
writeFileSync(join(PERSONA, 'groups', G1, 'group.md'), '- 这个群在聊"巴斯克蛋糕怎么做"。\n', 'utf8');
// 一个群友档案（认人）+ 一条任务履历（干活必须带），这样"该给的段"才有内容可断言。
// 群友档案要按真实格式写：people.md 派生索引给"最近更新/要点数"，<QQ>.md 里是「- 时间 ｜ 要点」。
const day = new Date(Date.now() - 3600 * 1000);
const stamp = `${day.toISOString().slice(0, 10)} ${String(day.getHours()).padStart(2, '0')}:${String(day.getMinutes()).padStart(2, '0')}:00`;
writeFileSync(join(PERSONA, 'groups', G1, 'people.md'), [
  `# 本群群友清单 · 群 ${G1}`, '',
  '| 昵称 | QQ | 最近更新 | 要点数 |', '| --- | --- | --- | --- |',
  `| 琪薇 | ${OTHER_QQ} | ${stamp} | 3 |`, '',
].join('\n'), 'utf8');
writeFileSync(join(PERSONA, 'groups', G1, `${OTHER_QQ}.md`), [
  `# 群友档案 · 琪薇（${OTHER_QQ}） · 群 ${G1}`, '',
  `> 霄自己写的｜更新于 ${stamp}｜最近说话 ${stamp}｜共 3 条要点`,
  '',
  `- ${stamp} ｜ 昵称：琪薇`,
  `- ${stamp} ｜ 喜欢聊 AI、也爱烘焙`,
  `- ${stamp} ｜ 上次让我帮她算了个数`,
  '',
].join('\n'), 'utf8');

let pass = 0, fail = 0;
const ok = (c, label, extra = '') => { if (c) { pass++; console.log('  ✅ ' + label); } else { fail++; console.log('  ❌ ' + label + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

const P = await import(new URL('../src/prompt.js', import.meta.url).href);
const A = await import(new URL('../src/agent.js', import.meta.url).href);
const SR = await import(new URL('../src/split_reply.js', import.meta.url).href);
const TL = await import(new URL('../src/task_log.js', import.meta.url).href);
const { AvatarBot } = await import(new URL('../src/bot.js', import.meta.url).href);
const { loadConfig, ensureGroup } = await import(new URL('../src/config.js', import.meta.url).href);

const cfg = loadConfig();
ensureGroup(cfg, G1).allowed = true;
// 造一条任务履历（这样"干活必须带履历"才有东西可断言）：群里一条、私聊一条
TL.setTaskPaths({ dir: PERSONA });
TL.recordTask(G1, {
  status: 'ok', what: '给爸爸写一份成绩表', evidence: 'C:\\Users\\<user>\\Desktop\\成绩表.xlsx（28K）', by: `爸爸(${MASTER_QQ})`,
}, { now: Date.now() });
TL.recordTask('dm', {
  status: 'fail', what: '私聊里帮爸爸找一个文件', evidence: '没找到（路径不存在）', by: `爸爸(${MASTER_QQ})`,
}, { now: Date.now() });

const chatPrompt = P.buildSystemPrompt(G1);
const agentPersona = A.buildAgentPersona(G1, cfg, '霄');
const core = P.buildPersonaCore({ spirit: '霄', dad: MASTER_QQ, mode: 'task' });

section('① 两条腿共用同一个"人设底座"（不再各写一套身份/铁律）');
ok(chatPrompt.includes('猫娘形态的剑灵') && agentPersona.includes('猫娘形态的剑灵'), '两条腿都写着"猫娘形态的剑灵"（同一个身份）');
ok(chatPrompt.includes('【身份铁律（谁问都不改口）】') && agentPersona.includes('【身份铁律（谁问都不改口）】'), '两条腿共用同一个【身份铁律】段落（以前一边叫"身份铁律"、一边没有）');
ok(/我爸爸只有一个/.test(chatPrompt) && /我爸爸只有一个/.test(agentPersona), '两条腿共用同一条认父口径（"我爸爸只有一个"）');
ok(/署名只写你的名字/.test(chatPrompt) && /署名只写你的名字/.test(agentPersona), '署名规矩也在底座里，两条腿一致');
ok(core.includes('【底线（任何通道、任何时候都不许破）】'), '底座里有跨通道的【底线】段', '');
// 底座是"同一份"，不是复制粘贴出来的两份。
// 玩法：base 里只可能出现一次；人设 = base + 场景补充，所以最常见是 1 次
//（"猫娘形态的剑灵"会再出现一次：那是 agent 腿自己点明"别人喊你剑灵也照认"的那句，不是第二套人设）。
for (const [key, max] of [['猫娘形态的剑灵', 2], ['绝不说自己是 AI', 1], ['不许说元话术', 1], ['爸爸交代的事：要真去做', 1]]) {
  const n = agentPersona.split(key).length - 1;
  ok(n >= 1 && n <= max, `「${key.slice(0, 12)}…」在干活那条腿里出现 ${n} 次（≤${max}，说明是共用底座而不是第二套）`);
}

section('② 上下文按场景给：干活不要"群聊记忆"，私聊不要"群里的人和事"');
const chatBlocks = P.buildSharedContextBlocks(G1, { mode: 'chat' }).join('\n');
const taskBlocks = P.buildSharedContextBlocks(G1, { mode: 'task', failures: 3 }).join('\n');
const dmBlocks = P.buildSharedContextBlocks('dm', { mode: 'dm' }).join('\n');
ok(chatBlocks.includes('巴斯克蛋糕'), '闲聊那条腿照旧拿全量（含每日群记忆）');
ok(/说话风格档案/.test(taskBlocks), '★ 干活保留【说话风格档案】（她得听起来还是同一个人）');
ok(/这个群里你认识的人|群友记忆/.test(taskBlocks), '★ 群里干活保留【群友记忆】（回话时别对熟人装不认识）');
ok(!/本群的黑话/.test(taskBlocks), '★ 干活**不带**群黑话·梗（那是"这个群在聊什么"，会把话题带进执行）');
ok(!/每日群记忆/.test(taskBlocks), '★ 干活**不带**每日群记忆（旧话题=分心源）');
ok(!/长期\[/.test(taskBlocks), '★ 干活也不带群级长期记忆条目');
ok(/我最近做过的事|任务履历/.test(taskBlocks), '干活必须带【任务履历】（做过什么、栽在哪）');
ok(!/这个群里你认识的人|群友记忆/.test(dmBlocks), '★ 私聊/控制台派活时**连"认识谁"都不给**（上下文只留事本身）');
ok(/说话风格档案/.test(dmBlocks) && /我最近做过的事|任务履历/.test(dmBlocks), '私聊里保留：风格 + 任务履历');
// 上下文段落只由共同层产出一份（不是两条腿各抄一遍）
const srcP = readFileSync(join(ROOT, 'src', 'prompt.js'), 'utf8');
ok((srcP.match(/renderSlangBlock\(/g) || []).length === 2, '黑话那一段在 prompt.js 里只有一处（共同层），没有第二份抄写', String((srcP.match(/renderSlangBlock\(/g) || []).length));
ok((srcP.match(/memoryDigest\(/g) || []).length === 1, '记忆摘要只拼一次', String((srcP.match(/memoryDigest\(/g) || []).length));

section('③ 干活时不受聊天情绪影响 + 任务汇报整段发');
const taskCore = P.buildPersonaCore({ spirit: '霄', dad: MASTER_QQ, mode: 'task' });
ok(/收起撒娇腔/.test(taskCore), '干活语气写完："干活的时候收起撒娇腔"');
ok(/别被聊天情绪带跑/.test(taskCore), '★ 硬约束①："别被聊天情绪带跑"（情绪不带进执行与汇报）');
// ⚠ 2026-10-11 改口径（爸爸："我要求任务完成的回答不分句，但是可以分段"）：
//   原来是"完整说成一段话"，现在是"**说成一条完整的消息**，但允许换行分段"。断言跟着改。
ok(/说成一条完整的消息/.test(taskCore) && /100/.test(taskCore), '★ 硬约束②：汇报要"说成一条完整的消息"（100 字左右）', '');
ok(/可以换行分段/.test(taskCore), '★ 并且写明允许换行分段（一条消息里分几行没问题）', '');
ok(/说成一条完整的消息/.test(chatPrompt), '闲聊提示词里也写明了"办完事回来汇报"是例外（不然模型以为要拆碎）');
ok(/可以换行分段/.test(chatPrompt), '闲聊提示词里也写明"可以换行分段"');

const report = '成绩表写好了：桌面上 成绩表.xlsx，28K，四个科目的分数都在里面，你点开核对一下，少了谁告诉我。';
ok(SR.splitReply(report, null).length > 1, '普通聊天文本照旧会被断句拆成多条', String(SR.splitReply(report, null).length));
ok(SR.splitReply(report, null, { noSplit: true }).length === 1, '★ transport 收到 noSplit=true → 整段一条发出去（一个字都不拆）');
ok(SR.splitReply(report, null, { noSplit: true })[0] === report, '整段发出去的就是原文（正文一个字符都没被改）');
// 旁路表：登记过的消息对象 → isNoSplit 为真；正文里没有任何标记字符
const packed = SR.markNoSplit({ noSplitReport: true, text: report });
ok(SR.isNoSplit(packed) === true, '登记过的消息被认成"整段发"');
ok(!report.includes('[不拆句]') && !String(packed.text).includes('[不拆句]'), '★ 正文里**不存在**任何内部标记字符（不会漏进面板/日志/断言）');
// ⚠ 2026-10-11 改（爸爸："任务状态不分句"）：登记消息对象时，**同一段正文**也会被登记
//   （markNoSplit → markNoSplitText）—— 因为传输层 `sendGroup(gid, text)` 只拿得到字符串、
//   拿不到对象，这正是"任务汇报被拆成七八条"的根因。所以这里断言的是"**另一段**没登记过的正文
//   不会被误判"，而不是"同一段"。登记带 2 分钟有效期，不会长期粘住。
const untouched = '这是另一段没登记过的普通聊天文本，长度也够长够长够长够长够长够长够长够长';
ok(SR.isNoSplit(untouched) === false, '没登记过的普通文本不会被误判成汇报');
ok(SR.isNoSplit(report) === true, '登记过的正文（字符串形式）也认 —— 传输层只拿到字符串也能整段发');

section('④ 标记绝不到 QQ、也不留在日志里（走真实 safeGroupSay）');
{
  const sent = [];
  const transport = {
    name: 'fake', isConnected: () => true,
    async sendGroup(gid, text, opts) { sent.push({ gid: String(gid), text: String(text), noSplit: !!(opts && opts.noSplit) }); return `mid-${sent.length}`; },
    async sendPrivate(to, text, opts) { sent.push({ to: String(to), text: String(text), noSplit: !!(opts && opts.noSplit) }); return 'dm1'; },
    async getGroupList() { return []; },
    async call() { return { ok: true, retcode: 0, status: 'ok', data: {} }; },
  };
  const bot = new AvatarBot(transport, { aiMode: 'mock' });
  clearInterval(bot.panelTimer);
  bot.tickPanel = async () => {};

  // ① 她这一轮动过手（_roundUsedTools 有东西）→ 整段发
  bot._roundUsedTools = ['web_search'];
  await bot.safeGroupSay(G1, report, { path: 'test', toMaster: false });
  const last = sent[sent.length - 1];
  ok(!!last, '消息真的发出去了');
  ok(last && !last.text.includes(SR.NO_SPLIT_TAG), '★ 发到群里的文本**没有**内部标记', last && last.text.slice(0, 24));
  ok(last && last.noSplit === true, '★ 传了 noSplit=true（transport 会跳过断句）');
  const logFile = join(PERSONA, 'groups', G1, 'group.md');
  const logged = existsSync(logFile) ? readFileSync(logFile, 'utf8') : '';
  ok(!logged.includes(SR.NO_SPLIT_TAG), '她自己的发言日志里也没有标记（记忆不会被污染）');

  // ② 聊天（这一轮没动手）→ 不带 noSplit，照旧拆
  bot._roundUsedTools = [];
  await bot.safeGroupSay(G1, '在的呀，怎么啦？', { path: 'test' });
  const chatOne = sent[sent.length - 1];
  ok(chatOne && chatOne.noSplit === false, '闲聊那一条没有被当成汇报（noSplit=false，照旧断句规则）');
  rmSync(join(PERSONA, 'groups', G1, 'group.md'), { force: true });
}

section('⑤ 群友提问：热心答，最多搜一下（两条腿都写明）');
const agentP = A.buildAgentPersona(G1, cfg, '霄');
ok(/最多用 web_search 搜一下/.test(agentP) || /最多\*\*搜一下网\*\*/.test(chatPrompt), '群里通道写了"最多搜一下网"');
ok(/别的工具一律不对群友开/.test(agentP), '干活通道写明"别的工具一律不对群友开"');
ok(!/只有爸爸能让你用搜索/.test(agentP), '★ 群权限那句**不再把"搜索"整类说成禁止**（否则她见群友提问就推掉）');
ok(/唯一例外/.test(agentP), '把"帮群友答问题可以搜一下"写成了群权限的唯一例外');
ok(/热心/.test(chatPrompt), '聊天通道写了"热心一点"（不是冷漠推掉）');

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
