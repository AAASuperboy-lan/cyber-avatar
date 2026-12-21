// 👤 按人检索（2026-11-16 父亲：某人说"巧克力蛋糕"，她该顺着这个人找到几天前那件事）
//
// 跟 recall() 的区别：
//   recall()      字面像不像（无主体）
//   recallPerson  先认人（QQ号 / 昵称）→ 拿这个人的档案与旧事 → 再叠话题
//
// 用法：
//   import { recallPerson } from './starmap_person.js';
//   const block = recallPerson({ uid: '1726845332', name: '道法', q: '巧克力蛋糕', k: 6 });
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'starmap');
const cache = new Map();

function load(name) {
  if (cache.has(name)) return cache.get(name);
  const p = join(DIR, name + '.json');
  let g = null;
  try { if (existsSync(p)) g = JSON.parse(readFileSync(p, 'utf8')); } catch { g = null; }
  cache.set(name, g);
  setTimeout(() => cache.delete(name), 60 * 1000);
  return g;
}

function allNodes() {
  const out = [];
  for (const name of ['memory', 'chat']) {
    const g = load(name);
    if (g && Array.isArray(g.nodes)) for (const n of g.nodes) out.push({ ...n, from: name });
  }
  return out;
}

function grams(s) {
  const m = new Set();
  const t = String(s || '').replace(/\s+/g, '');
  for (let i = 0; i < t.length - 1; i++) m.add(t.slice(i, i + 2));
  return m;
}

function overlap(a, b) {
  if (!a.size || !b.size) return 0;
  let hit = 0;
  for (const g of a) if (b.has(g)) hit++;
  return hit / Math.min(a.size, b.size);
}

/** 这个人的"身份键"：QQ 号和他的名字，用来认人 */
function identityKeys({ uid, name }) {
  const keys = [];
  if (uid) keys.push(String(uid));
  if (name && String(name).trim().length >= 2) keys.push(String(name).trim());
  return keys;
}

/**
 * 按人检索
 * @param {{uid?:string, name?:string, q?:string, k?:number, days?:number}} p
 * @returns {string} 给提示词用的一段话（空串表示没找到）
 */
export function recallPerson({ uid = '', name = '', q = '', k = 6, days = 0 } = {}) {
  const keys = identityKeys({ uid, name });
  if (!keys.length) return '';
  const nodes = allNodes();
  const qGrams = grams(q);
  const since = days ? Date.now() - days * 86400 * 1000 : 0;

  // ① 这个人的档案（person_index / person 里带他 QQ 或名字的）
  const profile = [];
  for (const n of nodes) {
    const t = String(n.text);
    if (!keys.some((key) => t.includes(key))) continue;
    if (n.kind === 'person_index') profile.push(n);
  }

  // ② 关于他的事（提到他 + 跟话题沾边，或最近的对他的印象）
  const events = [];
  for (const n of nodes) {
    const t = String(n.text);
    if (!keys.some((key) => t.includes(key))) continue;
    if (since && Number(n.t || 0) < since) continue;
    const sc = qGrams.size ? overlap(qGrams, grams(t)) : 0;
    events.push({ n, sc, t: Number(n.t || 0) });
  }

  // ③ 话题本身（不一定带他名字，但内容相关：比如"巧克力蛋糕"）
  const topic = [];
  if (qGrams.size) {
    for (const n of nodes) {
      if (since && Number(n.t || 0) < since) continue;
      const sc = overlap(qGrams, grams(n.text));
      if (sc >= 0.35) topic.push({ n, sc, t: Number(n.t || 0) });
    }
  }

  const fmt = (x) => {
    const node = x && x.n ? x.n : x;
    const d = (x && x.t) ? new Date(x.t).toLocaleString('zh-CN', { hour12: false }).slice(0, 16) : '';
    return '- ' + (d ? d + ' ｜ ' : '') + String(node.text).replace(/\s+/g, ' ').slice(0, 130);
  };

  // 排序：先按字面重合，再按时间新
  events.sort((a, b) => (b.sc - a.sc) || (b.t - a.t));
  topic.sort((a, b) => (b.sc - a.sc) || (b.t - a.t));

  // 🔁 找人不行就找事，再顺着事找人（父亲 2026-11-16：先认人，认不出就走这条路）
  if (!profile.length && !events.length && q.trim()) {
    const byEvent = recallByEvent({ q, k });
    if (byEvent) return byEvent;   // 走这条路时就别再把【跟这件事有关的】重复贴一遍
  }

  const out = [];
  if (profile.length) out.push('【这个人】\n' + profile.slice(0, 2).map(fmt).join('\n'));
  if (events.length) out.push('【他以前的事】\n' + events.slice(0, k).map(fmt).join('\n'));
  if (topic.length) out.push('【跟这件事有关的】\n' + topic.slice(0, Math.max(2, Math.floor(k / 2))).map(fmt).join('\n'));
  return out.join('\n\n');
}

/** 从一段文本里认出人：QQ 号 + 昵称 */
function peopleIn(text) {
  const t = String(text || '');
  const found = [];
  // 「昵称（QQ 123456789）」
  for (const m of t.matchAll(/([\u4e00-\u9fa5A-Za-z0-9_\-.]{1,20})\s*[（(]\s*QQ\s*(\d{5,12})\s*[)）]/g)) {
    found.push({ name: m[1].trim(), uid: m[2] });
  }
  // 单独的 5 位以上数字，当 QQ 号
  for (const m of t.matchAll(/(?<!\d)(\d{5,12})(?!\d)/g)) found.push({ name: '', uid: m[1] });
  return found;
}

/**
 * 🔎 按事检索：找到那几天的事 → 再反推涉及的人
 * @returns {string} 一段话（空串表示没找到）
 */
export function recallByEvent({ q = '', k = 6, days = 0 } = {}) {
  const qGrams = grams(q);
  if (!qGrams.size) return '';
  const nodes = allNodes();
  const since = days ? Date.now() - days * 86400 * 1000 : 0;

  const hits = [];
  // 关键词：把问句按标点/空格切开，两个字以上的算关键词（"建群 群号" → 建群 / 群号）
  const kws = String(q).split(/[\s，,。？?！!、；;：:]+/).filter((w) => w.length >= 2);
  const wantNumber = /群号|多少号|号码|几点|几位|多少钱/.test(String(q));
  for (const n of nodes) {
    if (since && Number(n.t || 0) < since) continue;
    if (n.kind === 'person_index') continue;      // 先别拿档案凑数，要的是"那件事"
    const t = String(n.text);
    let sc = overlap(qGrams, grams(t));
    if (kws.some((w) => t.includes(w))) sc = Math.max(sc, 0.45);   // 关键词整词命中
    if (wantNumber && /\d{5,}/.test(t)) sc += 0.2;                   // 问号码时含长数字
    if (sc >= 0.3) hits.push({ n, sc, t: Number(n.t || 0) });
  }
  if (!hits.length) return '';
  hits.sort((a, b) => (b.sc - a.sc) || (b.t - a.t));
  const top = hits.slice(0, Math.max(3, k));

  // 涉及的人：从命中的事里抽，按出现次数排
  const who = new Map();
  for (const h of top) {
    for (const p of peopleIn(h.n.text)) {
      const key = p.uid || p.name;
      if (!key) continue;
      const cur = who.get(key) || { name: p.name, uid: p.uid, hits: 0, last: 0 };
      cur.hits += 1;
      cur.last = Math.max(cur.last, h.t);
      if (p.name && !cur.name) cur.name = p.name;
      who.set(key, cur);
    }
  }
  const persons = [...who.values()].sort((a, b) => b.hits - a.hits).slice(0, 4);

  const fmt = (h) => {
    const d = h.t ? new Date(h.t).toLocaleString('zh-CN', { hour12: false }).slice(0, 16) : '';
    return '- ' + (d ? d + ' ｜ ' : '') + String(h.n.text).replace(/\s+/g, ' ').slice(0, 120);
  };

  const out = ['【说到这件事】\n' + top.map(fmt).join('\n')];
  if (persons.length) {
    out.push('【从这些事里认出来的人】\n' + persons.map((p) => '- ' + (p.name || '（没名字）') + (p.uid ? '（QQ ' + p.uid + '）' : '') + ' ｜ 出现过 ' + p.hits + ' 次').join('\n'));
  } else {
    out.push('【从这些事里没认出人】—— 只有事，没有名字，别硬安人。');
  }
  return out.join('\n\n');
}


/** 只想知道"这个人是谁" */
export function personBrief({ uid = '', name = '' } = {}) {
  const keys = identityKeys({ uid, name });
  if (!keys.length) return '';
  for (const n of allNodes()) {
    if (n.kind !== 'person_index') continue;
    if (keys.some((k2) => String(n.text).includes(k2))) return String(n.text).replace(/\s+/g, ' ').slice(0, 200);
  }
  return '';
}
