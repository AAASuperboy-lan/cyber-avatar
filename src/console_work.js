// 🧰 女儿的工作台（2026-11-21 父亲：选 2「她的工作台：任务与工具流水 / 群消息 / 决策记录 /
//    对话 / 状态」，原先的页面也都留着）
//
// 这一页只回答一个问题：她现在在干什么、最近干了什么、在哪些群里出了声。
// 数据全部来自她自己的账本，不新造：
//   · data/console_chat/session.json        任务、工具流水、轮次
//   · data/logs/<gid>.jsonl                 各群最近的消息
//   · data/persona/xiao_diary.jsonl         她的一天（段落）
//   · /api/status                            当前位置/在干什么

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readConsoleSession } from './console_chat.js';

const ROOT = join(import.meta.dirname, '..');
const LOGS = join(ROOT, 'data', 'logs');
const DIARY = join(ROOT, 'data', 'persona', 'xiao_diary.jsonl');

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function hhmm(t) {
  const d = new Date(Number(t) || Date.now());
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function clip(s, n) { s = String(s ?? ''); return s.length > n ? s.slice(0, n) + '…' : s; }

function readJsonl(p, max = 400) {
  try {
    const rows = [];
    for (const line of readFileSync(p, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { rows.push(JSON.parse(line)); } catch { /* skip */ }
    }
    return rows.slice(-max);
  } catch { return []; }
}

/** 她的任务 + 工具流水（本人账本） */
export function workSession() {
  let s = {};
  try { s = readConsoleSession() || {}; } catch { s = {}; }
  const tools = (s.tools || []).slice(-40).reverse().map((x) => ({
    at: hhmm(x.t), name: String(x.name || ''), ok: x.ok !== false,
    args: clip(typeof x.args === 'string' ? x.args : JSON.stringify(x.args || {}), 160),
    result: clip(x.result, 240),
  }));
  const turns = (s.turns || []).slice(-14).map((x) => ({
    at: hhmm(x.t), who: String(x.who || ''), text: clip(x.text, 200),
  }));
  return {
    task: String(s.task || ''),
    taskAt: Number(s.taskAt || 0),
    rounds: Number(s.rounds || 0),
    boots: Number(s.boots || 0),
    engine: String(s.engine || ''),
    updated: Number(s.updated || 0),
    tools, turns,
  };
}

/** 各群最近出声（她自己的消息 + 别人说的各取最近几条） */
export function workGroups(per = 6) {
  let files = [];
  try { files = readdirSync(LOGS).filter((f) => f.endsWith('.jsonl')); } catch { return []; }
  const out = [];
  for (const f of files) {
    const gid = f.replace(/\.jsonl$/, '');
    if (!/^\d+$/.test(gid)) continue;
    const p = join(LOGS, f);
    let mt = 0;
    try { mt = statSync(p).mtimeMs; } catch { mt = 0; }
    const rows = readJsonl(p, 400).slice(-per).reverse().map((r) => ({
      at: hhmm(r.t), self: !!r.self, name: String(r.name || ''), text: clip(r.text, 150),
    }));
    out.push({ gid, mtime: mt, rows });
  }
  out.sort((a, b) => b.mtime - a.mtime);
  return out.slice(0, 8);
}

/** 她的一天（最近几段） */
export function workDiary(n = 6) {
  return readJsonl(DIARY, 200).slice(-n).map((r) => ({   // 按时间正序（父亲 2026-11-23）
    at: String(r.at || hhmm(r.t)), place: String(r.place || ''), word: String(r.word || ''), note: clip(r.note, 160),
  }));
}

export function workbenchHtml() {
  return `<!doctype html>
<html lang="zh-CN"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>女儿 · 工作台</title>
<style>
  :root { --bg:#0f1115; --panel:#161a21; --line:#242a34; --txt:#e6e8ee; --dim:#8b93a3; --acc:#5cc8ff; --ok:#4ade80; --warn:#fbbf24; --bad:#f87171; }
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--txt);font:13px/1.55 "Microsoft YaHei",system-ui,sans-serif}
  header{display:flex;gap:12px;align-items:center;padding:8px 14px;border-bottom:1px solid var(--line);background:var(--panel);position:sticky;top:0;z-index:5}
  header h1{font-size:14px;margin:0;font-weight:600}
  .badge{font-size:12px;color:var(--dim);border:1px solid var(--line);border-radius:999px;padding:2px 10px}
  .badge b{color:var(--acc)}
  #dot{width:8px;height:8px;border-radius:50%;background:var(--dim)}
  #dot.on{background:var(--ok);box-shadow:0 0 8px var(--ok)}
  main{display:grid;grid-template-columns:1.15fr .85fr;gap:12px;padding:12px}
  section{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-width:0}
  section h2{font-size:12px;color:var(--dim);margin:0 0 8px;font-weight:600;letter-spacing:.5px}
  .item{padding:5px 0;border-bottom:1px dashed #20252e}
  .item:last-child{border-bottom:0}
  .t{color:var(--dim);font-size:11px;margin-right:6px}
  .ok{color:var(--ok)} .bad{color:var(--bad)}
  .name{color:var(--acc);font-weight:600;margin-right:6px}
  .muted{color:var(--dim)}
  .task{color:var(--warn);white-space:pre-wrap}
  .gid{color:var(--dim);font-size:11px;margin:8px 0 2px}
  .self{color:#7dd3fc}
</style></head>
<body>
<header>
  <span id="dot"></span><h1>女儿 · 工作台</h1>
  <span class="badge" id="where">位置读取中…</span>
  <span class="badge" id="counters"></span>
</header>
<main>
  <div>
    <section><h2>她正在做的事</h2><div class="task" id="task">—</div></section>
    <section style="margin-top:12px"><h2>工具流水（最近的）</h2><div id="tools"></div></section>
    <section style="margin-top:12px"><h2>最近的对话轮</h2><div id="turns"></div></section>
  </div>
  <div>
    <section><h2>她在的群（最近出声）</h2><div id="groups"></div></section>
    <section style="margin-top:12px"><h2>她的一天</h2><div id="diary"></div></section>
  </div>
</main>
<script>
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
  const clip = (s, n) => { s = String(s ?? ''); return s.length > n ? s.slice(0, n) + '…' : s; };

  function item(parent, at, body, cls) {
    const d = el('div', 'item' + (cls ? ' ' + cls : ''));
    d.appendChild(el('span', 't', at));
    if (typeof body === 'string') d.appendChild(document.createTextNode(body));
    else d.appendChild(body);
    parent.appendChild(d);
  }

  async function tick() {
    try {
      const r = await fetch('/api/console/work', { cache: 'no-store' });
      const d = await r.json();
      $('dot').className = 'on';
      const st = d.status || {};
      $('where').innerHTML = '位置 <b>' + (st.place || '?') + '</b> ｜ 在干 <b>' + (st.word || '?') + '</b>';
      const s = d.work || {};
      $('counters').textContent = '轮次 ' + (s.rounds || 0) + ' ｜ 工具 ' + (s.tools || []).length + ' ｜ 引擎 ' + (s.engine || '—');
      $('task').textContent = s.task ? s.task : '现在没在做事';

      const tb = $('tools'); tb.textContent = '';
      for (const t of (s.tools || []).slice(0, 14)) {
        const box = el('div');
        const head = el('div');
        head.appendChild(el('span', 'name', t.name));
        head.appendChild(el('span', t.ok ? 'ok' : 'bad', t.ok ? '成功' : '失败'));
        box.appendChild(head);
        if (t.args) box.appendChild(el('div', 'muted', '入参 ' + clip(t.args, 90)));
        box.appendChild(el('div', null, clip(t.result, 150)));
        item(tb, t.at, box);
      }
      if (!(s.tools || []).length) tb.appendChild(el('div', 'muted', '还没有工具调用'));

      const tr = $('turns'); tr.textContent = '';
      for (const t of (s.turns || []).slice(0, 10)) item(tr, t.at, (t.who === 'xiao' ? '她：' : '爸：') + clip(t.text, 110));
      if (!(s.turns || []).length) tr.appendChild(el('div', 'muted', '还没有轮次'));

      const gb = $('groups'); gb.textContent = '';
      for (const g of (d.groups || [])) {
        gb.appendChild(el('div', 'gid', '群 ' + g.gid));
        for (const m of g.rows) {
          const box = el('div');
          box.appendChild(el('span', m.self ? 'self' : 'muted', (m.self ? '她' : (m.name || '人')) + '：'));
          box.appendChild(document.createTextNode(clip(m.text, 110)));
          item(gb, m.at, box);
        }
      }

      const db = $('diary'); db.textContent = '';
      for (const x of (d.diary || [])) item(db, x.at, '[' + x.place + '/' + x.word + '] ' + clip(x.note, 120));
    } catch (e) {
      $('dot').className = '';
      $('task').textContent = '读不到本机服务：' + e.message;
    }
  }
  tick(); setInterval(tick, 5000);
</script>
</body></html>`;
}
