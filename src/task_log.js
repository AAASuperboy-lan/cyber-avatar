// 📋 任务履历：她"真的做成过什么 / 栽在哪儿过"的跨天长期记忆
// ─────────────────────────────────────────────────────────────
// 要解决的问题：聊天上下文只有 10 分钟，短期记忆（agent_memory.json）里的工具调用最多活 6 小时，
// 夜里 data/logs 又被搬进 logs_archive/ —— 于是"昨天给谁写过什么文档"她完全想不起来，
// 而且同一个坑（打印机离线、路径不在允许范围、群文件没权限）会一次次重新踩。
//
// 这个模块专门存"任务履历"：每一次**真的有证据**的完成 / 失败。
//   · 一个群一个文件：data/persona/tasks_<群号>.md（Markdown 表格，主人能直接打开看）
//   · **严格按群隔离**：文件名带群号，A 群的任务永远不会进 B 群的提示词
//   · 只记"有证据"的：产物路径（verifyArtifact 通过的文件）/ retcode=0 的发送 / 打印提交成功 /
//     code_agent 明确完成；失败也记（带原因），这样下次不会再踩同一个坑
//   · 去重：**产物路径 + 时间窗口**相同 → 只记一次（重试成功、同一轮多次调用不会刷屏）
//   · 这个文件**不会被夜间归档删掉**（归档只处理 data/logs，这里在 data/persona）
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { logErr, writeFileRetry } from './utils.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// 路径集中放这里：离线自测可以整体改到 data/tmp 下（别污染她真实的履历）
export const taskPaths = {
  dir: process.env.CYBER_AVATAR_TASKS_DIR || join(ROOT, 'data', 'persona'),
};
export function setTaskPaths(p = {}) {
  Object.assign(taskPaths, p);
  return { ...taskPaths };
}

export const TASK_LIMITS = {
  max_tasks: 40,                 // 每个群最多留 40 条（按时间淘汰最旧的）
  dedup_window_ms: 15 * 60 * 1000, // 同产物路径 ±15 分钟内只记一次
  prompt_tasks: 5,               // 聊天提示词里"我最近做过的事"条数
  prompt_failures: 3,            // agent 提示词里"失败过的事"条数
  prompt_max_chars: 400,         // 【我最近做过的事】整段（含表头与说明）不超过 400 字
  failure_max_chars: 300,        // 【失败过的事】整段上限
  what_max: 60,                  // 落盘时"做了什么"的最大长度
  evidence_max: 120,             // 落盘时"产物证据"的最大长度
};

const pad2 = (n) => String(n).padStart(2, '0');

/** 时间戳统一成毫秒（老记录可能是秒） */
function msOf(t) {
  const v = Number(t) || 0;
  return v > 1e12 ? v : v * 1000;
}

export function fmtTaskTime(ms) {
  const d = new Date(Number(ms) || Date.now());
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 给提示词看的短时间（月-日 时:分） */
export function shortTaskTime(ms) {
  const d = new Date(Number(ms) || Date.now());
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 表格单元格：不许有换行和竖线（会把表格撑坏） */
export function taskCell(s) {
  return String(s ?? '').replace(/[\r\n|]/g, ' ').replace(/\s+/g, ' ').trim();
}

function clip(s, n) {
  const t = String(s ?? '').trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

// ---------------- 文件路径与解析 ----------------
export function taskFilePath(groupId, opts = {}) {
  const dir = opts.dir || taskPaths.dir;
  const gid = String(groupId ?? '').replace(/[^\w.-]/g, '') || 'dm';
  return join(dir, `tasks_${gid}.md`);
}

function parseTaskTime(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/);
  if (!m) return 0;
  const t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0).getTime();
  return Number.isFinite(t) ? t : 0;
}

/** 结果列 ⇄ status */
function statusText(e) {
  const reason = taskCell(e.reason);
  if (e.status === 'fail') return `❌ 失败${reason ? `：${reason}` : ''}`;
  if (e.status === 'partial') return `⚠ 部分完成${reason ? `：${reason}` : ''}`;
  return '✅ 完成';
}
function parseStatusText(s) {
  const t = String(s || '').trim();
  if (t.startsWith('❌')) return { status: 'fail', reason: t.replace(/^❌\s*失败\s*[：:]?\s*/, '').trim() };
  if (t.startsWith('⚠')) return { status: 'partial', reason: t.replace(/^⚠\s*部分完成\s*[：:]?\s*/, '').trim() };
  return { status: 'ok', reason: '' };
}
export function taskStatusMark(e) {
  if (e.status === 'fail') return '❌';
  if (e.status === 'partial') return '⚠';
  return '✅';
}

const ROW_RE = /^\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*$/;

/**
 * 读某群的任务履历（按时间**正序**返回，最新在最后）。
 * 文件不存在 / 坏行 → 一律安静跳过，绝不抛错（记忆坏了不能影响聊天）。
 */
export function readTaskLog(groupId, opts = {}) {
  const file = taskFilePath(groupId, opts);
  if (!existsSync(file)) return [];
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { return []; }
  const out = [];
  for (const line of String(text).split('\n')) {
    if (!line.startsWith('|')) continue;
    const m = line.match(ROW_RE);
    if (!m) continue;
    const at = taskCell(m[1]);
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(at)) continue;      // 表头/分隔行
    const st = parseStatusText(m[5]);
    out.push({
      ts: parseTaskTime(at),
      at,
      by: taskCell(m[2]),
      what: taskCell(m[3]),
      evidence: taskCell(m[4]),
      status: st.status,
      reason: st.reason,
    });
  }
  out.sort((a, b) => (a.ts - b.ts));
  return out;
}

/** 整文件重写（条目已经是最终的，最多 max_tasks 条） */
function writeTaskLog(groupId, entries, opts = {}) {
  const dir = opts.dir || taskPaths.dir;
  const file = taskFilePath(groupId, opts);
  const gid = String(groupId ?? '').replace(/[^\w.-]/g, '') || 'dm';
  try { mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
  const okCount = entries.filter((e) => e.status === 'ok').length;
  const failCount = entries.filter((e) => e.status !== 'ok').length;
  const head = [
    `# 任务履历 · 群 ${gid}`,
    '',
    `> 她**真的做过**的事（成功 ${okCount} 件 / 失败或部分完成 ${failCount} 件）｜只属于本群，绝不串群`,
    `> 更新于 ${fmtTaskTime(Date.now())}｜这个文件不会被夜间归档删掉`,
    '',
    '| 时间 | 谁要求的 | 做了什么 | 产物证据 | 结果 |',
    '| --- | --- | --- | --- | --- |',
  ];
  const rows = entries.map((e) => `| ${taskCell(e.at)} | ${taskCell(e.by) || '（没记）'} | ${taskCell(e.what) || '（没记）'} | ${taskCell(e.evidence) || '（没留证据）'} | ${taskCell(statusText(e))} |`);
  try {
    writeFileRetry(file, `${[...head, ...rows, ''].join('\n')}`);   // 🩸 2026-10-17：撞锁自动重试
  } catch (e) { logErr('任务履历写入失败: ' + e.message); }
  return file;
}

// ---------------- 去重键：产物路径优先，其次"做了什么" ----------------
// ⚠ 终止符里包含全角/半角括号：工具返回常写成 "C:\…\x.docx（30 字节，生成时间…）"，
//   不排掉括号就会把 "（30" 当成路径的一部分（履历与提示词注入里都会跟着脏）。
const PATH_RE = /[A-Za-z]:[\\/][^\s"'，。；、）)】\]|（(]+|\/(?:[\w.\-\u4e00-\u9fa5]+\/)+[\w.\-\u4e00-\u9fa5]+/g;

/** 从文本里抠出所有本机文件路径（去重后返回） */
export function extractPaths(text) {
  const t = String(text ?? '');
  const out = [];
  PATH_RE.lastIndex = 0;
  let m;
  while ((m = PATH_RE.exec(t)) !== null) {
    // 去掉尾部的标点/括号/引号残留
    const p = m[0].replace(/[，。；、）)】\]"'」』（(]+$/, '');
    if (!p || p.length < 4) continue;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

const normPath = (p) => String(p || '').toLowerCase().replace(/\\/g, '/').trim();

/** 去重键：能拿到产物路径就按路径，否则按"做了什么" */
export function taskDedupeKey(entry = {}) {
  const paths = extractPaths(entry.evidence).concat(extractPaths(entry.what));
  if (paths.length) return `p:${normPath(paths[0])}`;
  return `w:${normPath(entry.what)}`;
}

/**
 * 记一条任务履历。
 * entry: { ts?, by?: '爸爸(100000000)', what?: '在桌面写《…》', evidence?: '路径 / retcode=0 …',
 *          status?: 'ok'|'fail'|'partial', reason?: '失败原因' }
 * 返回 { recorded, reason, entry, total }；重复（同键 + 时间窗口内）→ recorded:false, reason:'duplicate'
 */
export function recordTask(groupId, entry = {}, opts = {}) {
  try {
    const gid = String(groupId ?? 'dm').trim() || 'dm';
    const ts = msOf(entry.ts ?? Date.now());
    const e = {
      ts,
      at: fmtTaskTime(ts),
      by: clip(taskCell(entry.by), 40),
      what: clip(taskCell(entry.what), Number(opts.whatMax) || TASK_LIMITS.what_max),
      evidence: clipEvidence(entry.evidence, Number(opts.evidenceMax) || TASK_LIMITS.evidence_max),
      status: entry.status === 'fail' ? 'fail' : (entry.status === 'partial' ? 'partial' : 'ok'),
      reason: clip(taskCell(entry.reason), 80),
    };
    if (!e.what && !e.evidence) return { recorded: false, reason: 'empty', entry: null, total: 0 };

    const list = readTaskLog(gid, opts);
    const key = taskDedupeKey(e);
    const win = Number(opts.dedupWindowMs ?? TASK_LIMITS.dedup_window_ms);
    const dup = list.find((x) => taskDedupeKey(x) === key && Math.abs((x.ts || 0) - ts) <= win);
    if (dup) return { recorded: false, reason: 'duplicate', entry: dup, total: list.length };

    list.push(e);
    list.sort((a, b) => a.ts - b.ts);
    const max = Number(opts.maxTasks) || TASK_LIMITS.max_tasks;
    const kept = list.slice(-max);
    writeTaskLog(gid, kept, opts);
    return { recorded: true, reason: '', entry: e, total: kept.length };
  } catch (err) {
    logErr('任务履历记录失败: ' + err.message);
    return { recorded: false, reason: `error:${err.message}`, entry: null, total: 0 };
  }
}

/** 最近 n 条（**新的在前**）——聊天与 agent 两条通道都走这一个接口 */
export function recentTasks(groupId, n = TASK_LIMITS.prompt_tasks, opts = {}) {
  const list = readTaskLog(groupId, opts);
  const k = Math.max(1, Number(n) || TASK_LIMITS.prompt_tasks);
  return list.slice(-k).reverse();
}

/** 最近 n 条"失败 / 部分完成"（新的在前）——给 agent 通道当"别再犯"的提醒 */
export function recentFailures(groupId, n = TASK_LIMITS.prompt_failures, opts = {}) {
  const list = readTaskLog(groupId, opts).filter((e) => e.status !== 'ok');
  const k = Math.max(1, Number(n) || TASK_LIMITS.prompt_failures);
  return list.slice(-k).reverse();
}

// ---------------- 渲染（提示词注入） ----------------
export const TASK_BLOCK_HEADER = '【我最近做过的事（本群）】';
export const TASK_BLOCK_NOTE = '（这些是你真做过的事，可以自然地提；但别主动炫耀，别人问起再讲。）';
export const FAIL_BLOCK_HEADER = '【我失败过的事（别再犯同样的错）】';
export const FAIL_BLOCK_NOTE = '（这些是你真栽过的坑——下次碰到同样的事，先换条路走，别重复失败。）';

/**
 * 把任务履历渲染成一段给人设用的文本，**整段（含表头与说明）保证 ≤ maxChars 字**。
 * 策略：逐档收紧每条的字数 → 还超就丢掉最旧的几条（新的永远优先保留）。
 */
export function renderTaskBlock(entries = [], opts = {}) {
  const maxChars = Math.max(80, Number(opts.maxChars) || TASK_LIMITS.prompt_max_chars);
  const header = opts.header === undefined ? TASK_BLOCK_HEADER : String(opts.header);
  const note = opts.note === undefined ? TASK_BLOCK_NOTE : String(opts.note || '');
  const list = (Array.isArray(entries) ? entries : []).filter(Boolean).slice(0, Number(opts.maxEntries) || 8);
  if (!list.length) return '';
  const overhead = header.length + (note ? note.length + 1 : 0) + 2;
  const budget = Math.max(40, maxChars - overhead);

  const mk = (e, pw, pe) => {
    const who = String(e.by || '').trim();
    // 证据里没有路径、又是失败/部分完成 → 这段话由后面的"原因"说，别重复占字数
    const hasPath = extractPaths(e.evidence).length > 0;
    const ev = (hasPath || e.status === 'ok') ? shortEvidence(e.evidence) : '';
    const parts = [`· ${shortTaskTime(e.ts)}`, who ? `${clip(who, 14)}` : '', clip(e.what, pw) || '（没记）'];
    let line = parts.filter(Boolean).join(' ');
    if (pe > 0 && ev) line += ` ↗${clip(ev, pe)}`;
    line += ` ${taskStatusMark(e)}`;
    if (e.status !== 'ok' && e.reason) line += ` ${clip(e.reason, 20)}`;
    return line;
  };

  const shrink = [[30, 34], [26, 28], [22, 22], [18, 16], [14, 12], [10, 8], [8, 0]];
  for (const [pw, pe] of shrink) {
    for (let keep = list.length; keep >= 1; keep--) {
      const lines = list.slice(0, keep).map((e) => mk(e, pw, pe));
      if (lines.join('\n').length <= budget) {
        return `${header}\n${lines.join('\n')}${note ? `\n${note}` : ''}`;
      }
    }
  }
  return `${header}\n${mk(list[0], 8, 0)}${note ? `\n${note}` : ''}`;
}

/** 失败记录块（agent 通道专用） */
export function renderFailureBlock(entries = [], opts = {}) {
  const maxChars = Math.max(80, Number(opts.maxChars) || TASK_LIMITS.failure_max_chars);
  const header = opts.header === undefined ? FAIL_BLOCK_HEADER : String(opts.header);
  const note = opts.note === undefined ? FAIL_BLOCK_NOTE : String(opts.note || '');
  const list = (Array.isArray(entries) ? entries : []).filter(Boolean).slice(0, Number(opts.maxEntries) || 4);
  if (!list.length) return '';
  const overhead = header.length + (note ? note.length + 1 : 0) + 2;
  const budget = Math.max(40, maxChars - overhead);
  for (const [pw, pr] of [[26, 30], [20, 24], [16, 18], [12, 12], [8, 8], [6, 0]]) {
    for (let keep = list.length; keep >= 1; keep--) {
      const lines = list.slice(0, keep).map((e) => {
        const parts = [`· ${shortTaskTime(e.ts)}`, clip(e.what, pw) || '（没记）'];
        if (pr > 0 && e.reason) parts.push(`✘${clip(e.reason, pr)}`);
        return parts.join(' ');
      });
      if (lines.join('\n').length <= budget) return `${header}\n${lines.join('\n')}${note ? `\n${note}` : ''}`;
    }
  }
  return `${header}\n· ${clip(list[0].what, 6)}${note ? `\n${note}` : ''}`;
}

/** 给提示词看的短证据：路径只留**文件名**（完整路径在 Markdown 文件里，提示词这 400 字要省着用） */
export function shortEvidence(ev) {
  const t = String(ev ?? '').trim();
  if (!t) return '';
  const paths = extractPaths(t);
  const base = (p) => p.replace(/\\/g, '/').split('/').filter(Boolean).pop() || p;
  if (!paths.length) return t;
  // 路径之外的说明文字里，括号补充（字节数/生成时间这类噪音）整段丢掉，别带出"（30"这种半截屎
  const rest = t.replace(paths[0], ' ')
    .replace(/[（(][^（()）]*[)）]/g, ' ')
    .replace(/[（(][^（()）]*$/, ' ')
    .replace(/[、,，;；:：\s]+/g, ' ')
    .trim();
  const head = base(paths[0]);
  return rest ? `${rest} ${head}`.trim() : head;
}

/** 落盘时的证据截断：宁可只剩路径，也不要把"（30"这种被切一半的括号补丁留在履历里 */
function clipEvidence(s, n) {
  const t = taskCell(s);
  if (t.length <= n) return t;
  const cut = t.slice(0, n).replace(/[（(][^（()）]*$/, '').replace(/[、,，;；:：\s]+$/, '');
  return `${cut || t.slice(0, n)}…`;
}

/** 白天（当天）的任务，给夜间日记用的一行摘要 */
export function dayTaskSummary(groupId, dayKey, opts = {}) {
  const list = readTaskLog(groupId, opts).filter((e) => String(e.at || '').startsWith(String(dayKey)));
  if (!list.length) return '';
  const okList = list.filter((e) => e.status === 'ok');
  const badList = list.filter((e) => e.status !== 'ok');
  const heads = list.slice(-4).map((e) => `${clip(e.what, 16)}${taskStatusMark(e)}`).join('、');
  return `今天我真正做过的活：${list.length} 件（成功 ${okList.length} / 没做成 ${badList.length}）——${heads}` +
    (badList.length ? `；没做成的是：${clip(badList[badList.length - 1].reason || badList[badList.length - 1].what, 30)}` : '');
}

/** 调试用：整份快照 */
export function taskLogSnapshot(groupId, opts = {}) {
  return { file: taskFilePath(groupId, opts), entries: readTaskLog(groupId, opts) };
}
