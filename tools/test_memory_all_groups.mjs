// 「每个群每天都有记忆 / 日记覆盖所有群 / 任务数进群记忆」自测（2026-10-01 爸爸的三条反馈）
//
// 爸爸的原话：
//   ①「控制台里每日群总结好像不是每个群都有，每个群都要记录和概括」
//   ②「完成了几个命令应该不是放在群总结里，应该放在群记忆里」
//   ③「日记的内容应当是多个群聊中重要的事，我好像只看见了一个群」
//
// 背后的真事故（09-30 夜里，data/bot_out.log）：
//   记忆归档：模型整理失败（所有 AI 引擎都不可用：
//     HTTP 400: ... messages[1].content: unexpected end of hex escape at line 1 column 13630
//     | HTTP 404: model 'cyber-avatar' not found）
//   根因：群友的 emoji 被 `slice(0,80)` 切成**半个代理项** → 请求体 JSON 半截 \u 转义 → 服务端 400。
//   实测复现：tools/diag_badchars.mjs（孤立高代理项 = 一模一样的报错；干净文本 200）。
//   后果：6 个群全退化成"本地兜底" → 每日群记忆"今天的事 0 条"、日记只写了一个群。
//
// 这个自测守住：
//   ① 脏文本进模型前一定被洗干净（孤立代理项/控制字符），成对 emoji 一个不动
//   ② clipText 绝不把 emoji 切一半
//   ③ 每个群每天都有 daily_<日期>.md（群里没人说话 / 只有图片 也要有一份，写明"很安静"）
//   ④ 日记按群分节，**每个群都有**；模型漏写的群由本地按归纳结果补齐
//   ⑤ 任务摘要进**群记忆 group.md**（[任务] 条），不进日记、不进每日群总结
//   ⑥ 空小节的占位行「（今天没有新见到的）」不会被当成真记忆读回来、更不会写进群记忆
// 用法：node tools/test_memory_all_groups.mjs
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'memall');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

// 三个群：G1 热闹、G2 只有他自己发的+图片、G3 今天一条日志都没有（但 allowed=true）
const G1 = '999000701', G2 = '999000702', G3 = '999000703';
const G5 = '999000705';        // ⑥ 群友档案用（必须在 config.groups 里，否则归档会跳过它）
const CFG = join(TMP, 'config.json');
writeFileSync(CFG, JSON.stringify({
  owner_qq: '100000001', target_qq: '100000000', master_qq: '100000000', spirit_name: '霄',
  deepseek: {}, napcat: { self_id: '100000001' }, sleep: { enabled: false }, pc: {}, vision: {}, agent: {},
  behavior: { avatar_active: true, manual_mode: true },
  groups: {
    [G1]: { allowed: true, name: '中枢' },
    [G2]: { allowed: true, name: '安静群' },
    [G3]: { allowed: true, name: '没人说话的群' },
    [G5]: { allowed: true, name: '档案测试群' },
    '999000704': { allowed: false, name: '作业群（没允许）' },
  },
}), 'utf8');
const LOGS = join(TMP, 'logs');
const PERSONA = join(TMP, 'persona');
mkdirSync(LOGS, { recursive: true });
process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_LOG_DIR = LOGS;
process.env.CYBER_AVATAR_PERSONA_DIR = PERSONA;
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_TASKS_DIR = PERSONA;
process.env.CYBER_AVATAR_REMINDERS = join(TMP, 'reminders.json');
process.env.CYBER_AVATAR_CONSOLE_CHAT_DIR = join(TMP, 'chat');
process.env.CYBER_AVATAR_DM_WHITELIST = join(TMP, 'dm_wl.json');
process.env.CYBER_AVATAR_ARCHIVE_DIR = join(TMP, 'archive');

const { setStorePaths } = await import('../src/memory_store.js');
setStorePaths({ persona: PERSONA });
const S = await import('../src/sleep.js');
S.setSleepPaths({ logs: LOGS, archive: join(TMP, 'archive'), diary: PERSONA });
const U = await import('../src/utils.js');
const { readDaily, readGroupMemory } = await import('../src/people.js');
const { loadConfig, resetCache } = await import('../src/config.js');
resetCache();

const DAY = '2026-09-30';
const t0 = new Date(`${DAY}T12:00:00+08:00`).getTime();
const line = (uid, name, text, extra = {}) => JSON.stringify({ t: t0 + Math.floor(Math.random() * 3.6e6), uid, name, text, self: false, mid: 'm' + Math.random(), ...extra });

console.log('== ① 脏文本清洗（09-30 事故的根因）==');
{
  const emoji = '😀';                       // U+1F600 = D83D DE00
  const halfHigh = emoji.slice(0, 1);       // 只剩高半边 —— 就是事故里那个坏字符
  const halfLow = emoji.slice(1);
  ok(U.sanitizeLlmText('前面' + halfHigh + '后面') === '前面后面', '孤立高代理项被清掉');
  ok(U.sanitizeLlmText('前面' + halfLow + '后面') === '前面后面', '孤立低代理项被清掉');
  ok(U.sanitizeLlmText('开心' + emoji + '呀') === '开心' + emoji + '呀', '★ 成对的 emoji 一个都不动');
  ok(U.sanitizeLlmText('a\u0000b\u001bc') === 'abc', '非法控制字符（NUL/ESC）被清掉');
  // 落单代理项的判定必须是"配对检查"（成对的 emoji 是合法的，别误判）
  const loneHits = (str) => {
    let n = 0;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      if (c >= 0xd800 && c <= 0xdbff) {
        const d = i + 1 < str.length ? str.charCodeAt(i + 1) : 0;
        if (d >= 0xdc00 && d <= 0xdfff) i++; else n++;
      } else if (c >= 0xdc00 && c <= 0xdfff) n++;
    }
    return n;
  };
  ok(!/[\uD800-\uDFFF]/.test(U.sanitizeLlmText('x' + halfHigh + 'y' + halfLow + 'z')), '洗完保证一个落单代理项都没有');
  // clipText：按码点截断
  const s = 'a'.repeat(9) + emoji + 'bbb';
  const cut = U.clipText(s, 10);
  ok(cut === 'a'.repeat(9), '★ clipText 不会把 emoji 切一半（宁可整个丢掉）', JSON.stringify(cut));
  ok(loneHits(U.clipText(s, 11)) === 0, 'clipText 结果里没有落单代理项（成对的 emoji 不算）', JSON.stringify(U.clipText(s, 11)));
  ok(U.clipText('短句', 50) === '短句', '没超长就原样返回');
  // 真发一次：带孤立代理项的请求体，服务端会 400（对照实验已经在 diag_badchars 里做过，这里只做本地校验）
  const bad = JSON.stringify({ messages: [{ role: 'user', content: 'x' + halfHigh }] });
  const clean = JSON.stringify({ messages: [{ role: 'user', content: U.sanitizeLlmText('x' + halfHigh) }] });
  ok(/\\ud83d/i.test(bad) && !/\\ud83d/i.test(clean), '★ JSON.stringify 之后，坏字符只剩半截 \\u 转义；洗干净就没有了');
}

console.log('\n== ② 每个群每天都要有一份每日群记忆 ==');
{
  // G1：热闹（模型会收到真材料）
  writeFileSync(join(LOGS, `${G1}.jsonl`),
    [line('7001', '小明', '今天讨论了旅行计划，决定去烟台山'),
      line('7001', '小明', '门票60，学生半价😀'),
      line('7002', '小红', '我带相机')].join('\n') + '\n', 'utf8');
  // G2：只有她自己说的 + 群友只发图片（旧代码：这种群一个文件都不写 → 控制台看着像漏了）
  writeFileSync(join(LOGS, `${G2}.jsonl`),
    [JSON.stringify({ t: t0 + 1000, uid: '100000001', name: '霄', text: '早上好呀', self: true, ai: true }),
      line('7003', '月愉', '[图片]')].join('\n') + '\n', 'utf8');
  // G3 故意一条日志都没有

  const chats = [];
  const fakeChat = async (messages) => {
    chats.push(messages);
    const u = String(messages[1].content || '');
    // 日记请求：故意"漏掉"一个群，验证本地补齐；每日群记忆请求：正常回
    if (/请写下/.test(u)) return '今天在福州被热到了，爸爸嫌我话多。\n\n## 群 999000701（中枢）\n小明他们张罗着去烟台山。';
    const gid = (u.match(/群 (\d{6,})/) || [])[1] || '';
    if (gid === G1) {
      return JSON.stringify({
        daily: { summary: '商量去烟台山玩', events: ['定了周末去烟台山，学生半价'], facts: [{ tag: '事件', text: '群友在张罗烟台山出行' }], people: [{ qq: '7001', name: '小明', text: '张罗出行的人' }] },
        members: { 7001: ['张罗烟台山出行'], 7002: ['带相机'] },
      });
    }
    return JSON.stringify({ daily: { summary: '', events: [], facts: [], people: [] }, members: {} });
  };
  S.setSleepChat(fakeChat);

  const res = await S.consolidateDailyMemory({}, { dayKey: DAY, now: t0 + 86400000, flag: false, cfg: loadConfig() });
  const d1 = join(PERSONA, 'groups', G1, `daily_${DAY}.md`);
  const d2 = join(PERSONA, 'groups', G2, `daily_${DAY}.md`);
  const d3 = join(PERSONA, 'groups', G3, `daily_${DAY}.md`);
  ok(existsSync(d1), '★ 热闹的群有当日群记忆');
  ok(existsSync(d2), '★ 只有图片/只有她自己说话的群也有当日群记忆（旧代码这里直接跳过）');
  ok(existsSync(d3), '★ 今天一条消息都没有的群也有一份（写明"很安静"）');
  if (existsSync(d3)) {
    const t = readFileSync(d3, 'utf8');
    ok(/很安静/.test(t), '安静群的当日记忆写明"今天群里很安静"', t.split('\n').filter((l) => l.includes('安静'))[0] || '');
  }
  ok(!existsSync(join(PERSONA, 'groups', '999000704', `daily_${DAY}.md`)), '★ 没允许、也没消息的群**不写**（不凭空造记忆）');
  const r1 = readDaily(G1, DAY);
  ok(r1.events.length === 1 && r1.facts.length === 1, '热闹群的每日记忆真的记下了当天的事/梗', JSON.stringify(r1.events));
  ok(res.diaryPath.includes(`diary_${DAY}.md`), '日记写出来了', res.diaryPath);
}

console.log('\n== ③ 日记覆盖所有群（按群分节 + 漏群自动补齐）==');
{
  const raw = readFileSync(join(PERSONA, `diary_${DAY}.md`), 'utf8');
  // 只看正文（去掉开头那几行 `> …` 说明），免得自己的说明文字被自己的断言误伤
  const diary = raw.split('\n').filter((l) => !/^\s*>/.test(l)).join('\n');
  console.log('  —— 日记里出现的群标题 ——');
  for (const l of diary.split('\n')) if (/^#{1,6}\s*群\s*\d+/.test(l)) console.log('    ' + l);
  const has = (g) => new RegExp(`^#{1,6}\\s*群\\s*[:：]?\\s*${g}\\b`, 'm').test(diary);
  ok(has(G1), '★ 日记里有热闹群的分节（模型自己写的）');
  ok(has(G2), '★ 日记里有"只有图片那个群"的分节（模型漏了 → 本地按归纳补齐）');
  ok(has(G3), '★ 日记里有"今天没人说话那个群"的分节');
  ok(/很安静/.test(diary), '安静群在日记里是一句话带过，不是空的');
  ok(!/📋/.test(diary) && !/真正做过的活/.test(diary), '★ 日记里不再有"完成了几件事"那种任务条');
}

console.log('\n== ④ 口径：每日总结＝每个群的日志（完成了几件事）；每日群记忆＝给每个群写的日记 ==');
{
  // 造一条 09-30 的任务履历（任务履历文件本身是 tasks_<群号>.md，跨天保留 → 它就是那个"日志"）
  const { recordTask, dayTaskSummary, readTaskLog } = await import('../src/task_log.js');
  // ts 显式给 09-30（不然记的是"现在"，按天筛选就取不到）
  recordTask(G1, { ts: t0 + 3.6e6, by: '爸爸(100000000)', what: '做一份烟台山出行规划（Word）', evidence: 'C:\\Users\\<user>\\Desktop\\烟台山艺术展出行规划.docx', status: 'ok' });
  recordTask(G1, { ts: t0 + 4e6, by: '爸爸(100000000)', what: '查余额', evidence: '', status: 'fail', reason: 'pc_files：（没找到匹配的文件）' });
  // 重新跑一次归档（同一天、覆盖写）：第一次跑完日志已经被搬进 archive 了，这里重新放一份当天的日志
  writeFileSync(join(LOGS, `${G1}.jsonl`),
    [line('7001', '小明', '今天讨论了旅行计划，决定去烟台山'),
      line('7002', '小红', '我带相机')].join('\n') + '\n', 'utf8');
  const res2 = await S.consolidateDailyMemory({}, { dayKey: DAY, now: t0 + 86400000, flag: false, cfg: loadConfig() });

  const rows = readTaskLog(G1);
  ok(rows.length === 2, '★ 「每天完成了几件事」的家 = tasks_<群号>.md（那个日志），共 2 条', JSON.stringify(rows.map((r) => r.status)));
  const digest = dayTaskSummary(G1, DAY);
  ok(/2 件/.test(digest) && /成功 1/.test(digest) && /没做成 1/.test(digest), '★ 那天的日志能汇总成"N 件（成功 x / 没做成 y）"（控制台 ③ 就是按这个统计的）', digest);
  ok(res2.tasks.length >= 1 && /2 件/.test(res2.tasks.join(' ')), '整理日志里也报了那天的件数', JSON.stringify(res2.tasks));

  const diary2 = readFileSync(join(PERSONA, `diary_${DAY}.md`), 'utf8').split('\n').filter((l) => !/^\s*>/.test(l)).join('\n');
  ok(!/真正做过的活|📋/.test(diary2), '★ 日记里没有任务条（日记只写"多个群里重要的事"）');
  const daily1 = readFileSync(join(PERSONA, 'groups', G1, `daily_${DAY}.md`), 'utf8');
  ok(!/真正做过的活|完成了几件/.test(daily1), '★ 每日群记忆（给这个群写的日记）里也没有任务条');
  const g1mem = readGroupMemory(G1);
  ok(!g1mem.entries.some((e) => e.tag === '任务' || /真正做过的活/.test(e.text)), '★ 群级长期记忆（群规/梗/事件）里也不掺任务条', JSON.stringify(g1mem.entries.map((e) => e.tag)));
  // 给这个群写的"日记"：是当天发生的事（叙事），不是"完成了几件事"
  ok(/烟台山/.test(readDaily(G1, DAY).events.join('')) || readDaily(G1, DAY).summary !== '', '★ 每日群记忆写的是当天群里发生的事（叙事）', JSON.stringify(readDaily(G1, DAY).summary));
}

console.log('\n== ⑤ 占位行不会被当成记忆（旧 bug：群记忆里长出一条"（今天没有新见到的）"）==');
{
  const g2t = readFileSync(join(PERSONA, 'groups', G2, `daily_${DAY}.md`), 'utf8');
  ok(/（今天没有新见到的）/.test(g2t), '文件里确实写着占位行（人看着清楚）');
  const r2 = readDaily(G2, DAY);
  ok(r2.facts.length === 0 && r2.events.length === 0, '★ 读回来时占位行被跳过（facts/events 都是空）', JSON.stringify({ f: r2.facts, e: r2.events }));
  const g2mem = readGroupMemory(G2);
  ok(!g2mem.entries.some((e) => /今天没有新见到|今天没有值得记下/.test(e.text)), '★ 群级长期记忆里没有那条垃圾（旧代码会写进去）', JSON.stringify(g2mem.entries.map((e) => e.text)));
}

console.log('\n== ⑥ 群友档案：日期要留着、老记忆不许被挤掉（爸爸："这对群友记忆怎么就一天啊"）==');
{
  // 现场：当晚归档如果按"模型给的要点 + 时间戳=今晚"整份覆盖写，
  //   ① 所有条目日期都变成"今晚" → 档案看起来只有一天；
  //   ② 模型这轮没提到的旧条目直接消失（实测一晚掉了 629 条要点）。
  const G = G5;
  const { addMemberEntries, readMember, mergeEntryList, sameFact, keepRecentWithoutLosingInfo } =
    await import('../src/memory_store.js');
  const Q = '7009';
  const fiveDaysAgo = t0 - 5 * 86400000;

  // ① 纯函数：同一件事重复记，日期要留在**最初那天**
  const m1 = mergeEntryList([{ ts: fiveDaysAgo, tag: '', text: '喜欢打游戏' }], [{ ts: t0, tag: '', text: '喜欢打游戏' }]);
  ok(m1.length === 1 && m1[0].ts === fiveDaysAgo, '★ 同一件事记第二遍，日期仍是**第一次记下的那天**（原来会被改写成今天）', new Date(m1[0].ts).toISOString().slice(0, 10));
  ok(sameFact('喜欢打游戏', '喜欢打游戏（常玩原神）') === true && sameFact('喜欢打游戏', '在准备考研') === false,
    'sameFact：包含关系算同一件事，不相干的词不算');
  ok(sameFact('第 1 件事', '第 2 件事') === false, '★ 太短的句子不靠 2-gram 判同一件事（免得老条目被误淘汰）');

  // ② 裁剪：只有"内容已被新条目吸收"的老条目才允许丢
  const words = ['苹果', '香蕉', '橙子', '葡萄', '西瓜', '草莓', '樱桃', '柠檬', '芒果', '桃子',
    '松鼠', '老虎', '兔子', '鲸鱼', '海豚', '企鹅', '狐狸', '熊猫', '骆驼', '斑马',
    '钢琴', '吉他', '长笛', '口琴', '二胡'];
  const many = words.map((w, i) => ({ ts: fiveDaysAgo + i * 1000, tag: '', text: w }));
  const trimmed = keepRecentWithoutLosingInfo(many, 20, 10);
  ok(trimmed.length > 20 && trimmed.length <= 30, '★ 裁剪时对"还没被吸收的老条目"留了余地（20 条上限 + 最多 10 条）', String(trimmed.length));
  const absorbed = keepRecentWithoutLosingInfo(
    [{ ts: fiveDaysAgo - 1000, tag: '', text: '喜欢打游戏' }, ...words.slice(0, 19).map((w, i) => ({ ts: fiveDaysAgo + i * 1000, tag: '', text: w })),
      { ts: t0, tag: '', text: '喜欢打游戏（常玩原神），最近在准备考研' }], 20, 10);
  ok(!absorbed.some((e) => e.text === '喜欢打游戏'), '内容已被新条目吸收的老条目才会被丢掉', String(absorbed.length));

  // ③ 端到端：真的走一遍归档，看文件里的日期和条目
  addMemberEntries(G, Q, { name: '小七', points: ['喜欢打游戏', '在准备考研'], ts: fiveDaysAgo });
  addMemberEntries(G, Q, { name: '小七', points: ['喜欢猫'], ts: fiveDaysAgo + 1000 });
  writeFileSync(join(LOGS, `${G}.jsonl`), line(Q, '小七', '我今天又打了一晚上游戏') + '\n', 'utf8');
  S.setSleepChat(async (messages) => {
    const sysText = String(messages[0].content || '');      // ⚠ 提示词的"第 ①/② 步"在 system 里，别拿 user 判
    if (sysText.includes('第 ② 步')) return JSON.stringify({ [Q]: ['爱打游戏（常玩原神）', '在准备考研，想考福大'] });   // 只提了两件事，"喜欢猫"没提
    if (sysText.includes('第 ① 步')) return JSON.stringify({ daily: { summary: '小七在打游戏', events: ['小七打了一晚上游戏'], facts: [], people: [{ qq: Q, name: '小七', text: '又打了一晚上游戏' }] } });
    return '今天小七又在打游戏。';                            // 日记那次
  });
  await S.consolidateDailyMemory({}, { dayKey: DAY, now: t0, flag: false, cfg: loadConfig() });
  const him = readMember(G, Q);
  const txt = readFileSync(join(PERSONA, 'groups', G, `${Q}.md`), 'utf8');
  console.log('  归档后他的档案：\n' + txt.split('\n').filter((l) => l.startsWith('- ') || l.startsWith('> 霄')).join('\n'));
  ok(him.entries.some((e) => /喜欢猫/.test(e.text)), '★ 模型这轮没提到的旧条目（喜欢猫）**没被丢掉**');
  const keptGame = him.entries.find((e) => /打游戏|爱打游戏/.test(e.text));
  ok(keptGame && new Date(keptGame.ts).toISOString().slice(0, 10) === new Date(fiveDaysAgo).toISOString().slice(0, 10),
    '★ 条目日期还是 5 天前那次（没被改写成"今晚"）', keptGame ? new Date(keptGame.ts).toISOString().slice(0, 10) : '');
  ok(/覆盖 \d+ 天/.test(txt), '★ 文件头上直接写明"覆盖 N 天（最早 …）"，一眼能看出记了几天', (txt.match(/覆盖[^｜]*/) || [''])[0]);
  ok(him.entries.length >= 3, '归档后条目数没有缩水（模型 2 条 + 补回老条目）', String(him.entries.length));
}

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
