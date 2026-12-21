// 语料记录：按群追加 JSONL；读取最近 N 条
// ＋ 长期记忆的写入出口（全部落到 src/memory_store.js 那一套结构化目录，只留一套结构）
//    data/persona/global.md                全局记忆（跨群，只放与具体群无关的内容）
//    data/persona/groups/<群号>/group.md   群级记忆（群规/黑话/梗/重要事件）
//    data/persona/groups/<群号>/<QQ>.md    群友档案
import { mkdirSync, readFileSync, appendFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { log, logErr, appendLineRetry } from './utils.js';
import {
  addGlobalEntry, addGroupEntry, addMemberEntries, isGroupSpecific,
  readGroupMemory as storeReadGroup, readGlobalMemory as storeReadGlobal,
  groupMemoryPath as storeGroupPath, globalMemoryPath, personaDir,
  listMembers, ensureMigrated,
} from './memory_store.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 路径可以用环境变量改到临时目录（离线自测用）：真实运行不设这两个变量，行为完全不变。
const LOG_DIR = process.env.CYBER_AVATAR_LOG_DIR || join(ROOT, 'data', 'logs');
const PERSONA_DIR = process.env.CYBER_AVATAR_PERSONA_DIR || join(ROOT, 'data', 'persona');

mkdirSync(LOG_DIR, { recursive: true });
mkdirSync(PERSONA_DIR, { recursive: true });

export function logPath(groupId) {
  return join(LOG_DIR, `${String(groupId)}.jsonl`);
}

// 记录一条观察到的群消息（无论谁发的，留作语料）
// ai: 是否为剑灵自己(AI)发出的（真实主人的消息 ai:false，训练风格时排除 ai:true）
import { rememberQuoted } from './quote_cache.js';

export function recordGroupMessage(groupId, obj) {
  // 🧾 2026-10-30：每条消息的 mid→原话 记进索引，供"引用回复"回查（别人回哪句话她终于能看懂了）
  try {
    const m = obj && (obj.mid || obj.message_id);
    if (m) rememberQuoted(String(groupId), String(m), obj.text, obj.name || (obj.self ? '我' : ''));
  } catch { /* 索引失败绝不影响落盘 */ }
  const line = JSON.stringify({ t: Date.now(), ai: false, ...obj });
  // 🩸 2026-10-17：以前这里直接 appendFileSync，撞上别的进程（杀毒/索引/控制台读同一个文件）
  //   短暂独占就抛 `EBUSY: resource busy or locked` → **整条消息丢**（记忆统计、token 账目跟着少）。
  //   现在走 appendLineRetry：退避重试，还写不进就先挂内存队列，下次写日志时补上。
  appendLineRetry(logPath(groupId), line + '\n');
}

// 时间戳统一成毫秒（老记录可能是秒）
function msOf(t) {
  const v = Number(t) || 0;
  return v > 1e12 ? v : v * 1000;
}

// 读取某群最近 N 条消息（**按时间正序**返回），可过滤
// 注意：文件是追加写的，正常情况下顺序=时间顺序；但 NapCat 断线回填、系统时钟跳变
// 都可能让文件顺序 ≠ 时间顺序，所以这里显式按 t 排序后再取最后 N 条。
export function recentGroupMessages(groupId, limit = 20, opts = {}) {
  const file = logPath(groupId);
  if (!existsSync(file)) return [];
  try {
    const size = statSync(file).size;
    // 大文件只读尾部：至少 64KB（约几百条），并按需要的条数放大
    const tailBytes = Math.min(size, Math.max(64 * 1024, Number(limit || 20) * 1024));
    const fd = readFileSync(file, 'utf8').slice(-tailBytes);
    const lines = fd.split('\n').filter(Boolean);
    const out = [];
    for (const line of lines) {
      try {
        const obj = JSON.parse(line);
        if (!obj || typeof obj !== 'object') continue;
        if (opts.selfOnly === true && !obj.self) continue;
        if (opts.nonSelfOnly === true && obj.self) continue;
        out.push(obj);
      } catch { /* 忽略坏行 */ }
    }
    // ⏱ 按时间正序排序（不是按文件顺序）
    out.sort((a, b) => msOf(a.t) - msOf(b.t));
    let list = out;
    if (opts.minTs) list = list.filter((o) => msOf(o.t) >= msOf(opts.minTs));
    if (opts.sinceMinutes > 0) {
      const cutoff = Date.now() - Number(opts.sinceMinutes) * 60000;
      list = list.filter((o) => msOf(o.t) >= cutoff);
    }
    return list.slice(-limit);
  } catch {
    return [];
  }
}

// ---------------- 长期记忆（写入出口） ----------------
/**
 * 追加一条**全局**长期记忆（跨群共享）。
 * 人工通道（面板按钮 / 爸爸的「记忆 …」口令）：strict:false —— 他照样能手写，
 * 只是会标上 [人工]，并且如果里面提到了某个群/某个群友，会在面板日志里提醒一句。
 */
export function appendMemory(text) {
  ensureMigrated();
  const t = String(text && typeof text === 'object' ? (text.text ?? '') : (text ?? '')).trim();
  if (!t) return { ok: false, reason: 'empty' };
  let warn = '';
  try { warn = isGroupSpecific(t, { masterQq: String(loadConfig().master_qq || '') }); } catch { warn = ''; }
  const r = addGlobalEntry(t, { strict: false, tag: '人工' });
  if (!r.ok) { logErr('记忆写入失败：' + (r.reason || 'unknown')); return r; }
  if (warn) log(`⚠ 全局记忆（人工）里出现了跟具体群有关的字眼（${warn}）：${t.slice(0, 40)}`);
  return r;
}

// 主人把自己 QQ 号告诉工具用
export function ownerQQ() {
  return loadConfig().owner_qq;
}

/**
 * 追加一条**全局**长期记忆——**自动通道**（女儿自己用 qq_remember scope=global 写的）。
 * strict（默认）：提到某个群号、某个群友的 QQ/昵称 → 直接拒收（跨群零泄漏的铁律）。
 * @returns {{ok:boolean, reason?:string, hit?:string, total?:number}}
 */
export function appendGlobalMemory(text, opts = {}) {
  ensureMigrated();
  const t = String(text ?? '').trim();
  if (!t) return { ok: false, reason: 'empty' };
  return addGlobalEntry(t, { tag: opts.tag || '', strict: opts.strict !== false });
}

// ---- 分群记忆：每个群独立目录，绝无跨群串味 ----
export function groupMemoryPath(groupId) {
  return storeGroupPath(groupId);
}

/** 追加一条**群级**记忆（群规/黑话/梗/重要事件）；同一件事会被归并，不会无限追加 */
export function appendGroupMemory(groupId, text, opts = {}) {
  ensureMigrated();
  const gid = String(groupId ?? '');
  if (!/^\d{4,}$/.test(gid)) return { ok: false, reason: 'not-a-group' };
  const body = String(text ?? '').trim();
  if (!body) return { ok: false, reason: 'empty' };
  return addGroupEntry(gid, body, { tag: opts.tag || '' });
}

/**
 * 按名字在本群群友里找人 —— **支持简称**（2026-10-10 爸爸："她没法通过群友名字的简称来找人"）
 *
 * 以前只有"完全相同"才算命中（`m.name === raw`），于是「南烛」匹配不上「南烛来啦」、
 * 「小狐」匹配不上「小小狐」。现在按优先级打分：
 *   3 = 完全相同 ｜ 2 = 前缀（任一方是另一方的前缀）｜ 1 = 包含（任一方含另一方）
 *
 * 🩸 2026-10-15 口径改了（爸爸："同名/跨群同名必须说明歧义，绝不静默换人"）：
 *   **并列时不再"按最近活跃取"**。以前这里会 `return { why:'fuzzy-recent' }` 直接挑最近的，
 *   而 15:34 那次自升级把"按名字模糊找人"钉成硬规矩之后，这个"猜"就成了线上事故的放大器：
 *   本群里名字带「群友A」的只有 100000022，于是「六哉」被静默安到了他头上
 *   （真正的六哉是 100000021，见 data/tmp/_报告_自升级改坏认人.md §2.4）。
 *   现在：**同分就是歧义**——把候选人（带 QQ）全部交回调用方去说，绝不替她挑一个。
 *   "拿不准就问一句"永远比"猜一个"强。
 *
 * @returns {{hit:object|null, why:'exact'|'fuzzy'|'ambiguous'|'not-found'|'empty',
 *            candidates?:string[]}}  candidates 形如 `昵称(QQ)`，方便直接念给爸爸听
 */
export function resolveMemberByName(groupId, raw) {
  const want = String(raw ?? '').trim();
  if (!want) return { hit: null, why: 'empty' };
  const list = listMembers(String(groupId)).filter((m) => m && m.qq);
  const norm = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();
  const w = norm(want);
  if (!w) return { hit: null, why: 'empty' };
  const scoreOf = (m) => {
    const n = norm(m.name);
    if (!n) return 0;
    if (n === w) return 3;
    // 前缀/包含要求短的那一边 ≥2 个字：本群真有叫「Z」「_」「s」这种单字名的，
    // 不设闸的话"任意含 z 的名字"都会命中「Z」→ 等于硬安（2026-10-15）。
    if (Math.min(n.length, w.length) < 2) return 0;
    if (n.startsWith(w) || w.startsWith(n)) return 2;
    if (n.includes(w) || w.includes(n)) return 1;
    return 0;
  };
  const scored = list.map((m) => ({ m, s: scoreOf(m) })).filter((x) => x.s > 0);
  if (!scored.length) return { hit: null, why: 'not-found' };
  const best = Math.max(...scored.map((x) => x.s));
  const top = scored.filter((x) => x.s === best);
  const label = (m) => `${m.name || m.qq}(${m.qq})`;
  if (top.length === 1) return { hit: top[0].m, why: best === 3 ? 'exact' : 'fuzzy' };
  // 同分 ≥2 → 歧义：**不取最近活跃、不猜**，把候选人原样交回去
  return { hit: null, why: 'ambiguous', candidates: top.map((x) => label(x.m)) };
}

/**
 * 记一位群友：who 是 QQ 就直接进他的档案；是昵称/简称就先在本群清单里找，
 * 找得到就进那个人的档案，找不到（或重名/歧义）就当成一条群级记忆留着（标 [群友]）。
 */
export function appendGroupPerson(groupId, who, text, opts = {}) {
  ensureMigrated();
  const gid = String(groupId ?? '');
  if (!/^\d{4,}$/.test(gid)) return { ok: false, reason: 'not-a-group' };
  const body = String(text ?? '').trim();
  if (!body) return { ok: false, reason: 'empty' };
  const tag = String(opts.tag || '') || '称呼';
  const raw = String(who ?? '').trim();
  const q = raw.replace(/\D/g, '');
  if (/^\d{4,}$/.test(q) && q === raw) {
    return addMemberEntries(gid, q, { points: [body], tag });
  }
  // 按名字找（支持简称；只在**本群**清单里找，绝不去别的群找）
  const found = resolveMemberByName(gid, raw);
  if (found.hit) {
    if (found.why !== 'exact') {
      log(`[${gid}] 按简称找到人：「${raw}」→「${found.hit.name}」(${found.hit.qq})（本群只有这一个对得上）`);
    }
    return addMemberEntries(gid, found.hit.qq, { points: [body], tag });
  }
  if (found.why === 'ambiguous') {
    // 🔒 2026-10-15：同分**不再按最近活跃猜**（那条猜法把「六哉」安错过人）。
    //    歧义就退成一条群级记忆，等她（或爸爸）把 QQ 说清再归到人名下。
    log(`[${gid}] 「${raw}」对得上好几个人（${(found.candidates || []).join('、')}）→ 不猜，记成群级记忆`);
  }
  return addGroupEntry(gid, `${raw}：${body}`, { tag: '群友' });
}

/**
 * 本群群级记忆的**正文**（只读本群，别的群一个字都不会有）。
 * @returns {string} 形如 "- [黑话] wsf 是巫师飞行棋"
 */
export function readGroupMemory(groupId) {
  const gid = String(groupId ?? '');
  if (!/^\d{4,}$/.test(gid)) return '';
  const g = storeReadGroup(gid);
  return g.entries.map((e) => `- ${e.tag ? `[${e.tag}] ` : ''}${e.text}`).join('\n');
}

/** 全局记忆的正文（跨群；只放与具体群无关的内容） */
export function readGlobalMemoryText() {
  const g = storeReadGlobal();
  return g.entries.map((e) => `- ${e.tag ? `[${e.tag}] ` : ''}${e.text}`).join('\n');
}

export { globalMemoryPath, personaDir };
