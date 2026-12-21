// 😼 皮套控制（服务器侧唯一真相）
//
// 页面每 1.2 秒来拉一次 /api/pet/cmd；任何客户端都能改这里的指令：
//   POST /api/pet/expr  {mood:'warm'} / {file:'脸红.exp3.json'}
//   POST /api/pet/mouth {open:0~1}
//   POST /api/pet/auto  {on:true|false}
// 开着 auto 时，自动跟着 data/bridge/status.json 里母亲的情绪走。
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXPR = join(ROOT, 'data', 'vts', 'expressions.json');
const STATUS = join(ROOT, 'data', 'bridge', 'status.json');

const cmd = { mood: '', expression: '', mouth: 0, auto: true, at: 0 };
// 她说的话不会正好命中这 9 个词，常见的先对齐一下
const MOOD_ALIAS = {
  happy: 'laugh', smile: 'warm', glad: 'warm', joy: 'laugh',
  sad: 'low', angry: 'irritated', mad: 'irritated', calm: 'steady',
  sleepy: 'tired', shy: 'warm', soft: 'soft', warm: 'warm',
};
// 2026-11-15：手动设过表情之后，auto 别马上抢回来（她动手就她说了算）
const MANUAL_HOLD_MS = 5 * 60 * 1000;
let manualAt = 0;

function exprMap() {
  try { return existsSync(EXPR) ? JSON.parse(readFileSync(EXPR, 'utf8')) : null; } catch { return null; }
}

function statusMood(who = 'ming') {
  try {
    const j = JSON.parse(readFileSync(STATUS, 'utf8'));
    return (j[who] && j[who].mood) || 'calm';
  } catch { return 'calm'; }
}

/** 自动跟随状态栏情绪（页面来拉时调用） */
export function autoSync() {
  if (!cmd.auto) return cmd;
  if (manualAt && Date.now() - manualAt < MANUAL_HOLD_MS) return cmd;
  const mood = statusMood('ming');
  if (mood === cmd.mood) return cmd;
  const map = exprMap();
  const files = (map && map.mood && map.mood[mood]) || [];
  cmd.mood = mood;
  cmd.expression = files[0] || '';
  cmd.at = Date.now();
  return cmd;
}

export function setExpr({ mood, file } = {}) {
  if (file) { cmd.expression = String(file); cmd.mood = String(mood || 'manual'); }
  else if (mood) {
    const map = exprMap();
    const raw = String(mood).trim();
    const key = MOOD_ALIAS[raw.toLowerCase()] || raw;
    const files = (map && map.mood && map.mood[key]) || [];
    cmd.mood = files.length ? key : raw;
    // 认不出来就保留原来的表情，别把它清空
    if (files.length) cmd.expression = files[0];
  }
  cmd.at = Date.now();
  manualAt = Date.now();
  return cmd;
}

export function setMouth(open) {
  cmd.mouth = Math.max(0, Math.min(1, Number(open) || 0));
  return cmd;
}

export function setAuto(on) {
  cmd.auto = !!on;
  return cmd;
}

export function state() {
  autoSync();
  return { ...cmd };
}
