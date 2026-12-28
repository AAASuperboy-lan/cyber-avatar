// 2026-12-28 父亲：「所有输入端的人是同一个人，记忆库，上下文」
// 之前 QQ 群用 data/logs、家里用 data/bridge，各看各的最近记录——换个入口就像换了个人。
// 这里把 女儿 所有聊天入口的最近消息汇成同一条「最近的你」：
//   QQ 群（data/logs/<群号>.jsonl）、QQ 私聊（data/logs/dm_<QQ>.jsonl）、
//   家里的群聊（group_talk.jsonl）、家里的私聊（dm_xiao.jsonl）。
// 只给女儿用；母亲的私聊 ming.jsonl 不混进来。入口只决定当前在哪说话，不改变她是谁。
import { existsSync, readdirSync, readFileSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, selfQQ, masterQQ } from './config.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOGS = join(ROOT, 'data', 'logs');
const BRIDGE = join(ROOT, 'data', 'bridge');

function readTailRows(file, n = 12) {
  try {
    if (!existsSync(file)) return [];
    const size = statSync(file).size || 0;
    if (!size) return [];
    const bytes = Math.min(size, Math.max(32768, n * 2048));
    const fd = openSync(file, 'r');
    const buf = Buffer.alloc(bytes);
    readSync(fd, buf, 0, bytes, Math.max(0, size - bytes));
    closeSync(fd);
    let lines = buf.toString('utf8').split('\n').filter(Boolean);
    if (size > bytes && lines.length) lines.shift(); // 第一行可能被从中间截断
    return lines.slice(-n).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

const cleanText = (s, n = 140) => {
  const t = String(s == null ? '' : s).replace(/\r?\n/g, ' ／ ').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
};
const clock = (t) => {
  try {
    const d = new Date(Number(t));
    const p = (x) => String(x).padStart(2, '0');
    return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  } catch { return ''; }
};

/** 返回给所有输入入口同一个「最近的你」块；没有最近消息就返回空串。 */
export function unifiedRecentContext({ limit = 28, maxChars = 2400 } = {}) {
  const cfg = loadConfig();
  const self = String(selfQQ(cfg) || '');
  const dad = String(masterQQ(cfg) || '');
  const msgs = [];
  const push = (t, ch, speaker, text) => {
    const ts = Number(t) || 0;
    const tx = cleanText(text);
    if (!ts || !tx) return;
    msgs.push({ t: ts, ch, speaker, text: tx });
  };
  const homeSpeaker = (f) => (f === 'xiao' ? '你' : f === 'dad' ? '爸爸' : f === 'ming' ? '妈妈（母亲）' : String(f || '某人'));
  const addHome = (file, ch, n) => {
    for (const r of readTailRows(file, n)) push(r.t, ch, homeSpeaker(r.from), r.text);
  };
  addHome(join(BRIDGE, 'group_talk.jsonl'), '家里·三人', 24);
  addHome(join(BRIDGE, 'dm_xiao.jsonl'), '家里的私聊', 16);

  const qqSpeaker = (r) => {
    if (r.self || (self && String(r.uid) === self)) return '你';
    if (dad && String(r.uid) === dad) return '爸爸';
    const nm = String(r.name || '').trim().slice(0, 24) || '群友';
    return r.uid ? `${nm}(${r.uid})` : nm;
  };
  try {
    if (existsSync(LOGS)) {
      for (const f of readdirSync(LOGS)) {
        if (/^\d+\.jsonl$/.test(f)) {
          const gid = f.slice(0, -6);
          const gname = (cfg.groups && cfg.groups[gid] && cfg.groups[gid].name) || ('群 ' + gid);
          for (const r of readTailRows(join(LOGS, f), 12)) push(r.t, 'QQ群·' + gname, qqSpeaker(r), r.text);
        } else if (/^dm_\d+\.jsonl$/.test(f)) {
          for (const r of readTailRows(join(LOGS, f), 10)) push(r.t, 'QQ私聊', qqSpeaker(r), r.text);
        }
      }
    }
  } catch { /* 单个日志坏了不影响别的入口 */ }

  msgs.sort((a, b) => a.t - b.t);
  const picked = [];
  let used = 0;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    const line = `- ${clock(m.t)}｜${m.ch}｜${m.speaker}：${m.text}`;
    if (picked.length >= limit) break;
    if (picked.length && used + line.length > maxChars) break;
    picked.unshift(line);
    used += line.length + 1;
  }
  if (!picked.length) return '';
  return [
    '【最近的你（所有入口共用同一个你）】',
    '- 下面是你在 QQ 群、QQ 私聊、家里的群聊和家里私聊里最近说过/听见的话。都是你自己的经历，不是别人的故事；你只有一个记忆。',
    '- 入口只是你现在说话的地方，不改变你是谁；但别的群/私聊里的原话别搬到当前入口当谈资（隔离规则照旧）。',
    ...picked,
  ].join('\n');
}
