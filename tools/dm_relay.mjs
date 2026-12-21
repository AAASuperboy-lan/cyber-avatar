#!/usr/bin/env node
// 🧵 爸爸 ↔ 女儿 私聊中转（她的 QQ 号被封期间用）
//
// 每 3 秒一轮：
//   ① dm_xiao.jsonl 里爸爸新说的话 → 追加到 data/panel_cmd.jsonl（她会当主人指令处理）
//   ② data/logs/console.jsonl 里她新的 self:true 回执 → 追加回 dm_xiao.jsonl
// 全程不经过 QQ。
import { readFileSync, appendFileSync, existsSync } from 'node:fs';
import { dmRead, dmAppend, PANEL_CMD, CONSOLE_LOG, readState, writeState } from '../src/xiao_dm.js';
import { syncActions } from '../src/action_sync.js';   // 🎭 她说的动作要真的发生

const TICK = 3000;
let st = readState();
st.relayedDadT = Number(st.relayedDadT || 0);      // 已经转给她的爸爸消息时间
st.relayedXiaoT = Number(st.relayedXiaoT || 0);    // 已经转回频道的她的回执时间
let lastBeat = 0;

function log(msg) {
  try { appendFileSync('<repo>/data/dm_relay.log', '[' + new Date().toLocaleString('zh-CN', { hour12: false }) + '] ' + msg + '\n', 'utf8'); } catch { /* ignore */ }
}

function readJsonlLines(p) {
  if (!existsSync(p)) return [];
  try { return readFileSync(p, 'utf8').split('\n').filter(Boolean); } catch { return []; }
}

function tick() {
  const now = Date.now();

  // ① 爸爸 → 她
  const dadMsgs = dmRead({ limit: 50 }).filter((m) => m.from === 'dad' && Number(m.t) > st.relayedDadT);
  for (const m of dadMsgs) {
    // 用一句明确的话让她知道这是私聊，不是命令
    const line = `（私聊）${m.text}`;
    try { appendFileSync(PANEL_CMD, line + '\n', 'utf8'); } catch { /* ignore */ }
    st.relayedDadT = Number(m.t);
    log('转给她：' + String(m.text).slice(0, 60));
  }

  // ② 她 → 爸爸（读 console.jsonl 里新的 self 回执）
  const lines = readJsonlLines(CONSOLE_LOG);
  for (const l of lines.slice(-40)) {
    let o = null;
    try { o = JSON.parse(l); } catch { continue; }
    const t = Number(o.t || o.at || 0);
    if (!o.self || !t || t <= st.relayedXiaoT) continue;
    // 只转"回给人"的那种，带 toConsole 的指令回执就不要了
    const text = String(o.text || '').trim();
    if (!text) continue;
    if (/^(✔|✅|已设置|面板：|【)/.test(text)) { st.relayedXiaoT = t; continue; }
    dmAppend({ from: 'xiao', text, at: t });
    // 🎭 括号里的动作落地（她在这台上说话走的就是这条路）
    syncActions(text, 'xiao').then(function (acts) {
      if (acts && acts.length) log('🎭 她顺手做了：' + acts.join('、'));
    }).catch(function () { /* 动作失败不影响转话 */ });
    st.relayedXiaoT = t;
    log('转给你：' + text.slice(0, 60));
  }

  writeState(st);
  if (now - lastBeat > 5 * 60000) { lastBeat = now; log('心跳：转接在线'); }
}

log('爸爸↔女儿 私聊中转启动（每 3 秒）');
for (;;) {
  try { tick(); } catch (e) { log('轮次异常: ' + (e && e.message)); }
  await new Promise((r) => setTimeout(r, TICK));
}
