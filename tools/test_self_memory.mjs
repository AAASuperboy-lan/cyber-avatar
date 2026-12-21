// 离线自测：她自己的发言长期记忆（跨天）+ 夜间整理不清它 + 三类记忆各自成段 + 静默/不重启
//
// 全程离线：**不 spawn 任何进程、不联网、不启动机器人、不弹窗口**，也不碰她真实的数据：
//   · 临时目录 data/tmp/selfmem/ 下自己的 config / panel 日志 / 短期记忆 / persona(self_*.md, tasks_*.md)
//   · 假 bot（AvatarBot + 假 transport）：不会真的发 QQ 消息（用来断言"整理期间群里一条都没发"）
//   · 假模型：AvatarBot/runAgent 支持 _chat 注入；sleep 支持 setSleepChat 注入
//   · ⚠ hidden_launch.launchBotHidden 只在"整理中"这一条分支上被测（那条分支**不会** spawn 任何东西），
//     并且把 launchPaths.vbs 指到一个不存在的路径，双保险 —— 自测绝不会真的去拉剑灵。
// 用法：node tools/test_self_memory.mjs   （全部通过退出码 0，有失败退出码 1）
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'selfmem');
const PERSONA = join(TMP, 'persona');
const LOGS = join(TMP, 'logs');
const ARCHIVE = join(TMP, 'archive');
for (const d of [TMP, PERSONA, LOGS, ARCHIVE]) { rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true }); }

// ---- 环境：必须在 import 之前设置 ----
const CFG_PATH = join(TMP, 'config.json');
const PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_CONFIG = CFG_PATH;
process.env.CYBER_AVATAR_PANEL_LOG = PANEL_LOG;
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');
process.env.CYBER_AVATAR_TASKS_DIR = PERSONA;
process.env.CYBER_AVATAR_SELF_DIR = PERSONA;

const realCfg = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8'));
const TEST_MASTER = '2284888888';            // 假爸爸（测试专用，绝不碰真号）
const OTHER_QQ = '100000009';
const testCfg = {
  ...realCfg,
  owner_qq: TEST_MASTER,
  master_qq: TEST_MASTER,
  target_qq: TEST_MASTER,
  deepseek: { ...(realCfg.deepseek || {}), api_key: 'test-key-not-real' },   // 🔒 假 key：漏掉的注入只会报错
  pc: { ...(realCfg.pc || {}), enabled: true },
  agent: { ...(realCfg.agent || {}), enabled: true },
  features: { ...(realCfg.features || {}), auto_react: false },
  behavior: { ...(realCfg.behavior || {}), avatar_active: true, reply_to_dm: true, group_cooldown_seconds: 0 },
  groups: {},
};
writeFileSync(CFG_PATH, JSON.stringify(testCfg, null, 2), 'utf8');
writeFileSync(PANEL_LOG, '', 'utf8');

// ---- import 真代码 ----
const SM = await import(new URL('../src/self_memory.js', import.meta.url).href);
const AM = await import(new URL('../src/agent_memory.js', import.meta.url).href);
const TL = await import(new URL('../src/task_log.js', import.meta.url).href);
const S = await import(new URL('../src/sleep.js', import.meta.url).href);
const P = await import(new URL('../src/people.js', import.meta.url).href);
const HL = await import(new URL('../src/hidden_launch.js', import.meta.url).href);
const { buildSystemPrompt } = await import(new URL('../src/prompt.js', import.meta.url).href);
const agent = await import(new URL('../src/agent.js', import.meta.url).href);
const { loadConfig, ensureGroup, selfQQ } = await import(new URL('../src/config.js', import.meta.url).href);
const { AvatarBot } = await import(new URL('../src/bot.js', import.meta.url).href);

const cfg = loadConfig();
SM.setSelfPaths({ dir: PERSONA });
TL.setTaskPaths({ dir: PERSONA });
S.setSleepPaths({ state: join(TMP, 'sleep.json'), logs: LOGS, archive: ARCHIVE, diary: PERSONA });
P.setPeoplePaths({ dir: PERSONA });
P.setPeopleChat(async () => '{}');
// 🛡 双保险：自测里就算走到"真的要拉起剑灵"那条路，也只会去找一个不存在的 VBS（绝不会真启动）
HL.setLaunchPaths({ vbs: join(TMP, '不存在-start_bot_hidden.vbs'), runVbs: join(TMP, '不存在-run_hidden.vbs'), bat: join(TMP, '不存在.bat') });

const G1 = '991000011';       // 主测试群（A 群）
const G2 = '991000012';       // 隔离测试群（B 群）
const DAY_GID = '991000013';  // 夜间整理用的群
for (const g of [G1, G2, DAY_GID]) {
  const gg = ensureGroup(cfg, g);
  gg.allowed = true;
  gg.nickname = '霄';
  gg.self_nickname = '霄';
}
cfg.behavior.avatar_active = true;

let passCount = 0;
const failed = [];
function ok(cond, name, extra = '') {
  if (cond) { passCount++; console.log(`  [PASS] ${name}`); }
  else { failed.push(name); console.log(`  [FAIL] ${name}${extra ? `\n         -> ${extra}` : ''}`); }
}
const section = (t) => console.log(`\n=== ${t} ===`);
const now = Date.now();

// 测试用语料
const CLEAN_NEW = '最新一句：我把群文件里的表整理好啦';            // 最新、干净
const HARSH_OLD = '[at:111] 笑够了没，狗东西喊谁呢';                // 第一层：绝对禁止
const SASSY_OLD = '哼，不跟你说了';                                 // 第二层：带刺
const CLEAN_2H = '昨天我说过：明天我把作业表整理一版';
const CLEAN_26H = '前天我说过：群里那个链接我打开了，图里写着早安';
const FILLERS = Array.from({ length: 9 }, (_, i) => `老话第${i + 1}句：` + '那天群里聊天气聊得挺热闹的，我也插了两句。'.repeat(2));

// ---- 假 bot（transport 全是桩：不会真的发 QQ 消息） ----
const sent = [];
function newBot(agentChat) {
  const transport = {
    name: 'fake',
    isConnected: () => true,
    async sendGroup(gid, text) { sent.push({ kind: 'group', gid: String(gid), text: String(text) }); return `mid-${sent.length}`; },
    async sendPrivate(to, text) { sent.push({ kind: 'private', to: String(to), text: String(text) }); return `dm-${sent.length}`; },
    async getGroupList() { return [{ group_id: G1, group_name: '测试群' }]; },
    async getGroupMemberInfo() { return { card: '霄', nickname: '霄' }; },
    async call() { return { ok: true, data: { message_id: 1 }, retcode: 0, status: 'ok' }; },
  };
  const bot = new AvatarBot(transport, { aiMode: 'deepseek', chat: async () => '在的～', agentChat });
  clearInterval(bot.panelTimer);
  return bot;
}

/** 假模型：记下每次系统提示词，非 master 通道直接回一句好话（会被 recordAgentSay 记档） */
function fakeAgentChat({ groupReply = '在的，我在呢～' } = {}) {
  const calls = [];
  const fn = async (messages = []) => {
    const sysText = String(messages?.[0]?.content || '');
    const isMaster = sysText.includes('你要**执行他的意思**');
    calls.push({ isMaster, sys: sysText });
    return { role: 'assistant', content: isMaster ? '爸爸，知道啦～' : groupReply };
  };
  fn.calls = calls;
  return fn;
}

const panelLines = () => (existsSync(PANEL_LOG) ? readFileSync(PANEL_LOG, 'utf8') : '');

// ============================================================
section('① 她自己的发言被持久化进 self_<群号>.md（按群隔离、带时间+内容）');
{
  const r1 = SM.recordSelfSay(G1, CLEAN_26H, { via: 'group', at: now - 26 * 3600e3 });
  const r2 = SM.recordSelfSay(G1, CLEAN_2H, { via: 'reply', at: now - 2 * 3600e3 });
  const rH = SM.recordSelfSay(G1, HARSH_OLD, { via: 'group', at: now - 20 * 60e3 });
  const rS = SM.recordSelfSay(G1, SASSY_OLD, { via: 'group', at: now - 30 * 60e3 });
  const rN = SM.recordSelfSay(G1, CLEAN_NEW, { via: 'qq_send', at: now - 10 * 60e3 });
  FILLERS.forEach((t, i) => SM.recordSelfSay(G1, t, { via: 'group', at: now - (3 + i) * 3600e3 }));
  const rOther = SM.recordSelfSay(G2, 'B群专属的一句：这里只有我跟你', { via: 'group', at: now - 5 * 3600e3 });

  ok(r1.recorded && r2.recorded && rN.recorded, '正常的发言被记档（recorded=true）', JSON.stringify([r1.reason, r2.reason]));
  ok(rH.recorded === true && rH.harsh === true, '⚠ 带攻击性的话**也照实存**（爸爸要看），但标记为 harsh', JSON.stringify(rH));
  ok(rS.recorded === true && rS.harsh === true, '带刺的小脾气（第二层）同样留档并标记');
  ok(rOther.recorded === true, 'B 群也各记各的');

  const file1 = SM.selfFilePath(G1);
  ok(existsSync(file1) && file1.endsWith(`self_${G1}.md`), '落盘文件名就是 data/persona/self_<群号>.md（按群隔离）', file1);
  const md = readFileSync(file1, 'utf8');
  ok(md.includes(`# 我说过的话 · 群 ${G1}`) && md.includes('| 时间 | 渠道 | 我说的话 | 语气 |'), '是人能直接读的 Markdown 表格', md.split('\n')[0]);
  ok(md.includes(SM.fmtSelfTime(now - 2 * 3600e3)) && md.includes(CLEAN_2H), '表格里同时有**时间**和**内容**');
  ok(md.includes('⚠带刺（只存档，不注入）'), '带刺那几行在文件里标了"只存档、不注入"');

  const list1 = SM.readSelfSays(G1);
  ok(list1.length === 14, `本群一共 14 条（5 条语料 + 9 条长句填充，含带刺 2 条）`, String(list1.length));
  ok(list1[list1.length - 1].text === CLEAN_NEW, '按时间正序，最新在最后', list1[list1.length - 1]?.text);
  const md2 = readFileSync(SM.selfFilePath(G2), 'utf8');
  ok(!md2.includes(CLEAN_NEW) && !md2.includes(CLEAN_26H) && !md2.includes(HARSH_OLD), 'A 群说过的话**不会**出现在 B 群的文件里');
  ok(!md.includes('B群专属的一句'), 'B 群的话也不会串进 A 群');

  // 去重：同一句 60 秒内只记一次
  const dup = SM.recordSelfSay(G1, CLEAN_NEW, { via: 'qq_send', at: now - 9 * 60e3 });
  ok(dup.recorded === false && dup.reason === 'duplicate', '同一句话 60 秒内第二次 → duplicate，不刷屏', JSON.stringify(dup));
}

// ============================================================
section('② 注入提示词：【我最近说过的话（本群）】≤400 字、按群隔离、带刺的**不在注入里**');
{
  const digest = AM.recentSelfDigest(G1, { n: 10, maxChars: 400 });
  ok(digest.includes(SM.SELF_BLOCK_HEADER), '注入块里有【我最近说过的话（本群）】', digest.slice(0, 40));
  ok(digest.length <= 400, `整段 ≤400 字（实际 ${digest.length} 字）`, String(digest.length));
  ok(digest.includes(CLEAN_NEW) && digest.includes(CLEAN_2H), '最近说过的话拿到了', digest);
  ok(!/狗东西/.test(digest) && !/笑够了没/.test(digest), '⚖️ 带攻击性的历史发言**不进注入**（存了但不喂给模型）');
  ok(!digest.includes(SASSY_OLD), '带刺的小脾气同样不进注入（不让它沉淀成"我平时的风格"）');
  ok(/别重复自己/.test(digest) && /别否认说过/.test(digest), '写明了"这些是你自己说过的话：别重复自己、也别否认说过"');
  ok(/不许拿它当旧话题接着说/.test(digest) && /最近 10 分钟/.test(digest), '写明了"不许当旧话题接着说（当前话题只看最近 10 分钟）"');

  const sys1 = buildSystemPrompt(G1);
  ok(sys1.includes(digest.trim()), '聊天通道的系统提示词里确实带上了这一段');
  const sys2 = buildSystemPrompt(G2);
  ok(sys2.includes(SM.SELF_BLOCK_HEADER) && !sys2.includes(CLEAN_2H) && !sys2.includes(CLEAN_26H), 'B 群的提示词只带 B 群自己说过的话（跨群零泄漏）');

  // 两条通道都走统一读取口
  const seen = [];
  AM.setSelfReadHook((gid) => { seen.push(String(gid)); return SM.recentSelfSays(gid, 16); });
  try {
    seen.length = 0;
    buildSystemPrompt(G1);
    ok(seen.length > 0 && seen.includes(G1), `聊天通道调了统一读取口 recentSelfSays（${seen.length} 次）`);
    seen.length = 0;
    const spy = fakeAgentChat();
    await agent.runAgent({
      bot: newBot(spy), cfg, gid: G1, nick: '霄', reason: '有人跟你说话', context: '群里的上下文',
      evt: { message_id: '9101', text: '你在吗', name: '群友甲', user_id: OTHER_QQ }, _chat: spy,
    });
    const agentSys = spy.calls.map((c) => c.sys).join('\n');
    ok(seen.length > 0 && seen.includes(G1), `agent 群聊通道也调了同一个读取口（${seen.length} 次）`);
    ok(agentSys.includes(SM.SELF_BLOCK_HEADER), 'agent 通道的系统提示词里也注入了这一段');
  } finally { AM.setSelfReadHook(null); }
}

// ============================================================
section('③ 夜间记忆整理：self_*.md 不被删/不被归档、全程静默、整理中标记会挂上再摘掉');
{
  const file1 = SM.selfFilePath(G1);
  const before = readFileSync(file1, 'utf8');

  // 造一份"今天"的群聊记录（整理要处理的数据）
  const dayKey = S.dayKeyOf(Date.now() - 3 * 3600e3);
  const t0 = S.msOfDay(dayKey) + 10 * 3600e3;
  const rows = [
    { t: t0, uid: OTHER_QQ, name: '群友甲', text: '今天群里挺热闹的，聊了半天天气' },
    { t: t0 + 60000, uid: OTHER_QQ, name: '群友甲', text: '我还问了她作业表的事，她说会帮我整理' },
    { t: t0 + 120000, self: true, ai: true, uid: selfQQ(cfg), name: '霄', text: '好呀，我记着了' },
  ];
  writeFileSync(join(LOGS, `${DAY_GID}.jsonl`), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');

  let flagDuringWork = null;
  S.setSleepChat(async () => {
    flagDuringWork = S.isConsolidating();                    // 抓一把"干活时"的标记
    return '今天群里聊了天气，也答应帮群友甲整理作业表，我记着呢。';
  });

  const bot = newBot();
  const res = await S.consolidateDailyMemory(bot, { cfg, dayKey, now: Date.now() });

  ok(!!res.diaryPath && existsSync(res.diaryPath), '当天的日记写出来了', res.diaryPath);
  ok(flagDuringWork && flagDuringWork.busy === true && flagDuringWork.dayKey === dayKey,
    '🧠 整理**进行期间** data/sleep.json 里挂着"整理中"标记（控制台据此不拉起/不重启）', JSON.stringify(flagDuringWork));
  ok(S.isConsolidating().busy === false && !S.readSleepState().consolidating, '整理结束后标记被摘掉（不会永远卡着）');
  ok(existsSync(file1) && readFileSync(file1, 'utf8') === before, '🧠 整理**没有删/没有改** self_<群号>.md（它不属于"当天水话"）');
  ok(!readdirSync(ARCHIVE, { withFileTypes: true }).some((d) => d.isDirectory() && readdirSync(join(ARCHIVE, d.name)).some((f) => f.startsWith('self_'))),
    '归档目录里没有 self_*.md（归档只搬 data/logs/*.jsonl）');
  ok(existsSync(SM.selfFilePath(G2)), 'B 群的自我发言文件也原样保留');
  ok(sent.length === 0, '🧠 整理**一条群消息都没发**（静默：不打扰群里）', JSON.stringify(sent));
  const pl = panelLines();
  ok(/🧠 记忆整理完成（本群 \d+·\d+ 条 → 日记 diary_\d{4}-\d{2}-\d{2}\.md）/.test(pl),
    '只在 data/panel_log.txt 写一行「🧠 记忆整理完成（本群 N 条 → 日记 X）」', (pl.split('\n').filter((l) => l.includes('🧠'))[0] || '').slice(0, 120));

  // 整理中：不许拉起/重启（launchBotHidden 会读这个标记；这条分支不会 spawn 任何东西）
  HL.resetLaunchCooldown();
  S.setConsolidating(dayKey, { on: true });
  const r1 = HL.launchBotHidden({ why: '自测·整理中不许拉起', key: 'selftest' });
  ok(r1.ok === false && r1.reason === 'consolidating', '整理进行中 → launchBotHidden 直接拒绝（不拉起、不重启）', JSON.stringify(r1));
  const r2 = HL.launchBotHidden({ why: '自测·60 秒冷却', key: 'selftest' });
  ok(r2.ok === false && r2.reason === 'cooldown', '同一 key 60 秒内第二次尝试 → 冷却锁挡住（防窗口连闪）', JSON.stringify(r2));
  S.setConsolidating(dayKey, { on: false });
  ok(S.isConsolidating().busy === false, '（善后）标记已清空');
}

// ============================================================
section('④ 三类记忆在提示词里各自成段、互不混淆（短期=刚做的 / 自身=我说过的话 / 履历=我做过的事）');
{
  // 短期：一条工具调用记录
  AM.recordToolCall(G1, { name: 'web_search', args: { q: '今天的天气' }, result: '晴，26 度', ok: true, who: 'agent' });
  // 履历：一条真正做成过的活
  const artifact = join(TMP, '作业表整理.docx');
  writeFileSync(artifact, 'x', 'utf8');
  TL.recordTask(G1, { ts: now - 3600e3, by: `爸爸(${TEST_MASTER})`, what: '整理作业表', evidence: artifact, status: 'ok' });

  const WORK_HDR = '【你自己的工作记忆';
  const TASK_HDR = TL.TASK_BLOCK_HEADER;
  const SELF_HDR = SM.SELF_BLOCK_HEADER;
  /** 从 startHdr 起、到下一个块表头为止（后面的块各有各的表头，绝不混在一起） */
  const seg = (text, startHdr, endHdrs = []) => {
    const i = text.indexOf(startHdr);
    if (i < 0) return '';
    let end = text.length;
    for (const h of endHdrs) { const j = text.indexOf(h, i + startHdr.length); if (j >= 0 && j < end) end = j; }
    return text.slice(i, end);
  };

  const said1 = '我刚把这句发群里啦～';
  const spy1 = fakeAgentChat({ groupReply: said1 });
  await agent.runAgent({
    bot: newBot(spy1), cfg, gid: G1, nick: '霄', reason: '有人跟你说话', context: '群里的上下文',
    evt: { message_id: '9102', text: '你刚才干嘛呢', name: '群友甲', user_id: OTHER_QQ }, _chat: spy1,
  });
  const sys1 = spy1.calls.map((c) => c.sys).join('\n');
  const work1 = seg(sys1, WORK_HDR, [SELF_HDR]);
  const self1 = seg(sys1, SELF_HDR, [TASK_HDR]);
  // 🧩 2026-10-07：任务履历那一段后面紧跟的是"规矩：…"（agent 提示词的新顺序），
  //    所以这里必须给它一个**右边界**——不然"下面规矩里提到的工具名"会被算进履历段，
  //    断言就变成"规则里不许出现 web_search"，那是误判。
  const task1 = seg(sys1, TASK_HDR, ['规矩：']);

  ok(work1.includes('【我刚刚调用过的工具'), '① 短期记忆段（我刚刚调用过的工具）在');
  ok(self1.startsWith(SELF_HDR), '② 我自己的发言段（我最近说过的话（本群））在', self1.slice(0, 30));
  ok(task1.startsWith(TASK_HDR), '③ 任务履历段（我最近做过的事（本群））在', task1.slice(0, 30));
  ok(work1.includes('web_search') && !work1.includes(CLEAN_2H), '短期段里只有工具调用，没有"我说过的话"', work1.slice(0, 80));
  ok(self1.includes(CLEAN_2H) && !self1.includes('web_search'), '自身发言段里只有"我说过的话"，没有工具调用', self1.slice(0, 80));
  ok(task1.includes('整理作业表') && !task1.includes(CLEAN_2H), '履历段里只有"我做过的事"，没有"我说过的话"', task1.slice(0, 80));
  ok(!self1.includes('web_search') && !task1.includes('web_search'), '三段各管一段：工具记录只出现在短期那一段');
  ok(/不等于我以前做过的事/.test(work1), '短期那段自己声明"只是刚做的，不等于以前做过的"');
  ok(SM.readSelfSays(G1).some((e) => e.text === said1), 'agent 通道最终回复也写进了跨天 self_<群号>.md');

  // 第二轮：上一轮"她刚说过的那句"应当出现在短期【工作记忆】里，
  // 而【我最近说过的话（本群）】里**不再重复给一遍**（同一句不给两遍、两段不打架）
  const spy2 = fakeAgentChat({ groupReply: '嗯嗯，我在群里说了呀～' });
  await agent.runAgent({
    bot: newBot(spy2), cfg, gid: G1, nick: '霄', reason: '有人跟你说话', context: '群里的上下文',
    evt: { message_id: '9103', text: '你说了啥', name: '群友甲', user_id: OTHER_QQ }, _chat: spy2,
  });
  const sys2 = spy2.calls.map((c) => c.sys).join('\n');
  const work2 = seg(sys2, WORK_HDR, [SELF_HDR]);
  const self2 = seg(sys2, SELF_HDR, [TASK_HDR]);
  ok(work2.includes(said1), '上一轮她说过的那句，在短期【工作记忆】里给到了', work2.slice(0, 120));
  ok(!self2.includes(said1), '同一句**不再**在【我最近说过的话】里重复一遍（短期与自身记忆不打架）', self2.slice(0, 120));
  ok(self2.includes(CLEAN_2H), '跨天那几句照常注入（排掉的只是"刚说过的"）');
}

// ============================================================
console.log(`\n通过 ${passCount} 项${failed.length ? `，失败 ${failed.length} 项 ✘` : '，全部通过 ✔'}`);
if (failed.length) { for (const f of failed) console.log(`  ✘ ${f}`); process.exit(1); }
process.exit(0);
