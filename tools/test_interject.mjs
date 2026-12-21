// tools/test_interject.mjs —— 「乱接话」防护自测（2026-10-01 爸爸："乱接话还没有解决"）
// ─────────────────────────────────────────────────────────────────────────────
// 现场（群 100000002，19:03-19:09）：别人两个人正在聊"为什么做直播"，她插进去，对方回了句「可以」，
// 她发「嗯？"可以"是跟谁说的呀，我这边没接上前一句」，紧接着又发「啊？咋啦，我这也没接上前半句」，
// 对方直接怼「你都接不上，艾特我干啥」，爸爸在群里发「emmmm」。
//
// 守住三件事（全线离线：假 transport / 假模型 / 临时数据目录，不连 QQ、不联网）：
//   ① **自曝接不上**的话（"我这边没接上前一句"这种）一句都不发 —— 接不上就别接，沉默比当众说"我没在听"强
//   ② 别人**两个人一对一**在聊、又没人叫她 → 她不许插进去
//   ③ 她刚插过一句话、**还没人接她** → 先别再插（有人接她了才放行）
//   反过来也要验：正经的插话（话题围着她/有人叫她）照样能插，"接不上"以外的正常回话一句不少。
// 用法：node tools/test_interject.mjs
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as fs from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'interject');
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

const GID = '990101';
const SELF = '90001';        // 她（小号）
const DAD = '90002';         // 爸爸（大号）
const P1 = '910001';         // 聊天的甲
const P2 = '910002';         // 聊天的乙
const MYNAME = '霄';

const cfg = {
  owner_qq: SELF, target_qq: DAD, master_qq: DAD, spirit_name: MYNAME,
  napcat: { self_id: SELF }, deepseek: { api_key: 'test-key-not-used' },
  sleep: { enabled: false }, pc: {}, vision: {}, agent: { enabled: true, memory_minutes: 60 },
  features: { auto_react: false, auto_rules: false, welcome: false, farewell: false, poke_back: false },
  behavior: {
    avatar_active: true, allow_self_trigger: true, no_self_continuation: false, active_hours: [],
    group_cooldown_seconds: 0, hourly_msg_cap: 1000, reply_delay_min: 0, reply_delay_max: 0,
    stale_message_seconds: 600, owner_active_pause_sec: 0, max_recent_context: 16, context_window_minutes: 10,
    interject: { enabled: true, mode: 'free', free_probability: 1, free_min_gap_seconds: 0, free_max_per_hour: 999, min_active_messages: 0 },
  },
  dm_whitelist: { enabled: false },
  groups: {
    [GID]: {
      allowed: true, name: '自测群', nickname: MYNAME, self_nickname: MYNAME, target_card: 'A',
      command_mode: false, rules_text: '', rules_digest: '', last_speak_at: 0, self_msgs: [], send_times: [], interject_times: [],
    },
  },
};
writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify(cfg, null, 2), 'utf8');
writeFileSync(process.env.CYBER_AVATAR_PANEL_LOG, '', 'utf8');

const G = await import('../src/guard.js');
const { AvatarBot } = await import('../src/bot.js');
const { loadConfig, resetCache } = await import('../src/config.js');
const { recordGroupMessage } = await import('../src/memory.js');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

function makeBot({ chat, agentChat } = {}) {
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
const evt = (uid, name, text, mid, at = []) => ({
  type: 'group', group_id: GID, user_id: String(uid), name, text, message_id: String(mid),
  segments: at.map((q) => ({ type: 'at', data: { qq: String(q) } })), time: Math.floor(Date.now() / 1000),
});
const textOf = (s) => (typeof s.text === 'string' ? s.text : JSON.stringify(s.text));

// ---------------- ① 判据本身 ----------------
section('① "接不上话"的自曝要被识别（isCluelessReply）');
const clueless = [
  '嗯？"可以"是跟谁说的呀，我这边没接上前一句',
  '啊？咋啦，我这也没接上前半句',
  '我没接上，你们在说啥',
  '你们聊的我看不到前面那几句',
  '接不上前半句',
];
for (const t of clueless) ok(G.isCluelessReply(t), `识别：${t}`);
const fine = [
  '因为喜欢……那听着还挺厉害的，能一直喜欢下去吗？',
  '可以呀，那挺好的',
  '我接话接得乱吗？那我少说两句',
  '入世不入仕……这话说得还挺有味道的',
];
for (const t of fine) ok(!G.isCluelessReply(t), `正常话不误伤：${t}`);

// ---------------- ② 端到端：这种话一句都不发 ----------------
section('② 她真要说这种话时 → 一条都不发');
{
  resetCache();
  const { bot, sends } = makeBot({ chat: async () => '我这边没接上前一句，你们在说啥呀', agentChat: async () => ({ content: '我这边没接上前一句' }) });
  recordGroupMessage(GID, { uid: P1, name: '甲', text: '因为喜欢', self: false, ai: false, mid: 'm1' });
  await bot.onEvent(evt(P2, '乙', '可以', 'm2', [SELF]));
  console.log('  她实际发出：' + JSON.stringify(sends.map(textOf)));
  ok(sends.length === 0, '★「我这边没接上前一句」被拦下，一个字都没发');
  const panel = readFileSync(process.env.CYBER_AVATAR_PANEL_LOG, 'utf8');
  ok(/拦下"接不上话"的自曝/.test(panel), '面板日志里留了痕（排查看得到）', panel.split('\n').filter((l) => l.includes('接不上')).slice(-1).join(''));
}

// ---------------- ③ 别人一对一问聊：不插 ----------------
section('③ 别人两个人一对一在聊、没人叫她 → 不许插进去');
{
  resetCache();
  const log = join(TMP, 'logs', GID + '.jsonl');
  if (existsSync(log)) rmSync(log, { force: true });
  const { bot, sends } = makeBot({ chat: async () => '插一句', agentChat: async () => ({ content: '插一句' }) });
  // 甲↔乙 来回 6 条，没人提她
  const pairs = [['甲', '做直播什么的，我一直都是入世不入仕'], ['乙', '你当初为什么选择做直播？'], ['甲', '因为喜欢'], ['乙', '那你知不知道这意味着什么'], ['甲', '不知道'], ['乙', '哦哦']];
  pairs.forEach(([who, text], i) => recordGroupMessage(GID, { uid: who === '甲' ? P1 : P2, name: who, text, self: false, ai: false, mid: 'p' + i }));
  await bot.onEvent(evt(P1, '甲', '这从某种意义上也算是三家兼修了吧', 'm10'));
  console.log('  她实际发出：' + JSON.stringify(sends.map(textOf)));
  ok(sends.length === 0, '★ 甲和乙在聊、没人叫她 → 她没插话', JSON.stringify(sends.map(textOf)));
  const plog = readFileSync(process.env.CYBER_AVATAR_PANEL_LOG, 'utf8');
  // 🎯 2026-10-15：闸门从"最近 6 条只有两张脸"放宽成"最近 4 条里没人叫她"（群里 ≥3 张脸时老口径永不成立），
  //    面板文案也跟着从「…两个人在聊，没人叫她」改成「…在聊，没人叫她」——这里按新口径断言。
  ok(/在聊，没人叫她/.test(plog), '面板日志写清了为什么没插（在聊、没人叫她）', plog.split('\n').filter((l) => l.includes('插话')).slice(-1).join(''));
}

// ---------------- ④ 该插的时候照插（话题围着她） ----------------
section('④ 有人叫过她 / 话题围着她 → 照常能插');
{
  resetCache();
  const log = join(TMP, 'logs', GID + '.jsonl');
  if (existsSync(log)) rmSync(log, { force: true });
  const { bot, sends } = makeBot({ chat: async () => '[at:910001] 我也喜欢那句话', agentChat: async () => ({ content: '我也喜欢那句话' }) });
  recordGroupMessage(GID, { uid: P1, name: '甲', text: `[@${SELF}] 霄你觉得呢`, self: false, ai: false, mid: 'q1' });
  recordGroupMessage(GID, { uid: P2, name: '乙', text: '我觉得还行', self: false, ai: false, mid: 'q2' });
  recordGroupMessage(GID, { uid: P1, name: '甲', text: '那你说说看', self: false, ai: false, mid: 'q3' });
  await bot.onEvent(evt(P2, '乙', '反正我是这么想的', 'm20'));
  console.log('  她实际发出：' + JSON.stringify(sends.map(textOf)));
  ok(sends.length >= 1, '★ 最近有人 @ 过她 → 允许插话（没被新闸门误杀）', JSON.stringify(sends.map(textOf)));
}

// ---------------- ⑤ 插过一次、没人接 → 不许连插 ----------------
section('⑤ 她刚插过话、还没人接她 → 先别再插');
{
  resetCache();
  const log = join(TMP, 'logs', GID + '.jsonl');
  if (existsSync(log)) rmSync(log, { force: true });
  const c = loadConfig();
  c.groups[GID].last_speak_at = 0;
  c.groups[GID].last_interject_at = Math.floor(Date.now() / 1000) - 60;   // 60 秒前刚插过
  c.groups[GID].interject_answered = false;
  writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify(c, null, 2), 'utf8');
  resetCache();
  const { bot, sends } = makeBot({ chat: async () => '再插一句', agentChat: async () => ({ content: '再插一句' }) });
  for (let i = 0; i < 4; i++) recordGroupMessage(GID, { uid: i % 2 ? P1 : P2, name: i % 2 ? '甲' : '乙', text: '聊点别的' + i, self: false, ai: false, mid: 'r' + i });
  await bot.onEvent(evt(P1, '甲', '继续聊', 'm30'));
  ok(sends.length === 0, '★ 上一次插话没人接 → 这轮不插', JSON.stringify(sends.map(textOf)));
  // 有人接她了 → 放行
  const c2 = loadConfig();
  c2.groups[GID].last_speak_at = 0;
  writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify(c2, null, 2), 'utf8');
  resetCache();
  const { bot: bot2, sends: sends2 } = makeBot({ chat: async () => '那我说两句', agentChat: async () => ({ content: '那我说两句' }) });
  await bot2.onEvent(evt(P1, '甲', `[@${SELF}] 霄你接着说`, 'm31'));
  console.log('  有人叫她之后她发了：' + JSON.stringify(sends2.map(textOf)));
  ok(sends2.length >= 1, '★ 有人接她的话了 → 她可以再说', JSON.stringify(sends2.map(textOf)));
}

// ---------------- ⑥ 别人之间的问句 ≠ 在问她 ----------------
section('⑥ 她说过话 ≠ 群里每句问句都在问她（"像是在问你"收紧）');
{
  resetCache();
  const log = join(TMP, 'logs', GID + '.jsonl');
  if (existsSync(log)) rmSync(log, { force: true });
  // 她 2 分钟前说过一句，别人（没 @ 她、没喊名字、句子里也没"你"）在互相提问
  recordGroupMessage(GID, { uid: SELF, name: MYNAME, text: '我先看着你们聊', self: true, ai: true, mid: 's1', t: Date.now() - 120000 });
  recordGroupMessage(GID, { uid: P1, name: '甲', text: '你们几点开播', self: false, ai: false, mid: 's2' });
  recordGroupMessage(GID, { uid: P2, name: '乙', text: '八点吧', self: false, ai: false, mid: 's3' });
  const { bot, sends } = makeBot({ chat: async () => '我去插一句', agentChat: async () => ({ content: '我去插一句' }) });
  await bot.onEvent(evt(P1, '甲', '那今天播什么内容呢？', 'm40'));
  console.log('  她实际发出：' + JSON.stringify(sends.map(textOf)));
  ok(sends.length === 0, '★ 别人的问句（没你/没喊她/不紧跟她的）→ 不接', JSON.stringify(sends.map(textOf)));

  // 但她刚说完、别人紧接着真的在跟她说（句子里有"你"）→ 照接
  resetCache();
  if (existsSync(log)) rmSync(log, { force: true });
  recordGroupMessage(GID, { uid: SELF, name: MYNAME, text: '我觉得八点挺好', self: true, ai: true, mid: 's4' });
  const { bot: bot2, sends: sends2 } = makeBot({ chat: async () => '那就八点', agentChat: async () => ({ content: '那就八点' }) });
  await bot2.onEvent(evt(P2, '乙', '你说的八点是晚上吧？', 'm41'));
  console.log('  她实际发出：' + JSON.stringify(sends2.map(textOf)));
  ok(sends2.length >= 1, '★ 紧跟她说、又在问她 → 照常接', JSON.stringify(sends2.map(textOf)));
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
