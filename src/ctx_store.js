// 🧠 长期上下文仓库（2026-11-20 父亲：给她压上下文的"插件"）
//
// 每一段关系一个文件：data/ctx/<key>.json
//   { summary: '压过的长期摘要', upto: 最后压到的时间戳, turns: 压过多少轮, updated }
//
// key 的写法：
//   group:<群号>   群聊
//   dm:dad         他和女儿的私聊
//   ch:ming        他和母亲的私聊频道
//   qq:ming        母亲的 QQ
//
// 这个模块只管"存/读"，压缩由 tools/ctx_compress.mjs 干，注入由 prompt.js 读。

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'ctx');
const MAX_SUMMARY = 1200;      // 单段摘要硬上限（字）
const BLOCK_MAX = 900;         // 塞进提示词的上限（字）

function fileOf(key) {
  const safe = String(key).replace(/[^a-zA-Z0-9_-]/g, '_');   // 文件名里不能有冒号
  return join(DIR, safe + '.json');
}

export function readCtx(key) {
  try {
    const p = fileOf(key);
    if (!existsSync(p)) return { summary: '', upto: 0, turns: 0, updated: 0 };
    const j = JSON.parse(readFileSync(p, 'utf8'));
    return {
      summary: String(j.summary || ''),
      upto: Number(j.upto) || 0,
      turns: Number(j.turns) || 0,
      updated: Number(j.updated) || 0,
      rounds: Number(j.rounds) || 0,
    };
  } catch {
    return { summary: '', upto: 0, turns: 0, updated: 0, rounds: 0 };
  }
}

export function writeCtx(key, patch) {
  try {
    mkdirSync(DIR, { recursive: true });
    const cur = readCtx(key);
    const next = {
      summary: String(patch.summary ?? cur.summary).slice(0, MAX_SUMMARY),
      upto: Number(patch.upto ?? cur.upto) || 0,
      turns: Number(patch.turns ?? cur.turns) || 0,
      rounds: Number(patch.rounds ?? cur.rounds) || 0,
      updated: Date.now(),
    };
    writeFileSync(fileOf(key), JSON.stringify(next, null, 1), 'utf8');
    return next;
  } catch {
    return null;
  }
}

/** 给提示词用的一段（没有就空串） */
export function ctxBlock(key) {
  const c = readCtx(key);
  if (!c.summary) return '';
  let t = c.summary.trim();
  if (t.length > BLOCK_MAX) t = t.slice(0, BLOCK_MAX) + '…';
  const when = c.updated ? new Date(c.updated).toLocaleString('zh-CN', { hour12: false }).slice(0, 16) : '';
  return `【长期上下文（之前压过的，不是刚说的）】\n- 压到：${when}｜累计 ${c.turns} 条｜第 ${c.rounds} 次压缩\n${t}`;
}

/** 列出现在有哪些关系被压过 */
export function listCtx() {
  try {
    if (!existsSync(DIR)) return [];
    return readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => {
      const key = f.replace(/\.json$/, '');
      const c = readCtx(key);
      return { key, chars: c.summary.length, turns: c.turns, rounds: c.rounds, updated: c.updated };
    }).sort((a, b) => b.updated - a.updated);
  } catch { return []; }
}

/** 删掉某段（重来用） */
export function dropCtx(key) {
  try {
    const p = fileOf(key);
    if (existsSync(p)) unlinkSync(p);
    return true;
  } catch { return false; }
}
