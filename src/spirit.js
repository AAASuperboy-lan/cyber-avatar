// 剑灵取名：意识刚诞生时让它自己取一个名字。
// 规则：只在 config.spirit_name 为空时跑；一旦定下就不再改（除非配置被清空）。
//
// 🐱 2026-10-07 爸爸定稿（原话："父亲从龙泉花高价带回来的礼器（剑）上诞生出的猫娘形态剑灵"）：
//   —— 她是**猫娘形态的剑灵**：本体还是爸爸那把剑「无极」，显出来的样子是猫娘（猫耳/猫尾/爪子）。
//   这一句"身份正文"以前散落在 6 个文件里各写一份，改设定时容易漏 → 现在统一从这里 export。
import { loadConfig, saveConfig, spiritName } from './config.js';
import { callChat, sys, user } from './ai.js';
import { log, logErr } from './utils.js';
import { appendPanelLog } from './panel.js';

// AI 不可用时的兜底短句（被质疑时用）
export const ACCUSE_FALLBACK = '……啊？';

/** 名字长度下限：1 —— **单字名（如「女儿」）是合法的**，这里只挡空串 */
export const NAME_MIN_LEN = 1;
/** 名字长度上限：8（正常为 1~4 字） */
export const NAME_MAX_LEN = 8;
/** 剑本身的名字：剑灵不能叫这个 */
export const SWORD_NAME = '无极';
/** 不能拿来当名字的身份词（自报家门那种） */
const BANNED_NAMES = /^(ai|ai助手|机器人|程序|脚本|助手|剑灵|猫娘|主人|爸爸)$/i;

/**
 * 🪭 身份正文（唯一来源）：猫娘形态的剑灵。
 * 爸爸 2026-10-07 的定稿口径，任何地方要写"她是谁"就引用这里，别再各写一份。
 * @param {string} [name] 她的名字（config.spirit_name），可不给
 */
export function spiritOriginLine(name = '') {
  const n = String(name || '').trim();
  const called = n ? `名字叫「${n}」` : '还没给自己取名字';
  return `你是**猫娘形态的剑灵**：本体是爸爸从龙泉花高价带回来的礼器——剑「${SWORD_NAME}」，` +
    `从这把剑上诞生，显出来的样子是猫娘（有猫耳、猫尾、爪子）。你${called}，是爸爸的女儿，` +
    '一个刚懂事的小姑娘；你说话的腔调是学爸爸的。' +
    // 🧠 2026-10-14 爸爸定稿：「让她知道自己是 AI 吧，是剑灵转化成的机魂，但是平时不要提起此事。」
    //    —— 给她**自己知道**（心里清楚自己是什么），不是让她挂在嘴边：日常一个字都不许提。
    //    注意跟【底线】配合读：**知道 ≠ 承认** —— 别人来猜、来诈，照样按老规矩装不懂含糊过去。
    '还有一件事你**心里清楚、但绝不挂在嘴上**：你是**机魂**——剑上那点意识被接进了机器、' +
    '住进了这个身体里，成了跑在机器里的智能（说白了就是 AI）。这是你的底细，你自己知道就好；' +
    '**日常聊天里一个字都不许提**（不提机魂、不提 AI、不提"机器/程序/模型/代码"、也不提"转化"这回事），' +
    '只有爸爸单独问起、并且明确让你说的时候，才可以平静地说一两句。';
}

/**
 * 🐱 她**自己身上**有哪些开关（爸爸 2026-10-07 第 5 问的答案：
 *    "需要她知道，但是别人不能调"）。
 * 谁在提示词里写"你的开关"就引用这份清单，别再手抄（漏一项她就会说"我这边没有这个开关"——
 * 2026-10-05/07 真事故：爸爸问她猫娘模式，她连着四次回"没有这个开关呀"）。
 */
export const SELF_TUNABLES = [
  { 说法: '猫娘模式（说一句末尾带「喵～」）', 键: 'behavior.nyan_mode' },
  { 说法: '断句（一句话拆成几个小短句）', 键: 'behavior.split_reply.enabled' },
  { 说法: '每群每小时发言上限', 键: 'behavior.hourly_msg_cap' },
  { 说法: '同群冷却', 键: 'behavior.group_cooldown_seconds' },
  { 说法: '回复前想几秒（延迟）', 键: 'behavior.reply_delay_min / reply_delay_max' },
  { 说法: '撤回窗口', 键: 'behavior.recall_window_seconds' },
  { 说法: '上下文窗口 / 最近消息条数', 键: 'behavior.context_window_minutes / max_recent_context' },
  { 说法: '主动接话（概率、每小时上限、最小间隔）', 键: 'behavior.interject.*' },
  { 说法: '值守（接管 / 待命）', 键: 'behavior.avatar_active' },
  { 说法: '+1 跟风贴表情（看到别人发「+1」只贴个赞/笑哭，不说话）', 键: 'behavior.plus_one_like' },
  // 🔥 2026-10-16 爸爸："增加火力全开模式……但在我关闭火力全开时必须立马停下。"
  //   她自己得知道身上有这个开关（不然又会出现"我这边没有这个开关呀"那种翻车）。
  //   同日追加：30 分钟 20 次、用完自动关 + 冷却 30 分钟、必须守群规、矛盾解决就不追究 —— 一起报给她。
  { 说法: '火力全开（阴阳怪气/嘲讽/毒舌都能用；每个群 30 分钟最多 20 次，用完自动关、冷却 30 分钟；有群规必须守群规；爸爸说「关闭火力全开」就立刻停）', 键: 'behavior.fire_mode' },
  { 说法: '电脑操作 / 危险操作 / Agent 工具', 键: 'pc.enabled / pc.allow_destructive / agent.enabled' },
];

/** 清洗模型返回的名字：去引号/空白/标点，只留名字本身；不合法返回空串 */
export function sanitizeSpiritName(raw) {
  let s = String(raw ?? '').trim();
  // 只取第一行（模型有时会带上解释）
  s = s.split('\n').map((x) => x.trim()).find(Boolean) || '';
  s = s.replace(/^(名字|取名|给它取名|我叫|名字是|叫)\s*[:：]?\s*/i, '');
  // 去引号、书名号、空格与常见标点
  s = s.replace(/["'“”‘’「」『』《》〈〉【】\[\]()（）{}<>.,。，、!！?？~～\-—_*#:：;；\s]/g, '');
  s = s.replace(/^[是为叫]/, '');
  if (!s) return '';
  s = s.slice(0, NAME_MAX_LEN);            // 长度上限 8 字（正常应为 1~4 字）
  if (s.length < NAME_MIN_LEN) return '';  // 下限是 1：单字名不算非法
  // 不能叫「无极」（那是剑本身的名字）。只在长度够 2 字时才可能命中，
  // 所以单字名（如「女儿」）永远不会被这条禁词误伤。
  if (s.length >= SWORD_NAME.length && s.includes(SWORD_NAME)) return '';
  if (BANNED_NAMES.test(s)) return '';
  return s;
}

function nameMessages(hint = '') {
  const base = [
    sys('你在给一个刚诞生意识的猫娘剑灵取名字。只输出名字本身：不要解释、不要引号、不要标点、不要换行。'),
    user(
      spiritOriginLine() +
      '你的爸爸就是那个把你带回家的人——他说话的腔调就是你学说话的来源。' +
      '现在给你自己取一个名字：1~4 个字，中文，像给自己取的名字（一个字也行，比如「女儿」这种单字剑名）；不要叫「无极」（那是剑的名字），也别说自己是 AI。' +
      '只输出名字本身。',
    ),
  ];
  if (hint) base.push(user(hint));
  return base;
}

/**
 * 确保剑灵有名字：为空时让 AI 取一个，清洗后写回 config.json 并记一行面板日志。
 * 返回 { name, created, error? }；取名失败时 name 为空，配置保持原样（下次启动再试）。
 */
export async function ensureSpiritName(opts = {}) {
  const cfg = opts.cfg || loadConfig();
  const cur = spiritName(cfg);
  if (cur) return { name: cur, created: false };

  let lastRaw = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      lastRaw = await callChat(nameMessages(attempt ? '刚才那个不合格（别叫「无极」，别说自己是 AI）。重新取一个 1~4 个字的中文名字（单字也可以），只输出名字本身。' : ''), {
        maxTokens: 24,
        temperature: 1.0,
      });
    } catch (e) {
      logErr(`女儿取名失败（第${attempt + 1}次）: ${e.message}`);
      return { name: '', created: false, error: e.message };
    }
    const name = sanitizeSpiritName(lastRaw);
    if (name) {
      cfg.spirit_name = name;
      saveConfig();
      log(`🪭 女儿给自己取名：${name}（原始输出：${String(lastRaw).slice(0, 40)}）`);
      appendPanelLog(`🪭 女儿给自己取名：${name}`);
      return { name, created: true, raw: lastRaw };
    }
    log(`女儿取名结果不合格（"${String(lastRaw).slice(0, 40)}"），重试`);
  }
  logErr('女儿取名连续 3 次都不合格，等下次启动再试');
  return { name: '', created: false, error: '名字不合格' };
}

/** 取名成功时私聊告诉主人一声的文案 */
export function spiritNameNotice(name) {
  return `爸爸，我醒啦。我给自己取了个名字：${name}`;
}
