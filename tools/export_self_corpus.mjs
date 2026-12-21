#!/usr/bin/env node
// 🧬 把"她自己的语气"炼成语料（爸爸 2026-10-11："她已经有自己的个性了，固定下来吧，
//    把她这段时间的对话炼成伪训练集吧（其实也可以是真训练集）"）
// ─────────────────────────────────────────────────────────────
// 跟 tools/export_qwen_corpus.mjs 的区别（那份学的是**爸爸**的说话风格）：
//   这份学的是**她自己**——assistant = 她真实发过的话，user = 当时的群聊上下文，
//   system = 她**本来的身份**（直接取 src/prompt.js 的 buildPersonaCore，跟线上同一份，
//   不是另写一份人设，免得"训练时是一个人、上线是另一个人"）。
//
// 产出（默认 data/self_corpus/）：
//   corpus.jsonl   全量样本（OpenAI/ShareGPT 风格 messages）→ 可直接拿去微调（真训练集）
//   train.jsonl / val.jsonl   训练/验证切分
//   fewshot.md     人读版：挑 K 条最好的「群里在聊什么 → 她怎么回」→ 这是"伪训练集"的用法：
//                  把这几条塞进提示词当示例，她说话就更稳、更不容易被群友带跑
//   README.md      说明 + 用法 + 统计
//
// 作息/口径：
//   · 只吃**群聊**日志（data/logs/<群号>.jsonl + data/logs_archive/<日期>/<群号>.jsonl）；
//     私聊要的话加 --with-dm（默认不吃：私聊是 1v1，语境不具代表性）
//   · 只当"她自己"的发言是学习目标（ai:true）；系统播报（踢人/入群/欢迎）不算
//   · 卫生：纯占位/纯 @/纯标点不要、同一句最多留 maxDup 次、带刺/长文不要
//   · 脱敏：@ 别人的号写成 [@某人]；[reply:…] 标记去掉
//
// 用法：node tools/export_self_corpus.mjs [--days 30] [--context 6] [--max-dup 2]
//                                       [--min-chars 2] [--max-chars 150] [--with-dm] [--fewshot 40]
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOG_DIR = join(ROOT, 'data', 'logs');
const ARCHIVE_DIR = join(ROOT, 'data', 'logs_archive');

const argsList = process.argv.slice(2);
function argVal(flag, dflt = '') {
  const i = argsList.indexOf(flag);
  if (i !== -1 && argsList[i + 1] && !argsList[i + 1].startsWith('--')) return argsList[i + 1];
  const hit = argsList.find((a) => a.startsWith(flag + '='));
  return hit ? hit.slice(flag.length + 1) : dflt;
}
const hasFlag = (f) => argsList.includes(f);
const days = Number(argVal('--days', 0)) || 0;             // 0 = 不限
const ctxN = Number(argVal('--context', 6)) || 6;
const maxDup = Math.max(1, Number(argVal('--max-dup', 2)) || 2);
const minChars = Math.max(1, Number(argVal('--min-chars', 2)) || 2);
const maxChars = Math.max(10, Number(argVal('--max-chars', 150)) || 150);
const withDm = hasFlag('--with-dm');
const fewshotN = Math.max(1, Number(argVal('--fewshot', 40)) || 40);
const OUT_DIR = join(ROOT, argVal('--out', 'data/self_corpus').replace(/\//g, '\\'));
const cutoff = days > 0 ? Date.now() - days * 86400000 : 0;

const cfg = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
const { buildPersonaCore } = await import(new URL('../src/prompt.js', import.meta.url).href);
const { isHarshTone } = await import(new URL('../src/guard.js', import.meta.url).href);
const spirit = cfg.spirit_name || '女儿';

// 她本来的身份（跟线上同一个函数）——顺手把"说话风格档案"那段去掉：那份学的是爸爸，
// 这份语料要固定的是**她自己**，不该把爸爸的口头禅再喂一遍。
const core = String(buildPersonaCore({ spirit, dad: String(cfg.target_qq || ''), mode: 'chat' }) || '')
  .split('【说话风格档案')[0]
  .trim();
const sysPrompt = [
  core,
  '',
  `下面是你（${spirit}）在 QQ 群里真实出现过的对话。请**用你自己一贯的说话方式**回复最后一句话：短、口语化、有你的脾气，不要 markdown、不列清单、不提自己是 AI。`,
].join('\n');

mkdirSync(OUT_DIR, { recursive: true });

// ---------------- 卫生：什么算"没内容"的发言 ----------------
const MARK_RE = /\[(?:图片|表情\d*|face:\d+|img:[^\]]*|at:\d+|reply:\d+|poke:\d+|文件|卡片消息|markdown|forward|视频|语音|音乐)[^\]]*\]/gi;
const contentChars = (text) => String(text ?? '')
  .replace(MARK_RE, ' ')
  .replace(/\[[^\]]{0,30}\]/g, ' ')
  .replace(/[@＠][^\s，,。！!？?、；;]*/g, ' ')
  .replace(/[\s\p{P}\p{S}]+/gu, '')
  .length;
const NOTICE_RE = /^(👋|🎉|⚠|📋|🛠|🧹|🔧)|被踢|退群|入群|撤回了一条|已设为管理员|欢迎.*加入/;
function junkReason(text) {
  const t = String(text ?? '').trim();
  if (!t) return 'empty';
  if (NOTICE_RE.test(t)) return 'notice';                 // 系统播报，不是她的话
  if (contentChars(t) === 0) return 'no-content';          // [图片]/[表情21]/纯 @/纯标点
  if (contentChars(t) < minChars) return 'too-short';
  if (contentChars(t) > maxChars) return 'too-long';
  if (isHarshTone(t)) return 'harsh';
  return '';
}
/** 脱敏 + 去格式标记（assistant 与语境都过一遍）：
 *   · [reply:123] → 去掉；[@123]/[at:123] → [@某人]（不留具体 QQ 号）
 *   · [表情182]/[face:12]/[图片]/[动画表情]… → 去掉
 *     （她现在**不发 QQ 表情**了——发送层直接拦掉；语料里留着等于教她发）
 */
function clean(text) {
  return String(text ?? '')
    .replace(/\[reply:\d+\]/gi, '')
    .replace(/\[(?:at|poke):(\d+)\]/gi, '[@某人]')
    .replace(/\[@(\d+)\]/gi, '[@某人]')
    .replace(/\[(?:表情\d*|face:\d+|图片|动画表情|表情包|贴图|闪照|视频|语音|音乐|文件|卡片消息|markdown|forward)\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------- 读日志 ----------------
function readRows(file) {
  return readFileSync(file, 'utf8').split('\n').filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
    .filter((r) => !cutoff || (Number(r.t) || 0) >= cutoff)
    .sort((a, b) => (Number(a.t) || 0) - (Number(b.t) || 0));
}
function listLogFiles() {
  const out = [];
  // 🧹 2026-10-11：只吃**她真实在的群**（config.groups 里有的）。
  //   为什么：自测 fixture 群 991001（小明/女儿，uid 70001/90001）被夜间归档搬进了 logs_archive，
  //   光看"文件名是数字"就当成群聊 → 混进 57 处假对话。按配置白名单过滤后就不会再进来。
  const realGroups = new Set(Object.keys(cfg.groups || {}));
  const ok = (name) => (/^\d+\.jsonl$/.test(name) && realGroups.has(name.replace('.jsonl', '')))
    || (withDm && /^dm_\d+\.jsonl$/.test(name));
  for (const dir of [LOG_DIR, ARCHIVE_DIR]) {
    if (!existsSync(dir)) continue;
    const walk = (d) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (ok(e.name)) out.push(p);
      }
    };
    walk(dir);
  }
  return out;
}

const files = listLogFiles();
const junk = {};
const dupSeen = new Map();
const lines = [];
let mineCount = 0, samples = 0;
const perGroup = new Map();
let spanFrom = Infinity, spanTo = 0;

for (const f of files) {
  const gid = f.split(/[\\/]/).pop().replace('.jsonl', '');
  const rows = readRows(f);
  let i = 0;
  while (i < rows.length) {
    if (rows[i].ai !== true) { i++; continue; }
    const mine = [];
    const firstTs = Number(rows[i].t) || 0;
    const ctxLines = rows.slice(Math.max(0, i - ctxN), i)
      .map((r) => `${r.ai === true ? spirit : (r.name || '群友')}${r.ai === true ? '' : `(${r.uid || '?'})`}：${clean(String(r.text || '')).slice(0, 120)}`);
    while (i < rows.length && rows[i].ai === true) {
      const raw = String(rows[i].text || '').trim();
      const why = junkReason(raw);
      mineCount++;
      if (why) junk[why] = (junk[why] || 0) + 1;
      else {
        const t = clean(raw);
        if (contentChars(t) < minChars) { junk[why || 'no-content'] = (junk[why || 'no-content'] || 0) + 1; continue; }
        const key = t.replace(/\s+/g, '');
        const n = dupSeen.get(key) || 0;
        if (n >= maxDup) junk['too-duplicate'] = (junk['too-duplicate'] || 0) + 1;
        else { dupSeen.set(key, n + 1); mine.push(t); }
      }
      i++;
    }
    if (!mine.length || !ctxLines.length) continue;
    lines.push(JSON.stringify({
      messages: [
        { role: 'system', content: sysPrompt },
        { role: 'user', content: '群里最近的对话：\n' + ctxLines.join('\n') + '\n\n请用你自己的口吻回复最后一句。' },
        { role: 'assistant', content: mine.join('\n') },
      ],
    }));
    samples++;
    perGroup.set(gid, (perGroup.get(gid) || 0) + 1);
    spanFrom = Math.min(spanFrom, firstTs);
    spanTo = Math.max(spanTo, firstTs);
  }
}

writeFileSync(join(OUT_DIR, 'corpus.jsonl'), lines.join('\n') + '\n', 'utf8');
const shuffled = [...lines];
for (let i = shuffled.length - 1; i > 0; i--) {
  const j = Math.floor(Math.random() * (i + 1));
  [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
}
const valCount = shuffled.length >= 20 ? Math.max(1, Math.round(shuffled.length * 0.1)) : 0;
writeFileSync(join(OUT_DIR, 'train.jsonl'), shuffled.slice(valCount).join('\n') + (shuffled.length - valCount ? '\n' : ''), 'utf8');
writeFileSync(join(OUT_DIR, 'val.jsonl'), shuffled.slice(0, valCount).join('\n') + (valCount ? '\n' : ''), 'utf8');

// ---------------- 伪训练集：人读版 few-shot ----------------
const parse = (l) => { try { return JSON.parse(l); } catch { return null; } };
const rows2 = lines.map(parse).filter(Boolean);
const asst = rows2.map((r) => r.messages[2].content);
const avg = (a) => (a.length ? Math.round(a.reduce((s, x) => s + x.length, 0) / a.length * 10) / 10 : 0);
const bucket = { '≤5': 0, '6~15': 0, '16~40': 0, '41~80': 0, '>80': 0 };
for (const t of asst) { const n = t.length; if (n <= 5) bucket['≤5']++; else if (n <= 15) bucket['6~15']++; else if (n <= 40) bucket['16~40']++; else if (n <= 80) bucket['41~80']++; else bucket['>80']++; }
// 挑示例：长度 8~60 字、不重复、按时间倒序（最近的语气最像现在的她）
const picked = [];
const seen = new Set();
for (const r of [...rows2].reverse()) {
  const a = r.messages[2].content;
  if (a.length < 8 || a.length > 60) continue;
  const k = a.replace(/\s+/g, '');
  if (seen.has(k)) continue;
  seen.add(k);
  picked.push(r);
  if (picked.length >= fewshotN) break;
}
const fewLines = [
  `# 女儿的"伪训练集"（few-shot 示例，${picked.length} 条）`,
  '',
  `> 由 tools/export_self_corpus.mjs 从她 ${spanFrom ? new Date(spanFrom).toLocaleDateString('sv-SE') : '?'} ~ ${spanTo ? new Date(spanTo).toLocaleDateString('sv-SE') : '?'} 的真实群聊里挑出来的。`,
  '> 用法：把下面每条的「群里在聊」+「女儿回」原样放进提示词当示例，能让她的语气更稳、更不容易被群友带跑。',
  '',
];
for (const r of picked) {
  fewLines.push('---', '**群里在聊：**', '```', r.messages[1].content, '```', '**女儿回：**', '```', r.messages[2].content, '```', '');
}
writeFileSync(join(OUT_DIR, 'fewshot.md'), fewLines.join('\n'), 'utf8');

const junkTotal = Object.values(junk).reduce((a, b) => a + b, 0);
const junkName = { notice: '系统播报（踢人/入群/欢迎）', 'no-content': '纯占位/纯@/纯标点', 'too-short': `去标记后不足 ${minChars} 字`, 'too-long': `超过 ${maxChars} 字`, harsh: '带刺/怼人', 'too-duplicate': `同一句重复超过 ${maxDup} 次`, empty: '空句' };
const stat = {
  files: files.length, mineCount, samples, junk, junkTotal,
  avgLen: avg(asst), bucket,
  span: { from: spanFrom === Infinity ? 0 : spanFrom, to: spanTo },
  perGroup: Object.fromEntries([...perGroup.entries()].sort((a, b) => b[1] - a[1])),
  fewshot: picked.length, withDm,
};
writeFileSync(join(OUT_DIR, 'stats.json'), JSON.stringify(stat, null, 2), 'utf8');

const readme = [
  '# 女儿自己的语料（"固定她的个性"用）',
  '',
  `生成：\`node tools/export_self_corpus.mjs ${argsList.join(' ')}\``,
  '',
  '| 文件 | 用途 |',
  '|---|---|',
  '| `corpus.jsonl` | 全量样本（system=她的人设 / user=当时群聊 / assistant=她真实说的话）→ **真训练集**，可直接拿去微调 |',
  '| `train.jsonl` / `val.jsonl` | 训练 / 验证切分 |',
  '| `fewshot.md` | 人读版示例 → **伪训练集**：把这几条塞进提示词当示例 |',
  '| `stats.json` | 生成统计（条数、长度分布、按群分布、丢掉的垃圾） |',
  '',
  `统计：素材 ${stat.files} 个日志文件｜她的发言 ${stat.mineCount} 条｜成样本 **${stat.samples} 条**｜平均 ${stat.avgLen} 字｜`,
  `时间跨度 ${stat.span.from ? new Date(stat.span.from).toLocaleString('zh-CN', { hour12: false }) : '?'} → ${stat.span.to ? new Date(stat.span.to).toLocaleString('zh-CN', { hour12: false }) : '?'}｜`,
  `去掉 ${junkTotal} 条（${Object.entries(junk).map(([k, v]) => `${junkName[k] || k} ${v}`).join('、') || '无'}）`,
  '',
  '查看：`node tools/view_training.mjs --dir data/self_corpus`',
  '',
].join('\n');
writeFileSync(join(OUT_DIR, 'README.md'), readme, 'utf8');

console.log(`素材: ${files.length} 个日志文件（${withDm ? '含私聊' : '只群聊'}）｜她的发言 ${mineCount} 条｜成样本 ${samples} 条`);
console.log(`🧽 去掉 ${junkTotal} 条：` + (junkTotal ? Object.entries(junk).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${junkName[k] || k} ${v}`).join(' ｜ ') : '无'));
console.log(`长度：平均 ${stat.avgLen} 字 ｜ 分布 ${Object.entries(bucket).map(([k, v]) => `${k}字 ${v}`).join(' / ')}`);
console.log(`时间跨度：${stat.span.from ? new Date(stat.span.from).toLocaleString('zh-CN', { hour12: false }) : '?'} → ${stat.span.to ? new Date(stat.span.to).toLocaleString('zh-CN', { hour12: false }) : '?'}`);
console.log(`按群：` + Object.entries(stat.perGroup).map(([k, v]) => `${k} ${v} 条`).join(' ｜ '));
console.log(`✔ ${join(OUT_DIR, 'corpus.jsonl')}（全量）+ train/val + fewshot.md（${picked.length} 条示例）+ README.md`);
console.log('看语料：node tools/view_training.mjs --dir data/self_corpus');
