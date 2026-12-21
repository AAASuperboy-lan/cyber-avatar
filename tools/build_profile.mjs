#!/usr/bin/env node
// 用 DeepSeek 从“本人参与的对话”中提炼说话风格档案 → data/persona/style.md
//
// 素材来源：
//   1) tools/parse_qq_export.mjs 解析出的 data/exports/*.jsonl（历史导出）
//   2) 剑灵在线期间实时记录的 data/logs/*.jsonl
//   3) 夜间整理搬走的 data/logs_archive/<日期>/*.jsonl（同一批原始记录，只读不改）
// 学习对象（被模仿的人）：优先 target_qq（小号模式=大号），否则 owner_qq。
// 匹配：QQ 号 == 学习对象 QQ；找不到再用昵称兜底（--name）。
//
// ⚠ 2026-09-26 修：**日志和导出里"QQ 号"的字段名不一样**——
//   data/exports/*.jsonl 是 qq（parse_qq_export.mjs 写的），
//   data/logs/*.jsonl 是 uid（实时记录写的，压根没有 qq 字段）。
//   旧 isOwnerMsg() 只认 m.qq → 日志里爸爸的发言一条都匹配不上（当时日志里有 444 条），
//   而昵称兜底（config 里两个 nickname_default 都是空串）也兜不住 →
//   档案只学到 09-12 旧导出的 22 行。现在 qq / uid 都认（跑 --dry-run 会打印匹配条数）。
//
// 用法：
//   node tools/build_profile.mjs [--max-chunks 8] [--name 被模仿者的昵称]
//   node tools/build_profile.mjs --out data/tmp/style-test.md   # 🧪 写到别处（绝不覆盖线上 data/persona/style.md），用来验证过滤效果
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isHarshTone } from '../src/guard.js';
// 🛡 文风护栏：长文/范文不进说话风格档案（爸爸 2026-09-26：别让范文影响她的说话风格）
import { styleSampleOk, longFormInfo, stripFragmentStyleLines, ELLIPSIS_RULE } from '../src/style_guard.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXPORT_DIR = join(ROOT, 'data', 'exports');
const LOG_DIR = join(ROOT, 'data', 'logs');
const ARCHIVE_DIR = join(ROOT, 'data', 'logs_archive');   // 夜间整理把当天日志搬到这里（sleep.js）
const PERSONA_DIR = join(ROOT, 'data', 'persona');
mkdirSync(PERSONA_DIR, { recursive: true });

const args = process.argv.slice(2);
// 同时支持 --flag=值 与 --flag 值 两种写法
function argVal(flag) {
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1]) return args[idx + 1];
  const hit = args.find((a) => a.startsWith(flag + '='));
  return hit ? hit.slice(flag.length + 1) : '';
}
const maxChunks = Number(argVal('--max-chunks')) || 8;
const nameOverride = argVal('--name');
const dryRun = args.includes('--dry-run');   // 只打印"会拿哪些发言去学"，不调模型、不写文件
// 🧪 验证用：把结果写到别的路径（默认写线上 data/persona/style.md）。
//    "防半句省略号复发"这种改动必须**真跑一遍**才算验证过，但线上档案是人工改对的、
//    不能拿它当试验田 → 加这个开关，跑完只往临时文件里写，线上一个字都不动。
const outOverride = argVal('--out');
// 时间窗口：说话风格会变化，只学最近 N 个月（默认 3 个月，传 0 表示不限）
const months = Number(argVal('--months')) || 3;
const cutoff = months > 0 ? Date.now() - months * 30 * 24 * 3600 * 1000 : 0;

let cfg = {};
try { cfg = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, '')); } catch {}

// 学习对象（被模仿的人）= 主人（真人）本人的号。
//
// ⚠ 2026-09-25 修：**绝不能把"剑灵自己发言的账号"也算进学习对象。**
//   小号模式下 config.owner_qq 就是剑灵实际发言的账号（= napcat.self_id），
//   旧代码 `new Set([target_qq, owner_qq])` 把她的号并进了【本人】→
//   style.md 里"她本人的说话风格"学的其实是**她自己说过的话**，
//   而 prompt.js 又把 style.md 当"模仿它"喂回给她 →
//   她越冲，档案越冲，下一轮越像"我就是这么说话的"：**攻击力随使用次数自我强化**。
//   这条回路现在切断：小号模式下 owner_qq（= self_id）不算本人。
const surrogate = !!(cfg.target_qq && cfg.owner_qq && cfg.target_qq !== cfg.owner_qq);
const selfQq = String(cfg.napcat?.self_id || cfg.owner_qq || '');
const meQQSet = new Set(
  [cfg.target_qq, cfg.owner_qq]
    .filter(Boolean).map(String)
    .filter((q) => !(surrogate && q === selfQq)),
);
const meQQList = [...meQQSet];
const learnNick = nameOverride || cfg.target_nickname_default || cfg.owner_nickname_default || '';
if (surrogate && selfQq) {
  console.log(`学习对象：${meQQList.join('+') || '(空)'}；已排除剑灵自己的发言账号 ${selfQq}（否则等于学她自己）。`);
}

/**
 * 能被当风格素材的发言：非空、**不带攻击性**、而且**不是长文/范文**。
 * 主人自己随手骂人/怼人的话也不许进档案——档案是用来"模仿"的，
 * 里面一旦出现脏话和怼人腔，女儿就会照着学（爸爸 2026-09-25 明确要求）。
 * ⚠ 2026-09-26 补：爸爸在群里发过一篇 3361 字的《演讲稿写作》训练材料（范文），
 *   它也会被当"爸爸的说话风格"学进去 → 她的日常语气就会变成书面报告腔。
 *   长文/范文一律不进档案（判定见 src/style_guard.js）。
 */
function styleUsable(text) {
  const t = String(text ?? '').trim();
  if (!t) return false;
  if (!styleSampleOk(t)) return false;
  return !isHarshTone(t);
}

async function callDeepSeek(messages) {
  const ds = cfg.deepseek || {};
  if (!ds.api_key) throw new Error('config.json 未配置 deepseek.api_key');
  const res = await fetch((ds.base_url || 'https://api.deepseek.com').replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ds.api_key}` },
    body: JSON.stringify({ model: ds.model || 'deepseek-chat', messages, temperature: 0.4, stream: false }),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + (await res.text()).slice(0, 200));
  const data = await res.json();
  return (data?.choices?.[0]?.message?.content || '').trim();
}

// ---------- 收集素材 ----------
function loadExportFiles() {
  const out = [];
  if (!existsSync(EXPORT_DIR)) return out;
  for (const f of readdirSync(EXPORT_DIR)) {
    if (!f.endsWith('.jsonl')) continue;
    const stream = readFileSync(join(EXPORT_DIR, f), 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    if (stream.length) out.push({ file: f, stream });
  }
  return out;
}

/** 日志文件名是不是"群聊"：实时日志按群号命名（100000011.jsonl），私聊是 dm_<QQ>.jsonl */
// ⚠ 2026-09-26：私聊不算"群聊风格"，而且私聊对象就是本人 → 会被当成学习目标。只吃群聊。
function isGroupLog(name) { return /^\d+\.jsonl$/.test(String(name)); }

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

function loadObservedLogs() {
  const out = [];
  // ⚠ 2026-09-26 修：**夜间整理会把当天日志搬去 data/logs_archive/<日期>/**（sleep.js）。
  //   只读 data/logs 的话，机器人每天睡一觉，最新一天的发言就从学习素材里消失了
  //   （当天 444 条本人发言里 35 条就是这样"凭空少掉"的）。归档是同一批原始数据，
  //   这里一并当素材读，只读不改——绝不写回 data/logs*。
  const sources = [
    ...(existsSync(LOG_DIR) ? readdirSync(LOG_DIR).filter((f) => f.endsWith('.jsonl') && isGroupLog(f)).map((f) => ({ path: join(LOG_DIR, f), label: f })) : []),
    ...listJsonlDeep(ARCHIVE_DIR).map((p) => ({ path: p, label: 'logs_archive/' + p.slice(ARCHIVE_DIR.length + 1).split('\\').join('/') })),
  ];
  for (const { path, label } of sources) {
    const rows = readFileSync(path, 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    // ⚠ 只丢掉"剑灵自己发的"（ai:true），**群友发言必须整条留住**：
    //   旧代码在这里就按 uid+styleUsable 过滤，等于把"本人发言前面的语境"全删了，
    //   buildBlocks 拿不到上下文、而且删行会让原本连续的发言被切断。
    //   过滤攻击性交给 buildBlocks 里的 styleUsable（只约束【本人】行）。
    // ⚠ 2026-09-26 再修：**她自己的发言也留着当语境**（以前整行删掉，爸爸连着发的几条就粘成一段、
    //   语境为空）；只把"她带刺的那几句"剔掉（免得模型顺着语境学语气）。她本人永远不会被当学习目标。
    const learnLines = rows.filter((m) => !(m.ai === true && isHarshTone(m.text)));
    if (learnLines.some((m) => meQQSet.size === 0 || meQQSet.has(String(m.qq || m.uid)))) out.push({ file: label, stream: learnLines });
  }
  return out;
}

/**
 * 这条是不是"被模仿者本人"说的。
 * ⚠ 2026-09-26 修：日志里只有 uid、导出里只有 qq，两个字段都得认
 *   （旧代码只认 qq → 实时记录的 444 条爸爸发言全部被判成"别人"）。
 */
function isOwnerMsg(m) {
  if (meQQSet.size && (m.qq || m.uid) && meQQSet.has(String(m.qq || m.uid))) return true;
  if (m.sender && learnNick && m.sender === learnNick) return true;
  return false;
}

function nameList(streams) {
  const names = {};
  for (const { stream } of streams) for (const m of stream) {
    const n = m.sender || '未知';
    names[n] = (names[n] || 0) + 1;
  }
  return Object.entries(names).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([n, c]) => `${n}(${c})`).join('、');
}

// ---------- 生成风格片段 ----------
// 体检用计数器：素材里混进来的"剑灵自己账号"的发言条数。
// 她自己发的（ai:true）在载入阶段就该被排掉，这里再独立数一遍——
// 以后谁改了载入逻辑把她的号混进【本人】/【语境】，--dry-run 会立刻报警（应为 0）。
let selfLeakCount = 0;
function countSelfLeak(m) {
  if (selfQq && String(m.qq || m.uid || '') === selfQq) selfLeakCount++;
}

// 体检用计数器：匹配到多少条【本人】发言（原始），其中多少条因为"带攻击性"被挡在档案外。
// 前者用来验证"字段匹配有没有退化成只认 qq"（2026-09-26 的 bug），
// 后者用来验证"骂人的话一条都没混进风格素材"。
let ownerMsgsRaw = 0;
let ownerMsgsDropped = 0;

// 规则：以【本人】发言为学习锚点；本人发言前最多保留 3 条群友发言作为【语境】
//（群友的话决定本人回什么），但明确标注行属——被模仿/提炼的只有【本人】行，
// 群友行仅供理解上下文，绝不作为被模仿素材；本人连续多条发言并入同一块。
function buildBlocks(streams) {
  const blocks = [];
  const CONTEXT_PRE = 3;
  for (const { stream } of streams) {
    let i = 0;
    while (i < stream.length) {
      if (!isOwnerMsg(stream[i])) { i++; continue; }
      const start = Math.max(0, i - CONTEXT_PRE);
      const ctx = [];
      for (let k = start; k < i; k++) {
        countSelfLeak(stream[k]);
        const t = (stream[k].text || '').trim();
        if (t) ctx.push(`【群友 ${stream[k].sender || '某人'}】${t}`);
      }
      const run = [];
      while (i < stream.length && isOwnerMsg(stream[i])) {
        countSelfLeak(stream[i]);
        const t = (stream[i].text || '').trim();
        if (t) { ownerMsgsRaw++; if (!styleUsable(t)) ownerMsgsDropped++; }
        if (t && styleUsable(t)) run.push(t);   // 🚫 本人骂人/怼人的话不能当风格素材
        i++;
      }
      if (run.length) blocks.push([...ctx, `【本人】${run.join('\n【本人】')}`].join('\n'));
    }
  }
  return blocks;
}

const sysProfile = [
  '你是中文语言风格分析师。下面给出的是被模仿者在 QQ 群聊中的发言片段，按行标注了说话人。',
  '其中【本人】开头的行是被模仿者本人说的话；【群友 xxx】开头的行只是他回复的语境（群友说什么决定他回什么）。',
  '任务：只依据【本人】行提炼他本人的网聊说话风格（口头禅、句式长度、语气词、标点/表情习惯、调侃方式、情绪表达、雷区）；【群友】行只用于理解他在回应什么，绝不分析或模仿群友。',
  '**硬性要求：只提炼"可被一个小姑娘安全模仿"的部分——口头禅、句式、语气词、标点与表情习惯。**',
  '材料里如果出现骂人、脏话、怼人、嘲讽、阴阳怪气的措辞，**一律不要写进档案**，也不要把它总结成"调侃方式"或"雷区"；',
  '宁可不写"调侃方式"这一节，也不许把攻击性表达写成可模仿的风格。',
  // 🩸 2026-10-15 爸爸："我是说完一整句后加省略号，她写一半就省略号了。" ——
  //    档案里出现"留白不说完""「……」单独成句"这种条目 → 她就照着学"说半句"。
  //    约束必须加在生成器上：光手改 style.md，重跑一次就会被模型学回来。
  '**硬性要求（省略号口径）：半句断句 / 留白不说完 / 说到一半就省略号，都不是"说话风格"，一律不许写进档案、也不许总结成"省略号习惯"或"断句习惯"。**',
  `**省略号（……）只能作为"一整句说完之后的收尾"来写，例如「难道是我理解错了……」；要在条目里明确写上"${ELLIPSIS_RULE}"。**`,
  '材料里如果有人把话说到一半就加省略号，那是**打字没打完**，不是风格——别学、别提炼、别举例。',
  '输出 markdown 列表，小节：口头禅与常用语气词 | 句式与句子长度 | 表情包/颜文字/标点习惯 | 调侃与开玩笑的方式（只写无害的玩笑） | 情绪表达 | 雷区与不爱聊的话题。',
  // 📏 格式硬要求：档案是要"照着模仿"用的，条目化（一条一行）比整段散文更好用，
  //    也才不会把材料里几十条口头禅压缩成三五行——爸爸要的是"更厚的档案"。
  '**每个小节都写成 markdown 无序列表：一条一行、以「- 」开头，一条只讲一件事**（例：「- 常用语气词：喵、啦、哦～」），禁止把小节写成一整段散文；',
  '每个小节尽量把材料里**真实出现过**的口头禅/句式/标点习惯列全（单节通常 5 条以上），别只给三五条；给不出内容的小节宁可整节省略。',
  '只依据给出的材料，禁止脑补编造；宁可少写，不要写错；用词精准、可直接被模仿。',
].join('\n');

async function buildProfile() {
  let streams = [...loadExportFiles(), ...loadObservedLogs()];
  if (!streams.length) {
    console.log('没有任何素材。先把 QQ 导出的 txt 放 data/exports_raw/ 跑 parse_qq_export.mjs，或让剑灵在线记录一段时间。');
    return;
  }
  // 只保留最近 N 个月的消息（风格会变，旧数据不学）
  if (cutoff > 0) {
    let kept = 0, dropped = 0;
    for (const s of streams) {
      const before = s.stream.length;
      s.stream = s.stream.filter((m) => (m.t || m.ts || 0) >= cutoff);
      kept += s.stream.length;
      dropped += before - s.stream.length;
    }
    streams = streams.filter((s) => s.stream.length > 0);
    console.log(`时间窗口：仅保留最近 ${months} 个月（丢弃更早 ${dropped} 条，保留 ${kept} 条）。`);
    if (!streams.length) {
      console.log('窗口内没有素材：请导出最近 3 个月内的群聊记录，或用 --months 调整窗口（0=不限）。');
      return;
    }
  }
  const blocks = buildBlocks(streams);
  console.log(`素材：${streams.length} 个会话文件；已过滤他人对话，只保留学习对象本人发言 ${blocks.length} 块。`);
  if (!blocks.length) {
    console.log('没匹配到学习对象的发言。常见的昵称有：');
    console.log(nameList(streams));
    console.log(`请检查 config.json 的 target_qq(大号)/owner_qq(小号)，或用 --name=本人昵称 重试。`);
    return;
  }
  if (dryRun) {
    // 只体检"会拿哪些发言去学"：确认里面既没有剑灵自己的号、也没有骂人/怼人的句子
    const all = blocks.join('\n').split('\n').filter((l) => l.startsWith('【本人】'));
    console.log(`\n[--dry-run] 学习对象 QQ：${meQQList.join('+') || '(空)'}；剑灵自己的发言账号（已排除）：${selfQq || '(未配置)'}`);
    console.log(`[--dry-run] 素材里属于剑灵自己账号（${selfQq || '未配置'}）的发言：${selfLeakCount} 行${selfLeakCount === 0 ? ' ✔' : ' ⚠（应排除，出现即为 bug）'}`);
    console.log(`[--dry-run] 匹配到【本人】发言 ${ownerMsgsRaw} 条 → 进风格素材 ${all.length} 行（其中带攻击性、已挡掉的 ${ownerMsgsDropped} 条）`);
    if (ownerMsgsRaw < 450) console.log(`[--dry-run] ⚠ 只匹配到 ${ownerMsgsRaw} 条（< 450）：多半是字段匹配又退化了（日志认 uid、导出认 qq）。`);
    console.log(`[--dry-run] 【本人】素材前 20 行：`);
    for (const l of all.slice(0, 20)) console.log('   ' + l);
    const harsh = all.filter((l) => isHarshTone(l.replace(/^【本人】/, '')));
    console.log(`[--dry-run] 进档案的【本人】行里带攻击性的：${harsh.length} 行${harsh.length ? '（应全部被过滤，出现即为 bug）' : ' ✔'}`);
    for (const l of harsh) console.log('   ⚠ ' + l);
    return;
  }

  // 分块（每块约 12000 字内，最多 maxChunks 块，优先最新的）
  const chunkSizes = [];  let cur = 0, curChars = 0;
  for (const b of blocks) {
    if (curChars + b.length > 12000 && curChars > 0) { chunkSizes.push(cur); cur = 0; curChars = 0; }
    cur++; curChars += b.length;
  }
  if (cur) chunkSizes.push(cur);
  const totalBlocks = chunkSizes.reduce((a, b) => a + b, 0);
  const startIdx = Math.max(0, blocks.length - totalBlocks);
  const used = blocks.slice(startIdx);
  const chunks = [];
  let pos = 0;
  for (const size of chunkSizes) { chunks.push(used.slice(pos, pos + size)); pos += size; }

  const fragments = [];
  for (let ci = 0; ci < chunks.length && ci < maxChunks; ci++) {
    const sample = chunks[ci].slice(-25).join('\n\n');
    console.log(`[${ci + 1}/${Math.min(chunks.length, maxChunks)}] 分析 ${chunks[ci].length} 条学习对象发言…`);
    const frag = await callDeepSeek([
      { role: 'system', content: sysProfile },
      { role: 'user', content: `对话片段：\n${sample}` },
    ]);
    fragments.push(frag);
    console.log(frag.slice(0, 120).replace(/\n/g, ' ') + '…');
  }
  if (!fragments.length) return;

  let final;
  if (fragments.length === 1) {
    final = fragments[0];
  } else {
    console.log('合并多个片段为最终档案…');
    final = await callDeepSeek([
      { role: 'system', content: '你是风格档案编辑器。把下面多份“风格档案片段”合并成一份连贯、去重、精炼的最终档案，保留小节结构（口头禅与常用语气词/句式与句子长度/表情习惯/调侃方式/情绪表达/雷区）。**必须保住各片段的细节：每份片段里的条目去重后逐条列出，绝不许压缩成一整段散文**；每个小节都是 markdown 无序列表（一条一行、以「- 」开头），合并后整体条目不少于 40 条。仍然只学口头禅与句式，粗鲁怼人的措辞一个字都不许写进来。' + `**另外：半句断句 / 留白不说完 / 说到一半就省略号不算风格，合并时一律删掉；${ELLIPSIS_RULE}** 只输出档案本体。` },
      { role: 'user', content: fragments.map((f, i) => `片段${i + 1}：\n${f}`).join('\n\n') },
    ]);
  }

  // 🛡 落盘前把模型可能带出来的攻击性行丢掉：这份档案会被 prompt.js 当"照着模仿"喂回去
  //    （也是 Qwen 语料/Modelfile 的 SYSTEM），留一行就是学一行——宁缺勿脏。
  const finalLines = String(final).split('\n');
  const keptLines = finalLines.filter((l) => !(l.trim() && isHarshTone(l)));
  const harshLines = finalLines.filter((l) => l.trim() && isHarshTone(l));
  if (harshLines.length) {
    console.log(`⚠ 模型输出里有 ${harshLines.length} 行带攻击性，已丢弃，不许进档案：`);
    for (const l of harshLines) console.log('   ⚠ ' + l.trim().slice(0, 80));
  }

  // 🩸 2026-10-15：**第二道闸 —— 防"半句就省略号"复发。**
  //   光靠上面 system 里的硬性要求不够：模型仍可能把材料里"话说到一半 + ……"总结成条目
  //   （style.md 里那两条就是这么来的，人工改对后重跑一次又会学回来）。
  //   这里按行过一遍，凡是教"半句断句/留白不说完/说到一半就省略号"的条目一律丢掉并打印，
  //   判据见 src/style_guard.js 的 fragmentStyleInfo（人工改对的那种"绝不半句就断"不会被误删）。
  const noFragment = stripFragmentStyleLines(keptLines.join('\n'));
  if (noFragment.dropped.length) {
    console.log(`⚠ 模型输出里有 ${noFragment.dropped.length} 行在教"半句断句/留白不说完"，已丢弃（爸爸 2026-10-15：写一半就省略号不算风格）：`);
    for (const d of noFragment.dropped) console.log(`   ⚠ [${d.why}] ${d.line.slice(0, 80)}`);
  } else {
    console.log('✔ 没有"半句断句/留白不说完"这类条目（省略号口径守住了）。');
  }

  const out = outOverride ? resolve(ROOT, outOverride) : join(PERSONA_DIR, 'style.md');
  if (outOverride) console.log(`⚠ --out 生效：这次只写 ${out}，**线上 data/persona/style.md 一个字都不动**。`);
  const who = (meQQList.length ? meQQList.join('+') : '') || learnNick || '学习对象';
  // 安全说明由工具**固定附加在档案头部**（不依赖模型自觉）：
  // 模型偶尔会把"不许学什么"写成小节标题甚至漏掉，头部这段保证任何一次生成都带着它。
  const head =
    `<!-- 由 tools/build_profile.mjs 基于 ${who} 的真实聊天记录生成（已过滤他人与剑灵自己的发言，近${months || '不限'}月），勿手改；可删后重跑 -->\n` +
    `# ${who} 的说话风格档案\n\n` +
    `> 🛡 安全说明（本行由工具固定附加，勿删）：只学口头禅与句式、语气词与标点习惯；` +
    `粗鲁怼人的措辞一个字都不许学——材料里出现过也不许模仿，更不许把它写成"可模仿的风格"。\n\n` +
    `> 🛡 省略号口径（本行由工具固定附加，勿删）：${ELLIPSIS_RULE}\n\n`;
  writeFileSync(out, head + noFragment.kept.join('\n') + '\n', 'utf8');
  console.log(`✔ 已写入 ${out}`);
  console.log('剑灵说话时会自动加载这份档案模仿。重跑本工具会覆盖。');
}

buildProfile().catch((e) => { console.error('失败：', e.message); process.exit(1); });
