// 端到端自测（离线、无 QQ、不改 config.json）：
//   1) 给模型的上下文只包含"最近 N 分钟内"的消息；
//   2) 被点名/@ 时，真正发出去的那条消息里带上了 [at:对方QQ]。
// 运行：node tools/e2e_at_back.mjs
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp');
mkdirSync(TMP, { recursive: true });

const GID = '_e2e_at';
const SENDER = '2002002';   // 用真实长度的 QQ 号（[at:] 只认 5 位以上，和真 QQ 一致）
const TMP_CFG = join(TMP, 'e2e_config.json');
const LOG_FILE = join(ROOT, 'data', 'logs', `${GID}.jsonl`);

// 1) 造一份临时配置（真实 config.json 只读不改），并把 config 路径指过去
const real = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
const cfg = JSON.parse(JSON.stringify(real));
cfg.behavior = {
  ...cfg.behavior,
  avatar_active: true,
  group_cooldown_seconds: 1,   // 注意：0 会被 `|| 20` 兜底成 20，所以用 1 秒
  hourly_msg_cap: 50,
  reply_delay_min: 0,
  reply_delay_max: 0,
  context_window_minutes: 10,
  max_recent_context: 16,
  interject: { enabled: false },
};
cfg.agent = { ...cfg.agent, enabled: false };
cfg.deepseek = { ...cfg.deepseek, api_key: '' };   // 保证不会联网调模型
cfg.groups = { [GID]: { allowed: true, nickname: '霄', self_nickname: '霄', outed: false, command_mode: false } };
writeFileSync(TMP_CFG, JSON.stringify(cfg, null, 2), 'utf8');
process.env.CYBER_AVATAR_CONFIG = TMP_CFG;

const now = Date.now();
const min = (n) => now - n * 60000;

// 2) 造聊天记录：一条 3 小时前的过期消息 + 一条 2 分钟前的新消息
writeFileSync(LOG_FILE, [
  { t: min(180), ai: false, uid: '1001', name: '老王', text: '【3小时前·过期】明天要不要去看电影', self: false, mid: 'old-1' },
  { t: min(40), ai: false, uid: '1002', name: '小李', text: '【40分钟前·过期】那就定周六吧', self: false, mid: 'old-2' },
  { t: min(2), ai: false, uid: '1003', name: '阿四', text: '【2分钟前·新鲜】群里有人打游戏吗', self: false, mid: 'new-1' },
].map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

const { AvatarBot } = await import('../src/bot.js');
const { messageToReadable } = await import('../src/utils.js');

let failed = 0;
const ok = (c, label, extra = '') => {
  if (c) { console.log(`  ✅ ${label}`); return true; }
  failed++; console.log(`  ❌ ${label}${extra ? `\n     ↳ ${extra}` : ''}`); return false;
};

// 3) 假 transport：把"真正发出去的内容"抓下来
const sent = [];
const transport = {
  name: 'e2e-fake',
  isConnected: () => true,
  setHandler() {},
  async sendGroup(gid, msg) { sent.push({ gid, readable: messageToReadable(msg), raw: msg }); return `e2e-mid-${sent.length}`; },
  async sendPrivate() {},
  async sendGroupPoke() { return true; },
  async recall() {},
  async getGroupMemberInfo() { return { card: '霄', nickname: '霄' }; },
  async getGroupList() { return []; },
  async getGroupHistory() { return []; },
};

const bot = new AvatarBot(transport, { aiMode: 'mock' });   // mock 模式：不调任何大模型
bot.tickPanel = async () => {};                              // 别动 data/status.json 等真实状态文件

const evt = {
  type: 'group', group_id: GID, user_id: SENDER, name: '小明', role: 'member',
  text: '霄 你在吗？帮我看看这个咋整', segments: [],
  self_id: String(real.napcat.self_id || real.owner_qq), message_id: 'e2e-trigger-1',
  time: Math.floor(Date.now() / 1000), is_self: false,
};

console.log('=== A. 真实调用 bot.buildLiveContext()（generateReply 用的就是它）===');
const live = bot.buildLiveContext(GID, { evt, limit: 16 });
console.log('----- 给模型的上下文（原样打印） -----');
console.log(live.context);
console.log('----- 打印结束 -----\n');
ok(live.context.includes('【2分钟前·新鲜】'), '上下文包含 2 分钟前的新消息');
ok(!live.context.includes('【3小时前·过期】'), '上下文**不含** 3 小时前的过期消息');
ok(!live.context.includes('【40分钟前·过期】'), '上下文**不含** 40 分钟前的过期消息');
const ctxLines = live.context.split('\n').filter((l) => l.startsWith('['));
ok(ctxLines[ctxLines.length - 1].includes('霄 你在吗'), '当前这条触发消息在上下文最后一行', ctxLines[ctxLines.length - 1]);

console.log('\n=== B. 真跑一遍 onEvent：发出去的那条消息必须带 [at:2002] ===');
await bot.onEvent(evt);
const mine = sent.filter((s) => s.gid === GID);
console.log('  实际发出的消息：');
for (const s of mine) console.log(`    raw=${JSON.stringify(s.raw)}\n    readable=${s.readable}`);
ok(mine.length > 0, '确实发出了一条回复');
ok(mine.some((s) => s.readable.trim().startsWith(`[@${SENDER}]`)), `回复开头带上了 [at:${SENDER}]（@ 回发送者）`,
  mine.map((s) => s.readable).join(' | '));
ok(mine.some((s) => Array.isArray(s.raw) && s.raw.some((x) => x.type === 'at' && String(x.data.qq) === SENDER)),
  '发出去的是真正的 at 消息段（不是纯文本里写着 [at:]）');

// 再验一次：主人（真爸爸）@ 时同样 @ 回去
sent.length = 0;
await new Promise((r) => setTimeout(r, 1200));   // 等群内冷却过去
const master = String(real.master_qq);
await bot.onEvent({
  ...evt, user_id: master, name: '爸爸', message_id: 'e2e-trigger-2', text: '霄 在么',
});
const mine2 = sent.filter((s) => s.gid === GID);
ok(mine2.some((s) => s.readable.includes(`[@${master}]`)), `主人（${master}）@ 她也 @ 回去`, mine2.map((s) => s.readable).join(' | '));

// 清理：删掉本次测试写进 data/logs 的记录
try { if (existsSync(LOG_FILE)) rmSync(LOG_FILE, { force: true }); } catch { /* ignore */ }
try { if (existsSync(TMP_CFG)) rmSync(TMP_CFG, { force: true }); } catch { /* ignore */ }

console.log(`\n${failed === 0 ? '🎉 端到端全部通过' : `💥 失败 ${failed} 项`}`);
process.exit(failed === 0 ? 0 : 1);
