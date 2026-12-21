// tools/test_dm_whitelist.mjs —— 🔒 私聊白名单离线自测（爸爸 2026-09-26 的要求）
// ─────────────────────────────────────────────────────────────────────────────
// 要求原话："增加临时白名单，对方打出我的口令锁后会获得 15 分钟的临时私聊时间，
//           一天只能使用一次，我也可以手动授权允许私聊。"
//
// 守住：
//   ① 陌生人私聊 → 不聊（婉拒一句；冷却期内静默；silent 模式完全不理）
//   ② 打对口令锁 → 15 分钟临时通道，**立刻就能聊**
//   ③ 同一个人**当天只能用一次**（第二次来说"今天用掉了"）
//   ④ 15 分钟到点自动失效
//   ⑤ 口令错 → 记次数，错够 3 次当天不再理（防爆破）
//   ⑥ 口令锁为空（owner_secret=""）→ 这条通道自动关闭，谁也别想靠"空口令"进来
//   ⑦ 主人手动授权：允许私聊 <QQ> [分钟] / 取消私聊 <QQ> / 私聊白名单 三个指令
//   ⑧ 爸爸本人永远能私聊；临时通道**不给指令权限**
//
// 全程离线：假 transport（不连 QQ）+ 临时白名单文件 + 临时 config 副本。
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'dmwl');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });

const CFG_PATH = join(TMP, 'config.json');
copyFileSync(join(ROOT, 'config.json'), CFG_PATH);
const SECRET = 'xiao-test-secret';
{
  const c = JSON.parse(readFileSync(CFG_PATH, 'utf8').replace(/^\uFEFF/, ''));
  c.owner_secret = SECRET;
  c.dm_whitelist = { enabled: true, temp_minutes: 15, temp_per_day: 1, max_wrong_tries: 3, refuse_style: 'polite', refuse_cooldown_minutes: 720, allow: [] };
  c.features = { ...(c.features || {}), auto_react: false, auto_rules: false, welcome: false, farewell: false, poke_back: false };
  // 离线自测不该受她真实作息影响（2026-09-29 凌晨那次：她 01:00 睡下后，这几个测试全员翻红，
  // 因为 isSleeping() 读的是**真的** data\sleep.json —— 睡着时通知/回复会被跳过）。测试里一律关掉作息。
  c.sleep = c.sleep || {}; c.sleep.enabled = false;
  // 🛡 2026-10-01：拿真实 config 的副本跑 → 会被爸爸按的「下班」带崩（avatar_active=false 时她一个字都不发）。
  c.behavior = c.behavior || {}; c.behavior.avatar_active = true; c.behavior.manual_mode = false;
  writeFileSync(CFG_PATH, JSON.stringify(c, null, 2), 'utf8');
}
process.env.CYBER_AVATAR_CONFIG = CFG_PATH;
process.env.CYBER_AVATAR_DM_WHITELIST = join(TMP, 'dm_whitelist.json');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');

const { loadConfig } = await import(new URL('../src/config.js', import.meta.url).href);
const DW = await import(new URL('../src/dm_whitelist.js', import.meta.url).href);
const { AvatarBot } = await import(new URL('../src/bot.js', import.meta.url).href);

const cfg = loadConfig();
const MASTER = String(cfg.master_qq || cfg.target_qq);
const STRANGER = '111111111';
const FRIEND = '222222222';

let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => { if (cond) { pass++; console.log('  ✔ ' + label); } else { fail++; console.log('  ✘ ' + label + (extra ? '   ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

const dms = [];      // 发出去的私聊
const transport = {
  name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {},
  async call() { return { status: 'ok', retcode: 0, data: { message_id: 'm' } }; },
  async sendGroup() { return 'g'; },
  async sendPrivate(qq, text) { dms.push({ to: String(qq), text: String(text) }); return 'p'; },
  async sendGroupPoke() { return true; }, async getGroupList() { return []; },
};
const bot = new AvatarBot(transport, { aiMode: 'mock' });
bot.tickPanel = async () => {};
// 私聊回复本身要能跑：用 mock 模式（genReply 不需要模型），并让 handlePrivateReply 走通
const dmEvt = (uid, text, name = '陌生人') => ({ type: 'private', user_id: String(uid), text, name, message_id: 'p-' + Math.random().toString(36).slice(2, 8), time: Math.floor(Date.now() / 1000) });
const lastTo = (qq) => dms.filter((d) => d.to === String(qq)).slice(-1)[0]?.text || '';

section('① 陌生人私聊 → 不聊（婉拒一句）');
await bot.onEvent(dmEvt(STRANGER, '你好呀，在吗'));
console.log('  → ' + JSON.stringify(lastTo(STRANGER)));
ok(dms.length === 1 && dms[0].to === STRANGER, '回了一条给他');
ok(/不熟|群里喊我/.test(lastTo(STRANGER)), '是婉拒的话，不是真的聊起来');
dms.length = 0;
await bot.onEvent(dmEvt(STRANGER, '那我再问一句'));
ok(dms.length === 0, '同一个人再来 → 冷却期内静默（不重复婉拒）');

section('② 打对口令锁 → 拿到 15 分钟临时通道');
dms.length = 0;
await bot.onEvent(dmEvt(FRIEND, `我的口令是 ${SECRET}`));
console.log('  → ' + JSON.stringify(dms.map((d) => `${d.to}: ${d.text}`)));
ok(/15 分钟|好～/.test(lastTo(FRIEND)), '回了"给你 15 分钟"这类话');
const st1 = JSON.parse(readFileSync(process.env.CYBER_AVATAR_DM_WHITELIST, 'utf8'));
ok(!!st1.temp[FRIEND], '白名单文件里记下了临时通道');
ok(Math.round((st1.temp[FRIEND].until - st1.temp[FRIEND].grantedAt) / 60000) === 15, '时长正好 15 分钟');
ok(dms.some((d) => d.to === MASTER && /临时私聊/.test(d.text)), '爸爸也收到一条通知（谁用口令进来了）');
ok(DW.dmAccess(FRIEND, { cfg, now: st1.temp[FRIEND].grantedAt + 60000 }).allowed, '通道有效期内 → 允许私聊');

section('③ 临时通道真能聊 + 谁都能看出来是临时的');
dms.length = 0;
await bot.onEvent(dmEvt(FRIEND, '那你说说话'));
ok(dms.some((d) => d.to === FRIEND && d.text.length > 0), '临时通道里她正常回话', JSON.stringify(lastTo(FRIEND)));

section('④ 15 分钟到点自动失效');
const t0 = st1.temp[FRIEND].grantedAt;
ok(DW.dmAccess(FRIEND, { cfg, now: t0 + 14 * 60000 }).allowed === true, '14 分钟时还能聊');
ok(DW.dmAccess(FRIEND, { cfg, now: t0 + 16 * 60000 }).allowed === false, '16 分钟后就失效了');

section('⑤ 每人每天只能用一次');
{
  // 用一个"还没有临时通道"的人来验：第一次拿到，第二次同一天就不给了
  // ⚠ 时间要**钉在今天的正午**：这个分支后面要 +16 分钟（过期）再验同一天，
  //   如果直接拿真实 Date.now()，晚上 23:5x 跑测试就会跨过午夜 → "同一天"变成"第二天"，测试假红
  //   （2026-10-01 23:54 实测踩到过）。
  const P = '666666666';
  const base = (() => { const d = new Date(); d.setHours(12, 0, 0, 0); return d.getTime(); })();
  const r1 = DW.grantBySecret(P, { cfg, text: `口令 ${SECRET}`, now: base });
  ok(r1.ok === true, '第一次：拿到 15 分钟通道');
  const r2 = DW.grantBySecret(P, { cfg, text: `口令 ${SECRET}`, now: base });
  ok(r2.ok === false && r2.reason === 'already-today', '★ 同一天不再发第二次（already-today）');
  const other = DW.grantBySecret('333333333', { cfg, text: `口令 ${SECRET}`, now: base });
  ok(other.ok === true, '换一个人当天照样能用一次');
  // 通道用完（过期）之后，同一天再来也不给
  ok(DW.dmAccess(P, { cfg, now: r1.until + 60000 }).allowed === false, '过了 15 分钟后通道失效');
  const r3 = DW.grantBySecret(P, { cfg, now: r1.until + 60000, text: `口令 ${SECRET}` });
  ok(r3.ok === false && r3.reason === 'already-today', '同一天过期后也不能再换第二次');
  // 到了第二天 → 又能换一次
  const nextDay = r1.grantedAt + 26 * 3600e3;
  const r4 = DW.grantBySecret(P, { cfg, now: nextDay, text: `口令 ${SECRET}` });
  ok(r4.ok === true, '★ 第二天（隔了 26 小时）又能换一次');
}

section('⑥ 口令错 → 记次数，错够 3 次当天不理');
dms.length = 0;
await bot.onEvent(dmEvt(STRANGER, '口令 瞎猜的'));
ok(/不对/.test(lastTo(STRANGER)), '第一次错 → 提示不对');
await bot.onEvent(dmEvt(STRANGER, '口令 又错了'));
dms.length = 0;
await bot.onEvent(dmEvt(STRANGER, '口令 还错'));
ok(dms.length === 0, '第三次错之后当天不再回');
ok(DW.wrongTriesToday(STRANGER) >= 3, `错误次数记下了（${DW.wrongTriesToday(STRANGER)} 次）`);
ok(!JSON.parse(readFileSync(process.env.CYBER_AVATAR_DM_WHITELIST, 'utf8')).temp[STRANGER], '没给他开任何通道');

section('⑦ 口令锁为空 → 这条通道自动关着');
{
  const emptyCfg = { ...cfg, owner_secret: '' };
  const r = DW.grantBySecret('444444444', { cfg: emptyCfg, text: '口令 ' });
  ok(r.ok === false && r.reason === 'no-secret', '口令为空时不给通道（谁也别想靠空口令进来）');
  const a = DW.dmAccess('444444444', { cfg: emptyCfg });
  ok(a.allowed === false, '口令为空 + 不在名单 → 依旧不允许私聊');
}

section('⑧ 主人手动授权 / 取消 / 列表');
const replies = [];
const say = async (s) => { replies.push(String(s)); };
const owner = (text) => bot.handleOwnerCommand.call({ ...bot, ownerSay: say }, text);
// 口令锁开着 → 敏感指令得带口令（先验一下不带口令会被挡）
await owner(`允许私聊 ${STRANGER}`);
ok(/需要口令/.test(replies[replies.length - 1]), '不带口令的「允许私聊」被口令锁挡住（安全）');
await owner(`允许私聊 ${STRANGER} ${SECRET}`);
console.log('  → ' + JSON.stringify(replies[replies.length - 1]));
ok(/已允许/.test(replies[replies.length - 1]), '带了口令的「允许私聊 <QQ>」生效');
ok(DW.dmAccess(STRANGER, { cfg }).allowed && DW.dmAccess(STRANGER, { cfg }).how === 'manual', '他现在在白名单里（长期）');
dms.length = 0;
await bot.onEvent(dmEvt(STRANGER, '现在能聊了吗'));
ok(dms.some((d) => d.to === STRANGER && !/不熟/.test(d.text)), '被授权后能正常聊（不再是婉拒）');
// 限时授权
await owner(`允许私聊 555555555 30 ${SECRET}`);
const m = JSON.parse(readFileSync(process.env.CYBER_AVATAR_DM_WHITELIST, 'utf8')).manual['555555555'];
ok(m && Math.round((m.until - m.at) / 60000) === 30, '「允许私聊 <QQ> 30」= 限时 30 分钟');
// 列表
await owner('私聊白名单');
const list = replies[replies.length - 1];
console.log('  --- 白名单 ---\n' + list.split('\n').map((l) => '  ' + l).join('\n'));
ok(/111111111/.test(list) && /555555555/.test(list), '列表里能看到手动授权的人');
ok(/临时通道/.test(list), '列表里也标了临时通道那段');
// 取消
await owner(`取消私聊 ${STRANGER} ${SECRET}`);
ok(!DW.dmAccess(STRANGER, { cfg }).allowed, '「取消私聊 <QQ>」之后他立刻不能私聊了');
dms.length = 0;
await bot.onEvent(dmEvt(STRANGER, '喂？'));
ok(dms.length === 0 || /不熟/.test(lastTo(STRANGER)), '取消后又被挡住了');

section('⑨ 爸爸本人永远能私聊；临时通道不给指令权限');
ok(DW.dmAccess(MASTER, { cfg }).allowed && DW.dmAccess(MASTER, { cfg }).how === 'master', '爸爸 → 永远允许（how=master）');
{
  const cfgNow = loadConfig();
  ok(String(cfgNow.owner_secret).length > 0, '口令锁确实在（不空）');
  const acc = DW.dmAccess(FRIEND, { cfg: cfgNow, now: t0 + 60000 });
  ok(acc.how === 'secret', '临时通道的身份是 secret（不是 master/owner）→ 只有聊天权，没有指令权');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
