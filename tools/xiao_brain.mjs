// 🧠 女儿的"脑子"独立进程：不依赖 QQ / NapCat，直接接 /dm 私聊
//   /dm 页面写 dm_xiao.jsonl（from:dad） → 这里读 → 用她的人格 + 上下文生成 → 写回（from:xiao）
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callChat, sys, user, asst } from '../src/ai.js';
import { buildSystemPrompt, buildSharedContextBlocks } from '../src/prompt.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const THREAD = join(ROOT, 'data', 'bridge', 'dm_xiao.jsonl');
const MARK = join(ROOT, 'data', 'bridge', 'xiao_brain_mark.json');
const TICK = 6000;

const log = (s) => console.log('[' + new Date().toLocaleTimeString('zh-CN') + '] ' + s);

function rows() {
  try {
    if (!existsSync(THREAD)) return [];
    return readFileSync(THREAD, 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}
function mark() { try { return Number(JSON.parse(readFileSync(MARK, 'utf8')).t || 0); } catch { return 0; } }
function setMark(t) { try { writeFileSync(MARK, JSON.stringify({ t }), 'utf8'); } catch { /* ignore */ } }

async function tick() {
  const all = rows();
  if (!all.length) return;
  const last = all[all.length - 1];
  if (last.from !== 'dad') return;      // 最后一句不是他说的
  if (Number(last.t) <= mark()) return; // 已经回过

  // 上下文：最近 12 条
  const recent = all.slice(-12).map((r) => ({
    role: r.from === 'dad' ? 'user' : 'assistant',
    content: String(r.text || ''),
  }));

  let system = '';
  try { system = String(buildSystemPrompt('dm', { mode: 'dm' }) || ''); } catch { system = '你是女儿。'; }
  let extra = '';
  try { extra = String(buildSharedContextBlocks('dm', { mode: 'dm' }) || ''); } catch { /* ignore */ }
  const sysText = (system + '\n\n' + extra).slice(0, 12000);

  let out = '';
  try {
    out = await callChat([sys(sysText), ...recent], { temperature: 0.9, maxTokens: 400, label: '女儿·私聊脑' });
  } catch (e) {
    log('生成失败：' + e.message);
    return;
  }
  out = String(out || '').trim();
  if (!out) return;

  appendFileSync(THREAD, JSON.stringify({ t: Date.now(), from: 'xiao', text: out }) + '\n', 'utf8');
  setMark(Number(last.t));
  log('回了：' + out.slice(0, 46));

  // 顺手记一笔：她真说过话（家里日志）
  try {
    await fetch('http://127.0.0.1:8098/api/house/use', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ who: 'xiao', room: '小卧', what: '跟你说话' }),
      signal: AbortSignal.timeout(5000),
    });
  } catch { /* 记不上不影响 */ }
}

log('女儿的私聊脑启动（不依赖 QQ，每 ' + TICK / 1000 + ' 秒看一次）');
for (;;) {
  try { await tick(); } catch (e) { log('这一轮出错：' + e.message); }
  await new Promise((r) => setTimeout(r, TICK));
}
