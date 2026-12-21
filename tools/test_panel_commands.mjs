// tools/test_panel_commands.mjs —— 「控制面板上的按钮/参数是不是真的生效」自测（2026-10-01 爸爸："疑似伪调参"）
// ─────────────────────────────────────────────────────────────────────────────
// 查出来的三类"假动作"：
//   ① 设置页那 6 个数字框只在**第一次**刷新时回填一次 → 面板显示过期值（刚启动时甚至是 0），
//      点「应用设置」又把这一串旧值/0 全发下去 = 看着就是伪调参，最坏情况把她的参数清零。
//      → 已改成"每 2 秒跟着 config.json 走（正在输入的那栏不覆盖）"+ 只下发**改过的项** + 没读到前禁用按钮。
//      （界面那侧的断言在 tools/test_console_chat.mjs 的探针里；这里测"指令这一侧"。）
//   ② 控制台「调参数(self_config)」按钮发的是 `self_config` —— **工具名不是指令**，
//      她只会反问"你想调哪一项"（面板日志 00:41:03 有原话）→ 真·假按钮。
//   ③ 控制台「立即重启剑灵」发 `重启剑灵`、「回滚备份 <名字>」发 `回滚备份 …` —— **没有任何指令接它们**。
// 这个自测守住：这些命令现在都真的有人接、真的改到东西、做不到时如实说。
// 用法：node tools/test_panel_commands.mjs
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'panelcmds');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

const CFG = join(TMP, 'config.json');
process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');
process.env.CYBER_AVATAR_REMINDERS = join(TMP, 'reminders.json');
process.env.CYBER_AVATAR_DM_WHITELIST = join(TMP, 'dm_wl.json');
// ⚠ 2026-10-11 修（真实事故）：本测试第 ⑥ 段会往"面板指令队列"里写一行测试指令，
//   而队列路径以前**不可覆盖** → 写进的是她真实的 data/panel_cmd.jsonl；她 2 秒一次的 tick
//   立刻读走并执行 → 自测改掉了她的真参数（13:33:48「调参数 冷却=44」，5 秒变 44 秒，
//   爸爸还以为是自己按的）。现在把队列指到 data/tmp 下，通道照样真跑，碰不到她。
process.env.CYBER_AVATAR_PANEL_CMDS = join(TMP, 'panel_cmd.jsonl');

const cfg0 = {
  owner_qq: '90001', target_qq: '90002', master_qq: '90002', spirit_name: '霄',
  deepseek: { api_key: 'test', base_url: 'http://127.0.0.1:9/v1', model: 'deepseek-chat' },
  napcat: { self_id: '90001' }, sleep: { enabled: false }, pc: {}, vision: {}, agent: {}, features: {},
  dm_whitelist: { enabled: false },
  behavior: {
    avatar_active: true, manual_mode: false, hourly_msg_cap: 15, group_cooldown_seconds: 15,
    reply_delay_min: 2, reply_delay_max: 8, owner_active_pause_sec: 60, recall_window_seconds: 600,
    context_window_minutes: 10, max_recent_context: 16,
    interject: { enabled: true, mode: 'free', free_probability: 0.3, free_max_per_hour: 8 },
  },
  groups: { '990601': { allowed: true, nickname: '霄' } },
};
writeFileSync(CFG, JSON.stringify(cfg0, null, 2), 'utf8');
writeFileSync(process.env.CYBER_AVATAR_PANEL_LOG, '', 'utf8');

const { AvatarBot } = await import('../src/bot.js');
const { loadConfig } = await import('../src/config.js');
const su = await import('../src/selfupgrade.js');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

const bot = new AvatarBot({ name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {}, async call() { return {}; }, async sendGroup() { return 'm1'; }, async sendPrivate() {}, async sendGroupPoke() { return true; }, async getGroupList() { return []; } }, { aiMode: 'mock' });
bot.tickPanel = async () => {};
let said = [];
bot.ownerSay = async (t) => { said.push(String(t)); return 'mid'; };
const say = async (text, opts = {}) => { said = []; await bot.handleOwnerCommand(text, { fromPanel: true, ...opts }); return said.join('\n'); };
const diskCfg = () => JSON.parse(readFileSync(CFG, 'utf8').replace(/^\uFEFF/, ''));

// ---------------- ① 「参数」要报真值 ----------------
section('① 「参数」/`self_config`（不带参数）→ 报当前**真正生效**的值');
{
  const r = await say('参数');
  console.log('  她回：\n' + r.split('\n').map((l) => '    ' + l).join('\n'));
  ok(/上限 15/.test(r), '★ 报的每群每小时上限 = config 里的 15', r.split('\n')[1]);
  ok(/冷却 15/.test(r), '★ 群内冷却 = 15');
  // ⚠ 2026-10-11：标签改过了 —— 现在是「打字延迟（按字数算，这里是上下限）2~8 秒」
  //   （爸爸今天要求"延迟按字数算"，括号里补了说明）。断言只要认"报出来的是 2~8"。
  ok(/延迟[^0-9]*2~8/.test(r), '★ 打字延迟（上下限）= 2~8');
  ok(/撤回窗口 600/.test(r), '★ 撤回窗口 = 600');
  ok(/接管中/.test(r), '值守状态也报了');
  const r2 = await say('self_config');
  ok(/当前参数|上限 15/.test(r2), '★ 旧按钮那串 `self_config` 现在也是**真指令**（不再是"你想调哪一项"）', r2.split('\n')[0]);
}

// ---------------- ② 「调参数 键=值」要真改文件 ----------------
section('② 「调参数 键=值」真的改 config.json');
{
  const before = diskCfg().behavior.group_cooldown_seconds;
  const r = await say('调参数 冷却=33');
  const after = diskCfg().behavior.group_cooldown_seconds;
  console.log(`  冷却 ${before} → ${after}；她回：` + r.split('\n')[0]);
  ok(after === 33, '★ config.json 里的冷却真的变成 33 了', String(after));
  ok(/冷却|group_cooldown/.test(r), '回执写清了改了哪一项', r.split('\n')[0]);
  const r2 = await say('调参数 上限=99999');   // 超出上下限 → 必须被拒
  ok(/没动|不在|要/.test(r2), '★ 超出范围的值得被拒（有上下限校验）', r2.split('\n').slice(0, 2).join(' / '));
  ok(diskCfg().behavior.hourly_msg_cap === 15, '被拒的项没有写进 config', String(diskCfg().behavior.hourly_msg_cap));
  const r3 = await say('调参数 冷却');
  ok(/看不懂|用法/.test(r3), '空/坏的写法给出用法，不假装改成功', r3.split('\n')[0]);
  await say('调参数 冷却=15');   // 复原
  ok(diskCfg().behavior.group_cooldown_seconds === 15, '复原回 15');
}

// ---------------- ③ 「重启霄」真的发起重启（测试里注入假的，不动真进程） ----------------
//   2026-10-17 爸爸："把控制台所有剑灵二字都改成霄" → 按钮发的是「重启霄」，
//   老的「重启剑灵」继续认（老习惯/旧记录都还能用），所以这条断言认两种写法。
section('③ 「重启霄」现在有人接了（以前是死按钮）');
{
  const src = readFileSync(join(ROOT, 'src', 'bot.js'), 'utf8');
  ok(/\^\(重启霄\|重启剑灵\|重启\|restart\)\$/.test(src), '★ bot.js 里真有这条指令（重启霄 / 旧写法重启剑灵 都认）', '');
  ok(/restartSelf/.test(src) && /launchBotHidden|restartSelf\(\)/.test(readFileSync(join(ROOT, 'src', 'selfupgrade.js'), 'utf8')), '重启走的是她原来那套隐藏重启（restartSelf）');
  let called = 0, exited = 0;
  bot.restartSelfFn = async () => { called++; return true; };
  bot.exitFn = () => { exited++; };
  const r = await say('重启霄');
  await new Promise((x) => setTimeout(x, 1800));
  console.log('  她回：' + r.split('\n')[0]);
  ok(called === 1, '★ 真的去调了重启（不是只回一句话）', String(called));
  ok(/重启/.test(r), '先回一句"我这就重启"', r.split('\n')[0]);
  ok(exited === 1, '★ 拉起新进程后旧进程确实退出了', String(exited));
  // 发起失败时要如实说（不许假装重启了）
  bot.restartSelfFn = async () => false;
  const r2 = await say('重启霄');
  ok(/✘|没发出去/.test(r2), '★ 没发出去时如实说（不假装重启）', r2.split('\n')[0]);
  // 老写法仍然有效（控制台改文案之前的老记录/老习惯）
  bot.restartSelfFn = async () => true;
  const r3 = await say('重启剑灵');
  ok(/重启/.test(r3), '老写法「重启剑灵」照样认', r3.split('\n')[0]);
  delete bot.restartSelfFn;
}

// ---------------- ④ 「回滚备份」真的回滚 ----------------
section('④ 「回滚备份 <名字>」现在真能回滚（以前是死按钮）');
{
  const backups = su.listBackups();
  console.log('  现有备份（最近 3 个）：' + backups.slice(0, 3).join('、'));
  const r = await say('回滚备份 这个名字肯定不存在-xyz');
  ok(/没找到备份|✘/.test(r), '★ 名字对不上时如实报错，并列出可选项', r.split('\n').slice(0, 3).join(' / '));
  ok(/最近的备份|·/.test(r) || backups.length === 0, '把最近的备份列出来给他选', r.split('\n').slice(1, 4).join(' / '));
  const src = readFileSync(join(ROOT, 'src', 'bot.js'), 'utf8');
  ok(/restoreFromName/.test(src), '★ bot.js 用的是 selfupgrade.restoreFromName（名字→目录 的解析在那儿）');
  const suSrc = readFileSync(join(ROOT, 'src', 'selfupgrade.js'), 'utf8');
  ok(/export function restoreFromName/.test(suSrc), 'selfupgrade.js 里导出了 restoreFromName');
}

// ---------------- ⑤ 「自我升级」空任务不瞎跑 ----------------
section('⑤ 「自我升级」没给任务 → 只回用法（不会瞎升级）');
{
  const r = await say('自我升级');
  ok(/用法/.test(r), '★ 没写要改什么 → 回用法', r.split('\n')[0]);
  ok(!/🧬 收到/.test(r), '没有假装开始升级');
}

// ---------------- ⑥ 面板发来的这些指令，都在同一条通道上 ----------------
section('⑥ 面板指令通道：真写进 panel_cmd.jsonl 能被执行');
{
  // 🩸 2026-10-11：这里原来写死 `join(ROOT,'data','panel_cmd.jsonl')`（她真实的队列），
  //   写完还"复原"了 —— 可她那个 tick 早把测试指令读走并执行了，"复原文件"根本救不回来。
  //   现在从 panel.js 的 paths 拿（已指到 data/tmp），并且断言它确实不是她的真队列。
  const { readNewCommands, paths } = await import('../src/panel.js');
  const cmdFile = paths.cmds;
  ok(!cmdFile.includes(`${sep}data${sep}panel_cmd.jsonl`), '★ 测试用的是临时队列，不是她的真队列', cmdFile);
  const had = existsSync(cmdFile);
  const bak = had ? readFileSync(cmdFile, 'utf8') : null;
  try {
    const before = readNewCommands(0);
    writeFileSync(cmdFile, (bak || '') + '调参数 冷却=44\n', 'utf8');
    const after = readNewCommands(before.offset);
    ok(after.lines.some((l) => l.includes('调参数 冷却=44')), '★ 控制台写进去的那行被读到了（通道本身是通的）', JSON.stringify(after.lines));
    const r = await say(after.lines.find((l) => l.includes('调参数')));
    ok(diskCfg().behavior.group_cooldown_seconds === 44, '★ 走通道执行后 config 真的变了', String(diskCfg().behavior.group_cooldown_seconds));
    void r;
  } finally {
    if (had) writeFileSync(cmdFile, bak, 'utf8');
  }
}

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
