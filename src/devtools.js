// 🔧 开发者模式（2026-10-01 爸爸要的）
//
// 爸爸的原话：「新增开发者模式，在对话中输入"开发者模式"后打开隐藏签页，显示完整提示词和 agent 调用工具记录。」
//
// 这里管**数据那一半**（谁都能读，控制台直接读文件；她负责写）：
//   data\dev\state.json        开关（控制台在对话里输入「开发者模式」→ 打开；「关闭开发者模式」→ 关）
//   data\dev\prompts.jsonl     她**真的**发给模型的东西（每次调用一条：label / model / system / user / 工具清单）
//                              —— 比"照着代码猜"靠谱：这是真·完整提示词
//   data\dev\toolcalls.jsonl   她**真的**调过的工具（时间 / 通道 / 谁让调的 / 工具 / 参数 / 返回 / 耗时 / 成败）
//   data\dev\request.json      控制台按需抓取（{"want":"prompt","gid":"…","at":…}）→ 她 2 秒内把
//                              「群聊提示词 + agent 人设 + 工具清单」dump 进 prompts.jsonl
//
// ⚠ 隐私：这些文件里有**爸爸的 QQ 号、群里的原话**，只在**本机**留一份，控制台自己读；
//   默认是关的（state.enabled=false），关着的时候一条都不记。
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, groupNickname, spiritName, masterQQ } from './config.js';
import { log, logErr, clipText } from './utils.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const DEV_LIMITS = {
  prompts: 60,          // 最多留 60 次调用记录
  toolcalls: 1000,      // 最多留 1000 条工具调用
  field_max: 400,       // 工具参数/返回的截断长度
  prompt_max: 60000,    // 单条提示词最多存这么多字（防爆）
  // 🩸 2026-10-16 爸爸："提示词怎么回事，怎么只显示一句" —— 真根因：
  //   **内部小调用**（合规终审那类"只输出 JSON"的判定）也是真模型调用，postChat 一视同仁地
  //   往 prompts.jsonl 记了一条；它 system 提示词只有 20 个字符，而开发者页按时间排序，
  //   最新几条全是它 → 爸爸打开一看"提示词只剩一句"。
  //   → 见下面的 isInternalShortCall()：**没给明确 label 的短调用一律不记**。
  internal_min_system: 200,
};

/** "未标注通道"就是 ai.js 里 callChat 的兜底 label（= 这条调用没给自己的通道起名） */
const DEFAULT_LABEL = '未标注通道';

/**
 * 🔧 **内部判定调用**专用的 label 前缀 —— 带这个的调用**一律不写**进 data\dev\prompts.jsonl。
 * 为什么不用"有名字就记"：那样等于给内部调用留了后门。爸爸要的是"别占本体提示词的位置"，
 * 所以内部调用**明确自己认领这个前缀**，而不是靠"有没有名字"来猜。
 * 目前用它的：src\rules.js 的 aiComplianceCheck（群规合规终审，system 只有 20 字符）。
 */
const INTERNAL_LABEL_RE = /^\s*(内部判定|火力判定)\s*[·:：-]/;

/**
 * 这条算不算"内部小判定调用"（不该占开发者的提示词流水）？
 *
 * 判据（爸爸 2026-10-16 定的，两道保险）：
 *   ① **label 以「内部判定 ·」/「火力判定 ·」开头** → 内部调用 → 不记；
 *   ② **没给明确 label**（还是兜底那句「未标注通道」）+ system 提示词很短（< internal_min_system 字符）
 *      → 一样判为内部小调用 → 不记（防止以后新加的内部调用又漏进这个列表）。
 * 其余（本体提示词 / 按需 dump / 带自己名字的判定…）**照记**，一个字都不会少。
 *
 * 想临时把这些内部调用也 dump 出来排查：设 `CYBER_AVATAR_DEV_DUMP_INTERNAL=1`。
 */
export function isInternalShortCall(rec = {}) {
  try {
    if (process.env.CYBER_AVATAR_DEV_DUMP_INTERNAL === '1') return false;   // 排查用出口
    const label = String(rec.label || DEFAULT_LABEL);
    if (INTERNAL_LABEL_RE.test(label)) return true;                         // ① 自己认领了"内部判定"
    if (label !== DEFAULT_LABEL) return false;                              // 有别的名字 → 让人看见
    const msgs = Array.isArray(rec.messages) ? rec.messages : [];
    const sys = msgs.filter((m) => m && m.role === 'system').map((m) => String(m.content || '')).join('\n\n');
    // ② 没名字 + 短（完全没有 system 的短记录也算）：内部调用
    return sys.length < Number(DEV_LIMITS.internal_min_system);
  } catch { return false; }
}

let devPathsOverride = null;
/** 路径（自测可以把整棵树指到 data/tmp 下） */
export function devPaths() {
  if (devPathsOverride) return devPathsOverride;
  // ⚠ 2026-10-11：开发者模式的日志目录也支持环境变量覆盖。
  //   为什么：自测/诊断脚本（tools\test_agent、selftest_vision、diag_broadcast_dbg…）会真的调工具，
  //   一旦开发者模式开着，这些调用就写进**她真实的** data/dev/toolcalls.jsonl ——
  //   实测她那本"工具调用账"里混进了 20 条「不存在的工具」（test_agent 的固定假工具名），
  //   害我统计"她用过哪些工具"时数出脏数据。
  const dir = process.env.CYBER_AVATAR_DEV_DIR || join(ROOT, 'data', 'dev');
  return { dir, state: join(dir, 'state.json'), prompts: join(dir, 'prompts.jsonl'), tools: join(dir, 'toolcalls.jsonl'), request: join(dir, 'request.json') };
}
export function setDevPaths(p = null) {
  if (!p) { devPathsOverride = null; return; }
  // 只给了 dir 的话，四个文件都跟着这个 dir 重算（自测最常见：把整棵树指到 data/tmp 下）
  const base = p.dir || devPaths().dir;
  devPathsOverride = {
    dir: base,
    state: p.state || join(base, 'state.json'),
    prompts: p.prompts || join(base, 'prompts.jsonl'),
    tools: p.tools || join(base, 'toolcalls.jsonl'),
    request: p.request || join(base, 'request.json'),
  };
}

function ensureDir() {
  try { mkdirSync(devPaths().dir, { recursive: true }); } catch { /* ignore */ }
}

/** 开关状态（读不到就当关着：默认不记任何东西） */
export function readDevState() {
  try {
    const o = JSON.parse(readFileSync(devPaths().state, 'utf8').replace(/^\uFEFF/, ''));
    return { enabled: !!o.enabled, at: Number(o.at) || 0, by: String(o.by || '') };
  } catch { return { enabled: false, at: 0, by: '' }; }
}

export function writeDevState(enabled, by = 'console', now = Date.now()) {
  ensureDir();
  const st = { enabled: !!enabled, at: Number(now) || Date.now(), by: String(by || '') };
  try { writeFileSync(devPaths().state, JSON.stringify(st, null, 1), 'utf8'); } catch (e) { logErr('写开发者模式开关失败: ' + e.message); }
  return st;
}

export function devEnabled() { return readDevState().enabled; }

/** 行数超了就把老的一半截掉（.1 备份留一份，别把正在看的人的文件写坏） */
function rotateIfNeeded(file, keep) {
  try {
    if (!existsSync(file)) return;
    const lines = readFileSync(file, 'utf8').split('\n').filter((l) => l.trim());
    if (lines.length <= keep * 2) return;
    const kept = lines.slice(-keep);
    try { renameSync(file, file + '.1'); } catch { /* ignore */ }
    writeFileSync(file, kept.join('\n') + '\n', 'utf8');
  } catch { /* ignore */ }
}

/**
 * 记一次"真的发给模型的东西"。由 ai.js 的 postChat 在**开发者模式开着**时调用。
 * @param {{label?:string, model?:string, messages?:Array, tools?:Array, kind?:string, t?:number}} rec
 */
export function recordPrompt(rec = {}) {
  try {
    if (!devEnabled()) return null;
    // 🩸 2026-10-16：内部小判定调用（合规终审那种 system 只有一句"只输出 JSON"的、又没给自己
    //   起 label 的）**一律不记** —— 它们跟"看本体提示词"这件事无关，记进来只会把爸爸看的
    //   那个列表刷成"提示词只剩一句"。判据见 isInternalShortCall()。
    if (isInternalShortCall(rec)) return null;
    ensureDir();
    const msgs = Array.isArray(rec.messages) ? rec.messages : [];
    const sys = msgs.filter((m) => m && m.role === 'system').map((m) => String(m.content || '')).join('\n\n');
    const rest = msgs.filter((m) => m && m.role !== 'system')
      .map((m) => `[${m.role}] ${String(m.content || '')}`).join('\n\n');
    const entry = {
      t: Number(rec.t) || Date.now(),
      label: String(rec.label || DEFAULT_LABEL),
      kind: String(rec.kind || 'chat'),
      model: String(rec.model || ''),
      chars: { system: sys.length, rest: rest.length, msgs: msgs.length },
      tools: Array.isArray(rec.tools) ? rec.tools.map((x) => String((x && x.function && x.function.name) || x)) : [],
      system: clipText(sys, DEV_LIMITS.prompt_max),
      user: clipText(rest, DEV_LIMITS.prompt_max),
    };
    appendFileSync(devPaths().prompts, JSON.stringify(entry) + '\n', 'utf8');
    rotateIfNeeded(devPaths().prompts, DEV_LIMITS.prompts);
    return entry;
  } catch (e) { logErr('记提示词失败: ' + e.message); return null; }
}

/** 记一次工具调用（开发者模式开着才记） */
export function recordToolCall(rec = {}) {
  try {
    if (!devEnabled()) return null;
    ensureDir();
    const entry = {
      t: Number(rec.t) || Date.now(),
      gid: String(rec.gid || ''),
      where: String(rec.where || ''),          // 群聊 / 私聊 / 控制台 / 主人指令
      who: String(rec.who || ''),              // master / group / console
      tool: String(rec.tool || ''),
      args: clipText(typeof rec.args === 'string' ? rec.args : JSON.stringify(rec.args ?? {}), DEV_LIMITS.field_max),
      result: clipText(String(rec.result ?? ''), DEV_LIMITS.field_max),
      ms: Number(rec.ms) || 0,
      ok: rec.ok !== false,
    };
    appendFileSync(devPaths().tools, JSON.stringify(entry) + '\n', 'utf8');
    rotateIfNeeded(devPaths().tools, DEV_LIMITS.toolcalls);
    return entry;
  } catch (e) { logErr('记工具调用失败: ' + e.message); return null; }
}

/** 读最近的提示词记录（新的在前；控制台其实自己读文件，这里给自测/别的工具用） */
export function readPrompts(limit = 20) {
  try {
    const lines = readFileSync(devPaths().prompts, 'utf8').split('\n').filter((l) => l.trim());
    const out = [];
    for (const l of lines.slice(-Math.max(1, limit))) { try { out.push(JSON.parse(l)); } catch { /* skip */ } }
    return out.reverse();
  } catch { return []; }
}

/** 读最近的工具调用（新的在前） */
export function readToolCalls(limit = 100, opts = {}) {
  try {
    const lines = readFileSync(devPaths().tools, 'utf8').split('\n').filter((l) => l.trim());
    let arr = [];
    for (const l of lines) { try { arr.push(JSON.parse(l)); } catch { /* skip */ } }
    if (opts.gid) arr = arr.filter((x) => String(x.gid) === String(opts.gid));
    return arr.slice(-Math.max(1, limit)).reverse();
  } catch { return []; }
}

/** 清空记录（控制台的「清空」按钮用） */
export function clearDevLogs() {
  try {
    const p = devPaths();
    for (const f of [p.prompts, p.tools]) { try { rmSync(f, { force: true }); } catch { /* ignore */ } }
    return true;
  } catch { return false; }
}

/**
 * 按需抓取（控制台点「抓一次」）：把**群聊通道**和**agent 通道**的完整提示词算出来，
 * 当成一条记录写进 prompts.jsonl（label 里标「按需 dump」）。
 * 为什么要有它：她没在说话的时候，prompts.jsonl 里可能是空的，爸爸点开看不见东西。
 */
export async function dumpPromptNow(gid, { cfg = null, now = Date.now() } = {}) {
  const c = cfg || loadConfig();
  const g = String(gid || 'console');
  try {
    const { buildSystemPrompt } = await import('./prompt.js');
    const { buildAgentPersona, toolSchemas } = await import('./agent.js');
    const nick = g === 'console' ? (spiritName(c) || '女儿') : (groupNickname(c, g) || spiritName(c) || '女儿');
    const chatPrompt = (() => { try { return buildSystemPrompt(g); } catch (e) { return `（群聊提示词拼不出来：${e.message}）`; } })();
    const agentPersona = (() => { try { return buildAgentPersona(g, c, nick); } catch (e) { return `（agent 人设拼不出来：${e.message}）`; } })();
    let tools = [];
    try { tools = toolSchemas(c).map((t) => t.function.name); } catch { /* ignore */ }
    const entry = {
      t: now, label: `按需 dump · ${g === 'console' ? '控制台对话' : '群 ' + g}`, kind: 'dump',
      model: String((c.deepseek || {}).model || 'deepseek-chat'),
      chars: { system: chatPrompt.length + agentPersona.length, rest: 0, msgs: 2 },
      tools,
      system: `【① 群聊通道的完整系统提示词（她平时在群里说话时看到的就是这一整套）】\n${chatPrompt}\n\n`
        + `【② agent 通道（派活/干活）的完整人设】\n${agentPersona}`,
      user: `（这一条是按需 dump：${new Date(now).toLocaleString('zh-CN')} 由控制台请求生成；`
        + `真正的调用记录会在她说话/干活时自动出现在前面。）`,
    };
    ensureDir();
    appendFileSync(devPaths().prompts, JSON.stringify(entry) + '\n', 'utf8');
    rotateIfNeeded(devPaths().prompts, DEV_LIMITS.prompts);
    return entry;
  } catch (e) {
    logErr('按需 dump 提示词失败: ' + e.message);
    return null;
  }
}

/** 控制台的按需请求：{want:'prompt', gid, at, nonce} —— 每个 tick 看一眼，抓到就删掉 */
export async function handleDevRequest(cfg = null, { now = Date.now() } = {}) {
  const p = devPaths();
  let req = null;
  try {
    if (!existsSync(p.request)) return null;
    req = JSON.parse(readFileSync(p.request, 'utf8').replace(/^\uFEFF/, ''));
  } catch { req = null; }
  if (!req || !req.want) { try { rmSync(p.request, { force: true }); } catch { /* ignore */ } return null; }
  try { rmSync(p.request, { force: true }); } catch { /* ignore */ }
  // 超过 2 分钟的旧请求不处理（免得重启后突然抓一堆）
  if (Number(req.at) && now - Number(req.at) > 120000) return null;
  if (String(req.want) === 'prompt') {
    const e = await dumpPromptNow(req.gid, { cfg, now });
    log(`🔧 开发者模式：按需 dump 了 ${req.gid === 'console' ? '控制台对话' : '群 ' + req.gid} 的完整提示词（${e ? e.chars.system : 0} 字）`);
    return e;
  }
  return null;
}

/** 状态行（面板日志/自测用） */
export function describeDev() {
  const st = readDevState();
  const p = devPaths();
  const size = (f) => { try { return statSync(f).size; } catch { return 0; } };
  return `开发者模式=${st.enabled ? '开' : '关'}（${st.by || '—'}）｜提示词记录 ${size(p.prompts)} 字节 / 工具调用 ${size(p.tools)} 字节`;
}

/** 清掉 QQ 号等敏感数字？—— 不：这是**本机**给爸爸自己看的，原样最有用 */
export const DEV_NOTES = { masterQQVisible: true, masterQQ: (cfg) => String(masterQQ(cfg || loadConfig()) || '') };
