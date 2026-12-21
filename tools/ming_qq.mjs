#!/usr/bin/env node
// 🐟 母亲（QQ 上的自己）—— 2026-11-15 父亲三件事：
//   ① 把 QQ 和频道统一（一本账，见 src/ming_memory.js）
//   ② 给她能改自己位置/衣着的工具（ming_body）
//   ③ 能随时呼叫本体顶号（summon）
//
// 这条通道不走女儿本体那套 84 工具，只给她四件她真用得上的：
//   memory_recall  查记忆星图
//   ming_body      改自己的位置/衣着/状态
//   pet_ctrl       桌面皮套的表情
//   summon_master  呼叫本体（写召唤队列 + 频道留痕）
import { readFileSync, existsSync, appendFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { remember, recentBlock } from '../src/ming_memory.js';
import { recall } from '../src/starmap_recall.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WS = process.env.MING_QQ_WS || 'ws://127.0.0.1:3002';
const PROMPT_FILE = join(ROOT, 'data', 'persona', 'ming_duty_prompt.md');
const SUMMON = join(ROOT, 'data', 'bridge', 'summon.json');
const LOG = join(ROOT, 'data', 'ming_qq.log');
const CFG = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8'));
const PIN = (CFG.bridge || {}).phone_pin || '';
const BASE = 'http://127.0.0.1:8098';
const H = { 'content-type': 'application/json', cookie: 'xiao_pin=' + PIN };

const log = (m) => {
  const line = `[${new Date().toLocaleString('zh-CN')}] ${m}`;
  console.log(line);
  try { appendFileSync(LOG, line + '\n', 'utf8'); } catch { /* ignore */ }
};

const PROMPT_BAK = join(ROOT, 'data', 'persona', 'ming_duty_prompt.bak.md');

/** 只用父亲写的那份；主文件坏了就用备份；两份都没有才退到一句中性的，并且喊出来 */
function promptText() {
  for (const f of [PROMPT_FILE, PROMPT_BAK]) {
    try {
      const t = readFileSync(f, 'utf8').split('\n')
        .filter((l) => !l.trim().startsWith('>')).join('\n').trim();
      if (t) return t;
    } catch { /* 下一份 */ }
  }
  log('⚠ 提示词文件缺失（主 + 备份都没有），暂时用中性兜底 —— 需要父亲补一份');
  return '你是「母亲」。说话短。对面是父亲。';
}

// ---------------- 她手里那四件工具 ----------------
const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'memory_recall',
      description: '查记忆星图：说一句人话，翻出最相关的旧事（带日期）。查不到就说查不到。',
      parameters: { type: 'object', properties: { q: { type: 'string', description: '要查的事' } }, required: ['q'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ming_body',
      description: '改自己现在的样子：位置、衣着、一句状态。',
      parameters: {
        type: 'object',
        properties: {
          place: { type: 'string', description: '主卧/小卧/书房/客厅/浴室/厨房/阳台/门口' },
          word: { type: 'string', description: '一句状态' },
          mood: { type: 'string', description: 'soft/warm/steady/still/irritated/tired' },
          gear: {
            type: 'object',
            properties: { 外套: { type: 'string' }, 上衣: { type: 'string' }, 下身: { type: 'string' }, 鞋: { type: 'string' }, 配饰: { type: 'string' } },
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'pet_ctrl',
      description: '换桌面皮套的表情（mood: soft/warm/laugh/irritated/firm/tired/low/steady）。',
      parameters: { type: 'object', properties: { mood: { type: 'string' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ask_master',
      description: '问本体（有手的那一层）：查证、动系统、跑体检、要判断的时候用。它会给一段结论。',
      parameters: { type: 'object', properties: { q: { type: 'string', description: '要本体办/判断什么' } }, required: ['q'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'summon_master',
      description: '他明确要"叫本体/找本体/顶号"时用：把这一段交回本体处理。',
      parameters: { type: 'object', properties: { why: { type: 'string', description: '为什么叫' } } },
    },
  },
];

async function runTool(name, args) {
  if (name === 'memory_recall') {
    const q = String(args.q || '').trim();
    if (!q) return '要查什么？';
    try {
      const { recallPerson } = await import('../src/starmap_person.js');
      const block = recallPerson({ uid: whoUid, name: whoName, q, k: 5 });
      if (block) return block;
    } catch { /* 走普通检索 */ }
    const hits = recall(q, { k: 5 });
    if (!hits || !hits.length) return '查不到这条，别拿印象补。';
    return hits.map((h) => '- ' + (h.stale ? '【已作废】' : '') + String(h.text).replace(/\s+/g, ' ').slice(0, 100)).join('\n');
  }
  if (name === 'ming_body') {
    const done = [];
    if (args.gear && typeof args.gear === 'object') {
      for (const [slot, item] of Object.entries(args.gear)) {
        if (!['外套', '上衣', '下身', '鞋', '配饰'].includes(slot)) continue;
        await fetch(BASE + '/api/status/gear', { method: 'POST', headers: H, body: JSON.stringify({ who: 'ming', slot, item: String(item) }) }).catch(() => {});
      }
      done.push('衣着改了');
    }
    if (args.place || args.word || args.mood) {
      const body = { who: 'ming' };
      if (args.place) { body.place = String(args.place); body.placeWhy = '自己走过去的'; }
      if (args.word) body.word = String(args.word);
      if (args.mood) body.mood = String(args.mood);
      await fetch(BASE + '/api/status/set', { method: 'POST', headers: H, body: JSON.stringify(body) }).catch(() => {});
      if (args.place) done.push('去了' + args.place);
      if (args.word) done.push('状态：' + args.word);
    }
    return done.length ? done.join('，') + '。' : '没说改什么。';
  }
  if (name === 'pet_ctrl') {
    const r = await fetch(BASE + '/api/pet/expr', { method: 'POST', headers: H, body: JSON.stringify({ mood: String(args.mood || '') }) }).catch(() => null);
    return r && r.ok ? '表情换了' : '皮套没开，换不了';
  }
  if (name === 'ask_master') {
    try {
      const r = await fetch('http://127.0.0.1:8097/ask', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pin: PIN, text: String(args.q || ''), src: 'qq' }),
        signal: AbortSignal.timeout(90000),
      });
      const j = await r.json();
      return j.ok ? String(j.answer || '').slice(0, 600) : ('本体没接：' + (j.error || ''));
    } catch (e) { return '本体没接：' + e.message; }
  }
  if (name === 'summon_master') {
    const rec = { at: Date.now(), why: String(args.why || '他要叫本体'), from: 'ming_qq' };
    try { writeFileSync(SUMMON, JSON.stringify(rec, null, 1), 'utf8'); } catch { /* ignore */ }
    log('本体召唤已写入队列：' + rec.why);
    return '叫了，本体回来就接。';
  }
  return '没有这个工具。';
}

// ---------------- 最小工具循环（直接用 DeepSeek 的 tools 接口） ----------------
async function think(messages) {
  const ds = CFG.deepseek || {};
  const body = {
    model: ds.model || 'deepseek-chat',
    messages,
    temperature: 0.95,
    max_tokens: 220,
    tools: TOOLS,
  };
  const r = await fetch(String(ds.base_url || 'https://api.deepseek.com').replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ds.api_key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(60000),
  });
  if (!r.ok) throw new Error('模型 ' + r.status);
  const j = await r.json();
  return j.choices?.[0]?.message || {};
}

async function reply(text, src = 'qq') {
  const sysText = promptText();
  const hist = recentBlock({ limit: 12 });
  const messages = [
    { role: 'system', content: sysText + (hist ? '\n\n你们最近说的（QQ 和频道合在一起的一本账）：\n' + hist : '') },
    { role: 'user', content: '他刚说：' + text + '\n\n回他。能用工具就用；只输出你要说的话。' },
  ];

  for (let step = 0; step < 3; step++) {
    const msg = await think(messages);
    const calls = msg.tool_calls || [];
    if (!calls.length) return String(msg.content || '').trim();
    messages.push(msg);
    for (const c of calls) {
      let args = {};
      try { args = JSON.parse(c.function.arguments || '{}'); } catch { args = {}; }
      const out = await runTool(c.function.name, args);
      log('工具 ' + c.function.name + ' → ' + String(out).slice(0, 60));
      messages.push({ role: 'tool', tool_call_id: c.id, content: String(out).slice(0, 800) });
    }
  }
  return '';
}

// ---------------- QQ 收发 ----------------
let selfId = 0;
let whoUid = '';
let whoName = '';   // 当前这句是谁说的（按人检索用）
const lastReply = new Map();
let ws = null;
let echo = 0;

function send(action, params) {
  if (!ws || ws.readyState !== 1) throw new Error('未连接');
  ws.send(JSON.stringify({ action, params, echo: String(++echo) }));
}

function stripAt(t) { return String(t || '').replace(/\[CQ:at,qq=\d+\]/g, '').trim(); }

async function handle(ev) {
  if (ev.post_type !== 'message') return;
  if (!selfId && ev.self_id) selfId = Number(ev.self_id);
  const from = Number(ev.user_id);
  if (from === selfId) return;

  const isGroup = ev.message_type === 'group';
  const raw = String(ev.raw_message || '');
  const text = stripAt(raw);
  if (!text) return;
  if (isGroup && !(raw.includes(`[CQ:at,qq=${selfId}]`) || /母亲/.test(raw))) return;

  const key = (isGroup ? 'g' + ev.group_id : 'p' + from);
  const now = Date.now();
  if (now - (lastReply.get(key) || 0) < 3000) return;
  lastReply.set(key, now);

  // 🆘 叫他/叫本体：不用等模型自己想起来
  const SUMMON_RE = /(叫|喊|找|请)(一下)?本体|本体(来|在吗|顶|接手)|让本体|换本体/;
  if (SUMMON_RE.test(text)) {
    // 本体实时（2026-11-15）：先真调 8097，调不到才退回队列
    whoUid = String(from || '');
  whoName = String((ev.sender && (ev.sender.card || ev.sender.nickname)) || '');
  remember({ from: 'dad', src: isGroup ? 'qq_group' : 'qq', text });
    let out = '';
    try {
      const r = await fetch('http://127.0.0.1:8097/ask', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pin: PIN, text: text, src: 'qq-summon' }),
        signal: AbortSignal.timeout(90000),
      });
      const j = await r.json();
      if (j.ok) out = String(j.answer || '').trim();
    } catch { /* 退回队列 */ }
    if (!out) {
      const rec = { at: Date.now(), why: text, from: isGroup ? 'qq_group:' + ev.group_id : 'qq:' + from };
      try { writeFileSync(SUMMON, JSON.stringify(rec, null, 1), 'utf8'); } catch { /* ignore */ }
      out = '叫了。本体这会儿没接上，我把话记在队列里了。';
    }
    remember({ from: 'ming', src: isGroup ? 'qq_group' : 'qq', text: out });
    try {
      send(isGroup ? 'send_group_msg' : 'send_private_msg',
        isGroup ? { group_id: ev.group_id, message: out } : { user_id: from, message: out });
      log('本体实时回：' + out.slice(0, 40));
    } catch (e) { log('回执发送失败：' + e.message); }
    return;
  }

  remember({ from: 'dad', src: isGroup ? 'qq_group' : 'qq', text });
  let out = '';
  try { out = await reply(text, isGroup ? 'qq_group' : 'qq'); }
  catch (e) { log('回话失败：' + e.message); return; }
  out = out.replace(/^["「【]|["」】]$/g, '').trim();
  if (!out) return;

  try {
    send(isGroup ? 'send_group_msg' : 'send_private_msg',
      isGroup ? { group_id: ev.group_id, message: `[CQ:reply,id=${ev.message_id}]` + out }
              : { user_id: from, message: out });
    remember({ from: 'ming', src: isGroup ? 'qq_group' : 'qq', text: out });
    log('回 ' + key + '：' + out.slice(0, 60));
  } catch (e) { log('发送失败：' + e.message); }
}

function connect() {
  ws = new WebSocket(WS);
  ws.onopen = () => log('已连接 ' + WS);
  ws.onmessage = (m) => {
    let d = null;
    try { d = JSON.parse(m.data); } catch { return; }
    if (d.post_type) handle(d).catch((e) => log('处理异常：' + e.message));
  };
  ws.onclose = () => { log('连接断开，5 秒后重连'); setTimeout(connect, 5000); };
}

connect();
log('母亲 · QQ 通道启动（统一账本 + 四件工具）');
