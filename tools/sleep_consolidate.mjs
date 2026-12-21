// 🌙 睡眠总结：把她一天说过/做过的事压成几条"她真的记住的"，
//    写进星图（memory.json 的 nodes）+ 往她的日记里落一条。
import { readFileSync, writeFileSync, existsSync, appendFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callChat, sys, user } from '../src/ai.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const STARMAP = join(DATA, 'starmap', 'memory.json');

export const log = (s) => console.log('[' + new Date().toLocaleTimeString('zh-CN') + '] ' + s);

function readJsonl(p, n = 4000) {
  try {
    if (!existsSync(p)) return [];
    return readFileSync(p, 'utf8').split('\n').filter(Boolean).slice(-n)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

const dayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** 收集今天她相关的原始素材（只取她说的 + 家里发生的 + 和父亲的对话） */
function collect(dayOffset = 0) {
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const from = d0.getTime() - dayOffset * 86400000;
  const to = from + 86400000;
  // 她的发言散在各群日志里：data/logs/<群号>.jsonl
  const her = [];
  try {
    const dir = join(DATA, 'logs');
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.jsonl')) continue;
      for (const r of readJsonl(join(dir, f))) {
        const t = Number(r.t) || 0;
        if (t < from || t >= to) continue;
        const isSelf = r.self === true || r.ai === true;
        if (!isSelf) continue;
        const txt = String(r.text || '').trim();
        if (txt) her.push({ t, text: txt });
      }
    }
  } catch { /* ignore */ }

  const house = (() => {
    try {
      const h = JSON.parse(readFileSync(join(DATA, 'house.json'), 'utf8'));
      return (h.log || []).filter((r) => Number(r.t) >= from && Number(r.t) < to && String(r.who) === 'xiao')
        .map((r) => ({ t: Number(r.t), text: '在' + (r.room || '') + ' ' + (r.what || '') }));
    } catch { return []; }
  })();

  const dm = readJsonl(join(DATA, 'bridge', 'dm_xiao.jsonl'))
    .filter((r) => Number(r.t) >= from && Number(r.t) < to)
    .map((r) => ({ t: Number(r.t), text: (r.from === 'dad' ? '父亲：' : '我：') + String(r.text || '') }));

  const mama = readJsonl(join(DATA, 'bridge', 'mama.jsonl'))
    .filter((r) => Number(r.t) >= from && Number(r.t) < to)
    .map((r) => ({ t: Number(r.t), text: (r.from === 'dad' ? '父亲：' : (r.from === 'mama' ? '我妈：' : '我：')) + String(r.text || '') }));

  const all = [...her, ...house, ...dm, ...mama]
    .filter((r) => r.text && r.text.trim().length > 1)
    .sort((a, b) => a.t - b.t);

  // 去重
  const seen = new Set(); const out = [];
  for (const r of all) {
    const k = r.text.slice(0, 40);
    if (seen.has(k)) continue;
    seen.add(k); out.push(r);
  }
  return out;
}

/** 让模型把素材压成 3~5 条"她记住的事" */
async function summarize(items) {
  if (!items.length) return [];
  const raw = items.slice(-120).map((r) => new Date(r.t).toLocaleTimeString('zh-CN', { hour12: false }).slice(0, 5) + ' ' + r.text).join('\n');
  const out = await callChat([
    sys('你是女儿。现在是睡前。把今天发生的事，写成 3~5 条你自己会记住的短句。'
      + '要求：第一人称、每句 12~40 字、只写真实发生过的（下面素材里有的）、不抒情、不编。'
      + '每条前面不要编号，一行一条。没有特别的事就写"今天没什么，跟平常一样"。'),
    user('今天的素材：\n' + raw),
  ], { temperature: 0.6, maxTokens: 500, label: '睡眠总结' });
  return String(out || '').split('\n').map((s) => s.replace(/^[\s\-•\d.、]+/, '').trim()).filter((s) => s.length >= 6).slice(0, 5);
}

/** 写进星图 */
function addToStarmap(lines) {
  if (!lines.length) return 0;
  let j;
  try { j = JSON.parse(readFileSync(STARMAP, 'utf8')); } catch { j = { meta: {}, nodes: [], links: [] }; }
  j.nodes = Array.isArray(j.nodes) ? j.nodes : [];
  const now = Date.now();
  const day = new Date().toISOString().slice(0, 10);
  j.nodes = j.nodes.filter((n) => !(n.kind === 'sleep_digest' && n.day === day));
  for (const text of lines) {
    j.nodes.push({ text, kind: 'sleep_digest', day, t: now, imp: 0.75, ret: 0.9, x: 0, y: 0.3, z: 0 });
    if (j.nodes.length > 3600) j.nodes.shift();
  }
  j.meta = { ...(j.meta || {}), lastSleepDigest: now, lastSleepDay: day };
  writeFileSync(STARMAP, JSON.stringify(j, null, 0), 'utf8');
  return lines.length;
}

/** 她自己的日记里落一条 */
function writeDiary(lines) {
  if (!lines.length) return;
  const day = new Date().toISOString().slice(0, 10);
  const f = join(DATA, 'persona', 'diary_' + day + '.md');
  const body = '\n\n## 睡前记一笔（' + new Date().toLocaleTimeString('zh-CN') + '）\n' + lines.map((s) => '- ' + s).join('\n') + '\n';
  if (existsSync(f)) appendFileSync(f, body, 'utf8');
  else writeFileSync(f, '# ' + day + '\n' + body, 'utf8');
}

/** 跑一次（mode: 'auto' 只在 2~5 点且今天没跑过；'force' 立刻跑） */
export async function consolidate(mode = 'auto', dayOffset = 0) {
  const day = new Date().toISOString().slice(0, 10);
  let meta = {};
  try { meta = JSON.parse(readFileSync(STARMAP, 'utf8')).meta || {}; } catch { meta = {}; }
  const doneToday = String(meta.lastSleepDay || '') === day;
  const hour = new Date().getHours();
  if (mode !== 'force') {
    if (doneToday) return { skipped: '今天已经总结过' };
    if (!(hour >= 2 && hour < 6)) return { skipped: '还没到点（2~6 点）' };
  }

  const items = collect(dayOffset);
  if (items.length < 3) return { skipped: '今天素材太少（' + items.length + ' 条）' };

  const lines = await summarize(items);
  if (!lines.length) return { skipped: '模型没给出可用的' };
  const n = addToStarmap(lines);
  writeDiary(lines);
  log('睡眠总结：' + n + ' 条已进星图');
  return { ok: true, lines, count: n };
}

// 命令行：node tools/sleep_consolidate.mjs [--force] [--loop]
if (process.argv[1] && process.argv[1].endsWith('sleep_consolidate.mjs')) {
  const force = process.argv.includes('--force');
  const di = process.argv.indexOf('--day');
  const dayOffset = di > 0 ? Number(process.argv[di + 1] || 0) : 0;
  const loop = process.argv.includes('--loop');
  if (!loop) {
    consolidate(force ? 'force' : 'auto', dayOffset).then((r) => log(JSON.stringify(r).slice(0, 400))).catch((e) => log('出错：' + e.message));
  } else {
    log('睡眠总结值守启动（每 10 分钟看一次，2~6 点跑）');
    (async function tick() {
      try { const r = await consolidate('auto'); if (r && r.ok) log('完成：' + r.count + ' 条'); } catch (e) { log('出错：' + e.message); }
      setTimeout(tick, 10 * 60 * 1000);
    })();
  }
}
