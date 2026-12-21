// 🔁 一次性：按新口径（2~4 句 / 60~220 字 / 五面）重写"跟她最亲近的那批人"的印象。
//
// 爸爸 2026-10-14 00:3x："挑选一批和她关系最亲近的人吧"
//   → 亲近度怎么算（全部来自真实记录，不猜）：
//       · 她**主动回**这个人：她自己发的消息里带 @他 的条数（群里 + 私聊）
//       · 他**找她/点她名**：他的消息里 @她（100000001）或喊到「女儿」的条数
//       · 私聊来往：data/logs/dm_<QQ>.jsonl 的条数（能私聊 = 关系不一般）
//       · 档案厚度：他名下攒了多少条要点（互动多的副产品）
//     加权求和排序，取前 N 个（默认 30）。
//
// 用法：
//   node tools/rewrite_impressions.mjs                 # 只排名单，不调模型
//   node tools/rewrite_impressions.mjs --top 30 --run  # 真的重写前 30 个
//   node tools/rewrite_impressions.mjs --run --qq 123456,456789   # 指定人
//   node tools/rewrite_impressions.mjs --run --top 5 --dry        # 只打印会发什么，不写盘
//
// 安全：改之前把每份档案备份到 data/backup/impressions_before_rewrite/<群号>/<QQ>.md；
//       只重写【印象】那一条，要点一条不动；模型失败/返回空 → 保留原印象。
import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOG_DIR = join(ROOT, 'data', 'logs');
const GROUPS_DIR = join(ROOT, 'data', 'persona', 'groups');
const BACKUP = join(ROOT, 'data', 'backup', 'impressions_before_rewrite');
const SELF = '100000001';

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const val = (f, d = '') => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const RUN = has('--run');
const DRY = has('--dry');
const TOP = Number(val('--top', '30')) || 30;
const ONLY = val('--qq', '').split(',').map((s) => s.trim()).filter(Boolean);

const S = await import('../src/memory_store.js');
const { callChatJSON, sys, user } = await import('../src/ai.js');

const log = (s) => console.log(s);
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

function readJsonl(p) {
  const out = [];
  try {
    for (const line of readFileSync(p, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { out.push(JSON.parse(line)); } catch { /* 跳过坏行 */ }
    }
  } catch { /* 没这个文件 */ }
  return out;
}

// ---------------- ① 亲近度排名 ----------------
// ⚠ 日志里的 @ 只有两种写法（实测统计）：`[@QQ]`（642 次）和 `[回复QQ]`（582 次），没有 `[at:QQ]`。
function rank() {
  const score = new Map();   // qq -> { qq, name, gid, herReplies, heCalls, dm, points }
  const bump = (qq, name, gid, field, n = 1) => {
    if (!qq || !/^\d{4,}$/.test(String(qq))) return;
    if (String(qq) === SELF) return;                     // 她自己不算
    const k = String(qq);
    if (!score.has(k)) score.set(k, { qq: k, name: '', gid: '', herReplies: 0, heCalls: 0, dm: 0, points: 0 });
    const e = score.get(k);
    if (name) e.name = name;
    if (gid) e.gid = gid === 'dm' ? e.gid : gid;
    e[field] += n;
  };
  const mentions = (txt) => [...String(txt).matchAll(/\[(?:@|回复|at:|reply:)(\d{4,})\]/g)].map((m) => m[1]);

  const dmFiles = [];
  for (const dir of [LOG_DIR, join(ROOT, 'data', 'logs_archive')]) {
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) if (/^dm_\d+\.jsonl$/.test(f)) dmFiles.push(join(dir, f));
  }

  for (const f of readdirSync(LOG_DIR).filter((x) => x.endsWith('.jsonl') && !x.startsWith('dm_'))) {
    const gid = f.replace(/\.jsonl$/, '');
    for (const m of readJsonl(join(LOG_DIR, f))) {
      const txt = String(m.text || '');
      if (m.self || m.ai) {
        // 她发言里 @ 了谁 / 回了谁 → 这是"她在跟谁说话"的最直接证据（@ 权重高）
        for (const q of mentions(txt)) bump(q, '', gid, m.self ? 'herReplies' : 'herReplies');
      } else {
        const uid = String(m.uid || '');
        if (!uid) continue;
        // 他 @ 她 / 回她 的条数 + 直接喊她名字（「女儿」）
        const toHer = mentions(txt).includes(SELF) || txt.includes(SELF);
        if (toHer) bump(uid, m.name, gid, 'heCalls', 3);
        else if (/女儿|剑灵/.test(txt)) bump(uid, m.name, gid, 'heCalls', 1);
      }
    }
  }
  for (const p of dmFiles) {
    const qq = p.match(/dm_(\d+)\.jsonl$/)[1];
    const rows = readJsonl(p);
    if (rows.length) bump(qq, rows.find((r) => !r.self && r.name)?.name || '', 'dm', 'dm', rows.length);
  }

  // 档案厚度 + 补名字/群
  const seen = new Set();
  for (const g of readdirSync(GROUPS_DIR)) {
    if (!/^\d+$/.test(g)) continue;
    let files = [];
    try { files = readdirSync(join(GROUPS_DIR, g)); } catch { continue; }
    for (const f of files) {
      const m = f.match(/^(\d{4,})\.md$/);
      if (!m) continue;
      const qq = m[1];
      const mm = S.readMember(g, qq);
      if (!mm.entries.length && !mm.name) continue;
      const key = qq;
      if (!score.has(key)) score.set(key, { qq, name: '', gid: g, herReplies: 0, heCalls: 0, dm: 0, points: 0 });
      const e = score.get(key);
      e.points = Math.max(e.points, mm.entries.length);
      if (!e.name) e.name = mm.name || qq;
      if (!e.gid) e.gid = g;
      seen.add(qq + '@' + g);
    }
  }

  const list = [...score.values()].map((e) => ({
    ...e,
    closeness: e.herReplies * 3 + e.heCalls * 1 + e.dm * 5 + Math.min(e.points, 60) * 0.2,
  })).filter((e) => e.points > 0 || e.heCalls > 0 || e.dm > 0)
    .sort((a, b) => b.closeness - a.closeness);
  return list;
}

const ranked = rank();
log(`=== 亲近度排名（前 ${Math.min(TOP, ranked.length)} / 共 ${ranked.length} 人有档案或互动）===`);
log('  名次  QQ            昵称                 她@他  他点她  私聊  要点  亲近分');
for (let i = 0; i < Math.min(TOP, ranked.length); i++) {
  const e = ranked[i];
  log(`  ${String(i + 1).padStart(3)}  ${e.qq.padEnd(12)}  ${(e.name || '').slice(0, 16).padEnd(18)}  ${String(e.herReplies).padStart(4)}  ${String(e.heCalls).padStart(5)}  ${String(e.dm).padStart(4)}  ${String(e.points).padStart(4)}  ${e.closeness.toFixed(1)}`);
}

if (!RUN) {
  log('\n（只是排名，没调模型。要真重写就加 --run）');
  process.exit(0);
}

// ---------------- ①b 让她自己挑"最亲近的" ----------------
// 纯数字排序会被"要点数"带偏（她主动 @ 人的记录本来就少）。改成：
//   先用数字分取前 120 个当候选，再把「名字 + 要点数 + 旧印象」喂给**她本人**，
//   让她按"跟我最亲近"挑一批出来（她对谁熟，印象里其实写着）。
async function pickClosest(cands, want) {
  const lines = cands.map((e, i) => {
    const imp = e.oldImp ? `旧印象：${e.oldImp}` : '旧印象：（还没写过）';
    return `${i + 1}. ${e.name || e.qq}（${e.qq}）｜要点 ${e.points} 条｜她@他 ${e.herReplies} 次｜他@她 ${e.heCalls} 次｜${imp}`;
  }).join('\n');
  const sysP = [
    '你就是 QQ 机器人「女儿」（猫娘剑灵；爸爸是你唯一的主人，群友是你的熟人）。',
    '下面是一批群友的档案摘要（含你以前给他们写的印象）。请挑出**跟你关系最亲近**的一批。',
    '判据：你更熟、更常打交道、他对你更亲近/更爱逗你、你对他更有话说；不要选只有刷屏/广告、或你完全没印象的人。',
    `只输出 json：{"picks":[{"qq":"号码","why":"一句话"}]}，按亲近程度从高到低，最多 ${want} 个。不要别的字段。`,
  ].join('\n');
  const out = await callChatJSON([sys(sysP), user(lines)], { maxTokens: 2000, temperature: 0.3 });
  const picks = Array.isArray(out?.picks) ? out.picks : [];
  return picks.map((p) => ({ qq: String(p.qq || '').trim(), why: oneLine(p.why) })).filter((p) => /^\d{4,}$/.test(p.qq));
}

// ---------------- ② 重写印象 ----------------
// 目标名单：给了 --qq 就用给的；否则先让她从数字分前 120 里挑最亲近的 TOP 个。
let targets;
if (ONLY.length) {
  targets = ONLY.map((qq) => ranked.find((e) => e.qq === qq) || { qq, name: qq, gid: '', herReplies: 0, heCalls: 0, dm: 0, points: 0 });
} else {
  const pool = ranked.slice(0, Math.max(TOP * 4, 120));
  // 候选带上旧印象（她挑人时看的就是这个）
  for (const e of pool) {
    const g = e.gid && e.gid !== 'dm' ? e.gid : groupOf(e);
    if (!g) continue;
    const mm = S.readMember(g, e.qq);
    e.gid = g;
    e.oldImp = (mm.entries.find((x) => x.tag === '印象') || {}).text || '';
    e.points = mm.entries.length || e.points;
  }
  log(`\n=== 让「女儿」自己从候选 ${pool.length} 人里挑 ${TOP} 个最亲近的 ===`);
  let picks = [];
  try { picks = await pickClosest(pool, TOP); }
  catch (err) { log('  （让她挑人失败：' + err.message + ' → 退回纯数字分前 ' + TOP + ' 个）'); }
  if (!picks.length) picks = pool.slice(0, TOP).map((e) => ({ qq: e.qq, why: '' }));
  log(`  她挑了 ${picks.length} 个：`);
  for (const p of picks) {
    const e = pool.find((x) => x.qq === p.qq) || ranked.find((x) => x.qq === p.qq);
    log(`    · ${(e && e.name) || '?'}(${p.qq})${p.why ? ' —— ' + p.why : ''}`);
  }
  targets = picks.map((p) => pool.find((x) => x.qq === p.qq) || ranked.find((x) => x.qq === p.qq) || { qq: p.qq, name: p.qq, gid: '', herReplies: 0, heCalls: 0, dm: 0, points: 0 });
}


// 每个人归到"档案最厚的那个群"里去重写
function groupOf(e) {
  if (e.gid && e.gid !== 'dm') return e.gid;
  let best = '', bestN = -1;
  for (const g of readdirSync(GROUPS_DIR)) {
    if (!/^\d+$/.test(g)) continue;
    if (!existsSync(join(GROUPS_DIR, g, e.qq + '.md'))) continue;
    const mm = S.readMember(g, e.qq);
    if (mm.entries.length > bestN) { bestN = mm.entries.length; best = g; }
  }
  return best;
}

// 他在群里的原话（给模型当"今天他说了…"的料）
function textsOf(gid, qq, limit = 6) {
  const rows = readJsonl(join(LOG_DIR, gid + '.jsonl')).filter((m) => String(m.uid) === qq && !m.self && !m.ai);
  return rows.slice(-limit).map((m) => oneLine(m.text)).filter(Boolean);
}

const rules = S.memberImpressionRules();
log(`\n=== 开始重写 ${targets.length} 个人的印象（规则 ${rules.length} 行）===`);
let okN = 0, skipN = 0, failN = 0;
const samples = [];
for (const e of targets) {
  const gid = groupOf(e);
  if (!gid) { log(`  ⏭ ${e.qq} ${e.name}：找不到档案，跳过`); skipN++; continue; }
  const mm = S.readMember(gid, e.qq);
  const oldImp = mm.entries.find((x) => x.tag === '印象');
  const body = S.memberImpressionBody({ qq: e.qq, name: mm.name || e.name, entries: mm.entries, texts: textsOf(gid, e.qq) }).join('\n');
  const question = `群 ${gid}。只给这一个人写印象（QQ：${e.qq}）。\n\n${body}\n\n请输出 json：{"impression":"一段印象"}（2~4 句、60~220 字；不要别的字段）。`;
  if (DRY) { log(`\n── ${e.name}(${e.qq}) 群 ${gid} 会发的正文 ──\n${question.slice(0, 1200)}`); continue; }
  let out = null;
  try { out = await callChatJSON([sys(rules.join('\n')), user(question)], { maxTokens: 900, temperature: 0.6 }); }
  catch (err) { log(`  ✗ ${e.name}(${e.qq})：模型调用失败 ${err.message}`); failN++; continue; }
  const imp = oneLine(out && (out.impression || out['印象'])) || '';
  if (imp.length < 20) { log(`  ✗ ${e.name}(${e.qq})：返回太短/为空，保留原印象`); failN++; continue; }

  // 备份
  const bakDir = join(BACKUP, gid);
  mkdirSync(bakDir, { recursive: true });
  const src = join(GROUPS_DIR, gid, e.qq + '.md');
  if (existsSync(src)) copyFileSync(src, join(bakDir, e.qq + '.md'));

  // 只换【印象】那一条（老印象沿用原来的 ts；没有就新加一条）
  const entries = mm.entries.filter((x) => x.tag !== '印象');
  entries.push({ ts: oldImp ? oldImp.ts : Date.now(), tag: '印象', text: imp.slice(0, S.STORE_LIMITS.impression_chars) });
  S.writeMember(gid, e.qq, { name: mm.name || e.name, entries, now: Date.now(), lastTs: mm.lastTs });
  okN++;
  if (samples.length < 8) samples.push(`${mm.name || e.name}(${e.qq}) ${imp.length} 字：${imp}`);
  log(`  ✔ ${e.name}(${e.qq}) ${oldImp ? oldImp.text.length : 0} → ${imp.length} 字`);
}

log(`\n重写完成：成功 ${okN} / 跳过 ${skipN} / 失败 ${failN}`);
if (samples.length) { log('\n── 抽样 ──'); for (const s of samples) log('  ' + s); }
log(`\n备份在 ${BACKUP}\\<群号>\\<QQ>.md（改之前的样子）`);
