// 🧠 结构化长期记忆（女儿自己维护的那一层：按群 / 按群友 / 全局）
// ─────────────────────────────────────────────────────────────────────────────
// 为什么要有这个文件：以前"记忆"散在三处、各写各的（people_<群号>.md 的表格、
// memory_<群>.md 的流水行、memory.md 的全局流水），于是：
//   · 面板上只能看到"每人最多 3 条要点 + 表格一行"的概括，看不到完整档案；
//   · 群级别的记忆（群规/黑话/梗/重要事件）没有独立的家，混在群友行里；
//   · 全局记忆没有边界，谁都能往里写，很容易把某个群的人/事写进去（跨群泄漏）。
//
// 这一版把存储**只留一套**（老的 people_*.md / memory_*.md / memory.md 由
// tools/migrate_memory.mjs 无损迁进来，迁完就搬走，不再双写）：
//
//   data/persona/groups/<群号>/group.md    群级记忆：群规 / 黑话 / 梗 / 重要事件（带时间，≤60 条）
//   data/persona/groups/<群号>/<QQ>.md     群友档案：称呼/昵称/偏好/关系/历史要点（带时间，≤20 条）
//   data/persona/groups/<群号>/people.md   派生视图：群友清单（由上面的档案自动生成，只读，别手改）
//   data/persona/global.md                 全局记忆：**只放与具体群无关**的内容（跨群常识、爸爸的偏好）
//
// 铁律：
//   · 跨群零泄漏：任何群的档案里不许出现别的群的人或事；全局记忆一律不放某个群的人/事
//     （addGlobalEntry 会主动拦截：提到已知群号、或提到某个群里的群友 QQ/昵称 → 拒收）。
//   · 归并而不是无限追加：同一件事（完全一样 / 一条包含另一条）只留一条，更新旧的、不新增。
//   · 注入提示词**分级且有总上限**：群级 ≤8 条 + 群友 ≤10 人 + 全局 ≤3 条，合计 ≤900 字（memoryDigest）。
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, copyFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { log, logErr, clipText } from './utils.js';
import { isForbiddenTone } from './guard.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 默认的"记忆/人设"根目录。
 * 🔒 离线自测保护（2026-09-26 真实事故）：tools/test_*.mjs 普遍会把 CYBER_AVATAR_CONFIG 指到
 *    data/_test_config.json 这类临时副本上，但**记忆存储**原来还是写真实的 data/persona ——
 *    于是 test_master / test_pc 跑的 qq_remember 真的把"wsf = 巫师飞行棋"写进了主人的
 *    data/persona/groups/100000011/group.md，test_sleep 还凭空造出一个假群目录 groups/888888888/。
 *    规则：测试进程（配置被指到别处）里没显式 setStorePaths 的话，一律写到 data/tmp/_testpersona。
 *    真实机器人不设这两个环境变量（走默认 data/config.json）→ 行为完全不变。
 */
function defaultPersonaRoot() {
  if (process.env.CYBER_AVATAR_PERSONA_DIR) return process.env.CYBER_AVATAR_PERSONA_DIR;
  const cfgEnv = String(process.env.CYBER_AVATAR_CONFIG || '');
  const norm = (p) => String(p).replace(/[\\/]+/g, '/').toLowerCase();
  if (cfgEnv && norm(cfgEnv) !== norm(join(ROOT, 'config.json'))) return join(ROOT, 'data', 'tmp', '_testpersona');
  return join(ROOT, 'data', 'persona');
}

// ---------------- 上限（爸爸 2026-09-26：记忆要更细，所以放得比以前宽得多）----------------
// 爸爸 2026-09-26 补的分类口径（**两类，编号与顺序不许变**）：
//   ① 每日群记忆  data/persona/groups/<群号>/daily_<YYYY-MM-DD>.md（一天一份：今天群里发生了什么 /
//                 今天新见到的群规·黑话·梗 / 今天每个人在群里怎么样）＋ group.md（长期群级记忆，跨天累积）
//   ② 群友记忆    data/persona/groups/<群号>/<QQ>.md（每个人自己的档案：称呼/偏好/关系/历史要点，跨天累积）
// 两类的**文件名与内容都不许混**：群友的跨天要点只进 <QQ>.md；某天的群级事件只进 daily_<日期>.md / group.md。
export const STORE_LIMITS = {
  member_entries: 100,       // ② 群友记忆：每个群友最多 100 条要点（60 → 100，2026-10-13 爸爸问"以前的记忆不会显示？"；这层是**文件存档**，调大不花上下文）
  keep_days: 45,             // ② 裁剪时"每天至少留一条"，最多保这么多天（30 → 45，让"以前"留得久一点）
  members_per_group: 200,    // ② 群友记忆：每个群最多留 200 人（100 → 200；实测有的群档案已经 172 人，100 会把 72 人的档案挤出清单 → 记忆页里点都点不到）
  group_entries: 60,         // ① 群级长期记忆 group.md 最多 60 条（群规/黑话/梗/事件）
  global_entries: 40,        // 全局记忆最多 40 条
  entry_chars: 60,           // 单条要点最长 60 字（以前 40）
  impression_chars: 240,     // ★ 2026-10-13：给群友写的那段"印象"单独放宽到 240 字（普通要点仍是 60）。
                             //   以前印象跟要点共用 60 字 → 印象被硬截成"一句"，爸爸嫌"对群友的印象太单薄"。存储不花上下文；
                             //   进提示词时再单独截到 prompt_impression_chars。
  name_chars: 24,            // 昵称最长 24 字
  // ① 每日群记忆（一天一份）
  daily_events: 12,          // 今天群里发生了什么 ≤12 条
  daily_facts: 12,           // 今天新见到的群规/黑话/梗/重要事件 ≤12 条
  daily_people: 60,          // 今天每个人在群里怎么样 ≤60 人
  daily_entry_chars: 80,     // 每日条目单条长度（比群友要点宽一点，能把"今天"说清楚）
  daily_summary_chars: 160,  // 每日综述长度
  // 注入提示词（两类分开 + 各自封顶 + 总量封顶，绝不把上下文撑爆）
  prompt_daily_days: 2,      // ① 注入最近几天的每日群记忆（今+昨）。⚠ 2026-10-05 爸爸："几天前的话题不提起时还是不要想起吧" —— 曾放宽到 5 天又**收回到 2 天**：注入窗口越宽，她越容易把旧事当"现在的事"讲出来。要"记得住"靠下面的 member_entries（文件层，不花上下文），不是靠多注入。
  prompt_daily: 8,           // ① 每日群记忆 ≤8 行
  prompt_members: 10,        // ② 群友记忆 ≤10 人
  prompt_member_points: 4,   // ② 每个群友提 ≤4 条要点（2026-10-05：2 → 4，这样"她当下想得起来"的不再只有今天那两条）
  prompt_global: 3,          // 全局记忆 ≤3 条（跨群，仍然保留）
  prompt_chars: 1050,        // 两类 + 全局 合计 ≤1050 字（900 → 1050：印象变长了一段，得给它留位置；每轮只多 ~40 token）
  prompt_daily_chars: 330,   // ① 那一段自己的字数软上限
  prompt_member_chars: 760,  // ② 那一段自己的字数软上限（600 → 760，配合更丰富的印象）
  prompt_impression_chars: 120, // ★ 印象进提示词时截到 120 字（存档 240；进上下文只带最要紧的那半段，免得 10 个人把整段挤爆）
  // 🌐 跨群·同一个人（爸爸 2026-10-14："同一个人只需要在同一个人的记忆里做不同群的区分即可"）
  //   —— 同一个人跨群仍是同一个人（按 QQ 号认）；他自己在别的群跟你之间发生过的事，
  //      等他**本人**问起"你还记不记得我们之间发生过什么"时可以举例子，但要说清哪个群、平时一个字都不带出来。
  prompt_cross_group: 2,         // 一个人最多列几个"别的群"（列多了把上下文吃掉）
  prompt_cross_group_points: 2,  // 每个别的群最多摘几条要点（给他举例子用的料）
  prompt_cross_group_chars: 60,  // 每个别的群里"印象"那段最多带几个字
  prompt_global_chars: 150,  // 全局那段自己的字数软上限
  prompt_group: 8,           // （兼容旧口径）群级长期记忆 ≤8 条，归在①的输出里
  prompt_group_chars: 240,
  prompt_days: 30,           // ② 群友要点超过这么久没更新就不进提示词（2026-10-05：7 → 30 天，"半个月前提过的事"也该进得来）
  archive_members: 40,       // 一次夜间归档最多整理多少位群友
  archive_lines: 140,        // 夜间归档喂给模型的当天发言条数上限
};

// ---------------- 路径（测试可整体重定向到 data/tmp 下）----------------
// 默认值走 defaultPersonaRoot()：真实运行 = data/persona；离线自测进程 = data/tmp/_testpersona（防污染真实记忆）
export const storePaths = { persona: defaultPersonaRoot() };

export function setStorePaths(p = {}) {
  if (p.persona) storePaths.persona = String(p.persona);
  resetStoreCache();
  resetCrossGroupIndex();
  return { ...storePaths };
}
export function personaDir() { return storePaths.persona; }
export function groupsRoot() { return join(storePaths.persona, 'groups'); }
export function groupDir(gid) { return join(groupsRoot(), safeId(gid)); }
export function groupMemoryPath(gid) { return join(groupDir(gid), 'group.md'); }
export function memberPath(gid, qq) { return join(groupDir(gid), `${digits(qq)}.md`); }
export function memberIndexPath(gid) { return join(groupDir(gid), 'people.md'); }
export function globalMemoryPath() { return join(storePaths.persona, 'global.md'); }

/** 群号只留字母数字点横线（跟老 people_<群号>.md 的取名规则一致，含 'dm'） */
function safeId(v) { return String(v ?? '').replace(/[^\w.-]/g, ''); }
function digits(v) { return String(v ?? '').replace(/\D/g, ''); }
function isGid(v) { return /^\d{4,}$/.test(String(v ?? '')); }

// ---------------- 时间 ----------------
const pad2 = (n) => String(n).padStart(2, '0');
export function msOf(t) {
  const v = Number(t) || 0;
  return v > 1e12 ? v : v * 1000;
}
export function fmtTime(ms) {
  const d = new Date(Number(ms) || 0);
  if (!Number.isFinite(d.getTime())) return '1970-01-01 00:00:00';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}
export function parseStamp(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return 0;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0), 0);
  const t = d.getTime();
  return Number.isFinite(t) ? t : 0;
}
const num = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);

// ---------------- 文本清洗 ----------------
/** 单元格/条目：不许有换行和竖线（会把 Markdown 表格和条目结构撑坏） */
export function oneLine(s) {
  return String(s ?? '').replace(/[\r\n|]/g, ' ').replace(/\s+/g, ' ').trim();
}
export function cleanText(s, max = STORE_LIMITS.entry_chars) {
  const t = oneLine(s);
  return t.length > max ? t.slice(0, max) : t;
}
export function cleanName(s) { return oneLine(s).slice(0, STORE_LIMITS.name_chars); }

/** 要点去重用的归一化：去掉标点/空格/大小写差异 */
export function normText(s) {
  return String(s || '')
    .replace(/[\s，。、！？!?.,；;：:~～"'“”‘’（）()\[\]【】…—\-·｜|]/g, '')
    .toLowerCase();
}

// ---------------- 发言价值判定（原 people.js 的逻辑，搬到这里给两边共用）----------------
export function usableText(text, opts = {}) {
  const minText = num(opts.minText, 2);
  const raw = String(text ?? '');
  if (!raw.trim()) return '';
  const plain = raw
    .replace(/\[CQ:[^\]]*\]/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\s+/g, '');
  const core = plain.replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}，。、！？!?.,；;：:~～"'“”‘’（）()\[\]【】…—\-·]/gu, '');
  if (core.length < minText) return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, 120);
}

/** 模型不给力时的退路：把原话变成一句能看的要点（"问过：作业是啥"） */
export function rawPoint(text) {
  const t = String(text ?? '')
    .replace(/\[CQ:[^\]]*\]/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!t) return '';
  const core = t.length > 24 ? `${t.slice(0, 24)}…` : t;
  const asking = /[?？]|吗|呢|怎么|为什么|啥|什么|多少|哪个|哪儿|帮我|在不|在么/.test(t);
  return `${asking ? '问过' : '聊到'}：${core}`.slice(0, STORE_LIMITS.entry_chars);
}

// ---------------- 条目结构 ----------------
// entry = { ts:毫秒, tag:'群规'|'黑话'|'梗'|'事件'|'称呼'|'偏好'|'关系'|'' , text:string }
export function makeEntry(input, fallbackTs = Date.now()) {
  if (input == null) return null;
  let ts = fallbackTs, tag = '', text = '';
  if (typeof input === 'string') text = input;
  else if (typeof input === 'object') {
    ts = Number(input.ts) || Number(input.t) || fallbackTs;
    tag = oneLine(input.tag || '').slice(0, 8);
    text = String(input.text ?? input.point ?? '');
  }
  // ★ 2026-10-13：印象单独放宽（240 字）。以前所有条目一律 cleanText 到 60 字 —— 模型写多长都白搭，
  //   落盘时就被砍成一句，这就是"印象只有一句、太单薄"的最后一层原因。
  text = cleanText(text, tag === '印象' ? STORE_LIMITS.impression_chars : STORE_LIMITS.entry_chars);
  if (!text) return null;
  if (isForbiddenTone(text)) return null;   // 🚫 骂人/羞辱的话绝不沉淀进长期记忆
  return { ts: Number(ts) || fallbackTs, tag: tag.replace(/[\[\]]/g, ''), text };
}

/** 条目里"重要"的标签（提示词里优先给这几类，别被流水要点挤掉） */
const IMPORTANT_TAGS = ['群规', '规则', '黑话', '梗', '禁忌', '事件'];

/**
 * 归并：同一件事只留一条（完全一样 / 一条包含另一条 → 当成同一件事，用更完整的那条替换）。
 * 时间取两者里**较早**的那个 —— 那是"她第一次知道这事"的日子。
 *
 * ⚠ 2026-10-01 改（爸爸："这对群友记忆怎么就一天啊"）：
 *   原来取 `Math.max(old.ts, e.ts)`，于是**同一个事实每晚重复出现时，日期就一路往后跳**，
 *   档案里所有条目最后都变成"今天"，看上去只有一天的经历。
 *   改成取较早的时间：同一件事记第二遍、第三遍，日期还是最初那天。
 */
export function mergeEntryList(oldList = [], incoming = [], cap = STORE_LIMITS.member_entries) {
  const out = [];
  for (const raw of (Array.isArray(oldList) ? oldList : [])) {
    const e = makeEntry(raw);
    if (e) out.push(e);
  }
  const list = Array.isArray(incoming) ? incoming : [incoming];
  for (const raw of list) {
    const e = makeEntry(raw);
    if (!e) continue;
    const n = normText(e.text);
    if (!n) continue;
    let hitIdx = -1;
    for (let i = 0; i < out.length; i++) {
      const on = normText(out[i].text);
      if (on === n || on.includes(n) || n.includes(on)) { hitIdx = i; break; }
    }
    if (hitIdx >= 0) {
      const old = out.splice(hitIdx, 1)[0];
      const keep = e.text.length >= old.text.length ? e.text : old.text;
      out.push({ ts: Math.min(old.ts, e.ts), tag: e.tag || old.tag, text: keep });
    } else {
      out.push(e);
    }
  }
  out.sort((a, b) => a.ts - b.ts);
  return out.slice(-Math.max(1, cap));
}

/** 两段文字是不是"同一件事"（给归并时对时间用）：包含关系，或 2-gram 重叠 ≥60%
 *  ⚠ 太短的句子（<6 字）只认包含关系：「第 1 件事」和「第 2 件事」这种 2-gram 重叠率虚高，
 *    不能凭它判成同一件事（否则老条目会被误当成"已被吸收"而淘汰）。 */
export function sameFact(a, b) {
  const x = normText(a).replace(/\s+/g, '');
  const y = normText(b).replace(/\s+/g, '');
  if (!x || !y) return false;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  if (Math.min(x.length, y.length) < 6) return false;
  const grams = (s) => { const o = new Set(); for (let i = 0; i + 2 <= s.length; i++) o.add(s.slice(i, i + 2)); return o; };
  const gx = grams(x), gy = grams(y);
  if (!gx.size || !gy.size) return false;
  let hit = 0;
  for (const g of gy) if (gx.has(g)) hit++;
  return hit / gy.size >= 0.6;
}

/**
 * 裁剪但**不丢信息**：先保最近 cap 条；更老的条目只有在"已被留下的某条覆盖"时才允许丢，
 * 否则最多再多留 extra 条（硬上限 cap+extra）。
 * 用在每晚的群友档案归并上——爸爸要的是"记得住以前的事"，宁可多留几条，也不许把老记忆挤掉。
 */
/**
 * 裁剪一个"跨天累积"的要点清单，规则是**信息优先**：
 *   ① 最近的 cap 条必留；
 *   ② ★ 更早的条目里，**每一天至少留一条**（2026-10-05 加，爸爸："群友记忆怎么还是显示一天内的"）；
 *   ③ 再按老规则额外容忍 extra 条零碎老条目。
 *
 * 为什么要 ②：老实现只留 cap + extra 条，而**活跃群友一天就能产出 cap 条以上**
 * （实测 `100000021.md` 一天 48 条、`100000025.md` 正好顶满 20 条的旧上限），
 * 于是 `recent` 把坑全占满、前几天整片被挤掉 —— 档案"覆盖天数"不增反减，
 * 表现就是"群友记忆怎么只有今天的"。加了 ② 之后覆盖天数只会往上走。
 *
 * @param {Array} list
 * @param {number} cap 最近多少条必留（默认 STORE_LIMITS.member_entries）
 * @param {number} extra 额外容忍多少条零碎老条目（默认 10）
 */
export function keepRecentWithoutLosingInfo(list = [], cap = STORE_LIMITS.member_entries, extra = 10, perDay = 3) {
  // ⚠ 2026-10-11 复查加固：默认参数只挡 undefined，挡不住 null —— 老代码 `[...list]` 遇到 null 会
  //   "list is not iterable" 直接抛。这个是**改动前就有的**（备份里一行一样），顺手补上。
  const sorted = [...(Array.isArray(list) ? list : [])].sort((a, b) => a.ts - b.ts);
  if (sorted.length <= cap) return sorted;
  const recent = sorted.slice(-cap);                 // 最近的 cap 条：必留
  const older = sorted.slice(0, sorted.length - cap);
  const dayOf = (e) => fmtTime(e.ts).slice(0, 10);   // YYYY-MM-DD

  // ② 给"recent 里没出现过的每一天"各留 perDay 条（默认 3 条，取那天最晚的几条最有代表性）
  //    ★ 2026-10-11（爸爸："记忆页我看不到以前的记忆 / 对群友性格的应该要结合以前的记忆"）：
  //    以前这里**每天只留 1 条**，而白天那条"熟人备忘压缩"走的是别的路径、硬截断到 60 条 →
  //    实测 100000021.md 的头变成「共 60 条要点｜**覆盖 1 天**（最早 2026-10-11）」：
  //    活跃群友一天就说满 60 条，前几天整片被挤掉 —— 记忆页里自然"看不到以前的"。
  //    现在每天留 perDay 条，且**白天/夜里两条写入路径都用这个函数**。
  //    天数上限 keep_days，免得一个半年的老档案把文件撑爆；超了就从**最早的**那天开始丢。
  const recentDays = new Set(recent.map(dayOf));
  const byDay = new Map();                           // 天 -> [该天挑中的几条]
  for (const e of older) {
    const d = dayOf(e);
    if (recentDays.has(d)) continue;                 // 这一天在 recent 里已经有代表了
    if (recent.some((r) => sameFact(r.text, e.text))) continue;   // 内容已被新条目吸收 → 可以丢
    const arr = byDay.get(d) || [];
    arr.push(e);
    while (arr.length > perDay) arr.shift();         // 只留这天最晚的 perDay 条
    byDay.set(d, arr);
  }
  let kept = [...byDay.keys()].sort().flatMap((d) => byDay.get(d));
  const maxDays = Math.max(1, Number(STORE_LIMITS.keep_days) || 30);
  if (byDay.size > maxDays) {
    const keepFrom = [...byDay.keys()].sort().slice(-maxDays);
    kept = keepFrom.flatMap((d) => byDay.get(d));
  }

  // ★ 2026-10-11 修（爸爸："记忆页看不到以前的记忆" 排查时发现的副作用）：
  //   `[印象]` 那条**永远不许被裁掉** —— 它只有一个名额（同一个群友只留一条），
  //   掉一次就等于"她对这个人是什么感觉"整条没了，而且要等到下一次夜间归档才可能补回来。
  //   实测确实发生过：`100000002/100000021.md` 的 [印象] 被当普通要点裁没了（已从备份恢复）。
  const mustKeep = sorted.filter((e) => e && e.tag === '印象');
  for (const e of mustKeep) {
    if (!kept.includes(e) && !recent.includes(e)) kept.push(e);
  }

  // ③ 再按老规则补 extra 条（信息优先：宁可多留一条零碎老事实）
  let added = 0;
  for (const e of older) {
    if (added >= extra) break;
    if (kept.includes(e)) continue;
    if (recent.some((r) => sameFact(r.text, e.text))) continue;
    if (kept.some((k) => sameFact(k.text, e.text))) continue;
    kept.push(e);
    added++;
  }
  return [...kept, ...recent].sort((a, b) => a.ts - b.ts);
}

/**
 * 🗓 **跨天抽样**：把一个群友档案里的要点挑成"能代表不同日子"的 n 条。
 *
 * 爸爸 2026-10-11："她对别人性格的评价好像只有一天，以前的记忆没算上。"
 * 查下来是**取用**这一层的问题（档案里明明存着前几天的）：
 *   · 注入提示词时以前是 `slice(-pPts)` —— 只取**最新** 4 条。活跃群友一天能产出几十条，
 *     于是"最新 4 条"全是今天甚至刚刚的 → 她想起这个人时看到的永远只有今天；
 *   · 每晚写"印象"时喂给模型的也是 `slice(-12)` —— 同理，全是当天的。
 * 规则：最近的 `newest` 条照留；剩下的名额**在更早的日子之间均匀取**（每天取最早那条，
 * 保住"最初/一贯就是这样"的信息），内容跟 recent 重复的不再占位。
 *
 * @param {Array} entries 档案里的条目（自动跳过 [印象]）
 * @param {number} n 一共要几条
 * @param {{newest?:number}} [opts] newest：其中最近的几条（默认 2）
 * @returns {Array<{text:string, ts:number, early:boolean}>} 按时间正序；early=true 表示不是最近那天的
 */
export function spreadMemberPoints(entries = [], n = 4, { newest = 2 } = {}) {
  const pts = (Array.isArray(entries) ? entries : [])
    .filter((e) => e && e.text && e.tag !== '印象')
    .sort((a, b) => a.ts - b.ts);
  const want = Math.max(1, Number(n) || 1);
  const dayOf = (e) => fmtTime(e.ts).slice(0, 10);
  // ⚠ "早先"判据是**相对最新那天**（不是"有没有被截断"）：
  //   档案里只有 5 条、横跨 5 天时，这几天之前记的照样要标出来——
  //   第一版写成"没截断就全 early:false"，实测那 5 条全被当成"最近的事"，标注等于没写。
  const lastDayOf = (arr) => (arr.length ? dayOf(arr[arr.length - 1]) : '');
  const lastDay = lastDayOf(pts);
  if (pts.length <= want) return pts.map((e) => ({ text: e.text, ts: e.ts, early: dayOf(e) !== lastDay }));

  const keepNewest = Math.max(0, Math.min(Number(newest) || 0, want));
  const recent = pts.slice(pts.length - keepNewest);
  const older = pts.slice(0, pts.length - keepNewest);

  const byDay = new Map();                       // 更早的日子 → 那天最早的一条
  for (const e of older) { const d = dayOf(e); if (!byDay.has(d)) byDay.set(d, e); }
  // 先只用"**不是最近那天**"的日子（那几天本来就没被 recent 代表）；
  // 日子不够时再把最近那天的更早条目拿来凑（宁可重复一天，也不要空着名额）。
  const pickFrom = (keys) => {
    const need = want - recent.length;
    const out = [];
    for (let k = 0; k < need && keys.length; k++) {
      const idx = need === 1 ? 0 : Math.round((k * (keys.length - 1)) / (need - 1));
      const e = byDay.get(keys[idx]);
      if (e && !out.includes(e)) out.push(e);
    }
    return out;
  };
  const earlyDays = [...byDay.keys()].filter((d) => d !== lastDay).sort();
  const picked = pickFrom(earlyDays);
  if (picked.length < want - recent.length) {
    for (const e of pickFrom([...byDay.keys()].sort())) if (!picked.includes(e)) picked.push(e);
  }
  for (const e of [...older].reverse()) {        // 日子不够 → 用剩下的老条目补
    if (picked.length >= want - recent.length) break;
    if (!picked.includes(e)) picked.push(e);
  }
  return [...picked, ...recent].sort((a, b) => a.ts - b.ts)
    .map((e) => ({ text: e.text, ts: e.ts, early: dayOf(e) !== lastDay }));
}

/**
 * 📝 每晚归档时，喂给模型的"这个人"那一段（抽出来是为了能自测）。
 * 以前这里只喂 `slice(-12)` 条要点 → 模型只能看见"今天"，写出来的印象自然只有一天。
 * 现在喂：档案规模 + 覆盖天数 + 上次的印象 + **跨天抽样**的要点 + 今天他说的话。
 */
export function memberImpressionBody({ qq = '', name = '', entries = [], texts = [] } = {}) {
  const all = (Array.isArray(entries) ? entries : []).filter((e) => e && e.text);
  const pts = all.filter((e) => e.tag !== '印象');
  const days = [...new Set(all.map((e) => fmtTime(e.ts).slice(0, 10)))].filter(Boolean).sort();
  const out = [];
  out.push(`【QQ ${qq}｜昵称 ${name || qq}｜现有 ${pts.length} 条要点｜覆盖 ${days.length} 天${days.length ? `（最早 ${days[0]}）` : ''}】`);
  const oldImp = all.find((e) => e.tag === '印象');
  if (oldImp) out.push(`  （上次的印象：${clipText(oldImp.text, 220)}）`);
  const spread = spreadMemberPoints(all, 14, { newest: 6 });
  if (spread.length) {
    out.push('  跨天要点（标了「早先」的是前几天记的，别当成今天的事）：');
    for (const s of spread) out.push(`  - ${s.early ? '早先｜' : ''}${clipText(s.text, 40)}`);
  }
  if (Array.isArray(texts) && texts.length) {
    out.push('  今天他说了：');
    for (const t of texts.slice(-4)) out.push(`  - ${clipText(t, 60)}`);
  }
  out.push('');
  return out;
}

// ---------------- 🌐 跨群 · 同一个人（爸爸 2026-10-14）----------------
//   "全局记忆是指有些人同时有几个群聊，对相同的人只需要在同一个人的记忆里做不同群的区分即可，
//    这样这种人问她记不记得自己和她之间发生过什么事情的时候她能举一些隔壁群的例子，
//    但是平时聊天不会把不同群聊搞混。"
//   → 同一个人跨群仍是同一个人（按 QQ 号认）；他在这几个群里跟你之间发生的事，都算"你俩的历史"。
//     平时聊天**只准说本群的事**（跨群零泄漏铁律不变）；但**他本人**问起"你俩之间"时，你该举得出
//     隔壁群的例子 —— 所以这里给别的群那边留一点**带群名标记**的料，并写死"什么时候才能用"。
let crossIndexCache = { at: 0, map: null };

/** 清掉"谁在哪些群"的索引缓存（换目录 / 写完档案后可以调） */
export function resetCrossGroupIndex() { crossIndexCache = { at: 0, map: null }; }

/** qq → 他在哪些群有档案（60 秒缓存；只 readdir 名字，不读内容） */
function crossIndex() {
  const now = Date.now();
  if (crossIndexCache.map && now - crossIndexCache.at < 60000) return crossIndexCache.map;
  const map = new Map();
  try {
    const base = groupsRoot();
    for (const e of readdirSync(base, { withFileTypes: true })) {
      if (!e.isDirectory() || !/^\d+$/.test(e.name)) continue;
      let files = [];
      try { files = readdirSync(join(base, e.name)); } catch { continue; }
      for (const f of files) {
        const m = f.match(/^(\d{4,})\.md$/);
        if (!m) continue;
        const arr = map.get(m[1]) || [];
        arr.push(e.name);
        map.set(m[1], arr);
      }
    }
  } catch { /* 没这个目录就当没有 */ }
  crossIndexCache = { at: now, map };
  return map;
}

/** 这个 QQ 在哪些群有档案（跨群认人用） */
export function groupsOfPerson(qq) {
  return crossIndex().get(String(digits(qq))) || [];
}

/**
 * 把一个 QQ 在**别的群**的档案摘出来（每个群：昵称 + 印象 + 少量要点），给提示词"举隔壁群的例子"用。
 * @param {string} qq
 * @param {{excludeGid?:string, names?:Object, points?:number, maxGroups?:number}} opts
 */
export function personGroupsAcross(qq, opts = {}) {
  const q = digits(qq);
  if (!/^\d{4,}$/.test(q)) return [];
  const exclude = String(opts.excludeGid || '');
  const names = opts.names || {};
  const perGroup = Math.max(1, num(opts.points, STORE_LIMITS.prompt_cross_group_points));
  const maxGroups = Math.max(1, num(opts.maxGroups, STORE_LIMITS.prompt_cross_group));
  const out = [];
  for (const gid of groupsOfPerson(q)) {
    if (gid === exclude) continue;
    let mm = null;
    try { mm = readMember(gid, q); } catch { continue; }
    if (!mm || !mm.entries.length) continue;
    const imp = mm.entries.find((e) => e.tag === '印象');
    const pts = spreadMemberPoints(mm.entries, perGroup, { newest: 1 }).map((x) => clipText(x.text, 40));
    if (!imp && !pts.length) continue;
    out.push({
      gid,
      name: String(names[gid] || ''),
      nickname: mm.name || '',
      impression: imp ? clipText(imp.text, STORE_LIMITS.prompt_cross_group_chars) : '',
      points: pts,
      lastTs: Number(mm.lastTs) || 0,
    });
  }
  out.sort((a, b) => b.lastTs - a.lastTs);
  return out.slice(0, maxGroups);
}

/**
 * 刷新所有"跨群的人"的合并视图文件：data/persona/people/<QQ>.md（只写出现在 2 个及以上群的人）。
 * 派生视图：出问题也不影响各群档案，删了随时能重生成（tools/person_views.mjs）。
 * @returns {number} 写了几份
 */
export function refreshPersonViews(opts = {}) {
  const names = opts.names || {};
  const dir = opts.dir || join(storePaths.persona, 'people');
  let wrote = 0;
  try {
    mkdirSync(dir, { recursive: true });
    for (const [qq, gs] of crossIndex()) {
      if (!Array.isArray(gs) || gs.length < 2) continue;
      const text = personViewText(qq, { names, pointsPerGroup: num(opts.pointsPerGroup, 8), maxGroups: 30 });
      writeFileSync(join(dir, qq + '.md'), text + '\n', 'utf8');
      wrote++;
    }
  } catch { /* 派生视图，失败就算了 */ }
  return wrote;
}

/** 人读的"同一个人跨群"合并视图（控制台/排查用；也是 data/persona/people/<QQ>.md 的内容） */export function personViewText(qq, opts = {}) {
  const q = digits(qq);
  const names = opts.names || {};
  const perGroup = Math.max(1, num(opts.pointsPerGroup, 8));
  const maxGroups = Math.max(1, num(opts.maxGroups, 20));
  const list = personGroupsAcross(q, { names, points: perGroup, maxGroups });
  const lines = [`# 同一个人 · ${q}（跨群合并视图）`, ''];
  if (!list.length) {
    lines.push('> 他还没有任何档案（刚认识，或者夜间归档还没写到）。');
    return lines.join('\n');
  }
  if (list.length === 1) {
    lines.push(`> 他只有这一个群的档案：${list[0].name ? `${list[0].name}(${list[0].gid})` : list[0].gid}（**没有跨群** —— 别的群还没他的档）。`);
  } else {
    lines.push(`> 他在 ${list.length} 个群里有档案：${list.map((x) => (x.name ? `${x.name}(${x.gid})` : x.gid)).join('、')}`);
    lines.push('> 同一个 QQ 号跨群都是同一个人。**平时聊天只准说本群的事**；只有**他本人**问起"你俩之间"发生过什么时，才可以举这里的例子，且要说清是哪个群。');
  }
  lines.push('');
  for (const g of list) {
    lines.push(`═══ ${g.name ? g.name + ' ' : ''}(${g.gid}) ═══`);
    let mm = null;
    try { mm = readMember(g.gid, q); } catch { mm = null; }
    if (!mm) { lines.push('（读不到）'); lines.push(''); continue; }
    const imp = mm.entries.find((e) => e.tag === '印象');
    if (imp) lines.push(`【印象】${imp.text}`);
    for (const e of [...mm.entries].filter((x) => x.tag !== '印象').sort((a, b) => b.ts - a.ts).slice(0, perGroup)) {
      lines.push(`- ${fmtTime(e.ts)} ｜${e.tag ? ` [${e.tag}]` : ''} ${e.text}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * 夜间归档第 ② 步（群友档案）给模型的**规则正文**。
 * 2026-10-14 抽成函数：`tools/rewrite_impressions.mjs`（按"跟她最亲近"重写存量印象）
 * 要跟夜间归档用**同一份口径**，不然两边写出来的印象风格会漂。
 */
export function memberImpressionRules() {  return [
    `你在给 QQ 机器人「女儿」做夜间记忆归档的第 ② 步：归并**群友档案**（每个人跨天累积的要点 + 一段印象）。`,
    '只输出 json，形如：{"<QQ>":{"points":["要点","要点"],"impression":"一段印象"}}，key 必须是上面出现过的 QQ 号，不要别的字。',
    `规则一（要点 points）：给出**归并后的完整要点清单**（把旧的零碎条目合成更准确的表述，同义/重复的合并），每条 ≤30 字，最多 ${STORE_LIMITS.member_entries} 条。`,
    '- ⚠ 旧条目里的信息要尽量保留：能合并就合并，合不到一起的照样留着——宁可多一条，也别漏。',
    '- 只写称呼/昵称/偏好/身份/关系/历史要点这类**跨天有用**的东西；**今天群里发生的事不要写这里**（那是第 ① 步的事）。',
    // ★ 2026-10-05 加（爸爸："能不能让她对每个群友进行总结评价"）—— 单独一个 impression 字段，
    //   跟流水要点分开：要点是"记了什么"，印象是"我对他这个人的判断"。
    '规则二（印象 impression）：给每个人写**一段印象**（2~4 句、60~220 字）——"跟他打交道这么些天，我对他这个人的整体感觉"。',
    '⭐ 2026-10-13 爸爸："希望她对群友的印象能再多一点更丰富一些" —— 以前写成"一句（≤40 字）"，现在要**成段**，这几面有几面就写几面：',
    '  ① 性格脾气：急不急、好不好说话、有没有分寸、被怼了什么反应；',
    '  ② 说话风格：话多话少、爱不爱抬杠/复读/开玩笑、常用词或口癖、怎么称呼人；',
    '  ③ 在意的事：爱好、常聊的话题、真正在乎的东西（技术/游戏/生活/情绪）；',
    '  ④ 跟你的关系：他对你是客气、亲近、爱逗你，还是基本不搭理；',
    '  ⑤ 变化与例外：这些天有没有反常、翻车、或者明显变熟/变冷。',
    '- 要**像人在背后评价一个熟人**：可以有态度、可以带点损，但别骂人、别做人身攻击。',
    '- ✅ 合格的样子（长度和层次就是这个目标）：「技术群最爱抬杠的乐子人，嘴上不饶人但没恶意，一聊显卡和帧数就来劲；对我半逗半真，老拿"女儿"起哄，被怼回来也不恼。这两周从只潜水变成天天冒泡，熟得快。」',
    '- ❌ 别只写一句话、别写成事实清单（"他喜欢猫"那是要点不是印象）、别写成客套话（"他是个好群友"）、别编造没根据的性格、别只写今天。',
    '- 如果上次已经给过印象，新印象应该是**在旧印象基础上的修正/加深**（保留仍然成立的部分），不是另起一段。',
    // ★ 2026-10-11 加（爸爸："她对别人性格的评价好像只有一天，以前的记忆没算上"）：
    //   「上次的印象」只有一句、而要点以前只喂最新 12 条（＝今天），于是印象被当天的话牵着走。
    //   现在把跨天要点也喂进去，并且把口径写死：跨天累积、旧判断只要没被推翻就保留。
    '规则三（跨天累积，重要）：印象是**这么些天攒出来的**判断，不是"他今天怎么样"。',
    '- 上面「跨天要点」里标了「早先」的（前几天记的）**和**「上次的印象」都要算进去；今天说的话只是补充。',
    '- 旧印象里**仍然成立**的部分必须保留（可以并进新句、写得更准），**不许因为今天一天的表现在就把前几天形成的判断丢掉**；只有真被推翻时才改口。',
    '- 如果这几天的表现不一致（今天反常/翻车），印象里可以带上这种变化，但别只写今天。',
    '- 只写从发言和旧条目里看得出来的，绝不编造；不要输出解释。',
    '- 🚫 跨群零泄漏：这个群的东西里不许出现别的群的人或事。',
  ];
}

// ---------------- 文件渲染 / 解析 ----------------// 条目行：`- 2026-09-26 01:20:33 ｜ [黑话] wsf 是巫师飞行棋的缩写`
//   时间带秒（同一个群里一分钟内可能记好几条，只到分钟会分不出先后）
const ENTRY_RE = /^-\s*(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?)\s*[｜|]\s*(?:\[([^\]]{1,12})\]\s*)?(.*)$/;

function renderEntryLines(entries) {
  // 新的在上（人读的时候一眼看到最近的）
  return [...entries].sort((a, b) => b.ts - a.ts)
    .map((e) => `- ${fmtTime(e.ts)} ｜${e.tag ? ` [${e.tag}]` : ''} ${e.text}`);
}

function parseEntryLines(text) {
  const rows = [];
  const lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(ENTRY_RE);
    if (!m) continue;
    const ts = parseStamp(m[1]);
    const e = makeEntry({ ts, tag: m[2] || '', text: m[3] }, ts || 0);
    if (e) rows.push({ e, i });
  }
  // 时间戳打平时按"文件里的先后"排（文件里的同秒条目保持写入时的先后顺序）
  rows.sort((a, b) => (a.e.ts - b.e.ts) || (a.i - b.i));
  return rows.map((r) => r.e);
}

function headerOf(text) {
  const m = String(text || '').match(/更新于\s*(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?)/);
  return m ? parseStamp(m[1]) : 0;
}

function ensureDir(dir) { try { mkdirSync(dir, { recursive: true }); } catch { /* ignore */ } }

function readFileOr(file, dflt = '') {
  try { return existsSync(file) ? readFileSync(file, 'utf8') : dflt; } catch { return dflt; }
}

// ---------------- 群级记忆（group.md）----------------
export function readGroupMemory(gid, opts = {}) {
  const out = { gid: String(gid), updatedAt: 0, entries: [] };
  if (!safeId(gid)) return out;
  const file = groupMemoryPath(gid);
  const text = readFileOr(file, '');
  if (!text) return out;
  out.updatedAt = headerOf(text);
  out.entries = parseEntryLines(text).slice(-Math.max(1, num(opts.cap, STORE_LIMITS.group_entries)));
  return out;
}

export function writeGroupMemory(gid, entries, opts = {}) {
  const g = safeId(gid);
  if (!g) return '';
  const list = mergeEntryList([], entries, num(opts.cap, STORE_LIMITS.group_entries));
  const updatedAt = Number(opts.now) || Date.now();
  const dir = groupDir(gid);
  ensureDir(dir);
  const lines = [
    `# 群 ${g} 的群级记忆（群规 / 黑话 / 梗 / 重要事件）`,
    '',
    `> 女儿自己攒的（夜间记忆归档 + 她随口记，可人工修正）｜更新于 ${fmtTime(updatedAt)}｜共 ${list.length} 条（上限 ${STORE_LIMITS.group_entries}）`,
    `> **只属于本群**：别的群的任何人、任何事都不会写进这个文件。`,
    `> 新的在上；有新情况会**更新旧条目**，不是无限往下堆。`,
    '',
    ...renderEntryLines(list),
    '',
  ];
  const file = groupMemoryPath(gid);
  writeFileSync(file, lines.join('\n'), 'utf8');
  clearGroupCache(g);
  return file;
}

/** 追加/更新一条群级记忆（同一件事会被归并，不会无限追加） */
export function addGroupEntry(gid, text, opts = {}) {
  const g = safeId(gid);
  const body = cleanText(text);
  if (!g || !body) return { ok: false, reason: 'empty' };
  if (isForbiddenTone(body)) return { ok: false, reason: 'abusive' };
  const now = Number(opts.ts) || Number(opts.now) || Date.now();
  const cur = readGroupMemory(g);
  const entries = mergeEntryList(cur.entries, [{ ts: now, tag: opts.tag, text: body }], STORE_LIMITS.group_entries);
  writeGroupMemory(g, entries, { now });
  return { ok: true, total: entries.length, path: groupMemoryPath(g) };
}

// ---------------- ① 每日群记忆（groups/<群号>/daily_<YYYY-MM-DD>.md）----------------
// 爸爸 2026-09-26 的分类口径：**① 每日群记忆**是"按天、按群"的那份——
//   今天群里发生了什么 ／ 今天新见到的群规·黑话·梗·重要事件 ／ 今天每个人在群里怎么样。
// 一天一份文件（daily_<日期>.md）；群级**长期**记忆累积在 group.md（跨天，由每天的 daily 归并进来）。
// 🚫 群友**跨天累积的档案**（称呼/偏好/关系/历史要点）不在这里，也不是这个文件写的——
//    那是 ② 群友记忆 groups\<群号>\<QQ>.md。两类的文件名与内容都不许混。
/** 2026-11-04：把日期换算成人话标签（她不用自己做日期算术） */
export function relDayLabel(dateKey, todayKey = dayKeyOf(Date.now())) {
  const a = String(dateKey || '');
  const b = String(todayKey || '');
  if (!a || !b) return a || '';
  if (a === b) return '今天';
  const ms = (k) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(k); return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : NaN; };
  const d1 = ms(a), d0 = ms(b);
  if (!Number.isFinite(d1) || !Number.isFinite(d0)) return a;
  const days = Math.round((d0 - d1) / 86400000);
  if (days === 1) return '昨天';
  if (days === 2) return '前天';
  if (days > 2 && days <= 7) return days + ' 天前';
  return a;
}

export function dayKeyOf(ms) {
  const d = new Date(Number(ms) || Date.now());
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
export function isDayKey(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); }
export function dailyPath(gid, date) { return join(groupDir(gid), `daily_${date}.md`); }

/** 这个群有哪几天的每日群记忆（**新的在前**） */
export function listDailyDates(gid, opts = {}) {
  const g = safeId(gid);
  if (!g) return [];
  const key = `daily:${g}`;
  const cached = cacheGet(key, opts);
  if (cached) return cached;
  const out = [];
  try {
    for (const f of readdirSync(groupDir(g))) {
      const m = f.match(/^daily_(\d{4}-\d{2}-\d{2})\.md$/);
      if (m) out.push(m[1]);
    }
  } catch { /* 群目录还没建 */ }
  out.sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));      // 新的在前
  cacheSet(key, out, opts);
  return out;
}

/** 占位行：空小节写的是"（今天没有…）"，它**不是记忆**，读回来时绝不能当真 */
const PLACEHOLDER_RE = /^[（(]\s*(今天)?(什么|没有|没人|没记下|没见到|没聊|群里很安静|今日无)/;

/**
 * 读某一天的每日群记忆（缺文件就返回空壳，绝不抛错）
 * ⚠ 2026-10-01 修：空小节写进去的占位行「（今天没有新见到的）」以前会被当成**真的记忆**读回来，
 *   再被 mergeDailyIntoGroup 归并进 group.md → 群级长期记忆里长出一条垃圾事件
 *   （爸爸 09-30 的群记忆里就真出现了 `[事件] （今天没有新见到的）`）。现在读的时候直接跳过占位行。
 */
export function readDaily(gid, date, opts = {}) {
  const out = { gid: String(gid), date: String(date), updatedAt: 0, summary: '', events: [], facts: [], people: [] };
  if (!safeId(gid) || !isDayKey(date)) return out;
  const text = readFileOr(dailyPath(gid, date), '');
  if (!text) return out;
  out.updatedAt = headerOf(text);
  const sm = text.match(/^>\s*【今日一句话】(.+)$/m);
  if (sm) out.summary = oneLine(sm[1]).slice(0, STORE_LIMITS.daily_summary_chars);
  // 按 "## 小节" 切开
  const parts = String(text).split(/\n(?=##\s)/);
  for (const part of parts) {
    const nl = part.indexOf('\n');
    const head = (nl < 0 ? part : part.slice(0, nl)).replace(/^#+\s*/, '').trim();
    const bodyLines = (nl < 0 ? '' : part.slice(nl + 1)).split('\n');
    const items = [];
    for (const line of bodyLines) {
      const m = line.match(/^-\s+(.*)$/);
      if (!m || !m[1].trim()) continue;
      const v = m[1].trim();
      if (PLACEHOLDER_RE.test(v)) continue;               // 🚫 占位行不是记忆
      items.push(v);
    }
    if (/今天群里发生了什么|发生了什么/.test(head)) out.events = items.slice(-STORE_LIMITS.daily_events);
    else if (/群规|黑话|梗|重要事件/.test(head)) {
      out.facts = items.map((s) => {
        const m = s.match(/^\[([^\]]{1,8})\]\s*(.*)$/);
        return m ? { tag: m[1], text: m[2] } : { tag: '', text: s };
      }).slice(-STORE_LIMITS.daily_facts);
    } else if (/每个人|群友|人物/.test(head)) {
      out.people = items.map((s) => {
        const m = s.match(/^(.*?)\((\d{4,})\)[：:]\s*(.*)$/);
        return m ? { name: cleanName(m[1]), qq: m[2], text: m[3] } : { name: '', qq: '', text: s };
      }).slice(-STORE_LIMITS.daily_people);
    }
  }
  return out;
}

/** 写某一天的每日群记忆（覆盖式；一天一份，绝不写进群友档案） */
export function writeDaily(gid, date, data = {}, opts = {}) {
  const g = safeId(gid);
  if (!g || !isDayKey(date)) return '';
  const now = Number(opts.now) || Date.now();
  const c = STORE_LIMITS.daily_entry_chars;
  const summary = oneLine(data.summary || '').slice(0, STORE_LIMITS.daily_summary_chars);
  const events = (Array.isArray(data.events) ? data.events : [])
    .map((s) => cleanText(s, c)).filter((s) => s && !isForbiddenTone(s))
    .slice(-STORE_LIMITS.daily_events);
  const facts = (Array.isArray(data.facts) ? data.facts : [])
    .map((x) => (typeof x === 'string' ? { tag: '', text: x } : { tag: oneLine(x.tag || '').slice(0, 8), text: x.text }))
    .map((x) => ({ tag: String(x.tag || '').replace(/[\[\]]/g, ''), text: cleanText(x.text, c) }))
    .filter((x) => x.text && !isForbiddenTone(x.text))
    .slice(-STORE_LIMITS.daily_facts);
  const people = (Array.isArray(data.people) ? data.people : [])
    .map((x) => (typeof x === 'string'
      ? { name: '', qq: '', text: x }
      : { name: cleanName(x.name || ''), qq: digits(x.qq), text: x.text }))
    .map((x) => ({ name: x.name, qq: x.qq, text: cleanText(x.text, c) }))
    .filter((x) => x.text && !isForbiddenTone(x.text))
    .slice(0, STORE_LIMITS.daily_people);
  const lines = [
    `# 群 ${g} · ${date} 每日群记忆（① 按天按群）`,
    '',
    `> 女儿自己写的（夜间记忆归档，可人工修正）｜更新于 ${fmtTime(now)}｜今天的事 ${events.length} 条 · 群规/黑话/梗 ${facts.length} 条 · 今日人物 ${people.length} 人`,
    `> **这是"${date}"这一天的群记忆**：今天群里发生了什么、今天新见到的群规·黑话·梗·重要事件、今天每个人在群里怎么样。`,
    `> 🚫 群友**跨天累积的档案**不在这里 —— 那是 ② 群友记忆（groups\\${g}\\<QQ>.md）。两类的文件名与内容都不许混。`,
    ...(summary ? [`> 【今日一句话】${summary}`] : []),
    '',
    '## 今天群里发生了什么',
    ...(events.length ? events.map((s) => `- ${s}`) : ['- （今天没有值得记下来的事）']),
    '',
    '## 今天新见到的群规 / 黑话 / 梗 / 重要事件',
    ...(facts.length ? facts.map((x) => `- ${x.tag ? `[${x.tag}] ` : ''}${x.text}`) : ['- （今天没有新见到的）']),
    '',
    '## 今天每个人在群里怎么样',
    ...(people.length ? people.map((x) => `- ${x.name || x.qq || '某人'}(${x.qq || '?'})：${x.text}`) : ['- （今天没记下谁）']),
    '',
  ];
  const file = dailyPath(g, date);
  ensureDir(groupDir(g));
  writeFileSync(file, lines.join('\n'), 'utf8');
  clearCacheKey(`daily:${g}`);
  return file;
}

/** 最近 n 天的每日群记忆（**新的在前**），空的天自动跳过 */
export function latestDaily(gid, n = 1, opts = {}) {
  const out = [];
  for (const d of listDailyDates(gid, opts)) {
    if (out.length >= Math.max(1, Number(n) || 1)) break;
    const one = readDaily(gid, d);
    if (one.events.length || one.facts.length || one.people.length || one.summary) out.push(one);
  }
  return out;
}

/**
 * 把"今天新见到的群规/黑话/梗/重要事件"归并进群级**长期**记忆 group.md（跨天累积、去重）。
 * @returns {{added:number, total:number}}
 */
export function mergeDailyIntoGroup(gid, daily, opts = {}) {
  const g = safeId(gid);
  if (!g || !daily) return { added: 0, total: 0 };
  const now = Number(opts.now) || Number(daily.updatedAt) || Date.now();
  const incoming = (Array.isArray(daily.facts) ? daily.facts : [])
    .map((x) => ({ ts: now, tag: x.tag || '事件', text: x.text }));
  if (!incoming.length) return { added: 0, total: readGroupMemory(g).entries.length };
  const cur = readGroupMemory(g);
  const entries = mergeEntryList(cur.entries, incoming, STORE_LIMITS.group_entries);
  writeGroupMemory(g, entries, { now });
  return { added: Math.max(0, entries.length - cur.entries.length), total: entries.length };
}

/** 每日群记忆 → 注入提示词用的行（① 那一段；日期在前，新的在上） */
export function dailyForPrompt(gid, opts = {}) {
  const days = Math.max(1, Number(opts.days) || STORE_LIMITS.prompt_daily_days);
  const list = latestDaily(gid, days, opts);
  const out = [];
  const today = dayKeyOf(Date.now());
  for (const d of list) {
    const who = relDayLabel(d.date, today);
    const ev = d.events.slice(0, 3).join('；');
    if (d.summary) out.push(`· ${who}：${d.summary}`);
    else if (ev) out.push(`· ${who}：${ev}`);
    else if (d.people.length) out.push(`· ${who}：群里聊了聊（${d.people.slice(0, 4).map((x) => x.name || x.qq).join('、')} 等）`);
    for (const f of d.facts.slice(0, 4)) out.push(`· ${who}${f.tag ? `[${f.tag}]` : ''}：${f.text}`);
  }
  return out;
}

// ---------------- ② 群友记忆（groups/<群号>/<QQ>.md）----------------
export function readMember(gid, qq, opts = {}) {
  const out = { gid: String(gid), qq: digits(qq), name: '', updatedAt: 0, lastTs: 0, entries: [] };
  if (!safeId(gid) || !/^\d{4,}$/.test(out.qq)) return out;
  const text = readFileOr(memberPath(gid, out.qq), '');
  if (!text) return out;
  out.updatedAt = headerOf(text);
  const nm = text.match(/^#\s*群友档案\s*·\s*(.+?)（\d{4,}）/m);
  if (nm) out.name = cleanName(nm[1]);
  const lt = text.match(/最近说话\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?)/);
  // 🩸 2026-10-11 修（爸爸："记忆页我看不到以前的记忆"）：这里原来读的时候就 `.slice(-60)`，
  //   而档案里**本来就允许**留到 60+extra（甚至我补历史补到 64）条 → 于是每一次"读→改→写"
  //   （白天压缩、补历史、恢复印象…）都会把超出 60 条的老条目**静默吃掉**，
  //   实测：补完 5 天覆盖的档案，转一圈回来只剩 2 天。
  //   现在读取默认多留 60 条（写入端该用 keepRecentWithoutLosingInfo 决定保留，而不是靠读的时候截）。
  out.entries = parseEntryLines(text).slice(-Math.max(1, num(opts.cap, STORE_LIMITS.member_entries + 60)));
  // "最近说话"是**这个人的活跃时间**（跟"文件什么时候被重写"不是一回事：夜间归档会把所有人的文件重写一遍，
  //  但只有真的说过话的人才算"最近活跃"——提示词靠它挑人，绝不能让归档把所有人都顶成"新鲜"）
  out.lastTs = Math.max(lt ? parseStamp(lt[1]) : 0, out.entries.length ? out.entries[out.entries.length - 1].ts : 0);
  return out;
}

/**
 * 🛡 `[印象]` 兜底：把 source 里的印象条目补回 merged（如果 merged 里已经没有了）。
 * 为什么需要：所有"按最新 N 条截断"的地方都可能把印象（最老的一条）挤掉 —— 实测丢过两个人的印象。
 * 白天压缩、夜间归档、补历史、恢复工具…… 只要做归并就应该过一下这个。
 */
export function withImpression(merged = [], source = []) {
  const out = Array.isArray(merged) ? merged.slice() : [];
  if (out.some((e) => e && e.tag === '印象')) return out;
  const imp = (Array.isArray(source) ? source : []).filter((e) => e && e.tag === '印象').pop();
  if (imp) out.push(imp);
  return out.sort((a, b) => a.ts - b.ts);
}

export function writeMember(gid, qq, { name = '', entries = [], now = 0, lastTs = 0, extraNote = '' } = {}) {
  const g = safeId(gid), q = digits(qq);
  if (!g || !/^\d{4,}$/.test(q)) return '';
  // ⚠ 这里**不要**再按 member_entries 截一刀：调用方（每晚归档）用的是
  //   keepRecentWithoutLosingInfo —— 允许在"老条目还没被新条目吸收"时多留几条。
  //   这里只做一个防爆的硬上限（上限 +40），免得哪次异常把文件写成几千行。
  const list = mergeEntryList([], entries, STORE_LIMITS.member_entries + 40);
  // 🩸 2026-10-11 修：上面那句是**按"最新的 N 条"**截的，而 `[印象]` 很可能是最老的一条
  //   （它沿用第一次给印象那天）→ 一不小心就被这一刀砍掉（实测真丢过两个人的印象）。
  //   印象只有一个名额、掉了就得等下次夜间归档才可能补回来，所以这里**无条件保住它**。
  for (const e of (Array.isArray(entries) ? entries : [])) {
    if (e && e.tag === '印象' && !list.some((x) => x.tag === '印象')) list.push(e);
  }
  list.sort((a, b) => a.ts - b.ts);
  const updatedAt = Number(now) || Date.now();
  const newest = list.length ? list[list.length - 1].ts : 0;
  const last = Math.max(Number(lastTs) || 0, newest || 0, 0);
  const nm = cleanName(name) || q;
  const dir = groupDir(g);
  ensureDir(dir);
  // 🗓 覆盖天数：爸爸 2026-10-01 问"这对群友记忆怎么就一天啊" —— 一眼能看出她记了几天的事
  const days = new Set(list.map((e) => fmtTime(e.ts).slice(0, 10)));
  const span = list.length ? `｜覆盖 ${days.size} 天（最早 ${fmtTime(list[0].ts).slice(0, 10)}）` : '';
  // ★ 2026-10-09 爸爸："总结评价对每个群友的印象（和群友记忆放一起，但是分成 2 部分）"
  //   印象本来就是一条带 [印象] 标签的条目（见上面归档逻辑），但以前**混在要点列表里**，
  //   看着不分明。现在把它单独拎出来，放进第二个分区。
  //   ⚠ 行格式必须保持 `- 时间 ｜ [标签] 内容` —— parseEntryLines 只认这种行，
  //     改成别的写法会让"读回来"丢内容（面板里也会看不见）。
  const impLines = list.filter((e) => e.tag === '印象');
  const pointLines = list.filter((e) => e.tag !== '印象');
  const lines = [
    `# 群友档案 · ${nm}（${q}） · 群 ${g}`,
    '',
    `> 女儿自己写的（她攒的，可人工修正）｜更新于 ${fmtTime(updatedAt)}｜最近说话 ${fmtTime(last)}｜共 ${list.length} 条要点（上限 ${STORE_LIMITS.member_entries}）${span}`,
    `> **只属于本群**：这份档案只在这个群里有效，别的群同名/同号的人都跟他没关系。`,
    `> 新的在上；同一条事实**沿用第一次记下的日期**（不会因为每晚重写就变成"今天"），有新情况会**更新旧条目**。`,
    ...(extraNote ? [`> ${oneLine(extraNote)}`] : []),
    '',
    '═══ ① 记忆要点 ═══',
    ...renderEntryLines(pointLines),
    ...(impLines.length ? ['', '═══ ② 印象（她对这个人整体的判断）═══', ...renderEntryLines(impLines)] : []),
    '',
  ];
  const file = memberPath(g, q);
  writeFileSync(file, lines.join('\n'), 'utf8');
  clearGroupCache(g);
  return file;
}

/**
 * 把一批要点并进某个群友的档案（**归并**：旧的同义条目会被更新，不会无限追加）
 * @returns {{ok:boolean, qq:string, total:number, added:number, path:string}}
 */
export function addMemberEntries(gid, qq, { name = '', points = [], ts = 0, tag = '' } = {}) {
  const g = safeId(gid), q = digits(qq);
  if (!g || !/^\d{4,}$/.test(q)) return { ok: false, reason: 'bad-qq', total: 0 };
  const now = Number(ts) || Date.now();
  const cur = readMember(g, q);
  const before = cur.entries.length;
  const incoming = (Array.isArray(points) ? points : [points]).map((p) => ({ ts: now, tag, text: p }));
  // 🩸 2026-10-11 修（爸爸："记忆页我看不到以前的记忆"）：这里原来是**硬截断**到 60 条
  //   （`mergeEntryList(cur.entries, incoming, member_entries)`），活跃群友白天就能说满 60 条 →
  //   前几天的要点当天就被挤掉（实测 100000021.md 头变成「覆盖 1 天」）。
  //   改成跟夜间归档同一个"信息优先"裁剪：每天至少留几条，老记忆不再被今天的挤光。
  const entries = keepRecentWithoutLosingInfo(
    withImpression(mergeEntryList(cur.entries, incoming, STORE_LIMITS.member_entries + 40), cur.entries),
    STORE_LIMITS.member_entries,
  );
  const path = writeMember(g, q, { name: cleanName(name) || cur.name, entries, now });
  rebuildMemberIndex(g, { now });
  return { ok: true, qq: q, total: entries.length, added: Math.max(0, entries.length - before), path };
}

// ---------------- 群友清单（people.md，派生视图）----------------

/** 群列表：groups/ 下的子目录（群号）；顺带把老文件名扫出来的群也算上（迁移前也能看到） */
export function listGroupIds(opts = {}) {
  const cached = cacheGet('groups', opts);
  if (cached) return cached;
  const ids = new Set();
  try {
    for (const d of readdirSync(groupsRoot(), { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const g = safeId(d.name);
      if (isGid(g) || g === 'dm') ids.add(g);
    }
  } catch { /* 目录还没建 */ }
  try {
    for (const f of readdirSync(storePaths.persona)) {
      const m = f.match(/^(?:people|memory|tasks)_([A-Za-z0-9._-]+)\.md$/);
      if (!m) continue;
      const g = m[1];
      if (isGid(g) || g === 'dm') ids.add(g);
    }
  } catch { /* ignore */ }
  const out = [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  cacheSet('groups', out, opts);
  return out;
}

/**
 * 群友清单：[{qq, name, lastTs, updatedAt, points:number}]
 * 优先读派生索引 people.md（快）；索引不在就扫目录（懒生成）。
 */
export function listMembers(gid, opts = {}) {
  const g = safeId(gid);
  if (!g) return [];
  const cacheKey = `members:${g}`;
  const cached = cacheGet(cacheKey, opts);
  if (cached) return cached;
  const out = [];
  const idx = readFileOr(memberIndexPath(gid), '');
  if (idx) {
    for (const line of idx.split('\n')) {
      const m = line.match(/^\|\s*(.*?)\s*\|\s*(\d{4,})\s*\|\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?)\s*\|\s*(\d+)\s*\|\s*$/);
      if (!m) continue;
      out.push({
        qq: m[2], name: cleanName(m[1]) || m[2],
        lastTs: parseStamp(m[3]), updatedAt: parseStamp(m[3]),
        points: Number(m[4]) || 0,
      });
    }
  }
  if (!out.length) {
    try {
      for (const f of readdirSync(groupDir(gid))) {
        const m = f.match(/^(\d{4,})\.md$/);
        if (!m) continue;
        const mm = readMember(gid, m[1]);
        out.push({ qq: mm.qq, name: mm.name || mm.qq, lastTs: mm.updatedAt, updatedAt: mm.updatedAt, points: mm.entries.length });
      }
    } catch { /* ignore */ }
  }
  out.sort((a, b) => (b.lastTs - a.lastTs) || (a.qq < b.qq ? -1 : 1));
  cacheSet(cacheKey, out, opts);
  return out;
}

/** 重建派生视图 people.md（人读的群友清单；女儿自己不读它，只读各人的档案文件） */
export function rebuildMemberIndex(gid, opts = {}) {
  const g = safeId(gid);
  if (!g) return '';
  const now = Number(opts.now) || Date.now();
  const rows = [];
  try {
    for (const f of readdirSync(groupDir(gid))) {
      const m = f.match(/^(\d{4,})\.md$/);
      if (!m) continue;
      const mm = readMember(gid, m[1]);
      if (!mm.entries.length && !mm.name) continue;
      rows.push({ qq: mm.qq, name: mm.name || mm.qq, ts: mm.lastTs || mm.updatedAt || 0, n: mm.entries.length });
    }
  } catch { return ''; }
  rows.sort((a, b) => (b.ts - a.ts) || (a.qq < b.qq ? -1 : 1));
  const kept = rows.slice(0, STORE_LIMITS.members_per_group);
  const lines = [
    `# 本群群友清单 · 群 ${g}`,
    '',
    `> 派生视图：由 groups\\${g}\\<QQ>.md 自动生成（**只读**，别手改；要改就改某个人的档案文件）｜更新于 ${fmtTime(now)}｜共 ${kept.length} 人（上限 ${STORE_LIMITS.members_per_group}）`,
    `> **只属于本群**：别的群的任何人、任何事都不会出现在这里。`,
    '',
    '| 昵称 | QQ | 最近更新 | 要点数 |',
    '| --- | --- | --- | --- |',
  ];
  for (const r of kept) lines.push(`| ${oneLine(r.name) || r.qq} | ${r.qq} | ${fmtTime(r.ts)} | ${r.n} |`);
  // 超出上限的人：档案文件保留（爸爸要看全量），只是不进清单/不进提示词
  if (rows.length > kept.length) lines.push('', `> ⚠ 还有 ${rows.length - kept.length} 位群友超出每群 ${STORE_LIMITS.members_per_group} 人的上限，没有进清单（文件仍在 groups\\${g}\\ 里）。`);
  lines.push('');
  const file = memberIndexPath(gid);
  ensureDir(groupDir(gid));
  writeFileSync(file, lines.join('\n'), 'utf8');
  clearCacheKey(`members:${g}`);
  return file;
}

// ---------------- 全局记忆（global.md）----------------
export function readGlobalMemory(opts = {}) {
  const out = { updatedAt: 0, entries: [] };
  const text = readFileOr(globalMemoryPath(), '');
  if (!text) return out;
  out.updatedAt = headerOf(text);
  out.entries = parseEntryLines(text).slice(-Math.max(1, num(opts.cap, STORE_LIMITS.global_entries)));
  return out;
}

export function writeGlobalMemory(entries, opts = {}) {
  const list = mergeEntryList([], entries, num(opts.cap, STORE_LIMITS.global_entries));
  const updatedAt = Number(opts.now) || Date.now();
  ensureDir(storePaths.persona);
  const lines = [
    '# 全局记忆（跨群通用）',
    '',
    `> 女儿自己写的（可人工修正）｜更新于 ${fmtTime(updatedAt)}｜共 ${list.length} 条（上限 ${STORE_LIMITS.global_entries}）`,
    `> **只放与具体群无关的内容**：跨群的常识、爸爸的偏好、她自己的规矩。`,
    `> 🚫 **不许**写"某个群里的某个人、某件事"——那是 group.md / <QQ>.md 的活，写这里就是跨群泄漏。`,
    '',
    ...renderEntryLines(list),
    '',
  ];
  const file = globalMemoryPath();
  writeFileSync(file, lines.join('\n'), 'utf8');
  clearCacheKey('global');
  return file;
}

/**
 * 全局记忆是不是"提到了某个具体群/某个人"（跨群零泄漏的守门员）
 * @returns {string} 命中的原因；"" = 干净（可以进全局）
 */
export function isGroupSpecific(text, opts = {}) {
  const t = oneLine(text);
  if (!t) return '';
  if (/群\s*[:：]?\s*\d{5,12}/.test(t)) return '提到群号';
  // "100000002 群里…" 这种"数字在前"的写法也要挡住：全局记忆里出现群号/QQ 一律可疑
  if (/群/.test(t) && /\d{5,12}/.test(t)) return '提到群号和群';
  if (/\[群友\]|群友|群里的?人/.test(t) && /\d{4,}/.test(t)) return '提到群友';
  const master = String(opts.masterQq || '');
  for (const gid of listGroupIds(opts)) {
    if (t.includes(gid)) return `提到群号 ${gid}`;
    let ms = [];
    try { ms = listMembers(gid, opts); } catch { ms = []; }
    for (const m of ms) {
      if (master && m.qq === master) continue;                 // 爸爸是跨群的，不算法外
      if (t.includes(m.qq)) return `提到群 ${gid} 的群友 QQ ${m.qq}`;
      const nm = cleanName(m.name);
      if (nm.length >= 2 && t.includes(nm)) return `提到群 ${gid} 的群友「${nm}」`;
    }
  }
  return '';
}

/**
 * 写一条全局记忆。
 * strict（默认 true）：提到某个群/某个群友 → 拒收（返回 {ok:false, reason:'group-specific'}）
 * 人工通道（面板/口令）可以 strict:false —— 爸爸仍然能手写，只是条目会标上 [人工]。
 */
export function addGlobalEntry(text, opts = {}) {
  const body = cleanText(text);
  if (!body) return { ok: false, reason: 'empty' };
  if (isForbiddenTone(body)) return { ok: false, reason: 'abusive' };
  const tag = opts.tag || (opts.strict === false ? '人工' : '');
  if (opts.strict !== false) {
    const hit = isGroupSpecific(body, opts);
    if (hit) {
      logErr(`全局记忆拒收（${hit}）：${body.slice(0, 40)}`);
      return { ok: false, reason: 'group-specific', hit };
    }
  }
  const now = Number(opts.ts) || Date.now();
  const cur = readGlobalMemory();
  const entries = mergeEntryList(cur.entries, [{ ts: now, tag, text: body }], STORE_LIMITS.global_entries);
  writeGlobalMemory(entries, { now });
  return { ok: true, total: entries.length, path: globalMemoryPath() };
}

// ---------------- 注入提示词（分级 + 总量封顶）----------------
function takeChars(lines, max) {
  const out = [];
  let used = 0;
  for (const l of lines) {
    if (used + l.length + 1 > max && out.length) break;
    out.push(l);
    used += l.length + 1;
  }
  return out;
}

/** 群级：重要的（群规/黑话/梗/事件）优先，其余按最近 */
export function pickGroupEntries(entries, max = STORE_LIMITS.prompt_group) {
  const list = Array.isArray(entries) ? entries : [];
  const important = list.filter((e) => IMPORTANT_TAGS.includes(e.tag));
  const rest = list.filter((e) => !IMPORTANT_TAGS.includes(e.tag));
  const out = [];
  for (const e of [...important].sort((a, b) => b.ts - a.ts)) { if (out.length >= max) break; out.push(e); }
  for (const e of [...rest].sort((a, b) => b.ts - a.ts)) { if (out.length >= max) break; out.push(e); }
  out.sort((a, b) => a.ts - b.ts);
  return out;
}

/**
 * 【记忆】注入正文——**爸爸 2026-09-26 的分类口径，编号与顺序不许变**：
 *   ① 每日群记忆（按天按群：今天群里发生了什么 / 群规·黑话·梗·重要事件；只读本群 daily_<日期>.md 与 group.md）
 *   ② 群友记忆（按群友：各自的称呼/偏好/关系/历史要点；只读本群 <QQ>.md）
 *   （外加一段很小的 ③ 全局记忆：跨群通用，跟哪个群无关的那些——这条是更早的口径，保持不变）
 * 两段（+全局）**各自有长度上限**，合计 ≤ maxChars 字；超预算按 ② → ① → 全局 的顺序丢（每段至少留一行）。
 * @returns {string}
 */
export function memoryDigest(gid, opts = {}) {
  const maxChars = Math.max(120, num(opts.maxChars, STORE_LIMITS.prompt_chars));
  const now = Number(opts.now) || Date.now();
  const dMax = Math.max(0, num(opts.daily, STORE_LIMITS.prompt_daily));
  const dDays = Math.max(1, num(opts.dailyDays, STORE_LIMITS.prompt_daily_days));
  const pMax = Math.max(0, num(opts.members, STORE_LIMITS.prompt_members));
  const pPts = Math.max(1, num(opts.memberPoints, STORE_LIMITS.prompt_member_points));
  const glMax = Math.max(0, num(opts.global, STORE_LIMITS.prompt_global));
  const maxDays = num(opts.maxDays, STORE_LIMITS.prompt_days);
  const gMax = Math.max(0, num(opts.group, STORE_LIMITS.prompt_group));
  // 每段的软上限（先按字数切，再按总量 900 收）
  const dChars = Math.max(0, num(opts.dailyChars, STORE_LIMITS.prompt_daily_chars));
  const pChars = Math.max(0, num(opts.memberChars, STORE_LIMITS.prompt_member_chars));
  const glChars = Math.max(0, num(opts.globalChars, STORE_LIMITS.prompt_global_chars));
  // 🌐 跨群·同一个人（2026-10-14）：这几个上限 + 群名表由调用方（prompt.js）给
  const crossMax = Math.max(0, num(opts.crossGroup, STORE_LIMITS.prompt_cross_group));
  const crossPts = Math.max(1, num(opts.crossGroupPoints, STORE_LIMITS.prompt_cross_group_points));
  const groupNames = opts.groupNames || {};

  const sections = [];

  // ① 每日群记忆（今天/最近的 daily_<日期>.md）＋ 群级长期记忆（group.md，跨天累积的群规/梗/事件）
  const dailyLines = dMax > 0 ? dailyForPrompt(gid, { days: dDays, cache: opts.cache }) : [];
  const gm = readGroupMemory(gid);
  const gPick = (dMax > 0 && gMax > 0) ? pickGroupEntries(gm.entries, Math.max(1, Math.min(4, dMax - dailyLines.length + 1) || 1)) : [];
  const dAll = [
    ...dailyLines,
    ...gPick.filter((e) => !dailyLines.some((l) => l.includes(e.text))).map((e) => `· 长期${e.tag ? `[${e.tag}]` : ''}：${e.text}`),
  ];
  sections.push({
    key: 'daily', min: 1,
    header: '【本群·每日记忆】',
    lines: takeChars(dAll, dChars).slice(0, Math.max(1, dMax)),
  });

  // ② 群友记忆（本群每个人的档案：称呼/偏好/关系/历史要点）
  const cutoff = now - maxDays * 86400000;
  const members = listMembers(gid)
    .filter((m) => (Number(m.lastTs) || 0) >= cutoff && (Number(m.points) || 0) > 0)
    .slice(0, pMax);
  const memberLines = [];
  for (const m of members) {
    const full = readMember(gid, m.qq);
    // ★ 印象（2026-10-05 加，爸爸："能不能让她对每个群友进行总结评价"）：
    //   从档案里把 [印象] 那一行单独拎出来、**排在最前**，而且**要占一个名额** ——
    //   不然 pPts 个位置全被流水要点占满，她永远想不起来"我对这个人是什么感觉"。
    const imp = full.entries.find((e) => e.tag === '印象');
    // 🗓 2026-10-11 爸爸："她对别人性格的评价好像只有一天，以前的记忆没算上。"
    //   以前这里是 `slice(-pPts)`＝**只取最新几条**，活跃群友那几条全是今天的 →
    //   她聊天时想起这个人就只有今天。现在改成跨天抽样：最新 2 条 + 更早的日子各一条，
    //   早先的打「早先：」标（她就不会把旧事当今天发生的事讲）。
    const spread = spreadMemberPoints(full.entries, pPts, { newest: 2 });
    if (!imp && !spread.length) continue;
    const bits = [];
    if (imp) bits.push(`【印象】${clipText(imp.text, STORE_LIMITS.prompt_impression_chars)}`);
    for (const s of spread) bits.push(s.early ? `早先：${s.text}` : s.text);
    // 🌐 跨群·同一个人（2026-10-14 爸爸）：他还在别的群也有档 → 带一句"他还在这几个群"，
    //   附上天的那边的料（**按群名标清楚**），并写死使用条件：只有**他本人**问起"你俩之间"时才能举例。
    //
    //   🩸 2026-10-15 修正（报告 §2.1(b)④）：这一句以前是**单起一行** push 进去的，而
    //     memberLines 还要过 takeChars(memberLines, pChars) 裁剪 —— 超预算时**先丢的就是它**，
    //     人一多"跨群是同一个人"这件事就整条消失（她因此认不出同一个人在别群叫什么，
    //     见 data/tmp/_报告_自升级改坏认人.md）。
    //     现在把它**并进本人那一行**（用 `；` 接），跟主体同生共死，不会被单独裁掉。
    //     ⚠ 但"能认人"≠"能说别群的事"：这段仍然只在本群聊天里当背景，别群的内容一个字都不许出口。
    if (crossMax > 0) {
      let others = [];
      try { others = personGroupsAcross(m.qq, { excludeGid: gid, names: groupNames, points: crossPts, maxGroups: crossMax }); }
      catch { others = []; }
      if (others.length) {
        const desc = others.map((o) => {
          const label = o.name ? `${o.name}(${o.gid})` : o.gid;
          const body = [];
          if (o.impression) body.push(`你给他的印象：${o.impression}`);
          if (o.points.length) body.push(o.points.join('；'));
          return `他也在「${label}」${body.length ? '——' + body.join('｜') : ''}`;
        });
        bits.push(`↔ 他**在别的群也是同一个人**：${desc.join('；')}。（同一个 QQ 号跨群都是他本人。**平时在本群一个字都别带别的群的事**；只有**他本人**问"你还记不记得我们之间发生过什么"这类时，才可以举上面这些例子，且要说清是哪个群。）`);
      }
    }
    memberLines.push(`· ${m.name || m.qq}(${m.qq})：${bits.join('；')}`);
  }
  sections.push({
    key: 'members', min: 1,
    header: '【群友记忆】',
    lines: takeChars(memberLines, pChars),
  });

  // ③ 全局记忆（跨群）
  const glob = readGlobalMemory();
  const gLines = glMax > 0 ? glob.entries.slice(-glMax).map((e) => `· ${e.text}`) : [];
  sections.push({
    key: 'global', min: 1,
    header: '【全局记忆（跨群通用，跟哪个群无关的那些）】',
    lines: takeChars(gLines, glChars),
  });

  // 组装 + 超预算裁剪（先丢②群友里最不活跃的，再丢①每日/群级的尾部，最后丢全局；每段至少留一行）
  const live = sections.filter((s) => s.lines.length);
  const render = () => live.filter((s) => s.lines.length).map((s) => `${s.header}\n${s.lines.join('\n')}`).join('\n');
  let text = render();
  const order = ['members', 'daily', 'global'];
  let guard = 400;
  while (text.length > maxChars && guard-- > 0) {
    let trimmed = false;
    for (const key of order) {
      const s = live.find((x) => x.key === key);
      if (s && s.lines.length > s.min) { s.lines.pop(); trimmed = true; break; }
    }
    if (!trimmed) break;
    text = render();
  }
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}

// ---------------- 夜间「记忆归档」（她自己的 LLM 归并）----------------
function parseJsonLoose(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  let s = String(raw ?? '').trim();
  if (!s) return null;
  s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(s); } catch { /* 继续找 */ }
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch { /* 放弃 */ } }
  return null;
}

/**
 * 夜间记忆归档（爸爸 2026-09-26 的分类口径）：**一次调用，输出两个独立字段**，分别落到两类文件。
 *   ① daily   → data/persona/groups/<群号>/daily_<YYYY-MM-DD>.md
 *               { summary, events[], facts[{tag,text}], people[{qq,name,text}] }
 *               （今天群里发生了什么 ／ 今天新见到的群规·黑话·梗·重要事件 ／ 今天每个人在群里怎么样）
 *               facts 同时归并进**群级长期记忆** group.md（跨天累积、去重）
 *   ② members → data/persona/groups/<群号>/<QQ>.md（每个人跨天累积的档案，归并后的完整要点清单）
 * 模型挂了/没配 → 退化成"原始要点 + 本地归并"，两类文件照样各写各的（绝不互相污染）。
 *
 * @param {string} gid
 * @param {object[]} lines 当天的原始日志对象（{t,uid,name,text,self}）
 * @param {{chat?:Function, now?:number, dayKey?:string, masterQq?:string, maxMembers?:number}} opts
 * @returns {Promise<{ok:boolean, group:string, dayKey:string, members:number, memberEntries:number,
 *                    dailyEntries:number, dailyEvents:number, dailyFacts:number, dailyPeople:number,
 *                    groupEntries:number, groupTotal:number, usedModel:boolean, reason?:string}>}
 */
export async function archiveGroupMemory(gid, lines = [], opts = {}) {
  const g = safeId(gid);
  const dayKey = isDayKey(opts.dayKey) ? String(opts.dayKey) : dayKeyOf(Number(opts.now) || Date.now());
  const res = {
    ok: false, group: g, dayKey, members: 0, memberEntries: 0,
    dailyEntries: 0, dailyEvents: 0, dailyFacts: 0, dailyPeople: 0,
    groupEntries: 0, groupTotal: 0, usedModel: false,
  };
  if (!isGid(g)) { res.reason = 'not-a-group'; return res; }
  const now = Number(opts.now) || Date.now();
  const master = String(opts.masterQq || '');

  // 1) 当天发言按人聚合（只记群友，不记她自己、不记爸爸）
  const byQq = new Map();
  const dayLines = [];
  for (const o of (Array.isArray(lines) ? lines : [])) {
    if (!o || typeof o !== 'object' || o.self) continue;
    const body = usableText(o.text);
    if (!body) continue;
    dayLines.push({ t: msOf(o.t) || now, name: cleanName(o.name) || String(o.uid || ''), text: body });
    const q = digits(o.uid);
    if (!/^\d{4,}$/.test(q)) continue;
    if (master && master === q) continue;
    let e = byQq.get(q);
    if (!e) { e = { qq: q, name: cleanName(o.name) || q, ts: 0, texts: [] }; byQq.set(q, e); }
    e.name = cleanName(o.name) || e.name;
    e.ts = Math.max(e.ts, msOf(o.t) || now);
    if (e.texts.length < 8) e.texts.push(body);
  }
  // 🗒 2026-10-01（爸爸："控制台里每日群总结好像不是每个群都有，每个群都要记录和概括"）：
  //   以前"今天没有可用发言"（她自己说的、爸爸说的、只有[图片]、只有表情）就直接 return，
  //   一个文件都不写 → 控制台里那个群看起来像"漏了"（真实例子：09-30 的 100000014，
  //   当天 4 条里 3 条是她自己、1 条是[图片]，于是整晚没留下任何记忆）。
  //   现在**每个群每天都要有一份**：没人说话也留一份，写明"今天很安静"——这样一眼能分清
  //   "群里确实没人说话"和"记忆漏了"。
  if (!byQq.size && !dayLines.length) {
    writeDaily(g, dayKey, { summary: '今天群里很安静：没有群友说话（只有图片/表情，或只有我自己说过话）。' }, { now });
    res.ok = true;
    res.quiet = true;
    res.reason = 'quiet';
    return res;
  }

  const picks = [...byQq.values()].sort((a, b) => b.ts - a.ts).slice(0, Math.max(1, num(opts.maxMembers, STORE_LIMITS.archive_members)));

  // 2) 现有档案 / 群级长期记忆
  const current = new Map();
  for (const p of picks) current.set(p.qq, readMember(g, p.qq));
  const curGroup = readGroupMemory(g);

  // 3) 拼给模型看的材料：**两次调用各自拼各自的**（见下面的 askJson 调用 A / B）
  //    （2026-10-01 之前是一次调用拼一大坨，长输出被 maxTokens 截断 → 连当日记忆一起丢）

  // 🧩 2026-10-01：**拆成两次调用**（这次事故的第二层原因）
  //   原来一次要模型同时吐 {"daily":{…},"members":{…}}：一个 40 人的群，members 光"归并后的要点清单"
  //   就能写几千 token，加上 maxTokens=1800 一截断 → JSON 不合法 → parseJsonLoose 返回 null →
  //   **daily 也跟着没了**，于是每个群都退化成"今天的事 0 条"（09-30 六个群全这样）。
  //   现在：① daily（小、稳，给足 token）② members（大、单独一次，失败只影响群友档案，绝不影响当日记忆）。
  const fn = opts.chat;
  const hasFn = typeof fn === 'function';
  let usedModel = false;
  let plan = null;

  /** 调一次模型并解析 JSON；失败只记日志、返回 null（绝不让它影响落盘） */
  const askJson = async (sysLines, userText, maxTokens, label) => {
    if (!hasFn) return null;
    try {
      const raw = await fn([{ role: 'system', content: sysLines.join('\n') }, { role: 'user', content: userText }],
        { maxTokens, temperature: 0.3, json: true });
      const parsed = parseJsonLoose(raw);
      if (parsed && typeof parsed === 'object') return parsed;
      log(`记忆归档（${label}）：模型回的不是合法 json（${String(raw || '').length} 字，末尾：${clipText(String(raw || '').replace(/\s+/g, ' ').slice(-80), 80)}）→ 改用本地归并`);
      return null;
    } catch (e) {
      log(`记忆归档（${label}）：模型整理失败（${e.message}）→ 改用本地归并`);
      return null;
    }
  };

  // 只认"真的是当日记忆"的形状：要么带 daily 字段，要么根上就有 summary/events/facts/people。
  // ⚠ 2026-10-01 修：模型偶尔只回"扁平"的群友表 {"<QQ>":[…]} —— 以前这种会被当成 daily 对象，
  //   于是 summary/events/facts/people 全是 undefined → 当日记忆整段空掉（"今天的事 0 条"），
  //   连本地兜底的"今天谁说过话"都不写。现在这种形状一律不认，退回去走兜底。
  const pickDaily = (raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (raw.daily && typeof raw.daily === 'object' && !Array.isArray(raw.daily)) return raw.daily;
    if (Array.isArray(raw.events) || Array.isArray(raw.facts) || Array.isArray(raw.people) || typeof raw.summary === 'string') return raw;
    return null;
  };

  // ---- 调用 A：① 每日群记忆（今天群里发生了什么 / 新见到的群规·梗 / 今天每个人怎么样）----
  const dailyBody = [];
  dailyBody.push('## 今天群里发生的事（原始发言，格式：昵称：内容）');
  const stepA = dayLines.length > STORE_LIMITS.archive_lines ? dayLines.length / STORE_LIMITS.archive_lines : 1;
  for (let i = 0; i < dayLines.length && dailyBody.length < 900; i += stepA) {
    const d = dayLines[Math.floor(i)];
    dailyBody.push(`  - ${d.name}：${clipText(d.text, 80)}`);
  }
  dailyBody.push('');
  dailyBody.push('## 今天在群里说过话的人');
  for (const p of picks) dailyBody.push(`  - ${p.name}（QQ ${p.qq}）：今天说了 ${p.texts.length} 句`);
  if (curGroup.entries.length) {
    dailyBody.push('');
    dailyBody.push('## 本群已有的群级长期记忆（别重复写）');
    for (const e of curGroup.entries.slice(-30)) dailyBody.push(`  - ${e.tag ? `[${e.tag}] ` : ''}${clipText(e.text, 60)}`);
  }
  const dPlanRaw = await askJson([
    `你在给 QQ 机器人「女儿」做**夜间记忆归档**的第 ① 步：写某个群**这一天的**群记忆。`,
    '只输出 json，就这五个字段，不要别的字：',
    '{"summary":"今天群里一句话概括","events":["今天发生的事"],"facts":[{"tag":"群规|黑话|梗|事件","text":"一句话"}],"people":[{"qq":"<QQ>","name":"昵称","text":"他今天在群里怎么样"}]}',
    '规则：',
    '- events 是今天发生的事（最多 12 条，每条一句话，谁做了什么、定了什么、谁和谁怎么了）；facts 是**今天新见到的**群规/禁忌/黑话缩写/梗/重要事件（最多 12 条，已有的别重复）；people 是今天出现过的每个人一句表现（最多 60 条），qq 必须照抄上面的 QQ 号。',
    '- 只写从发言里能看出来的，**绝不编造**；不要写"他发言了""聊到一些事"这种废话；不要写昵称前缀；不要输出解释。',
    '- 🚫 **跨群零泄漏（铁律）**：这个群的东西里不许出现别的群的人或事；你不知道别的群，也不许猜。',
  ], `群 ${g}，归档日期 ${dayKey}。\n\n${dailyBody.join('\n')}\n\n请输出 json。`, 4000, '① 每日群记忆');
  const dA = pickDaily(dPlanRaw);
  if (dA) { plan = { daily: dA }; usedModel = true; }
  else if (typeof fn === 'function') {
    // 兜一层：人多的群 people 列表能写到几千字，万一还是被截断 → 退成"只要事和梗"再试一次
    // （人物那块本来就有本地兜底：谁今天说过话、说了几句，照样记得住）
    const guess = await askJson([
      '把群聊记录归纳成 json：{"summary":"今天群里一句话概括","events":["今天发生的事，最多 12 条"],"facts":[{"tag":"群规|黑话|梗|事件","text":"一句话"}]}，**不要 people 字段**，只输出 json。',
      '只写从发言里能看出来的，绝不编造；不要输出解释。🚫 这个群的东西里不许出现别的群的人或事。',
    ], `群 ${g}，日期 ${dayKey}。\n\n${dailyBody.join('\n')}`, 1500, '① 每日群记忆(重试)');
    const dB = pickDaily(guess);
    if (dB) { plan = { daily: dB }; usedModel = true; }
  }

  // ---- 调用 B：② 群友记忆（每个人跨天累积的档案，跟当日记忆**完全分开**）----
  //   🧩 **分批**（2026-10-01 实测）：一个 40 人的群，让模型一次吐出所有人的归并清单，
  //   输出轻松超过 8000 token → 被截断 → JSON 不合法（实测日志：`模型回的不是合法 json（9177 字…）`）。
  //   所以每批最多 MEMBER_BATCH 个人，一批一份 json，谁失败只影响那一批。
  const MEMBER_BATCH = 12;
  let memPlan = null;
  if (hasFn && picks.length) {
    const sysLines = memberImpressionRules();   // 2026-10-14：规则抽成函数，跟 tools/rewrite_impressions.mjs 共用同一份口径
    for (let i = 0; i < picks.length; i += MEMBER_BATCH) {
      const batch = picks.slice(i, i + MEMBER_BATCH);
      const mBody = [];
      for (const p of batch) {
        const mm = current.get(p.qq);
        // 🗓 2026-10-11：这一段的拼装抽成了 memberImpressionBody（跨天抽样 + 覆盖天数 + 上次印象），
        //   以前是「现 N 条」+ 上次印象 + `slice(-12)` 条要点 + 今天 4 句 —— 那 12 条对活跃群友
        //   全是今天的，模型当然只写得出"今天"的印象。
        mBody.push(...memberImpressionBody({ qq: p.qq, name: mm.name || p.name, entries: mm.entries, texts: p.texts }));
      }
      const raw = await askJson(sysLines,
        `群 ${g}，归档日期 ${dayKey}。这一批是 ${batch.length} 个人（QQ：${batch.map((p) => p.qq).join('、')}）。\n\n${mBody.join('\n')}\n\n请输出 json（每人一个对象：points 数组 + impression 字符串）。`,
        Math.min(8000, 600 + batch.length * 420), `② 群友记忆(${i / MEMBER_BATCH + 1})`);   // 2026-10-13：印象变长（60~220 字）→ 每人预算 200 → 420 token，别被 maxTokens 截断
      if (!raw) continue;
      const part = (raw.members && typeof raw.members === 'object') ? raw.members : raw;
      memPlan = memPlan || {};
      for (const [k, v] of Object.entries(part)) {
        // 兼容两种形状：新的 {points, impression} 对象，和老版本直接给数组/字符串
        if (Array.isArray(v) || typeof v === 'string' || (v && typeof v === 'object')) memPlan[k] = v;
      }
    }
  }
  if (memPlan) usedModel = true;
  for (const p of picks) {
    const cur = current.get(p.qq);
    let points = [];
    let impression = '';                       // ★ 2026-10-05：模型给的"一句印象"
    if (memPlan) {
      const v = memPlan[p.qq] ?? memPlan[String(p.qq)] ?? memPlan[p.name];
      if (v && !Array.isArray(v) && typeof v === 'object') {
        // 新形状：{points:[…], impression:"…"}（2026-10-05 起）
        points = Array.isArray(v.points) ? v.points
          : (typeof v.points === 'string' ? v.points.split(/[；;\n]/) : []);
        impression = String(v.impression || v['印象'] || '').trim();
      } else {
        // 兼容老形状：直接一个数组 / 一个用分号隔开的字符串
        points = Array.isArray(v) ? v : (typeof v === 'string' ? v.split(/[；;\n]/) : []);
      }
    }
    let merged;
    if (points.length) {
      // ⚖️ 模型给的是"**归并后的完整要点清单**"（提示词就是这么要求的）→ 以它为准。
      //    这正是"整理/归并"的意义：5 条零碎合成 1 条更准确的表述，而不是无限往下追加。
      //
      // 🗓 2026-10-01 修（爸爸："这对群友记忆怎么就一天啊"）——以前这里是
      //    `mergeEntryList([], points.map((x) => ({ ts: now, … })))`，两个后果都很伤：
      //      ① **所有条目的日期都被改写成"今晚"** → 档案看上去只有一天的经历；
      //      ② 旧条目**整份丢掉**（模型没提到的那些就没了，实测一晚掉了 600 多条要点）。
      //    现在：
      //      ① 跟旧条目比对：是同一件事就**沿用旧日期**（她第一次知道这事的那天），
      //         只有真的是新信息才用 now；
      //      ② 模型这轮没覆盖到的旧条目**原样补回来**（信息优先，宁可多一条也不许丢）；
      //      ③ 裁剪用 keepRecentWithoutLosingInfo：只有"内容已被新条目吸收"的老条目才允许淘汰。
      const incoming = points.map((x) => {
        const txt = String(x);
        const hit = cur.entries.find((e) => sameFact(e.text, txt));
        return { ts: hit ? hit.ts : now, tag: hit ? hit.tag : '', text: txt };
      });
      // ★ 印象（2026-10-05 加，爸爸："能不能让她对每个群友进行总结评价"）：
      //   单独一条、带 [印象] 标签，且**同一个群友永远只留一条** —— 日期沿用第一次给印象的那天
      //   （这样"覆盖天数"也把她形成印象的那天算上），内容每晚可以修正。
      const oldImp = cur.entries.find((e) => e.tag === '印象');
      if (impression) {
        //   以前印象跟要点共用 entry_chars(60) → 印象被硬截成一句。现在印象单独用 impression_chars(240)。
  incoming.push({ ts: oldImp ? oldImp.ts : now, tag: '印象', text: impression.slice(0, STORE_LIMITS.impression_chars) });
        res.impressions = (res.impressions || 0) + 1;
      } else if (oldImp) {
        // ★ 2026-10-06 修（昨晚实测 [印象] 194 → 191，一晚凭空掉 3 个）：
        //   模型这一轮**没返回印象**时，旧印象必须**原样带过来**。
        //   之前为什么会丢：下面的 uncovered 特意排除了印象（防止每次归档攒出好几条旧印象），
        //   于是只要模型没给新印象，旧的那条既没被新值替换、也进不了"补回来"那一步 → 直接消失。
        incoming.push({ ts: oldImp.ts, tag: '印象', text: oldImp.text });
        res.impressionsKept = (res.impressionsKept || 0) + 1;
      }
      merged = mergeEntryList([], incoming, STORE_LIMITS.member_entries + 40);
      // 老的印象条目不参与"没覆盖就补回来"——它已经被上面的新印象替代了，
      // 不排除的话每次归档都会多攒一条旧印象。
      const uncovered = cur.entries.filter((e) => e.tag !== '印象' && !merged.some((m) => sameFact(m.text, e.text)));
      if (uncovered.length) {
        merged = mergeEntryList(merged, uncovered.map((e) => ({ ts: e.ts, tag: e.tag, text: e.text })), STORE_LIMITS.member_entries + 40);
        res.restored = (res.restored || 0) + uncovered.length;
      }
      merged = keepRecentWithoutLosingInfo(merged, STORE_LIMITS.member_entries);
    } else {
      // 模型没给这个人（挂了/漏了）→ 退化成"原始要点并进旧条目"，一条都不丢
      const fb = p.texts.slice(-3).map((t) => rawPoint(t)).filter(Boolean);
      merged = mergeEntryList(cur.entries, fb.map((x) => ({ ts: now, tag: '', text: x })), STORE_LIMITS.member_entries);
      merged = keepRecentWithoutLosingInfo(merged, STORE_LIMITS.member_entries);
    }
    writeMember(g, p.qq, { name: cur.name || p.name, entries: merged, now });
    res.members++;
    res.memberEntries += merged.length;
  }

  // 5) ① 每日群记忆：落到 daily_<日期>.md，并把"今天新见到的群规/梗/事件"归并进 group.md
  const dPlan = (plan && plan.daily && typeof plan.daily === 'object' && !Array.isArray(plan.daily)) ? plan.daily : null;
  let daily = { summary: '', events: [], facts: [], people: [] };
  if (dPlan) {
    daily = {
      summary: oneLine(dPlan.summary || ''),
      events: Array.isArray(dPlan.events) ? dPlan.events : [],
      facts: Array.isArray(dPlan.facts) ? dPlan.facts : [],
      people: (Array.isArray(dPlan.people) ? dPlan.people : []).map((x) => (typeof x === 'string'
        ? { name: '', qq: '', text: x }
        : { name: cleanName(x.name || ''), qq: digits(x.qq), text: x.text })),
    };
    usedModel = true;
  } else {
    // 兜底（模型挂了/没回 daily）：只写"确实观察到的"，绝不编造
    daily.people = picks.map((p) => ({
      qq: p.qq,
      name: p.name,
      text: `今天在群里说了 ${p.texts.length >= 8 ? '8+' : p.texts.length} 句，最近一句：${clipText(p.texts[p.texts.length - 1] || '', 40)}`,
    }));
  }
  daily.facts = daily.facts.filter((x) => x && (typeof x === 'string' ? x.trim() : String(x.text || '').trim()));
  writeDaily(g, dayKey, daily, { now });
  res.dailyEvents = (Array.isArray(daily.events) ? daily.events : []).filter((s) => String(s || '').trim()).length;
  res.dailyFacts = daily.facts.length;
  res.dailyPeople = (Array.isArray(daily.people) ? daily.people : []).filter((x) => String(x.text || '').trim()).length;
  res.dailyEntries = res.dailyEvents + res.dailyFacts + res.dailyPeople;

  const dNow = readDaily(g, dayKey);
  const merged2 = mergeDailyIntoGroup(g, dNow, { now });
  res.groupEntries = merged2.added;
  res.groupTotal = merged2.total;
  if (!res.groupEntries && !merged2.total && picks.length) {
    // 兜底：至少有人的群，把"今天聊过的人"记一条群级事件（① 的长期那一半）
    const r = addGroupEntry(g, `今天群里聊天的主要有 ${picks.slice(0, 6).map((p) => p.name).join('、')} 等 ${picks.length} 人`, { tag: '事件', ts: now });
    if (r.ok) { res.groupEntries = 1; res.groupTotal = r.total; }
  }

  rebuildMemberIndex(g, { now });
  res.ok = true;
  res.usedModel = usedModel;
  return res;
}

// ---------------- 老结构 → 新结构 的无损迁移 ----------------
/** 还躺在 data/persona/ 里的老文件（people_<群号>.md / memory_<群号>.md / memory.md） */
export function legacyFiles() {
  const out = { people: [], groups: [], global: [] };
  try {
    for (const f of readdirSync(storePaths.persona)) {
      const p = join(storePaths.persona, f);
      try { if (!statSync(p).isFile()) continue; } catch { continue; }
      if (/^people_[A-Za-z0-9._-]+\.md$/.test(f)) out.people.push(p);
      else if (/^memory_[A-Za-z0-9._-]+\.md$/.test(f)) out.groups.push(p);
      else if (f === 'memory.md') out.global.push(p);
    }
  } catch { /* ignore */ }
  return out;
}

function parseLegacyPeople(text) {
  const people = [];
  let updatedAt = headerOf(text) || 0;
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\|\s*(.*?)\s*\|\s*(\d{4,})\s*\|\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2})\s*\|\s*(.*?)\s*\|\s*$/);
    if (!m) continue;
    const ts = parseStamp(m[3]) || updatedAt;
    const points = m[4].split('；').map((s) => s.trim()).filter(Boolean);
    people.push({ qq: m[2], name: cleanName(m[1]) || m[2], ts, points });
  }
  return { updatedAt, people };
}

function parseLegacyLines(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const raw = line.trim();
    if (!raw) continue;
    let m = raw.match(/^-\s*\[群友\]\s*(.+?)：(.+?)（(\d{4}\/\d{1,2}\/\d{1,2})）\s*$/);
    if (m) {
      const d = m[3].split('/').map(Number);
      out.push({ kind: 'person', who: m[1].trim(), text: m[2].trim(), ts: new Date(d[0], d[1] - 1, d[2]).getTime() });
      continue;
    }
    m = raw.match(/^-\s*(\d{4}\/\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{1,2}:\d{1,2})：(.+)$/);
    if (m) {
      const [ds, ts2] = m[1].split(/\s+/);
      const d = ds.split('/').map(Number);
      const t2 = ts2.split(':').map(Number);
      out.push({ kind: 'fact', text: m[2].trim(), ts: new Date(d[0], d[1] - 1, d[2], t2[0], t2[1], t2[2] || 0).getTime() });
      continue;
    }
    if (/^[#>|]/.test(raw)) continue;
    out.push({ kind: 'fact', text: raw.replace(/^-\s*/, '').trim(), ts: 0 });
  }
  return out;
}

/**
 * 把老结构无损搬进新结构（可重复执行、幂等）。
 * · 迁移前先把老文件复制到 data/persona/.migrate_backup/（备份）
 * · 搬完把老文件从 data/persona/ 挪走（放进备份目录），保证**只有一套结构**
 * · 老文件不存在时什么都不做（第二次运行结果与第一次一致）
 */
export function migrateLegacy(opts = {}) {
  const legacy = opts.legacy || legacyFiles();
  const backupDir = opts.backupDir || join(storePaths.persona, '.migrate_backup');
  const now = Number(opts.now) || Date.now();
  const res = {
    ok: true, backupDir, files: 0, groups: 0, members: 0,
    memberEntries: 0, groupEntries: 0, globalEntries: 0, skipped: [], details: [],
  };
  const all = [...legacy.people, ...legacy.groups, ...legacy.global];
  if (!all.length) {
    // 没有老文件也别让新结构"缺胳膊少腿"：把 global.md 建出来（空壳也算有，面板/提示词都指着它）
    try {
      if (!existsSync(globalMemoryPath())) writeGlobalMemory(readGlobalMemory().entries, { now });
    } catch { /* 建不出来不影响别的 */ }
    return res;
  }

  // ① 备份（复制，不删）
  //    同名已存在且内容不同 → 另存成 <名字>.2.md / .3.md…（老版本进程在跑时，同一天可能迁好几次，
  //    每次都留一份快照，绝不把上一版覆盖掉）
  if (opts.backup !== false) {
    try {
      ensureDir(backupDir);
      for (const f of all) {
        const base = f.split(/[\\/]/).pop();
        try {
          let dest = join(backupDir, base);
          if (existsSync(dest)) {
            let a = '', b = '';
            try { a = readFileSync(f, 'utf8'); b = readFileSync(dest, 'utf8'); } catch { /* 读不了就当成不同 */ }
            if (a !== b) {
              const stem = base.replace(/\.md$/, '');
              let n = 2;
              while (n < 100 && existsSync(join(backupDir, `${stem}.${n}.md`))) n++;
              dest = join(backupDir, `${stem}.${n}.md`);
            }
          }
          copyFileSync(f, dest);
          res.files++;
        } catch (e) { res.skipped.push(`备份失败 ${base}: ${e.message}`); }
      }
    } catch (e) { res.skipped.push('备份目录建不了: ' + e.message); }
  }

  // ② 群友档案 + 群级记忆（memory_<群号>.md 里的 [群友] 行也要分流到对应的人）
  const touched = new Set();
  const memberSeen = new Set();               // gid|qq：同一个人被两条路径写到时只算一次
  const countMember = (gid, qq) => {
    const k = `${gid}|${qq}`;
    if (memberSeen.has(k)) return false;
    memberSeen.add(k);
    res.members++;
    return true;
  };
  for (const f of legacy.people) {
    const gid = (f.split(/[\\/]/).pop().match(/^people_([A-Za-z0-9._-]+)\.md$/) || [])[1];
    if (!gid) continue;
    const parsed = parseLegacyPeople(readFileOr(f, ''));
    for (const p of parsed.people) {
      const cur = readMember(gid, p.qq);
      const entries = mergeEntryList(cur.entries, p.points.map((x) => ({ ts: p.ts || parsed.updatedAt || now, text: x })), STORE_LIMITS.member_entries);
      writeMember(gid, p.qq, { name: p.name || cur.name, entries, now: Math.max(now, p.ts || 0) });
      countMember(gid, p.qq);
      res.memberEntries += entries.length;
    }
    touched.add(gid);
    res.groups++;
    res.details.push(`people_${gid}.md → groups\\${gid}\\（${parsed.people.length} 人）`);
  }
  for (const f of legacy.groups) {
    const gid = (f.split(/[\\/]/).pop().match(/^memory_([A-Za-z0-9._-]+)\.md$/) || [])[1];
    if (!gid) continue;
    const items = parseLegacyLines(readFileOr(f, ''));
    const curGroup = readGroupMemory(gid);
    let gEntries = curGroup.entries;
    let personHits = 0;
    for (const it of items) {
      const ts = it.ts || now;
      if (it.kind === 'person') {
        // [群友] 行：who 可能是 QQ 也可能只是昵称 → 能对上人就进那个人的档案，对不上就当群级记忆留着
        const q = digits(it.who);
        if (/^\d{4,}$/.test(q)) {
          const cur = readMember(gid, q);
          const entries = mergeEntryList(cur.entries, [{ ts, tag: '称呼', text: it.text }], STORE_LIMITS.member_entries);
          writeMember(gid, q, { name: cur.name || q, entries, now: ts });
          countMember(gid, q);
          res.memberEntries += entries.length;
          personHits++;
          continue;
        }
        gEntries = mergeEntryList(gEntries, [{ ts, tag: '群友', text: `${it.who}：${it.text}` }], STORE_LIMITS.group_entries);
        res.groupEntries++;
        continue;
      }
      gEntries = mergeEntryList(gEntries, [{ ts, tag: '事实', text: it.text }], STORE_LIMITS.group_entries);
      res.groupEntries++;
    }
    writeGroupMemory(gid, gEntries, { now });
    touched.add(gid);
    res.groups++;
    res.details.push(`memory_${gid}.md → groups\\${gid}\\group.md（${items.length} 行，其中 ${personHits} 行进群友档案）`);
  }

  // ③ 全局记忆（人工写的，不套"跨群"拦截，但要标出来源）
  for (const f of legacy.global) {
    const items = parseLegacyLines(readFileOr(f, ''));
    const cur = readGlobalMemory();
    let entries = cur.entries;
    for (const it of items) {
      entries = mergeEntryList(entries, [{ ts: it.ts || now, tag: '迁移', text: it.text }], STORE_LIMITS.global_entries);
      res.globalEntries++;
    }
    writeGlobalMemory(entries, { now });
    res.details.push(`memory.md → global.md（${items.length} 行）`);
  }

  for (const gid of touched) {
    rebuildMemberIndex(gid, { now });
    // 群级记忆文件也"建出来"：有 group.md 才算这个群在新结构里立住了（没有老 memory_<群号>.md 的群也要有）
    try { if (!existsSync(groupMemoryPath(gid))) writeGroupMemory(gid, readGroupMemory(gid).entries, { now }); } catch { /* ignore */ }
  }

  // ④ 老文件搬走（只留一套结构）
  if (opts.remove !== false) {
    for (const f of all) {
      try { rmSync(f, { force: true }); } catch (e) { res.skipped.push(`搬走失败 ${f}: ${e.message}`); }
    }
  }
  try { if (!existsSync(globalMemoryPath())) writeGlobalMemory(readGlobalMemory().entries, { now }); } catch { /* ignore */ }
  clearStoreCache();
  return res;
}

let migratedChecked = false;
/** 只有真实的 data/persona 才会自动迁移（测试重定向到 tmp 时绝不动手） */
export function ensureMigrated(opts = {}) {
  if (migratedChecked && !opts.force) return null;
  if (storePaths.persona !== join(ROOT, 'data', 'persona') && !opts.force) return null;
  migratedChecked = true;
  const legacy = legacyFiles();
  if (!legacy.people.length && !legacy.groups.length && !legacy.global.length) return null;
  try {
    const r = migrateLegacy(opts);
    log(`🧠 记忆迁移：老结构 → 新结构（群 ${r.groups}｜群友 ${r.members}｜群级 ${r.groupEntries} 条｜全局 ${r.globalEntries} 条）；备份在 ${r.backupDir}`);
    return r;
  } catch (e) {
    logErr('记忆迁移失败: ' + e.message);
    return null;
  }
}

// ---------------- 小缓存（避免每次注入都扫目录；写入时清掉）----------------
const cache = new Map();
function cacheGet(key, opts = {}) {
  if (opts.cache === false) return null;
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.t > 5000) { cache.delete(key); return null; }
  return hit.v;
}
function cacheSet(key, v, opts = {}) {
  if (opts.cache === false) return;
  cache.set(key, { t: Date.now(), v });
}
function clearCacheKey(key) { cache.delete(key); }
function clearGroupCache(gid) {
  cache.delete('groups');
  cache.delete(`members:${gid}`);
  cache.delete(`daily:${gid}`);
}
export function clearStoreCache() { cache.clear(); }
/** 测试用：强制下一次从磁盘读 */
export function resetStoreCache() { cache.clear(); migratedChecked = false; }

// ---------------- 快照（自检/测试用）----------------
export function storeSnapshot(gid) {
  const g = safeId(gid);
  const group = readGroupMemory(g);
  const members = listMembers(g).map((m) => {
    const full = readMember(g, m.qq);
    return { qq: m.qq, name: full.name || m.name, updatedAt: full.updatedAt, entries: full.entries };
  });
  const dailyDates = listDailyDates(g);
  return {
    gid: g, group, members, global: readGlobalMemory(), digest: memoryDigest(g),
    dailyDates,
    daily: dailyDates.length ? readDaily(g, dailyDates[0]) : null,
  };
}
