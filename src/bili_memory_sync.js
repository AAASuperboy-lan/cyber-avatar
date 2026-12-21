// 🔁 B 站 ↔ QQ 记忆同步（2026-10-31 她转达爸爸的任务：「帮我把 B 站和 QQ 那边的记忆同步一下」）
//
// 问题：她的"记忆"分两摊——QQ 那边的记忆在 data/persona/（每日/群友/全局），
// B 站那边只有 bili_diary.md（看片日记）+ 几个 state.json（发过什么）。两边不互通：
//   · 她在 B 站做过的事（评论/弹幕/私信、看过哪些视频），QQ 里聊天时想不起来；
//   · 她在 QQ 里学到的规矩/偏好，也没进 B 站那套上下文。
// 做法：**单向合成一份"B 站记忆摘要"**（bili_memory.md），再注入她的提示词（两条腿共用底座），
// 这样无论 QQ 还是 B 站，她都能顺口提起"我在 B 站看过/说过什么"。
// 反方向不强注入：B 站发评论时用的还是同一套人设，没必要复制两份。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const BILI_MEMORY = join(ROOT, 'data', 'persona', 'bili_memory.md');
const DIARY = join(ROOT, 'data', 'persona', 'bili_diary.md');
const WRITE_STATE = join(ROOT, 'data', 'bili_write_state.json');
const DM_STATE = join(ROOT, 'data', 'bili_dm_state.json');

const readText = (p) => { try { return existsSync(p) ? readFileSync(p, 'utf8') : ''; } catch { return ''; } };
const readJSON = (p) => { try { return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {}; } catch { return {}; } };

/** 从看片日记里抽最近几条（标题行 + 她的感想第一句） */
function recentDiary(limit = 6) {
  const txt = readText(DIARY);
  if (!txt.trim()) return [];
  // 日记是一条条 "- " 开头（或 "2026-…" 开头）的行；按行取最近几条，别把原文拼成一坨
  const items = txt.split('\n').map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('>'))
    .filter((l) => /^(-\s|\d{4}-)/.test(l))
    .map((l) => l.replace(/^-\s*/, '').slice(0, 110));
  return items.slice(-limit).map((line) => ({ title: line, feel: '' }));
}

/** 生成摘要文本 */
export function buildBiliMemory({ maxItems = 6 } = {}) {
  const ws = readJSON(WRITE_STATE);
  const dm = readJSON(DM_STATE);
  const today = new Date().toLocaleDateString('sv-SE');
  const sameDay = ws.date === today;
  const counts = sameDay ? (ws.counts || ws.daily || {}) : {};
  const diary = recentDiary(maxItems);

  const lines = [];
  lines.push('# 我在 B 站做过什么（记忆摘要）');
  lines.push('');
  lines.push(`> 由 tools/bili_memory_sync 自动合成，更新于 ${new Date().toLocaleString('zh-CN')}`);
  lines.push('');
  if (diary.length) {
    lines.push('## 最近看过的');
    for (const d of diary) lines.push(`- ${d.title}${d.feel ? `｜我当时想：${d.feel}` : ''}`);
    lines.push('');
  }
  const total = Object.values(counts).reduce((a, b) => a + (Number(b) || 0), 0);
  lines.push('## 今天我在这边动过手');
  if (total) {
    const parts = Object.entries(counts).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${k} ${v} 次`);
    lines.push('- ' + parts.join('、'));
  } else {
    lines.push('- （今天还没发过评论/弹幕/私信）');
  }
  const dmKeys = Object.keys(dm.lastAt || {});
  if (dmKeys.length) {
    const latest = dmKeys.map((k) => Number(dm.lastAt[k]) || 0).sort((a, b) => b - a)[0];
    lines.push(`- 最近一次 B 站私信：${new Date(latest).toLocaleString('zh-CN')}（和 UID ${dmKeys[0]}）`);
  }
  lines.push('');
  lines.push('## 口径提醒');
  lines.push('- 这些是**你自己做过的事**，聊天时可以自然提起（"我在 B 站刷到过…""我昨天在那边回过一句…"），但别背流水账。');
  lines.push('- 评论/弹幕/私信都代表你的账号，别为了用满额度硬凑。');
  return lines.join('\n');
}

/** 写文件（供定时/手动调用） */
export function syncBiliMemory({ maxItems = 6 } = {}) {
  const text = buildBiliMemory({ maxItems });
  mkdirSync(dirname(BILI_MEMORY), { recursive: true });
  writeFileSync(BILI_MEMORY, text + '\n', 'utf8');
  return { ok: true, path: BILI_MEMORY, chars: text.length };
}

/** 给提示词用：压缩成一小段（≤600 字），没有内容就返回空串 */
export function biliMemoryBlock({ maxChars = 600 } = {}) {
  const txt = readText(BILI_MEMORY);
  if (!txt.trim()) return '';
  const body = txt.split('\n').filter((l) => !l.startsWith('#') && !l.startsWith('>') && l.trim()).join('\n').trim();
  if (!body) return '';
  return '【你在 B 站那边的近况（你自己做过的事，聊天可自然提起）】\n' + body.slice(0, maxChars);
}

if (process.argv[1] && process.argv[1].endsWith('bili_memory_sync.js')) {
  const r = syncBiliMemory({});
  console.log(`✅ 已同步 → ${r.path}（${r.chars} 字）`);
}
