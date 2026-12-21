// tools/test_addressee.mjs —— 「这条话是对谁说的」自测
// ─────────────────────────────────────────────────────────────────────────────
// 爸爸 2026-10-15："有时候不是在和她讲话，但是她回了不是在对她说的话。"
// 现场（群 100000002，2026-10-15）：
//   · 18:09:17 她引用 A 的歌词「你的呼吸像雨滴渗入我的爱里」回"爸爸你在唱歌呀？"
//   · 18:12:44 她引用蒙觊的"有点难受"回"怎么了你，也难受上了？"
//   · 18:43:13 她引用蒙觊的"谁懂高钙羊肉"回"高钙羊肉是啥呀"
//   这三条被引用的消息：既没 @ 她、没喊她名字、也不是在回她 —— 全是别人之间的话。
//
// 守住四条（全线离线：假 transport / 假模型 / 临时数据目录，不连 QQ、不联网）：
//   ① A→B 的纯对话（没提到她）→ 她**不以"收件人"身份**回答那条（不引用它、不答它里面的提问）
//   ② A 说了话但 **@ 她** → 照常回
//   ③ A **回她的消息**（reply 指向她的 mid）→ 照常回
//   ④ A 只是**顺着她上一句**接话（确实在跟她说）→ 照常回（别误杀，爸爸喜欢她会聊）
//   附带：她真要主动搭话时，不许用 [reply:别人的消息] 去引别人的对话。
// 用法：node tools/test_addressee.mjs
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'addressee');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });

process.env.CYBER_AVATAR_CONFIG = join(TMP, 'config.json');
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_REMINDERS = join(TMP, 'reminders.json');
process.env.CYBER_AVATAR_DM_WHITELIST = join(TMP, 'dm_wl.json');

const GID = '990201';
const SELF = '90001';        // 她（小号）
const DAD = '90002';         // 爸爸（大号）
const P1 = '910011';         // 甲
const P2 = '910012';         // 乙
const MYNAME = '霄';

function baseCfg(interject) {
  return {
    owner_qq: SELF, target_qq: DAD, master_qq: DAD, spirit_name: MYNAME,
    napcat: { self_id: SELF }, deepseek: { api_key: 'test-key-not-used' },
    sleep: { enabled: false }, pc: {}, vision: {}, agent: { enabled: true, memory_minutes: 60 },
    features: { auto_react: false, auto_rules: false, welcome: false, farewell: false, poke_back: false },
    behavior: {
      avatar_active: true, allow_self_trigger: true, no_self_continuation: false, active_hours: [],
      group_cooldown_seconds: 0, addressed_cooldown_seconds: 0, hourly_msg_cap: 1000,
      reply_delay_min: 0, reply_delay_max: 0, stale_message_seconds: 600, owner_active_pause_sec: 0,
      max_recent_context: 16, context_window_minutes: 10, max_reply_chars: 400,
      interject,
    },
    dm_whitelist: { enabled: false },
    groups: {
      [GID]: {
        allowed: true, name: '自测群', nickname: MYNAME, self_nickname: MYNAME, target_card: 'A',
        command_mode: false, rules_text: '', rules_digest: '', last_speak_at: 0,
        self_msgs: [], send_times: [], interject_times: [],
      },
    },
  };
}
const writeCfg = (ij) => writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify(baseCfg(ij), null, 2), 'utf8');
writeCfg({ enabled: false });
writeFileSync(process.env.CYBER_AVATAR_PANEL_LOG, '', 'utf8');

const { AvatarBot } = await import('../src/bot.js');
const { loadConfig, resetCache } = await import('../src/config.js');
const { recordGroupMessage } = await import('../src/memory.js');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

function makeBot({ chat = async () => '在的呀', agentChat = async () => ({ content: '在的呀' }) } = {}) {
  const sends = [];
  let n = 0;
  const transport = {
    name: 'fake', sends, isConnected: () => true, start() {}, stop() {}, setHandler() {},
    async sendGroup(gid, text) { n++; sends.push({ gid: String(gid), text }); return String(700000 + n); },
    async sendPrivate() {}, async sendGroupPoke() { return true; }, async recall() {},
    async getGroupMemberInfo() { return { card: MYNAME, nickname: MYNAME }; },
    async getGroupList() { return []; }, async getGroupHistory() { return []; },
    async call() { return {}; }, async callRaw() { return { status: 'ok', retcode: 0, data: {} }; },
  };
  const bot = new AvatarBot(transport, { aiMode: 'deepseek', chat, agentChat });
  bot.tickPanel = async () => {};
  return { bot, sends };
}
const mkEvt = ({ uid, name, text, mid, at = [], reply = null }) => {
  const segments = at.map((q) => ({ type: 'at', data: { qq: String(q) } }));
  if (reply) segments.push({ type: 'reply', data: { id: String(reply) } });
  return {
    type: 'group', group_id: GID, user_id: String(uid), name,
    text: reply ? `[回复${reply}]${text}` : text,
    message_id: String(mid), segments, time: Math.floor(Date.now() / 1000),
  };
};
const textOf = (s) => (typeof s.text === 'string' ? s.text : JSON.stringify(s.text));
const clearRecent = () => {
  const c = loadConfig();
  c.groups[GID].self_msgs = [];
  writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify(c, null, 2), 'utf8');
  resetCache();
};

// ============================================================
section('① A→B 的纯对话（没提到她）→ 不以"收件人"身份回答那条');
{
  resetCache();
  const { bot } = makeBot();
  const cfg = loadConfig();
  const group = cfg.groups[GID];

  // 甲↔乙 的你来我往，全程没提她
  recordGroupMessage(GID, { uid: P1, name: '甲', text: '做直播什么的，我一直都是入世不入仕', self: false, ai: false, mid: 'b1' });
  recordGroupMessage(GID, { uid: P2, name: '乙', text: '你当初为什么选择做直播？', self: false, ai: false, mid: 'b2' });
  recordGroupMessage(GID, { uid: P1, name: '甲', text: '因为喜欢', self: false, ai: false, mid: 'b3' });
  // 她 30 秒前说过话（这正是旧口径"像是在问你"的钩子：她 3 分钟内说过话 + 句子里有"你"）
  recordGroupMessage(GID, { uid: SELF, name: MYNAME, text: '我也喜欢那句话', self: true, ai: true, mid: 'b4' });

  // ★ 乙 回**甲**的话，句子里带"你"、还带问号 —— 收件人是甲，不是她
  const toA = mkEvt({ uid: P2, name: '乙', text: '那你觉得呢？', mid: 'b5', reply: 'b3' });
  const to = bot.addressee(toA, group, GID, SELF, DAD);
  ok(to.toOther === true, '★ 判据：乙"回甲的消息"→ 收件人是甲（toOther）', JSON.stringify(to));
  ok(/回的是别人的消息/.test(to.why), '判据理由写清了"回的是别人的消息"', to.why);
  ok(bot.shouldReply(toA, group, SELF, MYNAME) === null,
    '★ 没有把她当收件人（shouldReply 返回 null，不去答这个问别人的问题）',
    String(bot.shouldReply(toA, group, SELF, MYNAME)));
  // 对照：这句话本身满足旧口径的两个钩子（有"你" + 有问号 + 她刚说过话），所以旧口径一定会误判
  const t = toA.text.trim();
  const oldAsksYou = /(?:你|您)/.test(t);
  const oldAsking = /[?？]|吗|呢|怎么|为什么|为啥|在哪|哪儿|谁|几点|多少|干嘛|咋|行不|好不好|可不可以/.test(t);
  ok(oldAsksYou && oldAsking,
    '（对照）这句确实同时命中旧口径的"有你 + 是问句"两个钩子 → 旧版必误判成"像是在问你"',
    `asksYou=${oldAsksYou} asking=${oldAsking}`);

  // 端到端：插话也关掉 → 一条都不发
  clearRecent();
  recordGroupMessage(GID, { uid: P1, name: '甲', text: '做直播什么的，我一直都是入世不入仕', self: false, ai: false, mid: 'c1' });
  recordGroupMessage(GID, { uid: P2, name: '乙', text: '你当初为什么选择做直播？', self: false, ai: false, mid: 'c2' });
  recordGroupMessage(GID, { uid: P1, name: '甲', text: '因为喜欢', self: false, ai: false, mid: 'c3' });
  recordGroupMessage(GID, { uid: SELF, name: MYNAME, text: '我也喜欢那句话', self: true, ai: true, mid: 'c4' });
  const { bot: bot2, sends } = makeBot();
  await bot2.onEvent(mkEvt({ uid: P2, name: '乙', text: '那你觉得呢？', mid: 'c5', reply: 'c3' }));
  console.log('  她实际发出：' + JSON.stringify(sends.map(textOf)));
  ok(sends.length === 0, '★ 端到端：一个字都没发（没引用它、没答它）', JSON.stringify(sends.map(textOf)));
  const plog = readFileSync(process.env.CYBER_AVATAR_PANEL_LOG, 'utf8');
  ok(!/\[reply:c5\]/.test(plog), '★ 没有出现"引用那条"（[reply:c5]）');
}

// ============================================================
section('② A 说了话但 @ 她 → 照常回');
{
  resetCache();
  clearRecent();
  const { bot, sends } = makeBot({ chat: async () => '在的在的', agentChat: async () => ({ content: '在的在的' }) });
  const e = mkEvt({ uid: P1, name: '甲', text: `[@${SELF}] 霄你在吗`, mid: 'd1', at: [SELF] });
  ok(bot.shouldReply(e, loadConfig().groups[GID], SELF, MYNAME) === '@了你', '判据：@了她 → @了你');
  await bot.onEvent(e);
  await new Promise((r) => setTimeout(r, 60));
  console.log('  她实际发出：' + JSON.stringify(sends.map(textOf)));
  ok(sends.length >= 1, '★ @她 → 照常回（没被新闸门误杀）', JSON.stringify(sends.map(textOf)));
}

// ============================================================
section('③ A 回她的消息（reply 指向她的 mid）→ 照常回');
{
  resetCache();
  clearRecent();
  const c = loadConfig();
  c.groups[GID].self_msgs = [{ id: '700123', text: '我晚点来', t: Math.floor(Date.now() / 1000) }];
  writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify(c, null, 2), 'utf8');
  resetCache();
  recordGroupMessage(GID, { uid: SELF, name: MYNAME, text: '我晚点来', self: true, ai: true, mid: '700123' });
  const { bot, sends } = makeBot({ chat: async () => '好呀', agentChat: async () => ({ content: '好呀' }) });
  const e = mkEvt({ uid: P1, name: '甲', text: '你几点到呀', mid: 'e1', reply: '700123' });
  ok(bot.shouldReply(e, loadConfig().groups[GID], SELF, MYNAME) === '回复了你', '判据：回复的是她的 mid → 回复了你');
  await bot.onEvent(e);
  await new Promise((r) => setTimeout(r, 60));
  console.log('  她实际发出：' + JSON.stringify(sends.map(textOf)));
  ok(sends.length >= 1, '★ 有人回她 → 照常回', JSON.stringify(sends.map(textOf)));
}

// ============================================================
section('④ A 顺着她上一句接话 → 照常回（别误杀）');
{
  resetCache();
  clearRecent();
  const { bot, sends } = makeBot({ chat: async () => '八点吧', agentChat: async () => ({ content: '八点吧' }) });
  // 她刚说完，甲紧跟着接话（60 秒内、她的话就在最近三条里）
  recordGroupMessage(GID, { uid: SELF, name: MYNAME, text: '那咱们几点开始呀', self: true, ai: true, mid: 'f1' });
  const e = mkEvt({ uid: P1, name: '甲', text: '那就八点呗', mid: 'f2' });
  const r = bot.shouldReply(e, loadConfig().groups[GID], SELF, MYNAME);
  ok(r === '接你上一句' || r === '接着你刚说的话', '判据：紧接着她刚说的话 → 仍在回应范围内', String(r));
  await bot.onEvent(e);
  await new Promise((r2) => setTimeout(r2, 60));
  console.log('  她实际发出：' + JSON.stringify(sends.map(textOf)));
  ok(sends.length >= 1, '★ 确实在跟她说 → 照常回（没有把她变成哑巴）', JSON.stringify(sends.map(textOf)));
}

// ============================================================
section('⑤ 她真要主动搭话时，不许 [reply:别人的消息] 去引别人的对话');
{
  resetCache();
  clearRecent();
  // 让插话这条路最宽松：概率 1、各种闸门关掉
  writeCfg({ enabled: true, mode: 'free', free_probability: 1, free_min_gap_seconds: 0, free_max_per_hour: 999, min_active_messages: 0 });
  resetCache();
  recordGroupMessage(GID, { uid: P1, name: '甲', text: '今天天气不错啊', self: false, ai: false, mid: 'g1' });
  const { bot, sends } = makeBot({
    chat: async () => '是挺舒服的',
    agentChat: async () => ({ content: '是挺舒服的' }),
  });
  await bot.onEvent(mkEvt({ uid: P2, name: '乙', text: '嗯是挺好的', mid: 'g2' }));
  await new Promise((r) => setTimeout(r, 80));
  console.log('  她实际发出：' + JSON.stringify(sends.map(textOf)));
  ok(sends.length >= 1, '（前提）这一轮她确实主动搭了一句话', JSON.stringify(sends.map(textOf)));
  const quoted = sends.map(textOf).filter((s) => /\[reply:/.test(s));
  ok(quoted.length === 0, '★ 插话不带 [reply:…]（不再假装在"回答那一条"）', JSON.stringify(quoted));

  // 反过来：明确是回她 / @她 的那条，仍然允许带引用（那是"对她说的那条"）
  clearRecent();
  const c = loadConfig();
  c.groups[GID].self_msgs = [{ id: '700900', text: '我说了啊', t: Math.floor(Date.now() / 1000) }];
  writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify(c, null, 2), 'utf8');
  resetCache();
  recordGroupMessage(GID, { uid: SELF, name: MYNAME, text: '我说了啊', self: true, ai: true, mid: '700900' });
  const { bot: bot2, sends: sends2 } = makeBot({
    chat: async () => '[reply:700900] 那我再说一遍',
    agentChat: async () => ({ content: '[reply:700900] 那我再说一遍' }),
  });
  await bot2.onEvent(mkEvt({ uid: P1, name: '甲', text: '再说一遍', mid: 'g3', reply: '700900' }));
  await new Promise((r) => setTimeout(r, 80));
  console.log('  她实际发出：' + JSON.stringify(sends2.map(textOf)));
  ok(sends2.length >= 1 && /\[reply:700900\]/.test(sends2.map(textOf).join('')),
    '★ 回复"对她说的那条"时，引用照旧能用', JSON.stringify(sends2.map(textOf)));
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
