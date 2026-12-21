// 🐱 猫娘模式（2026-10-06 主人要求）：配置项 behavior.nyan_mode = true 时，
// 女儿在群里 / 私聊说的**每一句话末尾**自动补一句「喵～」。
//
// 为什么放在"发送前"这一层统一做（而不是改提示词让模型自己加）：
//   · 提示词管不住模型——它会时而加、时而忘，还可能加在句子中间；
//   · 发送前统一处理 = **一个开关管住所有出口**（群回复 / qq_send / 群发 / 提醒 / 私聊）。
//     NapCat 的 send_group_msg / send_private_msg 是唯一的出口（见 src/onebot.js），
//     所以在这两个动作之前调 applyNyan() 就够，不用去每个说话的地方各改一遍。
//
// 只做"末尾补 喵～"这一件事，**绝不碰** @、[reply:]、[face:]、[img:] 这些标记的解析
// （标记解析在 utils.richToMessage；这里要么追加在整段原文的尾巴上、要么往消息段数组
//  尾巴上追加一个纯文字段，位置永远在最后，不会插进标记里面）。
import { loadConfig } from './config.js';

const NYAN = '喵～';
// 末尾已经是「喵～」（后面最多跟空白）→ 不重复加，免得出现「喵～喵～」
const ALREADY_RE = /喵～\s*$/;

/** 猫娘模式开着吗？（behavior.nyan_mode === true 才算开；没配 / 配成别的值都算关） */
export function nyanModeOn(cfg = null) {
  const c = cfg || loadConfig();
  return c?.behavior?.nyan_mode === true;
}

/** 一段文本里有没有"人真正说的话"？只有 [img:x] / [at:123] / [poke:123] 这种标记 = 没有 */
function hasRealWords(text) {
  return String(text ?? '').replace(/\[[^\]]*\]/g, ' ').trim().length > 0;
}

/**
 * 给一段**文本**补「喵～」：空文本不动；末尾已经是「喵～」也不动。
 * 带 [at:] [reply:] [face:] [img:] 的原文照样能用——喵是加在整段最后。
 */
export function nyanText(text) {
  const str = String(text ?? '');
  if (!str.trim()) return str;
  if (ALREADY_RE.test(str)) return str;
  return str + NYAN;
}

/**
 * 统一入口：按 nyan_mode 处理"要发出去的内容"，关着就原样返回（一个字符都不动）。
 * 支持两种形态——项目里两个出口都会走到：
 *   · 字符串（带标记的原文"文字"）：直接补在末尾，标记后面照旧由 richToMessage 解析；
 *   · 消息段数组（上层已经用 richToMessage 转好的 segments）：末尾追加一个 text 段。
 * 只有图 / 只有标记、没有人话的消息**不补**（别把一张表情包变成"图 + 喵～"两条内容）。
 *
 * @param {string|Array} text 要发的内容（字符串或 OneBot 消息段数组）
 * @param {object|null} cfg 可选：已加载的配置（不传就自己 loadConfig）
 * @returns {string|Array} 处理后的内容（类型与入参一致）
 */
export function applyNyan(text, cfg = null) {
  if (!nyanModeOn(cfg)) return text;              // 关着：原样放行
  if (text == null) return text;
  if (typeof text === 'string') return hasRealWords(text) ? nyanText(text) : text;

  if (Array.isArray(text)) {
    if (!text.length) return text;
    const texts = text
      .filter((s) => s && s.type === 'text')
      // 🩸 2026-10-08：同一类 bug 的其它出口——`String(s.data.text)` 遇到"对象/数组"会变成
      //   `[object Object]`。这里只用来判断"有没有真话/末尾是不是 déjà 喵～"，所以**只认字符串/数字**，
      //   别的类型当空（段本身照原样发出去，不改一个字）。
      .map((s) => {
        const v = s.data?.text;
        return typeof v === 'string' ? v : (typeof v === 'number' ? String(v) : '');
      });
    if (!hasRealWords(texts.join(' '))) return text;                 // 纯图/纯标记 → 不补
    const lastText = texts.length ? texts[texts.length - 1] : '';
    if (lastText && ALREADY_RE.test(lastText)) return text;           // 末尾已有喵～ → 不重复
    return [...text, { type: 'text', data: { text: NYAN } }];
  }
  return text;                                    // 其它类型（少见）：不碰
}

export const NYAN_SUFFIX = NYAN;
