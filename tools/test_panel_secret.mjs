// 口令锁 vs 控制台指令台（2026-09-27 爸爸报「白名单故障了，一个群开不起来」）
//
// 现场：config.owner_secret 已经设了（"Oh~yes`"），爸爸在控制台**指令台**里连发三次
//   「允许群 100000003 开学。勿踢！」，面板日志里每次只有一行：
//   「▶ 面板指令: …」紧跟「[回复爸爸] 🔒 需要口令：请在指令里带上你的口令，或先发「解锁 <口令>」。」
//   → 群一直没被允许，看起来像"白名单坏了"。
//
// 这个自测守住：
//   ① 本机控制台来的指令（fromPanel）**免口令**——白名单/允许群这类指令必须能生效；
//   ② QQ/私聊来的敏感指令**照旧要口令**（安全一点没松）；
//   ③ 带对口令 / 先「解锁」也照常工作；
//   ④ 免口令那条会留一行面板日志（不是偷偷放行）。
// 用法：node tools/test_panel_secret.mjs
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'panelsecret');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
const CFG = join(TMP, 'config.json');
const SECRET = 'Oh~yes`';
const GROUP = '999000123';

writeFileSync(CFG, JSON.stringify({
  owner_qq: '100000001', target_qq: '100000000', master_qq: '100000000', spirit_name: '霄',
  owner_secret: SECRET,
  deepseek: {}, napcat: { self_id: '100000001' }, sleep: { enabled: false }, pc: {}, vision: {}, agent: {},
  behavior: { avatar_active: true, manual_mode: true }, features: {},
  groups: {},
}), 'utf8');
process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_REMINDERS = join(TMP, 'reminders.json');

const { AvatarBot } = await import('../src/bot.js');
const { loadConfig, resetCache } = await import('../src/config.js');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

const privateSaid = [];
const transport = {
  name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {},
  async call() { return { status: 'ok', retcode: 0, data: {} }; },
  async sendGroup() { return 'g1'; },
  async sendPrivate(qq, text) { privateSaid.push(String(text)); return 'p1'; },
  async sendGroupPoke() { return true; },
  async getGroupList() { return []; },
};
const bot = new AvatarBot(transport, { aiMode: 'mock' });
bot.tickPanel = async () => { };
const panelLines = () => (existsSync(join(TMP, 'panel_log.txt')) ? readFileSync(join(TMP, 'panel_log.txt'), 'utf8').split('\n').filter(Boolean) : []);
const allowedNow = () => !!(loadConfig().groups[GROUP] || {}).allowed;

console.log('== ① 控制台指令台（fromPanel）→ 免口令，允许群必须生效 ==');
resetCache();
privateSaid.length = 0;
await bot.handleOwnerCommand(`允许群 ${GROUP}`, { fromPanel: true });
console.log('  回执：' + (privateSaid.join(' | ') || '(没回)'));
ok(allowedNow() === true, '★ 群被允许了（白名单真的开起来了）', 'allowed=' + allowedNow());
ok(!privateSaid.some((s) => /需要口令/.test(s)), '没有被"需要口令"挡下');
ok(panelLines().some((l) => /免口令放行/.test(l)), '面板日志留了一行"免口令放行"（不是偷偷放行）', panelLines().slice(-2).join(' / '));

console.log('\n== ② QQ/私聊来的敏感指令 → 照旧必须带口令 ==');
resetCache();
privateSaid.length = 0;
await bot.handleOwnerCommand(`禁止群 ${GROUP}`);   // 没有 fromPanel = QQ 来的
console.log('  回执：' + (privateSaid.join(' | ') || '(没回)'));
ok(allowedNow() === true, '★ 没带口令 → 群没被禁止（安全边界还在）');
ok(privateSaid.some((s) => /需要口令/.test(s)), '明确回了"需要口令"');

console.log('\n== ③ 带对口令 / 先解锁 → 照常生效 ==');
resetCache();
privateSaid.length = 0;
await bot.handleOwnerCommand(`禁止群 ${GROUP} ${SECRET}`);
ok(allowedNow() === false, '带上口令后指令生效（群已禁止）', 'allowed=' + allowedNow());
resetCache();
privateSaid.length = 0;
await bot.handleOwnerCommand(`解锁 ${SECRET}`);
ok(privateSaid.some((s) => /已解锁/.test(s)), '「解锁 <口令>」回执正常');
privateSaid.length = 0;
await bot.handleOwnerCommand(`允许群 ${GROUP}`);
ok(allowedNow() === true, '解锁后 30 分钟内无需再带口令', 'allowed=' + allowedNow());

console.log('\n== ④ 非敏感指令本来就不需要口令 ==');
resetCache();
privateSaid.length = 0;
await bot.handleOwnerCommand('状态');
ok(!privateSaid.some((s) => /需要口令/.test(s)), '「状态」直接可用', privateSaid.join(' | ').slice(0, 80));

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
