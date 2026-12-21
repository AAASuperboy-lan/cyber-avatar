// 控制台对话「保存 agent 状态」自测（2026-10-01 爸爸：「控制台中的对话保存 agent 状态」）
// ─────────────────────────────────────────────────────────────────────────────
// 这条自测盯的就是一句话：**在控制台里跟她聊到一半，重启（或关掉控制台再打开）之后，接得上。**
// 拆成三块：
//   ① 状态层本身（src/console_chat.js 的 session.json）：谁说了什么 / 在做什么 / 用过什么工具 /
//      用的哪个引擎 —— 逐轮落盘、有上限、清屏不清状态、换一个模块实例照样读得到（= 重启不丢）。
//   ② 走真 bot 的端到端：窗口里发一句 → 她的回执**同时**进三个地方
//      （窗口 outbox、聊天日志 data/logs/console.jsonl 的 self:true 那条、session.json），
//      并且开机时会"接上上次"（面板日志 + 窗口里那句"我回来了"）。
//   ③ agent 通道：控制台那一路的提示词里**真的带了上文块**（含重启前的），
//      工具调用/remember_task 也同步进状态；别的群**不会**拿到控制台的上文（不串台）。
// 用法：node tools/test_console_state.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(ROOT, 'data', 'tmp', 'consolestate');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

const CHAT_DIR = path.join(TMP, 'chat');
process.env.CYBER_AVATAR_CONSOLE_CHAT_DIR = CHAT_DIR;
process.env.CYBER_AVATAR_CONFIG = path.join(TMP, 'config.json');
process.env.CYBER_AVATAR_LOG_DIR = path.join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = path.join(TMP, 'persona');
process.env.CYBER_AVATAR_TASKS_DIR = path.join(TMP, 'persona');
process.env.CYBER_AVATAR_AGENT_MEMORY = path.join(TMP, 'agent_memory.json');
process.env.CYBER_AVATAR_PANEL_LOG = path.join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_REMINDERS = path.join(TMP, 'reminders.json');
process.env.CYBER_AVATAR_DM_WHITELIST = path.join(TMP, 'dm_wl.json');

fs.writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify({
  owner_qq: '100000001', target_qq: '100000000', master_qq: '100000000', spirit_name: '霄',
  deepseek: {}, napcat: { self_id: '100000001' }, sleep: { enabled: false }, pc: {}, vision: {}, agent: {},
  behavior: { avatar_active: true, manual_mode: true, reply_delay_min: 0, reply_delay_max: 0 },
  features: {}, dm_whitelist: { enabled: true }, groups: { '999000321': { allowed: true, nickname: '好刀啊' } },
}), 'utf8');

const CC = await import('../src/console_chat.js');
const { AvatarBot } = await import('../src/bot.js');
const { runMasterAgent } = await import('../src/agent.js');
const { loadConfig, resetCache } = await import('../src/config.js');
const { recentGroupMessages } = await import('../src/memory.js');
const { setDevPaths } = await import('../src/devtools.js');

// 开发者模式的流水别写进爸爸真实的 data\dev（这轮自测只关心她自己的状态）
setDevPaths({ dir: path.join(TMP, 'dev') });

const SESSION = CC.chatPaths().session;
const sleepMs = (n) => new Promise((r) => setTimeout(r, n));

// ===================== ① 状态层 =====================
console.log('== ①-1 状态文件：逐轮落盘 ==');
ok(!fs.existsSync(SESSION) || CC.readConsoleSession().turns.length === 0, '一开始没有上文', SESSION);
ok(CC.renderConsoleSessionBlock({}) === '', '第一次聊：上文块是空的（不硬编一段假记忆）');

CC.noteConsoleTurn({ who: 'master', text: '帮我把周报改一版，接着昨天那个文件', t: Date.now() - 60000 });
CC.noteConsoleTurn({ who: 'xiao', text: '好，我把昨天那版调出来改', t: Date.now() - 59000 });
let snap = CC.readConsoleSession();
ok(snap.turns.length === 2, '★ 爸爸那句 + 她那句都记下了', String(snap.turns.length));
ok(snap.turns[0].who === 'master' && snap.turns[1].who === 'xiao', '分得清谁说的（master=爸爸 / xiao=她）', JSON.stringify(snap.turns.map((x) => x.who)));

console.log('\n== ①-2 防重复 / 防灌水 ==');
{
  const t = Date.now();
  CC.noteConsoleTurn({ who: 'xiao', text: '我刚说的这一句', t });
  const n0 = CC.readConsoleSession().turns.length;
  CC.noteConsoleTurn({ who: 'xiao', text: '我刚说的这一句', t: t + 100 });
  ok(CC.readConsoleSession().turns.length === n0, '★ 5 秒内一模一样的一句不重复记（同一句回执写两遍也不脏）', String(CC.readConsoleSession().turns.length - n0));
  CC.noteConsoleTurn({ who: 'master', text: '我刚说的这一句', t: t + 200 });
  ok(CC.readConsoleSession().turns.length === n0 + 1, '换个人说同样的话照记（不是按文本一刀切）');
  CC.noteConsoleTurn({ who: 'xiao', text: '   ', t: t + 300 });
  ok(CC.readConsoleSession().turns.length === n0 + 1, '空话不记');
  const longText = '长'.repeat(1000);
  CC.noteConsoleTurn({ who: 'master', text: longText, t: t + 400 });
  const lastTurn = CC.readConsoleSession().turns.at(-1);
  ok(lastTurn.text.length <= 801 && lastTurn.text.endsWith('…'), '单条太长会截断（不会把状态文件撑爆）', String(lastTurn.text.length));
  // 但喂给模型的那一块**每行**还要再收一道口（状态里留全，上下文里别占满）
  ok(CC.renderConsoleSessionBlock({ turns: 8 }).split('\n').every((l) => l.length <= 260), '上文块里每行也有长度上限（不把上下文吃光）');
}

console.log('\n== ①-3 上文块（喂给她的那一段）==');
CC.noteConsoleTool({ name: 'read_docx', args: { path: 'C:\\x\\周报.docx' }, result: '读到了 12 段', ok: true });
CC.noteConsoleTask('把周报改一版');
CC.noteConsoleEngine('deepseek');
const block = CC.renderConsoleSessionBlock({ turns: 8 });
console.log('  ── 上文块 ──\n' + block.split('\n').map((l) => '  ' + l).join('\n'));
ok(block.includes('含重启前'), '表头写明「含重启前的」', block.split('\n')[0]);
ok(block.includes('爸爸：') && block.includes('我：'), '★ 两边的话都在块里（她看得到自己当时怎么答的）');
ok(block.includes('帮我把周报改一版'), '爸爸那句原文在');
ok(block.includes('【我正在做的这件事】') && block.includes('把周报改一版'), '在做的这件事也在（"接着刚才那个"指的它）');
ok(block.includes('read_docx'), '刚用过的工具也在（重启后照样知道自己动过什么手）');
ok(/接着刚才那个|继续/.test(block), '块里写清了"爸爸说接着刚才那个指什么"');
ok(CC.readConsoleSession().engine === 'deepseek', '引擎也记下来了（自查这句是云上还是本地兜底答的）');
CC.noteConsoleTask('', { done: true });
ok(CC.readConsoleSession().task === '', '做完标 done 后任务清掉');
CC.noteConsoleTask('把周报改一版');

console.log('\n== ①-4 有上限、不无限长 ==');
for (let i = 0; i < 80; i++) CC.noteConsoleTurn({ who: 'master', text: `第 ${i} 句`, t: Date.now() + i + 10000 });
for (let i = 0; i < 20; i++) CC.noteConsoleTool({ name: `tool${i}`, args: {}, result: 'x', ok: true });
snap = CC.readConsoleSession();
ok(snap.turns.length === CC.CONSOLE_SESSION_LIMITS.turns, `轮数封顶 ${CC.CONSOLE_SESSION_LIMITS.turns} 条`, String(snap.turns.length));
ok(snap.tools.length === CC.CONSOLE_SESSION_LIMITS.tools, `工具封顶 ${CC.CONSOLE_SESSION_LIMITS.tools} 条`, String(snap.tools.length));
ok(snap.turns.at(-1).text === '第 79 句', '留的是最近的那些（老的自然淘汰）', snap.turns.at(-1).text);

console.log('\n== ①-5 清屏 ≠ 清记忆；重启也不丢 ==');CC.appendInbox('一句话');
CC.appendOut('她的一句话');
ok(CC.readTail(10).length === 2, '（前提）窗口里有两条');
CC.clearChat();
ok(CC.readTail(10).length === 0, '「清屏」把窗口清干净了');
ok(CC.readConsoleSession().turns.length > 0 && CC.readConsoleSession().task === '把周报改一版', '★ 清屏**不动** agent 状态（她的记忆/在做的活还在）');
const beforeRestart = CC.readConsoleSession().turns.length;
const CC2 = await import('../src/console_chat.js?reloaded=1');   // 换一个模块实例 = 模拟进程重启（内存里什么都没了）
ok(CC2.readConsoleSession().turns.length === beforeRestart, '★ 重启后从文件里读回来的轮数一模一样', `${beforeRestart} → ${CC2.readConsoleSession().turns.length}`);
ok(CC2.renderConsoleSessionBlock({}).includes('把周报改一版'), '★ 重启后上文块照样拼得出来（她的状态没丢）');
const snapShot = CC.consoleSessionSnapshot();
ok(snapShot.bytes > 0 && snapShot.turns === beforeRestart, '状态快照给出文件路径与大小（排查用）', JSON.stringify(snapShot).slice(0, 120));

// ===================== ② 真 bot 端到端 =====================
console.log('\n== ②-1 窗口里发一句 → 三处都留下 ==');
CC.clearChat();
CC.noteConsoleTask('', { done: true });
// 只留两轮干净的上文，便于断言
const cleanSession = { v: 1, created: Date.now(), updated: Date.now(), boots: 0, engine: '', task: '', taskAt: 0, rounds: 0, turns: [
  { t: Date.now() - 3600000, who: 'master', kind: 'in', text: '上次让你改的周报呢' },
  { t: Date.now() - 3590000, who: 'xiao', kind: 'out', text: '改好了，放在桌面的文档目录里' },
], tools: [] };
fs.writeFileSync(SESSION, JSON.stringify(cleanSession), 'utf8');

const said = [];
const transport = {
  name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {},
  async call() { return { status: 'ok', retcode: 0, data: {} }; },
  async sendGroup() { return 'g1'; },
  async sendPrivate(qq, text) { said.push({ qq, text: String(text) }); return 'p1'; },
  async sendGroupPoke() { return true; }, async getGroupList() { return []; },
};
const bot = new AvatarBot(transport, { aiMode: 'mock' });
bot.tickPanel = async () => { };
resetCache();
CC.appendInbox('状态');
await bot.tickConsoleChat(loadConfig());
const st = CC.readConsoleSession();
ok(st.turns.some((x) => x.who === 'master' && x.text === '状态'), '★ 爸爸这句进了 agent 状态', JSON.stringify(st.turns.map((x) => x.who + ':' + x.text.slice(0, 8))));
ok(st.turns.some((x) => x.who === 'xiao' && /状态/.test(x.text)), '★ 她的回执也进了 agent 状态（重启后她知道"我当时回过什么"）');
ok(st.engine === 'deepseek', '顺手记下了这轮用的引擎', st.engine);

const conLog = path.join(TMP, 'logs', 'console.jsonl');
const logLines = fs.existsSync(conLog) ? fs.readFileSync(conLog, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : [];
ok(logLines.some((x) => x.self === true && x.ai === true && /状态/.test(x.text || '')), '★ 她的话进了聊天日志（self:true）—— 以前这里只有爸爸的话', JSON.stringify(logLines.map((x) => `${x.self ? '她' : '爸'}:${String(x.text).slice(0, 6)}`)));
const live = recentGroupMessages('console', 10);
ok(live.some((m) => m.self) && live.some((m) => !m.self), '★ 重启后 recentGroupMessages 里两边都有（她不会看到"自己从没回过话"）', String(live.length));
ok(said.length === 0, '回执仍然没走 QQ（控制台通道本身没变）', JSON.stringify(said));

console.log('\n== ②-2 开机接上上次（她"看得见"自己没断片）==');
const panelLog = process.env.CYBER_AVATAR_PANEL_LOG;
const beforePanel = fs.existsSync(panelLog) ? fs.readFileSync(panelLog, 'utf8').length : 0;
const bot2 = new AvatarBot(transport, { aiMode: 'mock' });      // 换一个 bot 实例 = 模拟重启
bot2.tickPanel = async () => { };
await bot2.tickConsoleChat(loadConfig());                        // inbox 已经空了，这一趟只做"接上文"
const addedPanel = fs.readFileSync(panelLog, 'utf8').slice(beforePanel);
ok(/控制台对话状态已载入/.test(addedPanel), '★ 开机时把"上次聊到哪儿了"写进面板日志', addedPanel.split('\n').filter((l) => l.includes('控制台对话')).join(' | ').slice(0, 160));
const tail = CC.readTail(20);
ok(tail.some((x) => x.kind === 'system' && /我回来了/.test(x.text)), '★ 窗口里回一句"我回来了，上次聊到 X"（看得见的连贯，不是嘴上说说）', JSON.stringify(tail.at(-1) || null).slice(0, 140));
ok(bot2.consoleStateForTest().turns >= 2, 'bot 上能拿到状态快照（排查/自测用）', JSON.stringify(bot2.consoleStateForTest()).slice(0, 120));
ok(CC.readConsoleSession().boots >= 1, '开机次数也记着（看得出重启过几次）', String(CC.readConsoleSession().boots));
// 🛡 同一句"我回来了"30 分钟内不重复说（今天一个下午重启好几次，别把窗口刷成开机日志）
ok(CC.consoleContinuityLine({}) === '', '★ 30 分钟内再来一次开机：不再重复"我回来了"（节流）');
ok(CC.consoleContinuityLine({ now: Date.now() + 40 * 60000 }) !== '', '隔了 40 分钟再开机就照常说', '');
ok(CC.consoleContinuityLine({ now: Date.now() + 41 * 60000 }) === '', '说完又立刻节流住');

// ===================== ③ agent 通道：上文真的进了提示词 =====================
console.log('\n== ③-1 控制台通道的提示词里带着上文（走真 bot 的那条路，只把模型换成假的）==');
const captured = [];
const cfg = loadConfig();
const bot3 = new AvatarBot(transport, { aiMode: 'deepseek' });   // 真模式 → 会走 agent 通道
bot3.agentChat = async (messages) => { captured.push(messages); return { content: '好的，我接着改。' }; };
bot3.tickPanel = async () => { };
resetCache();
CC.appendInbox('接着刚才那个再改一版');
await bot3.tickConsoleChat(loadConfig());
const all = captured.map((m) => m.map((x) => `${x.role}:${x.content || ''}`).join('\n')).join('\n');
ok(captured.length > 0, '（前提）控制台通道真的把活交给了 agent');
ok(all.includes('控制台这段对话的上文'), '★ 提示词里有【控制台这段对话的上文】这一块');
ok(all.includes('含重启前'), '★ 并且写明含重启前的（跨重启）');
ok(all.includes('上次让你改的周报呢') && all.includes('改好了，放在桌面的文档目录里'), '★ 上文里两边原话都在（爸爸的 + 她自己的）');
ok(all.includes('爸爸说：接着刚才那个再改一版'), '爸爸这一句也钉在提示词里');
ok(CC.readConsoleSession().turns.some((x) => x.who === 'xiao' && /好的，我接着改/.test(x.text)), '★ 她的最终回复也进了状态（重启后她知道"我当时怎么答的"）');
ok(CC.readTail(5).some((x) => x.side === 'her' && /好的，我接着改/.test(x.text)), '这句同时也在窗口里');

console.log('\n== ③-2 工具调用 / remember_task 同步进状态 ==');
let step = 0;
bot3.agentChat = async () => {
  step++;
  if (step === 1) {
    return { content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'remember_task', arguments: JSON.stringify({ task: '把周报改到第三版' }) } }] };
  }
  return { content: '记下了，我这就改。' };
};
CC.appendInbox('把周报改到第三版');
await bot3.tickConsoleChat(loadConfig());
const st2 = CC.readConsoleSession();
ok(step >= 2, '（前提）这一轮工具调用跑完了', String(step));
ok(st2.tools.some((x) => x.name === 'remember_task'), '★ 工具调用记进了状态（重启后知道自己动过什么手）', JSON.stringify(st2.tools.map((x) => x.name)));
ok(st2.task === '把周报改到第三版', '★ remember_task 登记的活进了状态的【我正在做的这件事】', st2.task);
ok(CC.renderConsoleSessionBlock({}).includes('把周报改到第三版'), '★ 这块会出现在下一次的提示词里（真的接得上）');
ok(st2.turns.some((x) => x.who === 'xiao' && /记下了，我这就改/.test(x.text)), '这轮的回复也在状态里');

console.log('\n== ③-3 别的群不会拿到控制台的上文（不串台）==');
const cap2 = [];
const fakeChat2 = async (messages) => { cap2.push(messages); return { content: '嗯。' }; };
await runMasterAgent({ bot, cfg, gid: '999000321', text: '在吗', nick: '好刀啊', _chat: fakeChat2 });
const all2 = cap2.map((m) => m.map((x) => `${x.role}:${x.content || ''}`).join('\n')).join('\n');
ok(!all2.includes('控制台这段对话的上文'), '★ 群 999000321 的提示词里没有控制台的上文');
ok(!all2.includes('上次让你改的周报呢'), '★ 控制台聊的内容一个字都没漏进群通道');

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
