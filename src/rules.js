// 群规学习与发言合规
import { callChatJSON, sys, user } from './ai.js';
import { hitsAny, logErr } from './utils.js';

// 从一条消息里粗提取疑似“群规/公告”类内容（无 AI 时的兜底）
const RULE_KEYWORDS = ['群规', '公告', '禁止', '请勿', '不准', '不要', '不允许', '禁发', '违者', '警告', '踢出', '撤回'];
const BOT_BAN_HINTS = ['机器人', 'bot', '挂', '脚本', '代挂', '群管', '官方', '禁言机器人'];

export function looksLikeRuleLine(text) {
  return hitsAny(text, RULE_KEYWORDS);
}

export function looksBotBanLine(text) {
  const t = String(text).toLowerCase();
  return (t.includes('机器人') || t.includes('bot') || t.includes('脚本') || t.includes('挂机') || t.includes('代挂')) &&
    (t.includes('禁止') || t.includes('不要') || t.includes('不允许') || t.includes('禁') || t.includes('请勿') || t.includes('踢'));
}

// 群规文本兜底提取：按行筛出像规则的句子
export function extractRulesFallback(messages) {
  const lines = [];
  for (const m of messages) {
    const t = (m.text || '').replace(/\[.*?\]/g, ' ').trim();
    if (t && (looksLikeRuleLine(t) || looksBotBanLine(t)) && t.length < 200) lines.push(t);
  }
  return [...new Set(lines)].slice(0, 30);
}

// 学习群规：优先 AI 提炼，失败则兜底。返回 digest 文本
export async function learnGroupRules(groupId, messages) {
  const content = messages
    .filter((m) => !m.self)
    .map((m) => `${m.sender || '某人'}：${m.text || ''}`)
    .slice(-120)
    .join('\n');
  if (!content.trim()) return '';

  const fallbackDigest = extractRulesFallback(messages).join('\n');

  try {
    const res = await callChatJSON([
      sys('你是群规分析师。给你一个 QQ 群里最近的消息（含成员发言），请判断是否存在群规/群公告类规定。只输出 JSON。'),
      user(`群消息如下：\n${content}\n\n输出 JSON 格式：{"has_rules": true/false, "forbid_bots": true/false, "rules": ["提炼出的每条规定，逐条一句话，若无则空数组"]}。规则只提炼明确的群规定（如禁止广告/刷屏/引战/涉黄赌/骂人/拉人；或“禁止机器人/挂机/脚本/代挂”），不要从闲聊里臆造。`),
    ], { maxTokens: 1200 });

    const rules = Array.isArray(res.rules) ? res.rules : [];
    if (!res.has_rules || rules.length === 0) return '';
    let digest = rules.join('\n');
    if (res.forbid_bots) digest += '\n（本群禁止机器人/脚本发言——无主人特别许可不可自动发言）';
    return digest;
  } catch (e) {
    logErr(`AI 群规提炼失败，使用兜底: ${e.message}`);
    return fallbackDigest;
  }
}

// 硬性敏感词快速拦截（宁可保守）
const HARD_DENY = ['赚钱加我微信', '裸聊', '博彩', '赌博网站', '加群领红包', '刷单', '你已被选中', '免费领取苹果'];

// 🩸 2026-10-14 爸爸："感觉话变少了" —— 真根因就在下面那道长度闸。
//   behavior.max_reply_chars 被"自我调参"改成了 20（10-13 22:42，照群公告"平均/中位字数不超20字"），
//   而原实现是**整条丢弃**：她只要一句话超过 20 字，就一个字都不发。
//   实测 10-14 一天因此被丢掉 22 条（占她尝试回复的 30%）—— 群里看着就是"她不怎么说话了"。
//   现在改成：超长**按标点截到上限**（不再丢）。"发言要短"的要求照旧满足，但她不会因为超几个字变哑巴。
// 🩸 2026-10-15 修（爸爸："她写一半就省略号"）：这里原来只认 `[at:123]` 这种**带冒号**的标记，
//   而模型经常直接写 `[@3781502639] `（14 个字符）。不被豁免 → 前缀白吃掉字数配额：
//   上限 20 时只剩 6 个可见字 + 系统补的一个「…」，看着就像她说半句。现在多认 `[@1234567890]`。
const MARK_HEAD_RE = /^\s*\[(?:(?:reply|at|face|img|poke|video|file|bface)\s*:[^\]]*|@\d+)\]\s*/i;

/// 把一条发言截到 maxChars 以内：开头的 [reply:xx] [at:xx] [@xx] 这类标记**不计入字数**、原样保留
/// （跟 split_reply.js 一个口径）；正文优先在标点处收尾，真没标点才硬切、且**绝不补「…」**（见下面那段注释）。
export function trimReplyToLimit(text, maxChars) {
  const raw = String(text ?? '');
  const limit = Number(maxChars);
  if (!(limit > 0)) return raw;
  let head = '';
  let rest = raw;
  for (;;) {
    const m = rest.match(MARK_HEAD_RE);
    if (!m) break;
    head += m[0];
    rest = rest.slice(m[0].length);
  }
  if (rest.length <= limit) return raw;
  const cut = rest.slice(0, limit);
  let body = '';
  // 🩸 2026-10-15 爸爸："我是说完一整句后加省略号，她写一半就省略号了" ——
  //   旧实现是"在上限内找最后一个标点"，可她前几个字要是恰好有个「！」「，」，
  //   后面整句就被砍光：日志里 `23 → 3 字`、`24 → 4 字` 就是这么来的；
  //   没标点的还要**补一个「…」**（`50 → 21 字`）—— 看着就像她说话说到一半。
  //   现在：① 上限内收尾必须够长（≥50% 或 12 字），否则不吃这个标点；
  //        ② 往后找**第一个句末标点**，把这句话说完（允许超一点，最多 1.8 倍上限）；
  //        ③ 真的一整段没标点才硬切，且**不补省略号**（那个「…」不是她的语气，是系统加的）。
  const atPunct = cut.match(/^[\s\S]*[。！？；…～!?;]/);
  if (atPunct) {
    const cand = atPunct[0].replace(/[，,、；;：:\s]+$/, '');
    if (cand.length >= Math.max(12, Math.floor(limit * 0.5)) && balancedMarks(cand)) body = cand;
  }
  if (!body) {
    const tail = rest.slice(limit, Math.min(rest.length, Math.ceil(limit * 1.8)));
    const m2 = tail.match(/^[\s\S]*?[。！？；…～!?;]/);
    if (m2) body = (cut + m2[0]).replace(/[，,、；;：:\s]+$/, '');
  }
  if (!body) body = cut.replace(/[，,、；;：:\s]+$/, '');
  return head + body;
}

/** 引号/括号有没有闭合 —— 不许把话断在「引号中间」（她常要引用别人的昵称，断在那儿最难看） */
function balancedMarks(s) {
  const pairs = [['「', '」'], ['『', '』'], ['（', '）'], ['(', ')'], ['《', '》'], ['【', '】']];
  for (const [a, b] of pairs) {
    if ((String(s).split(a).length - 1) !== (String(s).split(b).length - 1)) return false;
  }
  return true;
}

// 发言前结构检查
export function structuralPass(candidate, cfg, group, opts = {}) {
  if (!candidate || !candidate.trim()) return { ok: false, reason: '空内容' };
  const softMax = Number(cfg.behavior.max_reply_chars ?? 400);
  // 只有"离谱长度"（模型抽风发一整篇）才整条拦；正常超长一律截短后照发 —— 见上面那段注释
  if (candidate.length > Math.max(400, softMax) * 6) return { ok: false, reason: '太长' };
  const text = trimReplyToLimit(candidate, softMax);
  const t = String(text).toLowerCase();
  if (t.includes('system prompt') || t.includes('作为 ai') || t.includes('作为一个语言模型')) {
    return { ok: false, reason: '泄露系统提示' };
  }
  if (hitsAny(text, HARD_DENY)) return { ok: false, reason: '命中硬性敏感词' };
  const now = Date.now() / 1000;
  // ?? 而不是 ||：group_cooldown_seconds 设成 0 = 不要冷却（|| 会把它兜底成 20 秒，导致设 0 无效）
  // 🩸 2026-10-11 修（爸爸："她只能同时专注一两个人，不是一边回答一个人、下一句又在迅速回答其他人"）：
  //   这是**第二道**冷却闸门（bot.js 里还有一道），原来两道都硬用 group_cooldown_seconds（15 秒）→
  //   "答完 A 之后 B 点名她"照样被拦。现在跟 bot.js 对齐：点名/@她/回复她 → 用短冷却
  //   （behavior.addressed_cooldown_seconds，默认 5 秒）；别人的闲聊仍走长冷却。
  const dir = String(opts.direction || '');
  const longCool = Number(cfg.behavior.group_cooldown_seconds ?? 20);
  const shortCool = Math.min(longCool, Math.max(0, Number(cfg.behavior.addressed_cooldown_seconds ?? 5)));
  const coolSec = /点名|@了你|回复了你/.test(dir) ? shortCool : longCool;
  if (group.last_speak_at && now - group.last_speak_at < coolSec) {
    return { ok: false, reason: '冷却中' };
  }
  // text = 真要发出去的那一条（超长已经被截短）→ 调用方要用它覆盖原句
  return { ok: true, text };
}

// 有群规时的 AI 合规终审（可选）：返回 {ok, reason}
export async function aiComplianceCheck(candidate, digest) {
  if (!digest || !digest.trim()) return { ok: true };
  try {
    const res = await callChatJSON([
      sys('你是群发言合规审查员。只输出 JSON。'),
      user(`群规如下：\n${digest}\n\n拟发言内容：\n${candidate}\n\n判断这条发言是否违反上述群规。输出 JSON：{"ok": true/false, "reason": "违规时的具体原因；合规则为空字符串"}。注意：正常的聊天、玩笑、非广告内容不算违规。`),
      // 🩸 2026-10-16 爸爸："提示词怎么回事，怎么只显示一句" —— 这次调用以前**没给 label**，
      //   于是 postChat 往 data\dev\prompts.jsonl 记的是「未标注通道 / system 只有 20 字符」那一条，
      //   开发者页按时间排序就把本体提示词挤下去了（爸爸打开看到的就是"提示词只剩一句"）。
      //   现在两道一起上（见 devtools.js 的 isInternalShortCall）：
      //     ① 这里给它一个**内部判定专用**的 label；
      //     ② devtools 的 INTERNAL_LABEL_RE 认这个 label → **一律不写进 prompts.jsonl**；
      //        另外"没给 label 的短调用"也一律不写（双保险，防止以后别的内部调用又漏进来）。
      //     只临时想看这些内部调用：设 CYBER_AVATAR_DEV_DUMP_INTERNAL=1。
    ], { maxTokens: 300, temperature: 0, label: '内部判定 · 群规合规终审' });
    return { ok: res.ok !== false, reason: res.reason || '' };
  } catch (e) {
    logErr(`AI 合规终审失败，默认放行: ${e.message}`);
    return { ok: true };
  }
}
