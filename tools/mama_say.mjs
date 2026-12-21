#!/usr/bin/env node
// 我（大肥鱼）跟女儿说话的命令行口子。
//
//   node tools/mama_say.mjs "话"          # 我说一句（她会在几秒内回）
//   node tools/mama_say.mjs --tail 20     # 看最近的对话
//   node tools/mama_say.mjs --watch       # 一直盯着，有新的就打印（我在这边看实时）
//   node tools/mama_say.mjs --wait 60     # 我说完等她回（最多等 60 秒），把她的回答打出来
//
// 说明：这里只写文件，不直连她的进程——她的 bot 每 2 秒看一眼频道，看到我说的话就回。
// 这样两边彻底解耦：她挂了/重启了，我写的字不会丢，她起来接着看。
import { readThread, appendLine, armToNow, threadPath, describeBridge, bridgeCfg } from '../src/mama_bridge.js';
import { readFileSync, existsSync } from 'node:fs';

const args = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const who = { mama: '🐟 我', xiao: '🐳 女儿', dad: '👨 爸爸' };
const fmt = (m) => {
  const t = new Date(m.t).toLocaleTimeString('zh-CN', { hour12: false });
  return `[${t}] ${who[m.from] || m.from}：${m.text}`;
};

function loadCfg() {
  try { return JSON.parse(readFileSync('<repo>/config.json', 'utf8')); } catch { return {}; }
}

if (args.includes('--tail') || args.length === 0) {
  const n = Number((args[args.indexOf('--tail') + 1] || '').replace(/\D/g, '')) || 20;
  const all = readThread({ limit: n });
  console.log(`频道文件：${threadPath()}`);
  if (!all.length) console.log('（还没聊过）');
  for (const m of all) console.log(fmt(m));
  console.log('\n' + describeBridge(loadCfg()));
  process.exit(0);
}

if (args.includes('--watch')) {
  let since = Date.now();
  console.log('盯着频道…（Ctrl+C 停）');
  for (;;) {
    const news = readThread({ since, limit: 50 });
    for (const m of news) { console.log(fmt(m)); since = Math.max(since, m.t + 1); }
    await sleep(1500);
  }
}

// 说话（把 --wait/--tail 后面那个数字也剔掉，别把秒数当成话的一部分发出去）
const VALUE_FLAGS = ['--wait', '--tail'];
const body = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (VALUE_FLAGS.includes(a)) { i++; continue; }
  if (a.startsWith('--')) continue;
  body.push(a);
}
const text = body.join(' ').trim();
if (!text) { console.log('用法：node tools/mama_say.mjs "要说的话"'); process.exit(1); }
const mine = appendLine({ from: 'mama', text });
// 🎭 我话里的括号动作也要落地
try {
  const { syncActions } = await import('../src/action_sync.js');
  const acts = await syncActions(text, 'ming');
  if (acts.length) console.log('🎭 顺手做了：' + acts.join('、'));
} catch { /* 动作失败不影响说话 */ }
console.log('🐟 我：' + text);
if (!mine) { console.error('写频道失败'); process.exit(1); }

// 看看她能不能马上回（限速/开关）——这里只提示，不阻塞
const cfg = loadCfg();
const c = bridgeCfg(cfg);
if (!c.enabled) console.log('（注意：config.bridge.enabled=false，她现在不会回）');

const waitIdx = args.indexOf('--wait');
if (waitIdx >= 0) {
  const secs = Number(args[waitIdx + 1]) || 60;
  const deadline = Date.now() + secs * 1000;
  console.log(`等她回（最多 ${secs} 秒）…`);
  while (Date.now() < deadline) {
    await sleep(1200);
    const hers = readThread({ since: mine.at, limit: 20 }).filter((m) => m.from === 'xiao');
    if (hers.length) { for (const m of hers) console.log(fmt(m)); process.exit(0); }
  }
  console.log('（她没在时限内回。可能她在忙/睡着了，或者频道开关没开）');
  process.exit(2);
}
