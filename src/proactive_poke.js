// 🤏 主动戳一戳开话题（爸爸 2026-10-17 要求）
// ─────────────────────────────────────────────────────────────────────────────
// 爸爸的要求（拆成硬规则）：
//   ① 她想主动找人聊一个**新话题**时：先戳对方一下（send_poke / send_group_poke / group_poke，
//      就是 qq_poke 用的那套动作），**紧接着**主动说一句话把话题开起来；
//   ② 同一个群 + 同一个人这种"主动戳 + 开口"用过一次就进冷却 ——
//      读 behavior.proactive_poke.cooldown_minutes（默认 **60 分钟**），冷却期内不许再主动戳同一个人；
//   ③ 每个群每小时最多主动戳开 behavior.proactive_poke.hourly_max 次（默认 **3 次**）；
//   ④ 跟现有的睡眠 / 静音 / 命令模式 / 爸爸在场 / 无人在线判断**对齐**：这些情况一个都不许主动戳。
//
// 落地方式（跟 mood.js / mute.js 一个套路）：
//   · 判定逻辑全在这个文件里，写成**纯函数**（好离线自测：不联网、不发消息、不碰真人数据）；
//   · 真正的"戳"和"说话"由 bot.js 调（它才有 transport / 语气闸门 / 去重）；
//   · 状态（谁什么时候被戳过、每个群这一小时戳了几下）落盘 data/proactive_poke.json，重启不丢。
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.CYBER_AVATAR_DATA_DIR || join(ROOT, 'data');

/**
 * 状态文件默认位置。
 * 🔒 自测保护（照抄 qq_actions.js 里 remindersFile 的教训）：测试进程会把 CYBER_AVATAR_CONFIG
 *    指到别的文件，或者直接给 CYBER_AVATAR_PROACTIVE_POKE_STATE 一个临时路径 ——
 *    绝不能拿假时间往**真实**的 data/proactive_poke.json 里写（会把真人的冷却时间改歪）。
 */
function defaultStateFile() {
  const norm = (p) => String(p).replace(/[\\/]+/g, '/').toLowerCase();
  const cfgEnv = String(process.env.CYBER_AVATAR_CONFIG || '');
  if (cfgEnv && norm(cfgEnv) !== norm(join(ROOT, 'config.json'))) return join(DATA, 'tmp', '_testproactivepoke.json');
  return join(DATA, 'proactive_poke.json');
}

let FILE = process.env.CYBER_AVATAR_PROACTIVE_POKE_STATE || defaultStateFile();

/** 自测/脚本改状态文件路径（跟 mood.js 的 setMoodPaths 一个道理） */
export function setProactivePokePaths(p = {}) {
  if (p && p.state) FILE = p.state;
  return FILE;
}

export const PROACTIVE_POKE_DEFAULTS = {
  enabled: true,          // 主动戳总开关（false = 完全不管，一次都不戳）
  cooldown_minutes: 60,   // 同群同人冷却（爸爸指定：默认 60 分钟）
  hourly_max: 3,          // 每群每小时最多主动戳开几次（爸爸指定：默认 3 次）
  global_gap_minutes: 30, // 🆕 2026-10-17 爸爸："10 分钟是不是有点太短了" —— **全局**两次主动戳之间至少隔多久
                          //   （不分群：她连着在 A 群、B 群各戳一次那种"扎堆"也被这条挡住；10 分钟太密，改成 30）
  idle_minutes: 5,        // 群里至少安静这么久（没人说话）她才去主动开新话题
  fresh_minutes: 45,      // 目标必须"最近说过话"（=人还在线上）的窗口
  min_gap_seconds: 60,    // 同一个群两次主动戳之间至少隔多久（防连着戳两个人）
  followup_delay_ms: 800, // 戳完到开口的间隔（"紧接着说一句话"）
  max_per_day: 20,        // 一天最多主动戳开几次（防整夜刷屏）
};

const dayKeyOf = (ts) => new Date(ts).toLocaleDateString('sv-SE');   // YYYY-MM-DD（本地时区）
const msOf = (t) => { const v = Number(t) || 0; return v > 1e12 ? v : v * 1000; };
const isQQ = (s) => /^\d{5,}$/.test(String(s || ''));

/** 读配置：behavior.proactive_poke（缺项就用 PROACTIVE_POKE_DEFAULTS） */
export function proactivePokeCfg(cfg) {
  const raw = (cfg && cfg.behavior && cfg.behavior.proactive_poke) || {};
  const out = { ...PROACTIVE_POKE_DEFAULTS };
  for (const k of Object.keys(PROACTIVE_POKE_DEFAULTS)) {
    const v = raw[k];
    if (v === undefined || v === null || v === '') continue;
    if (typeof PROACTIVE_POKE_DEFAULTS[k] === 'number') {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) out[k] = n;
    } else {
      out[k] = !!v;
    }
  }
  out.enabled = raw.enabled !== false;
  // 硬底线：冷却/上限被配成 0 会变成"无限戳"，一律抬到 1
  out.cooldown_minutes = Math.max(1, out.cooldown_minutes);
  out.hourly_max = Math.max(1, out.hourly_max);
  out.max_per_day = Math.max(1, out.max_per_day);
  out.global_gap_minutes = Math.max(1, out.global_gap_minutes);
  return out;
}

// ---------- 状态读写（people=同群同人冷却；groups=每群每小时次数；day=当天总次数；lastAnyAt=全局最后一次） ----------
const emptyState = () => ({ people: {}, groups: {}, day: { key: '', count: 0 }, lastAnyAt: 0 });

export function readPokeState() {
  let s = emptyState();
  try {
    if (existsSync(FILE)) {
      const j = JSON.parse(readFileSync(FILE, 'utf8').replace(/^\uFEFF/, ''));
      if (j && typeof j === 'object') {
        s = {
          people: (j.people && typeof j.people === 'object') ? j.people : {},
          groups: (j.groups && typeof j.groups === 'object') ? j.groups : {},
          day: { key: String((j.day && j.day.key) || ''), count: Number((j.day && j.day.count) || 0) },
          // 🆕 全局最后一次主动戳（跨所有群）：爸爸觉得"10 分钟太短"→ 用它做全局间隔
          lastAnyAt: Number((j.lastAnyAt || 0)) || 0,
        };
      }
    }
  } catch { /* 读坏了就当没戳过：读不出来只会让她这轮不动，绝不会多戳 */ }
  return s;
}

function writePokeState(s) {
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    writeFileSync(FILE, JSON.stringify(s, null, 2) + '\n', 'utf8');
  } catch { /* 写不进去也不影响这一轮发送 */ }
  return s;
}

const personKey = (gid, uid) => `${String(gid)}:${String(uid)}`;

/** 同群同人还剩多久冷却（毫秒，0 = 可以戳） */
export function personCooldownLeft(gid, uid, cfgOrC, now = Date.now(), state = readPokeState()) {
  const c = (cfgOrC && cfgOrC.cooldown_minutes !== undefined) ? cfgOrC : proactivePokeCfg(cfgOrC);
  const rec = state.people && state.people[personKey(gid, uid)];
  const at = Number((rec && rec.at) || 0);
  if (!at) return 0;
  return Math.max(0, at + c.cooldown_minutes * 60000 - now);
}

/** 这个群最近一小时内主动戳开了几次（滚动窗口） */
export function groupHourCount(gid, now = Date.now(), state = readPokeState()) {
  const g = state.groups && state.groups[String(gid)];
  const times = g && g.times;
  if (!Array.isArray(times)) return 0;
  return times.filter((t) => Number.isFinite(Number(t)) && now - Number(t) < 3600 * 1000).length;
}

/** 这个群上次主动戳是什么时候（0 = 从没戳过） */
export function groupLastAt(gid, state = readPokeState()) {
  const g = state.groups && state.groups[String(gid)];
  const at = Number((g && g.lastAt) || 0);
  return at > 0 ? at : 0;
}

/** 今天一共主动戳开了几次 */
export function dayCount(now = Date.now(), state = readPokeState()) {
  const key = String((state.day && state.day.key) || '');
  return key === dayKeyOf(now) ? Number((state.day && state.day.count) || 0) : 0;
}

/** 全局（不分群）距上次主动戳还剩多久（毫秒，0 = 可以戳） */
export function globalGapLeft(cfgOrC, now = Date.now(), state = readPokeState()) {
  const c = (cfgOrC && cfgOrC.global_gap_minutes !== undefined) ? cfgOrC : proactivePokeCfg(cfgOrC);
  const at = Number((state && state.lastAnyAt) || 0);
  if (!at) return 0;
  return Math.max(0, at + c.global_gap_minutes * 60000 - now);
}

/**
 * 记一笔"这次主动戳 + 开口真的发出去了"（**发成功之后**才调；失败不算次数）。
 * @returns {object} 新的状态
 */
export function noteProactivePoke(gid, uid, now = Date.now()) {
  const s = readPokeState();
  const g = String(gid);
  // 人级冷却
  s.people[personKey(g, uid)] = { at: now, gid: g, uid: String(uid) };
  // 群级：滚动一小时的次数 + 上次时间
  const gi = (s.groups[g] && typeof s.groups[g] === 'object') ? s.groups[g] : { times: [] };
  const times = (Array.isArray(gi.times) ? gi.times : [])
    .map(Number)
    .filter((t) => Number.isFinite(t) && now - t < 3600 * 1000);
  times.push(now);
  s.groups[g] = { times: times.slice(-60), lastAt: now };
  // 日计数
  const key = dayKeyOf(now);
  const before = String((s.day && s.day.key) || '') === key ? Number((s.day && s.day.count) || 0) : 0;
  s.day = { key, count: before + 1 };
  // 全局最后一次（跨群）：给"全局间隔"用，避免她在好几个群连着戳
  s.lastAnyAt = now;
  // 清理 7 天前的旧冷却记录（不然文件越攒越大）
  for (const [k, v] of Object.entries(s.people)) {
    if (now - Number((v && v.at) || 0) > 7 * 24 * 3600 * 1000) delete s.people[k];
  }
  return writePokeState(s);
}

/** 自测用：清空状态 */
export function resetProactivePoke() {
  return writePokeState(emptyState());
}
/**
 * 🚦 闸门：现在能不能主动戳这个人？
 *   flags 由 bot.js 填（只有它知道睡眠/静音/命令模式/爸爸在场/无人在线）：
 *     asleep         睡着/小睡中
 *     muted          静音中（主人让闭嘴）
 *     active         值守开着（behavior.avatar_active === true）
 *     inActiveWindow 在活跃时段内
 *     allowed        这个群被允许发言
 *     commandMode    本群开着命令模式
 *     fatherAround   爸爸（大号）刚在本群说过话
 *     idleMinutes    群里已经安静了多少分钟
 *     noOneAround    最近没有任何真实群友说话（=无人在线）
 * @returns {{ok:boolean, code:string, why:string, cfg:object}}
 */
export function judgeProactivePoke({ cfg, gid, uid = '', now = Date.now(), flags = {}, state = readPokeState() }) {
  const c = proactivePokeCfg(cfg);
  const no = (code, why) => ({ ok: false, code, why, cfg: c });

  // ① 总开关
  if (!c.enabled) return no('disabled', '主动戳开关关着（behavior.proactive_poke.enabled=false）');
  // ② 睡眠 / 静音（跟 checkMoodBored、shouldReply 的闸门顺序一致）
  if (flags.asleep) return no('asleep', '她睡着了（睡眠/小睡中）→ 不主动戳人');
  if (flags.muted) return no('muted', '静音中（主人让闭嘴）→ 不主动戳人');
  // ③ 值守 / 时段 / 群允许
  if (flags.active === false) return no('inactive', '值守没开（behavior.avatar_active != true）→ 不主动戳人');
  if (flags.inActiveWindow === false) return no('outside_hours', '当前不在活跃时段 → 不主动戳人');
  if (flags.allowed === false) return no('group_not_allowed', '这个群没被允许发言 → 不主动戳人');
  // ④ 命令模式 / 爸爸在场
  if (flags.commandMode) return no('command_mode', '本群开着命令模式（爸爸在办公）→ 不主动戳人');
  if (flags.fatherAround) return no('father_around', '爸爸（大号）刚在这个群说过话 → 不主动戳人');
  // ⑤ 无人在线 / 群里还很热闹
  if (flags.noOneAround) return no('nobody_around', '最近没有真实群友说过话（无人在线）→ 不主动戳人');
  if (flags.idleMinutes !== undefined && flags.idleMinutes !== null) {
    const idle = Number(flags.idleMinutes);
    if (Number.isFinite(idle) && idle < c.idle_minutes) {
      return no('too_lively', `群里刚还有人说话（只安静了 ${Math.max(0, Math.round(idle))} 分钟 < ${c.idle_minutes}）→ 这轮不戳`);
    }
  }
  // ⑥ 群级限流：每小时上限 + 两次之间的最小间隔
  const hourCount = groupHourCount(gid, now, state);
  if (hourCount >= c.hourly_max) {
    return no('hourly_cap', `本群这一小时已经主动戳开 ${hourCount} 次（上限 ${c.hourly_max}）→ 不主动戳人`);
  }
  const lastAt = groupLastAt(gid, state);
  if (lastAt && now - lastAt < c.min_gap_seconds * 1000) {
    return no('min_gap', `本群上一次主动戳才过 ${Math.round((now - lastAt) / 1000)} 秒（至少隔 ${c.min_gap_seconds} 秒）→ 这轮不戳`);
  }
  // ⑦ 当日总量
  const dc = dayCount(now, state);
  if (dc >= c.max_per_day) return no('daily_cap', `今天已经主动戳开 ${dc} 次（上限 ${c.max_per_day}）→ 不主动戳人`);
  // ⑦-b 🆕 全局间隔（不分群）：爸爸 2026-10-17"10 分钟是不是有点太短了" → 默认 30 分钟才允许下一次
  //     （以前只有"每群各自"的限制，她可以在 A 群戳完立刻去 B 群戳，看着就是扎堆骚扰）
  const gLeft = globalGapLeft(c, now, state);
  if (gLeft > 0) {
    return no('global_gap', `刚主动戳过（${Math.ceil(gLeft / 60000)} 分钟后才允许下一次，全局间隔 ${c.global_gap_minutes} 分钟）→ 这轮不戳`);
  }
  // ⑧ 人级冷却（爸爸重点要求：同群同人用过一次就冷却 60 分钟）
  if (uid) {
    const left = personCooldownLeft(gid, uid, c, now, state);
    if (left > 0) {
      return no('person_cooldown', `同群同人还在冷却（${uid} 还要等 ${Math.ceil(left / 60000)} 分钟）→ 不戳他`);
    }
  }
  return { ok: true, code: 'ok', why: '', cfg: c };
}

/**
 * 挑一个可以主动戳的人：最近 fresh_minutes 内说过话、不在冷却、不是她自己、不是爸爸。
 * 优先挑**最近说过话**的那个（最可能还在手机边上）。
 *
 * 🧠 2026-10-17 爸爸定过的口径（别再"好心"加过滤）：
 *   「这个群的 AI 都挺有意思的，当正常群友对待就行了」
 *   → **不许**按名字里有没有 AI / 机器人 / bot 去排除谁；群里那些 AI 号就是普通群友，
 *     一样可以被挑中、一样进冷却。唯一的例外永远只有：她自己、爸爸（大号/小号）。
 * @param {{cfg:object, gid:string, msgs:Array, now?:number, selfQq?:string, masterQq?:string, state?:object}} o
 * @returns {{uid:string, name:string, lastAt:number, text:string}|null}
 */
export function pickProactiveTarget({ cfg, gid, msgs = [], now = Date.now(), selfQq = '', masterQq = '', state = readPokeState() }) {
  const c = proactivePokeCfg(cfg);
  const self = String(selfQq || '');
  const master = String(masterQq || '');
  const cutoff = now - c.fresh_minutes * 60000;
  const best = new Map();      // uid -> 最新一条
  for (const m of Array.isArray(msgs) ? msgs : []) {
    if (!m || typeof m !== 'object') continue;
    if (m.self === true || m.ai === true) continue;          // 她自己说的不算
    const uid = String(m.uid || '');
    if (!isQQ(uid)) continue;
    if (uid === self || uid === master) continue;            // 不戳自己、不戳爸爸
    const t = msOf(m.t);
    if (!t || t < cutoff || t > now + 60000) continue;       // 太久没说话 = 不在线
    if (personCooldownLeft(gid, uid, c, now, state) > 0) continue;   // 还在冷却
    const prev = best.get(uid);
    if (!prev || t > prev.lastAt) {
      best.set(uid, { uid, name: String(m.name || uid), lastAt: t, text: String(m.text || '') });
    }
  }
  if (!best.size) return null;
  let win = null;
  for (const v of best.values()) if (!win || v.lastAt > win.lastAt) win = v;
  return win;
}

/** 群里最近一条消息的时间（用来算"安静了多久"）；没有就 0 */
export function lastMsgAt(msgs = []) {
  let at = 0;
  for (const m of Array.isArray(msgs) ? msgs : []) {
    const t = msOf(m && m.t);
    if (t > at) at = t;
  }
  return at;
}

// ---------- 开口那句话（她主动开新话题用的，措辞要像她本人） ----------
export const PROACTIVE_OPENER_SYSTEM =
  '你不是 AI，你就是群里那个人。现在群里安静了一会儿，你想主动找个话题跟对方聊。' +
  '说话要短、口语、像真人随手发的，可以带一点情绪（好奇/关心/分享）。' +
  '不要提"戳""提示""系统"，不要解释你在干什么，不要用括号写动作，不要输出多条，也不要 @ 对方。';

/**
 * 拼给模型的消息（AI 生成开口句用；失败就走 fallbackOpener）
 * @param {{name?:string, uid?:string, recent?:Array<{name?:string,text?:string}>, nick?:string}} o
 */
export function buildOpenerMessages({ name = '', recent = [], nick = '' } = {}) {
  const lines = (Array.isArray(recent) ? recent : [])
    .slice(-8)
    .map((m) => `${String(m && m.name ? m.name : '某人')}：${String((m && m.text) || '').replace(/\s+/g, ' ').slice(0, 60)}`)
    .join('\n');
  const me = nick ? `你在这个群叫「${nick}」。` : '';
  const who = name ? `你想找「${name}」开个新话题。` : '你想找群里一个人开个新话题。';
  return [
    { role: 'system', content: PROACTIVE_OPENER_SYSTEM + me },
    {
      role: 'user',
      content: `${who}\n群里刚才最后几句话：\n${lines || '（大家都没说话，安静了一会儿）'}\n\n` +
        '请你说一句能开起新话题的话（可以问对方近况、聊刚才的事、分享个小发现），20 个字以内，只输出这一句话。',
    },
  ];
}

/** 兜底开口句（模型不可用 / 输出为空时用）：几种日常口气随机一条 */
export function fallbackOpener({ name = '', now = Date.now() } = {}) {
  const who = String(name || '').trim() || '在不在';
  const pool = [
    `${who}，在忙吗？`,
    `突然想问你件事，${who}～`,
    `${who} 今天过得咋样？`,
    `喂，${who}，刚才那事儿我还在想。`,
    `${who}，你在干嘛呢？`,
  ];
  const i = Math.abs(Math.floor(Number(now) / 1000)) % pool.length;
  return pool[i];
}

/** 清理模型输出：去掉引号、@、前后缀、"戳了戳你"这种动作描写，只留一句话 */
export function cleanOpener(raw, { maxChars = 60 } = {}) {
  let s = String(raw || '')
    .replace(/^(?:好的|嗯|行)[，,。!！\s]+/, '')
    .replace(/^\s*(?:\/\/|【.*?】)/, '')
    .replace(/\[CQ:[^\]]*\]/g, '')
    .replace(/^["'「『]|["'」』]$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // 只留第一句（防止她一次发一大段）
  const firstLine = s.split(/\n/)[0] || '';
  s = firstLine.trim().slice(0, maxChars);
  return s;
}
