// 群聊「同一条消息回两遍」防护层
//
// 线上根因（2026-09-25，见 data/panel_log.txt / data/bot_out.log）：
//   agent 自己用 qq_send 把话发进群了，外层回复路径又把模型返回的文本发了一遍
//   → 群里出现两条几乎一样的消息（1.3~1.5 秒内，两条不同 message_id）。
//   11 次「Agent 用了工具：qq_send」的轮次里，11 次都又走了一遍外层发送。
//
// 本模块提供三道互相独立、互不干扰的闸门：
//   ① 发送去重（硬保证）：本群最近 60 秒发过的文本，归一化后完全相同 → 不再重复发送
//   ② 事件去重：每个群最近 200 条已处理的 message_id，同一条第二次进来直接忽略（按 ID 判，不按文本判）
//   ③ 路径互斥：同一条消息的「正常回复」与「主动插话」只能有一条真正发送（先到先得）
//   ④ 回显自触发收紧：自己账号发的消息，文本与自己最近 3 条发送相同 → 一律忽略
//
// 状态全部是进程内内存（不写 config.json）：重启即清空，不污染持久配置。
import { log } from './utils.js';

/** 发送窗口（秒） */
export const SEND_DEDUP_WINDOW_SEC = 60;
/** 每群记住多少条 message_id */
export const MID_HISTORY_MAX = 200;
/** 回显比对：最近几条自己的发言 */
export const ECHO_LOOKBACK = 3;
/** 老的 300 秒窗口比对仍然保留（更早的发言被 NapCat 回显时也拦得住） */
export const ECHO_WINDOW_SEC = 300;

/**
 * 归一化发送文本：去掉 [at:…] / [reply:…] / [face:…] 等标记与所有空白。
 * 这样 `[reply:635893992] ？谁辅助大C` 与 `[@3578739183] ？谁辅助大C` 会判成同一条
 * —— 这正是线上那两条重复消息的实际形态。
 */
export function normSendText(s) {
  return String(s ?? '')
    // 明确点名的三类标记（大小写都认）
    .replace(/\[(?:at|reply|face|poke|img|表情|回复)[^\]]*\]/gi, '')
    // 其余 [xxx] 标记（[图片]/[语音]/[文件]/[卡片消息]…）也一起去掉
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\s+/g, '');
}

/** 空 id 统一成 ''（'' 与 '' 视为同一条；'' 与具体 id 不相等） */
const sameMid = (a, b) => String(a ?? '') !== '' && String(a ?? '') === String(b ?? '');

/**
 * 近重复（2026-10-10 现场）：
 *   22:46:54 「[回复] 几年没碰，手指头还记得吗喵～」
 *   22:46:56 「[回复] 几年没碰，手还记得吗？」        ← 隔 2 秒，同一件事换个说法又说一遍，看着就是复读
 * 老规则只认"归一化后完全相同"，这种漏过去了。这里用**二元组 Dice 系数**判相似度
 * （中文短句上很好用），0.6 以上就算近重复。
 * ⚠ 只在**同一条触发消息**下生效：不同的人各自说了同样的话，仍然各回一条（那条规矩不能破）。
 */
function bigramsOf(s) {
  const set = new Set();
  for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
  return set;
}
export function textSimilarity(a, b) {
  const A = bigramsOf(String(a || '')), B = bigramsOf(String(b || ''));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return (2 * inter) / (A.size + B.size);
}
const NEAR_DUP_RATIO = 0.6;

/**
 * 去重状态仓库（每个 bot 实例一个；测试里可以单独 new）。
 *
 * 文本去重的键是「归一化文本 + 触发它的 message_id」：
 *   · 同一条消息（同 message_id）触发的两路发送、文本一样 → 判定重复（拦掉）
 *   · 两条不同消息（不同 message_id）恰好说了同样的「嗯」→ 这是两个人的两次发言，
 *     必须允许各回一条，绝不能按文本一锅端（主人明确要求：按 message_id 判，不按文本判）
 */
export function createDedupStore(opts = {}) {
  const windowSec = Number(opts.windowSec ?? SEND_DEDUP_WINDOW_SEC);
  const midMax = Number(opts.midMax ?? MID_HISTORY_MAX);
  return {
    windowSec,
    midMax,
    sent: new Map(),      // gid -> [{ text, norm, mid, at }]  最近 60 秒已发送
    seen: new Map(),      // gid -> [message_id]              最近处理过的事件
    answered: new Map(),  // gid -> [message_id]              最近「已经有人回过」的消息

    /** 60 秒内是否已经发过同一条文本（同一条触发消息）；近重复也算（更像人，不啰嗦） */
    checkSend(gid, text, { mid = '', now = Date.now() } = {}) {
      const norm = normSendText(text);
      if (!norm) return { skip: false, norm };
      const ring = (this.sent.get(gid) || []).filter((e) => now - e.at < windowSec * 1000);
      this.sent.set(gid, ring);
      // 同文本：'' 对 '' 也算同一条（触发 id 缺失时按"更严"处理，宁可少发一条也不刷屏）
      const prev = ring.find((e) => e.norm === norm && (sameMid(e.mid, mid) || (String(e.mid ?? '') === '' && String(mid ?? '') === '')));
      if (prev) return { skip: true, norm, prev, why: 'text' };
      // 近重复：**同一条触发消息**下，说过"几乎一样的话" → 也拦（不同触发消息一律放行）
      if (String(mid ?? '') !== '') {
        const near = ring.find((e) => sameMid(e.mid, mid) && textSimilarity(e.norm, norm) >= NEAR_DUP_RATIO);
        if (near) return { skip: true, norm, prev: near, why: 'near', ratio: Number(textSimilarity(near.norm, norm).toFixed(2)) };
      }
      return { skip: false, norm };
    },

    /** 记下"我刚发出去的这条" */
    rememberSend(gid, text, { mid = '', now = Date.now() } = {}) {
      const norm = normSendText(text);
      if (!norm) return;
      const ring = (this.sent.get(gid) || []).filter((e) => now - e.at < windowSec * 1000);
      ring.push({ text: String(text ?? ''), norm, mid: String(mid ?? ''), at: now });
      // 环形：一条消息的两路重复最多堆两条，60 秒窗口内 40 条足够
      this.sent.set(gid, ring.slice(-40));
    },

    /** 这条事件是不是已经处理过（按 message_id） */
    seenEvent(gid, mid) {
      const id = String(mid ?? '');
      if (!id) return false;                       // 没有 id 的事件不参与去重（宁可多处理一次，也不能吞掉真消息）
      return (this.seen.get(gid) || []).includes(id);
    },

    markEvent(gid, mid) {
      const id = String(mid ?? '');
      if (!id) return;
      const list = this.seen.get(gid) || [];
      if (!list.includes(id)) list.push(id);
      this.seen.set(gid, list.slice(-midMax));
    },

    /**
     * 认领「这条消息我回了」：正常回复路径与主动插话路径都先来这里抢，
     * 抢到才允许真正发送 —— 保证同一条消息只有一条真的发出去（先到先得）。
     * @returns {boolean} true=抢到（可以发），false=已经有人回过（别发）
     */
    claimAnswer(gid, mid) {
      const id = String(mid ?? '');
      if (!id) return true;                        // 没有 id → 不参与互斥，照常发
      const list = this.answered.get(gid) || [];
      if (list.includes(id)) return false;
      list.push(id);
      this.answered.set(gid, list.slice(-midMax));
      return true;
    },

    /** 已经认领过这条消息吗（只读，不占用） */
    isAnswered(gid, mid) {
      const id = String(mid ?? '');
      if (!id) return false;
      return (this.answered.get(gid) || []).includes(id);
    },

    /** 供面板/自测查看 */
    stats(gid) {
      return {
        sentRecent: (this.sent.get(gid) || []).length,
        seenRecent: (this.seen.get(gid) || []).length,
        answeredRecent: (this.answered.get(gid) || []).length,
      };
    },
  };
}

/**
 * 回显自触发判定：自己账号发出来的消息，文本与"我最近 N 条自己发过的"归一化后相同 → 忽略。
 * @param {Array<{text:string,time:number}>} selfMsgs 群状态里的 self_msgs（秒级时间戳）
 * @param {string} text 这次进来的消息文本
 * @param {{lookback?:number, windowSec?:number, nowSec?:number}} opts
 */
export function isEchoOfOwn(selfMsgs, text, opts = {}) {
  const lookback = Number(opts.lookback ?? ECHO_LOOKBACK);
  const windowSec = Number(opts.windowSec ?? ECHO_WINDOW_SEC);
  const nowSec = Number(opts.nowSec ?? Date.now() / 1000);
  const norm = normSendText(text);
  if (!norm) return { echo: false, reason: '' };
  const list = Array.isArray(selfMsgs) ? selfMsgs : [];
  // ① 收紧后的硬规则：与自己最近 lookback 条发送相同（不看时间窗口）
  const tail = list.slice(-Math.max(1, lookback));
  if (tail.some((m) => normSendText(m && m.text) === norm)) {
    return { echo: true, reason: `与自己最近 ${tail.length} 条发言之一相同` };
  }
  // ② 原有 300 秒窗口规则保留（更早的发言被回显时也拦得住）
  const older = list.some((m) => m && normSendText(m.text) === norm && nowSec - Number(m.time || 0) < windowSec);
  if (older) return { echo: true, reason: `${windowSec} 秒内自己发过同样的话` };
  return { echo: false, reason: '' };
}

/** 统一的"跳过发送"日志：控制台 + 面板各一行，绝不静默 */
export function logSkip(reason, gid, text, panel) {
  const brief = String(text ?? '').replace(/\s+/g, ' ').slice(0, 40);
  log(`[${gid}] ${reason}：${brief}`);
  if (typeof panel === 'function') panel(`[群 ${gid}] ${reason}：${brief}`);
}
