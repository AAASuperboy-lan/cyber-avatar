#!/usr/bin/env node
// 打包训练素材给本地 Qwen：
//   - data/qwen_training/corpus.jsonl  （OpenAI/ShareGPT 风格 messages 数据，可直接喂 LLaMA-Factory 等微调）
//   - data/qwen_training/Modelfile     （Ollama 模型定义：把说话风格作为 SYSTEM，立即可用的“人格化”Qwen）
// 规则与风格学习一致：只学群聊、只学本人（大号+小号）发言、默认最近 3 个月、群友只作语境。
// ⚠ 2026-09-26 两条"数据集卫生"修正：
//   1) 只吃群聊日志（文件名必须是纯数字群号）：data/logs/dm_*.jsonl 是私聊，私聊不算"群聊风格"，
//      而且私聊里对方就是本人 → 直接变成学习目标，必须排除。
//   2) 脱敏：语料里凡是"我自己的号"（napcat.self_id，即小号 100000001）一律不写数字——
//      语境里换成 [@我]、要学的回复里换成 [@某人]。否则模型会学会回复时 @ 自己的号，
//      在原群里表现为"自己戳自己"，是最典型的机器人特征。
//
// 用法：node tools/export_qwen_corpus.mjs [--months 3] [--context 6]
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isHarshTone } from '../src/guard.js';
// 🛡 文风护栏：长文/范文不进语料（爸爸 2026-09-26：别让范文影响她的说话风格）
import { styleSampleOk, longFormInfo, compressForContext } from '../src/style_guard.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 路径可以用环境变量改到临时目录（离线自测用）；真实运行不设这些变量，行为完全不变
const EXPORT_DIR = process.env.CYBER_AVATAR_EXPORT_DIR || join(ROOT, 'data', 'exports');
const LOG_DIR = process.env.CYBER_AVATAR_LOG_DIR || join(ROOT, 'data', 'logs');
const ARCHIVE_DIR = process.env.CYBER_AVATAR_ARCHIVE_DIR || join(ROOT, 'data', 'logs_archive');   // 夜间整理把当天日志搬到这里（sleep.js）
const OUT_DIR = process.env.CYBER_AVATAR_QWEN_DIR || join(ROOT, 'data', 'qwen_training');
const PERSONA_DIR = join(ROOT, 'data', 'persona');
mkdirSync(OUT_DIR, { recursive: true });

const args = process.argv.slice(2);
function argVal(flag) {
  const i = args.indexOf(flag);
  if (i !== -1 && args[i + 1]) return args[i + 1];
  const hit = args.find((a) => a.startsWith(flag + '='));
  return hit ? hit.slice(flag.length + 1) : '';
}
const months = Number(argVal('--months')) || 3;
const ctxN = Number(argVal('--context')) || 6;
const cutoff = months > 0 ? Date.now() - months * 30 * 86400000 : 0;

const cfg = JSON.parse(readFileSync(process.env.CYBER_AVATAR_CONFIG || join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
// ⚠ 同 build_profile：小号模式下 owner_qq 就是剑灵自己发言的账号（= napcat.self_id）。
//   把它并进"我"的集合，等于拿她自己（包括她越说越冲的话）当微调目标 → 自我强化。
//   这里同样把"她自己的号"排除掉；并且骂人/怼人的句子一律不进语料。
const surrogate = !!(cfg.target_qq && cfg.owner_qq && cfg.target_qq !== cfg.owner_qq);
const selfQq = String(cfg.napcat?.self_id || cfg.owner_qq || '');
const meSet = new Set(
  [cfg.target_qq, cfg.owner_qq]
    .filter(Boolean).map(String)
    .filter((q) => !(surrogate && q === selfQq)),
);
if (surrogate && selfQq) console.log(`语料：已排除剑灵自己的发言账号 ${selfQq}（否则等于学她自己）；学习对象 ${[...meSet].join('+') || '(空)'}`);

/** 日志文件名是不是"群聊"：实时日志按群号命名（100000011.jsonl），私聊是 dm_<QQ>.jsonl */
function isGroupLog(name) { return /^\d+\.jsonl$/.test(String(name)); }

/**
 * 脱敏：把"我自己的号"从文本里抹掉。
 *   as='我'   → 语境行（别人 @ 我）：[@100000001] 变成 [@我]
 *   as='某人' → 要模仿的回复：[@100000001] 变成 [@某人]（与 style.md 里"@人时把称呼放句首"一致）
 */
function desenseSelf(text, as) {
  const t = String(text ?? '');
  if (!selfQq) return t;
  return t.split('[@' + selfQq + ']').join('[@' + as + ']').split(selfQq).join(as);
}
const stylePath = join(PERSONA_DIR, 'style.md');
const style = existsSync(stylePath) ? readFileSync(stylePath, 'utf8').trim() : '';

const sysPrompt = [
  '你是 QQ 群里的一名普通群成员，用主人在群聊中的真实说话风格与人聊天。',
  '回复短小自然（1~4 句）、口语化，不用 markdown、不列清单，不要提自己是 AI。',
  '绝不骂人、绝不怼人、绝不阴阳怪气：只学主人的口头禅和句式，不学攻击性表达。',
  style ? '\n【说话风格档案】\n' + style : '',
].join('\n');

/** 递归列出目录下所有 .jsonl（logs_archive 是按日期分子目录存的）——只要群聊 */
function listJsonlDeep(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...listJsonlDeep(p));
    else if (e.name.endsWith('.jsonl') && isGroupLog(e.name)) out.push(p);
  }
  return out;
}

/** 读一个日志文件（data/logs/<群号>.jsonl 或 data/logs_archive/<日期>/<群号>.jsonl）→ 一行一条记录 */
function readLogFile(path, label) {
  const rows = readFileSync(path, 'utf8').split('\n').filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
    // ⚠ 2026-09-26 修：以前这里把"她自己发的"（ai:true）整行删掉 → 结果是**她的话从语境里消失了**，
    //   爸爸连着发的几条会粘成一段，语境为空 → 样本直接生不出来（自测里 3 条本人发言 → 0 样本）。
    //   现在保留她的发言当**语境**（她永远不会被当学习目标：isMine 只认 target_qq），
    //   但带刺的那几句仍然不进语境（免得模型顺着语境学语气）。
    .filter((r) => !(r.ai === true && isHarshTone(r.text)))
    .map((r) => ({ ts: r.t, name: r.name, qq: r.ai === true ? '' : r.uid, text: r.text, self: !!r.ai }))
    .filter((r) => !cutoff || r.ts >= cutoff);
  return rows.length ? { src: label, rows } : null;
}

function loadStreams() {
  const streams = [];
  if (existsSync(EXPORT_DIR)) {
    for (const f of readdirSync(EXPORT_DIR).filter((x) => x.endsWith('.jsonl'))) {
      const rows = readFileSync(join(EXPORT_DIR, f), 'utf8').split('\n').filter(Boolean)
        .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
        .map((r) => ({ ts: r.ts, name: r.sender, qq: r.qq, text: r.text }))
        .filter((r) => !cutoff || r.ts >= cutoff);
      if (rows.length) streams.push({ src: f, rows });
    }
  }
  if (existsSync(LOG_DIR)) {
    for (const f of readdirSync(LOG_DIR).filter((x) => x.endsWith('.jsonl') && isGroupLog(x))) {
      const s = readLogFile(join(LOG_DIR, f), 'logs/' + f);
      if (s) streams.push(s);
    }
  }
  // ⚠ 2026-09-26 修：夜间整理（sleep.js）会把当天日志搬去 data/logs_archive/<日期>/，
  //   只读 data/logs 的话，机器人睡一觉之后最新一天的对话就从语料里消失了。归档只读，绝不写回。
  for (const p of listJsonlDeep(ARCHIVE_DIR)) {
    const s = readLogFile(p, 'logs_archive/' + p.slice(ARCHIVE_DIR.length + 1).split('\\').join('/'));
    if (s) streams.push(s);
  }
  return streams;
}

function isMine(m) { return m.qq && meSet.has(String(m.qq)); }

// 🧽 2026-10-11 爸爸："更新一下吧，去掉垃圾信息" —— 上一版语料里混着一批**没法学的样本**：
//   实测 520 条里有 88 条"要学的那句"≤5 字，重复最多的是「[图片]」×10，还有「@迎， @迎， ……」这种
//   纯 @ + 省略号。拿这些当微调目标，等于教她"回 [图片] / 只会 @ 人"。这里统一判"没内容"。
const MARK_RE = /\[(?:图片|表情\d*|face:\d+|img:[^\]]*|at:\d+|reply:\d+|poke:\d+|文件|卡片消息|markdown|forward|视频|语音|音乐)[^\]]*\]/gi;
/** 去掉所有标记/@人/标点/表情之后**真正剩几个字**（"有内容"才算可学） */
function contentChars(text) {
  return String(text ?? '')
    .replace(MARK_RE, ' ')
    .replace(/\[[^\]]{0,30}\]/g, ' ')                 // 其它方括号标记（[某人]、[省略] …）
    .replace(/[@＠][^\s，,。！!？?、；;]*/g, ' ')      // 纯 @某人
    .replace(/[\s\p{P}\p{S}]+/gu, '')                 // 空白/标点/符号（含表情）
    .length;
}
/** 这条"要学的话"算不算垃圾；返回 '' 表示留下 */
function junkReason(text) {
  const t = String(text ?? '').trim();
  if (!t) return 'empty';
  if (contentChars(t) === 0) return 'no-content';     // [图片]/[表情21]/纯 @/纯标点/纯表情
  return '';
}

/** 能被当训练目标的句子：非空、不带攻击性、**也不是长文/范文** */
function styleUsable(text) {
  const t = String(text ?? '').trim();
  return !!t && !isHarshTone(t) && styleSampleOk(t);
}

const streams = loadStreams();
let samples = 0, mineCount = 0;
const junk = {};                       // 垃圾原因 → 丢掉多少句
const dupSeen = new Map();             // 要学的那句话 → 已经出现几次（同句最多留 maxDup 次）
const maxDup = Math.max(1, Number(argVal('--max-dup')) || 2);
const lines = [];
for (const { rows } of streams) {
  let i = 0;
  while (i < rows.length) {
    if (!isMine(rows[i])) { i++; continue; }
    const start = Math.max(0, i - ctxN);
    const ctxLines = rows.slice(start, i).map((r) => {
      const who = isMine(r) ? '我' : `${r.name || '群友'}(${r.qq || '?'})`;
      // 🛡 语境里的长文一律压成一句占位（keep:0）——不然那份 3361 字范文会以"语境"的身份躺进语料里
      return `${who}：${desenseSelf(compressForContext(r.text, { keep: 0 }), '我')}`;
    });
    const mine = [];
    while (i < rows.length && isMine(rows[i])) {
      const raw = String(rows[i].text ?? '').trim();
      const why = junkReason(raw);
      if (why) { junk[why] = (junk[why] || 0) + 1; mineCount++; i++; continue; }   // 🧽 垃圾：不学
      if (styleUsable(raw)) {
        const line = desenseSelf(raw, '某人');
        const key = line.replace(/\s+/g, '');
        const n = dupSeen.get(key) || 0;
        if (n >= maxDup) { junk['too-duplicate'] = (junk['too-duplicate'] || 0) + 1; }
        else { dupSeen.set(key, n + 1); mine.push(line); }
      } else {
        junk['long-or-harsh'] = (junk['long-or-harsh'] || 0) + 1;
      }
      mineCount++; i++;
    }
    if (!mine.length || !ctxLines.length) continue;
    // 整条样本兜底：三句加起来都没内容（比如只剩 [图片]）→ 整条丢掉
    if (contentChars(mine.join(' ')) === 0) { junk['sample-no-content'] = (junk['sample-no-content'] || 0) + 1; continue; }
    lines.push(JSON.stringify({
      messages: [
        { role: 'system', content: sysPrompt },
        { role: 'user', content: '群里最近的对话：\n' + ctxLines.join('\n') + '\n\n请以我的口吻回复最新一条消息，只输出回复正文。' },
        { role: 'assistant', content: mine.join('\n') },
      ],
    }));
    samples++;
  }
}

writeFileSync(join(OUT_DIR, 'corpus.jsonl'), lines.join('\n') + '\n', 'utf8');

// 顺带切分训练/验证集，方便以后做 LoRA 微调（LLaMA-Factory / llama.cpp 都能直接吃）
const shuffled = [...lines];
for (let i = shuffled.length - 1; i > 0; i--) {
  const j = Math.floor(Math.random() * (i + 1));
  [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
}
const valCount = shuffled.length >= 20 ? Math.max(1, Math.round(shuffled.length * 0.1)) : 0;
const trainLines = shuffled.slice(valCount);
const valLines = shuffled.slice(0, valCount);
writeFileSync(join(OUT_DIR, 'train.jsonl'), trainLines.join('\n') + (trainLines.length ? '\n' : ''), 'utf8');
writeFileSync(join(OUT_DIR, 'val.jsonl'), valLines.join('\n') + (valLines.length ? '\n' : ''), 'utf8');

// Ollama Modelfile：把风格档案作为 SYSTEM，立即得到“像你”的本地模型
// 基座固定用 base_model（默认 qwen2.5:3b），不要用我们自己的 cyber-avatar，避免自我叠加
const base = (cfg.local_llm && cfg.local_llm.base_model) || 'qwen2.5:3b';
const escape = (s) => s.replace(/"""/g, '\\"\\"\\"');
const modelfile = [
  `FROM ${base}`,
  'PARAMETER temperature 1.0',
  'PARAMETER num_ctx 4096',
  'PARAMETER num_predict 160',
  'SYSTEM """' + escape(sysPrompt) + '"""',
  '',
].join('\n');
writeFileSync(join(OUT_DIR, 'Modelfile'), modelfile, 'utf8');

console.log(`素材来源: ${streams.length} 个会话文件 | 本人发言 ${mineCount} 条 | 生成训练样本 ${samples} 条`);
const junkTotal = Object.values(junk).reduce((a, b) => a + b, 0);
if (junkTotal) {
  const name = { 'no-content': '纯占位/纯@/纯标点', 'too-duplicate': `同一句重复超过 ${maxDup} 次`, 'long-or-harsh': '长文范文或带刺', 'sample-no-content': '整条样本没内容', empty: '空句' };
  console.log(`🧽 去掉的垃圾 ${junkTotal} 句：` + Object.entries(junk).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${name[k] || k} ${v}`).join(' ｜ '));
}
console.log(`✔ 已写入 ${join(OUT_DIR, 'corpus.jsonl')}（全量）`);
console.log(`✔ 已写入 ${join(OUT_DIR, 'train.jsonl')}（训练 ${trainLines.length} 条）/ ${join(OUT_DIR, 'val.jsonl')}（验证 ${valLines.length} 条）`);
console.log(`✔ 已写入 ${join(OUT_DIR, 'Modelfile')} （基础模型: ${base}）`);
console.log('下一步（可选）：');
console.log('  1) 立即可用（无需训练）：ollama create cyber-avatar -f data/qwen_training/Modelfile');
console.log('     然后把这些指令的本地模型名填成 cyber-avatar 即可让兜底 Qwen 也带你的口吻。');
console.log('  2) 真正微调：用 corpus.jsonl 走 LLaMA-Factory / llama.cpp 的 LoRA 流程（见 data/qwen_training/README.md）。');
