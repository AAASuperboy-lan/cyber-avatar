// 离线自测：三个「权限开关」（2026-10-17 爸爸："我没看到这个权限开关，以后这个开关常开吧，我不想每次都动手。改代码也是。"）
//
// 现场（她 18:18 私聊原话）：
//   「两条路都被关着：self_config 说 behavior.proactive_poke 不在可调白名单里（要用高级指令：设置 高级指令 开），
//     self_upgrade 直接回『改代码这一层被关掉了（设置 改代码 开）』。你把『改代码』和『高级指令』这两个开关打开…」
//   —— 这两句话她念的是 src/selfupgrade.js 里的**报错文案**，而那两条指令**从来没实现过**，
//      控制台里也没有开关 → 爸爸当然「没看到这个权限开关」。
//
// 现在：三条指令真接上了 + 控制台「设置」页有三个复选框；而且她要的开关默认**常开**。
// 这个自测守住：
//   ① 设置 改代码 / 自重启 / 高级指令 开→关→开 都真的写进 config.json
//   ② 关掉之后 selfUpgrade / selfConfig 的闸门真的会拦（不是只改了个数字）
//   ③ 她**自己**拧不动这三项（SELF_FORBIDDEN_CONFIG 黑名单），只有爸爸通道能开关
//   ④ 控制台源码里真有这三个复选框，且发的是这三条指令
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'permsw');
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
process.env.CYBER_AVATAR_PANEL_CMDS = join(TMP, 'panel_cmd.jsonl');

// 起点：跟爸爸现在的真实处境一样（三项都关着）
const cfg0 = {
  owner_qq: '90001', target_qq: '90002', master_qq: '90002', spirit_name: '霄',
  deepseek: { api_key: 'test', base_url: 'http://127.0.0.1:9/v1', model: 'deepseek-chat' },
  napcat: { self_id: '90001' }, sleep: { enabled: false }, pc: {}, vision: {}, agent: {}, features: {},
  dm_whitelist: { enabled: false },
  selfupgrade: { enabled: true, allow_code: false, allow_restart: false },
  advanced: { allow_any_config: false },
  behavior: { avatar_active: true, manual_mode: false, hourly_msg_cap: 15, group_cooldown_seconds: 15 },
  groups: { '990601': { allowed: true, nickname: '霄' } },
};
writeFileSync(CFG, JSON.stringify(cfg0, null, 2), 'utf8');
writeFileSync(process.env.CYBER_AVATAR_PANEL_LOG, '', 'utf8');

const { AvatarBot } = await import('../src/bot.js');
const su = await import('../src/selfupgrade.js');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

const bot = new AvatarBot({ name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {}, async call() { return {}; }, async sendGroup() { return 'm1'; }, async sendPrivate() {}, async sendGroupPoke() { return true; }, async getGroupList() { return []; } }, { aiMode: 'mock' });
bot.tickPanel = async () => {};
let said = [];
bot.ownerSay = async (t) => { said.push(String(t)); return 'mid'; };
const say = async (text) => { said = []; await bot.handleOwnerCommand(text, { fromPanel: true }); return said.join('\n'); };
const disk = () => JSON.parse(readFileSync(CFG, 'utf8').replace(/^\uFEFF/, ''));

section('① 三条指令真的写进 config.json（开 → 关 → 再开）');
{
  let r = await say('设置 改代码 开');
  ok(disk().selfupgrade.allow_code === true, '「设置 改代码 开」→ allow_code=true', r.split('\n')[0]);
  ok(/开|已设置/.test(r), '有回执', r.split('\n')[0]);
  await say('设置 改代码 关');
  ok(disk().selfupgrade.allow_code === false, '「设置 改代码 关」→ allow_code=false');
  await say('设置 改代码 开');
  ok(disk().selfupgrade.allow_code === true, '再开一次 → true');

  await say('设置 自重启 开');
  ok(disk().selfupgrade.allow_restart === true, '「设置 自重启 开」→ allow_restart=true');
  await say('设置 自重启 关');
  ok(disk().selfupgrade.allow_restart === false, '「设置 自重启 关」→ false');

  await say('设置 高级指令 开');
  ok(disk().advanced.allow_any_config === true, '「设置 高级指令 开」→ advanced.allow_any_config=true');
  await say('设置 高级指令 关');
  ok(disk().advanced.allow_any_config === false, '「设置 高级指令 关」→ false');
  await say('设置 高级指令 开');

  // 值回读：设置（不带参数）时能看见
  const help = await say('设置');
  ok(/改代码/.test(help) && /高级指令/.test(help) && /自重启/.test(help), '「设置」的帮助里列出了这三个开关', help.split('\n').slice(0, 2).join(' / '));
}

section('② 关掉之后，闸门是真的会拦（不是只改了个数字）');
{
  // 高级指令：白名单外的参数（behavior.proactive_poke 就是她要加的那个）
  await say('设置 高级指令 关');
  const blocked = await su.selfConfig({ 'behavior.proactive_poke': true }, { force: true }).catch((e) => 'ERR:' + e.message);
  ok(typeof blocked === 'string' && /白名单|高级指令/.test(blocked), '关了高级指令 → 白名单外的参数改不动', String(blocked).slice(0, 80));
  await say('设置 高级指令 开');
  const allowed = await su.selfConfig({ 'behavior.proactive_poke': true }, { force: true }).catch((e) => 'ERR:' + e.message);
  ok(!/白名单|高级指令/.test(String(allowed)) && disk().behavior.proactive_poke === true, '开了高级指令 → 白名单外的参数能改（并真的落盘）', String(allowed).slice(0, 80));
  await say('设置 高级指令 关');   // 还原成爸爸现在要的"关着也不影响她正常干活"的起点（下面统一开回来）
  await say('设置 高级指令 开');

  // 改代码：关着时自我升级直接被拦，开着才放行
  await say('设置 改代码 关');
  const suBlocked = await su.selfUpgrade('把主动戳人加进去', { restart: false }).catch((e) => 'ERR:' + e.message);
  ok(/改代码这一层被关掉了/.test(String(suBlocked)), '关了改代码 → 自我升级被拦（原话就是这个）', String(suBlocked).slice(0, 60));
  await say('设置 改代码 开');
  const suSrc = readFileSync(join(ROOT, 'src', 'selfupgrade.js'), 'utf8');
  ok(/allow_code === false/.test(suSrc), '开着时不走那条拦截分支（代码里就是 `allow_code === false` 才拦）');
}

section('③ 她本人拧不动这三项（只有爸爸通道能开关）');
{
  // 先把三项都开到爸爸要的状态（走爸爸通道），再让她试着自己拧
  await say('设置 改代码 开');
  await say('设置 自重启 开');
  await say('设置 高级指令 开');
  const black = await su.selfConfig({ 'selfupgrade.allow_code': true, 'selfupgrade.allow_restart': true, 'advanced.allow_any_config': true }, { force: true }).catch((e) => 'ERR:' + e.message);
  ok(/不许她自己给自己松绑|自我升级自己的开关/.test(String(black)), '★ 她想自己开这三项 → 被硬黑名单挡住', String(black).slice(0, 80));
  ok(disk().selfupgrade.allow_code === true && disk().selfupgrade.allow_restart === true && disk().advanced.allow_any_config === true,
    '（爸爸刚开的那三项没被她的失败调用动过）');
}

section('④ 控制台「设置」页真有三个复选框，发的是这三条指令');
{
  const cs = readFileSync(join(ROOT, 'tools', 'panel', 'console.cs'), 'utf8');
  ok(/CheckBox chkCode = new Skin\.RoundCheck\(\), chkRestart = new Skin\.RoundCheck\(\), chkAdvanced = new Skin\.RoundCheck\(\)/.test(cs), '三个复选框控件都声明了');
  ok(/Send\("设置 改代码 " \+ \(chkCode\.Checked/.test(cs), '改代码复选框 → 发「设置 改代码 开/关」');
  ok(/Send\("设置 自重启 " \+ \(chkRestart\.Checked/.test(cs), '自重启复选框 → 发「设置 自重启 开/关」');
  ok(/Send\("设置 高级指令 " \+ \(chkAdvanced\.Checked/.test(cs), '高级指令复选框 → 发「设置 高级指令 开/关」');
  ok(/allow_code/.test(cs) && /allow_restart/.test(cs) && /allow_any_config/.test(cs), '回填时读的是三个真字段');
  ok(/她本人拧不动这三项/.test(cs), '界面上写明了"她本人拧不动"（免得以后又找不到）');
}

section('⑤ 现在的真实 config.json：三项都是开着的（爸爸要的"常开"）');
{
  const real = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
  ok(real.selfupgrade && real.selfupgrade.allow_code === true, '真实 config.json：allow_code=true（改代码 常开）');
  ok(real.selfupgrade && real.selfupgrade.allow_restart === true, '真实 config.json：allow_restart=true（自重启 常开）');
  ok(real.advanced && real.advanced.allow_any_config === true, '真实 config.json：allow_any_config=true（高级指令 常开）');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
