// tools/test_memory_detail.mjs —— 「霄」**细粒度记忆**离线自测（爸爸 2026-09-26 的两条要求）
// ─────────────────────────────────────────────────────────────────────────────
// 全部离线：假配置 / 假模型 / data/tmp/memdetail 下的临时目录；不联网、不碰真实 data/persona、不碰正在跑的机器人。
// 跑法：node tools/test_memory_detail.mjs
//
// 断言六件事：
//   ① 群友条目上限 20 条、每群 100 人（扩容生效）
//   ② 同一个人的零碎要点会被**归并**，而不是无限追加（本地归并 + LLM 归并都要）
//   ③ 跨群零泄漏（A 群档案里搜不到 B 群的人/事）
//   ④ 全局记忆只放跨群内容（提到某个群/某个群友 → 直接拒收）
//   ⑤ 注入提示词里"群级 + 群友 + 全局"三段都在、合计 ≤900 字、按群隔离
//   ⑥ 迁移脚本幂等（跑两次结果一致、内容不丢）
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'memdetail');
const PERSONA = join(TMP, 'persona');
const MIG = join(TMP, 'migrate');          // ⑥ 迁移用的假老结构目录
const MIG_PERSONA = join(MIG, 'persona');

rmSync(TMP, { recursive: true, force: true });
mkdirSync(PERSONA, { recursive: true });
mkdirSync(MIG_PERSONA, { recursive: true });

// 假配置（任何真模型调用都会失败 → 宁可退化成原始要点，也绝不联网）
const CFG_PATH = join(TMP, 'config.json');
writeFileSync(CFG_PATH, JSON.stringify({
  owner_qq: '100000001',
  target_qq: '100000000',
  master_qq: '100000000',
  spirit_name: '霄',
  deepseek: { api_key: '' },
  local_llm: { enabled: false },
  napcat: { self_id: '100000001', ws_url: 'ws://127.0.0.1:3001' },
  behavior: { avatar_active: true, context_window_minutes: 10, interject: { enabled: false } },
  agent: { enabled: false },
  features: { welcome: false, farewell: false, poke_back: false, auto_react: false },
  groups: {},
}, null, 2), 'utf8');
process.env.CYBER_AVATAR_CONFIG = CFG_PATH;
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');

const S = await import(new URL('../src/memory_store.js', import.meta.url).href);
S.setStorePaths({ persona: PERSONA });
const P = await import(new URL('../src/people.js', import.meta.url).href);
P.setPeoplePaths({ dir: PERSONA });
const M = await import(new URL('../src/memory.js', import.meta.url).href);
const { buildSystemPrompt } = await import(new URL('../src/prompt.js', import.meta.url).href);

const GA = '900000101';      // A 群
const GB = '900000102';      // B 群（跨群隔离用）
const QA = '111111111';      // A 群的人
const QB = '222222222';      // B 群的人
const MASTER = '100000000';

const OUT = [];
const origLog = console.log.bind(console);
console.log = (...a) => { const s = a.map(String).join(' '); OUT.push(s); origLog(s); };

let pass = 0, fail = 0;
const failures = [];
function ok(cond, label, extra = '') {
  if (cond) { pass++; console.log(`  ✔ ${label}`); }
  else { fail++; failures.push(`${label}${extra ? ` → ${extra}` : ''}`); console.log(`  ✘ ${label}${extra ? ` → ${extra}` : ''}`); }
}
function eq(actual, expected, label) {
  ok(actual === expected, label, `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}
function readAll(dir) {
  const out = [];
  const walk = (d) => {
    let names = [];
    try { names = readdirSync(d); } catch { return; }
    for (const n of names) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p); else out.push(p);
    }
  };
  walk(dir);
  return out;
}
function treeHash(dir) {
  const parts = readAll(dir).sort()
    .map((p) => `${relative(dir, p)} ${createHash('sha1').update(readFileSync(p)).digest('hex')}`);
  return createHash('sha1').update(parts.join('\n')).digest('hex');
}
function allText(dir) { return readAll(dir).map((p) => readFileSync(p, 'utf8')).join('\n'); }
function normalize(s) { return String(s || '').replace(/[\s，。、！？!?.,；;：:~～"'“”‘’（）()\[\]【】…—\-·｜|]/g, ''); }

console.log('=== 「霄」细粒度记忆 自测（假配置 · 假模型 · 临时目录） ===');
console.log(`临时目录：${TMP}`);
console.log(`上限：每人 ${S.STORE_LIMITS.member_entries} 条 / 每群 ${S.STORE_LIMITS.members_per_group} 人 / ` +
  `群级 ${S.STORE_LIMITS.group_entries} 条 / 注入合计 ≤${S.STORE_LIMITS.prompt_chars} 字`);

// ============================================================================
// ① 上限：每人要点 ≥20 条、每群 100 人（扩容生效）
// ============================================================================
console.log('\n【①】群友条目上限（当初要求 20 条 / 每群 100 人）');
eq(P.PEOPLE_LIMITS.max_points >= 20, true, `①-1 每人要点上限 ≥ 20（当初要求扩容到 20；后来爸爸又往上调过，现在是 ${P.PEOPLE_LIMITS.max_points}）`);
eq(P.PEOPLE_LIMITS.max_people, S.STORE_LIMITS.members_per_group, `①-2 每群人数上限 = ${S.STORE_LIMITS.members_per_group}（跟 STORE_LIMITS 一致；30 → 100 → 200 一路放宽过）`);

{
  // ⚠ 2026-10-09：这里原来写死"写 30 条只留 20 条"。上限后来被调大了（现在每人 60 条），
  //   于是这条老断言假红。改成"按常量写、按常量断言" —— 淘汰行为照样盯着，以后调上限也不会误报。
  const LIM = S.STORE_LIMITS.member_entries;
  const pts = [];
  for (let i = 1; i <= LIM + 10; i++) pts.push(`第 ${i} 件事`);
  S.addMemberEntries(GA, QA, { name: '甲', points: pts, ts: Date.now() });
  const him = S.readMember(GA, QA);
  // 🩸 2026-10-11 更新：以前这里是"只留最近 60 条、最早 10 条必须被淘汰"。
  //   但爸爸今天要求"记忆页要能看到以前的记忆" → 现在的裁剪规则是**信息优先**：
  //   最近的 cap 条必留 + 更早的每天保底 3 条 + 再容忍 10 条零碎老条目（硬上限 cap+40）。
  //   所以"同一天塞 70 条"会留下 70 条（≤ 上限+容差），而不是砍到 60 —— 断言改成盯**上限**，不盯具体数字。
  ok(him.entries.length >= LIM && him.entries.length <= LIM + 10, `①-3 写 ${LIM + 10} 条（同一天）→ 留下 ${him.entries.length} 条（≥上限、≤上限+容差）`);
  ok(him.entries.some((e) => e.text === `第 ${LIM + 10} 件事`), '①-4 最新的那条在');
  // 真的会封顶：同一天硬塞 200 条，不许无限增长
  const many = [];
  for (let i = 1; i <= 200; i++) many.push(`狂塞第 ${i} 件事，带点不一样的词${i * 7}`);
  S.addMemberEntries(GA, QA, { name: '甲', points: many, ts: Date.now() });
  const after = S.readMember(GA, QA);
  ok(after.entries.length <= LIM + 40, `①-4b 同一天塞 200 条 → 仍被剪到 ${after.entries.length} 条（≤ 上限+40 的硬顶）`);
  ok(him.entries.some((e) => e.text === `第 ${LIM + 10} 件事`), '①-5 最新的那条在');
}

{
  const ids = [];
  const CAP = S.STORE_LIMITS.members_per_group;   // 2026-10-13：不再写死 100，跟着常量走
  for (let i = 1; i <= CAP + 5; i++) ids.push(String(301000000 + i));
  for (const qq of ids) S.addMemberEntries(GA, qq, { name: `群友${qq.slice(-3)}`, points: [`第 ${qq.slice(-3)} 号的事`], ts: Date.now() - (CAP + 5 - Number(qq.slice(-3))) * 1000 });
  const list = S.listMembers(GA, { cache: false });
  const files = readdirSync(S.groupDir(GA)).filter((f) => /^\d{4,}\.md$/.test(f));
  ok(list.length <= CAP, `①-6 群友清单最多 ${CAP} 人`, `实际 ${list.length}`);
  eq(list.length, CAP, `①-7 ${CAP + 5} 人在册 → 清单里正好 ${CAP} 人`);
  ok(files.length >= CAP, `①-8 每人的档案文件都在（≥${CAP} 个）`, `实际 ${files.length}`);
  ok(list.length <= CAP && files.length >= CAP, '①-9 超出上限的人没进清单，但档案文件没被删（爸爸要看全量）');
}

// ============================================================================
// ② 归并而不是无限追加（本地 + LLM）
// ============================================================================
console.log('\n【②】同一个人的零碎要点会被**归并**，不是无限追加');
{
  const Q = '400000001';
  // 同一句写三遍 → 只留一条
  S.addMemberEntries(GB, Q, { name: '乙', points: ['喜欢喝奶茶'] });
  S.addMemberEntries(GB, Q, { name: '乙', points: ['喜欢喝奶茶'] });
  S.addMemberEntries(GB, Q, { name: '乙', points: ['喜欢喝奶茶'] });
  eq(S.readMember(GB, Q).entries.length, 1, '②-1 一模一样的三条 → 只剩一条');
  // 互相包含（"问过作业" vs "问过作业没"）→ 当成同一件事
  S.addMemberEntries(GB, Q, { name: '乙', points: ['问过：作业是啥'] });
  S.addMemberEntries(GB, Q, { name: '乙', points: ['问过作业'] });
  eq(S.readMember(GB, Q).entries.length, 2, '②-2 互相包含（同义）的两条 → 归并成一条（总数 2）');
  const fileTxt = readFileSync(S.memberPath(GB, Q), 'utf8');
  ok((fileTxt.match(/^- \d{4}-/gm) || []).length === 2, '②-3 文件里也就两行要点（没堆成 5 行）');
}
{
  // LLM 归并：5 条零碎要点 → 1 条更准确的表述
  const Q = '400000002';
  const G = '900000103';
  S.addMemberEntries(G, Q, { name: '丙', points: ['爱打游戏', '喜欢打游戏', '最近在打游戏', '常玩原神', '游戏打得挺凶'], ts: Date.now() });
  const beforeN = S.readMember(G, Q).entries.length;
  eq(beforeN, 5, '②-4 本地归并只能去掉"完全一样/互相包含"的，语义相近的 5 条还得靠 LLM（下面这一步）');

  // 再模拟"当天 5 条零碎观察 + 旧档案"，让 LLM 归并成一条（**一次调用、输出两个独立字段**）
  S.addMemberEntries(G, Q, { name: '丙', points: ['在准备月考'], ts: Date.now() });
  const DAY = '2026-09-26';
  const dayLines = [
    { t: new Date(DAY + 'T20:31:00').getTime(), uid: Q, name: '丙', text: '我今天又打了一晚上游戏' },
    { t: new Date(DAY + 'T20:35:00').getTime(), uid: Q, name: '丙', text: '月考快到了有点慌' },
    { t: new Date(DAY + 'T21:02:00').getTime(), uid: '400000009', name: '丁', text: '晚上给阿May过了生日' },
  ];
  let called = 0;
  const fakeChat = async () => {
    called++;
    // 爸爸 2026-09-26 的分类口径：daily = ① 每日群记忆，members = ② 群友记忆，**两个独立字段**
    return JSON.stringify({
      daily: {
        summary: '今天群里主要在聊打游戏和月考',
        events: ['晚上给阿May过了生日'],
        facts: [{ tag: '梗', text: '群里把"打游戏"叫打本' }],
        people: [{ qq: Q, name: '丙', text: '今天打了一晚上游戏，说月考快到了有点慌' }],
      },
      members: { [Q]: ['爱玩游戏（常玩原神），最近在准备月考'] },
    });
  };
  const r1 = await S.archiveGroupMemory(G, dayLines, { chat: fakeChat, now: Date.now(), dayKey: DAY, masterQq: MASTER });
  // 2026-10-01 起拆成**两次**调用：① 每日群记忆（今天的事）② 群友记忆（跨天档案）。
  // 合在一起时，40 人的群光 members 就能写几千 token → 被 maxTokens 截断 → JSON 不合法
  // → 连"今天的事"一起丢（09-30 六个群全退化成"今天的事 0 条"）。拆开后各写各的、互不牵连。
  eq(called, 2, '②-5 每晚每个群叫两次模型：① 每日群记忆 + ② 群友记忆（拆开才不会互相牵连）');
  ok(r1.ok && r1.usedModel, '②-6 归档成功且用了模型', JSON.stringify(r1));
  const merged = S.readMember(G, Q).entries;
  // 🗓 2026-10-01 改（爸爸："这对群友记忆怎么就一天啊"）：
  //   以前是"模型回什么就整份覆盖成什么"——模型偷懒/漏写，老记忆就没了（实测一晚掉 629 条要点）。
  //   现在是"以模型的归并结果为准，但**模型没覆盖到的老条目照样补回来**"，所以条目数不再必然压到 1。
  ok(merged.some((e) => e.text.includes('月考')), '②-7 模型归并出来的那条（含新信息"月考"）写进档案了', JSON.stringify(merged.map((e) => e.text)));
  ok(merged.length >= 1 && merged.length <= 8, '②-7b 条目数有界（归并结果 + 补回没被覆盖的老条目，不会无限堆）', String(merged.length));
  ok(merged.some((e) => /游戏/.test(e.text)), '②-7c 跟"打游戏"有关的老条目没被丢掉（信息优先）');
  const hasYuekao = merged.find((e) => e.text.includes('月考'));
  ok(hasYuekao && !/^\d{4}-\d{2}-\d{2} 00:00:00$/.test(new Date(hasYuekao.ts).toISOString()), '②-8 归并后的表述带真实时间戳（不是 0）', String(hasYuekao && hasYuekao.ts));
  ok(S.readGroupMemory(G).entries.some((e) => e.text.includes('打本')), '②-9 daily.facts 归并进了群级长期记忆（group.md）');
  eq(S.readGroupMemory(G).entries.find((e) => e.text.includes('打本')).tag, '梗', '②-10 群级长期记忆带 tag');

  // 再归档两次（同样输入）→ 条目数不涨（同一条事实沿用旧日期、不会重复堆）
  const n2 = S.readMember(G, Q).entries.length;
  await S.archiveGroupMemory(G, dayLines, { chat: fakeChat, now: Date.now(), dayKey: DAY, masterQq: MASTER });
  await S.archiveGroupMemory(G, dayLines, { chat: fakeChat, now: Date.now(), dayKey: DAY, masterQq: MASTER });
  eq(S.readMember(G, Q).entries.length, n2, '②-11 反复归档三遍，条目数不涨（更新旧条目）');
  eq(S.readGroupMemory(G).entries.filter((e) => e.text.includes('打本')).length, 1, '②-12 群级长期记忆也不会重复堆');
}

// ============================================================================
// ③ 跨群零泄漏
// ============================================================================
console.log('\n【③】跨群零泄漏（A 群档案里搜不到 B 群的人/事）');
{
  S.addMemberEntries(GB, QB, { name: '别群的人', points: ['他是 B 群的人', '在 B 群说要去看海'] });
  S.addGroupEntry(GB, 'B 群的暗号是「海边的风」', { tag: '黑话' });
  S.addMemberEntries(GA, '555000001', { name: '本群的人', points: ['他是 A 群的人'] });
  S.addGroupEntry(GA, 'A 群的暗号是「沙漠的雨」', { tag: '黑话' });

  const textA = allText(S.groupDir(GA));
  const textB = allText(S.groupDir(GB));
  ok(!textA.includes('别群的人') && !textA.includes(QB), '③-1 A 群的档案目录里搜不到 B 群的人（名字 + QQ）');
  ok(!textA.includes('海边的风') && !textA.includes('B 群'), '③-2 A 群里搜不到 B 群的事/暗号');
  ok(!textB.includes('本群的人') && !textB.includes('沙漠的雨'), '③-3 反向：B 群里搜不到 A 群的人/事');

  const dA = S.memoryDigest(GA, { cache: false });
  const dB = S.memoryDigest(GB, { cache: false });
  ok(!dA.includes('别群的人') && !dA.includes(QB) && !dA.includes('海边的风'), '③-4 A 群注入里没有 B 群的任何东西');
  ok(!dB.includes('本群的人') && !dB.includes('沙漠的雨'), '③-5 B 群注入里没有 A 群的任何东西');
  ok(dA.includes('沙漠的雨'), '③-6 A 群自己的群级记忆在（不是"什么都没有"蒙对的）');

  const pA = buildSystemPrompt(GA);
  ok(!pA.includes('别群的人') && !pA.includes(QB) && !pA.includes('海边的风'), '③-7 A 群完整提示词里也没有 B 群的人/事');
}

// ============================================================================
// ④ 全局记忆只放跨群内容
// ============================================================================
console.log('\n【④】全局记忆只放"与具体群无关"的内容');
{
  const bad1 = S.addGlobalEntry(`${GA} 群里的甲很活跃`);
  ok(bad1.ok === false && bad1.reason === 'group-specific', '④-1 「A 群里的甲…」被拒收（提到群号）', JSON.stringify(bad1));
  const bad2 = S.addGlobalEntry('群 900000102 的人都很好玩');
  ok(bad2.ok === false, '④-2 「群 900000102…」被拒收');
  const bad3 = S.addGlobalEntry(`记得 ${QB} 说过要去看海`);
  ok(bad3.ok === false, '④-3 提到某个群友的 QQ → 拒收');
  const bad4 = S.addGlobalEntry('别群的人喜欢吃辣');
  ok(bad4.ok === false, '④-4 提到某个群友的昵称 → 拒收');

  const good = S.addGlobalEntry('爸爸喜欢我说话短一点，不要长篇大论');
  ok(good.ok === true, '④-5 「爸爸喜欢…」这类跨群常识可以写', JSON.stringify(good));
  S.addGlobalEntry('我自己的规矩：不承认自己是 AI');
  S.addGlobalEntry('大家都不喜欢机器人刷屏');
  S.addGlobalEntry('被人问到隐私就装傻打岔');

  const g = S.readGlobalMemory();
  ok(g.entries.length >= 4, '④-6 全局记忆真的有内容', `${g.entries.length} 条`);
  const gtext = readFileSync(S.globalMemoryPath(), 'utf8');
  const leaked = [GA, GB, QA, QB, '别群的人', '海边的风'].filter((k) => gtext.includes(k));
  ok(leaked.length === 0, '④-7 全局记忆文件里没有任何群号/群友（名单）', leaked.join('、'));
  ok(/不许/.test(gtext) || /只放与具体群无关/.test(gtext), '④-8 文件头上写明了"只放与具体群无关的内容"');

  // 人工通道照旧能写（爸爸仍可手改），但会标上 [人工]
  const manual = M.appendMemory('这是爸爸手写的一条');
  ok(manual.ok === true, '④-9 人工入口（爸爸手写）没被砍掉');
  ok(readFileSync(S.globalMemoryPath(), 'utf8').includes('[人工]'), '④-10 人工写的那条标了 [人工]（跟霄自己写的区分开）');
}

// ============================================================================
// ⑤ 分级注入：三段都在、合计 ≤900 字、按群隔离
// ============================================================================
console.log('\n【⑤】注入提示词：群级 + 群友 + 全局三段都在、合计 ≤900 字');
{
  const G = '900000105';
  // ① 每日群记忆（今天的）+ 群级长期记忆（group.md）
  S.writeDaily(G, S.dayKeyOf(Date.now()), {
    summary: '今天群里主要在聊考试和游戏',
    events: ['晚上给阿May过了生日', '群里在讨论周末开黑'],
    facts: [{ tag: '梗', text: '群里把"打游戏"叫打本' }],
    people: [{ qq: '600000001', name: '群友1', text: '今天在问考试的事' }],
  });
  for (let i = 1; i <= 12; i++) {
    // 群级长期记忆 12 条（群规/黑话/梗/事件都有）
    S.addGroupEntry(G, `第 ${i} 条群级记忆：这是一条特意写长一点的内容，用来把这一段撑起来看看会不会超`, { tag: i % 2 ? '群规' : '梗', ts: Date.now() + i * 1000 });
  }
  for (let i = 1; i <= 14; i++) {
    // 14 个群友（超过 ≤10 人的上限）
    S.addMemberEntries(G, String(600000000 + i), {
      name: `群友${i}`,
      points: [`要点一${i}：一段不短的描述，用来占字数`, `要点二${i}：再占一点`, `要点三${i}：还要占`],
      ts: Date.now() - i * 1000,
    });
  }
  const digest = S.memoryDigest(G, { cache: false });
  const iDaily = digest.indexOf('【本群·每日记忆】');
  const iMembers = digest.indexOf('【群友记忆】');
  ok(iDaily >= 0, '⑤-1 有一段【本群·每日记忆】（① 按天按群）');
  ok(iMembers >= 0, '⑤-2 有一段【群友记忆】（② 按群友）');
  ok(iDaily >= 0 && iMembers >= 0 && iDaily < iMembers, '⑤-3 顺序是 ①【本群·每日记忆】在前、②【群友记忆】在后');
  ok(digest.includes('【全局记忆'), '⑤-4 全局记忆那一段也还在（跨群通用，不变）');
  ok(digest.length <= S.STORE_LIMITS.prompt_chars, `⑤-5 两类 + 全局合计 ≤${S.STORE_LIMITS.prompt_chars} 字`, `实际 ${digest.length} 字`);

  const linesOf = (head) => {
    // 只取"这一段"里的 · 行（到下一个 【 标题为止）
    const seg = digest.split(head)[1];
    if (seg == null) return [];
    const body = seg.split('\n').slice(1);
    const stop = body.findIndex((l) => l.trim().startsWith('【'));
    return (stop < 0 ? body : body.slice(0, stop)).filter((l) => l.trim().startsWith('·'));
  };
  ok(linesOf('【本群·每日记忆】').length <= 8, '⑤-6 ① 每日群记忆 ≤8 行', `实际 ${linesOf('【本群·每日记忆】').length}`);
  ok(linesOf('【群友记忆】').length <= 10, '⑤-7 ② 群友记忆 ≤10 人', `实际 ${linesOf('【群友记忆】').length}`);
  ok(linesOf('【全局记忆').length <= 3, '⑤-8 全局记忆 ≤3 条', `实际 ${linesOf('【全局记忆').length}`);
  const dSeg = digest.split('【本群·每日记忆】')[1].split('【群友记忆】')[0];
  ok(dSeg.length <= S.STORE_LIMITS.prompt_daily_chars + 40, '⑤-9 ① 那一段自己的字数上限生效',
    `${dSeg.length} 字（软上限 ${S.STORE_LIMITS.prompt_daily_chars}）`);

  const prompt = buildSystemPrompt(G);
  ok(prompt.includes('【本群·每日记忆】') && prompt.includes('【群友记忆】'), '⑤-10 buildSystemPrompt 里两段都在');
  ok(prompt.indexOf('【本群·每日记忆】') < prompt.indexOf('【群友记忆】'), '⑤-11 提示词里的顺序也是 ① 在前 ② 在后');
  ok(prompt.includes(digest), '⑤-12 提示词里嵌的就是这一段（没被别处重复注入）');
  ok(prompt.includes('跨群零泄漏（铁律）'), '⑤-13 【本群隔离规则】还在');

  // 超大量内容时，仍然 ≤900 且两段至少各留一条
  const G2 = '900000106';
  S.writeDaily(G2, S.dayKeyOf(Date.now()), {
    summary: '很长的每日综述'.repeat(10),
    events: Array.from({ length: 12 }, (_, i) => '今天发生的一件很长的群级事件'.repeat(3) + i),
    facts: Array.from({ length: 12 }, (_, i) => ({ tag: '梗', text: '很长的群规黑话梗'.repeat(3) + i })),
    people: [],
  });
  for (let i = 1; i <= 10; i++) S.addGroupEntry(G2, '很长的群级长期记忆'.repeat(6) + i, { tag: '群规' });
  for (let i = 1; i <= 10; i++) S.addMemberEntries(G2, String(610000000 + i), { name: `长名字的群友${i}`, points: ['很长的要点'.repeat(8), '再一段很长的要点'.repeat(8)], ts: Date.now() - i });
  const d2 = S.memoryDigest(G2, { cache: false });
  ok(d2.length <= S.STORE_LIMITS.prompt_chars, `⑤-14 内容再多，合计仍然 ≤${S.STORE_LIMITS.prompt_chars} 字`, `实际 ${d2.length} 字`);
  ok(d2.includes('【本群·每日记忆】') && d2.includes('【群友记忆】'), '⑤-15 裁到极限时两段也都还在（不会只剩一段）');
}

// ============================================================================
// ⑥ 迁移脚本：幂等 + 无损
// ============================================================================
console.log('\n【⑥】迁移脚本 tools/migrate_memory.mjs：跑两次结果一致、内容不丢');
{
  const MG = '900000107';
  const MG2 = '900000108';
  // 造假的老结构
  writeFileSync(join(MIG_PERSONA, `people_${MG}.md`), [
    `# 本群熟人备忘 · 群 ${MG}`, '',
    '> 自动累积（她自己攒的，不用人管）｜更新于 2026-09-20 10:00｜共 2 人',
    '| 昵称 | QQ | 最近说话 | 要点 |',
    '| --- | --- | --- | --- |',
    '| 老甲 | 700000001 | 2026-09-20 09:00 | 喜欢钓鱼；爱喝奶茶 |',
    '| 老乙 | 700000002 | 2026-09-19 08:00 | 在准备考试 |',
    '',
  ].join('\n'), 'utf8');
  writeFileSync(join(MIG_PERSONA, `people_${MG2}.md`), [
    `# 本群熟人备忘 · 群 ${MG2}`, '',
    '| 昵称 | QQ | 最近说话 | 要点 |',
    '| --- | --- | --- | --- |',
    '| 老丙 | 700000003 | 2026-09-18 07:00 | 只属于第二个群的人 |',
    '',
  ].join('\n'), 'utf8');
  writeFileSync(join(MIG_PERSONA, `memory_${MG}.md`), [
    '- 2026/9/20 10:00:00：本群暗号是「老结构」',
    '- [群友] 700000001：大家都叫他老甲（2026/9/20）',
    '- 2026/9/20 11:00:00：本群暗号是「老结构」',     // 故意重复一条
    '',
  ].join('\n'), 'utf8');
  writeFileSync(join(MIG_PERSONA, 'memory.md'), [
    '- 2026/9/19 10:00:00：爸爸喜欢短一点的回复',
    '- 2026/9/19 11:00:00：霄要记得自己叫霄',
    '',
  ].join('\n'), 'utf8');

  S.setStorePaths({ persona: MIG_PERSONA });
  const run1 = S.migrateLegacy({ now: Date.now() });
  const hash1 = treeHash(MIG_PERSONA);
  const legacyLeft1 = S.legacyFiles();
  ok(legacyLeft1.people.length === 0 && legacyLeft1.groups.length === 0 && legacyLeft1.global.length === 0,
    '⑥-1 迁完以后老文件从 data/persona 里搬走了（只留一套结构）');
  ok(existsSync(join(MIG_PERSONA, '.migrate_backup', `people_${MG}.md`)), '⑥-2 迁移前有备份（.migrate_backup）');
  eq(run1.members, 3, '⑥-3 三个群友都迁进来了');
  eq(run1.globalEntries, 2, '⑥-4 全局记忆两行都迁进来了');

  const run2 = S.migrateLegacy({ now: Date.now() });
  const hash2 = treeHash(MIG_PERSONA);
  ok(run2.files === 0 && run2.groups === 0 && run2.members === 0, '⑥-5 第二次执行什么都没做（幂等）');
  eq(hash1, hash2, '⑥-6 第二次执行后整棵目录指纹不变（两次结果一致）');

  const oldA = S.readMember(MG, '700000001');
  ok(oldA.entries.some((e) => e.text.includes('喜欢钓鱼')) && oldA.entries.some((e) => e.text.includes('爱喝奶茶')),
    '⑥-7 老的表格要点一条不少（无损）');
  ok(oldA.entries.some((e) => e.text.includes('老甲')), '⑥-8 memory_<群号>.md 里的 [群友] 行也进了他本人的档案');
  ok(oldA.name === '老甲', '⑥-9 昵称也迁过来了', oldA.name);
  const gA = S.readGroupMemory(MG);
  ok(gA.entries.some((e) => e.text.includes('老结构')), '⑥-10 群级流水行进了 group.md');
  eq(gA.entries.filter((e) => e.text.includes('老结构')).length, 1, '⑥-11 重复的群级行被归并成 1 条');
  const allMig = allText(MIG_PERSONA);
  ok(allMig.includes('爸爸喜欢短一点的回复') && allMig.includes('霄要记得自己叫霄'), '⑥-12 全局记忆两行都在');
  ok(!allText(S.groupDir(MG)).includes('只属于第二个群的人'), '⑥-13 迁移没有把第二个群的人串进第一个群');
  ok(allText(S.groupDir(MG2)).includes('只属于第二个群的人'), '⑥-14 第二个群自己的人还在自己的目录里');

  // 真跑一次命令行脚本（stdio 忽略，只看退出码）——确认这个工具本身能跑
  const cli = spawnSync(process.execPath, [join(ROOT, 'tools', 'migrate_memory.mjs'), '--dir', MIG_PERSONA, '--verify-twice'], { stdio: 'ignore', cwd: ROOT });
  ok(cli.status === 0, '⑥-15 命令行 `node tools/migrate_memory.mjs --dir …` 也能正常跑完', `status=${cli.status} ${cli.error ? cli.error.message : ''}`);
  const hash3 = treeHash(MIG_PERSONA);
  eq(hash2, hash3, '⑥-16 命令行再跑一次（--verify-twice）后目录指纹依然不变（真幂等）');
}

S.setStorePaths({ persona: PERSONA });

// ============================================================================
// ⑦ 爸爸 2026-09-26 补的分类口径：① 每日群记忆 / ② 群友记忆 —— 存储、显示、注入都分开
// ============================================================================
console.log('\n【⑦】两类分开：① 每日群记忆（按天按群） ↔ ② 群友记忆（按群友），文件名与内容都不许混');
{
  const G = '900000110';
  const Q = '800000001';
  const D1 = '2026-09-24';
  const D2 = '2026-09-25';
  // 两天各一份每日群记忆
  S.writeDaily(G, D1, {
    summary: '24 号群里在聊新来的同学',
    events: ['24 号晚上群里开了个语音'],
    facts: [{ tag: '群规', text: '24 号定下的规矩：晚上 11 点后不刷屏' }],
    people: [{ qq: Q, name: '小八', text: '24 号主要在围观' }],
  });
  S.writeDaily(G, D2, {
    summary: '25 号群里在给阿May过生日',
    events: ['25 号晚上给阿May过了生日'],
    facts: [{ tag: '梗', text: '25 号新出的梗：把群里刷屏叫放烟花' }],
    people: [{ qq: Q, name: '小八', text: '25 号一直在发蛋糕表情' }],
  });
  // ② 群友记忆：同一个人跨天累积的档案
  S.addMemberEntries(G, Q, { name: '小八', points: ['喜欢喝奶茶三分糖', '在准备考研'], ts: new Date(D2 + 'T20:00:00').getTime() });

  // 文件层面：两类文件名不一样、内容也不许混
  ok(existsSync(S.dailyPath(G, D1)) && existsSync(S.dailyPath(G, D2)), '⑦-1 每天一份 daily_<日期>.md');
  ok(existsSync(S.memberPath(G, Q)), '⑦-2 群友记忆在 <QQ>.md');
  const dailyTxt = readFileSync(S.dailyPath(G, D2), 'utf8');
  const memberTxt = readFileSync(S.memberPath(G, Q), 'utf8');
  ok(/daily_\d{4}-\d{2}-\d{2}\.md$/.test(S.dailyPath(G, D2)) && !/daily_/.test(S.memberPath(G, Q)),
    '⑦-3 两类文件名不同（每日= daily_<日期>.md，群友= <QQ>.md）');
  ok(dailyTxt.includes('25 号晚上给阿May过了生日'), '⑦-4 每日群记忆里有"今天群里发生了什么"');
  ok(dailyTxt.includes('放烟花'), '⑦-5 每日群记忆里有"今天新见到的群规/黑话/梗"');
  ok(dailyTxt.includes('25 号一直在发蛋糕表情'), '⑦-6 每日群记忆里有"今天每个人在群里怎么样"');
  ok(memberTxt.includes('喜欢喝奶茶三分糖') && memberTxt.includes('在准备考研'), '⑦-7 群友记忆里有他跨天累积的档案');
  ok(!dailyTxt.includes('喜欢喝奶茶三分糖') && !dailyTxt.includes('在准备考研'),
    '⑦-8 🚫 群友的跨天要点**没有**被塞进每日群记忆');
  ok(!memberTxt.includes('25 号晚上给阿May过了生日') && !memberTxt.includes('放烟花') && !memberTxt.includes('今天群里发生了什么'),
    '⑦-9 🚫 某天的群级事件**没有**被塞进某个群友的档案');
  // 🆕 2026-10-09 爸爸："总结评价对每个群友的印象（和群友记忆放一起，但是分成 2 部分）"
  //   → 群友档案现在**刻意**带两个分区：① 记忆要点 / ② 印象（用 ═══ 分隔，面板是纯文本显示，
  //   所以不用 Markdown 的 ## —— 面板里 ## 会原样露出来）。
  //   原意（两类文件格式不能混）照样守着：每日记忆的那些小节名绝不许出现在群友档案里。
  const memberHeads = (memberTxt.match(/^═══ .+ ═══$/gm) || []).map((s) => s.trim());
  const ALLOWED_HEADS = ['═══ ① 记忆要点 ═══', '═══ ② 印象（她对这个人整体的判断）═══'];
  const strayHeads = memberHeads.filter((h) => !ALLOWED_HEADS.includes(h));
  ok(strayHeads.length === 0,
    '⑦-10 群友档案只允许「① 记忆要点 / ② 印象」两个分区，不许混进每日记忆的小节',
    JSON.stringify(memberHeads));
  ok(!/^## /m.test(memberTxt), '⑦-10a 🚫 不要在群友档案里用 Markdown 的 ## （面板是纯文本，会原样显示）');
  ok(!memberTxt.includes('今天群里发生了什么') && !memberTxt.includes('今天新见到的'),
    '⑦-10b 🚫 每日记忆的小节名一个都没进群友档案');

  // 读出结构也对
  const d = S.readDaily(G, D2);
  eq(d.events.length, 1, '⑦-11 readDaily 读得出今天的事');
  eq(d.facts[0].tag, '梗', '⑦-12 readDaily 读得出 tag');
  eq(d.people[0].qq, Q, '⑦-13 readDaily 读得出今日人物');
  eq(S.listDailyDates(G).join(','), `${D2},${D1}`, '⑦-14 有哪几天（新的在前）');
  eq(S.readDaily(G, '2020-01-01').events.length, 0, '⑦-15 没有那一天的就不编（空壳）');

  // 注入：① 在前 ② 在后，各自独立
  const dig = S.memoryDigest(G, { cache: false });
  ok(dig.indexOf('【本群·每日记忆】') >= 0 && dig.indexOf('【群友记忆】') > dig.indexOf('【本群·每日记忆】'),
    '⑦-16 注入顺序 ①【本群·每日记忆】→ ②【群友记忆】');
  const dPart = dig.split('【本群·每日记忆】')[1].split('【群友记忆】')[0];
  const pPart = dig.split('【群友记忆】')[1].split('【全局记忆')[0];
  ok(dPart.includes('生日') || dPart.includes('烟花'), '⑦-17 ① 里是"群里发生了什么"', dPart.trim().slice(0, 60));
  ok(pPart.includes('小八') && pPart.includes('奶茶'), '⑦-18 ② 里是"这个人什么样"', pPart.trim().slice(0, 60));
  ok(!dPart.includes('奶茶三分糖'), '⑦-19 🚫 ① 里没有群友的跨天要点');
  ok(!/过了生日|放烟花/.test(pPart), '⑦-20 🚫 ② 里没有某天的群级事件');

  // 归档：一次调用两个独立字段 → 两类文件各落各的
  const DAY = '2026-09-26';
  const lines = [
    { t: new Date(DAY + 'T19:00:00').getTime(), uid: Q, name: '小八', text: '今天群里有人在问考研的事，我说了两句' },
    { t: new Date(DAY + 'T19:05:00').getTime(), uid: '800000002', name: '小九', text: '今天群主把群名改了，说是要开学了' },
  ];
  let calls = 0;
  const chat = async () => {
    calls++;
    return JSON.stringify({
      daily: {
        summary: '今天群里聊了考研和开学',
        events: ['群主把群名改了，说是要开学了'],
        facts: [{ tag: '事件', text: '群名改成「开学了」' }],
        people: [{ qq: Q, name: '小八', text: '今天帮着回答了考研的问题' }],
      },
      members: { [Q]: ['喜欢喝奶茶三分糖', '在准备考研', '会帮人回答考研问题'] },
    });
  };
  const r = await S.archiveGroupMemory(G, lines, { chat, now: new Date(DAY + 'T23:40:00').getTime(), dayKey: DAY, masterQq: MASTER });
  // 2026-10-01 起是两次调用（① 每日群记忆 / ② 群友记忆），假的 chat 两次都回同一份 json，正好各取所需
  eq(calls, 2, '⑦-21 两次调用各司其职（① 每日群记忆 + ② 群友记忆）');
  ok(r.ok && r.dailyEntries > 0 && r.members === 2, '⑦-22 归档结果里两类分别计数', JSON.stringify({ daily: r.dailyEntries, members: r.members }));
  const d3 = readFileSync(S.dailyPath(G, DAY), 'utf8');
  const m3 = readFileSync(S.memberPath(G, Q), 'utf8');
  ok(d3.includes('开学'), '⑦-23 daily 字段落进了 daily_<日期>.md');
  ok(m3.includes('会帮人回答考研问题'), '⑦-24 members 字段落进了 <QQ>.md');
  ok(!d3.includes('会帮人回答考研问题'), '⑦-25 🚫 daily 文件里没有 members 的跨天要点');
  ok(!m3.includes('群名改成'), '⑦-26 🚫 群友档案里没有 daily 的群级事件');
  ok(S.readGroupMemory(G).entries.some((e) => e.text.includes('开学')), '⑦-27 daily.facts 同时归并进群级长期记忆 group.md');
  const m2 = readFileSync(S.memberPath(G, '800000002'), 'utf8');
  ok(!m2.includes('今天群里聊了考研和开学') && !m2.includes('[事件]'),
    '⑦-28 daily 的综述/群级 facts 没有漏进另一个群友的档案（他那里只有"他自己说过的话"的兜底要点）');
  eq(S.readDaily(G, DAY).events.length, 1, '⑦-29 归档写出来的每日群记忆读得回来');
}

S.setStorePaths({ persona: PERSONA });
if (fail) {
  console.log('失败项：');
  for (const f of failures) console.log('  ✘ ' + f);
}
console.log(`测试数据目录（可以整个删掉）：${TMP}`);
try {
  mkdirSync(join(ROOT, 'data', 'tmp'), { recursive: true });
  writeFileSync(join(ROOT, 'data', 'tmp', 'memory_detail_report.txt'), OUT.join('\n') + '\n', 'utf8');
  console.log('（完整报告已写入 data\\tmp\\memory_detail_report.txt）');
} catch { /* ignore */ }
console.log = origLog;
process.exit(fail ? 1 : 0);
