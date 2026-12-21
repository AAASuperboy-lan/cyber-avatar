// 🧪 「一边回答一个人，下一句又迅速回答其他人」（爸爸 2026-10-11）
// ─────────────────────────────────────────────────────────────
// 现场：她答完 A 之后，B 在 15 秒冷却里直接 @她/喊她名字 → 被 `群内冷却中，跳过` **丢掉**，
//   看起来她只能同时顾一两个最先说话的人。
// 修法：**冲她来的**（点名/@/回复她/私聊）用更短的冷却（addressed_cooldown_seconds，默认 5 秒）；
//   别人的闲聊仍然走 group_cooldown_seconds（15 秒），免得她见谁插谁。
// 这个自测直接驱动**真的 onEvent**（跟线上同一条路径），用假 transport 看它到底发不发。
import { copyFileSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'addrcool');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });
const CFG = join(TMP, 'config.json');
copyFileSync(join(ROOT, 'config.json'), CFG);
{
  const c = JSON.parse(readFileSync(CFG, 'utf8').replace(/^\uFEFF/, ''));
  c.groups['900700444'] = { allowed: true, name: '自测群（假的）', nickname: '霄' };
  c.sleep = { ...(c.sleep || {}), enabled: false };
  c.behavior = { ...c.behavior, avatar_active: true, manual_mode: false, group_cooldown_seconds: 15, addressed_cooldown_seconds: 5, hourly_msg_cap: 200 };
  c.features = { ...(c.features || {}), auto_react: false, react_probability: 0, auto_rules: false, welcome: false, farewell: false, poke_back: false };
  writeFileSync(CFG, JSON.stringify(c, null, 2), 'utf8');
}
process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel.log');
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');
process.env.CYBER_AVATAR_DEV_DIR = join(TMP, 'dev');

const { AvatarBot } = await import(new URL('../src/bot.js', import.meta.url).href);
const { loadConfig } = await import(new URL('../src/config.js', import.meta.url).href);
const GID = '900700444';
const ME = '100000001';

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✔ ' + l); } else { fail++; console.log('  ✘ ' + l + (extra ? '   → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

const sent = [];
const transport = {
  name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {},
  async call() { return {}; },
  async sendGroup(gid, text, opts) { sent.push({ gid, text, opts }); return 'mid' + sent.length; },
  async sendPrivate(qq, text) { sent.push({ dm: qq, text }); return 'p'; },
  async sendGroupPoke() { return true; }, async getGroupList() { return []; },
};
const bot = new AvatarBot(transport, { aiMode: 'mock' });   // mock：不调模型，回固定话，只验证"发不发"
bot.tickPanel = async () => {};

const msg = (extra) => ({
  type: 'group', group_id: GID, user_id: '10001', name: '群友甲',
  text: extra.text, message_id: 'm' + Math.random().toString(36).slice(2, 8),
  time: Math.floor(Date.now() / 1000), segments: extra.segments || [],
});
const at = (qq) => ({ type: 'at', data: { qq } });

section('① 点名 → 冷却短（5 秒过就能再答）');
{
  sent.length = 0;
  await bot.onEvent(msg({ text: `[@${ME}] 第一句`, segments: [at(ME), { type: 'text', data: { text: ' 第一句' } }] }));
  ok(sent.length === 1, '第一个人的点名：她答了', JSON.stringify(sent.map((s) => s.text)));

  // 把"上次发言"拨到 6 秒前：长冷却（15s）会拦，短冷却（5s）应该放行
  const cfg = loadConfig();
  const g = (cfg.groups || {})[GID];
  const store = (await import(new URL('../src/config.js', import.meta.url).href));
  const botCfg = loadConfig();
  {
    const groups = botCfg.groups;
    // 直接改内存里的群状态（onEvent 用的就是 ensureGroup(cfg, gid) 那份）
    const gg = groups[GID];
    gg.last_speak_at = Math.floor(Date.now() / 1000) - 6;
    store.saveConfig();
  }
  sent.length = 0;
  await bot.onEvent(msg({ text: `[@${ME}] 第二个人也说话了`, segments: [at(ME), { type: 'text', data: { text: ' 第二个人也说话了' } }] }));
  ok(sent.length === 1, '★ 6 秒后另一个人点名：也答了（长冷却 15s 时这里会被丢掉）', JSON.stringify(sent.map((s) => s.text)));

  // 再拨到 2 秒前 → 短冷却（5s）也该拦住
  const cfg2 = loadConfig();
  cfg2.groups[GID].last_speak_at = Math.floor(Date.now() / 1000) - 2;
  store.saveConfig();
  sent.length = 0;
  await bot.onEvent(msg({ text: `[@${ME}] 太急了再来一句`, segments: [at(ME), { type: 'text', data: { text: ' 太急了再来一句' } }] }));
  ok(sent.length === 0, '2 秒内再来一句：还是会被短冷却拦住（不会变成刷屏）', JSON.stringify(sent.map((s) => s.text)));
}

section('② 别人的闲聊 → 仍然走长冷却（15 秒）');
{
  const store = await import(new URL('../src/config.js', import.meta.url).href);
  const cfg = loadConfig();
  cfg.groups[GID].last_speak_at = Math.floor(Date.now() / 1000) - 6;
  store.saveConfig();
  sent.length = 0;
  // 不 @ 她、不喊名字、也不回复她 → 走长冷却，6 秒 < 15 秒 → 不该发
  await bot.onEvent(msg({ text: '他们俩在聊别的，说的是完全不相关的事情' }));
  ok(sent.length === 0, '没点名她的消息，6 秒时仍然被长冷却拦住', JSON.stringify(sent.map((s) => s.text)));
}

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
