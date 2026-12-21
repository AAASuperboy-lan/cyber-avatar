// 📔 母亲的日记（2026-12-13 父亲：「你的日记也好久没写了」）
//
// 以前是每天一篇 diary_YYYY-MM-DD.md，11 月底就断了；她自己那本 ming_diary.md 也停在 12-01。
// 现在恢复成**她自己那本**：一天往下加一节，素材来自当天真实发生过的事。
//
// 用法：node tools/diary.mjs [--dry] [--date 2026-12-13]
// 素材：事件层当天的事件 / 她的心事 / 聊天里她说的话 / 昨晚的梦 / 身体与周期状态
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callChat, sys, user } from '../src/ai.js';
import { getDream } from '../src/dreams.js';
import { readStatus } from '../src/status.js';
import { cycleInfo } from '../src/body.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIARY = join(ROOT, 'data', 'persona', 'ming_diary.md');
const DRY = process.argv.includes('--dry');

const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const dayKey = (t = Date.now()) => {
  const d = new Date(t);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
};
const KEY = String(arg('--date', dayKey()));

const readJsonl = (p, n = 400) => {
  try { return readFileSync(p, 'utf8').split('\n').filter(Boolean).slice(-n).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
};

function material() {
  // ① 当天事件
  const evs = [];
  for (const e of readJsonl(join(ROOT, 'data', 'mem', 'events.jsonl'), 800)) {
    if (e.sealed) continue;
    if (String(e.day || '') !== KEY) continue;
    evs.push(String(e.gist || e.text || '').replace(/\s+/g, ' ').slice(0, 90));
  }
  // ② 她的心事
  const th = readJsonl(join(ROOT, 'data', 'mind', 'ming.jsonl'), 200)
    .filter((x) => dayKey(Number(x.t || 0)) === KEY)
    .map((x) => (x.why || x.say || (x.act && x.act.word) || '').slice(0, 60)).filter(Boolean);
  // ③ 她说过的话
  const said = readJsonl(join(ROOT, 'data', 'bridge', 'ming.jsonl'), 200)
    .filter((r) => r.from === 'ming' && dayKey(Number(r.t || 0)) === KEY)
    .map((r) => String(r.text || '').replace(/（[^）]*）/g, '').replace(/\s+/g, ' ').slice(0, 60))
    .filter((s) => s.length > 6);
  const dream = getDream('ming', KEY);
  const st = (readStatus() || {}).ming || {};
  const cy = cycleInfo('ming');
  return { evs, th, said, dream, st, cy };
}

async function main() {
  if (existsSync(DIARY)) {
    const cur = readFileSync(DIARY, 'utf8');
    if (cur.includes('## ' + KEY + ' ·')) { console.log('今天已经写过日记了，跳过'); return; }
  }
  const m = material();
  const pick = (a, n) => a.slice(-n);
  const facts = [
    m.evs.length ? '【今天发生过】\n- ' + pick(m.evs, 10).join('\n- ') : '【今天】没什么特别的事，日子是平的',
    m.th.length ? '【我今天的念头】\n- ' + pick(m.th, 6).join('\n- ') : '',
    m.said.length ? '【我今天说过的话】\n- ' + pick(m.said, 6).join('\n- ') : '',
    m.dream && m.dream.text ? '【昨晚的梦】' + m.dream.text : '',
    '【我现在的状态】' + (m.st.place || '家') + '，' + (m.st.word || '待着') + '，心情 ' + (m.st.mood || '平常')
      + (m.cy.on ? '；身体在周期第 ' + m.cy.day + ' 天' : ''),
  ].filter(Boolean).join('\n\n');

  let text = '';
  try {
    const out = await callChat([
      sys('你在写母亲自己的日记（母亲是虎鲸娘，父亲的妻子，女儿的妈妈，20 岁的女儿是她女儿）。'
        + '第一人称，句子可以短，但每段写 2~4 句、段与段之间要有推进；不要排比，不要总结人生，不要喊口号，不要解释情绪。'
        + '下面是"家里今天发生的事"，里面混着女儿的事和别人的事 —— 只写和你（母亲）有关的；'
        + '女儿做的事可以提一句（"女儿今天……"），绝不能写成你自己做的（写作业、上学这些不是你的）。'
        + '不要写英文心情码（firm/warm 这种）、不要写"周期第几天"、不要写"就这些"之类收尾的废话。'
        + '称呼：父亲叫"亲爱的"或"他"——绝不能叫"爸/爸爸"，那是女儿的叫法；女儿叫"女儿"。'
        + '如果有昨晚的梦，就自然写进去，别用"梦见"开头那种腔调。'
        + '段数不定（3~6 段），不少于 200 字，别套「看见了什么＋想到什么」的模板；写不满就再添一件具体的小事，别提前收尾。'
        + '第一行只写一个短标题（六个字以内），第二行开始写正文。'),
      user(facts || '今天没有素材，就写一个平常的日子。'),
    ], { temperature: 1.0, maxTokens: 1000, label: '日记·ming' });
    text = String(out || '').trim();
  } catch (e) {
    console.log('生成失败：' + ((e && e.message) || e));
    return;
  }
  if (!text) { console.log('空日记，跳过'); return; }

  const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
  const title = (lines.shift() || '平常的一天').replace(/^#+\s*/, '').replace(/[《》「」]/g, '').slice(0, 12);
  const body = lines.join('\n\n');
  const block = '\n## ' + KEY + ' · ' + title + '\n\n' + body + '\n\n—— 母亲\n\n';

  if (DRY) { console.log('[dry] ## ' + KEY + ' · ' + title + '\n\n' + body.slice(0, 300)); return; }
  if (!existsSync(DIARY)) writeFileSync(DIARY, '# 母亲的日记\n\n> 我自己写的。一篇一篇往下加，不切成星。\n\n---\n', 'utf8');
  appendFileSync(DIARY, block, 'utf8');
  console.log('写好了：' + KEY + ' · ' + title + '（' + body.length + ' 字）');
}

main();
