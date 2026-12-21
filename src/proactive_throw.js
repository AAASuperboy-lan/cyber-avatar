// 🎯 主动抛消息（2026-10-25 爸爸：「加个主动抛消息，单轮对话不超过20次」）
//
// 跟「主动戳一戳」的区别（爸爸 10-21 明确要过，别搞混）：
//   · 主动戳 = 先戳某人一下、紧接着开口（那个已被他关掉）
//   · 主动抛消息 = **不戳人**，她自己在一个合适的群里抛一句（接话题、抛新话题、分享刚看到的 B 站东西）
//
// 护栏（都是防刷屏的）：
//   · 睡着 / 静音 / 未值守 / 安静时段 → 一句都不抛
//   · 全局间隔 ≥ interval_minutes（默认 45 分钟）
//   · 一天最多 max_per_day 条（默认 8）
//   · 同一个群两次之间至少 group_gap_minutes（默认 90 分钟）
//   · 爸爸（大号）刚在群里说过话 → 不抛（不抢他的话）
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STATE = process.env.CYBER_AVATAR_THROW_STATE || join(ROOT, 'data', 'proactive_throw.json');

export const THROW_DEFAULTS = {
  enabled: true,
  interval_minutes: 45,
  max_per_day: 8,
  group_gap_minutes: 90,
  quiet_start: '00:30',        // 安静时段（本地时间），这段时间一句都不抛
  quiet_end: '08:00',
};

export function throwCfg(cfg = null) {
  const raw = (cfg && ((cfg.behavior && cfg.behavior.proactive_throw) || cfg.proactive_throw)) || {};
  const out = { ...THROW_DEFAULTS };
  for (const k of Object.keys(THROW_DEFAULTS)) {
    const v = raw[k];
    if (v === undefined || v === null || v === '') continue;
    out[k] = typeof THROW_DEFAULTS[k] === 'number' ? (Number.isFinite(Number(v)) ? Number(v) : THROW_DEFAULTS[k]) : v;
  }
  out.enabled = raw.enabled !== false;
  return out;
}

const dayKey = (t = Date.now()) => new Date(t).toLocaleDateString('sv-SE');
const hhmm = (t) => new Date(t).toLocaleTimeString('sv-SE', { hour12: false }).slice(0, 5);

function load() {
  try { return existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {}; } catch { return {}; }
}
function save(s) {
  try { mkdirSync(dirname(STATE), { recursive: true }); writeFileSync(STATE, JSON.stringify(s, null, 2) + '\n', 'utf8'); } catch { /* ignore */ }
}

export function readThrowState() { return load(); }
export function setThrowStateFile(p) { if (p) STATE_OVERRIDE = p; return STATE; }
let STATE_OVERRIDE = '';

/** 安静时段判断（支持跨午夜，例如 00:30→08:00） */
export function inQuietHours(c, now = Date.now()) {
  const a = String(c.quiet_start || '');
  const b = String(c.quiet_end || '');
  if (!/^\d\d:\d\d$/.test(a) || !/^\d\d:\d\d$/.test(b) || a === b) return false;
  const t = hhmm(now);
  return a < b ? (t >= a && t < b) : (t >= a || t < b);
}

/**
 * 现在能不能抛一条
 * @returns {{ok:boolean, why?:string, nextInMin?:number}}
 */
export function judgeThrow({ cfg = null, now = Date.now(), flags = {} } = {}) {
  const c = throwCfg(cfg);
  if (!c.enabled) return { ok: false, why: '抛消息开关关着' };
  if (flags.asleep) return { ok: false, why: '她睡着/小睡中' };
  if (flags.muted) return { ok: false, why: '静音中' };
  if (flags.active === false) return { ok: false, why: '未值守' };
  if (flags.inActiveWindow === false) return { ok: false, why: '不在活跃时段' };
  if (inQuietHours(c, now)) return { ok: false, why: `安静时段（${c.quiet_start}–${c.quiet_end}）` };
  const st = load();
  const today = dayKey(now);
  const used = st.dayKey === today ? Number(st.dayCount || 0) : 0;
  if (used >= c.max_per_day) return { ok: false, why: `今天已经抛了 ${used} 条（上限 ${c.max_per_day}）` };
  const gapMs = c.interval_minutes * 60000;
  const since = now - Number(st.lastAt || 0);
  if (st.lastAt && since < gapMs) return { ok: false, why: `刚抛过（${Math.round(since / 60000)} 分钟前）`, nextInMin: Math.ceil((gapMs - since) / 60000) };
  return { ok: true };
}

/** 这个群现在能不能抛（同群间隔） */
export function judgeThrowGroup({ cfg = null, gid = '', now = Date.now() } = {}) {
  const c = throwCfg(cfg);
  const st = load();
  const last = Number((st.groups || {})[gid] || 0);
  const gapMs = c.group_gap_minutes * 60000;
  if (last && now - last < gapMs) return { ok: false, why: `这个群 ${Math.round((now - last) / 60000)} 分钟前刚抛过` };
  return { ok: true };
}

/** 抛完记一笔 */
export function noteThrow(gid, now = Date.now()) {
  const st = load();
  const today = dayKey(now);
  const sameDay = st.dayKey === today;
  save({
    ...st,
    lastAt: now,
    dayKey: today,
    dayCount: sameDay ? Number(st.dayCount || 0) + 1 : 1,
    groups: { ...(st.groups || {}), [String(gid)]: now },
  });
}

export function describeThrow(cfg = null) {
  const c = throwCfg(cfg);
  const st = load();
  const today = dayKey();
  const used = st.dayKey === today ? Number(st.dayCount || 0) : 0;
  return `主动抛消息：${c.enabled ? '开' : '关'}，每 ${c.interval_minutes} 分钟最多一条、一天 ${used}/${c.max_per_day} 条，安静时段 ${c.quiet_start}–${c.quiet_end}`;
}
