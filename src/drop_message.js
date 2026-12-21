// 🗑 主动丢消息（爸爸 2026-10-22 要求：「不是收到消息就必回」）
//
// 在"要不要开口"之前多一道判断：**这条消息值不值得接**。
// 判定用的是本地启发式（不调模型、不烧额度、不加依赖），四条硬理由：
//   ① 闲聊/没信息量（纯表情、+1、哈哈哈、嗯哦啊、单字、纯标点…）
//   ② 重复消息（同一句在窗口内已经出现 N 次）
//   ③ 自己刚说过（跟她自己最近的话一模一样 = 回声）
//   ④ 没被 @ 且跟她无关（她最近在聊的用词一个都不沾，又不是提问）
// 判完了：综合分 < 阈值 → **直接丢弃，不产生回复**（只写日志，方便排查）。
//
// 🔒 绝不丢的：
//   · @她 / 喊她名字 / 回复她的消息（`addressed=true`）→ @我必回
//   · 主人号本人说的话（`isOwner=true`）→ 指令必执行
//   · 看起来是指令的消息（`isCommand=true`，以 / # ！ ! 开头）
//   · `behavior.drop_message.enabled=false` → 整个机制关掉，跟没加一样
//
// 配置（config.json → behavior.drop_message，可在 self_config 里改）：
//   enabled                 true/false，默认 true
//   min_score               阈值，综合分低于它就丢，默认 35（0~100）
//   repeat_window_seconds   判"重复"的时间窗，默认 300 秒
//   repeat_threshold        窗口内出现第几次算重复，默认 3
//   quiet_max_chars         "太短"的字符数门槛，默认 12
//   log_dropped             丢弃时是否也写进控制台面板日志，默认 true
//
// 接线：src/bot.js 群里「命中触发」之后、拟人节奏（冷却/频率）之前调用 judgeDropMessage()。
// 自测：tools/test_drop_message.mjs（node tools/test_drop_message.mjs）

/** 默认值（配置缺项时用这些） */
export const DROP_DEFAULT = Object.freeze({
  enabled: true,
  min_score: 35,
  repeat_window_seconds: 300,
  repeat_threshold: 3,
  quiet_max_chars: 12,
  log_dropped: true,
});

/**
 * 从整份配置里取出 drop_message 的有效参数（缺项/类型不对一律回默认值）。
 * @param {object} cfg 整份 config
 */
export function dropConfig(cfg) {
  const raw = (cfg && cfg.behavior && cfg.behavior.drop_message) || {};
  const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    enabled: raw.enabled !== false, // 只有显式 false 才关（默认开）
    min_score: Math.min(100, Math.max(0, num(raw.min_score, DROP_DEFAULT.min_score))),
    repeat_window_seconds: Math.max(0, num(raw.repeat_window_seconds, DROP_DEFAULT.repeat_window_seconds)),
    repeat_threshold: Math.max(2, num(raw.repeat_threshold, DROP_DEFAULT.repeat_threshold)),
    quiet_max_chars: Math.max(1, num(raw.quiet_max_chars, DROP_DEFAULT.quiet_max_chars)),
    log_dropped: raw.log_dropped !== false,
  };
}

// 整条消息就是这些 = 纯闲聊（比较对象是 squash() 之后、去掉标点空白的文本）
const NOISE_RE = /^(?:\+1|＋1|1+|哈+|呵+|嘿+|嗯+|哦+|噢+|喔+|额+|唔+|啊+|哎+|唉+|诶+|咦+|早|早安|午安|中午好|下午好|晚上好|晚安|在吗|在不在|有人吗|有人么|在干嘛|在干啥|好|好滴|好哒|好的|行|可以|收到|了解|明白|666+|233+|awsl|笑死|草|tql|xswl|ok|okk?|emmm?|捏|的说)$/i;

/** 去掉占位/标点/空白，统一小写（判重、判回声、判闲聊都用它） */
export function squash(text) {
  return String(text || '')
    .replace(/\[[^\]]{0,12}\]/g, ' ') // [图片] [表情] [CQ:xxx] 这类占位
    .replace(/@\S{1,24}/g, ' ') // @某个名字
    .replace(/[\s\u3000]+/g, '')
    .replace(/[\p{P}\p{S}]/gu, '') // 标点 + 符号（含绝大部分 emoji）
    .toLowerCase();
}

/** 是不是"纯闲聊、没信息量"的一条 */
export function isNoiseText(text) {
  const s = squash(text);
  if (!s) return true; // 纯表情/纯标点/空
  if (NOISE_RE.test(s)) return true;
  if (/^(.)\1{2,}$/.test(s)) return true; // 同字重复 3 次以上：555、。。。、啊啊啊
  return false;
}

/** 有没有人在问问题（问句才值得接） */
export function looksLikeQuestion(text) {
  const t = String(text || '');
  return /[?？]|吗|呢|怎么|怎样|为什么|为啥|如何|多少|几点|谁|哪个|哪儿|在哪|哪里|有没有|能不能|可不可以|是不是|要不要|好不好|行不行|对不对/.test(t);
}

// 判"跟她无关"时不算数的口水词（两字常见搭配，避免误判成"相关"）
const STOP_BIGRAMS = new Set([
  '我们', '你们', '他们', '她们', '大家', '这个', '那个', '什么', '就是', '可以', '因为', '所以',
  '但是', '然后', '现在', '今天', '明天', '昨天', '一个', '一下', '不是', '没有', '还是', '真的',
  '哈哈', '已经', '自己', '这样', '那样', '时候', '知道', '觉得', '应该', '可能', '东西', '事情',
]);

/** 抽关键词：英文/数字词（≥2 位）+ 中文二元组（去掉口水词） */
export function contentTokens(text) {
  const out = new Set();
  const s = String(text || '').replace(/\[[^\]]{0,12}\]/g, ' ').toLowerCase();
  for (const w of s.match(/[a-z0-9_]{2,}/g) || []) out.add(w);
  const cjk = s.replace(/[^\u4e00-\u9fff]+/g, ' ');
  for (const run of cjk.split(/\s+/)) {
    for (let i = 0; i + 2 <= run.length; i++) {
      const bg = run.slice(i, i + 2);
      if (!STOP_BIGRAMS.has(bg)) out.add(bg);
    }
  }
  return out;
}

/** 两条消息的关键词有没有交集 */
function sharesTopic(a, b) {
  const A = contentTokens(a);
  if (!A.size) return false;
  for (const t of contentTokens(b)) if (A.has(t)) return true;
  return false;
}

/**
 * 该不该把这条消息**直接丢掉**（不产生回复）。
 *
 * @param {object} input
 * @param {string}  input.text      这条消息的文本
 * @param {boolean} input.addressed @她 / 喊她名字 / 回复她 → true（必回，永不丢）
 * @param {boolean} input.isOwner   是不是主人号本人（指令必执行）
 * @param {boolean} input.isCommand 看起来是指令（/ # ！ ! 开头）
 * @param {Array}   input.recent    本群最近的消息（memory.recentGroupMessages 的形状：{text,self,t,uid}）
 * @param {number}  input.now       当前毫秒时间戳（测试时注入）
 * @param {object}  input.cfg       整份 config
 * @returns {{drop:boolean, score:number, threshold:number, reason:string, reasons:string[], enabled:boolean}}
 */
export function judgeDropMessage(input = {}) {
  const {
    text = '',
    addressed = false,
    isOwner = false,
    isCommand = false,
    recent = [],
    now = Date.now(),
    cfg = null,
  } = input;

  const opt = dropConfig(cfg);
  const base = { score: 100, threshold: opt.min_score, reason: '', reasons: [], enabled: opt.enabled };

  // 关掉 → 跟没加这个机制一样
  if (!opt.enabled) return { ...base, drop: false, reason: 'drop_message 已关闭' };

  // @她 / 喊她名字 / 回复她 / 主人 / 指令 → 一律不丢
  if (addressed) return { ...base, drop: false, reason: '冲她来的（必回）' };
  if (isOwner) return { ...base, drop: false, reason: '主人说的（必执行）' };
  if (isCommand) return { ...base, drop: false, reason: '看起来是指令（必执行）' };

  const sq = squash(text);
  if (!sq) {
    // 纯表情/纯图片/纯标点：直接丢
    return { ...base, drop: true, score: 0, reason: '没有文字内容（纯表情/图片/标点）', reasons: ['没有文字内容'] };
  }

  const mine = recent.filter((m) => m && m.self && typeof m.text === 'string');
  const others = recent.filter((m) => m && !m.self && typeof m.text === 'string');
  const windowMs = opt.repeat_window_seconds * 1000;
  const inWindow = (m) => {
    const t = Number(m.t) || 0;
    return !t || !windowMs || now - t <= windowMs;
  };

  const reasons = [];
  let score = 50;

  // ③ 自己刚说过（回声）：她最近 3 条里有一模一样的话 → 直接丢
  const echo = mine.slice(-3).some((m) => squash(m.text) === sq && sq.length >= 2);
  if (echo) {
    score -= 45;
    reasons.push('自己刚说过（回声）');
  }

  // ② 重复消息：窗口内同一句（同样的人或不同人都算）已经出现若干次
  const sameTimes = others.filter((m) => inWindow(m) && squash(m.text) === sq && sq.length >= 1).length;
  if (!echo && sameTimes + 1 >= opt.repeat_threshold) {
    score -= 35;
    reasons.push(`重复消息（同一句第 ${sameTimes + 1} 次）`);
  }

  // ① 闲聊/没信息量
  const question = looksLikeQuestion(text);
  if (isNoiseText(text)) {
    score -= 30;
    reasons.push('闲聊（没信息量）');
  } else if (!question && sq.length <= opt.quiet_max_chars) {
    score -= 12;
    reasons.push('太短、又没在问事');
  }

  // ④ 没被 @ 且跟她无关：她最近在聊的用词一个都不沾，又不是提问
  if (!question && mine.length) {
    const related = mine.slice(-3).some((m) => sharesTopic(m.text, text));
    if (!related) {
      score -= 20;
      reasons.push('没被@且跟她无关');
    } else {
      score += 12; // 还站在这个话头上 → 值得接
    }
  }

  // 加分：真在问事 / 有实打实的内容 / 带链接或数字（多半是"帮我看下这个"）
  if (question) score += 20;
  if (sq.length >= 20) score += 10;
  if (/https?:\/\/|www\./i.test(String(text || '')) || /\d{3,}/.test(String(text || ''))) score += 5;

  score = Math.max(0, Math.min(100, score));
  const drop = score < opt.min_score;
  const reason = reasons.length ? reasons.join('、') : (drop ? '综合分偏低' : '值得接');
  return { drop, score, threshold: opt.min_score, reason, reasons, enabled: opt.enabled };
}
