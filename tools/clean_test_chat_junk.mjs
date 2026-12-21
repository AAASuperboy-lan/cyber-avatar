// 清掉"自测"在爸爸对话窗口里留下的垃圾（2026-10-01）
//
// 由来：tools/test_console_chat.mjs 的探针为了验证"点发送真的写进 inbox"，往**真的**
//   data\console_chat\inbox.jsonl 里追加了一句「自测：状态」，跑完没有还原 —— 于是爸爸的
//   对话窗口里攒了一堆「自测：状态」和她对它的回复（看着像他自己在乱发指令）。
//   这个脚本把这类行清掉；同一天起 test_console_chat.mjs 也改成"跑完原样还原"。
//
// 只删明显是自测的行（默认 `^自测` + 她对自测的回答），爸爸真正说过的话一个字不动。
// 也可以指定要删的内容：node tools/clean_test_chat_junk.mjs --match "内存还剩多少"
// 用法：node tools/clean_test_chat_junk.mjs [--dry] [--match <文字片段>]
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'console_chat');
const DRY = process.argv.includes('--dry');
const mi = process.argv.indexOf('--match');
const CUSTOM = mi >= 0 ? String(process.argv[mi + 1] || '') : '';
// --since-min N：把"最近 N 分钟内她写的回执"整段清掉（用于清理"同一句话被反复回答"刷出来的一屏重复回执）
const si = process.argv.indexOf('--since-min');
const SINCE_MIN = si >= 0 ? Number(process.argv[si + 1]) || 0 : 0;
// --dedupe：把"同一句话被反复回答"刷出来的一屏近似重复回执压成一条（数字/空白/标点不参与比较）
const DEDUPE = process.argv.includes('--dedupe');
// --orphans：删掉"没有对应提问"的回执（爸爸看到的就是"凭空冒一句"——
//   那些回执是在回答已经被删掉/被重放的消息）。kind=system/task 的照旧保留。
const ORPHANS = process.argv.includes('--orphans');
const MARK_IN = CUSTOM ? new RegExp(CUSTOM.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) : /^自测/;   // 测试写进去的话
const MARK_OUT = CUSTOM ? /./ : /自测正常|能听你说、能调工具、能看群记录/;                        // 她对它的回答

const rd = (f) => (existsSync(join(DIR, f)) ? readFileSync(join(DIR, f), 'utf8').split('\n').filter((l) => l.trim()) : []);
const inbox = rd('inbox.jsonl');
const outbox = rd('outbox.jsonl');

const removedIn = [];
const keepIn = [];
const removedTimes = [];
for (const l of inbox) {
  let o = null; try { o = JSON.parse(l.replace(/^\uFEFF/, '')); } catch { }
  if (o && MARK_IN.test(String(o.text || ''))) { removedIn.push(o); removedTimes.push(Number(o.t) || 0); continue; }
  keepIn.push(l);
}
const keepOut = [];
const removedOut = [];
const cutoff = SINCE_MIN > 0 ? Date.now() - SINCE_MIN * 60000 : 0;
const seenKey = new Set();
const normKey = (s) => String(s || '').replace(/[\d\s\p{P}]/gu, '').slice(0, 46);
let dedupeDropped = 0;
// 提问时间表（用于判断"这条回执有没有对应的提问"）
const askTimes = keepIn.map((l) => { try { return Number(JSON.parse(l.replace(/^\uFEFF/, '')).t) || 0; } catch { return 0; } })
  .filter((t) => t > 0).sort((a, b) => a - b);
const hasQuestion = (t) => askTimes.some((at) => t >= at && t - at < 5 * 60000);
let orphanDropped = 0;
for (const l of outbox) {
  let o = null; try { o = JSON.parse(l.replace(/^\uFEFF/, '')); } catch { }
  const t = o ? Number(o.t) || 0 : 0;
  if (cutoff && o && t >= cutoff) { removedOut.push(o); continue; }      // 最近 N 分钟的回执：整段清掉
  const near = removedTimes.some((rt) => rt > 0 && t >= rt && t - rt < 120000);
  // 「自测」是她对自测消息的回答：不论 proximity 一律当垃圾（她平时不会跟爸爸说"自测"）
  if (o && /自测/.test(String(o.text || ''))) { removedOut.push(o); continue; }
  if (o && MARK_OUT.test(String(o.text || '')) && near) { removedOut.push(o); continue; }
  if (DEDUPE && o) {
    const k = normKey(o.text);
    if (k && seenKey.has(k)) { dedupeDropped++; continue; }             // 近似重复的回执：只留第一条
    if (k) seenKey.add(k);
  }
  if (ORPHANS && o && String(o.kind || 'chat') === 'chat' && !hasQuestion(t)) { orphanDropped++; continue; }
  keepOut.push(l);
}

console.log(`inbox：${inbox.length} → ${keepIn.length}（删掉自测 ${removedIn.length} 条）`);
for (const o of removedIn) console.log(`   - ${new Date(o.t).toLocaleString('zh-CN')} 「${o.text}」`);
console.log(`outbox：${outbox.length} → ${keepOut.length}（删掉她对自测的回复 ${removedOut.length} 条${dedupeDropped ? `，另合并近似重复 ${dedupeDropped} 条` : ''}${orphanDropped ? `，删掉没有对应提问的 ${orphanDropped} 条` : ''}）`);
for (const o of removedOut) console.log(`   - ${new Date(o.t).toLocaleString('zh-CN')} 「${String(o.text).slice(0, 40)}…」`);
if (DRY) { console.log('\n（--dry：没写文件）'); process.exit(0); }

mkdirSync(join(ROOT, 'data', 'tmp'), { recursive: true });
const ts = new Date().toISOString().replace(/[:.]/g, '-');
for (const f of ['inbox.jsonl', 'outbox.jsonl', 'offset.json']) {
  const p = join(DIR, f);
  if (existsSync(p)) copyFileSync(p, join(ROOT, 'data', 'tmp', `chat_before_clean_${ts}_${f}`));
}
writeFileSync(join(DIR, 'inbox.jsonl'), keepIn.join('\n') + (keepIn.length ? '\n' : ''), 'utf8');
writeFileSync(join(DIR, 'outbox.jsonl'), keepOut.join('\n') + (keepOut.length ? '\n' : ''), 'utf8');
// offset 是"已处理的行数 + 最后处理过的时间"：行删了要跟着改，
// 而且 **at 必须是保留下来的最大时间**（否则她那边的时间闸门会把删掉的行当成没处理过 → 重放老指令）
let maxT = 0;
for (const l of keepIn) { try { maxT = Math.max(maxT, Number(JSON.parse(l.replace(/^\uFEFF/, '')).t) || 0); } catch { /* skip */ } }
writeFileSync(join(DIR, 'offset.json'), JSON.stringify({ n: keepIn.length, at: maxT }), 'utf8');
console.log(`\n完成（原文件备份在 data\\tmp\\chat_before_clean_${ts}_*.jsonl）；offset 已设为 n=${keepIn.length} at=${maxT}`);
