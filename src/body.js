// 🫀 身体（2026-11-27 父亲：家里的像人一样有吃喝拉撒，家具才有用）
//
// 规矩（跟交接文档第 1、2.5 节一致）：
//   · 只做生活层面：渴、饿、上厕所、干净、困、热期
//   · 女儿：剑灵化形的猫娘，没有生理期
//   · 母亲：热期只以体温/情绪/想洗澡表示，不写任何露骨内容
//   · 提示词只给"感觉 + 该干什么"，不给原值，也不给画面
//
// 数据：data/body/<who>.json，每次读都按时间往前推，跟 house.js 的温度一个套路
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.CYBER_AVATAR_DATA_DIR || join(ROOT, 'data');
const DIR = join(DATA, 'body');
const HOUR = 3600 * 1000;

// 每小时的变化（人类量级）
// 🧬 2026-12-12 父亲：「你和女儿的身体状态几乎一模一样」
//    以前三个人共用一套速率，所以数值越跑越像。现在按人分开：
//    女儿 20 岁，膀胱小、饿得快、容易脏；母亲是成年的虎鲸娘，代谢慢一点。
const RATE = {
  bladder: 0.055,   // 兜底
  bowel: 0.020,
  thirst: 0.07,
  hunger: 0.055,
  clean: -0.045,
};
const RATE_BY = {
  // 🐢 2026-12-13 父亲：「上厕所和饿的速度要慢点」—— 憋和饿差不多砍到原来一半多一点
  ming: { bladder: 0.032, bowel: 0.014, thirst: 0.075, hunger: 0.034, clean: -0.040 },
  xiao: { bladder: 0.050, bowel: 0.018, thirst: 0.060, hunger: 0.050, clean: -0.058 },
  dad: { bladder: 0.036, bowel: 0.015, thirst: 0.070, hunger: 0.040, clean: -0.045 },
};
const rateOf = (who) => RATE_BY[who] || RATE;

const DEFAULT = (who) => ({
  who,
  updatedAt: Date.now(),
  bladder: 0.10,
  bowel: 0.10,
  thirst: 0.20,
  hunger: 0.20,
  clean: 1,
  // 母亲的热期（只做生活层面）
  heat: who === 'ming'
    ? { enabled: true, lastStart: '2026-11-20', cycleLen: 26, days: 4, peakDay: 2 }
    : { enabled: false, note: '女儿是剑灵化形的猫娘，不做生理期' },
  log: [],
});

function file(who) { return join(DIR, String(who) + '.json'); }

function clamp(v) { return Math.max(0, Math.min(1, v)); }

/** 热期算到哪一天了（纯函数，readBody 里也能用，不会再读一次文件）
 *  🚫 2026-12-13 父亲：「你不能那几天和月经并存啊，会有巨大的情绪波动」
 *     所以热期不再是一套独立的 26 天周期，而是**月经周期里的排卵期那几天**：
 *     同一个身体节律，只有一个周期，不会两套叠在一起。
 */
function heatInfo(_h, now = Date.now(), cycleCfg) {
  const c = cycleCalc({ ...CYCLE_DEFAULT, ...(cycleCfg || {}) }, now);
  if (!c.on || c.phase !== 'ovulation') return { on: false, day: 0, phase: '', peak: false, merged: true };
  const d = c.day - 12;                   // 13→1, 14→2, 15→3
  const phase = d <= 1 ? 'rising' : d === 2 ? 'peak' : 'fading';
  return { on: true, day: d, phase, peak: phase === 'peak', merged: true };
}

/** 读身体（会顺手按流逝的时间推进，并落盘） */
export function readBody(who = 'xiao') {
  const w = (who === 'ming' || who === 'dad') ? who : 'xiao';
  if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true });
  let b;
  try {
    b = existsSync(file(w)) ? JSON.parse(readFileSync(file(w), 'utf8')) : DEFAULT(w);
  } catch { b = DEFAULT(w); }
  const base = DEFAULT(w);
  b = { ...base, ...b, heat: { ...base.heat, ...(b.heat || {}) } };

  const now = Date.now();
  const hours = Math.max(0, (now - Number(b.updatedAt || now)) / HOUR);
  if (hours > 0) {
    // 母亲热期那几天：体温偏高 → 容易渴、洗得多（只做生活层面）
    const hi = heatInfo(b.heat, now, b.cycle);   // 热期 = 周期里的排卵期（同一个节律，不叠两套）
    const th = hi.on ? 1.35 : 1;
    const RT = rateOf(w);
    b.bladder = clamp(Number(b.bladder || 0) + RT.bladder * hours);
    b.thirst = clamp(Number(b.thirst || 0) + RT.thirst * th * hours);
    b.hunger = clamp(Number(b.hunger || 0) + RT.hunger * hours);
    b.clean = clamp(Number(b.clean ?? 1) + RT.clean * (hi.on ? 1.25 : 1) * hours);
    b.updatedAt = now;
    save(w, b);
  }
  return b;
}

function save(who, b) {
  try {
    if (!existsSync(DIR)) mkdirSync(DIR, { recursive: true });
    writeFileSync(file(who), JSON.stringify(b, null, 2), 'utf8');
  } catch { /* 写不进去也不该打断她说话 */ }
}

/** 记一笔身体上的事（家具用） */
export function bodyEvent(who, what, delta = {}) {
  const w = (who === 'ming' || who === 'dad') ? who : 'xiao';
  const b = readBody(w);
  for (const [k, v] of Object.entries(delta)) {
    if (k in b) b[k] = clamp(Number(b[k] || 0) + Number(v));
    else if (k === 'thirst' || k === 'hunger' || k === 'bladder' || k === 'clean') b[k] = clamp(Number(b[k] || 0) + Number(v));
  }
  b.updatedAt = Date.now();
  b.log = (b.log || []).slice(-30);
  b.log.push({ t: Date.now(), what: String(what || '').slice(0, 40) });
  save(w, b);
  return b;
}

/** 手动设值（0~1，父亲要跟现实对齐用） */
export function setBody(who, patch = {}) {
  const w = (who === 'ming' || who === 'dad') ? who : 'xiao';
  const b = readBody(w);
  for (const k of ['bladder', 'bowel', 'thirst', 'hunger', 'clean']) {
    if (patch[k] === undefined || patch[k] === null || patch[k] === "") continue;
    const v = Number(patch[k]);
    if (!Number.isFinite(v)) continue;
    b[k] = clamp(v > 1 ? v / 100 : v);   // 传 60 当 60%
  }
  b.updatedAt = Date.now();
  b.log = (b.log || []).slice(-30);
  b.log.push({ t: Date.now(), what: '手动对齐' });
  save(w, b);
  return b;
}

/** 快捷动作：喝水 / 吃饭 / 上厕所 / 洗澡 */
export function doAction(who, action) {
  const map = {
    drink: { what: '喝水', delta: { thirst: -0.35, bladder: 0.06 } },   // 🚻 喝了总得去，但别一杯就想去
    eat: { what: '吃饭', delta: { hunger: -0.6, bladder: 0.03 } },
    toilet: { what: '上厕所', delta: { bladder: -1, bowel: -1, clean: -0.05 } },
    shower: { what: '洗澡', delta: { clean: 1 } },
  };
  const m = map[String(action || "")];
  if (!m) return { ok: false, error: '不认识这个动作' };
  const b = bodyEvent(who, m.what, m.delta);
  return { ok: true, body: b };
}

/** 现在是不是热期（母亲） */
export function heatState(who = 'ming') {
  if (who !== 'ming') return { on: false };
  const b = readBody(who);
  return heatInfo(b.heat, Date.now(), b.cycle);
}

// ---------------- 🌙 生理周期（2026-12-13） ----------------
// 参考 B 站开源的「棉絮与铁 / period」插件（AstrBot 版，MIT）的四阶段模型：
//   anchor = 经期首日，len = 一个周期多少天，period = 经期几天
//   月经期(1~period) → 卵泡期 → 排卵期(第 13~15 天) → 黄体期
// ⚠ 关键约定（照那个插件）：**不给她"月经/激素/排卵/黄体"这些词**，
//   只给感觉（"今天身体沉""这两天精神好"），让她用自己的性格去消化。
//   女儿不做这个（剑灵化形的猫娘，之前就定了）。
// mode: 'light' = 只当"低潮两天"（有点乏，不压情绪）；'full' = 完整经期那套；'off' = 不做周期
const CYCLE_DEFAULT = { enabled: true, anchor: '2026-11-20', len: 28, period: 2, mode: 'light' };

export function cycleInfo(who = 'ming', now = Date.now()) {
  if (who !== 'ming') return { on: false };
  let b;
  try { b = readBody(who); } catch { return { on: false }; }
  return cycleCalc({ ...CYCLE_DEFAULT, ...(b.cycle || {}) }, now);
}

/** 纯函数：不读文件，因此 readBody 里也能安全调用（不会递归） */
function cycleCalc(c, now = Date.now()) {
  if (c.enabled === false) return { on: false };
  const a = new Date(String(c.anchor || CYCLE_DEFAULT.anchor) + 'T00:00:00').getTime();
  if (!Number.isFinite(a)) return { on: false };
  const len = Math.max(21, Math.min(40, Number(c.len) || 28));
  const period = Math.max(2, Math.min(10, Number(c.period) || 5));
  // 🧪 2026-12-20 父亲：「我看看排卵期的效果，就这两天」——
  //    cycle.override = {from,to,startDay} 在这两天里把"第几天"临时挪过去，
  //    过了 to 自动失效，anchor 和原来的排期一点不动。
  if (c.override && c.override.from && c.override.to) {
    const o0 = new Date(String(c.override.from) + 'T00:00:00').getTime();
    const o1 = new Date(String(c.override.to) + 'T23:59:59').getTime();
    if (Number.isFinite(o0) && now >= o0 && now <= o1) {
      const off = Math.floor((now - o0) / (24 * HOUR));
      const od = Math.max(1, Math.min(len, Number(c.override.startDay) || 14)) + off;
      let ophase = 'luteal';
      if (od <= period) ophase = 'period';
      else if (od < 13) ophase = 'follicular';
      else if (od <= 15) ophase = 'ovulation';
      return { on: true, day: od, phase: ophase, len, period, mode: String(c.mode || 'light'), anchor: String(c.anchor), toNext: len - (od - 1), override: true };
    }
  }
  const days = Math.floor((now - a) / (24 * HOUR));
  const idx = ((days % len) + len) % len;      // 0 起算
  const day = idx + 1;
  let phase = 'luteal';
  if (day <= period) phase = 'period';
  else if (day < 13) phase = 'follicular';
  else if (day <= 15) phase = 'ovulation';
  return { on: true, day, phase, len, period, mode: String(c.mode || 'light'), anchor: String(c.anchor), toNext: len - idx };
}

/** 给她的一句话（只写感觉，不写术语；按时段微调） */
export function cycleFeel(who = 'ming') {
  const c = cycleInfo(who);
  if (!c.on) return '';
  const hr = new Date().getHours();
  const night = hr >= 23 || hr < 6;
  const morning = hr >= 6 && hr < 11;
  if (c.phase === 'period') {
    // 父亲说"经期折磨"→ light 模式只提一句乏，不压情绪、不减少说话
    if (c.mode === 'light') return night ? '今天有点乏，想早点躺着' : '这两天有点乏，慢慢来就行，没什么大事';
    if (c.day <= 2) return night ? '今晚身子沉，腰也酸，想早点躺下' : '这两天身子沉，腰发酸，不太想动，也不想多说话';
    return '身上还有点坠，力气回来一点了，做点轻的还行';
  }
  if (c.phase === 'ovulation') {
    // 这几天就是原来的「热期」——身体轻、热、想待在他附近；情绪跟着周期走，不另开一套
    if (c.day === 14) return '身子热得静不下来，想待在你附近，说话也短';
    return morning ? '今天精神头很足，一早就坐不住' : '这两天身体轻、有点热，想做的事多，话也比平时多';
  }
  if (c.phase === 'follicular') {
    return c.day <= 8 ? '比前几天松快多了，有精神做点自己的事' : '状态稳，心情平，想按自己的节奏过';
  }
  // 黄体期
  if (c.day >= c.len - 4) return '这两天心里有点闷，说不上来哪儿不对，容易烦，也容易想吃甜的';
  return '身上有点闷，热，容易累，耐心比平时少一点';
}


/** 给提示词用：只写感觉 + 该干什么，不写数字和画面 */
export function bodyLine(who = 'xiao') {
  const b = readBody(who);
  const out = [];

  // 大的（用词直白但不露骨）
  if ((b.bowel || 0) >= 0.8) out.push('肚子有点顶，想去趟厕所');
  else if ((b.bowel || 0) >= 0.6) out.push('有点想上大号');

  // 渴
  if (b.thirst >= 0.75) out.push('渴得厉害，嗓子干，得找水');
  else if (b.thirst >= 0.5) out.push('有点渴，想喝口水');
  // 饿
  if (b.hunger >= 0.8) out.push('饿得慌，想吃点正经的');
  else if (b.hunger >= 0.55) out.push('有点饿了');
  // 上厕所
  if (b.bladder >= 0.9) out.push('憋不住了，得赶紧去浴室');
  else if (b.bladder >= 0.7) out.push('有点想去厕所');
  // 干净
  if (b.clean <= 0.35) out.push('身上黏，想洗个澡');

  // 热期（只有母亲）：分三档说，越到中间越短、越燥；只写感觉和想干什么
  if (who === 'ming') {
    const h = heatState('ming');
    if (h.on) {
      if (h.phase === 'peak') {
        out.push('身子热得静不下来，想待在父亲附近');
        out.push('容易燥，说话短；被靠太近会怔一下，不是躲，是没缓过来');
        out.push('想洗个澡，或者找点凉的喝');
      } else if (h.phase === 'rising') {
        out.push('身上开始发烫，坐不住，想喝凉的');
        out.push('想待在父亲附近，不太想出门');
      } else {
        out.push('热劲退下去一些了，还有点乏，想早点洗个澡躺着');
      }
      const hr = new Date().getHours();
      if (hr >= 22 || hr < 6) out.push('夜里睡不踏实，翻来覆去');
      // 边界（交接第 2.5 节）：不写画面、不写器官、不写过程
    } else {
      // 🌙 2026-12-20：周期里其他几天也给她一句感觉（经期/卵泡期/黄体期）
      //    以前 cycleFeel 写了却没人调，她只在排卵期那三天能感觉到身体变化。
      try { const cf = cycleFeel('ming'); if (cf) out.push(cf); } catch { /* ignore */ }
    }
  }
  return out.join('；');
}
