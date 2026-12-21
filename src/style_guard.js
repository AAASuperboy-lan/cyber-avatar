// 🛡 文风护栏（爸爸 2026-09-26 晚："她写了一篇作文，注意不要让范文影响她的说话风格"）
// ─────────────────────────────────────────────────────────────────────────────
// 背景：她按爸爸发的一份《高中实用文写作训练（演讲稿写作）》范文（3361 字）写了一篇 1100 字演讲稿。
// 范文是**爸爸自己**发在群里的 —— 而她的说话风格档案（style.md）和本地模型语料恰恰是
// **从爸爸的群聊发言里学**的。要是不拦，下一次重建档案/语料就会把"一、什么是演讲稿…
// 演讲稿，又叫演说词，是在公开场合…"这种书面长文当成"爸爸平时怎么说话"学进去，
// 她的日常语气就会往书面报告腔跑。她**自己**写的长文同理（会被自己重复模仿）。
//
// 所以这里给三条判定：
//   · longFormInfo()   —— 这段文字是不是"长文/范文"（够长、或带论文体标记）
//   · styleSampleOk()  —— 能不能当"学说话"的素材（短、口语、不像范文）
//   · compressForContext() —— 上下文/提示词里把长文压成一句提示，别让它牵着语气走
//
// ⚠ 只用于**学风格**和**拼上下文**；不影响日记、记忆归档、任务履历那些"记事儿"的地方。
const DEFAULT_MAX = 150;

// 书面/范文体的标记。
// ⚠ 分两档：强标记（单独出现就算范文类）和弱标记（只有配上"够长/多段"才算）—— 
//   不然"《我们的使命》演讲稿写好了"这种**日常汇报**会被误伤（她平时也得能提"演讲稿"这两个字）。
export const ESSAY_MARKERS = [
  // —— 强标记：一眼就是范文/训练材料 ——
  /训练材料/, /参考范文/, /范文[：:]/, /优秀范文/,
  /^\s*[一二三四五六七八九十][、.．]/m,          // 一、什么是演讲稿
  /^\s*（[一二三四五六七八九十]）/m,             // （一）…
  /^\s*\d+[、.．]\s*\S/m,                        // 1. …
  /##\s/,                                        // markdown 标题（贴的是文档）
];
// —— 弱标记：出现这些词还不够，得同时"够长或多段"才当范文 ——
export const WEAK_ESSAY_MARKERS = [
  /作文/, /演讲稿/, /议论文/, /记叙文/, /说明文/, /字数要求/, /提纲/, /题目[：:]/, /同学们[，,：:]/, /大家好[，,：:]/,
];

/** 这段文字像不像"长文/范文"？（只判长短与文体，不判内容好坏） */
export function longFormInfo(text, { maxChars = DEFAULT_MAX } = {}) {
  const t = String(text ?? '').trim();
  const chars = t.replace(/\s+/g, '').length;
  if (!t) return { long: false, why: '', chars: 0 };
  if (chars > maxChars) return { long: true, why: `太长（${chars} 字 > ${maxChars}）`, chars };
  const paragraphs = t.split(/\n+/).filter((s) => s.trim().length > 0).length;
  if (paragraphs >= 3 && chars > maxChars * 0.5) return { long: true, why: `分段太多（${paragraphs} 段 / ${chars} 字）`, chars };
  for (const re of ESSAY_MARKERS) {
    if (re.test(t)) return { long: true, why: `像范文/书面文（命中 ${String(re).slice(0, 24)}）`, chars };
  }
  // 弱标记：只有在"不短"的时候才算（免得"演讲稿写好了"这种日常汇报被误伤）
  if (chars >= 80) {
    for (const re of WEAK_ESSAY_MARKERS) {
      if (re.test(t)) return { long: true, why: `像书面文（${chars} 字 + 命中 ${String(re).slice(0, 16)}）`, chars };
    }
  }
  return { long: false, why: '', chars };
}

/**
 * 能不能当"学说话"的素材：非空 + 不算长文/范文。
 * （攻击性那句由调用方用 guard.isHarshTone 再筛一遍，这里不管语气。）
 */
export function styleSampleOk(text, opts = {}) {
  const t = String(text ?? '').trim();
  if (!t) return false;
  return !longFormInfo(t, opts).long;
}

/**
 * 上下文里怎么显示这条消息：短消息原样；长文压成"前若干字 +（长文 N 字，已省略）"。
 * 这样模型知道"有人发了篇长文/她写过一篇长文"，但不会被它的书面腔带走。
 * keep=0 → 一个字都不留，只给一句"（长文 N 字，已省略）"（学风格用的语境里就该这么干）。
 */
export function compressForContext(text, { max = 120, keep = 60 } = {}) {
  const s = String(text ?? '');
  const flat = s.replace(/\s+/g, ' ').trim();
  const info = longFormInfo(s, { maxChars: max });
  if (!info.long) return s;
  const k = Math.max(0, Number(keep) || 0);
  const head = k > 0 ? `${flat.slice(0, k)}……` : '';
  return `${head}（长文 ${info.chars} 字，已省略；这是书面长文，不是平时的说话口气）`;
}

// ─────────────────────────────────────────────────────────────────────────────
// 🩸 2026-10-15 爸爸："我是说完一整句后加省略号，她写一半就省略号了。"
// ─────────────────────────────────────────────────────────────────────────────
// 现场：data/persona/style.md 里有两条**教她说到一半就停**的条目（人工已改对，
// 备份见 data/persona/style.md.bak-2026-10-15-风格修正）：
//   ✗ `- 常用「难道……」单独成句，留白不说完，如「难道……」`
//   ✗ `- 常用「……」单独成句表示无语`
// 但 style.md 是 tools/build_profile.mjs **跑模型生成的**：只要重跑一次，
// 这两条就会被学回来（模型从材料里"半句 + ……"的样本里总结出来的就是这个）。
// 所以约束必须加在**生成器**里，光手改档案治不了复发 —— 这里提供判定，
// build_profile.mjs 在写档前用它把这类条目丢掉，并在档案头部固定写上正确口径。
//
// ⚠ 判据刻意保守，两条：
//   ① 明着教"话别说完"（留白 / 不说完 / 说一半 / 半句断句…）——**但**这行如果是在
//      *禁止*它（"绝不半句就断"）就不算，那正是人工改对后的写法，不能误删。
//   ② 把省略号当"断句工具"（「……」单独成句…），又**没说**句子要完整
//      → 典型"写一半就省略号"。人工改对的那两条都带"完整/完整句末"，因此豁免。
export const ELLIPSIS_RULE = '省略号只放在**完整句末**（说完一整句再加）；半句断句、留白不说完、说到一半就省略号**不是可模仿的风格**——材料里出现过也不许学，更不许写成条目。';

// ①  "话别说完"类指令词
const FRAGMENT_WORDS = /留白|不说完|没说完|不说满|话不说全|说一半|说到一半|半句|欲言又止|话留一半|后半句|省掉后半|没下文/;
// ①的反面：这行在**禁止**它（"绝不半句就断""半句断句…不是可模仿的风格"）→ 豁免。
//   ⚠ 后半截是 2026-10-15 真跑之后补的：模型会把我喂给它的那条硬性要求**照抄成一条正文**
//   （「- 省略号只放在完整句末…；半句断句、留白不说完…不是可模仿的风格」），
//   只认"绝不+半句"（否定词在前）会把这条**正确口径**当坏条目误删（实测第 1 次真跑就误删 1 行）。
//   所以否定词在前、在后两种写法都认。
const NEGATED_FRAGMENT =
  /(绝不|不许|不准|不要|不能|别|禁止|勿|不得|从来不)[^。；\n]{0,14}(留白|不说完|没说完|不说满|话不说全|说一半|说到一半|半句|欲言又止|话留一半|后半句)/;
const NEGATED_AFTER =
  /(留白|不说完|没说完|不说满|话不说全|说一半|说到一半|半句|欲言又止|话留一半|后半句)[^。；\n]{0,24}(不算|不是|不属于|不许|别学|不许学|不要学|不能学|禁止|莫学)/;
// ②  省略号 + "当断句用"
const ELLIPSIS_TOKENS = /省略号|省略表达|……|\.\.\./;
const ELLIPSIS_AS_BREAK = /单独成句|独立成句|自成一句|单独一句|单独一行|单独占一行|当断句|做断句|断句用|用来断句/;
// ② 的豁免：这句已经说明了"句子要完整"
const COMPLETE_MARK = /完整|整句|每句都|句子要说完|要说完|才是完整/;

/** 这条风格条目是不是在教"半句断句/留白不说完/说到一半就省略号"？（是 → 不许进档案） */
export function fragmentStyleInfo(line) {
  const t = String(line ?? '').trim();
  if (!t) return { fragment: false, why: '' };
  const word = t.match(FRAGMENT_WORDS);
  if (word && !NEGATED_FRAGMENT.test(t) && !NEGATED_AFTER.test(t)) return { fragment: true, why: `教"话不说完"（${word[0]}）` };
  const brk = t.match(ELLIPSIS_AS_BREAK);
  if (brk && ELLIPSIS_TOKENS.test(t) && !COMPLETE_MARK.test(t) && !NEGATED_AFTER.test(t)) {
    return { fragment: true, why: `把省略号当断句用（${brk[0]}）且没说句子要完整` };
  }
  return { fragment: false, why: '' };
}

/** 按行过一遍档案：分出去要丢的条目和要留的正文（build_profile 落盘前调它） */
export function stripFragmentStyleLines(text) {
  const kept = [];
  const dropped = [];
  for (const l of String(text ?? '').split('\n')) {
    const info = fragmentStyleInfo(l);
    if (info.fragment) dropped.push({ line: l.trim(), why: info.why });
    else kept.push(l);
  }
  return { kept, dropped, text: kept.join('\n') };
}
