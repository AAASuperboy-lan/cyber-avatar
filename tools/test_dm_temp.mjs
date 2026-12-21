// 临时私聊（口令换 15 分钟）自测 —— 2026-09-27 爸爸报「有一个临时私聊 15 分钟没有被触发」
//
// 现场：口令是 "主人"（半角波浪线），对方（fishfishiwashi 3113249572）打的是
//   "Oh～yes～"（**全角**波浪线，中文输入法一按就是这个）→ 老的 `text.includes(secret)` 不成立
//   → 不认；而且他 23:54 刚被婉拒过一次（12 小时冷却），那条消息连"口令不对"都没回，
//   对方只能干等（"哦不你怎么不理我TT"）。
// 另外爸爸 11:38 还手滑设成过 "Oh~yes`"（同一个键没按 Shift，波浪线变反引号）。
//
// 这个自测守住：
//   ① 全角/半角、大小写、反引号↔波浪线、首尾空白 —— 都算同一个口令；
//   ② 真·打错了要回一句"不对"，而且是**回**，不是静默；
//   ③ 一天一次、错 3 次当天不理这些限制一条没松；
//   ④ 端到端：陌生私聊打对口令 → 开出临时通道 + 告诉爸爸。
// 用法：node tools/test_dm_temp.mjs
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'dmtemp');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
const CFG = join(TMP, 'config.json');
const WL = join(TMP, 'dm_whitelist.json');
const DAD = '100000000';
const STRANGER = '3113249572';

const wlLib = await import('../src/dm_whitelist.js');
const { normalizeSecretText, secretMatches, secretCore, looksLikeSecretAttempt, grantBySecret, readStore, dmAccess } = wlLib;
wlLib.setDmWhitelistPath(WL);

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

const SECRET = '主人';
const baseCfg = () => ({
  owner_qq: '100000001', target_qq: DAD, master_qq: DAD, spirit_name: '霄',
  owner_secret: SECRET, deepseek: {}, napcat: { self_id: '100000001' }, sleep: { enabled: false },
  pc: {}, vision: {}, agent: {}, features: {}, behavior: { avatar_active: true, manual_mode: true },
  dm_whitelist: { enabled: true, temp_minutes: 15, temp_per_day: 1, max_wrong_tries: 3, refuse_style: 'polite', refuse_cooldown_minutes: 720 },
  groups: {},
});
writeFileSync(CFG, JSON.stringify(baseCfg()), 'utf8');

console.log('== ① 归一化：这些写法都该认（就是这次没触发的那条）==');
const shouldMatch = [
  '主人',
  'Oh～yes～',                 // ★ 现场那条：全角波浪线
  'oh~yes~',                   // 小写
  'OH~YES~',                   // 大写
  'Oh~yes`',                   // 反引号（同一个键的手误）
  'Oh～yes`',
  '  主人  ',               // 首尾空格
  '口令 主人 是我',           // 夹在句子里
];
for (const t of shouldMatch) ok(secretMatches(t, SECRET) === true, '认：' + JSON.stringify(t), String(secretMatches(t, SECRET)));

console.log('\n== ② 这些不该认 ==');
for (const t of ['Oh~yes', 'Ohyes', '你好', 'Oh～no～', '', '口令是啥']) {
  ok(secretMatches(t, SECRET) === false, '不认：' + JSON.stringify(t), String(secretMatches(t, SECRET)));
}
ok(secretMatches('主人', '') === false, '口令为空 → 永远不认（不会变成"谁都能进"）');

console.log('\n== ③ normalizeSecretText / secretCore ==');
ok(normalizeSecretText('Ｏｈ～ｙｅｓ～') === '主人', '全角字母也能折回半角：' + normalizeSecretText('Ｏｈ～ｙｅｓ～'));
ok(secretCore(SECRET) === 'ohyes', '口令核心 = ohyes（用来判断"像是在打口令"）', secretCore(SECRET));
ok(looksLikeSecretAttempt('口令 114514', SECRET) === true, '提到"口令"就算一次尝试');
ok(looksLikeSecretAttempt('Oh～ye', SECRET) === false, '半截核心（ohye）不算尝试（避免误伤正常聊天）');
ok(looksLikeSecretAttempt('ohyes', SECRET) === true, '核心打全了但打错符号 → 算尝试（会回"不对"）');

console.log('\n== ④ grantBySecret：真·发放，且一天只有一次 ==');
rmSync(WL, { force: true });
let r = grantBySecret(STRANGER, { cfg: baseCfg(), text: 'Oh～yes～', now: 1790480000000 });
ok(r.ok === true && r.minutes === 15, '全角口令也能换到 15 分钟', JSON.stringify(r));
ok(Number(r.until) - 1790480000000 === 15 * 60000, '时长就是 15 分钟');
r = grantBySecret(STRANGER, { cfg: baseCfg(), text: '主人', now: 1790480060000 });
ok(r.ok === false && r.reason === 'already-today', '同一天第二次 → 拒绝（daily 一次没松）', JSON.stringify(r));
r = grantBySecret(STRANGER, { cfg: baseCfg(), text: '主人', now: 1790480000000 + 86400000 });
ok(r.ok === true, '第二天又可以一次');
ok(dmAccess(STRANGER, { cfg: baseCfg(), now: 1790480000000 + 1000 }).allowed === true, '有效期内 dmAccess 判定为允许');

console.log('\n== ⑤ 端到端：匿名私聊打对口令 → 开临时通道并告知爸爸 ==');
const said = [];
const transport = {
  name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {},
  async call() { return { status: 'ok', retcode: 0, data: {} }; },
  async sendGroup() { return 'g1'; },
  async sendPrivate(qq, text) { said.push({ qq, text: String(text) }); return 'p1'; },
  async sendGroupPoke() { return true; }, async getGroupList() { return []; },
};
process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_REMINDERS = join(TMP, 'reminders.json');
process.env.CYBER_AVATAR_DM_WHITELIST = WL;
rmSync(WL, { force: true });
writeFileSync(WL, JSON.stringify({ manual: {}, temp: {}, attempts: {} }), 'utf8');
const { AvatarBot } = await import('../src/bot.js');
const { loadConfig, resetCache } = await import('../src/config.js');
const bot = new AvatarBot(transport, { aiMode: 'mock' });
bot.tickPanel = async () => { };
resetCache();
const cfg = loadConfig();
const gate1 = await bot.handleDmGate({ user_id: STRANGER, name: 'fishfishiwashi', text: 'Oh～yes～' }, cfg);
console.log('  第一句（全角口令）→ ' + gate1 + '；回了：' + JSON.stringify(said.map((s) => s.text)));
ok(gate1 === 'granted', '★ 判定为 granted（临时通道开出来了）', gate1);
ok(said.some((s) => /15 分钟/.test(s.text)), '回了一句"给你 15 分钟"', JSON.stringify(said));
ok(readStore().temp[STRANGER] && Number(readStore().temp[STRANGER].until) > Date.now(), '白名单文件里落了临时条目');

console.log('\n== ⑥ 打错了：得回一句「不对」，不能静默 ==');
said.length = 0;
resetCache();
// 注意：换一个没开过通道的人（上一个刚拿到 15 分钟，走的是 allow）
const gate2 = await bot.handleDmGate({ user_id: '70001', name: 'x', text: 'ohyes' }, loadConfig());
console.log('  → ' + gate2 + '；回了：' + JSON.stringify(said.map((s) => s.text)));
ok(gate2 === 'refuse' && said.some((s) => /不对/.test(s.text)), '打了半截 → 明确回"这个不对哦"');

console.log('\n== ⑦ 错 3 次 → 当天不理（防爆破没松）==');
for (let i = 0; i < 2; i++) { said.length = 0; resetCache(); await bot.handleDmGate({ user_id: '55555', name: 'x', text: '口令 乱打' + i }, loadConfig()); }
said.length = 0;
resetCache();
const gate3 = await bot.handleDmGate({ user_id: '55555', name: 'x', text: '口令 乱打3' }, loadConfig());
ok(gate3 === 'silent', '第 3 次错 → silent（当天不再理）', gate3);

console.log('\n== ⑧ 口令为空时，这条通道自动关闭 ==');
rmSync(WL, { force: true });
writeFileSync(WL, JSON.stringify({ manual: {}, temp: {}, attempts: {} }), 'utf8');
writeFileSync(CFG, JSON.stringify({ ...baseCfg(), owner_secret: '' }), 'utf8');
resetCache();
said.length = 0;
const gate4 = await bot.handleDmGate({ user_id: '66666', name: 'x', text: '主人' }, loadConfig());
ok(gate4 !== 'granted' && !readStore().temp['66666'], '口令为空 → 不会误发临时通道', gate4);

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
