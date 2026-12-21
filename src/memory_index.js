// 🧠 记忆检索（记忆同步 v2 的核心）· 2026-11-01
//
// 问题（研究结论见 data/tmp/记忆同步-研究与方案.md）：
//   现在的"记忆同步"只是把最近 14 条事件压成一段摘要塞进提示词，属于**只有短期、没有长期**：
//     · 群日志每个 200~600KB，但她每轮只看最近 N 条 → 昨天聊过的话题今天就"想不起来"
//     · 记忆分散在 hub.jsonl / logs/*.jsonl / diary / bili_diary，各读各的，没有统一入口
//     · 没有任何"按相关性取回"的能力，换平台自然接不上话题
// 这里补上：把各处的记忆**索引起来**，按当前这句话去取回最相关的几条。
//   分词：中文按 bigram（"直播弹幕" → 直播/播弹/弹幕），英文/数字按词；用 df 加权，太常见的词降权。
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HUB = join(ROOT, 'data', 'memory', 'hub.jsonl');
const LOGDIR = join(ROOT, 'data', 'logs');
const DIARY = join(ROOT, 'data', 'persona', 'bili_diary.md');

const STOP = new Set(['的', '了', '是', '在', '我', '你', '他', '她', '不', '也', '就', '都', '这', '那', '有', '和', '吗', '啊', '呀', '吧', '呢', '着', '个', '们', '上', '下', '里', '会', '要', '把', '被', '给', '对', '跟', '很', '还', '没', '又', '再', '让', '说', '一个', '什么', '怎么']);

/** 中文 bigram + 英文/数字词 */
export function tokenize(text) {
  const s = String(text || '').toLowerCase();
  const out = [];
  const cjk = s.match(/[\u4e00-\u9fa5]+/g) || [];
  for (const seg of cjk) {
    if (seg.length === 1) { if (!STOP.has(seg)) out.push(seg); continue; }
    for (let i = 0; i + 1 < seg.length + 1; i++) {
      const bg = seg.slice(i, i + 2);
      if (bg.length === 2 && !STOP.has(bg)) out.push(bg);
    }
  }
  for (const w of (s.match(/[a-z][a-z0-9_+-]{1,20}/g) || [])) if (!STOP.has(w)) out.push(w);
  return out;
}

function pushDoc(docs, { text, at, source, kind }) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length < 4) return;
  docs.push({ text: t.slice(0, 300), at: Number(at) || 0, source, kind: kind || 'say' });
}

/** 收集所有记忆文档 */
export function loadDocs({ maxPerLog = 1500 } = {}) {
  const docs = [];
  // ① 中枢流水
  if (existsSync(HUB)) {
    for (const line of readFileSync(HUB, 'utf8').split('\n').filter(Boolean).slice(-2000)) {
      try {
        const j = JSON.parse(line);
        pushDoc(docs, { text: j.text, at: j.at, source: j.platform || 'hub', kind: j.kind });
      } catch { /* ignore */ }
    }
  }
  // ② 各群 / 私聊日志（每个只取最后 maxPerLog 行，避免整盘扫）
  if (existsSync(LOGDIR)) {
    for (const f of readdirSync(LOGDIR)) {
      if (!f.endsWith('.jsonl')) continue;
      const p = join(LOGDIR, f);
      try {
        if (statSync(p).size > 8 * 1024 * 1024) continue;   // 超大日志跳过
        const lines = readFileSync(p, 'utf8').split('\n').filter(Boolean).slice(-maxPerLog);
        const tag = f.replace(/\.jsonl$/, '');
        for (const line of lines) {
          try {
            const j = JSON.parse(line);
            pushDoc(docs, { text: j.text, at: j.t || j.at, source: tag, kind: j.self ? 'said' : 'heard' });
          } catch { /* ignore */ }
        }
      } catch { /* ignore */ }
    }
  }
  // ③ B 站日记
  if (existsSync(DIARY)) {
    const lines = readFileSync(DIARY, 'utf8').split('\n').filter((l) => l.trim().startsWith('- ')).slice(-400);
    for (const l of lines) pushDoc(docs, { text: l.replace(/^-\s*/, ''), at: 0, source: 'bili', kind: 'saw' });
  }
  return docs;
}

/** 建索引 */
export function buildIndex(docs = loadDocs()) {
  const df = new Map();
  const items = [];
  for (const d of docs) {
    const toks = tokenize(d.text);
    if (!toks.length) continue;
    const uniq = new Set(toks);
    for (const t of uniq) df.set(t, (df.get(t) || 0) + 1);
    items.push({ d, toks });
  }
  return { items, df, n: items.length };
}

/** 按查询取回最相关的 k 条 */
export function recall(query, { k = 5, minScore = 2, idx = null } = {}) {
  const index = idx || buildIndex();
  const q = [...new Set(tokenize(query))];
  if (!q.length) return [];
  const scored = [];
  for (const { d, toks } of index.items) {
    const set = new Set(toks);
    let score = 0;
    for (const t of q) {
      if (!set.has(t)) continue;
      const df = index.df.get(t) || 1;
      score += Math.log(1 + index.n / df);     // 常见词权重低
    }
    if (score >= minScore) scored.push({ score, ...d });
  }
  scored.sort((a, b) => b.score - a.score || (b.at || 0) - (a.at || 0));
  // 去重（同一句话只留一条）
  const seen = new Set();
  const out = [];
  for (const s of scored) {
    const key = s.text.slice(0, 40);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= k) break;
  }
  return out;
}

/** 给提示词用的一小段 */
export function recallBlock(query, { k = 5, maxChars = 600 } = {}) {
  try {
    const hits = recall(query, { k });
    if (!hits.length) return '';
    const lines = hits.map((h) => {
      const when = h.at ? new Date(h.at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
      return `- ${when ? '[' + when + '] ' : ''}(${h.source}) ${h.text.slice(0, 100)}`;
    });
    return ('【你可能想得起来的事（按这句话去记忆里翻出来的，不是最近流水）】\n' + lines.join('\n')).slice(0, maxChars);
  } catch { return ''; }
}

if (process.argv[1] && process.argv[1].endsWith('memory_index.js')) {
  const docs = loadDocs();
  const idx = buildIndex(docs);
  console.log(`索引完成：${idx.n} 条文档，词表 ${idx.df.size}`);
  for (const q of ['直播弹幕', '皮套 尾巴', 'WSL 蓝屏', '记忆同步']) {
    const hits = recall(q, { k: 3, idx });
    console.log(`\n=== 查「${q}」→ ${hits.length} 条 ===`);
    for (const h of hits) console.log(`  ${h.score.toFixed(1)} [${h.source}] ${h.text.slice(0, 90)}`);
  }
}
