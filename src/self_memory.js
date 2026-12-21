// 🗣 她自己的发言长期记忆（跨天："我说过什么"）
// ─────────────────────────────────────────────────────────────
// 要解决的问题：聊天上下文只有 10 分钟，短期记忆（data/agent_memory.json）里的 says 最多活 6 小时，
// 日志夜里又被搬进 logs_archive/ —— 于是"昨天我在群里说过什么"她完全想不起来，
// 会重复自己、甚至会否认自己说过的话。
//
// 这个模块专门存"我自己的发言"，**跨天、按群隔离、人能直接打开看**：
//   · 一个群一个文件：data/persona/self_<群号>.md（Markdown 表格，时间 + 内容）
//   · **严格按群隔离**：文件名带群号，A 群说过的话永远不会进 B 群的提示词
//   · 持续积累（不是只在内存里）：每说一句就 append 进文件，最多留 max_rows 条（按时间淘汰最旧的）
//   · 夜间整理（sleep.js 的 consolidateDailyMemory）**不会删它**：归档只搬 data/logs/*.jsonl，
//     清理只动 diary_*.md，这里在 data/persona 下且文件名是 self_*.md（详见 sleep.js 的注释）
//
// ⚖️ 【重要取舍｜爸爸 2026-09-26 专门交代】
//   为了防止"越用越凶"的自我强化：她**带攻击性的历史发言**原本是一律排除在"风格学习/上下文"之外的
//   （见 guard.js 的 isHarshTone / isAggressive、agent_memory.js 的 says、prompt.js 的 buildRecentContext）。
//   这次新增的"自己的发言记忆"的处理是**存、但不喂**：
//     ① **照实存**——带刺/攻击性的话也写进 self_<群号>.md（爸爸要看她到底说过什么，不能只留好听的）；
//     ② **注入时过滤**——renderSelfBlock() 里用 isHarshTone() 再筛一遍，那些话**绝不进提示词**，
//        模型永远看不到自己的冲话，也就不会把它当成"我平时就这么说话"接着学（不会越用越凶）。
//   文件里那几行会标上「⚠带刺（只存档，不注入）」；注入侧另有断言（tools/test_self_memory.mjs）。
//
// 📋 三份记忆的分工（都从 agent_memory.js 的统一读取口给聊天/agent 两条通道，绝不互相矛盾）：
//   · 短期记忆  data/agent_memory.json（agent_memory.js）—— "我刚刚做了什么"（最近工具调用 / 分钟~小时级）
//   · 自身发言  data/persona/self_<群号>.md（本文件）    —— "我说过什么"（跨天，最近 10 条进提示词）
//   · 任务履历  data/persona/tasks_<群号>.md（task_log.js）—— "我做过什么"（跨天，有证据的完成/失败）
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { logErr, writeFileRetry } from './utils.js';
import { isHarshTone } from './guard.js';
// 🛡 文风护栏：她写过的长文（演讲稿之类）不进"我说过的话"注入
import { styleSampleOk } from './style_guard.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// 路径集中放这里：离线自测可以整体改到 data/tmp 下（别污染她真实的"我说过的话"）
// 🛡 自测保护：所有离线自测都会把"短期记忆 / 任务履历 / 面板日志"改到临时目录，
//    这里跟着一起走 —— 否则那些自测跑一遍就会在她真实的 data/persona 里留下一堆
//    self_991000001.md 之类的测试垃圾（真实写入路径只有最后那一个 return）。
function defaultSelfDir() {
  if (process.env.CYBER_AVATAR_SELF_DIR) return process.env.CYBER_AVATAR_SELF_DIR;
  if (process.env.CYBER_AVATAR_TASKS_DIR) return process.env.CYBER_AVATAR_TASKS_DIR;   // 履历也在 persona 下，跟着它走
  const am = process.env.CYBER_AVATAR_AGENT_MEMORY;
  if (am) return join(dirname(am), 'persona');                                        // 自测的短期记忆旁边
  // 离线自测只要改了 config / 面板日志路径（tools/test_*.mjs 全都这么干）→ 一律落到 data/tmp 下。
  // 线上运行时这两个变量都不存在 → 走最后那行真实目录（她真正"我说过的话"就在 data/persona）。
  if (process.env.CYBER_AVATAR_CONFIG || process.env.CYBER_AVATAR_PANEL_LOG) {
    return join(ROOT, 'data', 'tmp', 'self_memory_offline');
  }
  return join(ROOT, 'data', 'persona');
}

export const selfPaths = {
  dir: defaultSelfDir(),
};
export function setSelfPaths(p = {}) {
  Object.assign(selfPaths, p);
  return { ...selfPaths };
}

export const SELF_LIMITS = {
  max_rows: 200,            // 每个群最多留 200 条自己说过的话（按时间淘汰最旧的）
  prompt_rows: 10,          // 提示词里"我最近说过的话（本群）"条数
  prompt_max_chars: 400,    // 整段（含表头 + 说明）不超过 400 字
  text_max: 200,            // 单条落盘最大长度
  dedupe_ms: 60 * 1000,     // 同一条话 60 秒内只记一次（重试/重复发送不刷屏）
};

export const SELF_BLOCK_HEADER = '【我最近说过的话（本群）】';
// ⚠ 这段说明是爸爸点名要写进提示词的口径：认账、别重复、但**不许当成旧话题接着说**。
export const SELF_BLOCK_NOTE = '（这些是**你自己说过的话**：别重复自己、也别否认说过；但**不许拿它当旧话题接着说**——当前话题只看最近 10 分钟。本群里刚说过的在【我自己的工作记忆】里，这一段主要是跨天的那几句。）';

const pad2 = (n) => String(n).padStart(2, '0');
const clip = (s, n) => {
  const t = String(s ?? '').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** 文件里的一格：不许有换行和竖线（会把表格撑坏） */
function cell(s) {
  return String(s ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '丨').replace(/\s+/g, ' ').trim();
}

export function fmtSelfTime(ms) {
  const d = new Date(Number(ms) || Date.now());
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 给提示词看的短时间（月-日 时:分） */
export function shortSelfTime(ms) {
  const d = new Date(Number(ms) || Date.now());
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function parseSelfTime(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(s || '').trim());
  if (!m) return 0;
  const t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0).getTime();
  return Number.isFinite(t) ? t : 0;
}

// ---------------- 文件路径 ----------------
export function selfFilePath(groupId, opts = {}) {
  const dir = opts.dir || selfPaths.dir;
  const gid = String(groupId ?? '').replace(/[^\w.-]/g, '') || 'dm';
  return join(dir, `self_${gid}.md`);
}

const VIA_LABEL = {
  reply: '群里回复', group: '群里回复', fallback: '群里回复', chat: '群里回复',
  qq_send: '我主动发的', master: '回爸爸', sleep: '作息播报',
};
const viaLabel = (v) => VIA_LABEL[String(v || '')] || cell(v) || '群里回复';

const ROW_RE = /^\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*$/;

/**
 * 读某个群"我说过的话"（按时间**正序**返回，最新在最后）。
 * 文件不存在 / 坏行 → 一律安静跳过，记忆坏了绝不影响聊天。
 */
export function readSelfSays(groupId, opts = {}) {
  const file = selfFilePath(groupId, opts);
  if (!existsSync(file)) return [];
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of String(text).split('\n')) {
    if (!line.startsWith('|')) continue;
    const m = line.match(ROW_RE);
    if (!m) continue;
    const ts = parseSelfTime(m[1]);
    if (!ts) continue;                                  // 表头 / 分隔行
    const body = cell(m[3]);
    const harshMark = /⚠/.test(m[4]);
    out.push({
      ts,
      at: cell(m[1]),
      via: cell(m[2]),
      text: body,
      // ⚠ 标注过"带刺"的、或者按当前规则判定带刺的 → 都算（注入时一律过滤）
      harsh: harshMark || isHarshTone(body),
    });
  }
  out.sort((a, b) => (a.ts - b.ts));
  return out;
}

/** 整文件重写（条目已经排好序、条数已截断） */
function writeSelfFile(groupId, entries, opts = {}) {
  const dir = opts.dir || selfPaths.dir;
  const file = selfFilePath(groupId, opts);
  const gid = String(groupId ?? '').replace(/[^\w.-]/g, '') || 'dm';
  try { mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
  const harshCount = entries.filter((e) => e.harsh).length;
  const head = [
    `# 我说过的话 · 群 ${gid}`,
    '',
    `> 她自己发出去的每一句（共 ${entries.length} 条，其中带刺 ${harshCount} 条）｜**只属于本群，绝不串群**`,
    `> 更新于 ${fmtSelfTime(Date.now())}｜这个文件跨天保留，**不会被夜间归档删掉**`,
    '> ⚠ 这里**照实存**（带刺的话也留档给爸爸看），但注入提示词时会**自动过滤掉带刺/攻击性的**：',
    '>    见 src/self_memory.js 顶部的"重要取舍"注释 —— 存是给爸爸看，不喂是不让她学自己越用越凶。',
    '',
    '| 时间 | 渠道 | 我说的话 | 语气 |',
    '| --- | --- | --- | --- |',
  ];
  const rows = entries.map((e) => `| ${cell(e.at || fmtSelfTime(e.ts))} | ${viaLabel(e.via)} | ${cell(e.text)} | ${e.harsh ? '⚠带刺（只存档，不注入）' : '正常'} |`);
  try {
    writeFileRetry(file, `${[...head, ...rows, ''].join('\n')}`);   // 🩸 2026-10-17：撞锁自动重试
  } catch (e) { logErr('自己的发言记忆写入失败: ' + e.message); }
  return file;
}

/**
 * 记一句"我自己说过的话"（跨天长期）。
 * ⚖️ 与 agent_memory.recordAgentSay 的分工：
 *    · 这里**照实存**（连带刺的都存，爸爸要看）；
 *    · 短期那份（agent_memory.json 的 says）**拒绝存带刺的**（那是喂给模型的"我平时的样子"）。
 * @returns {{recorded:boolean, reason:string, harsh:boolean, row:object|null, total:number}}
 */
export function recordSelfSay(groupId, text, { via = 'reply', at = Date.now(), dedupeMs } = {}) {
  const res = { recorded: false, reason: '', harsh: false, row: null, total: 0 };
  try {
    const t = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (!t) { res.reason = 'empty'; return res; }
    const ts = Number(at) || Date.now();
    const harsh = isHarshTone(t);
    const list = readSelfSays(groupId);
    // ⚠ 文件里存的是**分钟**精度（人能直接读），读回来时"秒"会被抹掉 → 判重窗口放宽 1 分钟补偿这点误差。
    //    目的：同一条话因为重试/重复发送而连着写两次时，只留一条（不刷屏），但隔了几分钟再说同一句照样记。
    const win = Number(dedupeMs ?? SELF_LIMITS.dedupe_ms) + 60000;
    if (list.some((x) => x.text === t && Math.abs(ts - x.ts) <= win)) {
      res.reason = 'duplicate';
      res.total = list.length;
      return res;
    }
    const row = { ts, text: clip(t, SELF_LIMITS.text_max), via, harsh };
    list.push(row);
    list.sort((a, b) => a.ts - b.ts);
    const kept = list.slice(-SELF_LIMITS.max_rows);
    writeSelfFile(groupId, kept);
    res.recorded = true;
    res.harsh = harsh;
    res.row = row;
    res.total = kept.length;
    return res;
  } catch (e) {
    logErr('自己的发言记忆记录失败: ' + e.message);
    res.reason = `error:${e.message}`;
    return res;
  }
}

/** 最近 n 条（**新的在前**）——聊天与 agent 两条通道都走 agent_memory 的统一读取口取这里 */
export function recentSelfSays(groupId, n = SELF_LIMITS.prompt_rows, opts = {}) {
  const list = readSelfSays(groupId, opts);
  const k = Math.max(1, Number(n) || SELF_LIMITS.prompt_rows);
  return list.slice(-k).reverse();
}

/**
 * 把"我说过的话"渲染成一段给人设用的文本，**整段（含表头与说明）保证 ≤ maxChars 字**。
 * ⚖️ 注入侧过滤：isHarshTone() 命中的历史发言**一条都不进来**（存是给爸爸看，喂给模型就学坏了）。
 * 策略：先筛掉带刺的 → 逐档收紧每条字数 → 还超就丢掉最旧的几条（新的永远优先）。
 */
export function renderSelfBlock(entries = [], opts = {}) {
  const maxChars = Math.max(120, Number(opts.maxChars) || SELF_LIMITS.prompt_max_chars);
  const header = opts.header === undefined ? SELF_BLOCK_HEADER : String(opts.header);
  const note = opts.note === undefined ? SELF_BLOCK_NOTE : String(opts.note || '');
  const exclude = new Set((Array.isArray(opts.exclude) ? opts.exclude : []).map((s) => cell(s)).filter(Boolean));
  const list = (Array.isArray(entries) ? entries : [])
    // 🛡 长文/范文一条都不进提示词（爸爸 2026-09-26：她写过一篇演讲稿，
    //    那种书面长文不是"她平时怎么说话"，喂进去只会把语气带成报告腔）
    .filter((e) => e && e.text && !isHarshTone(e.text) && !exclude.has(cell(e.text)) && styleSampleOk(e.text))
    .slice(0, Number(opts.maxEntries) || SELF_LIMITS.prompt_rows);
  if (!list.length) return '';

  const overhead = header.length + (note ? note.length + 1 : 0) + 2;
  const budget = Math.max(30, maxChars - overhead);
  const mk = (e, pw) => `· ${shortSelfTime(e.ts)} 我：${clip(e.text, pw)}`;
  const wrap = (body) => `${header}\n${body}${note ? `\n${note}` : ''}`;

  for (const pw of [60, 48, 36, 30, 24, 18, 14, 10, 8, 6, 4]) {
    for (let keep = list.length; keep >= 1; keep--) {
      const body = list.slice(0, keep).map((e) => mk(e, pw)).join('\n');
      if (body.length <= budget) return wrap(body);
    }
  }
  // 极端兜底：单条也放不下就继续压，保证整段（含说明）不超 maxChars
  let out = wrap(mk(list[0], 4));
  if (out.length > maxChars) out = wrap(mk(list[0], 2));
  if (out.length > maxChars) out = header;
  return out;
}

/** 调试/测试用：原始快照 */
export function selfMemorySnapshot(groupId, opts = {}) {
  return { file: selfFilePath(groupId, opts), entries: readSelfSays(groupId, opts) };
}

/** 清掉某个群"我说过的话"（只删文件内容，文件保留表头） */
export function clearSelfMemory(groupId, opts = {}) {
  try {
    writeSelfFile(groupId, [], opts);
    return true;
  } catch { return false; }
}
