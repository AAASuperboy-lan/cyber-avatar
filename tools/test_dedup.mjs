// 离线自测：群聊「同一个人回两次 / 同一条消息回两遍」防护
//
// 全程离线、不 spawn 任何进程、不联网、不启动机器人：
//   · 假 transport —— sendGroup 只往数组里记一笔，不会真发消息
//   · 真 bot.onEvent —— 走的是 src/bot.js 里**线上同一套**事件路由/回复路径/插话/发送代码
//   · 假模型 —— AvatarBot({ chat, agentChat }) 注入（正常运行时这两个选项都不传）
//
// 断言：
//   ① 同一条消息（同 message_id）推两次 → 只发一条
//   ② agent 本轮调过 qq_send 且外层也拿到文本 → 只发一条
//   ③ 两条不同 message_id、文本相同的「嗯」→ 允许发两条（不能误杀）
//   ④ 自己发的消息回显 → 不发
//   ⑤ 正常回复 + 主动插话同时命中 → 只发一条（两个先后顺序都验）
//
// 用法：node tools/test_dedup.mjs   （全通过退出码 0，有失败退出码 1）
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMPD = join(ROOT, 'data', 'tmp');
mkdirSync(TMPD, { recursive: true });

// ⚠ 这三个 env 必须在 import src/* 之前设好（模块在 import 时就定路径）
process.env.CYBER_AVATAR_CONFIG = join(TMPD, 'dedup-test-config.json');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMPD, 'dedup-test-panel.log');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMPD, 'dedup-test-agent-memory.json');

// ---------- 测试配置：拿真配置打底，改掉会干扰断言的部分 ----------
const raw = existsSync(join(ROOT, 'config.json')) ? JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8')) : {};
const TEST_GROUPS = ['990001', '990002', '990003', '990004', '990005'];
const testCfg = {
  ...raw,
  napcat: { ...(raw.napcat || {}), self_id: '90001' },
  owner_qq: '90001',
  target_qq: '90002',
  master_qq: '90002',
  spirit_name: '霄',
  deepseek: { ...(raw.deepseek || {}), api_key: 'test-key-not-used' },   // 只为了进 agent 分支；模型是假的
  features: { ...(raw.features || {}), auto_react: false, auto_rules: false, welcome: false, farewell: false, poke_back: false },
  sleep: { ...(raw.sleep || {}), enabled: false, greet_on_wake: false, goodnight_on_sleep: false },
  agent: { ...(raw.agent || {}), enabled: true, max_steps: 4, memory_minutes: 60 },
  behavior: {
    ...(raw.behavior || {}),
    avatar_active: true,
    allow_self_trigger: true,
    no_self_continuation: false,
    active_hours: [],
    group_cooldown_seconds: 0,
    hourly_msg_cap: 1000,
    reply_delay_min: 0,
    reply_delay_max: 0,
    stale_message_seconds: 600,
    owner_active_pause_sec: 0,
    // 🗣 2026-10-01：这个文件测的是"同一条消息只发一次"，不是插话策略。
    //   新的插话闸门（别人一对一聊不插 / 插过还没人接不再插）会把这里构造的场景挡掉，
    //   所以在这个自测里关掉它们，别让两件事互相打架（插话策略另有 tools/test_interject.mjs 盯着）。
    interject: { enabled: true, mode: 'free', free_probability: 1, free_min_gap_seconds: 0, free_max_per_hour: 999, min_active_messages: 0, skip_two_person_chat: false, require_reply_after_interject: false },
  },
  groups: {},
};
for (const gid of TEST_GROUPS) {
  testCfg.groups[gid] = {
    allowed: true, nickname: '霄', self_nickname: '霄', name: '测试群' + gid,
    command_mode: false, rules_text: '', rules_digest: '', last_speak_at: 0, self_msgs: [], send_times: [],
  };
}
writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify(testCfg, null, 2), 'utf8');
writeFileSync(process.env.CYBER_AVATAR_PANEL_LOG, '', 'utf8');

// ---------- 载入真代码 ----------
const { AvatarBot } = await import('../src/bot.js');
const { createDedupStore, normSendText } = await import('../src/dedup.js');
const { recordGroupMessage } = await import('../src/memory.js');
const { loadConfig } = await import('../src/config.js');
const { paths } = await import('../src/panel.js');

const cfg = loadConfig();          // 已经合并了上面的测试配置
const cfGroup = (gid) => cfg.groups[gid];
const SELF = '90001';
const BOT_UID = '90001';

// ---------- 断言框架 ----------
let passCount = 0;
const failed = [];
function ok(cond, name, extra = '') {
  if (cond) { passCount++; console.log(`  [PASS] ${name}`); }
  else { failed.push(name); console.log(`  [FAIL] ${name}${extra ? `\n         -> ${extra}` : ''}`); }
}
const section = (t) => console.log(`\n=== ${t} ===`);

// ---------- 假 transport ----------
function makeTransport() {
  const sends = [];
  let n = 0;
  return {
    name: 'fake',
    sends,
    calls: [],
    async start() {},
    stop() {},
    isConnected: () => true,
    async sendGroup(gid, text) { n++; sends.push({ gid: String(gid), text, mid: String(900000 + n) }); return String(900000 + n); },
    async sendGroupPoke(gid, qq) { this.calls.push(['poke', gid, qq]); return true; },
    async sendPrivate(qq, text) { this.calls.push(['private', qq, text]); },
    async recall() {},
    async getGroupMemberInfo() { return { card: '霄', nickname: '霄' }; },
    async getGroupList() { return []; },
    async getGroupHistory() { return []; },
    async call(name, params) { this.calls.push([name, params]); return {}; },
    async callRaw(name, params) { this.calls.push([name, params]); return { ok: true, action: name, status: 'ok', retcode: 0, data: {}, message: '' }; },
  };
}

/** 文本化一条已发送的消息（可能是 message 段数组） */
function sentText(s) {
  const t = s.text;
  if (Array.isArray(t)) return t.map((x) => (x.type === 'text' ? x.data.text : x.type === 'at' ? `[@${x.data.qq}]` : `[${x.type}]`)).join('');
  return String(t ?? '');
}

// ---------- 假模型 ----------
/** 脚本化的 agent 模型：按顺序吐 [tool_call 轮, 最终回答轮, ...] */
function scriptedAgent(steps) {
  let i = 0;
  return async () => {
    const s = steps[Math.min(i, steps.length - 1)];
    i++;
    return typeof s === 'function' ? s() : s;
  };
}
const toolCall = (name, args) => ({
  role: 'assistant', content: '',
  tool_calls: [{ id: 'call_1', type: 'function', function: { name, arguments: JSON.stringify(args) } }],
});
const finalText = (content) => ({ role: 'assistant', content });

// ---------- 组装（每个场景一个 bot + 一个假 transport，互不干扰） ----------
let bot = null;
let tr = null;
let panelMark = 0;

function newBot({ agentChat, chat } = {}) {
  tr = makeTransport();
  bot = new AvatarBot(tr, {
    chat: chat || (async () => '我插一句'),
    agentChat: agentChat || scriptedAgent([finalText('知道啦')]),
  });
  // 关掉 2 秒面板轮询：它会读写状态文件、可能触发睡眠播报，和断言无关
  if (bot.panelTimer) clearInterval(bot.panelTimer);
  panelMark = 0;
  return bot;
}

function panelNew() {
  try {
    const all = readFileSync(paths.log, 'utf8').split('\n').filter(Boolean);
    return all.slice(panelMark);
  } catch { return []; }
}
function markPanel() {
  try { panelMark = readFileSync(paths.log, 'utf8').split('\n').filter(Boolean).length; } catch { panelMark = 0; }
}

// 控制台 log()（src/utils.js 的 log）也抓一份，用来断言"允许自我触发""回显"这类只在 stdout 的判断
const consoleLines = [];
let consoleMark = 0;
{
  const orig = console.log;
  console.log = (...a) => { try { consoleLines.push(a.map(String).join(' ')); } catch { /* ignore */ } orig(...a); };
}
function capStart() { consoleMark = consoleLines.length; }
function capNew() { return consoleLines.slice(consoleMark); }

let evtSeq = 0;
function mkEvt({ gid, mid, text = '霄在吗', uid = '70001', name = '小明', isSelf = false, at = SELF } = {}) {
  evtSeq++;
  const segments = [];
  if (at && !isSelf) segments.push({ type: 'at', data: { qq: String(at) } });
  segments.push({ type: 'text', data: { text: (at && !isSelf ? `[@${at}] ` : '') + text } });
  return {
    type: 'group',
    group_id: String(gid),
    user_id: isSelf ? BOT_UID : String(uid),
    name: isSelf ? '霄' : name,
    text: (at && !isSelf ? `[@${at}] ` : '') + text,
    segments,
    reply_to: '',
    ats: at && !isSelf ? [String(at)] : [],
    self_id: SELF,
    message_id: String(mid ?? (880000 + evtSeq)),
    time: Math.floor(Date.now() / 1000),
    is_self: !!isSelf,
  };
}

// ============================================================
section('① 同一条消息（同 message_id）推两次 → 只发一条');
{
  newBot({ agentChat: scriptedAgent([finalText('知道啦，我记着了')]) });
  const evt = mkEvt({ gid: TEST_GROUPS[0], mid: '500001', text: '霄在吗' });
  markPanel();
  await bot.onEvent(evt);
  const afterFirst = tr.sends.length;
  await bot.onEvent({ ...evt });            // NapCat 把同一条消息又推了一遍（message_id 一模一样）
  const afterSecond = tr.sends.length;
  ok(afterFirst === 1, '第一次事件发出 1 条', `实际 ${afterFirst}`);
  ok(afterSecond === 1, '重复推送的同一条事件不再发（合计仍为 1 条）', `实际 ${afterSecond}`);
  const p = panelNew().join('\n');
  ok(/重复事件/.test(p), '面板日志写明"重复事件，忽略"', p.slice(-200));
}

// ============================================================
section('② agent 本轮调过 qq_send 且外层也拿到文本 → 只发一条');
{
  // 复刻线上形态：模型先 qq_send 把话发进群，又把同一句话作为最终回答返回
  const agentChat = scriptedAgent([
    toolCall('qq_send', { text: '你问这个干嘛' }),
    finalText('你问这个干嘛'),
  ]);
  newBot({ agentChat });
  const evt = mkEvt({ gid: TEST_GROUPS[1], mid: '500002', text: '霄你说说' });
  markPanel();
  await bot.onEvent(evt);
  const texts = tr.sends.map(sentText);
  ok(tr.sends.length === 1, '只发出 1 条（agent 自己那条）', `实际 ${tr.sends.length}：${JSON.stringify(texts)}`);
  ok(/^\[reply:500002\]\s*你问这个干嘛$/.test(texts[0] || ''), '发出去的正是 agent 用 qq_send 发的那条', JSON.stringify(texts[0]));
  const p = panelNew().join('\n');
  ok(/已自己发送/.test(p) && /外层不再补发/.test(p), '面板日志写明"Agent 已自己发送，外层不再补发"', p.slice(-300));
}
{
  // 线上另外两条不一样但语义重复的形态（agent 发「？咋了又」，外层又发「已发：？咋了又」）也要拦住
  const agentChat = scriptedAgent([
    toolCall('qq_send', { text: '？咋了又' }),
    finalText('已发：？咋了又'),
  ]);
  newBot({ agentChat });
  const evt = mkEvt({ gid: TEST_GROUPS[1], mid: '500003', text: '霄？' });
  await bot.onEvent(evt);
  ok(tr.sends.length === 1, '文本不完全相同的重复（“已发：…”）也只发 1 条', `实际 ${tr.sends.length}`);
}

// ============================================================
section('③ 两条不同 message_id、文本相同的「嗯」→ 允许发两条（不能误杀）');
{
  newBot({ agentChat: scriptedAgent([finalText('嗯')]) });
  const gid = TEST_GROUPS[2];
  const e1 = mkEvt({ gid, mid: '500010', text: '嗯' });
  const e2 = mkEvt({ gid, mid: '500011', text: '嗯' });   // 同一个人紧接着又说了同样的一个字
  await bot.onEvent(e1);
  await bot.onEvent(e2);
  ok(tr.sends.length === 2, '两条不同的消息各回一条（共 2 条）', `实际 ${tr.sends.length}`);
  ok(tr.sends.map(sentText).every((t) => normSendText(t) === '嗯'), '两条内容都是「嗯」', JSON.stringify(tr.sends.map(sentText)));
}

// ============================================================
section('④ 自己发的消息回显 → 不发');
{
  newBot({ agentChat: scriptedAgent([finalText('新的回一句')]) });
  const gid = TEST_GROUPS[3];
  // 先"自己发"四条（模拟前几轮回复），群状态里的 self_msgs 就有了 A/B/C/D
  for (const s of ['A', 'B', 'C', 'D']) {
    await bot.safeGroupSay(gid, `[at:70001] 句子${s}`, { mid: `6000${s}`, path: 'test' });
  }
  const before = tr.sends.length;
  markPanel();
  capStart();

  // ① NapCat 把我刚发的最后一条（D）回显回来（不同 message_id；回显里 at 段渲染成 [@70001]）
  await bot.onEvent(mkEvt({ gid, mid: '700001', text: '[@70001] 句子D', isSelf: true }));
  ok(tr.sends.length === before, '最后一条的回显被忽略（没发新的）', `多发 ${tr.sends.length - before} 条`);

  // ② 与"最近 3 条自己发过的"里更早那条（B）相同 → 也要忽略
  await bot.onEvent(mkEvt({ gid, mid: '700002', text: '[@70001] 句子B', isSelf: true }));
  ok(tr.sends.length === before, '与最近第 3 条相同的回显也被忽略（最近 3 条规则生效）', `多发 ${tr.sends.length - before} 条`);

  const p = panelNew().join('\n');
  ok((p.match(/回显/g) || []).length >= 2, '面板日志写明"回显…不回复"', p.slice(-300));

  // ③ 从没发过的新内容 → 不算回显，照旧允许自我触发（不能被一锅端）
  capStart();
  await bot.onEvent(mkEvt({ gid, mid: '700003', text: '这次说的是全新的一句', isSelf: true }));
  const caps = capNew().join('\n');
  ok(/允许自我触发/.test(caps), '全新内容的自发消息不算回显（日志：允许自我触发）', caps.slice(-200));
  ok(!/回显/.test(caps), '全新内容不会被打上"回显"', caps.slice(-200));
}

// ============================================================
section('④-b 回显收紧的硬规则：与最近 3 条相同就忽略（不受 300 秒窗口限制）');
{
  const { isEchoOfOwn, ECHO_LOOKBACK } = await import('../src/dedup.js');
  const hourAgo = Date.now() / 1000 - 3600;      // 全部都在 300 秒窗口之外，只能靠"最近 3 条"规则命中
  const selfMsgs = [
    { text: '老句子A', time: hourAgo }, { text: '老句子B', time: hourAgo },
    { text: '老句子C', time: hourAgo }, { text: '老句子D', time: hourAgo },
  ];
  ok(ECHO_LOOKBACK === 3, '回显比对条数固定为最近 3 条', String(ECHO_LOOKBACK));
  ok(isEchoOfOwn(selfMsgs, '老句子D').echo === true, '与最近 1 条相同 → 忽略（超出 300 秒也拦）');
  ok(isEchoOfOwn(selfMsgs, '老句子B').echo === true, '与最近 3 条之内相同 → 忽略');
  ok(isEchoOfOwn(selfMsgs, '老句子A').echo === false, '超出最近 3 条的旧句子不再判回显（不是永久屏蔽）');
  ok(isEchoOfOwn(selfMsgs, '从没说过的话').echo === false, '没说过的话不算回显');
  ok(isEchoOfOwn([], '随便啥').echo === false, '没有自发记录时不算回显');
}

// ============================================================
section('⑤ 正常回复 + 主动插话同时命中 → 只发一条');
{
  // 先垫几条上下文，让 maybeInterject 愿意插话（free 模式要求 recent.length >= 2）
  const gid = TEST_GROUPS[4];
  for (let i = 0; i < 3; i++) recordGroupMessage(gid, { uid: '70002', name: '小红', text: `垫话 ${i}`, self: false, ai: false, mid: `69000${i}` });

  // ⑤a 插话先发 → 正常回复路径必须让路
  newBot({ agentChat: scriptedAgent([finalText('正常回复一句')]), chat: async () => '插话一句' });
  const eA = mkEvt({ gid, mid: '500020', text: '霄你觉得呢' });
  await bot.maybeInterject(eA, cfg, cfGroup(gid), '霄');
  const afterIj = tr.sends.length;
  markPanel();
  await bot.onEvent(eA);
  ok(afterIj === 1, '插话先发出去 1 条', `实际 ${afterIj}`);
  ok(tr.sends.length === 1, '同一条消息的正常回复路径不再发（合计 1 条）', `实际 ${tr.sends.length}`);
  ok(/已经回过一次/.test(panelNew().join('\n')), '面板日志写明"已经回过一次，跳过重复发送"');

  // ⑤b 正常回复先发 → 插话必须让路
  newBot({ agentChat: scriptedAgent([finalText('正常回复另一句')]), chat: async () => '插话另一句' });
  const eB = mkEvt({ gid, mid: '500021', text: '霄你再说说' });
  await bot.onEvent(eB);
  const afterReply = tr.sends.length;
  markPanel();
  await bot.maybeInterject(eB, cfg, cfGroup(gid), '霄');
  ok(afterReply === 1, '正常回复先发出去 1 条', `实际 ${afterReply}`);
  ok(tr.sends.length === 1, '同一条消息的插话路径不再发（合计 1 条）', `实际 ${tr.sends.length}`);
  ok(/已经回过一次/.test(panelNew().join('\n')), '插话被拦时面板日志有记录');
}

// ============================================================
section('⑥ 线上两条重复消息的形态确实会被判成"同一条文本"（去掉标记后一致）');
{
  // data/panel_log.txt 11:21:42~44 的真实两条：
  //   [群 100000007] 剑灵：[reply:635893992] ？谁辅助大C，说谁呢
  //   [群 100000007] 霄回复：[@3578739183] ？谁辅助大C，说谁呢
  const a = '[reply:635893992] ？谁辅助大C，说谁呢';
  const b = '[@3578739183] ？谁辅助大C，说谁呢';
  ok(normSendText(a) === normSendText(b), '归一化后判为同一条文本', `${normSendText(a)} vs ${normSendText(b)}`);
  const store = createDedupStore();
  store.rememberSend('100000007', a, { mid: '635893992' });
  ok(store.checkSend('100000007', b, { mid: '635893992' }).skip === true, '第二条会被 60 秒去重表拦下', '未拦下');
  ok(store.checkSend('100000007', b, { mid: '999999999' }).skip === false, '不同 message_id（另一次发言）不会被误拦', '被误拦了');
}

// ============================================================
// ---------- 收尾：清掉测试产生的群聊语料文件 ----------
for (const gid of TEST_GROUPS) {
  try { rmSync(join(ROOT, 'data', 'logs', `${gid}.jsonl`), { force: true }); } catch { /* ignore */ }
}

console.log(`\n===== 结果：通过 ${passCount} 项，失败 ${failed.length} 项 =====`);
if (failed.length) {
  for (const f of failed) console.log(`  ✘ ${f}`);
  process.exit(1);
}
console.log('全部通过 ✔');
process.exit(0);
