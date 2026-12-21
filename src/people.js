// 👥 本群熟人备忘：她"认识这个群里的人"的跨天长期记忆
// ─────────────────────────────────────────────────────────────
// 要解决的问题：群聊上下文只有 10 分钟窗口（防"回答过时对话"，这个不改），
// 夜里又把她当天的 data/logs/*.jsonl 搬进 logs_archive/，于是第二天她不认识昨天聊过的人。
// 这个模块专门存"对人的记忆"（不是"旧对话内容"），跟 10 分钟窗口互不干扰。
//
// ⚠ 2026-09-26 改版（爸爸：「每个群的记忆要更细」，且由**她自己**维护）：
//   存储**只留一套**，全部落在 src/memory_store.js 那套结构化目录里（这个文件只是它的
//   "群友维度"门面，负责攒批、压缩、归并；文件读写在 memory_store.js）：
//     data/persona/groups/<群号>/<QQ>.md      ← 群友档案（每人最多 20 条要点，带时间）
//     data/persona/groups/<群号>/people.md    ← 派生视图：群友清单（只读，自动生成）
//   老的 people_<群号>.md 由 tools/migrate_memory.mjs 无损迁进来后搬走，不再双写。
//
// 规则：
//  - 一个群一个目录：data/persona/groups/<群号>/（一个人一个文件，主人能直接打开看）
//  - 攒够 batch_messages 条或过了 batch_minutes 分钟，才叫一次模型压缩（省钱，绝不每条都调）
//  - 模型挂了 → 退化成原始要点（"问过：作业"），绝不抛错、绝不影响聊天
//  - 每人最多留最近 max_points(20) 条要点，每群最多留 max_people(100) 人（按最近活跃排序淘汰）
//  - **严格按群隔离**：一个群的档案永远不会被另一个群读到（目录名就带群号）
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callChat, sys, user } from './ai.js';
import { loadConfig, masterQQ } from './config.js';
import { log, logErr } from './utils.js';
import { isForbiddenTone } from './guard.js';
import {
  STORE_LIMITS, storePaths, setStorePaths, personaDir,
  groupDir, groupMemoryPath, memberPath, memberIndexPath,
  readMember, writeMember, addMemberEntries, listMembers, listGroupIds,
  readGroupMemory, addGroupEntry, readGlobalMemory, rebuildMemberIndex,
  mergeEntryList, memoryDigest, archiveGroupMemory,
  usableText as storeUsableText, rawPoint as storeRawPoint, msOf as storeMsOf,
  ensureMigrated, resetStoreCache, spreadMemberPoints, keepRecentWithoutLosingInfo, withImpression,
} from './memory_store.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// 路径集中放这里，测试可以整体改到 data/tmp 下（同时重定向底层的结构化存储）
// 默认值跟结构化存储同一个根：真实运行 = data/persona；离线自测进程 = data/tmp/_testpersona（防污染真实记忆）
export const peoplePaths = { dir: personaDir() };
export function setPeoplePaths(p = {}) {
  if (p.dir) { peoplePaths.dir = String(p.dir); setStorePaths({ persona: p.dir }); }
  return { ...peoplePaths };
}

export const PEOPLE_LIMITS = {
  max_people: STORE_LIMITS.members_per_group,   // 每个群最多留 100 人（以前 30；多了淘汰最不活跃的）
  max_points: STORE_LIMITS.member_entries,      // 每人最多 20 条要点（以前 3）
  batch_messages: 20,      // 攒够 20 条消息 → 压缩一次
  batch_minutes: 10,       // 或攒够 10 分钟 → 压缩一次
  prompt_days: 7,          // 提示词里只放最近 7 天活跃的人
  prompt_max_people: STORE_LIMITS.prompt_members,   // 最多放 10 人
  prompt_max_chars: STORE_LIMITS.prompt_member_chars,   // 【本群熟人备忘】这一段的总长上限（跟 memoryDigest 的 ② 那段同一个口径；2026-10-13 从写死 600 改成跟着常量走 —— 印象变长后这一段本来就是 760）
  min_text: 2,             // 去掉表情/标记后不足 2 个字的发言不收
};

const KEY_SIZE = 12;       // 单人送进模型的发言条数上限（省钱）

// 测试可以注入假模型（跟 sleep.js 的 setSleepChat 一个路子）
let chatImpl = null;
export function setPeopleChat(fn) { chatImpl = typeof fn === 'function' ? fn : null; }
async function chat(messages, opts = {}) {
  // 🔧 开发者模式：给这一路一个通道名（控制台里能分清"群友档案压缩"和别的调用）
  return (chatImpl || callChat)(messages, { label: '群友档案压缩', ...opts });
}

const pad2 = (n) => String(n).padStart(2, '0');
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

/** 时间戳统一成毫秒（老记录可能是秒） */
export const msOf = storeMsOf;

function fmtTime(ms) {
  const d = new Date(Number(ms) || 0);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function parseStamp(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/);
  if (!m) return 0;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0);
  const t = d.getTime();
  return Number.isFinite(t) ? t : 0;
}

/** 表格单元格：不许有换行和竖线（会把表格撑坏） */
function cell(s) {
  return String(s ?? '').replace(/[\r\n|]/g, ' ').replace(/\s+/g, ' ').trim();
}

// ---------------- 文件读写（全部走 memory_store 的结构化目录） ----------------
/**
 * 群友档案的"人读清单"路径：data/persona/groups/<群号>/people.md
 * （派生视图，由各个 <QQ>.md 自动生成；真正的存储是 <QQ>.md）
 */
export function peopleMemoPath(groupId, opts = {}) {
  const gid = String(groupId ?? '').replace(/[^\w.-]/g, '');
  const dir = opts.dir || peoplePaths.dir;
  return join(dir, 'groups', gid, 'people.md');
}

/**
 * 读某个群的"熟人备忘"（群友维度）。
 * @returns {{gid:string, updatedAt:number, people:Array<{qq:string,name:string,lastTs:number,points:string[]}>}}
 */
export function readPeopleMemo(groupId, opts = {}) {
  const gid = String(groupId ?? '');
  const memo = { gid, updatedAt: 0, people: [] };
  if (!/^[\w.-]+$/.test(gid)) return memo;
  const list = listMembers(gid, opts);
  for (const m of list) {
    const full = readMember(gid, m.qq, opts);
    memo.updatedAt = Math.max(memo.updatedAt, Number(full.updatedAt) || 0);
    memo.people.push({
      qq: m.qq,
      name: cell(full.name) || cell(m.name) || m.qq,
      lastTs: Math.max(Number(full.lastTs) || 0, Number(m.lastTs) || 0),
      points: (full.entries || []).map((e) => e.text),
    });
  }
  memo.people.sort((a, b) => b.lastTs - a.lastTs);
  return memo;
}

/** 按最近活跃排序 + 截断到上限（就地改 memo.people） */
function trimMemo(memo) {
  memo.people = (Array.isArray(memo.people) ? memo.people : [])
    .filter((p) => p && /^\d{4,}$/.test(String(p.qq || '')))
    .map((p) => ({
      qq: String(p.qq),
      name: cell(p.name) || String(p.qq),
      lastTs: Number(p.lastTs) || 0,
      points: (Array.isArray(p.points) ? p.points : [])
        .map((s) => cell(s))
        .filter((s) => s && !isForbiddenTone(s))    // 🚫 兜底：真正的骂人/羞辱不许落进档案文件
        .slice(-PEOPLE_LIMITS.max_points),
    }))
    .sort((a, b) => b.lastTs - a.lastTs)
    .slice(0, PEOPLE_LIMITS.max_people);
  return memo;
}

/**
 * 把一份备忘写进结构化存储：每人一个 <QQ>.md + 重生成 people.md 清单。
 * @returns {string} 群友清单文件路径（人读的那份）
 */
export function writePeopleMemo(groupId, memo, opts = {}) {
  const gid = String(groupId ?? '').replace(/[^\w.-]/g, '');
  const m = trimMemo(memo);
  const now = Number(opts.now) || m.updatedAt || Date.now();
  for (const p of m.people) {
    const cur = opts.replace === true ? { entries: [], name: '' } : readMember(gid, p.qq, opts);
    // 🩸 2026-10-11：同 addMemberEntries —— 这里也是白天写档案的路径，原来硬截断到 60 条，
    //   活跃群友的前几天要点当天就没。改成"信息优先"裁剪（每天保底留几条）。
    const entries = keepRecentWithoutLosingInfo(
      withImpression(
        mergeEntryList(
          cur.entries,
          (p.points || []).map((x) => ({ ts: Number(p.lastTs) || now, text: x })),
          PEOPLE_LIMITS.max_points + 40,
        ),
        cur.entries,
      ),
      PEOPLE_LIMITS.max_points,
    );
    writeMember(gid, p.qq, { name: p.name || cur.name, entries, now });
  }
  rebuildMemberIndex(gid, now);
  return memberIndexPath(gid);
}

// ---------------- 要点合并（去重 + 每人最多 max_points 条） ----------------
export const mergePoints = (oldPoints = [], newPoints = []) =>
  mergeEntryList(
    (Array.isArray(oldPoints) ? oldPoints : []).map((s) => ({ ts: 0, text: String(s).trim() })),
    (Array.isArray(newPoints) ? newPoints : []).map((s) => ({ ts: 0, text: String(s) })),
    PEOPLE_LIMITS.max_points,
  ).map((e) => e.text);

function upsertPerson(list, { qq, name, ts, points }) {
  const q = String(qq ?? '').replace(/\D/g, '');
  if (!/^\d{4,}$/.test(q)) return null;
  let p = list.find((x) => x.qq === q);
  if (!p) { p = { qq: q, name: String(name || q), lastTs: 0, points: [] }; list.push(p); }
  if (name) p.name = cell(name);
  p.lastTs = Math.max(Number(p.lastTs) || 0, Number(ts) || 0);
  if (points && points.length) p.points = mergePoints(p.points, points);
  return p;
}

// ---------------- 发言价值判定（实现放在 memory_store，两边共用一套） ----------------
export const usableText = (text, opts) => storeUsableText(text, { minText: PEOPLE_LIMITS.min_text, ...(opts || {}) });
export const rawPoint = storeRawPoint;

// ---------------- 攒着的缓冲区（同群 N 条 / M 分钟合并一次） ----------------
const pending = new Map();      // gid -> { count, firstAt, map: Map<qq, entry> }
const flushInFlight = new Set(); // 正在压缩的群，防重入

function bufOf(gid) {
  let b = pending.get(gid);
  if (!b) { b = { count: 0, firstAt: 0, map: new Map() }; pending.set(gid, b); }
  return b;
}

function shouldFlush(b, now) {
  if (!b || !b.map.size) return false;
  if (b.count >= PEOPLE_LIMITS.batch_messages) return true;
  return !!b.firstAt && (Number(now) - b.firstAt) >= PEOPLE_LIMITS.batch_minutes * 60000;
}

/** 主人的 QQ（他不用记进"熟人"里，人设里已经有他了） */
function masterQqOf(opts = {}) {
  if (opts.skipQq !== undefined) return String(opts.skipQq || '');
  try { return String(masterQQ(loadConfig()) || ''); } catch { return ''; }
}

/**
 * 群里有人说话了（bot.js 每条群消息都会调）：攒进缓冲区，够数就异步压缩一次。
 * 绝不抛错、绝不阻塞（模型调用在后台跑）。
 * @returns {{ok:boolean, reason?:string, pending?:number, shouldFlush?:boolean}}
 */
export function noteGroupActivity(groupId, { qq, name, text, ts, skipQq } = {}) {
  try {
    const gid = String(groupId ?? '');
    if (!/^\d{4,}$/.test(gid)) return { ok: false, reason: 'not-a-group' };
    const q = String(qq ?? '').replace(/\D/g, '');
    if (!/^\d{4,}$/.test(q)) return { ok: false, reason: 'no-qq' };
    const skip = masterQqOf({ skipQq });
    if (skip && skip === q) return { ok: false, reason: 'master' };
    const body = usableText(text);
    if (!body) return { ok: false, reason: 'low-value' };
    // 🚫 真正的骂人/羞辱（第一层：脏话/辱骂/威胁/歧视）不进群友档案——
    //    这些字一旦沉淀成"要点"就会跟着提示词回到她眼前。
    //    注意这里只挡"第一层"：别人偶尔一句小脾气（"哼""你这人真行"）是正常聊天，照样能记。
    if (isForbiddenTone(body)) return { ok: false, reason: 'abusive' };
    // ⏱ 时间戳一律归一成毫秒：调用方（bot.js）传的是 nowTs() 的**秒**
    const t = msOf(ts) || Date.now();
    const b = bufOf(gid);
    let e = b.map.get(q);
    if (!e) { e = { qq: q, name: String(name || q), ts: t, texts: [], replied: false }; b.map.set(q, e); }
    e.name = cell(name) || e.name || q;
    e.ts = Math.max(e.ts, t);
    e.texts.push(body);
    if (e.texts.length > KEY_SIZE) e.texts = e.texts.slice(-KEY_SIZE);
    b.count++;
    if (!b.firstAt) b.firstAt = t;
    const due = shouldFlush(b, t);
    if (due) flushPeopleMemory(gid, { now: t }).catch(() => { /* 备忘失败不影响聊天 */ });
    return { ok: true, pending: b.count, shouldFlush: due };
  } catch (e) {
    logErr('熟人备忘：记发言失败 ' + e.message);
    return { ok: false, reason: 'error' };
  }
}

/** 她回应了谁（bot.js 发完回复后调）：标一下"聊过"，并把已知那人的最近活跃时间往前推 */
export function noteBotReplied(groupId, { qq, name, ts } = {}) {
  try {
    const gid = String(groupId ?? '');
    const q = String(qq ?? '').replace(/\D/g, '');
    if (!/^\d{4,}$/.test(gid) || !/^\d{4,}$/.test(q)) return false;
    const t = msOf(ts) || Date.now();
    let touched = false;
    const b = pending.get(gid);
    if (b && b.map.has(q)) {
      const e = b.map.get(q);
      e.replied = true;
      e.ts = Math.max(e.ts, t);
      touched = true;
    }
    const full = readMember(gid, q);
    if (full.entries.length && (name || t - (Number(full.lastTs) || 0) > 60000)) {
      writeMember(gid, q, { name: cell(name) || full.name, entries: full.entries, now: t, lastTs: t });
      touched = true;
    }
    return touched;
  } catch (e) {
    logErr('熟人备忘：刷新失败 ' + e.message);
    return false;
  }
}

/** 一条要点都没拿到的人，用原始要点兜底 */
function fallbackPoints(e) {
  const out = [];
  for (const t of e.texts.slice(-2)) {
    const p = rawPoint(t);
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}

function parseJsonLoose(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  let s = String(raw ?? '').trim();
  if (!s) return null;
  s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(s); } catch { /* 继续找 */ }
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try { return JSON.parse(s.slice(a, b + 1)); } catch { /* 放弃 */ }
  }
  return null;
}

/**
 * 一次模型调用压缩这一批人（失败自动退化成原始要点，永远返回结果）
 * @returns {Promise<{points:Map<string,string[]>, usedModel:boolean}>}
 */
async function summarize(entries, opts = {}) {
  const points = new Map();
  let usedModel = false;
  const body = [];
  for (const e of entries) {
    body.push(`【QQ ${e.qq}｜昵称 ${e.name}】`);
    for (const t of e.texts.slice(-6)) body.push(`  - ${t}`);
  }
  try {
    const fn = opts.chat || chat;
    const raw = await fn([
      sys([
        '你在维护 QQ 机器人「女儿」的"本群群友档案"：把同一个群里几位的发言压缩成极短的小抄。',
        '要求：',
        '- 每个人用 1~3 条要点，写清"他在聊什么 / 有什么偏好 / 什么身份 / 跟谁什么关系"，每条不超过 20 个字。',
        '- 只写从发言里能看出来的，绝不编造；不要写"他说""发言"这种废话，也不要加昵称前缀。',
        '- 看不懂的人给一条最朴素的概括（例如「问过：作业是啥」）。',
        '- 只输出 json，形如 {"123456789":["要点1","要点2"]}，不要输出别的字。',
      ].join('\n')),
      user(`群里的发言（按人分）：\n${body.join('\n')}\n\n请输出 json。`),
    ], { maxTokens: 800, temperature: 0.3, json: true });
    const obj = parseJsonLoose(raw);
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      for (const e of entries) {
        const v = obj[e.qq] ?? obj[String(e.qq)] ?? obj[e.name];
        const arr = Array.isArray(v) ? v : (typeof v === 'string' ? v.split(/[；;\n]/) : []);
        const pts = arr.map((s) => cell(s)).filter(Boolean).slice(0, 5);
        if (pts.length) { points.set(e.qq, pts); usedModel = true; }
      }
    }
  } catch (e) {
    log(`熟人备忘：模型压缩失败（${e.message}）→ 改用原始要点`);
  }
  for (const e of entries) {
    if (points.has(e.qq)) continue;
    const pts = fallbackPoints(e);
    if (pts.length) points.set(e.qq, pts);
  }
  return { points, usedModel };
}

/** 读文件 → 并入 → 写文件（中间不许 await，保证不会和别的写入打架） */
function mergeEntries(gid, entries, points, opts = {}) {
  const now = Number(opts.now) || Date.now();
  let total = 0;
  for (const e of entries) {
    const pts = points.get(e.qq) || [];
    const cur = readMember(gid, e.qq, opts);
    const list = mergeEntryList(
      cur.entries,
      pts.map((x) => ({ ts: Number(e.ts) || now, text: x })),
      PEOPLE_LIMITS.max_points,
    );
    writeMember(gid, e.qq, { name: cell(e.name) || cur.name, entries: list, now });
    total = Math.max(total, list.length);
  }
  rebuildMemberIndex(gid, { now });
  const all = listMembers(gid, { cache: false });
  return {
    total: Math.min(all.length, PEOPLE_LIMITS.max_people),
    stored: all.length,
    path: memberIndexPath(gid),
    maxPoints: total,
  };
}

/**
 * 把缓冲区里攒的发言压缩后并进档案文件
 * @returns {Promise<{flushed:boolean, ok?:boolean, usedModel?:boolean, people?:number, path?:string, reason?:string}>}
 */
export async function flushPeopleMemory(groupId, opts = {}) {
  const gid = String(groupId ?? '');
  const b = pending.get(gid);
  if (!b || !b.map.size) return { flushed: false, reason: 'nothing-pending' };
  const now = Number(opts.now) || Date.now();
  if (!opts.force && !shouldFlush(b, now)) return { flushed: false, reason: 'not-due', pending: b.count };
  if (flushInFlight.has(gid)) return { flushed: false, reason: 'in-flight' };
  flushInFlight.add(gid);
  const entries = [...b.map.values()].sort((a, z) => z.ts - a.ts);
  pending.delete(gid);
  try {
    const { points, usedModel } = await summarize(entries, opts);
    const merged = mergeEntries(gid, entries, points, opts);
    log(`👥 群友档案（群 ${gid}）：并入 ${entries.length} 人，共 ${merged.total} 人${usedModel ? '' : '（模型没给要点，用的原始要点）'}`);
    return { flushed: true, ok: true, usedModel, people: merged.total, group: gid, path: merged.path };
  } catch (e) {
    logErr(`群友档案：更新失败（${e.message}）`);
    return { flushed: true, ok: false, error: e.message, group: gid };
  } finally {
    flushInFlight.delete(gid);
  }
}

/** 由 bot 的定时轮询调（每 2 秒一次，内部只在到点时真干活）：到点就把缓冲区压缩落盘 */
export function tickPeopleMemory(opts = {}) {
  const now = Number(opts.now) || Date.now();
  const started = [];
  for (const [gid, b] of [...pending.entries()]) {
    if (!b.map.size) { pending.delete(gid); continue; }
    if (!shouldFlush(b, now) || flushInFlight.has(gid)) continue;
    flushPeopleMemory(gid, { ...opts, now }).catch(() => { /* 上面已兜底 */ });
    started.push(gid);
  }
  return started;
}

/** 测试用：看看缓冲区里攒了什么 */
export function peoplePending(gid) {
  const b = pending.get(String(gid));
  if (!b) return { count: 0, people: [] };
  return { count: b.count, firstAt: b.firstAt, people: [...b.map.values()].map((e) => ({ ...e, texts: [...e.texts] })) };
}
/** 测试用：清空缓冲区 */
export function clearPeoplePending(gid) {
  if (gid === undefined) pending.clear();
  else pending.delete(String(gid));
}

/**
 * 夜间整理用：把"当天聊过的人"并进档案（按群区分，绝不串群）
 * @param {object[]} lines 当天的原始日志对象（{t,uid,name,text,self}）
 * @returns {Promise<{ok:boolean, group?:string, total?:number, today?:number, usedModel?:boolean, path?:string, reason?:string}>}
 */
export async function mergeDayPeople(groupId, lines = [], opts = {}) {
  const gid = String(groupId ?? '');
  if (!/^\d{4,}$/.test(gid)) return { ok: false, reason: 'not-a-group' };
  const now = Number(opts.now) || Date.now();
  const skip = masterQqOf(opts);
  const byQq = new Map();
  for (const o of (Array.isArray(lines) ? lines : [])) {
    if (!o || typeof o !== 'object' || o.self) continue;     // 只记群友，不记她自己
    const q = String(o.uid ?? '').replace(/\D/g, '');
    if (!/^\d{4,}$/.test(q)) continue;
    if (skip && skip === q) continue;
    const body = usableText(o.text);
    if (!body) continue;
    const t = msOf(o.t);
    let e = byQq.get(q);
    if (!e) { e = { qq: q, name: String(o.name || q), ts: t, texts: [], replied: false }; byQq.set(q, e); }
    e.name = cell(o.name) || e.name || q;
    e.ts = Math.max(e.ts, t);
    e.texts.push(body);
    if (e.texts.length > KEY_SIZE) e.texts = e.texts.slice(-KEY_SIZE);
  }
  if (!byQq.size) return { ok: false, reason: 'no-people' };
  const entries = [...byQq.values()].sort((a, z) => z.ts - a.ts).slice(0, 40);
  const { points, usedModel } = await summarize(entries, opts);
  const merged = mergeEntries(gid, entries, points, { now });
  return { ok: true, group: gid, total: merged.total, today: entries.length, usedModel, path: merged.path };
}

/**
 * 夜间「记忆归档」（sleep.js 调）：**一次调用、两个独立字段、两类文件各写各的**。
 *   ① 每日群记忆 → groups/<群号>/daily_<日期>.md（＋群级长期记忆 group.md）
 *   ② 群友记忆   → groups/<群号>/<QQ>.md
 * @returns {Promise<{ok:boolean, group:string, dayKey:string, members:number, dailyEntries:number, ...}>}
 */
export async function archiveDayMemory(groupId, lines = [], opts = {}) {
  return archiveGroupMemory(groupId, lines, { masterQq: masterQqOf(opts), chat: opts.chat || chat, ...opts });
}

// ---------------- 注入提示词 ----------------
function renderPerson(p, maxPoints = PEOPLE_LIMITS.max_points) {
  // ★ 2026-10-05：印象排最前（"我对他这个人的判断"），后面才是具体要点
  const imp = String(p.impression || '').trim();
  const pts = (Array.isArray(p.points) ? p.points : []).filter((x) => String(x || '').trim() !== String(imp)).slice(-maxPoints).map(cell).filter(Boolean);
  if (!imp && !pts.length) return '';
  const head = `${cell(p.name) || p.qq}(${p.qq})：`;
  if (!imp) return head + pts.join('；');
  return head + `【印象】${cell(imp)}` + (pts.length ? `；${pts.join('；')}` : '');
}

/**
 * 【本群熟人备忘】这段正文：只放最近 maxDays 天活跃的前 maxPeople 人，总长 ≤ maxChars。
 * 超了就丢最不活跃的人（宁可少认几个，也不许把提示词撑爆）。
 * 注：这是"群友"单段的渲染；现在聊天提示词用的是 memoryDigest（群级+群友+全局三段 ≤900 字）。
 */
export function peopleMemoForPrompt(groupId, opts = {}) {
  const maxDays = num(opts.maxDays, PEOPLE_LIMITS.prompt_days);
  const maxPeople = Math.max(1, num(opts.maxPeople, PEOPLE_LIMITS.prompt_max_people));
  const maxChars = Math.max(60, num(opts.maxChars, PEOPLE_LIMITS.prompt_max_chars));
  const maxPoints = Math.max(1, num(opts.maxPoints, PEOPLE_LIMITS.prompt_max_points || 3));
  const now = Number(opts.now) || Date.now();
  const cutoff = now - maxDays * 86400000;
  const gid = String(groupId ?? '');
  const fresh = listMembers(gid, opts)
    .filter((m) => (Number(m.lastTs) || 0) >= cutoff && (Number(m.points) || 0) > 0)
    .sort((a, b) => b.lastTs - a.lastTs);
  const picked = [];
  for (const m of fresh.slice(0, maxPeople)) {
    const full = readMember(gid, m.qq, opts);
    const ents = full.entries || [];
    const imp = ents.find((e) => e.tag === '印象');          // ★ 2026-10-05：印象单独拎出来
    // 🗓 2026-10-11（爸爸："她对别人性格的评价好像只有一天，以前的记忆没算上"）：
    //   以前这里也是 `slice(-maxPoints)`＝只取最新的几条 → 活跃群友那几条全是今天的，
    //   她想起这个人就只有今天。改成跨天抽样（最新 2 条 + 更早的日子各一条，早先的带标记）。
    const person = {
      qq: m.qq, name: full.name || m.name,
      points: spreadMemberPoints(ents, maxPoints, { newest: 2 }).map((x) => (x.early ? `早先：${x.text}` : x.text)),
      impression: imp ? imp.text : '',
    };
    const line = renderPerson(person, maxPoints).slice(0, maxChars);
    if (!line) continue;
    const next = picked.length ? `${picked.join('\n')}\n${line}` : line;
    if (next.length > maxChars) {
      if (!picked.length) picked.push(line);   // 一个人都放不下时，至少留一个（已被截到上限）
      break;
    }
    picked.push(line);
  }
  return picked.join('\n').slice(0, maxChars);
}

// ---------------- 给面板/自检用的统一出口 ----------------
export { memoryDigest, listGroupIds, listMembers, readGroupMemory, readGlobalMemory, addGroupEntry, groupDir, groupMemoryPath, memberPath, memberIndexPath, personaDir, STORE_LIMITS, ensureMigrated, resetStoreCache };
// ① 每日群记忆 的读写口（面板/自检/其它模块都用这一套，别自己拼路径）
export { readDaily, writeDaily, listDailyDates, latestDaily, dailyPath, dayKeyOf, mergeDailyIntoGroup } from './memory_store.js';
