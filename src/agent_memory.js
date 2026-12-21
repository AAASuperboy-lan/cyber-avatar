// 会话内短期记忆（Agent 上下文连贯层）
//
// 解决的问题：agent 每轮都是"从零开始"的一次调用——它不记得上一轮调过什么工具、
// 拿回了什么结果、自己刚在群里说了什么、手上的活干到哪一步了。于是：
//   · 主人说"再撤一条""接着刚才那个查" → 它一脸茫然
//   · 一次多轮工具调用结束后，下一句它就忘了自己查到了什么
//
// 这里维护一份**按群隔离**的短期记忆（只存最多 N 分钟内的东西，天然不会串群、不会久留）：
//   ① 最近 3 次工具调用 + 结果摘要（结果按 200 字摘要存，正文只在给模型时截断展示）
//   ② 剑灵自己最近说过的话（qq_send 发出去的 / 最终回复发出去的）
//   ③ 正在进行的任务（"我上一条说要查的东西"）——由 agent 自己用 remember_task 登记，
//      也可以在调工具时自动从参数里推断出一句任务描述
//   ④ 上一次工具结果摘要（喂给模型时单独提一行）
//
// 存储：data/agent_memory.json（按群号分桶），内存里有缓存，读写都不会抛异常。
//
// 📋 另外：这里还是"记忆"的唯一读取口 —— 三类记忆都从这里读，
//    聊天通道和 agent 通道**调的同一套接口**，绝不会出现两套记忆互相矛盾：
//      ① 短期记忆  data/agent_memory.json（本文件）  —— "我刚刚做了什么"（最近工具调用，分钟~小时级）
//      ② 自身发言  data/persona/self_<群号>.md       —— "我说过什么"（跨天；见 self_memory.js）
//      ③ 任务履历  data/persona/tasks_<群号>.md      —— "我做过什么"（跨天；见 task_log.js）
//    三者在提示词里明确分开成段：【我刚刚调用过的工具…】/【我最近说过的话（本群）】/【我最近做过的事（本群）】。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { logErr } from './utils.js';
import { appendPanelLog } from './panel.js';
import { isHarshTone } from './guard.js';
// 🛡 文风护栏：她写过的长文/范文不当"我说过的话"注入（爸爸 2026-09-26）
import { styleSampleOk } from './style_guard.js';
import {
  recordSelfSay, recentSelfSays as listSelfSays, renderSelfBlock,
  selfMemorySnapshot, clearSelfMemory,
  selfPaths, setSelfPaths, selfFilePath, SELF_LIMITS,
  SELF_BLOCK_HEADER, SELF_BLOCK_NOTE,
} from './self_memory.js';
import {
  recordTask as writeTaskLog, recentTasks as listTasks,
  renderTaskBlock, renderFailureBlock,
  TASK_LIMITS, taskPaths, setTaskPaths, taskFilePath, taskLogSnapshot, dayTaskSummary,
} from './task_log.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 离线自测可以指向临时文件（CYBER_AVATAR_AGENT_MEMORY），免得往主人的真实短期记忆里灌测试内容
const FILE = process.env.CYBER_AVATAR_AGENT_MEMORY || join(ROOT, 'data', 'agent_memory.json');
const MAX_BUCKETS = 40;          // 最多保留多少个群的记忆
const MAX_TOOLS = 12;            // 每群最多存几条工具调用
const MAX_SAYS = 8;              // 每群最多存几句自己说过的话
const TTL_MS = 6 * 60 * 60 * 1000;   // 记忆最长活 6 小时（喂给模型的另有时间窗）

let cache = null;

function load() {
  if (cache) return cache;
  try {
    cache = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {};
  } catch { cache = {}; }
  if (!cache || typeof cache !== 'object') cache = {};
  if (!cache.groups || typeof cache.groups !== 'object') cache.groups = {};
  // 🚫 自我强化回路堵点：历史里已经沉淀下来的"我自己的冲话"在加载时一次性清掉。
  //    否则【我自己最近在群里说过的话】会把它们当成"我平时就是这么说话的"喂回给模型 → 越用越凶。
  for (const b of Object.values(cache.groups)) {
    if (b && Array.isArray(b.says)) b.says = b.says.filter((x) => x && !isHarshTone(x.text));
  }
  return cache;
}

function save() {
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    writeFileSync(FILE, JSON.stringify(cache, null, 2), 'utf8');
  } catch (e) { logErr('短期记忆写入失败: ' + e.message); }
}

function bucket(gid) {
  const db = load();
  const key = String(gid || 'dm');
  if (!db.groups[key]) db.groups[key] = { tools: [], says: [], task: '' };
  const b = db.groups[key];
  if (!Array.isArray(b.tools)) b.tools = [];
  if (!Array.isArray(b.says)) b.says = [];
  return b;
}

/** 顺手清理：太老的记录、超出数量的记录、太多群的记录 */
function prune() {
  const db = load();
  const now = Date.now();
  for (const [key, b] of Object.entries(db.groups)) {
    b.tools = (b.tools || []).filter((x) => x && now - (x.t || 0) < TTL_MS).slice(-MAX_TOOLS);
    b.says = (b.says || []).filter((x) => x && now - (x.t || 0) < TTL_MS).slice(-MAX_SAYS);
    if (b.task && now - (b.taskAt || 0) > TTL_MS) { b.task = ''; b.taskAt = 0; }
    if (!b.tools.length && !b.says.length && !b.task) delete db.groups[key];
  }
  const keys = Object.keys(db.groups);
  if (keys.length > MAX_BUCKETS) {
    keys.sort((a, c) => (lastAt(db.groups[a]) - lastAt(db.groups[c])));
    for (const k of keys.slice(0, keys.length - MAX_BUCKETS)) delete db.groups[k];
  }
}
function lastAt(b) {
  const t1 = b.tools?.at(-1)?.t || 0;
  const t2 = b.says?.at(-1)?.t || 0;
  return Math.max(t1, t2, b.taskAt || 0);
}

/** 结果摘要：只留开头一段，别把 3000 字的工具输出塞进记忆 */
function digest(s, n = 220) {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (!t) return '（无输出）';
  return t.length > n ? `${t.slice(0, n)}…（共 ${t.length} 字）` : t;
}

const clipArg = (s, n = 60) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** 谁在记：master=主人指令通道，group=群里普通回复通道 */
export function recordToolCall(gid, { name, args, result, ok = true, who = 'agent' } = {}) {
  try {
    const b = bucket(gid);
    b.tools.push({
      t: Date.now(), name: String(name || ''), who,
      args: clipArg(JSON.stringify(args || {}), 160),
      result: digest(result), ok: !!ok,
    });
    b.tools = b.tools.slice(-MAX_TOOLS);
    prune(); save();
  } catch (e) { logErr('记工具调用失败: ' + e.message); }
}

/** 记一句"我自己说过的话"（群里发出去的、或最终回复） */
export function recordAgentSay(gid, text, { via = 'reply' } = {}) {
  try {
    const t = String(text || '').trim();
    if (!t) return;
    // 🗣 ① 跨天长期记忆（data/persona/self_<群号>.md）：**照实存**，连带刺的都存（爸爸要看全量）。
    //    过滤发生在"注入"那一步（self_memory.renderSelfBlock 里用 isHarshTone 再筛一遍），
    //    所以这里**不 return**：存归存、喂归喂，是两件事（取舍详见 self_memory.js 顶部的"重要取舍"）。
    const long = recordSelfSay(gid, t, { via });
    if (long.recorded && long.harsh) {
      appendPanelLog(`🗣 把自己一句带刺的话留档（存进 self_ 文件、但绝不注入提示词）：${t.slice(0, 40)}`);
    }
    // 🚫 ② 短期记忆（data/agent_memory.json 的 says）：带攻击性的话**绝不入档**。
    //    这段记忆会以【我自己最近在群里说过的话】进系统提示词，一旦把她的冲话记进去，
    //    下一轮模型就当成"我平时就是这么说话的"接着学 → 攻击力随轮次递增。
    if (isHarshTone(t)) {
      appendPanelLog(`🧽 不把带攻击性的自述入短期记忆（${via}）：${t.slice(0, 40)}`);
      return;
    }
    const b = bucket(gid);
    b.says.push({ t: Date.now(), text: t.slice(0, 200), via });
    b.says = b.says.slice(-MAX_SAYS);
    // 说过"我去查/我去看/等下告诉你"这类话 → 自动登记成进行中的任务
    if (/我先?去(查|看|找|问)|等我(查|看)|等一下|稍等|我看看|我去瞅瞅|马上去/.test(t)) {
      b.task = t.slice(0, 120);
      b.taskAt = Date.now();
    }
    prune(); save();
  } catch (e) { logErr('记自己发言失败: ' + e.message); }
}

/** 登记/更新"正在进行的任务"（agent 也可以显式用 remember_task 工具登记） */
export function setTask(gid, text, { done = false } = {}) {
  try {
    const b = bucket(gid);
    if (done) { b.task = ''; b.taskAt = 0; }
    else { b.task = String(text || '').slice(0, 200); b.taskAt = Date.now(); }
    save();
    return b.task;
  } catch (e) { logErr('记任务失败: ' + e.message); return ''; }
}

/** 没登记任务时，从工具名推一句人话（"我上一条说要查的东西"） */
const TOOL_TASK_HINT = {
  web_search: '上网查一件事', web_open: '读一个网页', qq_history_search: '翻群聊记录找关键词',
  qq_recent: '看群里的最近消息', pc_shell: '在电脑上跑命令', pc_sysinfo: '看电脑状态',
  read_docx: '读一份文档', write_docx: '写一份 Word 文档', write_xlsx: '写一份表格',
  make_pdf: '做一份 PDF', study_helper: '整理学习资料', todo: '记/查待办',
  code_agent: '让编程助手干活', self_config: '调我自己的参数', self_upgrade: '给我自己升级',
};

/** 给模型看的短期记忆文本（时间窗内的部分） */
export function renderAgentMemory(gid, { minutes = 60, toolLimit = 3, sayLimit = 4 } = {}) {
  const db = load();
  const b = db.groups?.[String(gid || 'dm')];
  if (!b) return '';
  const cut = Date.now() - minutes * 60000;
  const hhmm = (t) => new Date(t).toLocaleTimeString('zh-CN', { hour12: false });
  const tools = (b.tools || []).filter((x) => x.t >= cut).slice(-toolLimit);
  // 🚫 再挡一道：即便历史数据里混进了冲话，也绝不把它们当成"我的风格"喂给模型
  // 🛡 长文/范文（她写过的演讲稿之类）也不当"我说过的话"——那是书面作业，不是她的说话口气
  const says = (b.says || []).filter((x) => x.t >= cut && !isHarshTone(x.text) && styleSampleOk(x.text)).slice(-sayLimit);
  const lines = [];

  if (b.task && (b.taskAt || 0) >= cut) {
    lines.push(`【我正在做的任务】${b.task}（${hhmm(b.taskAt)} 起）——这是我自己刚才说要做/正在做的事，爸爸追问"上一条那个""查得怎样了"多半指它；做完了记得用 remember_task 标 done。`);
  }
  if (tools.length) {
    lines.push('【我刚刚调用过的工具（我自己的操作记录，不是群友说的；只是"刚做的"，不等于我以前做过的事）】');
    for (const x of tools) {
      lines.push(`· ${hhmm(x.t)} ${x.name}(${x.args}) → ${x.ok ? '' : '失败：'}${x.result}`);
    }
    const last = tools[tools.length - 1];
    lines.push(`【上一次工具结果摘要】${last.name} 在 ${hhmm(last.t)} 返回：${last.result}`);
  }
  if (says.length) {
    lines.push('【我自己最近在群里说过的话（别重复自己，也别否认说过）】');
    for (const x of says) lines.push(`· ${hhmm(x.t)} 我：${x.text}`);
  }
  if (!lines.length) {
    // 时间窗内没有工具记录，但如果记忆里有任务提示，也给一句
    const hint = (b.tools || []).at(-1);
    if (hint && TOOL_TASK_HINT[hint.name]) {
      lines.push(`【上一次工具结果摘要】${hhmm(hint.t)} ${hint.name} → ${hint.result}`);
    }
  }
  return lines.join('\n');
}

/** 调试/测试用：原始快照 */
export function memorySnapshot(gid) {
  const db = load();
  const b = db.groups?.[String(gid || 'dm')] || { tools: [], says: [], task: '' };
  return { task: b.task || '', tools: [...(b.tools || [])], says: [...(b.says || [])] };
}

/** 清掉某个群的短期记忆 */
export function clearMemory(gid) {
  const db = load();
  delete db.groups[String(gid || 'dm')];
  save();
  appendPanelLog(`🧹 已清空 ${gid} 的 agent 短期记忆`);
}

/** 测试用：重置内存缓存（下一次从磁盘读） */
export function resetMemoryCache() { cache = null; }

// ============================================================================
// 🗣 我自己的发言（长期："我说过什么"，跨天）
// ----------------------------------------------------------------------------
// 短期记忆回答"我刚做了什么/刚说了什么"（分钟级，存在内存桶里）；
// 自身发言长期记忆回答"我以前在群里说过什么"（跨天，存 data/persona/self_<群号>.md，见 self_memory.js）；
// 任务履历回答"我以前做过什么、成没成"（跨天，存 data/persona/tasks_<群号>.md，见 task_log.js）。
// 三者**共用下面这一套读取接口**，聊天通道与 agent 通道都调它，绝不各读一套、绝不互相矛盾。
// ============================================================================

// 离线自测可以注入一个假的读取实现（用来断言"两条通道都真的调了 recentSelfSays"）
let selfReadHook = null;
export function setSelfReadHook(fn) { selfReadHook = typeof fn === 'function' ? fn : null; }
function readSelfList(gid, n) {
  return (selfReadHook || listSelfSays)(gid, n);
}

/**
 * 最近 n 条"我自己说过的话"（**新的在前**；含带刺的原始记录，注入时由 renderSelfBlock 过滤掉）。
 * 聊天通道（buildSystemPrompt）与 agent 通道（runAgent / runMasterAgent）都调这一个。
 */
export function recentSelfSays(gid, n = SELF_LIMITS.prompt_rows) {
  try { return readSelfList(String(gid || 'dm'), Math.max(1, Number(n) || SELF_LIMITS.prompt_rows)) || []; }
  catch (e) { logErr('读自己的发言记忆失败: ' + e.message); return []; }
}

/**
 * 短期记忆那一块**当前会展示**的话。
 * 用途：agent 通道里同一份提示词既有【我自己的工作记忆】（短期 says）又要加【我最近说过的话（本群）】，
 * 用它把"刚说过、已经给过一遍"的那几句从长期块里排掉 —— 同一句话不给模型两遍（不是两套记忆，是同一份数据的两个视角）。
 */
export function recentShortSayTexts(gid, { minutes = 60, limit = 4, now = Date.now() } = {}) {
  try {
    const b = load().groups?.[String(gid || 'dm')];
    if (!b) return [];
    const cut = Number(now) - Number(minutes) * 60000;
    const k = Math.max(1, Number(limit) || 4);
    return (b.says || [])
      .filter((x) => x && x.t >= cut && !isHarshTone(x.text) && styleSampleOk(x.text))
      .slice(-k)
      .map((x) => x.text);
  } catch { return []; }
}

/**
 * 聊天 / agent 两条通道共用的"我说过的话（本群）"注入文本（整段含表头与说明 ≤ maxChars 字）。
 * @param {{n?:number, maxChars?:number, scan?:number, exclude?:string[]}} opts
 *        exclude：同一份提示词里已经在【我自己的工作记忆】出现过的话（agent 通道传 recentShortSayTexts 的结果）
 */
export function recentSelfDigest(gid, opts = {}) {
  const n = Math.max(0, Math.round(Number(opts.n ?? SELF_LIMITS.prompt_rows)));
  if (n <= 0) return '';
  // 多取几条再截断：带刺的 / 已经给过一遍的会在 renderSelfBlock 里先被筛掉，所以**先筛后截**，
  // 不然"带刺的占掉了名额"会让干净的那几句凑不够 n 条。
  const scan = Math.max(n, Math.round(Number(opts.scan) || n + 6));
  const list = recentSelfSays(gid, scan);
  return renderSelfBlock(list, {
    maxChars: Number(opts.maxChars) || SELF_LIMITS.prompt_max_chars,
    maxEntries: n,
    exclude: opts.exclude || [],
  });
}

/** 调试/测试用：原始快照（"我说过的话"长期文件） */
export function selfSnapshot(gid) {
  return selfMemorySnapshot(String(gid || 'dm'));
}

export { selfPaths, setSelfPaths, selfFilePath, selfMemorySnapshot, clearSelfMemory, SELF_LIMITS, SELF_BLOCK_HEADER, SELF_BLOCK_NOTE };

// ============================================================================
// 📋 任务履历（长期："我以前真正做过什么、在哪儿栽过"）
// ----------------------------------------------------------------------------
// 短期记忆回答"我刚做了什么"（分钟/小时级，存在内存桶里）；
// 任务履历回答"我以前给谁做过什么、成没成"（跨天，存在 data/persona/tasks_<群号>.md）。
// 两者**共用下面这一套读取接口**，聊天通道和 agent 通道都调它，绝不各读一套。
// ============================================================================

// 离线自测可以注入一个假的读取实现（用来断言"两条通道都真的调了 recentTasks"）
let taskReadHook = null;
export function setTaskReadHook(fn) { taskReadHook = typeof fn === 'function' ? fn : null; }
function readTaskList(gid, n) {
  return (taskReadHook || listTasks)(gid, n);
}

/**
 * 最近 n 条任务履历（**新的在前**）。
 * 聊天通道（buildSystemPrompt）与 agent 通道（runAgent / runMasterAgent）都调这一个。
 */
export function recentTasks(gid, n = TASK_LIMITS.prompt_tasks) {
  try { return readTaskList(String(gid || 'dm'), Math.max(1, Number(n) || TASK_LIMITS.prompt_tasks)) || []; }
  catch (e) { logErr('读任务履历失败: ' + e.message); return []; }
}

/** 最近 n 条"失败 / 部分完成"的任务（新的在前）——从同一份履历里筛，不会两套记忆打架 */
export function recentTaskFailures(gid, n = TASK_LIMITS.prompt_failures) {
  try {
    const k = Math.max(1, Number(n) || TASK_LIMITS.prompt_failures);
    const all = readTaskList(String(gid || 'dm'), Math.max(k * 4, 12)) || [];
    return all.filter((e) => e && e.status !== 'ok').slice(0, k);
  } catch (e) { logErr('读失败履历失败: ' + e.message); return []; }
}

/** 记一条任务履历（agent 一轮结束时调用；去重规则见 task_log.js） */
export function recordTask(gid, entry = {}, opts = {}) {
  try { return writeTaskLog(String(gid || 'dm'), entry, opts); }
  catch (e) { logErr('记任务履历失败: ' + e.message); return { recorded: false, reason: e.message, entry: null, total: 0 }; }
}

/**
 * 聊天 / agent 两条通道共用的"任务履历注入文本"。
 * @param {{n?:number, maxChars?:number, failures?:number, failureMaxChars?:number}} opts
 *        failures>0 时（agent 通道）额外附带【我失败过的事】。
 */
export function recentTaskDigest(gid, opts = {}) {
  const n = Math.max(0, Number(opts.n ?? TASK_LIMITS.prompt_tasks));
  const maxChars = Number(opts.maxChars) || TASK_LIMITS.prompt_max_chars;
  const blocks = [];
  if (n > 0) {
    const tasks = recentTasks(gid, n);
    const block = renderTaskBlock(tasks, { maxChars });
    if (block) blocks.push(block);
  }
  const fn = Math.max(0, Number(opts.failures || 0));
  if (fn > 0) {
    const fails = recentTaskFailures(gid, fn);
    const block = renderFailureBlock(fails, { maxChars: Number(opts.failureMaxChars) || TASK_LIMITS.failure_max_chars });
    if (block) blocks.push(block);
  }
  return blocks.join('\n');
}

export { taskPaths, setTaskPaths, taskFilePath, taskLogSnapshot, dayTaskSummary, TASK_LIMITS };
