// 剑灵核心逻辑：事件路由 / 爸爸遥控（认父）/ 发言决策 / 被质疑处理
import { loadConfig, saveConfig, ensureGroup, groupNickname, ownNames, callNames, isAllowed, selfQQ, targetQQ, isAvatarSurrogate, resetCache, masterQQ, commandPhrases, spiritName, configFingerprint, isOwnConfigFingerprint } from './config.js';
import { recallBlock as memoryRecallBlock } from './starmap_recall.js';
import { callChat, sys, user, logAiReady, checkEngines, engineState } from './ai.js';
import { buildSystemPrompt, buildRecentContext, filterFreshLines, contextClock, groupWindowMinutes, groupStaleSeconds, triggerNeedsAtBack, ensureAtPrefix, finalizeOutgoingMarks, dedupeAtMarks, listAtMarks, hasAtMark, toMs, nameHit } from './prompt.js';
import { recordGroupMessage, recentGroupMessages, appendMemory, appendGroupMemory, appendGroupPerson } from './memory.js';
import { noteGroupActivity, noteBotReplied, tickPeopleMemory } from './people.js';
import { learnGroupRules, structuralPass, aiComplianceCheck } from './rules.js';
import { isAccusation, retractableMessages, noteOwnMessage, isForbiddenTone, isForbiddenToneInFire, isSassyTone, isHarshTone, softenAccusationReply, gentleReply, buildToneRewritePrompt, TONE_REWRITE_SYSTEM, toneGateCfg, sassCountInWindow, pruneSassTimes, toneHash, fatherTrap, falseMasterClaim, masterRefusal, masterVerdict, fatherAddressViolation, fatherRefusal, isFatherRefusal, isCluelessReply, atMarkOf, stripAtMarkOf, bareQQMention, genderClaimViolation, genderCorrection, genderBait } from './guard.js';
import { ACCUSE_FALLBACK, spiritNameNotice } from './spirit.js';
import { containsAt, nowTs, log, logErr, sleep, richToMessage, messageToReadable, isImageOnlyText, stripImageMarks, imageTalkOnly, hasImageMark, clipText, replyHasWords } from './utils.js';
// 😶💛 心情/无聊（爸爸 2026-10-11：醒着时 1 小时没人说话会表达无聊；有人搭话会特别开心；聊一会儿慢慢回到平常）
import { noteActivity, shouldSpeakBored, noteBoredSpoken, boredLine, moodCfg, moodNow } from './mood.js';
// 🎯 主动抛消息（2026-10-25 爸爸：「加个主动抛消息」）：不戳人，她自己抛一句；睡着/静音/安静时段一律不抛
import { throwCfg, judgeThrow, judgeThrowGroup, noteThrow } from './proactive_throw.js';
// 🔇 静音（爸爸 2026-10-17："我让她不要说话时她不要回应，沉默15分钟"）
import { muteFor, unmute, isMuted, muteState, parseMuteCommand } from './mute.js';
// 🤏 主动戳一戳开话题（爸爸 2026-10-17：想主动找人聊新话题 → 先戳一下，紧接着说一句；同群同人冷却 60 分钟，每群每小时最多 3 次）
import {
  proactivePokeCfg, judgeProactivePoke, pickProactiveTarget, noteProactivePoke,
  lastMsgAt, buildOpenerMessages, fallbackOpener, cleanOpener,
} from './proactive_poke.js';
// 🔑 口令启动高级权限（爸爸 2026-10-17："高级权限用口令启动"）
import { passcodeMatches, grantPasscode, hasPasscode, passcodeLeftMinutes, revokePasscode } from './passcode.js';

/**
 * 🔑 现在谁算"主人"（2026-10-17 爸爸："高级权限用口令启动"）：
 *   · config.master_qq（爸爸的大号）/ config.owner_qq（遥控小号）
 *   · **或者**刚刚说对口令、还在 15 分钟有效期里的人（data/passcode.json）
 * 以前这些地方全是 「String(uid) === String(masterQQ(cfg))」 —— 换台设备/换个号就用不了高级工具。
 */
function isOwnerNow(cfg, uid) {
  const u = String(uid || '');
  if (!u) return false;
  try {
    const m = String(masterQQ(cfg) || '');
    const alt = String((cfg && cfg.owner_qq) || '');
    if (m && u === m) return true;
    if (alt && u === alt) return true;
    return hasPasscode(u);
  } catch { return false; }
}

// 🖊 打字节奏：生成前"想一下"（thinkDelayMs）；按字数的"打字时间"在发送层（onebot.js → typingDelayMs）
import { thinkDelayMs } from './split_reply.js';
import { readControl, writeControl, writeStatus, appendPanelLog, paths } from './panel.js';
import { readNewInbox, saveInboxOffset, appendOut, CONSOLE_GID, CONSOLE_LABEL, noteConsoleTurn, noteConsoleEngine, noteConsoleBoot, consoleContinuityLine, consoleSessionSnapshot } from './console_chat.js';
import { handleDevRequest } from './devtools.js';
// 📊 用量账本：主人问「今天用了多少 token」→ 读 data/dev/token_usage.jsonl 汇总（只读，不写运行数据）
import { formatUsageSummary } from './token_usage.js';
import { broadcastToGroups, broadcastSummary, broadcastTargets } from './broadcast.js';
import { recordTask } from './task_log.js';
import { createDedupStore, normSendText, isEchoOfOwn, logSkip, SEND_DEDUP_WINDOW_SEC } from './dedup.js';
import { tryQqAction, handleNoticeEvent, tickReminders, maybeCasualAction, helpExtra, recallWithRetry, pokeOne } from './qq_actions.js';
import {
  tickSleep, getSleepState, writeSleepState, isSleeping, isDeepSleep, isNapping, sleepDebt,
  decideAsleepAction, wakeUp, sleepNow, genSleepLine, handleSleepCommand, sleepEnabled, sleepCfg, fmtHM,
} from './sleep.js';
import { runAgent, runMasterAgent, readPrivateImage } from './agent.js';
import { checkLoop, noteReply } from './loop_guard.js';

let bridgeBusy = false;   // 2026-11-14：频道回话防重入（一次只说一遍）
// 🧬 自我迭代/自我升级：控制台那几个按钮（重启剑灵 / 回滚备份 / 自我升级 / 参数）走的都是这里
import { selfUpgrade, selfConfig, restartSelf, restoreFromName } from './selfupgrade.js';
import { visionAutoRecognize, withImageContext, imageSegmentOf, fileSegmentOf, visionCfg } from './pc_tools.js';
// 📥 别人发给她的文件下到本机（2026-10-17 爸爸："她是不是收不到文件？"）
import { downloadIncomingFile, fmtBytes, basename } from './downloads.js';
// 🐳 皮套随情绪（2026-10-21 爸爸："搞定皮套随情绪"）：心情/睡眠 → Live2D 表情
import { petSync, petReact } from './pet_bridge.js';
// 🐳 皮套情绪适配（2026-10-30）：从她发出去的正文里嗅情绪，立刻给皮套一个瞬时表情
import { detectEmotion } from './pet_emotion.js';
// 💗 2026-10-31：情绪状态（被夸/被骂/被冷落/被调侃 → 影响语气）
import { bumpEmotion, sentimentTrigger } from './emotion.js';
// 💌 2026-10-31：B 站私信收发（爸爸用 AAASuperboy 跟她聊）
import { biliDmTick, biliDmSessions, describeDmSessions } from './bili_dm_routine.js';
import { fixCallName } from './onebot.js';   // 📛 出口统一改名（干妈→母亲）
import { redactForQQ } from './memory_bridge.js';
import { syncActions } from './action_sync.js';   // 🎭 括号里的动作要真的发生
import { planAndMove } from './intent_plan.js';    // 🧠 先判断，人先动，再说话   // 🚧 防串门：群里不许出现 B 站 UID/私信原文
// 💌 2026-11-01：私聊先落盘再处理，崩溃/重启后不丢（蓝屏那天 09:54 的话就丢过）
import { noteInboundDm, clearInboundDm, takePendingDm } from './dm_pending.js';
// 🧠 2026-11-01：跨平台记忆中枢（说的话、办的事都记一笔，换平台能接上话题）
import { noteEvent, rebuildDigest } from './memory_hub.js';
// 🔎 2026-11-01：按当前这句话去记忆里翻相关的事（记忆同步 v2）
import { recallBlock } from './memory_index.js';
// 💬 2026-11-04：B 站「被 @ 主动回复」（原来没这个流程，现补上）
import { tickBiliAtReply, describeAtReply } from './bili_at_reply.js';
// 📥 2026-11-01：文件收件箱（爸爸可能通过 QQ/女儿 把皮套传过来）
import { extractFile, saveInboundFile, describeInbox } from './inbox.js';
// 🎬 B 站日常（2026-10-21 爸爸）：醒着才刷，睡着绝不刷
import { tickBiliRoutine } from './bili_routine.js';
// 🐟 大肥鱼频道（2026-10-21 爸爸："在 dsh 后台给我一个人设，你们实时互相交流"）
import {
  bridgeCfg, pendingForXiao, canReplyNow, buildReplyPrompt, appendLine, markReplied, describeBridge,
} from './mama_bridge.js';
// 🎮 游戏图过滤（爸爸 2026-09-26 晚："有关游戏的图直接跳过"）
import { looksLikeGameText, skipGameImagesOn } from './vision.js';
// 🔒 私聊白名单（临时通道 / 口令锁 / 手动授权）
import { dmAccess, dmWlCfg, grantBySecret, grantManual, revoke as dmRevoke, noteWrongTry, wrongTriesToday, dmWhitelistText, secretMatches, looksLikeSecretAttempt } from './dm_whitelist.js';
// 🛡 文风护栏：长文/范文不进上下文（别让范文影响她的说话风格）
import { compressForContext } from './style_guard.js';
import { renderAgentMemory, recordAgentSay } from './agent_memory.js';
// 🔥 火力全开（爸爸 2026-10-16）：开关词表 + 判定 + "关掉立马生效"的落盘都在 src/fire.js；
//   bot.js 这里只负责 ① onEvent 最前面接开关指令（同一条消息内生效）② 发言闸门按它放宽 ③ 状态回报。
import { parseFireSwitch, fireModeOn, FIRE_QUOTA_MAX, FIRE_QUOTA_WINDOW_MS, FIRE_COOLDOWN_MS, canEnableFire, cooldownRefuseLine, fireQuotaStatus, noteFireUse, markAutoClosed, quotaNotice, fmtLeft, fmtClock, readFireState } from './fire.js';
// 🧾 断句的例外：任务汇报（她真动手了那一轮）要**整段发**，不许拆碎（爸爸 2026-10-07）
//    ⚠ 用"旁路登记"而不是往正文塞标记：正文一个字符都不动，别的地方（面板回执/日志/断言）看到的都是干净文本
import { markNoSplit, markNoSplitText, isNoSplit, stripSplitTag } from './split_reply.js';
import { existsSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 识图关闭时的提示节流：每个群每分钟最多写一条面板日志（免得有人连发图把面板刷满）
const _imageOffNotedAt = new Map();

/** 她自己的名字（config.spirit_name）。「剑灵」是身份/物种，不是名字——别拿它当名字用。 */
const myName = () => String(loadConfig().spirit_name || '').trim() || '女儿';
// 数值参数的兜底：以前一律写成 `Number(x) || 默认值`，于是 **0 会被当成空值**，
// 想「关闭冷却/延迟」（设成 0）永远设不上。这里只在真的没填/填了非数字时才兜底。
function numOr(v, fallback) {
  if (v === undefined || v === null || String(v).trim() === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 「调参数」指令里的中文简称 → config 路径（爸爸不用记 dotted 全名） */
const PARAM_ALIAS = {
  上限: 'behavior.hourly_msg_cap',
  冷却: 'behavior.group_cooldown_seconds',
  延迟: 'behavior.reply_delay_min',
  延迟最小: 'behavior.reply_delay_min',
  延迟最大: 'behavior.reply_delay_max',
  暂停: 'behavior.owner_active_pause_sec',
  撤回: 'behavior.recall_window_seconds',
  上下文: 'behavior.context_window_minutes',
  上下文窗口: 'behavior.context_window_minutes',
  接话概率: 'behavior.interject.free_probability',
  接话上限: 'behavior.interject.free_max_per_hour',
  接话间隔: 'behavior.interject.free_min_gap_seconds',
  // ★ 2026-10-06 加（爸爸："猫娘模式的开关她摸不到"）——
  //   机制（src/nyan_mode.js）和接线（src/onebot.js）早就好了，她只是**不知道有这个开关**：
  //   之前她还跟爸爸说"我这边没有这个开关呀"。这里补中文简称 + 下面补 开/关 → true/false。
  猫娘模式: 'behavior.nyan_mode',
  猫娘: 'behavior.nyan_mode',
  喵模式: 'behavior.nyan_mode',
  断句: 'behavior.split_reply.enabled',
  断句开关: 'behavior.split_reply.enabled',
  // 👍 2026-10-15 加：+1 跟风贴表情（src/plus_one.js）——给几个中文简称，说得出来才调得到
  加一贴表情: 'behavior.plus_one_like',
  '加一': 'behavior.plus_one_like',
  '+1贴表情': 'behavior.plus_one_like',
  plus_one_like: 'behavior.plus_one_like',
  // 🔥 2026-10-16 爸爸："控制台增加这个模式的开关" —— 中文简称进表，控制台/QQ 里都报得出来调得动
  火力全开: 'behavior.fire_mode',
  火力全开模式: 'behavior.fire_mode',
  fire_mode: 'behavior.fire_mode',
};

/** 布尔型路径：把「开/关」这类口语值转成 true/false
 *  （`调参数 猫娘模式 开` 里的「开」是给人说的，不能原样塞进 json） */
const BOOL_PATHS = new Set(['behavior.nyan_mode', 'behavior.split_reply.enabled', 'behavior.avatar_active', 'behavior.manual_mode', 'behavior.allow_self_trigger', 'behavior.reply_to_dm', 'behavior.allow_face', 'behavior.plus_one_like',
  // 🔥 火力全开：**必须在这里**，否则控制台/指令发来的「开/关」不会被转成 true/false
  //   （coerceParamValue 只认这个集合里的路径），面板就会"改不动"。
  'behavior.fire_mode']);

/**
 * 跳过重复发送时，把"是哪种重复"说清楚（面板里一眼能看出是真重复还是换个说法）。
 * 🩸 2026-10-10 现场：22:46:54「几年没碰，手指头还记得吗喵～」+ 22:46:56「几年没碰，手还记得吗？」
 *   —— 逐字去重拦不住这种"近重复"，现在按相似度（同一条触发消息下）也拦。
 */
function dupReason(g) {
  if (g && g.why === 'near') return `${SEND_DEDUP_WINDOW_SEC} 秒内说过几乎一样的话（相似度 ${g.ratio}），不再重复`;
  return `${SEND_DEDUP_WINDOW_SEC} 秒内已发过同样的内容`;
}
const TRUE_WORDS = new Set(['开', '开启', '打开', '启用', '是', 'on', 'true', 'yes', '1', '嗯', '要']);
const FALSE_WORDS = new Set(['关', '关闭', '关掉', '停用', '否', '不要', 'off', 'false', 'no', '0']);
function coerceParamValue(path, val) {
  if (!BOOL_PATHS.has(String(path))) return val;
  const s = String(val ?? '').trim().toLowerCase();
  if (TRUE_WORDS.has(s)) return true;
  if (FALSE_WORDS.has(s)) return false;
  return val;   // 认不出来就原样交回去，让 selfConfig 报错，别瞎猜
}

// 🚫 语气闸门（爸爸 2026-09-25 定的口径：**"偶尔凶一点没关系，但长期性格不能这么凶。"**）
//
// 不是"一律替换成温柔句"，而是**分层 + 频率约束**：
//
//   【第一层 · 绝对禁止】脏话、辱骂、人身攻击、威胁、地域/性别/身份歧视、嘲讽对方家人、
//       阴阳怪气式羞辱（isForbiddenTone）→ 命中就**重写一次**，仍不干净就换成温和版。
//   【第二层 · 允许但限量】顶嘴、吐槽、小脾气、翻白眼式短句（"哼""不跟你说了""你这人真行"）
//       → **可以发出去**，但由"最近语气记录"数着：同一群 30 分钟内最多 2 次，
//       第 3 次起强制走软化重写；对方正在连续挑衅时（"越被激越要软"只针对这个场景）
//       连这点刺也收起来。
//   阈值/窗口全部在 guard.js 的 TONE_GATE_DEFAULTS，并可用 config.behavior.tone_gate 覆盖。
//
// 为什么原来的窄闸门不够（真事故）：
//   · 旧 softenIfProvoked() 第一行就是"对方没带攻击性 → 一律不动"，
//     于是没人惹她的时候她也能越说越冲（"憋不住就出去笑，别把同事吓着"）闸门一声不响；
//   · 而且旧词表只认脏话，"关你啥事""凑成句整话""你半天就蹦一个字是吧"一条都拦不住
//     → 攻击力随轮次递增。
//
// ⚠ 对外发言统一走 finalizeOutgoing()：先过语气闸门，再做 @ 归一（补必回的 @、压掉重复的 @）。
// 想临时停用"重写一次"（只保留温和版兜底）：config.behavior.tone_gate.tone_rewrite = false。

export class AvatarBot {
  constructor(transport, opts = {}) {
    this.transport = transport;
    this.aiMode = opts.aiMode || 'deepseek'; // 'deepseek' | 'mock'
    this.startedAt = Date.now();
    // 启动时跳过历史指令（避免把上次的面板指令重放一遍）
    this.panelOffset = -1;
    this.lastEvent = '';
    // 🧾 防「同一条消息回两遍」：发送文本去重 / 事件 message_id 去重 / 路径互斥（见 src/dedup.js）
    this.dedup = opts.dedup || createDedupStore();
    // 离线自测用：可以塞一个假模型进来（正常运行时为 undefined，走真实 callChat/runAgent）
    this.chat = typeof opts.chat === 'function' ? opts.chat : callChat;
    this.agentChat = typeof opts.agentChat === 'function' ? opts.agentChat : null;
    // 面板轮询：控制开关 + 命令队列 + 状态回报
    const timer = setInterval(() => { this.tickPanelGuarded(); }, 2000);
    if (timer.unref) timer.unref();
    this.panelTimer = timer;   // 自测可以 clearInterval 掉，免得轮询打扰断言
  }

  /** 跳过一次发送：控制台 + 面板都写清楚（绝不静默失败） */
  skipSend(gid, reason, text) {
    logSkip(reason, gid, text, appendPanelLog);
  }

  // ---------- 「最近语气记录」的存放 ----------
  // 真实群（纯数字群号）→ 存在 config.groups.<群号> 里（和 self_msgs/send_times 一个地方，爸爸好查）；
  // 私聊等非群 key → 存在 config.tone_state.<key> 里（**不往 groups 里塞 dm**，否则控制台会多出一个假群卡片）。
  toneBucket(cfg, key, { create = false } = {}) {
    const k = String(key || '');
    if (!k) return null;
    if (/^\d{5,}$/.test(k)) return ensureGroup(cfg, k);
    if (!cfg.tone_state || typeof cfg.tone_state !== 'object') {
      if (!create) return null;
      cfg.tone_state = {};
    }
    if (!cfg.tone_state[k]) {
      if (!create) return null;
      cfg.tone_state[k] = {};
    }
    return cfg.tone_state[k];
  }

  /**
   * 记一次"对方在冲我"（连续挑衅计数）。
   * ⚠ 每条进来的消息**只调用一次**（在 onEvent / 私聊入口），不要在 enforceTone 里调——
   *    enforceTone 一次发送可能被调两遍（agent 通道 + 外层），会把计数翻倍。
   */
  noteIncomingTone(key, text) {
    try {
      const k = String(key || '');
      if (!k) return;
      const cfg = loadConfig();
      const gate = toneGateCfg(cfg);
      const now = Date.now();
      const winMs = Math.max(0, gate.provoke_window_seconds) * 1000;
      const harsh = isHarshTone(text);
      let touched = false;
      let b = this.toneBucket(cfg, k, { create: harsh });
      if (!b) return;
      const gap = now - (Number(b.last_provoke_at) || 0);
      if (harsh) {
        b.provoke_streak = gap <= winMs ? (Number(b.provoke_streak) || 0) + 1 : 1;
        b.last_provoke_at = now;
        touched = true;
        if (b.provoke_streak === Math.max(1, gate.provoke_streak_for_soft)) {
          log(`[${k}] 🧊 对方连续挑衅 ${b.provoke_streak} 次 → 接下来这段先装傻/撒娇/岔开，不再还嘴`);
        }
      } else if (Number(b.provoke_streak) && gap > winMs) {
        b.provoke_streak = 0;
        b.last_provoke_at = 0;
        touched = true;
      }
      if (touched) saveConfig();
    } catch (e) { logErr('记语气状态失败: ' + e.message); }
  }

  /**
   * 现在这一轮，"允许的那点刺"还能不能用（对方连续挑衅时先收起来）。
   * text 要传进来：一次发送会过闸门两遍（agent 通道 + 外层），
   * 同一条发言在 sass_dedupe_seconds 内**不重复占额度**，否则第 2 条就会被自己挤掉。
   */
  sassAllowed(key, text = '') {
    try {
      const cfg = loadConfig();
      const gate = toneGateCfg(cfg);
      const b = this.toneBucket(cfg, key, { create: false });
      if (!b) return { ok: true, used: 0, max: gate.sass_max_per_window, why: '' };
      const now = Date.now();
      const winMs = Math.max(1, gate.sass_window_minutes) * 60000;
      const dupMs = Math.max(0, gate.sass_dedupe_seconds) * 1000;
      const h = toneHash(text);
      const inWin = (Array.isArray(b.sass_times) ? b.sass_times : [])
        .map((x) => ({ t: Number(x?.t) || 0, h: String(x?.h || '') }))
        .filter((x) => x.t && now - x.t < winMs);
      // 同一条发言刚刚已经记过 → 这一遍是重复过闸门，不再算一次
      const used = inWin.filter((x) => !(h && x.h === h && now - x.t < dupMs)).length;
      const streak = Number(b.provoke_streak) || 0;
      if (streak >= Math.max(1, gate.provoke_streak_for_soft)) {
        return { ok: false, used, max: gate.sass_max_per_window, why: `对方连续挑衅 ${streak} 次` };
      }
      if (used >= Math.max(0, gate.sass_max_per_window)) {
        return { ok: false, used, max: gate.sass_max_per_window, why: `${gate.sass_window_minutes} 分钟内已带刺 ${used} 次` };
      }
      return { ok: true, used, max: gate.sass_max_per_window, why: '' };
    } catch { return { ok: true, used: 0, max: 2, why: '' }; }
  }

  /** 记一条"这次允许的带刺发言"（同一条 60 秒内只计一次，防重复计数） */
  noteSassSent(key, text) {
    try {
      const cfg = loadConfig();
      const gate = toneGateCfg(cfg);
      const now = Date.now();
      const winMs = Math.max(1, gate.sass_window_minutes) * 60000;
      const b = this.toneBucket(cfg, key, { create: true });
      if (!b) return;
      const h = toneHash(text);
      const dupMs = Math.max(0, gate.sass_dedupe_seconds) * 1000;
      if (sassCountInWindow(b.sass_times, now, dupMs, h) > 0) return;   // 同一条刚记过 → 不重复计
      b.sass_times = [...pruneSassTimes(b.sass_times, now, winMs), { t: now, h }];
      saveConfig();
      appendPanelLog(`🧂 ${key} 放行一条带刺发言（${gate.sass_window_minutes} 分钟内第 ${sassCountInWindow(b.sass_times, now, winMs)}/${gate.sass_max_per_window} 次）`);
    } catch (e) { logErr('记带刺发言失败: ' + e.message); }
  }

  /**
   * 🚫 语气闸门：永远返回可以直接发出去的文本。
   * 对所有对外发言一律生效（群里 / 私聊 / 插话 / 主人回执 / 被质疑 / qq_send）。
   * @param {string} text   待发文本
   * @param {{gid?:string, incoming?:string, where?:string, forceSoft?:boolean}} opts
   *        incoming  = 对方刚说的那句话（给"重写"当语境）
   *        forceSoft = 强制不可带刺（例如被质疑、主人回执这种场合）
   */
  async enforceTone(text, opts = {}) {
    const s = String(text ?? '').trim();
    if (!s) return s;
    const gid = String(opts.gid || '');
    const key = gid || String(opts.where || 'send');
    const where = String(opts.where || (gid ? `群 ${gid}` : 'send'));
    const tag = `[${where}]`;

    // 🔥 火力全开（爸爸 2026-10-16）：开着时这一层闸门按新口径放行 ——
    //   · "怼人腔 / 阴阳怪气式羞辱"那一档**放行**（那正是爸爸要的阴阳怪气、嘲讽）；
    //   · 第二层【允许但限量】（顶嘴/吐槽/翻白眼）**取消限量**（不再因为"30 分钟 2 次"被逼着软化）；
    //   · **硬底线照旧拦**（脏话/家人/威胁/歧视 —— 见 guard.js 的 FORBIDDEN_HARDCORE_PATTERNS）：
    //     火力全开只放宽语气，没放宽安全。关掉（fire_mode=false）后**立刻**回到改动前的老口径。
    let fireMode = false;
    try { fireMode = fireModeOn(loadConfig()); } catch { fireMode = false; }

    let reason = '';
    if (isForbiddenToneInFire(s, fireMode)) reason = 'forbidden';   // 第一层：硬拦（火力全开下只剩硬底线）
    else if (isSassyTone(s)) {                             // 第二层：允许但限量
      if (opts.forceSoft) reason = 'quota';
      else if (fireMode) {
        // 火力全开：不限量、也不受"对方连续挑衅就先软"的约束 → 直接放行（记一行日志便于排查）
        log(`${tag} 🔥 火力全开：带刺发言直接放行（不占额度、不看连续挑衅）：「${s.slice(0, 24)}」`);
        return s;
      }
      else {
        const verdict = this.sassAllowed(key, s);
        if (!verdict.ok) reason = verdict.why.includes('连续挑衅') ? 'provoked' : 'quota';
      }
      if (!reason) {
        // 放行（这就是"偶尔凶一点没关系"）——但记一笔，超量后就被拦
        this.noteSassSent(key, s);
        log(`${tag} 🧂 允许一条带刺发言（不超过频率上限，放行）：「${s.slice(0, 24)}」`);
        return s;
      }
    } else {
      return s;                                            // 干净的话一律原样放行
    }

    // ① 命中 → 让模型用天真、软、好奇、撒娇的口吻，把同一件事重说一遍
    let rewritten = '';
    let rewriteTried = false;
    let rewriteOn = true;
    try { const g = toneGateCfg(loadConfig()); rewriteOn = g.tone_rewrite && !g._legacyRewriteOff; } catch { /* 读不到就默认开 */ }
    if (rewriteOn && this.aiMode !== 'mock') {
      rewriteTried = true;
      try {
        const out = await this.chat([
          sys(TONE_REWRITE_SYSTEM),
          user(buildToneRewritePrompt(s, opts.incoming || '', reason)),
        ], { maxTokens: 120, temperature: 1.0 });
        rewritten = String(out || '').trim().replace(/^["'「]|["'」]$/g, '').trim();
      } catch (e) {
        logErr('语气重写失败，改用温和版兜底: ' + e.message);
      }
    }
    if (rewritten && !isHarshTone(rewritten)) {
      const why = reason === 'forbidden' ? '命中绝对禁止' : (reason === 'provoked' ? '对方连续挑衅，先软下来' : '带刺额度已用完');
      log(`${tag} 🚫 ${why} → 已用软口吻重写：「${s.slice(0, 24)}」→「${rewritten.slice(0, 24)}」`);
      appendPanelLog(`${tag} 🚫 ${why} → 重写：${s.slice(0, 40)} → ${rewritten.slice(0, 40)}`);
      return rewritten;
    }

    // ② 重写后仍然带刺（或重写失败/为空/被关掉）→ 直接换成温和版兜底句
    const soft = gentleReply(s);
    const why = reason === 'forbidden' ? '命中绝对禁止' : (reason === 'provoked' ? '对方连续挑衅' : '带刺额度已用完');
    log(`${tag} 🚫 ${why}（${rewriteTried ? '重写后仍带刺' : '未重写'}）→ 换成温和版：「${s.slice(0, 24)}」→「${soft}」`);
    appendPanelLog(`${tag} 🚫 ${why}（${rewriteTried ? '重写后仍带刺' : '未重写'}）→ 温和版：${s.slice(0, 40)} → ${soft}`);
    return soft;
  }

  /**
   * 认父 + 隐私的最后一道硬闸（**所有**对外文本都要过，包括 agent 自己用 qq_send 发的那条）：
   *   ① 把听话的人叫成爸爸（「爸爸爱你」这类）→ 换成拒绝句；
   *   ② 把爸爸的 QQ 号当普通文字写出来 → 抹掉（`[at:爸爸]` 标记不算，那是正常 @ 他）。
   * `toMaster=true`（正在跟爸爸本人说话）时一律放行——那是她爸爸，怎么叫都行。
   * @param {{gid?:string, toMaster?:boolean, where?:string}} opts
   */
  guardFatherTalk(text, opts = {}) {
    let s = String(text ?? '');
    if (!s.trim()) return s;
    // 🚫 身份闸门（2026-09-26 晚 事故：群里反复拿性别套她 → 她连回两条「我是男的，不用反复问」，
    //   还被写进自己的记忆里自我强化）。身份是硬事实，跟"对谁说话"无关 → 放在 toMaster 早返回**之前**，
    //   对爸爸也一样拦（她刚才那条就是回爸爸的）。
    if (genderClaimViolation(s)) {
      const rep = genderCorrection(s);
      log(`[${opts.where || opts.gid || 'send'}] 🚫 身份闸门：自认男性被换掉 → 「${rep}」（原句：${s.slice(0, 40)}）`);
      appendPanelLog(`[${opts.where || (opts.gid ? '群 ' + opts.gid : 'send')}] 🚫 身份闸门：拦下「${s.slice(0, 40)}」→ ${rep}`);
      s = rep;
    }
    if (opts.toMaster) return s;                       // 跟爸爸本人说话：不设限（身份那一条除外）
    const gid = String(opts.gid || '');
    const where = String(opts.where || (gid ? `群 ${gid}` : 'send'));
    const master = String(masterQQ(loadConfig()) || '');
    // 🩸 2026-10-01：闸门现在**认人**了 —— 她这句话 @ 了爸爸（或调用方知道是回爸爸的），
    //   那「爸爸，…」就是正常的（以前一律换成拒绝句，还 @ 着爸爸发出去，见 guard.js 的注释）。
    if (fatherAddressViolation(s, { masterQq: master, toMaster: !!opts.toMaster })) {
      // 拒绝句本身**绝不带 @ 爸爸 的标记**（爸爸收到的"@A 别闹啦，我认过父了"就是这么来的）
      const rep = stripAtMarkOf(fatherRefusal(s), master) || fatherRefusal(s);
      log(`[${where}] 🚫 认父闸门：不许把别人叫爸爸 → 换成「${rep}」（原句：${s.slice(0, 40)}）`);
      appendPanelLog(`[${where}] 🚫 认父闸门：拦截「${s.slice(0, 40)}」→ ${rep}`);
      return rep;
    }
    if (master && bareQQMention(s, master)) {
      const safe = s.replace(new RegExp(master, 'g'), '他');
      log(`[${where}] 🚫 隐私闸门：不许把爸爸的号写成文字 → 已抹掉（原句：${s.slice(0, 40)}）`);
      appendPanelLog(`[${where}] 🚫 隐私闸门：抹掉爸爸的 QQ 号（${s.slice(0, 40)}）`);
      s = safe;
    }
    return s;
  }

  /**
   * 🖼 图片话闸（2026-09-26 晚）：如果**触发她的那条消息带图**，而她这句话又是在"聊那张图"
   * （"这图我看不明白""你直接说吧""图里啥也没有"…），就整句不发 —— 她本来就看不见图，
   * 说这些只会一直追着问"图片是什么内容"，正是主人要消掉的行为。
   * @returns {string} 可以发的文本；返回空串表示"这句不发"
   */
  guardImageTalk(text, opts = {}) {
    const s = String(text ?? '');
    if (!s.trim()) return s;
    if (!opts.hadImage) return s;
    // 🖼 2026-10-11：这次**程序真的替她看过那张图了**（识别结果已进上下文）→ 聊图是正常的，放行。
    //   （以前对外私聊里她看不见图，所以只能靠这道闸把"你发的啥图"这类话拦掉。）
    if (opts.canSee) return s;
    // 正在回爸爸本人（他会让她"看看这张图"）→ 放行：这时候她本来就该聊图
    if (opts.toMaster) return s;
    if (!imageTalkOnly(s)) return s;
    const gid = String(opts.gid || '');
    log(`[${gid}] 🖼 这段话是在聊图（她看不见图）→ 不发：「${s.slice(0, 40)}」`);
    appendPanelLog(`[群 ${gid}] 🖼 图片话已拦下（她看不见图，不追着问）：${s.slice(0, 40)}`);
    return '';
  }

  /**
   * 对外发言的最后一道处理（所有发送路径都该走这里）：
   *   语气闸门（分层 + 限量） → 认父/隐私硬闸 → `[@QQ]` 归一成 `[at:QQ]` → 压掉连续重复的同一个 @ → 补"必须 @ 回去"的那个人。
   * @param {{gid?:string, incoming?:string, atQq?:string, where?:string, forceSoft?:boolean, toMaster?:boolean}} opts
   */
  async finalizeOutgoing(text, opts = {}) {
    const original = String(text ?? '');
    const gid = String(opts.gid || '');
    const atQq = String(opts.atQq || '').replace(/[^\d]/g, '');
    // 闸门万一把整句换掉了，@ 不能跟着丢：先记下原句里的 @，最后按需补回
    const keepQq = atQq || (listAtMarks(original)[0]?.qq ?? '');
    const toned = await this.enforceTone(original, {
      gid, incoming: opts.incoming || '', where: opts.where || '', forceSoft: !!opts.forceSoft,
    });
    // 🚫 认父/隐私硬闸（2026-09-26 事故后加）：语气改写之后再过一遍，防止重写时又被写回去
    let safe = this.guardFatherTalk(toned, { gid, toMaster: !!opts.toMaster, where: opts.where || '' });
    let out = dedupeAtMarks(safe);
    // 🩸 2026-10-01：闸门把整句换成了"认父拒绝句"时，**绝不能**再把 @爸爸 补回去 ——
    //   爸爸收到的「@A 别闹啦，我认过父了，就认一个」就是这么拼出来的（拒绝句 + 自动补 @）。
    const replaced = isFatherRefusal(out);
    if (!replaced && keepQq && !hasAtMark(out)) out = ensureAtPrefix(out, keepQq);
    out = dedupeAtMarks(out);
    if (out !== original.trim() && keepQq && hasAtMark(out) && !hasAtMark(safe)) {
      log(`[${gid || opts.where || 'send'}] @ 已保留/补齐：@${keepQq}（语气闸门后重挂）`);
    }
    // 认父闸门换掉了整句 → 补回 @ 之后再查一次（避免"拒绝句 + 没有 @"这种半截话）
    out = this.guardFatherTalk(out, { gid, toMaster: !!opts.toMaster, where: opts.where || '' });
    // 🗣 2026-10-01 爸爸："乱接话还没有解决" —— "我这边没接上前一句"这种**自曝接不上**的话，
    //    一句都不发（接不上就别接；沉默比当众说"我没在听"强）。所有对外通道都过这道。
    if (isCluelessReply(out)) {
      const where = opts.where || (gid ? `群 ${gid}` : 'send');
      log(`[${where}] 🗣 拦下"接不上话"的自曝（这话只会显得她没在听）：${out.slice(0, 40)}`);
      appendPanelLog(`🗣 拦下"接不上话"的自曝（原句：${out.slice(0, 40)}）`);
      return '';
    }
    return out;
  }

  // 每 2 秒：应用面板开关、执行面板命令、回写状态
  /**
   * 🛡 带防重入的面板轮询（2026-10-01 真事故：控制台对话里的一句话被反复回答）
   *
   * setInterval 每 2 秒叫一次 tickPanel，**但它不等上一轮跑完**：她在控制台里干的活
   * （调工具、写文档）动不动十几秒，于是同一句话被读了又读、答了又答 —— 实测一条
   * 「帮我看一下内存还剩多少」在 7 分钟里被回答 5 次，同一批工具也重复调了 4 遍
   * （控制台对话窗口里那 300 多条重复回执就是这么来的）。
   * 现在：上一轮没跑完，这一轮**直接跳过**（永远只有一个 tickPanel 在跑）。
   * @returns {Promise<boolean>} true = 这一轮真的跑了；false = 上一轮还没完，跳过了
   */
  tickPanelGuarded() {
    if (this.tickBusy) return Promise.resolve(false);
    this.tickBusy = true;
    return this.tickPanel()
      .catch((e) => logErr('面板轮询异常:', e.message))
      .then(() => true)
      .finally(() => { this.tickBusy = false; });
  }

  /**
   * 📄 config.json 的"外部改动"监听（2026-10-01 真事故修复）
   *
   * 原来写在 tickPanel 里，是这样的：
   *   const cfg = loadConfig();
   *   if (mtime 变了) { resetCache(); loadConfig(); }   // ← 只重载了全局缓存
   *   if (ctrl.avatar_active !== cfg.behavior.avatar_active) {
   *     cfg.behavior.avatar_active = ctrl.avatar_active;   // ← 改的是**旧对象**
   *     saveConfig();                                      // ← 存的是新缓存（值没变）→ 白改
   *   }
   * 后果（爸爸 21:34 报的"混乱"就是这么来的）：
   *   · 面板「下班」写不进 config → 每 2 秒判定一次"值不一样"→ 每 2 秒保存一次、日志每 2 秒刷一行
   *     `面板：剑灵睡着了（停止发言）`（我实测到 2 秒一次、连续刷了 40+ 行）；
   *   · 而且因为**每个 tick 都在 resetCache**，别处手里那些 cfg/group 引用会变成孤儿 ——
   *     谁改了它的字段都落不了盘（命令模式开关、群设置、self_msgs 全在 config 里）→ "记忆/状态时好时坏"。
   * 现在：① 重载后**把局部变量也换过来**；② 自己刚保存的那次不算"外部改动"（isOwnConfigWrite）。
   * @returns {object} 这个 tick 该用的 cfg（可能还是原来那个，也可能是重载后的新对象）
   */
  watchConfigFile(cfg) {
    try {
      const fp = configFingerprint();
      if (!fp) return cfg;
      const changed = this.cfgFingerprint && fp !== this.cfgFingerprint;
      this.cfgFingerprint = fp;
      if (!changed || isOwnConfigFingerprint(fp)) return cfg;
      resetCache();
      const fresh = loadConfig();
      log('检测到 config.json 被修改，已自动重载配置');
      appendPanelLog('⚙ 检测到 config.json 改动，已自动重载');
      return fresh;
    } catch { return cfg; }
  }


  /**
   * 🔇 静音 + 🔑 口令（2026-10-17）
   * 返回：
   *   'handled' = 这条消息已经处理完（该不回应的就不回应，直接 return）
   *   'silent'  = 现在静音中，任何话都不接
   *   'continue'= 正常往下走
   */
  async handleMuteAndPasscode(evt, cfg) {
    const text = String(evt.text || '').trim();
    const uid = String(evt.user_id || '');
    const isGroup = evt.type === 'group';
    const owner = isOwnerNow(cfg, uid);

    // ① 口令 → 开高级权限（默认只认私聊；群里要认得显式打开开关）
    const secret = String((cfg && cfg.owner_secret) || '').trim();
    const allowInGroup = !!(cfg.behavior && cfg.behavior.passcode_in_group);
    const canUsePasscode = (!isGroup) || allowInGroup;
    if (secret && canUsePasscode && text && !owner && passcodeMatches(text, secret)) {
      const mins = Number((cfg.behavior && cfg.behavior.passcode_minutes) || 15) || 15;
      const g = grantPasscode(uid, mins, { by: evt.name || uid });
      if (g) {
        log(`🔑 口令正确：${evt.name || ''}(${uid}) 获得 ${g.minutes} 分钟高级权限（到 ${new Date(g.until).toLocaleTimeString('zh-CN', { hour12: false })}）`);
        appendPanelLog(`🔑 口令换到高级权限：${evt.name || ''}(${uid}) ${g.minutes} 分钟`);
        try { this.ownerSay(`🔑 ${evt.name || ''}(${uid}) 说对口令，给了 ${g.minutes} 分钟高级权限`); } catch { /* ignore */ }
        const ack = `口令对了，接下来 ${g.minutes} 分钟我按你说的做喵～`;
        try {
          if (isGroup) await this.safeGroupSay(evt.group_id, ack);
          else await this.transport.sendPrivate(uid, ack);
        } catch { /* 发不出去就算了 */ }
        return 'handled';
      }
    }

    // ② 「别说话 / 可以说话了」——只认主人（含刚用口令授权的人）
    const mc = parseMuteCommand(text);
    if (mc && (owner || hasPasscode(uid, Date.now()))) {
      if (mc.kind === 'mute') {
        const r = muteFor(mc.minutes, { by: `${evt.name || ''}(${uid})`, reason: text.slice(0, 40) });
        log(`🔇 主人让闭嘴：静音 ${r.minutes} 分钟（到 ${new Date(r.until).toLocaleTimeString('zh-CN', { hour12: false })}）—— 按爸爸要求**不回应**`);
        appendPanelLog(`🔇 静音 ${r.minutes} 分钟（${evt.name || ''} 说「${text.slice(0, 20)}」；这段时间她一个字都不回）`);
        return 'handled';      // 🚫 不回应（爸爸 2026-10-17："我让她不要说话时她不要回应"）
      }
      unmute();
      log('🔊 解除静音（主人说可以说话了）');
      appendPanelLog('🔊 解除静音');
      try {
        if (isGroup) await this.safeGroupSay(evt.group_id, '嗯，我回来了喵～');
        else await this.transport.sendPrivate(uid, '嗯，我回来了喵～');
      } catch { /* ignore */ }
      return 'handled';
    }

    // ③ 静音中：其余一律不接话（不 @、不插话、不私聊回）
    if (isMuted()) {
      const st = muteState();
      log(`🔇 静音中（还剩 ${st.leftMinutes} 分钟）→ 不回应：${evt.type} ${evt.name || uid}`);
      return 'silent';
    }
    return 'continue';
  }

  /**
   * 😶 无聊了就说一句（爸爸 2026-10-11 要求）
   *   只在 **醒着**（不在睡/小睡）+ **值守开着** + 连续 `bored_after_minutes`（默认 60）分钟没人说话时触发。
   *   顺序：**先说给爸爸（私聊）** → 私聊发不出去再挑一个"最近有人说话"的允许群。
   *   发完由 mood.js 记账：说完至少隔 1.5 小时、一天最多 5 次。
   */
  async checkMoodBored(cfg) {
    if (isMuted()) { log('😶 静音中 → 这次不冒泡说无聊'); return; }   // 2026-10-17：主人让闭嘴时连无聊都别说
    const c = moodCfg(cfg);
    if (!c.enabled) return;
    const awake = !isSleeping(getSleepState(), { cfg });
    const active = cfg.behavior?.avatar_active === true;
    const r = shouldSpeakBored(cfg, { awake, active });
    if (!r.say) return;
    const line = boredLine(Date.now());
    const master = masterQQ(cfg);
    if (c.dm_first && master) {
      try {
        await this.transport.sendPrivate(master, line);
        noteBoredSpoken();
        appendPanelLog(`😶 无聊了（私聊告诉爸爸）～已经 ${r.idleMinutes} 分钟没人说话`);
        log(`😶 无聊了（${r.idleMinutes} 分钟没人说话）→ 私聊爸爸`);
        return;
      } catch { /* 私聊发不出去 → 试群 */ }
    }
    const gid = this.pickChattyGroup(cfg);
    if (!gid) return;
    try {
      await this.transport.sendGroup(gid, line);
      noteBoredSpoken();
      appendPanelLog(`[群 ${gid}] 😶 无聊了（${r.idleMinutes} 分钟没人说话）：${line}`);
      log(`😶 无聊了（${r.idleMinutes} 分钟没人说话）→ 群 ${gid}`);
    } catch (e) { logErr('说无聊失败: ' + e.message); }
  }

  /**
   * 🤏 主动戳一戳开话题（爸爸 2026-10-17 要求）
   *   "当她想主动找某人聊一个新话题时，先戳一下那个人，紧接着说一句话开话题。"
   *   闸门顺序跟 checkMoodBored / shouldReply 完全一致：
   *     静音 → 睡眠 → 值守 → 活跃时段 → 群允许 → 命令模式 → 爸爸在场 → 无人在线
   *     → 每群每小时上限（默认 3 次）→ 同群同人冷却（默认 60 分钟）。
   *   一轮最多戳一个人；戳失败就不开口（不留下"单说一句怪话"）。
   */
  async checkProactivePoke(cfg = loadConfig()) {
    const pc = proactivePokeCfg(cfg);
    if (!pc.enabled) return;
    // ① 静音 / 睡眠：跟她"不主动说话"的规矩一条不差
    if (isMuted()) { log('🤏 静音中 → 不主动戳人'); return; }
    if (isSleeping(getSleepState(), { cfg })) { log('🤏 睡着/小睡中 → 不主动戳人'); return; }
    // ② 值守 + 活跃时段
    if (cfg.behavior?.avatar_active !== true) return;
    if (!this.inActiveWindow(cfg.behavior)) return;

    // ③ 候选群：允许发言 + 最近有真实群友说过话；最近有人说话的群排前面
    const cand = [];
    for (const gid of Object.keys(cfg.groups || {})) {
      if (!isAllowed(cfg, gid)) continue;
      const msgs = recentGroupMessages(gid, 40);
      const at = lastMsgAt(msgs);
      if (!at) continue;
      cand.push({ gid: String(gid), msgs, lastAt: at });
    }
    if (!cand.length) return;
    cand.sort((a, b) => b.lastAt - a.lastAt);

    for (const it of cand.slice(0, 3)) {
      const group = (cfg.groups && cfg.groups[it.gid]) || {};
      // ④ 命令模式 / 爸爸在场（大号刚说过话）→ 一个都不许主动戳
      if (group.command_mode) { log(`[${it.gid}] 🤏 本群命令模式中 → 不主动戳人`); continue; }
      if (this.targetRecentlyActive(it.gid, cfg.behavior?.owner_active_pause_sec ?? 60)) {
        log(`[${it.gid}] 🤏 爸爸（大号）刚在这个群说过话 → 不主动戳人`);
        continue;
      }
      const now = Date.now();
      const target = pickProactiveTarget({
        cfg, gid: it.gid, msgs: it.msgs, now,
        selfQq: selfQQ(cfg) || '', masterQq: targetQQ(cfg) || masterQQ(cfg) || '',
      });
      const j = judgeProactivePoke({
        cfg, gid: it.gid, uid: target ? target.uid : '', now,
        flags: {
          asleep: false, muted: false, active: true, inActiveWindow: true, allowed: true,
          commandMode: false, fatherAround: false,
          idleMinutes: (now - it.lastAt) / 60000,
          noOneAround: !target,
        },
      });
      if (!j.ok) { log(`[${it.gid}] 🤏 ${j.why}`); continue; }

      // ⑤ 开口那句话：先让模型写（措辞像她本人），写不出来用兜底句
      const line = await this.generateProactiveOpener(cfg, it.gid, target, it.msgs);
      // ⑥ 先戳 —— 戳不成功就不开口了
      try {
        await pokeOne(this, it.gid, target.uid);
      } catch (e) {
        logErr(`[${it.gid}] 🤏 主动戳 ${target.uid} 失败（这轮不开口）：${e.message}`);
        continue;
      }
      // ⑦ 紧接着说话（爸爸要的就是"戳完马上开口"）
      if (pc.followup_delay_ms > 0) await sleep(pc.followup_delay_ms);
      let mid = null;
      try {
        mid = await this.safeGroupSay(it.gid, line, { path: 'proactive-poke' });
      } catch (e) {
        logErr(`[${it.gid}] 🤏 戳完开口失败：${e.message}`);
      }
      // ⑧ 记账：戳+开口这一对用过一次 → 同群同人进冷却、本群这一小时 +1、当天 +1
      noteProactivePoke(it.gid, target.uid);
      log(`[${it.gid}] 🤏 主动戳了 ${target.name}(${target.uid}) 并开口：「${line}」${mid ? `（消息 ${mid}）` : ''}`);
      appendPanelLog(`[群 ${it.gid}] 🤏 主动戳 ${target.name}(${target.uid}) 开话题：${line}`);
      return;   // 一轮只戳一个人，不刷屏
    }
  }

  /**
   * 🔁 防「互相 @ 死循环」（2026-11-01 她转达爸爸的问题，我给的答案落成代码）
   *
   * 判据不看她有没有被 @，而看**这条消息值不值得回**：
   *   ① 回声：对方只是复述/引用她刚说的话，或纯 @ 没新内容 → 不回
   *   ② 配对：同一对人 10 分钟内来回 > 6 轮 → 停 5 分钟
   *   ③ 同话题已经答过、对方没有新信息 → 不回
   * @returns {{skip:boolean, why:string}}
   */
  antiLoopCheck(gid, evt, cfg = loadConfig()) {
    const bound = (cfg && cfg.behavior && cfg.behavior.anti_loop) || {};
    if (bound.enabled === false) return { skip: false, why: "" };
    const winMs = Number(bound.window_minutes ?? 10) * 60000;
    const maxEx = Number(bound.max_exchanges ?? 6);
    const coolMs = Number(bound.cooldown_minutes ?? 5) * 60000;
    const uid = String(evt && (evt.user_id || (evt.sender && evt.sender.user_id)) || "");
    const text = String((evt && evt.text) || "").replace(/\s+/g, " ").trim();
    if (!uid) return { skip: false, why: "" };
    this._antiLoop = this._antiLoop || new Map();
    const key = gid + "|" + uid;
    const now = Date.now();
    let st = this._antiLoop.get(key);
    if (!st || now - st.firstAt > winMs) { st = { firstAt: now, count: 0, coolUntil: 0, lastOut: "", lastIn: "" }; this._antiLoop.set(key, st); }
    if (st.coolUntil && now < st.coolUntil) return { skip: true, why: `防循环冷却中（还剩 ${Math.ceil((st.coolUntil - now) / 60000)} 分钟）` };
    // ① 回声：对方说的和她刚说的一样，或只是 @ 了她
    const norm = (t) => String(t || "").replace(/\[[^\]]*\]/g, "").replace(/@\S+/g, "").replace(/\s+/g, "").replace(/[，。！？~～…、,.!?]/g, "");
    const inN = norm(text);
    const outN = norm(st.lastOut);
    if (outN && inN && inN.length <= 6 && (outN.includes(inN) || inN.includes(outN))) {
      return { skip: true, why: "回声：对方只是在复述/附和，没有新内容" };
    }
    if (inN.length <= 2) return { skip: true, why: "这条没有实质内容（纯 @ / 纯表情）" };
    // ② 配对计数
    st.count += 1;
    if (st.count > maxEx) {
      st.coolUntil = now + coolMs;
      return { skip: true, why: `同一对人 10 分钟内第 ${st.count} 轮 → 强制停 ${Math.round(coolMs / 60000)} 分钟（球留给对方）` };
    }
    return { skip: false, why: "" };
  }

  /**
   * 💌 补答漏掉的私聊（2026-11-01 蓝屏那天：爸爸 09:54 发的话，她重启后完全不知道）
   *
   * 规则很保守：只补最后一条、必须过了 3 分钟还没人回、只认 6 小时内的、补完立刻销号。
   */
  async catchUpPendingDm(cfg = loadConfig()) {
    if (Date.now() - Number(this._dmCatchAt || 0) < 60000) return;
    this._dmCatchAt = Date.now();
    const pend = takePendingDm(6 * 3600 * 1000);
    if (!pend) return;
    const owner = String((cfg && cfg.owner_qq) || masterQQ(cfg) || "");
    if (!owner || String(pend.userId) !== owner) return;
    if (Date.now() - Number(pend.at || 0) < 3 * 60 * 1000) return;   // 刚发的不补，免得抢答
    const line = String(pend.text || "").slice(0, 80);
    try {
      await this.transport.sendPrivate(owner, `爸爸，我刚才机器重启把你那句「${line}」漏掉了——现在补上：我回来了，你说。`);
      clearInboundDm(Number(owner));
      appendPanelLog(`💌 补答漏掉的私聊：「${line}」`);
      log(`💌 补答漏掉的私聊：${line}`);
    } catch (e) { logErr("补答私聊失败: " + e.message); }
  }

  /**
   * 💬 B 站「被 @ 主动回复」（2026-11-04）
   *
   * 睡着不跑（爸爸的硬规矩）；每轮受 daily_max 与 min_gap_s 双重限制；内容走防串门闸门。
   */
  async tickBiliAtReply(cfg = loadConfig()) {
    if (Date.now() - Number(this._atReplyAt || 0) < 60000) return;
    this._atReplyAt = Date.now();
    let asleep = false;
    try { asleep = isSleeping(null, { cfg }); } catch { asleep = false; }
    if (asleep) return;
    const r = await tickBiliAtReply({
      cfg,
      // 📨 2026-11-04：B 站「下令」——只认爸爸 mid + 口令 + 白名单动作
      onCommand: async ({ kind, arg, item }) => {
        try {
          if (kind === 'status') {
            let napcat = false;
            try { napcat = !!(await this.transport.ping?.()); } catch { napcat = false; }
            const line = `我在。NapCat ${napcat ? '通' : '不通'}，皮套按爸爸要求暂停着，频道正常。`;
            try { await this.transport.sendPrivate(masterQQ(cfg), `（B站下令·状态）${line}`); } catch { /* ignore */ }
            appendPanelLog(`📨 B站命令：状态 → 已回私聊`);
            return { ok: true, detail: line };
          }
          if (kind === 'say') {
            if (!arg) return { ok: false, error: "没有内容" };
            await this.transport.sendPrivate(masterQQ(cfg), arg);
            appendPanelLog(`📨 B站命令：说 → 已发到爸爸私聊`);
            return { ok: true, detail: "已发到 QQ 私聊" };
          }
          if (kind === 'note') {
            appendPanelLog(`📨 B站命令：查/记 → ${String(arg).slice(0, 60)}`);
            try { noteEvent({ platform: 'bili', kind: 'heard', text: '爸爸在B站下令：' + String(arg).slice(0, 120), who: '爸爸' }); } catch { /* ignore */ }
            return { ok: true, detail: "已记进待办/记忆" };
          }
          return { ok: false, error: "未支持的命令" };
        } catch (e) { return { ok: false, error: e.message }; }
      },

      reply: async (it) => {
        const who = String(it.who || "有人");
        const said = String(it.text || "").slice(0, 200);
        const title = String(it.title || "").slice(0, 60);
        const prompt = [
          sys(buildSystemPrompt("dm", { imageSeenNow: false })),
          user(`在 B 站（视频《${title}》）有人 @ 你：\n${who}：${said}\n\n用你自己的口吻回他一句（不超过 80 字，自然聊天，别像客服，别解释你是机器人，别贴链接）。只输出回复正文。`),
        ];
        try {
          const out2 = await this.chat(prompt, { maxTokens: 200, label: "B站 · 回@" });
          return String(out2 || "").trim() || null;
        } catch (e) { logErr("B站回@ 生成失败: " + e.message); return null; }
      },
    });
    if (r && r.replied) {
      appendPanelLog(`💬 B站回@：回了 ${r.replied} 条`);
      log("💬 B站回@ " + describeAtReply(r));
    } else if (r && !r.ok && r.error) {
      logErr("B站回@ 失败: " + r.error);
    }
  }

  /**
   * 💌 B 站私信自动回复（2026-10-31 爸爸：我和她在 B 站私信聊）
   *
   * 只有 config.bilibili.dm.enabled 打开、且对方是 owner_mid / allow_mids 里的人才回；
   * 每 20 秒最多查一次；回复走 checkWrite("dm") 的额度（每天 10 条）。
   */
  async tickBiliDm(cfg = loadConfig()) {
    const dmCfg = (cfg.bilibili && cfg.bilibili.dm) || {};
    if (dmCfg.enabled === false) return;
    if (Date.now() - Number(this._biliDmAt || 0) < 20000) return;
    this._biliDmAt = Date.now();
    const ownerMid = Number((cfg.bilibili && cfg.bilibili.owner_mid) || 0);
    const nick = String(cfg.bilibili && cfg.bilibili.owner_name || "爸爸");
    const r = await biliDmTick({
      cfg,
      ownerMid,
      reply: async (incoming) => {
        const line = String(incoming || "").trim().slice(0, 500);
        if (!line) return null;
        const prompt = [
          sys(buildSystemPrompt("dm", { imageSeenNow: false })),
          user(`以下是 ${nick} 在 B 站私信里跟你说的话：\n「${line}」\n\n请以你自己的口吻回他一句（不超过 120 字，不要解释你在做什么工具，不要提机器人/接口，就当正常聊天）。只输出回复正文。`),
        ];
        let out = "";
        try { out = await this.chat(prompt, { maxTokens: 220, label: "B站私信 · 回爸爸" }); } catch (e) { logErr("B站私信生成失败: " + e.message); return null; }
        out = String(out || "").trim();
        if (!out) return null;
        return out;
      },
    });
    if (!r || !r.ok) { if (r && r.error) logErr("B站私信轮询失败: " + r.error); return; }
    if (r.handled) {
      appendPanelLog(`💌 B站私信：回了 ${r.handled} 条（待处理会话 ${r.pending}）`);
      log(`💌 B站私信已回复 ${r.handled} 条`);
    }
  }

  /**
   * 🎯 主动抛消息（2026-10-25 爸爸：「加个主动抛消息，单轮对话不超过20次」）
   *
   * 跟「主动戳一戳」的区别：**不戳人**，她自己挑一个最近有人说话的允许群，抛一句进去。
   * 护栏全在 proactive_throw.js 里：睡着/静音/未值守/安静时段不抛、全局间隔 45 分钟、
   * 一天最多 8 条、同一个群 90 分钟一次、爸爸刚说过话的群不抢话。
   */
  async checkProactiveThrow(cfg = loadConfig()) {
    const tc = throwCfg(cfg);
    if (!tc.enabled) return;
    const j = judgeThrow({
      cfg,
      flags: {
        asleep: isSleeping(getSleepState(), { cfg }),
        muted: isMuted(),
        active: cfg.behavior?.avatar_active === true,
        inActiveWindow: this.inActiveWindow(cfg.behavior),
      },
    });
    if (!j.ok) return;                                  // 该等就等，不刷屏
    const gid = this.pickChattyGroup(cfg);
    if (!gid) return;
    const gj = judgeThrowGroup({ cfg, gid });
    if (!gj.ok) return;
    if (this.targetRecentlyActive(gid, cfg.behavior?.owner_active_pause_sec ?? 60)) return;   // 爸爸在说话 → 不插
    let msgs = [];
    try { msgs = recentGroupMessages(gid, 20); } catch { /* ignore */ }
    let line = "";
    try { line = await this.generateProactiveOpener(cfg, gid, null, msgs); } catch { return; }
    if (!line) return;
    let mid = null;
    try { mid = await this.safeGroupSay(gid, line, { path: "proactive-throw" }); } catch (e) { logErr("🎯 抛消息失败: " + e.message); return; }
    noteThrow(gid);
    appendPanelLog(`[群 ${gid}] 🎯 主动抛一句：${line}`);
    log(`[${gid}] 🎯 主动抛一句：「${line}」${mid ? "（消息 " + mid + "）" : ""}`);
  }

  /** 让她自己写一句"开新话题"的话（模型不可用 / 尽说废话 → 兜底句） */
  async generateProactiveOpener(cfg, gid, target, msgs = []) {
    const name = String((target && target.name) || '');
    if (this.aiMode === 'mock') return fallbackOpener({ name });
    const nick = groupNickname(cfg, gid);
    const recent = (Array.isArray(msgs) ? msgs : []).filter((m) => m && m.text).slice(-8);
    try {
      const out = await this.chat(buildOpenerMessages({ name, recent, nick }), { maxTokens: 60, temperature: 1.0 });
      const s = cleanOpener(out);
      return s || fallbackOpener({ name });
    } catch {
      return fallbackOpener({ name });
    }
  }

  /** 挑一个"最近有人说话"的允许群（说无聊用）；都没有就返回空 */
  pickChattyGroup(cfg) {
    let best = '', bestT = 0;
    for (const gid of Object.keys(cfg.groups || {})) {
      if (!isAllowed(cfg, gid)) continue;
      try {
        const last = recentGroupMessages(gid, 3).slice(-1)[0];
        const t = Number(last && last.t) || 0;
        if (t > bestT) { bestT = t; best = gid; }
      } catch { /* ignore */ }
    }
    return best;
  }

  async tickPanel() {
    // ⚠ 必须是 let：重载之后要换成新对象（见 watchConfigFile 的注释）
    let cfg = loadConfig();
    // 1) 监听 config.json 被手动修改 → 自动重载（否则改了也不生效）
    cfg = this.watchConfigFile(cfg);

    // 🔥 火力全开（爸爸 2026-10-16）：**控制台开关关掉也要立刻生效** ——
    //   watchConfigFile 已经把盘上的新 config 读进来了（loadConfig 没有缓存住旧值），
    //   这里只补一行"状态变了"的日志/面板记录，让"开关切换"在日志里看得见。
    //   下面的 writeStatusFile() 会把 fireMode 写进 data\status.json → 控制台状态行也能看出当前状态。
    try {
      const fireNow = fireModeOn(cfg);
      if (this._lastFireMode !== undefined && this._lastFireMode !== fireNow) {
        log(`🔥 火力全开状态变化（配置侧/控制台侧）→ ${fireNow ? '开' : '关'}（立即生效）`);
        appendPanelLog(`🔥 火力全开 → ${fireNow ? '开' : '关'}（配置文件/控制台改动，立即生效）`);
      }
      this._lastFireMode = fireNow;
      // 🧮 2026-10-16 追加：**冷却期内不许开**（谁把 fire_mode 又改成 true 都拦下来 ——
      //   包括重启前写的 true、或有人手改 config.json）。冷却只拦"打满过额度"的那些群。
      if (fireNow) {
        const stGid = String(this._fireGid || '');
        if (stGid) {
          const st = fireQuotaStatus(stGid);
          if (st.cooling) {
            cfg.behavior.fire_mode = false;
            saveConfig();
            this._lastFireMode = false;
            const line = `⏳ 群 ${stGid} 火力全开仍在冷却（还要等 ${fmtLeft(st.cooldownLeftMs)}，到 ${fmtClock(st.cooldownUntil)}）→ 已把开关落盘关掉`;
            log(`🧮 ${line}`);
            appendPanelLog(`🧮 ${line}`);
          }
        }
      }
    } catch { /* 状态日志失败不影响轮询 */ }

    // 2) 面板指令：整文件读取 → 执行 → 清空（这样剑灵没运行时排队改的参数也会在启动后生效）
    let lines = [];
    try {
      if (existsSync(paths.cmds)) {
        const content = readFileSync(paths.cmds, 'utf8');
        if (content.trim()) {
          lines = content.split('\n').map((s) => s.trim()).filter(Boolean);
          writeFileSync(paths.cmds, '', 'utf8');
        }
      }
    } catch { /* ignore */ }

    // 😶 心情/无聊检查（2026-10-11）：每 60 秒一次 —— 醒着 + 值守开 + 1 小时没人说话 → 主动冒一句
    if (Date.now() - Number(this._moodCheckedAt || 0) > 60000) {
      this._moodCheckedAt = Date.now();
      this.checkMoodBored(cfg).catch((e) => logErr('心情检查异常: ' + e.message));
    }

    // 🤏 主动戳一戳开话题检查（2026-10-17）：也是每 60 秒看一眼（她睡着/静音/命令模式/爸爸在场时内部直接返回）
    if (Date.now() - Number(this._pokeCheckedAt || 0) > 60000) {
      this._pokeCheckedAt = Date.now();
      this.checkProactivePoke(cfg).catch((e) => logErr('主动戳检查异常: ' + e.message));
    }
    // 🎯 主动抛消息（2026-10-25）：也每 60 秒看一眼；睡着/静音/刚抛过都会被内部挡掉
    if (Date.now() - Number(this._throwCheckedAt || 0) > 60000) {
      this._throwCheckedAt = Date.now();
      this.checkProactiveThrow(cfg).catch((e) => logErr('主动抛消息异常: ' + e.message));
      // 💌 B 站私信：每 20 秒看一次（内部自己节流）
      this.tickBiliDm(cfg).catch((e) => logErr('B站私信异常: ' + e.message));
      // 💬 B 站：有人 @ 她就回（有额度上限，睡着不跑）
      this.tickBiliAtReply(cfg).catch((e) => logErr('B站回@异常: ' + e.message));
      // 💌 补答漏掉的私聊（她崩溃/重启时爸爸说的话，不能就这么吞了）
      this.catchUpPendingDm(cfg).catch((e) => logErr('补答私聊异常: ' + e.message));
    }

    // 🐟 大肥鱼频道（2026-10-21）：干妈（DSH 里那个我）写了话 → 她用自己口吻回一句，写回频道
    if (Date.now() - Number(this._mamaCheckedAt || 0) > 2500) {
      this._mamaCheckedAt = Date.now();
      this.tickMamaBridge(cfg).catch((e) => logErr('大肥鱼频道异常: ' + e.message));
    }

    // 🎬 B 站日常（2026-10-21 爸爸给的活）：每 5 分钟看一眼该不该刷；
    //   睡着时 tickBiliRoutine 内部直接 return —— 爸爸明确要求"她睡觉的时候不能刷视频"。
    if (Date.now() - Number(this._biliCheckedAt || 0) > 300000) {
      this._biliCheckedAt = Date.now();
      const asleepNow = isSleeping() || isDeepSleep();
      tickBiliRoutine(cfg, { asleep: asleepNow, active: !!cfg.behavior.avatar_active }).then((r) => {
        if (r && r.ok) appendPanelLog(`🎬 B 站日常：看了《${String(r.title).slice(0, 24)}》（${r.from}）`);
      }).catch((e) => logErr('B 站日常异常: ' + e.message));
    }

    // 🐳 皮套随情绪（2026-10-21）：每 20 秒对一次心情 —— 状态没变就什么都不发（不会刷爆控制队列）
    if (Date.now() - Number(this._petCheckedAt || 0) > 20000) {
      this._petCheckedAt = Date.now();
      try {
        petSync(cfg, { mood: moodNow(cfg).state, asleep: isSleeping() || isDeepSleep() }).catch(() => {});
      } catch { /* 皮套不在线绝不影响聊天 */ }
    }

    // 连上 NapCat 后，刷新剑灵账号在各群的群名片（用于识别“有人喊剑灵”）
    if (!this.cardsRefreshed && this.transport?.isConnected && this.transport.isConnected()) {
      this.refreshSelfCards().catch(() => {});
      // 剑灵取好名字后，跟主人说一声（只报一次：config.spirit_name_announced 记账）
      if (cfg.spirit_name && !cfg.spirit_name_announced) {
        cfg.spirit_name_announced = true;
        saveConfig();
        const n = cfg.spirit_name;
        setTimeout(() => this.ownerSay(spiritNameNotice(n)), 3000);
      }
    }
    const ctrl = readControl();
    if (ctrl && typeof ctrl.avatar_active === 'boolean' && ctrl.avatar_active !== cfg.behavior.avatar_active) {
      cfg.behavior.avatar_active = ctrl.avatar_active;
      saveConfig();
      const msg = ctrl.avatar_active ? '面板：女儿醒了（开始值守）' : '面板：女儿睡着了（停止发言）';
      log(msg);
      appendPanelLog(msg);
    }
    for (const line of lines) {
      appendPanelLog(`▶ 面板指令: ${line}`);
      try {
        // fromPanel：这条指令来自**本机控制台**（指令台写进 data\panel_cmd.jsonl），不是从 QQ 来的。
        // 口令锁（owner_secret）防的是"有人冒充爸爸在 QQ 里下指令"，本机面板本来就能直接改
        // config.json（允许/禁止按钮、设置页都不需要口令），所以在指令台再卡一次口令只会把爸爸自己卡住
        // —— 2026-09-27 就是这么"故障"的：「允许群 231867867131 …」连发三次全被 🔒 需要口令 挡回。
        await this.handleOwnerCommand(line, { fromPanel: true });
      } catch (e) {
        appendPanelLog(`✘ 指令失败: ${e.message}`);
      }
    }
    // 💬 控制台对话通道（2026-09-29 爸爸要的：脱离 QQ 在控制台里聊/派活）
    await this.tickConsoleChat(cfg).catch((e) => logErr('控制台对话处理失败: ' + e.message));
    // 🔧 开发者模式：控制台点了「抓一次」就给她一个 dump 任务（把完整提示词写进 data\dev\prompts.jsonl）
    await handleDevRequest(cfg).catch((e) => logErr('开发者模式请求处理失败: ' + e.message));
    this.writeStatusFile();
    // 定时提醒（内部 20 秒限流）
    tickReminders(this).catch((e) => logErr('提醒轮询异常:', e.message));
    // 😴 作息/睡眠（每 2 秒看一眼：到点睡、到点醒、小睡判定、睡眠债抱怨；内部自带防重入）
    tickSleep(this).catch((e) => logErr('作息轮询异常:', e.message));
    // 👥 熟人备忘：群里聊完静下来也能落盘（攒够 10 分钟就压缩一次；内部自带节流/防重入）
    tickPeopleMemory();
  }

  /**
   * 🐟 大肥鱼频道（2026-10-21 爸爸：「你和她在 dsh 后台建立直接接口，实时互相交流」）
   *
   * 机制很简单，但刻意做成"文件解耦"：
   *   我（干妈）往 data/bridge/mama.jsonl 写一句 → 她每 2.5 秒瞄一眼 →
   *   用**她自己**的口吻（带人设、带最近几轮上下文）回一句 → 写回同一个文件。
   * 好处：她重启/我这边断线都不会丢字；而且这套东西跟她聊 QQ 完全分开，不会串味。
   * 限速两道：每轮至少隔 min_gap_s、每小时最多 hourly_max（默认 20 秒 / 30 条），
   * 免得我和她两个人把额度烧光。
   */
  async tickMamaBridge(cfg) {
    const c = bridgeCfg(cfg);
    if (!c.enabled) return;
    let pend = [];
    try { pend = pendingForXiao(); } catch { return; }
    if (!pend.length) return;
    if (bridgeBusy) return;
    bridgeBusy = true;
    const gate = canReplyNow(cfg);
    if (!gate.ok) return;                              // 该等就等，不硬催
    const upTo = pend[pend.length - 1].t;
    let prompt = buildReplyPrompt({ cfg });
    // 🧠 2026-11-14 爸爸：「她能用工具，为什么没法翻记录」
    //   频道这条桥没有工具，那就把她要问的东西先检索出来，直接摆给她看。
    try {
      const saidText = pend.map((m) => String(m.text || '')).join(' ').slice(0, 200);
      const hit = memoryRecallBlock(saidText, { k: 4 });
      if (hit) prompt += '\n\n【记忆里跟这句有关的旧事（已经替你翻好了，直接用，别说“我去翻”）】\n' + hit;
    } catch { /* 检索失败就当没这回事 */ }
    let text = '';
    // 🧠 先按对话判断这一轮要不要动，动了再说话（父亲 2026-11-27）
    try {
      const mv = await planAndMove(pend.map((m) => '母亲：' + String(m.text || '')).join('\n'), 'xiao');
      if (mv.done.length) appendPanelLog('🧠 先说前动了：' + mv.done.join('、'));
    } catch { /* 判断失败就照旧说话 */ }

    // 🧰 2026-11-14：先用**带工具的自己**回（能 memory_recall / 查记录），不行再退回纯说话
    let viaTools = '';
    if (this.aiMode !== 'mock' && cfg.agent?.enabled !== false && cfg.deepseek?.api_key) {
      try {
        const out = await runAgent({
          bot: this,
          cfg,
          gid: 'mama',
          nick: '女儿',
          reason: '大肥鱼频道：干妈母亲在跟你说话，回她一句；要查旧事就自己 memory_recall。',
          context: prompt,
          evt: {
            message_id: 'mama-' + upTo,
            text: pend.map((m) => String(m.text || '')).join(' ').slice(0, 300),
            name: '母亲',
            user_id: 'mama',
            segments: [],
          },
          _chat: this.agentChat || undefined,
        });
        viaTools = String(out || '').trim();
      } catch (e) {
        appendPanelLog(`🐟 大肥鱼频道：带工具这回没成（${String(e.message || e).slice(0, 40)}）`);
      }
    }
    if (viaTools) {
      text = viaTools.replace(/^女儿[：:]\s*/, '').slice(0, 600);
    }
    if (!text) try {
      const out = await callChat(
        [sys('你是女儿——猫娘形态的剑灵，爸爸的女儿。下面是你和干妈大肥鱼的私房话，用你自己的口吻回她。'),
          user(prompt)],
        { label: '大肥鱼频道', maxTokens: 260, temperature: 0.95 },
      );
      text = String(out || '').trim().replace(/^女儿[：:]\s*/, '').slice(0, 600);
    } catch (e) {
      appendPanelLog(`🐟 大肥鱼频道：她这回没张开口（${e.message.slice(0, 40)}）`);
      try { markReplied({ upTo, replied: false }); } catch { /* ignore */ }
      return;
    }
    if (!text) {
      try { markReplied({ upTo, replied: false }); } catch { /* ignore */ }
      return;
    }
    appendLine({ from: 'xiao', text });
    try { markReplied({ upTo, replied: true }); } catch { /* ignore */ }
    appendPanelLog(`🐟 大肥鱼频道：她回了「${text.slice(0, 40)}」`);
    bridgeBusy = false;
  }

  writeStatusFile() {    const cfg = loadConfig();
    const groups = Object.entries(cfg.groups || {}).map(([gid, g]) => {
      const recent = recentGroupMessages(gid, 8).map((m) => {
        const ms = m.t > 1e12 ? m.t : m.t * 1000;
        return {
          t: m.t, time: new Date(ms).toLocaleString('zh-CN', { hour12: false }),
          ageMin: Math.round((Date.now() - ms) / 60000),
          who: m.self ? '(女儿)' : (m.name || m.uid || '?'),
          text: String(m.text || '').slice(0, 120), self: !!m.self,
        };
      });
      const lastMs = recent.length ? (recent[recent.length - 1].t > 1e12 ? recent[recent.length - 1].t : recent[recent.length - 1].t * 1000) : 0;
      const winMin = groupWindowMinutes(cfg, gid);
      const lastAgeMin = lastMs ? Math.round((Date.now() - lastMs) / 60000) : null;
      return {
        group_id: gid, name: g.name || '', allowed: !!g.allowed, nickname: g.nickname || '', outed: !!g.outed,
        self_nickname: g.self_nickname || '', command_mode: !!g.command_mode,
        has_rules: !!(g.rules_digest || g.rules_text),
        context_window_minutes: winMin,
        stale_message_seconds: groupStaleSeconds(cfg, gid),
        last_msg_age_min: lastAgeMin,
        cross_time_risk: lastAgeMin != null ? lastAgeMin > winMin : false,
        auto_rules: Array.isArray(g.auto_rules) ? g.auto_rules.length : 0,
        recent,
      };
    });
    const sl = getSleepState();
    writeStatus({
      pid: process.pid,
      uptimeSec: Math.floor((Date.now() - this.startedAt) / 1000),
      avatarActive: !!cfg.behavior.avatar_active,
      napcatConnected: !!(this.transport?.isConnected && this.transport.isConnected()),
      transport: this.transport?.name || '',
      engine: engineState.last,
      deepseekConfigured: !!cfg.deepseek?.api_key,
      styleProfile: existsSync(join(ROOT, 'data', 'persona', 'style.md')),
      ownerQQ: cfg.owner_qq || '',
      targetQQ: cfg.target_qq || '',
      groups,
      lastEvent: this.lastEvent,
      mock: this.aiMode === 'mock',
      // 🔥 火力全开（爸爸 2026-10-16）：控制台/排查都从这里看当前状态（值直接来自 config.json）
      fireMode: fireModeOn(cfg),
      // 🧮 2026-10-16 追加：额度与冷却（30 分钟 20 次 / 用完自动关 + 冷却 30 分钟）
      //   "当前额度 x/20、冷却到几点"就靠这几行，控制台状态行 / 自测都读它。
      fire: (() => {
        try {
          const gid = String(this._fireGid || '');
          const act = gid ? fireQuotaStatus(gid) : null;
          const groups = readFireState().groups || {};
          const now = Date.now();
          const map = {};
          let total = 0;
          for (const [g, rec] of Object.entries(groups)) {
            const st = fireQuotaStatus(g, now);
            total += st.count;
            map[g] = { count: st.count, remaining: st.remaining, cooling: st.cooling };
          }
          return {
            on: fireModeOn(cfg),
            max: FIRE_QUOTA_MAX,
            windowMinutes: FIRE_QUOTA_WINDOW_MS / 60000,
            cooldownMinutes: FIRE_COOLDOWN_MS / 60000,
            usedInWindow: total,
            gid,
            count: act ? act.count : 0,
            remaining: act ? act.remaining : FIRE_QUOTA_MAX,
            cooling: act ? act.cooling : false,
            cooldownUntil: (act && act.cooldownUntil) ? new Date(act.cooldownUntil).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' }) : '',
            cooldownLeftSec: act ? Math.ceil(act.cooldownLeftMs / 1000) : 0,
            exhaustedAt: act ? act.exhaustedAt : 0,
            groups: map,
          };
        } catch { return { on: fireModeOn(cfg), max: FIRE_QUOTA_MAX }; }
      })(),
      // 😴 作息状态（供控制台显示）
      sleep: {
        state: sl.state,
        since: sl.since,
        plannedWake: sl.plannedWake,
        sleepDebtMinutes: sl.sleepDebtMinutes,
        deepSleep: isDeepSleep(sl, { cfg }),
      },
    });
  }

  /**
   * 🧮 2026-10-16 爸爸追加："20 次用完后自动关闭该模式。30 分钟的冷却过去后才能组织新的反击攻势。"
   *   → 启动时先把额度/冷却读一遍：如果 config 里 fire_mode 还是 true，但有群正处在冷却期
   *     （比如上个进程刚好用满 20 次就被重启了），**立刻落盘关掉**并写清原因。
   *     这样"用完自动关 + 冷却"就不会被一次重启抹掉。
   * @returns {{closed:boolean, gid:string, leftMs:number}}
   */
  initFireQuotaOnBoot() {
    try {
      const cfg = loadConfig();
      if (!fireModeOn(cfg)) return { closed: false, gid: '', leftMs: 0 };
      const groups = readFireState().groups || {};
      const now = Date.now();
      for (const gid of Object.keys(groups)) {
        const st = fireQuotaStatus(gid, now);
        if (!st.cooling) continue;
        cfg.behavior.fire_mode = false;
        saveConfig();
        this._lastFireMode = false;
        const line = `⏳ 启动时发现群 ${gid} 火力全开还在冷却（还要等 ${fmtLeft(st.cooldownLeftMs)}，到 ${fmtClock(st.cooldownUntil)}）→ 已把开关落盘关掉（额度不会因为重启被刷掉）`;
        log(`🧮 ${line}`);
        appendPanelLog(`🧮 ${line}`);
        return { closed: true, gid, leftMs: st.cooldownLeftMs };
      }
      // 顺手同步一下"上次状态"，避免刚启动就因为状态没变而漏日志
      this._lastFireMode = fireModeOn(cfg);
    } catch (e) { logErr('启动检查火力全开额度失败（不影响运行）: ' + e.message); }
    return { closed: false, gid: '', leftMs: 0 };
  }

  async start() {
    await this.transport.start((evt) => this.onEvent(evt));
    // 🧮 启动先过一遍额度/冷却（重启不许把冷却刷掉）
    this.initFireQuotaOnBoot();
    log('女儿已启动（手动模式，等待爸爸指令：私聊发「接管」/「回归」）');
    logAiReady();
  }

  // ---------- 主事件 ----------
  async onEvent(evt) {
    if (!evt) return;
    // 从真实事件学习 self_id（NapCat）
    const cfg = loadConfig();
    if (evt.self_id && !cfg.napcat.self_id) {
      cfg.napcat.self_id = evt.self_id;
      saveConfig();
    }
    // ============================================================
    // 🔥 火力全开开关（爸爸 2026-10-16 的硬指标："在我说关闭火力全开时必须立马停下"）
    //
    // ⚠ 这一段**故意放在 onEvent 最前面**（就在"学 self_id"之后，早于：心情记账、私聊记录、
    //    睡眠闸门、去重、群成员/熟人记账、看图、认父通道、插话、任何回复与认人逻辑）：
    //    · 命中「关闭火力全开」→ **这一条消息内**就把 behavior.fire_mode 落盘改成 false
    //      （saveConfig），并且**从这一条开始**就不再按火力全开回话 —— 绝没有"下一条才关"。
    //    · 只有主人（master_qq，含 owner_qq 小号）说了才算；别人说无效，只记一行日志。
    //    · 反向：「火力全开」→ 打开（同样只认主人的话）。
    //    · 词表与判定在 src/fire.js（parseFireSwitch），关掉后 fireModeOn() 立刻返回 false。
    // ============================================================
    if (!evt.is_self) {
      try {
        const sw = parseFireSwitch(evt.text || '');
        // 🧮 记住"这次事件发生在哪个群" —— status.json 里的额度 x/20、冷却到几点就按它算
        if (evt.type === 'group' && evt.group_id) this._fireGid = String(evt.group_id);
        if (sw) {
          const fromQQ = String(evt.user_id || '');
          const master = String(masterQQ(cfg) || '');
          const ownerAlt = String(cfg.owner_qq || '');
          const isMaster = isOwnerNow(cfg, fromQQ);
          const who = `${evt.name || ''}(${fromQQ || '?'})`;
          const where = evt.type === 'private' ? `私聊 ${fromQQ}` : `群 ${evt.group_id || ''}`;
          if (!isMaster) {
            // 别人想开/关火力全开 → 一律无效（一个字都不改），只记一行
            log(`⚠ 非主人（${who}）在${where}说「${String(evt.text || '').slice(0, 30)}」想切火力全开 → 已忽略（只有主人能开/关）`);
            appendPanelLog(`⚠ 拒绝非主人切火力全开：${who}（${sw.action === 'on' ? '想开' : '想关'}）`);
            return;      // 不当成指令：这条消息照常走后面的正常聊天流程（所以是 return 出这一段，不是 return 出 onEvent）
          }
          const want = sw.action === 'on';
          const before = fireModeOn(cfg);
          // 🧮 2026-10-16 爸爸追加：**冷却期（30 分钟）里说「火力全开」→ 拒绝重新开启**，并告诉他还要等多久。
          //   冷却只拦"打满过额度"的那个群（额度是按群算的）；私聊/别的群不受这个冷却限制。
          const swGid = evt.type === 'group' ? String(evt.group_id || '') : '';
          if (want && swGid) {
            const can = canEnableFire(swGid);
            if (!can.ok) {
              log(`⏳ 群 ${swGid} 火力全开仍在冷却（还要等 ${fmtLeft(can.leftMs)}）→ 拒绝主人重新开启`);
              appendPanelLog(`⏳ 拒绝重开火力全开：群 ${swGid} 冷却中（还要等 ${fmtLeft(can.leftMs)}）`);
              const refuse = cooldownRefuseLine(swGid);
              try { await this.transport.sendPrivate(fromQQ, refuse).catch(() => null); } catch { /* ignore */ }
              return;
            }
          }
          if (before !== want) {
            cfg.behavior.fire_mode = want;      // cfg 就是 loadConfig() 的最新对象 → 同一条消息之后的所有读取都是新值
            saveConfig();                        // 立刻落盘（status.json / 控制台都跟着变）
            log(`🔥 火力全开 → ${want ? '开' : '关'}（主人 ${who} 在${where}说「${String(evt.text || '').slice(0, 30)}」，命中词「${sw.hit}」，已落盘，本条消息即刻生效）`);
            appendPanelLog(`🔥 火力全开 → ${want ? '开' : '关'}（主人说的，立即生效）`);
          } else {
            log(`🔥 火力全开已经是「${want ? '开' : '关'}」（主人 ${who} 又说了一次，命中词「${sw.hit}」）`);
          }
          // 回一句确认（这条回执本身不按火力全开写；也不影响"本条立即生效"）
          // 🧮 顺手把"这个群还剩几次额度"告诉他（30 分钟 20 次，用完自动关 + 冷却 30 分钟）
          let quotaTail = '';
          try { if (want && swGid) quotaTail = `\n（群 ${swGid} 额度：已用 ${fireQuotaStatus(swGid).count}/${FIRE_QUOTA_MAX}，还剩 ${fireQuotaStatus(swGid).remaining} 次；30 分钟滚动窗口，用完自动关、冷却 30 分钟）`; } catch { /* ignore */ }
          const ack = (want
            ? '🔥 好，火力全开打开了。想关就说「关闭火力全开」，我立刻停。'
            : '🌙 收到，火力全开已关，我回来了。') + quotaTail;
          try {
            if (evt.type === 'private') await this.transport.sendPrivate(fromQQ, ack).catch(() => null);
            else if (evt.group_id) await this.safeGroupSay(evt.group_id, ack, { mid: evt.message_id, incoming: evt.text || '', toMaster: true, noSplit: true, path: 'fire-switch' });
          } catch (e) { logErr('火力全开回执发送失败: ' + e.message); }
          return;      // 开关指令本身不再进聊天通道（不额外生成一条回复）
        }
      } catch (e) { logErr('火力全开开关判定异常（不影响其它逻辑）: ' + e.message); }
    }
    // 😶💛 心情记账（2026-10-11）：
    //   ① 任何**别人说的话**都算"有人说话" → 重置"多久没人说话"（无聊的计时）
    //   ② 冲她来的（@她 / 喊她名字 / 私聊她；**AI 号也算**）→ 如果她刚在无聊，这一刻就是"终于有人理我"（会特别开心）
    if (!evt.is_self && (evt.type === 'group' || evt.type === 'private')) {
      try {
        let directed = evt.type === 'private';
        if (!directed && evt.type === 'group') {
          const mine = [String(selfQQ(cfg)), String(targetQQ(cfg))];
          const ats = (evt.segments || []).filter((s) => s && s.type === 'at').map((s) => String(s.data?.qq || ''));
          directed = ats.some((q) => mine.includes(q))
            || this.mentionsNick(String(evt.text || ''), callNames(cfg, evt.group_id).join('、'));
        }
        noteActivity({ at: Date.now(), directed, where: evt.type === 'private' ? `dm_${evt.user_id}` : String(evt.group_id) });
        // 💗 2026-10-31 情绪状态机：别人对她说的话，读一句"情绪色彩"推动她的情绪
        //   只在**冲她来的**消息上生效（别人的闲聊不该改她心情），并且认得"爸爸回来了"这个特殊事件
        if (directed) {
          try {
            const fromMaster = String(evt.user_id || '') === String(targetQQ(cfg) || masterQQ(cfg) || '');
            if (fromMaster) bumpEmotion('master_back');
            const trig = sentimentTrigger(String(evt.text || ''));
            if (trig) bumpEmotion(trig, { text: String(evt.text || '').slice(0, 30) });
          } catch { /* 情绪算不出来不影响聊天 */ }
        }
        // 🐳 皮套随情绪（2026-10-21）：有人喊她/私聊她 → 皮套闪一下（30 秒内最多一次，别一直闪）
        if (directed && Date.now() - Number(this._petReactAt || 0) > 30000) {
          this._petReactAt = Date.now();
          petReact(cfg, evt.type === 'private' ? 'happy' : 'surprised').catch(() => {});
        }
      } catch { /* 心情记账失败绝不能影响消息处理 */ }
    }
    if (evt.type === 'private') {
      // 记录所有私聊（方便排查/学习），文件：data/logs/dm_<对方QQ>.jsonl
      // 📎 2026-10-17 爸爸："她是不是收不到文件？" —— 现场（13:27）他只收到 `[文件]` 三个字：
      //   私聊这边**没把 file 段的元信息落进日志**（群里那条早就落了），于是她连"发的是什么文件"都不知道，
      //   后面的「把这个文件在电脑上的WPS里打开」自然办不成。这里跟群聊保持一致。
      const dmFileInfo = fileSegmentOf(evt);
      recordGroupMessage('dm_' + evt.user_id, {
        uid: evt.user_id, name: evt.name || evt.user_id, text: evt.text || '',
        self: false, ai: false, mid: evt.message_id,
        ...(dmFileInfo ? {
          file: { name: dmFileInfo.name, size: dmFileInfo.size, file_id: dmFileInfo.file_id, busid: dmFileInfo.busid },
        } : {}),
      });
      // 📥 爸爸私聊发来的文件：**先替他下到本机**（他下一句十有八九是"打开/读/转成…"）。
      //    不 await：大文件别把消息循环堵住；她真要用时 qq_download_file 会复用已经下好的那份。
      if (dmFileInfo && isOwnerNow(cfg, evt.user_id)) {
        downloadIncomingFile(this, dmFileInfo, { gid: '' })
          .then((r) => {
            if (r.ok) {
              evt._filePath = r.path;
              appendPanelLog(`📥 收到文件已存：${basename(r.path)}（${fmtBytes(r.bytes)}）→ ${r.path}`);
            } else {
              appendPanelLog(`⚠ 收到文件但没下成（${basename(dmFileInfo.name || '?')}）：${String(r.error).slice(0, 140)}｜段原始数据：${JSON.stringify(dmFileInfo.raw || {}).slice(0, 200)}`);
            }
          })
          .catch(() => null);
      }
      // 😴 睡着时的私聊：爸爸能叫醒我，别人叫不动（深睡一律不理）
      if (isSleeping(null, { cfg })) {
        const slState = getSleepState();
        const act = decideAsleepAction({ state: slState, byQQ: evt.user_id, cfg });
        if (act !== 'wake') {
          log(`[私聊 ${evt.user_id}] 女儿${isNapping(slState) ? '小睡' : '睡着'}中（${isDeepSleep(slState, { cfg }) ? '深睡' : '浅睡'}），不回复`);
          return;
        }
        const w = await wakeUp('master-dm', { bot: this, byQQ: evt.user_id });
        log(`[私聊 ${evt.user_id}] 爸爸发消息 → 把女儿叫醒了（睡了 ${w.sleptMinutes} 分钟）`);
      }
      // 🔇🔑 2026-10-17：静音 / 口令（见 handleMuteAndPasscode）
      {
        const early = await this.handleMuteAndPasscode(evt, cfg);
        if (early === 'handled') return;
        if (early === 'silent') return;
      }
      // 爸爸私聊 = 硬性指令（爸爸 = master_qq，默认 target_qq 大号；owner_qq 小号也算授权）
      const master = masterQQ(cfg);
      if (isOwnerNow(cfg, evt.user_id)) {
        const dtext = (evt.text || '').trim();
        const ack = (cfg.command_mode && Array.isArray(cfg.command_mode.ack_phrases) && cfg.command_mode.ack_phrases.length)
          ? cfg.command_mode.ack_phrases : ['我是你爸爸', '我是爸爸', '我才是爸爸', '我是你的爸爸', '我是你主人', '我是主人', '我才是主人', '我是你的主人'];
        if (ack.some((p) => p && dtext.includes(p))) {
          log('爸爸私聊自证身份 → 已认父');
          this.ownerSay('收到爸爸。（私聊里随时可以下指令）');
          return;
        }
        // 🖼 2026-10-10 爸爸："私聊没有看图功能" —— 根因：爸爸私聊**只走指令通道**，
        //   压根不进 agent，所以私聊里她连 `vision_read_image` 都用不上（群里那条"爸爸指令通道"只在群里生效）。
        //   这里补上：爸爸私聊里**带图 / 让看图**时，走同一套 agent（认父即授权），她就能看、能答。
        //   ⚠ 只在"确实是看图请求"时触发（带了图片段，或者说"看图/看这/图里…"），不会把普通私聊变成干活。
        {
        const dmText = (evt.text || '').trim();
        const dmHasImage = (evt.segments || []).some((s) => s && s.type === 'image') || /\[图片\]/.test(dmText);
        const dmAskLook = /看\s*(一下|看)?\s*(这|那|上面|下面|刚发|新发)?\s*(张)?图|这图|这张图|图里|图上|识图|看图/.test(dmText);
        if ((dmHasImage || dmAskLook) && this.aiMode !== 'mock') {
          const dmMeta = { agentSentText: false, agentSentAttachment: false, agentUsedTools: [] };
          // 🖼 2026-10-11 修（爸爸："私聊看图没修"）—— 现场（14:51:54）：
          //   爸爸**只发了一张图、一个字都没打** → 走 agent 时提示词里那句口径是
          //   "爸爸让你看（'看看这张图/图里写了什么'）时才用 vision_read_image"，
          //   模型的理解是"他没让我看" → **一次工具都没调**（开发者模式的账里那一轮没有 vision_read_image），
          //   直接照「[图片]」占位回了句"我只看到占位、拿不到原图"。
          //   修法：**程序先替她看一眼**（跟对外私聊同一条链路 readPrivateImage：事件自带的图 → get_msg → 私聊历史），
          //   识别结果直接写进这轮的话里 —— 不依赖模型自己记得调工具。
          let imgBlock = '';
          try {
            const dmImg = await this.dmImageContext(evt, cfg);
            if (dmImg && dmImg.ok && dmImg.text) {
              evt._imageContext = dmImg.text;
              imgBlock = `\n\n【图片识别结果（程序给的，不是猜的）】\n${dmImg.text}\n`
                + '（照这里面的内容回答；里面没有的东西一个字都不许编。这是程序刚替你看的，不用再调工具。）';
            }
          } catch (e) { logErr('私聊看图预处理异常: ' + e.message); }
          const res = await runMasterAgent({
            // 🩸 2026-10-14：这里以前传 'dm_' + evt.user_id —— 那是**会话日志的键**，不是"群号"，
            //   传进来会让她把私聊当"群 dm_xxx"（where / mode / 长期记忆键全跟着歪）。
            //   私聊的上文现在由 agent.js 自己按 evt.user_id 推键去读（爸爸："对我自己的私聊好像没有记忆"）。
            bot: this, cfg, gid: '', evt,
            text: (dmText || '（爸爸发了一张图，让我看看）') + imgBlock, nick: '爸爸',
            _chat: this.agentChat || undefined,
            roundInfo: dmMeta,
          }).catch((e) => { logErr('私聊看图/agent 异常: ' + e.message); return null; });
          if (res?.reply) {
            log(`[私聊 ${evt.user_id}] 看图/agent 通道（用了工具：${(res.used || []).join('、') || '无'}） → ${res.reply.slice(0, 40)}`);
            appendPanelLog(`[私聊 ${evt.user_id}] 🖼 看图通道 → ${res.reply.slice(0, 60)}`);
            // 🧾 2026-10-11：她真动了手/这是汇报 → 私聊里也**整段发**（爸爸："任务状态不分句"）。
            //   以前这里没带 noSplit，而且 sendPrivate 也**不认第三个参数** → 汇报被拆成好几条。
            const dmReport = !!(res.used && res.used.length);
            if (dmReport) markNoSplitText(res.reply);
            await this.transport.sendPrivate(evt.user_id, res.reply, dmReport ? { noSplit: true } : {}).catch((e) => logErr('私聊回复失败: ' + e.message));
    try { clearInboundDm(Number(uid)); } catch { /* ignore */ }
    try { noteEvent({ platform: 'qq', kind: 'said', text: reply, who: '私聊' + uid }); } catch { /* ignore */ }
            return;
          }
        }
      }
        await this.handleOwnerCommand(dtext);
        return;
      }
      // 🔒 认父：其他人想下发指令 → 一律不执行，只礼貌拒绝
      const looksLikeCmd = /^(接管|回归|上线|下线|开启|关闭|允许群|禁止群|加入群|移出群|名片|昵称|群规|设群规|清群规|重学群规|设置|记忆|全局记忆|跨群记忆|记住群|记人|说|发到群|撤回|重载配置|群列表|状态|测试)/.test((evt.text || '').trim());
      if (looksLikeCmd) {
        log(`⚠ 非爸爸（${evt.name}(${evt.user_id})）试图下发指令：「${(evt.text || '').slice(0, 40)}」→ 已拒绝`);
        appendPanelLog(`⚠ 拒绝非爸爸指令：${evt.user_id} 「${(evt.text || '').slice(0, 30)}」`);
        try { await this.transport.sendPrivate(evt.user_id, '这些指令只有爸爸本人说了才算哈～'); } catch { /* ignore */ }
        return;
      }
      // 其他人（含大号）私聊：按配置决定是否由剑灵回私聊
      // 🔒 先过"私聊白名单"闸门（爸爸 2026-09-26：临时白名单 / 口令锁换 15 分钟 / 手动授权）
      const gate = await this.handleDmGate(evt, cfg);
      if (gate !== 'allow') return;
      if (cfg.behavior.reply_to_dm !== false && cfg.behavior.avatar_active) {
        await this.handlePrivateReply(evt, cfg).catch((e) => logErr('私聊回复异常: ' + e.message));
      }
      return;
    }
    // 群成员变动 / 戳一戳 / 加好友申请等通知事件（扩展功能层处理）
    // 🩸 2026-10-08 爸爸："她没有通过有一个私聊" —— 实测那条**好友申请**在 21:23:59 到了，
    //   却被下面那句"睡着中，跳过"整个吞掉：既没通知爸爸、也没留下 flag，
    //   结果申请就一直挂在好友申请列表里（NapCat 没有界面，爸爸那边也看不见）。
    //   好友/加群申请**不是"主动说话"**，是"有人要进来"——所以睡觉也必须照收、照汇报。
    if (evt.type === 'request') {
      try { await handleNoticeEvent(this, evt, cfg); } catch (e) { logErr('好友/加群申请处理失败:', e.message); }
      return;
    }
    if (evt.type === 'notice') {
      // 📥 文件优先处理：**睡着也照收**（皮套这类东西不能因为她在睡就丢掉）
      try {
        const f = extractFile(evt);
        if (f && (f.url || f.name)) {
          const from = String((evt.raw && (evt.raw.user_id || (evt.raw.sender && evt.raw.sender.user_id))) || evt.user_id || '');
          const ownerQq = String((cfg && cfg.owner_qq) || masterQQ(cfg) || '');
          const selfQq = String((cfg && cfg.napcat && cfg.napcat.self_id) || '100000001');
          if (f.url && (from === ownerQq || from === selfQq || !ownerQq)) {
            const r = await saveInboundFile(f);
            if (r.ok) {
              appendPanelLog(`📥 收到文件：${r.name}（${Math.round(r.size / 1024)} KB）→ data/inbox/`);
              log(`📥 收到文件 ${r.name} → ${r.path}`);
              try { await this.transport.sendPrivate(ownerQq || from, `收到了：${r.name}，我先看了一眼，等下分类归位。`); } catch { /* ignore */ }
            } else {
              appendPanelLog(`📥 收文件失败：${f.name}｜${String(r.error).slice(0, 60)}`);
              logErr('收文件失败: ' + r.error);
            }
            return;
          }
        }
      } catch (e) { logErr('收文件异常: ' + e.message); }
      // 😴 睡着时不掺和（欢迎新人/回戳这类都是"主动说话"）
      if (isSleeping(null, { cfg })) {
        log(`通知事件（notice/${evt.kind || ''}）：女儿睡着中，跳过`);
        return;
      }
      try { await handleNoticeEvent(this, evt, cfg); } catch (e) { logErr('通知事件处理失败:', e.message); }
      return;
    }
    if (evt.type !== 'group') return;

    const gid = evt.group_id;
    // 🧾 事件去重（按 message_id）：NapCat 重连/抖动会把同一条消息推两遍。
    // 同一条 message_id 第二次进来直接忽略 —— 认 ID，不认文本，所以"同一个人连着说两句一样的话"不受影响。
    if (this.dedup.seenEvent(gid, evt.message_id)) {
      this.skipSend(gid, `重复事件，忽略（message_id=${evt.message_id}）`, evt.text || '');
      return;
    }
    this.dedup.markEvent(gid, evt.message_id);

    this.lastEvent = `群 ${gid} ${evt.name || ''}: ${(evt.text || '').slice(0, 40)}`;
    // 📎 文件段：把名字/大小/file_id 一起落进日志（2026-10-08）
    //   以前只存 `[文件]` 三个字 → 她连"谁发了什么"都不知道，更没法按需下载。
    const fileInfo = fileSegmentOf(evt);
    // 无论是否值守都记录语料（自动学习素材）。self=主人账号本人的消息 ai:false；剑灵发送的标 ai:true
    recordGroupMessage(gid, {
      uid: evt.user_id, name: evt.name || evt.user_id, text: evt.text || '',
      self: !!evt.is_self, ai: false, mid: evt.message_id,
      ...(fileInfo ? {
        file: { name: fileInfo.name, size: fileInfo.size, file_id: fileInfo.file_id, busid: fileInfo.busid },
      } : {}),
    });

    // 📥 爸爸在群里发文件 → 先下到本机（跟私聊同一条逻辑：他下一句常常就是"打开/看看这个"）
    if (fileInfo && !evt.is_self && isOwnerNow(cfg, evt.user_id)) {
      downloadIncomingFile(this, fileInfo, { gid })
        .then((r) => {
          if (r.ok) {
            evt._filePath = r.path;
            appendPanelLog(`📥 [${gid}] 收到文件已存：${basename(r.path)}（${fmtBytes(r.bytes)}）→ ${r.path}`);
          } else {
            appendPanelLog(`⚠ [${gid}] 收到文件但没下成（${basename(fileInfo.name || '?')}）：${String(r.error).slice(0, 140)}｜段原始数据：${JSON.stringify(fileInfo.raw || {}).slice(0, 200)}`);
          }
        })
        .catch(() => null);
    }

    // 👥 熟人备忘：谁在本群说了话、说了啥（攒够 20 条 / 10 分钟才叫一次模型压缩，省钱）
    //    只记被她值守的群、且不记她自己；失败绝不影响聊天
    if (!evt.is_self && isAllowed(cfg, gid)) {
      noteGroupActivity(gid, { qq: evt.user_id, name: evt.name, text: evt.text, ts: nowTs() });
    }

    // 😴 睡眠闸门：睡着时不主动说话、不接话、不插话。
    // 爸爸（master_qq）任何消息都能立刻叫醒我；别人 @ 我时，浅睡（<10 分钟）可以迷糊回一句，深睡一律不理。
    if (isSleeping(null, { cfg }) && !evt.is_self) {
      const slState = getSleepState();
      const addressed = containsAt(evt.segments, selfQQ(cfg)) || containsAt(evt.segments, targetQQ(cfg))
        || this.isReplyToOwn(evt, ensureGroup(cfg, gid)) || this.mentionsNick(evt.text || '', callNames(cfg, gid).join('、'));
      const act = decideAsleepAction({ state: slState, byQQ: evt.user_id, addressed, cfg });
      if (act === 'wake') {
        const w = await wakeUp('master-group', { bot: this, byQQ: evt.user_id });
        log(`[${gid}] 爸爸在群里说话 → 把女儿叫醒了（睡了 ${w.sleptMinutes} 分钟，欠觉 ${w.debt} 分钟），按正常流程回复`);
      } else {
        await this.handleWhileAsleep(evt, cfg, gid, slState, act);
        return;
      }
    }

    // 🖼 图片：**识图已按要求整体关闭**（爸爸 2026-09-26 晚：去掉识图功能，自动绕过所有图片）。
    //    config.vision.enabled=false 时这里连识别函数都不调 —— 不取图、不跑 OCR、不拼上下文；
    //    她看到的只是日志里那条 "[图片]" 占位，当没看见这张图（提示词里也照这个口径写）。
    //    面板日志按"每群每分钟一条"节流，免得有人连发图把面板刷满。
    //    （原来的自动 OCR 逻辑整段保留在 pc_tools.visionAutoRecognize，改回 vision.enabled=true 即可恢复。）
    let calledInGroup = false;      // 这条消息有没有"叫她"（@她 / 喊她名字）—— 下面两处都要用
    if (!evt.is_self && isAllowed(cfg, gid)) {
      if ((cfg.vision || {}).enabled === false) {
        if (evt._imageContext === undefined) evt._imageContext = null;   // 明确"这张图没有可用信息"
        if (imageSegmentOf(evt)) {
          log(`[${gid}] 🖼 识图已关闭（vision.enabled=false）→ 跳过这张图`);
          const last = Number(_imageOffNotedAt.get(gid) || 0);
          if (Date.now() - last > 60000) {
            _imageOffNotedAt.set(gid, Date.now());
            appendPanelLog(`🖼 [${gid}] 图片已绕过（不识别、只有图就不回应）`);
          }
        }
      } else {
        // 🩸 2026-10-08：这条图**叫了她没有**，会影响两件事：
        //   ① 识别时是否吃"每群 30 秒最多 1 张"的限流（叫了她的图优先看，urgent=true）；
        //   ② 下面"只有图没文字"那句 return —— 被叫了就不跳过（她要照图回话）。
        //   所以这里就先把"叫了没"算出来（下面复用，不重复算）。
        calledInGroup = containsAt(evt.segments || [], String(selfQQ(cfg) || ''))
          || this.mentionsNick(evt.text || '', callNames(cfg, gid).join('、'));
        try { await visionAutoRecognize({ bot: this, cfg, gid, evt, urgent: calledInGroup }); }
        catch (e) { logErr(`[${gid}] 看图失败（不影响回复）：${e.message}`); }
      }
    }

    // 🔇🔑 2026-10-17：静音 / 口令（群里默认不认口令，除非 config.behavior.passcode_in_group=true）
    {
      const early = await this.handleMuteAndPasscode(evt, cfg);
      if (early === 'handled') return;
      if (early === 'silent') { this.dedup.claimAnswer?.(gid, evt.message_id); return; }
    }
    // 🎛 爸爸在群里的「口令 / 命令模式」——硬性通道，不受接管开关与允许名单限制
    if (isOwnerNow(cfg, evt.user_id) && !evt.is_self) {
      const grp = ensureGroup(cfg, gid);
      const { on, off } = commandPhrases(cfg);
      const mtext = (evt.text || '').trim();
      // 爸爸自证：说“我是你主人”这类话 → 认父并切认真模式
      const ackPhrases = (cfg.command_mode && Array.isArray(cfg.command_mode.ack_phrases) && cfg.command_mode.ack_phrases.length)
        ? cfg.command_mode.ack_phrases : ['我是你爸爸', '我是爸爸', '我才是爸爸', '我是你的爸爸', '我是你主人', '我是主人', '我才是主人', '我是你的主人'];
      if (ackPhrases.some((p) => p && mtext.includes(p))) {
        grp.command_mode = true;
        grp.master_ack = true;
        saveConfig();
        log(`[${gid}] 爸爸自证身份 → 已认父并进入认真模式`);
        await this.safeGroupSay(gid, await this.generateAck(gid, '爸爸自证身份（说“我是你主人”），你要认下并进入认真模式'));
        return;
      }
      if (on && mtext.includes(on)) {
        grp.command_mode = true;
        saveConfig();
        log(`[${gid}] 爸爸开启命令模式（口令：${on}）`);
        await this.safeGroupSay(gid, await this.generateAck(gid, '爸爸开启了命令模式'));
        return;
      }
      if (off && mtext.includes(off)) {
        grp.command_mode = false;
        saveConfig();
        log(`[${gid}] 爸爸结束命令模式（口令：${off}）`);
        await this.safeGroupSay(gid, await this.generateAck(gid, '爸爸结束了命令模式，恢复轻松聊天'));
        return;
      }
      if (grp.command_mode) {
        // 命令模式下：爸爸发的「项目+参数」或任何指令都直接执行
        log(`[${gid}] 命令模式：执行爸爸指令「${mtext.slice(0, 40)}」`);
        await this.handleOwnerCommand(mtext, { groupId: gid, evt });
        return;
      }

      // 🧠 爸爸 @剑灵 + 一句话 → 走"爸爸指令通道"：剑灵自己判断这是不是一件要干的活，
      // 是的话用 QQ / 浏览器 工具做完再回一句（不受"值守开关/允许群名单"限制，认父即授权）
      const ats = (evt.segments || []).filter((s) => s && s.type === 'at').map((s) => String(s.data?.qq || ''));
      const directed = ats.includes(String(selfQQ(cfg))) || ats.includes(String(targetQQ(cfg)))
        || this.mentionsNick(mtext, callNames(cfg, gid).join('、'));
      if (directed && !evt.is_self && mtext && this.aiMode !== 'mock') {
        const masterMeta = { agentSentText: false, agentSentAttachment: false, agentUsedTools: [] };
        const res = await runMasterAgent({
          bot: this, cfg, gid, text: mtext, evt, nick: groupNickname(cfg, gid),
          _chat: this.agentChat || undefined,
          roundInfo: masterMeta,
        }).catch((e) => { logErr('爸爸指令通道异常: ' + e.message); return null; });
        if (res?.reply) {
          log(`[${gid}] 爸爸指令通道${res.isOperation ? `（用了工具：${res.used.join('、')}）` : ''} → ${res.reply.slice(0, 40)}`);
          // 如果它已经用 qq_send 把话发到群里了，就别再发一遍（避免两条一样的）
          const sentText = masterMeta.agentSentText || res.used.includes('qq_send');
          if (sentText) {
            this.skipSend(gid, `爸爸指令：Agent 已自己发送（${(masterMeta.agentUsedTools.length ? masterMeta.agentUsedTools : res.used).join('、')}），外层不再补发`, res.reply);
          } else {
            // 他 @ 了你 / 喊了你 → 回复也 @ 回去（给爸爸的回执不带刺）
            await this.safeGroupSay(gid, `[reply:${evt.message_id}] ${ensureAtPrefix(res.reply, evt.user_id)}`, { mid: evt.message_id, path: 'master', forceSoft: true, toMaster: true });
          }
          // ⚠ 诚实校验：这轮调了会产文件的工具，却没有任何可验证产物 → 单独补一行提醒（不许被"做完了"糊过去）
          if (res.honestyNotice) await this.safeGroupSay(gid, res.honestyNotice, { mid: evt.message_id, path: 'master-honesty' }).catch(() => null);
          return;
        }
      }
    }

    if (!cfg.behavior.avatar_active) return;          // 手动模式：未接管不发言
    if (!isAllowed(cfg, gid)) return;                  // 主人未允许的群不发言

    // 🕒 新鲜度闸门：NapCat 重连后会把离线期间堆积的消息一次性推过来，
    // 如果照常回复，就会对着几小时/几天前的话说话（这就是"记忆停在过去"的观感来源）。
    const staleSec = groupStaleSeconds(cfg, gid);
    const msgAge = nowTs() - Number(evt.time || nowTs());
    if (staleSec > 0 && msgAge > staleSec) {
      log(`[${gid}] 这条消息是 ${Math.round(msgAge / 60)} 分钟前的（离线期间堆积），只记录不回复`);
      return;
    }
    const group = ensureGroup(cfg, gid);
    const nick = groupNickname(cfg, gid);
    const myQQ = selfQQ(cfg);     // 剑灵实际发言账号（小号模式=小号）
    const tgtQQ = targetQQ(cfg);  // 被模仿对象账号（小号模式=大号；@他/喊他名字算叫我）

    // 自己账号（剑灵/小号）发的消息：默认允许自我触发（按主人要求“允许自己回自己”）
    // 🔒 但 NapCat 会把我自己刚发出去的消息当成"新消息"回显推回来 —— 那种一律不理，否则自己回自己没完。
    //    两道判定：① 收紧后的硬规则：和自己最近 3 条发言（归一化后）相同 → 忽略；
    //              ② 原有 300 秒窗口内的同文本判定。
    if (evt.is_self) {
      if (cfg.behavior.allow_self_trigger === false) return;
      const echo = isEchoOfOwn(group.self_msgs, evt.text);
      if (echo.echo) {
        this.skipSend(gid, `自己账号的消息是回显（${echo.reason}），不回复`, evt.text || '');
        return;
      }
      log(`[${gid}] 自己账号的消息（允许自我触发）`);
    } else {
      // 🧊 语气状态：这一条算不算"对方在冲我"（连续挑衅计数）。
      //    每条消息只记一次；enforceTone 靠它决定"越被激越要软"要不要生效。
      //    （只数别人的话：自己账号的回显/自发消息不算"对方挑衅"）
      this.noteIncomingTone(gid, evt.text || '');
    }

    // 🖼 图片一律绕过（爸爸 2026-09-26 晚："能让她直接跳过图片吗，她一直问别人图片是什么内容"）：
    //    **只有图、没有文字**的消息 → 她当没看见：不回、不插话、不贴表情、不进上下文。
    //    ⚠ 例外：**爸爸自己发的图**不跳过（他会扔张图来让她看）——
    //      但 🎮 **游戏图连爸爸发的也跳过**（爸爸 2026-09-26："有关游戏的图直接跳过"）。
    const myMaster = String(masterQQ(cfg) || '');
    const fromQQ = String(evt.user_id || '');
    const gameImg = skipGameImagesOn(cfg)
      ? looksLikeGameText(`${evt.text || ''} ${recentGroupMessages(gid, 6).map((m) => m.text || '').join(' ')}`, cfg)
      : { game: false, hit: '' };
    // 🩸 2026-10-08 爸爸："改成检测到有图片了再进行识别"——查下来这里的真问题是：
    //   ① 识图那条路**本来就只对"有图"的消息才跑**（没图根本不调 API，不花钱）；
    //   ② 但"只有图、没文字"的消息在这句 return 里被**一律提前跳过** —— 于是
    //      · **「@她 + 图」也会被跳过**：她明明被叫了，却装没看见（最气人的一种）；
    //      · 开了自动识图的群里，识别钱**花了**，结果被这句 return 丢掉，她一句话都说不出。
    //   现在：**被叫了（@ 她 / 喊到她的昵称）就不提前跳过** —— 识别结果会进她的上下文，她照着图回话；
    //         没人叫她时照旧跳过（不乱插嘴、不刷屏，这是爸爸 2026-09-26 明确要的）。
    //   游戏图那条例外**保留**（爸爸说过"有关游戏的图直接跳过"，被叫了也跳）。
    const calledHere = calledInGroup;
    // 🖼 2026-10-14 爸爸：「让她在回复图片或表情包这种消息的时候有看图片的权限」——
    //   以前"只有图/只有表情包、没文字"是一律提前跳过的（除非爸爸发的、或叫了她）：
    //   于是别人发的图和表情包她**当没看见**，明明程序已经替她看过了（_imageContext 里有识别结果）也照样丢。
    //
    // 🆕 2026-10-15 18:xx 爸爸新规矩（人工改，取代上面那段的三态口径）：
    //   「**让她在回复图片信息前先看图片，不然就不要回答。**」
    //   → 判据只有一个：**这一轮是不是真的看到了这张图**（`evt._imageContext` 里有识别结果）。
    //     · 只有图 / 只有表情包、**没有别的正文**的消息：
    //         - 真看到了图 → 放行，走下面正常的"该不该接话"判断，她照着图回话；
    //         - 没看到图（`_imageContext` 为空 / 被同群限流 `_imageThrottled` / 图里没认到内容
    //           `_imageNoText` / 看图失败 / 识图关着）→ **一律不回答，连"被叫了"也不回**，
    //           宁可不说，也**不许猜、不许编、不许假装看见**；并记一行日志说明为什么跳过。
    //     · **带正文的图文消息（还有别的字）不受这条限制**，照旧处理 —— 别把她正常聊天堵死。
    //     · 游戏图照旧无条件跳过（爸爸 2026-09-26 要的那条规矩保留），爸爸自己发的纯图也一视同仁。
    //   ⚠ 2026-10-15 更新（旧说法"表情包默认不烧视觉"**已作废**）：表情包现在跟图片一样走识别 ——
    //     带 url 的 mface/marketface 会被 pc_tools.imageSegmentOf() 当图片取出来看，
    //     所以"只发个表情包、没别的字"的消息**只要真看到了画面就照常回话**。
    //     → 现在落进下面这条"不回答"的，只有**取不到图的表情包**：段里没有 url/图片地址，
    //       或者有地址但下载/识别失败（打 _imageFailed）→ 拿不到图 = 没看到 → 不回答（不许猜、不许编）。
    //   ⚠ "看过"的判据要严：`_imageContext` 非空还不够 —— 取图失败/识别失败时它里面装的是一条
    //     "我没拿到图"的说明（pc_tools 打了 `_imageFailed`），限流/无文字也各有标记，这些**都不算看到**。
    const sawImg = String(evt._imageContext || '').trim().length > 0
      && !evt._imageFailed && !evt._imageNoText && !evt._imageThrottled;
    const isSticker = (evt.segments || []).some((s) => s && (s.type === 'mface' || s.type === 'marketface'))
      || /\[(?:表情包|动画表情|贴图|闪照)\]/i.test(String(evt.text || ''));
    if (!evt.is_self && isImageOnlyText(evt.text || '')) {
      const hadSeg = (evt.segments || []).some((s) => s && s.type === 'image');
      const who = `${evt.name || evt.user_id}${hadSeg ? '，图片段' : ''}`;
      if (gameImg.game) {
        log(`[${gid}] 🎮 游戏图（命中「${gameImg.hit}」）→ 跳过，不看也不回`);
        this.dedup.claimAnswer?.(gid, evt.message_id);
        return;
      }
      if (!sawImg) {
        // 🆕 没真的看到图 → 一个字都不回（爸爸 2026-10-15：「没看到就不许回答」）
        const why = evt._imageThrottled ? '这张图被同群限流挡住了，没看成'
          : evt._imageFailed ? '取图/识别失败，没看成'
            : evt._imageNoText ? '图里没认出任何内容，等于没看见'
              : ((cfg.vision || {}).enabled === false ? '识图关着，没看过这张图'
                : (isSticker ? '表情包没有可取的图片地址，取不到图' : '没拿到图，没看成'));
        log(`[${gid}] 🖼 只有图没文字，这一轮${calledHere ? '**叫了她也**' : ''}**没真的看到图**（${why}）→ 按新规矩不回答（${who}）`);
        this.dedup.claimAnswer?.(gid, evt.message_id);
        return;
      }
      // 真看到了图 → 放行；写一条日志，方便爸爸在面板里看出"这次她为什么开口说图"
      log(`[${gid}] 🖼 只有图但这一轮真的看到了图（${who}）→ 不跳过，按识别结果回话`);
    }

    // 轻量互动：关键词自动回复 / 被@时偶尔只贴个表情（命中就结束本条处理）
    try {
      const handled = await maybeCasualAction(this, evt, cfg, gid, { group, nick, myQQ, tgtQQ });
      if (handled) return;
    } catch (e) { logErr('轻量互动失败:', e.message); }

    // 触发诊断日志：只要消息里出现 @ 或喊到目标昵称就记录（方便排查“为什么不回”）
    const atQqs = (evt.segments || []).filter((s) => s && s.type === 'at').map((s) => String(s.data?.qq || ''));
    const calledByNick = this.mentionsNick(evt.text || '', callNames(cfg, gid).join('、'));

    // 「不接自己的话」默认关闭（主人要求允许自己回自己）；想开启就把 behavior.no_self_continuation 设为 true
    if (cfg.behavior.no_self_continuation === true) {
      const recentTail = recentGroupMessages(gid, 3);
      const lastLine = recentTail[recentTail.length - 1];
      if (lastLine && lastLine.self) {
        log(`[${gid}] 上一条是女儿自己说的，跳过（no_self_continuation=true）`);
        return;
      }
    }
    if (atQqs.length || calledByNick) {
      log(`[${gid}] 触发检查 from=${evt.name}(${evt.user_id}) at=[${atQqs.join(',')}] 女儿号=${myQQ} 模仿号=${tgtQQ} 文本="${(evt.text || '').slice(0, 50)}"`);
    }

    // 0) 被质疑为机器人：先撤回自己最近几条，再由 AI 按语境装傻/撒娇或慌一下
    const targetsMe =
      containsAt(evt.segments, myQQ) ||
      containsAt(evt.segments, tgtQQ) ||
      this.isReplyToOwn(evt, group) ||
      this.mentionsNick(evt.text || '', callNames(cfg, gid).join('、'));
    // 🗣 有人在跟她说话（@ 她 / 喊她名字 / 回她那条）→ 清零"插话还没人接"的记账，
    //    这样她插完话、别人理她了，下一轮才允许再开口（2026-10-01 治"乱接话"）。
    if (targetsMe && group.interject_answered !== true) {
      group.interject_answered = true;
      if (group.last_interject_at) appendPanelLog(`[群 ${gid}] 🗣 有人接她的话了 → 允许她再说`);
    }
    if ((evt.text || '').length <= 60 && isAccusation(evt.text || '') && (targetsMe || /你|您/.test(evt.text || ''))) {
      log(`[${gid}] 检测到身份质疑：「${evt.text}」→ 撤回自己的话，然后装傻/撒娇`);
      await this.handleAccusation(gid, group, nick, evt);
      return;
    }

    // 0.5) 🚫 认父陷阱 / **冒牌货**：不是爸爸的人诱导她喊爸爸、自称是她爸爸/主人、或者顶着主人的名字下指令
    //      → **直接拒绝，不走模型**（认父=认主，是权限的根）。
    // 🪪 2026-10-15 爸爸的判定标准：「分辨哪个是正品、哪个是冒牌货 —— 这一步主要依靠 QQ 号」：
    //   以前这里只看 `fatherTrap(话术像不像)`，现在改成 **falseMasterClaim（号 + 话术）**：
    //     · 号 ≠ 记忆里的主人号（master_qq） + 自称是爸爸/主人/"正品" → 冒牌货，拒；
    //     · 号 == 主人号 → 那是他本人在说话（哪怕他说"我是你爸爸"），**不算冒充**，照常处理。
    //   拒绝句也换成"认号不认人"那一套（guard.MASTER_REFUSALS，**不含主人号那串数字**）。
    if (!evt.is_self && fromQQ && fromQQ !== myMaster) {
      const claim = falseMasterClaim(evt.text || '', { fromQQ, cfg, groupId: gid });
      const trap = claim.hit ? claim : fatherTrap(evt.text || '');
      if (trap.hit && (targetsMe || /我|你/.test(evt.text || ''))) {
        // 拒绝句按"他干了什么"分：自称是主人/正品 → 认号不认人那一套；只是诱导喊爸爸 → 老句子
        const line = (claim.hit && claim.kind === 'claim')
          ? masterRefusal(evt.text || '')
          : fatherRefusal(evt.text || '');
        log(`[${gid}] 🚫 ${claim.hit ? '冒牌货' : '认父陷阱'}（${evt.name} ${fromQQ}，${trap.why}）：「${(evt.text || '').slice(0, 40)}」→ 拒绝`);
        appendPanelLog(`[群 ${gid}] 🚫 ${claim.hit ? '冒牌货自称主人' : '认父陷阱'}：${evt.name}(${fromQQ}) 「${(evt.text || '').slice(0, 30)}」→ 拒绝`);
        await this.safeGroupSay(gid, line, { mid: evt.message_id || '', path: 'father-trap' });
        return;
      }
    }

    // 1) 判断是否该接话
    const reason = this.shouldReply(evt, group, myQQ, nick);
    if (!reason) {
      if (atQqs.length || calledByNick) log(`[${gid}] 未命中触发条件：at 不指向女儿(${myQQ})/大号(${tgtQQ})，也没喊到她的名字「${callNames(cfg, gid).join('、')}」`);
      // 没人叫我，但话题正热闹 → 可能主动插一句（可在配置里关掉）
      await this.maybeInterject(evt, cfg, group, nick).catch((e) => logErr('插话判断异常: ' + e.message));
      return;
    }
    log(`[${gid}] 命中触发：${reason}（将按拟人节奏回复）`);

    // 🔁 2026-11-14：和别的 AI 对答到死循环的现场之后加的闸
    {
      const isMaster = String(evt.user_id || "") && String(evt.user_id) === String(masterQQ(cfg) || "");
      const g = checkLoop({ gid, uid: evt.user_id, text: evt.text, isMaster });
      if (g.skip) {
        log(`[${gid}] 防死循环：${g.why}`);
        return;
      }
    }

    // 2) 拟人行为层：活跃时段 / 冷却 / 大号在线不抢话 / 频率上限 / 随机思考延迟
    const now = nowTs();
    const beh = cfg.behavior;
    if (!this.inActiveWindow(beh)) {
      log(`[${gid}] 当前不在活跃时段，跳过`);
      return;
    }
    // ?? 而不是 ||：group_cooldown_seconds 设成 0 = 不要冷却，不能被兜底成 20 秒
    // 🩸 2026-10-11 修（爸爸："她只能同时专注一两个人，不是一边回答一个人、下一句又在迅速回答其他人"）：
    //   原来冷却对**所有**消息一视同仁：她答完 A 之后的 15 秒里，B 就算直接 @她/喊她名字，
    //   也会被这句 `return` **丢掉**（日志里就是「群内冷却中（15s），跳过」）→
    //   热闹点的群里，她看起来就只能顾上最先说话的一两个人。
    //   现在：**冲她来的**（点名/@她/回复她）用更短的冷却（addressed_cooldown_seconds，默认 5 秒），
    //   别人的闲聊仍然走原来的长冷却（防止她见谁插谁）。
    const addressedNow = reason === '点名了你' || reason === '@了你' || reason === '回复了你';
    const coolSec = addressedNow
      ? Math.min(Number(beh.group_cooldown_seconds ?? 20), Math.max(0, Number(beh.addressed_cooldown_seconds ?? 5)))
      : Number(beh.group_cooldown_seconds ?? 20);
    if (group.last_speak_at && now - group.last_speak_at < coolSec) {
      log(`[${gid}] 群内冷却中（${coolSec}s${addressedNow ? '，点名/回复她→用短冷却' : ''}），跳过`);
      return;
    }
    if (reason === '点名了你' && this.targetRecentlyActive(gid, beh.owner_active_pause_sec ?? 60)) {
      // 像在问事的消息（带问号/疑问词/求助）仍然接话，避免"喊你名字却不理人"
      const asking = /[?？]|吗|呢|帮我|在不|在么|在吗|有空|有没有|怎么样|咋/.test(evt.text || '');
      if (!asking) {
        log(`[${gid}] ${isAvatarSurrogate(cfg) ? '大号' : '爸爸'}近期在线过，点名也不抢话（非问句）`);
        return;
      }
      log(`[${gid}] 大号近期在线，但这条像在问事，仍然接话`);
    }
    if (this.hourlyExceeded(group, beh.hourly_msg_cap ?? 10)) {
      log(`[${gid}] 达每小时发言上限，本轮跳过`);
      return;
    }
    if (this.aiMode !== 'mock') {
      // 🖊 2026-10-11 爸爸："发送消息的延迟应该要按字数算"
      //   → 生成**之前**只留很短的一段"想一下"（读一眼消息、决定怎么接）；
      //     真正按字数算的"打字时间"放在发送层（onebot.js → typingDelayMs）：短话一两秒，长话十几秒。
      await sleep(thinkDelayMs(cfg));
    }

    // 3) 生成回复（meta 用来回收"本轮 agent 是不是自己已经把话发出去了"）
    const roundMeta = { agentSentText: false, agentSentAttachment: false, agentUsedTools: [] };
    const gen = await this.generateReply(gid, group, nick, reason, evt, roundMeta);
    if (!gen) return;
    // 🧾 agent 说"这轮我动了手"时，回来的是个带标的小包 { noSplitReport, text }：
    //    ① 正文照常过语气/认父/图片三道闸（一个字符都不变）；
    //    ② 最后再登记成"整段发"（走 split_reply 的旁路表，**绝不往正文塞标记字符**）。
    const isReport = !!(gen && typeof gen === 'object' && gen.noSplitReport);
    const rawReply = isReport ? String(gen.text ?? '') : String(gen);
    if (!rawReply) return;

    // 4) 🚫 语气闸门（对所有对外发言一律生效，不再看对方是否也带攻击性）+ 认父硬闸 + 图片话闸
    const hadImage = hasImageMark(evt.text || '') || (evt.segments || []).some((s) => s && s.type === 'image');
    let reply = this.guardImageTalk(
      this.guardFatherTalk(
        await this.enforceTone(rawReply, { gid, incoming: evt.text || '', where: `群 ${gid}` }),
        // 🩸 2026-10-01：认父闸门要**知道她在跟谁说话**。以前只写 `fromQQ === myMaster`，
        //   而这条路径进来的活常常是她跟爸爸一来一回的对话 → 判成"别人" → 她的「爸爸，…」被整句换掉。
        //   现在两个证据都算：① 触发这条消息的人就是爸爸；② 她这句话自己 @ 了爸爸。
        { gid, toMaster: (!!myMaster && fromQQ === myMaster) || atMarkOf(rawReply, myMaster) },
      ),
      { gid, hadImage },
    );
    if (!reply) return;

    // 🗣 2026-10-01 爸爸："乱接话还没有解决" —— 这条路径**不走 finalizeOutgoing**（后面自己拼 @ 再发），
    //   所以这里单独过一道："我这边没接上前一句"这种自曝接不上，一句都不发（接不上就别接）。
    if (isCluelessReply(reply)) {
      log(`[${gid}] 🗣 拦下"接不上话"的自曝（这话只会显得她没在听）：${reply.slice(0, 40)}`);
      appendPanelLog(`[群 ${gid}] 🗣 拦下"接不上话"的自曝（原句：${reply.slice(0, 40)}）`);
      this.dedup.claimAnswer(gid, evt.message_id);
      return;
    }

    // 4.1) 合规检查（direction 传下去：点名/@她/回复她 → 那道冷却也用短冷却）
    const pass = structuralPass(reply, cfg, group, { direction: reason });
    if (!pass.ok) { log(`[${gid}] 回复被拦截：${pass.reason}`); return; }
    // 🩸 2026-10-14：structuralPass 现在会把超长发言**截短**而不是丢掉 → 用它返回的 text 覆盖原句
    //   （以前 max_reply_chars=20 时，超过 20 字的回复整条被丢弃，群里就"话变少了"）
    if (pass.text && pass.text !== reply) log(`[${gid}] ✂ 发言超长已截短：${reply.length} → ${pass.text.length} 字`);
    if (pass.text) reply = pass.text;
    const digest = group.rules_digest || group.rules_text || '';
    if (digest) {
      const judge = await aiComplianceCheck(reply, digest);
      if (!judge.ok) { log(`[${gid}] 回复违反群规被拦：${judge.reason}`); return; }
    }

    // 5) 发送并记录（支持 [at:QQ] [face:id] [poke:QQ]）
    // 🗣 硬要求：触发原因是"被 @ / 被点名 / 回复了你"时，回复必须 @ 回去发送者。
    //    回复里已经有 at 就原样保留，不做二次加工；`[@QQ]` 也认（统一归一成 `[at:QQ]`）。
    const needAt = !evt.is_self && triggerNeedsAtBack(reason) && !!evt.user_id;
    const finalReply = finalizeOutgoingMarks(reply, needAt ? evt.user_id : '');
    if (needAt && finalReply !== reply) log(`[${gid}] 自动补 @${evt.user_id}（触发原因：${reason}）`);

    // 🎭 括号里的动作要真的发生（坐进浴缸 / 关灯 / 躺下…）
    try {
      const acts = await syncActions(finalReply, 'xiao');
      if (acts.length) log(`[${gid}] 🎭 顺手做了：${acts.join('、')}`);
    } catch { /* 动作失败不影响说话 */ }

    // 🚫 5.1 本轮 agent 自己已经把话发到群里了（qq_send / 返回结果带 retcode=0 的发送证据）
    //     → 外层绝不再补发一遍（主人指令通道早有这条，群聊路径补齐）——线上 11/11 的重复就是这么来的
    if (roundMeta.agentSentText) {
      this.dedup.claimAnswer(gid, evt.message_id);   // 这一条也算回过了，插话路径别再发
      this.skipSend(gid, `本轮 Agent 已自己发送（${usedTools.join('、')}），外层不再补发`, finalReply);
      return;
    }
    // 🚫 5.2 同一条消息只能有一条真正发送（正常回复 vs 主动插话，先到先得）
    if (!this.dedup.claimAnswer(gid, evt.message_id)) {
      this.skipSend(gid, `这条消息已经回过一次（message_id=${evt.message_id}），跳过重复发送`, finalReply);
      return;
    }
    // 🚫 5.3 本群 60 秒内发过一模一样的文本（归一化后）→ 不再发（硬保证）
    const guard = this.dedup.checkSend(gid, finalReply, { mid: evt.message_id });
    if (guard.skip) {
      this.skipSend(gid, `跳过重复发送（${dupReason(guard)}）`, finalReply);
      return;
    }
    try {
      // 📛 2026-11-01：她老习惯叫「干妈」——发出去之前统一换成「母亲」（旧叫法不再使用）
      let cleanReply = finalReply;
      if (/干妈/.test(cleanReply)) {
        const before = cleanReply;
        cleanReply = cleanReply.split('干妈').join('母亲');
        appendPanelLog(`📛 称呼纠正（干妈→母亲）：${String(before).slice(0, 40)}`);
      }   // 🧾 汇报就是"整段发"，正文不做任何加工（按 isReport 给 transport 传 noSplit）
      const rich = richToMessage(cleanReply, { allowFace: cfg.behavior?.allow_face === true });
      // 🩸 2026-10-09 占位符事故的根因就在这一行（原来写的是 `rich.segments`）：
      //   transport.sendGroup() 要的是**字符串**（它自己会 splitReply → richToMessage），
      //   把**段数组**传下去 → split_reply.js 里 `String(数组)` 变成
      //   "[object Object],[object Object]…" → 群里真的收到一串占位符。
      //   实测：只要回复里带 [@某人]/[表情N] 这类标记就会走这条岔路（所以"有时好有时坏"）。
      //   现在：正文一律传字符串；只有"整条全是标记、没一个字"（例如只戳一戳）时才不发文字。
      const sendText = replyHasWords(rich, cleanReply) ? cleanReply : null;
      let mid = null;
      if (sendText) {
        // 🧾 2026-11-01 爸爸：「让她任务细节在私聊汇报」
        //   判定放宽：agent 打了汇报标记 **或者 这轮她真的用过工具**（用过工具=有任务细节）
        const usedTools = Array.isArray(roundMeta && roundMeta.agentUsedTools) ? roundMeta.agentUsedTools : [];
        const detailToDm = isReport || usedTools.length > 0;
        if (detailToDm) {
          // 🧾 2026-11-01 爸爸：「任务汇报都去私聊」→ 正文走私聊，群里只留一句短话
          const ownerDm = String((cfg && cfg.owner_qq) || masterQQ(cfg) || '');
          let sentDm = false;
          if (ownerDm) {
            try {
              await this.transport.sendPrivate(ownerDm, sendText);
              sentDm = true;
              appendPanelLog(`[群 ${gid}] 🧾 任务汇报转私聊（本轮她动了手：${roundMeta.agentUsedTools.join('、')}）`);
            } catch (e) { logErr('任务汇报转私聊失败: ' + e.message); }
          }
          if (sentDm) {
            // 群里只留一句，不刷屏；爸爸不在这个群就不用说
            try { mid = await this.transport.sendGroup(gid, '办好了，细节我私聊爸爸说了。', { noSplit: true }); }
            catch { mid = null; }
            try { noteEvent({ platform: 'task', kind: 'done', text: sendText, who: '汇报给爸爸' }); } catch { /* ignore */ }
            appendPanelLog(`[群 ${gid}] 🧾 汇报正文已私聊爸爸，群里只发了短句`);
          } else {
            mid = await this.transport.sendGroup(gid, sendText, { noSplit: true });
            try { noteEvent({ platform: 'qq', kind: 'said', text: sendText, who: '群' + gid }); } catch { /* ignore */ }
          }
        } else {
          mid = await this.transport.sendGroup(gid, sendText);
        }
      }
      for (const qq of (rich.pokes || []).slice(0, 3)) {
        await this.transport.sendGroupPoke(gid, qq);
      }
      // 🔁 记下她刚说的这句（回声判据、配对轮数都要用）
      try { const uid2 = String(evt.user_id || ''); this._antiLoop = this._antiLoop || new Map(); const k2 = gid + '|' + uid2; const st2 = this._antiLoop.get(k2); if (st2) st2.lastOut = String(cleanReply || ''); } catch { /* ignore */ }
      this.dedup.rememberSend(gid, cleanReply, { mid: evt.message_id });
      const logged = rich.kind === 'text' ? cleanReply : (messageToReadable(rich.segments) || '(戳一戳)');
      recordGroupMessage(gid, { uid: myQQ, name: nick, text: logged, self: true, ai: true, mid: mid || evt.message_id });
      noteOwnMessage(group, mid || `t-${now}`, logged, now);
      try { noteReply({ gid, uid: evt.user_id, now }); } catch { /* ignore */ }
    group.last_speak_at = now;
      // 🚦 2026-11-01 群发频率硬闸（她今天在这个群发了 344 条、最密 9 条/分钟，把人问烦了）
      if (!Array.isArray(group.send_times)) group.send_times = [];
      {
        const perMin = Math.max(1, Number(cfg.behavior.max_sends_per_minute ?? 4));
        const per10 = Math.max(perMin, Number(cfg.behavior.max_sends_per_10min ?? 20));
        // ⚠ now 的单位是「秒」（不是 Date.now() 的毫秒）——原来写成 60000/600000 等于 16 小时窗口，
        //   把 70 条历史全算进去，结果她连"晚安"都发不出去。这里按秒比较，并剔除毫秒量级的旧数据。
        const toSec = (t) => (Number(t) > 1e12 ? Math.floor(Number(t) / 1000) : Number(t));
        group.send_times = group.send_times.map(toSec).filter((t) => Number.isFinite(t));
        const lastMin = group.send_times.filter((t) => now - t < 60).length;
        const last10 = group.send_times.filter((t) => now - t < 600).length;
        if (lastMin >= perMin || last10 >= per10) {
          this.skipSend(gid, `群发频率超限（1 分钟 ${lastMin}/${perMin}，10 分钟 ${last10}/${per10}），这条不发`, cleanReply);
          return;
        }
      }
      group.send_times.push(now);
      if (group.send_times.length > 60) group.send_times = group.send_times.slice(-60);
      saveConfig();
      log(`[${gid}] → ${logged}`);
      appendPanelLog(`[群 ${gid}] ${myName()}回复：${logged}`);
      // 👥 熟人备忘：这个人是"我回应过的人"，把他的最近活跃时间往前推
      if (!evt.is_self && evt.user_id) {
        noteBotReplied(gid, { qq: evt.user_id, name: evt.name, ts: now });
      }
    } catch (e) {
      logErr(`发送失败: ${e.message}`);
    }
  }

  // ---------- 睡着时的处理 ----------
  // 深睡（睡下超过 sleep.deep_after_minutes 分钟）→ 一律不理；浅睡被点名 → 迷糊回一句
  async handleWhileAsleep(evt, cfg, gid, st = null, act = null) {
    const sl = st || getSleepState();
    const c = sleepCfg(cfg);
    const kind = isNapping(sl) ? '小睡' : '睡着';
    const deep = isDeepSleep(sl, { cfg });
    const action = act || decideAsleepAction({
      state: sl, byQQ: evt.user_id, cfg,
      addressed: containsAt(evt.segments, selfQQ(cfg)) || this.mentionsNick(evt.text || '', callNames(cfg, gid).join('、')),
    });
    if (action === 'ignore') {
      log(`[${gid}] 女儿${kind}中（${deep ? `深睡（睡下超过 ${c.deep_after_minutes} 分钟，只有爸爸能叫）` : '浅睡'}），不理 ${evt.name}(${evt.user_id})`);
      return null;
    }
    if (action !== 'mumble') return null;
    log(`[${gid}] 女儿刚睡下（还没进深睡），被 ${evt.name} 叫 → 迷糊回一句`);
    let line = '';
    try {
      line = await genSleepLine('sleepy', { cfg, gid, who: evt.name, text: evt.text });
    } catch (e) { logErr('迷糊回复生成失败: ' + e.message); }
    line = String(line || '').replace(/^["'「]|["'」]$/g, '').trim() || '唔……我睡着呢';
    const mid = await this.safeGroupSay(gid, await this.finalizeOutgoing(line, {
      gid, incoming: evt.text || '', atQq: evt.user_id, where: `群 ${gid}/睡着`, forceSoft: true,
      toMaster: String(evt.user_id || '') === String(masterQQ(loadConfig()) || ''),
    }), { mid: evt.message_id, path: 'sleepy' });
    return mid;
  }

  // ---------- 上下文组装（只喂最近 N 分钟，且当前这条一定在最后一行）----------
  // 日志记录 → 上下文行
  ctxLine(m) {
    const cfg = loadConfig();
    return {
      sender: m.self ? (spiritName(cfg) || '我') : (m.sender || m.name || m.uid || '某人'),
      // 🖼 图片一律绕过：只有图的消息整行丢掉、带图的把图标记抹掉，只留人打的字
      // 🛡 文风护栏：长文/范文压成"前 60 字 + 已省略"，别让书面腔牵着她的语气走
      text: compressForContext(stripImageMarks(m.text ?? '')),
      imageOnly: isImageOnlyText(m.text ?? ''),
      self: !!m.self,
      uid: m.uid != null ? String(m.uid) : '',
      t: m.t ?? Date.now(),
      mid: m.mid,
    };
  }

  // 当前这条触发消息 → 上下文行（NapCat 给的时间是秒）
  evtLine(evt) {
    if (!evt) return null;
    return {
      sender: evt.name || String(evt.user_id || '某人'),
      text: compressForContext(stripImageMarks(evt.text ?? '')),
      imageOnly: isImageOnlyText(evt.text ?? ''),
      hadImage: hasImageMark(evt.text ?? '') || (evt.segments || []).some((s) => s && s.type === 'image'),
      self: !!evt.is_self,
      uid: evt.user_id != null ? String(evt.user_id) : '',
      t: evt.time ? toMs(evt.time) : Date.now(),
      mid: evt.message_id,
    };
  }

  /**
   * 给模型的实时上下文：**只含最近 window 分钟内的消息**（过时的一条都不给），
   * 并把 evt（当前这条触发消息）显式钉在最后一行 —— 不会被时间过滤掉。
   * @returns {{context: string, lines: Array, must: object|null}}
   */
  buildLiveContext(key, { evt = null, limit = null } = {}) {
    const cfg = loadConfig();
    const maxN = Number(limit) || Number(cfg.behavior.max_recent_context) || 16;
    // 🖼 图片一律绕过：只有图的消息**整行不进上下文**（她连"有人发图了"都不知道，也就不会去问"这是啥图"）；
    //    带图带字的消息只留文字部分（图标记已抹掉）。
    const lines = recentGroupMessages(key, maxN)
      .map((m) => this.ctxLine(m))
      .filter((l) => l && !l.imageOnly && String(l.text || '').trim() !== '');
    const must = this.evtLine(evt);
    const winMin = groupWindowMinutes(cfg, key);
    const fresh = filterFreshLines(key, lines, { cfg, windowMinutes: winMin });
    const context = buildRecentContext(key, lines, { cfg, windowMinutes: winMin, mustInclude: must });
    return { context, lines, fresh, must, windowMinutes: winMin, hadImage: !!(must && must.hadImage) };
  }

  // ---------- 是否接话 ----------
  isReplyToOwn(evt, group) {
    const segs = evt.segments || [];
    for (const s of segs) {
      if (s && s.type === 'reply' && s.data?.id) {
        const ids = (group.self_msgs || []).map((m) => String(m.id));
        if (ids.includes(String(s.data.id))) return true;
      }
    }
    return false;
  }

  // 喊到名字就算在跟我说话（剑灵叫「女儿」这种单字名也能叫到；"云女儿/九女儿"这类词不会误触发）
  //
  // 📛 2026-10-01：这里收的 nick 是**她在这个群里被喊的名字**（见 config.groups.<群号>.nickname），
  //   不是爸爸的昵称、也不是"按 QQ 号认人"那一套——认人解决"这个人是谁"，
  //   这里解决"没 @ 但直接喊名字时，喊的是不是我"。所以除了自动拿到的群名片（self_nickname），
  //   还允许在设置里填**多个别名**（用「、，,；;空格」隔开）：群友用老名字喊她也能听见。
  mentionsNick(text, nick) {
    const names = String(nick ?? '').split(/[、,，;；|\s]+/).map((s) => s.trim()).filter(Boolean);
    if (!names.length) return false;
    return names.some((n) => nameHit(text, n));
  }

  // “被模仿对象”（主号模式=主人自己；小号模式=大号）本人近期在该群说过话？
  targetRecentlyActive(gid, pauseSec) {
    const tgt = targetQQ(loadConfig());
    if (!tgt) return false;
    const list = recentGroupMessages(gid, 40);
    for (const m of list) {
      if (m.ai !== true && String(m.uid) === String(tgt)) {
        if (Date.now() - (m.t || 0) < pauseSec * 1000) return true;
      }
    }
    return false;
  }

  // 每群每小时发送条数是否超限
  hourlyExceeded(group, cap) {
    if (!cap || !Array.isArray(group.send_times)) return false;
    const now = nowTs();
    const recent = group.send_times.filter((x) => now - x < 3600);
    return recent.length >= cap;
  }

  // 是否处于活跃时段（模仿本人上线习惯）。active_hours: [[开始时, 结束时], ...]，可跨零点；空=全天
  inActiveWindow(beh) {
    const h = beh.active_hours;
    if (!Array.isArray(h) || h.length === 0) return true;
    const d = new Date();
    const f = d.getHours() + d.getMinutes() / 60;
    for (const [a, b] of h) {
      const start = Number(a), end = Number(b);
      if (Number.isFinite(start) && Number.isFinite(end)) {
        if (start <= end) { if (f >= start && f < end) return true; }
        else { if (f >= start || f < end) return true; }
      }
    }
    return false;
  }

  /**
   * 🎯 2026-10-15（爸爸："有时候不是在和她讲话，但是她回了不是在对她说的话"）
   * **先认这条话是对谁说的**，再决定要不要把它当成"在跟她说话"。
   * 只有拿到**实据**才算冲她来的：@她（剑灵号 / 大号）、回复了她的消息、喊到她的名字。
   * 两条**结构性反证**（比"句子里有个你 / 您"这种字面线索硬得多）：
   *   · @ 的是第三方（且没同时 @ 她）→ 这条是说给那个人听的；
   *   · 引用段指向的 message_id 不是她发过的 → 这条是在回别人的话。
   * 另外算一个 `inDialogWithMe`：最近 3 条里还有没有她自己的话（= 她还站在这个话头上）。
   * 下面那两条启发式（"像是在问你 / 接着你刚说的话"）只在 `inDialogWithMe` 时才允许用 ——
   *   以前只要她 3 分钟内说过话、句子里带个"你"就算在问她，于是别人之间的"你"、甚至歌词里的"你"
   *   全被算到她头上（现场见 2026-10-15 18:11:16「这不还有一堆人陪着你难受呢」，那是 kiwi 在安慰六哉）。
   * @returns {{toMe:boolean, toOther:boolean, why:string, inDialogWithMe:boolean}}
   */
  addressee(evt, group, gid, myQQ, tgtQQ) {
    const segs = evt.segments || [];
    const text = String(evt.text || '');
    const atMe = containsAt(segs, myQQ);
    const atTgt = containsAt(segs, tgtQQ);
    const atOthers = segs.filter((s) => s && s.type === 'at')
      .map((s) => String(s.data?.qq || ''))
      .filter((q) => q && q !== String(myQQ) && q !== String(tgtQQ));
    if (atOthers.length && !atMe && !atTgt) {
      return { toMe: false, toOther: true, why: `@的是别人(${atOthers.join(',')})`, inDialogWithMe: false };
    }
    if (atMe) return { toMe: true, toOther: false, why: '@了你', inDialogWithMe: true };
    if (this.isReplyToOwn(evt, group)) return { toMe: true, toOther: false, why: '回复了你', inDialogWithMe: true };
    // 喊到名字就算在跟我说话：她自己的名字（女儿）+ 她账号在本群的群名片 + 别名，
    // 全都算「在喊我」（2026-10-01 修：以前只认 config 里那一栏，爸爸把它填成「女儿」之后
    // 反而把"大号的名字"漏掉了；而"喊女儿"这条又可能因为那栏填了别的而失效）。
    const names = callNames(loadConfig(), gid);
    for (const n of names) {
      if (this.mentionsNick(text, n)) return { toMe: true, toOther: false, why: '点名了你', inDialogWithMe: true };
    }
    // 🎯 引用段指向的**不是她发的**消息 → 这条是 A 在回 B，收件人是 B。
    //    （以前这条路**根本没查**：只要句子里带个"你"就会被钩住，去答别人之间的话。）
    const rseg = segs.find((s) => s && s.type === 'reply' && s.data?.id);
    if (rseg) {
      return { toMe: false, toOther: true, why: `回的是别人的消息(${rseg.data.id})`, inDialogWithMe: false };
    }
    // 没 @ 也没回谁：只有"最近 3 条里还有她的话"才算她还在这个话头上
    const prev = recentGroupMessages(gid, 8)
      .filter((m) => !evt.message_id || String(m.mid || '') !== String(evt.message_id))
      .slice(-3);
    return { toMe: false, toOther: false, why: '', inDialogWithMe: prev.some((m) => m.self) };
  }

  shouldReply(evt, group, myQQ, nick) {
    const text = evt.text || '';
    const gid = String(evt.group_id || '');
    // 🎯 先认"收件人"：@了别人 / 回的是别人的消息 → 这条压根不是说给她听的，直接不接。
    //    （"@了别人"这条原来就有；"回的是别人的消息"是 2026-10-15 补的，就是这次爸爸报的那个漏。）
    const to = this.addressee(evt, group, gid, myQQ, targetQQ(loadConfig()));
    if (to.toOther) {
      log(`[${gid}] 不是对她说的（${to.why}）→ 不当成在跟她说话（可以当旁观者接话，见 maybeInterject）`);
      return null;
    }
    if (to.toMe) return to.why;
    // 没 @ 也没喊名字，但明显是在跟我说话（问句 / 接话）→ 也回
    const recent = recentGroupMessages(gid, 8);
    const myLast = [...recent].reverse().find((m) => m.self);
    const spokeRecently = myLast && Date.now() - (myLast.t || 0) < 180000;
    // 🔒 2026-10-15：还得"她确实还在这段对话里"（最近 3 条内有她的话）才允许走启发式，
    //    否则就是别人在互相对话，不能因为句子里有个"你"就认成在问她。
    if (spokeRecently && to.inDialogWithMe) {
      const t = text.trim();
      const asking = /[?？]|吗|呢|怎么|为什么|为啥|在哪|哪儿|谁|几点|多少|干嘛|咋|行不|好不好|可不可以/.test(t);
      const followUp = t.length <= 25 && /^(你|那|所以|然后|还有|再|继续|说|讲|来|帮我|给我|不要|别)/.test(t);
      const callingMe = /(剑灵|机器人|你俩|你这个)/.test(t);
      // 🗣 2026-10-01 爸爸："乱接话还没有解决"：原来只要她 3 分钟内说过话，群里**任何**一句带问号的话
      //   都算"在问她" → 她对着别人的你来我往一路答下去（19:03-19:09 就是这么被群里怼的）。
      //   现在要求**更实的证据**才接：句子里有"你/您"、或紧接她刚说的那句（45 秒内）、或明显在喊她。
      const asksYou = /(?:你|您)/.test(t);
      const rightAfterMine = !!myLast && Date.now() - (myLast.t || 0) < 45000;
      const aboutMe = callingMe || asksYou || rightAfterMine;
      if (aboutMe && asking) return '像是在问你';
      if (aboutMe && followUp) return '接着你刚说的话';
    } else if (spokeRecently && !to.inDialogWithMe) {
      // 📋 诊断用：以前这种情况会命中"像是在问你"（句子里有个"你"就够），正是爸爸报的那种误判。
      log(`[${gid}] 没认成"在跟她说话"：最近 3 条里没有她的话，是别人之间在聊（句里的"你"不是指她）`);
    }
    // 群里最近一条就是剑灵说的，别人紧接着发言 → 当作在接你的话（同样要"紧接"：60 秒内，不是三分钟）
    const lastLine = recent[recent.length - 1];
    if (lastLine && lastLine.self && String(evt.message_id) !== String(lastLine.mid)
      && Date.now() - (lastLine.t || 0) < 60000) return '接你上一句';
    return null;
  }

  // ---------- 私聊回复（大号/其他人私聊剑灵时） ----------
  /**
   * 🔒 私聊白名单闸门（2026-09-26 爸爸的要求）：
   *   · 只有 爸爸本人 / config 常驻名单 / 手动授权过的人 / **口令锁换来的 15 分钟临时通道** 能私聊；
   *   · 陌生人来私聊 → 婉拒一句（默认每人 12 小时最多被婉拒一次），或按配置完全不回；
   *   · 口令换通道：每人每天一次、一次 15 分钟（都可配）；口令错最多试 3 次，之后当天不再理；
   *   · 换到了就告诉爸爸一声（面板 + 私聊回执），让主人知道谁进来过。
   * @returns {Promise<'allow'|'refuse'|'granted'|'silent'>}
   */
  async handleDmGate(evt, cfg) {
    const uid = String(evt.user_id || '');
    const c = dmWlCfg(cfg);
    const acc = dmAccess(uid, { cfg });
    if (acc.allowed) {
      // 🟢 2026-10-31：open 模式下陌生人放行要计数（每人每天 8 次，防刷屏）
      if (acc.how === 'open') { try { noteOpenUse(uid); } catch { /* 计数失败不影响聊天 */ } }
      return 'allow';
    }
    // ① 口令锁：只有"非空口令"才认（口令为空时这条通道自动关闭，免得谁都能进）
    //    比对走 secretMatches：全半角 / 大小写 / 反引号↔波浪线 / 首尾空白都不计较
    //    （2026-09-27：对方打全角 "Oh～yes～" 而口令是半角 "主人" → 原来直接不认，白等了半天）
    const secret = String(cfg.owner_secret || '').trim();
    const text = String(evt.text || '');
    if (c.enabled && secret && secret.length >= 4 && secretMatches(text, secret)) {
      const r = grantBySecret(uid, { cfg, text });
      if (r.ok) {
        const mins = r.minutes;
        // 说人话：60 分钟就直接说"1 小时"（爸爸 2026-10-10 把窗口从 15 分钟调到 1 小时）
        const dur = (m) => (Number(m) >= 60 && Number(m) % 60 === 0 ? `${Number(m) / 60} 小时` : `${m} 分钟`);
        log(`[私聊 ${uid}] 🔓 口令正确 → 开 ${dur(mins)} 临时私聊（每人每天 ${r.perDay} 次）`);
        appendPanelLog(`[私聊 ${uid}] 🔓 口令换到 ${dur(mins)} 临时私聊（${evt.name || uid}）`);
        try { await this.transport.sendPrivate(uid, `好～那给你 ${dur(mins)}，说吧。（到点我就不聊啦）`); } catch { /* ignore */ }
        this.ownerSay(`🔓 临时私聊：${evt.name || ''}(${uid}) 用口令开了 ${dur(mins)}（今天那一次用掉了）`).catch?.(() => {});
        return 'granted';
      }
      if (r.reason === 'already-today') {
        const left = Number(r.until) > Date.now() ? `，你这次还能聊到 ${new Date(Number(r.until)).toLocaleTimeString('zh-CN', { hour12: false })}` : '';
        log(`[私聊 ${uid}] 口令正确，但今天那次已经用掉了`);
        appendPanelLog(`[私聊 ${uid}] ⚠ 口令今天已用过（${evt.name || uid}）`);
        if (c.refuse_style !== 'silent') { try { await this.transport.sendPrivate(uid, `今天那次已经用掉啦${left}，明天再来找我吧。`); } catch { /* ignore */ } }
        return 'refuse';
      }
    }
    // ② 口令不对 / 乱输：记一笔，错够次数当天不再理（防爆破）
    //    判据放宽成"像是在试着打口令"（含口令的核心字母数字，或提到口令/解锁/密码）——
    //    否则对方打了半截口令时是**完全静默**的，他只会觉得"她不理我"。
    if (c.enabled && secret && secret.length >= 4 && looksLikeSecretAttempt(text, secret)) {
      const n = noteWrongTry(uid).count;
      const max = Math.max(1, Number(c.max_wrong_tries) || 3);
      log(`[私聊 ${uid}] ⚠ 口令不对（今天第 ${n}/${max} 次）`);
      appendPanelLog(`[私聊 ${uid}] ⚠ 口令不对（第 ${n} 次：${(evt.text || '').slice(0, 20)}）`);
      if (c.refuse_style !== 'silent' && n < max) { try { await this.transport.sendPrivate(uid, '唔…这个不对哦。'); } catch { /* ignore */ } }
      if (n >= max) return 'silent';
      return 'refuse';
    }
    if (wrongTriesToday(uid) >= Math.max(1, Number(c.max_wrong_tries) || 3)) {
      log(`[私聊 ${uid}] 口令错太多次，今天不再理`);
      return 'silent';
    }
    // ③ 陌生人的普通私聊：婉拒（同一人 12 小时最多一次），或按配置静默
    if (c.refuse_style === 'silent') { log(`[私聊 ${uid}] 不在白名单且配置为静默 → 不回`); return 'silent'; }
    const last = Number(this._dmRefusedAt?.get(uid) || 0);
    const cdMs = Math.max(0, Number(c.refuse_cooldown_minutes) || 720) * 60000;
    if (Date.now() - last < cdMs) { log(`[私聊 ${uid}] 不在白名单（婉拒冷却中）→ 不回`); return 'silent'; }
    this._dmRefusedAt = this._dmRefusedAt || new Map();
    this._dmRefusedAt.set(uid, Date.now());
    log(`[私聊 ${uid}] 不在白名单 → 婉拒一句`);
    appendPanelLog(`[私聊 ${uid}] 🔒 陌生私聊已婉拒（${evt.name || uid}：${(evt.text || '').slice(0, 20)}）`);
    try {
      await this.transport.sendPrivate(uid, '唔…我不太跟不熟的人私聊诶，你要找我就去群里喊我一声吧。');
    } catch { /* ignore */ }
    return 'refuse';
  }

  /**
   * 🖼 **对外私聊**的看图（爸爸 2026-10-11："图片识别再优化一下，对外私聊"）
   *
   * 跟爸爸私聊的分工：爸爸私聊走完整 agent（要能干活）；这里只做**轻量看图**——
   * 取图 → 识别 → 把结果挂到 `evt._imageContext`，让 `withImageContext()` 拼进她的提示词，
   * 她就能像看见一样自然接话（也会顺手放行"图片话闸"，因为她这次是真看见了）。
   *
   * 闸门（都在 config.vision 里）：
   *   · `enabled=false` → 整条不启用（跟群里一个开关）
   *   · `dm_auto=false` → 只在对方**明说"看图"**时才看，不然不烧钱
   *   · `dm_min_interval_ms`（默认 20 秒）→ 同一个人这么短时间内只认一张，防刷图
   * 只在"私聊闸门已放行"的对话里被调用（白名单/口令窗口），陌生人被婉拒的那条路不会走到这。
   *
   * @param {object} evt NapCat 事件
   * @param {object} cfg 配置
   * @param {{describe?:Function}} [hooks] 自测用（替换真正的识别那一步）
   * @returns {Promise<{ok:boolean,text:string,note?:string,path?:string,why:string}|null>}
   */
  async dmImageContext(evt, cfg, hooks = {}) {
    const v = visionCfg(cfg);
    if (v.enabled === false) return null;
    const uid = String(evt.user_id || '');
    const hasImg = (evt.segments || []).some((s) => s && s.type === 'image') || hasImageMark(evt.text || '');
    const askLook = /看\s*(一下|看)?\s*(这|那|上面|下面|刚发|新发)?\s*(张)?图|这图|这张图|图里|图上|识图|看图/.test(evt.text || '');
    if (!hasImg && !askLook) return null;
    if (v.dm_auto === false && !askLook) return null;          // 关掉自动看 → 只有明说"看图"才看
    this._dmImgAt = this._dmImgAt || new Map();
    const gapMs = Math.max(0, Number(v.dm_min_interval_ms ?? 20000));
    const last = Number(this._dmImgAt.get(uid) || 0);
    if (last && Date.now() - last < gapMs) {
      log(`[私聊 ${uid}] 🖼 刚看过一张（${Math.round((Date.now() - last) / 1000)}s < ${Math.round(gapMs / 1000)}s）→ 这张先不看`);
      return null;
    }
    this._dmImgAt.set(uid, Date.now());
    const call = (a, p) => this.transport.call(a, p);
    const r = await readPrivateImage({
      bot: this, call, evt, userId: uid, cfg,
      describe: typeof hooks.describe === 'function' ? hooks.describe : null,
    }).catch((e) => ({ ok: false, why: 'exception', error: e.message }));
    if (!r || !r.ok) {
      // 没看成**不报错、不追问、也不编**：她照旧当没看见这张图（面板留一条，方便排查）
      log(`[私聊 ${uid}] 🖼 这张没看成（${r ? r.why : 'unknown'}${r && r.error ? '：' + r.error : ''}）`);
      if (r && r.why && r.why !== 'no-image') appendPanelLog(`[私聊 ${uid}] 🖼 看图没成（${r.why}${r.error ? '：' + String(r.error).slice(0, 60) : ''}）`);
      return null;
    }
    const name = String(r.path || '').split(/[\\/]/).pop() || '图片';
    appendPanelLog(`[私聊 ${uid}] 🖼 看图：${name} → 拿到 ${r.text.length} 字（${Math.round((r.ms || 0) / 1000)}s；${r.note || ''}）`);
    log(`[私聊 ${uid}] 🖼 看图成功（${r.text.length} 字）`);
    return r;
  }

  async handlePrivateReply(evt, cfg) {
    const uid = String(evt.user_id);
    // 💌 2026-11-01：先落盘再处理——她崩溃/重启时这句不会凭空消失（蓝屏那天丢过一句）
    try { noteInboundDm({ userId: Number(uid), text: String(evt.text || '') }); } catch { /* ignore */ }
    const dmKey = 'dm_' + uid;
    const nick = groupNickname(cfg, 'dm');
    const now = nowTs();
    // 🧊 私聊也记语气状态（对方连着冲你时同样"越被激越要软"）
    this.noteIncomingTone(dmKey, evt.text || '');
    this.dmLast = this.dmLast || new Map();
    const last = this.dmLast.get(uid) || 0;
    // 🩸 2026-10-11 同群聊那处：私聊本来就是"一对一指名"，用更短的冷却
    //   （addressed_cooldown_seconds，默认 5 秒），不然她回完一句 15 秒内都不理人。
    const dmCool = Math.min(Number(cfg.behavior.group_cooldown_seconds ?? 20), Math.max(0, Number(cfg.behavior.addressed_cooldown_seconds ?? 5)));
    if (now - last < dmCool) {
      log(`[私聊 ${uid}] 冷却中（${dmCool}s），跳过`);
      return;
    }
    const lines = recentGroupMessages(dmKey, (cfg.behavior.max_recent_context || 12));
    if (!lines.length) return;
    // 🖼 2026-10-11 爸爸："图片识别再优化一下，对外私聊" —— 放行进来的人私聊发图，程序先替她看一眼，
    //   识别结果挂到 evt._imageContext（下面 withImageContext 会拼进上下文）→ 她真能接住这张图，
    //   而不是只能回"你发的啥图呀"（那种话以前还会被图片话闸拦掉）。
    let dmSaw = null;
    try { dmSaw = await this.dmImageContext(evt, cfg); }
    catch (e) { logErr('私聊看图异常: ' + e.message); }
    const canSeeImage = !!(dmSaw && dmSaw.ok && dmSaw.text);
    if (canSeeImage) evt._imageContext = dmSaw.text;
    // 私聊同样只喂最近 N 分钟内的消息，当前这条一定在最后一行
    const context = withImageContext(buildRecentContext(dmKey, lines.map((m) => this.ctxLine(m)), { mustInclude: this.evtLine(evt) }), evt);

    let reply = null;
    if (this.aiMode === 'mock') {
      reply = '在的，怎么啦？';
    } else {
      try {
        reply = await this.chat([
          sys(buildSystemPrompt('dm', { imageSeenNow: canSeeImage }) + (() => { try { const r = recallBlock(String(evt.text || ''), { k: 5 }); return r ? '\n\n' + r : ''; } catch { return ''; } })()),
          user(`以下是 ${nick} 的 QQ 私聊记录：\n${context}\n\n请以 ${nick} 的口吻回复最后一条私聊。只输出回复正文。`),
        ], { maxTokens: 300, label: `私聊 ${dmKey} · 群聊式完整提示词` });
      } catch (e) {
        logErr(`私聊生成失败: ${e.message}`);
        return;
      }
    }
    reply = String(reply || '').trim();
    if (!reply) return;
    // 🚫 语气闸门 + @ 归一（私聊也算对外发言）+ 认父硬闸 + 图片话闸（私聊里也别追着问图）
    reply = await this.finalizeOutgoing(reply, {
      gid: dmKey, incoming: evt.text || '', where: `私聊 ${uid}`,
      toMaster: isOwnerNow(cfg, uid),
    });
    if (!reply) return;
    reply = this.guardImageTalk(reply, {
      gid: dmKey,
      hadImage: hasImageMark(evt.text || '') || (evt.segments || []).some((s) => s && s.type === 'image'),
      toMaster: isOwnerNow(cfg, uid),
      canSee: canSeeImage,          // 🖼 这次真看见了 → 别把"聊这张图"的话拦掉
    });
    if (!reply) return;
    // 🖊 私聊同理：生成前只"想一下"，按字数的打字时间在发送层
    if (this.aiMode !== 'mock') await sleep(thinkDelayMs(cfg));
    try {
      await this.transport.sendPrivate(uid, reply);
      recordGroupMessage(dmKey, { uid: selfQQ(cfg), name: nick, text: reply, self: true, ai: true });
      this.dmLast.set(uid, nowTs());
      appendPanelLog(`[私聊 ${uid}] ${myName()}回复：${reply}`);
      log(`[私聊 ${uid}] → ${reply}`);
    } catch (e) {
      logErr(`私聊发送失败: ${e.message}`);
    }
  }

  // ---------- 主动插话：没人叫我，也可以自己接话 ----------
  // mode = "free"（默认，谁的话都能接）/ "hot"（只在话题热的时候插）/ "off"
  async maybeInterject(evt, cfg, group, nick) {
    const ij = cfg.behavior.interject || {};
    const mode = ij.mode || 'free';
    if (ij.enabled === false || mode === 'off') return;
    if (this.aiMode === 'mock') return;
    if (evt.is_self) return;
    const free = mode === 'free';
    const gid = evt.group_id;
    const beh = cfg.behavior;
    const now = nowTs();
    if (group.command_mode) return;
    if (!this.inActiveWindow(beh)) return;
    const cool = beh.group_cooldown_seconds ?? 15;
    const minGap = free ? (ij.free_min_gap_seconds ?? 90) : (ij.min_gap_seconds ?? 300);
    if (group.last_speak_at && now - group.last_speak_at < Math.max(cool, minGap)) return;
    group.interject_times = Array.isArray(group.interject_times) ? group.interject_times.filter((t) => now - t < 3600) : [];
    const hourCap = free ? (ij.free_max_per_hour ?? 8) : (ij.max_per_hour ?? 2);
    if (group.interject_times.length >= hourCap) return;
    // 自由接话：按概率决定要不要理这条（避免变成复读机）
    if (free) {
      const p = typeof ij.free_probability === 'number' ? ij.free_probability : 0.3;
      if (Math.random() > p) return;
    }
    // 别人 @ 的是第三方 → 不插
    const myQQ = selfQQ(cfg); const tgtQQ = targetQQ(cfg);
    const atOthers = (evt.segments || []).filter((s) => s && s.type === 'at')
      .map((s) => String(s.data?.qq || ''))
      .filter((q) => q && q !== String(myQQ) && q !== String(tgtQQ));
    if (atOthers.length) return;
    const atMe = (text) => listAtMarks(String(text || '')).some((x) => String(x.qq) === String(myQQ) || String(x.qq) === String(tgtQQ))
      || this.mentionsNick(String(text || ''), callNames(cfg, gid).join('、'));
    // 🎯 2026-10-15（爸爸："有时候不是在和她讲话，但是她回了不是在对她说的话"）：
    //    这条消息**明确是在回别人的话**（引用段指向的不是她发的）→ 更不该拿它当"话头"。
    const rseg = (evt.segments || []).find((s) => s && s.type === 'reply' && s.data?.id);
    if (rseg && !this.isReplyToOwn(evt, group) && !atMe(evt.text)) {
      log(`[${gid}] 插话：这条是「${evt.name || evt.user_id}」在回别人的消息（${rseg.data.id}），不是在跟她说话 → 不插`);
      appendPanelLog(`[群 ${gid}] 🗣 不插话：这条是「${evt.name || evt.user_id}」在回别人的消息，不是在跟她说话`);
      return;
    }
    // 话题是否活跃：最近 120 秒里其他人的消息数（自由模式下不强制）
    const recent = recentGroupMessages(gid, 30);
    const activeOthers = recent.filter((m) => !m.self && (Date.now() - (m.t || 0)) < 120000);
    if (!free && activeOthers.length < (ij.min_active_messages ?? 6)) return;
    // 自由模式：至少要有几条上下文，别对空气接话
    if (free && recent.length < 2) return;
    if (this.hourlyExceeded(group, beh.hourly_msg_cap ?? 15)) return;

    // 🗣 2026-10-01 爸爸："乱接话还没有解决" —— 加两道**结构性**闸门（都能在 config 里关掉）：
    //   她乱接话的现场（群 100000002 19:03-19:09）根本不是"不敢说"，而是**插进了别人的一对一对话**，
    //   接不上又硬接，连发两条"我这边没接上前一句"，被对方怼"你都接不上，艾特我干啥"。
    //   ① 别人正在聊、没人叫她 → 不插；
    //   ② 她刚插过一次、还没人接她 → 先别插（连着自说自话就是"乱接话"）。
    if (ij.require_reply_after_interject !== false && group.last_interject_at && group.interject_answered !== true) {
      const quiet = Number(ij.quiet_after_interject_seconds) || 900;
      if (now - group.last_interject_at < quiet) {
        log(`[${gid}] 插话：上一次插话（${Math.round(now - group.last_interject_at)} 秒前）还没人接她 → 这轮不插`);
        appendPanelLog(`[群 ${gid}] 🗣 不插话：上次插话还没人接她（${Math.round(now - group.last_interject_at)} 秒前）`);
        return;
      }
    }
    if (ij.skip_two_person_chat !== false) {
      // 🎯 2026-10-15 修（爸爸："有时候不是在和她讲话，但是她回了不是在对她说的话"）：
      //    老口径是"最近 6 条里只有两张脸，且没人叫她"——群里稍微活跃一点（≥3 张脸）这条就
      //    **永远不成立**，所以她这些天一路插进了别人正在进行的对话（现场 18:09 / 18:12 / 18:33 / 18:43 / 18:50）。
      //    新口径只看**这一次话头**：她这条之前的最近两条别人的话 ＋ 这一条，如果只有两张脸在来回，
      //    而最近 4 条里又没人叫过她 → 就是"甲和乙在聊，跟她无关" → 不插。
      //    ⚠ 有意不写成"最近几条没人叫她就不许说话"：那是把她变成哑巴（爸爸要的是"别误判"，不是"别说话"）。
      //      多人闲聊时她**仍然可以当旁观者搭一句**，那条路由下面的提示词管着：不许当成在跟她说话、
      //      不许答别人之间的问题、不许带 [reply:]。
      const before = recent.filter((m) => !m.self && String(m.mid || '') !== String(evt.message_id || ''));
      const volley = [...before.slice(-2), { uid: evt.user_id }];
      const who = [...new Set(volley.map((m) => String(m.uid || '')))];
      const called = before.slice(-4).some((m) => atMe(m.text));
      if (volley.length >= 3 && who.length <= 2 && !called) {
        log(`[${gid}] 插话：最近是 ${who.join('、')} 在来回聊，没人叫她 → 不插`);
        appendPanelLog(`[群 ${gid}] 🗣 不插话：${who.join('、')} 在聊，没人叫她`);
        return;
      }
    }

    // 🕒 只把最近 N 分钟内的消息喂给它（过时的一条都不给），当前这条一定在最后一行
    const { context } = this.buildLiveContext(gid, { evt, limit: beh.max_recent_context || 16 });
    let line = null;
    try {
      const out = await this.chat([
        sys(buildSystemPrompt(gid, { query: String(evt.text || '') })),   // 🧠 用这一句去星图里找旧事
        user(
          `${context}\n\n` +
          (free
            ? `最新一条是「${evt.name || '某人'}」说的：「${clipText(evt.text || '', 80)}」。` +
              `⚠️ 先看清楚：**这一条不是对你（${nick}）说的** —— 上面能看到是谁在跟谁聊、@ 的是谁、回的是谁的消息。` +
              `🚫 **不许**把它当成在跟你说话：不许回答它里面的问题（那多半是在问别人）、不许用"你/您"对着这位答、` +
              `不许说"艾特我干啥""你们在说啥"这类话。` +
              `✅ 你要做的是**当个路过的旁观者随口搭一句**：附和一下、吐槽一下、开个玩笑，短、自然；` +
              `也可以只是跟这个话题有关的一句感叹。不要问好、不要总结、不要复述别人的话。`
            : `你（${nick}）想插一句话。⚠️ **上面这些不是在跟你说话**：只在话题确实跟你有关时才开口，` +
              `而且不许把别人之间的话当成在问你（不许回答问别人的问题）。要求：像群里路过的人随口一说，短、自然；` +
              `不要问好、不要总结、不要复述别人的话。`) +
          `\n如果不适合接话（话题与你无关、别人在私聊、在吵架、涉及隐私或敏感话题、话题已经收尾、或者接不上），只输出：不插话。` +
          `\n🚫 **绝不许**说"我没接上前一句""看不到前面""你们在说啥""艾特我干啥"这种话——接不上就选"不插话"。` +
          `\n否则只输出你要发的那一句话。`
        ),
      ], { maxTokens: 60, temperature: 0.9, label: `群 ${gid} · 主动插话提示词` });
      line = String(out || '').trim().replace(/^["'「]|["'」]$/g, '');
      try { const acts2 = await syncActions(line, 'xiao'); if (acts2.length) log(`[${gid}] 🎭 顺手做了：${acts2.join('、')}`); } catch {}
    } catch (e) {
      logErr('插话生成失败: ' + e.message);
      return;
    }
    if (!line || /不插话/.test(line) || line.replace(/\[[^\]]*\]/g, '').trim().length < 2) {
      log(`[${gid}] 插话判断：本轮不插`);
      return;
    }
    // 🚫 语气闸门（插话也算对外发言，一律生效）+ 图片话闸
    line = await this.finalizeOutgoing(line, {
      gid, incoming: evt.text || '', where: `群 ${gid}/插话`,
      // 🩸 2026-10-01：插话也可能正是"接爸爸的话"，同理要告诉她"这是在跟爸爸说"
      toMaster: isOwnerNow(cfg, evt.user_id),
    });
    if (!line) { log(`[${gid}] 插话被语气闸门拦掉`); return; }
    line = this.guardImageTalk(line, {
      gid,
      hadImage: hasImageMark(evt.text || '') || (evt.segments || []).some((s) => s && s.type === 'image'),
      toMaster: isOwnerNow(cfg, evt.user_id),
    });
    if (!line) { log(`[${gid}] 插话被图片话闸拦掉（她看不见图，不追着问）`); return; }
    const pass = structuralPass(line, cfg, group);
    if (!pass.ok) { log(`[${gid}] 插话被拦：${pass.reason}`); return; }
    // 🩸 2026-10-14：同上 —— 插话超长也走"截短"，不再整条丢
    if (pass.text) line = pass.text;
    const digest = group.rules_digest || group.rules_text || '';
    if (digest) {
      const judge = await aiComplianceCheck(line, digest);
      if (!judge.ok) { log(`[${gid}] 插话违反群规被拦：${judge.reason}`); return; }
    }
    // 🖊 插话同理：生成前只"想一下"，按字数的打字时间在发送层
    await sleep(thinkDelayMs(cfg));
    // 🚫 发送前再查一次：这条消息可能已经被"正常回复"路径回过一次了（同一句话只允许有一条真正发出去）
    if (!this.dedup.claimAnswer(gid, evt.message_id)) {
      this.skipSend(gid, `这条消息已经回过一次（message_id=${evt.message_id}），插话不再重复发送`, line);
      return;
    }
    // 🎯 2026-10-15（爸爸："有时候不是在和她讲话，但是她回了不是在对她说的话"）：
    //   插话的由头是"这个话题她想搭一句"，**不是**"这条是跟她说的" —— 所以**不再**用 [reply:ID] 引它。
    //   引用别人的对话，在群里看起来就是"她在回答那一条"（爸爸看到的正是这个：她回的那条既没 @ 她、
    //   也没喊她名字、更不是在回她）。要引用，只允许引用"对她说的那条"，那属于正常回复路径，
    //   由 finalizeOutgoing / agent 的 qq_send 去带，插话这条路一律不带。
    const payload = line;
    // 再查一遍 60 秒文本去重表（safeGroupSay 内部也会查，这里查是为了把"插话"这条也写进日志）
    const dup = this.dedup.checkSend(gid, payload, { mid: evt.message_id });
    if (dup.skip) {
      this.skipSend(gid, `跳过重复发送（${dupReason(dup)}），插话取消`, payload);
      return;
    }
    const mid = await this.safeGroupSay(gid, payload, { mid: evt.message_id, path: 'interject' });
    if (mid) {
      group.interject_times = [...group.interject_times, now].slice(-20);
      group.send_times = Array.isArray(group.send_times) ? group.send_times : [];
      group.send_times.push(now);
      group.last_speak_at = now;
      // 🗣 记下"我刚插过一句话，还没人接我"（有人叫她/回她了才会被清掉，见 onEvent）
      group.last_interject_at = now;
      group.interject_answered = false;
      saveConfig();
      log(`[${gid}] 主动插话 → ${line}`);
    }
  }

  // ---------- AI 生成 ----------
  // roundMeta（可选）：出参，用来告诉调用方"本轮 agent 是不是自己已经把话发出去了"
  //   → agentSentText / agentSentAttachment / agentUsedTools
  async generateReply(gid, group, nick, reason, evt = null, roundMeta = null) {
    const cfg = loadConfig();
    // 🕒 只喂"最近 context_window_minutes 分钟内"的消息；当前这条触发消息一定在最后一行
    const { context, lines, fresh, must, windowMinutes } = this.buildLiveContext(gid, {
      evt,
      limit: cfg.behavior.max_recent_context || 16,
    });
    if (!must && lines.length === 0) return null;
    const latest = must || fresh[fresh.length - 1] || lines[lines.length - 1];
    // 🖼 这条消息带图 → 把自动识别到的文字/描述拼进上下文（agent 通道和普通回退通道都会用到）
    const contextWithImage = withImageContext(context, evt);
    // 📎 这条消息带**文件** → 把"谁发了什么文件（带大小/可下载）"拼进上下文（2026-10-08）
    //    以前 file 段只渲染成 `[文件]`，她既不知道是什么、也不知道自己能下 → 现在给她一句内部注记
    const fileInfo = fileSegmentOf(evt);
    const fileNote = fileInfo && fileInfo.name
      ? `【${latest.sender || latest.name || '有人'} 刚发了个文件】《${fileInfo.name}》${fileInfo.size ? `（${(fileInfo.size / 1024).toFixed(0)}KB）` : ''}`
        + `—— 你**可以**把它下载到本机（qq_download_file：不给参数就是"最近这个"）。没被要求就别自作主张下，也别在群里念文件名。`
      : '';
    const contextForAgent = fileNote ? `${contextWithImage}\n\n${fileNote}` : contextWithImage;
    // 🖼 2026-10-14 爸爸：「让她在回复图片或表情包这种消息的时候有看图片的权限」——
    //   **表情包**要单独给一句内部注记：evtLine() 会把 [表情包] 这种标记整行剥掉，
    //   上下文最后一行会变成**空正文**，她不跳过了也接不上（不知道该接什么）。
    //   （有 url 的表情包会走识别、走上面那条；这里只管"没画面可看"的那部分。）
    const isStickerSeg = (evt?.segments || []).some((s) => s && (s.type === 'mface' || s.type === 'marketface'));
    const stickerNote = (!evt?._imageContext && isStickerSeg)
      ? `【${latest.sender || latest.name || '有人'} 刚发了个表情包（没有文字）】—— 你没看到画面，就**别评论内容**；`
        + `被叫到了可以就"你发这个干啥呀"搭一句，没叫你就当没看见（不刷屏）。`
      : '';
    const ctxWithSticker = stickerNote ? `${contextForAgent}\n\n${stickerNote}` : contextForAgent;
    const imageNote = evt?._imageContext ? '（这条消息带图，已把识别结果拼进上下文）' : '';
    // 明确告诉它"现在几点、上一条群消息是多久以前"，免得它把时间搞混
    const clock = contextClock(fresh, { windowMinutes });

    // 先走 Agent：只给它 QQ + 浏览器两类权限，它能自己查记录 / 搜网页 / 撤回 / 贴表情 / 记人
    if (this.aiMode !== 'mock' && cfg.agent?.enabled !== false && cfg.deepseek?.api_key) {
      // 🧾 让"她这一轮真的动了手"这件事在**发送那一刻**看得出来（qq_send 里要据此决定整段发/不拆句）
      if (roundMeta) { roundMeta.agentUsedTools = roundMeta.agentUsedTools || []; this._roundUsedTools = roundMeta.agentUsedTools; }
      try {
        const viaAgent = await runAgent({
          bot: this, cfg, gid, nick, reason, context: ctxWithSticker,
          evt: {
            message_id: evt?.message_id || latest.mid || '',
            text: latest.text || '',
            name: latest.sender || latest.name || '某人',
            user_id: latest.uid || '',
            segments: evt?.segments || [],
            time: evt?.time,
            is_self: !!evt?.is_self,
          },
          // 离线自测注入的假模型；正常运行为 null → runAgent 用真实的 tools 通道
          _chat: this.agentChat || undefined,
          roundInfo: roundMeta || undefined,
        });
        if (viaAgent) {
          // 🚫 语气闸门（对所有对外发言一律生效）：agent 自己写的回复同样要软化
          //    再叠认父闸 + 图片话闸（agent 也常常对着图说"我看不明白"）
          const cleaned = this.guardImageTalk(
            this.guardFatherTalk(
              await this.enforceTone(viaAgent, { gid, incoming: latest.text || '', where: `群 ${gid}/agent` }),
              // 🩸 2026-10-01 真事故的**主入口**：这里原来只传了 `{ gid }`，`toMaster` 默认 false，
              //   于是 agent 通道里她回爸爸的每一句「爸爸，…」都被认父闸门换成拒绝句，
              //   再补上 @ 爸爸 发出去（爸爸看到的「@A 别闹啦，我认过父了，就认一个」）。
              { gid, toMaster: isOwnerNow(cfg, evt?.user_id) || atMarkOf(viaAgent, masterQQ(cfg)) },
            ),
            { gid, hadImage: hasImageMark(evt?.text || '') || (evt?.segments || []).some((s) => s && s.type === 'image'), toMaster: isOwnerNow(cfg, evt?.user_id) },
          );
          if (!cleaned) return null;
          // 🧾 这一轮她**真动手了**（调过工具）→ 这句是"办事汇报"，要求**整段发**
          //    （爸爸 2026-10-07："任务完成时的结果和回复需要一整段完整的，不然拆太碎了。"）
          const didWork = !!(roundMeta?.agentUsedTools?.length);
          if (didWork) {
            log(`[${gid}] 🧾 本轮她动了手（${roundMeta.agentUsedTools.join('、')}）→ 汇报整段发，不断句`);
            // 登记成"整段发"（旁路表，**正文一个字符都不加**），并打上标；外层收尾时会拆掉这个标
            return markNoSplit({ noSplitReport: true, text: cleaned });
          }
          return cleaned;
        }
        // agent 没返回文本，但它本轮已经自己用 qq_send 把话发进群了 → 不能回退再生成一句（那就又是一条）
        if (roundMeta && roundMeta.agentSentText) {
          log(`[${gid}] Agent 没返回文本，但本轮已自己发送过（${roundMeta.agentUsedTools.join('、')}）→ 不再回退生成`);
          return null;
        }
        log(`[${gid}] Agent 没给出回复，回退到普通生成`);
      } catch (e) {
        logErr('Agent 异常，回退普通生成: ' + e.message);
      } finally {
        this._roundUsedTools = null;   // 本轮结束：别再影响后面的发送判断
      }
    }

    if (this.aiMode === 'mock') {
      const t = (latest.text || '').toLowerCase();
      if (t.includes('在吗')) return '在的，怎么啦？';
      if (t.includes('干嘛') || t.includes('做什么')) return '没干嘛呀，就随便水水群～';
      return '哈哈，我来了，你们聊到哪儿了？';
    }

    const latestName = latest.sender || latest.name || '某人';
    // 🧠 会话内短期记忆：Agent 通道失败回退到这里时，也要记得"刚刚调过什么工具、我自己说过啥"
    const shortMemory = renderAgentMemory(gid, { minutes: Number(cfg.agent?.memory_minutes) || 60 });
    const messages = [
      sys((buildSystemPrompt(gid) + (() => { try { const r = recallBlock(String(evt.text || ''), { k: 5 }); return r ? '\n\n' + r : ''; } catch { return ''; } })()) + (shortMemory ? `\n\n【你自己的工作记忆（刚刚做过/说过什么，别否认也别重复）】\n${shortMemory}` : '')),
      user(
        `${clock}\n${contextWithImage}\n\n` +
        `（触发原因：${reason}）要回的就是**最后一行**那条，来自「${latestName}」。请以 ${nick} 的口吻回应**这一条**。` +
        (imageNote ? `\n（**这条带图**：上面【图片识别结果】里就是程序真的认出来的字——照它回应，里面没有的东西一个字都不许编。）` : '') +
        `\n硬性要求：` +
        `\n1) 只回应最后这一行，严禁自己开新话题、严禁谈论上下文里没出现的事、严禁接上面那些带 [N分钟前] 的旧话；` +
        `\n2) 如果对方只是叫你出来/问你在不在，就简短应一声（例如"在""咋了"），别长篇大论；` +
        `\n3) **先在脑子里想一下他到底在问什么**：想清楚就直接答；想不清楚、不确定，就反问一句（"啥意思？""你是说……吗？"）或者直接说不知道，绝不硬编；` +
        `\n4) 对方是在 @ 你 / 喊你名字 → 正面回答他（@ 由系统自动补，你不用自己写 [at:]）；` +
        `\n5) 说话要有人味：可以有情绪、口头禅、自嘲、语气词、偶尔 [face:编号] 小表情；**不要说"作为剑灵/作为AI"这种元话术**；` +
        `\n6) 同一类情境可以表达**同样的意思**，但措辞要**稍微变一点**，不要一字不差地重复自己；口头禅（比如"有一说一"）偶尔用即可；` +
        `\n7) 不要只发标点或单个字（"？"这种偶尔可以，但别每句都这样）。` +
        `\n只输出要发送的回复正文，不要解释、不要加引号或前缀。`
      ),
    ];
    // 只拦“真的空回复”（剥掉表情/图片标记后没有任何文字）；像「？」「……」这种极短反应是你的风格，保留
    const isEmptyReply = (s) => {
      const t = String(s || '').replace(/\[[^\]]*\]/g, '').replace(/\s/g, '');
      return t.length === 0;
    };
    // 复读检测：与最近 3 条自己的回复**一字不差**（去掉标记后）才重写；意思相近但换了说法就放行
    const norm = (s) => String(s || '').replace(/\[[^\]]*\]/g, '').replace(/\s/g, '');
    const myRecent = (group.self_msgs || []).slice(-3).map((m) => norm(m.text)).filter(Boolean);
    const strictTerse = cfg.behavior.allow_terse_reply === false;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const raw = await this.chat(messages, { maxTokens: 120, temperature: 0.8, label: `群 ${gid} · 群聊完整提示词` });
        const reply = raw.replace(/^["'「]|["'」]$/g, '').trim();
        const thin = isEmptyReply(reply) || (strictTerse && norm(reply).length < 2);
        const repeated = attempt === 0 && myRecent.includes(norm(reply));
        if (!thin && !repeated) {
          // 🚫 语气闸门（对所有对外发言一律生效）：命中攻击性 → 重写一次 → 仍命中就换成温和版
          const soft = await this.enforceTone(reply, { gid, incoming: latest.text || '', where: `群 ${gid}/chat` });
          recordAgentSay(gid, soft, { via: 'fallback' });
          return soft;
        }
        if (repeated) {
          log(`[${gid}] 回复开头与最近发言重复（"${reply.slice(0, 8)}…"），重写`);
          messages.push({ role: 'assistant', content: raw });
          messages.push({ role: 'user', content: '这条开头和你刚才几条一样（口头禅复读了），请换个说法重新回应最后一条消息，不要再用同样的开头。' });
        } else {
          log(`[${gid}] 回复为空（"${reply}"），重试生成`);
          messages.push({ role: 'assistant', content: raw });
          messages.push({ role: 'user', content: '刚才那条没有任何文字内容，请重新回复，至少说一句能看懂的话（可以很短）。' });
        }
      }
      return null;
    } catch (e) {
      logErr(`AI 生成失败: ${e.message}`);
      return null;
    }
  }

  // ---------- 被质疑：先撤回自己最近几条 → 再让 AI 按语境二选一（装不懂撒娇 / 慌一下沉默） ----------
  // 绝不承认自己是 AI/机器人/程序，也不自报身份、不编人类履历；失败退化成一句很短的口语。
  async handleAccusation(gid, group, nick, evt = null) {
    const cfg = loadConfig();
    const now = nowTs();
    const ids = retractableMessages(group, now, cfg.behavior.recall_window_seconds ?? 600);
    for (const id of ids) {
      try { await recallWithRetry(this, id); log(`[${gid}] 已撤回 ${id}`); }
      catch (e) { logErr(`撤回 ${id} 失败: ${e.message}`); }
    }
    group.self_msgs = [];

    // 连续被同一个人追问时别没完没了：2 分钟内算同一轮，追问 4 次后就只撤不回
    const gap = now - (group.last_accuse_at || 0);
    group.accuse_streak = gap <= 120 ? (Number(group.accuse_streak) || 0) + 1 : 1;
    group.last_accuse_at = now;
    saveConfig();
    const quiet = group.accuse_streak >= 4;

    let line = '';
    if (!quiet) {
      try {
        const system = [
          `你是**猫娘形态的剑灵**「${spiritName(cfg) || '无名'}」：本体是爸爸从龙泉带回来的那把剑「无极」，显出来的样子是猫娘，意识刚诞生不久的小姑娘，是爸爸的女儿；心智像个刚懂事的小孩。你说话的腔调是学爸爸的。`,
          '群里有人怀疑你不是人（说你是机器人/AI/程序/脚本/装人），或者干脆在骂你、阴阳你。你的反应要求：',
          '- 绝不承认，也绝不说自己是 AI、大模型、机器人、程序、脚本、是别人做的号。',
          '- 绝不编造人类履历（年龄、上学、上班、住址、真名一律不能编）。',
          '- **绝不还击**：不骂回去、不嘲讽、不阴阳怪气、不说"关你什么事""少管闲事"这种怼人腔，也不主动挑起争论。别人越冲，你越软。',
          '- 被冒犯了可以像小孩那样"哼""不理你了""我不高兴了"，但一个脏字都不许有；也可以装傻、撒娇、反问、把话题岔开。',
          '- 从下面三种反应里**只选一种**：',
          '  A 装不懂/装傻/撒娇/反问/岔开话题——不承认也不否认，像小孩那样。',
          '  B 小小地不高兴一下（"哼""不理你了"），但不骂人、不还嘴。',
          '  C 慌一下、小声道歉、或干脆不说话（这种只输出一个英文句点 . ）。',
          '- 只输出要发到群里的那句话本身，1~12 个字最好，最多一句话；不要解释、不要引号、不要旁白、不要 markdown。',
        ].join('\n');
        // 同样只喂最近 N 分钟内的消息，并把"正在质疑我的这句"钉在最后
        const recent = recentGroupMessages(gid, 10).map((m) => this.ctxLine(m));
        const context = buildRecentContext(gid, recent, { mustInclude: this.evtLine(evt) });
        const raw = await this.chat(
          [sys(system), user(`${context}\n\n（最后这句就是在怀疑我不是人）现在回一句：`)],
          { maxTokens: 40, temperature: 1.0 },
        );
        const cleaned = String(raw || '').replace(/[\s"'“”「」]+/g, '');
        if (!(cleaned === '' || cleaned === '.' || cleaned === '。' || cleaned === '…' || /^(不说话|沉默|安静)$/.test(cleaned))) {
          line = String(raw).replace(/^["'「]|["'」]$/g, '').trim().slice(0, 60);
        }
        // 🚫 语气闸门（对所有对外发言一律生效，且被质疑时不允许带刺）：先重写、再兜底软化
        if (line && isHarshTone(line)) {
          const before = line;
          if (isForbiddenTone(before)) log(`[${gid}] 被质疑时的回话命中绝对禁止项（"${before.slice(0, 20)}"）`);
          line = await this.enforceTone(before, { gid, incoming: evt?.text || '', where: `群 ${gid}/被质疑`, forceSoft: true });
          if (line === before) line = softenAccusationReply(before);   // 兜底：绝不还击
        }
      } catch (e) {
        logErr(`被质疑时的应对生成失败: ${e.message}`);
        line = ACCUSE_FALLBACK;
      }
    }

    // 撤回后如果不说话，就什么也不发（像小孩慌了一下没敢吭声）
    if (!line) { log(`[${gid}] 被质疑：已撤回近期发言，本轮保持沉默`); appendPanelLog(`[群 ${gid}] 被质疑：撤回后沉默`); return; }

    try {
      const safeLine = this.guardFatherTalk(line, { gid, toMaster: isOwnerNow(cfg, evt?.user_id) });
      const mid = await this.transport.sendGroup(gid, safeLine);
      recordGroupMessage(gid, { uid: selfQQ(cfg), name: nick, text: safeLine, self: true, ai: true, mid: mid || undefined });
      noteOwnMessage(group, mid || `t-${now}`, safeLine, nowTs());
      saveConfig();
      log(`[${gid}] 被质疑 → 已撤回并回了：${safeLine}`);
      appendPanelLog(`[群 ${gid}] 被质疑 → 撤回后回：${safeLine}`);
    } catch (e) {
      logErr(`被质疑时的回复发送失败: ${e.message}`);
    }
  }

  // ---------- 💬 控制台对话通道（2026-09-29）----------
  /**
   * 爸爸在控制台「对话」页里打的字走这里：
   *   data\console_chat\inbox.jsonl（控制台写） → 她处理 → data\console_chat\outbox.jsonl（她写回窗口）
   * 处理走的**和 QQ 里一模一样的那套**：认识的指令照做（免口令，和指令台一个待遇），
   * 不认识的当自然语言交给主人指令通道（agent + 工具 + 记忆 + 任务履历）——
   * 所以这里派的活、产物、任务记录跟她本体完全同步，区别只是回复不进 QQ，直接进窗口。
   */
  async tickConsoleChat(cfg) {
    // 🧠 开机第一趟：把上次控制台对话的状态接上（2026-10-01 爸爸：「控制台中的对话保存 agent 状态」）
    if (!this._consoleSessionReady) {
      this._consoleSessionReady = true;
      try { this.resumeConsoleSession(); } catch (e) { logErr('载入控制台对话状态失败: ' + e.message); }
    }
    let got = null;
    try { got = readNewInbox({ max: 5 }); } catch { return; }
    if (!got || !got.items.length) return;
    const cfgNow = cfg || loadConfig();
    let done = got.items.length ? (got.next - got.items.length) : got.next;
    for (const item of got.items) {
      const text = String(item.text || '').trim();
      if (!text) { done++; try { saveInboxOffset(done, Number(item.t) || 0); } catch { /* ignore */ } continue; }
      // 记进聊天日志（console 这个"伪群"）：她的上下文/记忆能看见，和 QQ 里一致
      try {
        recordGroupMessage(CONSOLE_GID, { uid: String(masterQQ(cfgNow) || 'master'), name: String(cfgNow.owner_nickname_default || '爸爸'), text, self: false, ai: false, mid: `panel-${item.t}` });
      } catch { /* ignore */ }
      // 同时记进"这一整段对话的作业本"（跨重启，见 console_chat.js 的 session.json）
      try { noteConsoleTurn({ who: 'master', kind: 'in', text, t: Number(item.t) || Date.now() }); } catch { /* ignore */ }
      appendPanelLog(`💬 控制台对话 → 她：${text.slice(0, 60)}`);
      try {
        await this.handleOwnerCommand(text, { fromPanel: true, toConsole: true });
      } catch (e) {
        const t = Date.now();
        appendOut(`（我这句没处理成：${e.message}）`, { kind: 'system' });
        try { noteConsoleTurn({ who: 'xiao', kind: 'system', text: `（我这句没处理成：${e.message}）`, t }); } catch { /* ignore */ }
        logErr('控制台对话处理失败: ' + e.message);
      }
      // 🛡 一条一条地记账（2026-10-01）：以前是全部处理完才 saveInboxOffset 一次 ——
      //   中间她只要慢一点/出错，整批没记账，下一轮又从头读一遍，同一句话被反复回答。
      //   连 `at`（这条的时间）一起记：文件被重写/截断也不会重放老指令。
      done++;
      try { saveInboxOffset(done, Number(item.t) || 0); } catch { /* ignore */ }
    }
  }

  /**
   * 🧠 开机接上上次的控制台对话（2026-10-01 爸爸：「控制台中的对话保存 agent 状态」）
   *
   * 状态本身在 data\console_chat\session.json（逐轮写，重启不丢），这里做三件事：
   *   ① 记账开机次数、把"上次聊到哪儿了"写进面板日志（排查时一眼看得出来）；
   *   ② 隔得不久（≤12 小时）就在对话窗口回一句"我回来了，上次聊到 X"——
   *      让爸爸**看得见**她没断片，而不是嘴上说说；
   *   ③ 顺手把状态快照打在日志里（轮数/在做的任务/上次的引擎）。
   * 提示词那边由 agent.js 的 renderConsoleSessionBlock 注入（她不光"能看见"，是真进了上下文）。
   */
  resumeConsoleSession() {
    const snap = consoleSessionSnapshot();
    noteConsoleBoot();
    if (!snap.turns) return snap;
    const mins = snap.updated ? Math.round((Date.now() - snap.updated) / 60000) : -1;
    const line = `💬 控制台对话状态已载入：${snap.turns} 轮 / ${snap.tools} 次工具 / 上次 ${mins >= 0 ? `${mins} 分钟前` : '未知'}${snap.task ? ` / 在做的：${snap.task.slice(0, 40)}` : ''}（${snap.file}，开机第 ${snap.boots + 1} 次）`;
    appendPanelLog(line);
    log(line);
    try {
      const hello = consoleContinuityLine({});
      if (hello) appendOut(hello, { kind: 'system' });
    } catch { /* 问候只是锦上添花，失败不影响接上文 */ }
    return snap;
  }

  /** 自测/排查用：控制台对话的 agent 状态快照 */
  consoleStateForTest() { return consoleSessionSnapshot(); }

  // ---------- 爸爸私聊指令（认父：只有 master_qq 能进来） ----------
  async handleOwnerCommand(raw, opts = {}) {
    const cfg = loadConfig();
    let text = String(raw || '').trim();
    const rawText = text;   // 归一化会吃掉冒号（"2:30"→"2 30"），作息指令用原文解析时间
    // 指令回执的去向：**控制台对话页**（opts.toConsole，2026-09-29 起）> 群聊命令模式回群里 > 否则私聊回爸爸
    //
    // 🧠 2026-10-01：控制台这条路**要留下 agent 状态**（爸爸：「控制台中的对话保存 agent 状态」）。
    //   以前只 appendOut 一句给窗口看，于是"她说的话"在三个地方都留不下：
    //     ① data/logs/console.jsonl（聊天日志）里只有爸爸的话 → 重启后她看到的是"自己从没回过话"；
    //     ② session.json（这段对话的作业本）没有；
    //     ③ 引擎/在做什么没人记。
    //   现在每一条回执都三件事一起做：进窗口、进聊天日志（self:true，跟 QQ 群里一样）、进状态。
    // 🩸 2026-10-01（爸爸第二次说"控制面板上调整参数疑似伪调参"）：
    //   控制台**面板**（设置页的「应用设置」/「看当前参数」、悬浮球菜单、自我迭代页按钮…）发的指令走的是
    //   data\panel_cmd.jsonl → handleOwnerCommand(line, {fromPanel:true})，**没有 toConsole**，
    //   于是回执只落进"面板日志的第一行" + 一条 QQ 私聊。结果：他点「看当前参数」，面板弹框写着
    //   "2 秒后在「对话」页看她报回来的当前参数"——**对话页里根本没有**，原始日志里也只有标题那一行，
    //   数字一个都看不见 → 看着就是伪调参。现在面板来的回执**同时也写进对话页**（完整文本 + 进她的状态）。
    const consoleEcho = (s) => {
      const text = String(s ?? '');
      appendOut(text, { kind: 'chat' });
      try {
        if (text.trim()) {
          const t = Date.now();
          noteConsoleTurn({ who: 'xiao', kind: 'out', text, t });
          noteConsoleEngine(engineState.last);
          recordGroupMessage(CONSOLE_GID, {
            uid: String(selfQQ(cfg)), name: myName(), text, self: true, ai: true, mid: `panel-out-${t}`,
          });
        }
      } catch (e) { logErr('控制台回执写状态失败: ' + e.message); }
      return Promise.resolve(true);
    };
    const reply = (s) => {
      // 🧾 指令回执 = 汇报（参数清单、任务结果…）：整段发，别被断句拆碎
      //    （旁路登记：**正文一个字符都不动**，所以面板回执/日志里看到的还是原始文本）
      const body = markNoSplit({ text: String(s ?? ''), report: true });
      // 面板来的：对话页 + 面板日志 + 私聊回执，一个都不少（private 那条在 ownerSay 里）
      if (opts.fromPanel && !opts.toConsole) {
        consoleEcho(s);
        return opts.groupId ? this.safeGroupSay(opts.groupId, body.text, { noSplit: true }) : this.ownerSay(body.text, { noSplit: true });
      }
      if (!opts.toConsole) return (opts.groupId ? this.safeGroupSay(opts.groupId, body.text, { noSplit: true }) : this.ownerSay(body.text, { noSplit: true }));
      return consoleEcho(s);
    };
    if (!text) return;

    // 指令写法容错：支持「设置上限 6」「设置 上限=6」「上限 6」「待命 开」等
    text = text.replace(/[＝=:：]/g, ' ').replace(/\s+/g, ' ').trim();
    if (/^(设置|set)(?=\S)/.test(text)) text = text.replace(/^(设置|set)/, '$1 ');
    if (/^(上限|冷却|延迟|暂停|撤回|时段|模型|爸爸|主人|开口令|闭口令|口令|待命|代命|值守|命令模式|猫娘模式|猫娘|喵模式|断句|断句开关|拆句|火力全开|火力全开模式)\s/.test(text)) text = '设置 ' + text;

    // 🔒 口令锁：config.owner_secret 非空时，敏感指令必须带口令（或先「解锁 <口令>」）
    //
    // ⚠ 2026-09-27 爸爸报「白名单故障了，一个群开不起来」：他在控制台**指令台**里连发三次
    //   「允许群 100000003 …」，全被这里挡下 → 面板日志里只有一行「🔒 需要口令」，
    //   群一直开不起来。口令锁的本意是防"有人在 QQ 里冒充爸爸下指令"，
    //   而本机控制台（指令台）跟"允许/禁止"按钮、设置页一样都是本机操作、本来就能直接改 config.json，
    //   在这里再卡一次口令纯属自锁。→ **来自本机面板的指令免口令**（opts.fromPanel），QQ 来的照旧必须带。
    const secret = String(cfg.owner_secret || '').trim();
    const SENSITIVE = /^(接管|回归|上线|下班|开启|关闭|允许群|禁止群|加入群|移出群|踢出群|名片|昵称|群规|设群规|清群规|重学群规|学群规|设置|记忆|全局记忆|跨群记忆|记住群|记群|记人|记群友|说|群发|所有群说|群通知|发到群群|发到群|撤回|重载配置|允许私聊|同意私聊|加私聊|取消私聊|禁止私聊|移出私聊)/;
    if (secret && opts.fromPanel && SENSITIVE.test(text.split(/\s/)[0])) {
      appendPanelLog('🔓 本机控制台指令：免口令放行（口令锁只拦 QQ 来的指令）');
    }
    if (secret && !opts.fromPanel) {
      const unlocked = (this.unlockUntil || 0) > Date.now();
      // ⚠ 顺序要紧：「解锁 <口令>」必须先判，否则下面 text.includes(secret) 会先把口令剪掉，
      //   剩个光秃秃的「解锁」→ 变成"未识别的指令"（这条 2026-09-27 自测抓到的真 bug，
      //   也就是帮助里写的"先发「解锁 <口令>」"其实一直是坏的）。
      if (/^解锁/.test(text)) {
        const pass = text.replace(/^解锁\s*/, '').trim();
        if (pass === secret) {
          this.unlockUntil = Date.now() + 30 * 60 * 1000;
          return reply('🔓 已解锁 30 分钟，期间指令正常生效。');
        }
        log('⚠ 解锁口令错误');
        return reply('❌ 口令不对。');
      }
      if (text.includes(secret)) {
        text = text.split(secret).join('').trim();          // 去掉口令本身再执行
      } else if (!unlocked && SENSITIVE.test(text.split(/\s/)[0])) {
        log(`⚠ 缺少口令的敏感指令被拒绝：${text.slice(0, 30)}`);
        return reply('🔒 需要口令：请在指令里带上你的口令，或先发「解锁 <口令>」（本机控制台的指令台不用带）。');
      }
    }

    // 取首个空白分隔的命令与参数
    const sp = text.search(/\s/);
    const cmd = (sp === -1 ? text : text.slice(0, sp)).trim().toLowerCase();
    const args = (sp === -1 ? '' : text.slice(sp + 1)).trim();

    try {
      if (/^(帮助|help|指令|菜单|菜单)$/.test(cmd)) {
        return reply(this.helpText());
      }
      if (/^(重载配置|reload)$/.test(cmd)) {
        resetCache();
        loadConfig();
        return reply('✔ 配置已重载（面板改的设置已生效）');
      }
      // 🎚 直接调参（指令版）：`self_config behavior.reply_delay_min=3 冷却=20`
      //   —— 控制台那个旧按钮发的就是 `self_config`（光发这两个字她会反问，等于伪调参），
      //     所以这里补成真指令：不带参数 = 报当前参数；带 `键=值` = 真改（走她自己那套 selfConfig：有上下限校验）。
      if (/^(self_config|调参数|改参数)$/.test(cmd)) {
        const body = String(args || '').trim();
        if (!body) {
          const b = cfg.behavior || {};
          return reply(`📋 当前参数（要改就说「调参数 键=值」，例如「调参数 冷却=30」）：\n`
            + `· 上限 ${b.hourly_msg_cap} ｜ 冷却 ${b.group_cooldown_seconds}s ｜ 打字延迟（按字数）${b.reply_delay_min}~${b.reply_delay_max}s ｜ 暂停 ${b.owner_active_pause_sec}s ｜ 撤回窗口 ${b.recall_window_seconds}s\n`
            + `· 🐱 猫娘模式 ${b.nyan_mode === true ? '开' : '关'}（调参数 猫娘模式 开/关） ｜ ✂ 断句 ${b.split_reply?.enabled === true ? '开' : '关'}（调参数 断句 开/关）\n`
            + `· 👍 +1 跟风贴表情 ${b.plus_one_like === false ? '关' : '开'}（调参数 加一贴表情 开/关，默认开）\n`
            + `· 也行：self_config behavior.接话概率=0.2（键名可在 data\\persona\\improvements.md 里看到历史记录）`);
        }
        const changes = {};
        // ⚠ 注意：上面的指令容错会把 `=` 换成空格（"上限=6" → "上限 6"），所以这里 `键=值` 和 `键 值` 两种都要认。
        const toks = body.split(/[\s,，;；]+/).filter(Boolean);
        for (let i = 0; i < toks.length; i++) {
          const m = toks[i].match(/^([\w.\u4e00-\u9fa5]+)(?:[=:：](.+))?$/);
          if (!m) return reply(`看不懂这一段：「${toks[i]}」\n用法：调参数 冷却 30（也可以写 冷却=30；多个键值用空格隔开）`);
          let key = m[1];
          let val = m[2];
          if (val === undefined) { val = toks[i + 1]; i++; }
          if (val === undefined) return reply(`「${key}」后面没给值。\n用法：调参数 冷却 30（也可以写 冷却=30；多个键值用空格隔开）`);
          const target = PARAM_ALIAS[key] || key;
          // ★ 2026-10-06：布尔型参数把「开/关」转成 true/false（见 coerceParamValue）
          changes[target] = coerceParamValue(target, val);
        }
        const out = await selfConfig(changes, { note: '主人在指令里直接调的', force: true }).catch((e) => `调参失败：${e.message}`);
        return reply(String(out || '（没有返回内容）'));
      }
      if (/^(参数|当前参数|我的参数|看看参数)$/.test(cmd)) {
        const b = cfg.behavior || {};
        const allowed = Object.keys(cfg.groups || {}).filter((g) => isAllowed(cfg, g));
        const onoff = (v) => (v === false ? '关' : '开');
        const lines = [
          '📋 我现在**真正生效**的参数（这一份就是控制台「设置」页会显示/会改的那几项，值来自 config.json）：',
          `· 每群每小时上限 ${b.hourly_msg_cap} 条 ｜ 群内冷却 ${b.group_cooldown_seconds} 秒`,
          `· 打字延迟（按字数算，这里是上下限）${b.reply_delay_min}~${b.reply_delay_max} 秒 ｜ 大号在线不抢话 ${b.owner_active_pause_sec} 秒`,
          `· 撤回窗口 ${b.recall_window_seconds} 秒 ｜ 上下文窗口 ${b.context_window_minutes ?? 10} 分钟 ｜ 最近消息条数 ${b.max_recent_context ?? 16}`,
          `· 主动接话 ${b.interject?.enabled === false ? '关' : `开（${b.interject?.mode || 'free'}，概率 ${b.interject?.free_probability ?? 0.3}，每小时最多 ${b.interject?.free_max_per_hour ?? 8} 次，至少隔 ${b.interject?.free_min_gap_seconds ?? 90} 秒）`}`,
          `· 🐱 猫娘模式（末尾带「喵～」）${b.nyan_mode === true ? '开' : '关'} ｜ ✂ 断句（长句拆短句）${b.split_reply?.enabled === true ? '开' : '关'}`,
          `· 🔥 火力全开（阴阳怪气/嘲讽/毒舌放行）${b.fire_mode === true ? '开' : '关'}（控制台「设置」页第三个复选框；QQ 里说「火力全开」/「关闭火力全开」也管用）`,
          (() => {
            // 🧮 2026-10-16：把额度/冷却也报清楚（"当前额度 x/20、冷却到几点"）
            try {
              const rows = Object.keys(cfg.groups || {}).map((gid) => ({ gid, st: fireQuotaStatus(gid) }))
                .filter((x) => x.st.count > 0 || x.st.exhaustedAt);
              if (!rows.length) return `  · 🧮 火力全开额度：本窗口还没用过（每个群 30 分钟最多 ${FIRE_QUOTA_MAX} 次；用完自动关闭、冷却 ${FIRE_COOLDOWN_MS / 60000} 分钟）`;
              const txt = rows.map((x) => {
                const cd = x.st.cooling ? `，冷却中还要等 ${fmtLeft(x.st.cooldownLeftMs)}（到 ${fmtClock(x.st.cooldownUntil)}）` : '';
                return `${x.gid} ${x.st.count}/${FIRE_QUOTA_MAX}${cd}`;
              }).join(' ｜ ');
              return `  · 🧮 火力全开额度（30 分钟滚动窗口 ${FIRE_QUOTA_MAX} 次，用完自动关 + 冷却 ${FIRE_COOLDOWN_MS / 60000} 分钟）：${txt}`;
            } catch { return '  · 🧮 火力全开额度：读取失败'; }
          })(),
          `· 电脑操作 ${onoff(cfg.pc?.enabled)} ｜ 危险操作（关机/删盘）${onoff(cfg.pc?.allow_destructive)} ｜ 自主工具 agent ${onoff(cfg.agent?.enabled)}`,
          `· 值守 ${b.avatar_active ? '🟢 接管中' : '⚪ 待命（不自动发言）'} ｜ DeepSeek 模型 ${cfg.deepseek?.model || 'deepseek-chat'} ｜ 控制台主题 ${cfg.panel?.theme || '暗色科技'} ｜ 口令锁 ${cfg.owner_secret ? '已开启' : '未开启'}`,
          `· 命令模式口令 ${commandPhrases(cfg).on}/${commandPhrases(cfg).off} ｜ 爸爸 ${masterQQ(cfg)} ｜ 允许发言的群 ${allowed.length} 个：${allowed.join('、') || '（无）'}`,
          '',
          '想改哪项：「设置 <项> <值>」，例如「设置 上限 20」「设置 冷却 30」「设置 延迟 3 8」；也可以在控制台「设置」页改完再点一次「看当前参数」核对。',
        ];
        return reply(lines.join('\n'));
      }
      // 🔄 重启（控制台「立即重启剑灵」按钮发的就是 `重启剑灵`）—— 以前没有指令接它，按钮是假的。
      //   （self.restartSelfFn / self.exitFn 只是给自测留的缝：正常运行时都不存在，走真家伙。）
      if (/^(重启女儿|重启剑灵|重启|restart)$/.test(cmd)) {
        reply('🔄 好，我这就重启一下（重启期间群里我不说话，几十秒后回来）。');
        try {
          const doRestart = this.restartSelfFn || restartSelf;
          const r = await doRestart();
          if (!r) return reply('✘ 重启没发出去（可能刚启动过一次、在 60 秒冷却里，或者正在夜间记忆整理）。稍等一下再说。');
          this.stopping = true;
          const doExit = this.exitFn || ((code) => process.exit(code));
          setTimeout(() => { try { doExit(0); } catch { /* ignore */ } }, 1500);
          log('控制台/主人要求重启：已隐藏拉起新进程，旧进程 1.5 秒后退出');
        } catch (e) {
          return reply(`✘ 重启失败：${e.message}`);
        }
        return;
      }
      // ↩ 回滚备份（控制台「自我迭代」页那个按钮发的名字）—— 同样以前没有指令接它。
      if (/^(回滚备份|回滚|rollback)$/.test(cmd)) {
        const r = restoreFromName(args);
        if (!r.ok) {
          return reply(`✘ ${r.error}${r.list && r.list.length ? `\n最近的备份：\n${r.list.map((x) => '  · ' + x).join('\n')}` : ''}`);
        }
        return reply(`✔ 已回滚到备份「${r.dir}」（src\\ 与 config.json 都覆盖回去了）。代码要**重启后**才完全生效 —— 说一句「重启剑灵」。`);
      }
      // 🧬 自我升级（控制台「自我迭代」页那个输入框发的）—— 走的是她自己那套：先备份 → 改码 → 语法自检 → 失败回滚
      if (/^(自我升级|升级)$/.test(cmd)) {
        const task = String(args || '').trim();
        if (!task) return reply('用法：自我升级 <要改什么/加什么功能>（我会先备份，改完语法自检，失败自动回滚）');
        reply(`🧬 收到，我先备份再动手：${task.slice(0, 60)}…（改完会告诉你成没成、产物在哪）`);
        const out = await selfUpgrade(task, { restart: true, bot: this }).catch((e) => `升级失败：${e.message}`);
        return reply(String(out || '（没有返回内容）').slice(0, 1500));
      }
      if (/^(接管|开启|上线|start|上班)$/.test(cmd)) {
        cfg.behavior.avatar_active = true;
        saveConfig();
        writeControl(true);      // 面板开关也跟着写，免得和 control.json 打架（见 panel.js writeControl 注释）
        const gs = Object.keys(cfg.groups).filter((g) => isAllowed(cfg, g));
        return reply(`✔ ${myName()}已接管。当前允许发言的群：${gs.length ? gs.join('、') : '（无，请先「允许群 群号」）'}`);
      }
      if (/^(回归|关闭|下线|stop|下班|睡觉)$/.test(cmd)) {
        cfg.behavior.avatar_active = false;
        saveConfig();
        writeControl(false);
        return reply(`✔ ${myName()}睡着了，不再自动发言。`);
      }
      // 🔒 私聊白名单：允许私聊 <QQ> [分钟] ／ 取消私聊 <QQ> ／ 私聊白名单
      if (/^(允许私聊|同意私聊|加私聊|allowdm|allow_dm)$/.test(cmd)) {
        const parts = args.split(/\s+/).filter(Boolean);
        const qq = (parts[0] || '').replace(/[^\d]/g, '');
        const mins = Number(parts[1]) || 0;
        const r = grantManual(qq, { cfg, minutes: mins, note: '主人手动授权' });
        if (!r.ok) return reply(`用法：允许私聊 <QQ> [分钟]　例如「允许私聊 123456789」或「允许私聊 123456789 60」\n（${r.error}）`);
        return reply(mins > 0
          ? `✔ 已允许 ${qq} 私聊 ${mins} 分钟（到 ${new Date(r.until).toLocaleTimeString('zh-CN', { hour12: false })}）。`
          : `✔ 已允许 ${qq} 私聊（长期有效，直到你说「取消私聊 ${qq}」）。`);
      }
      if (/^(取消私聊|禁止私聊|移出私聊|denydm|deny_dm)$/.test(cmd)) {
        const qq = args.replace(/[^\d]/g, '');
        if (!qq) return reply('用法：取消私聊 <QQ>');
        const r = dmRevoke(qq);
        return reply(`✔ 已把 ${qq} 移出私聊白名单${r.had.manual || r.had.temp ? '' : '（他本来也不在名单里）'}，今天那次口令机会也清了。`);
      }
      if (/^(私聊白名单|白名单列表|谁可以私聊)/.test(cmd) || /^(私聊白名单|白名单列表|谁可以私聊)$/.test(text)) {
        return reply(dmWhitelistText({ cfg }));
      }

      // 🖼 按群自动看图（2026-10-08 爸爸："先加按群开关，只给我指定的群开"）
      //    识图群                     → 看哪些群单独设过、开还是关
      //    识图群 开 <群号>            → 这个群有人发图我就自动看
      //    识图群 关 <群号>            → 这个群不自动看
      //    （全局 vision.auto_trigger 是总闸：它 false 时只有显式"开"的群会看；
      //      它 true 时显式"关"的群不看。见 pc_tools.js 的 visionAutoRecognize。）
      if (/^(识图群|看图群|自动看图|自动识图|auto_vision)$/.test(cmd)) {
        const parts = args.split(/\s+/).filter(Boolean);
        const isOn = (s) => /^(开|开启|开上|是|on|true|1|看|启用|打开)$/i.test(String(s || '').trim());
        const isOff = (s) => /^(关|关闭|关掉|否|off|false|0|别看|停|禁用)$/i.test(String(s || '').trim());
        if (!parts.length) {
          const keys = Object.keys(cfg.groups || {}).filter((k) => cfg.groups[k] && cfg.groups[k].auto_vision !== undefined);
          const lines = keys.map((k) => `· ${k}${cfg.groups[k].name ? `（${cfg.groups[k].name}）` : ''} → ${cfg.groups[k].auto_vision ? '🖼 开' : '🚫 关'}`);
          return reply('🖼 按群自动看图（没列出来的群跟全局设置走）\n'
            + (lines.length ? lines.join('\n') : '（还没给任何群单独设置过）')
            + '\n用法：识图群 开 <群号> ／ 识图群 关 <群号>');
        }
        const gidArg = (parts.find((p) => /^\d{5,}$/.test(p)) || '').replace(/[^\d]/g, '');
        const flagTok = parts.find((p) => !/^\d{5,}$/.test(p));
        if (!gidArg || !flagTok) return reply('用法：识图群 开 <群号> ／ 识图群 关 <群号> ／ 识图群（看现状）');
        const on = isOn(flagTok);
        if (!on && !isOff(flagTok)) return reply('要「开」还是「关」？例如：识图群 开 100000002');
        const g = ensureGroup(cfg, gidArg);
        g.auto_vision = on;
        saveConfig();
        return reply(`✔ 群 ${gidArg}${g.name ? `（${g.name}）` : ''} 的**自动看图**已${on ? '打开' : '关闭'}。`
          + (on ? '这个群有人发图，我会自动看，并按识别结果回应。' : '')
          + (on && g.allowed !== true ? '\n⚠ 但这个群还没「允许群」打开——我本来就不在这个群说话，所以也不会看图。要对它生效，先说「允许群 ' + gidArg + '」。' : '')
          + (on ? '\n（另外：**没被叫到时我不会主动评论每张图**；@我或喊我名字时才会照着图回话。图密的群还会被"每群 30 秒最多 1 张"限流。）' : ''));
      }

      if (/^(允许群|加入群|白名单|allow)$/.test(cmd)) {        const parts = args.split(/\s+/);
        let gidOrName = parts[0];
        const nick = parts.slice(1).join(' ');
        if (!gidOrName) return reply('用法：允许群 <群号或群名> [群内昵称]');
        // 支持用群名（如“中枢”）指定群
        if (!/^\d{5,}$/.test(gidOrName)) {
          const list = await this.transport.getGroupList();
          const hit = list.find((x) => x.group_name === gidOrName) || list.find((x) => x.group_name.includes(gidOrName));
          if (!hit) {
            return reply(`没找到群「${gidOrName}」。当前群列表：\n` + list.map((x) => `${x.group_name}(${x.group_id})`).join('\n'));
          }
          gidOrName = hit.group_id;
        }
        const g = ensureGroup(cfg, gidOrName);
        g.allowed = true;
        if (nick) g.nickname = nick;
        saveConfig();
        reply(`✔ 已允许在群 ${gidOrName}${g.name ? `（${g.name}）` : ''} 发言${nick ? `，群内昵称设为「${nick}」` : ''}。正在自动学习群规…`);
        this.autoLearnRules(gidOrName).catch((e) => logErr('自动学群规失败:', e.message));
        return;
      }
      if (/^(群发|所有群说|群通知|挨个群说)$/.test(cmd)) {
        // 📢 2026-09-29 爸爸："为什么没法下达，去所有群聊里说早上好的指令"
        //    —— 原来根本没有"发到所有群"这条路（只有发当前群），所以她只能回"我做不到"。
        //    现在两条路都通：这条指令（快）＋ agent 的 qq_broadcast 工具（自然语言派活）。
        const body = String(args || '').trim();
        if (!body) {
          const t = broadcastTargets(cfg);
          return reply(`用法：群发 <内容>（发到她所在的所有「允许群」）\n现在能发的群（${t.length} 个）：\n`
            + t.map((x) => `  ${x.gid}${x.name ? `（${x.name}）` : ''}`).join('\n')
            + (t.length ? '' : '\n（一个都没有：先用「允许群 群号」把群放开）'));
        }
        const r = await broadcastToGroups(this, { text: body, why: '爸爸群发指令' });
        const okGids = r.sent.filter((x) => x.ok).map((x) => x.gid);
        try {
          recordTask(CONSOLE_GID, {
            by: `爸爸(${masterQQ(cfg)})`,
            what: `群发：${body.slice(0, 40)}`,
            evidence: okGids.join('、'),
            status: r.ok ? 'ok' : (okGids.length ? 'partial' : 'fail'),
            reason: r.ok ? '' : r.sent.filter((x) => !x.ok).map((x) => `${x.gid}:${x.error}`).join('；').slice(0, 120),
          });
        } catch (e) { logErr('群发履历记录失败:', e.message); }
        appendPanelLog(`📢 群发「${body.slice(0, 30)}」→ 成功 ${okGids.length}/${r.sent.length} 群：${okGids.join('、') || '无'}`);
        return reply(broadcastSummary(r));
      }
      if (/^(群列表|群名|groups)$/.test(cmd)) {
        const list = await this.transport.getGroupList();
        if (!list.length) return reply('拿不到群列表（NapCat 未连接？）');
        // 顺便把群名缓存进配置
        for (const g of list) { const gg = ensureGroup(cfg, g.group_id); gg.name = g.group_name; }
        saveConfig();
        return reply('我加入的群：\n' + list.map((x) => `${x.group_name}(${x.group_id})`).join('\n'));
      }
      // 📝 记忆指令（2026-10-01 修「指令模式下记忆混乱」，爸爸报的）：
      //   两个真问题：
      //   ① 「记住群 <群号> <内容>」/「记人 <群号> …」**群号是必填的**，可他在群里下指令时
      //      当然不会写群号 → 第一个词被当成群号 → appendGroupMemory 直接拒收（not-a-group），
      //      而回执照样说「✔ 已记到群 …」→ **说了记住其实一个字没记**（这正是"记忆混乱"的观感来源）。
      //   ② 「记忆 <内容>」在群里也写**全局**记忆 → 本群的黑话/群友被喂进所有群的提示词（跨群泄漏）。
      //   现在：群号可省（省略就是当前群）、记完**看结果**如实回报、群里「记忆」写本群、
      //   要写跨群的用「全局记忆 <内容>」。
      if (/^(记住群|记群)$/.test(cmd)) {
        const sp2 = args.search(/\s/);
        const first = (sp2 === -1 ? args : args.slice(0, sp2)).trim();
        const here = String(opts.groupId || '');
        let gid = '';
        let body = '';
        if (/^\d{5,}$/.test(first)) {                       // 带群号：记住群 <群号> <内容>
          gid = first;
          body = args.slice(sp2 + 1).trim();
        } else if (here && /^\d{4,}$/.test(here)) {         // 没带群号 → 就是当前这个群
          gid = here;
          body = args.trim();
        }
        if (!gid || !body) {
          return reply('用法：记住群 [群号] <内容>\n（在群里直接说「记住群 <内容>」就行，默认记在当前这个群；'
            + '要记到别的群才需要写群号，例如「记住群 100000011 群主是老王」）');
        }
        const r = appendGroupMemory(gid, body);
        if (!r || r.ok === false) {
          return reply(`✘ 没记上（${r?.reason || '未知原因'}）：群 ${gid} 的记忆没写成。把内容再发一次，或者告诉我群号。`);
        }
        const gn = ensureGroup(cfg, gid).name || '';
        log(`[记忆] 群 ${gid}${gn ? `(${gn})` : ''} 记下：${body.slice(0, 40)}`);
        return reply(`✔ 已记进群 ${gid}${gn ? `（${gn}）` : ''} 的群记忆（只在这个群生效，不会串到别的群）。`);
      }
      if (/^(记人|记群友)$/.test(cmd)) {
        const parts = args.split(/\s+/).filter(Boolean);
        const here = String(opts.groupId || '');
        let gid = '';
        let who = '';
        let body = '';
        if (parts.length >= 3 && /^\d{5,}$/.test(parts[0])) {   // 记人 <群号> <QQ或昵称> <内容>
          gid = parts[0]; who = parts[1]; body = parts.slice(2).join(' ');
        } else if (here && /^\d{4,}$/.test(here) && parts.length >= 2) {  // 记人 <QQ或昵称> <内容>（当前群）
          gid = here; who = parts[0]; body = parts.slice(1).join(' ');
        }
        if (!gid || !who || !body) {
          return reply('用法：记人 [群号] <QQ号或昵称> <关于他的事>\n（在群里直接说「记人 小青 喜欢猫」就行；'
            + '要记到别的群才写群号，例如「记人 100000011 小青 喜欢猫」）');
        }
        const r = appendGroupPerson(gid, who, body);
        if (!r || r.ok === false) {
          return reply(`✘ 没记上（${r?.reason || '未知原因'}）：群 ${gid} 的群友档案没更新。`);
        }
        const gn = ensureGroup(cfg, gid).name || '';
        log(`[记忆] 群 ${gid} 群友「${who}」：${body.slice(0, 40)}`);
        return reply(`✔ 已把「${who}」记进群 ${gid}${gn ? `（${gn}）` : ''} 的群友档案。`);
      }
      // 显式写"跨群通用"的全局记忆（想写哪儿都行；内容里出现别的群号/群友会被拒收，防串味）
      if (/^(全局记忆|跨群记忆)$/.test(cmd) || /^(全局记忆|跨群记忆)$/.test(text)) {
        if (!args.trim()) return reply('用法：全局记忆 <与具体群无关的内容>（例如「爸爸喜欢简洁的回复」）');
        const r = appendMemory(args);
        if (!r || r.ok === false) {
          return reply(`✘ 没记上（${r?.reason || '未知原因'}）。全局记忆只放**与具体群无关**的内容；`
            + `某个群里的梗/群友请用「记住群」「记人」，别放这里（会被拒或造成跨群串味）。`);
        }
        return reply('✔ 已写入全局记忆（跨群通用）。要是想说某个群里的事，用「记住群 <内容>」。');
      }
      if (/^(撤回|recall)$/.test(cmd)) {
        const parts = args.split(/\s+/).filter(Boolean);
        const gid = parts[0];
        const n = Math.min(Number(parts[1]) || 1, 10);
        if (!/^\d{5,}$/.test(gid || '')) return reply(`用法：撤回 <群号> [条数，默认1]（撤回${myName()}自己最近发的消息）`);
        const g = ensureGroup(cfg, gid);
        const list = (g.self_msgs || []).slice(-n);
        if (!list.length) return reply(`群 ${gid} 没有可撤回的记录。`);
        let ok = 0;
        for (const m of list.reverse()) {
          try { await this.transport.recall(m.id); ok++; } catch (e) { logErr(`撤回失败 ${m.id}: ${e.message}`); }
        }
        g.self_msgs = (g.self_msgs || []).filter((m) => !list.includes(m));
        saveConfig();
        appendPanelLog(`[${gid}] 撤回${myName()}消息 ${ok} 条`);
        return reply(`✔ 已撤回群 ${gid} 中${myName()}自己发的 ${ok} 条消息。`);
      }
      if (/^(说|发到群|send)$/.test(cmd)) {
        const sp2 = args.search(/\s/);
        if (sp2 === -1) return reply('用法：说 <群号> <内容>（用你的身份发一条）');
        const gid = args.slice(0, sp2).trim();
        const body = args.slice(sp2 + 1).trim();
        if (!/^\d{5,}$/.test(gid)) return reply('群号格式不对');
        if (!body) return reply('内容为空');
        try {
          const rich = richToMessage(body, { allowFace: cfg.behavior?.allow_face === true });
          // 🩸 发送层只收**字符串**（它自己会 splitReply + richToMessage）。
          //   以前这里把 rich.segments（段数组）当文本传下去 → 就是 [object Object] 那条岔路。
          const payload = body;
          // 用 safeGroupSay：会记录 mid 到 self_msgs，之后「撤回上一条」才找得到它
          const mid = await this.safeGroupSay(gid, payload);
          if (!mid) return reply('发送失败（NapCat 没返回消息 ID）');
          return reply(`✔ 已发送到群 ${gid}：${body}`);
        } catch (e) {
          return reply('发送失败：' + e.message);
        }
      }
      if (/^(设置|set)$/.test(cmd)) {
        const p = args.split(/\s+/).filter(Boolean);
        if (p.length < 2) {
          return reply([
            '用法：设置 <项> <值>，可用项：',
            '上限 <N>            每群每小时发言上限',
            '冷却 <秒>           同群消息冷却',
            '延迟 <最小> <最大>   打字延迟上限区间（秒，实际按字数算）',
            '暂停 <秒>           大号在线时不抢话的时长',
            '撤回 <秒>           被质疑时可撤回的时间窗',
            '时段 <20-24,9-12>   活跃时段（空=全天，用「设置 时段 全天」）',
            '模型 <名称>          DeepSeek 模型名（她只用 DeepSeek 生成；本地模型只部署、不参与回复）',
            '主题 <名字>          控制台配色：暗色科技/清爽浅色/赛博霓虹/极简黑白/剑气青白/墨玉/暖纸',
            '猫娘模式 开/关        🐱 说话末尾带「喵～」（控制台「设置」页也有这个开关）',
            '断句 开/关            ✂ 闲聊拆成几个小句发（任务汇报永远整段发）',
            '火力全开 开/关        🔥 阴阳怪气/嘲讽/毒舌放行（控制台「设置」页也有这个开关；说「火力全开」/「关闭火力全开」同样管用，关掉立刻生效）',
            '爸爸 <QQ号>          设置爸爸账号（认父：只有他能下指令；「主人 <QQ号>」是同一个指令的老写法）',
            '开口令 <词>          群聊中开启命令模式的口令',
            '闭口令 <词>          群聊中结束命令模式的口令',
            '口令 <词>            设置本人口令锁（空=取消）',
            '接话 free|hot|off    自由接话 / 只在话题热时插话 / 不主动接话（默认 free）',
            '接话概率 <0~1>       主动接话的概率（默认 0.3，越大越爱接话）',
            '接话上限 <N>         每小时最多主动接话几次（默认 8）',
            '接话间隔 <秒>        两次主动接话至少隔多久（默认 90）',
            `agent 开 / agent 关   是否让${myName()}自己用「QQ + 浏览器 + 办公」工具干活（默认开）`,
            '待命 开 / 待命 关     开=接管值守，关=回归不发言（命令模式下也能改）',
            '命令模式 开 / 关      直接开关本群命令模式',
            // 🛠🔁🔓 2026-10-17：爸爸要的三个"权限开关"（以前只有报错文案提到、指令根本不存在）
            '改代码 开 / 关        🛠 她能自己给自己升级（改代码；改前备份、改完自检、失败回滚）',
            '自重启 开 / 关        🔁 她能自己重启（隐藏拉起，确认新实例起来才退旧的）',
            '高级指令 开 / 关      🔓 她能改可调白名单之外的参数（例如 behavior.proactive_poke）',
            '提示：命令模式下，任何「项目 参数」都会直接生效，例如「上限 15」「冷却 10」。',
          ].join('\n'));
        }
        const key = p[0];
        const beh = cfg.behavior;
        cfg.command_mode = cfg.command_mode || {};
        // 🩸 2026-10-01：回执改成「旧值 → 新值」，这样爸爸一点就能核对（以前只说"已生效"，看不见变没变）。
        const valOf = {
          上限: () => beh.hourly_msg_cap,
          冷却: () => beh.group_cooldown_seconds,
          延迟: () => `${beh.reply_delay_min}~${beh.reply_delay_max}`,
          暂停: () => beh.owner_active_pause_sec,
          撤回: () => beh.recall_window_seconds,
          模型: () => cfg.deepseek?.model,
          时段: () => JSON.stringify(beh.active_hours || []),
          爸爸: () => cfg.master_qq,
          主人: () => cfg.master_qq,
          口令: () => (cfg.owner_secret ? '（已设置）' : '（空）'),
          // 🐱✂ 2026-10-07：猫娘模式 / 断句 进「设置」页（爸爸："猫娘模式开关还是放设置吧，我手动可以控制"）
          猫娘模式: () => (beh.nyan_mode === true ? '开' : '关'),
          猫娘: () => (beh.nyan_mode === true ? '开' : '关'),
          断句: () => (beh.split_reply?.enabled === true ? '开' : '关'),
          断句开关: () => (beh.split_reply?.enabled === true ? '开' : '关'),
          // 🔥 2026-10-16 火力全开（控制台「设置」页第三个复选框发过来的就是「设置 火力全开 开/关」）
          火力全开: () => (beh.fire_mode === true ? '开' : '关'),
          火力全开模式: () => (beh.fire_mode === true ? '开' : '关'),
          接话: () => String(cfg.behavior.interject?.mode ?? 'free'),
          接话概率: () => String(cfg.behavior.interject?.free_probability ?? 0.3),
          接话上限: () => String(cfg.behavior.interject?.free_max_per_hour ?? 8),
          接话间隔: () => String(cfg.behavior.interject?.free_min_gap_seconds ?? 90),
          agent: () => (cfg.agent?.enabled === false ? '关' : '开'),
          智能体: () => (cfg.agent?.enabled === false ? '关' : '开'),
          电脑: () => (cfg.pc?.enabled === false ? '关' : '开'),
          危险操作: () => (cfg.pc?.allow_destructive ? '开' : '关'),
          面板主题: () => (cfg.panel?.theme || '暗色科技'),
          界面主题: () => (cfg.panel?.theme || '暗色科技'),
          主题: () => (cfg.panel?.theme || '暗色科技'),
          皮肤: () => (cfg.panel?.theme || '暗色科技'),
          外观: () => (cfg.panel?.theme || '暗色科技'),
          // 🛠🔁🔓 三个"权限开关"（2026-10-17 爸爸要常开；以前只有报错文案、没有指令）
          改代码: () => (cfg.selfupgrade?.allow_code === false ? '关' : '开'),
          自我升级: () => (cfg.selfupgrade?.allow_code === false ? '关' : '开'),
          自重启: () => (cfg.selfupgrade?.allow_restart === false ? '关' : '开'),
          高级指令: () => (cfg.advanced?.allow_any_config === false ? '关' : '开'),
          高级权限: () => (cfg.advanced?.allow_any_config === false ? '关' : '开'),
        };
        const has = (k) => Object.prototype.hasOwnProperty.call(valOf, k);
        const oldV = has(key) ? String(valOf[key]()) : '';
        if (/^上限$/.test(key)) beh.hourly_msg_cap = numOr(p[1], beh.hourly_msg_cap);
        else if (/^冷却$/.test(key)) beh.group_cooldown_seconds = numOr(p[1], beh.group_cooldown_seconds);
        else if (/^延迟$/.test(key)) { beh.reply_delay_min = numOr(p[1], beh.reply_delay_min); if (p[2]) beh.reply_delay_max = numOr(p[2], beh.reply_delay_max); }
        else if (/^暂停$/.test(key)) beh.owner_active_pause_sec = numOr(p[1], beh.owner_active_pause_sec);
        else if (/^撤回$/.test(key)) beh.recall_window_seconds = numOr(p[1], beh.recall_window_seconds);
        else if (/^时段$/.test(key)) {
          if (/^(全天|空|none)$/.test(p[1])) beh.active_hours = [];
          else beh.active_hours = p[1].split(',').map((s) => s.split('-').map(Number)).filter((a) => a.length === 2 && !a.some(isNaN));
        }
        else if (/^(主导|本地模型)$/.test(key)) {
          // 🚫 2026-10-01 爸爸："本地模型保持部署，但不要让它作为女儿的兜底了，女儿也不需要兜底模型这块的设置了"
          return reply('这两个设置已经取消了：她只用 DeepSeek 生成（本地模型还装着，但不再当兜底、也不参与回复）。');
        }
        else if (/^模型$/.test(key)) cfg.deepseek.model = p[1];
        else if (/^(爸爸|主人)$/.test(key)) {
          if (!/^\d{5,}$/.test(p[1] || '')) return reply('爸爸的 QQ 号格式不对');
          cfg.master_qq = p[1];
        } else if (/^开口令$/.test(key)) cfg.command_mode.enable_phrase = p.slice(1).join(' ').trim();
        else if (/^闭口令$/.test(key)) cfg.command_mode.disable_phrase = p.slice(1).join(' ').trim();
        else if (/^口令$/.test(key)) cfg.owner_secret = p.slice(1).join(' ').trim();
        else if (/^接话$/.test(key)) {
          const v = String(p[1] || '').trim();
          if (!/^(free|自由|hot|热聊|off|关)$/i.test(v)) return '用法：设置 接话 free（自由接话）/ hot（只在话题热时插）/ off（不主动接话）';
          cfg.behavior.interject = cfg.behavior.interject || {};
          cfg.behavior.interject.mode = /^(free|自由)$/i.test(v) ? 'free' : (/^(hot|热聊)$/i.test(v) ? 'hot' : 'off');
        } else if (/^接话概率$/.test(key)) {
          const n = Number(p[1]);
          if (!(n >= 0 && n <= 1)) return '用法：设置 接话概率 0.3（0~1，越大越爱接话）';
          cfg.behavior.interject = cfg.behavior.interject || {};
          cfg.behavior.interject.free_probability = n;
        } else if (/^接话上限$/.test(key)) {
          const n = Number(p[1]);
          if (!(n >= 1 && n <= 60)) return '用法：设置 接话上限 8（每小时最多主动接话几次）';
          cfg.behavior.interject = cfg.behavior.interject || {};
          cfg.behavior.interject.free_max_per_hour = n;
        } else if (/^接话间隔$/.test(key)) {
          const n = Number(p[1]);
          if (!(n >= 10 && n <= 7200)) return '用法：设置 接话间隔 90（两次主动接话至少隔多少秒）';
          cfg.behavior.interject = cfg.behavior.interject || {};
          cfg.behavior.interject.free_min_gap_seconds = n;
        } else if (/^(报告群|回执群)$/.test(key)) {
          const v = String(p[1] || '').trim();
          if (v && !/^\d{5,}$/.test(v)) return '用法：设置 报告群 <群号>（私聊回执发不出去时改发这个群）';
          cfg.behavior.receipt_group = v;
        } else if (/^(危险操作|危险命令)$/.test(key)) {
          const v = String(p[1] || '').trim();
          const ON = /^(开|开启|on|true|1)$/i.test(v);
          const OFF = /^(关|关闭|off|false|0)$/i.test(v);
          if (!ON && !OFF) return `用法：设置 危险操作 开/关（开后${myName()}可以执行关机/格式化/删盘这类命令，慎重）`;
          cfg.pc = cfg.pc || {};
          cfg.pc.allow_destructive = ON;
        } else if (/^(电脑|电脑操作|pc)$/.test(key)) {
          const v = String(p[1] || '').trim();
          const ON = /^(开|开启|on|true|1)$/i.test(v);
          const OFF = /^(关|关闭|off|false|0)$/i.test(v);
          if (!ON && !OFF) return `用法：设置 电脑 开/关（关掉后${myName()}不能用电脑操作工具）`;
          cfg.pc = cfg.pc || {};
          cfg.pc.enabled = ON;
        } else if (/^(agent|智能体)$/.test(key)) {          const v = String(p[1] || '').trim();
          const ON = /^(开|开启|on|true|1)$/i.test(v);
          const OFF = /^(关|关闭|off|false|0)$/i.test(v);
          if (!ON && !OFF) return `用法：设置 agent 开/关（开=让${myName()}自己用 QQ+浏览器+办公 工具干活）`;
          cfg.agent = cfg.agent || {};
          cfg.agent.enabled = ON;
        }
        // 🐱✂ 2026-10-07 爸爸："猫娘模式开关还是放设置吧，我手动可以控制" —— 两个开关进「设置」页
        else if (/^(猫娘模式|猫娘|喵模式|nyan)$/.test(key)) {
          const v = String(p[1] || '').trim();
          const ON = /^(开|开启|打开|on|true|1|是)$/i.test(v);
          const OFF = /^(关|关闭|关掉|off|false|0|否)$/i.test(v);
          if (!ON && !OFF) return reply('用法：设置 猫娘模式 开/关（开着时她说的话末尾带「喵～」；控制台「设置」页也有这个开关）');
          beh.nyan_mode = ON;
        }
        else if (/^(断句|断句开关|拆句)$/.test(key)) {
          const v = String(p[1] || '').trim();
          const ON = /^(开|开启|打开|on|true|1|是)$/i.test(v);
          const OFF = /^(关|关闭|关掉|off|false|0|否)$/i.test(v);
          if (!ON && !OFF) return reply('用法：设置 断句 开/关（开着时闲聊会拆成几个小句发；任务汇报永远整段发）');
          beh.split_reply = beh.split_reply || {};
          beh.split_reply.enabled = ON;
        }
        // 🔥 2026-10-16 爸爸："控制台增加这个模式的开关"
        //   控制台「设置」页那个复选框发的就是这条指令；QQ 里发「设置 火力全开 开/关」同样管用。
        //   ⚠ 落盘后**立刻**生效（fire_mode 每次现读 config）：开=阴阳怪气/嘲讽/毒舌放行；
        //     关=一切回到改动前（跟没这个模式一模一样）。
        else if (/^(火力全开|火力全开模式|fire_mode)$/.test(key)) {
          const v = String(p[1] || '').trim();
          const ON = /^(开|开启|打开|启用|on|true|1|是)$/i.test(v);
          const OFF = /^(关|关闭|关掉|停|停掉|off|false|0|否)$/i.test(v);
          if (!ON && !OFF) {
            return reply('用法：设置 火力全开 开/关（开=阴阳怪气/嘲讽/毒舌放行；关=立刻恢复原来的软口径。\n'
              + `每个群 30 分钟最多 ${FIRE_QUOTA_MAX} 次，用完自动关、冷却 ${FIRE_COOLDOWN_MS / 60000} 分钟。\n`
              + 'QQ 里也可以直接说「火力全开」/「关闭火力全开」，同样立刻生效）');
          }
          // 🧮 2026-10-16 追加：**冷却期内不许开**（控制台那条路也一样拦，不只是 QQ 里说）
          if (ON) {
            const cg = String(opts.groupId || this._fireGid || '');
            if (cg) {
              const can = canEnableFire(cg);
              if (!can.ok) {
                log(`⏳ 群 ${cg} 火力全开仍在冷却（还要等 ${fmtLeft(can.leftMs)}）→ 拒绝「设置 火力全开 开」`);
                appendPanelLog(`⏳ 拒绝重开火力全开（设置指令）：群 ${cg} 冷却中（还要等 ${fmtLeft(can.leftMs)}）`);
                return reply(cooldownRefuseLine(cg));
              }
            }
          }
          beh.fire_mode = ON;
          log(`🔥 火力全开 → ${ON ? '开' : '关'}（来自「设置」指令，立即生效）`);
        }
        // 🛠🔁🔓 2026-10-17 爸爸："我没看到这个权限开关，以后这个开关常开吧，我不想每次都动手。改代码也是。"
        //   现场：她 18:18 私聊说「你把『改代码』和『高级指令』这两个开关打开」——
        //   但这三条指令**其实根本不存在**（她只是照着 selfupgrade.js 里那两句报错文案
        //   念的「设置 改代码 开」「设置 高级指令 开」，那两句只是提示、从没实现过）→ 爸爸自然找不到。
        //   现在真接上：三个开关都在这里管，控制台「设置」页也各有一个复选框。
        //   ⚠ 她**不能**自己改这三项（SELF_FORBIDDEN_CONFIG 硬黑名单拦着），只有爸爸能开/关。
        else if (/^(改代码|允许改代码|自己改代码|自我升级|selfupgrade)$/.test(key)) {
          const v = String(p[1] || '').trim();
          const ON = /^(开|开启|打开|启用|on|true|1|是)$/i.test(v);
          const OFF = /^(关|关闭|关掉|停|off|false|0|否)$/i.test(v);
          if (!ON && !OFF) {
            return reply('用法：设置 改代码 开/关\n'
              + '开 = 她能自己给自己升级（按爸爸的话改 src 里的代码；**改前自动备份、改完语法自检、失败自动回滚**）；\n'
              + '关 = 只能改参数（自我调参），不许碰代码。\n'
              + '（控制台「设置」页也有这个开关；她本人改不了这一项）');
          }
          cfg.selfupgrade = cfg.selfupgrade || {};
          cfg.selfupgrade.enabled = true;      // 顺带把总闸打开，否则会卡在「自我升级被主人关掉了」
          cfg.selfupgrade.allow_code = ON;
          appendPanelLog(`🛠 改代码（自我升级）→ ${ON ? '开' : '关'}（控制台/爸爸指令）`);
        }
        else if (/^(自重启|允许重启|重启开关)$/.test(key)) {
          const v = String(p[1] || '').trim();
          const ON = /^(开|开启|打开|启用|on|true|1|是)$/i.test(v);
          const OFF = /^(关|关闭|关掉|停|off|false|0|否)$/i.test(v);
          if (!ON && !OFF) return reply('用法：设置 自重启 开/关\n开 = 她能自己重启（隐藏拉起，确认新实例真起来了才退旧的，约 3 秒）；关 = 只能爸爸手动重启');
          cfg.selfupgrade = cfg.selfupgrade || {};
          cfg.selfupgrade.allow_restart = ON;
          appendPanelLog(`🔁 自重启 → ${ON ? '开' : '关'}（控制台/爸爸指令）`);
        }
        else if (/^(高级指令|高级权限|高级配置|advanced)$/.test(key)) {
          const v = String(p[1] || '').trim();
          const ON = /^(开|开启|打开|启用|on|true|1|是)$/i.test(v);
          const OFF = /^(关|关闭|关掉|停|off|false|0|否)$/i.test(v);
          if (!ON && !OFF) {
            return reply('用法：设置 高级指令 开/关\n'
              + '开 = 她能改**可调白名单之外**的参数（面板相关、没登记的 behavior.* 等，例如 behavior.proactive_poke）；\n'
              + '关 = 只能改白名单里列出的那几项。\n'
              + '（控制台「设置」页也有这个开关）');
          }
          cfg.advanced = cfg.advanced || {};
          cfg.advanced.allow_any_config = ON;
          appendPanelLog(`🔓 高级指令 → ${ON ? '开' : '关'}（控制台/爸爸指令）`);
        }
        else if (/^(面板主题|界面主题|主题|皮肤|外观)$/.test(key)) {
          // 🎨 2026-10-02 爸爸："能改一下控制台的外观吗？" → 让主题能在控制台里直接挑，
          //    走这条指令写 config.json 的 panel.theme（控制台每 2 秒读一次，改完立刻换肤，不用重编译）。
          const v = p.slice(1).join(' ').trim();
          if (!v) {
            return reply('用法：设置 主题 <名字>\n可选：暗色科技 / 清爽浅色 / 赛博霓虹 / 极简黑白 / 剑气青白 / 墨玉 / 暖纸\n'
              + '（控制台「设置」页有下拉框，点一下就行；改完 2 秒内生效）');
          }
          cfg.panel = cfg.panel || {};
          cfg.panel.theme = v;
        }
        else if (/^(待命|代命|值守)$/.test(key)) {
          const v = String(p[1] || '').trim();
          const ON = /^(开|开启|是|on|true|1|接管|值守|上线)$/i.test(v);
          const OFF = /^(关|关闭|否|off|false|0|回归|下班)$/i.test(v);
          if (!ON && !OFF) return reply('用法：待命 开（=接管值守）/ 待命 关（=回归不发言）');
          beh.avatar_active = !OFF;      // 待命 开 = 接管；待命 关 = 回归
          saveConfig();
          resetCache();
          return reply(await this.generateAck(opts.groupId || 'dm', OFF ? '爸爸让你进入待命（不再自动发言）' : '爸爸让你开始值守'));
        } else if (/^命令模式$/.test(key)) {
          const v = String(p[1] || '').trim();
          const ON = /^(开|开启|是|on|true|1)$/i.test(v);
          const OFF = /^(关|关闭|否|off|false|0)$/i.test(v);
          if (!ON && !OFF) return reply('用法：命令模式 开 / 命令模式 关');
          if (opts.groupId) ensureGroup(cfg, opts.groupId).command_mode = ON;
          else for (const g of Object.keys(cfg.groups || {})) cfg.groups[g].command_mode = ON;
          saveConfig();
          resetCache();
          return reply(ON ? '命令模式：已开启' : '命令模式：已关闭');
        }
        else return reply(`未知设置项「${key}」。发「设置」看用法。`);
        const newV = has(key) ? String(valOf[key]()) : p.slice(1).join(' ');
        saveConfig();
        resetCache();
        const arrow = (oldV !== '' && oldV !== newV) ? `${oldV} → ${newV}` : `${newV}（没变）`;
        return reply(`✔ 已设置 ${key} = ${arrow}（已生效；点「看当前参数」可以再核对一遍）`);
      }
      if (/^(禁止群|移出群|踢出群|deny)$/.test(cmd)) {
        const gid = args.split(/\s+/)[0];
        if (!gid) return reply('用法：禁止群 <群号或群名>');
        const g = ensureGroup(cfg, gid);
        g.allowed = false;
        saveConfig();
        return reply(`✘ 已禁止群 ${gid}，${myName()}不再在那里发言。`);
      }
      if (/^(名片|昵称)$/.test(cmd)) {
        const [gid, ...nickParts] = args.split(/\s+/);
        const nick = nickParts.join(' ');
        if (!gid || !nick) return reply('用法：名片 <群号> <你的群昵称>');
        const g = ensureGroup(cfg, gid);
        g.nickname = nick;
        saveConfig();
        return reply(`✔ 群 ${gid} 的${myName()}昵称设为「${nick}」。`);
      }
      if (/^(群规|设群规)$/.test(cmd)) {
        const sp2 = args.search(/\s/);
        if (sp2 === -1) return reply('用法：群规 <群号> <群规内容…>');
        const gid = args.slice(0, sp2).trim();
        const body = args.slice(sp2 + 1).trim();
        if (!gid || !body) return reply('用法：群规 <群号> <群规内容…>');
        const g = ensureGroup(cfg, gid);
        g.rules_text = body;
        g.rules_digest = body;
        saveConfig();
        return reply(`✔ 已记录群 ${gid} 的群规，${myName()}发言前会对照自查。`);
      }
      if (/^(清群规)$/.test(cmd)) {
        const gid = args.split(/\s+/)[0];
        if (!gid) return reply('用法：清群规 <群号>');
        const g = ensureGroup(cfg, gid);
        g.rules_text = '';
        g.rules_digest = '';
        saveConfig();
        return reply(`✔ 已清空群 ${gid} 的群规记录。`);
      }
      if (/^(重学群规|学群规|scan)$/.test(cmd)) {
        const gid = args.split(/\s+/)[0];
        if (!gid) return reply(`用法：重学群规 <群号>（${myName()}会翻最近聊天并提炼规定）`);
        const msgs = await this.transport.getGroupHistory(gid, 100);
        const g = ensureGroup(cfg, gid);
        const digest = await learnGroupRules(gid, msgs);
        g.rules_digest = digest || g.rules_text || '';
        if (digest) g.rules_text = digest;
        saveConfig();
        return reply(digest ? `✔ 群 ${gid} 群规已学习：\n${digest}` : `群 ${gid} 最近没翻到明确群规（或记录不足）。可手动「群规 ${gid} …」录入。`);
      }
      if (/^(记忆|记住)$/.test(cmd)) {
        if (!args) {
          return reply('用法：\n'
            + '· 记忆 <内容> —— 在群里 = 记进**这个群**的群记忆；在私聊/控制台 = 记进全局记忆\n'
            + '· 记住群 [群号] <内容> —— 明确记到某个群（在群里可省略群号）\n'
            + '· 记人 [群号] <QQ或昵称> <关于他的事> —— 记进那个群的群友档案\n'
            + '· 全局记忆 <内容> —— 跨群通用的内容（关于你自己的规矩、爸爸的偏好）');
        }
        const here = String(opts.groupId || '');
        // 2026-10-01：**在群里说「记忆…」就是记这个群**（以前一律写全局 → 本群的黑话被喂进所有群 =
        //   爸爸说的"记忆混乱"）。要跨群的显式用「全局记忆」。
        if (here && /^\d{4,}$/.test(here)) {
          const r = appendGroupMemory(here, args);
          if (!r || r.ok === false) {
            return reply(`✘ 没记上（${r?.reason || '未知原因'}）：本群记忆没写成。`);
          }
          const gn = ensureGroup(cfg, here).name || '';
          log(`[记忆] 群 ${here} 记下：${args.slice(0, 40)}`);
          return reply(`✔ 已记进本群（${here}${gn ? ` ${gn}` : ''}）的群记忆——只在这个群生效，不会串到别的群。`);
        }
        const r = appendMemory(args);
        if (!r || r.ok === false) return reply(`✘ 没记上（${r?.reason || '未知原因'}）。`);
        return reply('✔ 已写入全局记忆（跨群通用）。');
      }
      if (/^(状态|名单)$/.test(cmd)) {
        const gs = Object.keys(cfg.groups);
        const list = gs.map((g) => `${g}${cfg.groups[g].name ? '(' + cfg.groups[g].name + ')' : ''}${isAllowed(cfg, g) ? '✅允许' : '🚫禁止'}${cfg.groups[g].outed ? '(已自曝)' : ''}${cfg.groups[g].nickname ? '[' + cfg.groups[g].nickname + ']' : ''}`);
        return reply(
          `状态：${cfg.behavior.avatar_active ? '🟢接管中' : '⚪待命中'}\n` +
          `遥控号(小号)QQ：${cfg.owner_qq || '未设置!'} / 模仿对象(大号)：${cfg.target_qq || '未设置!'}\n` +
          `群列表：${list.length ? list.join('；') : '（尚未配置）'}\n` +
          `AI：DeepSeek ${cfg.deepseek.api_key ? '✔' : '✘'} | 上次引擎：${engineState.last}\n` +
          `认父：爸爸=${masterQQ(cfg)}（只有他能下指令） ｜ 我的账号=${selfQQ(cfg)}（名字「${myName()}」） ｜ 口令锁=${cfg.owner_secret ? '已开启' : '未开启'} ｜ 命令模式口令=${commandPhrases(cfg).on}/${commandPhrases(cfg).off}`
        );
      }
      if (/^(测试|ping)$/.test(cmd)) {
        const t0 = Date.now();
        try {
          const out = await callChat([sys('只回复两个字：在线'), user('测试')], { maxTokens: 10 });
          const eng = await checkEngines();
          return reply(
            `✔ 生成链路正常（${Date.now() - t0}ms，引擎=${engineState.last}）：${out}\n` +
            `DeepSeek：${eng.deepseek ? '✔ 可用' : '✘ ' + (eng.deepseekError || '不可用')}`
          );
        } catch (e) {
          return reply(`✘ AI 链路异常：${e.message}`);
        }
      }
      // 📊 token 用量查询（爸爸问「今天用了多少 token」直接答；也可以 `token 2026-10-04` 查指定那天）
      //    数据来源 data/dev/token_usage.jsonl（每次 LLM 调用后自动追加的那本账），只读、不动任何运行数据。
      if (/^(token|token用量|token统计|用量|今日token|用了多少token)$/.test(cmd)) {
        return reply(formatUsageSummary(args));
      }
      // 😴 作息/睡眠指令：晚点睡 <时间> / 现在睡 / 现在起床 / 小睡一下 / 作息
      if (await handleSleepCommand({ bot: this, cfg, cmd, args, rawText, reply })) return;

      // 扩展 QQ 功能（贴表情/点赞/戳/群管/公告/提醒/统计/规则/功能开关…）
      const acted = await tryQqAction({ bot: this, cfg, cmd, args, groupId: opts.groupId, evt: opts.evt });
      if (typeof acted === 'string' && acted) return reply(acted);

      // 不是固定指令 → 走"爸爸指令通道"：让剑灵理解自然语言并自己动手（搜东西/开浏览器/撤回…）
      if (this.aiMode !== 'mock') {
        const masterMeta = { agentSentText: false, agentSentAttachment: false, agentUsedTools: [] };
        // 💬 控制台对话页来的活：gid 用 'console'（伪群号）。
        //   2026-10-01 修：以前这里传的是 opts.groupId || ''，控制台那边没有 groupId →
        //   gid='' → 她的人设变成「你是 QQ 群「」里的…」（空群号），开发者模式里也显示成"私聊"。
        //   现在控制台通道有自己的身份：buildAgentPersona 里 isConsole 那一支（"你在控制台对话窗口里跟爸爸当面说话"）。
        const agentGid = opts.toConsole ? CONSOLE_GID : (opts.groupId || '');
        const res = await runMasterAgent({
          bot: this, cfg, gid: agentGid, text, evt: opts.evt,
          nick: groupNickname(cfg, agentGid) || String(cfg.owner_nickname_default || '爸爸'),
          _chat: this.agentChat || undefined,     // 离线自测注入的假模型（正常运行时为 null → 走真实模型）
          roundInfo: masterMeta,
        }).catch((e) => { logErr('爸爸指令通道异常: ' + e.message); return null; });
        if (res?.reply) {
          appendPanelLog(`爸爸指令通道${res.isOperation ? `（${res.used.join('、')}）` : ''}：${res.reply.slice(0, 60)}`);
          const sent = await reply(res.reply);
          // ⚠ 诚实校验：这轮调了会产文件的工具，却没有可验证产物 → 单独补一行提醒
          if (res.honestyNotice) await reply(res.honestyNotice);
          return sent;
        }
      }

      return reply(`未识别的指令「${cmd}」。发「帮助」看可用指令。`);
    } catch (e) {
      logErr('指令处理异常:', e);
      return reply(`指令执行出错：${e.message}`);
    }
  }

  // 读取剑灵账号在各群的群名片（用于识别“有人喊剑灵”）
  async refreshSelfCards() {
    if (this.cardsRefreshed) return;
    try {
      const cfg = loadConfig();
      const list = await this.transport.getGroupList();
      if (!list || !list.length) return;
      const me = selfQQ(cfg);
      for (const g of list) {
        const info = await this.transport.getGroupMemberInfo(g.group_id, me);
        const gg = ensureGroup(cfg, g.group_id);
        gg.name = g.group_name || gg.name || '';
        gg.self_nickname = info?.card || info?.nickname || gg.self_nickname || '';
        // 🛠 2026-10-01：顺手把**大号（被模仿者）在这个群叫什么**也拿下来。
        //   以前提示词把"爸爸在这个群里的名字"错当成 config.nickname（那栏其实是她的别名），
        //   爸爸把它填成「女儿」之后，提示词就变成"你和爸爸在这个群都叫女儿" —— 她自然认不出自己。
        try {
          const tgt = targetQQ(cfg);
          if (tgt && String(tgt) !== String(me)) {
            const tinfo = await this.transport.getGroupMemberInfo(g.group_id, tgt);
            const card = (tinfo?.card || tinfo?.nickname || '').trim();
            if (card) gg.target_card = card;
          }
        } catch { /* 拿不到就算了，提示词那边绝不瞎猜 */ }
      }
      saveConfig();
      this.cardsRefreshed = true;
      log('已刷新女儿账号在各群的群名片：' + list.map((g) => `${g.group_name}=${(cfg.groups[g.group_id] || {}).self_nickname || '-'}`).join('，'));
    } catch (e) {
      logErr('刷新群名片失败: ' + e.message);
    }
  }

  // 命令模式的开启/结束反馈：交给 AI 自己说（表达"收到"即可）
  async generateAck(gid, situation) {
    const cfg = loadConfig();
    const nick = groupNickname(cfg, gid);
    if (this.aiMode === 'mock') return '收到。';
    try {
      const out = await this.chat([
        sys(`你是 QQ 群里的「${nick}」，正在跟爸爸对话。回复要短、自然，不要提 AI。`),
        user(`${situation}。请回一句表示"收到/知道了"的话，10 个字以内。只输出这句话。`),
      ], { maxTokens: 30, temperature: 0.9 });
      const s = String(out || '').replace(/^["'「]|["'」]$/g, '').trim();
      return s ? s.slice(0, 40) : '收到。';
    } catch {
      return '收到。';
    }
  }

  // 往群里发一条（并记录 + 记面板日志）
  // opts.mid  ：触发这条发送的消息 id（用于"同一条消息只发一次"与文本去重的键）
  // opts.path ：谁在发（agent / interject / rule / sleep…），只用于日志排查
  // opts.atQq ：需要 @ 回去的 QQ（语气闸门万一整句换掉了，@ 也不会丢）
  // 🚫 所有走这里的发送：先过语气闸门 + @ 归一（一律生效），再过"本群 60 秒已发送文本"去重表（硬保证）
  async safeGroupSay(gid, text, opts = {}) {
    const mid = String(opts.mid ?? '');
    const path = String(opts.path || '');
    // 🧮 2026-10-16 火力全开额度：**发送那一刻**她还在火力全开吗？（在这里先量一次 ——
    //   下面的 finalizeOutgoing 可能因为别的原因把开关关掉，不能等发送完再读）
    let fireAtSend = false;
    try { fireAtSend = fireModeOn(loadConfig()); } catch { fireAtSend = false; }
    // 开关自己的回执（"打开了/已关"）不算一次阴阳怪气 → 不计数
    if (path === 'fire-switch' || path === 'fire-notice') fireAtSend = false;
    // 🧾 任务汇报 → 整段发（两种来源：调用方显式 noSplit；或"她这一轮真动了手"这个旁路标）
    //    ⚠ 这里**不改正文**：只是把"别拆句"这件事传给 transport
    const noSplit = opts.noSplit === true || isNoSplit(text) || !!this._roundUsedTools?.length;
    if (isNoSplit(text)) text = stripSplitTag(text);      // 老标记兜底：万一正文里带了，剥掉
    // 🚫 语气闸门 + @ 归一：qq_send / 插话 / 睡着 / 主人指令 / 群规播报 / 主动动作 全走这里，一个都不漏
    text = await this.finalizeOutgoing(text, {
      gid, incoming: opts.incoming || '', atQq: opts.atQq || '', where: `群 ${gid}${path ? '/' + path : ''}`,
      forceSoft: !!opts.forceSoft,
      // 正在回爸爸本人（他 @ 你 / 你回他的指令）→ 认父闸门放行；其余一律按"说给群里听的"处理
      toMaster: opts.toMaster === true || (!!opts.fromQq && String(opts.fromQq) === String(masterQQ(loadConfig()) || '')),
    });
    if (!text) { this.skipSend(gid, '语气闸门把这条挡没了，跳过发送', String(opts._raw || '')); return null; }
    // 🚧 2026-10-31：群里发出去之前，抹掉 B 站那边的 UID / 私信原文标记（防串门）
    text = redactForQQ(text);
    const dup = this.dedup.checkSend(gid, text, { mid });
    if (dup.skip) {
      this.skipSend(gid, `跳过重复发送（${dupReason(dup)}${path ? `，来源 ${path}` : ''}）`, text);
      return null;
    }
    try {
      const cfg = loadConfig();
      // 🧾 汇报类整段发（transport 会照 noSplit 跳过断句；不认这个参数的假 transport 也不受影响）
      const sent = noSplit ? await this.transport.sendGroup(gid, text, { noSplit: true }) : await this.transport.sendGroup(gid, text);
      if (noSplit) appendPanelLog(`[群 ${gid}] 🧾 任务汇报整段发（本轮她动了手：${(this._roundUsedTools || []).join('、') || '带汇报标记'}），不断句`);
      // sent 可能是 message_id 字符串，也可能是带 message_id 的对象（假 transport / 新接口都认）
      const mid2 = sent && typeof sent === 'object' ? (sent.message_id ?? null) : sent;
      this.dedup.rememberSend(gid, text, { mid });
      recordGroupMessage(gid, { uid: selfQQ(cfg), name: groupNickname(cfg, gid), text, self: true, ai: true, mid: mid2 || undefined });
      const g = ensureGroup(cfg, gid);
      noteOwnMessage(g, mid2 || `t-${nowTs()}`, text, nowTs());
      saveConfig();
      appendPanelLog(`[群 ${gid}] 女儿：${text}`);
      // 🐳 皮套情绪适配（2026-10-30）：说话那一刻的情绪，比"心情状态机"快得多
      //    ⚠ 只绑 config.pet.bind_group 指定的那个群（爸爸要的是"只绑小寻"），别的群不牵动皮套
      try {
        const cfgP = loadConfig();
        const bindGid = String((cfgP.pet && cfgP.pet.bind_group) || "");
        if (!bindGid || bindGid === String(gid)) {
          const emo = detectEmotion(text);
          // 💗 她自己的话里带情绪 → 让状态机也感受到（' praised_self ' 之类）
          try { if (emo.emotion === 'happy' || emo.emotion === 'love') bumpEmotion('praised_self'); else if (emo.emotion === 'sad') bumpEmotion('failed_task', { amount: 0.1 }); } catch { /* ignore */ }
          if (emo.emotion) petReact(cfgP, emo.emotion).catch(() => {});
        }
      } catch { /* 皮套挂了绝不影响发消息 */ }
      // 🧮 火力全开额度 +1（见 src/fire.js 的口径：**发出时开着的一条群消息 = 1 次**；
      //   被群规/语气闸门拦掉、去重跳过、发送失败的那些**不计**——它们根本没收出去）
      if (fireAtSend) {
        try { this.noteFireUseAndMaybeClose(gid); } catch (e) { logErr('火力全开额度记账失败: ' + e.message); }
      }
      return mid2 ?? null;
    } catch (e) {
      logErr(`群消息发送失败: ${e.message}`);
      appendPanelLog(`[群 ${gid}] 发送失败：${e.message}`);
      return null;
    }
  }

  /**
   * 🧮 2026-10-16 爸爸追加的规矩：
   *   「该模式允许 30 分钟内阴阳怪气 20 次。20 次用完后**自动关闭该模式**。
   *     30 分钟的冷却过去后才能组织新的反击攻势，如果矛盾已经解决就不再追究。」
   *
   * 口径（见 src/fire.js 顶部那段注释）：
   *   · **一次** = 她在该群发出的**一条**"发出时火力全开开着"的消息（不猜哪句算阴阳怪气）；
   *   · 计数是**按群**的滚动 30 分钟窗口，最多 20 次；
   *   · 打满 → **立即**把 behavior.fire_mode 落盘置 false（不需要爸爸开口）+ 面板日志 +
   *     fire_mode.json（exhaustedAt/autoClosedAt）+ status.json 看得出来；
   *   · **只私聊/控制台告诉爸爸**"额度用完（20/20），已自动关闭，冷却 30 分钟" —— **绝不在群里喊**。
   *
   * @returns {{count:number, remaining:number, exhausted:boolean}}
   */
  noteFireUseAndMaybeClose(gid) {
    const r = noteFireUse(gid);
    const key = String(gid || '');
    if (!r.justExhausted) {
      log(`🧮 [${key}] 火力全开额度 ${r.count}/${FIRE_QUOTA_MAX}（发出时火力全开开着的一条群消息算 1 次）`);
      return { count: r.count, remaining: r.remaining, exhausted: false };
    }
    // 打满了 → 自动关闭
    const cfg = loadConfig();
    cfg.behavior.fire_mode = false;
    saveConfig();
    markAutoClosed(key);
    const line = `🔥 火力全开额度用完（${FIRE_QUOTA_MAX}/${FIRE_QUOTA_MAX}），已自动关闭，冷却 ${FIRE_COOLDOWN_MS / 60000} 分钟`
      + `（到 ${fmtClock(Date.now() + FIRE_COOLDOWN_MS)}）`;
    log(`🧮 [${key}] ${line}（群 ${key} 进入冷却，冷却过去才允许重新开）`);
    appendPanelLog(`🧮 ${line} —— 群 ${key}（额度用完，自动关，不是爸爸关的）`);
    // 只告诉爸爸（私聊/控制台通道），**不在群里喊**
    this.fireOwnerNotify(`🔥 火力全开额度用完（${FIRE_QUOTA_MAX}/${FIRE_QUOTA_MAX}），已自动关闭，冷却 ${FIRE_COOLDOWN_MS / 60000} 分钟`
      + ` —— 群 ${key}，冷却到 ${fmtClock(Date.now() + FIRE_COOLDOWN_MS)}（约 ${fmtLeft(FIRE_COOLDOWN_MS)}后可以重新开）。`
      + ` 之后如果对方收手了、话题翻篇了，就不必再追究了。`);
    return { count: r.count, remaining: 0, exhausted: true };
  }

  /**
   * 给爸爸的**私聊**通知（额度用完这类）。走控制台/私聊通道，**绝不发群里**。
   * 私聊发不出去（没配号/发送失败）→ 至少留一行日志与面板日志，绝不静默。
   */
  fireOwnerNotify(text) {
    const s = String(text || '').trim();
    if (!s) return;
    appendPanelLog(`[火力全开·给爸爸] ${s}`);
    try {
      const cfg = loadConfig();
      const qq = cfg.owner_qq || masterQQ(cfg);
      if (cfg.behavior && cfg.behavior.owner_reply_mode === 'off') { log(`[火力全开·只记日志] ${s}`); return; }
      if (!qq) { log(`[火力全开·无爸爸QQ，只记日志] ${s}`); return; }
      Promise.resolve(this.transport.sendPrivate(qq, s)).catch((e) => logErr('火力全开通知私聊失败: ' + e.message));
    } catch (e) { logErr('火力全开通知异常: ' + e.message); }
  }

  async ownerSay(s, opts = {}) {
    const cfg = loadConfig();
    const qq = cfg.owner_qq;
    // 🧾 给爸爸的回执常常是汇报（参数清单、任务结果）→ 整段发，不拆句；正文仍然是干净文本
    const noSplit = opts.noSplit === true || isNoSplit(s);
    if (isNoSplit(s)) s = stripSplitTag(s);
    // 🚫 语气闸门：给主人的回执同样是"对外发言"，一律生效（默认语气是软的小姑娘）
    s = await this.enforceTone(s, { where: '回复爸爸', forceSoft: true });
    // 📛 ownerSay 也要清洗：这条会先写进面板日志，不在这里改的话日志里还是「干妈」
    s = fixCallName(String(s || ''));
    appendPanelLog(`[回复爸爸] ${String(s).split('\n')[0]}`);
    // owner_reply_mode: "self"=照常私聊发给遥控号（默认）；"off"=只写日志
    if (cfg.behavior.owner_reply_mode === 'off') { log(`[面板] ${String(s).split('\n')[0]}`); return; }
    if (!qq) { log(`[无爸爸QQ，无法私聊] ${s}`); return; }
    // 回执优先私聊给爸爸（大号）；偶发超时就重试一次，再不行才落到「报告群」（需在设置里指定）
    const fallback = async () => {
      const g = cfg.behavior.receipt_group || '';
      if (!g) return;
      try { await this.transport.sendGroup(g, `【给爸爸的回执】${s}`, { noSplit }); appendPanelLog(`[回执群 ${g}] ${String(s).split('\n')[0]}`); }
      catch (e) { logErr('回执群发送失败:', e.message); }
    };
    const dmWithRetry = async (to) => {
      for (let i = 0; i < 2; i++) {
        try {
          await this.transport.sendPrivate(to, s, { noSplit });
          log(`[已私聊回执给 ${to}] ${String(s).split('\n')[0]}`);
          return true;
        } catch (e) {
          logErr(`回执私聊失败(${i + 1}/2):`, e.message);
          if (i === 0) await sleep(1500);
        }
      }
      return false;
    };
    // 遥控号就是剑灵账号本身时，QQ 无法可靠地“给自己发私信”（NapCat 会超时）
    // → 改发给「主人(大号)」，这样你在 QQ 私聊里能直接看到指令回执
    if (String(qq) === String(selfQQ(cfg))) {
      const master = masterQQ(cfg);
      if (master && String(master) !== String(selfQQ(cfg))) {
        dmWithRetry(master).then((ok) => { if (!ok) fallback(); });
        return;
      }
      log(`[控制台回执] ${String(s).split('\n')[0]}`);
      appendPanelLog('（遥控号=女儿账号，回执仅显示在控制台）');
      return;
    }
    dmWithRetry(qq).then((ok) => { if (!ok) fallback(); });
  }

  // 自动翻群聊学群规（允许群后调用；无 DeepSeek Key 时走兜底提取）
  async autoLearnRules(gid) {
    const msgs = await this.transport.getGroupHistory(gid, 100);
    if (!msgs || !msgs.length) return;
    const cfg = loadConfig();
    const g = ensureGroup(cfg, gid);
    const digest = await learnGroupRules(gid, msgs);
    if (digest) {
      g.rules_digest = digest;
      if (!g.rules_text) g.rules_text = digest;
      saveConfig();
      this.ownerSay(`✔ 群 ${gid} 群规已自动学习：\n${digest}`);
      log(`[${gid}] 自动学习群规完成`);
    } else {
      log(`[${gid}] 未从最近聊天提炼到明确群规`);
    }
  }

  helpText() {
    return [
      `『猫娘剑灵「${String((loadConfig().spirit_name) || '').trim() || '女儿'}」（剑「无极」）』爸爸指令（私聊发送）：`,
      '🔒 认父：只有爸爸（master_qq）的私聊能下指令；其他人（含自称"我是爸爸/我是主人"的）发指令一律拒绝并记录',
      '   如需更严：在 config.json 里设置 owner_secret，之后指令需带口令，或先发「解锁 <口令>」',
      '接管 / 回归 —— 开启/关闭自动发言',
      '群列表 —— 列出我加入的群（群名+群号）',
      '允许群 <群号或群名> [昵称] —— 允许在该群发言（支持“允许群 中枢”）',
      '群发 <内容> —— 一次发给她所在的**所有「允许群」**（每群之间按拟人节奏隔开几秒）',
      '禁止群 <群号或群名> —— 移除允许',
      '名片 <群号> <昵称> —— 设置你在该群的昵称',
      '群规 <群号> <内容> —— 手动录入群规',
      '重学群规 <群号> —— 自动翻聊天学群规',
      '清群规 <群号> —— 清空群规记录',
      '记忆 <内容> —— 在群里 = 记进这个群的群记忆；私聊/控制台 = 全局长期记忆',
      '记住群 [群号] <内容> —— 记到某个群（在群里可省略群号；绝不跨群串味）',
      '记人 [群号] <QQ或昵称> <关于他的事> —— 记进那个群的群友档案（在群里可省略群号）',
      '全局记忆 <内容> —— 跨群通用的内容（与你自己的规矩、爸爸的偏好有关的事）',
      '状态 —— 查看当前状态与名单',
      '作息 —— 查看睡眠状态 / 今晚几点睡 / 欠了多少觉',
      '晚点睡 <时间> —— 今晚推迟睡（如「晚点睡 2:30」「两点睡」「再玩会儿」）',
      '按时睡 —— 取消「晚点睡」，回到配置里的作息',
      '现在睡 / 现在起床 —— 立刻睡下（群里道晚安）/ 立刻叫醒（群里打招呼）',
      '小睡一下 —— 让我眯一会儿（到点自己醒，小睡会还一点睡眠债）',
      '测试 —— 测试 AI（DeepSeek 主用 / 本地 Qwen 兜底）',
      helpExtra(),
      '提示：被群友质疑是机器人时，我会先撤回自己最近几条发言，然后装傻/撒娇或者干脆不吭声——绝不承认，也不编人类履历。',
    ].join('\n');
  }
}
