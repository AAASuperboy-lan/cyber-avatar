// 离线自测：🤏 主动戳一戳开话题（爸爸 2026-10-17：想主动找人聊新话题 → 先戳一下、紧接着开口；同群同人冷却 60 分钟、每群每小时最多 3 次）
//
// 来龙去脉：这个功能是**她自己**用 self_upgrade 写的（19:07 那次自升级，代码 agent 写完 src/proactive_poke.js
//   + 接进 bot.js/qq_actions.js），但那次升级在半路把她自己搞挂了（19:09 看门狗才拉起），
//   而且**没留任何自测、config 里也没种默认值** → 由我补上验证：逻辑对不对、闸门守不守、会不会刷屏。
//
// 这个自测守住：
//   ① 配置默认值（冷却 60 分钟 / 每群每小时 3 次）与硬底线（不许配成 0 = 无限戳）
//   ② 闸门顺序：睡着 / 静音 / 没值守 / 不在活跃时段 / 群没允许 / 命令模式 / 爸爸在场 / 无人在线 / 群里太热闹
//      → 一个都不许戳；群级小时上限、两次最小间隔、当日总量、同群同人冷却
//   ③ 挑人：不挑自己、不挑爸爸、太久没说话的不挑、还在冷却的不挑、挑最近说话那个
//   ④ 状态落盘：戳一次 → 同群同人立即进入冷却；同一群一小时戳到 3 次就停
//   ⑤ bot 层：真的先戳（send_poke）再开口（safeGroupSay）；**戳失败就不开口**；静音时一个动作都没有
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'poked');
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
process.env.CYBER_AVATAR_MUTE = join(TMP, 'mute.json');
process.env.CYBER_AVATAR_SLEEP = join(TMP, 'sleep.json');
process.env.CYBER_AVATAR_PROACTIVE_POKE_STATE = join(TMP, 'proactive_poke.json');
mkdirSync(join(TMP, 'logs'), { recursive: true });

const cfg0 = {
  owner_qq: '90001', target_qq: '90002', master_qq: '90002', spirit_name: '霄',
  deepseek: { api_key: 'test', base_url: 'http://127.0.0.1:9/v1', model: 'deepseek-chat' },
  napcat: { self_id: '90001' }, sleep: { enabled: false }, pc: {}, vision: {}, agent: {}, features: {},
  dm_whitelist: { enabled: false },
  behavior: {
    avatar_active: true, manual_mode: false, hourly_msg_cap: 15, group_cooldown_seconds: 15,
    owner_active_pause_sec: 60, context_window_minutes: 10, max_recent_context: 16,
    proactive_poke: { enabled: true, cooldown_minutes: 60, hourly_max: 3 },
  },
  groups: { '990601': { allowed: true, nickname: '霄' } },
};
writeFileSync(CFG, JSON.stringify(cfg0, null, 2), 'utf8');
writeFileSync(process.env.CYBER_AVATAR_PANEL_LOG, '', 'utf8');

const pp = await import('../src/proactive_poke.js');
const { AvatarBot } = await import('../src/bot.js');
const mem = await import('../src/memory.js');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✔ ' + l); } else { fail++; console.log('  ✘ ' + l + (extra ? '   ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const GID = '990601';
const OTHER = '660701';           // 第二个群（用来看"每群各自限流"）

section('① 配置默认值与硬底线');
{
  const d = pp.proactivePokeCfg({});
  ok(d.enabled === true, '默认是开着的');
  ok(d.cooldown_minutes === 60, `同群同人冷却默认 60 分钟（实际 ${d.cooldown_minutes}）`);
  ok(d.hourly_max === 3, `每群每小时上限默认 3 次（实际 ${d.hourly_max}）`);
  ok(d.followup_delay_ms > 0, '戳完到开口有间隔（"紧接着"而不是同一毫秒）');
  const zero = pp.proactivePokeCfg({ behavior: { proactive_poke: { cooldown_minutes: 0, hourly_max: 0, max_per_day: 0, global_gap_minutes: 0 } } });
  ok(zero.cooldown_minutes >= 1 && zero.hourly_max >= 1 && zero.max_per_day >= 1 && zero.global_gap_minutes >= 1, '★ 配成 0 会被抬到 1（不许变成"无限戳"）');
  ok(d.global_gap_minutes === 30, `全局两次主动戳至少隔 30 分钟（爸爸："10 分钟是不是有点太短了"；实际 ${d.global_gap_minutes}）`);
  const off = pp.proactivePokeCfg({ behavior: { proactive_poke: { enabled: false } } });
  ok(off.enabled === false, 'enabled=false 能整体关掉');
  const custom = pp.proactivePokeCfg({ behavior: { proactive_poke: { cooldown_minutes: 15, hourly_max: 5 } } });
  ok(custom.cooldown_minutes === 15 && custom.hourly_max === 5, '自定义值生效');
}

section('② 闸门：这些情况一个都不许戳');
{
  pp.resetProactivePoke();
  const base = { cfg: cfg0, gid: GID, uid: '80001', flags: { active: true, inActiveWindow: true, allowed: true, idleMinutes: 30 } };
  const judge = (flags, extra = {}) => pp.judgeProactivePoke({ ...base, ...extra, flags: { ...base.flags, ...flags } });
  const no = (j, code) => !j.ok && j.code === code;

  ok(no(judge({}, {}), 'ok') === false, '正常情况放行（先确认基线是对的）');
  ok(no(judge({ asleep: true }), 'asleep'), '睡着 → 不戳');
  ok(no(judge({ muted: true }), 'muted'), '静音 → 不戳');
  ok(no(judge({ active: false }), 'inactive'), '没值守 → 不戳');
  ok(no(judge({ inActiveWindow: false }), 'outside_hours'), '不在活跃时段 → 不戳');
  ok(no(judge({ allowed: false }), 'group_not_allowed'), '群没允许 → 不戳');
  ok(no(judge({ commandMode: true }), 'command_mode'), '命令模式 → 不戳');
  ok(no(judge({ fatherAround: true }), 'father_around'), '爸爸在场 → 不戳');
  ok(no(judge({ noOneAround: true }), 'nobody_around'), '无人在线 → 不戳');
  ok(no(judge({ idleMinutes: 1 }), 'too_lively'), '群里刚还有人说话（只安静 1 分钟）→ 不戳');
  ok(no(pp.judgeProactivePoke({ cfg: { behavior: { proactive_poke: { enabled: false } } }, gid: GID, flags: base.flags }), 'disabled'), '总开关关着 → 不戳');
}

section('③ 挑人：不挑自己/不挑爸爸/太久没说话不挑/冷却中不挑');
{
  pp.resetProactivePoke();
  const now = Date.now();
  const msgs = [
    { uid: '90001', name: '霄', self: true, t: now - 60000 },        // 她自己
    { uid: '90002', name: '爸爸', t: now - 30000 },                   // 爸爸（大号）
    { uid: '80001', name: '阿甲', t: now - 5 * 60000, text: '在吗' },   // 5 分钟前
    { uid: '80002', name: '阿乙', t: now - 2 * 60000, text: '刚吃饱' }, // 最近说话
    { uid: '80003', name: '阿丙', t: now - 600 * 60000 },              // 10 小时前 = 不在线
  ];
  const t1 = pp.pickProactiveTarget({ cfg: cfg0, gid: GID, msgs, now, selfQq: '90001', masterQq: '90002' });
  ok(t1 && t1.uid === '80002', `挑的是最近说话的那个（${t1 && t1.name}）`);
  ok(t1.uid !== '90001' && t1.uid !== '90002', '不挑自己、不挑爸爸');

  pp.noteProactivePoke(GID, '80002', now);
  const t2 = pp.pickProactiveTarget({ cfg: cfg0, gid: GID, msgs, now: now + 60000, selfQq: '90001', masterQq: '90002' });
  ok(t2 && t2.uid === '80001', `刚被戳过的人进冷却 → 换下一个（${t2 && t2.name}）`);
  ok(pp.personCooldownLeft(GID, '80002', cfg0, now + 60000) > 0, '80002 确实在冷却里');
  ok(pp.personCooldownLeft(GID, '80002', cfg0, now + 61 * 60000) === 0, '60 分钟后就出冷却了');
}

section('④ 记账：同群同人冷却 + 每群每小时 3 次 + 当天总量');
{
  pp.resetProactivePoke();
  const now = Date.now();
  ok(pp.dayCount(now) === 0 && pp.groupHourCount(GID, now) === 0, '起点干净');
  pp.noteProactivePoke(GID, '80001', now);
  ok(pp.dayCount(now) === 1 && pp.groupHourCount(GID, now) === 1, '戳一次 → 当天 1 次、本群这一小时 1 次');
  ok(existsSync(process.env.CYBER_AVATAR_PROACTIVE_POKE_STATE), '状态落盘了（重启不丢）');
  pp.noteProactivePoke(GID, '80002', now + 1000);
  pp.noteProactivePoke(GID, '80003', now + 2000);
  const j = pp.judgeProactivePoke({
    cfg: cfg0, gid: GID, uid: '80009', now: now + 3000,
    flags: { active: true, inActiveWindow: true, allowed: true, idleMinutes: 30 },
  });
  ok(!j.ok && j.code === 'hourly_cap', `本群这一小时已经 3 次 → 拦下（${j.why}）`);
  const other = pp.judgeProactivePoke({
    cfg: cfg0, gid: OTHER, uid: '80009', now: now + 3000,
    flags: { active: true, inActiveWindow: true, allowed: true, idleMinutes: 30 },
  });
  ok(!other.ok && other.code === 'global_gap', `★ 另一个群也戳不了了：刚戳过（${other.why}）`);
  const afterGap = pp.judgeProactivePoke({
    cfg: cfg0, gid: OTHER, uid: '80009', now: now + 31 * 60000,
    flags: { active: true, inActiveWindow: true, allowed: true, idleMinutes: 30 },
  });
  ok(afterGap.ok, '★ 全局间隔（默认 30 分钟）过了 → 另一个群可以戳了');
  const later = pp.judgeProactivePoke({
    cfg: cfg0, gid: GID, uid: '80009', now: now + 61 * 60000,
    flags: { active: true, inActiveWindow: true, allowed: true, idleMinutes: 30 },
  });
  ok(later.ok, '一小时后额度恢复');
  pp.resetProactivePoke();
  ok(pp.dayCount(now) === 0, 'reset 清得掉');
}

section('⑤ 开口那句话：干净、短、有兜底');
{
  const s = pp.cleanOpener('好的，薇～[CQ:at,qq=80001] 你今天在忙什么呀？还有…');
  ok(!/CQ:/.test(s) && !/^好的/.test(s), `洗掉前缀/CQ 码：${s}`);
  ok(s.length <= 60, '长度受限（不像小作文）');
  const fb = pp.fallbackOpener({ name: '阿乙', now: 1700000000000 });
  ok(typeof fb === 'string' && fb.length > 0 && /阿乙/.test(fb), `兜底句带对方名字：${fb}`);
  const msgs = pp.buildOpenerMessages({ name: '阿乙', recent: [{ name: '阿乙', text: '刚吃饱' }], nick: '霄' });
  ok(Array.isArray(msgs) && /阿乙/.test(JSON.stringify(msgs)) && /20 个字/.test(JSON.stringify(msgs)), '拼给模型的消息里有人名和字数要求');
}

section('⑥ bot 层：先戳、再开口；戳失败就不开口；静音一个动作都没有');
{
  const mkBot = () => {
    const calls = [];
    const bot = new AvatarBot({
      name: 'stub', isConnected: () => true, start() {}, stop() {}, setHandler() {},
      async call(action, params) { calls.push({ action, params }); return { message_id: 'p1' }; },
      async sendGroup() { return 'm1'; }, async sendPrivate() {}, async sendGroupPoke() { return true; },
      async getGroupList() { return []; },
    }, { aiMode: 'mock' });
    bot.tickPanel = async () => {};
    bot.calls = calls;
    bot.said = [];
    bot.safeGroupSay = async (gid, text) => { bot.said.push({ gid, text }); return 'mid-1'; };
    bot.targetRecentlyActive = () => false;         // 爸爸不在场
    bot.inActiveWindow = () => true;                // 在活跃时段
    return bot;
  };

  // 造一段群历史：20 分钟前阿乙说过话（群里已经安静 20 分钟）
  const now = Date.now();
  mem.recordGroupMessage(GID, { uid: '80002', name: '阿乙', text: '刚吃饱，先去忙会儿', self: false, ai: false, mid: 'h1', t: now - 20 * 60000 });
  pp.resetProactivePoke();

  const bot = mkBot();
  await bot.checkProactivePoke(JSON.parse(readFileSync(CFG, 'utf8').replace(/^\uFEFF/, '')));
  const poke = bot.calls.filter((c) => /poke/i.test(c.action));
  ok(poke.length === 1, `真的戳了一下（动作 ${poke.map((c) => c.action).join(',')}）`);
  ok(String(poke[0] && poke[0].params.user_id) === '80002', '戳的是挑中的那个人');
  ok(bot.said.length === 1, '戳完紧接着说了**一句**（不是一堆）');
  ok(!/戳|系统|提示/.test(String(bot.said[0] && bot.said[0].text)), `开口句不暴露"戳"这件事：${bot.said[0] && bot.said[0].text}`);
  ok(pp.personCooldownLeft(GID, '80002', cfg0) > 0, '戳完立刻记了冷却');

  // 第二轮：同一个人还在冷却 → 什么都不做
  const bot2 = mkBot();
  await bot2.checkProactivePoke(JSON.parse(readFileSync(CFG, 'utf8').replace(/^\uFEFF/, '')));
  ok(bot2.calls.filter((c) => /poke/i.test(c.action)).length === 0, '★ 冷却期内不再戳同一个人');
  ok(bot2.said.length === 0, '也不开口');

  // 静音：一个动作都没有
  const mute = await import('../src/mute.js');
  mute.muteFor(15, { by: 'test', reason: '自测' });
  const bot3 = mkBot();
  await bot3.checkProactivePoke(JSON.parse(readFileSync(CFG, 'utf8').replace(/^\uFEFF/, '')));
  ok(bot3.calls.length === 0 && bot3.said.length === 0, '★ 静音中：不戳也不说话');
  mute.unmute();

  // 戳失败 → 不开口（不留一句没头没脑的话）
  pp.resetProactivePoke();
  const bot4 = mkBot();
  bot4.transport.call = async () => { throw new Error('NapCat 不支持戳一戳'); };
  await bot4.checkProactivePoke(JSON.parse(readFileSync(CFG, 'utf8').replace(/^\uFEFF/, '')));
  ok(bot4.said.length === 0, '★ 戳没成功 → 一个字都不说');
  ok(pp.personCooldownLeft(GID, '80002', cfg0) === 0, '失败的尝试不占冷却（不白扣次数）');
}

section('⑦ 接线检查（tick 里真的会被跑到）');
{
  const src = readFileSync(join(ROOT, 'src', 'bot.js'), 'utf8');
  ok(/this\.checkProactivePoke\(cfg\)/.test(src), 'bot.js 的 tick 里挂了检查');
  ok(/_pokeCheckedAt/.test(src) && /60000/.test(src), '每 60 秒看一眼（不是每条消息都看）');
  const qa = readFileSync(join(ROOT, 'src', 'qq_actions.js'), 'utf8');
  ok(/export async function pokeOne/.test(qa) && /send_poke/.test(qa), '戳一戳复用 qq_actions 的 pokeOne（多动作名兜底）');
  const real = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
  const rp = real.behavior && real.behavior.proactive_poke;
  ok(rp && rp.enabled !== false, '真实 config.json 里种了 behavior.proactive_poke（默认开）');
  ok(rp && Number(rp.cooldown_minutes) === 60 && Number(rp.hourly_max) === 3, `真实配置：冷却 ${rp && rp.cooldown_minutes} 分钟、每群每小时 ${rp && rp.hourly_max} 次`);
  ok(rp && Number(rp.global_gap_minutes) === 30, `真实配置：全局间隔 ${rp && rp.global_gap_minutes} 分钟（跨群也不许连着戳）`);
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
