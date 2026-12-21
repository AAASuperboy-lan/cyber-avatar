// 🔀 记忆同步（带防串门）· 2026-10-31 爸爸：「b站和QQ记忆同步一下，但是别串了」
//
// 三层设计（哪层能跨、哪层绝不跨，写死在这里）：
//   ① 共享的「自我档案」shared_self.md —— 只放**关于她自己**的东西：身份、喜好、说话习惯、学会的技能、
//      跟爸爸/干妈的关系。这些在 QQ 和 B 站都成立，跨过去不丢人。
//   ② 隔离的「人与事」—— 群友/群名/QQ 号/群里的八卦、私聊内容、B 站私信内容。
//      **一律不跨界**：群里的东西不许带到 B 站评论区，B 站私信的东西不许带回群里。
//   ③ 防串门闸门（redact）—— 就算她嘴上说漏，发出去之前也会被替换掉：
//      · 往 B 站发的内容：抹掉 QQ 号、群号、群名、"群里"相关的具体人和事
//      · 往 QQ 群发的内容：抹掉 B 站 UID、私信原文标记
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SHARED_SELF = join(ROOT, 'data', 'persona', 'shared_self.md');
const GLOBAL = join(ROOT, 'data', 'persona', 'global.md');

const read = (p) => { try { return existsSync(p) ? readFileSync(p, 'utf8') : ''; } catch { return ''; } };

// ───────────────────────── ① 自我档案（可跨界） ─────────────────────────
/** 允许跨界的自我条目：只认"关于我/爸爸偏好/技能/说话习惯"，且不含具体群/人 */
const SELF_KEYS = /(我(自己)?(喜欢|讨厌|习惯|会|能|学会了)|说话|语气|口头禅|性格|身份|名字|爸爸(喜欢|讨厌|要求)|干妈)/;
const LEAK_KEYS = /(\d{6,}|QQ\s*号|群号|群\s|群友|私聊|私信|@|UID\s*\d|小号|大号)/i;

export function syncSharedSelf() {
  const txt = read(GLOBAL);
  const out = [];
  out.push('# 我的自我档案（可以跨 QQ / B 站 通用）');
  out.push('');
  out.push('> 只放"关于我自己"的东西；群里的、私聊里的，一律不进这里。');
  out.push('');
  for (const line of txt.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('- ')) continue;
    if (LEAK_KEYS.test(t)) continue;          // 含具体号/群/私聊 → 不跨界
    if (!SELF_KEYS.test(t)) continue;
    out.push('- ' + t.replace(/^-\s*/, '').slice(0, 160));
  }
  if (out.length <= 4) out.push('- （暂时没有可跨界的自我条目；等她自己写进 global 记忆再同步）');
  mkdirSync(dirname(SHARED_SELF), { recursive: true });
  writeFileSync(SHARED_SELF, out.join('\n') + '\n', 'utf8');
  return { ok: true, path: SHARED_SELF, lines: out.length };
}

/** 给提示词用的一小段（≤400 字） */
export function sharedSelfBlock({ maxChars = 400 } = {}) {
  const t = read(SHARED_SELF);
  if (!t.trim()) return '';
  const body = t.split('\n').filter((l) => l.startsWith('- ')).join('\n').trim();
  if (!body) return '';
  return '【关于你自己（这些在 QQ 和 B 站都成立）】\n' + body.slice(0, maxChars);
}

// ───────────────────────── ③ 防串门闸门 ─────────────────────────
/** 往 B 站发之前：抹掉 QQ 号、群号、群名、群里的具体人事 */
export function redactForBili(text) {
  let s = String(text || '');
  s = s.replace(/\b\d{8,12}\b/g, '（号）');                       // QQ 号 / 群号
  s = s.replace(/群\s*[\u4e00-\u9fa5A-Za-z0-9·\-_]{2,20}/g, '某个群');
  s = s.replace(/(群里|群友|本群)/g, '某个地方');
  s = s.replace(/(私聊|私信)(里|中)?/g, '私下');
  s = s.replace(/@\s*\d{5,}/g, '');
  return s.replace(/\s{2,}/g, ' ').trim();
}

/** 往 QQ 群/私聊发之前：抹掉 B 站 UID 和"私信原文"这类越界标记 */
export function redactForQQ(text) {
  let s = String(text || '');
  s = s.replace(/UID\s*\d{6,}/gi, '某个 B 站用户');
  s = s.replace(/\bmid\s*\d{6,}\b/gi, '某个 B 站用户');
  s = s.replace(/B\s*站私信(里|中)(说|讲)/g, 'B 站上有人说');
  s = s.replace(/[\w.-]+@[\w.-]+\.\w+/g, '（邮箱）');
  return s.replace(/\s{2,}/g, ' ').trim();
}

/** 自检：返回两段是否还互相串门（有问题就列出来） */
export function checkCrossLeak({ biliText = '', qqText = '', shared = '' } = {}) {
  const problems = [];
  if (biliText && /\b\d{8,12}\b/.test(biliText)) problems.push('往 B 站的内容里还有 8~12 位数字（像 QQ 号/群号）');
  if (biliText && /群里|群友|本群/.test(biliText)) problems.push('往 B 站的内容里提到"群里/群友"');
  if (qqText && /UID\s*\d{4,}|mid\s*\d{4,}/i.test(qqText)) problems.push('往 QQ 的内容里带了 B 站 UID/mid');
  if (shared && /\b\d{8,12}\b/.test(shared)) problems.push('自我档案里混进了 QQ 号/群号');
  return { ok: problems.length === 0, problems };
}

if (process.argv[1] && process.argv[1].endsWith('memory_bridge.js')) {
  const r = syncSharedSelf();
  console.log(`✅ 自我档案已同步 → ${r.path}（${r.lines} 行）`);
  const t = read(SHARED_SELF);
  console.log(t.slice(0, 400));
}
