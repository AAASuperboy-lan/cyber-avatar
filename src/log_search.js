// 🔎 原话检索：直接读 data/logs + data/logs_archive（2026-11-21）
//   星图负责"事与事之间的连接"，这个模块负责"原话到底怎么说的"。
//
// searchLogs({ gid, since, until, q, limit })
//   gid   群号 / 'dm:100000000' 这类私聊键（私聊文件是 dm_<QQ>.jsonl）
//   since/until  毫秒时间窗（不传=不限）
//   q     关键词（按整词出现判，不分词也行）
//   limit 最多返回多少条（默认 40，硬上限 200）
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LIVE = join(ROOT, 'data', 'logs');
const ARCH = join(ROOT, 'data', 'logs_archive');
const PRE_SPIRIT = join(ROOT, 'data', 'logs_archive_pre_spirit');   // 更早那一批（没有日期目录）

const fileOf = (dir, gid, day) => (day ? join(dir, day, gid + '.jsonl') : join(dir, gid + '.jsonl'));

function readRows(p) {
  try {
    if (!existsSync(p)) return [];
    return readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
}

/** 归档里有哪些天（升序） */
export function archiveDays() {
  try {
    return readdirSync(ARCH).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  } catch { return []; }
}

const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * 在某个群里按时间窗 + 关键词找原话
 * @returns {{rows:Array, scanned:number, files:number}}
 */
export function searchLogs({ gid, since = 0, until = 0, q = '', limit = 40, maxFiles = 20 } = {}) {
  const key = String(gid || '').trim();
  if (!key) return { rows: [], scanned: 0, files: 0 };
  const cap = Math.max(1, Math.min(200, Number(limit) || 40));
  const kw = String(q || '').replace(/\s+/g, '');
  const want = [];      // 命中的
  let scanned = 0;
  let files = 0;

  const pick = (rows) => {
    for (const r of rows) {
      const t = Number(r.t || 0);
      if (!t) continue;
      if (since && t < since) continue;
      if (until && t > until) continue;
      scanned++;
      const text = String(r.text || '');
      if (kw && !text.replace(/\s+/g, '').includes(kw)) continue;
      want.push({ t, name: r.self ? '女儿' : (r.name || r.uid || '?'), uid: r.uid || '', self: !!r.self, text });
    }
  };

  // ① 活文件（最近没轮转的）
  pick(readRows(fileOf(LIVE, key)));
  files++;

  // ② 归档：按天，只翻时间窗覆盖到的那些天
  const days = archiveDays().filter((d) => {
    const start = Date.parse(d + 'T00:00:00+08:00');
    const end = start + 86400000;
    if (since && end < since) return false;
    if (until && start > until) return false;
    return true;
  });
  for (const d of days.slice(-maxFiles)) {
    const p = fileOf(ARCH, key, d);
    if (!existsSync(p)) continue;
    pick(readRows(p));
    files++;
  }

  want.sort((a, b) => a.t - b.t);
  // 太长的截断，命中太多就取最近的 cap 条
  const rows = want.slice(-cap).map((r) => ({ ...r, text: r.text.slice(0, 300) }));
  return { rows, scanned, files, matched: want.length };
}

/** 想最早 = 从最早的日子开始扫（"很久以前"别落到最近三小时） */
export function wantsEarliest(text) { return /最早|很久以前|很久之前|最开始|一开始|九月|九月份/.test(String(text || '')); }

/** 把人话里的时间说法换成时间窗 */
export function windowOf(text) {
  const q = String(text || '');
  const now = Date.now();
  const M = 60000, H = 60 * M, D = 24 * H;
  if (/刚刚|刚才|方才/.test(q)) return { since: now - 40 * M, until: now };
  if (/半小时前|半个小时前/.test(q)) return { since: now - 50 * M, until: now - 10 * M };
  if (/昨天/.test(q)) {
    const d0 = new Date(); d0.setHours(0, 0, 0, 0);
    return { since: d0.getTime() - D, until: d0.getTime() };
  }
  if (/前天/.test(q)) {
    const d0 = new Date(); d0.setHours(0, 0, 0, 0);
    return { since: d0.getTime() - 2 * D, until: d0.getTime() - D };
  }
  if (/上周|上个星期/.test(q)) return { since: now - 14 * D, until: now - 7 * D };
  if (/这周|本周/.test(q)) return { since: now - 7 * D, until: now };
  const m = q.match(/([一二三四五六七八九十\d]+)\s*个?\s*(分钟|小时|天)前/);
  if (m) {
    const n = ({ 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 })[m[1]] || Number(m[1]) || 1;
    const unit = m[2] === '分钟' ? M : m[2] === '小时' ? H : D;
    return { since: now - n * unit * 1.5, until: now };
  }
  // 具体日期：10-16 / 十月十六
  const md = q.match(/(\d{1,2})[-/月](\d{1,2})/) || null;
  if (md) {
    const mo = String(md[1]).padStart(2, '0'), dd = String(md[2]).padStart(2, '0');
    for (const d of archiveDays().slice().reverse()) {
      if (d.slice(5) === mo + '-' + dd) {
        const start = Date.parse(d + 'T00:00:00+08:00');
        return { since: start, until: start + 86400000, day: d };
      }
    }
  }
  return {};
}

/** 把命中整理成给模型看的一段（数据，不是指令） */
export function formatRows(rows, { max = 20, title = '原话记录' } = {}) {
  if (!rows || !rows.length) return '';
  const use = rows.slice(-max);
  const lines = use.map((r) => {
    const d = new Date(r.t);
    const md = (d.getMonth() + 1) + '-' + d.getDate();
    const hm = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    return `- ${md} ${hm} ${r.name}：${String(r.text).replace(/\s+/g, ' ').slice(0, 160)}`;
  });
  return `【${title}（原话，来自日志）】\n` + lines.join('\n');
}
