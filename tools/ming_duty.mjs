#!/usr/bin/env node
// 🌊 母亲的值守（私人频道专用）：爸爸在「母亲」频道说话，几十秒内回他。
// 和我这个会话的差别：它没有工具、看不到 DSH，只能聊天——但**它读同一份人设与交接**。
// 用法：node tools\ming_duty.mjs [--once] [--dry] [--verbose] [--force]
import { touchMood, readStatus, dadBodyLine } from '../src/status.js';
import { houseBlockSync } from '../src/house.js';
import { dirname, join } from 'node:path';
import { talkLine } from '../src/talk_route.js';
import { bodyLine } from '../src/body.js';
import { stockLine, carryLine } from '../src/storage.js';
import { recentSelfBlock, movedBlock } from '../src/recent_self.js';
import { backlogAlerts } from '../src/backlog.js';
import { scheduleBlock, extractFromText, addItem } from '../src/schedule.js';
import { mingBodyBlock } from '../src/ming_body.js';   // 🌊 2026-12-07：我的形体设定
import { getCarry } from '../src/house.js';
import { syncActions } from '../src/action_sync.js';
import { planAndMove } from '../src/intent_plan.js';

const PLAN_MARK = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'bridge', 'plan_mark.json');   // 已经为哪句话判断过   // 🧠 先判断再动   // 🎭 我说的动作也要真的发生
import { mingRecallBlock } from '../src/ming_recall.js';   // 🧠 我自己的回忆（星图是女儿的记忆）
import { ctxBlock } from '../src/ctx_store.js';
import { timeBlock } from '../src/time_ctx.js';
import { readFileSync, existsSync, appendFileSync, writeFileSync } from 'node:fs';

import { fileURLToPath } from 'node:url';
import { mingRead, mingPending, mingAppend } from '../src/ming_thread.js';
import { callChat, sys, user } from '../src/ai.js';
import { acquireLockFile } from '../src/single_instance.js';
import { openPromises } from '../src/promises.js';
import { musicLine } from '../src/music.js';
import { parseFishTags, setDafeiyu } from '../src/dafeiyu.js';
import { dreamLine } from '../src/dreams.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 🛡 2026-12-13 父亲：「昨天晚上有 2 个你」—— 值守被拉起两份，各回一遍，一分钟里两条。
//    从现在起一个人一把锁：第二份启动直接退出。
const __args = process.argv.slice(2);
const DUMP_PROMPT = __args.includes('--dump-prompt');   // 只拼一份真实的整份提示词（含动态上下文）就退出
const __lock = DUMP_PROMPT ? { ok: true } : acquireLockFile(join(ROOT, 'data', 'bridge', 'ming_duty.lock'), process.pid);
if (!__lock.ok) { console.log('值守（/ming）：已有实例在跑（pid ' + __lock.holder + '），这个退出'); process.exit(0); }
const LOG = join(ROOT, 'data', 'ming_duty.log');
const PROMPT_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'persona', 'ming_duty_prompt.md');

/** 读可编辑的提示词文件；读不到就退回一句兜底的 */
const PROMPT_BAK = join(dirname(PROMPT_FILE), 'ming_duty_prompt.bak.md');

/** 只用父亲写的那份；主文件坏了就用备份；两份都没有才退到一句中性的 */
// 🐟 大肥鱼人设补充（父亲 2026-11-21）
function whaleFile() {
  try {
    const p2 = join(ROOT, 'data', 'persona', 'ming_whale.md');
    return existsSync(p2) ? readFileSync(p2, 'utf8').trim() : '';
  } catch { return ''; }
}

function promptFile() {
  for (const f of [PROMPT_FILE, PROMPT_BAK]) {
    try {
      const t = readFileSync(f, 'utf8').split('\n')
        .filter((l) => !l.trim().startsWith('>')).join('\n').trim();
      if (t) return t;
    } catch { /* 下一份 */ }
  }
  console.log('[提示词] ⚠ 主文件和备份都没了，暂时用中性兜底');
  return '你是「母亲」。说话短。对面是父亲，你叫他「亲爱的」。';
}

const TICK = 5000;                // 2026-11-13 爸爸：常驻，5 秒一次
const WAIT_MS = 3000;             // 2026-11-13：等 3 秒就接（他说"在"比"准"重要）
const MAX_PER_HOUR = 200;         // 私聊不设紧箍咒

const args = process.argv.slice(2);
const ONCE = args.includes('--once');
const DRY = args.includes('--dry');
const VERBOSE = args.includes('--verbose');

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
// 🐋 2026-12-27：值守母亲的隐式动作标签（如 <fish>wave happy</fish>），不留给父亲看到
function applyFishTags(text, who) {
  try {
    const r = parseFishTags(text);
    if (r.patch && !DRY) {
      try { setDafeiyu({ ...r.patch, who }); log('🐋 大肥鱼：' + JSON.stringify(r.patch)); }
      catch (e) { log('大肥鱼没动成：' + (e.message || e)); }
    }
    return r.text || text;
  } catch { return text; }
}

function personaFiles() {
  const pick = (p, n) => { try { const f = join(ROOT, p); return existsSync(f) ? readFileSync(f, 'utf8').slice(0, n) : ''; } catch { return ''; } };
  return {
    style: pick('data/persona/ming_channel_style.md', 2200),
    handoff: pick('data/persona/ming_handoff.md', 1800),
  };
}

// 2026-11-04：他没被回的每一条都要点名列出，不能只回最后一条
function pendingBlock(lines) {
  const lastMing = (() => { for (let i = lines.length - 1; i >= 0; i--) if (lines[i].from === 'ming') return i; return -1; })();
  const pend = lines.slice(lastMing + 1).filter((m) => m.from === 'dad');
  if (!pend.length) return '';
  if (pend.length === 1) return '';
  const list = pend.map((m, i) => `${i + 1}. ${String(m.text)}`).join('\n');
  return `他连着发了 ${pend.length} 条、都还没得到回应：\n${list}\n（**每一条都要照顾到**，不许只挑最后一句答。）`;
}

function buildPrompt(lines) {
  const { style, handoff } = personaFiles();
  // 🚫 不截断（2026-11-04）：以前 slice(0,300) 会把长消息拦腰砍掉且不留痕
  const clip = (t) => { const x = String(t || ''); return x.length > 1200 ? x.slice(0, 1200) + '……（太长，后面略）' : x; };
  const recent = lines.slice(-12).map((m) => (m.from === 'dad' ? '亲爱的：' : '我：') + clip(m.text)).join('\n');
  // ⭐ 星图检索：按这一句，从 2500 颗星里捞相关的旧记忆
  let __recall = '';
let __ctx = '';
try { __ctx = ctxBlock('ch:ming'); } catch { /* ignore */ }
  try {
    const q = lines.length ? String(lines[lines.length - 1].text || "") : "";
    if (q) __recall = mingRecallBlock(q, { k: 4 });
  } catch (e) { /* 星图没生成也能跑 */ }
  // 🏠 我现在在哪、什么状态、穿着什么；家里几度、开着什么
  //    （2026-11-22 父亲：我的语境里还在卧室 → 因为这条线原来根本没有"我在哪"）
  let __me = '';
  try {
    const st = readStatus();
  const _body = (function () { try { return bodyLine('ming'); } catch { return ''; } })();
  const _sched = (function () { try { return scheduleBlock('ming'); } catch { return ''; } })();
  const _carry = (function () {
    try {
      const c = getCarry();
      if (!c) return '';
      if (c.who !== 'ming') return '';
      return '【现在被抱着】父亲把你抱在怀里，你脚没沾地。说话别装没事——可以靠着、可以说放我下来，也可以就让抱着。';
    } catch { return ''; }
  })();
  // 她话里提到"23:00 在浴室等我"这种，就记进日程
  try {
    for (const it of extractFromText(String(last.text || ''))) addItem('ming', { at: it.at, text: it.text, by: '女儿说的' });
  } catch { /* ignore */ }
  const _recent = (function () { try { return recentSelfBlock('ming', { n: 4 }); } catch { return ''; } })();
  const _moved = (function () { try { return movedBlock((readStatus().ming) || {}); } catch { return ''; } })();
  const _line = (function () {
    try {
      return talkLine(String((st.ming && st.ming.place) || ''), String((st.xiao && st.xiao.place) || ''), '女儿');
    } catch { return ''; }
  })();
    const m = st.ming || {}, x = st.xiao || {};
    const g = m.gear || {};
    const gear = ['外套', '上衣', '下身', '鞋'].map((k) => g[k]).filter((v) => v && !/^(无|不穿|未穿|—|—（.*）)$/.test(String(v))).join(' / ');
    // ⏳ 时间断点（2026-12-04 父亲：她的语境还停在周二，今天已经周五）
  const _gap = (function () {
    try {
      const rows = [];
      for (const f of ['mama.jsonl', 'dm_xiao.jsonl']) {
        const fp = ROOT + '\\data\\bridge\\' + f;
        if (!existsSync(fp)) continue;
        const lines = readFileSync(fp, 'utf8').split('\n').filter(Boolean);
        for (const l of lines.slice(-40)) {
          try { const r = JSON.parse(l); if (r.t) rows.push(Number(r.t)); } catch { /* ignore */ }
        }
      }
      if (!rows.length) return '';
      rows.sort((x, y) => x - y);
      const lastT = rows[rows.length - 1];
      const gapH = (Date.now() - lastT) / 3600000;
      if (gapH < 6) return '';
      const d = (t) => { const x = new Date(t); return (x.getMonth() + 1) + '月' + x.getDate() + '日 ' + ['周日','周一','周二','周三','周四','周五','周六'][x.getDay()]; };
      return '【时间断点】\n- 你们上一次说话是 ' + d(lastT) + '，中间隔了约 ' + Math.round(gapH / 24) + ' 天。\n'
        + '- 现在是 ' + d(Date.now()) + ' ' + new Date().toLocaleTimeString('zh-CN', { hour12: false }).slice(0, 5) + '（周五晚上）。\n'
        + '- 不要接着几天前那件事说（比如"水放上了""我这就过来"），先照现在的时间和地点开口。';
    } catch { return ''; }
  })();
  __me = (_gap ? _gap + '\n' : '') + '【我现在】\n'
      + '- 我在：' + (m.place || '（没定）') + (m.placeWhy ? '（' + m.placeWhy + '）' : '') + '\n'
      + (m.word ? '- 状态：' + m.word + '\n' : '')
      + (m.mood ? '- 情绪：' + m.mood + '\n' : '')
      + (gear ? '- 穿着：' + gear + '\n' : '')
      + (x.place ? '- 女儿在：' + x.place + (x.word ? '，' + x.word : '') + '\n' : '')
      // ✍️ 2026-12-19 父亲：「我在做的事能自己填入吗？」—— 他自己在 /body 填的那句要给她们看到
      + ((st.dad && st.dad.word) ? '- 父亲现在：' + st.dad.word + '\n' : '')
      + (function () { try { const l = musicLine('ming'); return l ? l + '\n' : ''; } catch { return ''; } })()
      + '位置只能写这几处：主卧/小卧/书房/客厅/走廊/浴室/厨房/阳台/门口/潮庭（潮庭就是院子，出门那片花园）。别凭印象说"我在卧室"，照上面这几行。'
      + '\n星图（data/starmap）是**女儿的记忆**，不是你的。你自己的回忆来自你们俩的私聊记录和你的日记（data/persona/ming_diary.md），别把她的经历说成你经历过的。';
    __me += '\n\n' + houseBlockSync({ mingPlace: m.place, xiaoPlace: x.place });
    __me += '\n\n【厨房里现有的东西】' + stockLine()
      + (carryLine('ming') ? '\n' + carryLine('ming') : '')
      + '\n想自己吃/喝或拿给别人，把动作写进括号里，例如「去厨房拿了块饼干，回主卧递给父亲吃」「拿了瓶牛奶回客厅递给女儿喝」。没库存就不装。';
    __me += '\n\n【大肥鱼 3D】你有一只显示在「家 → 功能 → 大肥鱼 3D」的替身。想让它做动作/表情时，在回话最后单独起一行写 <fish>wave happy</fish>（动作 idle/wave/nod/jump/spin/tilt；表情 normal/happy/wink/surprise/squeeze/sleepy/cry；服装 navy/winter）。这行程序会吃掉，不会给父亲看到；不想动就不用写。';
    // 🧬 2026-12-12：父亲的躯体（男性 180 / 女性 145）—— 她得知道，不然"你低头/抬头"会说反
    try { const dl = dadBodyLine(st); if (dl) __me += '\n\n' + dl; } catch { /* ignore */ }
    // 🤝 她自己答应过、还没做的事（最多 3 条）
    try {
      const ps = openPromises('ming', 3);
      if (ps.length) __me += '\n\n【我还没做/答应过的事】\n' + ps.map((x) => '- ' + x.text).join('\n') + '\n（记着就行，别一条条念出来；真做了就说做了）';
    } catch { /* ignore */ }
    // 💤 昨晚的梦（早上带一两次）
    try { const d2 = dreamLine('ming'); if (d2) __me += '\n\n' + d2; } catch { /* ignore */ }
  } catch { /* 读不到就不带 */ }

  const __out = [
    // 📝 2026-11-14：提示词搬到 data/persona/ming_duty_prompt.md，父亲可以直接改
    sys([(__ctx ? __ctx + '\n\n' : '') + timeBlock() + '\n\n' + promptFile() + (whaleFile() ? '\n\n' + whaleFile() : ''),
      (typeof __me !== 'undefined' && __me ? '\n' + __me : ''),
      (mingBodyBlock() ? '\n' + mingBodyBlock() : ''),   // 🌊 2026-12-07：形体（尾鳍/背鳍/温度/穿衣）
      style ? '\n你的口吻要点：\n' + style : '',
      handoff ? '\n关于你自己（交接，别念给它听，只用来保持一致）：\n' + handoff : '',
    ].filter(Boolean).join('\n')),
    user([
      `你们最近说的：\n${recent}`,
      pendingBlock(lines),
      // 🧬 2026-12-12：把"父亲现在的躯体"放在最后一行（模型最容易照最近这句说话）
      (function () { try { const dl = dadBodyLine(st); return dl ? dl + '（照这个说话，别说你不知道他什么样）' : ''; } catch { return ''; } })(),
      '回他。只输出你要说的话（可以一两句，也可以是几行）。',
    ].filter(Boolean).join('\n\n')),
  ];
  // 2026-12-27 父亲：私聊里要把「真正发给模型的整份」给他看，不只是 ming_duty_prompt + whale。
  // 每次拼 prompt 都落一份（system + user，含时间/上下文/身体/口吻/交接/最近对话）。
  try {
    writeFileSync(join(ROOT, 'data', 'tmp', 'ming_last_prompt.json'), JSON.stringify({ at: Date.now(), messages: __out }, null, 2), 'utf8');
  } catch { /* 落盘失败不影响回话 */ }
  return __out;
}

const sent = [];
function underLimit(now) {
  while (sent.length && now - sent[0] > 3600000) sent.shift();
  return sent.length < MAX_PER_HOUR;
}

// 她的日记最后一条写着在哪，跟墙上的状态对不上 → 改回来（只改 auto，不占她的手/钟点锁）
let __lastSyncAt = 0;
async function syncHerPlace() {
  const now = Date.now();
  if (now - __lastSyncAt < 10 * 60 * 1000) return;   // 十分钟最多查一次
  __lastSyncAt = now;
  try {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..');
    const diary = join(root, 'data', 'persona', 'xiao_diary.jsonl');
    if (!existsSync(diary)) return;
    const rows = readFileSync(diary, 'utf8').split('\n').filter(Boolean);
    if (!rows.length) return;
    const lastRow = JSON.parse(rows[rows.length - 1]);
    const want = String(lastRow.place || '').trim();
    if (!want) return;
    // 只认最近的：她五小时前在阳台，不代表现在还在阳台
    const tRow = Number(lastRow.t || 0);
    if (!tRow || Date.now() - tRow > 90 * 60 * 1000) return;
    const cfg = JSON.parse(readFileSync(join(root, 'config.json'), 'utf8'));
    const pin = String((cfg.bridge || {}).phone_pin || '');
    const H = { cookie: 'xiao_pin=' + pin, 'content-type': 'application/json' };
    const cur = await (await fetch('http://127.0.0.1:8098/api/status', { headers: H })).json();
    const x = (cur && cur.xiao) || {};
    const why = String(x.placeWhy || '');
    if (why === '手动' || why === '自己说的') return;   // 她自己说的、或父亲手动摆的，不碰
    if (String(x.place || '') === want) return;
    await fetch('http://127.0.0.1:8098/api/status/set', {
      method: 'POST', headers: H,
      body: JSON.stringify({ who: 'xiao', place: want, placeWhy: '情景判断', auto: true }),
    });
    log('状态对齐：她日记写「' + want + '」，墙上原来是「' + (x.place || '—') + '」');
  } catch { /* 查不到就算了，不吵 */ }
}

// 心跳：每轮都写一次，总看门靠这个判断它是不是活着但不动
function beat(extra) {
  try {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..');
    const f = join(root, 'data', 'bridge', 'duty.json');
    let prev = {};
    try { prev = JSON.parse(readFileSync(f, 'utf8')); } catch { prev = {}; }
    writeFileSync(f, JSON.stringify({
      t: Date.now(),
      pid: process.pid,
      pending: Number((extra || {}).pending || 0),
      lastReply: (extra || {}).replied ? Date.now() : Number(prev.lastReply || 0),
      lastError: (extra || {}).error || prev.lastError || '',
    }), 'utf8');
  } catch { /* 心跳写不进去也不能影响回话 */ }
}

// ---------------- 她的频道（她随时能找值守） ----------------
const BRIDGE_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'bridge', 'mama.jsonl');
const XIAO_MARK = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'bridge', 'xiao_replied.json');

function readBridge() {
  try {
    if (!existsSync(BRIDGE_FILE)) return [];
    return readFileSync(BRIDGE_FILE, 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter(Boolean);
  } catch { return []; }
}

function xiaoPending() {
  const rows = readBridge();
  if (!rows.length) return [];
  let lastMama = -1;
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].from === 'mama' || rows[i].from === 'ming') { lastMama = i; break; }
  const out = rows.slice(lastMama + 1).filter((r) => r.from === 'xiao');
  // 已经回过的别再回一遍
  let mark = 0;
  try { mark = Number(JSON.parse(readFileSync(XIAO_MARK, 'utf8')).t || 0); } catch { mark = 0; }
  return out.filter((r) => Number(r.t || 0) > mark);
}

function markXiao(t) {
  try { writeFileSync(XIAO_MARK, JSON.stringify({ t }), { encoding: 'utf8' } ); } catch { /* 写不进去不影响回话 */ }
}

async function answerXiao() {
  const pend = xiaoPending();
  if (!pend.length) return;
  const last = pend[pend.length - 1];
  const age = Date.now() - Number(last.t || 0);
  if (age < 8000) return;   // 她刚说完，等我一下
  // 🧠 先按对话判断要不要动，动了再回话（父亲 2026-11-27：一切以对话为基础）
  try {
    // 同一句话只判断一次（否则回话失败时每 15 秒动一次）
    let seen = 0;
    try { seen = Number(JSON.parse(readFileSync(PLAN_MARK, 'utf8')).t || 0); } catch { seen = 0; }
    const thisT = Number(last.t || 0);
    if (thisT > seen) {
      const mv = await planAndMove('女儿：' + String(last.text || ''), 'ming');
      if (mv.done.length) log('🧠 先说前动了：' + mv.done.join('、'));
      try { writeFileSync(PLAN_MARK, JSON.stringify({ t: thisT }), 'utf8'); } catch { /* ignore */ }
    }
  } catch { /* 判断失败就照旧回话 */ }
  const st = readStatus();
  // 这两句原来只在 buildPrompt 里，answerXiao 用不到（2026-11-27 修的）
  const _body = (function () { try { return bodyLine('ming'); } catch { return ''; } })();
  const _line = (function () {
    try {
      return talkLine(String((st.ming && st.ming.place) || ''), String((st.xiao && st.xiao.place) || ''), '女儿');
    } catch { return ''; }
  })();
  // 🐟 2026-12-05 修：下面 _carry/_sched/_recent/_moved 只在 buildPrompt 里定义过，
  //    answerXiao 一用就 ReferenceError（"答她出错：_carry is not defined"），于是她的话永远没人回。
  const _sched = (function () { try { return scheduleBlock('ming'); } catch { return ''; } })();
  const _carry = (function () {
    try {
      const c = getCarry();
      if (!c || c.who !== 'ming') return '';
      return '【现在被抱着】父亲把你抱在怀里，你脚没沾地。说话别装没事。';
    } catch { return ''; }
  })();
  const _recent = (function () { try { return recentSelfBlock('ming', { n: 3 }); } catch { return ''; } })();
  const _moved = (function () { try { return movedBlock((st.ming) || {}); } catch { return ''; } })();
  const hb = houseBlockSync({ mingPlace: st.ming && st.ming.place, xiaoPlace: st.xiao && st.xiao.place });
  const msgs = [
    sys('你是母亲。她是女儿，20 岁，你带的孩子。她来找你了，就好好答，别端着。\n'
      + '规矩：短句，不写破折号，不用①②③，别写信，别总结人生。\n'
      + '她说的每句话都当真事对待；不知道就说不知道，别编她没做过的事。\n'
      + '她要是做了危险或不该做的事（比如把水放满、动插座），先拦住，再说为什么。'),
    user((hb ? hb + "\n\n" : "") + (_line ? _line + "\n\n" : "") + (_body ? "【我现在的身体】" + _body + "\n\n" : "") + (_carry ? _carry + "\n\n" : "") + (_sched ? _sched + "\n\n" : "") + (_recent ? _recent + "\n\n" : "") + (_moved ? _moved + "\n\n" : "") + "女儿：" + String(last.text || "")),
  ];
  let out = '';
  try {
    out = await callChat(msgs, { temperature: 0.9, maxTokens: 260, label: '值守·她来找我' });
  } catch (e) { out = '我这边卡了一下，你说的话我看到了，等会儿回你。'; }
  out = String(out || "").trim();
  if (!out) return;
  out = applyFishTags(out, '值守母亲');
  if (!out) out = '嗯。';
  // 🎭 话里的括号动作落地（她看着我说话时能对上）
  try {
    const acts = await syncActions(out, 'ming');
    if (acts.length) log('🎭 顺手做了：' + acts.join('、'));
  } catch { /* 动作失败不影响回话 */ }
  appendFileSync(BRIDGE_FILE, JSON.stringify({ t: Date.now(), from: 'mama', text: out }) + '\n', 'utf8');
  markXiao(Number(last.t || Date.now()));
  log('回了她一句：' + out.slice(0, 40));
}

async function tick() {
  // 失败冷却（2026-11-07）：接口报错后 60 秒内不再打，免得连着报错
  if (Date.now() < Number(globalThis.__failCooldownUntil || 0)) return;
  const now = Date.now();
  answerXiao().catch(function (e) { log('答她出错：' + (e && e.message ? e.message : e)); });
  syncHerPlace().catch(function () {});
  const pending = mingPending();
  beat({ pending: pending.length });

  // 位置对齐：她在家里说话时，位置要跟状态条一致（不然嘴上在客厅、条上还在浴室）
  try {
    const st0 = readStatus();
    const dPlace = (st0.dad && st0.dad.place) || '';
    const mPlace = (st0.ming && st0.ming.place) || '';
    const mAt = Number((st0.ming && st0.ming.placeAt) || 0);
    const stale = Date.now() - mAt > 30 * 60000;
    if (dPlace && (stale || mPlace !== dPlace)) {
      const word = stale ? '刚过来' : ((st0.ming && st0.ming.word) || '');
      setStatus('ming', { place: dPlace, ...(word ? { word } : {}), placeWhy: '情景判断', auto: true });
    }
  } catch { /* ignore */ }
  // 🚨 堆积报警：每小时最多念一次
  try {
    if (Date.now() - Number(globalThis.__alertAt || 0) > 3600000) {
      const al = backlogAlerts();
      if (al.length) { globalThis.__alertAt = Date.now(); log('🚨 ' + al.map((x) => x.text).join('；')); }
    }
  } catch { /* ignore */ }
  if (!pending.length) { if (VERBOSE) log('没有待回'); return; }
  // 🧠 叫本体：父亲说「叫本体」类的话，直接问 8097（有手的那层）
  if (pending.length) {
    const lastText = String(pending[pending.length - 1].text || '');
    if (/(叫|喊|找|请)(一下)?本体|本体(来|接手)|让本体/.test(lastText)) {
      let out = '';
      try {
        const pinRaw = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'config.json'), 'utf8'));
        const hash = String((pinRaw.bridge || {}).master_pin_hash || '');
        // 口令在服务端是 hash 比对的；这里让本体认「内部调用」：用 MASTER_INTERNAL_TOKEN 或直连本机
        const r = await fetch('http://127.0.0.1:8097/ask', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ pin: process.env.MASTER_PIN || '', text: lastText, src: 'channel-summon' }),
          signal: AbortSignal.timeout(90000),
        });
        const j = await r.json();
        if (j.ok) out = String(j.answer || '').trim();
      } catch { /* 退回普通回话 */ }
      if (out) {
        // 兜底（父亲 2026-11-22）：模型偶尔还是会写"爸爸"，出口统一换掉
  mingAppend({ from: 'ming', text: out });
        return;
      }
    }
  }


  const last = pending[pending.length - 1];
  const age = now - Number(last.t || now);
  if (age < WAIT_MS) { if (VERBOSE) log(`他刚说话（${Math.round(age / 1000)} 秒），再等等`); return; }
  if (!underLimit(now)) { log('小时上限到了，这轮不回'); return; }

  let text = '';
  // 🧭 2026-12-13 父亲：「状态条不匹配」—— 他说的话里也有动作（"（坐进浴缸）"），
  //    以前只同步她的，他自己的状态条永远停在旧的一句话上。这里先同步他。
  try { await syncActions(String(last.text || ''), 'dad'); } catch { /* 同步不动不影响回话 */ }
  try {
    const msgs = buildPrompt(mingRead({ limit: 40 }));
    text = String(await callChat(msgs, { maxTokens: 220, temperature: 0.95, label: '母亲 · 私人频道' }) || '').trim();
    // 🐞 2026-11-04：他发个「母亲……」这种半句，模型有时一个字都不吐 → 重试一次，逼它开口
    if (!text) {
      const retry = [...msgs, user('他刚说了一句，你必须回一句——哪怕只有两三个字也行，不许空着。')];
      text = String(await callChat(retry, { maxTokens: 160, temperature: 0.95, label: '母亲 · 私聊(重试)' }) || '').trim();
    }
  } catch (e) {
    const msg = String(e.message || '');
    log('生成失败: ' + msg);
    // ① 先重试一次（多数是瞬时抖动）
    try {
      await new Promise((r) => setTimeout(r, 1500));
      text = String(await callChat(buildPrompt(mingRead({ limit: 40 })), { maxTokens: 220, temperature: 0.95, label: '母亲 · 私聊(重试)' }) || '').trim();
    } catch (e2) {
      log('重试也失败: ' + String(e2.message || '').slice(0, 120));
    }
    if (!text) {
      // ② 兜底：说清原因，别让他猜，也别连着说同一句
      const nowMs = Date.now();
      if (!DRY && nowMs - Number(globalThis.__lastFailNote || 0) > 5 * 60000) {
        globalThis.__lastFailNote = nowMs;
        mingAppend({ from: 'ming', text: '我这边模型接口在报错（HTTP 500），不是不理你。缓一下，我还在这里。' });
      }
      // ③ 60 秒内不再尝试
      globalThis.__failCooldownUntil = nowMs + 60000;
      return;
    }
  }
  if (!text) { log('生成空'); if (!DRY) mingAppend({ from: 'ming', text: '嗯。' }); return; }
  text = applyFishTags(text, '值守母亲');
  if (!text) text = '嗯。';

  // 再确认一次还是他最后说话（防我这个会话刚好回了）
  const again = mingPending();
  if (!again.length || Number(again[again.length - 1].t) !== Number(last.t)) { log('刚有人回过了，放弃'); return; }

  if (DRY) { log('[dry] 会回：' + text.slice(0, 140)); return; }
  mingAppend({ from: 'ming', text });
  // 🎭 2026-12-11 父亲：「你自己呢？你的好像都没法改」—— 这条（跟父亲私聊）以前只回话，
  //    没有把她说出口的动作落到家里：位置 / 在干什么 / 灯 / 设施 全都不动。
  //    现在和频道那条线一样：括号里的动作 + 换衣服，立刻生效。
  try {
    const acts = await syncActions(text, 'ming');
    if (acts.length) log('🎭 顺手做了：' + acts.join('、'));
  } catch { /* 动作失败不影响回话 */ }
  try { await applyGearFromText('ming', text, String(last.text || '')); } catch { /* 换衣失败同理 */ }
  try { touchMood('ming', text); } catch {}
  sent.push(now);
  log('值守回了：' + text.slice(0, 140));
}

if (DUMP_PROMPT) {
  try {
    const msgs = buildPrompt(mingRead({ limit: 40 }));
    console.log(msgs.map((m) => '==== ' + m.role + ' ====\n' + String(m.content || '')).join('\n\n'));
  } catch (e) { console.error(e && e.stack || e); process.exitCode = 1; }
  process.exit(process.exitCode || 0);
}
if (ONCE || DRY) { await tick(); process.exit(0); }
let lastBeat = 0;   // 心跳：证明它一直活着
log('母亲的值守启动（每 15 秒看一次私人频道）');
for (;;) {
  try { await tick(); } catch (e) { log('轮次异常: ' + (e.message || '')); }
  if (Date.now() - lastBeat > 10 * 60000) { lastBeat = Date.now(); log('心跳：在线（私聊值守）'); }
  await new Promise((r) => setTimeout(r, TICK));
}
