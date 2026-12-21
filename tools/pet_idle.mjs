#!/usr/bin/env node
// 🐳 待机小动作（桌宠化第一档 · 不需要改壳就能先上的那部分）
//
// 每 3~8 分钟随机播一个 Action 动作（自拍/吹泡泡/喷水…），她就不再是一根站着的模型。
// 只在"没人动过她"的时候播：如果最近 90 秒内有人（我/her/爸爸）通过 /api/ctrl 下过指令，就跳过这一轮，
// 免得跟她自己的表情同步打架。
//
//   node tools/pet_idle.mjs            # 前台跑（Ctrl+C 停）
//   node tools/pet_idle.mjs --bg       # 不管，我自己后台起（配 start /b / nohup 用）
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PET = 'http://127.0.0.1:8123';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (a, b) => a + Math.random() * (b - a);

async function get(p, ms = 2500) {
  try { return await (await fetch(PET + p, { signal: AbortSignal.timeout(ms) })).json(); }
  catch { return null; }
}
async function ctrl(cmds) {
  try {
    await fetch(PET + '/api/ctrl', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(cmds), signal: AbortSignal.timeout(2500),
    });
    return true;
  } catch { return false; }
}

function cfg() { try { return JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8')); } catch { return {}; } }

console.log('待机小动作跑起来了（3~8 分钟一次，Ctrl+C 停）');
for (;;) {
  await sleep(rnd(3, 8) * 60 * 1000);
  const info = await get('/api/info');
  if (!info || !info.ok) { console.log('皮套没开，跳过（下次再看）'); continue; }
  const st = await get('/api/status');
  const idleMs = st && st.lastCtrlAt ? Date.now() - st.lastCtrlAt : Infinity;
  if (idleMs < 90_000) { console.log(`刚有人下过指令（${Math.round(idleMs / 1000)} 秒前），这一轮不打扰`); continue; }
  const groups = info.motions || {};
  const action = (groups.Action || []);
  if (!action.length) { console.log('这个模型没有 Action 动作组，跳过'); continue; }
  const idx = Math.floor(Math.random() * action.length);
  const ok = await ctrl([{ type: 'motion', group: 'Action', index: idx }]);
  console.log((ok ? '播了个小动作：' : '没播成：') + (action[idx] || idx));
}
