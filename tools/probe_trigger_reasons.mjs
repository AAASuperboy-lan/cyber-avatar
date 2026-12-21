// 只读探针②：把 data/bot_out.log 里的「命中触发：<原因>」跟 data/logs/<群>.jsonl 里
// 她随后发出的消息对上，看每个触发原因各自产出了什么。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.argv[1], '..', '..');
const OUT = path.join(ROOT, 'data', 'bot_out.log');
const LOGDIR = path.join(ROOT, 'data', 'logs');
const want = process.argv.slice(2).filter((a) => /^\d+$/.test(a));

const fmt = (t) => new Date(Number(t)).toLocaleString('zh-CN', { hour12: false });
const parseTs = (s) => {
  const m = /^\[(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\]/.exec(s);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
};

const hits = [];
for (const line of fs.readFileSync(OUT, 'utf8').split(/\r?\n/)) {
  const m = /^\[[\d\-: ]+\] \[(\d+)\] (命中触发|主动插话 →|未命中触发条件)/.exec(line);
  if (!m) continue;
  if (!want.length || want.includes(m[1])) hits.push({ ts: parseTs(line), gid: m[1], line: line.trim() });
}
hits.sort((a, b) => a.ts - b.ts);

const cache = new Map();
function msgsOf(gid) {
  if (cache.has(gid)) return cache.get(gid);
  const f = path.join(LOGDIR, `${gid}.jsonl`);
  const arr = fs.existsSync(f)
    ? fs.readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
    : [];
  cache.set(gid, arr);
  return arr;
}

for (const h of hits) {
  if (/未命中/.test(h.line)) continue;
  const near = msgsOf(h.gid).filter((m) => m.self && Math.abs(Number(m.t) - h.ts) < 120000);
  console.log(h.line);
  for (const m of near) {
    console.log(`   ↳ [${fmt(m.t)}] ${m.self ? '霄' : m.name}：${String(m.text || '').slice(0, 120)}  ${Math.round((Number(m.t) - h.ts) / 1000)}s`);
  }
  console.log('');
}
