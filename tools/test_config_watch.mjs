// tools/test_config_watch.mjs —— config.json 外部改动监听 + 面板开关落盘 自测（2026-10-01 真事故）
// ─────────────────────────────────────────────────────────────────────────────
// 爸爸的原话：「指令模式下记忆混乱，你看一下」。现场（21:34）：
//   他在控制台点「下班」→ 面板开关写进 data\control.json；
//   她本体每 2 秒 tick 一次，每次都判定"面板开关和 config 不一样"→ 保存 → 下一 tick 又判定一次……
//   日志里 `面板：剑灵睡着了（停止发言）` + `检测到 config.json 改动` **每 2 秒刷一行**（实测连续 40+ 行），
//   而 config.json 里的值**压根没变**（我盯了 12 秒，hash 一直一样）。
//
// 根因（两处，都在这一个 tick 里）：
//   ① `const cfg = loadConfig()` 之后又 `resetCache(); loadConfig()` —— 重载出来的是**新对象**，
//      而后面 `cfg.behavior.avatar_active = …` 改的是**旧对象**，`saveConfig()` 存的是新缓存（没变）→ 白改；
//   ② 自己保存出来的 mtime 被当成"外部改动" → 每 2 秒重载一次（resetCache）→
//      别处手里的 cfg/group 引用变孤儿 → 改什么都落不了盘（命令模式开关、群设置、self_msgs 都在 config 里）
//      → 表现就是爸爸说的"混乱"。
//
// 这个自测守住：
//   ① saveConfig 之后 isOwnConfigWrite 认得出"这是我自己写的"，外部写的认不出来
//   ② watchConfigFile：外部改 → 返回**新对象**（并且它就是 loadConfig()，改它能落盘）；自己保存 → 不重载、不刷日志
//   ③ 老写法会丢改动、新写法不丢（把 21:34 那个 bug 钉死）
//   ④ 连续 8 个 tick 不再产生"每 2 秒一次"的重载/保存（防刷屏 + 防状态来回跳）
// 用法：node tools/test_config_watch.mjs
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'cfgwatch');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });

const CFG = join(TMP, 'config.json');
process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');
process.env.CYBER_AVATAR_REMINDERS = join(TMP, 'reminders.json');
process.env.CYBER_AVATAR_DM_WHITELIST = join(TMP, 'dm_wl.json');

const base = existsSync(join(ROOT, 'config.json')) ? JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, '')) : {};
const cfg0 = {
  ...base,
  owner_qq: '90001', target_qq: '90002', master_qq: '90002', spirit_name: '霄',
  napcat: { self_id: '90001' }, sleep: { enabled: false }, pc: {}, vision: {}, agent: {},
  behavior: { ...(base.behavior || {}), avatar_active: true, manual_mode: false },
  groups: { '990301': { allowed: true, nickname: '霄', self_nickname: '霄' } },
};
writeFileSync(CFG, JSON.stringify(cfg0, null, 2), 'utf8');

const { loadConfig, saveConfig, resetCache, isOwnConfigWrite, configFingerprint, isOwnConfigFingerprint } = await import('../src/config.js');
const { AvatarBot } = await import('../src/bot.js');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');
const diskCfg = () => JSON.parse(readFileSync(CFG, 'utf8').replace(/^\uFEFF/, ''));
const mtime = () => statSync(CFG).mtimeMs;
const panelLog = () => { try { return readFileSync(process.env.CYBER_AVATAR_PANEL_LOG, 'utf8'); } catch { return ''; } };
const countIn = (s, re) => (String(s).match(re) || []).length;

const bot = new AvatarBot({ name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {}, async call() { return {}; }, async sendGroup() { return 'm1'; }, async sendPrivate() {}, async sendGroupPoke() { return true; }, async getGroupList() { return []; } }, { aiMode: 'mock' });
bot.tickPanel = async () => {};

// ---------------- ① 认得出"自己写的" ----------------
section('① saveConfig 之后认得出是自己写的');
{
  const c = loadConfig();
  c.behavior.avatar_active = false;
  saveConfig();
  ok(isOwnConfigWrite(mtime()), '★ saveConfig 之后，isOwnConfigWrite(文件) = true');
  ok(isOwnConfigFingerprint(configFingerprint()), '指纹对得上：这内容就是本进程写的');
  ok(diskCfg().behavior.avatar_active === false, '改动能落盘（false 真的写进 config.json 了）', String(diskCfg().behavior.avatar_active));
  // 外部程序（记事本/控制台）写的：内容一变就该认不出来
  const raw = JSON.parse(readFileSync(CFG, 'utf8'));
  raw.spirit_name = '霄（外部改的）';
  writeFileSync(CFG, JSON.stringify(raw, null, 2), 'utf8');
  ok(!isOwnConfigWrite(mtime()), '★ 外部程序写完之后 → isOwnConfigWrite = false（所以要重载）');
  ok(!isOwnConfigFingerprint(configFingerprint()), '指纹也对不上了');
  raw.spirit_name = '霄';
  writeFileSync(CFG, JSON.stringify(raw, null, 2), 'utf8');
  resetCache();
}

// ---------------- ② watchConfigFile 的两种情形 ----------------
section('② watchConfigFile：外部改要重载，自己写的不重载');
{
  resetCache();
  const before = loadConfig();
  bot.cfgMtime = 0;
  let cur = bot.watchConfigFile(before);          // 首次：只记 mtime
  ok(cur === before, '第一次调用只记 mtime，不重载');

  // 自己保存 → 不该重载、不该刷日志
  const logBefore = countIn(panelLog(), /自动重载/g);
  cur.behavior.hourly_msg_cap = 7;
  saveConfig();
  cur = bot.watchConfigFile(cur);
  ok(cur === before, '★ 自己刚保存的那次 → 不重载（返回同一个对象）');
  ok(countIn(panelLog(), /自动重载/g) === logBefore, '也没往面板日志写"已自动重载"（不再每 2 秒刷一行）');

  // 外部改 → 必须重载，而且要用**新对象**
  const raw = JSON.parse(readFileSync(CFG, 'utf8'));
  raw.spirit_name = '霄霄';
  writeFileSync(CFG, JSON.stringify(raw, null, 2), 'utf8');
  const fresh = bot.watchConfigFile(cur);
  ok(fresh !== cur, '★ 外部改了 → 换成了新对象（旧对象已经是孤儿，不能再改它）');
  ok(fresh === loadConfig(), '★ 返回的就是当前缓存对象（改它能落盘）');
  ok(fresh.spirit_name === '霄霄', '读到了外部写进去的新值', fresh.spirit_name);
  ok(countIn(panelLog(), /自动重载/g) === logBefore + 1, '面板日志写了**一行**"已自动重载"', String(countIn(panelLog(), /自动重载/g)));
}

// ---------------- ③ 老写法会丢改动，新写法不丢 ----------------
section('③ 把 21:34 那个 bug 钉死：重载之后改旧对象 = 白改');
{
  resetCache();
  // 先确保盘上是"接管中"（true），这样"老写法白改"才看得出来
  const on = loadConfig();
  on.behavior.avatar_active = true;
  saveConfig();
  // 外部程序改一下（触发重载）
  const raw = JSON.parse(readFileSync(CFG, 'utf8'));
  raw.note_marker = 'external-' + Date.now();
  writeFileSync(CFG, JSON.stringify(raw, null, 2), 'utf8');

  // ❌ 老写法（事故现场）：loadConfig 之后 resetCache 又 loadConfig，却继续改旧对象
  const stale = loadConfig();
  resetCache(); loadConfig();
  stale.behavior.avatar_active = false;      // 改旧对象
  saveConfig();                              // 存的是新缓存 → 白改
  ok(diskCfg().behavior.avatar_active === true, '（复现）老写法：面板开关改了也落不了盘 —— 与 21:34 的现场一致', String(diskCfg().behavior.avatar_active));

  // ✅ 新写法：用 watchConfigFile 返回的对象
  const cur = bot.watchConfigFile(loadConfig());
  cur.behavior.avatar_active = false;
  saveConfig();
  ok(diskCfg().behavior.avatar_active === false, '★ 新写法：改动真的落盘了', String(diskCfg().behavior.avatar_active));
  ok(cur === loadConfig(), '并且改的就是当前缓存对象（不是孤儿）');
  cur.behavior.avatar_active = true;
  saveConfig();
}

// ---------------- ④ 连续 tick 不再"每 2 秒一次" ----------------
section('④ 连跑 8 个 tick：不再每 2 秒重载/保存');
{
  resetCache();
  bot.cfgMtime = 0;
  let cur = bot.watchConfigFile(loadConfig());
  const logBefore = countIn(panelLog(), /自动重载/g);
  let saves = 0;
  for (let i = 0; i < 8; i++) {
    // 模拟 tickPanel 里的"面板开关"分支：面板说下班（control.json 没重定向，这里直接模拟判定结果）
    const ctrlActive = false;
    if (ctrlActive !== cur.behavior.avatar_active) { cur.behavior.avatar_active = ctrlActive; saveConfig(); saves++; }
    cur = bot.watchConfigFile(cur);
    await new Promise((r) => setTimeout(r, 30));
  }
  ok(saves === 1, '★ 8 个 tick 里只保存了 1 次（旧代码会 8 次）', String(saves));
  ok(countIn(panelLog(), /自动重载/g) === logBefore, '★ 8 个 tick 里一次"自动重载"都没有（旧代码 8 次）', String(countIn(panelLog(), /自动重载/g)));
  ok(diskCfg().behavior.avatar_active === false, '最终状态落盘正确（她确实是"下班"了）', String(diskCfg().behavior.avatar_active));
}

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
