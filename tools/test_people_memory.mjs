// tools/test_people_memory.mjs —— 「霄」本群熟人备忘（跨天不忘人）离线自测
// 全部离线：假配置 / 假日志 / 假模型 / data/tmp/people_test 下的临时文件；不联网、不碰真实 data/persona 与 data/logs。
// 跑法：node tools/test_people_memory.mjs
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'people_test');
const PERSONA = join(TMP, 'persona');
const LOGS = join(TMP, 'logs');
const ARCHIVE = join(TMP, 'archive');

const MASTER = '100000000';
const GA = '900000001';   // ① 同一人多次发言
const GB = '900000002';   // ② 超过 30 人
const GC = '900000003';   // ③ 提示词：最近 7 天 + 跨群隔离
const GD = '900000004';   // ③b 超长截断
const GE = '900000005';   // ④ 模型失败退化
const GF = '900000006';   // 批量 20 条 / 到点 10 分钟自动落盘
const GH = '900000008';   // 另一个群（反向隔离）
const GG = '900000007';   // ⑤ 夜间整理
const GI = '900000009';   // ②b 每群 100 人上限

// ---------------- 准备隔离环境 ----------------
rmSync(TMP, { recursive: true, force: true });
mkdirSync(PERSONA, { recursive: true });
mkdirSync(LOGS, { recursive: true });

const CFG_PATH = join(TMP, 'config.json');
writeFileSync(CFG_PATH, JSON.stringify({
  owner_qq: '100000001',
  target_qq: MASTER,
  master_qq: MASTER,
  spirit_name: '霄',
  deepseek: { api_key: '' },              // 真模型一定失败：万一有漏网的调用，宁可立刻退化也不联网
  local_llm: { enabled: false },
  napcat: { self_id: '100000001', ws_url: 'ws://127.0.0.1:3001' },
  behavior: {
    avatar_active: true,
    context_window_minutes: 10,
    interject: { enabled: false },        // G 段要跑真实 onEvent，别让它主动插话
  },
  agent: { enabled: false },
  features: {                            // 轻量互动全部关掉：G 段只测"熟人备忘接没接上"
    welcome: false, farewell: false, poke_back: false, auto_react: false,
    auto_rules: false, reminders: false, admin_actions: false, send_images: false,
  },
  groups: {
    [GA]: { allowed: true, name: '测试群A' },
    [GB]: { allowed: true, name: '测试群B' },
    [GC]: { allowed: true, name: '测试群C' },
    [GD]: { allowed: true, name: '测试群D' },
    [GE]: { allowed: true, name: '测试群E' },
    [GF]: { allowed: true, name: '测试群F' },
    [GG]: { allowed: true, name: '测试群G' },
    [GH]: { allowed: true, name: '测试群H' },
    '900000099': { allowed: true, name: '测试群(真实事件入口)' },
  },
  sleep: { enabled: true, consolidate_on_night_sleep: true },
}, null, 2), 'utf8');
process.env.CYBER_AVATAR_CONFIG = CFG_PATH;                    // 必须在 import 之前
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt'); // 别污染主人的真实面板日志
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');       // 📋 任务履历也指向临时目录

const P = await import(new URL('../src/people.js', import.meta.url).href);
const S = await import(new URL('../src/sleep.js', import.meta.url).href);
const { buildSystemPrompt } = await import(new URL('../src/prompt.js', import.meta.url).href);
const { loadConfig } = await import(new URL('../src/config.js', import.meta.url).href);
const cfg = loadConfig();

P.setPeoplePaths({ dir: PERSONA });

// 输出同时落一份到报告文件
const OUT = [];
const origLog = console.log.bind(console);
console.log = (...a) => { const s = a.map(String).join(' '); OUT.push(s); origLog(s); };

// ---------------- 假模型 ----------------
let chatCalls = 0;
const scripted = [];                       // 每次调用弹一个（对象=JSON、Error=抛错、函数=自定义）
async function scriptedChat(messages = []) {
  chatCalls++;
  const next = scripted.length ? scripted.shift() : undefined;
  if (next === undefined) throw new Error('测试脚本没准备这次调用');
  if (next instanceof Error) throw next;
  if (typeof next === 'function') return next(messages);
  return typeof next === 'string' ? next : JSON.stringify(next);
}
/** 按提示词里出现的 QQ 动态给要点（用来一次覆盖很多人） */
async function dynamicChat(messages = []) {
  chatCalls++;
  const text = messages.map((m) => String(m?.content || '')).join('\n');
  const qqs = [...text.matchAll(/【QQ (\d+)/g)].map((m) => m[1]);
  const out = {};
  for (const q of qqs) out[q] = [`聊到：关于${q}的话题`];
  return JSON.stringify(out);
}
let chatImpl = scriptedChat;
P.setPeopleChat((m, o) => chatImpl(m, o));

// ---------------- 断言工具 ----------------
const pad2 = (n) => String(n).padStart(2, '0');
let pass = 0;
let fail = 0;
const failures = [];
function ok(cond, label, extra = '') {
  if (cond) { pass++; console.log(`  ✔ ${label}`); }
  else { fail++; failures.push(`${label}${extra ? ` → ${extra}` : ''}`); console.log(`  ✘ ${label}${extra ? ` → ${extra}` : ''}`); }
}
function eq(actual, expected, label) {
  ok(actual === expected, label, `期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
}
async function waitFor(fn, ms = 2000) {
  const t0 = Date.now();
  for (;;) {
    let v = false;
    try { v = !!fn(); } catch { v = false; }
    if (v) return true;
    if (Date.now() - t0 > ms) return false;
    await new Promise((r) => setTimeout(r, 20));
  }
}
/** 从完整提示词里抠出【群友记忆】正文（爸爸 2026-09-26 的分类口径：①【本群·每日记忆】→ ②【群友记忆】→ 全局） */
function peopleSection(prompt) {
  const m = String(prompt).match(/【群友记忆】\n([\s\S]*?)\n(?=【|- )/);
  return m ? m[1] : '';
}

console.log('=== 「霄」本群熟人备忘 自测（假配置 · 假日志 · 假模型） ===');
console.log(`临时目录：${TMP}`);
console.log(`限制：每群最多 ${P.PEOPLE_LIMITS.max_people} 人 / 每人 ${P.PEOPLE_LIMITS.max_points} 条要点 / ` +
  `攒 ${P.PEOPLE_LIMITS.batch_messages} 条或 ${P.PEOPLE_LIMITS.batch_minutes} 分钟压缩一次 / ` +
  `提示词只放最近 ${P.PEOPLE_LIMITS.prompt_days} 天前 ${P.PEOPLE_LIMITS.prompt_max_people} 人且 ≤ ${P.PEOPLE_LIMITS.prompt_max_chars} 字`);

// ============ A. ① 同一人多次发言：只有一条记录、要点去重、最多 20 条 ============
console.log('\n【A】① 同一个人反复说话 → 备忘里只有一条，要点去重且最多 20 条（2026-09-26 上限从 3 放宽到 20）');
const QA = '500000001';
scripted.push({ [QA]: ['问过作业'] });
for (let i = 1; i <= 5; i++) {
  P.noteGroupActivity(GA, { qq: QA, name: '小明', text: `第 ${i} 句：作业写不完了怎么办啊`, ts: Date.now() + i * 1000 });
}
eq(chatCalls, 0, 'A1 只攒着不叫模型（5 条消息 0 次调用，省钱）');
eq(P.peoplePending(GA).count, 5, 'A2 缓冲区里攒了 5 条');
const f1 = await P.flushPeopleMemory(GA, { force: true });
eq(f1.ok, true, 'A3 攒够后 flush 成功');
eq(chatCalls, 1, 'A4 一次 flush = 一次模型调用（不是一条一次）');
let memoA = P.readPeopleMemo(GA);
eq(memoA.people.length, 1, 'A5 同一个人只有一条记录');
eq(memoA.people[0].points.join('；'), '问过作业', 'A6 第一条要点落盘');

scripted.push({ [QA]: ['问过作业', '喜欢打游戏'] });   // 故意重复第一条
for (let i = 6; i <= 8; i++) {
  P.noteGroupActivity(GA, { qq: QA, name: '小明', text: `第 ${i} 句：我最近在打游戏打得挺凶`, ts: Date.now() + i * 1000 });
}
await P.flushPeopleMemory(GA, { force: true });
memoA = P.readPeopleMemo(GA);
eq(memoA.people.length, 1, 'A7 第二批次之后还是只有一条记录');
eq(memoA.people[0].points.length, 2, 'A8 重复的要点没堆成两条（去重）');
eq(memoA.people[0].points.join('；'), '问过作业；喜欢打游戏', 'A9 去重后保留「旧的 + 新的」');

scripted.push({ [QA]: ['喜欢打游戏', '在准备月考', '养了只猫', '爱喝可乐'] });  // 模型不听话，一次给了 4 条
for (let i = 9; i <= 10; i++) {
  P.noteGroupActivity(GA, { qq: QA, name: '小明', text: `第 ${i} 句：顺便说下我月考和猫的事`, ts: Date.now() + i * 1000 });
}
await P.flushPeopleMemory(GA, { force: true });
memoA = P.readPeopleMemo(GA);
eq(memoA.people.length, 1, 'A10 第三批次之后依然只有一条记录');
ok(memoA.people[0].points.length <= P.PEOPLE_LIMITS.max_points,
  `A11 每人最多 ${P.PEOPLE_LIMITS.max_points} 条要点（模型一次给 4 条也不会超）`, `实际 ${memoA.people[0].points.length} 条`);
ok(memoA.people[0].points.join('；').includes('养了只猫') && memoA.people[0].points.join('；').includes('爱喝可乐'),
  'A12 一次最多吸收 5 条新要点（模型给 4 条都收下），要点越攒越细', memoA.people[0].points.join('；'));

// 再来一批 → 继续累积（上限 20 条以内不丢旧的）
scripted.push({ [QA]: ['爱喝可乐'] });
P.noteGroupActivity(GA, { qq: QA, name: '小明', text: '第 11 句：最后说说我爱喝可乐', ts: Date.now() + 11000 });
await P.flushPeopleMemory(GA, { force: true });
memoA = P.readPeopleMemo(GA);
eq(memoA.people.length, 1, 'A13 第四批次之后还是只有一条记录');
eq(memoA.people[0].points.join('；'), '问过作业；喜欢打游戏；在准备月考；养了只猫；爱喝可乐', 'A14 要点按先后累积（20 条以内都留着，不再只留 3 条）');
ok(memoA.people[0].points.join('；').includes('问过作业'), 'A15 20 条上限以内，最早的要点不会被顶掉（比以前记得细）');
eq(memoA.people[0].name, '小明', 'A16 昵称/群名片留着');
ok(memoA.people[0].lastTs > 0, 'A17 记了最近一次聊天时间');

const textA = readFileSync(P.peopleMemoPath(GA), 'utf8');
eq((textA.match(new RegExp(`\\| ${QA} \\|`, 'g')) || []).length, 1, 'A18 文件里这个人只有一行');
ok(textA.startsWith('# 本群群友清单') && textA.includes('| 昵称 | QQ |'), 'A19 是人能读的 Markdown 表格（派生清单）');

// A20~A22：超过上限的要点 → 只留最近的（滚动淘汰）
// ⚠ 2026-10-09：这里原来写死 25 条（上限当时是 20）。上限后来被爸爸往上调过（现在 60），
//   25 条根本到不了上限，于是 A20/A21 假红。改成"比上限多 5 条" —— 淘汰行为照样盯着。
{
  const OVER = P.PEOPLE_LIMITS.max_points + 5;
  const QMANY = '500000009';
  const pts = [];
  for (let i = 1; i <= OVER; i++) pts.push(`第 ${i} 条要点`);
  P.writePeopleMemo(GA, { updatedAt: Date.now(), people: [
    { qq: QA, name: '小明', lastTs: memoA.people[0].lastTs, points: memoA.people[0].points },
    { qq: QMANY, name: '要点很多的人', lastTs: Date.now(), points: pts },
  ] });
  const memoM = P.readPeopleMemo(GA);
  const him = memoM.people.find((p) => p.qq === QMANY);
  eq(him.points.length, P.PEOPLE_LIMITS.max_points, `A20 写 ${OVER} 条要点只留最近 ${P.PEOPLE_LIMITS.max_points} 条`);
  ok(!him.points.includes('第 1 条要点'), 'A21 最老的那几条被淘汰');
  ok(him.points.includes(`第 ${OVER} 条要点`), 'A22 最新的那条在');
}
console.log('  ── people_900000001.md 前几行 ──');
for (const l of readFileSync(P.peopleMemoPath(GA), 'utf8').split('\n').slice(0, 9)) if (l.trim()) console.log('    ' + l);

// ============ B. ② 每群人数上限（随 STORE_LIMITS.members_per_group 走：30 → 100 → 200）============
const CAP_B = P.PEOPLE_LIMITS.max_people;          // 2026-10-13：不再写死 100，跟着常量走
console.log(`\n【B】② 每群人数上限 ${CAP_B}（35 人全留下；${CAP_B + 5} 人才淘汰最不活跃的 5 个）`);
chatImpl = dynamicChat;
const baseTs = Date.now() - 6 * 3600e3;
const linesB = [];
for (let i = 1; i <= 35; i++) {
  linesB.push({
    t: baseTs + i * 60000,                 // i 越大越新
    uid: String(200000000 + i),
    name: `群友${pad2(i)}`,
    text: `我今天想聊第 ${i} 个话题，随便说说看`,
  });
}
const resB = await P.mergeDayPeople(GB, linesB);
eq(resB.ok, true, 'B1 35 人一次性并入成功');
eq(resB.today, 35, 'B2 当天识别到 35 个人');
eq(resB.total, 35, `B3 上限放宽到 ${CAP_B} 人后，35 人一个都不丢`);
const memoB = P.readPeopleMemo(GB);
eq(memoB.people.length, 35, 'B4 档案里也是 35 行');
eq(memoB.people[0].qq, '200000035', 'B5 最前面的是最近活跃的（200000035）');
eq(memoB.people[34].qq, '200000001', 'B6 最后一个是最不活跃的（200000001，没被淘汰）');
ok(memoB.people.every((p) => Number(p.qq) >= 200000001 && Number(p.qq) <= 200000035), 'B7 35 人全在（没触发淘汰）');
ok(memoB.people.every((p) => p.points.length >= 1), 'B8 留下的每个人都有要点');

// B9~B12：真的超过上限才淘汰（CAP+5 人 → 只留最近活跃的 CAP 人）
const manyB = [];
for (let i = 1; i <= CAP_B + 5; i++) {
  manyB.push({ qq: String(300000000 + i), name: `很多人${i}`, lastTs: baseTs + i * 1000, points: [`第 ${i} 个人的事`] });
}
P.writePeopleMemo(GI, { updatedAt: Date.now(), people: manyB });
const memoI = P.readPeopleMemo(GI);
eq(memoI.people.length, CAP_B, `B9 超过 ${CAP_B} 人 → 只留最近活跃的 ${CAP_B} 人`);
{
  // 105 个人是在同一秒里写的，时间戳会打平 —— 这里只断言"最前面那批就是最近活跃时间最大的那批"
  const maxTs = Math.max(...memoI.people.map((p) => p.lastTs));
  eq(memoI.people[0].lastTs, maxTs, 'B10 排在最前面的是最近活跃时间最大的（同一秒打平时按 QQ 兜底，不再往上乱排）');
}
ok(!memoI.people.some((p) => Number(p.qq) <= 300000005), 'B11 被淘汰的正是最不活跃的 5 个人（...001~...005）');
ok(memoI.people.every((p) => p.points.length >= 1), 'B12 留下的每个人都有要点');

// ============ C. ③ 提示词注入：只放本群最近 7 天的人、总长有上限 ============
console.log('\n【C】③ buildSystemPrompt 注入：本群 + 最近 7 天 + 总长上限 + 跨群零泄漏');
const nowMs = Date.now();
const QNEW = '600000001';
const QOLD = '600000002';
const QANCIENT = '600000004';        // 半年没露面的人（>30 天，按现在的窗口就不该注入）
const QOTHER = '600000003';
P.writePeopleMemo(GC, {
  updatedAt: nowMs,
  people: [
    { qq: QNEW, name: '熟人甲', lastTs: nowMs - 1 * 86400e3, points: ['喜欢打游戏', '在准备月考'] },
    { qq: QOLD, name: '很久没来的人', lastTs: nowMs - 9 * 86400e3, points: ['九天前聊过'] },
    { qq: QANCIENT, name: '半年没来的人', lastTs: nowMs - 180 * 86400e3, points: ['半年前聊过'] },
  ],
});
P.writePeopleMemo(GH, {
  updatedAt: nowMs,
  people: [{ qq: QOTHER, name: '别群的人', lastTs: nowMs - 3600e3, points: ['他是另一个群的人'] }],
});
const promptC = buildSystemPrompt(GC);
const secC = peopleSection(promptC);
ok(secC.includes(`熟人甲(${QNEW})`), 'C1 注入里包含本群最近 7 天活跃的人');
ok(secC.includes('喜欢打游戏') && secC.includes('在准备月考'), 'C2 他的要点也带上了');
// 🗓 2026-10-11 更新（原来这条断言写的是「>7 天没来的人不注入」，一直红着）：
//   她真正用的那段（【群友记忆】）是 memory_store.memoryDigest 渲染的，而它的窗口是
//   STORE_LIMITS.prompt_days = 30 天（2026-10-05 爸爸要求从 7 放宽到 30："半个月前提过的事也该进得来"）。
//   所以 9 天没来的人**本来就该在**；真正不该在的是"超过 30 天没露面"的那种。断言改成这个口径。
ok(secC.includes('很久没来的人') && secC.includes(QOLD), 'C3a 9 天没来的人仍在（窗口是 30 天）');
ok(!secC.includes('半年没来的人') && !secC.includes(QANCIENT), 'C3b 超过 30 天没露面的人不注入');
ok(!secC.includes('别群的人') && !secC.includes(QOTHER), 'C4 别的群的人绝不注入（跨群零泄漏）');
ok(secC.length <= P.PEOPLE_LIMITS.prompt_max_chars, `C5 这一段 ≤ ${P.PEOPLE_LIMITS.prompt_max_chars} 字`, `${secC.length} 字`);
ok(promptC.includes('别装作不认识'), 'C6 写明了「这些人你以前聊过，别装作不认识」');
ok(promptC.includes('不要主动提'), 'C7 写明了「不要主动提你记得他们（除非对方提起）」');
ok(promptC.includes('只认本群里出现过的人'), 'C8 写明了「只认本群里出现过的人，别的群不许混进来」');
ok(promptC.includes('跨群零泄漏（铁律）'), 'C9 【本群隔离规则】被强化（跨群零泄漏铁律）');

const promptH = buildSystemPrompt(GH);
const secH = peopleSection(promptH);
ok(secH.includes('别群的人(600000003)'), 'C11 反向：H 群自己的人在 H 群能看到');
ok(!secH.includes('熟人甲') && !secH.includes(QNEW), 'C12 反向：C 群的人不会串进 H 群');

// C13：上下文窗口仍是 10 分钟（没被这次改动放松）
const { groupWindowMinutes } = await import(new URL('../src/prompt.js', import.meta.url).href);
eq(groupWindowMinutes(cfg, GC), 10, 'C13 群聊上下文窗口仍然是 10 分钟（防"回答过时对话"没被放松）');

console.log('  ── buildSystemPrompt(900000003) 里【本群熟人备忘】实际片段 ──');
for (const l of promptC.split('\n')) {
  if (l.includes('熟人备忘') || l.includes(`(${QNEW})`)) console.log('    ' + l);
}

// C14~：人多了要截断（丢最不活跃的），总长依然 ≤ 上限
const manyPeople = [];
for (let i = 1; i <= 12; i++) {
  manyPeople.push({
    qq: String(700000000 + i),
    name: `超长名字的群友${i}`,
    lastTs: nowMs - (12 - i) * 60000,           // 12 最新、1 最旧
    points: [
      `要点甲${i}：这是一段特意写得很长的描述，用来把这一段撑到上限`,
      `要点乙${i}：再来一段很长的描述，继续把长度往上撑一点`,
      `要点丙${i}：第三段也不短，总之就是要撑爆上限`,
    ],
  });
}
P.writePeopleMemo(GD, { updatedAt: nowMs, people: manyPeople });
const secD = peopleSection(buildSystemPrompt(GD));
const linesD = secD.split('\n').filter(Boolean);
ok(secD.length <= P.PEOPLE_LIMITS.prompt_max_chars, `C14 12 人超长时这一段仍 ≤ ${P.PEOPLE_LIMITS.prompt_max_chars} 字`, `${secD.length} 字`);
ok(linesD.length <= P.PEOPLE_LIMITS.prompt_max_people, `C15 最多只放 ${P.PEOPLE_LIMITS.prompt_max_people} 人`, `实际 ${linesD.length} 人`);
ok(secD.includes('超长名字的群友12('), 'C16 最活跃的人在');
ok(!secD.includes('超长名字的群友1('), 'C17 被截掉的是最不活跃的人');
console.log('  ── 超长时实际注入（片段）──');
console.log('    ' + secD.split('\n').slice(0, 2).join('\n    '));
console.log(`    ……（共 ${linesD.length} 行 / ${secD.length} 字）`);

// ============ D. ④ 模型失败 → 退化成原始要点、不崩 ============
console.log('\n【D】④ 模型挂了/乱回 → 退化成原始要点，绝不崩');
const QFAIL = '800000001';
P.setPeopleChat(async () => { throw new Error('模拟模型挂了'); });
for (let i = 1; i <= 2; i++) {
  P.noteGroupActivity(GE, {
    qq: QFAIL, name: '丁',
    text: i === 1 ? '作业是啥啊我写不完了' : '我最近在打原神',
    ts: Date.now() + i * 1000,
  });
}
let rD = null;
try { rD = await P.flushPeopleMemory(GE, { force: true }); } catch (e) { ok(false, 'D1 模型挂了不许抛错', e.message); }
eq(!!rD && rD.ok === true, true, 'D1 模型挂了也返回 ok:true（不抛错、不影响聊天）');
eq(rD.usedModel, false, 'D2 明确标记 usedModel=false（用的是退化的原始要点）');
let memoD = P.readPeopleMemo(GE);
eq(memoD.people.length, 1, 'D3 退化的要点照样落盘：人没丢');
ok(memoD.people[0].points.some((p) => p.startsWith('问过：') && p.includes('作业')), 'D4 疑问句退化成「问过：作业是啥…」', memoD.people[0].points.join('；'));
ok(memoD.people[0].points.some((p) => p.startsWith('聊到：')), 'D5 陈述句退化成「聊到：…」');
ok(existsSync(P.peopleMemoPath(GE)), 'D6 文件真的写出来了');

// D7：模型返回一坨不是 json 的东西（模仿本地小模型乱答）也要退化
P.setPeopleChat(async () => '（测试）我说话啦');
P.noteGroupActivity(GE, { qq: QFAIL, name: '丁', text: '今天又聊到打游戏了很爽', ts: Date.now() + 9999 });
const rD2 = await P.flushPeopleMemory(GE, { force: true });
eq(rD2.usedModel, false, 'D7 返回值不是 json 也退化（不崩）');
memoD = P.readPeopleMemo(GE);
ok(memoD.people[0].points.length >= 1 && memoD.people.length === 1, 'D8 退化后依然是同一条记录（没被拆开）');

// ============ E. 批量与到点自动落盘（20 条 / 10 分钟） ============
console.log('\n【E】批量省钱：20 条自动压缩一次；群里安静了 10 分钟也会落盘');
chatImpl = dynamicChat;
P.setPeopleChat((m, o) => chatImpl(m, o));   // D 段换过假模型，这里换回来
const QF = '810000001';
const beforeE = chatCalls;
for (let i = 1; i <= 19; i++) {
  P.noteGroupActivity(GF, { qq: QF, name: '戊', text: `我说第 ${i} 句话，内容挺长的`, ts: Date.now() + i * 1000 });
}
eq(chatCalls, beforeE, 'E1 19 条消息 0 次模型调用');
P.noteGroupActivity(GF, { qq: QF, name: '戊', text: '第 20 句话，到点了该压缩了', ts: Date.now() + 20000 });
const autoFlushed = await waitFor(() => P.readPeopleMemo(GF).people.some((p) => p.qq === QF));
ok(autoFlushed, 'E2 第 20 条自动触发压缩并落盘（不用等下一条消息）');
eq(chatCalls, beforeE + 1, 'E3 20 条只花了 1 次模型调用');

const QF2 = '810000002';
P.noteGroupActivity(GF, { qq: QF2, name: '己', text: '群里安静下来之前我说的最后一句', ts: Date.now() });
const t0 = Date.now();
const started = P.tickPeopleMemory({ now: t0 + 11 * 60000 });
ok(started.includes(GF), 'E4 群里没人说话了，11 分钟后定时轮询也能触发压缩');
ok(await waitFor(() => P.readPeopleMemo(GF).people.some((p) => p.qq === QF2)), 'E5 到点后新人也落盘了');
ok(!P.tickPeopleMemory({ now: t0 + 12 * 60000 }).includes(GF), 'E6 缓冲区清空后不再重复调用模型');

// ============ F. ⑤ 夜间整理会更新熟人备忘 ============
console.log('\n【F】⑤ 夜间整理：除了写日记，还把当天聊过的人并进熟人备忘 + 面板日志');
const y = new Date(Date.now() - 86400e3);                       // 昨天（相对真实时钟，保证在 7 天窗口内）
const DAYKEY = `${y.getFullYear()}-${pad2(y.getMonth() + 1)}-${pad2(y.getDate())}`;
const T = (h, m = 0) => new Date(y.getFullYear(), y.getMonth(), y.getDate(), h, m, 0, 0).getTime();
const jl = (o) => JSON.stringify(o) + '\n';
const QG1 = '910000001';
const QG2 = '910000002';
writeFileSync(join(LOGS, `${GG}.jsonl`), [
  jl({ t: T(20, 0), uid: QG1, name: '甲', text: '明天一起打球吗' }),
  jl({ t: T(20, 2), uid: QG2, name: '乙', text: '我在准备考研，最近挺忙的' }),
  jl({ t: T(20, 3), uid: QG1, name: '甲', text: '[图片]' }),                    // 纯图片 → 不收
  jl({ t: T(20, 4), uid: '100000001', name: '霄', self: true, ai: true, text: '嗯嗯好呀' }), // 她自己 → 不收
  jl({ t: T(20, 5), uid: MASTER, name: '爸爸', text: '爸爸的话不该进熟人备忘' }),   // 主人 → 不收
].join(''), 'utf8');
writeFileSync(join(LOGS, `dm_${MASTER}.jsonl`), jl({ t: T(21, 0), uid: MASTER, name: '爸爸', text: '早点睡' }), 'utf8');

const panelLines = [];
S.setSleepPanelLog((l) => panelLines.push(String(l)));
S.setSleepChat(async (messages = []) => {
  chatCalls++;
  const sysText = String(messages?.[0]?.content || '');
  if (sysText.includes('日记')) return '今天我一直在群里说话，还跟甲约了球，挺开心的。';
  const text = messages.map((m) => String(m?.content || '')).join('\n');
  const qqs = [...text.matchAll(/【QQ (\d+)/g)].map((m) => m[1]);
  const out = {};
  for (const q of qqs) out[q] = [q === QG1 ? '约过打球' : '在准备考研'];
  return JSON.stringify(out);
});
const bot = { aiMode: 'mock', transport: { name: 'fake', isConnected: () => true, async sendGroup() { return 'm1'; } } };

const resF = await S.consolidateDailyMemory(bot, {
  cfg, dayKey: DAYKEY, now: Date.now(), logsDir: LOGS, archiveRoot: ARCHIVE, diaryDir: PERSONA,
});
eq(resF.people?.[GG], 2, 'F1 当天聊过的人（甲、乙）并进了熟人备忘（2 人）');
const memoF = P.readPeopleMemo(GG);
eq(memoF.people.length, 2, 'F2 people_900000007.md 里确实有 2 个人');
ok(memoF.people.every((p) => p.points.length >= 1), 'F3 每个人都能看到模型给的要点', JSON.stringify(memoF.people.map((p) => p.points)));
ok(!memoF.people.some((p) => p.qq === MASTER), 'F4 主人自己的话不进熟人备忘（人设里已经有他）');
ok(existsSync(join(ARCHIVE, DAYKEY, `${GG}.jsonl`)), 'F5 当天原始日志照旧被归档移走（人却留下来了）');
ok(existsSync(join(PERSONA, `diary_${DAYKEY}.md`)), 'F6 日记照旧写，没被这次改动影响');
ok(panelLines.some((l) => l.startsWith('🧠 记忆归档') || l.startsWith('👥 更新熟人备忘')), 'F7 面板日志写了「🧠 记忆归档：本群 群友 N 人 / 群级 M 条」', panelLines.filter((l) => l.startsWith('🧠') || l.startsWith('👥'))[0] || '(没写到)');
ok(panelLines.some((l) => l.startsWith('📔')), 'F8 原有的「📔 记忆整理」面板日志还在');
ok(!existsSync(join(PERSONA, `people_dm_${MASTER}.md`)), 'F9 私聊不会生成"本群熟人备忘"文件');
// 2026-09-26：存储搬到结构化目录 data/persona/groups/<群号>/（每人一个 <QQ>.md + people.md 清单）
ok(existsSync(join(PERSONA, 'groups', GG, `${QG1}.md`)) && existsSync(join(PERSONA, 'groups', GG, 'people.md')),
  'F10 档案文件落在 persona\\groups\\<群号>\\ 下（每人一份 + 群友清单）');

// 端到端：第二天（现在）她看提示词就认得出昨天的人
const secG = peopleSection(buildSystemPrompt(GG));
ok(secG.includes(`甲(${QG1})`) && secG.includes(`乙(${QG2})`), 'F11 端到端：第二天提示词里认得出昨天聊过的甲和乙');
ok(secG.includes('约过打球'), 'F12 要点也带进了第二天的提示词');
console.log('  ── 夜间整理后第二天实际注入 ──');
for (const l of secG.split('\n').filter(Boolean)) console.log('    ' + l);
console.log('  ── 熟人备忘文件 ──');
for (const l of readFileSync(P.peopleMemoPath(GG), 'utf8').split('\n').filter(Boolean).slice(0, 8)) console.log('    ' + l);

// ============ G. bot.js 真实事件入口：确认钩子真的接上了（离线跑 onEvent，不连 NapCat） ============
console.log('\n【G】bot.js 事件入口接线：真实 onEvent → 熟人备忘真的收到了');
const { AvatarBot } = await import(new URL('../src/bot.js', import.meta.url).href);
const GX = '900000099';
const QX = '999000111';
const LOGX = join(ROOT, 'data', 'logs', `${GX}.jsonl`);   // memory.js 的日志目录是写死的真实 data/logs
rmSync(LOGX, { force: true });                            // 跑完删掉，绝不留在主人的语料里
const sentG = [];
const botG = new AvatarBot({
  name: 'fake',
  isConnected: () => true,
  async sendGroup(gid, text) { sentG.push([String(gid), String(text)]); return 'm' + sentG.length; },
  async sendPrivate() { return 'dm' + sentG.length; },
  async sendGroupPoke() { return true; },
}, { aiMode: 'mock', chat: async () => '（测试）我说话啦' });
clearInterval(botG.panelTimer);        // 千万别让它去轮询真实 data/panel_cmd.jsonl
P.clearPeoplePending(GX);
await botG.onEvent({
  type: 'group', group_id: GX, user_id: QX, name: '真入口测试', role: 'member',
  text: '我今天在群里说了一句很长的话，用来验证事件入口有没有真的接上',
  segments: [], self_id: cfg.napcat.self_id, message_id: 'evt-1',
  time: Math.floor(Date.now() / 1000), is_self: false,
});
eq(P.peoplePending(GX).count, 1, 'G1 真实群消息走 bot.onEvent → 熟人备忘收到这条发言');
ok(existsSync(LOGX), 'G2 原有的语料日志照旧在写（老行为没变）');
await botG.onEvent({
  type: 'group', group_id: GX, user_id: cfg.napcat.self_id, name: '霄', role: 'owner',
  text: '（测试）我自己说的一句话', segments: [], self_id: cfg.napcat.self_id,
  message_id: 'evt-2', time: Math.floor(Date.now() / 1000), is_self: true,
});
eq(P.peoplePending(GX).count, 1, 'G3 她自己账号发的消息不会被当成群友记下来');
// 短水话（纯表情/太短）不收
await botG.onEvent({
  type: 'group', group_id: GX, user_id: '999000222', name: '路人', role: 'member',
  text: '[图片]', segments: [], self_id: cfg.napcat.self_id, message_id: 'evt-3',
  time: Math.floor(Date.now() / 1000), is_self: false,
});
eq(P.peoplePending(GX).count, 1, 'G4 纯图片/太短的水话不占额度');
// 主人自己的发言不进"熟人备忘"
await botG.onEvent({
  type: 'group', group_id: GX, user_id: MASTER, name: '爸爸', role: 'owner',
  text: '爸爸说话不该被记成群友', segments: [], self_id: cfg.napcat.self_id,
  message_id: 'evt-4', time: Math.floor(Date.now() / 1000), is_self: false,
});
eq(P.peoplePending(GX).count, 1, 'G5 主人的发言不进熟人备忘（人设里已经有他）');
eq(sentG.length, 0, 'G6 这一串事件没有触发任何群发言（离线测试不外发）');
rmSync(LOGX, { force: true });         // 清理：不留测试语料
ok(!existsSync(LOGX), 'G7 测试语料已清理（没污染真实 data/logs）');

// ============ 收尾 ============
console.log(`\n=== 结果：通过 ${pass} / 失败 ${fail}（共 ${pass + fail} 条断言，假模型调用 ${chatCalls} 次）===`);
if (fail) {
  console.log('失败项：');
  for (const f of failures) console.log('  ✘ ' + f);
}
console.log(`测试数据目录：${TMP}`);
try {
  writeFileSync(join(ROOT, 'data', 'tmp', 'people_test_report.txt'), OUT.join('\n') + '\n', 'utf8');
  origLog('（完整报告已写入 data\\tmp\\people_test_report.txt）');
} catch (e) { origLog('报告落盘失败: ' + e.message); }
process.exit(fail ? 1 : 0);
