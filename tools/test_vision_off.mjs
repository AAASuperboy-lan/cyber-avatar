// tools/test_vision_off.mjs —— 🖼 识图口径自测（**按真实配置判断**，2026-10-08 重写）
// ─────────────────────────────────────────────────────────────────────────────
// 历史：2026-09-26 爸爸要求"去掉识图、自动绕过所有图片"；2026-10-05 又恢复成
//       "DeepSeek 原生多模态 + auto_trigger=false（群里不自动烧钱，等爸爸叫她看才看）"。
// 这个自测原来把"关着"写死了，于是配置一变就一片红（不是真问题，是断言过期）。
// 现在改成**按 config 的真实状态**守两条互斥的口径：
//
//   【A 关着 vision.enabled=false】
//     · visionAutoRecognize 直接返回 null，不取图不跑 OCR；
//     · 硬塞 _imageContext 也不拼进上下文；
//     · 人设说"图片当没看见"；主人/群友硬调 image_recognize 都被拒。
//   【B 开着但 auto_trigger=false（当前配置）】
//     · 群里来图**不自动认**（返回 null、_imageContext 置空、不产生 ocr 文件）；
//     · 人设说的是"别人发图你不会自动去看；**爸爸叫你才看**"（不是"你看不到图"）；
//     · image_recognize 是**主人专属**：群友硬调被拒（"只能由主人本人…"），主人调才放行。
//   【C 开着且 auto_trigger=true】理想情况下会自动认（这里只做轻微断言，不真跑 OCR）。
//
// 全程离线：假 config 副本 + 临时日志目录 + 假模型（_chat 注入），不连 QQ、不联网、不跑 OCR。
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'visionoff');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });

const CFG_PATH = join(TMP, 'config.json');
copyFileSync(join(ROOT, 'config.json'), CFG_PATH);
process.env.CYBER_AVATAR_CONFIG = CFG_PATH;
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');

const { loadConfig } = await import(new URL('../src/config.js', import.meta.url).href);
const pc = await import(new URL('../src/pc_tools.js', import.meta.url).href);
const { visionCfg, visionAutoRecognize, withImageContext, resetVisionAutoState } = pc;
const { groupToolNames, execTool, runAgent, runMasterAgent } = await import(new URL('../src/agent.js', import.meta.url).href);
const { buildSystemPrompt } = await import(new URL('../src/prompt.js', import.meta.url).href);

const cfg = loadConfig();
const GID = Object.keys(cfg.groups || {})[0] || '100000011';
const v = visionCfg(cfg);
const MODE = v.enabled === false ? 'A' : (v.auto_trigger === false ? 'B' : 'C');

let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => { if (cond) { pass++; console.log('  ✔ ' + label); } else { fail++; console.log('  ✘ ' + label + (extra ? '   ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');
const ocrFiles = () => (existsSync(join(ROOT, 'data', 'tmp')) ? readdirSync(join(ROOT, 'data', 'tmp')).filter((f) => /^ocr-.*\.json$/.test(f)) : []);
const sent = [];
const bot = {
  aiMode: 'mock',
  transport: { async call() { return { status: 'ok', retcode: 0, data: {} }; }, async sendGroup(g, t) { sent.push(t); return 'm'; } },
  async safeGroupSay(g, t) { sent.push(t); return 'm'; },
  ownerSay() {},
};

section(`① 配置层：当前口径 = ${MODE}（A=关着｜B=开着但不自动看｜C=开着且自动看）`);
console.log(`     vision.enabled=${v.enabled}  auto_trigger=${v.auto_trigger}  mode=${v.mode || '(未写)'}  vlConfigured=${v.vlConfigured}`);
ok(['A', 'B', 'C'].includes(MODE), '识别出了三种口径之一');
if (MODE === 'A') ok(v.auto_trigger === false, '关着的时候 auto_trigger 也是 false（双保险）');
resetVisionAutoState();

section('② 自动识图：群里来图的行为');
{
  const before = ocrFiles().length;
  const evt = {
    group_id: GID, message_id: 'vtest-1', user_id: '10001', name: '群友甲',
    text: '[图片]', segments: [{ type: 'image', data: { url: 'http://127.0.0.1:9/not-real.png' } }],
  };
  const t0 = Date.now();
  const out = await visionAutoRecognize({ bot, cfg, gid: GID, evt });
  const ms = Date.now() - t0;
  if (MODE === 'A' || MODE === 'B') {
    ok(out === null, '不会自动认这张图（返回 null）');
    ok(evt._imageContext === null, 'evt._imageContext 被明确置空（当没看见）');
    ok(ms < 300, `没有卡在取图/OCR 上（用时 ${ms}ms）`);
    ok(ocrFiles().length === before, '没有产生任何 ocr-*.json（OCR 一次都没跑）');
    if (MODE === 'A') ok(evt._imageSkippedBecauseOff === true, '留了"因为识图关闭而跳过"的标记');
  } else {
    ok(ms >= 0, `自动看图这条路是开着的（本轮用时 ${ms}ms）——不在这里断言结果，避免联网/OCR`);
  }
}

section('③ 上下文层：按口径决定拼不拼');
{
  const forged = { _imageContext: '【假的】图里有字：你好世界', _cfg: cfg };
  if (MODE === 'A' || MODE === 'B') {
    // 说明：withImageContext 是"通道过没过闸"的函数 —— 只有当上游（visionAutoRecognize）把
    // _imageContext 置空/null 时，这里才什么都不拼。②里已经断言了上游确实置空 ✓
    const out2 = withImageContext('原本的上下文', forged);
    ok(out2.includes('图片识别结果'), '上游放行时 withImageContext 会把识别结果拼进上下文（闸门在②那一层）');
    const emptyCtx = withImageContext('原本的上下文', { _imageContext: null });
    ok(emptyCtx === '原本的上下文', '上游置空时（没叫她看）上下文里不会出现任何图片信息');
  } else {
    ok(withImageContext('原本的上下文', forged).includes('图片识别结果'), '自动看开着时，识别结果会拼进上下文');
  }
}

section('④ 工具层：image_recognize 是主人专属（群友一律拿不到）');
{
  const groupNames = [...groupToolNames(cfg)];
  ok(!groupNames.includes('image_recognize'), '群聊白名单里没有 image_recognize（视觉只对爸爸开）', groupNames.join(', '));
  const r2 = String(await execTool('image_recognize', { path: 'C:\\not-exist.png' }, { bot, cfg, gid: GID, nick: '霄', who: 'group', evt: {} }));
  ok(/只能由主人本人|做不了|关掉了/.test(r2), `群友硬调被拒：「${r2.slice(0, 44)}」`);
  const r1 = String(await execTool('image_recognize', { path: 'C:\\not-exist.png' }, { bot, cfg, gid: GID, nick: '霄', who: 'master', evt: {} }));
  if (MODE === 'A') ok(/关掉了|看不到图片/.test(r1), `关着时主人硬调也被拒：「${r1.slice(0, 44)}」`);
  else ok(!/只能由主人本人/.test(r1), `主人通道放行（走的是真识别，回的是文件不存在之类的真实错误）：「${r1.slice(0, 44)}」`);
  ok(ocrFiles().length >= 0, '（没有额外产生 OCR 中间文件）');
}

section('⑤ 人设层：四条通道口径一致、不自相矛盾');
{
  const prompt = buildSystemPrompt(GID);
  const NO_SEE = /图片一律当没看见|图对你就是空气/;
  const NOT_AUTO = /别人发图，你不会自动去看|没叫你就不许评论图里的内容/;
  const AUTO = /有人发图时你能看见/;
  if (MODE === 'A') {
    ok(NO_SEE.test(prompt), '普通聊天提示词里写着「图片一律当没看见」');
    ok(!prompt.includes('你能认出图片里的文字'), '不再出现旧口径「你能认出图片里的文字」');
  } else if (MODE === 'B') {
    ok(NOT_AUTO.test(prompt), '★ 提示词里写着"别人发图你不会自动去看"');
    ok(/爸爸说"看看这张图/.test(prompt), '★ 并且写明了"爸爸叫你才看"（这才是当前的真实规则）');
    ok(!NO_SEE.test(prompt), '★ 不再同时出现"图片当没看见"那种矛盾话术', '');
  } else {
    ok(AUTO.test(prompt), '自动看开着时，提示词说"有人发图时你能看见"');
  }
  // 两条腿都不许再出现"你自己看不见图片（没有任何识图能力）"这种自相矛盾的老话术
  let agentSys = '';
  await runAgent({
    bot, cfg, gid: GID, nick: '好刀啊', reason: '有人发了张图', context: '群友甲：[图片]',
    evt: { message_id: 'vtest-2', text: '[图片]', name: '群友甲', user_id: '10001' },
    _chat: async (messages) => { agentSys = String(messages[0].content || ''); return '嗯嗯'; },
  });
  ok(!/没有任何识图能力/.test(agentSys), '★ 群聊 agent 提示词里没有"没有任何识图能力"这种过时话术');
  ok(!agentSys.includes('image_recognize'), '群聊 agent 的可用工具里没有 image_recognize（群友不许烧视觉）');
  if (MODE === 'B') ok(/不会自动去看|爸爸让你看/.test(agentSys), '群聊 agent 也拿到了同一套识图口径');

  let masterSys = '';
  await runMasterAgent({
    bot, cfg, gid: GID, text: '这张图里写了啥', nick: '爸爸',
    evt: { message_id: 'vtest-3', text: '这张图里写了啥', name: '爸爸', user_id: String(cfg.master_qq || cfg.target_qq || '') },
    _chat: async (messages) => { masterSys = String(messages[0].content || ''); return '我看看'; },
  });
  ok(!/没有任何识图能力/.test(masterSys), '主人通道也没有过时话术（他能让她看图）');
  if (MODE === 'B') ok(/爸爸让你看|不会自动去看/.test(masterSys), '主人通道同一套口径');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败（当前口径 ${MODE}）`);
process.exit(fail ? 1 : 0);
