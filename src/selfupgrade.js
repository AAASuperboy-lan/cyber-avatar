// 自我升级：让剑灵听懂"我要你这么改"，然后自己动参数 / 动代码 / 自重启
// 安全设计（全自动，但每一步都可回滚）：
//   ① 动代码前把 src/ 与 config.json 备份到 data/selfupgrade/backup/<时间戳>/
//   ② 改完先 node --check 全部改动的 js；不通过 → 立刻回滚
//   ③ 重启后 30 秒内必须写出新的 data/status.json；否则判定启动失败 → 回滚 + 再启
//   ④ 每次升级都追加到 data/persona/improvements.md，并私聊汇报主人
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, readdirSync, statSync, cpSync, rmSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, saveConfig, resetCache } from './config.js';
import { appendPanelLog } from './panel.js';
import { log, logErr, sleep } from './utils.js';
import { runCommand } from './pc_tools.js';
import { runCodeAgent } from './coding_agent.js';
// 🪟 静默重启：不再 spawn 可见的 node/cmd 窗口，统一走 tools/start_bot_hidden.vbs（见 hidden_launch.js）
import { launchBotHidden, launchBotHiddenVerified } from './hidden_launch.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SU = join(ROOT, 'data', 'selfupgrade');
const BACKUPS = join(SU, 'backup');
const NOTES = join(ROOT, 'data', 'persona', 'improvements.md');

const ensure = (d) => { try { mkdirSync(d, { recursive: true }); } catch { /* ignore */ } };

// ---------- 可自我调整的参数白名单（值域 + 人类说法） ----------
export const TUNABLE = {
  'behavior.context_window_minutes': { min: 5, max: 720, desc: '把"正在聊的话题"往前看多少分钟' },
  'behavior.stale_message_seconds': { min: 0, max: 3600, desc: '超过多久的堆积消息就不再回复' },
  'behavior.hourly_msg_cap': { min: 1, max: 200, desc: '每群每小时最多说几句' },
  'behavior.group_cooldown_seconds': { min: 3, max: 3600, desc: '同群两条发言之间的冷却' },
  'behavior.reply_delay_min': { min: 0, max: 60, desc: '回复前最少想几秒' },
  'behavior.reply_delay_max': { min: 1, max: 120, desc: '回复前最多想几秒' },
  'behavior.interject.mode': { enum: ['free', 'hot', 'off'], desc: '主动接话模式：free 自由接 / hot 只在话题热时 / off 不接' },
  'behavior.interject.free_probability': { min: 0, max: 1, desc: '每条别人的话有多大概率接一句' },
  'behavior.interject.free_max_per_hour': { min: 0, max: 60, desc: '每小时最多主动接几句' },
  'behavior.interject.free_min_gap_seconds': { min: 10, max: 7200, desc: '两次主动接话至少隔多久' },
  'behavior.avatar_active': { bool: true, desc: '是否接管（true = 会在群里说话）' },
  // 👍 2026-10-15 加：+1 跟风贴表情（src/plus_one.js，默认开）——进白名单她才"摸得到"这个开关
  'behavior.plus_one_like': { bool: true, desc: '+1 跟风贴表情（true = 看到别人发「+1」只贴个赞/笑哭，不说话）' },
  // 🐱 2026-10-07 补：这两个开关的机制早就有了（src/nyan_mode.js / src/split_reply.js），
  //   但**不在白名单里** → 她"摸不到"（爸爸说"调参数 猫娘模式 关"会被告知不在可调白名单里）。
  //   爸爸 2026-10-07 定稿："需要她知道，但是别人不能调" ——
  //   这里补进白名单（她自己/爸爸通道能调），"别人不能调"由通道鉴权保证（见 bot.js handleOwnerCommand / agent.js MASTER_ONLY_TOOLS）。
  'behavior.nyan_mode': { bool: true, desc: '猫娘模式（true = 每句发言末尾带「喵～」）' },
  'behavior.split_reply.enabled': { bool: true, desc: '断句（true = 一整句拆成几个小短句发）' },
  // 🔥 2026-10-16 爸爸："增加火力全开模式……控制台增加这个模式的开关"
  //   跟猫娘模式同一套道理：进白名单她才"摸得到"（爸爸说「调参数 火力全开 关」才生效），
  //   "别人不能调"由通道鉴权保证（bot.js handleOwnerCommand / agent.js 的 MASTER_ONLY_TOOLS）。
  //   ⚠ 这个开关的**绝对底线**（违法/危害他人/不鼓励自伤/不泄露隐私/认父与内容安全硬拦截）
  //     不受它影响，写死在 src/fire.js 顶部。
  'behavior.fire_mode': { bool: true, desc: '🔥 火力全开（true = 允许阴阳怪气/嘲讽/毒舌，并临时覆盖那套"软化"规矩；每个群 30 分钟最多 20 次，用完自动关、冷却 30 分钟；爸爸说「关闭火力全开」立刻停）' },
  'behavior.active_hours': { hours: true, desc: '活跃时段，如 [[20,24],[9,12]]，空数组=全天' },
  'features.welcome': { bool: true, desc: '有人入群要不要欢迎' },
  'features.farewell': { bool: true, desc: '有人退群要不要播报' },
  'features.poke_back': { bool: true, desc: '被戳要不要回戳' },
  'features.auto_react': { bool: true, desc: '被@时要不要偶尔只贴表情' },
  'features.react_probability': { min: 0, max: 1, desc: '贴表情的概率' },
  'features.auto_rules': { bool: true, desc: '关键词自动回复开关' },
  'features.reminders': { bool: true, desc: '定时提醒开关' },
  'features.admin_actions': { bool: true, desc: '群管（禁言/踢人）开关' },
  'features.send_images': { bool: true, desc: '发图/表情包开关' },
  'features.sign_in': { bool: true, desc: '自动群签到开关' },
  'agent.enabled': { bool: true, desc: 'Agent 工具总开关' },
  'agent.max_steps': { min: 6, max: 10, desc: '普通回话最多调几轮工具（加了很多工具，别调太小）' },
  'agent.master_steps': { min: 6, max: 12, desc: '主人指令最多调几轮工具' },
  'agent.memory_minutes': { min: 5, max: 720, desc: 'Agent 短期记忆往回看多少分钟' },
  'pc.enabled': { bool: true, desc: '电脑操作总开关（含办公文档工具）' },
  'pc.allow_destructive': { bool: true, desc: '允许关机/删盘这类危险命令' },
  'selfupgrade.allow_code': { bool: true, desc: '允许改自己的代码' },
  'selfupgrade.allow_restart': { bool: true, desc: '允许自己重启' },
};

function getPath(obj, path) { return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj); }
function setPath(obj, path, value) {
  const keys = path.split('.');
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) { if (typeof cur[keys[i]] !== 'object' || cur[keys[i]] === null) cur[keys[i]] = {}; cur = cur[keys[i]]; }
  cur[keys[keys.length - 1]] = value;
}

/**
 * 🔒 她**永远不许自己改**的那几项（不管哪条通道、有没有高级指令都拦）。
 *
 * 爸爸 2026-10-07 原话："让她有改动设置页里除了主人号和口令锁和档案的所有内容。"
 *   → 设置页里的东西她都能改，**只有这三样不许**：
 *     ① 主人号（master_qq / owner_qq / target_qq）—— 认父的根，她自己改了就等于换爸爸；
 *     ② 口令锁（owner_secret）—— 等于自己把门卸了；
 *     ③ 档案（data/persona/**，她的记忆与人设文件）—— 不是配置项，走文件工具那条路，见下面的 onFiles。
 * 顺带一并锁死：NapCat 连接、各种 key/token（这些从来不许她碰）。
 * 2026-10-21 加：`bilibili.write.*`（B 站小号的发评论/点赞/收藏开关）—— 这是"对外说话"的闸门，
 *   等于她的嘴伸到站外去了，必须爸爸开；她自己拧开就变成"自己给自己发许可证"。
 */
export const SELF_FORBIDDEN_CONFIG = /^(?:napcat\.|owner_qq$|master_qq$|target_qq$|owner_secret$|deepseek\.api_key$|vision\.api_key$|local_llm\.|bilibili\.write\.|.*(?:api_?key|token|secret)$|groups\..*\.self_msgs)/i;

/** 她不许自己碰的"档案"（人设 / 记忆 / 风格档）—— 这些是 data\persona\ 下的文件，不是配置项 */
export const SELF_FORBIDDEN_FILES = /(^|[\\/])data[\\/]persona([\\/]|$)/i;

/** 🔒 身份 / 权限 / 认人相关的文件 —— 自我升级**一律不许碰**（2026-10-15 加）。
 *  缘由：2026-10-15 15:34:50 那次自升级把"别人提到一个人名 → 先用 qq_member_info 按名字模糊找人、
 *  查到就说"写成硬规矩（还把关人命的范例「qq_member_info({"qq":"六哉"})」写进了提示词），
 *  跟人工 13:20 刚改的"**认号不认名字**"正好相反 → 她按名字把「群友A」认成了另一个人（100000022），
 *  还把真六哉（100000021）的发言整段安到那个人头上。全部证据见
 *  `data/tmp/_报告_自升级改坏认人.md`。
 *  这几份文件是"我认谁、听谁、能做什么"的根，**改错了她会认错人** ——
 *  要改只能**人工**改（或主人明确点名"这次允许改 X"后再单独放行）。
 *  ⚠ 注册表约定：以后凡是"改这里会动到她认谁/听谁/能做什么"的文件，都加到这张表里。
 *  用法见下面 selfUpgrade() 里的"越界即整轮回滚"硬校验。 */
export const SELF_FORBIDDEN_CODE = [
  /[\\/]src[\\/]prompt\.js$/i,          // 系统提示词 / 认人规矩 / 认名表
  /[\\/]src[\\/]config\.js$/i,          // selfQQ/targetQQ/masterQQ/callNames/ownNames/target_card
  /[\\/]src[\\/]memory\.js$/i,          // resolveMemberByName：名字 → QQ
  // 🔎 2026-10-15 18:xx 加（爸爸："让她真的会翻自己的记忆库找人，但按 QQ 定位、名字有歧义就说歧义、
  //   绝不静默换人"）：这两个文件是那条链路的**新地基** ——
  //   whois.js 决定"一个名字对得上哪些号/谁是那个号"，global_view.js 决定"跨群身份怎么进上下文"。
  //   它们改错了的后果跟 memory.js/prompt.js 一样（认错人、把 A 的话安到 B 头上），所以一并进禁区。
  /[\\/]src[\\/]whois\.js$/i,           // 跨群身份查证：名字 → 候选 QQ（歧义必须列出）
  /[\\/]src[\\/]global_view\.js$/i,     // 跨群视野 / people_index：认人的素材从哪来
  /[\\/]src[\\/]people\.js$/i,          // 群友档案 / 群名片
  /[\\/]src[\\/]rules\.js$/i,           // 行为规则
  /[\\/]src[\\/]guard\.js$/i,           // 权限护栏
  /[\\/]src[\\/]dm_whitelist\.js$/i,    // 私聊白名单
  /[\\/]src[\\/]selfupgrade\.js$/i,     // 自我升级自己（不许自己给自己松绑）
  /[\\/]config\.json$/i,                // 运行配置本体
  /[\\/]data[\\/]persona([\\/]|$)/i,    // 已有的档案禁区，一并收进来
];

/** 🔒 这几项她**连"自我调参"都不许碰**（2026-10-15 加）：
 *  原来 `selfupgrade.allow_code` / `allow_restart` 就写在上面 TUNABLE 白名单里（第 63~64 行），
 *  → 今天刚把这两项锁成 false，可她只要自己调一次参就能把锁**拧回去**，那 A2 那道闸等于摆设。
 *  所以整段 `selfupgrade.*`（含 enabled / code_steps）一并进"永远不许改"名单：
 *  要改请在 config.json 里手工改（或让主人明确点名）。 */
const SELF_FORBIDDEN_SELFUPGRADE = /^selfupgrade\./i;

/** 自我调参：改配置 + 立即生效（config.json 由监控自动重载）
 *  opts.force = true 时走"高级指令"：绕过白名单，可以改控制台/面板相关的任意参数
 *  —— 需要 config.advanced.allow_any_config === true（默认开，只有主人通道能触发） */
export async function selfConfig(changes, { note, force = false } = {}) {
  const cfg = loadConfig();
  const advanced = (cfg.advanced || {}).allow_any_config !== false;
  const applied = [];
  const rejected = [];
  for (const [path, raw] of Object.entries(changes || {})) {
    const spec = TUNABLE[path];
    // 🔒 先过"永远不许改"的名单（跟白名单/高级模式无关，一律拒）
    if (SELF_FORBIDDEN_SELFUPGRADE.test(path)) {
      rejected.push(`${path}（这是"自我升级自己的开关"：不许她自己给自己松绑。要改请在 config.json 里手工改，或让主人点名）`);
      continue;
    }
    if (SELF_FORBIDDEN_CONFIG.test(path)) {
      rejected.push(`${path}（这是"主人号 / 口令锁 / 密钥"这类关键项，只能你手工改 config.json，不许她自己动）`);
      continue;
    }
    // 高级模式：白名单外也放行；白名单内的项照样能用（下面按 spec 校验取值）
    if (!spec && !(force && advanced)) { rejected.push(`${path}（不在可调白名单里，要用高级指令请让主人开：设置 高级指令 开）`); continue; }
    let v = raw;
    if (spec) {
      if (spec.bool) v = !!(typeof raw === 'string' ? /^(1|true|on|开|是|yes)$/i.test(raw) : raw);
      else if (spec.enum) { if (!spec.enum.includes(v)) { rejected.push(`${path}（只能是 ${spec.enum.join('/')}）`); continue; } }
      else if (spec.hours) { /* 原样接受 */ }
      else {
        const n = Number(v);
        if (!Number.isFinite(n) || n < spec.min || n > spec.max) { rejected.push(`${path}（要在 ${spec.min}~${spec.max}）`); continue; }
        v = n;
      }
    } else {
      // 高级模式：字符串按字面量、其余按 JSON 解析，解析失败就当字符串
      if (typeof v === 'string') {
        const t = v.trim();
        if (/^(true|false)$/i.test(t)) v = /^true$/i.test(t);
        else if (/^-?\d+(\.\d+)?$/.test(t)) v = Number(t);
        else if (/^[[{]/.test(t)) { try { v = JSON.parse(t); } catch { /* 当字符串 */ } }
      }
    }
    const before = getPath(cfg, path);
    setPath(cfg, path, v);
    applied.push(`${path}: ${JSON.stringify(before)} → ${JSON.stringify(v)}`);
  }
  if (applied.length) { saveConfig(); resetCache(); loadConfig(); }
  const entry = `\n## ${new Date().toLocaleString('zh-CN', { hour12: false })} 自我调参\n${note ? `要求：${note}\n` : ''}${applied.map((a) => `- ${a}`).join('\n') || '- （无）'}\n`;
  ensure(dirname(NOTES));
  try { appendFileSync(NOTES, entry, 'utf8'); } catch { /* ignore */ }
  appendPanelLog(`⚙ 自我调参：${applied.join('；') || '无'}${rejected.length ? ` | 拒绝：${rejected.join('；')}` : ''}`);
  return `${applied.length ? `改好了：\n${applied.join('\n')}` : '没有可应用的改动'}${rejected.length ? `\n\n没动这些：\n${rejected.join('\n')}` : ''}`;
}

// ---------- 备份 / 回滚 ----------
export function backupNow(tag = 'manual') {
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const dir = join(BACKUPS, `${ts}_${tag}`);
  ensure(dir);
  cpSync(join(ROOT, 'src'), join(dir, 'src'), { recursive: true });
  try { cpSync(join(ROOT, 'config.json'), join(dir, 'config.json')); } catch { /* ignore */ }
  return dir;
}

export function restoreFrom(dir) {
  if (!existsSync(dir)) return false;
  try {
    cpSync(join(dir, 'src'), join(ROOT, 'src'), { recursive: true });
    if (existsSync(join(dir, 'config.json'))) cpSync(join(dir, 'config.json'), join(ROOT, 'config.json'));
    appendPanelLog(`↩ 已回滚到备份 ${basename(dir)}`);
    return true;
  } catch (e) { logErr('回滚失败: ' + e.message); return false; }
}

export function listBackups() {
  try { return readdirSync(BACKUPS).sort().reverse().slice(0, 10); } catch { return []; }
}

/**
 * 按名字回滚（控制台「自我迭代」页那个按钮发的就是备份文件夹名）。
 * 🩸 2026-10-01 爸爸："控制面板上调整参数疑似伪调参" → 查面板按钮时发现：
 *   控制台发的是 `回滚备份 <名字>`，可**一条指令都没接它** → 那个按钮等于假的。
 *   这里给出统一的"名字 → 目录"解析（精确名 / 包含名 / 空或"最新"取最新一份）。
 * @returns {{ok:boolean, dir?:string, error?:string, list?:string[]}}
 */
export function restoreFromName(name = '') {
  const want = String(name || '').trim();
  const all = (() => { try { return readdirSync(BACKUPS).sort().reverse(); } catch { return []; } })();
  if (!all.length) return { ok: false, error: '还没有任何备份（每次自我升级前她会自动备份一份）', list: [] };
  let dir = '';
  if (!want || /^(最新|最新那份|latest)$/i.test(want)) dir = all[0];
  else if (all.includes(want)) dir = want;
  else {
    const hit = all.filter((x) => x.includes(want));
    if (hit.length === 1) dir = hit[0];
    else if (hit.length > 1) return { ok: false, error: `「${want}」匹配到 ${hit.length} 份备份，写清楚一点`, list: hit.slice(0, 5) };
    else return { ok: false, error: `没找到备份「${want}」`, list: all.slice(0, 5) };
  }
  return restoreFrom(join(BACKUPS, dir)) ? { ok: true, dir } : { ok: false, error: `回滚失败（${dir}）`, list: [] };
}

// ---------- 自检 ----------
async function checkSyntax() {
  const files = [];
  const walk = (d) => { for (const f of readdirSync(d, { withFileTypes: true })) { const p = join(d, f.name); if (f.isDirectory()) walk(p); else if (f.name.endsWith('.js')) files.push(p); } };
  try { walk(join(ROOT, 'src')); } catch { return { ok: false, bad: ['src 读取失败'] }; }
  const bad = [];
  for (const f of files) {
    const r = await runCommand('node', ['--check', f], { cwd: ROOT, timeoutMs: 20000 });
    if (!r.ok) bad.push(`${basename(f)}: ${(r.stderr || '').split('\n')[1] || '语法错误'}`);
  }
  return { ok: bad.length === 0, bad, count: files.length };
}

/**
 * 自己重启：**隐藏方式**拉起一个新进程，然后退出自己。
 * 🪟 爸爸 2026-09-26：不许再 spawn 可见窗口 —— 原实现 spawn('node', …) 在这台机器上还会连开
 *    可见 cmd/node 窗口（0xC0000142 那条老路），现在统一走 src/hidden_launch.js：
 *      ① tools/start_bot_hidden.vbs（explorer.exe 拉起 wscript，VBS 内窗口模式 0 = 全隐藏）
 *      ② VBS 不可用才退化到「启动分身.bat」（最小化 + windowsHide）
 *    · **一次调用只试一种方式、失败不重试**（失败只写 data/panel_log.txt，返回 false）；
 *    · **60 秒冷却锁**（同一个 key 只试一次），防"误判后反复启动"导致窗口连闪；
 *    · 夜间记忆整理进行中（data/sleep.json 的 consolidating）→ 直接拒绝重启，别打断整理。
 */
export async function restartSelf() {
  try {
    const me = String(loadConfig().spirit_name || '').trim() || '女儿';
    // 🩸 2026-10-14：改成"**先确认新实例真的起来了**，再退旧进程"。
    //   真事故：explorer 拉 VBS 只是 spawn 成功（VBS 根本没跑），旧进程 1.5 秒后准时退出 →
    //   她直接没了。现在三种隐藏方式依次试，**一个都没确认到就绝不退出**（她继续跑，
    //   面板上留一行红字让爸爸手动双击「启动分身.bat」）。
    const r = await launchBotHiddenVerified({ why: `${me}自重启`, key: 'bot' });
    if (!r.ok || !r.verified) {
      logErr(`自重启未确认（${r.how}）：${r.error || '没等到新实例'}`);
      appendPanelLog(`⚠ ${me}自重启：没确认到新实例（${r.how}）→ **旧进程继续跑**，不退出`);
      return false;
    }
    appendPanelLog(`🔄 ${me}正在自重启…（隐藏方式：${r.how}，新实例已接管 PID ${r.newPid}）`);
    setTimeout(() => process.exit(0), 800);
    return true;
  } catch (e) { logErr('自重启失败: ' + e.message); return false; }
}

/**
 * 自我升级：让自带编程 agent 按自然语言要求改代码
 * 流程：备份 → 改码 → 语法自检（不过就回滚）→ 可选重启 → 30 秒内没写出新状态就回滚再启
 */
export async function selfUpgrade(task, { restart = true, bot = null } = {}) {
  const cfg = loadConfig();
  const su = cfg.selfupgrade || {};
  if (su.enabled === false) return '自我升级被主人关掉了（设置 自我升级 开）';
  if (su.allow_code === false) return '改代码这一层被关掉了（设置 改代码 开）';
  const t = String(task || '').trim();
  if (!t) return '要说清楚你想让我怎么改。';

  const backup = backupNow('upgrade');
  appendPanelLog(`🧬 自我升级开始（要求：${t.slice(0, 60)}）备份：${basename(backup)}`);

  // 改动检测：升级前后对比 src/ 下所有文件的大小+修改时间，用来判定"到底改了没有"
  const snap = () => {
    const map = {};
    const walk = (d) => {
      try {
        for (const e of readdirSync(d, { withFileTypes: true })) {
          const p = join(d, e.name);
          if (e.isDirectory()) walk(p);
          else if (e.name.endsWith('.js')) { const st = statSync(p); map[p] = `${st.size}:${st.mtimeMs}`; }
        }
      } catch { /* ignore */ }
    };
    walk(join(ROOT, 'src'));
    return map;
  };
  const before = snap();

  const me = String(cfg.spirit_name || '').trim() || '女儿';
  const instruction =
    `你在给「${me}」（一个 QQ 机器人，Node.js ESM，项目根目录就是当前工作目录；她的名字是「${me}」，"剑灵"只是身份，不要拿它当名字）做一次自我升级。\n` +
    `主人的要求：${t}\n\n` +
    `硬性规定：\n` +
    `1. 只允许改动项目内的文件（src/、config.example.json、docs/、tools/），**禁止**碰 data/（那是运行数据）。\n` +
    `1b. **禁区（一律不许改）**：src/prompt.js、src/config.js、src/memory.js、src/people.js、src/rules.js、` +
    `src/guard.js、src/dm_whitelist.js、src/selfupgrade.js、config.json —— 这些是"我认谁、听谁、能做什么"的根，` +
    `改错了我会认错人（2026-10-15 就是这么把自己改坏的）。需要改它们就**在报告里说明理由并停下**，不要动手。\n` +
    `1c. **要人工复核**：src/agent.js 里"群聊工具白名单 / 认人工具（qq_member_info、qq_history_search）的说明文字"` +
    `也属于认人链，改动前必须在报告里写清理由；不确定就别动。\n` +
    `2. 尽量小改动：优先新增文件/新增工具/改配置默认值，不要大重构，不要引入任何 npm 依赖（只能用 Node 内置模块）。\n` +
    `3. 代码风格：ESM、中文注释、与现有文件一致（可先 read_file 看 src/agent.js 的写法）。\n` +
    `4. 改完必须自己跑 node --check 校验语法，并尽量写个离线自测脚本跑一遍。\n` +
    `5. 最后调用 finish，说明：改了哪些文件、加了什么能力、有没有跑测试、需要重启吗。`;

  let result = '';
  // 步数上限：原来是写死的 16 —— 2026-09-28 那次"查 DeepSeek 余额"的升级就卡在这里
  // （助手自述"做了一部分（达到步数上限 16）"），真实功能任务 16 步根本不够。
  // 现在可配（config.selfupgrade.code_steps），默认 40，夹在 10~120 之间。
  const stepLimit = Math.max(10, Math.min(120, Number(su.code_steps) || 40));
  try { result = await runCodeAgent(instruction, { cwd: ROOT, maxSteps: stepLimit }); }
  catch (e) { result = `改码失败：${e.message}`; }

  const chk = await checkSyntax();
  if (!chk.ok) {
    restoreFrom(backup);
    appendPanelLog(`✘ 自我升级语法自检失败，已回滚：${chk.bad.join('；')}`);
    return `改完语法没过，我已经回滚到升级前的版本了：\n${chk.bad.join('\n')}\n\n（编程助手说：${String(result).slice(0, 300)}）`;
  }

  // 「语法通过」不等于「真的改了」：对比文件快照，没动过就判失败
  const after = snap();
  const changed = Object.keys(after).filter((k) => after[k] !== before[k]);
  const added = Object.keys(after).filter((k) => !(k in before));
  if (changed.length === 0 && added.length === 0) {
    appendPanelLog('✘ 自我升级空转：编程助手没有改动任何文件（只读了文件）');
    return `⚠ 这次升级**没有成功**：编程助手把步数都花在读文件上，**一行代码都没改**（我只做了备份，没动任何源码）。\n\n` +
      `建议把要求说得更具体一点（例如"在 src/qq_actions.js 里新增一个 xxx 指令"），或者告诉我允许它改哪个文件，我再试一次。\n\n` +
      `（助手自述：${String(result).slice(0, 400)}）`;
  }

  // 🔒 身份/权限/认人文件越界检查：命中 → 立刻回滚这一轮升级（2026-10-15 加，见 SELF_FORBIDDEN_CODE）
  const touched = [...changed, ...added];
  // config.json 不在 src/ 快照里，单独比一次"禁区键 / selfupgrade.*"——
  // 只比这些键，是因为她正常的"自我调参"改 behavior.* 不该被误判成越界。
  try {
    const flat = (o, p = '') => Object.entries(o || {}).flatMap(([k, v]) =>
      (v && typeof v === 'object' && !Array.isArray(v)) ? flat(v, p + k + '.') : [[p + k, JSON.stringify(v)]]);
    const bak = new Map(flat(JSON.parse(readFileSync(join(backup, 'config.json'), 'utf8'))));
    const now = flat(JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8')));
    if (now.some(([k, v]) => (SELF_FORBIDDEN_CONFIG.test(k) || SELF_FORBIDDEN_SELFUPGRADE.test(k)) && bak.get(k) !== v)) {
      touched.push(join(ROOT, 'config.json'));
    }
  } catch { /* config.json 读不到就不拦 */ }
  const forbidden = touched.filter((p) => SELF_FORBIDDEN_CODE.some((re) => re.test(p)));
  if (forbidden.length) {
    restoreFrom(backup);
    const names = forbidden.map((p) => p.replace(ROOT + '\\', '')).join('、');
    appendPanelLog(`✘ 自我升级动了禁区文件，已回滚：${names}`);
    return `这次升级我**没敢留**：它动了认人/身份/权限相关的文件（${names}）——`
      + `这些地方改错了会让我认错人、听错人，所以我已经回滚到升级前的版本。\n\n`
      + `要改这些文件请让主人人工改（或让他明确点名"这次允许改 X"，再单独放行）。\n\n`
      + `（编程助手说：${String(result).slice(0, 300)}）`;
  }

  const entry = `\n## ${new Date().toLocaleString('zh-CN', { hour12: false })} 自我升级\n要求：${t}\n备份：${backup}\n语法自检：${chk.count} 个文件全部通过\n助手报告：${String(result).slice(0, 800)}\n`;
  ensure(dirname(NOTES));
  try { appendFileSync(NOTES, entry, 'utf8'); } catch { /* ignore */ }

  if (!restart || su.allow_restart === false) {
    return `改好了（备份在 ${backup}，语法自检通过）。需要重启才生效，你说「重启」我就重启。\n\n改动摘要：${String(result).slice(0, 600)}`;
  }

  // 自重启 + 交接记录
  //
  // ⚠ 2026-09-28 事故（爸爸："自升级到一半连接全部断掉了"）：原来这里是
  //     `restartSelf(); await waitForNewPid(...35 秒)`，可 restartSelf 里 **1.5 秒后就 process.exit** 了，
  //     下面那段"没起来就回滚"的代码**永远执行不到**；再叠加"新进程比旧进程先起来 → 被单实例锁挡回"，
  //     结果她断线 10 分钟，没人回滚、没人拉起。
  //   现在：
  //     · 先落一张**升级交接单** data/selfupgrade_pending.json（备份目录 + 任务 + 重试次数）；
  //     · 新进程起来后会读它 → 报告"升级重启成功"并清掉；
  //     · 起不来的话由**外部的看门狗**（tools/watchdog.mjs）按这张单子回滚 + 再拉起。
  const pendingFile = join(ROOT, 'data', 'selfupgrade_pending.json');
  try {
    writeFileSync(pendingFile, JSON.stringify({
      at: Date.now(), backup, task: t.slice(0, 300), tries: 0, files: [...changed, ...added].map((p) => p.replace(ROOT + '\\', '')),
    }, null, 2), 'utf8');
  } catch { /* ignore */ }

  const launched = await restartSelf();
  if (!launched) {
    restoreFrom(backup);
    appendPanelLog('✘ 自重启没发出去，已回滚（避免留下半成品代码）');
    return `重启没发出去（可能刚启动过一次、在 60 秒冷却里），我已经**回滚**到升级前的版本，代码是干净的。稍后再让我试一次。`;
  }
  return `升级完成，正在重启（备份：${backup}；改的是 ${[...changed, ...added].length} 个文件）。\n`
    + `重启后我会自己确认一遍：能起来就算成功；起不来 **看门狗会按那张交接单自动回滚并重新拉起**（不用你管）。\n\n`
    + `改动摘要：${String(result).slice(0, 600)}`;
}

export function selfHistory() {
  try {
    const t = readFileSync(NOTES, 'utf8').trim();
    return t ? t.slice(-1500) : '（还没有升级记录）';
  } catch { return '（还没有升级记录）'; }
}
