#!/usr/bin/env node
// 训练语料"卫生"体检：只读，不改任何数据。
//   node tools/test_corpus_hygiene.mjs
//
// 它守住三条底线（都是 2026-09-26 定下的）：
//   1) 语料里不许出现"我自己的号"（napcat.self_id，小号 100000001）——语境里必须是 [@我]，
//      要模仿的回复里必须是 [@某人]。否则模型学会在群里 @ 自己的号（最典型的机器人特征）。
//   2) 私聊（data/logs/dm_*.jsonl）不许进语料：只学群聊风格，而且私聊对象就是本人。
//   3) 攻击性句子不许当学习目标（isHarshTone），且 system 段必须带着"绝不骂人"的约束。
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isHarshTone } from '../src/guard.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const QDIR = join(ROOT, 'data', 'qwen_training');
const LOG_DIR = join(ROOT, 'data', 'logs');
const ARCHIVE_DIR = join(ROOT, 'data', 'logs_archive');

let pass = 0, fail = 0;
const ok = (cond, label) => { if (cond) { pass++; console.log('  ✔ ' + label); } else { fail++; console.log('  ✘ ' + label); } };
const section = (t) => console.log('\n== ' + t + ' ==');

const cfg = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
const selfQq = String(cfg.napcat?.self_id || cfg.owner_qq || '');
console.log(`自检对象：self_id=${selfQq}（语料里不许出现这个数字）`);

// 🧽 判据跟 tools/export_qwen_corpus.mjs 里的 contentChars() 一致：去掉标记/@人/标点/表情后还剩几个字。
const MARK_RE = /\[(?:图片|表情\d*|face:\d+|img:[^\]]*|at:\d+|reply:\d+|poke:\d+|文件|卡片消息|markdown|forward|视频|语音|音乐)[^\]]*\]/gi;
const contentChars = (text) => String(text ?? '')
  .replace(MARK_RE, ' ')
  .replace(/\[[^\]]{0,30}\]/g, ' ')
  .replace(/[@＠][^\s，,。！!？?、；;]*/g, ' ')
  .replace(/[\s\p{P}\p{S}]+/gu, '')
  .length;
const EXPORT_DIR = join(ROOT, 'data', 'exports');
const groupFiles = [
  ...(existsSync(LOG_DIR) ? readdirSync(LOG_DIR).filter((f) => /^\d+\.jsonl$/.test(f)).map((f) => join(LOG_DIR, f)) : []),
];

function readJsonl(p) {
  return readFileSync(p, 'utf8').split('\n').filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

const corpusPath = join(QDIR, 'corpus.jsonl');
section('① 语料存在且可解析');
ok(existsSync(corpusPath), 'corpus.jsonl 存在');
const corpus = existsSync(corpusPath) ? readJsonl(corpusPath) : [];
ok(corpus.length > 0, `corpus.jsonl 里有样本（${corpus.length} 条）`);
const shapeOk = corpus.every((s) => Array.isArray(s.messages) && s.messages.length === 3
  && s.messages[0].role === 'system' && s.messages[1].role === 'user' && s.messages[2].role === 'assistant');
ok(shapeOk, '每条样本都是 system/user/assistant 三段');

section('② 不许出现我自己的号（脱敏）');
const inSystem = corpus.filter((s) => s.messages[0].content.includes(selfQq)).length;
const inUser = corpus.filter((s) => s.messages[1].content.includes(selfQq)).length;
const inAsst = corpus.filter((s) => s.messages[2].content.includes(selfQq)).length;
console.log(`  system 命中=${inSystem}  user(语境)命中=${inUser}  assistant(要学的回复)命中=${inAsst}`);
ok(inSystem === 0, 'system 段里没有自己的号');
ok(inUser === 0, '语境段里没有自己的号（应写成 [@我]）');
ok(inAsst === 0, '要模仿的回复里没有自己的号（应写成 [@某人]）');
const withAtMe = corpus.filter((s) => s.messages[1].content.includes('[@我]')).length;
const withAtSomeone = corpus.filter((s) => s.messages[2].content.includes('[@某人]')).length;
console.log(`  含 [@我] 的样本=${withAtMe}；含 [@某人] 的样本=${withAtSomeone}（脱敏后仍保留"被 @"的语境）`);

section('③ 私聊不进语料');
function isGroupLog(name) { return /^\d+\.jsonl$/.test(String(name)); }
ok(isGroupLog('100000011.jsonl'), '群号文件名被认成群聊');
ok(!isGroupLog('dm_100000000.jsonl'), 'dm_*.jsonl 被认成私聊（排除）');
ok(!isGroupLog('bot-run.out'), '非 jsonl 不会被当群聊');
// 真机上"私聊里别人说的话"不该出现在语料语境里：取私聊日志里最长的几条群友发言做抽查
const dmFiles = [
  ...(existsSync(LOG_DIR) ? readdirSync(LOG_DIR).filter((f) => /^dm_.*\.jsonl$/.test(f)).map((f) => join(LOG_DIR, f)) : []),
];
let dmProbes = 0, dmLeak = 0;
// ⚠ 2026-10-11 修（这条一直误报，实测 4 条全是误报、语料本身是干净的）：
//   判据原来是"私聊里这句话长度≥8 且出现在语料语境里"，于是踩两类误报：
//     ① 纯占位文本（[forward]、[内容无法解析]）在群日志里有几百条，纯撞字符串；
//     ② 同一个人在群里也说过同样的话，只是群里那条带 @ 前缀（"[@我] {overcontrol}请计算15的3次方"），
//        私聊那条没前缀 → 精确比对就以为"只在私聊里出现过"，可语料里那条其实来自**群日志**。
//   现在：只抽"够长够独特（去标记后 ≥6 字）"的私聊发言，并且**只要群日志/群聊导出里有包含它的那句**就算解释得通。
if (existsSync(ARCHIVE_DIR)) {
  // 归档里**私聊**（dm_*.jsonl）照样要抽查
  const walkDm = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = join(d, e.name);
    return e.isDirectory() ? walkDm(p) : (/^dm_.*\.jsonl$/.test(e.name) ? [p] : []);
  });
  dmFiles.push(...walkDm(ARCHIVE_DIR));
  const walkGroups = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = join(d, e.name);
    return e.isDirectory() ? walkGroups(p) : (/^\d+\.jsonl$/.test(e.name) ? [p] : []);
  });
  groupFiles.push(...walkGroups(ARCHIVE_DIR));
}
const groupTexts = [];
for (const f of [...groupFiles, ...(existsSync(EXPORT_DIR) ? readdirSync(EXPORT_DIR).filter((x) => x.endsWith('.jsonl')).map((x) => join(EXPORT_DIR, x)) : [])]) {
  for (const r of readJsonl(f)) { const t = String(r.text || '').trim(); if (t) groupTexts.push(t); }
}
const groupTextSet = new Set(groupTexts);
/** 群这边有没有"包含/被包含"它的发言（带前缀、带 @ 的算同一条） */
const groupHas = (t) => groupTextSet.has(t)
  || groupTexts.some((g) => Math.abs(g.length - t.length) <= 40 && (g.includes(t) || t.includes(g)));
for (const f of dmFiles) {
  for (const r of readJsonl(f)) {
    const t = String(r.text || '').trim();
    if (t.length < 12 || r.ai === true) continue;      // 太短/她自己说的，跳过
    if (contentChars(t) < 6) continue;                 // 纯占位（[forward] 之类）没有辨识度，跳过
    dmProbes++;
    if (corpus.some((s) => s.messages[1].content.includes(t)) && !groupHas(t)) dmLeak++;
  }
}
console.log(`  群日志/导出共 ${groupTexts.length} 条发言做对照；私聊文件 ${dmFiles.length} 个、够独特的发言 ${dmProbes} 条，真漏进语料的 ${dmLeak} 条`);
ok(dmLeak === 0, '私聊内容没有漏进语料（同一个人在群里也说过的不算漏）');

section('④ 攻击性句子不许当学习目标');
const harshAsst = corpus.filter((s) => isHarshTone(s.messages[2].content)).length;
console.log(`  assistant 段被判成"带刺"的样本=${harshAsst}`);
ok(harshAsst === 0, 'assistant 段里没有带刺句子');
const guardInSystem = corpus.filter((s) => s.messages[0].content.includes('绝不骂人')).length;
ok(guardInSystem === corpus.length && corpus.length > 0, '每条 system 都带着"绝不骂人"的约束');
const noEmptyAsst = corpus.every((s) => s.messages[2].content.trim().length > 0);
ok(noEmptyAsst, '没有空的 assistant 回复');

// 🧽 2026-10-11 加（爸爸："去掉垃圾信息"）：上一版 520 条里有 88 条"要学的那句"≤5 字，
//   重复最多的是「[图片]」×10，还有「@迎， @迎， ……」这种纯 @ + 省略号。
//   判据（contentChars）在文件开头定义，跟 tools/export_qwen_corpus.mjs 里那份保持一致。
section('④-2 垃圾样本不许进语料（2026-10-11 加）');
const noContent = corpus.filter((s) => contentChars(s.messages[2].content) === 0);
console.log(`  assistant 段"去掉标记/@/标点后一个字都不剩"的样本=${noContent.length}`);
if (noContent.length) for (const s of noContent.slice(0, 3)) console.log('    ✘ 例：' + JSON.stringify(s.messages[2].content.slice(0, 60)));
ok(noContent.length === 0, '没有"纯占位/纯 @/纯标点"的样本（[图片]、[表情21]、@某某、…… 这类不许当学习目标）');
const dupCount = new Map();
for (const s of corpus) { const k = s.messages[2].content.replace(/\s+/g, ''); dupCount.set(k, (dupCount.get(k) || 0) + 1); }
const worst = [...dupCount.entries()].sort((a, b) => b[1] - a[1])[0] || ['', 0];
console.log(`  重复最多的"要学的话"出现 ${worst[1]} 次：${JSON.stringify(worst[0].slice(0, 40))}`);
ok(worst[1] <= 2, '同一句"要学的话"最多只出现 2 次（防复读机样本）');

section('⑤ train/val 切分与 Modelfile');const trainP = join(QDIR, 'train.jsonl'), valP = join(QDIR, 'val.jsonl');
const train = existsSync(trainP) ? readJsonl(trainP) : [];
const val = existsSync(valP) ? readJsonl(valP) : [];
console.log(`  train=${train.length} val=${val.length} 合计=${train.length + val.length}（corpus=${corpus.length}）`);
ok(train.length + val.length === corpus.length, 'train+val 覆盖整个 corpus');
ok(train.every((s) => !s.messages[2].content.includes(selfQq)) && val.every((s) => !s.messages[2].content.includes(selfQq)),
  'train/val 里也没有自己的号');
const mfP = join(QDIR, 'Modelfile');
ok(existsSync(mfP), 'Modelfile 存在');
if (existsSync(mfP)) {
  const mf = readFileSync(mfP, 'utf8');
  const base = (cfg.local_llm && cfg.local_llm.base_model) || 'qwen2.5:3b';
  ok(mf.startsWith('FROM ' + base), `Modelfile 基座是 ${base}（不是自我叠加的 cyber-avatar）`);
  ok(!mf.includes(selfQq), 'Modelfile 里也没有自己的号');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
