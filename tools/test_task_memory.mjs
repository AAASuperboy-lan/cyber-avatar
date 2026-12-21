// 离线自测：任务履历（chat ⇄ agent 记忆互通）+ 爸爸指令执行力
//
// 全程离线、**不 spawn 任何进程、不联网、不启动机器人**，也不碰她真实的数据：
//   · 临时目录 data/tmp/taskmem/ 下自己的 config / panel 日志 / 短期记忆 / persona(tasks_*.md)
//   · 假 bot（AvatarBot + 假 transport）：不会真的发 QQ 消息
//   · 假模型：runAgent / runMasterAgent 支持 _chat 注入；AvatarBot 支持 agentChat 注入
//   · 假工具：execTool / runMasterAgent 支持 overrides 注入
//   · ⚠ 测试里的 master_qq 用的是**假的测试号**，所以私聊路径一条都不会写进
//     data/logs/dm_100000000.jsonl（不往爸爸的真实私聊记录里灌测试内容）；
//     真实 master_qq 的值单独用 JSON 直读真 config.json 断言（见 ⑦-D）。
// 用法：node tools/test_task_memory.mjs   （全部通过退出码 0，有失败退出码 1）
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'taskmem');
const PERSONA = join(TMP, 'persona');
const LOGS = join(TMP, 'logs');
const ARCHIVE = join(TMP, 'archive');
for (const d of [TMP, PERSONA, LOGS, ARCHIVE]) { rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true }); }

// ---- 环境：必须在 import 之前设置 ----
const CFG_PATH = join(TMP, 'config.json');
process.env.CYBER_AVATAR_CONFIG = CFG_PATH;
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');
process.env.CYBER_AVATAR_TASKS_DIR = PERSONA;

const realCfg = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8'));
const TEST_MASTER = '2284999999';            // 假爸爸（测试专用，绝不碰真号）
const OTHER_QQ = '100000001';                // 一个普通群友
const testCfg = {
  ...realCfg,
  owner_qq: TEST_MASTER,
  master_qq: TEST_MASTER,
  target_qq: TEST_MASTER,
  deepseek: { ...(realCfg.deepseek || {}), api_key: 'test-key-not-real' },   // 🔒 故意用假 key：任何漏掉的注入都只会报错，绝不打真接口
  pc: { ...(realCfg.pc || {}), enabled: true },
  agent: { ...(realCfg.agent || {}), enabled: true },
  // 🎲 关掉"被@时偶尔只贴个表情"（那是个随机分支，会让"非爸爸 @她"的用例时通时不通）
  features: { ...(realCfg.features || {}), auto_react: false },
  behavior: { ...(realCfg.behavior || {}), avatar_active: true, reply_to_dm: true, group_cooldown_seconds: 0 },
  groups: {},
};
writeFileSync(CFG_PATH, JSON.stringify(testCfg, null, 2), 'utf8');
writeFileSync(process.env.CYBER_AVATAR_PANEL_LOG, '', 'utf8');

// ---- import 真代码 ----
const TL = await import(new URL('../src/task_log.js', import.meta.url).href);
const AM = await import(new URL('../src/agent_memory.js', import.meta.url).href);
const agent = await import(new URL('../src/agent.js', import.meta.url).href);
const pc = await import(new URL('../src/pc_tools.js', import.meta.url).href);
const S = await import(new URL('../src/sleep.js', import.meta.url).href);
const P = await import(new URL('../src/people.js', import.meta.url).href);
const { buildSystemPrompt } = await import(new URL('../src/prompt.js', import.meta.url).href);
const { loadConfig, masterQQ, targetQQ, selfQQ, resetCache, ensureGroup } = await import(new URL('../src/config.js', import.meta.url).href);
const { AvatarBot } = await import(new URL('../src/bot.js', import.meta.url).href);

const cfg = loadConfig();
TL.setTaskPaths({ dir: PERSONA });
S.setSleepPaths({ state: join(TMP, 'sleep.json'), logs: LOGS, archive: ARCHIVE, diary: PERSONA });
P.setPeoplePaths({ dir: PERSONA });
S.setSleepChat(async () => '今天我一直在群里说话，好开心。');
P.setPeopleChat(async () => '{}');

const G1 = '991000001';      // 主测试群（爸爸指令 + 任务履历）
const G2 = '991000002';      // 隔离测试群
const G3 = '991000003';      // 去重窗口测试群
const DAY_GID = '991000004'; // 夜间整理用的群
for (const g of [G1, G2, G3, DAY_GID]) {
  const gg = ensureGroup(cfg, g);
  gg.allowed = true;                 // 允许发言（非爸爸的群聊路径才走得到）
  gg.nickname = '霄';
  gg.self_nickname = '霄';
}
cfg.behavior.avatar_active = true;

let passCount = 0;
const failed = [];
function ok(cond, name, extra = '') {
  if (cond) { passCount++; console.log(`  [PASS] ${name}`); }
  else { failed.push(name); console.log(`  [FAIL] ${name}${extra ? `\n         -> ${extra}` : ''}`); }
}
const section = (t) => console.log(`\n=== ${t} ===`);

// ---- 假 bot（transport 全是桩：不会真的发 QQ 消息） ----
const sent = [];
function newBot(agentChat) {
  const transport = {
    name: 'fake',
    isConnected: () => true,
    async sendGroup(gid, text) { sent.push({ kind: 'group', gid: String(gid), text: String(text) }); return `mid-${sent.length}`; },
    async sendPrivate(to, text) { sent.push({ kind: 'private', to: String(to), text: String(text) }); return `dm-${sent.length}`; },
    async getGroupList() { return [{ group_id: G1, group_name: '测试群' }]; },
    async getGroupMemberInfo() { return { card: '霄', nickname: '霄' }; },
    async call() { return { ok: true, data: { message_id: 1 }, retcode: 0, status: 'ok' }; },
  };
  const bot = new AvatarBot(transport, {
    aiMode: 'deepseek',
    chat: async () => '在的～',
    agentChat,
  });
  clearInterval(bot.panelTimer);      // 别让面板轮询打扰断言
  // dedup 用真实实现（只是内存里的去重表；每个用例一个新实例，不会互相影响）
  return bot;
}

// ---- 假工具 ----
const failWrite = async () => `失败：文件没有生成（Word 文档 → ${join(TMP, 'never.docx')}：文件不存在）。这一步没做成，别当成完成。`;
const realWrite = (file) => async () => {
  writeFileSync(file, '霄：任务履历测试内容', 'utf8');
  return pc.verifyArtifact(file, { what: 'Word 文档' }).text;
};

// ---- 假模型：master=true 的通道（爸爸指令通道）第一步就先调一次工具，第二步汇报 ----
const MASTER_MARK = '你要**执行他的意思**';
function fakeAgentChat({ masterTool = null, masterArgs = {} } = {}) {
  const calls = [];
  const fn = async (messages = []) => {
    const sysText = String(messages?.[0]?.content || '');
    const isMaster = sysText.includes(MASTER_MARK);
    calls.push({ isMaster, sys: sysText, user: String(messages?.[messages.length - 1]?.content || '') });
    if (!isMaster) return { role: 'assistant', content: '在的～' };
    const toolMsgs = (messages || []).filter((m) => m && m.role === 'tool');
    if (masterTool && toolMsgs.length === 0) {
      return {
        role: 'assistant', content: '',
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: masterTool, arguments: JSON.stringify(masterArgs) } }],
      };
    }
    const last = toolMsgs.length ? String(toolMsgs[toolMsgs.length - 1].content) : '';
    return { role: 'assistant', content: `爸爸，办好啦：${last.slice(0, 160)}` };
  };
  fn.calls = calls;
  return fn;
}

// 只调一次工具、之后给最终答复的假模型（给 runMasterAgent 的 _chat 用）
function fakeToolChat({ toolName = 'write_docx', args = {}, final = null } = {}) {
  let step = 0;
  return async (messages = []) => {
    step++;
    if (step === 1) {
      return { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: toolName, arguments: JSON.stringify(args) } }] };
    }
    const toolMsgs = (messages || []).filter((m) => m && m.role === 'tool');
    const last = toolMsgs.length ? String(toolMsgs[toolMsgs.length - 1].content) : '';
    return { role: 'assistant', content: final === null ? `爸爸，${last.slice(0, 200)}` : final };
  };
}

const masterEvt = (gid, text) => ({ message_id: '9001', name: '爸爸', user_id: TEST_MASTER, text, group_id: gid });
// 群里"@到她"的那条段（at 指向**剑灵账号**：普通群聊触发条件认的是剑灵号，模仿号只影响爸爸通道）
const AT_HER = [{ type: 'at', data: { qq: String(selfQQ(cfg)) } }];

// ============================================================
section('① 成功任务：agent 一轮结束 → 履历里记一条"完成"，带产物路径');
let file1 = join(TMP, '任务履历-成功.docx');
{
  const res = await agent.runMasterAgent({
    bot: newBot(), cfg, gid: G1, nick: '霄', text: '在桌面写个文档',
    evt: masterEvt(G1, '在桌面写个文档'),
    _chat: fakeToolChat({ toolName: 'write_docx', args: { title: '任务履历测试' } }),
    overrides: { write_docx: realWrite(file1) },
  });
  ok(!!res && res.isOperation === true, '爸爸指令通道判定为"操作"并调了工具', JSON.stringify(res && { used: res.used }));
  const log = TL.readTaskLog(G1);
  ok(log.length === 1, '履历里正好记了 1 条', JSON.stringify(log));
  const e = log[0] || {};
  ok(e.status === 'ok', '结果 = 完成（✅）', JSON.stringify(e));
  ok(String(e.evidence).includes(file1), '产物证据里带**文件绝对路径**', String(e.evidence));
  ok(/爸爸\(/.test(String(e.by)) && String(e.by).includes(TEST_MASTER), '记下了"谁要求的"（爸爸 + QQ）', String(e.by));
  ok(String(e.what).includes('在桌面写个文档'), '记下了"做了什么"（爸爸的原话）', String(e.what));
  const md = readFileSync(TL.taskFilePath(G1), 'utf8');
  ok(md.includes('# 任务履历 · 群 ' + G1) && md.includes('| 时间 | 谁要求的 | 做了什么 | 产物证据 | 结果 |'), '落盘是**按群隔离的 Markdown 表格**，人能直接读', TL.taskFilePath(G1));
  ok(md.includes(file1), 'Markdown 表格里就有产物路径');
}

// ============================================================
section('② 失败任务：同样记一条，但要带原因（下次别重复踩坑）');
{
  const res = await agent.runMasterAgent({
    bot: newBot(), cfg, gid: G1, nick: '霄', text: '再写一份 Word',
    evt: masterEvt(G1, '再写一份 Word'),
    _chat: fakeToolChat({ toolName: 'write_docx', args: { title: '写不出来的文档' }, final: '爸爸，文档我写好放桌面上啦！' }),
    overrides: { write_docx: failWrite },
  });
  ok(!!res && !!res.honestyNotice, '（前提）工具失败 + 谎报成功 → 被诚实校验打回', JSON.stringify(res && res.honestyNotice));
  const log = TL.readTaskLog(G1);
  const bad = log.filter((x) => x.status !== 'ok');
  ok(bad.length === 1, '履历里多了一条失败记录', JSON.stringify(log.map((x) => x.status)));
  const e = bad[0] || {};
  const row = readFileSync(TL.taskFilePath(G1), 'utf8').split('\n').find((l) => l.includes('再写一份 Word')) || '';
  ok(e.status === 'fail' && /\|\s*❌ 失败/.test(row), '结果列 = ❌ 失败：…', row.slice(0, 120));
  ok(/write_docx/.test(String(e.reason)) && /没有生成/.test(String(e.reason)), '失败记录带**原因**（哪一步 + 为什么）', String(e.reason));
}

// ============================================================
section('③ 聊天提示词：【我最近做过的事（本群）】≤400 字 + 按群隔离');
{
  // 在别的群记一条带独特标记的任务
  const otherFile = join(TMP, '别的群的秘密任务.docx');
  writeFileSync(otherFile, 'x', 'utf8');
  TL.recordTask(G2, {
    by: `爸爸(${TEST_MASTER})`, what: '别的群的秘密任务 MARKER_OTHER_GROUP', evidence: otherFile, status: 'ok',
  });

  const chatBlock = AM.recentTaskDigest(G1, { n: 5, maxChars: 400 });
  ok(chatBlock.includes(TL.TASK_BLOCK_HEADER), '聊天注入块里出现【我最近做过的事（本群）】', chatBlock.slice(0, 60));
  ok(chatBlock.length <= 400, `整段 ≤400 字（实测 ${chatBlock.length} 字）`, String(chatBlock.length));
  ok(chatBlock.includes('别主动炫耀') && chatBlock.includes('别人问起'), '写明了"别主动炫耀、别人问起再讲"', chatBlock.split('\n').slice(-1)[0]);
  ok(chatBlock.includes('✅') && chatBlock.includes('❌'), '成功/失败都在里面标出来了');

  const p1 = buildSystemPrompt(G1);
  ok(p1.includes(TL.TASK_BLOCK_HEADER), 'buildSystemPrompt（聊天通道）里真的注入了这一段');
  const base1 = file1.replace(/\\/g, '/').split('/').pop();
  ok(p1.includes(base1), `本群任务的产物（文件名 ${base1}）出现在聊天提示词里`);
  ok(!p1.includes('MARKER_OTHER_GROUP'), '**别的群的任务绝不出现**（跨群零泄漏）');
  const p2 = buildSystemPrompt(G2);
  ok(p2.includes('MARKER_OTHER_GROUP'), '反向：B 群自己的任务在 B 群能看到');
  ok(!p2.includes(base1), '反向：A 群的任务不会串进 B 群');
  const blocks = p1.split('\n').filter((l) => l.includes(TL.TASK_BLOCK_HEADER));
  ok(blocks.length === 1, '提示词里这一段只出现一次');

  // 把"实际注入的片段 + 落盘的 Markdown"存一份出来（报告里可以直接贴）
  try {
    writeFileSync(join(TMP, 'injected_preview.txt'), [
      '===== ① 聊天通道（buildSystemPrompt）注入的片段 =====',
      AM.recentTaskDigest(G1, { n: 5, maxChars: 400 }), '',
      '===== ② agent 通道（群聊 / 爸爸指令通道）注入的片段 =====',
      AM.recentTaskDigest(G1, { n: 5, maxChars: 400, failures: 3 }), '',
      '===== ③ 落盘的 Markdown（data/persona/tasks_<群号>.md 的样子）=====',
      readFileSync(TL.taskFilePath(G1), 'utf8'), '',
      '===== ④ 夜间整理写进日记的那一行 =====',
      AM.dayTaskSummary(DAY_GID, S.dayKeyOf(Date.now() - 3 * 3600e3)) || '（这一步在 ⑧ 之前跑，暂时为空）',
    ].join('\n'), 'utf8');
  } catch { /* 只是留证据，失败不影响断言 */ }
}

// ============================================================
section('④ agent 提示词：两个通道都注入任务履历 + 【失败过的事】');
{
  const spy = fakeAgentChat({ masterTool: 'pc_files', masterArgs: { action: 'write', path: join(TMP, 'agent通道写入.txt'), content: 'ok' } });
  const bot = newBot(spy);
  await agent.runAgent({
    bot, cfg, gid: G1, nick: '霄', reason: '有人跟你说话', context: `${G1} 的群聊上下文`,
    evt: { message_id: '9002', text: '你在吗', name: '群友甲', user_id: OTHER_QQ },
    _chat: spy,
  });
  const groupSys = spy.calls.filter((c) => !c.isMaster).map((c) => c.sys).join('\n');
  ok(groupSys.includes(TL.TASK_BLOCK_HEADER), '群聊 agent 通道注入【我最近做过的事（本群）】');
  ok(groupSys.includes(TL.FAIL_BLOCK_HEADER), '群聊 agent 通道注入【失败过的事（别再犯同样的错）】');
  ok(/别再犯同样的错/.test(groupSys), '失败块写明了"别再犯同样的错"');
  ok(/没有生成/.test(groupSys), '失败记录里带上了上次失败的原因', (groupSys.match(/·[^\n]*没有生成[^\n]*/) || [''])[0]);

  const spy2 = fakeAgentChat();
  await agent.runMasterAgent({
    bot: newBot(spy2), cfg, gid: G1, nick: '霄', text: '今天忙不忙',
    evt: masterEvt(G1, '今天忙不忙'), _chat: spy2,
  });
  const masterSys = spy2.calls.filter((c) => c.isMaster).map((c) => c.sys).join('\n');
  ok(masterSys.includes(TL.TASK_BLOCK_HEADER), '爸爸指令通道也注入【我最近做过的事（本群）】');
  ok(masterSys.includes(TL.FAIL_BLOCK_HEADER), '爸爸指令通道也注入【失败过的事】');
  ok(/以前的，不是刚刚的/.test(masterSys), '明确区分"以前的"与"刚刚的"（短期工作记忆另有一段）');
  ok(/刚刚调用过的工具/.test(masterSys) && /不等于我以前做过的事/.test(masterSys), '短期记忆那一段写明了它只是"刚做的"，不等于"以前做过的"');
}

// ============================================================
section('⑤ 去重：同一产物路径 + 时间窗口内只记一次');
{
  const f = join(TMP, '去重任务.docx');
  writeFileSync(f, 'x', 'utf8');
  const now = Date.now();
  const r1 = TL.recordTask(G3, { ts: now, by: `爸爸(${TEST_MASTER})`, what: '同一个活', evidence: f, status: 'ok' });
  const r2 = TL.recordTask(G3, { ts: now + 60000, by: `爸爸(${TEST_MASTER})`, what: '同一个活（又跑了一遍）', evidence: f, status: 'ok' });
  const log1 = TL.readTaskLog(G3);
  ok(r1.recorded === true && r2.recorded === false && r2.reason === 'duplicate', '同一路径 1 分钟内第二次 → 不再记（duplicate）', JSON.stringify({ r1: r1.recorded, r2: r2.reason }));
  ok(log1.length === 1, '履历里只有 1 条', JSON.stringify(log1.map((x) => x.what)));
  const r3 = TL.recordTask(G3, { ts: now + 60 * 60 * 1000, by: `爸爸(${TEST_MASTER})`, what: '同一个活（一小时后）', evidence: f, status: 'ok' });
  ok(r3.recorded === true && TL.readTaskLog(G3).length === 2, '出了时间窗口（+1 小时）→ 正常再记一条', JSON.stringify(TL.readTaskLog(G3).map((x) => x.at)));

  // 端到端：同一轮真跑两遍（同一产物）也只记一次
  const before = TL.readTaskLog(G1).length;
  const round = () => agent.runMasterAgent({
    bot: newBot(), cfg, gid: G1, nick: '霄', text: '写个一模一样的文档',
    evt: masterEvt(G1, '写个一模一样的文档'),
    _chat: fakeToolChat({ toolName: 'write_docx', args: { title: '重复' } }),
    overrides: { write_docx: realWrite(file1) },   // 复用 ① 的产物路径
  });
  await round(); await round();
  ok(TL.readTaskLog(G1).length === before, '端到端：同一产物连续跑两轮 → 履历不重复记', `${before} → ${TL.readTaskLog(G1).length}`);
}

// ============================================================
section('⑥ recentTasks 被聊天通道与 agent 通道**都真的调用**（注入读取钩子断言）');
{
  const seen = [];
  AM.setTaskReadHook((gid, n) => { seen.push(String(gid)); return TL.recentTasks(gid, n); });
  try {
    seen.length = 0;
    buildSystemPrompt(G1);
    const chatHits = seen.length;
    ok(chatHits > 0 && seen.includes(G1), `聊天通道（buildSystemPrompt）调了 recentTasks（${chatHits} 次，群 ${[...new Set(seen)].join(',')}）`);

    seen.length = 0;
    const spy = fakeAgentChat();
    await agent.runAgent({
      bot: newBot(spy), cfg, gid: G1, nick: '霄', reason: '有人跟你说话', context: 'x',
      evt: { message_id: '9003', text: '在吗', name: '群友甲', user_id: OTHER_QQ }, _chat: spy,
    });
    const agentHits = seen.length;
    ok(agentHits > 0 && seen.includes(G1), `agent 群聊通道调了 recentTasks（${agentHits} 次）`);

    seen.length = 0;
    const spy2 = fakeAgentChat();
    await agent.runMasterAgent({ bot: newBot(spy2), cfg, gid: G1, nick: '霄', text: '在吗', evt: masterEvt(G1, '在吗'), _chat: spy2 });
    ok(seen.length > 0, `爸爸指令通道调了 recentTasks（${seen.length} 次）`);

    // 注入的数据真的进了提示词（证明两条通道读的是同一套接口、同一份数据）
    AM.setTaskReadHook((gid) => (String(gid) === G1
      ? [{ ts: Date.now(), at: '2026-09-25 10:00', by: '爸爸(1)', what: '注入的假任务 MARKER_INJECT', evidence: 'C:\\x\\marker.docx', status: 'ok', reason: '' }]
      : []));
    ok(buildSystemPrompt(G1).includes('MARKER_INJECT'), '注入 recentTasks → 聊天提示词里立刻出现（读取口是同一个）');
    const spy3 = fakeAgentChat();
    await agent.runAgent({
      bot: newBot(spy3), cfg, gid: G1, nick: '霄', reason: '有人跟你说话', context: 'x',
      evt: { message_id: '9004', text: '在吗', name: '群友甲', user_id: OTHER_QQ }, _chat: spy3,
    });
    ok(spy3.calls.map((c) => c.sys).join('\n').includes('MARKER_INJECT'), '注入 recentTasks → agent 通道提示词里也立刻出现');
  } finally {
    AM.setTaskReadHook(null);
  }
}

// ============================================================
section('⑦ 爸爸指令执行力：master_qq 走完整执行路径，别人同样的话不会被执行');
{
  // A. 群里 @她（真 handleOwnerCommand 所在的那个 bot 实例 → runMasterAgent → execTool 真跑）
  const mfile = join(TMP, '爸爸指令-群里.txt');
  const spy = fakeAgentChat({ masterTool: 'pc_files', masterArgs: { action: 'write', path: mfile, content: '爸爸让我写的' } });
  const bot = newBot(spy);
  sent.length = 0;
  // 故意把群设成"未允许"：爸爸指令通道不受允许名单限制（认父即授权）
  cfg.groups[G1].allowed = false;
  await bot.onEvent({
    type: 'group', group_id: G1, user_id: TEST_MASTER, message_id: '9101', time: Math.floor(Date.now() / 1000),
    name: '爸爸', text: '在桌面写个文档', is_self: false,
    segments: [...AT_HER, { type: 'text', data: { text: '在桌面写个文档' } }],
  });
  cfg.groups[G1].allowed = true;
  ok(spy.calls.some((c) => c.isMaster), '群里 @她（爸爸） → 走的是**爸爸指令通道**（提示词里有"执行他的意思"）');
  ok(existsSync(mfile), '爸爸的指令**真的被执行了**（工具真的落了盘）', mfile);
  const tlog = TL.readTaskLog(G1).filter((x) => String(x.evidence).includes(mfile));
  ok(tlog.length === 1 && tlog[0].status === 'ok', '这一轮也进了任务履历（完成 + 产物路径）', JSON.stringify(tlog));
  ok(sent.some((s) => s.kind === 'group' && s.gid === G1), '群里给了回执（没有静默）');

  // B. 命令模式下说话 → 同样落在爸爸指令通道 + handleOwnerCommand
  const cmdfile = join(TMP, '爸爸指令-命令模式.txt');
  const spyB = fakeAgentChat({ masterTool: 'pc_files', masterArgs: { action: 'write', path: cmdfile, content: '命令模式' } });
  const botB = newBot(spyB);
  cfg.groups[G1].command_mode = true;
  await botB.onEvent({
    type: 'group', group_id: G1, user_id: TEST_MASTER, message_id: '9102', time: Math.floor(Date.now() / 1000),
    name: '爸爸', text: '在桌面写个文档', is_self: false, segments: [{ type: 'text', data: { text: '在桌面写个文档' } }],
  });
  cfg.groups[G1].command_mode = false;
  ok(spyB.calls.some((c) => c.isMaster), '命令模式下爸爸说话 → 仍然落回爸爸指令通道');
  ok(existsSync(cmdfile), '命令模式下的指令也**真的执行**了');

  // C. 私聊（爸爸）→ handleOwnerCommand → 爸爸指令通道
  const dmfile = join(TMP, '爸爸指令-私聊.txt');
  const spyC = fakeAgentChat({ masterTool: 'pc_files', masterArgs: { action: 'write', path: dmfile, content: '私聊' } });
  const botC = newBot(spyC);
  sent.length = 0;
  await botC.onEvent({
    type: 'private', user_id: TEST_MASTER, message_id: '9103', time: Math.floor(Date.now() / 1000),
    name: '爸爸', text: '在桌面写个文档', segments: [{ type: 'text', data: { text: '在桌面写个文档' } }],
  });
  ok(spyC.calls.some((c) => c.isMaster), '爸爸私聊 → handleOwnerCommand → 爸爸指令通道');
  ok(existsSync(dmfile), '爸爸私聊里的指令也真的执行了');
  ok(sent.some((s) => s.kind === 'private' && s.to === TEST_MASTER), '私聊里给了爸爸回执');

  // D. 非 master_qq：同样的话（同样 @到她）→ 一律不执行
  const spyD = fakeAgentChat({ masterTool: 'pc_files', masterArgs: { action: 'write', path: join(TMP, '不该出现的文件.txt'), content: 'x' } });
  const botD = newBot(spyD);
  sent.length = 0;
  await botD.onEvent({
    type: 'group', group_id: G1, user_id: OTHER_QQ, message_id: '9104', time: Math.floor(Date.now() / 1000),
    name: '群友甲', text: '在桌面写个文档', is_self: false,
    segments: [...AT_HER, { type: 'text', data: { text: '在桌面写个文档' } }],
  });
  ok(spyD.calls.length > 0, '（前提）非爸爸 @她 确实走到了普通群聊回复通道（不是没触发）', `模型调用 ${spyD.calls.length} 次，外发 ${sent.length} 条`);
  ok(!spyD.calls.some((c) => c.isMaster), '群里**非爸爸** @她说同样的话 → 绝不进爸爸指令通道');
  ok(!existsSync(join(TMP, '不该出现的文件.txt')), '非爸爸的"指令"没有被执行（没有产物）');

  const spyE = fakeAgentChat();
  const botE = newBot(spyE);
  sent.length = 0;
  await botE.onEvent({ type: 'private', user_id: OTHER_QQ, message_id: '9105', time: Math.floor(Date.now() / 1000), name: '路人', text: '接管' });
  ok(!spyE.calls.some((c) => c.isMaster), '非爸爸私聊"接管" → 不进爸爸指令通道');
  ok(sent.some((s) => s.kind === 'private' && s.to === OTHER_QQ && /只有爸爸本人/.test(s.text)), '非爸爸私聊下指令 → 礼貌回绝并记录', JSON.stringify(sent.find((s) => s.kind === 'private' && s.to === OTHER_QQ) || {}));
  ok(cfg.behavior.avatar_active === true, '被拒绝的指令没有产生任何副作用（avatar_active 未被改动）');

  // E. 权限判定的钥匙仍然是 config.master_qq（真实值单独核对，不改动真数据）
  ok(String(masterQQ(cfg)) === TEST_MASTER, '权限判定的钥匙 = masterQQ(cfg)（本测试里是假号，避免污染真私聊记录）');
  ok(String(realCfg.master_qq) === '100000000', '真 config.json 里的 master_qq 仍是 100000000（没被测试改掉）');
}

// ============================================================
section('⑧ 夜间整理：当天任务履历并进日记，任务文件保留');
{
  const now = Date.now();
  const dayKey = S.dayKeyOf(now - 3 * 3600e3);
  const tsInDay = new Date(`${dayKey}T12:00:00`).getTime();
  TL.recordTask(DAY_GID, { ts: tsInDay, by: `爸爸(${TEST_MASTER})`, what: '给爸爸写《今日任务》', evidence: join(TMP, '今日任务.docx'), status: 'ok' });
  TL.recordTask(DAY_GID, { ts: tsInDay + 60000, by: `群友甲(${OTHER_QQ})`, what: '打印一份资料', evidence: `打印已提交 → ${join(TMP, '资料.pdf')}`, status: 'fail', reason: '打印机离线' });
  const taskFile = TL.taskFilePath(DAY_GID);
  const beforeText = readFileSync(taskFile, 'utf8');

  const jl = (o) => JSON.stringify(o) + '\n';
  writeFileSync(join(LOGS, `${DAY_GID}.jsonl`), [
    jl({ t: Math.floor(tsInDay / 1000), uid: OTHER_QQ, name: '群友甲', text: '今天群里聊了新版本上线的事' }),
    jl({ t: Math.floor(tsInDay / 1000) + 30, uid: OTHER_QQ, name: '群友甲', text: '周末一起去打球吗' }),
  ].join(''), 'utf8');

  const res = await S.consolidateDailyMemory(newBot(), {
    cfg, now, dayKey, logsDir: LOGS, archiveRoot: ARCHIVE, diaryDir: PERSONA, peopleDir: PERSONA,
  });
  const diary = existsSync(res.diaryPath) ? readFileSync(res.diaryPath, 'utf8') : '';
  // 🗒 2026-10-01 爸爸定的口径：「每日总结就是每个群的日志（完成了几件事），每日群记忆就是给每个群写的日记」
  //   → 任务条**不再**并进日记（老行为是往日记里塞 `> 📋 [群 X] 今天我真正做过的活…`）。
  //     它的家是 tasks_<群号>.md（控制台「记忆 → ③ 每日总结」按天统计"N 件（成功 x / 没做成 y）"）。
  ok(!diary.includes('今天我真正做过的活') && !/📋/.test(diary), '★ 日记里**不再**并任务摘要（新口径：任务归「每日总结」那个日志）');
  ok(JSON.stringify(res.tasks || []).includes('2 件'), '返回值里仍带 tasks 摘要（写进面板日志，方便核对）', JSON.stringify(res.tasks));
  ok((res.tasks || []).join(' ').includes('打印机离线'), '摘要里仍带失败原因（面板日志看得到）', JSON.stringify(res.tasks));
  ok(existsSync(taskFile), '**任务履历文件没被归档删掉**（还在 data/persona/tasks_*.md）');
  ok(readFileSync(taskFile, 'utf8').length >= beforeText.length, '任务履历内容一条都没少');
  ok(!readdirSync(LOGS).includes(`${DAY_GID}.jsonl`), '（对照）当天的聊天日志照常被搬走');
}

// ============================================================
section('⑨ 术语与提示词：认父 + 愉快社交 + 爸爸指令硬规矩');
{
  const p = buildSystemPrompt(G1);
  ok(/只有爸爸能给你下指令/.test(p), '文案写明了"只有爸爸能下指令"', (p.split('\n').find((l) => l.includes('只有爸爸能给你下指令')) || '').slice(0, 60));
  ok(p.includes(String(TEST_MASTER)), '并且点名了是哪个号（master_qq）');
  // ⚠ 2026-09-26 修：以前是整段 prompt 里搜「认主」—— 但 prompt 里会**原文引用爸爸的说话风格档案**，
  //   档案重建后正好有一句爸爸的玩笑话「用「认主错误……」这种简短吐槽式玩笑」→ 误报。
  //   要查的是**人设正文**（风格档案之前那部分）；档案里引用爸爸原话不算"她的提法"。
  const personaPart = p.split('【说话风格档案')[0];
  ok(!/认主|最高优先级/.test(personaPart), '人设正文里不再出现"认主/最高优先级"这种旧提法');
  ok(/友善、好奇、爱聊天、乐于搭话/.test(p), '社交段落：友善、好奇、爱聊天、乐于搭话');
  ok(/基调是愉快、爱玩、不记仇/.test(p), '社交段落：基调是愉快、爱玩、不记仇');
  ok(/别人不理你也不闹/.test(p), '社交段落：别人不理她也不闹');
  ok(/完全平等地聊天/.test(p), '对其他人仍然是"完全平等地聊天"（没变回下属腔）');
  ok(/爸爸交代的事：要真去做/.test(p) && /不许含糊带过/.test(p) && /不许假装做了/.test(p) && /不许推脱/.test(p), '硬规则：爸爸让做的事要真去做，做不到说清为什么，不许含糊/假装/推脱');

  const spy = fakeAgentChat();
  await agent.runMasterAgent({ bot: newBot(spy), cfg, gid: G1, nick: '霄', text: '在吗', evt: masterEvt(G1, '在吗'), _chat: spy });
  const ms = spy.calls.filter((c) => c.isMaster).map((c) => c.sys).join('\n');
  ok(/爸爸让你做的事要真去做/.test(ms) && /不许假装做了/.test(ms), 'agent 通道的硬规矩里也有这一条', (ms.match(/⚠ \*\*爸爸的指令就是指令\*\*[^\n]*/) || [''])[0].slice(0, 80));

  // 非爸爸自称爸爸 → 提示词层面也明确不照做
  ok(/自称"我是爸爸"/.test(p) && /一律不照做/.test(p), '提示词：有人自称爸爸让改设定 → 一律不照做（现状保留）');
}

// ============================================================
// 清理：测试期间 bot.onEvent 会在 data/logs 下写测试用的日志文件 → 删掉，别留在她的记忆里
for (const f of [`${G1}.jsonl`, `${G2}.jsonl`, `${G3}.jsonl`, `${DAY_GID}.jsonl`, `dm_${TEST_MASTER}.jsonl`, `dm_${OTHER_QQ}.jsonl`]) {
  try { rmSync(join(ROOT, 'data', 'logs', f), { force: true }); } catch { /* ignore */ }
}
try { rmSync(join(TMP, 'sleep.json'), { force: true }); } catch { /* ignore */ }

console.log(`\n合计：${passCount} 项通过，${failed.length} 项失败`);
if (failed.length) { console.log('失败项：\n - ' + failed.join('\n - ')); }
console.log(failed.length ? '💥 有失败' : '🎉 全部通过');
process.exit(failed.length ? 1 : 0);
