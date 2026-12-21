// 🧠 记忆中枢（2026-11-01 爸爸三条要求）
//   ① 任务汇报都走私聊
//   ② 任务记忆 ↔ 聊天记忆 同步（做过的事，聊天时要想得起来）
//   ③ B 站 ↔ QQ 记忆同步（换个平台也能接着话题聊）
//
// 做法：所有平台发生的事都往一个流水里记（data/memory/hub.jsonl），
// 再压成一份很小的「近期记忆摘要」data/persona/digest.md，注入两条腿共用的提示词底座。
//   · 只记"我和你/我和外面"说过做过的事，不记无关群聊（不然摘要会被灌水）
//   · 跨平台的"话题"靠它接上：在 B 站聊过的事，回 QQ 也能提起来
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HUB = join(ROOT, 'data', 'memory', 'hub.jsonl');
export const DIGEST = join(ROOT, 'data', 'persona', 'digest.md');
const MAX_LINES = 400;      // 流水上限（滚动）
const DIGEST_ITEMS = 14;    // 摘要里保留多少条

const readLines = (p) => {
  try { return existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter(Boolean) : []; } catch { return []; }
};

/** 记一条事件。platform: qq | bili | task | panel；kind: said | heard | done | fail */
export function noteEvent({ platform = 'qq', kind = 'said', text = '', who = '', at = Date.now(), weight = 1 } = {}) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return false;
  if (t.length < 2) return false;
  const line = JSON.stringify({ at, platform, kind, who: String(who || '').slice(0, 24), text: t.slice(0, 240), weight: Number(weight) || 1 });
  try {
    mkdirSync(dirname(HUB), { recursive: true });
    appendFileSync(HUB, line + '\n', 'utf8');
  } catch { return false; }
  // 滚动裁剪（超过上限就留最后一半）
  try {
    const arr = readLines(HUB);
    if (arr.length > MAX_LINES) writeFileSync(HUB, arr.slice(-Math.floor(MAX_LINES / 2)).join('\n') + '\n', 'utf8');
  } catch { /* ignore */ }
  return true;
}

const PLATFORM_LABEL = { qq: 'QQ', bili: 'B站', task: '任务', panel: '面板' };

/** 生成摘要文件（保留话题、任务结果；纯寒暄权重低） */
export function rebuildDigest({ items = DIGEST_ITEMS } = {}) {
  const all = readLines(HUB).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const picked = all.slice(-items * 3)
    .filter((x) => x.text && x.text.length >= 4)
    .slice(-items);
  const out = [];
  out.push('# 近期记忆（跨平台）');
  out.push('');
  out.push(`> 自动生成，更新于 ${new Date().toLocaleString('zh-CN')}；QQ / B 站 / 任务共用这一份`);
  out.push('');
  for (const x of picked) {
    const when = new Date(x.at).toLocaleTimeString('zh-CN', { hour12: false }).slice(0, 5);
    const p = PLATFORM_LABEL[x.platform] || x.platform;
    const k = x.kind === 'done' ? '办成' : x.kind === 'fail' ? '没办成' : x.kind === 'heard' ? '听到' : '说了';
    out.push(`- [${p}·${k}${x.who ? '·' + x.who : ''}] ${x.text.slice(0, 120)}`);
  }
  if (picked.length === 0) out.push('- （暂时没有记录）');
  mkdirSync(dirname(DIGEST), { recursive: true });
  writeFileSync(DIGEST, out.join('\n') + '\n', 'utf8');
  return { ok: true, count: picked.length, path: DIGEST };
}

/** 给提示词用：短摘要（默认 700 字） */
export function digestBlock({ maxChars = 700 } = {}) {
  let txt = '';
  try { txt = existsSync(DIGEST) ? readFileSync(DIGEST, 'utf8') : ''; } catch { txt = ''; }
  if (!txt.trim()) { try { rebuildDigest({}); txt = readFileSync(DIGEST, 'utf8'); } catch { return ''; } }
  const body = txt.split('\n').filter((l) => l.startsWith('- ')).join('\n').trim();
  if (!body) return '';
  return '【近期记忆（QQ／B 站／任务共用同一份，换个平台也接着聊）】\n' + body.slice(0, maxChars);
}

/** 任务结果落进记忆（② 任务 ↔ 聊天同步的关键一步） */
export function noteTask({ what = '', status = 'ok', evidence = '', by = '' } = {}) {
  const kind = status === 'ok' ? 'done' : status === 'fail' ? 'fail' : 'done';
  const text = `${what}${evidence ? '（' + evidence + '）' : ''}`;
  noteEvent({ platform: 'task', kind, text, who: by, weight: 3 });
  rebuildDigest({});
  return true;
}

if (process.argv[1] && process.argv[1].endsWith('memory_hub.js')) {
  const r = rebuildDigest({});
  console.log(`✅ 摘要已重建：${r.count} 条 → ${r.path}`);
  console.log(readFileSync(DIGEST, 'utf8').slice(0, 700));
}
