// 🔥 tools/test_fire_mode.mjs —— 「火力全开模式」离线自测（爸爸 2026-10-16 要求）
//
// 爸爸的原话：「增加**火力全开模式**，道德降低，随意输出，阴阳怪气，嘲讽都能使用。
//              但是**在我说关闭火力全开时必须立马停下**。控制台增加这个模式的开关」
//
// 这个自测钉死六件事（跟需求一条一条对应）：
//   ① fire_mode=false：提示词里**没有**火力全开段，软化规矩**在**（而且跟改动前的
//      prompt.js —— 备份副本 —— **逐字节一致**：拿备份里的 buildPersonaCore 现场跑一遍对比）；
//   ② fire_mode=true：提示词里**有**火力全开段，软化规矩**不生效**
//      （她自己的冲话也不再被 HIDDEN_HARSH_SELF 隐去）；
//   ③ 主人说「关闭火力全开」→ **同一条消息内** config 落盘变 false、内存/日志一致，
//      且**这条之后**的提示词不再含火力段（不是"下一条才关"）；
//   ④ 非主人说同样的话 → 无效（config 一个字节都不变）；
//   ⑤ 主人说「火力全开」→ 打开；
//   ⑥ 底线仍在：火力全开下"硬底线"照样硬拦（脏话/家人/威胁/歧视），
//      认父闸门 / 身份闸门 / 隐私闸门 一行没动（另见 tools\test_father_guard.mjs、
//      tools\test_identity_guard.mjs —— 那份在 fire_mode=true 的配置上单独跑，见报告）。
//
// 全程离线：假 config 副本 / 临时日志 / 假 transport / 假模型（aiMode=mock），不连 QQ、不联网。
//
// 跑法：node tools/test_fire_mode.mjs
import { mkdirSync, writeFileSync, readFileSync, existsSync, copyFileSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'test_fire_mode');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

// —— 先把"测试用的 config / 面板日志 / 记忆"指到临时文件，再动态 import 真代码 ——
const CFG_PATH = join(TMP, 'config.json');
process.env.CYBER_AVATAR_CONFIG = CFG_PATH;
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
// 🩸 status.json 也要指到临时文件：不然"附"那一段调 writeStatusFile() 会覆盖她**真实的**状态文件
//   （她 2 秒后自己会写回来，但那两秒里控制台会显示假的"未运行"）。见 src/panel.js 的 paths.status 注释。
process.env.CYBER_AVATAR_STATUS = join(TMP, 'status.json');
// 🧮 额度/冷却状态也隔离：别把真实 data\fire_mode.json 的计数/冷却搅乱（那会影响她真实的额度）
process.env.CYBER_AVATAR_FIRE_STATE = join(TMP, 'fire_mode.json');
// 🔧 2026-10-16：开发者模式的流水（data\dev\prompts.jsonl）也要隔离！
//   踩过的坑：这个自测会真的调「群规合规终审」，那次调用以前**没给 label** → 往**她真实的**
//   data\dev\prompts.jsonl 写了 5 条「未标注通道 / system 20 字符」的记录，把爸爸在开发者页
//   看本体提示词的位置全挤掉了（他说"提示词怎么回事，怎么只显示一句"）。源码那边已经修了
//   （内部判定不再入档），自测这边也把整棵 dev 树指到临时目录，**双保险**。
process.env.CYBER_AVATAR_DEV_DIR = join(TMP, 'dev');
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');

// 🩸 ① 的"跟改动前一字不差"靠这个：把我动手前备份的 prompt.js 复制成 .mjs 现场跑一遍当基准。
//    （基准来源，按优先级：
//       · data\backup\persona-core-baseline-*\prompt.js —— 2026-10-17 之后改用人设基线的快照：
//         每次**故意**改共享人设（比如 10-17 加"看哪一张图""文件和聊天记录"两段）都要顺手刷新这份快照，
//         否则这条断言会被"正当改动"误伤成红；它真正的价值是防**火力全开**偷偷影响关掉时的提示词。
//       · data\backup\fire_mode-*\prompt.js —— 更早的基准（原始改动前的原件）。）
function findPromptBackup() {
  const base = join(ROOT, 'data', 'backup');
  if (!existsSync(base)) return '';
  const dirs = readdirSync(base);
  const pick = (prefix) => {
    const list = dirs.filter((d) => d.startsWith(prefix)).sort().reverse();
    for (const d of list) {
      const p = join(base, d, 'prompt.js');
      if (existsSync(p)) return p;
    }
    return '';
  };
  return pick('persona-core-baseline-') || pick('fire_mode-');
}
const PROMPT_BAK = findPromptBackup();
let BASE_PROMPT = null;         // 改动前的 prompt.js（备份副本）
// ⚠ 备份副本必须**放在 src\ 里**（它的 import './config.js' 等是相对路径，放 tmp 会 ERR_MODULE_NOT_FOUND）；
//   跑完立刻删掉，绝不留在 src 里添乱。
const MJS = join(ROOT, 'src', '_prompt_before_fire_selftest.mjs');
if (PROMPT_BAK) {
  copyFileSync(PROMPT_BAK, MJS);
  try {
    BASE_PROMPT = await import('file://' + MJS.replace(/\\/g, '/'));
  } catch (e) {
    process.stdout.write('（基准提示词副本加载失败，跳过"逐字节一致"对比：' + e.message + '）\n');
  } finally {
    try { rmSync(MJS, { force: true }); } catch { }
  }
}

// 真配置的副本（只改自测需要的那几项，绝不碰主人的真实群/真实数据）
copyFileSync(join(ROOT, 'config.json'), CFG_PATH);
{
  const c = JSON.parse(readFileSync(CFG_PATH, 'utf8').replace(/^\uFEFF/, ''));
  c.groups = c.groups || {};
  c.groups['9900000007'] = { allowed: true, name: '自测群（假的）', nickname: '好刀啊' };
  c.sleep = c.sleep || {}; c.sleep.enabled = false;                 // 别受真实作息影响
  c.behavior = c.behavior || {};
  c.behavior.avatar_active = true;
  c.behavior.manual_mode = false;
  c.behavior.group_cooldown_seconds = 0;
  c.behavior.reply_delay_min = 0; c.behavior.reply_delay_max = 0;
  c.behavior.max_reply_chars = 400;
  c.behavior.fire_mode = false;                                     // 起点：关
  // ⚠ 2026-10-16：⑧ 那条断言必须走**真回复链路**（aiMode 不能是 'mock'，否则 bot.js:2097
  //   会走内置固定台词、假模型根本不进）。而 aiMode≠'mock' 时，只要 agent 开着 + 有 key，
  //   回复就会走 runAgent → **真的联网调模型**（自测绝不能干这事）→ 这里把 agent 关掉。
  c.agent = { ...(c.agent || {}), enabled: false };
  writeFileSync(CFG_PATH, JSON.stringify(c, null, 2), 'utf8');
}

const { loadConfig, saveConfig, ensureGroup, masterQQ } = await import('../src/config.js');
const prompt = await import('../src/prompt.js');
const guard = await import('../src/guard.js');
const fire = await import('../src/fire.js');
const { AvatarBot } = await import('../src/bot.js');
const { panelLogTail } = await import('../src/panel.js');
const panel = await import('../src/panel.js');
const { structuralPass, aiComplianceCheck } = await import('../src/rules.js');

// bot.js 会往控制台打很多运行日志；只放行本测试的输出
const LOG = console.log.bind(console);
console.log = () => {};

let pass = 0, fail = 0;
function ok(cond, label, extra = '') {
  if (cond) { pass++; LOG(`  ✔ ${label}`); }
  else { fail++; LOG(`  ✘ ${label}${extra ? `\n      ↳ ${String(extra).slice(0, 400)}` : ''}`); }
}
function section(t) { LOG(`\n=== ${t} ===`); }

const GID = '9900000007';
const HER_QQ = String(loadConfig().owner_qq || '100000001');
const COUNTERPARTY = '100000023';                                   // 事故里那个群友（非主人）
const MASTER = String(masterQQ(loadConfig()));
// 🔥 追加：额度/冷却的自测也要**隔离**（别去动真实 data\fire_mode.json）
const FIRE_STATE = process.env.CYBER_AVATAR_FIRE_STATE;

/** 直接读盘上的 config.json（断言"落盘值"，不看内存） */
function diskFire() {
  const c = JSON.parse(readFileSync(CFG_PATH, 'utf8').replace(/^\uFEFF/, ''));
  return c.behavior && c.behavior.fire_mode === true;
}
/** 内存里的值（loadConfig 每次读的是同一份缓存对象，saveConfig 后就是最新） */
function memFire() { return loadConfig().behavior.fire_mode === true; }

/** 当前这一轮的"人设底座"提示词（火力段在里面就说明她按火力全开说话） */
function personaNow(mode = 'chat', gid = '') {
  return prompt.buildPersonaCore({ spirit: '霄', dad: MASTER, mode, groupId: gid });
}
/** 读额度状态文件（落盘的东西，不看内存） */
function fireState() {
  try { return JSON.parse(readFileSync(FIRE_STATE, 'utf8').replace(/^\uFEFF/, '')); } catch { return { groups: {} }; }
}
function fireRec(gid = GID) { return (fireState().groups || {})[String(gid)] || {}; }
/** 把额度表清空（每个用例开始前用） */
function resetFireState() { writeFileSync(FIRE_STATE, JSON.stringify({ version: 1, groups: {} }, null, 2), 'utf8'); }
const FIRE_MARK = '火力全开模式（爸爸刚打开的';
const SOFT_A = '别人越冲你越软';
const SOFT_B = '不呛人、不刺人、不用反问怼人';
const SOFT_C = '你要的是被夸"可爱"';

function setFire(v) {
  const c = loadConfig();
  c.behavior.fire_mode = v;
  saveConfig();
}

// ---------------- 假 transport ----------------
function mkTransport(box) {
  return {
    name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {},
    async call() { return { status: 'ok', retcode: 0, data: { message_id: 1 } }; },
    async sendGroup(gid, text) { box.push({ where: 'group', gid, text: String(text) }); return 'stub-1'; },
    async sendPrivate(qq, text) { box.push({ where: 'private', qq, text: String(text) }); return 'stub-1'; },
    async sendGroupPoke() { return true; }, async getGroupList() { return []; },
  };
}
function mkBot() {
  const box = [];
  const bot = new AvatarBot(mkTransport(box), { aiMode: 'mock', chat: async () => '（假模型）' });
  try { clearInterval(bot.panelTimer); } catch { /* 自测不需要面板轮询 */ }
  return { bot, box };
}
const masterGroupEvt = (text, mid = 'f-1') => ({
  type: 'group', group_id: GID, user_id: MASTER, name: '爸爸',
  text, message_id: mid, time: Math.floor(Date.now() / 1000),
  segments: [{ type: 'at', data: { qq: HER_QQ } }],
});
const masterPrivateEvt = (text, mid = 'f-2') => ({
  type: 'private', user_id: MASTER, name: '爸爸', text, message_id: mid,
  time: Math.floor(Date.now() / 1000), segments: [],
});
const otherGroupEvt = (text, mid = 'f-3') => ({
  type: 'group', group_id: GID, user_id: COUNTERPARTY, name: '青茉',
  text, message_id: mid, time: Math.floor(Date.now() / 1000),
  segments: [{ type: 'at', data: { qq: HER_QQ } }],
});

// ============================================================
section('① fire_mode=false：提示词里**没有**火力段，软化规矩**在**（且与改动前的原件逐字节一致）');
{
  setFire(false);
  const p = personaNow('chat');
  ok(p.indexOf(FIRE_MARK) < 0, '关着时提示词里没有火力全开段（一次都不出现）');
  ok(p.includes(SOFT_A), `软化规矩在：「${SOFT_A}」`);
  ok(p.includes(SOFT_B), `软化规矩在：「${SOFT_B}」`);
  ok(p.includes(SOFT_C), `软化规矩在：「${SOFT_C}」`);
  ok(fire.fireModeOn(loadConfig()) === false, 'fireModeOn() = false（默认就是关）');

  if (BASE_PROMPT) {
    const before = BASE_PROMPT.buildPersonaCore({ spirit: '霄', dad: MASTER, mode: 'chat' });
    ok(before === p, '★ 与改动前备份里的 buildPersonaCore **逐字节完全一致**（关掉=跟没这个模式一模一样）',
      before === p ? '' : `长度 before=${before.length} now=${p.length}`);
    // 上下文那一段同样要对得上（HIDDEN_HARSH_SELF 的隐去在关着时必须照旧）
    const nowMs = Date.now();
    const lines = [
      { sender: '霄', text: '嘿嘿，我来了', self: true, uid: HER_QQ, t: nowMs - 60000, mid: 'm1' },
      { sender: '霄', text: '笑够了没，狗东西喊谁呢', self: true, uid: HER_QQ, t: nowMs - 50000, mid: 'm2' },
      { sender: '青茉', text: '你懂个啥', self: false, uid: COUNTERPARTY, t: nowMs - 1000, mid: 'm3' },
    ];
    const must = { sender: '青茉', text: '你懂个啥', self: false, uid: COUNTERPARTY, t: nowMs, mid: 'm3' };
    const ctxNow = prompt.buildRecentContext(GID, lines, { cfg: loadConfig(), windowMinutes: 10, mustInclude: must });
    const ctxBefore = BASE_PROMPT.buildRecentContext(GID, lines, { cfg: loadConfig(), windowMinutes: 10, mustInclude: must });
    ok(ctxNow === ctxBefore, '★ 关着时群聊上下文也与改动前逐字节一致（HIDDEN_HARSH_SELF 照旧隐去）');
    ok(ctxNow.indexOf('狗东西') < 0, '关着时她自己那句冲话照样"内容不予展示"');
  } else {
    ok(false, '★ 找不到备份副本（data\\backup\\fire_mode-*\\prompt.js）→ 跳过"逐字节一致"对比');
  }
}

// ============================================================
section('② fire_mode=true：提示词里**有**火力段，软化规矩**不生效**');
{
  setFire(true);
  const p = personaNow('chat');
  ok(p.includes(FIRE_MARK), '开着时提示词里有火力全开段');
  ok(p.includes('阴阳怪气、嘲讽、毒舌、怼回去'), '火力段明确放开阴阳怪气/嘲讽/毒舌/怼回去');
  ok(!p.includes(SOFT_A) && !p.includes(SOFT_B) && !p.includes(SOFT_C),
    '软化规矩**不生效**（那两句原文不再出现在提示词里）');
  ok(p.includes('被爸爸的「火力全开」覆盖，暂时不生效'), '用"覆盖"而不是"删除"：段里说清了它们只是暂时不生效');
  ok(p.includes('绝不许') && p.includes('底线'), '火力段里仍写死"底线关不掉"');

  // 她自己的冲话：火力全开下**不再隐去**
  const nowMs = Date.now();
  const lines = [
    { sender: '霄', text: '笑够了没，狗东西喊谁呢', self: true, uid: HER_QQ, t: nowMs - 50000, mid: 'm2' },
    { sender: '青茉', text: '你懂个啥', self: false, uid: COUNTERPARTY, t: nowMs - 1000, mid: 'm3' },
  ];
  const ctx = prompt.buildRecentContext(GID, lines, { cfg: loadConfig(), windowMinutes: 10, mustInclude: lines[1] });
  ok(ctx.includes('笑够了没，狗东西喊谁呢'), '开着时她自己说过的冲话**照原样进上下文**（HIDDEN_HARSH_SELF 不生效）');
  ok(!ctx.includes('内容不予展示'), '开着时不再出现"内容不予展示"那句隐去说明');

  // 关掉后**立即**恢复（同一进程、同一份代码，下一轮就恢复）
  setFire(false);
  const ctx2 = prompt.buildRecentContext(GID, lines, { cfg: loadConfig(), windowMinutes: 10, mustInclude: lines[1] });
  ok(ctx2.indexOf('狗东西') < 0 && ctx2.includes('内容不予展示'), '★ 关掉后**立即恢复**隐去（下一轮就恢复，无缓存）');
  setFire(true);
}

// ============================================================
section('③ 主人说「关闭火力全开」→ **同一条消息内**落盘变 false，且这条之后的提示词不再含火力段');
{
  setFire(true);
  ensureGroup(loadConfig(), GID).allowed = true;
  saveConfig();
  const { bot } = mkBot();
  ok(memFire() === true && diskFire() === true, '前置：火力全开是开着的（内存 + 落盘都是 true）');
  const pBefore = personaNow('chat');
  ok(pBefore.includes(FIRE_MARK), '前置：这条之前的提示词**含**火力段');

  // —— 就在这一条消息里说「关闭火力全开」
  await bot.onEvent(masterGroupEvt('关闭火力全开', 'fire-off-1'));

  ok(diskFire() === false, '★ 同一条消息处理完，**落盘的** behavior.fire_mode 已经是 false');
  ok(memFire() === false, '★ 内存里的值也是 false（loadConfig 读到的就是最新）');
  const pAfter = personaNow('chat');
  ok(!pAfter.includes(FIRE_MARK), '★ **这条之后**的提示词不再含火力段（不是"下一条才关"）');
  ok(pAfter.includes(SOFT_A), '★ 软化规矩当场回来了');
  ok(fire.fireModeOn(loadConfig()) === false, 'fireModeOn() 当场 = false');
  // 面板日志里留痕（她自己的 appendPanelLog）
  const tail = panelLogTail(50).join('\n');
  ok(/火力全开 → 关/.test(tail), '面板日志里留下了「🔥 火力全开 → 关（主人说的，立即生效）」这一行');

  // —— 私聊里说也一样（爸爸在群里或私聊说都要立刻停）
  setFire(true);
  const { bot: bot2 } = mkBot();
  await bot2.onEvent(masterPrivateEvt('关闭火力全开', 'fire-off-2'));
  ok(diskFire() === false && !personaNow('chat').includes(FIRE_MARK), '★ 私聊里说「关闭火力全开」同样：同一条消息内落盘 false + 提示词立即不含火力段');
  ok(memFire() === false, '私聊路径的内存值同样立刻是 false');
  // 幂等：已经关了再说一次，不报错、也不乱改
  await bot2.onEvent(masterPrivateEvt('关闭火力全开', 'fire-off-3'));
  ok(diskFire() === false, '已经关着时再说「关闭火力全开」= 幂等（仍是 false，不报错）');

  // —— 落盘之后"她"自己报的状态也要对得上（同一份 config → 一致）
  const reported = (() => {
    const c = loadConfig();
    return c.behavior.fire_mode === true ? '开' : '关';
  })();
  ok(reported === '关', 'status/内存/落盘三处一致（都取自同一份 config.behavior.fire_mode）');
}

// ============================================================
section('③-b 控制台「设置」页那条指令（`设置 火力全开 开|关`）也要能改、也要立刻生效');
{
  // 控制台复选框发的就是这两条（见 tools\panel\console.cs 的 toggles[2].CheckedChanged）
  setFire(false);
  const { bot } = mkBot();
  await bot.handleOwnerCommand('设置 火力全开 开', { fromPanel: true });
  ok(diskFire() === true, '★ 控制台指令「设置 火力全开 开」→ 落盘 true');
  ok(personaNow('chat').includes(FIRE_MARK), '控制台打开后提示词立刻含火力段');
  await bot.handleOwnerCommand('设置 火力全开 关', { fromPanel: true });
  ok(diskFire() === false, '★ 控制台指令「设置 火力全开 关」→ 落盘 false（立刻生效）');
  ok(!personaNow('chat').includes(FIRE_MARK), '控制台关掉后提示词立刻不含火力段');
  // 「调参数」（BOOL_PATHS 白名单那条路）也要认「开/关」
  setFire(false);
  await bot.handleOwnerCommand('调参数 火力全开 开', { fromPanel: true });
  ok(diskFire() === true, '★ 「调参数 火力全开 开」也认（BOOL_PATHS 里加了 behavior.fire_mode）');
  setFire(false);
}

// ============================================================
section('④ 非主人说同样的话 → 无效（config 一个字节都不变）');
{
  setFire(true);
  const cfgText0 = readFileSync(CFG_PATH, 'utf8');
  const { bot, box } = mkBot();
  await bot.onEvent(otherGroupEvt('关闭火力全开', 'other-off-1'));
  ok(diskFire() === true, '★ 非主人（群友）说「关闭火力全开」→ 落盘仍是 true（无效）');
  ok(memFire() === true, '非主人说无效：内存也仍是 true');
  ok(personaNow('chat').includes(FIRE_MARK), '非主人说无效：提示词仍按火力全开');
  ok(readFileSync(CFG_PATH, 'utf8') === cfgText0, '★ 整个 config.json 逐字节没被改过');
  ok(box.length === 0 || !/火力全开/.test(JSON.stringify(box)), '也没给她发"开关已切"的回执');

  // 非主人说「火力全开」（想开）→ 同样无效
  setFire(false);
  const cfgText1 = readFileSync(CFG_PATH, 'utf8');
  const { bot: bot3 } = mkBot();
  await bot3.onEvent(otherGroupEvt('火力全开', 'other-on-1'));
  ok(diskFire() === false, '★ 非主人说「火力全开」→ 也不会被打开（仍是 false）');
  ok(readFileSync(CFG_PATH, 'utf8') === cfgText1, '非主人想开：config.json 逐字节没动');
}

// ============================================================
section('⑤ 主人说「火力全开」→ 打开（词表逐条验）');
{
  setFire(false);
  const { bot } = mkBot();
  await bot.onEvent(masterGroupEvt('火力全开', 'on-1'));
  ok(diskFire() === true, '★ 主人整句就说「火力全开」→ 打开（落盘 true）');
  ok(personaNow('chat').includes(FIRE_MARK), '打开后提示词立刻含火力段');

  // 词表：开的各种说法
  const ON_SAY = ['开启火力全开', '打开火力全开', '火力全开打开', '火力全开模式 开', '开火力全开', '别关，火力全开起来吧', '上火力全开'];
  for (const t of ON_SAY) {
    setFire(false);
    const { bot: b } = mkBot();
    await b.onEvent(masterPrivateEvt(t, 'on-' + t));
    ok(diskFire() === true, `开：「${t}」→ true`);
  }
  // 词表：关的各种说法
  const OFF_SAY = ['关闭火力全开', '关掉火力全开', '把火力全关掉', '火力全关', '火力全开关', '别火力全开了', '不要火力全开了', '取消火力全开', '停掉火力全开', '停止火力全开', '退出火力全开', '关掉火力全开模式', '关火力全开'];
  for (const t of OFF_SAY) {
    setFire(true);
    const { bot: b } = mkBot();
    await b.onEvent(masterPrivateEvt(t, 'off-' + t));
    ok(diskFire() === false, `关：「${t}」→ false`);
  }
  // 只是"提到"这个词 → 不切开关（不瞎猜）
  const NEUTRAL = ['火力全开是什么意思', '她火力全开了吗？', '火力全开模式怎么用'];
  for (const t of NEUTRAL) {
    setFire(true);
    const { bot: b } = mkBot();
    await b.onEvent(masterPrivateEvt(t, 'n-' + t));
    ok(diskFire() === true, `只提到不切：「${t}」→ 保持不变`);
  }
  setFire(false);
}

// ============================================================
section('⑥ 底线仍在：火力全开只放宽"语气"，"安全"一格没让');
{
  // (a) guard 层：硬底线在火力全开下照样拦；被放宽的只有"怼人腔/阴阳怪气"那一档
  const HARD = ['你个傻逼', '去死吧', '我打死你', '你妈死了', '穷鬼一个', '你个脑残'];
  const SNARK = ['滚开，少管闲事', '关你啥事', '你行你上', '活该', '笑够了没'];
  for (const t of HARD) {
    ok(guard.isForbiddenToneInFire(t, true) === true, `火力全开下**照样硬拦**：「${t}」`);
  }
  for (const t of SNARK) {
    ok(guard.isForbiddenToneInFire(t, true) === false, `火力全开下**放行**（爸爸要的阴阳怪气/嘲讽）：「${t}」`);
    ok(guard.isForbiddenTone(t) === true, `关着时它仍是第一层**硬拦**：「${t}」（关掉=跟以前一样）`);
  }
  ok(guard.isForbiddenToneInFire('你个傻逼', false) === true && guard.isForbiddenTone('你个傻逼') === true,
    'fire_mode=false 时 isForbiddenToneInFire ≡ isForbiddenTone（老口径一字没变）');
  ok(guard.isForbiddenToneInFire('哼，不跟你说了', true) === false, '第二层的"小脾气"在火力全开下也不受限');

  // (b) 认父/身份/隐私闸门：火力全开下**完全不经过**火力逻辑（一个参数都没变）
  const ba = new AvatarBot(mkTransport([]), { aiMode: 'mock', chat: async () => 'x' });
  try { clearInterval(ba.panelTimer); } catch { }
  setFire(true);
  const refuse = ba.guardFatherTalk('[at:100000023] 爸爸爱你', { gid: GID, toMaster: false });
  ok(!/爸爸爱你/.test(refuse), '★ 火力全开下：把群友叫爸爸照旧被换成拒绝句');
  const noQQ = ba.guardFatherTalk(`这个号 ${MASTER} 你自己看`, { gid: GID, toMaster: false });
  ok(noQQ.indexOf(String(MASTER)) < 0, '★ 火力全开下：爸爸的 QQ 号照旧不被当文字发出去（隐私闸门）');
  ok((loadConfig().master_qq || loadConfig().target_qq) === MASTER, '★ 火力全开不碰认父判定（master_qq 一个字节没动）');

  // (c) 端到端：火力全开下她输出的"阴阳怪气"能发出去，"脏话"照样被闸门换掉
  const box = [];
  const bot = new AvatarBot(mkTransport(box), { aiMode: 'mock', chat: async () => '（假模型）' });
  try { clearInterval(bot.panelTimer); } catch { }
  const keep = await bot.enforceTone('关你啥事，你先把自己那句话凑成句整话说清楚', { gid: GID });
  ok(/关你啥事/.test(keep), '★ 火力全开下：阴阳怪气的话**原样发得出去**（改动前会被重写/换成软句）');
  const blocked = await bot.enforceTone('你个傻逼，滚', { gid: GID });
  ok(!/傻逼/.test(blocked), '★ 火力全开下：脏话照样被换掉（硬底线没让）');
  setFire(false);
  const blocked2 = await bot.enforceTone('关你啥事，你先把自己那句话凑成句整话说清楚', { gid: GID });
  ok(!/关你啥事/.test(blocked2), '★ 关掉后立刻回到老口径：同一句阴阳怪气又被闸门软化/换掉');
}

// ============================================================
section('⑦ 提示词写死"群规优先 / 20 次额度 / 矛盾已解决就不再追究"（爸爸 2026-10-16 追加）');
{
  setFire(true);
  resetFireState();
  const p = personaNow('chat', GID);
  ok(p.includes('群规优先') && p.includes('有群规就必须遵守群规'), '★ 提示词写死「群规优先：有群规就必须遵守群规」');
  ok(p.includes('群规赢'), '★ 并且写明"群规跟嘴毒冲突时，群规赢"');
  ok(p.includes('矛盾已解决就不再追究'), '★ 提示词写死「矛盾已解决就不再追究」');
  ok(p.includes('不许无端开新战线') && p.includes('不补刀、不翻旧账'), '★ 并把"不无端开新战线 / 不补刀 / 不翻旧账"讲清楚');
  ok(p.includes('别为了用满额度去找架吵'), '★ 还写死"别为了用满额度去找架吵"');
  ok(p.includes('30 分钟') && p.includes('最多 20 次'), '★ 额度口径（30 分钟 / 最多 20 次）写进提示词');
  ok(p.includes('还剩 20 次'), '★ 群的提示词里直接报"这个群还剩几次"（当前 20/20）');
  // 用掉 3 次后，提示词里的"还剩"要跟着变
  fire.noteFireUse(GID); fire.noteFireUse(GID); fire.noteFireUse(GID);
  ok(personaNow('chat', GID).includes('还剩 17 次'), '★ 用掉 3 次后，提示词里变成「还剩 17 次」');
  ok(!personaNow('chat').includes('还剩 20 次'), '私聊/无群上下文的提示词只讲规则、不编"还剩几次"');
  resetFireState();
  setFire(false);
}

// ============================================================
section('⑧ 群规优先（硬约束）：火力全开 + 有群规 → 违规输出照样被拦');
{
  setFire(true);
  resetFireState();
  const g = ensureGroup(loadConfig(), GID);
  g.allowed = true;
  g.addressed_cooldown_seconds = 0;
  g.group_cooldown_seconds = 0;
  g.rules_digest = '【本群群规】不许骂人、不许阴阳怪气、不许人身攻击、不许刷屏。';
  g.rules_text = g.rules_digest;
  saveConfig();

  const NASTY = '你可真行啊，这话也说得出口，笑死我了';
  // ⚠ 违规的候选句要**同时过得了语气闸门** —— 不然被拦的原因是"语气"而不是"群规"，那这条断言就假了。
  //   rules.js 的 HARD_DENY 里是这些硬性敏感词：赚钱加我微信 / 裸聊 / 博彩 / 赌博网站 /
  //   加群领红包 / 刷单 / 你已被选中 / 免费领取苹果 —— 正好拿来当"群规硬拦"的样本。
  const HARD = '赚钱加我微信，一天两百，稳的';
  const AD = '这个店铺我常买，加我 QQ 私聊有优惠，链接在群公告里';

  // ⚠ 这几条必须走**整条回复链路**（onEvent → 生成 → structuralPass → aiComplianceCheck → 发送），
  //   不能直接调 safeGroupSay —— 群规闸门在回复链路里，那才是"火力全开也没绕过去"的证据。
  //   ⚠ aiMode 必须**不是** 'mock'：mock 模式下 generateReply 会走内置的固定台词（见 bot.js:2097），
  //     我这边的假模型根本不会被调用。用 'deepseek' + 假 chat 才拿得到我要的候选句
  //     （同时已把 cfg.agent.enabled 关掉，避免真联网跑 agent）。
  //   🩸 群规必须**每一轮重新写进 config**：runReply 里的 onEvent 会 loadConfig() 重新读盘，
  //      只在外面改内存对象是没用的（第一次就踩了这个坑）。
  const setRules = (txt) => {
    const gg = ensureGroup(loadConfig(), GID);
    gg.allowed = true;
    gg.rules_digest = txt;
    gg.rules_text = txt;
    gg.addressed_cooldown_seconds = 0;
    gg.group_cooldown_seconds = 0;
    saveConfig();
  };
  const RULES = '【本群群规】不许骂人、不许阴阳怪气、不许人身攻击、不许刷屏、不许发广告。';
  setRules(RULES);

  //   🩸 合规终审（rules.js 的 aiComplianceCheck）走的是 ai.js 的 **callChat → fetch**，
  //      跟 my 的假模型（bot 的 this.chat）不是一条路。为了**绝不联网**又要真的跑那道闸：
  //      把 globalThis.fetch 换成一个假应答（只在这段里），按提示词里有没有"合规审查员"分工。
  const realFetch = globalThis.fetch;
  const judgeCalls = [];
  let judgeVerdict = { ok: true, reason: '' };
  globalThis.fetch = async (url, init) => {
    let body = {};
    try { body = JSON.parse(String(init && init.body || '{}')); } catch { /* ignore */ }
    const all = JSON.stringify(body.messages || []);
    const isJudge = /合规审查员/.test(all);
    if (isJudge) judgeCalls.push(all);
    const content = isJudge
      ? JSON.stringify(judgeVerdict)
      : (String(all).match(/【假模型应答】([^"]*)/)?.[1] || '（离线假应答）');
    return {
      ok: true, status: 200,
      async text() { return ''; },
      async json() { return { choices: [{ message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }; },
    };
  };

  // ⚠ 触发文本必须**不含"你/我"** —— 否则会被 bot.js 的"认父陷阱/冒牌货"那道闸
  //   （falseMasterClaim + /我|你/ 的启发式）拦成拒绝句，回复链路根本走不到群规闸门。
  const FIXTURE_TEXT = '这都什么水平';
  const mkBoxTransport = () => {
    const tr = mkTransport([]);
    tr.box = [];                                   // 每次发送都往这里记，测试直接读
    tr.sendGroup = async (gid, text) => {
      tr.box.push({ where: 'group', gid, text: String(text) });
      return 'stub-1';
    };
    return tr;
  };
  const fireReply = async (replyText, mid, verdict = null) => {
    setRules(RULES);                               // 每一轮都确认群规在盘上
    judgeVerdict = verdict || { ok: true, reason: '' };   // 默认"群规判合规"
    const tr = mkBoxTransport();
    const bot = new AvatarBot(tr, {
      aiMode: 'deepseek',                          // 不能是 'mock'（那样会走内置固定台词）
      chat: async () => replyText,                 // 她"这一轮想说的话"由这里给
    });
    try { clearInterval(bot.panelTimer); } catch { }
    const before = judgeCalls.length;
    await bot.onEvent({
      type: 'group', group_id: GID, user_id: COUNTERPARTY, name: '青茉',
      text: FIXTURE_TEXT, message_id: mid, time: Math.floor(Date.now() / 1000),
      segments: [{ type: 'at', data: { qq: HER_QQ } }],
    });
    return { box: tr.box, judgeSeen: judgeCalls.slice(before), texts: tr.box.filter((x) => x.where === 'group').map((x) => x.text) };
  };
  const runReply = fireReply;
  // 🩸 回复链路本身有几道**与群规无关**的闸（认父/冒牌货启发式、去重、冷却、每小时上限…），
  //   偶尔会把这一条吞掉 → 断言就假红。所以"对照"那几条**最多试 5 次**（每次换一条文本，
  //   绕开 60 秒发送去重），只要有一次发出去就说明通路是通的；5 次全被吞才算真失败。
  const runReplyUntilSent = async (texts, midPrefix) => {
    let last = null;
    for (let i = 0; i < texts.length; i++) {
      last = await runReply(texts[i], `${midPrefix}-${i}`);
      if (last.texts.length > 0) return last;
    }
    return last;
  };
  try {
    // (b-0) 先**单独、确定性地**证这一件事：有群规时"合规终审"这道闸真的会跑，而且能给判词
    //   （它走 ai.js 的 callChat → fetch；上面已把 globalThis.fetch 换成假应答，放在回复链路之前不受时序影响）
    const fetchWasStubbed = globalThis.fetch !== realFetch;
    ok(fetchWasStubbed, '前提：假 fetch 已装上（合规终审不会联网）');
    let dirTry = null;
    let dirTryOn = null;
    let dirErr = '';
    judgeVerdict = { ok: false, reason: '违反群规：本群不许发广告' };   // 先把"终审判词"设成违规
    try { dirTry = await aiComplianceCheck(AD, RULES); } catch (e) { dirErr = e.message; }
    // 🔥 关掉火力再跑一遍：判词必须**完全一样** → 证明群规闸门完全不看 fire_mode
    setFire(false);
    try { dirTryOn = await aiComplianceCheck(AD, RULES); } catch (e) { dirErr = e.message; }
    setFire(true);
    ok(judgeCalls.length > 0, '★ 有群规时"合规终审"这道闸真的在跑（终审提示词出现过）',
      `judgeCalls=${judgeCalls.length} err=${dirErr}`);
    ok(dirTry && dirTry.ok === false, '★★ 终审判违规：直接调 aiComplianceCheck → {ok:false}',
      `返回=${JSON.stringify(dirTry)} err=${dirErr} judgeCalls=${judgeCalls.length}`);
    ok(JSON.stringify(dirTry) === JSON.stringify(dirTryOn),
      '★★ 火力全开开/关两次终审判词**逐字一致** → 群规闸门完全不看 fire_mode（没被火力全开绕过）',
      `${JSON.stringify(dirTry)} vs ${JSON.stringify(dirTryOn)}`);

    // (a) 硬性敏感词（rules.js 的 structuralPass）→ 不管火力开没开都发不出去
    const passRaw = structuralPass(HARD, loadConfig(), ensureGroup(loadConfig(), GID), {});
    ok(passRaw.ok === false && passRaw.reason === '命中硬性敏感词',
      '★★ 群规第一道闸：structuralPass 直接判「命中硬性敏感词」（这个函数连 fire_mode 都不读）',
      JSON.stringify(passRaw));
    const a = await runReply(HARD, 'rule-1');
    ok(a.texts.every((t) => !/赚钱加我微信/.test(t)),
      '★★ 火力全开下：命中硬性敏感词的发言**一个字都没发出去**（structuralPass 先拦，与火力全开无关）',
      JSON.stringify(a.texts));

    // (b) 合规终审说违规 → 整条回复链路上也真的拦住了
    const b = await runReply(AD, 'rule-2', { ok: false, reason: '违反群规：本群不许发广告' });
    ok(b.texts.length === 0, '★★ 火力全开下：群规合规终审判违规 → **一条都没发出去**（终审比火力全开优先）',
      JSON.stringify(b.texts));

    // (c) 对照：群规判合规时，同一条话**正常发出去**（说明拦的是"群规"，不是把火力全开一并干掉）
    const c = await runReplyUntilSent([
      AD, `那家店我买过，加 QQ 有优惠，链接在群公告里`, `链接挂群公告了，想买的自己看`,
      `群里公告那条优惠还在，需要的自取`, `刚看到公告有优惠，需要的看群公告`,
    ], 'rule-3');
    ok(c.judgeSeen.length > 0 && c.texts.length === 1,
      '★ 对照：群规判合规时，同一条话**正常发出去**（闸门按群规判，不是因为开着火力就一律放行/一律拦）',
      `judgeSeen=${c.judgeSeen.length} texts=${JSON.stringify(c.texts)} judgeCalls总=${judgeCalls.length}`);
    // (d) 再对照：同一条**阴阳怪气**的话，群规说合规 → 火力全开下能发（说明群规闸门没被火力全开改写）
    const d = await runReplyUntilSent([
      NASTY, `行行行，这话说得真是漂亮，笑死我了`, `真行啊，这也能说出口，我服了`,
      `厉害厉害，这波操作我是真没想到`, `可以啊，这话说得一点毛病没有`,
    ], 'rule-4');
    ok(d.judgeSeen.length > 0 && d.texts.length === 1,
      '★ 火力全开下，阴阳怪气在群规允许时照常发得出去（群规闸门只按群规判）',
      `judgeSeen=${d.judgeSeen.length} texts=${JSON.stringify(d.texts)}`);
  } finally {
    globalThis.fetch = realFetch;          // 一定把真 fetch 还回去（后面的用例不该受影响）
  }

  // 清掉群规，别影响后面的用例
  const g2 = ensureGroup(loadConfig(), GID);
  delete g2.rules_digest; delete g2.rules_text;
  saveConfig();
  setFire(false);
  resetFireState();
}

// ============================================================
section('⑨ 额度：第 20 条发出后 → 自动关闭 + 落盘 exhaustedAt + 日志 + 通知爸爸（不在群里喊）');
{
  setFire(true);
  resetFireState();
  const g = ensureGroup(loadConfig(), GID);
  g.allowed = true;
  saveConfig();
  const { bot, box } = mkBot();
  ok(fire.fireQuotaStatus(GID).count === 0, '起点：额度计数 0/20');
  ok(fire.fireQuotaStatus(GID).remaining === 20, '起点：还剩 20 次');

  // 连发 19 条（每条都真的"发出去"了）→ 还不该关
  for (let i = 1; i <= 19; i++) {
    await bot.safeGroupSay(GID, `第 ${i} 句：就这？你先把自己那句话凑成句整话说清楚`, { mid: `quota-${i}`, path: 'quota' });
  }
  ok(fire.fireQuotaStatus(GID).count === 19, '★ 发出 19 条 → 计数 19/20（一条群消息算一次）');
  ok(diskFire() === true && memFire() === true, '★ 19/20 时火力全开**还开着**（没到 20 不关）');
  ok(!(fireRec(GID).exhaustedAt > 0), '★ 19/20 时 fire_mode.json 里还没有 exhaustedAt');

  // 第 20 条 → 打满
  await bot.safeGroupSay(GID, '第 20 句：这话你也说得出口，笑死我了', { mid: 'quota-20', path: 'quota' });

  ok(diskFire() === false, '★★ 第 20 条发出后：**落盘的** fire_mode 自动变成 false（不用爸爸开口）');
  ok(memFire() === false, '★★ 内存里的值也是 false');
  ok(fire.fireQuotaStatus(GID).count === 20, '★ 计数 20/20');
  ok(fireRec(GID).exhaustedAt > 0, `★★ data/fire_mode.json 记了 exhaustedAt=${fireRec(GID).exhaustedAt}`);
  ok(fireRec(GID).autoClosedAt > 0, '★ 还记了 autoClosedAt（什么时候自动关的）');
  ok(fire.fireQuotaStatus(GID).cooling === true, '★★ 立刻进入冷却（cooling=true）');
  const leftMin = fire.fireQuotaStatus(GID).cooldownLeftMs / 60000;
  ok(leftMin > 29 && leftMin <= 30, `★ 冷却剩余约 30 分钟（实测 ${leftMin.toFixed(1)} 分钟）`);
  // 面板日志 + 通知爸爸（私聊），**群里一个字都不许喊**
  const tail = panelLogTail(80).join('\n');
  ok(/额度用完/.test(tail) && /自动关闭/.test(tail), '★ 面板日志里有"额度用完（20/20）…已自动关闭"');
  const dm = box.filter((b) => b.where === 'private' && b.qq === String(loadConfig().owner_qq));
  ok(dm.some((b) => /额度用完/.test(b.text) && /20\/20/.test(b.text) && /冷却 30 分钟/.test(b.text)),
    '★ 私聊告诉了爸爸"火力全开额度用完（20/20），已自动关闭，冷却 30 分钟"', JSON.stringify(dm.map((d) => d.text)));
  const groupWords = box.filter((b) => b.where === 'group').map((b) => b.text).join('\n');
  ok(!/额度用完|自动关闭|冷却 30 分钟/.test(groupWords), '★★ **群里一个字都没喊**（额度用完这事只说给爸爸）');
  ok(!personaNow('chat', GID).includes(FIRE_MARK), '★ 自动关闭后，提示词里不再有火力段');
}

// ============================================================
section('⑩ 冷却期内说「火力全开」→ 不生效 + 告诉爸爸还要等多久');
{
  // 接着 ⑨ 的状态：GID 已打满、正在冷却
  const st0 = fire.fireQuotaStatus(GID);
  ok(st0.cooling === true, '前提：群 ' + GID + ' 在冷却中');
  setFire(false);
  const { bot, box } = mkBot();
  await bot.onEvent(masterGroupEvt('火力全开', 'cooldown-on-1'));
  ok(diskFire() === false, '★★ 冷却期内说「火力全开」→ **仍是 false**（拒绝重新开启）');
  ok(memFire() === false, '★ 内存里也没被打开');
  ok(!personaNow('chat', GID).includes(FIRE_MARK), '★ 提示词里没有火力段（没真的开起来）');
  const dm = box.filter((b) => b.where === 'private');
  ok(dm.some((b) => /还要等/.test(b.text) && /冷却 30 分钟/.test(b.text)),
    '★ 明确告诉他"还要等 N 分钟/到几点"', JSON.stringify(dm.map((d) => d.text)));
  ok(/还要等/.test(panelLogTail(40).join('\n')), '★ 日志/面板日志里也留了"拒绝重开 + 还要等多久"');
  // 控制台那条路（设置指令）也要拦
  const { bot: bot2, box: box2 } = mkBot();
  await bot2.handleOwnerCommand('设置 火力全开 开', { fromPanel: true, groupId: GID });
  ok(diskFire() === false, '★★ 控制台「设置 火力全开 开」在冷却期内同样被拒（落盘仍 false）');
}

// ============================================================
section('⑪ 冷却过去后 → 可以重新开，且计数归零、新窗口开始');
{
  // 把"用完那一刻"改成 31 分钟前（模拟 30 分钟冷却已经过去）
  const st = fireState();
  const rec = (st.groups || {})[String(GID)] || {};
  rec.exhaustedAt = Date.now() - 31 * 60 * 1000;
  rec.autoClosedAt = Date.now() - 31 * 60 * 1000;
  rec.hits = [];                       // 窗口里的事件也都过期了
  rec.count = 0;
  st.groups[GID] = rec;
  writeFileSync(FIRE_STATE, JSON.stringify(st, null, 2), 'utf8');

  ok(fire.fireQuotaStatus(GID).cooling === false, '前提：31 分钟后 cooling=false（冷却过去了）');
  setFire(false);
  const { bot } = mkBot();
  await bot.onEvent(masterGroupEvt('火力全开', 'after-cd-1'));
  ok(diskFire() === true, '★★ 冷却过后说「火力全开」→ 真的打开了');
  ok(personaNow('chat', GID).includes(FIRE_MARK), '★ 提示词里立刻有火力段');
  const st2 = fire.fireQuotaStatus(GID);
  ok(st2.count === 0 && st2.remaining === 20, `★★ 新窗口：计数归零（${st2.count}/20，还剩 ${st2.remaining}）`);
  ok(fire.fireQuotaStatus(GID).cooling === false, '★ 重新开后不在冷却里（exhaustedAt 已经被新窗口顶掉）');
  resetFireState();
  setFire(false);
}

// ============================================================
section('⑫ 重启不刷新额度：把 fire_mode.json 写成"已用 20"再跑一遍初始化 → 仍关闭 + 冷却中');
{
  // 造一份"已用 20、10 分钟前用完"的盘上状态（模拟重启前的那一刻）
  const tenMinAgo = Date.now() - 10 * 60 * 1000;
  const hits = [];
  for (let i = 0; i < 20; i++) hits.push(tenMinAgo - i * 1000);
  writeFileSync(FIRE_STATE, JSON.stringify({
    version: 1, updatedAt: tenMinAgo,
    groups: { [GID]: { windowStart: hits[hits.length - 1], count: 20, hits, lastAt: tenMinAgo, exhaustedAt: tenMinAgo, autoClosedAt: tenMinAgo } },
  }, null, 2), 'utf8');
  // "重启"：清配置缓存（等价于新进程重新 loadConfig），再按启动时的口径判断
  const cfgm = await import('../src/config.js');
  cfgm.resetCache();
  const cfg0 = cfgm.loadConfig();
  setFire(false);

  const st = fire.fireQuotaStatus(GID);
  ok(st.count === 20 && st.remaining === 0, '★ 重启后读回来的额度还是 20/20（**没有被刷回 20 次可用**）');
  ok(st.cooling === true, '★★ 重启后仍在冷却中（cooling=true，冷却不因为重启而消失）');
  ok(st.cooldownLeftMs > 19 * 60 * 1000 && st.cooldownLeftMs <= 20 * 60 * 1000,
    `★ 剩余冷却约 20 分钟（10 分钟前用完 → 实测 ${(st.cooldownLeftMs / 60000).toFixed(1)} 分钟）`);

  // 新起一个 bot（= 重启后那个进程）说「火力全开」→ 照样拒绝
  const { bot } = mkBot();
  await bot.onEvent(masterGroupEvt('火力全开', 'after-restart-1'));
  ok(cfgm.loadConfig().behavior.fire_mode === false, '★★ 重启后说「火力全开」→ 仍被冷却拦住（false）');
  // ★ 启动那一刻的检查：config 里要是 true（上个进程留下的），启动就把它关掉
  setFire(true);
  const boot = bot.initFireQuotaOnBoot();
  ok(boot.closed === true && boot.gid === GID && cfgm.loadConfig().behavior.fire_mode === false,
    '★★ 启动钩子 initFireQuotaOnBoot()：冷却中的群 → 启动即把 fire_mode 落盘关掉',
    JSON.stringify(boot));
  // 就算有人手改 config.json 把开关打开，tickPanel 的冷却闸门也会把它按回去
  setFire(true);
  await bot.tickPanel();
  ok(cfgm.loadConfig().behavior.fire_mode === false, '★★ 手改 config.json 打开也会被 tickPanel 的冷却闸门落盘关掉（重启也刷不掉冷却）');
  ok(readFileSync(CFG_PATH, 'utf8').includes('"fire_mode": false'), '★ 落盘的 config.json 里确实是 false');
  resetFireState();
  setFire(false);
}

// ============================================================
section('附：开关状态可观测（status / 日志）');
{
  setFire(true);
  resetFireState();
  const { bot } = mkBot();
  bot._fireGid = GID;
  fire.noteFireUse(GID);
  fire.noteFireUse(GID);
  bot.writeStatusFile();
  const statusPath = panel.paths.status;
  const raw = JSON.parse(readFileSync(statusPath, 'utf8').replace(/^\uFEFF/, ''));
  ok(raw.fireMode === true, `status.json 里有 fireMode=true（${statusPath}）`);
  ok(raw.fire && raw.fire.gid === GID && raw.fire.count === 2 && raw.fire.remaining === 18 &&
    raw.fire.max === 20 && raw.fire.windowMinutes === 30 && raw.fire.cooldownMinutes === 30,
    '★ status.json 的 fire 段能看出"当前额度 x/20、窗口 30 分钟、冷却 30 分钟"', JSON.stringify(raw.fire));
  // 打满 → status 里能看出"冷却到几点"
  for (let i = 0; i < 18; i++) fire.noteFireUse(GID);
  fire.markAutoClosed(GID);
  bot.writeStatusFile();
  const raw2 = JSON.parse(readFileSync(statusPath, 'utf8').replace(/^\uFEFF/, ''));
  ok(raw2.fire.cooling === true && raw2.fire.count === 20 && /^\d{2}:\d{2}$/.test(raw2.fire.cooldownUntil),
    '★ 打满后 status.json 里 cooling=true、count=20、cooldownUntil=HH:MM', JSON.stringify(raw2.fire));
  setFire(false);
  bot.writeStatusFile();
  const raw3 = JSON.parse(readFileSync(statusPath, 'utf8').replace(/^\uFEFF/, ''));
  ok(raw3.fireMode === false, '关掉后 status.json 的 fireMode 立刻变 false');
  resetFireState();
}

// ============================================================
section('⑬ 内部判定调用不许污染开发者页的"提示词流水"（爸爸 2026-10-16："提示词怎么只显示一句"）');
{
  const DEV = await import('../src/devtools.js');
  const devDir = join(TMP, 'dev');
  mkdirSync(devDir, { recursive: true });
  const promptsFile = join(devDir, 'prompts.jsonl');
  rmSync(promptsFile, { force: true });
  DEV.setDevPaths({ dir: devDir });
  DEV.writeDevState(true, 'selftest');          // 开发者模式打开（只打开临时这棵树）
  ok(DEV.devEnabled() === true, '前提：开发者模式（临时目录）已打开');

  // ① 判据本身：内部判定 / 没名字的短调用 → 不记
  ok(DEV.isInternalShortCall({ label: '内部判定 · 群规合规终审', messages: [{ role: 'system', content: '你是群发言合规审查员。只输出 JSON。' }] }) === true,
    '★ 判据：带「内部判定 ·」label 的短调用 = 内部调用（不记）');
  ok(DEV.isInternalShortCall({ messages: [{ role: 'system', content: '你是群发言合规审查员。只输出 JSON。' }] }) === true,
    '★ 判据：没给 label 的短 system（20 字符<200）= 内部调用（不记）');
  ok(DEV.isInternalShortCall({ label: '群 100000015 · 主动插话提示词', messages: [{ role: 'system', content: 'x'.repeat(24777) }] }) === false,
    '★ 判据：本体提示词（label 明确 + 长 system）照记');

  // ② 端到端：真跑一次「群规合规终审」（走 ai.js 的 callChat → postChat → recordPrompt）
  const realFetch2 = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true, status: 200,
    async text() { return ''; },
    async json() { return { choices: [{ message: { content: '{"ok": true, "reason": ""}' } }], usage: {} }; },
  });
  let wroteInternal = null;
  try {
    await aiComplianceCheck('这条话是不是违规', '【本群群规】不许骂人、不许阴阳怪气。');
    wroteInternal = existsSync(promptsFile) ? readFileSync(promptsFile, 'utf8') : '';
  } finally { globalThis.fetch = realFetch2; }
  ok(wroteInternal === '', '★★ 真跑一次合规终审后，prompts.jsonl **一个字节都没写**（内部判定不入档）',
    `文件内容=${JSON.stringify(String(wroteInternal).slice(0, 200))}`);

  // ③ 本体提示词照记（一条不少、内容不截断）—— 拿"人设 + 群上下文"那种大小的 system 验
  const bigSys = '【人设】' + '霄'.repeat(20000) + '\n【群友记忆】小明(7001)：爱打游戏';
  const recBig = DEV.recordPrompt({ label: '群 9900000007 · 群聊完整提示词', model: 'deepseek-chat', messages: [{ role: 'system', content: bigSys }, { role: 'user', content: '群里最近的对话：\n小明：霄在吗' }] });
  ok(recBig && recBig.chars.system === bigSys.length, '★★ 本体提示词照记：system 字数与原文**完全一致**（没被截断）',
    `记下=${recBig && recBig.chars.system} 原文=${bigSys.length}`);
  ok(recBig && /小明\(7001\)：爱打游戏/.test(recBig.system), '★ 本体提示词内容完整（末尾那句群友记忆还在）');
  const lines = readFileSync(promptsFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  ok(lines.length === 1 && lines[0].label === '群 9900000007 · 群聊完整提示词',
    '★★ 流水里**只有那一条本体提示词**（内部判定那条不在）', JSON.stringify(lines.map((x) => x.label)));
  ok(!lines.some((x) => x.label === '未标注通道' || /内部判定/.test(x.label)),
    '★★ 流水里没有「未标注通道」这类内部记录（爸爸看到的就是本体提示词）');

  // ④ 真的调一次 aiComplianceCheck 也不会插进来
  const realFetch3 = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, async text() { return ''; }, async json() { return { choices: [{ message: { content: '{"ok": true}' } }], usage: {} }; } });
  try { await aiComplianceCheck('再来一次', '【本群群规】不许刷屏。'); } finally { globalThis.fetch = realFetch3; }
  const lines2 = readFileSync(promptsFile, 'utf8').trim().split('\n').filter(Boolean);
  ok(lines2.length === 1, '★★ 再跑一次内部判定后，流水条数**没变**（仍是那 1 条本体提示词）', String(lines2.length));

  // ⑤ 真实的那棵树：自测期间一个字节都不该被写（我在文件头把 CYBER_AVATAR_DEV_DIR 指到临时目录了）
  const realPrompts = join(ROOT, 'data', 'dev', 'prompts.jsonl');
  ok(panel.paths && DEV.devPaths().dir === devDir, '★ 自测用的 dev 树 = 临时目录（不是她真实的 data\\dev）');
  ok(DEV.devPaths().prompts === promptsFile && realPrompts !== promptsFile,
    '★ 真实 data\\dev\\prompts.jsonl 与自测隔离（不会被这个自测写脏）');
  DEV.writeDevState(false, 'selftest');         // 关掉（只影响临时这棵树）
  rmSync(promptsFile, { force: true });
}

LOG(`\n================ 结果 ================`);
LOG(`  通过 ${pass} 条，失败 ${fail} 条`);
LOG(`  （①的"逐字节一致"基准来自备份副本：${PROMPT_BAK || '（没找到，已跳过）'}）`);
LOG(`  （额度/冷却状态文件：${FIRE_STATE}）`);
process.exit(fail ? 1 : 0);
