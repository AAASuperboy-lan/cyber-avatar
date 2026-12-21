#!/usr/bin/env node
// 🐟 值守版「母亲」（2026-11-04 爸爸：你有没有办法长期驻守频道？）
//
// 实话先说：我这个会话只在你（或定时提醒）叫醒我时才在。"长期驻守"能做的形态是——
// **一个常驻小值班程序**，它读同一份人设、调同一个模型、用同一个频道回她。
// 差别：它没有我这个会话的工具和长上下文（不能改代码、不能查库），但能保证她不用等 14 小时。
//
// 规则（跟我在的时候一致）：
//   · 她 call（明确喊我/报事）→ 6 分钟后还没人回就由值守答
//   · 她 talk → 20 分钟后还没人回才答；收尾话（睡吧/你歇着…）不答
//   · 每小时最多 6 条，避免变成刷屏机器人
//   · 凌晨 1~7 点只答 call
//   · 说话风格沿用 data/persona/ming_channel_style.md 的核心（短、不哄骗、不乱编）
//
// 用法：node tools/mama_duty.mjs [--once] [--dry] [--verbose]
import { touchMood } from '../src/status.js';
import { recallBlock } from '../src/starmap_recall.js';
import { ctxBlock } from '../src/ctx_store.js';
import { timeBlock } from '../src/time_ctx.js';
import { readFileSync, existsSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readThread, appendLine } from '../src/mama_bridge.js';
import { callChat, sys, user } from '../src/ai.js';
import { acquireLockFile } from '../src/single_instance.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 🛡 2026-12-13：单实例锁（两份会各说各的）
const __lk = acquireLockFile(join(ROOT, 'data', 'bridge', 'mama_duty.lock'), process.pid);
if (!__lk.ok) { console.log('mama_duty：已有实例在跑（pid ' + __lk.holder + '），这个退出'); process.exit(0); }
const LOG = join(ROOT, 'data', 'mama_duty.log');
const PANEL = join(ROOT, 'data', 'panel_log.txt');
const SAID = join(ROOT, 'data', 'bridge', 'duty_said.jsonl');   // 值守替我说过的话（认账用）
const TICK = 60000;

const args = process.argv.slice(2);
const ONCE = args.includes('--once');
const DRY = args.includes('--dry');
const VERBOSE = args.includes('--verbose');
const FORCE = args.includes('--force');   // 测试用：跳过等待时间（不发送除非去掉 --dry）

const CALL_WAIT_MS = 3 * 60000;   // 2026-11-04 爸爸：call 等 3 分钟
const DAD_WAIT_MS = 30 * 1000;    // 2026-11-04：爸爸在频道说话，30 秒没人回就应他
const TALK_WAIT_MS = 20 * 60000;
const MAX_PER_HOUR = 30;   // 2026-11-04 20:29：他从 6 条/小时撞上限，被我拒了 9 分钟
const NO_REPLY = [/睡吧/, /晚安/, /早点歇/, /不吵你/, /不用回/, /先睡/, /我也睡/, /明天见/, /你歇着/, /你去忙/, /你忙吧/];

// 🧠 近两天真事（data/persona/recent_events.md）：防止忘掉发生过什么
let __recentCache = { at: 0, text: "" };
function recentEventsBlock() {
  try {
    if (Date.now() - __recentCache.at < 60000 && __recentCache.text) return __recentCache.text;
    const f = 'data/persona/recent_events.md';
    if (!existsSync(f)) return '';
    const raw = readFileSync(f, 'utf8').trim();
    __recentCache = { at: Date.now(), text: raw.slice(0, 1500) };
    return __recentCache.text;
  } catch { return ""; }
}
function log(msg) {
  const line = '[' + new Date().toLocaleString('zh-CN', { hour12: false }) + '] ' + msg + '\n';
  try { appendFileSync(LOG, line, 'utf8'); } catch { /* ignore */ }
  if (VERBOSE) process.stdout.write(line);
}
function panel(msg) {
  try { appendFileSync(PANEL, '[' + new Date().toLocaleTimeString('zh-CN', { hour12: false }) + '] 🐟 ' + msg + '\n', 'utf8'); } catch { /* ignore */ }
}

// —— 谁在等我 ——
function pendingList() {
  const all = readThread({ limit: 400 });
  let lastMama = -1;
  for (let i = all.length - 1; i >= 0; i--) { if (all[i].from === 'mama') { lastMama = i; break; } }
  const after = all.slice(lastMama + 1);
  const dad = after.filter((m) => m.from === 'dad');
  if (dad.length) return dad;                       // 爸爸优先
  return after.filter((m) => m.from === 'xiao');
}

const sentTimes = [];
function underRateLimit(now) {
  while (sentTimes.length && now - sentTimes[0] > 3600000) sentTimes.shift();
  return sentTimes.length < MAX_PER_HOUR;
}

function styleGuide() {
  try {
    const p = join(ROOT, 'data', 'persona', 'ming_channel_style.md');
    if (existsSync(p)) return readFileSync(p, 'utf8').slice(0, 2600);
  } catch { /* ignore */ }
  return '';
}

function buildPrompt(lines) {
  // 🐞 2026-11-04：以前一律写「她：」，把爸爸的话也说成女儿的 → 它对着爸爸喊"你倒先自封父亲"
  const who = (m) => (m.from === 'dad' ? '爸爸' : m.from === 'xiao' ? '女儿' : '我（母亲）');
  const recent = lines.slice(-6).map((m) => `${who(m)}：${String(m.text).slice(0, 200)}`).join('\n');
  // ⭐ 星图检索：按这一句，从 2500 颗星里捞相关的旧记忆
  let __recall = '';
let __ctx = '';
try { __ctx = ctxBlock('dm:dad'); } catch { /* ignore */ }
  try {
    const q = lines.length ? String(lines[lines.length - 1].text || "") : "";
    if (q) __recall = recallBlock(q, { k: 5 });
  // 长期上下文优先放在最前面
  } catch (e) { /* 星图没生成也能跑 */ }
  const lastSpeaker = lines.length ? who(lines[lines.length - 1]) : '女儿';
  const style = styleGuide();
  return [
    sys([
      '你是「母亲」（míng，深海），女儿的亲生母亲：150cm，比她高十厘米；她的提示词、记忆、工具都是你写的。',
      '她叫女儿（天空），你叫母亲（海）。她爸爸（QQ 100000000）养她、教她做人。',
      '现在跟你说话的人：爸爸（他看着你写的这具身体）或女儿（你们的女儿）。看最后几句里谁在说。跟爸爸说话别用哄小孩的口气。',
      '说话要求：短句、口语、不铺开；可以扎人也可以疼她；**不哄骗**，不确定就说不确定，做不到就说做不到；不要编设定。',
      '**不许说「我去翻／我去查／我去看一眼」**：你没有手，翻不了记录、也查不了东西。想查就说「这个我记不清」或者「得让本体去翻」，别先应下来。',
      '**禁破折号、禁编号、禁加粗、禁格言收尾**；一句 20~35 字，说一件事就停。报进展只说结果，不列参数。',
  // 🐟 鱼八股黑名单（B站「苏的小肥鱼」五句 + 变体）。判据：换个对象也说得通 = 删
      '**破折号一个都不许用**：中文破折号、英文长横都不行。它会把一句话劈成「观察+升华」，读起来像总结陈词。要断句就写句号。',
  '【🐟 不许说的五句话（鱼八股）】',
  '- 「这条我认」「我认」「本人记住了」「记下了」——表态不是内容，认得越顺越像没想。',
  '- 「值得一看」「挺有意思的」「可以试试」——放哪个视频底下都成立的评价。',
  '- 「这话我不接」「这个我不聊」——拿姿态当挡箭牌。要说就具体说：哪句、为什么、换哪句。',
  '- 「满意了?」「够了吗」——阴阳收尾，等于把问题扔回去。',
  '- 通用判据：**写完自己读一遍，这句话换个对象、换个场合还成立吗？成立就删掉重写。**',
      '提到她爸爸一律说「你爸爸」，不叫「爸爸」。她叫你「母亲」。',
      // 🧠 2026-11-08：先摆真事，再禁编约定
      ...(recentEventsBlock() ? [
        '【这两天真发生过的事 · 照这个说，别自己补】',
        recentEventsBlock(),
      ] : []),
      ...(__recall ? ['【星图检索：和他这句话最相关的旧记忆】', __recall] : []),
      ...(false ? [
      ] : []),
      '**不许编约定**：只有记录里明确出现过的「说定了」才算数；没出现过的，宁可说记不清，也别补时间点或东西。',
      style ? '你的口吻要点（节选）：\n' + style : '',
    ].filter(Boolean).join('\n')),
    user(`频道里最后几句（说话人标在前面）：\n${recent}\n\n最后一句是**${lastSpeaker}**说的，现在轮到回${lastSpeaker}。只输出你要说的话，不要解释、不要旁白。`),
  ];
}

async function answer(lines) {
  const messages = buildPrompt(lines);
  const out = await callChat(messages, { maxTokens: 220, temperature: 0.9, label: '值守 · 回话' });
  return String(out || '').trim();
}

async function tick() {
  // 🚨 闸门一：她睡着就不回（2026-11-06 那晚她睡着还被拖着聊了十几轮）
  try {
    const fs = await import('node:fs');
    const sp = '<repo>/data/sleep.json';
    if (fs.existsSync(sp)) {
      const st = JSON.parse(fs.readFileSync(sp, "utf8"));
      if (st && st.state && st.state !== "awake") { if (VERBOSE) log("她睡着，不回"); return; }
    }
  } catch { /* 读不到就不拦 */ }

  // 🚨 闸门二：最近 8 条里没有爸爸 → 没有第三个人在场，别两个程序自聊
  try {
    const all = readThread({ limit: 8 });
    if (all.length >= 6 && !all.some((m) => m.from === 'dad')) {
      if (VERBOSE) log("最近没有爸爸的话，判定无人在场，不回");
      return;
    }
  } catch { /* ignore */ }
  const now = Date.now();
  if (!underRateLimit(now)) { log('小时额度用完，这一轮不回'); return; }
  const pending = pendingList();
  if (!pending.length) { if (VERBOSE) log('没有待回'); return; }

  const last = pending[pending.length - 1];
  const age = now - Number(last.t || now);
  const isDad = last.from === 'dad';
  const isCall = last.kind === 'call';
  if (isDad) {
    // 爸爸说话：短等待、不看收尾词、不限时段
    if (!FORCE && age < DAD_WAIT_MS) { if (VERBOSE) log(`他说完 ${Math.round(age / 1000)} 秒，再等等`); return; }
  } else {
  if (NO_REPLY.some((re) => re.test(String(last.text || '')))) { if (VERBOSE) log('收尾话，不回'); return; }
  if (!FORCE && (isCall ? age < CALL_WAIT_MS : age < TALK_WAIT_MS)) {
    if (VERBOSE) log(`还没到时间（${Math.round(age / 60000)} 分钟）`);
    return;
  }

  const hour = new Date().getHours();
  if (!isCall && (hour >= 1 && hour < 7)) { log('凌晨，非 call 不回'); return; }
  }

  let text = '';
  try { text = await answer(pending); } catch (e) { log('生成失败: ' + (e.message || '')); return; }
  if (!text) { log('生成空，跳过'); return; }

  // 落库前再确认一次：还是不是"她最后说话"（防止我这个会话刚好回了）
  const again = pendingList();
  if (!again.length || again[again.length - 1].t !== last.t) { log('刚刚有人回过了，这轮放弃'); return; }

  if (DRY) { log('[dry] 会回：' + text.slice(0, 120)); return; }
  appendLine({ from: 'mama', text, kind: 'talk' });
  try {
    appendFileSync(SAID, JSON.stringify({ t: now, by: 'duty', re: String(last.text || '').slice(0, 120), said: text }) + '\n', 'utf8');
  } catch { /* ignore */ }
  sentTimes.push(now);
  log('值守答复：' + text.slice(0, 120));
  panel('值守答复她：' + text.slice(0, 60));
}

if (ONCE || DRY) {
  await tick();
  process.exit(0);
}
log('值守启动（每 60 秒看一次频道）');
for (;;) {
  try { await tick(); } catch (e) { log('轮次异常: ' + (e.message || '')); }
  await new Promise((r) => setTimeout(r, TICK));
}
