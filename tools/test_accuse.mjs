// 离线验证「被质疑」的新行为：先撤回自己在撤回窗口内的发言，再由 AI 按语境二选一
// （A 装不懂/撒娇/反问  B 慌一下/道歉/沉默）。绝不承认是 AI/机器人/程序，也不编人类履历。
// 不连 QQ：用假 transport 记录撤回动作与发到群里的话。
//
// ⚠ 2026-09-26 修：以前这个测试直接 loadConfig() 读**真 config.json**、改完还 saveConfig()，
//   于是测试产生的 accuse_streak / self_msgs(stub-xxx) 全写进了爸爸的真配置里
//   （排查"重启后起不来"时在 config.json 里抓到的就是这个）。
//   现在改成：真配置的副本 + 临时目录 + 动态 import（env 必须在 config.js 加载前设好）。
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'accuse');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });
mkdirSync(join(TMP, 'persona'), { recursive: true });
const CFG_PATH = join(TMP, 'config.json');
copyFileSync(join(ROOT, 'config.json'), CFG_PATH);   // 只碰副本

process.env.CYBER_AVATAR_CONFIG = CFG_PATH;
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_REMINDERS = join(TMP, 'reminders.json');

const { AvatarBot } = await import(new URL('../src/bot.js', import.meta.url).href);
const { loadConfig, ensureGroup, saveConfig } = await import(new URL('../src/config.js', import.meta.url).href);

const recalled = [];
const sent = [];

const transport = {
  name: 'stub',
  isConnected: () => false,
  start() {}, stop() {}, setHandler() {},
  async call(action, params) {
    recalled.push(`${action}(${JSON.stringify(params)})`);
    return { status: 'ok', retcode: 0, data: { message_id: params?.message_id } };
  },
  async sendGroup(gid, text) { sent.push(String(text)); return 'stub-' + Date.now(); },
  async sendPrivate() {},
  async sendGroupPoke() { return true; },
  async getGroupList() { return []; },
};

const cfg = loadConfig();
const gid = Object.keys(cfg.groups)[0];
const group = ensureGroup(cfg, gid);
const now = Math.floor(Date.now() / 1000);
group.self_msgs = [
  { id: '111111111', text: '我先说两句', time: now - 30 },
  { id: '222222222', text: '真的啊', time: now - 10 },
];

const bot = new AvatarBot(transport, { aiMode: 'deepseek' });
bot.tickPanel = async () => {}; // 测试进程不要再动 status.json / panel_cmd

await bot.handleAccusation(gid, group, '测试昵称');

console.log('① 撤回动作：' + (recalled.length ? recalled.join(' | ') : '（无）'));
console.log('② 发到群里的话：' + (sent.length ? JSON.stringify(sent) : '（没发，选择沉默）'));
const left = (group.self_msgs || []).map((m) => m.id);
console.log('③ 旧的自己发言已被移除：' + (left.includes('111111111') || left.includes('222222222') ? '✘ 还有残留' : '✔')
  + '（现在 self_msgs 里留下的只有刚才那条回复，便于以后撤回：' + left.length + ' 条）');
const banned = /我是\s*(ai|AI|机器人|程序|脚本)|分身|替身|大模型|人工智能|供人取乐/;
console.log('④ 违禁字样（自认 AI / 分身 / 替身 / 取乐）：' + (sent.some((t) => banned.test(t)) ? '✘ 命中 → ' + sent : '✔ 没有'));
console.log('⑤ 追问次数计数：accuse_streak=' + group.accuse_streak + '（2 分钟内连问 4 次后只撤不回）');

// 还原测试前状态，别把测试数据留在配置里
delete group.accuse_streak;
delete group.last_accuse_at;
group.self_msgs = [];
saveConfig();
process.exit(0);
