// 🔧 开发者模式自测（2026-10-01 爸爸：「新增开发者模式，在对话中输入"开发者模式"后打开隐藏签页，
//   显示完整提示词和 agent 调用工具记录」）
//
// 守住四件事：
//   ① 开关：默认关（一条都不记）；打开后才记
//   ② 完整提示词是**真的**：ai.js 发出去的那一份（system + 其余消息）原样记下，带通道名
//   ③ 工具调用每一笔都记：工具名/参数/返回/耗时/通道/谁让调的（execTool 包一层，一个都不漏）
//   ④ 按需 dump：控制台点「抓一次」→ handleDevRequest 把「群聊提示词 + agent 人设 + 工具清单」写进来
// 用法：node tools/test_dev_mode.mjs
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'devmode');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

const G1 = '999000801';
const CFG = join(TMP, 'config.json');
writeFileSync(CFG, JSON.stringify({
  owner_qq: '100000001', target_qq: '100000000', master_qq: '100000000', spirit_name: '霄',
  deepseek: { model: 'deepseek-chat' }, napcat: { self_id: '100000001' }, sleep: { enabled: false },
  pc: {}, vision: {}, agent: {}, behavior: { avatar_active: true, manual_mode: true },
  groups: { [G1]: { allowed: true, name: '自测群' } },
}), 'utf8');
process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');

const { setStorePaths } = await import('../src/memory_store.js');
setStorePaths({ persona: join(TMP, 'persona') });
const { loadConfig, resetCache } = await import('../src/config.js');
resetCache();
const DEV = await import('../src/devtools.js');
DEV.setDevPaths({ dir: join(TMP, 'dev') });
const AI = await import('../src/ai.js');
const AG = await import('../src/agent.js');

console.log('== ① 开关：默认关 ==');
ok(DEV.devEnabled() === false, '★ 默认是关的（state.json 都不存在）', JSON.stringify(DEV.readDevState()));
const r0 = DEV.recordPrompt({ label: '不该记', model: 'x', messages: [{ role: 'system', content: 'shh' }] });
ok(r0 === null && !existsSync(join(TMP, 'dev', 'prompts.jsonl')), '★ 关着的时候记提示词 = 什么都不写');
const t0 = DEV.recordToolCall({ tool: 'qq_send', args: {}, result: 'ok' });
ok(t0 === null && !existsSync(join(TMP, 'dev', 'toolcalls.jsonl')), '★ 关着的时候记工具调用 = 什么都不写');

console.log('\n== ② 打开后：提示词原样记下（通道名 + system + user） ==');
const st = DEV.writeDevState(true, 'console');
ok(st.enabled === true && DEV.devEnabled() === true, '写 state.json → 开关为开');
const rec = DEV.recordPrompt({
  label: '群 999000801 · 群聊完整提示词',
  model: 'deepseek-chat',
  messages: [
    { role: 'system', content: '【人设】你是霄。\n【群友记忆】\n· 小明(7001)：爱打游戏' },
    { role: 'user', content: '群里最近的对话：\n小明：霄在吗' },
  ],
  tools: [{ function: { name: 'qq_send' } }, { function: { name: 'pc_shell' } }],
});
ok(rec && /群友记忆/.test(rec.system), '★ system（完整人设+记忆）记下来了', (rec.system || '').slice(0, 40));
ok(rec && /小明：霄在吗/.test(rec.user), '★ user（这一轮的上下文）也记下来了');
ok(rec && rec.tools.includes('qq_send') && rec.tools.includes('pc_shell'), '工具清单一起记（agent 那条通道才有）', JSON.stringify(rec.tools));
ok(rec && rec.chars.system > 0 && rec.chars.msgs === 2, '记了字数统计（面板上能一眼看出提示词多大）', JSON.stringify(rec.chars));

const fp = join(ROOT, 'src', 'ai.js');
const aiSrc = readFileSync(fp, 'utf8');
ok(/recordPrompt\(\{ label, model, messages: clean/.test(aiSrc), '★ ai.js 的 postChat 真的会记（不是只有自测会记）');
ok(/label = String\(opts\.label \|\| '未标注通道'\)/.test(aiSrc), 'callChat 支持 label（各通道自己的名字）', '');

console.log('\n== ③ 工具调用：每一次都记（含参数/返回/耗时/通道/成败） ==');
const bot = {
  transport: {
    name: 'stub', isConnected: () => true, start() {}, stop() {}, setHandler() {},
    async call() { return { status: 'ok', retcode: 0, data: { messages: [] } }; },
    async sendGroup() { return 'mid-1'; }, async sendPrivate() { return 'p1'; },
    async sendGroupPoke() { return true; }, async getGroupList() { return []; },
  },
  // execTool 里 qq_send 走的是 bot.safeGroupSay（外层统一出口），这里给个最小替身
  async safeGroupSay(gid, text) { return `mid-${gid}`; },
};
const out = await AG.execTool('qq_send', { text: '你好呀', group_id: G1 }, { bot, cfg: loadConfig(), gid: G1, nick: '霄', who: 'master', evt: {} });
ok(/已发送/.test(String(out)), '（前提）工具真的执行了', String(out).slice(0, 40));
let calls = DEV.readToolCalls(10);
ok(calls.length === 1, '★ 记下 1 条工具调用', String(calls.length));
ok(calls[0] && calls[0].tool === 'qq_send' && /你好呀/.test(calls[0].args), '★ 工具名 + 参数都在', JSON.stringify(calls[0] && calls[0].args));
ok(calls[0] && /已发送/.test(calls[0].result), '返回也记了', String(calls[0] && calls[0].result).slice(0, 40));
ok(calls[0] && calls[0].where === `群 ${G1}` && calls[0].who === 'master', '★ 记清"哪个通道、谁让调的"', calls[0] ? calls[0].where + '/' + calls[0].who : '');
ok(calls[0] && typeof calls[0].ms === 'number', '耗时也记了', String(calls[0] && calls[0].ms));

// 被拒的调用也要留痕（爸爸要看"她尝试过什么"）
const denied = await AG.execTool('pc_shell', { command: 'echo hi' }, { bot, cfg: loadConfig(), gid: G1, nick: '霄', who: 'group', evt: {} });
calls = DEV.readToolCalls(10);
ok(calls.length === 2 && calls[0].tool === 'pc_shell' && calls[0].ok === false, '★ 群友触发的越权调用也记（标成 ❌）', JSON.stringify({ tool: calls[0].tool, ok: calls[0].ok }));
ok(/做不了|不允许|只有爸爸/.test(String(denied)), '（前提）它确实被拒了', String(denied).slice(0, 40));

console.log('\n== ④ 按需 dump：控制台点「抓一次」 ==');
writeFileSync(join(TMP, 'dev', 'request.json'), JSON.stringify({ want: 'prompt', gid: G1, at: Date.now() }), 'utf8');
const dumped = await DEV.handleDevRequest(loadConfig());
ok(dumped && /按需 dump/.test(dumped.label), '★ 处理了请求，写了一条 dump 记录', dumped ? dumped.label : '(没有)');
ok(dumped && /① 群聊通道的完整系统提示词/.test(dumped.system), '★ dump 里有「群聊通道的完整提示词」', (dumped.system || '').slice(0, 30));
ok(dumped && /② agent 通道/.test(dumped.system), '★ 也有「agent 通道的完整人设」');
ok(dumped && /【群友记忆】|【本群·每日记忆】/.test(dumped.system), 'dump 的是真提示词（能看到记忆那几段）');
ok(dumped && dumped.tools.length > 5, 'dump 里带上了她能用的工具清单（' + (dumped ? dumped.tools.length : 0) + ' 个）', JSON.stringify((dumped ? dumped.tools : []).slice(0, 5)));
ok(!existsSync(join(TMP, 'dev', 'request.json')), '请求文件处理完就删掉（不会反复抓）');
ok((await DEV.handleDevRequest(loadConfig())) === null, '没有请求时返回 null（不做事）');

console.log('\n== ⑤ 记录有上限、能清空 ==');
for (let i = 0; i < 130; i++) DEV.recordToolCall({ tool: 't' + i, args: {}, result: 'ok', gid: G1 });
const all = DEV.readToolCalls(5000);
ok(all.length <= DEV.DEV_LIMITS.toolcalls + 5, '★ 记录条数有上限（不会把磁盘写爆）', String(all.length));
DEV.clearDevLogs();
ok(DEV.readToolCalls(5).length === 0, '★ 清空按钮真的清掉了');
DEV.writeDevState(false, 'test');
ok(DEV.devEnabled() === false, '关掉之后又不记了');

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
