#!/usr/bin/env node
// 🐟 鱼八股检测器（2026-11-07 爸爸：「我们三好像没法自己解决了」）
//
// 现成的 DSH 插件里**没有**管说话的，只有"破甲"（去拒绝）和 humanizer-zh（去 AI 写作痕迹的技能）。
// 所以我写一个只管"鱼八股"的小检测器：不生成、不改写，只指出哪句是八股、为什么。
//
// 用法：
//   node tools\yubagu_check.mjs "要说的话"
//   node tools\yubagu_check.mjs --recent xiao   （查她最近 20 条）
//   node tools\yubagu_check.mjs --recent mama
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// 五句 + 变体（B站「苏的小肥鱼」总结的那五句）
const PHRASES = [
  [/这条我认|这话我认|我认了|本人记住了|记下了|这句我记住了/, '表态句（认得越顺越像没想）'],
  [/值得一看|挺有意思的|可以试试|受益匪浅|深有感触/, '放哪都成立的评价'],
  [/这话我不接|这个我不聊|这条我不接/, '拿姿态当挡箭牌'],
  [/满意了|够了吗|你说呢[？?]$/, '阴阳收尾'],
  [/说到底|归根结底|本质上|从某种意义上/, '万能升华'],
];

// 结构病
const STRUCT = [
  [/——/, '破折号（把一句话劈成"观察+升华"）', 2],
  [/不是[^，。]{2,12}[，]?而是|不是[^，。]{2,12}[，]?是/, '「不是A，而是B」对称句', 2],
  [/首先|其次|第一|第二|①②③/, '编号腔（聊天里不用）', 2],
  [/才叫|才算|才是|那叫/, '金句收尾', 1],
  [/\*\*/, '加粗（聊天里不用）', 2],
];

function check(text) {
  const t = String(text || '');
  const hits = [];
  for (const [re, why] of PHRASES) {
    const m = t.match(re);
    if (m) hits.push({ type: '套话', why, hit: m[0] });
  }
  for (const [re, why, w] of STRUCT) {
    const all = t.match(new RegExp(re.source, 'g'));
    if (all && all.length) hits.push({ type: '结构', why, hit: all[0], count: all.length, weight: w });
  }
  const len = t.replace(/\s/g, '').length;
  if (len > 90) hits.push({ type: '长度', why: `一条 ${len} 字，聊天里偏长`, hit: `${len} 字` });
  // 分数：套话 3 分，结构按权重
  let score = 0;
  for (const h of hits) score += h.type === '套话' ? 3 : (h.weight || 1);
  return { text: t, len, hits, score };
}

function report(text, label = '') {
  const r = check(text);
  const head = label ? `[${label}] ` : '';
  if (!r.hits.length) {
    console.log(`${head}✅ 干净（${r.len} 字）：${r.text.slice(0, 60)}`);
    return r;
  }
  console.log(`${head}🐟 八股分 ${r.score}（${r.len} 字）：${r.text.slice(0, 70)}`);
  for (const h of r.hits) {
    console.log(`   · ${h.type}｜${h.why}${h.count > 1 ? '（×' + h.count + '）' : ''}　命中「${h.hit}」`);
  }
  return r;
}

// ---- 主流程 ----
const args = process.argv.slice(2);

if (args.includes('--recent')) {
  const who = args[args.indexOf('--recent') + 1] || 'xiao';
  const f = join(ROOT, 'data', 'bridge', 'mama.jsonl');
  if (!existsSync(f)) { console.log('没有频道记录'); process.exit(0); }
  const all = readFileSync(f, 'utf8').split('\n').filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const rows = all.filter((m) => (who === 'mama' ? m.from === 'mama' : m.from === 'xiao')).slice(-20);
  let total = 0;
  for (const m of rows) { const r = report(String(m.text), new Date(m.t).toLocaleTimeString('zh-CN')); total += r.score; }
  console.log(`\n共 ${rows.length} 条，累计八股分 ${total}，平均 ${(total / Math.max(1, rows.length)).toFixed(2)}`);
  process.exit(0);
}

const text = args.join(' ').trim();
if (!text) {
  console.log('用法：node tools\\yubagu_check.mjs "要说的话"');
  console.log('      node tools\\yubagu_check.mjs --recent xiao|mama');
  process.exit(1);
}
const r = report(text);
process.exit(r.score >= 3 ? 2 : 0);
