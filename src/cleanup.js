// 🧽 一次性记忆清除：按"群 + 时间窗 + 参与者"精确删掉某场冲突，绝不误伤同群其它聊天。
//
// 为什么要有这个模块
// ────────────────
// 爸爸（主人）要求：把 2026-09-25 11:35–11:40 那场冲突从她的记忆里整段抹掉。
// 冲突留下的痕迹分布在好几处，只删聊天日志是不够的：
//   ① data/logs/<群号>.jsonl           —— 她自己的冲话 + 对方回嘴（还会进 10 分钟上下文窗）
//   ② data/logs_archive/**/<群号>.jsonl —— 夜里归档的副本（若已归档，同一套规则一起清）
//   ③ data/persona/people_<群号>.md     —— "熟人备忘"里的要点（会进系统提示词）
//   ④ data/agent_memory*.json           —— 短期记忆里的 says（【我自己最近在群里说过的话】）
//   ⑤ data/persona/diary_*.md           —— 日记里如果写了这件事
//   ⑥ data/persona/self_<群号>.md       —— 她的"我说过的话"长期记忆（跨天，那份是**存全量**的，
//                                          所以这里也要一起清：🧽 的语义是"这件事整段抹掉"）
//   ⑦ config.json 的 groups.<群号>.self_msgs / accuse_streak 之类残留
//
// 设计原则
// ────────
//   · **纯函数挑记录**（selectConflictRecords）+ 薄薄一层文件读写 → 可以用假日志离线自测；
//   · **只删"这场冲突"**：她自己在这个时间窗里的每一句 + 对方在这串对话里的每一句
//     （@了她 / 回复了她 / 被她回复 / 内容是这场冲突的关键词）；
//     主人本人的发言、无关第三方的发言（例如同期在群里发广告的人）、纯图片/纯符号一律不动；
//   · **幂等**：没有命中就不写文件。所以启动时再跑一次也不会动到任何数据，
//     却能兜住"旧进程里的内存缓存把清掉的内容又写回来"这种情况。
import { readFileSync, writeFileSync, appendFileSync, existsSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { log } from './utils.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---------------- 时间工具（日志里是毫秒；老记录可能是秒） ----------------
export function msOf(t) {
  const v = Number(t) || 0;
  return v > 1e12 ? v : v * 1000;
}

/** "2026-09-25 11:35:20" / "2026-09-25 11:35" / "2026-09-25" → 本地时区的毫秒时间戳 */
export function parseLocalStamp(s) {
  const m = String(s || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) return NaN;
  return new Date(
    Number(m[1]), Number(m[2]) - 1, Number(m[3]),
    Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0), 0,
  ).getTime();
}

/**
 * 把 spec 里的时间字符串编译成毫秒（同时给出可读的注释）。
 * expiresAt（可选）：过了这个时刻这条清除规则就彻底失效。
 *   —— 必要性：关键词类规则（熟人备忘的要点、日记的句子、短期记忆里命中关键词的自述）
 *      本身没有时间戳，如果永远生效，将来一句正常的"聊到攻击性"也会被误删。
 *      给个"过期时间"，到期后规则整体停用；日志的时间窗规则本来就不会命中未来的消息。
 */
export function compileSpec(spec) {
  const fromMs = spec.fromMs ?? parseLocalStamp(spec.from);
  const toMs = spec.toMs ?? parseLocalStamp(spec.to);
  const expiresMs = spec.expiresMs ?? (spec.expiresAt ? parseLocalStamp(spec.expiresAt) : 0);
  return {
    ...spec,
    groupId: String(spec.groupId),
    selfQq: String(spec.selfQq || '').replace(/\D/g, ''),
    counterparties: (spec.counterparties || []).map((q) => String(q).replace(/\D/g, '')).filter(Boolean),
    fromMs,
    toMs,
    expiresMs,
    expired: !!(expiresMs && Date.now() >= expiresMs),
  };
}

// ---------------- 纯函数：挑出"这场冲突"的记录 ----------------

/**
 * 从一批日志记录里挑出属于"这场冲突"的下标。
 * @param {Array<object>} records 已经按群过滤好的记录（对象数组，字段同 data/logs/*.jsonl）
 * @param {object} rawSpec 见 PURGES
 * @returns {{remove:number[], selfCount:number, partnerCount:number, inWindow:number, reasons:object}}
 */
export function selectConflictRecords(records, rawSpec) {
  const spec = compileSpec(rawSpec);
  const pool = Array.isArray(records) ? records : [];
  const inWindow = (r) => {
    const t = msOf(r?.t);
    return t >= spec.fromMs && t < spec.toMs;
  };
  const midOf = (r) => String(r?.mid ?? '');
  const refsIn = (text) => [...String(text ?? '').matchAll(/\[(?:回复|reply:)\s*(\d+)\]/g)].map((m) => m[1]);

  // ① 她自己在这个窗里说的话（self:true 或 uid == 她的发言账号）→ 全部删
  const selfIdx = [];
  const selfMids = new Set();
  const reasons = { self: 0, atHer: 0, replyToHer: 0, keyword: 0, sheReplied: 0 };
  pool.forEach((r, i) => {
    if (!inWindow(r)) return;
    if (r.self === true || (spec.selfQq && String(r.uid) === spec.selfQq)) {
      selfIdx.push(i);
      const mid = midOf(r);
      if (mid) selfMids.add(mid);
    }
  });

  // ② 她回复过哪些消息 id（[回复xxx] / [reply:xxx]）
  const sheRepliedTo = new Set();
  for (const i of selfIdx) for (const id of refsIn(pool[i]?.text)) sheRepliedTo.add(id);

  const remove = new Set(selfIdx);
  const partnerSet = new Set(spec.counterparties);
  const kw = spec.conflictKeywords || null;
  const atHerRe = spec.selfQq ? new RegExp(`\\[(?:at|@)\\s*:?\\s*${spec.selfQq}\\]`) : null;

  pool.forEach((r, i) => {
    if (remove.has(i)) return;
    if (!inWindow(r)) return;
    if (!partnerSet.has(String(r.uid || ''))) return;      // 主人 / 无关第三方：一律不动
    const txt = String(r.text ?? '');
    if (atHerRe && atHerRe.test(txt)) { remove.add(i); reasons.atHer++; return; }
    if (refsIn(txt).some((id) => selfMids.has(id))) { remove.add(i); reasons.replyToHer++; return; }
    if (kw && kw.test(txt)) { remove.add(i); reasons.keyword++; return; }
    if (sheRepliedTo.has(midOf(r))) { remove.add(i); reasons.sheReplied++; return; }
  });

  reasons.self = selfIdx.length;
  const inWindowCount = pool.filter(inWindow).length;
  return {
    remove: [...remove].sort((a, b) => a - b),
    selfCount: selfIdx.length,
    partnerCount: remove.size - selfIdx.length,
    inWindow: inWindowCount,
    reasons,
  };
}

// ---------------- 文件层：日志 JSONL ----------------
/**
 * 从 JSONL 里删掉命中的行，其它行原样保留。
 * 对"边写边改"友好：写回后如果发现这段时间里机器人又 append 了新行，会把新行补回去。
 * @returns {{path:string, before:number, removed:number, after:number, records:Array<object>}}
 */
export function stripConflictFromJsonl(file, rawSpec, opts = {}) {
  const out = { path: file, before: 0, removed: 0, after: 0, records: [] };
  if (!existsSync(file)) return out;
  const raw = readFileSync(file, 'utf8');
  const endsWithNL = raw.endsWith('\n');
  const lines = raw.split('\n');
  if (endsWithNL) lines.pop();
  out.before = lines.filter((l) => l.trim()).length;

  const parsed = [];
  const idxOf = [];
  lines.forEach((l, i) => {
    if (!l.trim()) return;
    try { parsed.push(JSON.parse(l)); idxOf.push(i); } catch { /* 坏行原样留着 */ }
  });
  const sel = selectConflictRecords(parsed, rawSpec);
  out.records = sel.remove.map((k) => parsed[k]);
  out.reasons = sel.reasons;
  if (!sel.remove.length) { out.after = out.before; return out; }

  const dropLineIdx = new Set(sel.remove.map((k) => idxOf[k]));
  const lastBefore = lines[lines.length - 1] || '';
  const kept = lines.filter((_, i) => !dropLineIdx.has(i));
  out.removed = sel.remove.length;
  out.after = out.before - out.removed;
  if (opts.dryRun) return out;                       // --dry-run：只报数，不落盘
  writeFileSync(file, kept.join('\n') + (endsWithNL && kept.length ? '\n' : ''), 'utf8');

  // 竞态兜底：读→写之间机器人可能又 append 了消息，按"最后一行"定位并补回增量
  try {
    if (lastBefore) {
      const nowLines = readFileSync(file, 'utf8').split('\n');
      const at = nowLines.lastIndexOf(lastBefore);
      if (at >= 0 && at < nowLines.length - 1) {
        const delta = nowLines.slice(at + 1).filter((l) => l.trim());
        if (delta.length && !kept.includes(delta[0])) {
          appendFileSync(file, delta.join('\n') + '\n', 'utf8');
          out.appendedDuringRewrite = delta.length;
        }
      }
    }
  } catch { /* 补写失败不影响主流程 */ }
  return out;
}

/** 群号 → 该群在所有日志目录里的 JSONL（含归档副本） */
export function groupLogFiles(root, gid) {
  const files = [];
  const live = join(root, 'data', 'logs', `${gid}.jsonl`);
  if (existsSync(live)) files.push(live);
  for (const dirName of ['logs_archive', 'logs_archive_pre_spirit']) {
    const dir = join(root, 'data', dirName);
    if (!existsSync(dir)) continue;
    for (const sub of readdirSync(dir)) {
      const p = join(dir, sub);
      let st = null;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) {
        const f = join(p, `${gid}.jsonl`);
        if (existsSync(f)) files.push(f);
      } else if (sub === `${gid}.jsonl`) {
        files.push(p);
      }
    }
  }
  return files;
}

// ---------------- 文件层：agent 短期记忆 ----------------
/**
 * 清掉短期记忆里属于这场冲突的内容：
 *   · says 在时间窗内的（或命中关键词的）→ 删
 *   · task 命中关键词的 → 清空
 * @returns {{path:string, saysBefore:number, saysRemoved:number, tasksCleared:number, groups:string[]}}
 */
export function cleanAgentMemoryFile(file, rawSpec, opts = {}) {
  const res = { path: file, saysBefore: 0, saysRemoved: 0, tasksCleared: 0, groups: [] };
  if (!existsSync(file)) return res;
  let db;
  try { db = JSON.parse(readFileSync(file, 'utf8')); } catch { return res; }
  if (!db || typeof db !== 'object' || !db.groups || typeof db.groups !== 'object') return res;
  const spec = compileSpec(rawSpec);
  const kw = spec.expired ? null : (spec.conflictKeywords || null);
  let touched = false;
  for (const [gid, b] of Object.entries(db.groups)) {
    if (!b || typeof b !== 'object') continue;
    if (gid !== spec.groupId && gid !== 'dm') continue;      // 只动这个群（dm 例外：主人回执通道）
    if (gid === 'dm' && !spec.alsoCleanDm) continue;
    const says = Array.isArray(b.says) ? b.says : [];
    res.saysBefore += says.length;
    const kept = says.filter((x) => {
      const inWin = msOf(x?.t) >= spec.fromMs && msOf(x?.t) < spec.toMs;
      const hitKw = kw ? kw.test(String(x?.text ?? '')) : false;
      return !(inWin || hitKw);
    });
    if (kept.length !== says.length) {
      res.saysRemoved += says.length - kept.length;
      b.says = kept;
      touched = true;
      res.groups.push(gid);
    }
    if (b.task && kw && kw.test(String(b.task))) { b.task = ''; b.taskAt = 0; res.tasksCleared++; touched = true; }
  }
  if (touched && !opts.dryRun) writeFileSync(file, JSON.stringify(db, null, 2), 'utf8');
  return res;
}

// ---------------- 文件层：熟人备忘（people_<群号>.md）／群友档案（groups\<群号>\<QQ>.md） ----------------
/**
 * 删掉"熟人备忘 / 群友档案"里与这场冲突相关的要点。
 * 两种格式都认（2026-09-26 记忆换成结构化目录后，老表格与新条目行会同时存在一段时间）：
 *   · 老表格行：| 昵称 | QQ | 最近说话 | 要点1；要点2 |
 *   · 新条目行：- 2026-09-26 01:20:33 ｜ [黑话] 正文
 * @returns {{path:string, pointsBefore:number, pointsRemoved:number, removed:Array<{name:string,point:string}>}}
 */
export function cleanPeopleMemoFile(file, rawSpec, opts = {}) {
  const res = { path: file, pointsBefore: 0, pointsRemoved: 0, removed: [] };
  if (!existsSync(file)) return res;
  const spec = compileSpec(rawSpec);
  if (spec.expired) return res;
  const kw = spec.personPointKeywords || spec.conflictKeywords;
  if (!kw) return res;
  const raw = readFileSync(file, 'utf8');
  const lines = raw.split('\n');
  let touched = false;
  const out = lines.map((line) => {
    // ① 新结构：群友档案/群级记忆的条目行
    const em = line.match(/^-\s*(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?)\s*[｜|]\s*(?:\[[^\]]{1,12}\]\s*)?(.*)$/);
    if (em) {
      res.pointsBefore++;
      if (kw.test(em[2])) {
        res.pointsRemoved++;
        res.removed.push({ name: file, point: em[2] });
        touched = true;
        return null;                        // 整行删掉
      }
      return line;
    }
    // ② 老结构：每人一行的 Markdown 表格
    const m = line.match(/^\|\s*(.*?)\s*\|\s*(\d{4,})\s*\|\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?)\s*\|\s*(.*?)\s*\|\s*$/);
    if (!m) return line;
    const points = m[4].split('；').map((s) => s.trim()).filter(Boolean);
    res.pointsBefore += points.length;
    const kept = points.filter((p) => {
      if (kw.test(p)) { res.pointsRemoved++; res.removed.push({ name: m[1], point: p }); return false; }
      return true;
    });
    if (kept.length === points.length) return line;
    touched = true;
    return `| ${m[1]} | ${m[2]} | ${m[3]} | ${kept.join('；')} |`;
  });
  if (touched && !opts.dryRun) writeFileSync(file, out.filter((l) => l !== null).join('\n'), 'utf8');
  return res;
}

// ---------------- 文件层：日记 ----------------
/**
 * 删掉日记里与这场冲突相关的句子（按句号/换行切句），空掉的行整行去掉。
 * @returns {{path:string, sentencesRemoved:number}}
 */
export function cleanDiaryFile(file, rawSpec, opts = {}) {
  const res = { path: file, sentencesRemoved: 0 };
  if (!existsSync(file)) return res;
  const spec = compileSpec(rawSpec);
  if (spec.expired) return res;
  const kw = spec.diaryKeywords || spec.conflictKeywords;
  if (!kw) return res;
  const raw = readFileSync(file, 'utf8');
  const lines = raw.split('\n');
  const out = [];
  let touched = false;
  for (const line of lines) {
    if (!kw.test(line)) { out.push(line); continue; }
    const parts = line.split(/(?<=[。！？!?])/);
    const kept = parts.filter((p) => {
      if (kw.test(p)) { res.sentencesRemoved++; return false; }
      return true;
    });
    touched = true;
    const joined = kept.join('').trim();
    out.push(joined);
  }
  if (touched && !opts.dryRun) writeFileSync(file, out.join('\n'), 'utf8');
  return res;
}

// ---------------- 文件层：我自己的发言记忆（self_<群号>.md） ----------------
/**
 * 删掉 self_<群号>.md 里与这场冲突相关的行（表格中"我说的话"那格命中关键词的整行删掉）。
 * 为什么要清：那份文件是"存全量"的（连带刺的话都留档给爸爸看），
 * 而 🧽 一次性冲突清除的语义是"这件事从她的记忆里整段抹掉" —— 跟 people_/diary_ 一样处理。
 * @returns {{path:string, rowsBefore:number, rowsRemoved:number}}
 */
export function cleanSelfMemoFile(file, rawSpec, opts = {}) {
  const res = { path: file, rowsBefore: 0, rowsRemoved: 0 };
  if (!existsSync(file)) return res;
  const spec = compileSpec(rawSpec);
  if (spec.expired) return res;
  const kw = spec.diaryKeywords || spec.conflictKeywords;
  if (!kw) return res;
  const raw = readFileSync(file, 'utf8');
  const out = [];
  let touched = false;
  for (const line of String(raw).split('\n')) {
    // 只认数据行（以 | 开头且第一格是"YYYY-MM-DD HH:MM"），表头/分隔行/说明行一律不动
    if (!/^\|\s*\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(line)) { out.push(line); continue; }
    res.rowsBefore++;
    if (kw.test(line)) { res.rowsRemoved++; touched = true; continue; }
    out.push(line);
  }
  if (touched && !opts.dryRun) writeFileSync(file, out.join('\n'), 'utf8');
  return res;
}

// ---------------- 文件层：config.json 残留（self_msgs / accuse_streak） ----------------
/**
 * 清掉群状态里的残留：self_msgs（她在这段时间说过的话，撤回表/复读检测用）与 accuse_streak。
 * @returns {{path:string, selfMsgsBefore:number, selfMsgsRemoved:number, accuseCleared:string[]}}
 */
export function cleanGroupResidue(cfgPath, rawSpec, opts = {}) {
  const res = { path: cfgPath, selfMsgsBefore: 0, selfMsgsRemoved: 0, accuseCleared: [] };
  if (!existsSync(cfgPath)) return res;
  let cfg;
  try { cfg = JSON.parse(readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, '')); } catch { return res; }
  const spec = compileSpec(rawSpec);
  const g = cfg?.groups?.[spec.groupId];
  if (!g || typeof g !== 'object') return res;
  let touched = false;
  if (Array.isArray(g.self_msgs)) {
    res.selfMsgsBefore = g.self_msgs.length;
    const kept = g.self_msgs.filter((m) => {
      const t = Number(m?.time) || 0;
      const tMs = t > 1e12 ? t : t * 1000;                  // 这里存的是秒
      return !(tMs >= spec.fromMs && tMs < spec.toMs);
    });
    if (kept.length !== g.self_msgs.length) {
      res.selfMsgsRemoved = g.self_msgs.length - kept.length;
      g.self_msgs = kept;
      touched = true;
    }
  }
  if (g.accuse_streak || g.last_accuse_at) {
    delete g.accuse_streak;
    delete g.last_accuse_at;
    res.accuseCleared.push(spec.groupId);
    touched = true;
  }
  if (touched && !opts.dryRun) writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
  return res;
}

// ---------------- 一次性清除清单 ----------------
// 2026-09-25 11:35–11:40 · 群 100000002 的那场冲突（爸爸要求清除）
export const PURGES = [
  {
    id: 'conflict-2026-09-25-1135',
    note: '2026-09-25 11:35–11:40 的冲突对话',
    groupId: '100000002',
    selfQq: '100000001',                 // 剑灵实际发言的账号
    // 时间窗刻意从 11:34:45 起（爸爸给的是"约 11:35–11:40"）：
    // 她在 11:34:50 说的那句"憋不住就出去笑，别把同事吓着"就是这轮升级的第一枪
    // （紧接着主人说"攻击力又变强了"），漏掉它等于把这轮冲突的起点留在记忆里。
    from: '2026-09-25 11:34:45',
    to: '2026-09-25 11:39:00',
    counterparties: ['100000023', '100000021', '100000024'],
    // 冲突本身的关键词（只看窗口内、且只看"对方"的发言，不会碰到别的时间/别人）
    conflictKeywords: /素材集|训练集|聊天记录|接话茬|舰长|狗东西|不乖|弱智吧|攻击性/,
    // 熟人备忘/日记里跟这次冲突有关的要点
    personPointKeywords: /嘴臭|Maibot|神功大成|攻击性|狗东西|掐/,
    diaryKeywords: /冲突|掐起来|狗东西|攻击性|舰长/,
    // 关键词类规则没有时间戳，必须给个止损点：过期后整条规则停用（见 compileSpec 注释）
    expiresAt: '2026-10-05 00:00',
  },
];

/**
 * 跑一遍全部清除。**幂等**：没有命中就不写任何文件。
 * @param {{root?:string, specs?:Array, panel?:Function, silent?:boolean, dryRun?:boolean}} opts
 * @returns {{items:Array, totalRemovedLogs:number, logsBefore:number, logsAfter:number}}
 */
export function runConflictPurges(opts = {}) {
  const root = opts.root || ROOT;
  const specs = opts.specs || PURGES;
  const panel = typeof opts.panel === 'function' ? opts.panel : null;
  const fileOpts = { dryRun: !!opts.dryRun };
  const summary = { items: [], totalRemovedLogs: 0, logsBefore: 0, logsAfter: 0, changed: false, dryRun: !!opts.dryRun, skipped: [] };

  for (const raw of specs) {
    const spec = compileSpec(raw);
    // 过了 expiresAt → 这条规则彻底停用（避免将来误删正常内容）
    if (spec.expired) { summary.skipped.push(spec.id); continue; }
    const item = {
      id: spec.id, groupId: String(spec.groupId), logs: [], memory: null,
      people: [], diary: [], selfSays: null, config: null, removed: 0, before: 0, after: 0,
    };

    // ① 聊天日志（含归档副本）
    for (const file of groupLogFiles(root, spec.groupId)) {
      const r = stripConflictFromJsonl(file, spec, fileOpts);
      item.before += r.before;
      item.after += r.after;
      item.removed += r.removed;
      item.logs.push(r);
    }

    // ② agent 短期记忆（data/agent_memory*.json）
    for (const memFile of agentMemoryFiles(root)) {
      const r = cleanAgentMemoryFile(memFile, spec, fileOpts);
      if (r.saysRemoved || r.tasksCleared) item.memory = r;
      else if (!item.memory) item.memory = r;
    }

    // ③ 熟人备忘 / 群友档案 / 我自己的发言记忆 / 日记
    const personaDir = join(root, 'data', 'persona');
    if (existsSync(personaDir)) {
      for (const f of readdirSync(personaDir)) {
        if (f === `people_${spec.groupId}.md`) item.people.push(cleanPeopleMemoFile(join(personaDir, f), spec, fileOpts));
        if (f === `self_${spec.groupId}.md`) item.selfSays = cleanSelfMemoFile(join(personaDir, f), spec, fileOpts);
        if (/^diary_\d{4}-\d{2}-\d{2}\.md$/.test(f)) {
          const r = cleanDiaryFile(join(personaDir, f), spec, fileOpts);
          if (r.sentencesRemoved) item.diary.push(r);
        }
      }
      // ③-b 2026-09-26：记忆搬到结构化目录了（groups\<群号>\<QQ>.md + group.md），冲突条目一样要清掉。
      //      people.md 是派生清单 → 直接删掉，下一次写入会按清理后的档案重新生成。
      const gdir = join(personaDir, 'groups', String(spec.groupId));
      if (existsSync(gdir)) {
        for (const f of readdirSync(gdir)) {
          if (!/\.md$/.test(f)) continue;
          const full = join(gdir, f);
          if (f === 'people.md') continue;
          const r = cleanPeopleMemoFile(full, spec, fileOpts);
          if (r.pointsRemoved) item.people.push(r);
        }
        try {
          const idx = join(gdir, 'people.md');
          if (existsSync(idx) && item.people.some((p) => p.pointsRemoved)) unlinkSync(idx);
        } catch { /* 下次写入会自动重建，删不掉也不影响 */ }
      }
    }

    // ④ config.json 残留
    item.config = cleanGroupResidue(join(root, 'config.json'), spec, fileOpts);

    const changed = item.removed > 0
      || (item.memory && (item.memory.saysRemoved || item.memory.tasksCleared))
      || item.people.some((p) => p.pointsRemoved)
      || item.diary.length
      || (item.selfSays && item.selfSays.rowsRemoved)
      || (item.config && (item.config.selfMsgsRemoved || item.config.accuseCleared.length));
    item.changed = !!changed;
    if (changed) summary.changed = true;
    summary.totalRemovedLogs += item.removed;
    summary.logsBefore += item.before;
    summary.logsAfter += item.after;
    summary.items.push(item);

    if (!opts.silent) {
      log(`🧽 清除「${spec.note}」：群 ${item.groupId} 日志 ${item.before} → ${item.after}（删 ${item.removed} 条）`
        + `${item.memory?.saysRemoved ? `，短期记忆 -${item.memory.saysRemoved} 条` : ''}`
        + `${item.people.some((p) => p.pointsRemoved) ? `，熟人备忘 -${item.people.reduce((a, p) => a + p.pointsRemoved, 0)} 条要点` : ''}`
        + `${item.selfSays?.rowsRemoved ? `，我说过的话 -${item.selfSays.rowsRemoved} 条` : ''}`
        + `${item.config?.selfMsgsRemoved ? `，self_msgs -${item.config.selfMsgsRemoved}` : ''}`);
    }
    // 面板日志：爸爸要求明确留一行说明
    if (panel && changed) {
      const parts = [];
      if (item.removed) parts.push(`聊天记录 -${item.removed}`);
      if (item.memory?.saysRemoved) parts.push(`短期记忆 -${item.memory.saysRemoved}`);
      const points = item.people.reduce((a, p) => a + p.pointsRemoved, 0);
      if (points) parts.push(`熟人备忘 -${points}`);
      if (item.selfSays?.rowsRemoved) parts.push(`我说过的话 -${item.selfSays.rowsRemoved}`);
      if (item.config?.selfMsgsRemoved) parts.push(`self_msgs -${item.config.selfMsgsRemoved}`);
      if (item.config?.accuseCleared.length) parts.push(`accuse_streak -${item.config.accuseCleared.length}`);
      const sentences = item.diary.reduce((a, d) => a + d.sentencesRemoved, 0);
      if (sentences) parts.push(`日记 -${sentences}`);
      const total = item.removed + (item.memory?.saysRemoved || 0) + points
        + (item.selfSays?.rowsRemoved || 0)
        + (item.config?.selfMsgsRemoved || 0) + sentences;
      panel(`🧽 已按主人要求清除「${spec.note}」（${total} 条：${parts.join('，')}）；聊天记录 ${item.before} → ${item.after}`);
    }
  }
  return summary;
}

/** data/agent_memory*.json（正式文件 + 自测/备份文件都算） */
export function agentMemoryFiles(root) {
  const out = [];
  const dir = join(root, 'data');
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    if (/^agent_memory.*\.json$/.test(f)) out.push(join(dir, f));
  }
  return out;
}
