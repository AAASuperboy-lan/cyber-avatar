// 🔇🔑 静音 + 口令高级权限 —— 离线自测（2026-10-17 爸爸的两条新规矩）
//
//   ①「我让她不要说话时她不要回应，沉默15分钟」
//      → 主人说「别说话」= **一个字都不回**，并且静音 15 分钟：群里不回、不插话、私聊不回、无聊也不冒泡；
//        「可以说话了」提前解除（这时候回一句短的）。
//   ②「高级权限用口令启动」
//      → 私聊里说对口令 = 这个人拿到 15 分钟"主人级"权限（高级工具/指令都能用）；错口令不认；
//        群里默认不认口令（当众说 = 把口令送人），config.behavior.passcode_in_group=true 才认。
//
// 全程离线：假 transport + 假模型，不连 QQ、不调模型、不写真实数据（config/persona/logs 全指到 data/tmp）。
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'mutepass');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

const GID = '999700111';
const SELF = '90001';          // 她自己的号
const MASTER = '90002';        // 爸爸（master_qq）
const STRANGER = '90003';      // 陌生人（拿口令的人）
const SECRET = '主人';

const CFG = join(TMP, 'config.json');
writeFileSync(CFG, JSON.stringify({
  owner_qq: SELF, master_qq: MASTER, target_qq: MASTER, spirit_name: '霄',
  owner_secret: SECRET,
  deepseek: { api_key: 'test-key-not-used' },
  napcat: { self_id: SELF, ws_url: 'ws://127.0.0.1:3001' },
  behavior: {
    avatar_active: true, reply_to_dm: true, group_cooldown_seconds: 0, addressed_cooldown_seconds: 0,
    reply_delay_min: 0, reply_delay_max: 0, hourly_msg_cap: 999, stale_message_seconds: 600,
    passcode_minutes: 15, passcode_in_group: false,
    interject: { enabled: false },
  },
  agent: { enabled: false },
  vision: { enabled: false },
  sleep: { enabled: false },
  features: { auto_react: false, auto_rules: false, welcome: false, farewell: false, poke_back: false },
  groups: { [GID]: { allowed: true, nickname: '霄', self_nickname: '霄', name: '测试群', command_mode: false, rules_text: '', rules_digest: '', last_speak_at: 0, self_msgs: [], send_times: [] } },
}, null, 2), 'utf8');

process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_DATA_DIR = TMP;          // mute.json / passcode.json 都落到临时目录
mkdirSync(process.env.CYBER_AVATAR_LOG_DIR, { recursive: true });
mkdirSync(process.env.CYBER_AVATAR_PERSONA_DIR, { recursive: true });

const { AvatarBot } = await import('../src/bot.js');
const M = await import('../src/mute.js');
const Pass = await import('../src/passcode.js');
await import('../src/config.js').then((m) => m.loadConfig());

let pass = 0; const failed = [];
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ✅ ' + name); } else { failed.push(name); console.log('  ❌ ' + name + (extra ? '\n       → ' + extra : '')); } };
const section = (t) => console.log('\n=== ' + t + ' ===');

function makeTransport() {
  const sends = [], privates = [];
  return {
    name: 'fake', sends, privates,
    async start() {}, stop() {}, isConnected: () => true,
    async sendGroup(gid, text) { sends.push({ gid: String(gid), text }); return 'mid' + sends.length; },
    async sendPrivate(qq, text) { privates.push({ qq: String(qq), text }); },
    async sendGroupPoke() { return true; }, async recall() {},
    async getGroupMemberInfo() { return { card: '霄', nickname: '霄' }; },
    async getGroupList() { return []; }, async getGroupHistory() { return []; },
    async call() { return {}; }, async callRaw(n) { return { ok: true, action: n, status: 'ok', retcode: 0, data: {} }; },
  };
}

let seq = 0;
function mkGroup(uid, text) {
  seq++;
  return {
    type: 'group', group_id: GID, user_id: String(uid), name: uid === MASTER ? '爸爸' : (uid === STRANGER ? '路人' : '群友'),
    text, segments: [{ type: 'text', data: { text } }], reply_to: '', ats: [], self_id: SELF,
    message_id: String(800000 + seq), time: Math.floor(Date.now() / 1000), is_self: false,
  };
}
function mkDm(uid, text) {
  seq++;
  return {
    type: 'private', user_id: String(uid), name: uid === MASTER ? '爸爸' : '路人',
    text, segments: [{ type: 'text', data: { text } }], reply_to: '', ats: [], self_id: SELF,
    message_id: String(810000 + seq), time: Math.floor(Date.now() / 1000), is_self: false,
  };
}

function newBot(reply = '好的喵') {
  const tr = makeTransport();
  const bot = new AvatarBot(tr, { chat: async () => reply, agentChat: async () => ({ role: 'assistant', content: '知道啦' }) });
  if (bot.panelTimer) clearInterval(bot.panelTimer);
  return { bot, tr };
}

// ---------- ① 静音：主人说「别说话」→ 一个字都不回 ----------
section('① 主人说「别说话」→ 不回应 + 静音 15 分钟');
M.resetMute();
{
  const { bot, tr } = newBot();
  await bot.onEvent(mkGroup(MASTER, '别说话'));
  ok(tr.sends.length === 0, '★ 她**一个字都没回**（连"好的"都不回）', JSON.stringify(tr.sends));
  const st = M.muteState();
  ok(st.muted === true, '进入静音状态');
  ok(st.leftMinutes >= 14 && st.leftMinutes <= 15, `静音 15 分钟（现在还剩 ${st.leftMinutes} 分钟）`);
}
{
  const { bot, tr } = newBot();
  await bot.onEvent(mkGroup(STRANGER, '[at:90001] 霄在吗'));
  ok(tr.sends.length === 0, '静音期间群友 @ 她 → 不回');
  await bot.onEvent(mkDm(STRANGER, '在吗'));
  ok(tr.privates.length === 0, '静音期间私聊 → 也不回');
  bot.checkMoodBored(await import('../src/config.js').then((m) => m.loadConfig())).catch(() => {});
  await new Promise((r) => setTimeout(r, 60));
  ok(tr.privates.length === 0 && tr.sends.length === 0, '静音期间也不冒泡说"无聊"');
}
section('② 主人说「可以说话了」→ 解除静音（这时回一句短的）');
{
  const { bot, tr } = newBot();
  await bot.onEvent(mkGroup(MASTER, '可以说话了'));
  const said = tr.sends.map((s) => s.text).join(' | ');
  ok(M.muteState().muted === false, '静音解除');
  ok(tr.sends.length === 1 && /回来了|在呢|嗯/.test(said), '解除时回了一句人话', said);
  const { bot: b2, tr: t2 } = newBot();
  await b2.onEvent(mkGroup(STRANGER, '[at:90001] 霄在吗'));
  ok(t2.sends.length >= 1, '解除后又能正常回群友了', JSON.stringify(t2.sends.map((s) => s.text)));
}
section('③ 非主人说「别说话」不算数');
{
  M.resetMute();
  const { bot, tr } = newBot();
  await bot.onEvent(mkGroup(STRANGER, '别说话'));
  ok(M.muteState().muted === false, '非主人说了不生效（没静音）');
  ok(tr.sends.length === 0 || !/静音/.test(tr.sends.map((s) => s.text).join('')), '也不会回"好，我闭嘴"这种被人牵着走的话', JSON.stringify(tr.sends));
}
section('④ 「闭嘴 30 分钟」这种带时间也认');
{
  M.resetMute();
  const { bot } = newBot();
  await bot.onEvent(mkDm(MASTER, '闭嘴 30 分钟'));
  const st = M.muteState();
  ok(st.muted && st.leftMinutes >= 29 && st.leftMinutes <= 30, `私聊里说也认，静音 ${st.leftMinutes} 分钟`);
  M.resetMute();
}

// ---------- ② 口令：说对 → 15 分钟高级权限 ----------
section('⑤ 私聊说对口令 → 拿到 15 分钟高级权限');
Pass.resetPasscodes();
{
  const { bot, tr } = newBot();
  await bot.onEvent(mkDm(STRANGER, SECRET));
  ok(Pass.hasPasscode(STRANGER) === true, '★ 陌生人说对口令 → 拿到高级权限');
  ok(Pass.passcodeLeftMinutes(STRANGER) >= 14, `有效期 ${Pass.passcodeLeftMinutes(STRANGER)} 分钟`);
  const said = tr.privates.map((p) => p.text).join(' | ');
  ok(/口令对了|按你说的做/.test(said), '回了他一句说明（不是闷声给权限）', said);
}
section('⑥ 错口令不认；群里说口令默认不认');
{
  Pass.resetPasscodes();
  const { bot } = newBot();
  await bot.onEvent(mkDm(STRANGER, '随便说点什么'));
  ok(Pass.hasPasscode(STRANGER) === false, '错口令 → 没权限');
  const { bot: b2 } = newBot();
  await b2.onEvent(mkGroup(STRANGER, SECRET));
  ok(Pass.hasPasscode(STRANGER) === false, '★ 群里说口令 → 默认不生效（当众喊出来等于送人）');
}
section('⑦ 全角/半角、空格都认');
{
  Pass.resetPasscodes();
  const { bot } = newBot();
  await bot.onEvent(mkDm(STRANGER, 'Oh～yes～'));
  ok(Pass.hasPasscode(STRANGER) === true, '全角「Oh～yes～」也认');
  Pass.resetPasscodes();
}
section('⑧ 拿到口令的人 = 主人级（用「别说话」验证他说话算数）');
{
  Pass.resetPasscodes();
  M.resetMute();
  const { bot, tr } = newBot();
  await bot.onEvent(mkDm(STRANGER, SECRET));      // 先换权限
  tr.privates.length = 0;
  await bot.onEvent(mkGroup(STRANGER, '别说话')); // 再以"主人"身份说别说话
  ok(M.muteState().muted === true, '★ 用口令授权的人说「别说话」也生效（高级权限=主人级）');
  ok(tr.sends.length === 0, '而且照样不回应');
  M.resetMute();
  Pass.revokePasscode(STRANGER);
  const { bot: b2, tr: t2 } = newBot();
  await b2.onEvent(mkGroup(STRANGER, '别说话'));
  ok(M.muteState().muted === false, '收回权限后又说「别说话」→ 不生效了');
  void t2;
}

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：${pass} 通过 / ${failed.length} 失败`);
if (failed.length) console.log('失败项：\n  - ' + failed.join('\n  - '));
process.exit(failed.length ? 1 : 0);
