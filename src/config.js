// 配置读写：config.json（含各群状态），启动时可被 env 覆盖
//
// ⚠ 2026-09-26 真事故（重启电脑之后起不来，爸爸报的："重启电脑后无法启动女儿"）：
//   断电/强制关机时 NTFS 只落盘了元数据、没落盘数据页 → **config.json 变成了 38KB 的纯 NUL（全 0 字节）**，
//   status.json 同样被清零。loadConfig() 里的 JSON.parse 直接抛 SyntaxError（src/index.js:27），
//   她连启动都启动不了（控制台点多少次都是秒退）。
//   两处加固：
//     ① saveConfig 走 tmp → **fsync 落盘** → 备份 config.json.bak → rename（断电也不会再写出一个"零字节配置"）；
//     ② loadConfig 读到坏配置（空/全 NUL/不是 JSON）时，自动回落到 config.json.bak，
//        并把坏文件另存为 config.json.broken-<时间> 让大家看得见；两个都坏才报错（错误信息写清楚怎么救）。
import { readFileSync, writeFileSync, renameSync, existsSync, openSync, fsyncSync, closeSync, copyFileSync, statSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { log, logErr } from './utils.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = process.env.CYBER_AVATAR_CONFIG || join(ROOT, 'config.json');
const BAK_PATH = CONFIG_PATH + '.bak';
const DEFAULT_PATH = join(ROOT, 'config.example.json');

// 把文件内容真正刷到盘上（断电也不会剩个空壳）
function flushToDisk(p) {
  let fd = -1;
  try {
    fd = openSync(p, 'r+');
    fsyncSync(fd);
  } catch { /* 尽力而为 */ } finally {
    if (fd !== -1) { try { closeSync(fd); } catch { } }
  }
}

function looksZeroed(text) {
  return text.length > 0 && !text.replace(/[\u0000\s]/g, '').length;
}

// 读一份配置；坏了返回 { err }，不抛
function tryRead(p) {
  if (!existsSync(p)) return { err: '不存在' };
  let text = '';
  try { text = readFileSync(p, 'utf8'); } catch (e) { return { err: '读不动：' + e.message }; }
  if (!text.trim()) return { err: '空文件（0 字节或有内容的长度=0）' };
  if (looksZeroed(text)) return { err: `被清零了（${text.length} 字节全是 0/NUL，典型的断电/强制关机后遗症）` };
  try {
    const json = parse(text);
    if (!json || typeof json !== 'object') return { err: '不是 JSON 对象' };
    return { json };
  } catch (e) {
    return { err: 'JSON 格式坏了：' + e.message };
  }
}

function deepMerge(base, over) {
  if (Array.isArray(over)) return over;
  if (over && typeof over === 'object') {
    const out = { ...(base && typeof base === 'object' ? base : {}) };
    for (const k of Object.keys(over)) {
      out[k] = deepMerge(base?.[k], over[k]);
    }
    return out;
  }
  return over;
}

const stripBom = (s) => s.replace(/^\uFEFF/, '');
const parse = (s) => JSON.parse(stripBom(s));

let cache = null;

export function configPath() {
  return CONFIG_PATH;
}

export function loadConfig() {
  if (cache) return cache;
  const defaults = existsSync(DEFAULT_PATH)
    ? parse(readFileSync(DEFAULT_PATH, 'utf8'))
    : {};

  const main = tryRead(CONFIG_PATH);
  let user = main.json;
  if (main.err) {
    // 主配置坏了：先留证（把坏文件另存一份），再吃备份，最后才报错
    const brokenCopy = CONFIG_PATH + '.broken-' + new Date().toISOString().replace(/[:.]/g, '-');
    if (existsSync(CONFIG_PATH)) {
      try { copyFileSync(CONFIG_PATH, brokenCopy); } catch { }
    }
    logErr(`⚠ config.json 不可用（${main.err}）→ 已留证 ${brokenCopy}`);
    const bak = tryRead(BAK_PATH);
    if (bak.json) {
      logErr(`⚠ 已自动改用备份 config.json.bak（设置没丢；想彻底修好就把 .bak 覆盖回 config.json 再重启）`);
      user = bak.json;
    } else {
      // 备份也坏了：给一句人能看懂的话，别只甩 SyntaxError
      throw new Error(
        `config.json 读不出来（${main.err}），备份 config.json.bak 也不可用（${bak.err}）。\n` +
        `  救命办法：\n` +
        `   1) 运行  node tools/restore_config.mjs            # 从项目里的历史副本挑一份好的\n` +
        `   2) 加 --write 真的写回去：node tools/restore_config.mjs --write\n` +
        `   3) 或者手动把 config.example.json 复制成 config.json 再填 owner_qq / target_qq / master_qq\n` +
        `  坏文件已留证：${brokenCopy}`
      );
    }
  }
  cache = deepMerge(defaults, user);

  // env 覆盖（关键字段方便部署/测试）
  if (process.env.DEEPSEEK_API_KEY) cache.deepseek.api_key = process.env.DEEPSEEK_API_KEY;
  if (process.env.OWNER_QQ) cache.owner_qq = process.env.OWNER_QQ;
  if (process.env.TARGET_QQ) cache.target_qq = process.env.TARGET_QQ;
  if (process.env.NAPCAT_WS_URL) cache.napcat.ws_url = process.env.NAPCAT_WS_URL;
  if (process.env.NAPCAT_TOKEN) cache.napcat.access_token = process.env.NAPCAT_TOKEN;
  return cache;
}

// 本进程最近一次 saveConfig 写进去的内容指纹。
// 用途：tickPanel 每 2 秒盯 config.json 有没有被外部改动（手动编辑/别的程序），
// 但**自己刚保存的那一次不算**——2026-10-01 真事故：自己写的算成"外部改动"→ 重载 → 又写 → 每 2 秒循环，
// 面板「接管/下班」永远写不进去、日志每 2 秒刷一行（见 bot.js watchConfigFile 的注释）。
// ⚠ 用"内容指纹"而不是 mtime：NTFS 的 mtime 只有毫秒精度，自己保存完紧接着的一次外部写
//   可能落在同一毫秒里 → 只看时间会误判成"自己写的"，改动就永远读不进来。
let lastOwnSaveMtime = 0;
let lastSavedHash = '';

function hashOf(s) {
  return createHash('sha1').update(String(s)).digest('hex');
}

/**
 * 磁盘上的 config.json 的内容指纹（没读到就返回 ''）。
 *
 * 为什么按**内容**判"有没有被外部改"，而不是按 mtime：Windows 的时间戳粒度粗
 * （同一 ~15ms 内的两次写可能拿到同一个 mtime）——真事故里"自己保存完紧接着外部改一次"
 * 就被漏判成"没变"，改动永远读不进来。内容指纹没有这个问题。
 */
export function configFingerprint() {
  try { return hashOf(readFileSync(CONFIG_PATH, 'utf8')); } catch { return ''; }
}

/** 这个指纹是不是**本进程自己刚写的那一份**（内容一模一样 → 不算外部改动） */
export function isOwnConfigFingerprint(fp) {
  return !!lastSavedHash && String(fp || '') === lastSavedHash;
}

/**
 * 磁盘上的 config.json 是不是**本进程自己刚写的那一份**（兼容老签名：传 mtime 也行，
 * 拿得到内容时一律以内容为准）。见 configFingerprint 的注释。
 * @param {number} [mtimeMs]
 */
export function isOwnConfigWrite(mtimeMs) {
  const fp = configFingerprint();
  if (fp) return isOwnConfigFingerprint(fp);
  const m = Number(mtimeMs) || 0;
  return m > 0 && Math.abs(m - lastOwnSaveMtime) < 2;
}

/**
 * 💾 保存配置。
 *
 * 🩸 2026-10-08 真事故（不是第一次了）：`renameSync(tmp, config.json)` 在 Windows 上会
 *   **EPERM: operation not permitted** —— 只要有别的程序正占着 config.json（Windows 搜索索引、
 *   杀软扫描、记事本/编辑器打开着……），原子替换就被拒。而这行异常会**一路往上抛到"发消息"那里**，
 *   表现是：她明明生成好了回复，却整条发不出去，日志里只留一句
 *   `发送失败：EPERM ... config.json.tmp -> config.json`（9/25、10/5、10/6、10/7、10/8 都犯过）。
 *
 * 现在：① 先重试几次（占着文件的通常是瞬间行为，很快会松手）；
 *      ② 还不行就退化成**直接覆盖写**（不是原子，但内容不丢；宁可丢"原子性"也不能丢消息）；
 *      ③ 两条都不成，才抛出——并且把原因说清楚（带上 .tmp 留证路径）。
 */
export function saveConfig() {
  const cfg = loadConfig();
  const tmp = CONFIG_PATH + '.tmp';
  const text = JSON.stringify(cfg, null, 2);
  // 先写临时文件 + fsync：断电顶多丢掉这一次改动，不会把 config.json 写成一堆 0
  writeFileSync(tmp, text, 'utf8');
  flushToDisk(tmp);
  // 留一份上一版好配置当备份（loadConfig 坏配置时会吃它）
  try {
    if (existsSync(CONFIG_PATH)) copyFileSync(CONFIG_PATH, BAK_PATH);
  } catch { }

  let renamed = false;
  let lastErr = null;
  for (let attempt = 0; attempt < 5 && !renamed; attempt++) {
    try {
      renameSync(tmp, CONFIG_PATH);
      renamed = true;
    } catch (e) {
      lastErr = e;
      // 忙等 30/60/120/240ms：占着文件的多半是索引/扫描这类瞬时动作
      const waitMs = 30 * (1 << attempt);
      const end = Date.now() + waitMs;
      while (Date.now() < end) { /* 同步小睡：saveConfig 是同步 API，调用方遍布全项目 */ }
    }
  }
  if (!renamed) {
    // 退路：直接覆盖写（丢原子性，不丢内容）
    try {
      writeFileSync(CONFIG_PATH, text, 'utf8');
      flushToDisk(CONFIG_PATH);
      logErr(`⚠ config.json 原子替换被拒 5 次（${lastErr && lastErr.code ? lastErr.code : '?'}），已退化成直接覆盖写；改动的设置没丢。留证：${tmp}`);
      try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
    } catch (e2) {
      // 两条路都断了：这次改动没落盘 → 说清楚原因，并保留 .tmp 供人工恢复
      const err = new Error(`config.json 写不进去（原子替换：${lastErr && lastErr.message}；直接覆盖：${e2.message}）。本次改动没保存；留证文件：${tmp}`);
      err.code = lastErr && lastErr.code ? lastErr.code : e2.code;
      throw err;
    }
  }
  flushToDisk(CONFIG_PATH);
  lastSavedHash = hashOf(text);
  try { lastOwnSaveMtime = statSync(CONFIG_PATH).mtimeMs; } catch { lastOwnSaveMtime = 0; }
  return cfg;
}

// ---- 群状态辅助 ----
export function ensureGroup(cfg, groupId) {
  if (!cfg.groups[groupId]) {
    cfg.groups[groupId] = {
      allowed: false,
      nickname: '',
      target_card: '',      // 大号（被模仿者）在这个群显示的名字，NapCat 自动刷（"爸爸在这个群叫什么"用这个，别猜）
      outed: false,
      rules_text: '',
      rules_digest: '',
      last_speak_at: 0,
      self_msg_ids: [],
    };
  }
  return cfg.groups[groupId];
}

/**
 * 群内“被模仿对象”的昵称（小号模式 = 大号在该群的昵称；主号模式 = 你自己）
 *
 * ⚠ 2026-10-01 搞清楚这个字段到底是谁的（爸爸问："群管理里我的昵称是我的还是她的？都已经用号认人了
 *   为什么还有这个设置？"）：它是**她在那个群里被喊的名字**（别名）——因为小号在模仿大号，
 *   历史上填的是大号在该群的群名片。它**不是**爸爸账号的昵称，也不该被当成"爸爸叫什么"（那是
 *   groups.<群号>.target_card，NapCat 自动拿）。
 *   认人（按 QQ 号）解决"这个人是谁"；这个名字列表解决"没 @ 但喊名字时，喊的是不是我"。
 */
export function groupNickname(cfg, groupId) {
  const g = cfg.groups[groupId];
  return (g && g.nickname) || cfg.target_nickname_default || cfg.owner_nickname_default || '我';
}

/**
 * 她在某个群里**能被叫到的所有名字**（2026-10-01 加，修"她认不出自己"）：
 *   ① 她自己的名字（spirit_name，例如「女儿」）——这是她的本名，永远算；
 *   ② 她账号在这个群的群名片（NapCat 自动刷的 self_nickname）；
 *   ③ 配置里填的别名（groups.<群号>.nickname，可能是老名字/大号的名字）。
 * 只要有人喊这里面任何一个，就算在叫她 —— 不依赖某一个字段填得对不对。
 */
export function ownNames(cfg, groupId, opts = {}) {
  const out = [];
  const push = (s) => {
    const v = String(s || '').trim();
    if (!v || v === '我') return;
    for (const one of v.split(/[、,，;；|\s]+/)) {
      const t = one.trim();
      if (t && !out.includes(t)) out.push(t);
    }
  };
  push(spiritName(cfg));
  const g = cfg.groups && cfg.groups[groupId];
  if (g) {
    push(g.self_nickname);
    push(g.nickname);
    if (opts.includeDefaultAlias) { push(cfg.target_nickname_default); push(cfg.owner_nickname_default); }
  }
  return out;
}

/**
 * "喊到就算在叫我"的全部名字：她自己的名字／群名片／别名。
 *
 * 🩸 2026-10-15 修（爸爸："她老是认错人"）：这里原来**额外把大号（被模仿者=爸爸）在该群的群名片
 *   `groups.<群号>.target_card` 也塞进"在叫她"的表**（老逻辑的理由是"小号在模仿大号，喊大号的名字
 *   她也可以应一声"）。实测这正是认错人的一条链路：
 *     · 群 100000002 里爸爸的群名片是「A」，于是「A」变成她的叫名 —— `bot_out.log` 自己打的就是
 *       `也没喊到她的名字「女儿、A」`：爸爸的名字一出现，她就当在叫自己，以爸爸的名字出面说话；
 *     · 爸爸在 12 个群里有 7 个不同的群名片、群昵称还天天改 → 用会变的名字当身份键必然认错人。
 *   现在**不再把 target_card 算成她的叫名**：那名字是爸爸的，不是她的。她把爸爸的号 @ 出去、
 *   或者喊「女儿」/她自己的群名片，才算在叫她；认号不认名字。
 *   注：两人真的同名时（`nickname === target_card`）不影响她 —— 那个名字已经在 `ownNames()`
 *   里经由 `g.nickname` 进来了，所以同名群她照样听得见（只是不再靠"爸爸的名字"这条口子）。
 */
export function callNames(cfg, groupId) {
  return ownNames(cfg, groupId);
}

export function isAllowed(cfg, groupId) {
  const g = cfg.groups[groupId];
  return !!(g && g.allowed);
}

// 登录 NapCat 的账号（剑灵实际发言的账号 = self；小号模式里是“小号”）
export function selfQQ(cfg) {
  // napcat 可能整个字段都没有（离线自测的配置就是这样）→ 别抛，兜到 owner_qq
  return (cfg.napcat && cfg.napcat.self_id) || cfg.owner_qq;
}

// 被模仿对象账号（小号模式 = 大号；主号模式 = 自己）
export function targetQQ(cfg) {
  return cfg.target_qq || cfg.owner_qq;
}

// 爸爸账号（认父：真正能下命令的那个人；默认=被模仿对象=大号）
export function masterQQ(cfg) {
  return cfg.master_qq || targetQQ(cfg);
}

// 剑灵自己的名字（空 = 还没取名，启动时会让它自己取一个）
export function spiritName(cfg) {
  return String((cfg || loadConfig()).spirit_name || '').trim();
}

// 群聊命令模式口令
export function commandPhrases(cfg) {
  const c = cfg.command_mode || {};
  return { on: c.enable_phrase || '开工', off: c.disable_phrase || '收工' };
}

// 是否小号模式（遥控账号 ≠ 模仿对象账号）
export function isAvatarSurrogate(cfg) {
  return !!(cfg.target_qq && cfg.target_qq !== cfg.owner_qq);
}

export function resetCache() {
  cache = null;
}
