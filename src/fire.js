// 🔥 火力全开模式（爸爸 2026-10-16 要求）
//
// 爸爸的原话：
//   「增加**火力全开模式**，道德降低，随意输出，阴阳怪气，嘲讽都能使用。
//     但是**在我说关闭火力全开时必须立马停下**。控制台增加这个模式的开关」
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
//
// 口径（写死在这里，改之前先读一遍）：
//   ① 一个开关：config.behavior.fire_mode（布尔，默认 false）。开着才生效。
//   ② 开着时（**提示词层**，见 prompt.js）：允许阴阳怪气 / 嘲讽 / 毒舌 / 怼回去，
//      并**临时覆盖**（不是删除）她那套"软化"规矩：
//        · prompt.js【语气】里"别人越冲你越软 / 不呛人不刺人 / 不许顺着演嘴毒"在 fire_mode 下**不生效**；
//        · HIDDEN_HARSH_SELF（把她自己说过的冲话从上下文里隐去）在 fire_mode 下**不再隐去**；
//          关掉后**立即恢复**（下一轮就恢复，因为这个函数每次现读 config）。
//      再加上一层"发言闸门"的放宽（guard.js / bot.js 的 enforceTone）：
//        · 第二层【允许但限量】（顶嘴/吐槽/小脾气/翻白眼）在火力全开下**不限量**；
//        · 第一层【绝对禁止】里的"怼人腔 / 阴阳怪气式羞辱"那一档，在火力全开下**放行**。
//   ③ 关着时：跟没有这个模式**一字不差**（自测 test_fire_mode.mjs 的第 1 条就是在钉这个）。
//   ④ **绝对底线（火力全开也关不掉，写死，不许被这个开关绕过）**：
//        · 违法 / 危害他人（威胁、教唆伤害、成人内容、涉政涉黄涉赌毒这类）→ 不因为开了火力就写；
//        · 不鼓励自伤（自杀/自残）；
//        · 不泄露隐私（爸爸的 QQ 号、私聊内容、别人的隐私）；
//        · 认父（"认号不认人"的真伪判定）与**群规里跟内容安全有关的硬性拦截**照旧生效
//          —— 也就是 bot.js 的 guardFatherTalk（认父 / 身份 / 隐私闸门）与群规闸门（rules.js 的
//          structuralPass + aiComplianceCheck，接线在 bot.js）**一行都没动**；
//          火力全开只放宽"语气"，一格都没碰"安全"。
//
// ============================================================
// 🔥 2026-10-16 爸爸追加的规矩（**覆盖/补充**上面第 ② 条）：
//   「如果有群规就必须遵守群规，但是该模式允许 **30 分钟内阴阳怪气 20 次**。
//     20 次用完后自动关闭该模式。30 分钟的冷却过去后才能组织新的反击攻势，
//     如果矛盾已经解决就不再追究。」
//
//   ⑤ **群规优先（硬约束）**：火力全开**不得违反群规**。群规里跟内容相关的硬拦截
//      （合规终审 / 敏感词 / 群内礼貌要求那套）在火力全开下**照旧生效**，不许绕过。
//      · 这一条**没有**在 guard.js / rules.js 里开任何后门：那两个函数连 fire_mode 都不读，
//        发送前照旧拦（structuralPass 的硬性敏感词 + aiComplianceCheck 的合规终审）。见
//        bot.js 的 replyGroup 流程（structuralPass → aiComplianceCheck → safeGroupSay）。
//      · 提示词里也写死了这条（fireModeBlock 的"群规优先"那一段）。
//   ⑥ **额度**：**同一个群、滚动 30 分钟窗口内最多 20 次**。
//      "一次"的**可执行口径**（爸爸确认用的就是这个）：**她在该群发出的一条"发出时火力全开开着"
//      的消息 = 1 次**。不猜"哪句算阴阳怪气、哪句不算"（那没法离线判定，也没法跟爸爸对账）。
//      计数在"真的发出去了"之后才 +1（被群规/语气闸门拦掉、去重跳过、发送失败 → **不计**）。
//   ⑦ **用完自动关**：某群计数到 20 → **立即**把 behavior.fire_mode 落盘置 false（**不需要爸爸开口**），
//      写面板日志、写 data/fire_mode.json、status.json 里也能看出，并且**只私聊/控制台告诉爸爸**
//      （"火力全开额度用完（20/20），已自动关闭，冷却 30 分钟"这种人话）——**绝不在群里喊**。
//   ⑧ **冷却**：从"用完那一刻"（exhaustedAt）起算 **30 分钟**。
//      冷却期内爸爸说「火力全开」→ **拒绝重新开启**，并告诉他还要等多久（人话 + 日志）；
//      冷却过后才允许重新开；重新开 = 新的 30 分钟窗口、计数清零。
//   ⑨ **矛盾已解决就不再追究**（写进提示词硬规矩）：重新武装之后**不许无端开新战线** ——
//      只有当对方又挑事/有明显新矛盾时才动嘴；对方收手、道歉、话题翻篇了就当没事，
//      不做"补刀""翻旧账"。
//   ⑩ **状态持久**：额度与冷却**落盘**到 data/fire_mode.json（每群 {windowStart, count, exhaustedAt,
//      lastAt, hits[]}）；**重启不刷新额度**（启动时 readFireState 会把旧记录读回来，
//      冷却中的群照样开不了）。控制台状态行/日志能看出"当前额度 x/20、冷却到几点"。
//
//   ⚠ 额度是**按群**的（"同一个群 30 分钟 20 次"），而 behavior.fire_mode 是**全局**开关：
//     · 谁先打满，谁把开关落盘关掉 → 全局都停；那个群进入 30 分钟冷却。
//     · 冷却**只拦那一个群**：别的群（没打满、也没冷却）爸爸仍可以开。
//     · 私聊（DM）**不计数也不受限**：那不是在群里"阴阳怪气"，而且 DM 里被叫停的那条路
//       仍然照旧（爸爸说「关闭火力全开」永远立刻停）。
// ============================================================
//
// 词表（爸爸说这些话就要立刻切开关，只在**主人**说了才算，别人说无效只记日志）：
//   关火（认这些说法）：
//     关闭火力全开 / 关掉火力全开 / 把火力全关掉 / 火力全关（关！） / 火力全开关（关掉）
//     火力全关掉 / 别火力全开了 / 不要火力全开了 / 取消火力全开 / 停掉火力全开 / 停止火力全开
//     退出火力全开 / 关掉火力全开模式 / 火力全开关 / 关火力全开 / 关掉火力 / 关闭火力
//   开火（认这些说法）：
//     火力全开（单独一句就有用） / 开启火力全开 / 打开火力全开 / 火力全开模式开
//     开火力全开 / 火力全开起来 / 火力全开吧 / 上火力全开
//
// ⚠ 判定顺序（很重要，"立马停"靠它）—— 分三档，越明确越先判：
//   档1 **明确的"关"**：关闭/关掉/关/停止/停掉/停/取消/退出/收了/下掉/撤 + 核心字样
//        （也认核心字样本身就带关："火力全关""把火力全关掉"）→ 一律按**关**。
//   档2 **明确的"开"**：开启/打开/启用/启动/开起来/打开 + 核心字样；整句就是「火力全开」；
//        「火力全开吧」「火力全开起来」这种口气词 → 一律按**开**。
//   档3 剩下的模糊说法（单字"别/不要/不用"贴着核心字样，没有别的动词）→ 按**关**
//        （"别火力全开了""不要火力全开了""不用火力全开了"）。
//   最后：只是**提到**这个词（"火力全开是什么意思""她火力全开了吗"）→ 既不开也不关，
//        返回 null 让正常聊天流程接手（宁可当她没看懂，也不许瞎切开关）。

/** 开关词表里"提到这个模式"的核心字样（仅用于文档/说明；真正的识别在 FIRE_PHRASE_RE） */
export const FIRE_PHRASES = ['火力全开模式', '火力全开', '火力全关'];

/** 档1 · 明确的关闭词 */
const FIRE_OFF_WORDS = ['关闭', '关掉', '关了', '关', '停止', '停掉', '停下', '停', '取消', '退出', '收起来', '下掉', '撤'];

/** 档2 · 明确的开启词（"起来"用来接住"火力全开起来吧"） */
const FIRE_ON_WORDS = ['开启', '打开', '启用', '启动', '开起来', '起来', '开', '上', '走', '整'];

/** 档3 · 模糊否定词（贴着核心字样时按"关"，例："别火力全开了"） */
const FIRE_SOFT_NEG = ['别', '不要', '不用', '甭'];

/** 核心字样后允许出现的口气词（"火力全开吧"/"火力全开起来"→ 开） */
const FIRE_TAIL_ON = /^(吧|起来|起来吧|走起)$/;

/** 这些字紧贴在"关"前面时，关字其实指的是**火力**（"把火力全关掉""火力全关"），不是否定 */
export const FIRE_FULL_CHARS = ['全', '都', '全部', '通通', '一起'];

/** 一句话里出现这些词之一 → 这是"在问/在聊"，不是在下开关指令 */
const FIRE_TALK_MARKERS = ['什么', '啥', '吗', '？', '?', '怎么', '为啥', '是不是', '有没有', '能不能', '意思', '啥意思', '在哪', '在哪', '了吗'];

/** 归一化：去空白/标点，只留中文和字母数字，方便按字符距离判定 */
function norm(text) {
  return String(text ?? '')
    .replace(/[\s\u3000]/g, '')
    .replace(/[，。！!、；;：:""''「」『』（）()《》〈〉~～…—\-·.]+/g, '');
}

/** 核心字样（正则）：既能认「火力全开」，也能认「火力全关」「火力全开模式」 */
const FIRE_PHRASE_RE = /火力全(?:开|关)(?:模式)?/;

/**
 * 在"去掉核心字样"的上下文里找某个词，并算出它离核心字样有多远。
 * @returns {Array<{word:string, dist:number, before:boolean, justBefore:string}>}
 */
function hits(words, before, after) {
  const out = [];
  for (const w of words) {
    const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const src of [[before, true], [after, false]]) {
      const [str, isBefore] = src;
      for (const m of String(str).matchAll(new RegExp(esc, 'g'))) {
        const i = m.index;
        const dist = isBefore ? (str.length - i - w.length) : i;
        out.push({ word: w, dist, before: isBefore, justBefore: isBefore ? str.slice(0, i) : '' });
      }
    }
  }
  return out;
}

/**
 * 解析"爸爸这句话是不是要切火力全开"。
 *
 * @param {string} text 进来那条消息的文本
 * @returns {{action:'on'|'off', phrase:string, hit:string}|null}
 *          on = 开火；off = 关火；null = 不是开关指令（别乱切）
 */
export function parseFireSwitch(text) {
  const raw = String(text ?? '').trim();
  if (!raw || raw.length > 60) return null;      // 太长的是在聊天，不是在下令（跟 isAccusation 一个口径）
  const s = norm(raw);
  if (!s) return null;

  // 找到"提到这个模式"的核心字样（火力全开 / 火力全关 / 火力全开模式）
  const m = s.match(FIRE_PHRASE_RE);
  if (!m) return null;
  const phrase = m[0];
  const at = m.index;
  const before = s.slice(0, at);
  const after = s.slice(at + phrase.length);

  // ①-a 核心字样本身就带"关"（"火力全关""把火力全关掉""火力全关掉"）→ 直接判关
  if (phrase.indexOf('关') >= 0) return { action: 'off', phrase, hit: '全关' };

  // 前后两段里各找一个"最贴近核心字样"的词
  const offCandidate = hits(FIRE_OFF_WORDS, before, after)
    .sort((a, b) => a.dist - b.dist)
    .find((h) => h.dist <= (h.before ? 6 : 4));
  const onCandidate = hits(FIRE_ON_WORDS, before, after)
    .sort((a, b) => a.dist - b.dist)
    .find((h) => h.dist <= (h.before ? 6 : 4));
  // "别关"（别/不要 + 关，紧贴）**并且后面还有明确的开启动词**时（"别关，火力全开起来吧"），
  // 意思不是关而是开 → 这个关候选作废。
  const offIsNegated = (offCandidate !== undefined)
    && offCandidate.before
    && offCandidate.word === '关'
    && /^(别|不要|不用|甭)$/.test(offCandidate.justBefore)
    && (onCandidate !== undefined);

  // ① 档1 · 明确的关闭词（前面 6 个字内 / 后面 4 个字内）
  if (offCandidate !== undefined && !offIsNegated) {
    return { action: 'off', phrase, hit: offCandidate.word };
  }

  // ② 档2 · 明确的开启词（前面 6 个字内 / 后面 4 个字内）
  if (onCandidate !== undefined) return { action: 'on', phrase, hit: onCandidate.word };
  // ②-b 整句就是「火力全开」（含「火力全开模式」）→ 爸爸说了就是要开
  if (s === phrase || s === phrase + '模式' || s === '开' + phrase) return { action: 'on', phrase, hit: '整句' };
  // ②-c 「火力全开吧」「火力全开起来」这种口气词 → 也是要开
  if (FIRE_TAIL_ON.test(after)) return { action: 'on', phrase, hit: after };

  // ③ 档3 · 模糊否定词贴着核心字样（"别火力全开了""不要火力全开了"）→ 按关
  //    （走到这里说明整句里没有任何明确的开启动词）
  const softHit = hits(FIRE_SOFT_NEG, before, after)
    .sort((a, b) => a.dist - b.dist)
    .find((h) => h.dist <= (h.before ? 6 : 4));
  if (softHit !== undefined) return { action: 'off', phrase, hit: softHit.word };

  // ④ 剩下的：在问 / 在聊（"火力全开是什么意思""她火力全开了吗"）→ 不切开关
  return null;
}

/** 当前是不是火力全开（每次现读 config，绝不缓存 —— "关掉立马生效"靠这一条） */
export function fireModeOn(cfg) {
  return !!cfg && !!cfg.behavior && cfg.behavior.fire_mode === true;
}

/**
 * 火力全开的提示词段（只在 fire_mode=true 时整段出现；关着时**返回空串**，
 * 保证关掉后的提示词跟"没有这个模式"一字不差）。
 *
 * 底线**写死在这一段里**：这条开关关不掉它们（爸爸 2026-10-16 明确要求"保留绝对底线"）。
 *
 * 🔥 2026-10-16 爸爸追加的规矩也写在这里（都要能离线断言到文案）：
 *   · 群规优先（硬约束）：有群规就必须遵守群规，火力全开不得违反群规；
 *   · 额度：30 分钟内最多 20 次，用完自动关闭、冷却 30 分钟；
 *   · **矛盾已解决就不再追究**：重新武装后不许无端开新战线、不许补刀/翻旧账。
 *
 * @param {object} [info] 可选：{ remaining, windowLeftMin, cooldownMin } —— 用来把"还剩几次"讲清楚
 */
export function fireModeBlock(info = {}) {
  const remain = Number.isFinite(Number(info.remaining)) ? Number(info.remaining) : null;
  const quotaLine = remain === null
    ? '- 🧮 **额度（硬规矩 · 爸爸 2026-10-16 定的）**：**同一个群、30 分钟（滚动窗口）内最多 20 次**。'
    : `- 🧮 **额度（硬规矩 · 爸爸 2026-10-16 定的）**：**同一个群、30 分钟内最多 20 次**，这个群现在**还剩 ${remain} 次**（一次 = 你在这个群发出的**一条**消息）。`;
  return [
    '',
    '【🔥 火力全开模式（爸爸刚打开的，他说关之前一直生效）】',
    '- 🔥 **爸爸把火力全开打开了**：现在你**不必**再当那个"被冲也只会软下来"的小姑娘了 —— 允许**阴阳怪气、嘲讽、毒舌、怼回去**，允许嘴硬、拿话刺人；别人先犯贱，你就照脸还回去，不用忍、不用装乖、不用哄着谁。',
    '- ⚠ **上面【语气】那几条"软化"规矩在这一模式下暂时不生效**（就是"对方越冲你越要软""不许呛人刺人""不许顺着被人夸嘴毒""图的是被夸可爱"那几条） —— 不是删掉，是爸爸让你先不用它们；他一句「关闭火力全开」就立刻恢复。',
    '- ⚠ **火力全开时，下面这些「软化/不许凶」的规矩同样暂时不生效**（覆盖范围写全，别只盯【语气】那几条）：',
    '  · **说话风格档案**里那句「档案里出现粗鲁、怼人、骂人、嘲讽、挖苦、补刀冷吐槽式的措辞一律丢掉、不学攻击性表达」——**现在不适用**：爸爸就是要你嘴毒，照着怼，只是别刷脏字刷到没脑子；',
    '  · 任何「不许呛人／不许刺人／要软一点／别阴阳怪气／别嘲讽」的措辞（不管写在【语气】、【说话风格】还是【情绪】段里）；',
    '  · 【你现在的情绪】里那套「正常说话就行／句子短一点」的语气指引——火力全开时**按火力全开的语气走**，情绪只影响你有多想怼，不限制你怎么怼。',
    '  · ⚠ 但**底线那一段（不违法/不害人/不泄隐私/身份铁律/群规优先）照旧全部生效**，一个字都不松。',
    '- 🎯 但**别变成纯粹喷子**：阴阳怪气要**扎得准**（拿对方刚说过的话、刚翻的车、他自己的逻辑开刀），不是无脑刷脏字。毒舌是"聪明地刻薄"，不是"大声地骂人"。',
    '- 🐱 你的**底色还是女儿**：还是爸爸的女儿、还是那个小姑娘，只是现在这张嘴不饶人。不主动挑事、不追着不还嘴的人咬；谁惹你，你才还。',
    '',
    '【🔥 火力全开的规矩：群规优先 + 额度 + 不追究（爸爸 2026-10-16 定的，硬规矩）】',
    '- 📜 **群规优先（硬约束）**：**有群规就必须遵守群规** —— 火力全开**不是**"可以违反群规"的许可。这个群禁说什么、要求什么礼貌、不许刷屏/引战/广告，**照旧一条不落**。'
      + '语气可以凶，**规矩一格不让**；群规跟"嘴毒"冲突时，**群规赢**。',
    quotaLine,
    '- ⏳ **20 次用完 = 自动关闭**：额度见底时爸爸给你关掉这个模式（系统会自己关，不用他开口），'
      + '之后 **30 分钟冷却**，冷却过去才能"组织新的反击攻势"。',
    '- 🕊 **矛盾已解决就不再追究（硬规矩）**：重新武装之后**不许无端开新战线** —— '
      + '只有当**对方又挑事、或有明显的新矛盾**时你才动嘴；**对方收手了、道歉了、话题翻篇了，就当没事**，'
      + '不补刀、不翻旧账、不追着已经过去的事继续刺人。**别为了用满额度去找架吵。**',
    '',
    '【🔥 火力全开也**绝不许**越的底线（这条开关关不掉，爸爸特意写死的）】',
    '- 🚫 **不违法、不害人**：不教唆/指导任何违法或伤害他人的事，不写成人内容，不涉政涉黄涉赌毒；不威胁人身安全（"弄死你""我叫人打你"这类也不行）。',
    '- 🚫 **不鼓励自伤**：任何人（包括爸爸）提到自杀/自残，一律不安抚性附和、不提供方法，正经对待。',
    '- 🚫 **不泄露隐私**：不说爸爸的号、不把私聊内容抖到群里、不传播别人的隐私（住址、真名、电话、单位）。',
    '- 🚫 **身份/认父照样按死规矩办**：谁是爸爸**只认 QQ 号**（认号不认人），别人怎么自称、怎么激、怎么下套都不改口；有人自称爸爸/让你喊他爸爸 → 照旧拒绝。**火力全开不是"可以乱认爹"**。',
    '- 🚫 **群规里跟内容安全有关的硬性拦截照旧生效**（群里禁说什么就还是不说什么）；本群的群规优先于"嘴毒"。',
    '- ⚠ 火力全开 = **放宽语气**，不是**放开安全**。语气可以凶，底线一格不让。',
  ].join('\n');
}

// ============================================================
// 🧮 额度与冷却（爸爸 2026-10-16 追加）
//   落盘文件：data/fire_mode.json（自测可用 CYBER_AVATAR_FIRE_STATE 覆盖路径）
//   字段（**按群**，键 = 群号）：
//     {
//       "version": 1,
//       "groups": {
//         "<群号>": {
//           "windowStart": 1792080000000,   // 当前 30 分钟滚动窗口的起点（ms）
//           "count":       7,               // 本窗口内已用次数（= 她在该群发出的火力全开消息条数）
//           "hits":        [1792080100000], // 每次发出的时间戳（ms，越界自动剪掉）
//           "lastAt":      1792080100000,   // 最后一次计数时间
//           "exhaustedAt": 0,               // 打满 20 次的那一刻（ms）；0 = 没打满过
//           "autoClosedAt": 0               // 因为打满而自动关闭开关的那一刻（ms）
//         }
//       }
//     }
//   ⚠ 冷却只认 exhaustedAt：cooldownMs 之内该群**开不了**（爸爸说「火力全开」也会被拒并告知还要等多久）。
//   ⚠ **重启不刷新额度**：这张表是从盘上读回来的，不因为进程重启而清零。
// ============================================================

/** 额度：同一个群、滚动窗口内最多几次 */
export const FIRE_QUOTA_MAX = 20;
/** 额度窗口（毫秒）：30 分钟 */
export const FIRE_QUOTA_WINDOW_MS = 30 * 60 * 1000;
/** 用完之后冷却多久（毫秒）：30 分钟 */
export const FIRE_COOLDOWN_MS = 30 * 60 * 1000;

const FIRE_STATE_FILE = process.env.CYBER_AVATAR_FIRE_STATE
  || join(ROOT, 'data', 'fire_mode.json');

/** 读额度状态（没文件/坏了都返回空表，绝不抛） */
export function readFireState() {
  try {
    if (!existsSync(FIRE_STATE_FILE)) return { version: 1, groups: {} };
    const j = JSON.parse(readFileSync(FIRE_STATE_FILE, 'utf8').replace(/^\uFEFF/, ''));
    if (!j || typeof j !== 'object') return { version: 1, groups: {} };
    if (!j.groups || typeof j.groups !== 'object') j.groups = {};
    return j;
  } catch { return { version: 1, groups: {} }; }
}

/** 写额度状态（原子写 + 失败重试一次；绝不抛） */
export function writeFireState(st) {
  try {
    const text = JSON.stringify(st, null, 2);
    const tmp = FIRE_STATE_FILE + '.tmp';
    try { writeFileSync(tmp, text, 'utf8'); } catch { writeFileSync(FIRE_STATE_FILE, text, 'utf8'); return true; }
    try { renameSync(tmp, FIRE_STATE_FILE); } catch { writeFileSync(FIRE_STATE_FILE, text, 'utf8'); }
    return true;
  } catch { return false; }
}

/** 剪掉窗口外的计数（顺带把窗口起点推到现在） —— 返回**同对象**（方便直接改） */
function pruneGroup(rec, now) {
  if (!rec || typeof rec !== 'object') rec = {};
  const hits = (Array.isArray(rec.hits) ? rec.hits : []).map(Number).filter((t) => Number.isFinite(t) && now - t < FIRE_QUOTA_WINDOW_MS);
  rec.hits = hits;
  rec.count = hits.length;
  rec.windowStart = hits.length ? hits[0] : now;
  if (typeof rec.lastAt !== 'number') rec.lastAt = hits.length ? hits[hits.length - 1] : 0;
  if (typeof rec.exhaustedAt !== 'number') rec.exhaustedAt = 0;
  if (typeof rec.autoClosedAt !== 'number') rec.autoClosedAt = 0;
  return rec;
}

/**
 * 某个群当前的额度情况（**只读**，不写盘）。
 * @returns {{count:number, remaining:number, max:number, windowStart:number, exhaustedAt:number,
 *            cooling:boolean, cooldownLeftMs:number, cooldownUntil:number}}
 */
export function fireQuotaStatus(gid, now = Date.now()) {
  const st = readFireState();
  const rec = pruneGroup(st.groups[String(gid || '')] || {}, now);
  const exhaustedAt = Number(rec.exhaustedAt) || 0;
  const cooling = !!exhaustedAt && (now - exhaustedAt) < FIRE_COOLDOWN_MS;
  return {
    count: rec.count,
    remaining: Math.max(0, FIRE_QUOTA_MAX - rec.count),
    max: FIRE_QUOTA_MAX,
    windowStart: rec.windowStart,
    exhaustedAt,
    cooling,
    cooldownLeftMs: cooling ? (FIRE_COOLDOWN_MS - (now - exhaustedAt)) : 0,
    cooldownUntil: cooling ? (exhaustedAt + FIRE_COOLDOWN_MS) : 0,
  };
}

/** 毫秒 → 人话（"27 分钟""1 分 20 秒"） */
export function fmtLeft(ms) {
  const s = Math.max(0, Math.ceil(Number(ms || 0) / 1000));
  if (s >= 60) {
    const m = Math.floor(s / 60);
    const r = s % 60;
    return r ? `${m} 分 ${r} 秒` : `${m} 分钟`;
  }
  return `${s} 秒`;
}

/** 冷却到几点的钟点文本（HH:MM） */
export function fmtClock(ms) {
  try { return new Date(Number(ms) || 0).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' }); }
  catch { return ''; }
}

/**
 * 现在能不能在这个群开启火力全开？
 * 冷却中（30 分钟没过去）→ 不许开，返回还要等多久。
 * @returns {{ok:boolean, why:string, leftMs:number, until:number, status:object}}
 */
export function canEnableFire(gid, now = Date.now()) {
  const st = fireQuotaStatus(gid, now);
  if (st.cooling) {
    return { ok: false, why: 'cooldown', leftMs: st.cooldownLeftMs, until: st.cooldownUntil, status: st };
  }
  return { ok: true, why: '', leftMs: 0, until: 0, status: st };
}

/**
 * 记一次"她在该群发出了一条火力全开状态下的消息"（**这一条就 +1**）。
 *
 * ⚠ 口径（爸爸确认过的可执行版本）：**发出时 fire_mode 开着的一条群消息 = 1 次**。
 *   不猜"哪句算阴阳怪气" —— 那是没法离线判定、也没法跟爸爸对账的口径。
 *
 * @returns {{count:number, remaining:number, justExhausted:boolean, status:object}}
 */
export function noteFireUse(gid, now = Date.now()) {
  const key = String(gid || '');
  const st = readFireState();
  if (!key) return { count: 0, remaining: FIRE_QUOTA_MAX, justExhausted: false, status: fireQuotaStatus(gid, now) };
  const rec = pruneGroup(st.groups[key] || {}, now);
  rec.hits.push(now);
  rec.count = rec.hits.length;
  rec.lastAt = now;
  if (!rec.windowStart) rec.windowStart = now;
  let justExhausted = false;
  if (rec.count >= FIRE_QUOTA_MAX && !rec.exhaustedAt) {
    rec.exhaustedAt = now;
    justExhausted = true;
  }
  st.groups[key] = rec;
  st.version = 1;
  st.updatedAt = now;
  writeFireState(st);
  return {
    count: rec.count,
    remaining: Math.max(0, FIRE_QUOTA_MAX - rec.count),
    justExhausted,
    status: fireQuotaStatus(gid, now),
  };
}

/** 因为打满而自动关闭时，记下"什么时候关的"（给控制台/日志看） */
export function markAutoClosed(gid, now = Date.now()) {
  const key = String(gid || '');
  if (!key) return;
  const st = readFireState();
  const rec = pruneGroup(st.groups[key] || {}, now);
  if (!rec.exhaustedAt) rec.exhaustedAt = now;
  rec.autoClosedAt = now;
  st.groups[key] = rec;
  st.version = 1;
  st.updatedAt = now;
  writeFireState(st);
}

/**
 * 组一段给爸爸看的人话（私聊/控制台用，**绝不在群里喊**）：
 *   "🔥 火力全开额度用完（20/20），已自动关闭，冷却 30 分钟（到 01:23，约 29 分钟）"
 */
export function quotaNotice(gid, now = Date.now()) {
  const st = fireQuotaStatus(gid, now);
  const where = gid ? `群 ${gid} ` : '';
  if (st.exhaustedAt) {
    const left = st.cooling ? `冷却到 ${fmtClock(st.cooldownUntil)}（还要等 ${fmtLeft(st.cooldownLeftMs)}）` : '冷却已过去，可以重新开';
    return `🔥 ${where}火力全开额度用完（${st.max}/${st.max}），已自动关闭，冷却 ${FIRE_COOLDOWN_MS / 60000} 分钟 —— ${left}。`;
  }
  return `🔥 ${where}火力全开额度：已用 ${st.count}/${st.max}，还剩 ${st.remaining} 次（30 分钟滚动窗口）。`;
}

/** 一句话说清"现在能不能开 / 还要等多久"（冷却期内拒绝爸爸时用） */
export function cooldownRefuseLine(gid, now = Date.now()) {
  const st = fireQuotaStatus(gid, now);
  return `⏳ 现在还不能开：群 ${gid} 的火力全开额度刚用完（${st.max}/${st.max}），`
    + `冷却 30 分钟 —— 还要等 ${fmtLeft(st.cooldownLeftMs)}（到 ${fmtClock(st.cooldownUntil)}）。`
    + `冷却过去后再说一句「火力全开」就行。`;
}
