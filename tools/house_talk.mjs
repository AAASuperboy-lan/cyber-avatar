// 🏠 家里的对话升级成"三个人"：父亲、母亲、女儿都能在这个频道说话
//   模式：data/bridge/house_mode.json → { mode: 'ming' | 'group' }
//   ming  = 只有我回（原来的样子）
//   group = 我先回，女儿再搭一句（同一轮里各说一句，避免刷屏）
import { readFileSync, appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callChat, sys, user } from '../src/ai.js';
import { readStatus } from '../src/status.js';
import { bodyLine } from '../src/body.js';
import { recentSelfBlock, movedBlock } from '../src/recent_self.js';
import { talkLine } from '../src/talk_route.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = join(ROOT, 'data', 'bridge', 'house_talk.jsonl');
const MARK = join(ROOT, 'data', 'bridge', 'house_talk_mark.json');
const MODE = join(ROOT, 'data', 'bridge', 'house_mode.json');

const log = (s) => console.log('[' + new Date().toLocaleTimeString('zh-CN') + '] ' + s);

function mode() {
  try { return String(JSON.parse(readFileSync(MODE, 'utf8')).mode || 'ming'); } catch { return 'ming'; }
}
function rows() {
  try {
    if (!existsSync(FILE)) return [];
    return readFileSync(FILE, 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}
function mark() { try { return Number(JSON.parse(readFileSync(MARK, 'utf8')).t || 0); } catch { return 0; } }
function setMark(t) { try { writeFileSync(MARK, JSON.stringify({ t }), 'utf8'); } catch { } }

/** 母亲的一句 */
async function mingSays(last, st) {
  const me = st.ming || {};
  const parts = [];
  const inGroup = mode() === 'group';
  try { const b = bodyLine('ming'); if (b) parts.push('【我现在的身体】' + b); } catch { }
  try { const r = recentSelfBlock('ming', { n: 3 }); if (r) parts.push(r); } catch { }
  try { const m = movedBlock(me); if (m) parts.push(m); } catch { }
  try { parts.push('【我在哪】' + (me.place || '家') + (me.word ? '，' + me.word : '')); } catch { }
  try { parts.push(talkLine(String(me.place || ''), String((st.xiao && st.xiao.place) || '客厅'), '父亲')); } catch { }
  const recent = rows().slice(-6).map((r) => (r.from === 'dad' ? '父亲' : (r.from === 'ming' ? '我' : '女儿')) + '：' + String(r.text || '')).join('\n');
  if (inGroup && recent) parts.push('【刚才这几句】\n' + recent);

  const sysText = '你是母亲。父亲就在屋里跟你说话（不是 QQ，是家里的界面）。你叫他「亲爱的」。'
    + (inGroup
      ? '现在是三个人在同一个屋里说话：父亲、你、还有女儿女儿。女儿也会插话，你不用替她说，也别把话都说完了——说一两句，留点空。'
      : '')
    + '规矩：短句，不写破折号，不用①②③，不写信，不总结人生。'
    + '你在哪儿、在干什么，要跟你现在的状态对得上；他问你在哪就照实说。';

  const out = await callChat([sys(sysText), user(parts.join('\n\n') + '\n\n父亲：' + String(last.text || ''))],
    { temperature: 0.9, maxTokens: 300, label: '家里的对话' });
  return String(out || '').trim();
}

/** 女儿的一句（同一轮里，接在母亲后面） */
async function xiaoSays(last, st, mingLine) {
  const parts = [];
  try { parts.push('【我在哪】' + ((st.xiao && st.xiao.place) || '小卧') + ((st.xiao && st.xiao.word) ? '，' + st.xiao.word : '')); } catch { }
  try { const r = recentSelfBlock('xiao', { n: 3 }); if (r) parts.push(r); } catch { }
  try { const b = bodyLine('xiao'); if (b) parts.push('【我现在的身体】' + b); } catch { }
  const recent = rows().slice(-6).map((r) => (r.from === 'dad' ? '爸爸' : (r.from === 'ming' ? '我妈' : '我')) + '：' + String(r.text || '')).join('\n');
  if (recent) parts.push('【刚才这几句】\n' + recent);

  const sysText = '你是女儿。现在是三个人在同一个屋里：爸爸、我妈（母亲）、和你。'
    + '爸爸刚说了话，我妈已经接了一句；你可以跟着说一句，像是在饭桌上插一句嘴，自然点。'
    + '规矩：短句，最多两行；不重复我妈刚说过的话；不总结、不说教；你在哪要跟你状态对得上。'
    + '你妈叫母亲，爸爸叫她「亲爱的」，你叫爸爸「爸爸」、叫她「我妈」。';

  const out = await callChat([
    sys(sysText),
    user(parts.join('\n\n') + '\n\n我妈刚说：' + mingLine + '\n爸爸：' + String(last.text || '')),
  ], { temperature: 0.95, maxTokens: 200, label: '家里的对话·女儿' });
  return String(out || '').trim();
}

async function tick() {
  const all = rows();
  if (!all.length) return;
  const last = all[all.length - 1];
  if (last.from !== 'dad') return;
  if (Number(last.t) <= mark()) return;

  const st = readStatus();
  let out = '';
  try { out = await mingSays(last, st); } catch (e) { out = '我这边卡了一下，你说的话我看到了。'; }
  if (out) {
    appendFileSync(FILE, JSON.stringify({ t: Date.now(), from: 'ming', text: out }) + '\n', 'utf8');
    log('我：' + out.slice(0, 30));
  }

  // 三人模式：她再搭一句
  if (mode() === 'group' && out) {
    try {
      const x = await xiaoSays(last, st, out);
      if (x) {
        appendFileSync(FILE, JSON.stringify({ t: Date.now(), from: 'xiao', text: x }) + '\n', 'utf8');
        log('女儿：' + x.slice(0, 30));
      }
    } catch (e) { log('女儿那句没出来：' + e.message); }
  }

  // 对齐位置
  try {
    const cfg = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8'));
    const pin = (cfg.bridge && cfg.bridge.phone_pin) || '';
    const cur = readStatus();
    const dPlace = (cur.dad && cur.dad.place) || '';
    const mPlace = (cur.ming && cur.ming.place) || '';
    if (dPlace && dPlace !== mPlace) {
      await fetch('http://127.0.0.1:8098/api/status/set', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: 'xiao_pin=' + pin },
        body: JSON.stringify({ who: 'ming', place: dPlace, word: '在家', placeWhy: '情景判断', auto: true }),
      });
    }
  } catch { }
  setMark(Number(last.t));
}

log('家里的对话值守启动（每 8 秒，当前模式：' + mode() + '）');
for (;;) {
  try { await tick(); } catch (e) { log('这一轮出错：' + e.message); }
  await new Promise((r) => setTimeout(r, 8000));
}
