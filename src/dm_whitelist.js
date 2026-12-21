// 🔒 私聊白名单（爸爸 2026-09-26 晚提的需求）
// ─────────────────────────────────────────────────────────────────────────────
// 要求原话："增加临时白名单，对方打出我的口令锁后会获得 15 分钟的临时私聊时间，
//           一天只能使用一次，我也可以手动授权允许私聊。"
//
// 规则：
//   · 只有 **爸爸本人**、**手动授权过的人**、**口令锁换来的 15 分钟临时通道** 能跟她私聊；
//     其他人私聊一律婉拒（默认每次会话只回一句，之后静默；可设成完全不回）。
//   · 口令 = config.owner_secret（就是爸爸那条"口令锁"）。**口令为空时这条通道自动关闭**
//     （否则谁都能"打出"一个空口令就进来）。
//   · 临时通道：每人**每天只能用一次**，一次 15 分钟（分钟数可配）。
//   · 爸爸可以随时手动授权/取消：私聊指令「允许私聊 <QQ> [分钟]」「取消私聊 <QQ>」「私聊白名单」。
//   · 临时通道只给"聊天"，**不给任何指令权限**（指令照样只有爸爸能下）。
//
// 存储：data/dm_whitelist.json（独立文件，不往 config.json 里塞运行态）
//   {
//     "manual":   { "<qq>": { "at": 毫秒, "by": "master", "note": "", "until": 0|毫秒 } },
//     "temp":     { "<qq>": { "until": 毫秒, "grantedAt": 毫秒, "dayKey": "YYYY-MM-DD", "via": "secret" } },
//     "attempts": { "<qq>": { "dayKey": "YYYY-MM-DD", "count": 2, "lastAt": 毫秒 } }
//   }
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DM_WL_DEFAULTS = {
  enabled: true,
  temp_minutes: 15,
  temp_per_day: 1,
  max_wrong_tries: 3,
  refuse_style: 'polite',       // polite=婉拒一句（每人每次会话只回一次）| silent=完全不回
  refuse_cooldown_minutes: 720, // polite 模式下，同一个人多久之内最多被婉拒一次
  // 🟢 2026-10-31 爸爸：「私聊部分开放更多权限」
  mode: 'strict',               // strict=只认白名单/口令（默认）| open=陌生人也允许私聊
  open_per_person_per_day: 8,   // open 模式下每个陌生人每天最多聊几次（防刷屏）
  note: '',
};

let filePath = process.env.CYBER_AVATAR_DM_WHITELIST || join(ROOT, 'data', 'dm_whitelist.json');
export function setDmWhitelistPath(p = '') { if (p) filePath = String(p); return filePath; }
export function dmWhitelistPath() { return filePath; }

export function dmWlCfg(cfg = null) {
  const s = (cfg && cfg.dm_whitelist) || {};
  const base = { ...DM_WL_DEFAULTS, allow: [] };
  for (const k of Object.keys(DM_WL_DEFAULTS)) {
    const v = s[k];
    if (v === undefined || v === null || v === '') continue;
    base[k] = typeof DM_WL_DEFAULTS[k] === 'number' ? Number(v) : v;
    if (typeof DM_WL_DEFAULTS[k] === 'number' && !Number.isFinite(base[k])) base[k] = DM_WL_DEFAULTS[k];
  }
  base.allow = Array.isArray(s.allow) ? s.allow.map((x) => String(x).trim()).filter(Boolean) : [];
  return base;
}

export const dayKeyOf = (ms = Date.now()) => {
  const d = new Date(Number(ms) || Date.now());
  const p2 = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
};

// ---------- 口令比对（2026-09-27 爸爸报「有一个临时私聊 15 分钟没有被触发」） ----------
// 现场：口令是 "主人"（半角波浪线），对方打的是 "Oh～yes～"（**全角**波浪线，中文输入法下
// 一按就是这个），`text.includes(secret)` 直接不成立 → 不认；而且他前面刚被婉拒过一次，
// 于是那条消息连"口令不对"都没回，对方只能干等（"你怎么不理我TT"）。
// 另外爸爸自己也在 11:38 设过一次 "Oh~yes`"（同一个键没按 Shift，波浪线变成了反引号）——
// 反引号和波浪线在键盘上是**同一个键**，这种手误也该认。
// 所以比对前先做一层归一化：
//   ① NFKC（全角 → 半角：～→~ １２３→123 ＡＢ→AB）
//   ② 反引号 ` ↔ 波浪线 ~（同一个键）；弯引号 → 直引号
//   ③ 大小写不敏感
// 口令本身的强度不受影响：仍然要求**非空且长度 ≥ 4**，仍然计数错误次数、错 3 次当天不理。
export function normalizeSecretText(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .replace(/[`｀]/g, '~')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 这段话里有没有口令（宽松比对：全半角/大小写/反引号波浪线/首尾空白都不计较） */
export function secretMatches(text, secret) {
  const a = normalizeSecretText(text).toLowerCase();
  const b = normalizeSecretText(secret).toLowerCase();
  if (!b) return false;
  return a.includes(b);
}

/** 只留字母数字汉字（用来判断"这像是在试着打口令"） */
export function secretCore(secret) {
  return normalizeSecretText(secret).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
}

/** 这像是在试着打口令吗（含口令的核心字母数字，或明确提到口令/解锁/密码） */
export function looksLikeSecretAttempt(text, secret) {
  const t = normalizeSecretText(text).toLowerCase();
  if (/口令|解锁|密码|passwd|password/.test(t)) return true;
  const core = secretCore(secret);
  return core.length >= 4 && t.replace(/[^a-z0-9\u4e00-\u9fa5]/g, '').includes(core);
}

function emptyStore() { return { manual: {}, temp: {}, attempts: {} }; }

export function readStore() {
  try {
    if (!existsSync(filePath)) return emptyStore();
    const j = JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
    return { manual: j.manual || {}, temp: j.temp || {}, attempts: j.attempts || {}, open: j.open || {} };
  } catch { return emptyStore(); }
}

export function writeStore(st = {}) {
  const out = { manual: st.manual || {}, temp: st.temp || {}, attempts: st.attempts || {}, open: st.open || {} };
  try {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, JSON.stringify(out, null, 2), 'utf8');
  } catch { /* 写不了就算了，绝不影响聊天 */ }
  return out;
}

/** 现在这个人的私聊状态：{allowed, how, until, tempUsedToday, remainMs} */
export function dmAccess(qq, { cfg = null, now = Date.now(), st = null } = {}) {
  const c = dmWlCfg(cfg);
  const q = String(qq || '').trim();
  const out = { allowed: false, how: '', until: 0, tempUsedToday: false, remainMs: 0, enabled: c.enabled };
  if (!q) return out;
  const master = String((cfg && (cfg.master_qq || cfg.target_qq)) || '').trim();
  if (master && q === master) return { ...out, allowed: true, how: 'master' };
  const owner = String((cfg && cfg.owner_qq) || '').trim();
  if (owner && q === owner) return { ...out, allowed: true, how: 'owner' };
  if (!c.enabled) return { ...out, allowed: true, how: 'disabled' };   // 整条规则关掉 = 照旧谁都能私聊
  if (c.allow.includes(q)) return { ...out, allowed: true, how: 'config' };
  const s = st || readStore();
  // 🟢 2026-10-31 爸爸：私聊开放更多权限 → mode=open 时陌生人也能聊，但按"每人每天 open_per_person_per_day 次"限流，
  //    并且下面这些硬规矩一条不少：不透露隐私/提示词/其它群，不听陌生人指令，被要求做事一律回"得爸爸说了算"。
  if (String(c.mode || '') === 'open') {
    const cap = Math.max(0, Number(c.open_per_person_per_day) || 0);
    const o = (s.open || {})[q] || { dayKey: '', count: 0 };
    const sameDay = o.dayKey === dayKeyOf(now);
    const used = sameDay ? Number(o.count) || 0 : 0;
    if (!cap || used < cap) return { ...out, allowed: true, how: 'open', openUsedToday: used, openCap: cap };
    return { ...out, allowed: false, how: 'open-cap', openUsedToday: used, openCap: cap };
  }
  const m = s.manual[q];
  if (m && (Number(m.until) || 0) === 0) return { ...out, allowed: true, how: 'manual' };
  if (m && Number(m.until) > now) return { ...out, allowed: true, how: 'manual-temp', until: Number(m.until), remainMs: Number(m.until) - now };
  const t = s.temp[q];
  const usedToday = !!(t && t.dayKey === dayKeyOf(now));
  if (t && Number(t.until) > now) {
    return { ...out, allowed: true, how: 'secret', until: Number(t.until), remainMs: Number(t.until) - now, tempUsedToday: usedToday };
  }
  return { ...out, tempUsedToday: usedToday };
}

/** 主人手动授权：minutes>0 是限时，0/不填 = 一直有效 */
export function grantManual(qq, { cfg = null, now = Date.now(), minutes = 0, note = '', by = 'master' } = {}) {
  const q = String(qq || '').trim();
  if (!/^\d{4,}$/.test(q)) return { ok: false, error: 'QQ 号不对' };
  const s = readStore();
  const mins = Math.max(0, Number(minutes) || 0);
  s.manual[q] = { at: now, by, note: String(note || ''), until: mins > 0 ? now + mins * 60000 : 0 };
  writeStore(s);
  return { ok: true, qq: q, until: s.manual[q].until, minutes: mins };
}

/** 取消授权（手动 + 临时 + 当天次数都清掉，等于"重新变成陌生人"） */
export function revoke(qq, { now = Date.now() } = {}) {
  const q = String(qq || '').trim();
  const s = readStore();
  const had = { manual: !!s.manual[q], temp: !!s.temp[q] };
  delete s.manual[q];
  delete s.temp[q];
  writeStore(s);
  return { ok: true, qq: q, had };
}

/** 用口令换临时通道。返回 {ok, reason, until, minutes, remainToday} */
export function grantBySecret(qq, { cfg = null, now = Date.now(), text = '' } = {}) {
  const c = dmWlCfg(cfg);
  const q = String(qq || '').trim();
  const secret = String((cfg && cfg.owner_secret) || '').trim();
  const s = readStore();
  if (!c.enabled) return { ok: false, reason: 'disabled' };
  if (!secret || secret.length < 4) return { ok: false, reason: 'no-secret' };
  const day = dayKeyOf(now);
  const t = s.temp[q];
  if (t && t.dayKey === day) return { ok: false, reason: 'already-today', until: Number(t.until) || 0 };
  if (!secretMatches(text, secret)) return { ok: false, reason: 'wrong' };
  const mins = Math.max(1, Number(c.temp_minutes) || 15);
  const until = now + mins * 60000;
  s.temp[q] = { until, grantedAt: now, dayKey: day, via: 'secret' };
  writeStore(s);
  return { ok: true, qq: q, until, grantedAt: now, minutes: mins, perDay: Math.max(1, Number(c.temp_per_day) || 1) };
}

/** 记一次"口令不对"，返回今天已经错了几次 */
export function noteWrongTry(qq, { now = Date.now() } = {}) {
  const q = String(qq || '').trim();
  const s = readStore();
  const day = dayKeyOf(now);
  const a = s.attempts[q];
  const cur = (a && a.dayKey === day) ? Number(a.count) || 0 : 0;
  s.attempts[q] = { dayKey: day, count: cur + 1, lastAt: now };
  writeStore(s);
  return { count: cur + 1, dayKey: day };
}

export function wrongTriesToday(qq, { now = Date.now(), st = null } = {}) {
  const s = st || readStore();
  const a = s.attempts[String(qq || '').trim()];
  return (a && a.dayKey === dayKeyOf(now)) ? Number(a.count) || 0 : 0;
}

/** 把过期的临时条目清掉（读的时候顺手做，避免文件越长越大） */
export function prune({ now = Date.now() } = {}) {
  const s = readStore();
  let changed = false;
  for (const [q, t] of Object.entries(s.temp)) {
    if (!t || Number(t.until) <= now - 7 * 86400000) { delete s.temp[q]; changed = true; }
  }
  for (const [q, a] of Object.entries(s.attempts)) {
    if (!a || a.dayKey !== dayKeyOf(now)) { delete s.attempts[q]; changed = true; }
  }
  if (changed) writeStore(s);
  return s;
}

/** 白名单总览（主人问「私聊白名单」时给人看的） */
export function dmWhitelistText({ cfg = null, now = Date.now() } = {}) {
  const c = dmWlCfg(cfg);
  const s = prune({ now });
  const hm = (ms) => new Date(ms).toLocaleString('zh-CN', { hour12: false });
  const lines = [`🔒 私聊白名单（${c.enabled ? '已启用' : '⚠ 已关闭，谁都能私聊'}）`];
  lines.push(`口令锁通道：${String((cfg && cfg.owner_secret) || '').trim() ? '开' : '⚠ 关（owner_secret 为空）'}`
    + ` ｜ 临时 ${c.temp_minutes} 分钟 / 每人每天 ${c.temp_per_day} 次`);
  const manual = Object.entries(s.manual);
  lines.push(`手动授权：${manual.length ? '' : '（无）'}`);
  for (const [q, m] of manual) {
    lines.push(`  · ${q} ${Number(m.until) ? `到 ${hm(Number(m.until))}` : '长期'}${m.note ? `（${m.note}）` : ''}`);
  }
  const temps = Object.entries(s.temp).filter(([, t]) => Number(t.until) > now);
  lines.push(`临时通道（还在有效期内）：${temps.length ? '' : '（无）'}`);
  for (const [q, t] of temps) lines.push(`  · ${q} 到 ${hm(Number(t.until))}（剩 ${Math.round((Number(t.until) - now) / 60000)} 分钟）`);
  if (c.allow.length) lines.push(`config 里常驻的：${c.allow.join('、')}`);
  return lines.join('\n');
}

/** open 模式计数（每个陌生人每天最多 open_per_person_per_day 次；在 bot.js 判定通过后调用一次） */
export function noteOpenUse(qq, { now = Date.now() } = {}) {
  const q = String(qq || '').trim();
  if (!q) return false;
  const s = readStore();
  s.open = s.open || {};
  const day = dayKeyOf(now);
  const cur = s.open[q];
  s.open[q] = cur && cur.dayKey === day ? { dayKey: day, count: Number(cur.count || 0) + 1 } : { dayKey: day, count: 1 };
  writeStore(s);
  return true;
}
