// 😶💛 心情 / 无聊（爸爸 2026-10-11 要求）
// ─────────────────────────────────────────────────────────────────────────────
// 原话："这小家伙有点太安静了，能不能让她在**醒着**（重点！醒着）的时候大约 N 小时没人说话就会表达无聊，
//        如果此时有人和她搭话哪怕 AI 她也会很开心。聊一会儿心情会逐渐平和回到平常聊天的状态。"
//
// 设计（三条线）：
//   ① 无聊：**醒着**（不在睡/小睡）且**值守开着**时，连续 `bored_after_minutes`（默认 60）**没人说话**（群里/私聊任何非她自己的消息都算）
//      → 她主动冒一句"无聊"。说一次之后 `bored_repeat_minutes`（默认 90）内不再说，一天最多 `bored_max_per_day`（默认 5）次。
//   ② 开心：无聊憋着的时候**有人来搭话**（@她/喊她名字/私聊她；**AI 号也算**）→ 心情变"特别好"，
//      `happy_strong_minutes`（默认 20）内是"特别开心"，之后到 `happy_minutes`（默认 45）是"心情不错"，再往后回到平常（**逐渐平和**）。
//   ③ 平常：其余时间不注入任何心情提示，跟日常一样。
//
// 落地方式：
//   · 状态存 data/mood.json（跨重启不丢）
//   · 聊天提示词里插一句 moodLine()（只在"无聊/开心"时插，平常一个字都不加）
//   · 主动说"无聊"由 bot 的定时 tick 触发（见 bot.js checkMoodTick）
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let FILE = join(ROOT, 'data', 'mood.json');

/**
 * ⚠ 自测/脚本必须先把路径指到 data/tmp 去（跟 sleep.js 的 setSleepPaths 一个道理）。
 * 为什么要有这个口子（2026-10-11 早上的事故）：
 *   sleep 的自测会拿**假时间**调 wakeUp(now=某天 3:00)，wakeUp 内部会 noteWoke() →
 *   如果 mood 的路径没法改，这一下就直接写进**她真实的 data/mood.json**：
 *   happySince 被写成假时间戳（于是下一次 moodNow 判定"早过期了"→ 清 0）、
 *   lastSleptMinutes 被写成假值。表现就是"早上刚睡醒的元气满满提示词，用着用着突然没了"。
 */
export function setMoodPaths(p = {}) {
  if (p && p.state) FILE = p.state;
  return FILE;
}

export const MOOD_DEFAULTS = {
  enabled: true,
  bored_after_minutes: 60,     // 多久没人说话 → 无聊
  bored_repeat_minutes: 90,    // 说完一次之后，至少隔这么久才可能再说
  bored_max_per_day: 5,        // 一天最多主动说几次无聊
  happy_strong_minutes: 20,    // 被人搭话后"特别开心"持续多久
  happy_minutes: 45,           // 之后"心情不错"到多久（再往后回平常）
  woke_energy_minutes: 90,     // 睡醒后"元气满满"持续多久（爸爸：早上元气满满地醒来）
  dm_first: true,              // 无聊先说给爸爸（私聊），私聊发不出去再发群
};

const dayKeyOf = (ts) => new Date(ts).toLocaleDateString('sv-SE');   // YYYY-MM-DD（本地时区）

function load() {
  try {
    const o = JSON.parse(readFileSync(FILE, 'utf8'));
    return o && typeof o === 'object' ? o : {};
  } catch { return {}; }
}
function save(s) {
  try { mkdirSync(dirname(FILE), { recursive: true }); writeFileSync(FILE, JSON.stringify(s, null, 2), 'utf8'); } catch { /* 存不下也不能影响聊天 */ }
}

/** 🔎 状态变化留痕（跟 mood.json 同目录的 mood_trace.jsonl）——平时只有寥寥几行，
 *  下次再出现"提示词里的心情突然变了"能一眼看出是谁改的（自测？过期？真的有人搭话？） */
function trace(kind, extra = {}) {
  try {
    const line = JSON.stringify({ at: Date.now(), kind, ...extra }) + '\n';
    appendFileSync(join(dirname(FILE), 'mood_trace.jsonl'), line, 'utf8');
  } catch { /* 留痕失败不影响聊天 */ }
}

export function moodCfg(cfg = null) {
  // ⚠ 2026-10-21 修：以前只读 cfg.behavior.mood，可配置文件里爸爸那份是挂在**顶层** "mood" 下的
  //   （config.json 末尾 "mood": {"bored_after_minutes": 45}）→ 一直没生效，实际用的还是默认 60 分钟。
  //   两份都认，behavior.mood 优先。
  const raw = (cfg && ((cfg.behavior && cfg.behavior.mood) || cfg.mood)) || {};
  const out = { ...MOOD_DEFAULTS };
  for (const k of Object.keys(MOOD_DEFAULTS)) {
    const v = raw[k];
    if (v === undefined || v === null || v === '') continue;
    out[k] = (typeof MOOD_DEFAULTS[k] === 'number') ? (Number.isFinite(Number(v)) ? Number(v) : MOOD_DEFAULTS[k]) : v;
  }
  out.enabled = raw.enabled !== false;
  return out;
}

/**
 * 有人说话了（任何非她自己的消息）→ 重置"多久没人说话"的计时。
 * 如果她正憋着无聊，且这条是**冲她来的**（directed=true）→ 记下"被打断的开心"起始时间。
 * @param {{at?:number, directed?:boolean, where?:string}} opts
 */
export function noteActivity({ at = Date.now(), directed = false, where = '' } = {}) {
  const s = load();
  const day = dayKeyOf(at);
  if (s.dayKey !== day) { s.dayKey = day; s.boredCountToday = 0; }
  s.lastActivityAt = at;
  if (directed) {
    s.lastDirectedAt = at;
    // 刚才在无聊吗？→ 那这次就是"终于有人理我了"的时刻
    const wasBored = Number(s.boredShownAt || 0) > 0 && at - Number(s.boredShownAt) < 6 * 3600 * 1000;
    if (wasBored && !s.happySince) {
      s.happySince = at;
      s.happyReason = 'bored-broken';
      trace('happy-bored-broken', { at, boredShownAt: s.boredShownAt, file: FILE });
    }
  }
  save(s);
  return s;
}

/** 她主动说完"无聊"之后调一次（记时 + 计数） */
export function noteBoredSpoken(at = Date.now()) {
  const s = load();
  const day = dayKeyOf(at);
  if (s.dayKey !== day) { s.dayKey = day; s.boredCountToday = 0; }
  s.boredShownAt = at;
  s.boredCountToday = Number(s.boredCountToday || 0) + 1;
  save(s);
  trace('bored-spoken', { at, countToday: s.boredCountToday, file: FILE });
  return s;
}

/**
 * ☀ 睡醒了（含小睡）—— 爸爸 2026-10-11："晚上到凌晨她会睡觉，这段时间保持安静，直到第 2 天早上元气满满地醒来"
 * ⚠ 这里有个**必须做**的动作：把"多久没人说话"的计时**重置成 0**。
 *   不重置的话，睡一夜（8 小时）之后她一睁眼 idle 就是 480 分钟 ≥ 阈值 → 立刻喊"无聊" ✗✗
 * 另外把心情设成"元气满满"（woke），持续 `woke_energy_minutes`（默认 90 分钟）再慢慢回平常。
 */
export function noteWoke(at = Date.now(), { nap = false, sleptMinutes = 0 } = {}) {
  const s = load();
  const day = dayKeyOf(at);
  if (s.dayKey !== day) { s.dayKey = day; s.boredCountToday = 0; }
  s.lastActivityAt = at;
  s.lastDirectedAt = at;
  s.happySince = at;
  s.happyReason = nap ? 'woke-nap' : 'woke';
  s.lastSleptMinutes = Math.max(0, Math.round(Number(sleptMinutes) || 0));
  s.boredShownAt = 0;          // 醒来是新的一天，无聊的"刚说过"作废
  save(s);
  trace('woke', { nap: !!nap, sleptMinutes: s.lastSleptMinutes, happySince: at, file: FILE });
  return s;
}

/** 当前心情：'bored' | 'happy-strong' | 'happy-mild' | 'normal' */
export function moodNow(cfg = null, at = Date.now()) {
  const c = moodCfg(cfg);
  const s = load();
  if (!c.enabled) return { state: 'normal', idleMinutes: 0, since: 0 };
  const idleMs = at - Number(s.lastActivityAt || 0);
  const idleMinutes = Math.round(idleMs / 60000);
  // 开心优先（有起始时间才算）
  const hs = Number(s.happySince || 0);
  if (hs > 0) {
    const mins = (at - hs) / 60000;
    const woke = s.happyReason === 'woke' || s.happyReason === 'woke-nap';
    const strong = woke ? c.woke_energy_minutes : c.happy_strong_minutes;
    if (mins < strong) return { state: 'happy-strong', idleMinutes, since: hs, mins: Math.round(mins), reason: s.happyReason };
    if (mins < strong + c.happy_minutes) return { state: 'happy-mild', idleMinutes, since: hs, mins: Math.round(mins), reason: s.happyReason };
    // 过期 → 清掉（下次再无聊被打断时重新开始）
    trace('happy-expired', { happySince: hs, minutes: Math.round(mins), reason: s.happyReason, file: FILE });
    s.happySince = 0; s.happyReason = ''; save(s);
  }
  if (Number(s.lastActivityAt || 0) > 0 && idleMinutes >= c.bored_after_minutes) {
    return { state: 'bored', idleMinutes, since: s.lastActivityAt };
  }
  return { state: 'normal', idleMinutes, since: 0 };
}

/**
 * 该不该主动说一句"无聊"？（真正发消息前再查一次）
 * @returns {{say:boolean, why?:string, idleMinutes?:number}}
 */
export function shouldSpeakBored(cfg = null, { awake = true, active = true, at = Date.now() } = {}) {
  const c = moodCfg(cfg);
  if (!c.enabled) return { say: false, why: 'disabled' };
  if (!awake) return { say: false, why: 'asleep' };          // ⚠ 爸爸重点强调：只在**醒着**的时候
  if (!active) return { say: false, why: 'not-active' };     // 待命（未接管）时不发言
  const s = load();
  const day = dayKeyOf(at);
  const count = s.dayKey === day ? Number(s.boredCountToday || 0) : 0;
  if (count >= c.bored_max_per_day) return { say: false, why: 'daily-cap' };
  const last = Number(s.boredShownAt || 0);
  if (last && at - last < c.bored_repeat_minutes * 60000) return { say: false, why: 'cooldown' };
  const idleMin = (at - Number(s.lastActivityAt || 0)) / 60000;
  if (!s.lastActivityAt || idleMin < c.bored_after_minutes) return { say: false, why: 'not-yet', idleMinutes: Math.round(idleMin) };
  return { say: true, idleMinutes: Math.round(idleMin) };
}

/** 提示词里插入的一句（平常返回空串，一个字都不加） */
export function moodLine(cfg = null, at = Date.now()) {
  const m = moodNow(cfg, at);
  const woke = m.reason === 'woke' || m.reason === 'woke-nap';
  if (m.state === 'happy-strong') {
    if (woke) {
      return `☀ **你刚睡醒，元气满满**：睡够了，精神特别好，说话轻快一点、有活力一点（${m.reason === 'woke-nap' ? '刚眯了一小会儿' : '刚睡醒'}）；但别刷屏，一两句就够。`;
    }
    return `💛 **你现在心情特别好**：你刚憋了好久没人理你（大约 ${m.idleMinutes} 分钟），这会儿终于有人来跟你说话了——开心一点、热情一点，话可以比平时多一点点（但也别刷屏、别每句都感叹）。`;
  }
  if (m.state === 'happy-mild') {
    return woke ? '🙂 你醒来之后心情还不错，自然一点就行。' : '🙂 你现在心情不错（刚才有人来找过你），自然一点就行，不用刻意表现。';
  }
  if (m.state === 'bored') {
    return `😶 你已经大约 ${m.idleMinutes} 分钟没跟人说过话了，有点无聊、有点蔫；但**别抱怨、别卖惨、别追着问"你怎么不理我"** —— 谁来找你你就来精神。`;
  }
  return '';
}

/** 主动"喊无聊"时的候选句子（固定几句随机挑，别每次一样） */
export const BORED_LINES = [
  '呜……好久没人跟我说话了，有点无聊喵～',
  '安静得能听见自己尾巴晃的声音……有人吗？',
  '欸，都忙啥去了，我在这儿闲着发呆呢～',
  '好无聊呀，谁来陪我说句话嘛～',
  '喵……一个人待着好安静，有没有人在呀？',
];
export function boredLine(seed = Date.now()) {
  const i = Math.abs(Number(seed) || 0) % BORED_LINES.length;
  return BORED_LINES[i];
}

/** 给自测/排查用：读原始状态 */
export function readMoodState() { return load(); }
/** 给自测用：直接写状态（别在业务代码里用） */
export function writeMoodState(patch = {}) { const s = { ...load(), ...patch }; save(s); return s; }
