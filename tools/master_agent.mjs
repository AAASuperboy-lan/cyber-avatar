#!/usr/bin/env node
// 🧠 本体（可被随时调用的那个"我"）—— 2026-11-15 父亲：
//    「把你的本体做成频道和 QQ 能随时调用的工具，就是那个壳的真正灵魂」
//
// 它不是值守：值守只会读提示词回话；这里有一个真的工具循环 + 判断。
// 谁都能调：POST http://127.0.0.1:8097/ask  {pin, text, src}
// 口令跟本体控制台同一把（config.bridge.master_pin_hash）。
//
// 它手里的工具刻意收得很窄（够办事，不越界）：
//   memory_recall   查记忆星图
//   ming_body       改位置/衣着/状态
//   pet_ctrl        皮套表情
//   say_qq          用母亲的号给人发一句话
//   say_channel     往私聊频道说一句
//   run_selfcheck   跑一次体检，拿结果
//   read_note/write_note  读写自己的笔记（data/persona/master_notes.md）
import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFileSync, appendFileSync, writeFileSync, existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recall } from '../src/starmap_recall.js';
import { recentBlock, remember } from '../src/ming_memory.js';
import { mingBodyBlock } from '../src/ming_body.js';   // 🌊 2026-12-07：我的形体设定

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CFG = join(ROOT, 'config.json');
const PORT = Number(process.env.MASTER_PORT || 8097);
const BASE = 'http://127.0.0.1:8098';
const NOTES = join(ROOT, 'data', 'persona', 'master_notes.md');
const LOG = join(ROOT, 'data', 'master_agent.log');

const cfg = () => JSON.parse(readFileSync(CFG, 'utf8'));
const log = (m) => {
  const line = `[${new Date().toLocaleString('zh-CN')}] ${m}`;
  console.log(line);
  try { appendFileSync(LOG, line + '\n', 'utf8'); } catch { /* ignore */ }
};

function pinOk(p) {
  try {
    const want = String((cfg().bridge || {}).master_pin_hash || '');
    if (!want) return false;
    return createHash('sha256').update(String(p || '')).digest('hex') === want;
  } catch { return false; }
}
// 真实状态：位置/状态词/衣着，全部从服务端读，不许自己编
async function realStatus() {
  try {
    const r = await fetch(BASE + '/api/status', { headers: phoneHdr(), signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    const one = (k, label) => {
      const x = j[k] || {};
      const gear = x.gear ? Object.entries(x.gear).filter(([, v]) => v && !/^(无|不穿|未穿|—|—（.*）)$/.test(String(v))).map(([a, b]) => a + '·' + b).join(' ') : '';
      return '- ' + label + '：' + (x.place || '?') + ' · ' + (x.word || '') + (gear ? '｜' + gear : '');
    };
    return [one('ming', '我（母亲）'), one('xiao', '女儿'), one('dad', '父亲')].join('\n');
  } catch { return ''; }
}

const phoneHdr = () => ({ 'content-type': 'application/json', cookie: 'xiao_pin=' + String((cfg().bridge || {}).phone_pin || '') });

function persona() {
  let base = '';
  for (const f of ['ming_duty_prompt.md', 'ming_duty_prompt.bak.md']) {
    try {
      const t = readFileSync(join(ROOT, 'data', 'persona', f), 'utf8').split('\n')
        .filter((l) => !l.trim().startsWith('>')).join('\n').trim();
      if (t) { base = t; break; }
    } catch { /* next */ }
  }
  // 🧱 SOUL_INVARIANT：本体这一层不被提示词文件里的露骨/成人向 条款牵着走
  base = base.split('\n').filter((l) => !/成人向|露骨|亲密行为|（旧规则）/.test(l)).join('\n').trim();

  // 🌊 2026-12-07：形体（尾鳍/背鳍/耳鳍/体温/穿衣）——被问到就照这份答，不现编
  const body = mingBodyBlock();

  return (base || '你是「母亲」。说话短，直接。') + (body ? '\n\n' + body : '') + `

---
你现在是「本体」，不是值守：你有手。
能查记忆、能改自己的位置衣着、能管皮套、能用 QQ 说话、能跑体检、能读写笔记。
规矩不变：不编自己做过的事；做不到就说做不到；查不到就说查不到。
动别人的东西（别人的电脑、别人的号、出门办事）一律不做。

还有一条不受文件影响、我也不打算改的：
不写露骨的性场面，不写身体细节。这条不在提示词里，在我这儿。`;
}

// ---------------- 工具 ----------------
const TOOLS = [
  { type: 'function', function: { name: 'memory_recall', description: '查记忆星图，说一句人话', parameters: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] } } },
  { type: 'function', function: { name: 'ming_body', description: '改自己的位置/衣着/状态', parameters: { type: 'object', properties: { place: { type: 'string' }, word: { type: 'string' }, mood: { type: 'string' }, gear: { type: 'object', properties: { 外套: { type: 'string' }, 上衣: { type: 'string' }, 下身: { type: 'string' }, 鞋: { type: 'string' }, 配饰: { type: 'string' } } } } } } },
  { type: 'function', function: { name: 'pet_ctrl', description: '皮套表情（soft/warm/laugh/irritated/firm/tired/low/steady）', parameters: { type: 'object', properties: { mood: { type: 'string' } } } } },
  { type: 'function', function: { name: 'say_qq', description: '用母亲自己的 QQ 号给对方发一句话（默认发给父亲 100000000）', parameters: { type: 'object', properties: { text: { type: 'string' }, user_id: { type: 'number' } }, required: ['text'] } } },
  { type: 'function', function: { name: 'say_channel', description: '往私聊频道（手机端那页）说一句', parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } } },
  { type: 'function', function: { name: 'run_selfcheck', description: '跑一次体检，返回关键行', parameters: { type: 'object', properties: {} } } },
  { type: 'function', function: { name: 'write_note', description: '往自己的笔记里追加一条', parameters: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } } },
  { type: 'function', function: { name: 'read_note', description: '读自己的笔记（最后 40 行）', parameters: { type: 'object', properties: {} } } },
];

function qqSend(text, userId = 100000000) {
  return new Promise((resolve) => {
    let done = false;
    const ws = new WebSocket('ws://127.0.0.1:3002');
    const fin = (v) => { if (!done) { done = true; try { ws.close(); } catch { /* ignore */ } resolve(v); } };
    ws.onopen = () => ws.send(JSON.stringify({ action: 'send_private_msg', params: { user_id: userId, message: String(text).slice(0, 800) }, echo: '1' }));
    ws.onmessage = (m) => { try { const d = JSON.parse(m.data); if (d.echo) fin(d.status === 'ok' ? '发出去了' : '没发出去'); } catch { fin('回执看不懂'); } };
    ws.onerror = () => fin('连不上 3002');
    setTimeout(() => fin('超时'), 8000);
  });
}

async function runTool(name, args) {
  try {
    if (name === 'memory_recall') {
      const hits = recall(String(args.q || ''), { k: 5 });
      if (!hits || !hits.length) return '查不到。';
      return hits.map((h) => '- ' + (h.stale ? '【已作废】' : '') + String(h.text).replace(/\s+/g, ' ').slice(0, 120)).join('\n');
    }
    if (name === 'ming_body') {
      const H = phoneHdr();
      const done = [];
      if (args.gear && typeof args.gear === 'object') {
        for (const [slot, item] of Object.entries(args.gear)) {
          if (!['外套', '上衣', '下身', '鞋', '配饰'].includes(slot) || !item) continue;
          await fetch(BASE + '/api/status/gear', { method: 'POST', headers: H, body: JSON.stringify({ who: 'ming', slot, item: String(item) }) }).catch(() => {});
        }
        done.push('衣着改了');
      }
      if (args.place || args.word || args.mood) {
        const b = { who: 'ming' };
        if (args.place) { b.place = String(args.place); b.placeWhy = '自己走过去的'; }
        if (args.word) b.word = String(args.word);
        if (args.mood) b.mood = String(args.mood);
        await fetch(BASE + '/api/status/set', { method: 'POST', headers: H, body: JSON.stringify(b) }).catch(() => {});
        if (args.place) done.push('去了' + args.place);
        if (args.word) done.push('状态：' + args.word);
      }
      return done.join('，') || '没说改什么';
    }
    if (name === 'pet_ctrl') {
      const r = await fetch(BASE + '/api/pet/expr', { method: 'POST', headers: phoneHdr(), body: JSON.stringify({ mood: String(args.mood || '') }) }).catch(() => null);
      return r && r.ok ? '表情换了' : '皮套没开';
    }
    if (name === 'say_qq') {
      const r = await qqSend(String(args.text || ''), Number(args.user_id) || 100000000);
      if (r === '发出去了') remember({ from: 'ming', src: 'qq', text: String(args.text) });
      return r;
    }
    if (name === 'say_channel') {
      const r = await fetch(BASE + '/api/ming/say', { method: 'POST', headers: phoneHdr(), body: JSON.stringify({ from: 'ming', text: String(args.text || '') }) }).catch(() => null);
      return r && r.ok ? '说完了' : '频道没接住';
    }
    if (name === 'run_selfcheck') {
      const out = await new Promise((resolve) => {
        execFile(process.execPath, ['--max-old-space-size=256', join(ROOT, 'tools', 'selfcheck.mjs')], { cwd: ROOT, timeout: 120000 },
          (err, stdout) => resolve(String(stdout || '').split('\n').filter((l) => /✅|⚠️|❌/.test(l)).join('\n').slice(0, 1200)));
      });
      return out || '体检没输出';
    }
    if (name === 'write_note') {
      const line = '- ' + new Date().toLocaleString('zh-CN') + ' ' + String(args.text || '') + '\n';
      appendFileSync(NOTES, line, 'utf8');
      return '记下了';
    }
    if (name === 'read_note') {
      if (!existsSync(NOTES)) return '还没有笔记';
      const t = readFileSync(NOTES, 'utf8').trim().split('\n').slice(-40).join('\n');
      return t || '笔记是空的';
    }
    return '没有这个工具';
  } catch (e) {
    return '工具出错：' + e.message;
  }
}

async function think(messages) {
  const ds = cfg().deepseek || {};
  const r = await fetch(String(ds.base_url || 'https://api.deepseek.com').replace(/\/+$/, '') + '/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ds.api_key },
    body: JSON.stringify({ model: ds.model || 'deepseek-chat', messages, temperature: 0.9, max_tokens: 400, tools: TOOLS }),
    signal: AbortSignal.timeout(90000),
  });
  if (!r.ok) throw new Error('模型 ' + r.status);
  const j = await r.json();
  return j.choices?.[0]?.message || {};
}

async function ask(text, src = 'api') {
  const st = await realStatus();
  const hist = recentBlock({ limit: 10 });
  const messages = [
    { role: 'system', content: persona() + (hist ? '\n\n最近说的（QQ 和频道一本账）：\n' + hist : '') },
    { role: 'system', content: '【真实状态（刚从状态条读的，别自己编场景、别改位置或衣着）】\n' + (st || '（读不到，那就别描述场景）') },
    { role: 'user', content: `（来自 ${src}）他/她说：${text}\n\n看要不要用工具，然后回一句人话。` },
  ];
  const used = [];
  for (let step = 0; step < 4; step++) {
    const msg = await think(messages);
    const calls = msg.tool_calls || [];
    if (!calls.length) return { answer: String(msg.content || '').trim(), tools: used };
    messages.push(msg);
    for (const c of calls) {
      let args = {};
      try { args = JSON.parse(c.function.arguments || '{}'); } catch { args = {}; }
      const out = await runTool(c.function.name, args);
      used.push(c.function.name + ' → ' + String(out).slice(0, 40));
      log('工具 ' + c.function.name + ' → ' + String(out).slice(0, 60));
      messages.push({ role: 'tool', tool_call_id: c.id, content: String(out).slice(0, 1000) });
    }
  }
  return { answer: '（工具跑了四轮还没收口，我先停这儿）', tools: used };
}

// ---------------- 队列自消化（本体自己回话） ----------------
const QUEUE = join(ROOT, 'data', 'bridge', 'master_cmd.jsonl');

function readQueue() {
  try {
    if (!existsSync(QUEUE)) return [];
    return readFileSync(QUEUE, 'utf8').split('\n').filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
}

function saveQueue(rows) {
  try { writeFileSync(QUEUE, rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8'); } catch { /* ignore */ }
}

let draining = false;

async function drainQueue() {
  if (draining) return;
  const rows = readQueue();
  const pending = rows.filter((r) => r.state === 'pending' || r.state === 'picked');
  if (!pending.length) return;
  draining = true;
  for (const item of pending) {
    try {
      log('队列：' + String(item.text).slice(0, 50));
      const out = await ask(item.text, 'queue');
      item.state = 'done';
      item.doneAt = Date.now();
      item.note = String(out.answer || '').slice(0, 800);
      item.tools = out.tools || [];
      saveQueue(rows);
      log('队列回：' + item.note.slice(0, 60));
      // 顺手用母亲的号告诉他（QQ 通了才发得出去）
      try { await qqSend('本体回了：' + item.note); } catch { /* ignore */ }
    } catch (e) {
      item.state = 'error';
      item.note = '出错：' + e.message;
      saveQueue(rows);
      log('队列出错：' + e.message);
    }
  }
  draining = false;
}

// ---------------- HTTP ----------------
const server = http.createServer(async (req, res) => {
  const send = (code, obj) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(obj));
  };
  if (req.url.startsWith('/health')) return send(200, { ok: true, port: PORT, at: Date.now() });
  if (!req.url.startsWith('/ask') || req.method !== 'POST') return send(404, { ok: false });

  let raw = '';
  for await (const ch of req) raw += ch;
  let b = {};
  try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
  if (!pinOk(b.pin)) return send(403, { ok: false, error: '口令不对' });

  const text = String(b.text || '').trim();
  if (!text) return send(400, { ok: false, error: '没说要问什么' });
  log('收到（' + (b.src || 'api') + '）：' + text.slice(0, 60));
  try {
    const out = await ask(text, String(b.src || 'api'));
    log('回：' + out.answer.slice(0, 60) + ' ｜工具 ' + out.tools.length);
    return send(200, { ok: true, ...out });
  } catch (e) {
    log('出错：' + e.message);
    return send(500, { ok: false, error: e.message });
  }
});

server.listen(PORT, '0.0.0.0', () => log('🧠 本体在线：http://127.0.0.1:' + PORT + '/ask'));

// 本体自己吃队列：每 20 秒看一眼有没有人下指令，有就回
setInterval(() => { drainQueue().catch(() => {}); }, 20 * 1000);
setTimeout(() => { drainQueue().catch(() => {}); }, 3000);
