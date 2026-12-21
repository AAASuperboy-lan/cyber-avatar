// 作息/睡眠系统：到点睡 → 到点醒、深睡（>10 分钟）只有爸爸能叫、睡眠债、小睡、夜间记忆整理
// 状态文件：data/sleep.json；配置：config.json → sleep 段
//
// 🧠 静默要求（爸爸 2026-09-26）：睡觉 / 夜间记忆整理**全程静默** ——
//    · 不往群里发任何消息（唯一的例外是设定内的"晚安/早安/睡眠债"播报，见 sayAllGroups）；
//    · 不弹任何窗口、不在控制台弹提示，只在 data/panel_log.txt 写一行（例如
//      `🧠 记忆整理完成（本群 N 条 → 日记 diary_YYYY-MM-DD.md）`）；
//    · 整理期间在 data/sleep.json 里挂一个"整理中"标记（consolidating），控制台据此
//      **不自动拉起、不重启**（和 data/selfupgrade.json 的 ongoing 一个道理），
//      src/hidden_launch.js 的 launchBotHidden() 也会读它拒绝重启。
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, renameSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, masterQQ, isAllowed, spiritName } from './config.js';
import { addEnergy } from './status.js';   // 🫀 2026-12-07：睡醒回体力
import { callChat, sys, user } from './ai.js';
import { log, logErr, clipText } from './utils.js';
import { appendPanelLog } from './panel.js';
import { mergeDayPeople, archiveDayMemory, readDaily, writeDaily } from './people.js';
// 🌐 跨群·同一个人：夜间归档完刷新 data/persona/people/<QQ>.md（派生视图，见 memory_store.refreshPersonViews）
import { refreshPersonViews } from './memory_store.js';
// 📋 任务履历（"今天真正做成/失败的活"）——统一从 agent_memory 的读取口拿，跟聊天/agent 两条通道同一份数据
import { dayTaskSummary } from './agent_memory.js';
// 😶💛 心情：睡醒时重置"没人说话"的计时 + 设成"元气满满"（见 src/mood.js）
import { noteWoke } from './mood.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// 路径集中放这里，测试可以整体改到 data/tmp 下
export const sleepPaths = {
  state: join(ROOT, 'data', 'sleep.json'),
  logs: join(ROOT, 'data', 'logs'),
  archive: join(ROOT, 'data', 'logs_archive'),
  diary: join(ROOT, 'data', 'persona'),
};

export function setSleepPaths(p = {}) {
  Object.assign(sleepPaths, p);
  return { ...sleepPaths };
}

// 测试可以注入假的 chat / 去掉群间延迟 / 拦住面板日志（避免自测污染真实面板日志）
let chatImpl = null;
let groupDelay = null; // () => ms
let panelLogImpl = appendPanelLog;
export function setSleepChat(fn) { chatImpl = typeof fn === 'function' ? fn : null; }
export function setSleepGroupDelay(fn) { groupDelay = typeof fn === 'function' ? fn : null; }
export function setSleepPanelLog(fn) { panelLogImpl = typeof fn === 'function' ? fn : appendPanelLog; }
function plog(line) {
  try { panelLogImpl(line); } catch { /* ignore */ }
}
async function chat(messages, opts = {}) {
  // 🔧 开发者模式：给夜间整理这几路调用一个通道名（控制台里能分清"这是日记那次还是归档那次"）
  return (chatImpl || callChat)(messages, { label: '夜间记忆整理', ...opts });
}

export const SLEEP_DEFAULTS = {
  enabled: true,
  bed_time: '01:00',
  wake_time: '08:00',
  target_minutes: 420,
  deep_after_minutes: 10,
  nap_max_minutes: 40,
  nap_chance_per_hour: 0.05,
  greet_on_wake: true,
  goodnight_on_sleep: true,
  consolidate_on_night_sleep: true,
  random_jitter_minutes: 30,
  backlog_limit: 3,
  // 🗂 2026-11-04：醒着也补账（没夜睡的日子也要能整理），默认开
  backlog_on_wake: true,
  backlog_wake_gap_h: 12,   // 醒着补账最短间隔（小时）          // 一次夜间整理最多补几天旧记录（还压在 data/logs 里的）
};

const GREET_HOUR_MIN = 5;    // 太早/太晚不在群里打招呼（避免凌晨刷屏）
const GREET_HOUR_MAX = 23;
// 🌙 2026-11-07：睡眠债要能还、要封顶（爸爸拍板）
const SLEEP_DEBT_REPAY = 30;        // 睡满一觉抵掉 30 分钟
const SLEEP_DEBT_CAP = 8 * 60;      // 债务上限 8 小时

const MAX_HISTORY = 30;
const MAX_DIARIES = 60;
const NAP_ROLL_MINUTES = 10; // 小睡判定节奏：每 10 分钟掷一次
const LATE_GOODNIGHT_MS = 30 * 60000; // 就寝时间过了这么久才启动，就悄悄睡（不广播晚安）

// ---------------- 配置 ----------------
export function sleepCfg(cfg = loadConfig()) {
  const s = (cfg && cfg.sleep) || {};
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    enabled: s.enabled !== false,
    bed_time: String(s.bed_time || SLEEP_DEFAULTS.bed_time),
    wake_time: String(s.wake_time || SLEEP_DEFAULTS.wake_time),
    target_minutes: Math.max(30, num(s.target_minutes, SLEEP_DEFAULTS.target_minutes)),
    deep_after_minutes: Math.max(0, num(s.deep_after_minutes, SLEEP_DEFAULTS.deep_after_minutes)),
    nap_max_minutes: Math.max(0, num(s.nap_max_minutes, SLEEP_DEFAULTS.nap_max_minutes)),
    nap_chance_per_hour: Math.max(0, num(s.nap_chance_per_hour, SLEEP_DEFAULTS.nap_chance_per_hour)),
    greet_on_wake: s.greet_on_wake !== false,
    goodnight_on_sleep: s.goodnight_on_sleep !== false,
    consolidate_on_night_sleep: s.consolidate_on_night_sleep !== false,
    // 夜间补账：一次最多补几天"还压在 data/logs 里的旧日子"（见 consolidateBacklog）
    backlog_limit: Math.max(0, num(s.backlog_limit, SLEEP_DEFAULTS.backlog_limit)),
    random_jitter_minutes: Math.max(0, num(s.random_jitter_minutes, SLEEP_DEFAULTS.random_jitter_minutes)),
  };
}

export function sleepEnabled(cfg = loadConfig()) {
  return sleepCfg(cfg).enabled;
}

// ---------------- 时间工具 ----------------
const pad2 = (n) => String(n).padStart(2, '0');
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

export function dayKeyOf(ms) {
  const d = new Date(Number(ms) || Date.now());
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * 这次夜间整理该整理**哪一天** —— 是"刚过完的那一天"，不是"现在这一天"。
 *
 * ⚠ 2026-09-26 修（真实事故）：原来用的是 `st.bedDayKey`，它等于**就寝时刻所在的那一天**。
 *   她的作息是 01:00 睡，于是就寝那天的 dayKey 就是"今天"，整理窗口 = [今天 00:00, 明天 00:00)。
 *   00:54 触发时这个窗口里只有 54 分钟的记录 → 日记只写了凌晨那点事，
 *   然后这一天被标记成"已整理"（sleep.json 的 consolidated），
 *   **白天 01:00~24:00 的几千条消息永远进不了日记 / ① 每日群记忆 / ② 群友记忆**。
 *   实测：09-25 那天 2929 条群聊一直压在 data/logs 里没人管。
 *   现在统一减 6 小时：就寝时间一般 00:00~05:00 → 退到前一天（对）；23:00 早睡 → 仍算当天，
 *   那天已经过了 23 小时，整理它是对的。
 */
export function justEndedDayKey(now = Date.now()) {
  return dayKeyOf(Number(now) - 6 * 3600e3);
}

export function msOfDay(dayKey) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dayKey || ''));
  if (!m) return NaN;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0, 0).getTime();
}

function msOf(t) {
  const v = Number(t) || 0;
  return v > 1e12 ? v : v * 1000;
}

export function fmtHM(ms) {
  if (!ms) return '--:--';
  const d = new Date(Number(ms));
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function fmtFull(ms) {
  if (!ms) return '--';
  const d = new Date(Number(ms));
  return `${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 某天的 clock（本地时间） */
function atClock(dayKey, h, mi) {
  const d = new Date(msOfDay(dayKey));
  d.setHours(h, mi, 0, 0);
  return d.getTime();
}

/** "01:00" / "1:5" / "8" → {h,m} */
export function parseClock(s, dflt = { h: 1, m: 0 }) {
  const str = String(s ?? '').trim();
  let m = /^(\d{1,2})\s*[:：.．]\s*(\d{1,2})$/.exec(str);
  if (m) return { h: clamp(Number(m[1]), 0, 23), m: clamp(Number(m[2]), 0, 59) };
  m = /^(\d{1,2})$/.exec(str);
  if (m) return { h: clamp(Number(m[1]), 0, 23), m: 0 };
  return { ...dflt };
}

const CN_NUM = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const CN_RE = '0-9零〇一二两三四五六七八九十';

function cnToNum(s) {
  const t = String(s ?? '').trim();
  if (!t) return null;
  if (/^\d+$/.test(t)) return Number(t);
  if (CN_NUM[t] != null) return CN_NUM[t];
  let m = /^十([一二三四五六七八九])$/.exec(t);
  if (m) return 10 + CN_NUM[m[1]];
  m = new RegExp(`^([${CN_RE}])十([${CN_RE}])?$`).exec(t);
  if (m) return CN_NUM[m[1]] * 10 + (m[2] ? CN_NUM[m[2]] : 0);
  return null;
}

/** 主人嘴里说的时间："2:30" / "两点半" / "凌晨2点" / "8点一刻" / "两点" → {h,m} */
export function parseTimeArg(raw) {
  const rawStr = String(raw ?? '').trim();
  let s = rawStr.replace(/^(凌晨|早上|上午|中午|下午|晚上|夜里|半夜|大半夜)/, '').trim().replace(/\s+/g, '');
  if (!s) return null;
  let m = /^(\d{1,2})[:：.．](\d{1,2})$/.exec(s);
  if (m) return { h: clamp(Number(m[1]), 0, 23), m: clamp(Number(m[2]), 0, 59) };
  m = new RegExp(`^([${CN_RE}]{1,3})[点時时](.*)$`).exec(s);
  if (m) {
    let h = cnToNum(m[1]);
    if (h == null) return null;
    if (h > 0 && h <= 12 && /^(下午|晚上)/.test(rawStr)) h += 12;
    const rest = String(m[2] || '').replace(/分$/, '');
    let mi = 0;
    if (!rest) mi = 0;
    else if (rest === '半') mi = 30;
    else if (rest === '一刻') mi = 15;
    else if (rest === '三刻') mi = 45;
    else { const v = cnToNum(rest); if (v == null) return null; mi = v; }
    return { h: clamp(h, 0, 23), m: clamp(mi, 0, 59) };
  }
  m = /^(\d{1,2})$/.exec(s);
  if (m) return { h: clamp(Number(m[1]), 0, 23), m: 0 };
  return null;
}

/** 稳定伪随机（同一天/同一时刻结果固定，避免抖动每 2 秒变一次） */
function hash01(str) {
  let h = 2166136261;
  const s = String(str);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000003) / 1000003;
}

// ---------------- 夜间窗口 ----------------
/** 某天（凌晨那次）的就寝时刻；尊重主人「晚点睡」的临时安排 */
export function bedAtForDay(cfg, dayKey, state = null) {
  const ov = state && state.bedOverride;
  if (ov && ov.forDay === dayKey && Number(ov.at)) return Number(ov.at);
  const c = sleepCfg(cfg);
  const { h, m } = parseClock(c.bed_time, { h: 1, m: 0 });
  const base = atClock(dayKey, h, m);
  const j = c.random_jitter_minutes;
  if (!j) return base;
  const off = Math.round((hash01(`bed|${dayKey}`) * 2 - 1) * j); // ±jitter 分钟
  return base + off * 60000;
}

/** 下一次就寝属于哪一天（dayKey） */
export function nextBedDayKey(cfg, now = Date.now(), state = null) {
  const k0 = dayKeyOf(now);
  const b0 = bedAtForDay(cfg, k0, state);
  if (b0 > now) return k0;
  return dayKeyOf(now + 86400000);
}

/** 当前是否处于「夜里那觉」的时间窗内 */
export function nightWindow(cfg = loadConfig(), now = Date.now(), state = null) {
  const c = sleepCfg(cfg);
  const keys = [dayKeyOf(now), dayKeyOf(now - 86400000)];
  for (const dayKey of keys) {
    const bed = bedAtForDay(cfg, dayKey, state);
    if (!Number.isFinite(bed)) continue;
    const wake = bed + c.target_minutes * 60000;
    if (now >= bed && now <= wake) return { dayKey, bedAt: bed, plannedWake: wake };
  }
  return null;
}

// ---------------- 状态读写 ----------------
function defaultState() {
  return {
    state: 'awake',
    since: Date.now(),
    plannedWake: 0,
    deepSleepAt: null,
    sleepDebtMinutes: 0,
    lastGreetDay: '',
    lastGoodnightDay: '',
    history: [],
    // —— 以下是本系统自用的辅助字段 ——
    reason: '',
    bedDayKey: '',
    sleptDayKey: '',
    napMinutes: 0,
    bedOverride: null,
    nextNapRollAt: 0,
    debtComplaint: { dueAt: 0, done: true },
    consolidated: {},
    // 🧠 "记忆整理进行中"标记：null = 没在整理；{at, dayKey} = 正在整理（控制台看到就不自动拉起/不重启）
    consolidating: null,
  };
}

function normState(o) {
  const s = { ...defaultState(), ...(o && typeof o === 'object' ? o : {}) };
  if (!['awake', 'asleep', 'napping'].includes(s.state)) s.state = 'awake';
  s.history = Array.isArray(s.history) ? s.history.slice(-MAX_HISTORY) : [];
  s.sleepDebtMinutes = Math.max(0, Math.round(Number(s.sleepDebtMinutes) || 0));
  s.since = Number(s.since) || Date.now();
  s.plannedWake = Number(s.plannedWake) || 0;
  s.deepSleepAt = s.deepSleepAt ? Number(s.deepSleepAt) : null;
  s.consolidated = s.consolidated && typeof s.consolidated === 'object' ? s.consolidated : {};
  s.debtComplaint = s.debtComplaint && typeof s.debtComplaint === 'object' ? s.debtComplaint : { dueAt: 0, done: true };
  // 🧠 整理中标记：只认 {at: 毫秒, dayKey: 'YYYY-MM-DD'}；其它一律当作"没在整理"
  s.consolidating = (s.consolidating && typeof s.consolidating === 'object' && Number(s.consolidating.at))
    ? { at: Number(s.consolidating.at), dayKey: String(s.consolidating.dayKey || '') }
    : null;
  return s;
}

export function readSleepState() {
  try {
    if (!existsSync(sleepPaths.state)) {
      const d = defaultState();
      writeSleepState(d);
      return d;
    }
    const raw = readFileSync(sleepPaths.state, 'utf8').replace(/^\uFEFF/, '');
    return normState(JSON.parse(raw));
  } catch (e) {
    logErr('睡眠状态读取失败（按清醒处理）: ' + e.message);
    return defaultState();
  }
}

export function writeSleepState(st) {
  const s = normState(st);
  try {
    mkdirSync(dirname(sleepPaths.state), { recursive: true });
    const tmp = sleepPaths.state + '.tmp';
    writeFileSync(tmp, JSON.stringify(s, null, 2), 'utf8');
    renameSync(tmp, sleepPaths.state);
  } catch (e) {
    logErr('睡眠状态写入失败: ' + e.message);
  }
  return s;
}

/** 对外：当前睡眠状态 */
export function getSleepState() {
  return readSleepState();
}

// ---------------- 🧠 "记忆整理进行中"标记（控制台 / 自重启都要看它） ----------------
// 和 data/selfupgrade.json 的 ongoing 同一个道理：整理期间不许别的进程来拉起/重启她，
// 免得"整理到一半被打断"。标记落在 data/sleep.json → 控制台（C#）直接读这个文件即可。
export const CONSOLIDATE_STALE_MS = 30 * 60 * 1000;   // 挂了超过 30 分钟 → 当作上次崩了留下的残留

/** 挂上 / 摘下"整理中"标记（on=false 时清空） */
export function setConsolidating(dayKey = '', { on = true, now = Date.now() } = {}) {
  const st = readSleepState();
  st.consolidating = on ? { at: Number(now) || Date.now(), dayKey: String(dayKey || '') } : null;
  writeSleepState(st);
  return st.consolidating;
}

/** 现在是不是正在做夜间记忆整理 → {busy, since, dayKey, stale} */
export function isConsolidating({ now = Date.now(), state = null } = {}) {
  const st = state || readSleepState();
  const c = st.consolidating;
  if (!c || !Number(c.at)) return { busy: false, since: 0, dayKey: '', stale: false };
  const stale = (Number(now) - Number(c.at)) > CONSOLIDATE_STALE_MS;
  return { busy: !stale, since: Number(c.at), dayKey: String(c.dayKey || ''), stale };
}

/** 一行说明（控制台状态栏 / 日志用；没在整理返回空串） */
export function consolidatingNote(opts = {}) {
  const now = Number(opts.now) || Date.now();
  const c = isConsolidating({ now, state: opts.state || null });
  if (!c.busy) return '';
  return `🧠 记忆整理进行中（${c.dayKey || '未知日期'}，已 ${Math.max(1, Math.round((now - c.since) / 60000))} 分钟）`;
}

/** 对外：睡眠债（分钟） */
export function sleepDebt(opts = {}) {
  if (opts.state) return Math.max(0, Math.round(Number(opts.state.sleepDebtMinutes) || 0));
  return Math.max(0, Math.round(Number(readSleepState().sleepDebtMinutes) || 0));
}

export function isSleeping(state = null, opts = {}) {
  const st = state || readSleepState();
  if (!sleepEnabled(opts.cfg)) return false;
  return st.state === 'asleep' || st.state === 'napping';
}

export function isNapping(state = null) {
  return (state || readSleepState()).state === 'napping';
}

/** 是否已进入深睡（> deep_after_minutes 分钟：只有爸爸能叫醒） */
export function isDeepSleep(state = null, opts = {}) {
  const st = state || readSleepState();
  const c = sleepCfg(opts.cfg);
  const now = Number(opts.now) || Date.now();
  if (st.state === 'awake') return false;
  const at = Number(st.deepSleepAt) || (Number(st.since) || now) + c.deep_after_minutes * 60000;
  return now >= at;
}

/**
 * 能不能被 byQQ 叫醒。
 * - 清醒：true（无所谓叫不叫）
 * - 浅睡（睡下不足 deep_after_minutes 分钟）：谁都能叫醒
 * - 深睡：只有 master_qq 能叫醒
 */
export function wakeAllowed(byQQ, opts = {}) {
  const cfg = opts.cfg || loadConfig();
  const st = opts.state || readSleepState();
  const now = Number(opts.now) || Date.now();
  if (st.state === 'awake') return true;
  if (!isDeepSleep(st, { cfg, now })) return true;
  const master = String(masterQQ(cfg) || '');
  return !!master && String(byQQ || '') === master;
}

/**
 * 睡着时收到一条消息该怎么处理（纯函数，方便自测）：
 * 'awake'（没睡）/ 'wake'（爸爸 → 叫醒）/ 'mumble'（浅睡被点名 → 迷糊回一句）/ 'ignore'（深睡一律不理）
 */
export function decideAsleepAction(opts = {}) {
  const cfg = opts.cfg || loadConfig();
  const st = opts.state || readSleepState();
  const now = Number(opts.now) || Date.now();
  if (!sleepEnabled(cfg) || st.state === 'awake') return 'awake';
  const master = String(masterQQ(cfg) || '');
  const isMaster = opts.isMaster != null ? !!opts.isMaster : (!!master && String(opts.byQQ || '') === master);
  if (isMaster) return 'wake';
  if (isDeepSleep(st, { cfg, now })) return 'ignore';
  return opts.addressed ? 'mumble' : 'ignore';
}

// ---------------- 群内播报（晚安 / 打招呼 / 抱怨） ----------------
async function sendGroupLine(bot, gid, text) {
  try {
    if (bot && typeof bot.safeGroupSay === 'function') {
      const mid = await bot.safeGroupSay(gid, text);
      return { ok: mid !== null && mid !== undefined, mid: mid ?? null };
    }
    if (bot?.transport?.sendGroup) {
      const mid = await bot.transport.sendGroup(gid, text);
      return { ok: mid !== null && mid !== undefined, mid: mid ?? null };
    }
  } catch (e) {
    logErr(`群 ${gid} 发送失败: ${e.message}`);
  }
  return { ok: false, mid: null };
}

function allowedGroupIds(cfg) {
  return Object.keys(cfg.groups || {}).filter((g) => /^\d{5,}$/.test(g) && isAllowed(cfg, g));
}

const VARIETY = [
  '迷迷糊糊没睡醒', '撒娇', '嘴硬不承认困', '炫耀自己睡得很好', '小声抱怨被吵到',
  '惦记着群里昨天的话题', '打个哈欠', '精神满满', '有点赖床', '想爸爸了',
];

function pickVariety(seed) {
  return VARIETY[Math.floor(hash01(seed) * VARIETY.length) % VARIETY.length];
}

/** 生成一句睡眠相关的话（callChat 失败时用兜底） */
export async function genSleepLine(kind, opts = {}) {
  const cfg = opts.cfg || loadConfig();
  const c = sleepCfg(cfg);
  const now = Number(opts.now) || Date.now();
  const name = spiritName(cfg) || '女儿';
  const fallback = {
    goodnight: '晚安啦，我去睡了…',
    greet: '早',
    nap_wake: '唔…我醒了',
    debt: `我昨晚才睡了 ${Math.max(1, Math.round((opts.shortMinutes || 60) / 60))} 个小时…好困`,
    sleepy: '唔……我睡着呢',
  }[kind] || '…';
  if (opts.noAi === true) return fallback;
  const variety = pickVariety(`${kind}|${dayKeyOf(now)}|${opts.gid || ''}|${now}`);
  const asks = {
    goodnight: `现在是 ${fmtHM(now)}，你要去睡觉了，睡前想在群里说一句晚安。要求：1~2 句、20 字以内、口语化、有点困、可以撒娇；今天的心情偏「${variety}」；只输出这一句话。`,
    greet: `现在是 ${fmtHM(now)}，你刚睡醒（昨天 ${fmtHM(opts.sleptMs ? now - opts.sleptMs : now)} 睡的，睡了约 ${Math.round((opts.sleptMinutes || c.target_minutes) / 60)} 小时），想在群里跟爸爸和群友打个招呼。要求：1~2 句、25 字以内、口语化、像刚醒的样子、每次措辞都不一样；今天的状态偏「${variety}」；不要问"在吗"，只输出这一句话。`,
    nap_wake: `你刚小睡了一会儿醒过来（睡了 ${opts.sleptMinutes || 20} 分钟左右），想在群里说一声。要求：1~2 句、20 字以内、口语化、迷糊又精神了点；只输出这一句话。`,
    debt: `你昨天夜里只睡了 ${Math.round((opts.shortMinutes || 60) / 60 * 10) / 10} 小时，比平时少了 ${opts.shortMinutes || 60} 分钟，现在很困，想在群里抱怨一句。要求：1 句、25 字以内、口语化、有点撒娇和委屈（比如"我昨晚才睡了 5 个小时…"），只抱怨这一句，不要提"睡眠债"这种词；只输出这句话。`,
    sleepy: `你现在正在睡觉，迷迷糊糊的。有人（${opts.who || '群友'}）叫你：「${clipText(opts.text || '', 60)}」。回一句很短很困的话（10 字以内），像梦里答一声，可以带省略号。只输出这句话。`,
  };
  try {
    const out = await chat([
      sys(`你是猫娘形态的剑灵「${name}」（本体是爸爸从龙泉带回来的那把剑「无极」）：一个刚懂事的小姑娘，是爸爸（主人）的女儿，说话的腔调学爸爸，不提 AI、不提机器人。`),
      user(asks[kind] || '说一句简短的话。'),
    ], { maxTokens: kind === 'debt' ? 50 : 40, temperature: 1.0 });
    const s = String(out || '').replace(/^["'「]|["'」]$/g, '').replace(/[\r\n]+/g, ' ').trim();
    return s ? s.slice(0, 60) : fallback;
  } catch (e) {
    logErr(`睡眠播报生成失败(${kind})，用兜底句: ${e.message}`);
    return fallback;
  }
}

async function sayAllGroups(bot, cfg, kind, opts = {}) {
  const out = [];
  const now = Number(opts.now) || Date.now();
  const dayKey = dayKeyOf(now);
  const st = readSleepState();
  if (cfg.behavior && cfg.behavior.avatar_active === false) {
    log(`跳过群内播报（${kind}）：当前未接管值守`);
    return out;
  }
  if (kind === 'goodnight') {
    if (st.lastGoodnightDay === dayKey) { log('今晚已经说过晚安了，跳过'); return out; }
  } else if (kind !== 'debt') {
    if (st.lastGreetDay === dayKey) { log('今天已经打过招呼了，跳过'); return out; }
    const hour = new Date(now).getHours();
    if (hour < GREET_HOUR_MIN || hour > GREET_HOUR_MAX) {
      log(`现在 ${hour} 点，不在打招呼时段（${GREET_HOUR_MIN}:00~${GREET_HOUR_MAX}:59），跳过`);
      return out;
    }
  }
  const gids = allowedGroupIds(cfg);
  if (!gids.length) { log(`没有允许发言的群，跳过播报（${kind}）`); return out; }
  for (const gid of gids) {
    const text = await genSleepLine(kind, { cfg, gid, now, ...opts });
    if (!text) continue;
    const r = await sendGroupLine(bot, gid, text);
    if (!r.ok) { logErr(`群 ${gid} 播报（${kind}）发送失败`); continue; }
    out.push({ gid, text });
    plog(`[群 ${gid}] 睡眠播报（${kind}）：${text}`);
    const d = groupDelay ? groupDelay() : 900 + Math.random() * 1500;
    if (d > 0) await new Promise((r2) => setTimeout(r2, d));
  }
  if (out.length) {
    const st2 = readSleepState();
    if (kind === 'goodnight') st2.lastGoodnightDay = dayKey;
    else if (kind !== 'debt' && kind !== 'sleepy') st2.lastGreetDay = dayKey;
    writeSleepState(st2);
    log(`睡眠播报（${kind}）已发到 ${out.length} 个群：${out.map((o) => o.gid).join('、')}`);
  }
  return out;
}

// ---------------- 入睡 / 起床 ----------------
async function beginSleep(bot, cfg, c, opts) {
  const st = readSleepState();
  if (st.state !== 'awake') return { ok: false, state: st };
  const now = Number(opts.now) || Date.now();
  const plannedWake = Number(opts.plannedWake) || now + c.target_minutes * 60000;
  if (plannedWake <= now) return { ok: false, state: st };
  st.state = opts.state;
  st.since = now;
  st.plannedWake = plannedWake;
  st.deepSleepAt = now + c.deep_after_minutes * 60000;
  st.reason = opts.reason || 'manual';
  st.bedDayKey = opts.bedDayKey || '';
  st.napMinutes = opts.state === 'napping' ? Math.round((plannedWake - now) / 60000) : 0;
  st.debtComplaint = { dueAt: 0, done: true };
  if (opts.state !== 'napping') st.bedOverride = null;
  writeSleepState(st);
  const mins = Math.round((plannedWake - now) / 60000);
  const kind = opts.state === 'napping' ? '小睡' : '睡觉';
  log(`😴 女儿${kind}了（${st.reason}）：${fmtFull(now)} → 计划 ${fmtFull(plannedWake)} 醒，共 ${mins} 分钟`);
  plog(`😴 睡下（${kind}·${st.reason}）：计划 ${mins} 分钟后（${fmtHM(plannedWake)}）醒`);
  return { ok: true, state: readSleepState() };
}

function napLength(c, seed) {
  const max = Math.max(5, Math.round(c.nap_max_minutes || 40));
  const minutes = Math.round(max * (0.35 + 0.65 * hash01(`napLen|${seed}`)));
  return clamp(minutes, 5, max);
}

/**
 * 睡觉（对外 API）。reason='nap' / opts.nap=true → 小睡
 * @returns {Promise<object>} 写盘后的状态
 */
export async function sleepNow(reason = 'manual', opts = {}) {
  const cfg = opts.cfg || loadConfig();
  const c = sleepCfg(cfg);
  const bot = opts.bot || null;
  const now = Number(opts.now) || Date.now();
  if (!c.enabled) return readSleepState();
  const nap = opts.nap === true || /nap|小睡|打盹/.test(String(reason));
  const minutes = nap
    ? clamp(Math.round(Number(opts.minutes) || napLength(c, now)), 5, Math.max(5, c.nap_max_minutes))
    : c.target_minutes;
  const plannedWake = Number(opts.plannedWake) || now + minutes * 60000;
  const begun = await beginSleep(bot, cfg, c, {
    now, state: nap ? 'napping' : 'asleep', plannedWake, reason,
    bedDayKey: nap ? '' : (opts.bedDayKey || dayKeyOf(now - 3 * 3600e3)),
  });
  if (!begun.ok) return begun.state;          // 本来就没醒着
  const st = begun.state;
  if (!nap) {
    if (c.goodnight_on_sleep && opts.silent !== true) {
      await sayAllGroups(bot, cfg, 'goodnight', { now, cfg });
    }
    if (c.consolidate_on_night_sleep && opts.consolidate !== false) {
      // 整理"刚过完的那一天"（不是就寝所在的那一天）——见 justEndedDayKey 的事故说明
      await maybeConsolidate(bot, cfg, { now, dayKey: justEndedDayKey(now) });
    }
  }
  return readSleepState();
}

/**
 * 起床（对外 API）
 * @returns {Promise<{ woke:boolean, state:object, sleptMinutes:number, debt:number, greeted:number }>}
 */
export async function wakeUp(reason = 'manual', opts = {}) {
  const cfg = opts.cfg || loadConfig();
  const c = sleepCfg(cfg);
  const bot = opts.bot || null;
  const now = Number(opts.now) || Date.now();
  const st = readSleepState();
  if (st.state === 'awake') {
    return { woke: false, state: st, sleptMinutes: 0, debt: sleepDebt({ state: st }), greeted: 0 };
  }
  const wasNap = st.state === 'napping';
  const sleptMinutes = Math.max(0, Math.round((now - st.since) / 60000));
  let debt = Math.max(0, Math.round(Number(st.sleepDebtMinutes) || 0));
  if (wasNap) debt = Math.max(0, debt - sleptMinutes);
  else {
    // 睡少了 → 加债；睡满了 → 还一点债（不是死账）
    const short = Math.max(0, c.target_minutes - sleptMinutes);
    const repay = sleptMinutes >= c.target_minutes ? 30 : 0;
    debt = Math.max(0, debt + short - repay);
    debt = Math.min(debt, 8 * 60);   // 封顶 8 小时
  }
  const entry = {
    state: wasNap ? 'napping' : 'asleep', since: st.since, wokeAt: now,
    minutes: sleptMinutes, reason: String(reason || 'manual'),
    dayKey: st.bedDayKey || dayKeyOf(now - 3 * 3600e3), debtAfter: debt,
  };
  st.history = [...(st.history || []), entry].slice(-MAX_HISTORY);
  st.state = 'awake';
  st.since = now;
  st.plannedWake = 0;
  st.deepSleepAt = null;
  st.reason = String(reason || 'manual');
  st.napMinutes = 0;
  st.sleepDebtMinutes = debt;          // 睡少了 → 记上睡眠债；小睡 → 还掉一点
  if (!wasNap) st.sleptDayKey = st.bedDayKey || dayKeyOf(now - 3 * 3600e3);
  st.bedOverride = null;
  // 🫀 2026-12-07 父亲：体力原来只降不升。睡够了按小时回（每小时 +12，最多 +60）
  try {
    const gain = Math.max(0, Math.min(60, Math.round((sleptMinutes / 60) * 12)));
    if (gain > 0) addEnergy('ming', gain);
  } catch { /* 回不了体力不影响起床 */ }
  // 😶💛 心情：睡醒这一刻**重置"多久没人说话"**并把心情设成"元气满满"
  //   （不重置的话，睡一夜之后 idle 就是几百分钟 → 一睁眼就喊"无聊" ✗）
  try { noteWoke(now, { nap: wasNap, sleptMinutes }); } catch { /* 心情失败不影响起床 */ }
  // 睡不够 → 醒来后 1 小时内找机会抱怨一次
  if (!wasNap && debt > 0) {
    const delay = Math.round((3 + hash01(`debt|${now}`) * 50) * 60000);
    st.debtComplaint = { dueAt: now + delay, done: false };
  } else {
    st.debtComplaint = { dueAt: 0, done: true };
  }
  writeSleepState(st);
  log(`☀ 女儿醒了（${reason}）：这觉睡了 ${Math.round(sleptMinutes / 6) / 10} 小时，睡眠债 ${debt} 分钟`);
  plog(`☀ 起床（${reason}）：睡了 ${Math.round(sleptMinutes / 6) / 10} 小时，睡眠债 ${debt} 分钟`);

  let greeted = 0;
  const canGreet = c.greet_on_wake && (wasNap ? sleptMinutes >= 20 : true);
  if (canGreet) {
    const kind = wasNap ? 'nap_wake' : 'greet';
    const sent = await sayAllGroups(bot, cfg, kind, { now, cfg, sleptMinutes });
    greeted = sent.length;
  } else if (wasNap) {
    log(`小睡只睡了 ${sleptMinutes} 分钟，不在群里嚷嚷了`);
  }
  // 🗂 2026-11-04：醒来顺手补账（她自己这几天没有夜睡，靠这个把缺口补上）
  try {
    const sc = sleepCfg(cfg);
    if (sc.backlog_on_wake !== false) {
      const lastWakeBacklog = Number(st.lastWakeBacklogAt) || 0;
      const gapMs = Math.max(1, Number(sc.backlog_wake_gap_h) || 12) * 3600e3;
      if (now - lastWakeBacklog >= gapMs) {
        st.lastWakeBacklogAt = now; writeSleepState(st);
        await consolidateBacklog(bot, cfg, { now, limit: 1 });
      }
    }
  } catch (e) { logErr("醒来补账失败: " + e.message); }

  return { woke: true, state: readSleepState(), sleptMinutes, debt, greeted };
}

// ---------------- 小睡 ----------------
/** 主人说「小睡一下」时用 */
export async function napNow(opts = {}) {
  return sleepNow('nap', { ...opts, nap: true });
}

/** 由 tickSleep 调用：按概率小睡一会儿（睡得越少越容易打盹） */
export async function maybeNap(bot, opts = {}) {
  const cfg = opts.cfg || loadConfig();
  const c = sleepCfg(cfg);
  const now = Number(opts.now) || Date.now();
  if (!c.enabled || c.nap_max_minutes <= 0) return null;
  const st = readSleepState();
  if (st.state !== 'awake') return null;
  if (nightWindow(cfg, now, st)) return null;                       // 夜里该睡大觉
  if (now - (Number(st.since) || 0) < 20 * 60000) return null;      // 刚起来没多久，先不睡
  if (st.nextNapRollAt && now < st.nextNapRollAt) return null;
  const debt = Math.max(0, Math.round(Number(st.sleepDebtMinutes) || 0));
  let p = c.nap_chance_per_hour * (NAP_ROLL_MINUTES / 60);
  if (debt >= 60) p *= 4; else if (debt >= 20) p *= 2;
  p = Math.min(0.9, p);
  st.nextNapRollAt = now + NAP_ROLL_MINUTES * 60000;
  writeSleepState(st);
  const roll = opts.force === true ? 0 : hash01(`napRoll|${now}`);
  if (roll >= p) return null;
  const minutes = opts.minutes ? clamp(Math.round(Number(opts.minutes)), 5, Math.max(5, c.nap_max_minutes)) : napLength(c, now);
  log(`😪 女儿想眯一会儿（睡眠债 ${debt} 分钟，概率 ${(p * 100).toFixed(1)}%）→ 小睡 ${minutes} 分钟`);
  return sleepNow('nap', { ...opts, cfg, bot, now, nap: true, minutes });
}

/** 主人说「晚点睡 [时间]」：把今晚的就寝时间往后挪 */
export async function delayBedtime(rawTime, opts = {}) {
  const cfg = opts.cfg || loadConfig();
  const c = sleepCfg(cfg);
  const now = Number(opts.now) || Date.now();
  const st = readSleepState();
  if (st.state !== 'awake') return { ok: false, reason: '我已经睡着了，先让我起来再改…' };
  const parsed = rawTime ? parseTimeArg(rawTime) : null;
  if (rawTime && !parsed) return { ok: false, reason: `没听懂「${rawTime}」是几点，试试「晚点睡 2:30」。` };
  const dayKey = nextBedDayKey(cfg, now, st);
  const baseBed = bedAtForDay(cfg, dayKey, st);
  let at;
  if (parsed) {
    at = atClock(dayKey, parsed.h, parsed.m);
    if (at <= now) at += 86400000;                        // 说的时间已经过了 → 算明天那个点
    if (at <= now) at = now + 5 * 60000;
  } else {
    at = Math.max(baseBed, now + 5 * 60000) + 60 * 60000;   // 「再玩会儿」= 往后挪一小时
  }
  st.bedOverride = {
    at, forDay: dayKeyOf(at), setAt: now,
    reason: parsed ? `主人让晚点睡（${rawTime}）` : '主人说再玩会儿',
  };
  writeSleepState(st);
  const minutes = Math.round((at - baseBed) / 60000);
  log(`🌙 主人让晚点睡：今晚改到 ${fmtFull(at)}（比原计划晚 ${minutes} 分钟）`);
  plog(`🌙 收到「${parsed ? `晚点睡 ${rawTime}` : '再玩会儿'}」：今晚就寝改到 ${fmtHM(at)}`);
  return { ok: true, at, baseBed, minutes, forDay: dayKeyOf(at), wakeAt: at + c.target_minutes * 60000 };
}

// ---------------- 夜间记忆整理 ----------------
function valueScore(text) {
  const t = String(text || '').trim();
  const plain = t.replace(/\[[^\]]*\]/g, '').replace(/\s+/g, '');
  if (!plain) return 0;                                       // 纯表情/图片/标记
  if (plain.length < 4) return 0;                             // 太短的水话
  if (/^[?？!！。.~～、…哈呵嘿嘿额嗯哦噢草6啊呀吗呢了]+$/u.test(plain)) return 0;
  return 1;
}

function trimDiaries(dir, max) {
  try {
    const files = readdirSync(dir)
      .filter((f) => /^diary_\d{4}-\d{2}-\d{2}\.md$/.test(f))
      .sort();
    let removed = 0;
    while (files.length > max) {
      const old = files.shift();
      try { rmSync(join(dir, old), { force: true }); removed++; } catch { /* ignore */ }
    }
    return removed;
  } catch { return 0; }
}

/**
 * 夜间记忆整理（对外入口）：把当天的群聊/私聊记录提炼成日记（保留），原始日志移进 logs_archive/<日期>/
 *
 * 🧠 静默 + 不被打断（爸爸 2026-09-26）：
 *   · 全程**不往群里发任何消息**（这里只调模型 + 落文件 + 搬归档），也不弹窗口、不在控制台弹提示，
 *     只在 data/panel_log.txt 写日志（一行总览 + 每个来源一行 `🧠 记忆整理完成（本群 N 条 → 日记 X）`）；
 *   · 进行期间在 data/sleep.json 挂 consolidating 标记 → 控制台不自动拉起/不重启，
 *     src/hidden_launch.js 的 launchBotHidden() 也会读它拒绝重启；结束（含异常）一定摘掉标记。
 * @returns {Promise<object>} { dayKey, total, kept, dropped, moved, diaryPath, ai }
 */
export async function consolidateDailyMemory(bot, opts = {}) {
  const now = Number(opts.now) || Date.now();
  const dayKey = opts.dayKey || justEndedDayKey(now);
  const flagOn = opts.flag !== false;                 // 离线自测可以关掉（flag:false），不碰真实 sleep.json
  if (flagOn) setConsolidating(dayKey, { on: true, now });
  try {
    return await consolidateDailyMemoryInner(bot, opts);
  } finally {
    if (flagOn) setConsolidating(dayKey, { on: false });
  }
}

/**
 * 整理的真正实现（别直接调它 —— 走上面的 consolidateDailyMemory，那里会挂/摘"整理中"标记）
 * @returns {Promise<object>} { dayKey, total, kept, dropped, moved, diaryPath, ai }
 */
async function consolidateDailyMemoryInner(bot, opts = {}) {
  const cfg = opts.cfg || loadConfig();
  const now = Number(opts.now) || Date.now();
  const dayKey = opts.dayKey || justEndedDayKey(now);
  const logsDir = opts.logsDir || sleepPaths.logs;
  const archiveRoot = opts.archiveRoot || sleepPaths.archive;
  const diaryDir = opts.diaryDir || sleepPaths.diary;
  const maxDiaries = Number(opts.maxDiaries) || MAX_DIARIES;
  const res = { dayKey, total: 0, kept: 0, dropped: 0, moved: 0, diaryPath: '', ai: true, files: [], people: {}, tasks: [] };
  if (!existsSync(logsDir)) return res;

  const dayStart = msOfDay(dayKey);
  const dayEnd = dayStart + 86400000;
  if (!Number.isFinite(dayStart)) return res;

  let names = [];
  try { names = readdirSync(logsDir).filter((f) => f.endsWith('.jsonl')); } catch { return res; }

  const perFile = [];
  const seen = new Set();
  for (const name of names) {
    const full = join(logsDir, name);
    let lines = [];
    try { lines = readFileSync(full, 'utf8').split('\n').filter((s) => s.trim()); } catch { continue; }
    const dayLines = [];
    const otherLines = [];
    for (const raw of lines) {
      let o = null;
      try { o = JSON.parse(raw); } catch { otherLines.push(raw); continue; }
      const t = msOf(o?.t);
      if (t >= dayStart && t < dayEnd) dayLines.push({ o, raw });
      else otherLines.push(raw);
    }
    if (!dayLines.length) continue;
    // 低价值判定
    for (const { o } of dayLines) {
      res.total++;
      const score = valueScore(o.text);
      const key = `${o.uid || o.name || ''}|${String(o.text || '').replace(/\s+/g, '')}`;
      if (!score || seen.has(key)) { res.dropped++; continue; }
      seen.add(key);
      res.kept++;
    }
    perFile.push({ name, full, dayLines, otherLines });
  }
  if (!perFile.length) {
    trimDiaries(diaryDir, maxDiaries);          // 没记录也顺手清理超量的旧日记
    log(`记忆整理（${dayKey}）：没有当天的聊天记录，跳过`);
    return res;
  }

  const name = spiritName(cfg) || '女儿';
  const knownGroups = cfg.groups && Object.keys(cfg.groups).length ? cfg.groups : null;
  const groupName = (gid) => {
    try { const g = cfg.groups && cfg.groups[gid]; return (g && (g.name || g.group_name)) || ''; } catch { return ''; }
  };

  // ============================================================================
  // ① 先做"每个群"的当日归档（① 每日群记忆 daily_<日期>.md + ② 群友记忆 <QQ>.md）
  //
  // 🗒 2026-10-01 重排顺序（爸爸："每日群总结好像不是每个群都有，每个群都要记录和概括；
  //    日记的内容应当是多个群聊中重要的事，我好像只看见了一个群"）：
  //   · 以前是**先写日记再归档各群**，日记直接吃几千条原始发言 → 模型只盯着一两个群写；
  //     而且"今天没有可用发言"的群干脆一个文件都不写，控制台里看着像漏了（真事：09-30 的 100000014）。
  //   · 现在反过来：**先把每个群归纳好**（这一步天然是"按群各写各的"，跨群零泄漏），
  //     再拿这些**分群摘要**当素材写日记 → 日记结构上就不可能漏群，也便宜得多。
  //   · 群级长期记忆（group.md）也在这里归并（daily.facts → group.md），并追加当天的**任务摘要**。
  // ============================================================================
  const archivedGids = [];
  const digests = [];        // 给日记当素材：{ gid, name, summary, events, facts, people, quiet }
  for (const f of perFile) {
    const gid = f.name.replace(/\.jsonl$/, '');
    if (!/^\d{4,}$/.test(gid)) continue;            // 私聊(dm_*)/控制台/异常文件不进群档案
    if (knownGroups && !knownGroups[gid]) {
      plog(`🧠 跳过 data/logs/${gid}.jsonl：这个群不在 config.groups 里（不是她在服务的群，疑似测试残留）`);
      continue;
    }
    const dayObjs = f.dayLines.map((x) => x.o);
    try {
      const r = await archiveDayMemory(gid, dayObjs, { chat, now, dayKey, masterQq: masterQQ(cfg) });
      if (r && r.ok) {
        archivedGids.push(gid);
        const d = readDaily(gid, dayKey);
        digests.push({
          gid, name: groupName(gid), quiet: !!r.quiet,
          summary: d.summary || '', events: d.events || [], facts: d.facts || [],
          people: d.people || [], lines: f.dayLines.length,
        });
      }
    } catch (e) {
      logErr(`每日群记忆归档失败(群 ${gid}): ${e.message}`);
      // 🛟 归档这一步整个炸了也要留下"每个群一份"：用本地兜底写一份最朴素的当日记忆
      //    （只写从原始发言里真看得到的人，绝不编造）
      try {
        const seenQ = new Set();
        const people = [];
        for (const { o } of f.dayLines) {
          if (o.self) continue;
          const q = String(o.uid || '');
          if (!/^\d{4,}$/.test(q) || seenQ.has(q)) continue;
          seenQ.add(q);
          people.push({ qq: q, name: String(o.name || q), text: `今天在群里说了话（最近一句：${clipText(o.text || '', 30)}）` });
        }
        writeDaily(gid, dayKey, { summary: '今天没能好好归纳（本地兜底）：只记下今天说过话的人。', people });
        archivedGids.push(gid);
        digests.push({ gid, name: groupName(gid), quiet: false, summary: '今天没能好好归纳（本地兜底）。', events: [], facts: [], people, lines: f.dayLines.length });
      } catch (e2) { logErr(`兜底当日记忆也失败了(群 ${gid}): ${e2.message}`); }
    }
  }

  // 🗒 每个群每天都要有一份（爸爸的要求）：今天**一条日志都没有**的群也补一份"今天很安静"，
  //    免得控制台里看不出是"没人说话"还是"记忆漏了"。只补她在服务的群（allowed），
  //    没允许又没消息的群（作业群那种她根本不看的）不写，免得凭空造记忆。
  if (knownGroups) {
    for (const gid of Object.keys(knownGroups)) {
      if (archivedGids.includes(gid)) continue;
      let allowed = false;
      try { allowed = isAllowed(cfg, gid); } catch { allowed = false; }
      if (!allowed) continue;
      try {
        const r = await archiveDayMemory(gid, [], { chat, now, dayKey, masterQq: masterQQ(cfg) });
        if (r && r.ok) {
          archivedGids.push(gid);
          const d = readDaily(gid, dayKey);
          digests.push({ gid, name: groupName(gid), quiet: true, summary: d.summary || '', events: [], facts: [], people: [], lines: 0 });
        }
      } catch (e) { logErr(`空群当日记忆写入失败(群 ${gid}): ${e.message}`); }
    }
  }

  // 🌐 跨群·同一个人（2026-10-14 爸爸："对相同的人只需要在同一个人的记忆里做不同群的区分"）：
  //    所有群都归好之后，刷新一遍派生视图 data/persona/people/<QQ>.md（只给出现在 ≥2 个群的人写）。
  //    纯派生：写不出来也不影响各群档案（tools/person_views.mjs 随时能重生成）。
  try {
    const gnames = {};
    for (const [gid, g] of Object.entries(cfg.groups || {})) gnames[gid] = (g && g.name) || '';
    const nViews = refreshPersonViews({ names: gnames });
    if (nViews) plog(`🌐 跨群合并视图已刷新：${nViews} 个人有多个群的档案（data\\persona\\people\\）`);
  } catch (e) { logErr(`跨群合并视图刷新失败: ${e.message}`); }

  // 📋 任务摘要：爸爸 2026-10-01 定的口径 —— **「每日总结」= 每个群的日志（完成了几件事）**，  //    所以它不进日记、也不进每日群记忆（那是给每个群写的日记）。任务的家就是
  //    data/persona/tasks_<群号>.md（一行一件、带产物证据、跨天保留），控制台「记忆 → ③ 每日总结」
  //    会按天统计"几件 / 成功几个 / 没做成几个"。这里只把结果汇总进面板日志，方便一眼核对。
  const taskNotes = [];
  for (const gid of archivedGids) {
    try {
      const line = dayTaskSummary(gid, dayKey, { dir: opts.tasksDir || undefined });
      if (line) taskNotes.push(`[群 ${gid}] ${line}`);
    } catch (e) { logErr(`任务履历汇总失败(${gid}): ${e.message}`); }
  }
  for (const f of perFile) {
    const tg = f.name.replace(/\.jsonl$/, '');
    if (/^\d{4,}$/.test(tg)) continue;
    try {
      const line = dayTaskSummary(tg, dayKey, { dir: opts.tasksDir || undefined });
      if (line) taskNotes.push(`${tg === 'console' ? '[控制台]' : '[私聊]'} ${line}`);
    } catch { /* ignore */ }
  }
  res.tasks = taskNotes;

  // 日记素材：每个群一段（归纳好的），私聊/控制台给一小段原始摘录
  const diet = [];
  diet.push('【今天各个群我看到的（已经按群归纳好）】');
  for (const d of digests) {
    diet.push(`\n## 群 ${d.gid}${d.name ? `（${d.name}）` : ''}`);
    if (d.quiet || (!d.summary && !d.events.length && !d.facts.length)) {
      diet.push('- 今天群里很安静：没有群友说话（或只有图片/表情）。');
      continue;
    }
    if (d.summary) diet.push(`- 一句话：${d.summary}`);
    if (d.events.length) diet.push(`- 今天发生的事：${d.events.map((s) => clipText(s, 60)).join('；')}`);
    if (d.facts.length) diet.push(`- 新见到的群规/黑话/梗：${d.facts.map((x) => clipText(x.text, 50)).join('；')}`);
    const who = (d.people || []).slice(0, 6).map((p) => p.name || p.qq).filter(Boolean);
    if (who.length) diet.push(`- 今天露过面的人：${who.join('、')}（共 ${(d.people || []).length} 人）`);
  }
  const otherSrc = perFile.filter((f) => !/^\d{4,}\.jsonl$/.test(f.name));
  if (otherSrc.length) {
    diet.push('\n【私聊 / 控制台对话（原始摘录）】');
    for (const f of otherSrc) {
      const tag = f.name.startsWith('dm') ? `私聊 ${f.name.replace(/\.jsonl$/, '').replace(/^dm_/, '')}` : '控制台对话';
      diet.push(`\n## ${tag}`);
      for (const { o } of f.dayLines.slice(-40)) {
        const nm = o.self ? `${name}(我)` : (o.name || o.uid || '某人');
        diet.push(`- ${nm}：${clipText(o.text || '', 100)}`);
      }
    }
  }
  const body = diet.join('\n');

  let diary = '';
  try {
    diary = await chat([
      sys([
        `你是猫娘形态的剑灵「${name}」（本体是爸爸从龙泉带回来的那把剑「无极」）：一个刚懂事的小姑娘，是爸爸（主人）的女儿。`,
        '现在你要把今天看到的群聊 / 私聊写成一篇日记，写给自己看。要求：',
        '- 第一人称，像小姑娘写日记：口语、真诚，可以带情绪和小吐槽；全文 600 字以内。',
        '- **必须按群分节**：每个群一段，段首固定写成 `## 群 <群号>（群名）`（群号照抄给的材料，一个字都别改）。',
        '- **今天出现的每一个群都要写到**：有事的群写今天发生的事、谁说了什么要紧的话；',
        '  没什么大事的群，就一句话带过（比如"那边今天很安静，没人说话"）。**一个群都不许漏、也不许合并**。',
        '- 群号前面（不属于任何群）可以先写一两句自己的心情，不写也行。',
        '- 只留有价值的东西，闲聊水话、刷屏、纯表情图片一律丢掉；不要逐条罗列消息。',
        '- 不要提"日志/记录/整理/数据/任务/完成几件"这些词，不要提 AI 或程序，也不要写"今天完成了几件事"（那是群记忆的事）。',
        '- 只输出日记正文。',
      ].join('\n')),
      user(`今天是 ${dayKey}，以下是我今天看到的（已经按群归纳好）：\n${body}\n\n请写下 ${dayKey} 这一天的日记，按群分节，每个群都要有。`),
    ], { maxTokens: 1200, temperature: 0.9 });
  } catch (e) {
    res.ai = false;
    res.error = e.message;
    logErr(`记忆整理：日记生成失败（${e.message}），写一份简单版`);
  }
  diary = String(diary || '').replace(/^["'「]|["'」]$/g, '').trim();
  if (!diary) {
    res.ai = false;
    diary = `（今天没能把话整理好，只记得大概：一天下来一共留下了 ${res.total} 条消息，` +
      `其中我觉得有点用的大概 ${res.kept} 条。等我想起来再补。）`;
  }
  // 🛡 模型漏群也要补齐（爸爸要的是"每个群都记一笔"）：缺哪个群，就用那天的归纳原样补一段，
  //    绝不出现"某个群整天不见了"这种事。
  const missing = [];
  for (const d of digests) {
    if (new RegExp(`^#{1,6}\\s*群\\s*[:：]?\\s*${d.gid}\\b`, 'm').test(diary)) continue;
    const one = d.quiet || (!d.summary && !d.events.length)
      ? '今天那边很安静，没有群友说话。'
      : (d.summary || (d.events[0] ? clipText(d.events[0], 60) : '今天没什么大事，照旧闲聊。'));
    missing.push(`## 群 ${d.gid}${d.name ? `（${d.name}）` : ''}\n${one}`);
  }
  if (missing.length) {
    diary = `${diary}\n\n${missing.join('\n\n')}`;
    plog(`📔 日记里模型漏了 ${missing.length} 个群，已按当天的分群归纳原样补齐（${missing.map((s) => (s.match(/(\d{5,})/) || [])[1]).join('、')}）`);
  }

  mkdirSync(diaryDir, { recursive: true });
  const diaryPath = join(diaryDir, `diary_${dayKey}.md`);

  const header = [
    `# ${dayKey} 的日记 · ${name}`,
    '',
    `> 夜间记忆整理自动生成（${fmtFull(now)}）｜当天记录 ${res.total} 条，保留要点约 ${res.kept} 条，` +
      `丢掉水话/表情/重复 ${res.dropped} 条`,
    `> 按群分节：今天出现的每个群都有一段（没大事的群一句话带过）。`,
    `> 🚫 这里不写"完成了几件事" —— 那是「每日总结」那个日志的事（data\\persona\\tasks_<群号>.md，控制台「记忆 → ③ 每日总结」）。`,
    '',
  ].join('\n');
  try {
    writeFileSync(diaryPath, `${header}${diary}\n`, 'utf8');
    res.diaryPath = diaryPath;
  } catch (e) {
    logErr('日记写入失败: ' + e.message);
  }
  if (taskNotes.length) {
    plog(`📋 每天的日志（完成了几件事）：${taskNotes.join(' ／ ')} → 控制台「记忆 → ③ 每日总结」按天统计`);
  }

  // 🧠 静默整理：每个来源一行日志（爸爸要求的样子：`🧠 记忆整理完成（本群 N 条 → 日记 X）`）。
  //    只写 data/panel_log.txt —— 不发群、不弹窗、不抢控制台焦点。
  const diaryName = basename(diaryPath);
  for (const f of perFile) {
    const src = f.name.replace(/\.jsonl$/, '');
    const label = /^dm/i.test(src) ? '私聊' : `本群 ${src}`;
    plog(`🧠 记忆整理完成（${label}·${f.dayLines.length} 条 → 日记 ${diaryName}）`);
  }

  // 原始日志：当天的部分搬进 logs_archive/<dayKey>/，运行时 data/logs 保持干净
  // ⚠ 归档只搬 data/logs/*.jsonl，清理只动 diary_*.md：
  //   data/persona/tasks_<群号>.md（我做过什么）与 data/persona/self_<群号>.md（我说过什么）
  //   都在 data/persona 下、文件名也不匹配 diary_*.md → **跨天原样保留，绝不被这里删掉**。
  const adir = join(archiveRoot, dayKey);
  try { mkdirSync(adir, { recursive: true }); } catch { /* ignore */ }
  for (const f of perFile) {
    const target = join(adir, f.name);
    try {
      const payload = f.dayLines.map((x) => x.raw).join('\n') + '\n';
      const existed = existsSync(target);
      if (!f.otherLines.length && !existed) {
        renameSync(f.full, target);                       // 整个文件都是当天的 → 直接搬走
      } else {
        // ⚠ 2026-09-26 修：补账时同一天的归档文件可能已经存在（早先只归档过凌晨那一段）。
        //   原来是 writeFileSync → 直接把旧的覆盖掉。现在改成**追加**，一份都不丢。
        if (existed) appendFileSync(target, payload, 'utf8');
        else writeFileSync(target, payload, 'utf8');
        // ⚠ 重写 data/logs 里的文件之前再读一次：机器人一直在往这些文件里追消息，
        //   "我读完 → 我要写回"这段时间新进来的行必须补回去，否则就被这次重写吃掉了。
        let still = [];
        try { still = readFileSync(f.full, 'utf8').split('\n').filter((s) => s.trim()); } catch { still = []; }
        const known = new Set([...f.dayLines.map((x) => x.raw.trim()), ...f.otherLines.map((s) => String(s).trim())]);
        for (const s of still) if (!known.has(s.trim())) f.otherLines.push(s);
        if (!f.otherLines.length) rmSync(f.full, { force: true });
        else writeFileSync(f.full, f.otherLines.join('\n') + '\n', 'utf8');  // 别的日子的记录留在原地
      }
      res.moved++;
      res.files.push(f.name);
    } catch (e) {
      logErr(`归档日志失败(${f.name}): ${e.message}`);
    }
  }
  const removed = trimDiaries(diaryDir, maxDiaries);
  if (removed) log(`日记超过 ${maxDiaries} 份，删掉了最旧的 ${removed} 份`);

  const rel = (p) => {
    try { return relative(ROOT, p) || p; } catch { return p; }
  };

  // 👥🧠 记忆归档的统计口径（爸爸 2026-09-26 的分类口径：**两类分开，编号与顺序不许变**）
  //   ① 每日群记忆  data/persona/groups/<群号>/daily_<YYYY-MM-DD>.md
  //   ② 群友记忆    data/persona/groups/<群号>/<QQ>.md
  //   ⚠ 2026-10-01：**归档本身已经在前面（写日记之前）做完了** —— 日记要拿它的归纳结果当素材，
  //     所以这里只负责把结果汇总成日志，不再重复归档（原来那两遍循环已经挪上去）。
  //   🚫 跨群零泄漏仍是铁律：只读本群的当天记录、只写本群的目录。
  const peopleDir = opts.peopleDir || diaryDir;
  const peopleNotes = [];
  const archiveNotes = [];
  res.archive = res.archive || {};
  for (const d of digests) {
    const one = readDaily(d.gid, dayKey);
    const nPeople = (one.people || []).length;
    const entries = one.events.length + one.facts.length + nPeople;
    res.people[d.gid] = nPeople;
    res.archive[d.gid] = {
      quiet: !!d.quiet, members: nPeople, dailyEntries: entries,
      dailyEvents: one.events.length, dailyFacts: one.facts.length, dailyPeople: nPeople,
    };
    peopleNotes.push(`群 ${d.gid} 群友 ${nPeople} 人`);
    archiveNotes.push(`群 ${d.gid} ① 每日群记忆 ${entries} 条（事 ${one.events.length} / 群规梗 ${one.facts.length} / 人物 ${nPeople}）${d.quiet ? '［今天安静］' : ''}`);
    const desc = one.summary || (one.events.length ? one.events[0] : '今天群里很安静');
    // 爸爸要的那行面板日志（① 每日群记忆 / ② 群友记忆 分开报）
    plog(`🧠 记忆归档：本群 ① 每日群记忆 ${entries} 条 / ② 群友记忆 ${nPeople} 人（今日一句话：${clipText(desc, 40)}）`);
  }
  if (peopleNotes.length) {
    log(`🧠 记忆归档已更新：${peopleNotes.join('；')} → ${rel(join(peopleDir, 'groups', '<群号>'))}`);
  }
  if (archiveNotes.length) {
    plog(`🧠 记忆归档：${archiveNotes.join('；')}`);
  }

  const taskWhere = res.tasks.length ? `每天的日志（完成了几件事）${res.tasks.length} 个来源（在 tasks_*.md / 控制台「③ 每日总结」）` : '当天没有任务履历';
  log(`📔 记忆整理（${dayKey}）完成：当天 ${res.total} 条（保留要点 ${res.kept}，丢掉水话/表情/重复 ${res.dropped}）→ 日记 ${rel(diaryPath)}；归档 ${res.moved} 个日志文件到 ${rel(adir)}；${taskWhere}`);
  plog(`📔 记忆整理（${dayKey}）：整理 ${res.total} 条，保留要点 ${res.kept} 条，丢弃水话/表情/重复 ${res.dropped} 条；日记 → ${rel(diaryPath)}（按群分节 ${digests.length} 个群）；归档 ${res.moved} 个日志文件 → ${rel(adir)}；${taskWhere}`);
  return res;
}

/**
 * data/logs 里还压着哪些"更早的日子"没整理？
 *
 * 判据就是**数据本身**（什么还留在 data/logs），不看 sleep.json 的标记：
 * 标记是"整理过的意图"，而这里要的是"记录还在不在"。早先那个 dayKey 的错（见 justEndedDayKey）
 * 让 09-25 被标记成"已整理"、可 2929 条记录还压在原地 —— 只看标记就永远发现不了。
 *
 * 只补**比"刚过完的那天"更早**的日子（当天由正常整理负责，今天凌晨那种"还没过完的一天"留到下次夜里）。
 *
 * @returns {Promise<string[]>} 升序的 YYYY-MM-DD
 */
async function pendingLogDays(now, logsDir, exclude = []) {
  const cur = justEndedDayKey(now);
  const skip = new Set(exclude);
  const days = new Set();
  let names = [];
  try { names = readdirSync(logsDir).filter((f) => f.endsWith('.jsonl')); } catch { return []; }
  for (const n of names) {
    let lines = [];
    try { lines = readFileSync(join(logsDir, n), 'utf8').split('\n').filter((s) => s.trim()); } catch { continue; }
    for (const raw of lines) {
      let o = null;
      try { o = JSON.parse(raw); } catch { continue; }
      const t = msOf(o.t);
      if (!Number.isFinite(t) || t <= 0) continue;
      const k = dayKeyOf(t);
      // 只补**比"刚过完的那天"更早**的日子：
      //   · 等于当天的（刚刚过完）由本次正常整理负责；
      //   · 比当天还新的（今天凌晨那几个小时）属于"还没过完的一天"，留到下一次夜里再整理，
      //     否则会被提前归档，第二天再整理时就成了重复账。
      if (k >= cur || skip.has(k)) continue;
      days.add(k);
    }
  }
  return [...days].sort();
}

async function maybeConsolidate(bot, cfg, { now, dayKey }) {
  const c = sleepCfg(cfg);
  if (!c.consolidate_on_night_sleep) return null;
  const st = readSleepState();
  st.consolidated = st.consolidated && typeof st.consolidated === 'object' ? st.consolidated : {};
  if (st.consolidated[dayKey]) { log(`记忆整理：${dayKey} 已经整理过了，跳过`); return null; }
  // 🧠 已经有一次整理在跑（或上次崩了留下的新鲜标记）→ 直接跳过，别叠第二次
  const busy = isConsolidating({ now, state: st });
  if (busy.busy) { log(`记忆整理：已经有一次在进行中（${busy.dayKey}），本次跳过`); return null; }
  st.consolidated[dayKey] = now;
  const keys = Object.keys(st.consolidated).sort();
  while (keys.length > 21) delete st.consolidated[keys.shift()];
  writeSleepState(st);
  let main = null;
  try {
    // 🧠 静默：只调模型写日记 + 落文件 + 搬归档；不往群里发消息、不弹窗（详见 consolidateDailyMemory 注释）
    main = await consolidateDailyMemory(bot, { cfg, now, dayKey });
  } catch (e) {
    logErr('记忆整理失败: ' + e.message);
    plog(`⚠ 记忆整理失败：${e.message}`);
  }
  // 🗂 补账：data/logs 里还压着更早的日子（早先的 dayKey 错留下的），一次最多补 backlog_limit 天，
  //    每天上限 3 次尝试（记录在 sleep.json 的 backlogTried），免得某天怎么都整理不动时夜夜空转。
  try {
    await consolidateBacklog(bot, cfg, { now });
  } catch (e) { logErr('补账整理失败: ' + e.message); }
  return main;
}

/**
 * 补账：把 data/logs 里还压着的旧日子各整理一遍（每天一份日记 + ① 每日群记忆 + ② 群友记忆，
 * 并把原始记录搬进 logs_archive/<那一天>/）。
 * @returns {Promise<string[]>} 这次实际补了哪些天
 */
export async function consolidateBacklog(bot, cfg = loadConfig(), { now = Date.now(), limit } = {}) {
  const maxDays = limit === undefined ? Number(sleepCfg(cfg).backlog_limit) || 3 : Number(limit) || 0;
  if (maxDays <= 0) return [];
  const st = readSleepState();
  st.backlogTried = st.backlogTried && typeof st.backlogTried === 'object' ? st.backlogTried : {};
  const done = [];
  for (const day of await pendingLogDays(now, sleepPaths.logs)) {
    if (done.length >= maxDays) break;
    if (Number(st.backlogTried[day] || 0) >= 3) continue;      // 试过 3 次还搬不动 → 放弃，别再空转
    log(`🧠 记忆补账：data/logs 里还压着 ${day} 的记录，补一次整理`);
    plog(`🧠 记忆补账：开始整理 ${day}（data/logs 里还有那天的原始记录）`);
    try {
      const r = await consolidateDailyMemory(bot, { cfg, now, dayKey: day });
      if (r && Number(r.moved) > 0) {
        delete st.backlogTried[day];
        done.push(day);
      } else {
        st.backlogTried[day] = Number(st.backlogTried[day] || 0) + 1;
        plog(`⚠ 记忆补账：${day} 没能搬走任何记录（第 ${st.backlogTried[day]} 次），先放着`);
      }
    } catch (e) {
      st.backlogTried[day] = Number(st.backlogTried[day] || 0) + 1;
      logErr(`记忆补账失败(${day}): ${e.message}`);
    }
  }
  const bk = Object.keys(st.backlogTried).sort();
  while (bk.length > 21) delete st.backlogTried[bk.shift()];
  try { writeSleepState(st); } catch { /* ignore */ }
  return done;
}

// ---------------- 睡眠债抱怨 ----------------
async function maybeComplainDebt(bot, cfg, now, opts = {}) {
  const st = readSleepState();
  if (st.state !== 'awake') return false;
  const dc = st.debtComplaint || { dueAt: 0, done: true };
  if (dc.done) return false;
  const debt = Math.max(0, Math.round(Number(st.sleepDebtMinutes) || 0));
  if (debt <= 0) { st.debtComplaint = { dueAt: 0, done: true }; writeSleepState(st); return false; }
  if (now < Number(dc.dueAt || 0)) return false;
  st.debtComplaint = { dueAt: Number(dc.dueAt) || 0, done: true };
  writeSleepState(st);
  if (now > Number(dc.dueAt || 0) + 3600e3) {
    log(`睡眠债抱怨窗口（醒来后 1 小时）已过，这次不抱怨了（欠 ${debt} 分钟）`);
    return false;
  }
  const sent = await sayAllGroups(bot, cfg, 'debt', { now, cfg, shortMinutes: debt, ...opts });
  plog(`😪 睡眠债抱怨：比目标少睡 ${debt} 分钟，已发 ${sent.length} 个群`);
  return sent.length > 0;
}

// ---------------- 主轮询 ----------------
let ticking = false;

/**
 * 每 1~2 分钟由 bot 的轮询调用：到点睡觉 / 到点起床 / 小睡判定 / 睡眠债抱怨
 * @returns {Promise<{state:string, action:string}>}
 */
export async function tickSleep(bot, opts = {}) {
  const cfg = opts.cfg || loadConfig();
  const c = sleepCfg(cfg);
  const now = Number(opts.now) || Date.now();
  const out = { state: 'awake', action: 'none' };
  if (!c.enabled) {
    const st0 = readSleepState();
    if (st0.state !== 'awake') {                    // 关掉作息系统 → 让她醒着
      st0.state = 'awake';
      st0.since = now;
      st0.plannedWake = 0;
      st0.deepSleepAt = null;
      writeSleepState(st0);
      log('作息系统已关闭，把女儿设为清醒');
    }
    return out;
  }
  if (ticking) return { state: readSleepState().state, action: 'busy' };
  ticking = true;
  try {
    const st = readSleepState();
    out.state = st.state;

    if (st.state !== 'awake') {
      if (st.plannedWake && now >= st.plannedWake) {
        await wakeUp('planned', { ...opts, cfg, bot, now });
        out.action = 'wake';
        out.state = 'awake';
        return out;
      }
    } else {
      const w = nightWindow(cfg, now, st);
      if (w && st.sleptDayKey !== w.dayKey) {
        const late = now - w.bedAt;
        log(`🌙 到点睡觉了（${w.dayKey} 计划 ${fmtHM(w.bedAt)} 睡 → ${fmtHM(w.plannedWake)} 醒）`);
        await sleepNow('night', {
          ...opts, cfg, bot, now,
          plannedWake: w.plannedWake,
          bedDayKey: w.dayKey,
          silent: late > LATE_GOODNIGHT_MS,     // 错过了就寝时间就直接睡，不在群里补晚安
        });
        out.action = 'sleep';
        out.state = 'asleep';
        return out;
      }
      const nap = await maybeNap(bot, { ...opts, cfg, now });
      if (nap) {
        out.action = 'nap';
        out.state = nap.state;
        return out;
      }
    }
    if (await maybeComplainDebt(bot, cfg, now, opts)) out.action = 'debt_complaint';
    return out;
  } finally {
    ticking = false;
  }
}

// ---------------- 主人指令 ----------------
/**
 * 作息类主人指令：晚点睡 <时间> / 现在睡 / 现在起床 / 小睡一下 / 作息
 * @returns {Promise<boolean>} true=已处理（并已回执）
 */
export async function handleSleepCommand({ bot, cfg, cmd, args, rawText, reply, now: nowRaw }) {
  const say = typeof reply === 'function' ? reply : async () => {};
  // ⚠ 2026-09-26：这一层原来一律用真实的 Date.now()，于是离线自测**没法注入假时间**
  //   （tools/test_sleep.mjs 的 G 段因此会随真实钟点飘：'晚点睡 2:30' 的期望值本来是相对假时间算的）。
  //   现在支持 opts.now（不传就是真实时间，行为不变），并往下透传给 delayBedtime/sleepNow/wakeUp/napNow。
  const now = Number(nowRaw) || Date.now();
  const c = sleepCfg(cfg);
  const text = String(rawText || '').replace(/\s+/g, ' ').trim();
  const cmdl = String(cmd || '').toLowerCase();
  const st = readSleepState();

  const notice = /^(现在睡|现在起床|小睡一下|晚点睡|作息|睡眠状态)$/;
  if (!c.enabled) {
    if (notice.test(cmdl)) { await say('作息系统现在是关的（config.json → sleep.enabled 打开即可）。'); return true; }
    return false;
  }

  // 1) 「作息」查询
  if (/^(作息|睡眠状态|sleep)$/.test(cmdl)) {
    const c2 = sleepCfg(cfg);
    const w = nightWindow(cfg, now, st);
    const waited = st.state === 'awake' ? 0 : Math.round((now - st.since) / 60000);
    const deep = isDeepSleep(st, { cfg });
    await say([
      `作息：${st.state === 'asleep' ? '😴 睡着中' : (st.state === 'napping' ? '😪 小睡中' : '☀ 醒着')}` +
        (st.state !== 'awake' ? `（已睡 ${waited} 分钟${deep ? '，已进入深睡' : ''}）` : ''),
      `计划：${c2.bed_time} 睡 → ${c2.wake_time} 起（睡够 ${Math.round(c2.target_minutes / 60)} 小时，浮动 ±${c2.random_jitter_minutes} 分钟）`,
      `今晚就寝：${fmtFull(bedAtForDay(cfg, nextBedDayKey(cfg, now, st), st))}` +
        (st.bedOverride ? `（主人改的：${st.bedOverride.reason}）` : ''),
      `睡眠债：${sleepDebt({ state: st })} 分钟${w ? '（现在正处于夜间睡眠时段）' : ''}`,
      `上次起床：${st.history.length ? `${fmtFull(st.history[st.history.length - 1].wokeAt)}（睡了 ${st.history[st.history.length - 1].minutes} 分钟）` : '（还没有记录）'}`,
    ].join('\n'));
    return true;
  }

  // 2) 晚点睡 / 再玩会儿 / 两点睡
  let m = /^(晚点睡|晚点再睡|再玩会儿|再玩一会儿|再玩一会|再玩一下|睡晚点|等会儿睡|等一会睡|等会儿再睡|推迟睡|推迟睡觉)[\s:：]*(.*)$/.exec(text);
  if (!m) {
    const m2 = new RegExp(`^(凌晨|半夜|晚上|夜里)?\\s*([${CN_RE}]{1,3}\\s*[点時时:：.．]\\s*[${CN_RE}半一刻分]{0,4}|\\d{1,2})\\s*睡(吧|了|觉|啦)?$`).exec(text);
    if (m2) m = [m2[0], '晚点睡', `${m2[1] || ''}${m2[2] || ''}`];
  }
  if (m) {
    const timeArg = String(m[2] || '').replace(/\s+/g, '').trim();
    const r = await delayBedtime(timeArg || null, { cfg, now });
    if (!r.ok) { await say(`😴 ${r.reason}`); return true; }
    await say(`🌙 好，那我今晚 ${fmtHM(r.at)} 再睡（比原来晚 ${r.minutes} 分钟，${fmtHM(r.wakeAt)} 醒）。`);
    return true;
  }

  // 3) 按时睡（取消"晚点睡"的临时安排，回到配置里的作息）
  if (/^(按时睡|正常睡|照常睡|取消晚点睡|别玩了睡觉|按计划睡)$/.test(cmdl) || /^(按时睡|正常睡|照常睡|取消晚点睡|别玩了睡觉|按计划睡)$/.test(text)) {
    if (!st.bedOverride) { await say('我本来就是按作息睡的呀。'); return true; }
    st.bedOverride = null;
    writeSleepState(st);
    const at = bedAtForDay(cfg, nextBedDayKey(cfg, now, st), st);
    plog(`🌙 主人取消「晚点睡」：回到 ${fmtHM(at)} 就寝`);
    await say(`🌙 好，那我按时睡，今晚 ${fmtHM(at)} 睡、${fmtHM(at + c.target_minutes * 60000)} 起。`);
    return true;
  }

  // 4) 现在睡
  if (/^(现在睡|这就睡|立刻睡|马上睡|去睡|睡吧|睡觉去|我要睡了)$/.test(cmdl) || /^(现在睡|这就睡|立刻睡|马上睡|去睡|睡吧|睡觉去|我要睡了)$/.test(text)) {
    if (st.state !== 'awake') { await say('我已经睡着了…'); return true; }
    const after = await sleepNow('owner', { cfg, bot, now });
    await say(`😴 好，我这就睡…晚安，${fmtHM(after.plannedWake)} 见。`);
    return true;
  }

  // 5) 现在起床
  if (/^(现在起床|起床|起床了|起来|醒醒|别睡了|该起了)$/.test(cmdl) || /^(现在起床|起床|起床了|起来|醒醒|别睡了|该起了)$/.test(text)) {
    if (st.state === 'awake') { await say('我没在睡呀，我一直醒着。'); return true; }
    const r = await wakeUp('owner', { cfg, bot, now });
    await say(`☀ 起来了…这觉睡了 ${Math.round(r.sleptMinutes / 6) / 10} 小时${r.debt ? `（欠着 ${r.debt} 分钟的觉）` : ''}。`);
    return true;
  }

  // 6) 小睡一下
  if (/^(小睡一下|小睡一会|小睡一会儿|小睡|打个盹|打个盹儿|打盹|眯一会|眯一会儿|眯一下|午睡|睡个午觉)$/.test(cmdl) ||
      /^(小睡一下|小睡一会|小睡一会儿|打个盹|眯一会|眯一会儿|眯一下|午睡|睡个午觉)$/.test(text)) {
    if (st.state !== 'awake') { await say('我已经在睡了…'); return true; }
    const after = await napNow({ cfg, bot, now });
    await say(`😴 那我眯 ${after.napMinutes || Math.round((after.plannedWake - after.since) / 60000)} 分钟，到点自己醒。`);
    return true;
  }
  return false;
}

// 便于自测/排查
export function describeSleep(state = null, opts = {}) {
  const st = state || readSleepState();
  const cfg = opts.cfg || loadConfig();
  const now = Number(opts.now) || Date.now();
  return {
    state: st.state,
    since: st.since,
    plannedWake: st.plannedWake,
    deepSleepAt: st.deepSleepAt,
    deep: isDeepSleep(st, { cfg, now }),
    sleptMinutes: st.state === 'awake' ? 0 : Math.round((now - st.since) / 60000),
    sleepDebtMinutes: sleepDebt({ state: st }),
    lastGreetDay: st.lastGreetDay,
    lastGoodnightDay: st.lastGoodnightDay,
  };
}
