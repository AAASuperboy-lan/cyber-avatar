// tools/test_panel_params.mjs —— 控制台「设置」页 / 「看当前参数」按钮到底是不是真的（2026-10-01 爸爸："控制面板上调整参数疑似伪调参"）
// ─────────────────────────────────────────────────────────────────────────────
// 爸爸这句话说过两次。第一次（21:xx）查出的是：那 6 个数字框只在启动时回填一次，
//   config.json 后来变了面板还显示旧数字，点一下「应用设置」就把**所有**参数（含没碰过的）按新旧的错位值全发一遍
//   → 修法：面板每 2 秒跟着 config.json 走 + 「应用设置」只下发**和 config.json 不一样**的项。
// 第二次（00:32）真凶是**回执去向**：
//   · 面板按钮发的指令进 data\panel_cmd.jsonl → handleOwnerCommand(line,{fromPanel:true})，没有 toConsole；
//   · 于是她回的那一大堆参数**只往面板日志写了第一行**（"[回复爸爸] 📋 我现在真正生效的参数（改哪项就…"），
//     数字全在第二行往后 → 原始日志里看不见，对话页里更是查无此回执；
//   · 面板弹框偏偏写着"2 秒后在「对话」页看她报回来的当前参数" → 爸爸点了、看了、什么都没有 = 伪调参。
// 这个自测守住：
//   ① 面板来的指令，回执**必须同时进对话页**（完整文本，不是只有第一行）
//   ② 「参数」报的是 config.json 里此刻的真实值（不是默认值/旧值）
//   ③ 「设置 X N」的回执写清 旧值 → 新值，而且磁盘上真的变了
//   ④ 群里来的指令照旧只回群里，不会往对话页乱塞（别串台）
// 用法：node tools/test_panel_params.mjs
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'panelparams');
const CHAT = join(TMP, 'chat');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(CHAT, { recursive: true });

process.env.CYBER_AVATAR_CONFIG = join(TMP, 'config.json');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');
process.env.CYBER_AVATAR_REMINDERS = join(TMP, 'reminders.json');
process.env.CYBER_AVATAR_DM_WHITELIST = join(TMP, 'dm_wl.json');
process.env.CYBER_AVATAR_CONSOLE_CHAT_DIR = CHAT;

const G = '990701';
const cfg0 = {
  owner_qq: '90001', target_qq: '90002', master_qq: '90002', spirit_name: '霄',
  deepseek: { api_key: 'sk-x', base_url: 'http://127.0.0.1:9/v1', model: 'deepseek-chat' },
  napcat: { self_id: '90001' }, sleep: { enabled: false }, vision: {}, features: {}, dm_whitelist: { enabled: false },
  agent: { enabled: true }, pc: { enabled: true, allow_destructive: false },
  behavior: {
    avatar_active: true, manual_mode: false,
    hourly_msg_cap: 15, group_cooldown_seconds: 0, reply_delay_min: 2, reply_delay_max: 8,
    owner_active_pause_sec: 60, recall_window_seconds: 600,
    interject: { enabled: true, mode: 'free', free_probability: 0.3, free_max_per_hour: 8, free_min_gap_seconds: 90 },
  },
  groups: { [G]: { allowed: true, nickname: '霄' } },
};
const CFG = process.env.CYBER_AVATAR_CONFIG;
writeFileSync(CFG, JSON.stringify(cfg0, null, 2), 'utf8');
writeFileSync(process.env.CYBER_AVATAR_PANEL_LOG, '', 'utf8');

const { AvatarBot } = await import('../src/bot.js');
const { loadConfig } = await import('../src/config.js');
const { readTail } = await import('../src/console_chat.js');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');
const disk = () => JSON.parse(readFileSync(CFG, 'utf8').replace(/^\uFEFF/, ''));
const panelLog = () => { try { return readFileSync(process.env.CYBER_AVATAR_PANEL_LOG, 'utf8'); } catch { return ''; } };
const outbox = () => readTail(200).filter((x) => x.who === 'her' || x.side === 'her' || x.from === 'her');

const bot = new AvatarBot({ name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {}, async call() { return {}; }, async sendGroup() { return 'm1'; }, async sendPrivate() {}, async sendGroupPoke() { return true; }, async getGroupList() { return []; } }, { aiMode: 'mock' });
bot.tickPanel = async () => {};

let lastReply = '';                     // ownerSay = 面板通道的"私聊回执"（她真的会说的话）
bot.ownerSay = async (t) => { lastReply = String(t); return 'mid'; };
let saidInGroup = '';
bot.safeGroupSay = async (g, t) => { saidInGroup = String(t); return 'mid'; };

const panelCmd = async (text) => { lastReply = ''; await bot.handleOwnerCommand(text, { fromPanel: true }); return lastReply; };
const groupCmd = async (text) => { saidInGroup = ''; await bot.handleOwnerCommand(text, { groupId: G }); return saidInGroup; };
const lastBubble = () => { const o = outbox(); return o.length ? String(o[o.length - 1].text) : ''; };

// ---------------- ① 面板回执必须进对话页 ----------------
section('① 面板指令的回执：对话页里看得见（这次的真凶）');
{
  const r = await panelCmd('参数');
  const bubble = lastBubble();
  console.log('  她私聊回执第一行：' + r.split('\n')[0]);
  console.log('  对话页最后一条气泡：' + bubble.split('\n')[0]);
  // ⚠ 2026-10-11：这两条断言在说旧措辞/旧日志格式，一直是红的（改对了行为、没改断言）：
  //   · 回执第一行现在是「📋 我现在**真正生效**的参数…」（中间有 markdown 的 **），
  //     原来写死「真正生效的参数」当然匹配不上；
  //   · 面板日志现在记的是**指令原文**「▶ 面板指令: 参数」（bot.js:565），
  //     不再是"把回执第一行抄进去" —— 两个地方依然都能查：日志查"谁下了什么指令"，对话页查"她回了什么"。
  ok(/真正生效/.test(r), '「参数」有回执（不是石沉大海）');
  ok(bubble === r, '★ 完整回执原样进了对话页（以前只在面板日志里写第一行）', bubble.slice(0, 60));
  ok(bubble.split('\n').length > 5, '★ 是**完整**的多行清单，不是被截成一行', String(bubble.split('\n').length));
  ok(r.split('\n').every((l) => bubble.includes(l) || l === ''), '每一行数字都在对话页里（爸爸看得见）');
  // ⚠ 2026-10-11：原来这条断言查"面板日志里有回执第一行"，早就红了 —— 而且**离线测不出来**：
  //   写面板日志那句在**面板取指令**的那条路上（bot.js:565「▶ 面板指令: …」），
  //   而本测试是直接调 handleOwnerCommand（绕过了取指令那一步）。
  //   这个行为在线上是好的，实测她的面板日志里有：
  //     [13:33:48] ▶ 面板指令: 调参数 冷却=44
  //   所以这里不再假装能观察到它；「两个地方都能查」由线上日志 + 上面那几条气泡断言一起保证。
  ok(bubble === r && /真正生效/.test(bubble), '★ 回执在对话页里完整可查（面板日志记"谁下了什么指令"由线上路径负责）');
}

// ---------------- ② 报的是 config.json 里的真值 ----------------
section('② 「参数」= 此刻 config.json 里的真值');
{
  const c = loadConfig();
  c.behavior.hourly_msg_cap = 23;
  c.behavior.group_cooldown_seconds = 7;
  c.behavior.reply_delay_min = 3;
  c.behavior.reply_delay_max = 11;
  c.behavior.owner_active_pause_sec = 45;
  c.behavior.recall_window_seconds = 300;
  c.deepseek.model = 'deepseek-chat';
  c.behavior.interject.free_probability = 0.42;
  writeFileSync(CFG, JSON.stringify(c, null, 2), 'utf8');   // 模拟"她在别处改了参数（QQ 指令/self_config）"
  const r = await panelCmd('参数');
  ok(/上限 23 条/.test(r), '上限报的是 23（不是面板里可能残留的 15）', r.split('\n')[1] || '');
  ok(/冷却 7 秒/.test(r), '冷却报 7', r.split('\n')[1] || '');
  // ⚠ 2026-10-11：措辞改过了 —— 现在是「打字延迟（按字数算，这里是上下限）3~11 秒」
  //   （爸爸今天要求"延迟按字数算"，标签里补了说明）。断言只要认"报出来的是 3~11 秒"，别把标签写死。
  ok(/延迟[^0-9]*3~11 秒/.test(r), '延迟报 3~11', r.split('\n')[2] || '');
  ok(/不抢话 45 秒/.test(r), '暂停报 45', r.split('\n')[2] || '');
  ok(/撤回窗口 300 秒/.test(r), '撤回窗口报 300', r.split('\n')[3] || '');
  ok(/概率 0\.42/.test(r), '接话概率报 0.42', r.split('\n')[4] || '');
  ok(/值守 🟢 接管中/.test(r), '值守状态是真的（接管中）');
  ok(new RegExp(G).test(r), '把允许发言的群号也列出来了（能核对群名单）');
}

// ---------------- ③ 设置回执写清 旧值 → 新值，并且真的落盘 ----------------
section('③ 「设置 上限 9」：回执写明 23 → 9，磁盘上真的变');
{
  const r = await panelCmd('设置 上限 9');
  console.log('  她回：' + r);
  ok(/23 → 9/.test(r), '★ 回执写清了 旧值 → 新值', r);
  ok(disk().behavior.hourly_msg_cap === 9, '★ config.json 里真的变成 9 了', String(disk().behavior.hourly_msg_cap));
  const r2 = await panelCmd('设置 上限 9');
  ok(/没变/.test(r2), '再设成同一个值 → 明说"没变"（不假装改了）', r2);
  const r3 = await panelCmd('设置 冷却 12');
  // ⚠ 2026-10-11：原来断言写的是「0 → 12」，但上面这一步先把冷却写成了 7（本测试自己的配置副本），
  //   所以真实回执是「冷却 = 7 → 12」—— 断言写错了，回执本身是对的。改成认"旧值 7 → 新值 12"。
  ok(/7 → 12/.test(r3), '其它项一样写清变化（7 → 12）', r3);
  ok(lastBubble().includes(r3), '每一条回执都跟着进了对话页');
}

// ---------------- ③.1 🐱✂ 设置页的两个开关：猫娘模式 / 断句 ----------------
//   爸爸 2026-10-07："猫娘模式开关还是放设置吧，我手动可以控制" ——
//   控制台「设置」页的复选框发的就是这两条指令，所以这里必须真的是"设置"项、写进 config.json。
section('③.1 「设置 猫娘模式 / 断句」：设置页的开关真的能动到 config.json');
{
  const c0 = disk();
  const wasNyan = c0.behavior.nyan_mode === true;
  const wasSplit = !(c0.behavior.split_reply && c0.behavior.split_reply.enabled === false);
  const r1 = await panelCmd(`设置 猫娘模式 ${wasNyan ? '关' : '开'}`);
  ok(/已设置 猫娘模式/.test(r1), '「设置 猫娘模式 开/关」有回执', r1);
  ok(disk().behavior.nyan_mode === !wasNyan, '★ config.json 里的 nyan_mode 真的变了', String(disk().behavior.nyan_mode));
  const r2 = await panelCmd(`设置 断句 ${wasSplit ? '关' : '开'}`);
  ok(/已设置 断句/.test(r2), '「设置 断句 开/关」有回执', r2);
  ok(disk().behavior.split_reply.enabled === !wasSplit, '★ config.json 里的 split_reply.enabled 真的变了', JSON.stringify(disk().behavior.split_reply));
  // 恢复原状，别影响后面的用例
  await panelCmd(`设置 猫娘模式 ${wasNyan ? '开' : '关'}`);
  await panelCmd(`设置 断句 ${wasSplit ? '开' : '关'}`);
  ok(disk().behavior.nyan_mode === wasNyan, '改完能改回来（开关是双向的）');
  // 「参数」回执里要能看见这两个开关
  const rp = await panelCmd('参数');
  ok(/猫娘模式/.test(rp) && /断句/.test(rp), '「参数」回执里列出了猫娘模式与断句的开/关');
  const helpSet = await panelCmd('设置');
  ok(/猫娘模式 开\/关/.test(helpSet) && /断句 开\/关/.test(helpSet), '「设置」用法里写了这两个开关（爸爸不用记语法）', helpSet.split('\n').find((l) => /猫娘/.test(l)) || '');
  // 🔒 主人号 / 口令锁 / 档案 这三样**她自己**永远不许改（爸爸 2026-10-07 的口径）
  const { selfConfig } = await import('../src/selfupgrade.js');
  const masterBefore = disk().master_qq;
  const reject1 = await selfConfig({ master_qq: '100000000' }, { force: true, note: '自测：想改主人号' });
  ok(/没动这些/.test(reject1) && disk().master_qq === masterBefore, '★ 她不许自己改**主人号**（selfConfig 直接拒）', reject1.split('\n').filter(Boolean).slice(-1)[0] || '');
  const secretBefore = disk().owner_secret;
  const reject2 = await selfConfig({ owner_secret: 'hacked' }, { force: true, note: '自测：想改口令锁' });
  ok(/没动这些/.test(reject2) && disk().owner_secret === secretBefore, '★ 她不许自己改**口令锁**（值一个字都没变）', reject2.split('\n').filter(Boolean).slice(-1)[0] || '');
  const reject3 = await selfConfig({ 'napcat.ws_url': 'ws://127.0.0.1:9' }, { force: true, note: '自测：想改连接' });
  ok(/没动这些/.test(reject3), '★ 密钥/连接这类同样拒（名单没放宽）', reject3.split('\n').filter(Boolean).slice(-1)[0] || '');
  const allow1 = await selfConfig({ 'behavior.nyan_mode': false }, { force: true, note: '自测：设置页普通项她能改' });
  ok(/改好了/.test(allow1) && disk().behavior.nyan_mode === false, '★ 设置页**普通项**她能改（这里示例：猫娘模式）', allow1.split('\n')[0]);
}

// ---------------- ④ 群里来的指令不许串到对话页 ----------------
section('④ 群里来的指令照旧只回群里（不串台）');
{
  const before = outbox().length;
  const rg = await groupCmd('状态');
  ok(/状态/.test(rg), '群里的「状态」回了群里', rg.split('\n')[0]);
  ok(outbox().length === before, '★ 对话页没有被群里那条指令污染', `${before} → ${outbox().length}`);
  const rp = await panelCmd('状态');
  ok(outbox().length === before + 1, '而面板那条照样进对话页（+1）', `${before} → ${outbox().length}`);
  ok(/状态/.test(rp), '面板「状态」也有回执');
}

// ---------------- ⑤ 未知指令也得有回执（不能点了没反应） ----------------
section('⑤ 面板点了个不存在的指令：必须给一句话，不能静默');
{
  const r = await panelCmd('参数2');
  ok(r.trim().length > 0, '★ 有回执（不是点了没反应）', r.split('\n')[0] || '（空的）');
  ok(lastBubble() === r, '这句也进了对话页');
}

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
