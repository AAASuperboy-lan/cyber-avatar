// 🧪 端到端：走**真 bot.onEvent**，钉住"交给发送层的东西"和"最终发出去的东西"
// ─────────────────────────────────────────────────────────────────────────────
// 为什么要有它（2026-10-09 事故）：
//   群里出现 `[object Object],[object Object]` —— 根因是群回复那条路把**消息段数组**当文本传给了发送层。
//   tools/test_outgoing_marks.mjs 钉的是"发送层自己"（纯函数级）；
//   这个文件钉的是**上层调用方**：谁敢再往 transport.sendGroup 里塞数组，这里立刻红。
//   顺带钉住"表情禁令"：她就算写了 [表情14]/[face:14]，也不许变成表情段、更不许漏成字面文字。
//
// 全程离线：假 transport（只记录，不真发）、假模型、真 bot.js / 真 utils / 真 split_reply。
// 用法：node tools/test_send_payload_clean.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMPD = join(ROOT, 'data', 'tmp');
mkdirSync(TMPD, { recursive: true });

// ⚠ 必须在 import src/* 之前设好（模块在 import 时定路径）
process.env.CYBER_AVATAR_CONFIG = join(TMPD, 'sendpay-test-config.json');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMPD, 'sendpay-test-panel.log');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMPD, 'sendpay-test-agent-memory.json');
// ⚠ 2026-10-11 修（真实污染事故）：本测试原来**只**改了 config / 面板日志 / agent 记忆，
//   没改聊天日志目录 → memory.js 按默认路径把 fixture 群 991001（小明/霄）写进了**她真实的**
//   data/logs/991001.jsonl（54 条，00:00 一直到 11:13），那目录会被月度记忆归档扫进去。
//   现在把聊天日志/人设/任务目录全部指到 data/tmp。
process.env.CYBER_AVATAR_LOG_DIR = join(TMPD, 'sendpay-logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMPD, 'sendpay-persona');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMPD, 'sendpay-persona');
mkdirSync(process.env.CYBER_AVATAR_LOG_DIR, { recursive: true });

const raw = existsSync(join(ROOT, 'config.json')) ? JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8')) : {};
const GID = '991001';
const SELF = '90001';
const FRIEND = '90002';
const testCfg = {
  ...raw,
  napcat: { ...(raw.napcat || {}), self_id: SELF },
  owner_qq: SELF, target_qq: FRIEND, master_qq: FRIEND, spirit_name: '霄',
  deepseek: { ...(raw.deepseek || {}), api_key: 'test-key-not-used' },
  features: { ...(raw.features || {}), auto_react: false, auto_rules: false, welcome: false, farewell: false, poke_back: false },
  sleep: { ...(raw.sleep || {}), enabled: false, greet_on_wake: false, goodnight_on_sleep: false },
  behavior: {
    ...(raw.behavior || {}),
    avatar_active: true, allow_self_trigger: true, no_self_continuation: false,
    active_hours: [], group_cooldown_seconds: 0, hourly_msg_cap: 1000,
    reply_delay_min: 0, reply_delay_max: 0, stale_message_seconds: 600, owner_active_pause_sec: 0,
    // ⚠ 2026-10-13：本测试的样例回复有 30 来字，而"最大回复字数"是爸爸会随手调的活参数（他那会儿调到了 20）
    //   → 会被 structuralPass 的"太长"拦掉，测试就假红。这里钉死宽上限：测的是"交给发送层的东西干不干净"，与调参无关。
    max_reply_chars: 400,
    // ⚠ 这个文件测的是"发出去的东西干不干净"，不是插话策略 → 关掉插话闸门，避免它把场景挡掉
    interject: { enabled: false, mode: 'off', free_probability: 0, free_min_gap_seconds: 999, free_max_per_hour: 0, min_active_messages: 0, skip_two_person_chat: true, require_reply_after_interject: true },
    split_reply: { ...((raw.behavior || {}).split_reply || {}), enabled: true },
  },
  // ⚠ 关掉 agent 腿：否则 @ 消息会被 agent 接走，脚本里给的 chat 回复就用不上了（这不是我们要测的东西）
  agent: { ...(raw.agent || {}), enabled: false },
  groups: FRIEND ? { [GID]: { allowed: true, nickname: '霄', self_nickname: '霄', name: '测试群', command_mode: false, rules_text: '', rules_digest: '', last_speak_at: 0, self_msgs: [], send_times: [] } } : {},
};
writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify(testCfg, null, 2), 'utf8');
writeFileSync(process.env.CYBER_AVATAR_PANEL_LOG, '', 'utf8');

// ---------- 载入真代码 ----------
const { AvatarBot } = await import('../src/bot.js');
const { loadConfig } = await import('../src/config.js');
const { richToMessage, messageToReadable } = await import('../src/utils.js');
const { splitReply, stripSplitTag } = await import('../src/split_reply.js');
await loadConfig();

let pass = 0; const failed = [];
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ✅ ' + name); } else { failed.push(name); console.log('  ❌ ' + name + (extra ? '\n       → ' + extra : '')); } };
const section = (t) => console.log('\n=== ' + t + ' ===');

// ---------- 假 transport：只记录，不真发 ----------
function makeTransport() {
  const sends = [];
  const privates = [];
  const pokes = [];
  let n = 0;
  return {
    name: 'fake', sends, privates, pokes,
    async start() {}, stop() {}, isConnected: () => true,
    async sendGroup(gid, text) { n++; sends.push({ gid: String(gid), text }); return String(900000 + n); },
    async sendPrivate(qq, text) { privates.push({ qq: String(qq), text }); },
    async sendGroupPoke(gid, qq) { pokes.push(String(qq)); return true; },
    async recall() {},
    async getGroupMemberInfo() { return { card: '霄', nickname: '霄' }; },
    async getGroupList() { return []; },
    async getGroupHistory() { return []; },
    async call() { return {}; },
    async callRaw(name) { return { ok: true, action: name, status: 'ok', retcode: 0, data: {}, message: '' }; },
  };
}

// ---------- 把"交给 transport 的东西"按发送层的做法处理一遍（等价于 onebot.js 里那段） ----------
function throughSendLayer(handed) {
  const safeText = Array.isArray(handed) ? messageToReadable(handed) : handed;   // 发送层的兜底
  const parts = splitReply(safeText, null);
  const out = [];
  if (parts.length > 1) {
    for (const p of parts) {
      const m = richToMessage(p);
      out.push(m.kind === 'array' ? m.segments : p);
    }
  } else {
    const clean = stripSplitTag(safeText);
    const msg = richToMessage(clean);
    const message = msg.kind === 'array' ? msg.segments : msg.text;
    if (!(typeof message === 'string' && !message.trim())) out.push(message);
  }
  return out;
}
const dumpOf = (x) => (typeof x === 'string' ? x : JSON.stringify(x));
const hasObjObject = (arr) => arr.some((x) => dumpOf(x).includes('[object Object]'));
const hasFace = (arr) => arr.some((x) => dumpOf(x).includes('"type":"face"'));
const hasLiteralFaceMark = (arr) => arr.some((x) => /\[(?:face\s*:?\s*\d+|表情\s*\d+)\]/i.test(typeof x === 'string' ? x : JSON.stringify(x)));

let bot = null, tr = null, evtSeq = 0;
function newBot(reply) {
  tr = makeTransport();
  bot = new AvatarBot(tr, { chat: async () => reply, agentChat: async () => ({ role: 'assistant', content: '知道啦' }) });
  if (bot.panelTimer) clearInterval(bot.panelTimer);
  return bot;
}
function mkEvt(text = '霄在吗') {
  evtSeq++;
  return {
    type: 'group', group_id: GID, user_id: '70001', name: '小明',
    text: `[@${SELF}] ${text}`,
    segments: [{ type: 'at', data: { qq: SELF } }, { type: 'text', data: { text: `[@${SELF}] ${text}` } }],
    reply_to: '', ats: [SELF], self_id: SELF,
    message_id: String(700000 + evtSeq), time: Math.floor(Date.now() / 1000), is_self: false,
  };
}

// ─────────────────────────────────────────────────────────────
section('① 她带标记回复时，交给 transport 的必须是**字符串**（不是段数组）');
{
  const reply = '[@90002] 我好好的喵～刚刚就是跟你说个晚安[表情14]';
  newBot(reply);
  await bot.onEvent(mkEvt());
  ok(tr.sends.length >= 1, '确实发出去了（' + tr.sends.length + ' 条）', JSON.stringify(tr.sends));
  const handed = tr.sends.map((s) => s.text);
  ok(handed.every((x) => typeof x === 'string'), '★ 每一条交给 transport 的都是字符串，不是数组', handed.map((x) => (Array.isArray(x) ? '数组' : typeof x)).join('、'));
  const out = handed.flatMap(throughSendLayer);
  ok(!hasObjObject(out), '★★ 走完发送层之后没有 [object Object]', out.map(dumpOf).join(' | ').slice(0, 200));
  ok(!hasFace(out), '没有表情段（表情已禁）', out.map(dumpOf).join(' | ').slice(0, 200));
  ok(!hasLiteralFaceMark(out), '也没有把 [表情14] 当字面文字漏出去', out.map(dumpOf).join(' | ').slice(0, 200));
  ok(out.some((x) => dumpOf(x).includes('晚安')), '正文还在（别把话也吃掉了）', out.map(dumpOf).join(' | ').slice(0, 200));
}

section('② 各种写法都不能漏');
{
  const cases = [
    ['半角带冒号', '[@90002] 嗯嗯[face:14]'],
    ['无冒号', '[@90002] 嗯嗯[face14]'],
    ['中文表情', '[@90002] 嗯嗯[表情14]'],
    ['全角括号', '[@90002] 嗯嗯［face:14］'],
    ['全角数字', '[@90002] 嗯嗯[face:１４]'],
    ['emoji 写法', '[@90002] 嗯嗯[emoji:14]'],
    ['只有表情', '[表情14]'],
  ];
  for (const [label, reply] of cases) {
    newBot(reply);
    await bot.onEvent(mkEvt('测试' + label));
    const out = tr.sends.map((s) => s.text).flatMap(throughSendLayer);
    const bad = hasObjObject(out) || hasFace(out) || hasLiteralFaceMark(out);
    ok(!bad, label + ' → 干净', out.map(dumpOf).join(' | ').slice(0, 160));
  }
}

section('③ 只有标记、没有文字的回复：不发空消息（会被判"回复为空"并重试生成）');
{
  newBot('[poke:90002]');
  await bot.onEvent(mkEvt());
  ok(tr.sends.length === 0, '没发任何文字消息', JSON.stringify(tr.sends));
  ok(tr.pokes.length === 0, '只有标记时也不会凭空戳（整条被判为空）', JSON.stringify(tr.pokes));
}

section('③b 有文字 + 戳一戳：文字照发，戳照戳');
{
  newBot('知道啦[poke:90002]');
  await bot.onEvent(mkEvt());
  ok(tr.sends.length >= 1, '文字发出去了', JSON.stringify(tr.sends));
  ok(tr.pokes.length === 1 && tr.pokes[0] === '90002', '戳一戳也发了', JSON.stringify(tr.pokes));
  const out = tr.sends.map((s) => s.text).flatMap(throughSendLayer);
  ok(!hasObjObject(out) && !hasFace(out), '文字里没有占位符、也没有表情段', out.map(dumpOf).join(' | ').slice(0, 160));
}

section('④ 拿她真实说过的话再跑一遍（回放回归）');
{
  const real = [];
  // 数据源一：她自己的短期记忆（agent 腿记的"我说过的话"）
  try {
    const mem = JSON.parse(readFileSync(join(ROOT, 'data', 'agent_memory.json'), 'utf8'));
    for (const g of Object.values(mem.groups || {})) for (const s of (g.says || [])) if (s && s.text) real.push(String(s.text));
  } catch { /* ignore */ }
  // 数据源二：本地语料里她发出去的话（更全，带着 [表情14] 这类真实写法）
  try {
    for (const f of readdirSync(join(ROOT, 'data', 'logs'))) {
      if (!f.endsWith('.jsonl')) continue;
      for (const l of readFileSync(join(ROOT, 'data', 'logs', f), 'utf8').split('\n')) {
        if (!l.trim()) continue;
        let o; try { o = JSON.parse(l); } catch { continue; }
        if (o && (o.ai === true || o.self === true) && o.text) real.push(String(o.text));
      }
    }
  } catch { /* ignore */ }
  const withMarks = [...new Set(real)].filter((t) => /\[(?:face|表情|at|@|reply|poke|img)/i.test(t)).slice(-40);
  if (!withMarks.length) ok(true, '（没有可回放的历史发言，跳过）');
  else {
    let bad = 0, sample = '';
    for (const t of withMarks) {
      const out = throughSendLayer(t);
      if (hasObjObject(out) || hasFace(out) || hasLiteralFaceMark(out)) { bad++; if (!sample) sample = t + ' → ' + out.map(dumpOf).join(' | '); }
    }
    ok(bad === 0, '回放 ' + withMarks.length + ' 条她的真实发言（含 [表情14]/[@QQ] 等写法）→ 全部干净', sample);
  }
}

console.log(`\n结果：${pass} 通过 / ${failed.length} 失败\n`);
if (failed.length) { console.log('失败项：\n  - ' + failed.join('\n  - ')); process.exit(1); }
process.exit(0);
