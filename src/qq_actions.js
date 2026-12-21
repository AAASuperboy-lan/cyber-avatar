// QQ 扩展功能层：贴表情 / 点赞 / 戳一戳 / 群管 / 公告 / 群文件 / 提醒 / 统计 /
// 抽签点名 / 关键词自动回复 / 新人欢迎 / 退群播报 / 被戳回戳 ……
// 原则：① 只有爸爸能下指令（认父：调用方已完成鉴权）② 默认不越权（群管类需 features.admin_actions=true）
// ③ 群内动作只发生在「主人允许 + 剑灵值守中」的群里
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { markRecalled } from './quote_cache.js';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, saveConfig, ensureGroup, isAllowed, selfQQ, targetQQ, masterQQ, resetCache } from './config.js';
import { log, logErr, nowTs, sleep, richToMessage, napcatFileRef } from './utils.js';
import { recordGroupMessage, recentGroupMessages } from './memory.js';
import { appendPanelLog } from './panel.js';
// 「+1 跟风」只贴表情不说话（behavior.plus_one_like，默认开）——见 src/plus_one.js
import { maybePlusOneLike } from './plus_one.js';

// 浏览器能力层（可能还没编译好 → 动态载入并优雅降级），与 agent.js 保持一致
let browser = null;
async function getBrowser() {
  if (browser) return browser;
  try { browser = await import('./browser.js'); } catch { browser = false; }
  return browser;
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 定时提醒的数据文件。
 * 🔒 离线自测保护（2026-09-26 真实事故）：tools/test_actions.mjs 里有一条用例
 *    `{cmd:'提醒', args:'30分 喝水', gid:'100000011'}`，它写的是**真实的** data/reminders.json，
 *    于是在跑自测的那段时间，正在运行的机器人真的往「中枢」群里 @ 爸爸发了 6 条
 *    「⏰ 提醒你：喝水」（02:16、02:27、02:32、02:35、02:39、02:42 各一条，每条正好是那次自测的 30 分钟后）。
 *    规则：测试进程（CYBER_AVATAR_CONFIG 被指到别处）里一律写 data/tmp/_testreminders.json。
 *    真实机器人不设这个环境变量 → 行为完全不变。
 */
function remindersFile() {
  if (process.env.CYBER_AVATAR_REMINDERS) return process.env.CYBER_AVATAR_REMINDERS;
  const cfgEnv = String(process.env.CYBER_AVATAR_CONFIG || '');
  const norm = (p) => String(p).replace(/[\\/]+/g, '/').toLowerCase();
  if (cfgEnv && norm(cfgEnv) !== norm(join(ROOT, 'config.json'))) return join(ROOT, 'data', 'tmp', '_testreminders.json');
  return join(ROOT, 'data', 'reminders.json');
}
const REMINDERS_FILE = remindersFile();
const STICKER_DIR = join(ROOT, 'data', 'stickers');

// ---------- 小工具 ----------
const readJson = (p, def) => { try { return JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); } catch { return def; } };
const writeJson = (p, v) => { try { writeFileSync(p, JSON.stringify(v, null, 2), 'utf8'); } catch (e) { logErr('写文件失败: ' + e.message); } };
const rand = (n) => Math.floor(Math.random() * n);
const pick = (arr) => arr[rand(arr.length)];
const isGid = (s) => /^\d{5,}$/.test(String(s || ''));
const mmss = (ts) => new Date(ts * 1000).toLocaleString('zh-CN', { hour12: false });

export function featureFlags(cfg) {
  const f = cfg.features || {};
  return {
    welcome: f.welcome !== false,
    farewell: f.farewell !== false,
    poke_back: f.poke_back !== false,
    auto_react: f.auto_react !== false,
    auto_rules: f.auto_rules !== false,
    reminders: f.reminders !== false,
    admin_actions: f.admin_actions === true,
    send_images: f.send_images === true,
    sign_in: f.sign_in === true,
    react_probability: typeof f.react_probability === 'number' ? f.react_probability : 0.25,
  };
}

// 调 NapCat 动作（transport.call 由 onebot.js 暴露）
async function qq(bot, action, params) {
  const call = bot?.transport?.call;
  if (!call) throw new Error('当前 transport 不支持任意动作');
  return call.call(bot.transport, action, params);
}
async function tryActions(bot, names, params) {
  let lastErr;
  for (const n of names) {
    try { return await qq(bot, n, params); } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('动作不可用');
}

/**
 * 🤏 主动戳某人一下（给 bot.js 的"主动戳一戳开话题"复用；指令式「戳 <QQ号>」也走同一套动作名）。
 * 为什么单独导出一个：NapCat 的戳一戳动作名有好几个变体，失败要能一个个退，别在两处各写一遍。
 * @returns {Promise<boolean>} 成功 true（失败会 throw，调用方自己决定要不要继续开口）
 */
export async function pokeOne(bot, gid, uid) {
  if (!isGid(gid) || !isGid(uid)) throw new Error('戳一戳需要群号和 QQ 号');
  await tryActions(bot, ['send_poke', 'send_group_poke', 'group_poke'], { group_id: Number(gid), user_id: Number(uid) });
  return true;
}

/** 这条消息还在不在（NapCat get_msg：取到的 data 为空 = 已经没了） */
export async function messageExists(bot, messageId) {
  const id = Number(messageId);
  if (!Number.isFinite(id) || id <= 0) return false;
  try {
    const r = await qq(bot, 'get_msg', { message_id: id });
    const d = (r && (r.data ?? r)) || null;
    return !!(d && (d.message_id || d.real_id || d.message_seq));
  } catch {
    return false;   // 取不到 = 已经不在
  }
}

/**
 * 撤回一条消息（带重试 + 校验）
 * 实测：NapCat `delete_msg {message_id}` 正常返回 retcode 0；
 * 但对**已经撤回/不存在**的消息再撤一次，会返回 1200 Timeout（recallMsg 监听不触发）——
 * 这种"超时"说明消息已经不在群里了，所以用 get_msg 反查来判定成败。
 */
export async function recallWithRetry(bot, messageId, tries = 3) {
  const id = Number(messageId);
  if (!Number.isFinite(id) || id <= 0) throw new Error('消息 ID 不合法');
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      await qq(bot, 'delete_msg', { message_id: id });
      return true;
    } catch (e) {
      lastErr = e;
      if (!(await messageExists(bot, id))) { try { markRecalled(String(gid || ''), String(id)); } catch { /* ignore */ } return true; }
      await sleep(1000 + i * 500);
    }
  }
  throw lastErr || new Error('撤回失败');
}

function stickers() {
  try {
    if (!existsSync(STICKER_DIR)) return [];
    return readdirSync(STICKER_DIR).filter((f) => /\.(png|jpg|jpeg|gif|webp|bmp)$/i.test(f)).map((f) => join(STICKER_DIR, f));
  } catch { return []; }
}

async function say(bot, gid, text) {
  return bot.safeGroupSay(gid, text);
}

// 解析时间表达：30分 / 30m / 2小时 / 90秒 / 20:30 / 明天 9:00
export function parseWhen(s) {
  const t = String(s || '').trim();
  let m = t.match(/^(\d+)\s*(秒|s|sec)$/i);
  if (m) return Date.now() + Number(m[1]) * 1000;
  m = t.match(/^(\d+)\s*(分|分钟|min|m)$/i);
  if (m) return Date.now() + Number(m[1]) * 60 * 1000;
  m = t.match(/^(\d+)\s*(小时|时|h)$/i);
  if (m) return Date.now() + Number(m[1]) * 3600 * 1000;
  m = t.match(/^(明天)?\s*(\d{1,2})[:：](\d{1,2})$/);
  if (m) {
    const d = new Date();
    if (m[1]) d.setDate(d.getDate() + 1);
    d.setHours(Number(m[2]), Number(m[3]), 0, 0);
    if (d.getTime() < Date.now()) d.setDate(d.getDate() + 1);
    return d.getTime();
  }
  m = t.match(/^(\d+)\s*(天|d)$/i);
  if (m) return Date.now() + Number(m[1]) * 86400 * 1000;
  return null;
}

// ---------- 爸爸指令（认父：只有 master_qq 能走到这里） ----------
/**
 * 返回 string 表示"已处理并回执这句话"；返回 null 表示不是本模块的指令。
 */
export async function tryQqAction({ bot, cfg, cmd, args, groupId, evt }) {
  const f = featureFlags(cfg);
  const parts = args.split(/\s+/).filter(Boolean);
  const here = groupId || '';                       // 群命令模式下的当前群
  // 解析：私聊里可以写「群号 …」；群里说话时默认就是本群，参数里出现的第一个群号也算显式指定
  let explicitGid = '';
  let rest = parts;
  if (!here && isGid(parts[0])) { explicitGid = parts[0]; rest = parts.slice(1); }
  else if (here && isGid(parts[0]) && parts[0] !== here && parts.length > 1) { explicitGid = parts[0]; rest = parts.slice(1); }
  const gid = explicitGid || here;
  const numArg = (re = /^\d{1,3}$/) => {
    const hit = rest.find((p) => re.test(p));
    return hit === undefined ? null : Number(hit);
  };

  // ---------- 贴表情 ----------
  if (/^(贴|贴表情|表情回应|react)$/.test(cmd)) {
    if (!here) return '用法：在群里回复某条消息后发「贴 76」；或「贴 <消息ID> <表情ID>」';
    let mid = null, eid = null;
    if (parts.length === 1 && /^\d+$/.test(parts[0])) { mid = evt?.reply_to || null; eid = parts[0]; }
    else if (parts.length >= 2) { mid = parts[0]; eid = parts[1]; }
    if (!mid) return '请先「回复」那条消息，再发「贴 <表情ID>」；或直接给消息ID：贴 <消息ID> <表情ID>';
    try {
      await tryActions(bot, ['set_msg_emoji_like', 'set_msg_emoji_like_v2'], { message_id: Number(mid), emoji_id: Number(eid), set: true });
      return `✔ 已贴上表情 ${eid}`;
    } catch (e) { return '✘ 贴表情失败：' + e.message; }
  }

  // ---------- 点赞 ----------
  if (/^(赞|点赞|like)$/.test(cmd)) {
    const who = rest[0] || parts[0];
    const times = Math.min(Math.max(Number(rest[1]) || 1, 1), 20);
    if (!/^\d{5,}$/.test(who || '')) return '用法：赞 <QQ号> [次数]';
    try {
      await qq(bot, 'send_like', { user_id: Number(who), times });
      return `✔ 给 ${who} 点了 ${times} 个赞`;
    } catch (e) { return '✘ 点赞失败：' + e.message; }
  }

  // ---------- 戳一戳（指令式） ----------
  if (/^(戳|戳一戳|poke)$/.test(cmd)) {
    const who = rest[0];
    if (!isGid(gid) || !isGid(who)) return '用法：群里「戳 <QQ号>」，私聊「戳 <群号> <QQ号>」';
    try {
      await tryActions(bot, ['send_poke', 'send_group_poke', 'group_poke'], { group_id: Number(gid), user_id: Number(who) });
      return `✔ 已戳 ${who}`;
    } catch (e) { return '✘ 戳一戳失败：' + e.message; }
  }

  // ---------- 发表情包 / 图片 ----------
  if (/^(表情包|发图|随机图|sticker)$/.test(cmd)) {
    if (!f.send_images) return '发表情包默认是关的（爸爸要求过不发图）。要开：功能 send_images 开';
    const list = stickers();
    if (!isGid(gid)) return '用法：表情包 <群号>（需要群里已放表情：data/stickers/）';
    if (!list.length) return `data/stickers/ 里还没有图片，丢几张进去我就能发。`;
    try {
      const file = pick(list);
      // 段形状必须是 data:{file:路径}：NapCat 只认这个（data 直接给字符串会报"文件消息缺少参数"）。
      const r = await qq(bot, 'send_group_msg', { group_id: Number(gid), message: [{ type: 'image', data: { file: napcatFileRef(file) } }] });
      const mid = r && r.message_id != null ? r.message_id : '(无)';
      return `✔ 已发一张表情包（${basename(file)}，message_id=${mid}）`;
    } catch (e) { return '✘ 发图失败：' + e.message; }
  }

  // ---------- 骰子 / 抽签 / 点名 ----------
  if (/^(骰子|dice|roll)$/.test(cmd)) {
    if (!isGid(gid)) return '用法：骰子 [个数]';
    try {
      const n = Math.min(Math.max(numArg(/^\d{1,2}$/) || 1, 1), 3);
      await qq(bot, 'send_group_msg', { group_id: Number(gid), message: Array.from({ length: n }, () => ({ type: 'dice' })) });
      return '🎲 掷出去了';
    } catch (e) { return '✘ 掷骰子失败：' + e.message; }
  }
  if (/^(抽签|运势)$/.test(cmd)) {
    const luck = pick(['大吉', '中吉', '小吉', '吉', '末吉', '凶', '大凶']);
    const tip = pick(['今天适合摸鱼', '适合早睡', '宜多喝热水', '宜把作业写完', '宜少说话多看图', '宜摆烂']);
    if (!isGid(gid)) return '用法：抽签 [群号]';
    await say(bot, gid, `🎋 ${luck}　${tip}`);
    return '✔ 抽完了';
  }
  if (/^(点名|随机选|roll人)$/.test(cmd)) {
    if (!isGid(gid)) return '用法：点名 [人数]';
    const n = Math.min(Math.max(numArg(/^\d{1,2}$/) || 1, 1), 5);
    const names = activeMembers(gid, 30).slice(0, 40);
    if (names.length < n) return '这个群最近说话的人太少，点不出来。';
    const chosen = [];
    while (chosen.length < n) {
      const c = pick(names);
      if (!chosen.includes(c)) chosen.push(c);
    }
    await say(bot, gid, `🎯 点名：${chosen.map((c) => `[at:${c.uid}]`).join(' ')}`);
    return '✔ 点名完成';
  }

  // ---------- 统计 / 排行 ----------
  if (/^(统计|排行|活跃)$/.test(cmd)) {
    if (!isGid(gid)) return '用法：统计 [群号] [天数，默认7]';
    const days = Math.min(Math.max(numArg(/^\d{1,3}$/) || 7, 1), 90);
    const rows = activeMembers(gid, days).slice(0, 10);
    if (!rows.length) return `群 ${gid} 最近 ${days} 天没有可统计的记录。`;
    const lines = rows.map((r, i) => `${i + 1}. ${r.name}${r.uid === selfQQ(cfg) ? '(我)' : ''} — ${r.count} 条`);
    await say(bot, gid, `📊 群 ${gid} 最近 ${days} 天发言排行：\n${lines.join('\n')}`);
    return '✔ 统计已发到群里';
  }

  // ---------- 提醒 ----------
  if (/^(提醒|remind)$/.test(cmd)) {
    if (!f.reminders) return '提醒功能被关掉了：功能 reminders 开';
    if (!rest.length) return '用法：提醒 <30分|2小时|20:30> <内容>（群里=提醒本群；私聊=提醒 <群号> …）';
    if (!isGid(gid)) return '私聊里请写群号：提醒 <群号> <时间> <内容>';
    const t0 = parseWhen(rest[0]);
    const body = rest.slice(1).join(' ');
    if (!t0) return '时间看不懂，支持：90秒 / 30分 / 2小时 / 20:30 / 明天 9:00';
    if (!body) return '要提醒什么内容？';
    const list = readJson(REMINDERS_FILE, []);
    const item = { id: (list.at(-1)?.id || 0) + 1, gid, at: t0, text: body, by: masterQQ(cfg), created: Date.now() };
    list.push(item);
    writeJson(REMINDERS_FILE, list);
    return `⏰ 记下了：${mmss(Math.floor(t0 / 1000))} 在群 ${gid} 提醒「${body}」`;
  }
  if (/^(提醒列表|日程)$/.test(cmd)) {
    const list = readJson(REMINDERS_FILE, []).filter((r) => r.at > Date.now() - 3600e3);
    if (!list.length) return '没有待办的提醒。';
    return '待办提醒：\n' + list.map((r) => `#${r.id} ${mmss(Math.floor(r.at / 1000))} → 群${r.gid} ${r.text}`).join('\n');
  }
  if (/^(删提醒|取消提醒)$/.test(cmd)) {
    const id = Number((parts.join(' ').match(/\d+/) || [])[0]);
    const list = readJson(REMINDERS_FILE, []);
    const next = list.filter((r) => r.id !== id);
    writeJson(REMINDERS_FILE, next);
    return next.length === list.length ? `没找到 #${id}` : `✔ 已删掉提醒 #${id}`;
  }

  // ---------- 群公告 ----------
  if (/^(公告|看公告)$/.test(cmd)) {
    if (!isGid(gid)) return '用法：公告 <群号>';
    try {
      const r = await tryActions(bot, ['_get_group_notice', 'get_group_notice'], { group_id: Number(gid) });
      const list = (Array.isArray(r) ? r : r?.notices || r?.data || []).slice(0, 5);
      if (!list.length) return `群 ${gid} 没有读取到公告。`;
      return `群 ${gid} 公告：\n` + list.map((n, i) => `#${i + 1} ${String(n.notice || n.content || '').slice(0, 200)}`).join('\n');
    } catch (e) { return '✘ 读公告失败：' + e.message; }
  }
  if (/^(发公告|设置公告)$/.test(cmd)) {
    const body = rest.join(' ');
    if (!isGid(gid) || !body) return '用法：发公告 <群号> <内容>（需要剑灵是该群管理员）';
    try {
      await tryActions(bot, ['_send_group_notice', 'send_group_notice'], { group_id: Number(gid), content: body });
      return `✔ 已发布群公告（${body.slice(0, 20)}${body.length > 20 ? '…' : ''}）`;
    } catch (e) { return '✘ 发公告失败（多半是没有管理员权限）：' + e.message; }
  }

  // ---------- 群文件 ----------
  if (/^(群文件|文件列表)$/.test(cmd)) {
    if (!isGid(gid)) return '用法：群文件 <群号>';
    try {
      const r = await tryActions(bot, ['get_group_root_files', 'get_group_files_by_folder', '_get_group_file_list'], { group_id: Number(gid) });
      const list = r?.files || r?.data?.files || (Array.isArray(r) ? r : []);
      const folders = r?.folders || r?.data?.folders || [];
      const out = [];
      if (folders.length) out.push(folders.slice(0, 10).map((x) => `📁 ${x.folder_name || x.folder_id || '文件夹'}`).join('\n'));
      if (list.length) out.push(list.slice(0, 15).map((x) => `· ${x.file_name || x.name || x.file_id || '文件'}（${Math.round((x.file_size || 0) / 1024)} KB）`).join('\n'));
      if (!out.length) out.push('（这个群现在没有群文件）');
      return `群 ${gid} 文件：\n${out.join('\n')}`;
    } catch (e) { return '✘ 取群文件失败：' + e.message; }
  }
  if (/^(传文件|上传文件)$/.test(cmd)) {
    const rest2 = rest.join(' ');
    if (!isGid(gid) || !rest2) return '用法：传文件 <群号> <本机文件路径>';
    if (!existsSync(rest2)) return `本机没有这个文件：${rest2}`;
    try {
      // 同样的发送闸门：只许发项目目录 / 桌面 / 文档目录里的文件（防止被诱导发系统文件）
      const { ensureSendablePath } = await import('./pc_tools.js');
      const gate = ensureSendablePath(rest2);
      if (!gate.ok) return `✘ 没发出去：${gate.error}`;
      // 📦 2026-10-11：跟 agent 那条路一样 —— 大文件先 docker cp 进 NapCat 容器再上传
      //   （NapCat 在容器里看不见 C 盘，直接给 C:\ 路径必然 retcode=1200 识别URL失败）
      const { napcatUploadRef } = await import('./utils.js');
      const upRef = await napcatUploadRef(gate.path);
      try {
        const r = await tryActions(bot, ['upload_group_file'], { group_id: Number(gid), file: upRef.file, name: basename(gate.path) });
        const fid = r && r.file_id != null ? r.file_id : '(无)';
        return `✔ 已上传到群 ${gid}：${basename(gate.path)}（${gate.bytes} 字节，file_id=${fid}；取文件走的是${upRef.why}）`;
      } finally { upRef.cleanup(); }
    } catch (e) { return '✘ 上传失败：' + e.message; }
  }

  // ---------- 群管（默认关闭） ----------
  if (/^(禁言|解禁|全员禁言|踢|踢人|设管理|改名片|退群|精华|签到)$/.test(cmd)) {
    if (!f.admin_actions) return `群管动作默认关闭（怕出事）。要开：功能 admin_actions 开`;
  }
  if (/^禁言$/.test(cmd)) {
    const who = rest.find(isGid);
    const sec = Math.min(Math.max(Number(rest.find((p) => /^\d{1,7}$/.test(p) && p !== who)) || 60, 10), 2592000);
    if (!isGid(gid) || !isGid(who)) return '用法：禁言 <群号> <QQ号> [秒数，默认60]';
    try { await qq(bot, 'set_group_ban', { group_id: Number(gid), user_id: Number(who), duration: sec }); return `✔ 已禁言 ${who} ${sec} 秒`; }
    catch (e) { return '✘ 禁言失败（需要管理员）：' + e.message; }
  }
  if (/^解禁$/.test(cmd)) {
    const who = rest.find(isGid);
    if (!isGid(gid) || !isGid(who)) return '用法：解禁 <群号> <QQ号>';
    try { await qq(bot, 'set_group_ban', { group_id: Number(gid), user_id: Number(who), duration: 0 }); return `✔ 已解除 ${who} 的禁言`; }
    catch (e) { return '✘ 解禁失败：' + e.message; }
  }
  if (/^全员禁言$/.test(cmd)) {
    const v = rest.join(' ').trim();
    const on = /^(开|开启|on|true|1)$/i.test(v);
    const off = /^(关|关闭|off|false|0)$/i.test(v);
    if (!isGid(gid) || (!on && !off)) return '用法：全员禁言 <群号> 开/关';
    try { await qq(bot, 'set_group_whole_ban', { group_id: Number(gid), enable: on }); return on ? '✔ 已开全员禁言' : '✔ 已解除全员禁言'; }
    catch (e) { return '✘ 操作失败：' + e.message; }
  }
  if (/^(踢|踢人)$/.test(cmd)) {
    const who = rest.find(isGid);
    if (!isGid(gid) || !isGid(who)) return '用法：踢 <群号> <QQ号> [拒绝再加]';
    const reject = /拒绝/.test(args);
    try { await qq(bot, 'set_group_kick', { group_id: Number(gid), user_id: Number(who), reject_add_request: reject }); return `✔ 已把 ${who} 移出群 ${gid}`; }
    catch (e) { return '✘ 踢人失败：' + e.message; }
  }
  if (/^设管理$/.test(cmd)) {
    const who = rest.find(isGid);
    const on = !/关/.test(args);
    if (!isGid(gid) || !isGid(who)) return '用法：设管理 <群号> <QQ号> 开/关';
    try { await qq(bot, 'set_group_admin', { group_id: Number(gid), user_id: Number(who), enable: on }); return on ? '✔ 已设为管理员' : '✔ 已取消管理员'; }
    catch (e) { return '✘ 操作失败：' + e.message; }
  }
  if (/^改名片$/.test(cmd)) {
    const i = rest.findIndex(isGid);
    const who = i >= 0 ? rest[i] : '';
    const card = i >= 0 ? rest.slice(i + 1).join(' ') : '';
    if (!isGid(gid) || !isGid(who) || !card) return '用法：改名片 <群号> <QQ号> <新名片>';
    try { await qq(bot, 'set_group_card', { group_id: Number(gid), user_id: Number(who), card }); return `✔ 已把 ${who} 的群名片改成「${card}」`; }
    catch (e) { return '✘ 改名片失败：' + e.message; }
  }
  if (/^退群$/.test(cmd)) {
    if (!isGid(gid)) return '用法：退群 <群号> 确认';
    if (!/确认/.test(args)) return `⚠ 退群不可逆。真要退就发：退群 ${gid} 确认`;
    try { await qq(bot, 'set_group_leave', { group_id: Number(gid) }); return `✔ 已退出群 ${gid}`; }
    catch (e) { return '✘ 退群失败：' + e.message; }
  }
  if (/^精华$/.test(cmd)) {
    const mid = (args.match(/\d{4,}/) || [])[0];
    if (!mid) return '用法：精华 <消息ID>（在群里回复那条消息后发「精华」也行）';
    try { await qq(bot, 'set_essence_msg', { message_id: Number(mid) }); return '✔ 已设为精华消息'; }
    catch (e) { return '✘ 设置精华失败：' + e.message; }
  }
  if (/^签到$/.test(cmd)) {
    const gid = gidArg(0);
    if (!isGid(gid)) return '用法：签到 <群号>';
    try { await qq(bot, 'set_group_sign', { group_id: Number(gid) }); return '✔ 已群签到'; }
    catch (e) { return '✘ 签到失败：' + e.message; }
  }

  // ---------- 撤回 ----------
  if (/^(撤回上一条|收回)$/.test(cmd)) {
    if (!isGid(gid)) return '用法：在群里发「撤回上一条」，或私聊「撤回上一条 <群号>」';
    const g = ensureGroup(cfg, gid);
    // 从最近往早找第一条**确实还在群里**的自己发过的消息（旧记录可能早就被撤了/过期了）
    const cands = [...(g.self_msgs || [])].reverse();
    if (!cands.length) return `群 ${gid} 没有我发过的、可撤回的消息。`;
    let target = null;
    const dead = [];
    for (const m of cands.slice(0, 5)) {
      if (await messageExists(bot, m.id)) { target = m; break; }
      dead.push(m);
    }
    if (dead.length) { g.self_msgs = (g.self_msgs || []).filter((m) => !dead.includes(m)); saveConfig(); }
    if (!target) return `群 ${gid} 里我最近发的消息已经不在群里了（可能被撤过或超时了）。`;
    try {
      await recallWithRetry(bot, target.id);
      g.self_msgs = (g.self_msgs || []).filter((m) => m !== target);
      saveConfig();
      return `✔ 已撤回我刚发的那条（${String(target.text || '').slice(0, 20)}）`;
    } catch (e) { return '✘ 撤回失败：' + e.message; }
  }
  if (/^(撤回关键词|撤回带|撤关键词)$/.test(cmd)) {
    const kw = rest.filter((x) => !isGid(x)).join(' ').trim();
    if (!isGid(gid) || !kw) return '用法：撤回关键词 <群号> <关键词> [最多几条]';
    const g = ensureGroup(cfg, gid);
    const n = Math.min(Math.max(numArg(/^\d{1,2}$/) || 5, 1), 20);
    const hits = (g.self_msgs || []).filter((m) => String(m.text || '').includes(kw)).slice(-n);
    if (!hits.length) return `群 ${gid} 里我没发过含「${kw}」的消息。`;
    let ok = 0;
    for (const m of [...hits].reverse()) {
      try { await recallWithRetry(bot, m.id); ok++; } catch { /* 跳过失败项 */ }
    }
    g.self_msgs = (g.self_msgs || []).filter((m) => !hits.includes(m));
    saveConfig();
    return `✔ 已撤回 ${ok} 条含「${kw}」的消息`;
  }
  if (/^(撤回消息|删消息)$/.test(cmd)) {
    const mid = (args.match(/\d{5,}/) || []).filter((x) => String(x).length > 8 || x === args.trim())[0] || (args.match(/\d+/) || [])[0];
    if (!mid) return '用法：撤回消息 <消息ID>';
    try { await recallWithRetry(bot, mid); return `✔ 已撤回消息 ${mid}`; }
    catch (e) { return '✘ 撤回失败：' + e.message; }
  }

  // ---------- 关键词自动回复 ----------
  if (/^(加规则|新增规则)$/.test(cmd)) {
    const body = rest.join(' ');
    if (!isGid(gid)) return '私聊里请写群号：加规则 <群号> <关键词> => <回复>';
    const m = body.split(/=>|＝>|->/);
    if (m.length < 2 || !m[0].trim()) return '用法：加规则 <关键词> => <回复内容>（回复里可以用 [at:QQ]、[face:ID]）';
    const g = ensureGroup(cfg, gid);
    g.auto_rules = Array.isArray(g.auto_rules) ? g.auto_rules : [];
    g.auto_rules.push({ k: m[0].trim(), r: m.slice(1).join('=>').trim() });
    saveConfig();
    return `✔ 群 ${gid} 已加规则：见到「${m[0].trim()}」就回「${m.slice(1).join('=>').trim().slice(0, 30)}」`;
  }
  if (/^(规则|规则列表)$/.test(cmd)) {
    const g = cfg.groups?.[gid];
    const list = (g && g.auto_rules) || [];
    if (!list.length) return `群 ${gid || here || '（未指定）'} 还没有自动回复规则。`;
    return `群 ${gid} 规则：\n` + list.map((r, i) => `${i + 1}. 「${r.k}」→「${r.r}」`).join('\n') + '\n删：删规则 <序号>';
  }
  if (/^删规则$/.test(cmd)) {
    const n = numArg(/^\d{1,2}$/);
    const g = cfg.groups?.[gid];
    if (!g || !Array.isArray(g.auto_rules) || !n) return '用法：删规则 <序号>';
    const removed = g.auto_rules.splice(n - 1, 1);
    saveConfig();
    return removed.length ? `✔ 已删规则「${removed[0].k}」` : `没有第 ${n} 条规则`;
  }

  // ---------- 功能开关 ----------
  if (/^(功能|开关|特性)$/.test(cmd)) {
    if (!args) {
      return [
        '功能开关（功能 <项> 开/关）：',
        `welcome 新人入群欢迎 ……… ${f.welcome ? '开' : '关'}`,
        `farewell 退群播报 ………… ${f.farewell ? '开' : '关'}`,
        `poke_back 被戳回戳 ……… ${f.poke_back ? '开' : '关'}`,
        `auto_react 被@时贴表情 …… ${f.auto_react ? '开' : '关'}（概率 ${f.react_probability}）`,
        `auto_rules 关键词自动回复 … ${f.auto_rules ? '开' : '关'}`,
        `reminders 定时提醒 ……… ${f.reminders ? '开' : '关'}`,
        `admin_actions 群管(禁言/踢) … ${f.admin_actions ? '开' : '关'}`,
        `send_images 发表情包 ……… ${f.send_images ? '开' : '关'}`,
        '概率：功能 react_probability 0.3',
      ].join('\n');
    }
    const [k, v, v2] = parts;
    if (!/^(welcome|farewell|poke_back|auto_react|auto_rules|reminders|admin_actions|send_images|sign_in|react_probability)$/.test(k)) {
      return `未知功能项「${k}」，发「功能」看列表。`;
    }
    cfg.features = cfg.features || {};
    if (k === 'react_probability') {
      const n = Number(v);
      if (!(n >= 0 && n <= 1)) return '概率取值 0~1，例如 功能 react_probability 0.3';
      cfg.features[k] = n;
    } else {
      const on = /^(开|开启|on|true|1)$/i.test(String(v || '').trim());
      const off = /^(关|关闭|off|false|0)$/i.test(String(v || '').trim());
      if (!on && !off) return `用法：功能 ${k} 开/关`;
      cfg.features[k] = on;
    }
    saveConfig();
    resetCache();
    return `✔ 功能 ${k} = ${v}${v2 ? ' ' + v2 : ''}`;
  }

  // ---------- 群成员 ----------
  if (/^(群成员|成员)$/.test(cmd)) {
    if (!isGid(gid)) return '用法：群成员 <群号>';
    try {
      const r = await qq(bot, 'get_group_member_list', { group_id: Number(gid) });
      const list = Array.isArray(r) ? r : r?.data || [];
      const admins = list.filter((m) => m.role === 'owner' || m.role === 'admin');
      return `群 ${gid}：${list.length} 人，管理员 ${admins.length} 人\n` +
        admins.slice(0, 10).map((m) => `· ${m.card || m.nickname}(${m.user_id}) ${m.role === 'owner' ? '群主' : '管理'}`).join('\n');
    } catch (e) { return '✘ 取成员列表失败：' + e.message; }
  }

  // ---------- 天气 ----------
  // 用法：群里发「天气 北京」/「天气北京」；私聊发「天气 <群号> 北京」
  if (/^(天气|weather)$/.test(cmd)) {
    // 城市名 = 去掉指令词后的剩余文本（支持「天气 北京」「天气北京」两种写法）
    let city = rest.join(' ').trim();
    if (!city) {
      const m = String(args || '').match(/^\s*(?:天气|weather)\s*(.+)$/i);
      city = m ? m[1].trim() : '';
    }
    if (!city) return '用法：天气 <城市>，例如「天气 北京」';
    if (!isGid(gid)) return '用法：群里「天气 <城市>」，私聊「天气 <群号> <城市>」';
    try {
      const b = await getBrowser();
      if (!b || !b.searchWeb) return '✘ 天气查询失败：浏览器能力层没就绪（src/browser.js 不可用）';
      const r = await b.searchWeb(`${city} 天气`);
      if (!r.ok) return '✘ 天气查询失败：' + (r.error || '未知原因');
      const top = (r.results || []).slice(0, 3)
        .map((x, i) => `${i + 1}. ${x.title}\n   ${(x.snippet || '').slice(0, 160)}`)
        .join('\n');
      const text = top ? `🌤 ${city} 天气\n${top}` : `没查到 ${city} 的天气`;
      await say(bot, gid, text);
      return `✔ 已把 ${city} 的天气发到群 ${gid}`;
    } catch (e) { return '✘ 天气查询失败：' + e.message; }
  }

  return null;
}

// ---------- 事件类功能 ----------
export async function handleNoticeEvent(bot, evt, cfg) {
  const f = featureFlags(cfg);
  const gid = evt.group_id || '';
  const active = !!cfg.behavior.avatar_active;
  const allowed = gid ? isAllowed(cfg, gid) : false;
  const nick = (cfg.groups?.[gid]?.nickname) || cfg.target_nickname_default || '我';

  if (evt.type === 'request') {
    // 好友/加群请求：只汇报给爸爸，绝不自动同意
    // 🩸 2026-10-08：面板日志以前**不写是谁申请的**，爸爸只能干看着"有一条申请"，
    //   排查时连 QQ 都对不上（这次那条 21:23:59 的好友申请就是这样查不到人）。
    //   现在把 QQ / 群号 / 备注 / flag 前几位都写进日志（flag 是"批准时要用"的凭据）。
    const what = evt.kind === 'friend' ? '好友请求' : '加群请求';
    appendPanelLog(`[${gid || '私聊'}] ${what} from ${evt.user_id}`
      + (evt.group_id ? `（群 ${evt.group_id}）` : '')
      + (evt.comment ? ` 备注「${evt.comment}」` : '')
      + ` flag=${String(evt.flag || '').slice(0, 20)}`);
    bot.ownerSay(`🔔 ${what}：${evt.user_id}${evt.comment ? ` 备注「${evt.comment}」` : ''}\n`
      + `（我没有自动同意，需要你处理；批完想让对方能私聊我，就跟我说「允许私聊 ${evt.user_id}」）`);
    return;
  }

  if (evt.kind === 'group_increase') {
    if (!gid || !allowed) return;
    if (String(evt.user_id) === String(selfQQ(cfg))) return;   // 我自己进群不欢迎
    appendPanelLog(`[${gid}] 新人入群 ${evt.user_id}`);
    if (!active || !f.welcome) return;
    const line = await welcomeLine(bot, cfg, gid, evt.user_id);
    await sleep(2000 + rand(3000));
    await bot.safeGroupSay(gid, `[at:${evt.user_id}] ${line}`);
    return;
  }

  if (evt.kind === 'group_decrease') {
    if (!gid || !allowed) return;
    appendPanelLog(`[${gid}] 有人退群 ${evt.user_id} (${evt.sub_type})`);
    if (!active || !f.farewell) return;
    const verb = evt.sub_type === 'kick_me' ? '我（剑灵）被踢出了群' : evt.sub_type === 'kick' ? `${evt.user_id} 被踢了` : `${evt.user_id} 退群了`;
    await sleep(1500);
    await bot.safeGroupSay(gid, `👋 ${verb}`);
    return;
  }

  if (evt.kind === 'poke') {
    // 别人戳我 → 有概率戳回去
    //
    // ⚠ 2026-09-27 爸爸报「有个群的戳一戳出问题了」时改的：以前这里所有"不回戳"的原因都是**静默 return**，
    //   面板日志里什么都查不到（只有真的回戳了才写一行，而且**成功失败都写"回戳 X"**——
    //   tryActions 抛错被 catch 掉了、结果没看）。于是：
    //     · 群没被允许 / 没接管 / 关着回戳开关 / 被限流 → 看起来"她根本不知道有人戳她"；
    //     · 回戳其实失败了（NapCat 发包后端不支持当前 QQ 版本）→ 日志还写"回戳"，把人带沟里。
    //   现在：戳的不是她 → 照旧静默；戳的是她 → **一定**写一条面板日志，写清"谁戳的 + 为什么不回戳/回戳结果"。
    //
    // ＋ 2026-09-27 爸爸指定的那个群（100000003）为什么没反应：它 **allowed=false**（未允许的群她一律不主动动作），
    //   所以戳她也不回。爸爸要的是"这个群被戳要回戳"，于是加一个**群级开关**：
    //     config.groups["100000003"].poke_back = true   → 本群单独开回戳（**不受 allowed=false 限制**，只回戳、不主动说话）
    //     config.groups["<群号>"].poke_back = false     → 本群单独关回戳
    //     不写这个字段 → 跟老规矩一样（要看 features.poke_back，且群必须 allowed）
    const target = String(evt.user_id || '');
    if (String(target) !== String(selfQQ(cfg))) return;        // 戳的不是我，不管（也不写日志，免得群里互相戳刷屏）
    const by = String(evt.operator_id || evt.sender_id || '');
    const me = String(selfQQ(cfg));
    const g = gid ? ensureGroup(cfg, gid) : null;
    const gPoke = g ? g.poke_back : undefined;                 // 群级三态：true / false / undefined
    const pokeOn = gPoke === true || (gPoke === undefined && !!f.poke_back);
    const exemptAllowed = gPoke === true;                      // 本群单独开了回戳 → 未允许也回
    const why = [];
    if (!gid) why.push('私聊里没有群号，戳不了');
    if (gid && !allowed && !exemptAllowed) why.push('这个群没被允许（config.groups[].allowed=false；要给这个群单独开"被戳就回戳"，就设 groups[].poke_back=true）');
    if (!active) why.push('当前未接管（avatar_active=false）');
    if (!pokeOn) why.push(gPoke === false ? '本群单独关掉了回戳（groups[].poke_back=false）' : '回戳开关关着（features.poke_back=false）');
    if (!by) why.push('NapCat 的通知里没带戳人者 QQ（sender_id/operator_id 都空）');
    else if (by === me) why.push('戳我的人显示是我自己');
    if (!why.length && !pokeAllowed(cfg, gid)) why.push('回戳限流：30 秒内只回一次、每小时最多 6 次');
    if (why.length) {
      appendPanelLog(`[${gid || '私聊'}] 👉 有人戳我（戳我的人 ${by || '未知'}）→ 不回戳：${why.join('；')}`);
      return;
    }
    await sleep(1000 + rand(2500));
    try {
      const r = await tryActions(bot, ['send_poke', 'send_group_poke', 'group_poke'], { group_id: Number(gid), user_id: Number(by) });
      const rc = r && (r.retcode !== undefined ? r.retcode : r.status);
      appendPanelLog(`[${gid}] 👉 回戳 ${by} 成功（NapCat 返回 retcode=${rc === undefined ? 'ok' : rc}）${exemptAllowed && !allowed ? '（本群单独开了回戳）' : ''}`);
    } catch (e) {
      appendPanelLog(`[${gid}] ⚠ 回戳 ${by} 失败：${e.message}（NapCat 发包后端可能不支持当前 QQ 版本，见 docs\\戳一戳-packetBackend诊断与修复.md）`);
      logErr('回戳失败: ' + e.message);
    }
    return;
  }

  if (evt.kind === 'group_admin') {
    if (gid && allowed) appendPanelLog(`[${gid}] ${evt.user_id} 管理员变动: ${evt.sub_type}`);
    return;
  }

  if (evt.kind === 'group_recall') {
    if (gid && allowed) log(`[${gid}] ${evt.user_id} 撤回了一条消息`);
    return;
  }
}

function pokeAllowed(cfg, gid) {
  const g = ensureGroup(cfg, gid);
  const now = nowTs();
  const st = g.poke_state || { hour: Math.floor(now / 3600), count: 0, last: 0 };
  if (st.hour !== Math.floor(now / 3600)) { st.hour = Math.floor(now / 3600); st.count = 0; }
  if (now - (st.last || 0) < 30 || st.count >= 6) { g.poke_state = st; return false; }  // 30 秒内只回一次，每小时最多 6 次
  st.count++; st.last = now;
  g.poke_state = st;
  saveConfig();
  return true;
}

async function welcomeLine(bot, cfg, gid, userId) {
  const info = await bot.transport.getGroupMemberInfo(gid, userId).catch(() => ({}));
  const who = info?.card || info?.nickname || String(userId);
  const tpl = [
    `欢迎 ${who} 进群，先看群公告和群规哈`,
    `哟，${who} 来了，随便坐`,
    `${who} 进群了，记得看群规`,
  ];
  if (bot.aiMode === 'mock') return pick(tpl);
  try {
    const { callChat, sys, user } = await import('./ai.js');
    const nick = (cfg.groups?.[gid]?.nickname) || '我';
    const out = await callChat([
      sys(`你是 QQ 群里的「${nick}」，用你自己的说话风格。`),
      user(`群里新来了一个人（${who}）。写一句欢迎的话，10~20 字，口语化，别提 AI，只输出这句话。`),
    ], { maxTokens: 40, temperature: 0.95 });
    const s = String(out || '').replace(/[\r\n]+/g, ' ').trim();
    return s ? s.slice(0, 40) : pick(tpl);
  } catch { return pick(tpl); }
}

/** 被@时轻量互动（贴表情） + 关键词自动回复。返回 true 表示已处理，调用方应结束本条消息处理 */
export async function maybeCasualAction(bot, evt, cfg, gid, ctx = {}) {
  const f = featureFlags(cfg);
  const text = String(evt.text || '');
  const now = nowTs();
  const group = ctx.group || ensureGroup(cfg, gid);
  const myQQ = String(ctx.myQQ || selfQQ(cfg));
  const tgtQQ = String(ctx.tgtQQ || targetQQ(cfg));

  // 0) 「+1 跟风」：整条消息就是个 +1/＋1 → 只给那条消息贴个表情（66 赞 / 182 笑哭），**不发文字**。
  //    放在最前面（比关键词自动回复还早）：主人要求「+1 消息不要再发文字回复」，
  //    万一群里配了「+1」的关键词规则，也不能让它把这句话抢回成文字。
  if (await maybePlusOneLike(bot, evt, cfg, gid)) {
    appendPanelLog(`[${gid}] 👍 看到 ${String(evt.text || '').trim()} → 只贴表情，不说话`);
    return true;
  }

  // 1) 关键词自动回复（不占用 AI 额度，先跑）
  if (f.auto_rules && Array.isArray(group.auto_rules) && group.auto_rules.length && !evt.is_self) {
    for (const rule of group.auto_rules) {
      const kw = String(rule.k || '');
      if (!kw) continue;
      const hit = kw.startsWith('/') && kw.endsWith('/') && kw.length > 2
        ? new RegExp(kw.slice(1, -1)).test(text)
        : text.includes(kw);
      if (!hit) continue;
      const cooldown = Number(cfg.behavior?.group_cooldown_seconds ?? 15);   // ?? 而不是 ||：0 = 不要冷却
      if (now - Number(group.last_speak_at || 0) < cooldown) return false;
      await sleep(600 + rand(1200));
      await say(bot, gid, rule.r);
      group.last_speak_at = now;
      saveConfig();
      appendPanelLog(`[${gid}] 规则回复「${kw}」`);
      return true;
    }
  }

  // 2) 被 @ 或喊到名字时，偶尔只贴个表情（"我在"）——短消息才这么做
  if (f.auto_react && !evt.is_self && text.length <= 10) {
    const atQqs = (evt.segments || []).filter((s) => s && s.type === 'at').map((s) => String(s.data?.qq || ''));
    const called = atQqs.includes(myQQ) || (atQqs.length === 0 && atQqs.includes(tgtQQ));
    if (called && Math.random() < f.react_probability) {
      const emo = pick([76, 4, 5, 14, 21, 66, 74, 182, 201]);
      try {
        await qq(bot, 'set_msg_emoji_like', { message_id: Number(evt.message_id), emoji_id: emo, set: true });
        appendPanelLog(`[${gid}] 贴了个表情 ${emo}`);
        return true;
      } catch { return false; }
    }
  }
  return false;
}

/** 定时提醒：由 bot 的 2 秒轮询调用（内部限流到 20 秒一次） */
let lastReminderCheck = 0;
export async function tickReminders(bot) {
  if (Date.now() - lastReminderCheck < 20000) return;
  lastReminderCheck = Date.now();
  const cfg = loadConfig();
  if (featureFlags(cfg).reminders === false) return;
  const list = readJson(REMINDERS_FILE, []);
  if (!list.length) return;
  const now = Date.now();
  const due = list.filter((r) => r.at <= now && r.at > now - 3600e3);
  if (!due.length) {
    // 清掉过期太久的
    const fresh = list.filter((r) => r.at > now - 3600e3);
    if (fresh.length !== list.length) writeJson(REMINDERS_FILE, fresh);
    return;
  }
  for (const r of due) {
    const who = r.by && String(r.by) !== String(selfQQ(cfg)) ? `[at:${r.by}] ` : '';
    try {
      await bot.safeGroupSay(String(r.gid), `⏰ ${who}提醒你：${r.text}`);
    } catch (e) { logErr('提醒发送失败: ' + e.message); }
  }
  writeJson(REMINDERS_FILE, list.filter((r) => !due.includes(r)));
}

// ---------- 统计 ----------
function activeMembers(gid, days = 7) {
  try {
    const file = join(ROOT, 'data', 'logs', `${gid}.jsonl`);
    if (!existsSync(file)) return [];
    const since = Math.floor(Date.now() / 1000) - days * 86400;
    const map = new Map();
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      let r; try { r = JSON.parse(line); } catch { continue; }
      if (!r || r.t < since || !r.uid) continue;
      const key = String(r.uid);
      const cur = map.get(key) || { uid: key, name: r.name || key, count: 0 };
      cur.count++;
      if (r.name) cur.name = r.name;
      map.set(key, cur);
    }
    return [...map.values()].sort((a, b) => b.count - a.count);
  } catch { return []; }
}

export function helpExtra() {
  return [
    '—————————— 更多 QQ 玩法 ——————————',
    '撤回上一条（群里） —— 收回我刚发的那条消息',
    '撤回关键词 <群号> <关键词> —— 收回我发过的、含关键词的消息',
    '撤回消息 <消息ID> —— 按 ID 撤回（自己的随时可撤，别人的要管理员）',
    '贴 <表情ID> —— 群里回复某条消息后贴表情（如 贴 76）',
    '赞 <QQ> [次数] —— 名片点赞',
    '戳 <QQ> / 戳 <群号> <QQ> —— 戳一戳',
    '天气 <城市> —— 搜一下天气并发到群里（如 天气 北京）',
    '表情包 [群号] —— 随机发一张（需先开：功能 send_images 开）',
    '骰子 / 抽签 / 点名 [群号] —— 群内小游戏',
    '统计 [群号] [天数] —— 发言排行（读本地记录）',
    '提醒 <30分|20:30> <内容> —— 到点我在群里提醒（提醒列表 / 删提醒 <序号>）',
    '公告 <群号> / 发公告 <群号> <内容> —— 读/发群公告',
    '群文件 <群号> / 传文件 <群号> <路径> —— 群文件',
    '加规则 <关键词> => <回复> / 规则 / 删规则 <序号> —— 关键词自动回复',
    '功能 —— 查看/切换：新人欢迎、退群播报、被戳回戳、贴表情、自动回复、提醒、群管、发表情包',
    '群管（默认关）：禁言/解禁/全员禁言/踢/设管理/改名片/退群 <群号> 确认/精华/签到',
    '群成员 <群号> / 撤回消息 <消息ID>',
    '提示：群管动作需要剑灵在该群是管理员，且要先「功能 admin_actions 开」。',
    '—————————— 女儿 Agent（QQ + 浏览器 + 办公） ——————————',
    '女儿回话时会先用 Agent 跑一遍：它能自己调工具——查群记录、搜网页、看网页、**搜 B 站视频给你真链接**、开 B 站直播间、发文件、撤回、贴表情、记人、设提醒、写文档；',
    'B 站：说「给我找个 <关键词> 的视频，链接发我」→ 它搜出来把 BV 链接一条条发给你（搜不到会照实说，绝不编链接）；「打开某某的直播间」→ 直接开直播间。',
    '看图：它自己看不见图；你说「看看这张图 / 图里写了什么」→ 它把图交给视觉模型（原生多模态），再把看到的内容讲给你。',
    // 🖼 2026-10-08 爸爸："先加按群开关，只给我指定的群开"
    '🖼 自动看图（按群开关）：默认**群里有人发图她不会自己看**（只有你叫她看才看）。想让某个群自动看 → 「识图群 开 <群号>」；关掉 → 「识图群 关 <群号>」；看现状 → 「识图群」。开关存在 config.groups.<群号>.auto_vision（没设过的群跟全局 vision.auto_trigger 走）。',
    '🔒 私聊白名单：默认只有你能私聊她。想让某个群友能私聊 → 「允许私聊 <QQ> [分钟]」（不写分钟=长期）；收回 → 「取消私聊 <QQ>」；看现状 → 「私聊白名单」。'
      + '对方自己在私聊里打对你的口令锁（config.owner_secret）也能换 15 分钟临时通道（每人每天一次）——所以口令锁要记得设一个。',
    '发文件：群里说「把刚做的文档发我/发群里」，它用 qq_send_file 真发（只允许发项目目录/桌面/文档目录里的文件，且会把接口返回报给你）。',
    '电脑/办公权限开关：设置 电脑 开/关；Agent 总开关：设置 agent 开/关。',
    '接话：设置 接话 free|hot|off ／ 设置 接话概率 0.3 ／ 设置 接话上限 8 ／ 设置 接话间隔 90',
  ].join('\n');
}
