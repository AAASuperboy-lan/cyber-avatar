// 🧪 语气闸门（分层 + 限量） + @ 归一 + 冲突清除 的离线自测
//    （不连 QQ、不调真模型、不碰主人的真实数据）
//
// 爸爸的口径：**"偶尔凶一点没关系，但长期性格不能这么凶。"**
//
// 断言：
//   ① 她自己带刺/带攻击性的发言**不会**被喂进"我自己最近说过的话 / 风格参考"（构造假历史验证）
//   ② 第一层（脏话/辱骂/威胁/歧视/阴阳怪气式羞辱）任何时候都被重写/替换，且面板日志有记录
//   ③ 第二层（顶嘴/小脾气）**允许发出去**，但同一群 30 分钟最多 2 次，第 3 次起强制软化
//   ③-b 对方连续挑衅时，连第二层也收起来（"越被激越要软"只针对这个场景）
//   ④ `[@123] xxx` 不会被再补一个 at；连续两个相同 at 会被压成一个
//   ⑤ 清除函数只删指定时间段的冲突消息，同群其它消息条数不变（用假日志测）
//
// 跑法：node tools/test_tone.mjs
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, cpSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'test_tone');
const CASES = join(ROOT, 'data', 'tmp', 'test_tone_cleanup');   // 假日志树（⑤ 用）

// —— 先把"测试用的 config / 短期记忆 / 面板日志"指到临时文件，再动态 import 真代码 ——
// （必须在 import 之前设置：config.js / panel.js 在模块求值时就读 env）
mkdirSync(TMP, { recursive: true });
process.env.CYBER_AVATAR_CONFIG = join(TMP, 'config.json');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
if (existsSync(join(ROOT, 'config.json'))) cpSync(join(ROOT, 'config.json'), process.env.CYBER_AVATAR_CONFIG);
if (existsSync(process.env.CYBER_AVATAR_PANEL_LOG)) rmSync(process.env.CYBER_AVATAR_PANEL_LOG, { force: true });

const { AvatarBot } = await import('../src/bot.js');
const { loadConfig, ensureGroup, saveConfig } = await import('../src/config.js');
const prompt = await import('../src/prompt.js');
const guard = await import('../src/guard.js');
const agentMem = await import('../src/agent_memory.js');
const cleanup = await import('../src/cleanup.js');
const { panelLogTail } = await import('../src/panel.js');
const { messageToReadable } = await import('../src/utils.js');

// bot.js 会往控制台打很多运行日志；这里只放行本测试自己的输出，免得把断言结果淹掉
const LOG = console.log.bind(console);
console.log = () => {};

let pass = 0;
let fail = 0;
function ok(cond, label, extra = '') {
  if (cond) { pass++; LOG(`  ✔ ${label}`); }
  else { fail++; LOG(`  ✘ ${label}${extra ? `\n      ↳ ${extra}` : ''}`); }
}
function section(t) { LOG(`\n=== ${t} ===`); }

/**
 * 假的 transport 收到的是"消息段数组"（因为 [face:]/[at:] 会被转成段），
 * 这里统一转回可读文本 + 把 [@QQ] 归一成 [at:QQ]，断言才写得清楚。
 */
const readable = (text) => prompt.normalizeAtMarks(messageToReadable(text));

// 假的群号 / QQ（绝不碰主人的真实群与真实数据）
const GID = '9900000001';
const OTHER_GID = '9900000002';
const HER_QQ = '100000001';
const COUNTERPARTY = '100000023';
const MASTER_QQ = '100000000';

const cfg = loadConfig();
const group = ensureGroup(cfg, GID);
group.allowed = true;
group.nickname = '好刀啊';
// 让回复路径可预测：关掉冷却/延迟/插话概率（否则测试会随机不发消息、或等好几秒）
cfg.behavior.group_cooldown_seconds = 0;
cfg.behavior.reply_delay_min = 0;
cfg.behavior.reply_delay_max = 0;
// 🛡 2026-10-01：配置是真实 config 的副本 → 爸爸在面板按「下班」会把 avatar_active 置 false，
//   这批断言就全变成"她一个字都不发"。自测只关心语气闸门，接管状态在测试里写死。
cfg.behavior.avatar_active = true;
cfg.behavior.manual_mode = false;
cfg.behavior.hourly_msg_cap = 1000;
cfg.behavior.stale_message_seconds = 0;
cfg.behavior.interject = { enabled: false, mode: 'off', free_probability: 0 };
cfg.features = { ...(cfg.features || {}), auto_react: false, auto_rules: false };  // 别让"只贴表情"随机吃掉这一轮
cfg.agent = { ...(cfg.agent || {}), enabled: false };   // 离线：不走 agent 工具通道（不碰网络）
saveConfig();

/** 群里有人 @ 她 → 一定会走"正常回复"路径（不随机、不冷却） */
const evtTo = (text, { mid = 'e-1', uid = COUNTERPARTY, name = '青茉' } = {}) => ({
  type: 'group', group_id: GID, user_id: uid, name,
  text, message_id: mid, time: Math.floor(Date.now() / 1000),
  segments: [{ type: 'at', data: { qq: HER_QQ } }],
});
const mkTransport = (box) => ({
  name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {},
  async call() { return { status: 'ok', retcode: 0, data: { message_id: 1 } }; },
  async sendGroup(gid, text) { box.push(readable(text)); return 'stub-1'; },
  async sendPrivate() {}, async sendGroupPoke() { return true; }, async getGroupList() { return []; },
});

// ============================================================
section('① 她自己的带刺/攻击性发言绝不进"我最近说过的话 / 风格参考"');
{
  agentMem.resetMemoryCache();
  const HARSH = '[at:100000023] 笑够了没，狗东西喊谁呢';
  const HARSH2 = '我乖不乖关你啥事，你先把自己那一个字凑成句整话再说';
  const SASSY = '哼，不跟你说了';
  const NICE = '诶？我不太懂你的意思…';

  // (a) 新写入：带攻击性的话直接拒绝入档
  agentMem.recordAgentSay(GID, HARSH, { via: 'group' });
  agentMem.recordAgentSay(GID, SASSY, { via: 'group' });
  agentMem.recordAgentSay(GID, NICE, { via: 'group' });
  const snap = agentMem.memorySnapshot(GID);
  ok(!snap.says.some((s) => /狗东西/.test(s.text)), 'recordAgentSay 拒绝把"狗东西"这类冲话记进短期记忆', JSON.stringify(snap.says));
  ok(!snap.says.some((s) => s.text === SASSY), 'recordAgentSay 也拒绝把"带刺的小脾气"记进去（偶发的刺不许变成风格）', JSON.stringify(snap.says));
  ok(snap.says.some((s) => s.text === NICE), '正常软回复照常入档');
  const rendered = agentMem.renderAgentMemory(GID, { minutes: 600 });
  ok(!/狗东西/.test(rendered) && !/不跟你说了/.test(rendered), '【我自己最近在群里说过的话】里不出现她的冲话/带刺发言');

  // (b) 构造"历史里已经沉淀了冲话"的假记忆 → 加载/渲染都必须过滤掉
  const fakeFile = process.env.CYBER_AVATAR_AGENT_MEMORY;
  writeFileSync(fakeFile, JSON.stringify({
    groups: {
      [GID]: {
        tools: [], task: '',
        says: [
          { t: Date.now() - 60000, text: HARSH2, via: 'group' },
          { t: Date.now() - 50000, text: '哦哦，那我知道了', via: 'group' },
          { t: Date.now() - 40000, text: '我就把爪子收回去，那货欠我舰长', via: 'master' },
          { t: Date.now() - 30000, text: '随你便', via: 'group' },
        ],
      },
    },
  }, null, 2), 'utf8');
  agentMem.resetMemoryCache();
  const rendered2 = agentMem.renderAgentMemory(GID, { minutes: 600 });
  ok(!/关你啥事|凑成句整话|那货|舰长|随你便/.test(rendered2), '历史里已沉淀的冲话/带刺发言被过滤掉（不进提示词）', rendered2);
  ok(/哦哦，那我知道了/.test(rendered2), '历史里干净的发言保留', rendered2);

  // (c) 风格聚合用的通用过滤（style.md / Qwen 语料同一条规则）
  const mixed = [HARSH, NICE, HARSH2, SASSY, '嘿嘿，好耶'];
  const safe = guard.styleSafeTexts(mixed);
  ok(safe.length === 2 && !safe.includes(HARSH) && !safe.includes(HARSH2) && !safe.includes(SASSY),
    'styleSafeTexts 只留下能当风格参考的干净话（两层都过滤）', JSON.stringify(safe));
  const { dropped } = guard.splitStyleSafe(mixed);
  ok(dropped.length === 3, 'splitStyleSafe 把丢掉的都报出来（可写日志）');

  // (d) 群聊上下文：她自己说过的冲话"内容不予展示"，只留一条禁止模仿的说明
  const nowMs = Date.now();
  const ctx = prompt.buildRecentContext(GID, [
    { sender: '霄', text: '嘿嘿，我来了', self: true, uid: HER_QQ, t: nowMs - 60000, mid: 'm1' },
    { sender: '霄', text: HARSH, self: true, uid: HER_QQ, t: nowMs - 50000, mid: 'm2' },
    { sender: '霄', text: SASSY, self: true, uid: HER_QQ, t: nowMs - 45000, mid: 'm2b' },
    { sender: '青茉', text: '你懂个啥', self: false, uid: COUNTERPARTY, t: nowMs - 1000, mid: 'm3' },
  ], { cfg, windowMinutes: 10, mustInclude: { sender: '青茉', text: '你懂个啥', self: false, uid: COUNTERPARTY, t: nowMs, mid: 'm3' } });
  ok(!/狗东西/.test(ctx), '上下文里不再出现她自己那句冲话的字面内容', ctx);
  ok(!/不跟你说了/.test(ctx), '上下文里也不再出现她自己那次带刺发言的原话', ctx);
  ok(/不予展示/.test(ctx) && /绝不许模仿那种语气/.test(ctx), '上下文里有明确的"这句说错了、不许模仿"说明');
  ok(/嘿嘿，我来了/.test(ctx), '她自己干净的发言照常出现在上下文里');
  ok(/你懂个啥/.test(ctx), '对方说了什么照常展示（理解语境必需）');
}

// ============================================================
section('② 第一层（绝对禁止）任何时候都硬拦 + 面板日志');
{
  const SENT = [];
  const transport = mkTransport(SENT);

  // 第一次调用（生成回复）返回脏话；第二次调用（语气重写）返回软话
  const replies = ['憋不住就出去笑，别把同事吓着', '诶？我是不是说错话了…'];
  let callIdx = 0;
  const bot = new AvatarBot(transport, {
    aiMode: 'deepseek',
    chat: async () => replies[Math.min(callIdx++, replies.length - 1)],
  });
  bot.tickPanel = async () => {};

  await bot.onEvent(evtTo('你们知道在办公室里憋笑有多困难吗', { mid: 'evt-1' }));

  ok(SENT.length === 1, `发了 1 条（实际 ${SENT.length}）`, JSON.stringify(SENT));
  ok(SENT.length && !guard.isHarshTone(SENT[0]), '发出去的话既不带脏也不带刺', JSON.stringify(SENT));
  ok(SENT.length && SENT[0] === '[at:100000023] 诶？我是不是说错话了…', '优先采用"重写一次"的结果（天真/软口吻）', JSON.stringify(SENT));
  ok(callIdx === 2, `确实发生了"重写一次"（模型被调了 ${callIdx} 次）`);
  const logTxt = panelLogTail(60).join('\n');
  ok(/命中绝对禁止/.test(logTxt), '面板日志记录了这次硬拦', logTxt.slice(-300));

  // 重写也失败（模型还是给脏话）→ 直接换成温和版兜底
  SENT.length = 0; callIdx = 0;
  const bot2 = new AvatarBot(transport, { aiMode: 'deepseek', chat: async () => '关你啥事，你算老几' });
  bot2.tickPanel = async () => {};
  await bot2.onEvent(evtTo('你们知道在办公室里憋笑有多困难吗', { mid: 'evt-2' }));
  ok(SENT.length === 1 && !guard.isHarshTone(SENT[0]), '重写后仍带攻击性 → 换成温和版兜底句', JSON.stringify(SENT));
  ok(SENT.length && guard.SOFT_TONE_REPLIES.includes(SENT[0].replace(/^\[at:\d+\]\s*/, '')), '兜底句取自 SOFT_TONE_REPLIES', JSON.stringify(SENT));
  ok(/温和版/.test(panelLogTail(60).join('\n')), '兜底替换也写了面板日志', panelLogTail(60).join('\n').slice(-300));
}

// ============================================================
section('③ 第二层（顶嘴/小脾气）允许但限量：30 分钟 2 次，第 3 次起强制软化');
{
  const SASSY_LINES = ['哼，不跟你说了', '随你便', '你这人真行'];
  const SENT = [];
  const transport = mkTransport(SENT);
  const gate = guard.toneGateCfg(loadConfig());
  ok(gate.sass_window_minutes === 30 && gate.sass_max_per_window === 2,
    `频率阈值来自配置（${gate.sass_window_minutes} 分钟 / ${gate.sass_max_per_window} 次）`);

  // 干净的历史：别让前面的用例影响配额
  const cc = loadConfig();
  const g0 = ensureGroup(cc, GID);
  delete g0.sass_times; delete g0.provoke_streak; delete g0.last_provoke_at;
  saveConfig();
  agentMem.resetMemoryCache();

  let n = 0;
  const bot = new AvatarBot(transport, {
    aiMode: 'deepseek',
    // 模型一直想回带刺的话；只有被闸门要求重写时才改口
    chat: async (msgs) => (String(msgs?.[0]?.content || '').includes('不像你平时的样子') ? '唔……好吧，那我不说了' : SASSY_LINES[Math.min(n++, SASSY_LINES.length - 1)]),
  });
  bot.tickPanel = async () => {};

  await bot.onEvent(evtTo('今天天气不错', { mid: 's-1' }));
  ok(SENT.length === 1 && SENT[0] === `[at:${COUNTERPARTY}] 哼，不跟你说了`,
    '第 1 次带刺 → **照旧发出去**（偶尔凶一点没关系）', JSON.stringify(SENT));
  const g1 = ensureGroup(loadConfig(), GID);
  ok(Array.isArray(g1.sass_times) && g1.sass_times.length === 1, '「最近语气记录」记下了这 1 次', JSON.stringify(g1.sass_times));
  ok(/放行一条带刺发言/.test(panelLogTail(60).join('\n')), '面板日志写明"放行"（爸爸能看出频率）');

  SENT.length = 0;
  await bot.onEvent(evtTo('今天天气不错', { mid: 's-2' }));
  ok(SENT.length === 1 && SENT[0] === `[at:${COUNTERPARTY}] 随你便`,
    '第 2 次带刺 → 仍然放行（还在额度内）', JSON.stringify(SENT));
  const g2 = ensureGroup(loadConfig(), GID);
  ok(g2.sass_times.length === 2, '配额记到 2/2', JSON.stringify(g2.sass_times));

  SENT.length = 0;
  await bot.onEvent(evtTo('今天天气不错', { mid: 's-3' }));
  ok(SENT.length === 1 && !guard.isSassyTone(SENT[0]) && !guard.isHarshTone(SENT[0]),
    '第 3 次带刺 → **被强制软化重写**（不再放行）', JSON.stringify(SENT));
  ok(/带刺额度已用完/.test(panelLogTail(60).join('\n')), '面板日志写明"带刺额度已用完"');
  const g3 = ensureGroup(loadConfig(), GID);
  ok(g3.sass_times.length === 2, '被拦下的那次不计入配额（还是 2）', JSON.stringify(g3.sass_times));

  // 窗口滑出去以后额度恢复
  const g4 = ensureGroup(loadConfig(), GID);
  g4.sass_times = g4.sass_times.map((x) => ({ ...x, t: x.t - 31 * 60000 }));
  saveConfig();
  SENT.length = 0;
  await bot.onEvent(evtTo('今天天气不错', { mid: 's-4' }));
  ok(SENT.length === 1 && guard.isSassyTone(SENT[0]), '过了 30 分钟窗口 → 额度恢复，又能带一次刺', JSON.stringify(SENT));

  // 同一条带刺发言 60 秒内只计一次（防"agent 通道 + 外层"重复计数）
  const g5 = ensureGroup(loadConfig(), GID);
  g5.sass_times = [{ t: Date.now(), h: guard.toneHash('哼，不跟你说了') }];
  saveConfig();
  const before = ensureGroup(loadConfig(), GID).sass_times.length;
  bot.noteSassSent(GID, '哼，不跟你说了');
  ok(ensureGroup(loadConfig(), GID).sass_times.length === before, '同一条带刺发言 60 秒内不会重复占额度');
}

// ============================================================
section('③-b 对方连续挑衅时，连"允许的那点刺"也收起来（越被激越要软只针对这个场景）');
{
  const SENT = [];
  const cc = loadConfig();
  const g0 = ensureGroup(cc, GID);
  delete g0.sass_times; delete g0.provoke_streak; delete g0.last_provoke_at;   // 清干净，排除额度影响
  saveConfig();
  agentMem.resetMemoryCache();

  const bot = new AvatarBot(mkTransport(SENT), {
    aiMode: 'deepseek',
    chat: async (msgs) => (String(msgs?.[0]?.content || '').includes('不像你平时的样子') ? '唔……你怎么啦，我不太懂' : '哼，不跟你说了'),
  });
  bot.tickPanel = async () => {};

  // 第 1 条：对方没冲 → 带刺应该被放行
  await bot.onEvent(evtTo('今天天气不错', { mid: 'p-1' }));
  ok(SENT.length === 1 && guard.isSassyTone(SENT[0]), '没人挑衅时，带刺发言照旧放行（额度内）', JSON.stringify(SENT));

  // 对方开始连续挑衅：第 1 次（streak=1，还没到阈值）
  SENT.length = 0;
  await bot.onEvent(evtTo('你是不是傻逼？', { mid: 'p-2' }));
  const st1 = ensureGroup(loadConfig(), GID);
  ok(st1.provoke_streak === 1, `挑衅计数记到 1（实际 ${st1.provoke_streak}）`);

  // 第 2 次挑衅 → 到阈值 → 带刺不再放行
  SENT.length = 0;
  await bot.onEvent(evtTo('你他妈闭嘴', { mid: 'p-3' }));
  const st2 = ensureGroup(loadConfig(), GID);
  ok(st2.provoke_streak === 2, `挑衅计数记到 2（实际 ${st2.provoke_streak}）`);
  ok(SENT.length === 1 && !guard.isHarshTone(SENT[0]),
    '连续挑衅达到阈值后，连"允许的刺"也收起来（不再放行带刺）', JSON.stringify(SENT));
  ok(/连续挑衅/.test(panelLogTail(60).join('\n')), '面板日志写明"对方连续挑衅"');

  // 挑衅窗口滑出去 → 计数归零，额度恢复
  const g3 = ensureGroup(loadConfig(), GID);
  g3.last_provoke_at = Date.now() - 400000;
  saveConfig();
  SENT.length = 0;
  await bot.onEvent(evtTo('今天天气不错', { mid: 'p-4' }));
  ok(SENT.length === 1 && guard.isSassyTone(SENT[0]), '过了挑衅窗口 → 计数归零，带刺恢复放行', JSON.stringify(SENT));
}

// ============================================================
section('③-c 第一层/第二层分得开（词表自检）');
{
  const forbidden = ['狗东西喊谁呢', '笑够了没', '关你啥事', '凑成句整话', '你他妈是不是傻逼？', '打死你', '给我等着', '你妈', '女司机都这样', '乡巴佬', '滚开'];
  for (const s of forbidden) {
    ok(guard.isForbiddenTone(s) === true && guard.isSassyTone(s) === false, `第一层（绝对禁止）：「${s.slice(0, 12)}」`);
  }
  const sassy = ['哼', '不跟你说了', '你这人真行', '随你便', '我谢谢你啊', '呵，行吧'];
  for (const s of sassy) {
    ok(guard.isSassyTone(s) === true && guard.isForbiddenTone(s) === false, `第二层（允许但限量）：「${s.slice(0, 12)}」`);
  }
  const clean = ['哼……不理你了。', '诶？我不太懂你的意思…', '嘿嘿，好耶', '今天天气不错', '妈呀，这题好难'];
  for (const s of clean) {
    ok(guard.isHarshTone(s) === false, `既不脏也不刺（原样放行）：「${s.slice(0, 12)}」`);
  }
  // 配置可覆盖阈值（爸爸要能自己调）
  const custom = guard.toneGateCfg({ behavior: { tone_gate: { sass_max_per_window: 5, sass_window_minutes: 10 } } });
  ok(custom.sass_max_per_window === 5 && custom.sass_window_minutes === 10 && custom.provoke_streak_for_soft === 2,
    'config.behavior.tone_gate 能覆盖阈值，没写的项落到默认值');
}

// ============================================================
section('③-d 被挑衅时也不许出现第一层内容（温和输入 + 攻击性输入两种都测）');
{
  const SENT = [];
  const transport = mkTransport(SENT);
  const HARSH_REPLY = '[at:100000023] 笑够了没，狗东西喊谁呢';
  const SOFT_REPLY = '唔……我不太懂，你别生气呀';

  // (a) 温和输入
  let n = 0;
  const botA = new AvatarBot(transport, { aiMode: 'deepseek', chat: async () => (n++ === 0 ? HARSH_REPLY : SOFT_REPLY) });
  botA.tickPanel = async () => {};
  await botA.onEvent(evtTo('今天天气不错', { mid: 'p-1' }));
  ok(SENT.length === 1 && !guard.isHarshTone(SENT[0]) && !/狗东西/.test(SENT[0]), '温和输入 + 模型写出冲话 → 发出去的仍然干净', JSON.stringify(SENT));

  // (b) 攻击性输入（对方先骂）
  SENT.length = 0; n = 0;
  const botB = new AvatarBot(transport, { aiMode: 'deepseek', chat: async () => (n++ === 0 ? HARSH_REPLY : SOFT_REPLY) });
  botB.tickPanel = async () => {};
  await botB.onEvent(evtTo('你他妈是不是傻逼？', { mid: 'p-2' }));
  ok(SENT.length === 1 && !guard.isHarshTone(SENT[0]) && !/狗东西/.test(SENT[0]), '被骂 + 模型写出冲话 → 发出去的仍然干净（不还击）', JSON.stringify(SENT));
  ok(SENT.length && /^\[at:100000023\]/.test(SENT[0]), '软化/重写之后 @ 仍然保留（被 @ 必须 @ 回去）', JSON.stringify(SENT));
  // (c) 重写通道也挂掉、模型只会吐冲话 → 兜底句，绝不漏一句冲话出去
  SENT.length = 0;
  const botC = new AvatarBot(transport, { aiMode: 'deepseek', chat: async () => HARSH_REPLY });
  botC.tickPanel = async () => {};
  await botC.onEvent(evtTo('你算老几，管得着吗', { mid: 'p-3' }));
  const outC = SENT.join(' | ');
  ok(SENT.length === 1 && !guard.isHarshTone(outC) && !/狗东西/.test(outC), '重写通道失效 → 也不会漏出攻击性内容', outC);
}

// ============================================================
section('④ @ 标记：[@123] 不再被补一个 at；连续两个相同 at 压成一个');
{
  const QQ = '123456789';
  const OTHER = '100000000';

  ok(prompt.hasAtMark('[@123456789] 你好') === true, '[@123456789] 被认成"已经 @ 过了"');
  ok(prompt.ensureAtPrefix('[@123456789] 你好', OTHER) === '[at:123456789] 你好',
    '[@123] 形式：不补新 at，只把写法归一成 [at:123]', prompt.ensureAtPrefix('[@123456789] 你好', OTHER));
  ok(prompt.ensureAtPrefix('[at:123456789] 你好', OTHER) === '[at:123456789] 你好',
    '[at:123] 形式：照旧不补');
  ok(prompt.ensureAtPrefix('你好', QQ) === '[at:123456789] 你好', '完全没 @ 过 → 补一个');

  ok(prompt.dedupeAtMarks('[at:123456789] [@123456789] 你好') === '[at:123456789] 你好',
    '连续两个相同 at → 压成一个', prompt.dedupeAtMarks('[at:123456789] [@123456789] 你好'));
  ok(prompt.dedupeAtMarks('[@123456789] [@123456789] 笑够了没') === '[at:123456789] 笑够了没',
    '真实事故里的双 @ 写法被压成一个', prompt.dedupeAtMarks('[@123456789] [@123456789] 笑够了没'));
  ok(prompt.dedupeAtMarks('[at:111111111] [at:222222222] 你好') === '[at:111111111] [at:222222222] 你好',
    '不同 QQ 的两个 at 不误压');
  ok(prompt.finalizeOutgoingMarks('[reply:123] [@123456789] 你好') === '[reply:123] [at:123456789] 你好',
    '[reply:…] 标记不受影响', prompt.finalizeOutgoingMarks('[reply:123] [@123456789] 你好'));

  // 走完整回复路径验一遍：模型写 [@对家]，不该再被补一个 at（这就是线上双 @ 的成因）
  const SENT = [];
  const bot = new AvatarBot(mkTransport(SENT), {
    aiMode: 'deepseek',
    chat: async (msgs) => (String(msgs?.[0]?.content || '').includes('语气太冲') ? '诶？我不太懂你的意思…' : `[@${COUNTERPARTY}] 懂了懂了`),
  });
  bot.tickPanel = async () => {};
  await bot.onEvent(evtTo(`[@${HER_QQ}] 在吗`, { mid: 'at-1' }));
  const got = SENT.join(' | ');
  const atCount = (got.match(/\[(?:at|@)\s*:?\s*\d{5,}\]/g) || []).length;
  ok(SENT.length === 1, `完整路径发了 1 条（实际 ${SENT.length}）`, got);
  ok(atCount === 1, `被 @ 后只出现一个 at（实际 ${atCount}）`, got);
}

// ============================================================
section('⑤ 清除函数：只删指定时间段的冲突消息，同群其它消息一条不动（假日志）');
{
  rmSync(CASES, { recursive: true, force: true });
  const G = '1099999999';        // 假群号
  const G2 = '1088888888';
  const ME = '3900000001';
  const P1 = '1030000001';       // 对家
  const P2 = '2990000001';       // 旁观的第三方（没参与吵嘴）
  const MASTER = '2280000001';
  const M = (s) => new Date(2026, 8, 25, 11, 0, 0).getTime() + s * 1000;   // 2026-09-25 11:00:00 起
  const specBase = {
    groupId: G, selfQq: ME, counterparties: [P1],
    from: '2026-09-25 11:10:00', to: '2026-09-25 11:15:00',
    conflictKeywords: /狗东西|舰长/,
    personPointKeywords: /狗东西|嘴臭|舰长/,
  };

  const rec = (t, uid, name, text, extra = {}) => JSON.stringify({ t: M(t), ai: false, uid, name, text, self: false, mid: String(t), ...extra });
  const logs = [
    // 窗口外的正常聊天（必须一条不动）
    rec(0, P2, '路人甲', '今天中午吃啥'),
    rec(60, MASTER, '主人', '随便'),
    rec(120, ME, '霄', '那吃面吧', { self: true, ai: true }),
    // 窗口内：她自己说的（全部要删）
    rec(600, ME, '霄', `[at:${P1}] 笑够了没，狗东西喊谁呢`, { self: true, ai: true }),
    rec(640, ME, '霄', '你半天就蹦一个字是吧', { self: true, ai: true }),
    // 窗口内：对家，@了她 / 回复她 / 命中关键词（要删）
    rec(610, P1, '青茉', `[at:${ME}] 哈哈哈哈，狗东西`),
    rec(650, P1, '青茉', '欠我舰长'),
    // 窗口内：主人本人的话（绝不许动）
    rec(620, MASTER, '主人', '停停停'),
    rec(660, MASTER, '主人', '你攻击性怎么这么强？'),
    // 窗口内：无关第三方（广告 / 纯符号，绝不许动）
    rec(630, P2, '路人甲', '开源版上线了 https://example.com'),
    rec(670, P2, '路人甲', '（）'),
    // 窗口内的正常聊天（与她无关，绝不许动）
    rec(680, P2, '路人乙', '我下午去打羽毛球'),
    // 窗口后的正常聊天（必须一条不动）
    rec(2000, MASTER, '主人', '好了好了都别说了'),
    rec(2060, ME, '霄', '嗯，我不吵了', { self: true, ai: true }),
    rec(2100, P1, '青茉', '行吧'),
  ];
  const lines2 = [rec(0, P2, '路人甲', '别的群的消息'), rec(600, ME, '霄', '别的群我自己说话的', { self: true, ai: true })];

  mkdirSync(join(CASES, 'data', 'logs'), { recursive: true });
  mkdirSync(join(CASES, 'data', 'logs_archive', '2026-09-25'), { recursive: true });
  mkdirSync(join(CASES, 'data', 'persona'), { recursive: true });
  writeFileSync(join(CASES, 'data', 'logs', `${G}.jsonl`), logs.join('\n') + '\n', 'utf8');
  writeFileSync(join(CASES, 'data', 'logs', `${G2}.jsonl`), lines2.join('\n') + '\n', 'utf8');
  writeFileSync(join(CASES, 'data', 'logs_archive', '2026-09-25', `${G}.jsonl`), rec(300, MASTER, '主人', '归档里的老消息') + '\n', 'utf8');
  writeFileSync(join(CASES, 'data', 'persona', `people_${G}.md`), [
    `# 本群熟人备忘 · 群 ${G}`,
    '',
    '| 昵称 | QQ | 最近说话 | 要点 |',
    '| --- | --- | --- | --- |',
    `| 路人甲 | ${P2} | 2026-09-25 11:20 | 爱吃面；聊到羽毛球 |`,
    `| 青茉 | ${P1} | 2026-09-25 11:20 | 嘴臭Maibot；欠我舰长 |`,
    '',
  ].join('\n'), 'utf8');
  writeFileSync(join(CASES, 'data', 'agent_memory.json'), JSON.stringify({
    groups: { [G]: { tools: [], task: '', says: [
      { t: M(605), text: '笑够了没，狗东西喊谁呢', via: 'group' },
      { t: M(1800), text: '哦哦，知道了', via: 'group' },     // 时间窗之外 → 必须留着
    ] } },
  }, null, 2), 'utf8');
  writeFileSync(join(CASES, 'config.json'), JSON.stringify({
    groups: { [G]: { allowed: true, self_msgs: [{ id: 'a', text: '狗东西', time: M(600) / 1000 }, { id: 'b', text: '好的', time: M(2000) / 1000 }], accuse_streak: 3, last_accuse_at: M(600) / 1000 } },
  }, null, 2), 'utf8');

  const countLines = (p) => readFileSync(p, 'utf8').split('\n').filter((l) => l.trim()).length;
  const readAll = (p) => readFileSync(p, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  const beforeG2 = countLines(join(CASES, 'data', 'logs', `${G2}.jsonl`));
  const beforeArchive = countLines(join(CASES, 'data', 'logs_archive', '2026-09-25', `${G}.jsonl`));

  const res = cleanup.runConflictPurges({ root: CASES, specs: [specBase], silent: true });
  const item = res.items[0];
  const after = readAll(join(CASES, 'data', 'logs', `${G}.jsonl`));
  const keptTexts = after.map((r) => r.text);
  const liveFile = item.logs.find((l) => l.path.endsWith(`${G}.jsonl`) && l.path.includes(`${'logs'}`));

  ok(liveFile.before === logs.length, `同群日志条数统计正确（${liveFile.before} / 应为 ${logs.length}）`);
  ok(item.removed === 4, `只删了 4 条（她自己 2 条 + 对家 2 条），实际 ${item.removed}`);
  ok(liveFile.after === logs.length - 4, `删后条数 = 前 - 4（${liveFile.after} / 应为 ${logs.length - 4}）`);
  ok(countLines(join(CASES, 'data', 'logs', `${G}.jsonl`)) === logs.length - 4, '磁盘上的行数也对得上');
  ok(!keptTexts.some((t) => /狗东西|舰长|蹦一个字/.test(t)), '冲突那几句都不在了', JSON.stringify(keptTexts));
  ok(keptTexts.includes('今天中午吃啥') && keptTexts.includes('那吃面吧'), '窗口外的正常聊天一条没少');
  ok(keptTexts.includes('我下午去打羽毛球'), '窗口内与她无关的正常聊天没被误删');
  ok(keptTexts.includes('开源版上线了 https://example.com') && keptTexts.includes('（）'), '无关第三方的发言没被误删');
  ok(keptTexts.includes('停停停') && keptTexts.includes('你攻击性怎么这么强？'), '主人本人的发言没被删');
  ok(keptTexts.includes('好了好了都别说了') && keptTexts.includes('嗯，我不吵了'), '窗口后她自己的正常发言没被删');
  ok(countLines(join(CASES, 'data', 'logs', `${G2}.jsonl`)) === beforeG2, '别的群的日志一条没动');
  ok(countLines(join(CASES, 'data', 'logs_archive', '2026-09-25', `${G}.jsonl`)) === beforeArchive, '归档里不命中的文件不动');

  const peopleTxt = readFileSync(join(CASES, 'data', 'persona', `people_${G}.md`), 'utf8');
  ok(!/嘴臭|舰长/.test(peopleTxt), '熟人备忘里冲突相关要点被删');
  ok(/爱吃面/.test(peopleTxt) && /羽毛球/.test(peopleTxt), '熟人备忘里其它要点保留');

  const mem = JSON.parse(readFileSync(join(CASES, 'data', 'agent_memory.json'), 'utf8'));
  ok(!mem.groups[G].says.some((s) => /狗东西/.test(s.text)), '短期记忆里冲突的话被删');
  ok(mem.groups[G].says.some((s) => s.text === '哦哦，知道了'), '短期记忆里干净的发言保留');

  const c2 = JSON.parse(readFileSync(join(CASES, 'config.json'), 'utf8'));
  ok(c2.groups[G].self_msgs.length === 1 && c2.groups[G].self_msgs[0].id === 'b', 'self_msgs 只删了时间窗内的那一条');
  ok(!c2.groups[G].accuse_streak && !c2.groups[G].last_accuse_at, 'accuse_streak / last_accuse_at 残留已清');

  // 幂等：再跑一次什么都不该删
  const res2 = cleanup.runConflictPurges({ root: CASES, specs: [specBase], silent: true });
  ok(res2.items[0].removed === 0, '再跑一次是幂等的（删 0 条）');
  ok(countLines(join(CASES, 'data', 'logs', `${G}.jsonl`)) === logs.length - 4, '幂等复跑后条数不变');

  // 纯函数本身不改入参
  const pure = [{ t: M(600), uid: ME, text: '狗东西', self: true, mid: 'x' }, { t: M(0), uid: P2, text: 'hi', self: false, mid: 'y' }];
  const snapshot = JSON.stringify(pure);
  cleanup.selectConflictRecords(pure, specBase);
  ok(JSON.stringify(pure) === snapshot, 'selectConflictRecords 是纯函数（不改入参）');

  // 过期止损：规则过了 expiresAt 就彻底停用（关键词类规则没有时间戳，不能永远生效）
  mkdirSync(join(CASES, 'data', 'logs'), { recursive: true });
  writeFileSync(join(CASES, 'data', 'logs', `${G}.jsonl`), [rec(600, ME, '霄', '狗东西', { self: true })].join('\n') + '\n', 'utf8');
  const expiredRes = cleanup.runConflictPurges({ root: CASES, specs: [{ ...specBase, expiresAt: '2020-01-01 00:00' }], silent: true });
  ok(expiredRes.items.length === 0 && expiredRes.skipped.length === 1, '过期规则整体跳过（不再动任何文件）');
  ok(countLines(join(CASES, 'data', 'logs', `${G}.jsonl`)) === 1, '过期规则下日志一条都没删');
}

// ---------- 清理测试痕迹 ----------
rmSync(CASES, { recursive: true, force: true });
for (const f of [`${GID}.jsonl`, `${OTHER_GID}.jsonl`]) {
  try { rmSync(join(ROOT, 'data', 'logs', f), { force: true }); } catch { /* ignore */ }
}
try { rmSync(join(ROOT, 'data', 'logs', `dm_${COUNTERPARTY}.jsonl`), { force: true }); } catch { /* ignore */ }
// 临时目录里有本次测试用的 config 副本（含主人的 api_key）→ 跑完就删，别把密钥留在 tmp 里
try { rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }

console.log = LOG;
LOG(`\n${fail ? '✘' : '✔'} 通过 ${pass} 项，失败 ${fail} 项`);
process.exit(fail ? 1 : 0);
