// ✂ 断句（2026-10-06 爸爸要求）：把一整句拆成几个小句分条发出去，**单个小句 ≤15 字**。
//
// 为什么放在"发送前"这一层（和 🐱 猫娘模式同一个位置、同一个理由）：
//   · 原因不是"怕太长"，是**像人**——真人在 QQ 里不会一口气把 73 个字发成一条，
//     而是一句一句敲、每条也就十来个字（实测她自己的平均 73 字，87% 超过 30 字）。
//   · 交给提示词没用：模型会时而拆、时而忘，还可能拆在句子中间。
//   · 在出口统一拆 = 一个开关管住所有出口（群回复 / qq_send / 群发 / 提醒 / 私聊）。
//
// 只做"按标点断开 + 相邻小句合并"这一件事，**绝不碰** [at:] [reply:] [face:] [img:] 标记：
//   · 标记**不计入 15 字**（`[reply:1234567890]` 本身就 18 个字符，算进去就没法断句了）；
//   · 整段开头的标记（回复谁、@ 谁）**永远留在第一条**上，不会飞到后面几条去。
//
// 断法（从"最像人断句"到"最粗暴"）：
//   ① 句末标点后断：。！？；…～!?;      （"我先说个事。你别急。" → 两条）
//   ② 还没到 15 就继续在逗号顿号后断：，、,  （"我先说个事，你别急" → 两条）
//   ③ 仍然超长 → 每 15 字硬切（兜底，正常中文不会走到这）
//   ④ 断完再**把相邻的短句合并回去**，只要合起来不超过 15 字 ——
//      否则「好。行。嗯。」会被拆成三条碎话，比不拆还假。
import { loadConfig } from './config.js';

export const SPLIT_DEFAULTS = {
  enabled: true,        // 默认开（爸爸 2026-10-06 要求）
  max_chars: 15,        // ★ 单个小句最多几个字（不含标记）。爸爸 2026-10-06：15 → 20 → **定回 15**
  max_parts: 6,         // 一条回复最多拆几条（防刷屏）
  gap_min_ms: 350,      // 两条之间的最小停顿
  gap_max_ms: 1100,     // 最大停顿（随机，别像机器人定时发）
  min_reply_chars: 16,  // 整条不超过这个长度就别拆（15 字以内一句话本来就该一条发完）
};

/** 归一化配置 */
export function splitCfg(cfg = null) {
  const c = (cfg || loadConfig()) || {};
  const raw = (c.behavior && c.behavior.split_reply) || {};
  const out = { ...SPLIT_DEFAULTS };
  for (const k of Object.keys(SPLIT_DEFAULTS)) {
    const v = raw[k];
    if (v === undefined || v === null || v === '') continue;
    out[k] = (typeof SPLIT_DEFAULTS[k] === 'number') ? (Number.isFinite(Number(v)) ? Number(v) : SPLIT_DEFAULTS[k]) : v;
  }
  out.enabled = raw.enabled !== false;                 // 没写 = 开（爸爸要求默认开）
  out.max_chars = Math.max(4, out.max_chars);
  out.max_parts = Math.max(1, out.max_parts);
  return out;
}

/** 去掉 [at:] [reply:] [poke:] [img:] [face:] 这些卡片标记，只留人说的话（用来数长度） */
const plainLen = (s) => String(s ?? '').replace(/\[[^\]]*\]/g, '').replace(/\s/g, '').length;

/** 段末标点 / 次级标点 */
const END_PUNCT = /([。！？；…～!?;]+)/;
const MID_PUNCT = /([，、,]+)/;
const LEAD_MARK = /^(?:\s*\[(?:at|reply|poke|img|face|表情)\s*:[^\]]*\]\s*)+/;   // 整段开头的标记

/** 把一段按标点切成"小片"（片里带标点） */
function cutBy(s, re) {
  const parts = [];
  let last = 0;
  const str = String(s);
  const rx = new RegExp(re.source, 'g');
  let m;
  while ((m = rx.exec(str)) !== null) {
    const end = m.index + m[0].length;
    parts.push(str.slice(last, end));
    last = end;
  }
  if (last < str.length) parts.push(str.slice(last));
  return parts.filter((x) => x !== '');
}

/**
 * 硬切：每 max 个字一刀（兜底）。
 * 🩸 2026-10-09 修：以前只护着"数字"，结果把**英文单词和网址从中间劈开** ——
 *   实测她发出的两条是 `EADDRINUSE: address a` / `lready in use 127.0.0.1:3080`，
 *   连起来才是一句话，看着就是坏的。
 *   现在把"连续的 ASCII 词/URL/代码"当成一个整体：这一刀落在词中间时，往后挪到词尾
 *   （最多再多带 MAX_WORD_EXTRA 个字，免得一个超长 URL 把整条撑爆）。
 */
const WORD_CHAR_RE = /[A-Za-z0-9_.\-/:?&=#%+~@]/;
const MAX_WORD_EXTRA = 24;

function hardCut(s, max) {
  const chars = [...String(s)];
  const isWord = (c) => WORD_CHAR_RE.test(c || '');
  const arr = [];
  let buf = '';
  for (let i = 0; i < chars.length; i++) {
    buf += chars[i];
    if (plainLen(buf) >= max) {
      const next = chars[i + 1];
      // 正切在"词"中间 → 往后挪到词尾（别把单词/网址/路径劈开）
      if (isWord(chars[i]) && isWord(next)) {
        let j = i + 1;
        while (j < chars.length && isWord(chars[j]) && plainLen(buf) - max < MAX_WORD_EXTRA) { buf += chars[j]; j++; }
        i = j - 1;
      }
      arr.push(buf); buf = '';
    }
  }
  if (buf) arr.push(buf);
  return arr;
}

/**
 * 🧾 任务汇报标记（内部用，**永远到不了 QQ、也不会出现在任何可见文本里**）。
 *
 * 爸爸 2026-10-07 的原话："任务完成时的结果和回复需要一整段完整的，不然拆太碎了。"
 * 断句本来是为了"像人在打字"（闲聊十几字一条），但**办事汇报**恰恰相反：
 * 拆成十几条碎句，读的人要自己拼起来，反而更难看。
 * 所以：汇报 → 整条原样发出去；闲聊照旧拆。
 *
 * ⚠ 实现上**不往正文里塞标记字符**（早先试过 `[不拆句]` 前缀，结果它漏进了面板回执/测试断言：
 *   凡是"拿到字符串自己去发/去记"的地方都会看到它）。现在用一张旁路表：
 *   谁要发汇报，就把 { text } 这个对象登记一下 → 发送层问一句 isNoSplit(msg)，正文一个字符都不动。
 *   splitReply() 那两个老写法（标记 / opts.noSplit）继续兼容，但内部一律走这张表。
 */
export const NO_SPLIT_TAG = '[不拆句]';        // 兼容：**不再往正文里加**，只在极老的数据里可能见到
const NO_SPLIT_RE = /\s*\[不拆句\]\s*/g;
const noSplitMap = new WeakMap();

/**
 * 🧾 **按正文登记**"这条要整段发"（2026-10-11 补，爸爸："任务状态不分句"）。
 *
 * 为什么必须有它：`markNoSplit(msg)` 认的是**消息对象**，可传输层 `sendGroup(gid, text)` 收到的是
 * **字符串**（中间经过了 `stripSplitTag`/`String` 等好几道），WeakMap 那面旗子根本传不过去 →
 * `isNoSplit('...')` 只会去正文里找那个早就不写的旧标记 → 永远 false →
 * **任务汇报照样被拆成七八条**（实测 22:38:49 与 22:45:29 两次：1 条拆成 7 条、1 条拆成 8 条，都是汇报）。
 *
 * 现在：谁要发汇报，就把**这一段正文**登记一下（`markNoSplitText(text)`），发送层拿同一个字符串来问
 * `isNoSplit(text)` 就能查到。正文一个字符都不动（不塞标记），并且带 2 分钟有效期，
 * 免得"以后又发了一模一样的一句话"被误判成汇报。
 */
const noSplitTexts = new Map();                 // 正文 → 过期时间
const NO_SPLIT_TEXT_TTL = 120000;

export function markNoSplitText(text, ttlMs = NO_SPLIT_TEXT_TTL) {
  const s = String(text ?? '').trim();
  if (!s) return s;
  const now = Date.now();
  for (const [k, exp] of noSplitTexts) if (exp <= now) noSplitTexts.delete(k);   // 顺手清过期
  noSplitTexts.set(s, now + Math.max(1000, Number(ttlMs) || NO_SPLIT_TEXT_TTL));
  return s;
}

/** 把一条要发的消息登记成"整段发"（消息必须是对象；纯字符串请用 markNoSplitText(text)） */
export function markNoSplit(msg) {
  if (msg && typeof msg === 'object') {
    noSplitMap.set(msg, true);
    if (msg.text) markNoSplitText(msg.text);      // 🧾 顺手按正文本也登记一份（字符串传下去也能查到）
    return msg;
  }
  if (typeof msg === 'string') markNoSplitText(msg);
  return msg;
}

/** 这条消息是不是"整段发"（按对象登记过 / 按正文登记过 / 正文里带了老标记） */
export function isNoSplit(msg) {
  if (msg && typeof msg === 'object') {
    if (noSplitMap.get(msg) === true) return true;
    return wantsNoSplit(msg.text);
  }
  const s = String(msg ?? '');
  const exp = noSplitTexts.get(s.trim());
  if (exp && exp > Date.now()) return true;
  return wantsNoSplit(s);
}

/** 这条文本要不要"整段发"（老标记 或 按正文登记过的汇报） */
export function wantsNoSplit(text) {
  const s = String(text ?? '');
  const exp = noSplitTexts.get(s.trim());
  if (exp && exp > Date.now()) return true;
  return s.includes(NO_SPLIT_TAG);
}

/** 剥掉老的内部标记（老数据/老调用点兜底，防止它被发出去） */
export function stripSplitTag(text) {
  return String(text ?? '').replace(NO_SPLIT_RE, ' ').replace(/[ \t]{2,}/g, ' ').trim();
}

// 一条小句末尾的标点（要抹掉的那种）
// 🖊 2026-10-08 起：句号/感叹/问号/分号/逗号 都抹（逗号是 10-09 加的 —— 爸爸：
//   "有断句了就不需要在每个单句的句末带标点符号了"；实测她 40 条里有 9 条尾巴挂着「，」）。
// ⚠ 但「～」「…」**不抹** —— 那不是句子标点，是她的语气（「喵～」「真的吗……」），抹掉就不像她了。
const TAIL_PUNCT_RE = /[。！？；，、,:;!?]+$/;
// 硬切/按逗号切之后，有些小句**开头**会留下一个逗号（"…，可用喵～"）→ 也要抹掉
const HEAD_PUNCT_RE = /^[。！？；，、,:;!?]+/;
// 抹掉标点之后剩得太太太短（"好。""嗯。"这种），就别单独发一条，并回上一条去
const TOO_SHORT_AFTER_TRIM = 2;
// 「碎句」门槛：抹完标点后不足这么多字的小句（"爸爸"、"嗯"），并进相邻那条 —— 实测她会出现
// 「[@100000000] 爸爸，」单独一条这种情况（3 个字），看着像机器在吐字。
const TINY_PART = 5;

/**
 * 🖊 2026-10-08 爸爸："取消断句聊天状态下单句之间的标点符号，只保留整句末的标点符号。"
 * 🖊 2026-10-09 爸爸："有断句了就不需要在每个单句的句末带标点符号了" → 逗号也纳入要抹的范围；
 *    同时**开头的逗号**也抹（"…，可用喵～" 这种一眼就假）。
 *
 * 为什么这么改更像人：真人在 QQ 里分条打字，**前几条基本不点标点**（最后一条才收尾）。
 * 拆出来的中间小句带着标点，一眼就像"机器按标点切的"。
 * @param {string[]} parts 已经拆好的小句（第一条可能带 [at:…] 之类的前缀标记）
 * @returns {string[]} 除了**最后一条**，其余每条末尾/开头的句子标点都抹掉（～ … 保留）
 */
export function trimInnerPunct(parts = [], opts = {}) {
  const list = (Array.isArray(parts) ? parts : []).map((s) => String(s ?? ''));
  if (list.length < 2) return list;
  // 并碎句时的长度上限：比"单句上限"宽容一点（否则为了不超过上限，反而只能保持碎句）
  const cap = Number(opts.maxChars) > 0 ? Number(opts.maxChars) + 8 : 40;
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const isLast = i === list.length - 1;
    let p = list[i];
    // 开头的逗号/句号：除了第一条（它可能带 [at:…] 前缀标记，不能乱动），其余都抹
    if (i > 0) p = p.replace(HEAD_PUNCT_RE, '').replace(/^\s+/, '');
    // ⚠ 只抹"本来就以标点收尾"的那条：硬切出来的半句（没有句末标点）原样不动
    if (!isLast && TAIL_PUNCT_RE.test(p)) {
      const trimmed = p.replace(TAIL_PUNCT_RE, '').trimEnd();
      // 抹完太短（"好。""嗯。"）→ 并回上一条，别多发一条碎话；上一条已经在 out 里（它也已经抹过标点）✓
      if (plainLen(trimmed) < TOO_SHORT_AFTER_TRIM && out.length > 0) {
        out[out.length - 1] += trimmed;
        continue;
      }
      p = trimmed;
    }
    out.push(p);
  }
  // 碎句合并：抹完标点后只剩几个字的（"爸爸，"→"爸爸"）不该单独占一条 —— 并进相邻那条，
  // 允许稍微超一点上限（maxChars/2 以内），免得为了凑长度反而拆得更碎。
  const merged = [];
  const tiny = (s) => plainLen(s) < TINY_PART;
  for (const p of out) {
    if (!merged.length) { merged.push(p); continue; }
    const prev = merged[merged.length - 1];
    // 任一侧是碎句（3 个字的"爸爸"）就并起来，只要合起来不超上限
    if ((tiny(p) || tiny(prev)) && plainLen(prev) + plainLen(p) <= cap) { merged[merged.length - 1] = prev + p; continue; }
    merged.push(p);
  }
  return merged.filter((s) => String(s).trim() !== '');
}

/**
 * 把一整句拆成几个小句。
 * @param {string} text
 * @param {object|null} cfg
 * @param {{maxChars?:number, maxParts?:number, keepPunct?:boolean}} [opts]
 *        keepPunct=true 时不抹"条间标点"（默认抹，见 trimInnerPunct）
 * @returns {string[]} 至少含 1 个元素；关着 / 不用拆 / 拆不动 / 带"不拆句"标记时就是 [原文]
 */
export function splitReply(text, cfg = null, opts = {}) {
  const c = splitCfg(cfg);
  const max = Math.max(4, Number(opts.maxChars) || c.max_chars);
  const maxParts = Math.max(1, Number(opts.maxParts) || c.max_parts);
  const str = String(text ?? '');
  // 🧾 任务汇报 → 一个字都不拆（老标记写法在这里兜底剥掉）
  if (opts.noSplit === true || isNoSplit(text)) return [stripSplitTag(text)];
  if (!c.enabled) return [str];
  if (!str.trim()) return [str];
  // ★ 不超过 max 就一条发完（15 字以内本来就该一条）
  if (plainLen(str) <= max) return [str];

  // 开头标记先摘出来，最后**贴回第一条**（回复谁/@ 谁不能飞到后面去）
  const lead = (str.match(LEAD_MARK) || [''])[0];
  const body = str.slice(lead.length);

  // ① 句末标点
  let pieces = cutBy(body, END_PUNCT);
  // ② 仍超长的片，再按逗号顿号切
  pieces = pieces.flatMap((p) => (plainLen(p) > max ? cutBy(p, MID_PUNCT) : [p]));
  // ③ 还超长 → **不再硬切**（2026-11-22 父亲：「有古怪的断句」）
  //   实测硬切会落在词中间：「…我发现有古怪」/「的断句」，一条话读起来是坏的。
  //   现在的规矩：只要有一片必须硬切，就**整条不拆**，原样发出去 ——
  //   宁可一条长点的，也不要切成半句话。
  if (pieces.some((p) => plainLen(p) > max)) return [str];

  // ④ 相邻短句合并（合起来不超 max 就合回去，免得拆得太碎）
  const merged = [];
  for (const p of pieces) {
    const lastIdx = merged.length - 1;
    if (lastIdx >= 0 && plainLen(merged[lastIdx]) + plainLen(p) <= max) merged[lastIdx] += p;
    else merged.push(p);
  }

  // ★ 条数护栏（2026-10-06 定）：需要超过 max_parts 条才能拆完 = 这条根本不是"聊天"，
  //   是报告/清单/技术说明（爸爸自己也说过"394 字的账目拆成 10 条会很难看"）。
  //   → 这种情况**整条不拆**，原样发出去；聊天那种十几二十字的才拆。
  //   （早先版本是把尾巴并进最后一条，结果出现 194 字一条 —— 违反"单个小句 ≤15 字"，已废。）
  if (merged.length > maxParts) return [str];

  const withLead = merged.map((p, i) => (i === 0 ? lead + p : p)).filter((p) => p.trim() !== '');
  if (withLead.length <= 1) return [str];
  // 🖊 条间标点抹掉（只留整句末尾那个）——见 trimInnerPunct 的说明
  return opts.keepPunct === true ? withLead : trimInnerPunct(withLead, { maxChars: max });
}

/** 去掉 [at:]/[reply:]/[img:] 等标记与空白后的**字数**（打字延迟按它算，别把 12 位 QQ 号算成 12 个字） */
export function plainChars(s) { return plainLen(s); }

/** 每条之间的随机停顿（拟人节奏）
 *  🖊 2026-10-11 爸爸："发送消息的延迟应该要按字数算"
 *    → 给了 `chars` 就按"打字"算：基准 + 字数 × 每字耗时（带抖动，夹在 gap_min_ms~gap_max_ms 之间）；
 *      不给 chars 就还是老的"在区间里随机"（兼容老调用与自测）。
 */
export function splitGap(cfg = null, chars = null) {
  const c = splitCfg(cfg);
  const b = (cfg && cfg.behavior) || {};
  const lo = Math.max(0, c.gap_min_ms), hi = Math.max(lo, c.gap_max_ms);
  const n = Number(chars);
  if (!Number.isFinite(n) || n < 0) return Math.round(lo + Math.random() * (hi - lo));
  const baseMs = Number(b.split_reply?.gap_base_ms ?? 400);         // 起手（切分/发送本身的耗时）
  const perChar = Number(b.split_reply?.gap_per_char_ms ?? 150);    // 每个字大概敲多久
  const raw = baseMs + n * perChar;
  const jitter = 0.85 + Math.random() * 0.3;
  return Math.round(Math.min(Math.max(raw * jitter, lo), hi));
}

/**
 * 🖊 "打字时间"：生成完之后、真正发出去之前该等多久（**按字数算**）。
 *   短话（「在的」「嗯」）一两秒就发；长话（一段汇报）就是十几秒 —— 像人在敲字。
 *   字数用 plainLen（**不含** [at:]/[reply:] 这类标记，否则 12 位的 QQ 号会被算成 12 个字）。
 */
export function typingDelayMs(cfg = null, text = '') {
  const b = (cfg && cfg.behavior) || {};
  const baseMs = Number(b.reply_delay_base_seconds ?? 1.2) * 1000;   // 看一遍 + 起手
  const perChar = Number(b.reply_delay_per_char_ms ?? 180);          // 每个字打多久（≈5.5 字/秒）
  const lo = Math.max(0, Number(b.reply_delay_min ?? 1.5) * 1000);
  const hi = Math.max(lo, Number(b.reply_delay_max ?? 20) * 1000);
  const chars = plainLen(text);
  const jitter = 0.85 + Math.random() * 0.3;
  const raw = (baseMs + chars * perChar) * jitter;
  return Math.round(Math.min(Math.max(raw, lo), hi));
}

/** 🖊 生成**之前**的"想一下"（很短：读一眼消息、决定怎么接）—— 跟字数无关 */
export function thinkDelayMs(cfg = null) {
  const b = (cfg && cfg.behavior) || {};
  const lo = Math.max(0, Number(b.reply_think_min_seconds ?? 0.8) * 1000);
  const hi = Math.max(lo, Number(b.reply_think_max_seconds ?? 2.5) * 1000);
  return Math.round(lo + Math.random() * (hi - lo));
}

export const SPLIT_NOTE = '单个小句 ≤' + SPLIT_DEFAULTS.max_chars + ' 字，最多 ' + SPLIT_DEFAULTS.max_parts + ' 条';
