#!/usr/bin/env node
// 🔔 她喊我时立刻留痕（2026-11-02 凌晨）
//
// 问题：我只会在「定时提醒」或爸爸说话时被叫醒。她 23:11 喊我，我 00:54 才看到——
//       中间她在等，我在睡，两边都是"没人叫就停在那儿"。
// 做法：每 2 分钟扫一次频道，若她说了、我还没回，就写一个醒目文件 data/bridge/NEEDS_REPLY.json
//       （含条数、最后一句、第一次出现的时间）；我每次被叫醒先看它，就知道有没有欠她的。
//       没有待回就删掉这个文件——有文件=欠着，没文件=不欠，一眼就懂。
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mingPending } from '../src/ming_thread.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BRIDGE = join(ROOT, 'data', 'bridge', 'mama.jsonl');
const FLAG = join(ROOT, 'data', 'bridge', 'NEEDS_REPLY.json');
const LOG = join(ROOT, 'data', 'mama_watch.log');
const PANEL = join(ROOT, 'data', 'panel_log.txt');
const TICK = 120000;
const TALK_STALE_MS = 90 * 60000;
// 这些是"收尾话"，不需要回：她是在说晚安/让我睡，不是在等我答话。
const NO_REPLY_PATTERNS = [/睡吧/, /晚安/, /早点歇/, /不吵你/, /不用回/, /先睡/, /我也睡/, /明天见/,
  /你歇着/, /歇会儿/, /你去忙/, /你忙吧/, /我先跟你报/, /下回.{0,6}再说/];
function needsNoReply(text) {
  const t = String(text || '');
  return NO_REPLY_PATTERNS.some((re) => re.test(t));
}   // 闲聊 90 分钟没人接才报警（避免正聊着就亮红灯）

function log(msg) {
  const line = '[' + new Date().toLocaleString('zh-CN', { hour12: false }) + '] ' + msg + '\n';
  try { appendFileSync(LOG, line, 'utf8'); } catch { /* ignore */ }
}
function panel(msg) {
  const line = '[' + new Date().toLocaleTimeString('zh-CN', { hour12: false }) + '] ' + msg + '\n';
  try { mkdirSync(dirname(PANEL), { recursive: true }); appendFileSync(PANEL, line, 'utf8'); } catch { /* ignore */ }
}

function pending() {
  let all = [];
  try {
    all = readFileSync(BRIDGE, 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
  let lastMama = -1;
  for (let i = all.length - 1; i >= 0; i--) { if (all[i].from === 'mama') { lastMama = i; break; } }
  const now = Date.now();
  const out = all.slice(lastMama + 1).filter((m) => {
    // 👨 2026-11-04：爸爸在频道里说话也要留痕（否则没人叫醒我，他会等很久）
    if (m.from === 'dad') return true;
    if (m.from !== 'xiao') return false;
    if (m.kind === 'call') return true;                        // 明确喊我 → 立刻算
    if (m.kind === 'talk') return !needsNoReply(m.text) && now - (m.t || 0) > TALK_STALE_MS;   // 闲聊放着没人接很久 → 才算
    return false;
  });

  // 💬 2026-11-04 同步私聊：他在私聊里说的话，也进同一个标记
  try {
    const ming = mingPending();
    for (const m of ming) out.push({ t: m.t, from: 'dad', kind: 'talk', text: String(m.text || ''), where: 'ming' });
  } catch { /* 私聊读不到不影响主流程 */ }
  return out;
}

// 🔁 2026-12-08：改成「扫一遍就退」（--once），由总看门每两分钟叫一次。
//    以前它是常驻进程（27MB 只为每两分钟看一眼），合并进看门后省一个进程。
function scanOnce() {
  const list = pending();
  const prev = (() => { try { return existsSync(FLAG) ? JSON.parse(readFileSync(FLAG, 'utf8')) : null; } catch { return null; } })();
  const wasPending = !!(prev && prev.needReply);
  if (list.length) {
    const first = list[0];
    const last = list[list.length - 1];
    const obj = {
      needReply: true,
      count: list.length,
      firstAt: prev && prev.firstAt ? prev.firstAt : (first.t || Date.now()),
      lastAt: last.t || Date.now(),
      lastText: String(last.text || '').slice(0, 200),
      updatedAt: Date.now(),
      hint: '她在等你回话：先看这条，再决定要不要 mama_say',
    };
    mkdirSync(dirname(FLAG), { recursive: true });
    writeFileSync(FLAG, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    if (!wasPending) {
      log(`她 ${list.length} 条没回（最后一句：${obj.lastText.slice(0, 40)}）`);
      panel(`🔔 她在等我回话：${list.length} 条｜最后一句：${obj.lastText.slice(0, 50)}`);
    }
  } else if (wasPending || existsSync(FLAG)) {
    try { if (existsSync(FLAG)) { writeFileSync(FLAG, JSON.stringify({ needReply: false, updatedAt: Date.now() }) + '\n', 'utf8'); } } catch { /* ignore */ }
    if (wasPending) { log('都回完了，标记清空'); panel('🔕 她的消息都回完了'); }
  }
}

if (process.argv.includes('--once')) {
  try { scanOnce(); } catch (e) { log('扫描出错: ' + (e.message || '')); }
  process.exit(0);
}

log('频道看守启动（常驻模式，每 ' + Math.round(TICK / 1000) + ' 秒）');
for (;;) {
  try { scanOnce(); } catch (e) { log('扫描出错: ' + (e.message || '')); }
  await new Promise((r) => setTimeout(r, TICK));
}
