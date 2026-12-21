// tools/test_memory_commands.mjs —— 「记忆类指令」在群里/私聊分别记到哪儿（2026-10-01 爸爸："指令模式下记忆混乱"）
// ─────────────────────────────────────────────────────────────────────────────
// 现场与根因（两个真 bug，都在命令通道里）：
//   ① 「记住群 <群号> <内容>」「记人 <群号> …」**群号是必填的** —— 可他在群里下指令时当然不会写群号，
//      于是第一个词被当成群号 → appendGroupMemory 直接拒收（not-a-group），
//      而回执照样说「✔ 已记到群 …」→ **说了记住、其实一个字没记**（这就是"记忆混乱"的观感）。
//   ② 「记忆 <内容>」在群里也写**全局**记忆 → 本群的黑话/群友被喂进所有群的提示词（跨群串味）。
//
// 现在：群号可省（省略 = 当前群）、记完**看结果**如实回报、群里「记忆」写本群、
//       跨群通用的显式用「全局记忆」。这个自测把这几条钉死，并验证"绝不串群"。
// 用法：node tools/test_memory_commands.mjs
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'memcmd');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'persona'), { recursive: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });

process.env.CYBER_AVATAR_CONFIG = join(TMP, 'config.json');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');
process.env.CYBER_AVATAR_REMINDERS = join(TMP, 'reminders.json');
process.env.CYBER_AVATAR_DM_WHITELIST = join(TMP, 'dm_wl.json');

const A = '990401';   // 群 A
const B = '990402';   // 群 B（隔壁群，用来验"不串味"）
const cfg0 = {
  owner_qq: '90001', target_qq: '90002', master_qq: '90002', spirit_name: '霄',
  napcat: { self_id: '90001' }, deepseek: {}, sleep: { enabled: false }, pc: {}, vision: {}, agent: {},
  features: {}, behavior: { avatar_active: true, manual_mode: false, group_cooldown_seconds: 0, reply_delay_min: 0, reply_delay_max: 0 },
  dm_whitelist: { enabled: false },
  groups: { [A]: { allowed: true, name: '甲群', nickname: '霄' }, [B]: { allowed: true, name: '乙群', nickname: '霄' } },
};
writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify(cfg0, null, 2), 'utf8');
writeFileSync(process.env.CYBER_AVATAR_PANEL_LOG, '', 'utf8');

const { AvatarBot } = await import('../src/bot.js');
const { loadConfig } = await import('../src/config.js');
const { readGroupMemory, readGlobalMemoryText, groupMemoryPath, globalMemoryPath } = await import('../src/memory.js');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

const bot = new AvatarBot({ name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {}, async call() { return {}; }, async sendGroup() { return 'm1'; }, async sendPrivate() {}, async sendGroupPoke() { return true; }, async getGroupList() { return []; } }, { aiMode: 'mock' });
bot.tickPanel = async () => {};
const said = [];
// 群里：回执走 safeGroupSay；不在群里（或控制台）：走 ownerSay / outbox —— 两种都收着
const inGroup = async (gid, text) => {
  said.length = 0;
  bot.safeGroupSay = async (g, t) => { said.push(String(t)); return 'mid'; };
  bot.ownerSay = async (t) => { said.push(String(t)); return 'mid'; };
  await bot.handleOwnerCommand(text, gid ? { groupId: gid, fromPanel: true } : { fromPanel: true });
  return said.join(' | ');
};
const consoleSay = async (text) => {
  said.length = 0;
  bot.ownerSay = async (t) => { said.push(String(t)); return 'mid'; };
  await bot.handleOwnerCommand(text, { fromPanel: true, toConsole: true });
  const { readTail } = await import('../src/console_chat.js');
  const tail = readTail(5).filter((x) => x.side === 'her');
  return said.join(' | ') || (tail.length ? String(tail[tail.length - 1].text) : '');
};

// ---------------- ① 群里「记住群」可以不带群号 ----------------
section('① 在群里说「记住群 <内容>」→ 记进**当前群**（以前记不上还说记上了）');
{
  const r1 = await inGroup(A, '记住群 本群黑话：wsf 就是巫师飞行棋');
  console.log('  她回：' + r1);
  const memA = readGroupMemory(A);
  ok(new RegExp(A).test(r1), '回执里写清了记到哪个群', r1);
  ok(/wsf 就是巫师飞行棋/.test(memA), '★ 内容真的进了 A 群的群记忆', memA.split('\n').slice(-2).join(' / '));
  ok(memA.includes('黑话'), '标签也带上了（记忆里看得出是什么）');
  ok(!readGroupMemory(B).includes('wsf'), '★ 隔壁群 B 一个字都没有（不串味）');

  const r2 = await inGroup(A, '记住群 隔壁群 100000011 群主是老王');   // 不带群号、内容里出现群号 → 照样记本群（群号在正文里）
  const memA2 = readGroupMemory(A);
  ok(/隔壁群 100000011 群主是老王/.test(memA2), '内容里的数字不会被误当成群号（整句都进本群记忆）', r2);
}

// ---------------- ② 显式指定别的群 ----------------
section('② 写群号 = 明确记到那个群');
{
  const r = await inGroup(A, `记住群 ${B} 乙群的黑话：yeye 是夜夜`);
  const memB = readGroupMemory(B);
  ok(new RegExp(B).test(r), '回执照实说了记到 B 群', r);
  ok(/yeye 是夜夜/.test(memB), '★ 内容进了 B 群', memB.split('\n').slice(-1).join(''));
  ok(!readGroupMemory(A).includes('yeye 是夜夜'), 'A 群没有这条（各归各的）');
}

// ---------------- ③ 记不上必须如实说 ----------------
section('③ 记不上时不许说"记住了"');
{
  const r = await inGroup('', '记住群 abc def');     // 没在群里（没有当前群）+ 第一个词不是群号
  console.log('  她回：' + r.split('\n')[0]);
  ok(/用法/.test(r), '★ 不知道记哪个群 → 回用法，而不是假装记住', r.split('\n')[0]);
  const bad = await inGroup(A, '记住群');            // 只有命令、没有内容
  ok(/用法/.test(bad), '内容为空也不假装成功', bad.split('\n')[0]);
}

// ---------------- ④ 「记忆」在群里 = 记本群；在控制台 = 全局 ----------------
section('④ 「记忆 <内容>」分清场合');
{
  const gMemA = readGroupMemory(A);
  const r = await inGroup(A, '记忆 本群规矩：晚上十一点后不刷屏');
  const gMemA2 = readGroupMemory(A);
  const globalAfter = readGlobalMemoryText();
  console.log('  她回：' + r);
  ok(/本群/.test(r) && new RegExp(A).test(r), '回执说明是记在本群', r);
  ok(/晚上十一点后不刷屏/.test(gMemA2) && !/晚上十一点后不刷屏/.test(gMemA), '★ 这条进了 A 群（之前没有）');
  ok(!/晚上十一点后不刷屏/.test(globalAfter), '★ 没有污染全局记忆（以前就是这里出的问题）');
  ok(!readGroupMemory(B).includes('十一点后不刷屏'), 'B 群也看不到');

  const r2 = await consoleSay('记忆 爸爸喜欢先把结论说在前面');
  const globalNow = readGlobalMemoryText();
  ok(/全局/.test(r2), '控制台里「记忆」= 全局记忆（老行为保留）', r2);
  ok(/爸爸喜欢先把结论说在前面/.test(globalNow), '★ 真的写进了全局记忆', globalNow.split('\n').slice(-1).join(''));
  ok(!readGroupMemory(A).includes('爸爸喜欢先把结论说在前面'), '全局的东西不落进某个群的记忆文件');
}

// ---------------- ⑤ 「全局记忆」显式写法 ----------------
section('⑤ 想写跨群通用的，用「全局记忆」');
{
  const r = await inGroup(A, '全局记忆 霄喜欢用「喵」当语气词');
  ok(/全局/.test(r), '回执说了写进全局', r);
  ok(/霄喜欢用「喵」当语气词/.test(readGlobalMemoryText()), '★ 全局记忆里有这条');
  ok(!readGroupMemory(A).includes('霄喜欢用「喵」当语气词'), '没有落到 A 群记忆里（各归各的）');
}

// ---------------- ⑥ 记人：群号可省 ----------------
section('⑥ 「记人」也可以不带群号');
{
  const r1 = await inGroup(A, '记人 123456789 喜欢猫，程序员');
  console.log('  她回：' + r1);
  const f = join(TMP, 'persona', 'groups', A, '123456789.md');
  ok(existsSync(f), '★ A 群里生成了 123456789.md 的群友档案', f);
  const txt = existsSync(f) ? readFileSync(f, 'utf8') : '';
  ok(/喜欢猫/.test(txt), '档案里有那条印象', txt.split('\n').slice(-2).join(' / '));
  const r2 = await inGroup(A, `记人 ${B} 123456789 在乙群也见过他`);
  const f2 = join(TMP, 'persona', 'groups', B, '123456789.md');
  ok(existsSync(f2) && /在乙群也见过他/.test(readFileSync(f2, 'utf8')), '★ 写群号时记进指定群', r2);
  ok(!/在乙群也见过他/.test(readFileSync(f, 'utf8')), 'A 群的档案没被写脏');
}

// ---------------- ⑦ 记忆文件本身是分群的 ----------------
section('⑦ 三个群的记忆文件互不干扰');
{
  const files = [];
  for (const g of [A, B]) files.push(groupMemoryPath(g));
  ok(new Set(files).size === 2, '两个群的记忆文件是两份（路径不同）', files.join(' | '));
  ok(globalMemoryPath().includes('global.md') && !globalMemoryPath().includes('groups'), '全局记忆单独一份（不在任何群的目录下）', globalMemoryPath());
  const cfg = loadConfig();
  ok(cfg.groups[A].nickname === '霄' && cfg.groups[B].nickname === '霄', '群配置没被这些操作改坏');
}

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
