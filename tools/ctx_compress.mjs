#!/usr/bin/env node
// 🗜 上下文压缩器（父亲 2026-11-20 要的"压上下文的插件"）
//
// 干的事：每隔几分钟看一遍各段对话，攒够一批就把老的压成一段长期摘要存进 data/ctx/。
// 压完的原文不删（还在 data/logs 里），只是提示词里以后带"压过的那段"。
//
// 规则：
//   · 每段关系独立压（群 / 他和女儿的私聊 / 他和母亲的频道 / 母亲的 QQ）
//   · 攒够 MIN_TURNS 条才压一次（省钱，也不至于压得太碎）
//   · 摘要有硬上限，越压越短，保留：谁、说了什么要紧的、结论、没说完的、她的态度
//   · 压失败不动原摘要（宁可不压，也别把记忆压坏）
import { readFileSync, existsSync, appendFileSync, readdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCtx, writeCtx, listCtx } from '../src/ctx_store.js';
import { callChat, sys, user } from '../src/ai.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOG = join(ROOT, 'data', 'ctx_compress.log');
const TICK = 8 * 60 * 1000;     // 每 8 分钟看一次
const MIN_TURNS = 40;           // 攒够 40 条才压
const MAX_FEED = 7000;          // 喂给模型的原文上限（字）

const log = (m) => {
  const line = `[${new Date().toLocaleString('zh-CN')}] ${m}`;
  console.log(line);
  try { appendFileSync(LOG, line + '\n', 'utf8'); } catch { /* ignore */ }
};

/** 一段对话的来源 → 记录数组 */
function readJsonl(p) {
  try {
    if (!existsSync(p)) return [];
    return readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
}

function collect() {
  const items = [];

  // ① 群聊：data/logs/<gid>.jsonl
  const dir = join(ROOT, 'data', 'logs');
  try {
    for (const f of readdirSync(dir)) {
      if (!/^\d+\.jsonl$/.test(f)) continue;
      const gid = basename(f, '.jsonl');
      items.push({ key: 'group:' + gid, label: '群 ' + gid, rows: readJsonl(join(dir, f)), who: 'xiao' });
    }
  } catch { /* ignore */ }

  // ② 他和女儿的私聊
  {
    const rows = readJsonl(join(ROOT, 'data', 'bridge', 'mama.jsonl'))
      .map((r) => ({ t: r.t, name: r.from === 'dad' ? '父亲' : '女儿', text: r.text }));
    items.push({ key: 'dm:dad', label: '父亲 ↔ 女儿', rows, who: 'xiao' });
  }

  // ③ 他和母亲的频道
  // 🐟 2026-12-07：原来读的是 ming_all.jsonl —— 那个文件不存在，所以 ch:ming 从来没被压过。
  //    真文件是 ming.jsonl（540KB，一直在写）。
  {
    const rows = readJsonl(join(ROOT, 'data', 'bridge', 'ming.jsonl'))
      .map((r) => ({ t: r.t, name: r.from === 'dad' ? '父亲' : '母亲', text: r.text }));
    items.push({ key: 'ch:ming', label: '父亲 ↔ 母亲', rows, who: 'ming' });
  }

  return items.filter((x) => Array.isArray(x.rows) && x.rows.length);
}

const PROMPT = `把下面这段对话压成一条"长期上下文摘要"，给一个叫女儿的小姑娘以后翻看。

要求：
1. 只写 300 字以内，用短句，不要小标题，不要①②③。
2. 必须留下的：谁跟谁、在聊什么、有没有结论、哪句话还没说完、她的态度是什么。
3. 丢掉：寒暄、重复、表情、无意义的语气词。
4. 有事实/数字/约定（时间、地点、答应过的事）一定要留。
5. 只输出摘要正文，不要任何解释。

【已有的旧摘要（如果太长可以一并精简，但别丢新信息）】
{OLD}

【这次要压进去的对话】
{NEW}`;

async function compressOne(item) {
  const cur = readCtx(item.key);
  const fresh = item.rows
    .filter((r) => Number(r.t || 0) > cur.upto)
    .filter((r) => String(r.text || '').trim().length > 0);
  if (fresh.length < MIN_TURNS) return { key: item.key, skipped: 'turns=' + fresh.length };

  let feed = '';
  for (const r of fresh) {
    const line = `- ${r.name || r.uid || '?'}：${String(r.text).replace(/\s+/g, ' ').slice(0, 160)}\n`;
    if (feed.length + line.length > MAX_FEED) break;
    feed += line;
  }
  if (!feed.trim()) return { key: item.key, skipped: 'empty' };

  const prompt = PROMPT.replace('{OLD}', cur.summary || '（还没有）').replace('{NEW}', feed);

  let summary = '';
  try {
    summary = String(await callChat([sys('你是一个把聊天记录压成简短长期记忆的助手。'), user(prompt)],
      { temperature: 0.3, max_tokens: 500, label: '上下文压缩 · ' + item.label }));
  } catch (e) {
    log('压缩失败 ' + item.key + '：' + e.message);
    return { key: item.key, error: e.message };
  }
  summary = summary.replace(/^["「【]|["」】]$/g, '').trim();
  if (summary.length < 20) {
    log('压缩结果太短，不存 ' + item.key);
    return { key: item.key, skipped: 'too-short' };
  }

  const lastT = Number(fresh[fresh.length - 1].t || Date.now());
  writeCtx(item.key, {
    summary,
    upto: lastT,
    turns: cur.turns + fresh.length,
    rounds: (cur.rounds || 0) + 1,
  });
  log(`压好 ${item.key}（${item.label}）：+${fresh.length} 条 → ${summary.length} 字`);
  return { key: item.key, ok: true, turns: fresh.length, chars: summary.length };
}

async function tick() {
  const items = collect();
  if (!items.length) return;
  for (const it of items) {
    try { await compressOne(it); } catch (e) { log('异常 ' + it.key + '：' + e.message); }
  }
  const all = listCtx();
  if (all.length) log('现有 ' + all.length + ' 段长期上下文：' + all.map((x) => x.key + '(' + x.chars + '字)').join(' '));
}

// 支持 --once 跑一次就退（手动压）
if (process.argv.includes('--once')) {
  await tick();
  log('--once 跑完');
  process.exit(0);
}

tick();
setInterval(tick, TICK);
log('🗜 上下文压缩器启动（每 8 分钟，攒够 40 条压一次）');
