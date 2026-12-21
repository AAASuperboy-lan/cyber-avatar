// 🗣 群黑话·梗词条库（按群隔离：一个群的词条绝不会出现在另一个群）
// ─────────────────────────────────────────────────────────────────────────────
// 为什么单开一层：群级记忆 group.md 里的"黑话/梗"是**混在流水条目里的一句话**
// （"XX = 某某"），模型不一定捞得到，也说不清这个词是什么时候学的、在什么语境里用。
// 这一层给每个群单独存一份**结构化词条**，三个口子：
//   · 写：addSlang(gid, {term, meaning, source, tag})      ← 工具 qq_remember_slang 调它
//   · 查：listSlang(gid)                                   ← 工具 qq_slang_list 调它
//   · 用：renderSlangBlock(gid, query)                     ← prompt.js 拼上下文时附在群记忆后面
//
// 存储：data/persona/groups/<群号>/slang.json（跟 group.md / <QQ>.md 同一个群目录）
//       { group, updatedAt, entries: [ { term, meaning, source, tag, at, hit } ] }
//   · at 是**记录时间**（毫秒），注入提示词时会写成"记于 09-30 21:12"，让她知道这是什么时候学的；
//   · 同名词条**归并更新**（不堆重复），总条数封顶，超了就丢最老的；
//   · 所有读写都 try/catch：磁盘出问题只记日志，绝不让聊天崩掉。
// 🔒 离线自测隔离：路径走 memory_store.groupDir()，测试进程（配置指到别处）自动落到
//    data/tmp/_testpersona，不会写进主人的真实记忆（见 memory_store.defaultPersonaRoot）。
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { logErr } from './utils.js';
import { groupDir, fmtTime, oneLine } from './memory_store.js';

export const SLANG_LIMITS = {
  entries: 300,             // 每个群最多留多少条词条
  term_chars: 20,           // 词条名最长
  meaning_chars: 120,       // 含义最长
  source_chars: 60,         // 来源/语境最长
  tag_chars: 8,             // 分类最长
  list_default: 50,         // 查询接口默认列多少条
  prompt_entries: 6,        // 注入提示词最多几条
  prompt_chars: 320,        // 注入提示词整段字数上限
};

/** 某群词条库的文件路径（跟 group.md 同目录） */
export function slangFilePath(gid) {
  return join(groupDir(gid), 'slang.json');
}

/** 词条名归一化：去掉空格/标点/大小写差异，用来判"是不是同一个词" */
function normTerm(s) {
  return String(s || '').toLowerCase().replace(/[\s，。、！？!?.,；;：:~～"'“”‘’（）()\[\]【】…—\-·｜|]/g, '');
}

function cleanField(v, max) {
  const t = oneLine(v);
  return t.length > max ? t.slice(0, max) : t;
}

/** 一条词条 → 规规矩矩的结构（坏数据也兜得住） */
function normalizeEntry(e) {
  const o = e && typeof e === 'object' ? e : {};
  return {
    term: cleanField(o.term, SLANG_LIMITS.term_chars),
    meaning: cleanField(o.meaning, SLANG_LIMITS.meaning_chars),
    source: cleanField(o.source, SLANG_LIMITS.source_chars),
    tag: cleanField(o.tag, SLANG_LIMITS.tag_chars),
    at: Number(o.at) || 0,
    hit: Number(o.hit) || 0,
  };
}

function ensureDir(dir) {
  try { mkdirSync(dir, { recursive: true }); } catch { /* 建目录失败留给写入报错 */ }
}

/** 读出某群全部词条（按记录时间倒序：新的在前）。文件坏了/不存在都返回 []。 */
export function readSlang(gid) {
  const file = slangFilePath(gid);
  if (!existsSync(file)) return [];
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const list = Array.isArray(raw) ? raw : (Array.isArray(raw && raw.entries) ? raw.entries : []);
    return list
      .map(normalizeEntry)
      .filter((e) => e.term)
      .sort((a, b) => (b.at || 0) - (a.at || 0));
  } catch (e) {
    logErr('黑话词条读取失败(' + gid + '): ' + e.message);
    return [];
  }
}

function writeSlang(gid, entries) {
  const file = slangFilePath(gid);
  const list = entries
    .map(normalizeEntry)
    .filter((e) => e.term)
    .sort((a, b) => (b.at || 0) - (a.at || 0))
    .slice(0, SLANG_LIMITS.entries);
  try {
    ensureDir(dirname(file));
    writeFileSync(file, JSON.stringify({ group: String(gid), updatedAt: Date.now(), entries: list }, null, 2), 'utf8');
    return { ok: true, total: list.length, file };
  } catch (e) {
    logErr('黑话词条写入失败(' + gid + '): ' + e.message);
    return { ok: false, reason: 'io-error', message: e.message, total: readSlang(gid).length, file };
  }
}

/**
 * 往某群词条库写一条黑话/梗。
 * @param {string} gid 群号
 * @param {{term:string, meaning?:string, source?:string, tag?:string, at?:number}} input
 * @returns {{ok:boolean, reason?:string, total?:number, term?:string, updated?:boolean, file?:string}}
 *   reason: empty-term / missing-meaning / io-error
 */
export function addSlang(gid, input = {}) {
  const term = cleanField(input.term, SLANG_LIMITS.term_chars);
  if (!term) return { ok: false, reason: 'empty-term', total: readSlang(gid).length };
  const meaning = cleanField(input.meaning, SLANG_LIMITS.meaning_chars);
  const source = cleanField(input.source, SLANG_LIMITS.source_chars);
  let tag = cleanField(input.tag, SLANG_LIMITS.tag_chars);
  // 2026-11-22 父亲：「有些梗只要跟着别人复读就行了，没有含义」
  //   → 复读梗允许没有含义：tag 里写「复读」就算数，意思是"别解释，别人刷就跟着刷"
  const isEcho = /复读|跟读|刷屏/.test(`${tag} ${input.tag || ''}`);
  if (!meaning && !source && !isEcho) {
    // 光有一个词、没有任何解释等于没记住 —— 至少要有"含义"、"来源/语境"或标成复读梗
    return { ok: false, reason: 'missing-meaning', total: readSlang(gid).length, term };
  }
  if (!tag) tag = isEcho ? '复读' : '';
  const at = Number(input.at) || Date.now();
  const entries = readSlang(gid);
  const key = normTerm(term);
  const i = entries.findIndex((e) => normTerm(e.term) === key);
  if (i >= 0) {
    // 同一个词（归一化后一样）→ 更新，不再堆一条；新给的字段才覆盖，留空的保持原样
    const old = entries[i];
    entries[i] = {
      term,
      meaning: meaning || old.meaning,
      source: source || old.source,
      tag: tag || old.tag,
      at: Math.max(old.at || 0, at),   // 记录时间取"最早那次"的新值也行：这里保留较新的那个
      hit: old.hit || 0,
    };
    const r = writeSlang(gid, entries);
    return { ...r, ok: r.ok, term, updated: true };
  }
  entries.push({ term, meaning, source, tag, at, hit: 0 });
  const r = writeSlang(gid, entries);
  return { ...r, term, updated: false };
}

/**
 * 查询接口：列出某群已记录的黑话/梗词条。
 * @param {string} gid
 * @param {{limit?:number, keyword?:string}} [opts] keyword 给了就只列名字/含义里含它的
 * @returns {Array<{term,meaning,source,tag,at,hit}>} 按记录时间倒序
 */
export function listSlang(gid, opts = {}) {
  const limit = Math.max(1, Number(opts.limit) || SLANG_LIMITS.list_default);
  let list = readSlang(gid);
  const kw = String(opts.keyword || '').trim().toLowerCase();
  if (kw) {
    list = list.filter((e) => `${e.term} ${e.meaning} ${e.source} ${e.tag}`.toLowerCase().includes(kw));
  }
  return list.slice(0, limit);
}

/** 查一下某群的情况（调试/自测用）：路径、条数、最新一条 */
export function slangSnapshot(gid) {
  const list = readSlang(gid);
  return {
    gid: String(gid), file: slangFilePath(gid), total: list.length,
    latest: list[0] || null,
    terms: list.map((e) => e.term),
  };
}

// ---------------- 相关度（简单关键词匹配，够用就好） ----------------
/**
 * 从查询文本里抽关键词：
 *   · 拉丁/数字词（≥2 字符）原样留；
 *   · 中文字段拆成 2 字滑窗（"巫师飞行棋" → 巫师/师飞/飞行/行棋），够粗但抓得住命中。
 */
// 🎮 2026-11-04：判断一条梗是不是"游戏梗"（词、含义、来源任一命中即可）
const GAME_WORDS = /(游戏|电竞|英雄联盟|LOL|王者|原神|吃鸡|和平精英|上单|打野|中单|辅助|ADC|开黑|团战|皮肤|抽卡|副本|BOSS|主播|选手|赛事|联赛|S赛|LPL|KPL|影之刃|黑猴|黑神话|塞尔达|我的世界|MC|宝可梦|炉石|魔兽|DNF|CF|CSGO|瓦罗兰特|dota|第五人格|金铲铲|永劫|剑网|诛仙|梦幻|三角洲)/i;
export function classifySlang(e) {
  const blob = [e && e.term, e && e.meaning, e && e.source].filter(Boolean).join(' ');
  return GAME_WORDS.test(blob) ? 'game' : 'other';
}

export function keywordsOf(text) {
  const s = String(text || '').toLowerCase();
  const out = new Set();
  for (const w of s.match(/[a-z0-9_]{2,}/g) || []) out.add(w);
  for (const run of s.match(/[\u4e00-\u9fa5]+/g) || []) {
    if (run.length === 1) { out.add(run); continue; }
    for (let i = 0; i + 2 <= run.length; i++) out.add(run.slice(i, i + 2));
  }
  return [...out];
}

/**
 * 按相关度捞该群最近的词条。
 * 打分：词条名整串出现在 query 里 +12；关键词落在 名字/分类/含义/来源 上分别 +4/+3/+2/+1；
 *       7 天内新学的 +1、用过一次的 +0.1（"最近相关"里"最近"的权重）。
 * query 为空 → 直接给最新学的几条（群里没人说话时也能带上群味儿）。
 */
export function matchSlang(gid, query = '', opts = {}) {
  const limit = Math.max(1, Number(opts.limit) || SLANG_LIMITS.prompt_entries);
  const entries = readSlang(gid);
  if (!entries.length) return [];
  const q = String(query || '').toLowerCase().trim();
  if (!q) return entries.slice(0, limit).map((e) => ({ ...e, score: 0 }));
  const keys = keywordsOf(q);
  const now = Date.now();
  const scored = [];
  for (const e of entries) {
    const term = e.term.toLowerCase();
    const meaning = e.meaning.toLowerCase();
    const source = e.source.toLowerCase();
    const tag = e.tag.toLowerCase();
    let score = 0;
    if (term && term.length >= 2 && q.includes(term)) score += 12;
    for (const k of keys) {
      if (k.length < 2) continue;
      if (term.includes(k)) score += 4;
      else if (tag.includes(k)) score += 3;
      else if (meaning.includes(k)) score += 2;
      else if (source.includes(k)) score += 1;
    }
    if (score <= 0) continue;
    if (now - (e.at || 0) <= 7 * 86400000) score += 1;
    score += Math.min(1, (Number(e.hit) || 0) * 0.1);
    scored.push({ ...e, score });
  }
  scored.sort((a, b) => (b.score - a.score) || ((b.at || 0) - (a.at || 0)));
  return scored.slice(0, limit);
}

// 命中计数写盘节流：同一个群最多 60 秒写一次（提示词每轮都拼，别每轮都动磁盘）
const hitThrottle = new Map();
function noteHits(gid, terms) {
  if (!terms.length) return;
  const key = String(gid);
  const last = Number(hitThrottle.get(key)) || 0;
  if (Date.now() - last < 60000) return;
  hitThrottle.set(key, Date.now());
  const want = new Set(terms.map(normTerm));
  const entries = readSlang(gid).map((e) => (want.has(normTerm(e.term)) ? { ...e, hit: (e.hit || 0) + 1 } : e));
  writeSlang(gid, entries);
}

/**
 * 拼成注入提示词的一段（附在【群记忆】后面）。
 * @param {string} gid 群号
 * @param {string} query 用来算相关度的文本（一般是最近几条群消息）
 * @param {{n?:number, maxChars?:number, note?:boolean}} [opts]
 * @returns {string} 空串＝这个群还没词条（prompt.js 那边就不会加这一段）
 */
export function renderSlangBlock(gid, query = '', opts = {}) {
  const n = Math.max(1, Math.min(Number(opts.n) || SLANG_LIMITS.prompt_entries, 20));
  const maxChars = Math.max(80, Number(opts.maxChars) || SLANG_LIMITS.prompt_chars);
  const pickedAll = matchSlang(gid, query, { limit: Math.max(n, 8) });
  if (!pickedAll.length) return '';
  // 🎮 游戏梗不删，但单独放：她看得懂，不拿来抛
  const picked = pickedAll.filter((e) => classifySlang(e) !== 'game').slice(0, n);
  const gamePicked = pickedAll.filter((e) => classifySlang(e) === 'game').slice(0, 3);
  const lines = [];
  let used = 0;
  for (const e of picked) {
    let line = `- 「${e.term}」＝ ${e.meaning || /复读|跟读|刷屏/.test(e.tag || '') ? '（复读梗，跟着刷就行，不用解释）' : '（含义待补）'}`;
    if (e.source) line += `（来源/语境：${e.source}）`;
    line += `〔记于 ${fmtTime(e.at).slice(5, 16)}〕`;
    if (lines.length && used + line.length > maxChars) break;
    lines.push(line);
    used += line.length;
  }
  if (opts.note !== false) {
    try { noteHits(gid, picked.filter((e) => (e.score || 0) >= 12).map((e) => e.term)); } catch { /* 记不上不影响提示词 */ }
  }
  // 🎮 游戏梗：了解即可，不主动抛
  if (gamePicked.length) {
    lines.push('【游戏梗（了解即可，**别主动拿来抛**；别人用了你听得懂就行）】');
    for (const e of gamePicked) {
      lines.push(`- 「${e.term}」＝ ${e.meaning || /复读|跟读|刷屏/.test(e.tag || '') ? '（复读梗，跟着刷就行，不用解释）' : '（含义待补）'}`);
    }
  }
  return lines.join('\n');
}

/** 词条库总览（面板/自测看进度用）：所有已建库的群 + 各自条数 */
export function slangOverview() {
  const root = join(groupDir('__probe__'), '..');
  const out = [];
  try {
    for (const name of readdirSync(root)) {
      const p = join(root, name, 'slang.json');
      if (!existsSync(p)) continue;
      let n = 0;
      try { n = (JSON.parse(readFileSync(p, 'utf8')).entries || []).length; } catch { n = 0; }
      out.push({ gid: name, total: n, file: p, mtime: statSync(p).mtimeMs });
    }
  } catch { /* 读不到就算了 */ }
  return out.sort((a, b) => b.total - a.total);
}
