// 📊 大模型用量记账（token usage 日志）
//
// 爸爸的要求：每次调 DeepSeek / LLM 接口拿到 response 后，把 response.usage
//   （prompt_tokens / completion_tokens / total_tokens）连同**时间戳、模型名、群号**
//   追加记一行到 data/dev/token_usage.jsonl（JSONL，一行一条 JSON）。
//   · 接口没返回 usage → 照实记 null，并打上 no_usage:true 标记（**不许编数字**）
//   · 另给一个「按日期统计当天总 token + 请求次数」的函数（tools/token_stats.mjs 是它的命令行壳），
//     主人问「今天用了多少 token」直接拿这个答。
//
// ⚠ 跟 data/dev/prompts.jsonl 的**字符统计**（devtools.recordPrompt 里的 chars.system/rest）
//   是两码事：那套是「开发者模式」的提示词快照，开关关了就一条不写；这里是只记数字的用量账本，
//   跟开发者模式无关，两者互不影响、也不共用文件（所以不会破坏那边的字符统计）。
// ⚠ 只用 Node 内置模块。记账这一步**永不抛错**：记不上最多写一行错误日志，绝不能拖垮 LLM 调用。
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { logErr, appendLineRetry } from './utils.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// 行数上限：超了把老的一半截掉（.1 备份留一份），别让账本无限涨
export const USAGE_LIMITS = { keep: 20000 };

let tokenPathsOverride = null;
/** 账本路径（自测可整体指到临时目录，别去动真的 data/） */
export function tokenPaths() {
  if (tokenPathsOverride) return tokenPathsOverride;
  const dir = join(ROOT, 'data', 'dev');
  return { dir, file: join(dir, 'token_usage.jsonl') };
}
/** 自测用：p=null 恢复默认；只给 file 的话 dir 跟着算 */
export function setTokenPaths(p = null) {
  if (!p) { tokenPathsOverride = null; return; }
  const file = p.file || join(p.dir || tokenPaths().dir, 'token_usage.jsonl');
  tokenPathsOverride = { dir: dirname(file), file };
}

/** 开关：config.token_usage.enabled === false 才关（默认开：只记数字，成本极低） */
export function usageEnabled() {
  try { const cfg = loadConfig(); return cfg?.token_usage?.enabled !== false; } catch { return true; }
}

function ensureDir() {
  try { mkdirSync(tokenPaths().dir, { recursive: true }); } catch { /* ignore */ }
}

/** 本机本地日期 YYYY-MM-DD（按**本机时区**算，跟主人嘴里的"今天"对齐，不用 UTC） */
export function localDate(t = Date.now()) {
  const d = new Date(Number(t) || Date.now());
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

/**
 * 记一次调用用量。由 ai.js 的 postChat / agent.js 的 chatWithTools / coding_agent.js 的 chat 调。
 * @param {{t?:number, model?:string, gid?:string|number, label?:string, where?:string, usage?:object|null}} rec
 * @returns {object|null} 写进去的那条（关了或写失败返回 null）
 */
export function recordUsage(rec = {}) {
  try {
    if (!usageEnabled()) return null;
    const t = Number(rec.t) || Date.now();
    const u = rec.usage && typeof rec.usage === 'object' ? rec.usage : null;
    const pt = u ? num(u.prompt_tokens) : null;
    const ct = u ? num(u.completion_tokens) : null;
    let tt = u ? num(u.total_tokens) : null;
    let estimated = false;
    // 接口给了 prompt/completion 但没给 total → 自己加（并标明是算出来的，不冒充当接口原值）
    if (tt === null && pt !== null && ct !== null) { tt = pt + ct; estimated = true; }
    const entry = {
      t,
      iso: new Date(t).toISOString(),
      date: localDate(t),                       // 按天统计就用这个字段
      model: String(rec.model || ''),
      gid: String(rec.gid ?? ''),               // 群号（没有群的通道记空串）
      where: String(rec.where || ''),           // 哪个通道调的：ai.callChat / agent.tools / coding_agent
      label: String(rec.label || ''),
      prompt_tokens: pt,
      completion_tokens: ct,
      total_tokens: tt,
      no_usage: !u,                             // 接口没返回 usage：true
      total_estimated: estimated,               // total 是算出来的：true
    };
    ensureDir();
    appendLineRetry(tokenPaths().file, JSON.stringify(entry) + '\n');   // 🩸 2026-10-17：撞锁重试（以前一撞就丢一条 token 账）
    rotateIfNeeded(USAGE_LIMITS.keep);
    return entry;
  } catch (e) { logErr('记 token 用量失败: ' + e.message); return null; }
}

/** 行数超了就把老的一半截掉（跟 devtools 一个套路：先 .1 备份再重写） */
function rotateIfNeeded(keep) {
  try {
    const file = tokenPaths().file;
    if (!existsSync(file)) return;
    const lines = readFileSync(file, 'utf8').split('\n').filter((l) => l.trim());
    if (lines.length <= keep * 2) return;
    const kept = lines.slice(-keep);
    try { renameSync(file, file + '.1'); } catch { /* ignore */ }
    writeFileSync(file, kept.join('\n') + '\n', 'utf8');
  } catch { /* ignore */ }
}

/** 读全部记录（坏行跳过，不抛错） */
export function readUsage() {
  try {
    const file = tokenPaths().file;
    if (!existsSync(file)) return [];
    const out = [];
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { out.push(JSON.parse(line)); } catch { /* 坏行跳过 */ }
    }
    return out;
  } catch { return []; }
}

/**
 * 按日期汇总：当天总 token（prompt/completion/total）+ 请求次数。
 * @param {string} dateStr YYYY-MM-DD（不传=本机今天）
 */
export function summarizeUsage(dateStr = '') {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || '')) ? String(dateStr) : localDate();
  const rows = readUsage().filter((r) => (r.date || localDate(r.t)) === date);
  const sum = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  let missing = 0;
  const byModel = {};
  for (const r of rows) {
    if (r.no_usage || (r.prompt_tokens === null && r.total_tokens === null)) missing++;
    for (const k of Object.keys(sum)) { const n = num(r[k]); if (n !== null) sum[k] += n; }
    const m = String(r.model || '(未知模型)');
    byModel[m] = (byModel[m] || 0) + 1;
  }
  return { date, requests: rows.length, with_usage: rows.length - missing, missing_usage: missing, ...sum, byModel };
}

/** 汇总成一句中文（主人问「今天用了多少 token」直接念这个） */
export function formatUsageSummary(dateStr = '') {
  const s = summarizeUsage(dateStr);
  if (!s.requests) return `📊 ${s.date}：还没有 token 记账记录（data/dev/token_usage.jsonl）。`;
  const models = Object.entries(s.byModel).map(([m, n]) => `${m} ×${n}`).join('、');
  const miss = s.missing_usage ? `，其中 ${s.missing_usage} 次接口没返回 usage（记的 null）` : '';
  return [
    `📊 ${s.date} 的 token 用量：`,
    `请求次数：${s.requests} 次${miss}`,
    `prompt_tokens：${s.prompt_tokens}｜completion_tokens：${s.completion_tokens}｜total_tokens：${s.total_tokens}`,
    `模型：${models}`,
  ].join('\n');
}
