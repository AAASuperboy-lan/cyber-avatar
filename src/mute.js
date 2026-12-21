// 🔇 静音（爸爸 2026-10-17）："我让她不要说话时她不要回应，沉默15分钟"
//   · 爸爸说「别说话 / 闭嘴 / 安静点 / 先别说话（可带分钟数）」→ **她一个字都不回**（连"好的"都不回），
//     并且接下来 N 分钟（默认 15）不主动说话：群里不回、不插话、私聊也不回、无聊也不冒泡。
//   · 到期自动解除；也可以提前说「可以说话了 / 说话吧 / 解除静音」。
//   · 状态落盘 data/mute.json，重启不丢。
//   · ⚠ 静音期间**主人指令仍然有效**（否则就没法用「可以说话了」把她叫回来）。
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.CYBER_AVATAR_DATA_DIR || join(ROOT, 'data');
const FILE = join(DATA, 'mute.json');

export const MUTE_DEFAULTS = {
  minutes: 15,        // 「别说话」默认沉默多久
  max_minutes: 720,   // 「闭嘴 600 分钟」也别超过 12 小时
};

let cache = null;
let cacheAt = 0;

function readState() {
  const now = Date.now();
  if (cache && now - cacheAt < 1000) return cache;
  let s = { until: 0, setAt: 0, by: '', reason: '', minutes: 0 };
  try {
    if (existsSync(FILE)) {
      const j = JSON.parse(readFileSync(FILE, 'utf8').replace(/^\uFEFF/, ''));
      s = {
        until: Number(j.until) || 0,
        setAt: Number(j.setAt) || 0,
        by: String(j.by || ''),
        reason: String(j.reason || ''),
        minutes: Number(j.minutes) || 0,
      };
    }
  } catch { /* 读坏了就当没静音 */ }
  cache = s;
  cacheAt = now;
  return s;
}

function writeState(s) {
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    writeFileSync(FILE, JSON.stringify(s, null, 2) + '\n', 'utf8');
  } catch { /* 写不进去也不影响内存里的状态 */ }
  cache = s;
  cacheAt = Date.now();
}

/** 让她闭嘴 N 分钟（不回应任何话）。@returns {{until:number, minutes:number}} */
export function muteFor(minutes, { by = '', reason = '' } = {}) {
  const mins = Math.min(MUTE_DEFAULTS.max_minutes, Math.max(1, Math.round(Number(minutes) || MUTE_DEFAULTS.minutes)));
  const now = Date.now();
  const s = { until: now + mins * 60000, setAt: now, by: String(by || ''), reason: String(reason || ''), minutes: mins };
  writeState(s);
  return { until: s.until, minutes: mins };
}

/** 解除静音 */
export function unmute() {
  const s = readState();
  const was = s.until > Date.now();
  writeState({ until: 0, setAt: Date.now(), by: s.by, reason: '解除', minutes: 0 });
  return { wasMuted: was };
}

/**
 * 当前静音状态。
 * @returns {{muted:boolean, until:number, leftMs:number, leftMinutes:number, by:string, minutes:number}}
 */
export function muteState(now = Date.now()) {
  const s = readState();
  const left = Math.max(0, s.until - now);
  return {
    muted: left > 0,
    until: s.until,
    leftMs: left,
    leftMinutes: Math.ceil(left / 60000),
    by: s.by,
    minutes: s.minutes,
  };
}

/** 现在是不是该闭嘴（一句话判断，给热路径用） */
export function isMuted(now = Date.now()) {
  return readState().until > now;
}

/** 自测用：清掉状态 */
export function resetMute() {
  try { writeState({ until: 0, setAt: Date.now(), by: '', reason: 'reset', minutes: 0 }); } catch { /* ignore */ }
}

// 「别说话」/「可以说话了」这些说法的识别（爸爸说人话就行，别让他记命令）
const MUTE_RE = /^(?:你)?(?:先)?(?:别说话|不要说话|别出声|闭嘴|安静(?:点|一下)?|沉默(?:一下)?|别吵|静音|停一下嘴)(?:吧|啊|呀|喵)?\s*(\d{1,3})?\s*(?:分钟|分|min)?[。.!！~～]*$/;
const UNMUTE_RE = /^(?:你)?(?:可以|能|继续)?(?:说话|出声)(?:了|吧|啦)?[。.!！~～]*$/;
const UNMUTE_RE2 = /^(?:解除|取消|结束)(?:静音|闭嘴)[。.!！~～]*$|^(?:静音|闭嘴)(?:解除|取消|结束)[。.!！~～]*$/;

/**
 * 从一句话里认出"让我别说话 / 可以说话了"。
 * @returns {{ kind:'mute', minutes:number }|{ kind:'unmute' }|null}
 */
export function parseMuteCommand(text = '') {
  const t = String(text || '').replace(/^[\s@\[\]\d:]+/, '').trim();
  if (!t) return null;
  if (UNMUTE_RE.test(t) || UNMUTE_RE2.test(t)) return { kind: 'unmute' };
  const m = t.match(MUTE_RE);
  if (m) return { kind: 'mute', minutes: m[1] ? Number(m[1]) : MUTE_DEFAULTS.minutes };
  const m2 = t.match(/(?:静音|闭嘴|别说话|安静)\D{0,3}(\d{1,3})\s*(?:分钟|分)/);
  if (m2) return { kind: 'mute', minutes: Number(m2[1]) };
  return null;
}