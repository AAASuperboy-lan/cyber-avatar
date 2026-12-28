// 全局视野（2026-09-29 爸爸要的）：
//   「记忆部分改为全局记忆，同时知道关于所有群聊的消息·记忆和群友。现在区分人应该用 QQ 号，
//     但是在聊天中只会提到该群友的昵称，这样子可以跨群认人。同时保留为每个群创建单独的群记忆
//     和当日总记忆的功能。」
//
// 所以这里**只做"只读聚合"**，一个字都不动原来那套按群的记忆：
//   · 每个群自己的 group.md / daily_<日期>.md / <QQ>.md / people.md —— 原样保留（那是"本群视角"）
//   · 这里把它们**汇总成一份跨群的全局视野**：按 **QQ 号**认人（同一个人在不同群可能换昵称），
//     以及"每个群最近在聊什么"
//   · 结果两用：① 生成 data/persona/people_index.md（给人看的全局人物索引，按 QQ 排）
//                ② renderGlobalBlock() 产出提示词里那一段【全局视野】
//
// 分界线（写死在提示词里）：**认得人 ≠ 能把别群的事说出来**。内容仍然不串门。
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export const GLOBAL_LIMITS = {
  people: 40,        // 提示词里最多列多少个群友
  groups: 14,        // 最多列多少个群的近况
  // 🧰 2026-10-21「压一压」：每人 3 条印象改成 2 条 —— 三段印象里最长的是"最近聊了什么"，
  //    留着 2 条就够认人；空出来的预算能多列几个人（认人比细节重要）。
  pointsPerPerson: 2,
  dailyLines: 3,     // 每个群取最近一天的几条
  groupLines: 2,     // 每个群取群级长期记忆的几条
  // 这一段总长上限（提示词要省着用）。3200 → 2500：这一段以前会把后面那两句
  // "认得人 ≠ 把别群的事说出来 / 查人用 qq_whois"给挤掉（截断是砍尾巴的），
  // 现在尾巴**先预留**，只压中间的名单（见 renderGlobalBlock）。
  blockChars: 1000,   // 2026-12-27 瘦身：全局视野 2500 → 1000（认人够用；按名字查人仍走 qq_whois）
};

function personaRoot() {
  return process.env.CYBER_AVATAR_PERSONA_DIR || join(ROOT, 'data', 'persona');
}
function groupsRoot() { return join(personaRoot(), 'groups'); }
function readText(p) { try { return readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch { return ''; } }
function stripMeta(text) {
  // 去掉开头那段 `>` 元信息引用块（面板不显示它，提示词里更不该占地方）
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const keep = [];
  let started = false;
  for (const l of lines) {
    if (!started) {
      const t = l.trim();
      if (t.startsWith('>')) continue;
      if (t === '' || t.startsWith('#')) { keep.push(l); continue; }
      started = true;
    }
    keep.push(l);
  }
  return keep.join('\n').trim();
}
function oneLine(s, n = 120) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length <= n ? t : t.slice(0, n) + '…';
}
/** 只留要点行（列表项 / 已经去掉标题和元信息的正文） */
function bullets(text, n) {
  return String(text || '').replace(/\r\n/g, '\n').split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[-*·]\s+/.test(l))
    .map((l) => l.replace(/^[-*·]\s+/, ''))
    .slice(0, Math.max(0, n));
}

/** 所有群号（data/persona/groups 下的数字目录） */
export function allGroupIds() {
  try {
    return readdirSync(groupsRoot(), { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^\d{4,}$/.test(e.name))
      .map((e) => e.name);
  } catch { return []; }
}

/** 群名：优先 config.groups[gid].name，其次群级记忆/每日记忆的标题 */
export function groupNameOf(gid, cfg = null) {
  const g = cfg && cfg.groups && cfg.groups[gid];
  if (g && g.name) return String(g.name);
  const t = readText(join(groupsRoot(), String(gid), 'group.md'));
  const m = t.match(/^#\s*群\s*\d+\s*的群级记忆[^\n]*$/m);
  if (m) return '';
  return '';
}

/** 某个群有哪几天的每日群记忆（新的在前） */
export function dayDatesOf(gid) {
  try {
    return readdirSync(join(groupsRoot(), String(gid)))
      .map((f) => (f.match(/^daily_(\d{4}-\d{2}-\d{2})\.md$/) || [])[1])
      .filter(Boolean)
      .sort()
      .reverse();
  } catch { return []; }
}

/**
 * 按 QQ 号聚合的全局人物视图。
 *
 * ⚠ 这个函数会被**每次拼提示词**时调用（每条消息一次），所以要带缓存：
 *   读一遍所有群的群友档案在人多的时候是几百个文件，不能每条消息都全量扫。
 *   缓存 5 分钟（TTL 内直接返回上次结果）。
 * @returns {Array<{qq:string, names:Record<string,string>, groups:string[], lastTs:number, lastAt:string, points:string[]}>}
 */
const CACHE_TTL_MS = 5 * 60 * 1000;
let _cache = { peopleAt: 0, people: null, groupsAt: 0, groups: null };
export function invalidateGlobalCache() { _cache = { peopleAt: 0, people: null, groupsAt: 0, groups: null }; }

export function globalPeople({ limit = 0, maxPoints = GLOBAL_LIMITS.pointsPerPerson, now = Date.now() } = {}) {
  if (_cache.people && now - _cache.peopleAt < CACHE_TTL_MS && maxPoints === GLOBAL_LIMITS.pointsPerPerson) {
    const c = _cache.people;
    return limit > 0 ? c.slice(0, limit) : c;
  }
  const byQq = new Map();
  for (const gid of allGroupIds()) {
    const dir = join(groupsRoot(), gid);
    let files = [];
    try { files = readdirSync(dir); } catch { continue; }
    for (const f of files) {
      const m = f.match(/^(\d{5,})\.md$/);
      if (!m) continue;
      const qq = m[1];
      const txt = readText(join(dir, f));
      if (!txt) continue;
      const nameM = txt.match(/^#\s*群友档案\s*·\s*(.+?)（\d{4,}）/m);
      const name = nameM ? nameM[1].trim() : '';
      const head = txt.match(/最近说话\s*([0-9:\-\s]+)/);
      const lastAt = head ? head[1].trim() : '';
      const pts = bullets(stripMeta(txt), maxPoints);
      const cur = byQq.get(qq) || { qq, names: {}, groups: [], lastTs: 0, lastAt: '', points: [] };
      if (name) cur.names[gid] = name;
      if (!cur.groups.includes(gid)) cur.groups.push(gid);
      if (lastAt && lastAt > cur.lastAt) cur.lastAt = lastAt;
      for (const p of pts) if (cur.points.length < maxPoints && !cur.points.includes(p)) cur.points.push(p);
      byQq.set(qq, cur);
    }
  }
  const out = [...byQq.values()].sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
  if (maxPoints === GLOBAL_LIMITS.pointsPerPerson) { _cache.people = out; _cache.peopleAt = now; }
  return limit > 0 ? out.slice(0, limit) : out;
}

/** 每个群最近在聊什么（群级长期记忆 + 最近一天的每日群记忆）——同样带 5 分钟缓存 */
export function globalGroups({ cfg = null, limit = 0, now = Date.now() } = {}) {
  if (_cache.groups && now - _cache.groupsAt < CACHE_TTL_MS) {
    const c = _cache.groups;
    return limit > 0 ? c.slice(0, limit) : c;
  }
  const gids = allGroupIds();
  const out = gids.map((gid) => {
    const dir = join(groupsRoot(), gid);
    const days = dayDatesOf(gid);
    const latest = days[0] || '';
    const dailyText = latest ? stripMeta(readText(join(dir, `daily_${latest}.md`))) : '';
    const groupText = stripMeta(readText(join(dir, 'group.md')));
    return {
      gid,
      name: (cfg && cfg.groups && cfg.groups[gid] && cfg.groups[gid].name) || '',
      latestDay: latest,
      daily: bullets(dailyText, GLOBAL_LIMITS.dailyLines),
      group: bullets(groupText, GLOBAL_LIMITS.groupLines),
      allowed: !!(cfg && cfg.groups && cfg.groups[gid] && cfg.groups[gid].allowed),
      mtime: (() => { try { return statSync(dir).mtimeMs; } catch { return 0; } })(),
    };
  }).sort((a, b) => b.mtime - a.mtime);
  _cache.groups = out; _cache.groupsAt = now;
  return limit > 0 ? out.slice(0, limit) : out;
}

/**
 * 提示词里的【全局视野】那一段。
 * @param {{cfg?:object, now?:number, maxPeople?:number, maxGroups?:number}} opts
 */
export function renderGlobalBlock({ cfg = null, maxPeople = GLOBAL_LIMITS.people, maxGroups = GLOBAL_LIMITS.groups } = {}) {
  const people = globalPeople({ limit: maxPeople });
  const groups = globalGroups({ cfg, limit: maxGroups });
  if (!people.length && !groups.length) return '';
  const nn = (p) => Object.entries(p.names).map(([g, name]) => `${(cfg && cfg.groups && cfg.groups[g] && cfg.groups[g].name) || g}=${name}`).join('，');
  // ① 头（标题 + 人数）
  const head = [];
  head.push('【全局视野（你自己的记忆，跨所有群）】');
  head.push(`- 你一共认得 ${people.length} 个人、${groups.length} 个群（下面是最近活跃的一部分）。`);
  // ② 中间的名单（**这是唯一被裁剪的部分**）
  const body = [];
  if (people.length) {
    body.push('- 群友（**用 QQ 号认人**：同一个 QQ 号在哪个群都是同一个人，只是昵称可能不一样）：');
    for (const p of people) {
      const names = nn(p) || '（还没记到昵称）';
      const pts = p.points.length ? `；印象：${p.points.map((x) => oneLine(x, 40)).join(' / ')}` : '';
      body.push(`  · ${p.qq}（${oneLine(names, 60)}）${p.lastAt ? `最近 ${p.lastAt.slice(5, 16)}` : ''}${pts}`);
    }
  }
  if (groups.length) {
    body.push('- 各群最近在聊什么（只给你自己当背景，别当谈资）：');
    for (const g of groups) {
      const bits = [...g.daily.map((x) => oneLine(x, 46)), ...g.group.map((x) => oneLine(x, 30))].slice(0, 3);
      body.push(`  · ${g.gid}${g.name ? `（${oneLine(g.name, 20)}）` : ''}${g.allowed ? '' : '［未允许］'}${g.latestDay ? ` ${g.latestDay}` : ''}：${bits.length ? bits.join('；') : '（还没有内容）'}`);
    }
  }
  // ③ 尾巴（规矩，**永远不许被截掉**）
  const tail = [];
  tail.push('- ⚠ 用法边界：**认得人 ≠ 能把别群的事说出来**。你可以用这些认人、接话、判断他是谁；'
    + '但**绝不许**把 A 群的人、事、聊天内容讲给 B 群的人听，也不许说"你在别的群说过/做过什么"——'
    + '当前这个群以外的一切，都只在你脑子里，不出口。');
  // 🔎 2026-10-15：这一段是"最近活跃的 N 个人"，**不是**完整索引，而且印象会占掉大半篇幅 ——
  //   要按名字找人时别在这里硬找，用 qq_whois（它跨全部档案 + 群聊日志里的旧名字，且不会被截断）。
  tail.push('- 🔎 这上面只是**最近活跃的一部分**，不是全部；**要按名字查某个人是谁/以前叫什么 → 调 `qq_whois`**'
    + '（填名字或 QQ 号；它会翻遍所有群的档案和群聊日志里的旧名字，结果不会被截断）。');
  const TAIL_TEXT = tail.join('\n');
  // ④ 按"总长 ≤ blockChars"收中间部分（按整行收，不切半句），收不下就明确说还有谁没列
  const budget = Math.max(0, GLOBAL_LIMITS.blockChars - head.join('\n').length - TAIL_TEXT.length - 2);
  const keep = [];
  let used = 0;
  for (const l of body) {
    if (used + l.length + 1 > budget) break;
    keep.push(l);
    used += l.length + 1;
  }
  const cut = keep.length < body.length;
  const lines = [...head, ...keep];
  if (cut) lines.push('…（全局视野太长，这里只列了最近活跃的那部分；要查具体某个人，用 qq_whois）');
  lines.push(TAIL_TEXT);
  return lines.join('\n');
}

/** 写一份给人看的全局人物索引 data/persona/people_index.md（按 QQ 聚合，跨群） */
export function writePeopleIndex({ cfg = null } = {}) {
  const people = globalPeople({});
  const groups = globalGroups({ cfg });
  const now = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())} ${p2(now.getHours())}:${p2(now.getMinutes())}:${p2(now.getSeconds())}`;
  const gname = (g) => (cfg && cfg.groups && cfg.groups[g] && cfg.groups[g].name) || g;
  const lines = [
    '# 全局人物索引（跨群，按 QQ 号认人）',
    '',
    `> 由 tools/global_view（src/global_view.js）自动生成｜更新于 ${stamp}｜共 ${people.length} 人 / ${groups.length} 个群`,
    `> **只读派生视图**：别手改；要改就去改对应群的 groups\\<群号>\\<QQ>.md。`,
    '> 同一个 QQ 号 = 同一个人：他在这几个群里的昵称、以及她对他的印象都并在这里（这样能跨群认人）。',
    '',
    '| QQ | 各群昵称 | 出现过的群 | 最近说话 | 印象要点 |',
    '| --- | --- | --- | --- | --- |',
  ];
  for (const p of people) {
    const names = Object.entries(p.names).map(([g, n]) => `${gname(g)}=${n}`).join('，') || '（没记到）';
    const gs = p.groups.map((g) => gname(g)).join('、');
    lines.push(`| ${p.qq} | ${names} | ${gs} | ${p.lastAt || '（无）'} | ${p.points.map((x) => oneLine(x, 50)).join('；') || '（无）'} |`);
  }
  lines.push('');
  const file = join(personaRoot(), 'people_index.md');
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, lines.join('\n'), 'utf8');
    return { ok: true, file, people: people.length, groups: groups.length };
  } catch (e) { return { ok: false, error: e.message, file }; }
}
