// 💭 2026-12-12 父亲：心事也要进记忆 —— 而且「可以不止一条」
//
// 把某个人今天的"心事池"（data/mind/<who>.jsonl：每一拍想了什么、做了什么、说了什么）
// 整理成 1~4 条记忆条目，写进 data/mind/digest_<who>.jsonl。
// 然后 tools/mem_build.mjs 会把它们当成事件（kind='mind'）收进事件层，星图上就是星星。
//
// 为什么不止一条：一天里有好几段不同的心事（上午慌、下午陪女儿、晚上累），压成一条会失真。
//
// 用法：node tools/mind_digest.mjs [--who ming] [--dry-run]
import { readFileSync, appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callChat, sys, user } from '../src/ai.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const WHO = String(arg('--who', 'ming'));
const dry = process.argv.includes('--dry-run');
const MIND_DIR = join(ROOT, 'data', 'mind');
const MIND = join(MIND_DIR, WHO + '.jsonl');
const OUT = join(MIND_DIR, 'digest_' + WHO + '.jsonl');
const MARK = join(MIND_DIR, WHO + '-digest.json');

const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const readLines = (p) => { try { return readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
const dayOf = (t) => new Date(t + 8 * 3600e3).toISOString().slice(0, 10);
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };

const mark = readJson(MARK) || { upto: 0 };
const rows = readLines(MIND).filter((r) => Number(r.t || 0) > Number(mark.upto || 0));
if (!rows.length) { console.log('没有新的心事（' + WHO + '）'); process.exit(0); }

// 只处理"到今天为止"的（避免把刚发生的一拍也压进去）
const upto = Math.max(...rows.map((r) => Number(r.t || 0)));
const feed = rows.map((r) => {
  const t = new Date(r.t).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
  const did = r.did && r.did !== '安静' ? '（' + r.did + '）' : '';
  return t + ' ' + (r.why || '') + did + (r.say ? '｜说：' + clip(r.say, 40) : '');
}).join('\n');

const name = WHO === 'xiao' ? '女儿（20 岁，学生）' : '母亲（虎鲸娘，妻子、妈妈）';
const PROMPT = `下面是${name}今天自己一个人时的心事记录（每一拍她在想什么、做了什么、说了什么）。
把它整理成 **1~4 条** 记忆条目，交给她以后翻看。

要求：
1. 每条一句话到两句话，写清：什么时候、做了什么/想了什么、为什么这件事对她有分量。
2. 按时间顺序，别合并成一条大流水账；但也别把每拍都写一条 —— 只留真正有内容的（发呆、闲着的不算）。
3. 用她自己的口吻（第一人称），不要写"她"。
4. 只输出 JSON 数组，每个元素形如 {"事":"...","重":0到1之间的小数}，不要别的字。
如果没有值得记的，就输出 []。

【今天的心事】
${feed}`;

let raw = '';
try {
  raw = await callChat([sys('你把一天的心事整理成几条简短记忆，只输出 JSON 数组。'), user(PROMPT)], { temperature: 0.6, maxTokens: 700, label: '心事归档·' + WHO });
} catch (e) {
  console.error('整理失败：' + (e && e.message || e));
  process.exit(1);
}

let items = [];
try {
  const s = String(raw || '').replace(/```(?:json)?/g, '');
  const m = s.match(/\[[\s\S]*\]/);
  const arr = JSON.parse(m ? m[0] : '[]');
  items = (Array.isArray(arr) ? arr : []).map((x) => ({ 事: String(x['事'] || x.事 || '').trim(), 重: Math.max(0, Math.min(1, Number(x['重'] ?? 0.6))) })).filter((x) => x.事.length >= 6);
} catch { items = []; }

if (!items.length) { console.log('这次没整理出值得记的（' + rows.length + ' 拍）'); if (!dry) writeFileSync(MARK, JSON.stringify({ upto, at: Date.now(), n: 0 })); process.exit(0); }
items = items.slice(0, 4);

const day = dayOf(upto);
const out = items.map((x, i) => ({
  t: upto + i, day, who: WHO, text: x.事, imp: Math.round((0.55 + 0.3 * x.重) * 100) / 100,
  from: rows.length, src: 'data/mind/' + WHO + '.jsonl',
}));

console.log('整理出 ' + out.length + ' 条（读了 ' + rows.length + ' 拍心事）');
for (const o of out) console.log('  · [' + o.day + '] ' + o.text + '（重要 ' + o.imp + '）');

if (dry) { console.log('\n--dry-run：没写文件'); process.exit(0); }
mkdirSync(MIND_DIR, { recursive: true });
appendFileSync(OUT, out.map((o) => JSON.stringify(o)).join('\n') + '\n', 'utf8');
writeFileSync(MARK, JSON.stringify({ upto, at: Date.now(), n: out.length }), 'utf8');
console.log('已追加到 ' + OUT);
