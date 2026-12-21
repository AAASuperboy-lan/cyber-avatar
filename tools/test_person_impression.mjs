// 🧪 她对别人的"印象"是不是只算了一天（爸爸 2026-10-11："她对别人性格的评价好像只有一天，以前的记忆没算上"）
// ─────────────────────────────────────────────────────────────────────────────
// 查下来是**取用**那一层的问题（档案里明明存着前几天的要点）：
//   · 注入提示词时是 `slice(-pPts)` —— 只取**最新**几条。活跃群友一天产出几十条，
//     于是"最新 4 条"全是今天甚至刚刚的 → 她聊天时想起这个人就只有今天；
//   · 每晚写"印象"时喂给模型的是 `slice(-12)` 条 —— 同理，全是当天的 →
//     模型当然只写得出"他今天怎么样"的印象（旧印象只有一句，压不住）。
// 这个自测守住修好后的四件事：
//   ① 跨天抽样：最新 2 条 + 更早的日子各一条（早先的要被标出来，不许当成今天的事）
//   ② 聊天提示词里，那个人的一行**同时有印象 + 早先**（不再只有今天）
//   ③ 每晚归档喂给模型的正文里，有「覆盖 N 天（最早 …）」「上次的印象」「早先｜」+ 今天的话
//   ④ 归档提示词里有"跨天累积、旧判断没被推翻就得保留"这条硬规矩
// 全程离线：临时目录 + 假模型（绝不联网）+ 不连 QQ。
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'impress');
const PERSONA = join(TMP, 'persona');
const LOGS = join(TMP, 'logs');
const ARCHIVE = join(TMP, 'archive');
rmSync(TMP, { recursive: true, force: true });
for (const d of [TMP, PERSONA, LOGS, ARCHIVE]) mkdirSync(d, { recursive: true });

const CFG_PATH = join(TMP, 'config.json');
writeFileSync(CFG_PATH, JSON.stringify({
  owner_qq: '100000001', target_qq: '100000000', master_qq: '100000000', spirit_name: '霄',
  deepseek: { api_key: '' }, local_llm: { enabled: false },
  napcat: { self_id: '100000001', ws_url: 'ws://127.0.0.1:3001' },
  behavior: { avatar_active: true }, agent: { enabled: false }, groups: {},
  sleep: { enabled: true, bed_time: '01:00', wake_time: '08:00', target_minutes: 420, consolidate_on_night_sleep: true, backlog_limit: 1, greet_on_wake: false, goodnight_on_sleep: false },
}, null, 2), 'utf8');
process.env.CYBER_AVATAR_CONFIG = CFG_PATH;
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_TASKS_DIR = PERSONA;
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');

const S = await import(new URL('../src/memory_store.js', import.meta.url).href);
S.setStorePaths({ persona: PERSONA });
try { const P = await import(new URL('../src/people.js', import.meta.url).href); if (typeof P.setPeoplePaths === 'function') P.setPeoplePaths({ dir: PERSONA }); } catch { /* 没这个口就跳过 */ }
const SL = await import(new URL('../src/sleep.js', import.meta.url).href);
SL.setSleepPaths({ state: join(TMP, 'sleep.json'), logs: LOGS, archive: ARCHIVE, diary: PERSONA });
SL.setSleepPanelLog(() => {});
SL.setSleepGroupDelay(() => 0);

let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => { if (cond) { pass++; console.log('  ✔ ' + label); } else { fail++; console.log('  ✘ ' + label + (extra ? '   ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');
const rd = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '');

const GID = '900700111';
const QQ = '333444555';
const NAME = '六哉';
const T = (d, h, mi) => new Date(`2026-${d}T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:00+08:00`).getTime();

// ---- 假模型：把收到的正文/system 原样记下来，回一份合法 json ----
let seenSys = '', seenBody = '';
SL.setSleepChat(async (messages) => {
  const sys = String((messages[0] && messages[0].content) || '');
  const body = String((messages[messages.length - 1] && messages[messages.length - 1].content) || '');
  seenSys += '\n' + sys;
  seenBody += '\n' + body;
  if (/夜间记忆归档/.test(sys)) {
    return JSON.stringify({
      daily: { summary: '假模型：今天群里就这样', events: ['假事件'], facts: [] },
      members: { [QQ]: { points: ['爱唱歌，GPU 只有 8g', '做 QQ 桥和 base 模型'], impression: '嘴上损但没恶意的乐子人，一聊唱歌和模型就来劲。' } },
    });
  }
  return '（假）';
});

// ---- 现场还原：这个人 10-05 就有档案了，中间几天都在说话，今天是 10-10 ----
section('① 跨天抽样：不再只给"最新几条"');
{
  const mk = (day, text) => ({ ts: T(day, 12, 0), tag: '', text });
  const entries = [
    mk('10-05', '五号的事'), mk('10-06', '六号的事'), mk('10-07', '七号的事'), mk('10-08', '八号的事'), mk('10-09', '九号的事'),
    mk('10-10', '十号1'), mk('10-10', '十号2'), mk('10-10', '十号3'), mk('10-10', '十号4'), mk('10-10', '十号5'),
    { ts: T('10-09', 20, 0), tag: '印象', text: '旧印象：爱抬杠的乐子人' },
  ];
  const sp = S.spreadMemberPoints(entries, 4);
  console.log('   挑出来：' + sp.map((x) => (x.early ? '早先｜' : '') + x.text).join(' ／ '));
  ok(sp.length === 4, '正好 4 条', String(sp.length));
  ok(sp.some((x) => x.early), '★ 里面有"更早的日子"的条目（不再是清一色的今天）');
  ok(sp.filter((x) => !x.early).length === 2, '最近的两条还在（当天的近况不能丢）', String(sp.filter((x) => !x.early).length));
  ok(sp.filter((x) => x.text === '十号5').length === 1 && sp.filter((x) => x.text === '十号1').length === 0, '最近 2 条取的是最新那两条');
  ok(!sp.some((x) => x.text.includes('旧印象')), '[印象] 不混进要点里（它是单独一段）');
  const one = S.spreadMemberPoints(entries, 1, { newest: 1 });
  ok(one.length === 1 && !one[0].early, '只要 1 条时给最新的那条');
}

// ---- ② 聊天提示词：那个人那一行现在有印象 + 早先 ----
section('② 她聊天时看到的"这个人"跨天了');
{
  S.addMemberEntries(GID, QQ, { name: NAME, points: ['五号：爱唱歌', '六号：显存只有 8g', '七号：做 QQ 桥', '八号：组听歌活动', '九号：被称老爹'], ts: T('10-05', 12, 0) });
  // 上面这一次只写进了"五号"，其余几条补上（各自带日期）
  S.addMemberEntries(GID, QQ, { name: NAME, points: ['六号：显存只有 8g'], ts: T('10-06', 12, 0) });
  S.addMemberEntries(GID, QQ, { name: NAME, points: ['七号：做 QQ 桥'], ts: T('10-07', 12, 0) });
  S.addMemberEntries(GID, QQ, { name: NAME, points: ['八号：组听歌活动'], ts: T('10-08', 12, 0) });
  S.addMemberEntries(GID, QQ, { name: NAME, points: ['九号：被称老爹'], ts: T('10-09', 12, 0) });
  S.writeMember(GID, QQ, {
    name: NAME, now: T('10-09', 21, 0),
    entries: [
      { ts: T('10-05', 12, 0), tag: '', text: '五号：爱唱歌' },
      { ts: T('10-06', 12, 0), tag: '', text: '六号：显存只有 8g' },
      { ts: T('10-07', 12, 0), tag: '', text: '七号：做 QQ 桥' },
      { ts: T('10-08', 12, 0), tag: '', text: '八号：组听歌活动' },
      { ts: T('10-09', 12, 0), tag: '', text: '九号：被称老爹' },
      { ts: T('10-09', 20, 0), tag: '印象', text: '旧印象：爱抬杠的乐子人，嘴上损但没恶意' },
    ],
  });
  const digest = S.memoryDigest(GID, { now: T('10-11', 9, 0), members: 10, memberPoints: 4, daily: 0, global: 0 });
  const line = (digest.split('\n').find((l) => l.includes(`(${QQ})`)) || '');
  console.log('   ' + line.slice(0, 160));
  ok(/【印象】/.test(line), '这一行有【印象】');
  ok(/早先：/.test(line), '★ 这一行有「早先：」——她能看到前几天的条目');
  ok(!/^【印象】[^；]*；[^；]*；$/.test(line) && line.split('；').length >= 3, '印象 + 若干要点都在（不是光一条印象）');
}

// ---- ③④ 每晚归档：喂给模型的正文里有跨天证据，提示词里有"跨天累积"的硬规矩 ----
section('③ 归档时喂给模型的正文（跨天 + 上次印象 + 今天的话）');
{
  const rec = (t, uid, name, text) => JSON.stringify({ t, ai: false, uid, name, text, self: false, mid: String(Math.floor(t / 1000)) });
  writeFileSync(join(LOGS, `${GID}.jsonl`), [
    rec(T('10-10', 10, 0), QQ, NAME, '今天在挑音色，让元亨帮忙出主意'),
    rec(T('10-10', 11, 0), QQ, NAME, '说只有 8g 显存还敢唱歌'),
    rec(T('10-10', 23, 30), QQ, NAME, '今天又聊宿傩和组合技'),
  ].join('\n') + '\n', 'utf8');

  seenSys = ''; seenBody = '';
  const cfg = JSON.parse(rd(CFG_PATH));
  await SL.sleepNow('night', { cfg, bot: null, now: T('10-11', 0, 54), silent: true });

  const mine = seenBody.split('🖼').join('').split('\n');
  const block = (() => {
    const i = mine.findIndex((l) => l.includes(`【QQ ${QQ}`));
    return i < 0 ? '' : mine.slice(i, i + 22).join('\n');
  })();
  ok(!!block, '归档正文里出现了这个人的那一段');
  console.log(block.split('\n').map((l) => '     ' + l).join('\n'));
  ok(/覆盖 \d+ 天（最早 2026-10-05/.test(block), '★ 正文里写明"覆盖 N 天（最早 2026-10-05）"');
  ok(/上次的印象：/.test(block), '★ 把上次的印象单独喂进去了');
  ok(/早先｜/.test(block), '★ 前几天的条目带着「早先｜」进了正文');
  ok(/五号：爱唱歌/.test(block) || /九号：被称老爹/.test(block), '早先的具体内容也在（不只是个壳）');
  ok(/今天他说了/.test(block) && /宿傩/.test(block), '今天他说的话也在');

  ok(/跨天累积/.test(seenSys), '★ 归档提示词要求"印象要跨天累积"');
  ok(/仍然成立/.test(seenSys) && /不许因为今天一天/.test(seenSys), '★ 并写明：旧印象里仍成立的必须保留，不许被一天推翻');
}

section('④ 归档后：新印象写进去了，老要点没丢');
{
  const md = rd(S.memberPath(GID, QQ));
  ok(/印象/.test(md) && /乐子人/.test(md), '新印象落到档案里了');
  ok(/五号：爱唱歌/.test(md), '老要点（10-05 的）还在文件里（没被今天的挤掉）');
  const m = md.match(/覆盖 (\d+) 天（最早 (\S+)）/);
  ok(!!m && Number(m[1]) >= 5 && m[2] === '2026-10-05', '档案头写着覆盖 ≥5 天、最早还是 2026-10-05（没退化成一天）', m ? `${m[1]} 天 / 最早 ${m[2]}` : '(没读到)');
}

section('⑤ 读→改→写 不许把老条目/印象吃掉（2026-10-11 真实事故）');
{
  // 现场：档案里明明补到了 5 天覆盖（64 条），转一圈回来只剩 2 天 —— 因为
  //   ① readMember 读的时候 `.slice(-60)` 就把多的裁掉了（任何读改写都会丢）；
  //   ② 裁剪函数把 `[印象]` 当普通要点，可能被"每天只留 N 条"挤掉（实测真丢过一次）。
  const G2 = '900700222', Q2 = '777888999';
  // 造 5 天 × 20 条。⚠ 文案必须**各天明显不同**：同一个"裁剪"函数里有条规则是
  //   「内容已被新条目吸收的老条目可以丢」（sameFact 二元组相似度 ≥0.6），
  //   我第一版 fixture 各天文案只差个日期前缀 → 全被判成"同一件事"合并掉了，
  //   测出来的是"归并"不是"裁剪"（那是预期行为，不是 bug）。
  const WORDS = ['猫', '狗', '歌', '雨', '铁', '糖', '云', '剑', '书', '灯', '茶', '桥', '雪', '风', '雷', '花', '鸟', '山', '海', '星'];
  const entries = [];
  const daysList = ['10-01', '10-02', '10-03', '10-04', '10-05'];
  daysList.forEach((d, di) => {
    for (let i = 0; i < 20; i++) {
      const k = (i * 7 + di * 3) % 20;
      // 加个 (天-序) 后缀保证**每条都唯一** —— 不然跨天会出现一模一样的文案，
      // 归并时会被合成一条（那是预期行为），覆盖天数就不是"裁剪"决定的
      entries.push({ ts: T(d, 10, i % 60), tag: '', text: `${WORDS[k]}${WORDS[(k + 5) % 20]}${WORDS[(k + 11) % 20]}${WORDS[(k + 17) % 20]}${WORDS[(k + 2) % 20]} (${di}-${i})` });
    }
  });
  entries.push({ ts: T('10-01', 9, 0), tag: '印象', text: '这是个老印象，绝不能被裁掉' });
  S.writeMember(G2, Q2, { name: '压测甲', entries, now: T('10-06', 0, 0) });

  const back = S.readMember(G2, Q2);
  const daysOf = (list) => new Set(list.filter((e) => e.tag !== '印象').map((e) => S.fmtTime(e.ts).slice(0, 10))).size;
  ok(daysOf(back.entries) >= 5, `读回来的覆盖天数没被截断（${daysOf(back.entries)} 天）`);
  ok(back.entries.some((e) => e.tag === '印象'), '读回来仍带着 [印象]');

  S.addMemberEntries(G2, Q2, { name: '压测甲', points: ['今天的新要点'], ts: T('10-06', 12, 0) });
  const after = S.readMember(G2, Q2);
  // 裁剪规则：最近的 60 条必留 + 更早的每天保底 3 条 → 5 天都该在
  ok(daysOf(after.entries) >= 5, `★ 写一轮之后覆盖天数还在（${daysOf(after.entries)} 天）`);
  ok(after.entries.some((e) => e.tag === '印象'), '★ 写一轮之后 [印象] 还在');
  ok(after.entries.some((e) => S.fmtTime(e.ts).slice(0, 10) === '2026-10-01' && e.tag !== '印象'),
    '★ 最早那天（10-01）的要点也没被吃掉');

  // 直接压裁剪函数：印象排在"最近的 cap 条"之外时也必须活下来
  const many = [];
  for (let i = 0; i < 200; i++) many.push({ ts: T('10-05', 12, 0) + i * 1000, tag: '', text: '今天第' + i + '条' });
  many.unshift({ ts: T('10-01', 9, 0), tag: '印象', text: '最早的印象' });
  const trimmed = S.keepRecentWithoutLosingInfo(many, 60);
  ok(trimmed.some((e) => e.tag === '印象'), '裁剪函数永远留着 [印象]（哪怕它是最老的一条）');
}

section('⑤ 印象要"成段"、要更丰富（爸爸 2026-10-13："希望她对群友的印象能再多一点更丰富一些"）');
{
  const L = S.STORE_LIMITS;
  ok(L.impression_chars >= 200 && L.impression_chars > L.entry_chars,
    `印象的存储上限（${L.impression_chars} 字）明显宽于普通要点（${L.entry_chars} 字）`);
  ok(/2~4 句/.test(seenSys) && /60~220 字/.test(seenSys), '归档提示词要求印象写成"2~4 句、60~220 字"');
  ok(['性格脾气', '说话风格', '在意的事', '跟你的关系', '变化与例外'].every((k) => seenSys.includes(k)),
    '提示词点明了五个面（性格/说话风格/在意的事/和你的关系/变化）');
  ok(seenSys.includes('别只写一句话'), '提示词明确禁止"只写一句话"');

  // 真的存得下长印象：不再被 entry_chars(60) 砍成一句
  const G3 = '900700333', Q3 = '555666777';
  const longImp = ('技术群里最爱抬杠的乐子人，嘴上不饶人但没恶意，一聊显卡和帧数就来劲；对我半逗半真，老拿我起哄，被怼回来也不恼。').repeat(3).slice(0, 200);
  S.writeMember(G3, Q3, {
    name: '长印象甲',
    entries: [
      { ts: T('10-05', 9, 0), tag: '印象', text: longImp },
      { ts: T('10-05', 10, 0), tag: '', text: '爱聊显卡和帧数' },
    ],
    now: T('10-06', 0, 0),
  });
  const back3 = S.readMember(G3, Q3);
  const imp3 = back3.entries.find((e) => e.tag === '印象');
  ok(imp3 && imp3.text.length >= 150, `200 字的印象原样存下来、读得回（${imp3 ? imp3.text.length : 0} 字）`);

  // 进提示词时截到 prompt_impression_chars，而且截的是**开头那段**（最要紧的先留着）
  const dig3 = S.memoryDigest(G3, { now: T('10-06', 9, 0) });
  const line3 = dig3.split('\n').find((l) => l.includes('长印象甲')) || '';
  ok(line3.includes('【印象】'), '记忆摘要里带【印象】', line3.slice(0, 60));
  const shown = (line3.match(/【印象】([^；]*)/) || [])[1] || '';
  ok(shown.length > 0 && shown.length <= L.prompt_impression_chars + 2,
    `进提示词的印象被截到 ${L.prompt_impression_chars} 字以内（实际 ${shown.length}）`);
  ok(shown.length >= 20 && longImp.startsWith(shown.slice(0, 20)), '截的是开头那段（最要紧的先带进去）');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
