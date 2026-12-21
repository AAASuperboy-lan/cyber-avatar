// 「+1 跟风」贴表情层（behavior.plus_one_like）
//
// 主人的要求（2026-10-15）：
//   群里别人发「+1」（单独一条消息内容就是 +1，或明显是在跟风 +1）时，
//   自动给**那条消息**贴一个表情回应（NapCat `set_msg_emoji_like`，也就是工具 qq_emoji_like），
//   emoji_id 用 66（赞）或 182（笑哭）；**绝不发文字消息**。
//
// 设计原则（跟 auto_react 那套保持一致，尽量小改动、不引入依赖）：
//   ① 只管一件事：认「+1」→ 贴表情。不写盘、不加新数据文件、不碰 data/。
//   ② 纯逻辑（isPlusOne / normalizePlusOne）与「真的去贴」分开，方便离线自测
//      （tools/test_plus_one.mjs 用一个假 transport 就能全跑，不需要连 QQ）。
//   ③ 认错了比不认更糟：只认"整条消息就是个 +1"，夹着别的话的一律不认
//      （「+1 是什么意思」是正常聊天，不该被吞掉）。
//   ④ 命中的消息一律"处理完"（返回 true）→ 外层不再走 AI 文字回复，避免她回一句「+1是什么」。
import { log, logErr } from './utils.js';

/** 贴给 +1 的两个表情：66 赞 / 182 笑哭（和 agent 里 qq_emoji_like 的 id 一致） */
export const PLUS_ONE_EMOJIS = [66, 182];

/** 开关：behavior.plus_one_like，默认开启（没写这个键 = 开；只有显式 false 才关） */
export function plusOneLikeOn(cfg) {
  return cfg?.behavior?.plus_one_like !== false;
}

/**
 * 归一化：去掉首尾空白 + 去掉中间所有空白，全角「＋」「１」换成半角。
 * 这样「＋1」「+ 1」「 +1 」都算同一种。
 */
export function normalizePlusOne(text) {
  return String(text ?? '')
    .trim()
    .replace(/＋/g, '+')      // 全角加号
    .replace(/１/g, '1')      // 全角数字 1
    .replace(/\s+/g, '');     // 「+ 1」也算
}

/**
 * 这条消息是不是「+1」。
 * 认：`+1`、`＋1`、`+ 1`、`++1`（跟着起哄）、`+1+1`（接力刷）。
 * 不认：`+1 是什么意思`、`我想+1`、`+12`、`1`、`+`（夹着别的话 = 正常聊天，不该只贴表情）。
 */
export function isPlusOne(text) {
  const s = normalizePlusOne(text);
  if (!s) return false;
  // 只允许「+…+1」的纯跟风形态：允许 1~3 个加号，允许重复一次以上（+1+1）
  return /^\+{1,3}1(?:\+{1,3}1)*$/.test(s);
}

/** 进程内「这条消息已经贴过表情」的小账本（防重入；重启即清空，不写 config.json、不碰 data/） */
const reacted = new Set();
const REACTED_MAX = 200;

/** 随机挑一个表情（66 / 182） */
export function pickPlusOneEmoji() {
  return PLUS_ONE_EMOJIS[Math.floor(Math.random() * PLUS_ONE_EMOJIS.length)];
}

/**
 * 群消息入口：看到 +1 就只贴个表情。
 *
 * @param {object} bot  onebot 实例（需要 bot.transport.call）
 * @param {object} evt  群消息事件：{ message_id, text, user_id, name, is_self }
 * @param {object} cfg  配置（默认由调用方传入，见 qq_actions.js）
 * @param {string} gid  群号（只用于日志）
 * @returns {Promise<boolean>} true = 这条消息已经处理完了（外层别再发文字）
 */
export async function maybePlusOneLike(bot, evt, cfg = {}, gid = '') {
  try {
    if (!plusOneLikeOn(cfg)) return false;      // 关了就完全不管，交给正常流程
    if (!evt || evt.is_self) return false;      // 自己发的 +1 不贴（否则自己给自己点赞）
    if (!isPlusOne(evt.text)) return false;     // 不是纯 +1 → 不插手

    const mid = String(evt.message_id ?? '');
    if (!mid) return true;                      // 连消息 id 都没有 → 什么都不做，但也别让它去发文字
    if (reacted.has(mid)) return true;          // 同一条只贴一次（事件重放/重入时不再贴）

    const emo = pickPlusOneEmoji();
    const call = bot?.transport?.call;
    if (!call) {
      // 当前通道不支持任意动作（例如 mock 模式）→ 记一笔日志，仍然算"处理完"，不发文字
      log(`[${gid}] 看到 +1（${evt.name || evt.user_id || '谁'}），但当前 transport 不支持贴表情 → 略过`);
      return true;
    }
    await call.call(bot.transport, 'set_msg_emoji_like', {
      message_id: Number(mid), emoji_id: emo, set: true,
    });
    reacted.add(mid);
    if (reacted.size > REACTED_MAX) reacted.clear();   // 简单封顶，别无限涨
    log(`[${gid}] 👍 看到 +1（${evt.name || evt.user_id || '谁'}）→ 只贴了表情 ${emo}，不说话`);
    return true;
  } catch (e) {
    // 贴失败也返回 true：主人要的是「+1 不要文字回复」，宁可少贴一次也别让她蹦出一句话去解释 +1
    logErr(`[${gid}] +1 贴表情失败: ${e.message}`);
    return true;
  }
}

/** 只给自测用：清空"已贴过"账本 */
export function __resetReactedForTest() {
  reacted.clear();
}
