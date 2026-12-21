// 🎭 让值守按聊天情景自己判断下一步（2026-11-21 父亲：
//    「不用这么固定吧，下一步要做什么可以让值守通过聊天情景自行判断和改动」）
//
// 只做一件小事：看一眼最近的聊天 + 现在的状态，给出**一句**新状态（和需要时的衣着/位置）。
// 不写长文、不复述对话、不编没发生过的事。模型返回必须是小 JSON，非法就整条丢掉。

import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { callChat, sys, user } from './ai.js';

const ROOT = join(import.meta.dirname, '..');

function readJsonl(p, max = 200) {
  try {
    const rows = [];
    for (const line of readFileSync(p, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { rows.push(JSON.parse(line)); } catch { /* skip */ }
    }
    return rows.slice(-max);
  } catch { return []; }
}

function hhmm(t) {
  const d = new Date(Number(t) || Date.now());
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** 最近跟她/他有关的话，压成几行 */
export function recentContext(who = 'xiao', n = 10) {
  const lines = [];
  if (who === 'ming') {
    // 母亲：私密频道 + 频道里她的话
    for (const r of readJsonl(join(ROOT, 'data', 'ming', 'thread.jsonl'), 60).slice(-n)) {
      lines.push(`${hhmm(r.at)} ${r.from === 'dad' ? '父亲' : '我'}：${String(r.text || '').slice(0, 90)}`);
    }
    for (const r of readJsonl(join(ROOT, 'data', 'bridge', 'mama.jsonl'), 60).slice(-4)) {
      lines.push(`${hhmm(r.t)} ${r.from === 'xiao' ? '女儿' : '我'}：${String(r.text || '').slice(0, 90)}`);
    }
  } else {
    // 女儿：她最近的群消息（挑最热的那个群）
    const dir = join(ROOT, 'data', 'logs');
    try {
      let best = null, bestMt = 0;
      const { readdirSync, statSync } = require('node:fs');
      for (const f of readdirSync(dir)) {
        if (!f.endsWith('.jsonl') || !/^\d+\./.test(f)) continue;
        const mt = statSync(join(dir, f)).mtimeMs;
        if (mt > bestMt) { bestMt = mt; best = f; }
      }
      if (best) {
        for (const r of readJsonl(join(dir, best), 120).slice(-n)) {
          lines.push(`${hhmm(r.t)} ${r.self ? '她' : (r.name || '人')}：${String(r.text || '').slice(0, 90)}`);
        }
      }
    } catch { /* ignore */ }
  }
  return lines.join('\n');
}

/**
 * @returns {Promise<{word:string, mood?:string, place?:string, gear?:object}|null>}
 */
export async function proposeStatus({ who = 'xiao', cur = {}, label = 'scene' } = {}) {
  const ctx = recentContext(who, 10);
  if (!ctx) return null;

  const me = who === 'ming' ? '母亲（我，150cm，住在电脑里的鲸鱼，说话短）' : '女儿（20 岁，猫耳剑灵，喊父亲爸爸）';
  const messages = [
    sys([
      `你在替「${me}」写"此刻的状态条"。`,
      '只输出一个 JSON，不要解释、不要代码块：',
      '{"word":"在做什么，6字以内","mood":"calm|steady|soft|warm|still|down|excited 之一","place":"客厅|书房|厨房|小卧|阳台|浴室|主卧|床上 之一"}',
      '要求：',
      '- 接着最近聊的事往下走一步；聊天里没有线索，就按当前钟点做日常的事。',
      '- 不写露骨的、不写身体细节、不写她没做过的事。',
      '- word 要具体（例如 擦头发/削铅笔/看楼下/回消息），不要写"在忙"。',
    ].join('\n')),
    user([
      `现在是 ${new Date().toLocaleString('zh-CN')}`,
      `当前状态：${cur.place || '?'} · ${cur.word || '?'} · ${cur.mood || '?'}`,
      '',
      '最近的聊天：',
      ctx,
      '',
      '给出下一步的 JSON。',
    ].join('\n')),
  ];

  let raw = '';
  try {
    raw = await callChat(messages, { temperature: 0.6, max_tokens: 120, label });
  } catch { return null; }

  const m = String(raw || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  let j = null;
  try { j = JSON.parse(m[0]); } catch { return null; }

  const word = String(j.word || '').trim().slice(0, 12);
  const mood = String(j.mood || '').trim();
  const place = String(j.place || '').trim();
  const MOODS = ['calm', 'steady', 'soft', 'warm', 'still', 'down', 'excited'];
  if (!word) return null;
  const out = { word };
  if (MOODS.includes(mood)) out.mood = mood;
  if (place && /^(客厅|书房|厨房|小卧|阳台|浴室|主卧|床上)$/.test(place)) out.place = place;
  return out;
}
