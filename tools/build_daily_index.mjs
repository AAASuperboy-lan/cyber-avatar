// 📅 生活层索引（2026-12-07）
//
// 为什么要有：星图里只有"人"和"我们俩的聊天"，**她每天在群里经历了什么完全没进召回**。
// 但那些日报（data/persona/groups/<群号>/daily_*.md，469 篇）和她自己的日记（57 篇）都在磁盘上，
// 只是没人把它们变成可检索的。
//
// 这个脚本把它们压成一份轻索引 data/starmap/daily.json：
//   一条 = 一天 + 一个群（或一篇日记），文本留"今日一句话 + 前几条要点"，够召回用，不重复存全文。
//
// 用法：node tools/build_daily_index.mjs [--dry-run]
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GROUPS = join(ROOT, 'data', 'persona', 'groups');
const PERSONA = join(ROOT, 'data', 'persona');
const OUT = join(ROOT, 'data', 'starmap', 'daily.json');
const MAX_CHARS = 320;

const dry = process.argv.includes('--dry-run');

function dayTime(dayStr) {
  // 2026-12-01 → 当天 12:00（避免时区把日期挪一天）
  const m = String(dayStr).match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return 0;
  return new Date(+m[1], +m[2] - 1, +m[3], 12, 0, 0).getTime();
}

function clip(s, n = MAX_CHARS) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}

/** 日报：取"今日一句话" + 前几条要点 */
function parseDaily(text) {
  const lines = String(text).split('\n').map((l) => l.trim()).filter(Boolean);
  let headline = '';
  const bullets = [];
  for (const l of lines) {
    const m = l.match(/【今日一句话】\s*(.+)$/);
    if (m) { headline = m[1].trim(); continue; }
    if (/^[-*]\s+/.test(l) && bullets.length < 6) bullets.push(l.replace(/^[-*]\s+/, '').slice(0, 70));
  }
  return clip([headline, ...bullets].filter(Boolean).join(' ／ '));
}

const nodes = [];
let skipped = 0;

// ① 群日报
if (existsSync(GROUPS)) {
  for (const gid of readdirSync(GROUPS)) {
    const dir = join(GROUPS, gid);
    let files = [];
    try { files = readdirSync(dir).filter((f) => /^daily_\d{4}-\d{2}-\d{2}\.md$/.test(f)); } catch { continue; }
    for (const f of files) {
      const day = f.slice(6, 16);
      let text = '';
      try { text = readFileSync(join(dir, f), 'utf8'); } catch { skipped++; continue; }
      const body = parseDaily(text);
      if (body.length < 8) { skipped++; continue; }
      nodes.push({ text: '群 ' + gid + ' ' + day + ' ／ ' + body, kind: 'daily', group: gid, day, t: dayTime(day), imp: 0.55 });
    }
  }
}

// ② 她自己的日记
if (existsSync(PERSONA)) {
  for (const f of readdirSync(PERSONA)) {
    const m = f.match(/^diary_(\d{4}-\d{2}-\d{2})\.md$/);
    if (!m) continue;
    let text = '';
    try { text = readFileSync(join(PERSONA, f), 'utf8'); } catch { skipped++; continue; }
    const body = clip(String(text).replace(/\s+/g, ' ').trim());
    if (body.length < 8) { skipped++; continue; }
    nodes.push({ text: '我的日记 ' + m[1] + ' ／ ' + body, kind: 'diary', day: m[1], t: dayTime(m[1]), imp: 0.65 });
  }
}

nodes.sort((a, b) => b.t - a.t);
const out = {
  meta: { name: '生活层（日报 + 日记）', built: Date.now(), nodes: nodes.length, skipped },
  nodes,
};

console.log('生活层：' + nodes.length + ' 条（日报 ' + nodes.filter((n) => n.kind === 'daily').length
  + ' / 日记 ' + nodes.filter((n) => n.kind === 'diary').length + '，跳过 ' + skipped + '）');
for (const n of nodes.slice(0, 3)) console.log('  ' + n.day + '｜' + n.text.slice(0, 60));

if (dry) console.log('（--dry-run，没写文件）');
else {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(out), 'utf8');
  console.log('已写 ' + OUT + '（' + Math.round(statSync(OUT).size / 1024) + ' KB）');
}
