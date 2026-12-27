// 🐋 大肥鱼 3D 替身（2026-12-27 父亲）：状态 / 控制 / 值守母亲标签解析
// 模型是 CC0 的 DeepFish3D（作者：不想待在银河系）；界面只用 CC0 的六个基础动作与表情/换装，
// 不调用第三方录音与舞蹈。数据文件只存状态。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = join(ROOT, 'data', 'bridge', 'dafeiyu.json');
export const DAFEIYU_ACTIONS = ['idle', 'wave', 'nod', 'jump', 'spin', 'tilt'];
export const DAFEIYU_EXPRESSIONS = ['normal', 'happy', 'wink', 'surprise', 'squeeze', 'sleepy', 'cry', 'blink', 'smile', 'half'];
export const DAFEIYU_OUTFITS = ['navy', 'winter'];
const has = (arr, v) => arr.includes(String(v));

function blank() {
  return { seq: 0, action: 'idle', expression: 'normal', outfit: 'navy', who: '', at: 0, changed: [] };
}
export function readDafeiyu() {
  const d = blank();
  try {
    const j = JSON.parse(readFileSync(FILE, 'utf8')) || {};
    if (has(DAFEIYU_ACTIONS, j.action)) d.action = String(j.action);
    if (has(DAFEIYU_EXPRESSIONS, j.expression)) d.expression = String(j.expression);
    if (has(DAFEIYU_OUTFITS, j.outfit)) d.outfit = String(j.outfit);
    d.seq = Number.isFinite(Number(j.seq)) ? Number(j.seq) : 0;
    d.who = String(j.who || '').slice(0, 30);
    d.at = Number(j.at) || 0;
    d.changed = Array.isArray(j.changed) ? j.changed.filter((x) => x === 'action' || x === 'expression' || x === 'outfit') : [];
  } catch { /* 文件还没建 */ }
  return d;
}
export function setDafeiyu(patch = {}) {
  const cur = readDafeiyu();
  const changed = [];
  if (patch.action != null) {
    if (!has(DAFEIYU_ACTIONS, patch.action)) throw new Error('未知动作：' + patch.action + '（可用：' + DAFEIYU_ACTIONS.join('/') + '）');
    cur.action = String(patch.action); changed.push('action');
  }
  if (patch.expression != null) {
    if (!has(DAFEIYU_EXPRESSIONS, patch.expression)) throw new Error('未知表情：' + patch.expression + '（可用：' + DAFEIYU_EXPRESSIONS.join('/') + '）');
    cur.expression = String(patch.expression); changed.push('expression');
  }
  if (patch.outfit != null) {
    if (!has(DAFEIYU_OUTFITS, patch.outfit)) throw new Error('未知服装：' + patch.outfit + '（可用：' + DAFEIYU_OUTFITS.join('/') + '）');
    cur.outfit = String(patch.outfit); changed.push('outfit');
  }
  if (!changed.length) throw new Error('要带 action / expression / outfit 之一');
  cur.seq = (Number(cur.seq) || 0) + 1;
  cur.who = String(patch.who || 'agent').slice(0, 30);
  cur.at = Date.now();
  cur.changed = changed;
  mkdirSync(dirname(FILE), { recursive: true });
  writeFileSync(FILE, JSON.stringify(cur, null, 1), 'utf8');
  return cur;
}

/** 值守母亲的隐式动作标签：<fish>wave happy</fish> 或 [fish:wave, happy]；标签会从回话里剥掉。 */
export function parseFishTags(text) {
  const src = String(text || '');
  const patch = {};
  let saw = false;
  const eat = (raw) => {
    saw = true;
    for (const tok of String(raw).split(/[\s,，、/]+/).filter(Boolean)) {
      const t = tok.toLowerCase();
      if (has(DAFEIYU_ACTIONS, t)) patch.action = t;
      else if (has(DAFEIYU_EXPRESSIONS, t)) patch.expression = t;
      else if (has(DAFEIYU_OUTFITS, t)) patch.outfit = t;
    }
  };
  let clean = src.replace(/<fish>([^<]{1,80})<\/fish>/gi, (_, raw) => { eat(raw); return ''; });
  clean = clean.replace(/\[fish[:：]([^\]]{1,80})\]/gi, (_, raw) => { eat(raw); return ''; });
  clean = clean.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return { text: clean, patch: Object.keys(patch).length ? patch : null, saw };
}
