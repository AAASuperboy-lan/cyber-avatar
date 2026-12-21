// 通用工具：日志 / 时间 / 文本清理
import { existsSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const STICKER_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'stickers');

/**
 * 🖼📎 NapCat 文件引用：本地文件一律读成 base64 内联。
 *
 * 为什么必须这么做（2026-10-05 实测）：
 *   NapCat 现在跑在 Docker 容器里（Linux），**看不见 Windows 的 C 盘** ——
 *   容器里 `ls /mnt/c` 直接 No such file or directory。所以直接把 `C:\...\a.png`
 *   塞进 send_group_msg / upload_group_file，NapCat 会回
 *   `retcode=1200 识别URL失败, uri= C:\...`，图和文件一个都发不出去。
 *
 * 实测对照（都发到私聊，不打扰群）：
 *   · `C:\...\file_test.txt`            → ✗ status=failed retcode=1200「识别URL失败」
 *   · `base64://<文件内容的base64>`      → ✓ status=ok retcode=0（对方真的收到了）
 *
 * 规则：
 *   · 已经是 URI（base64:// / http(s):// / file://）→ 原样放行，不动；
 *   · 本地存在的普通文件 → 读成 `base64://...`；
 *   · 读不到 / 不是文件 / 超过 maxBytes → 原样交回去，让调用方如实报错，别硬塞爆 WebSocket。
 *
 * @param {string} p 本地绝对路径，或已经是 URI
 * @param {{maxBytes?:number}} [opts]
 * @returns {string}
 */
export function napcatFileRef(p, opts = {}) {
  const maxBytes = Number(opts.maxBytes) > 0 ? Number(opts.maxBytes) : 25 * 1024 * 1024;
  const s = String(p || '').trim();
  if (!s) return s;
  if (/^(base64:\/\/|https?:\/\/|file:\/\/)/i.test(s)) return s;
  try {
    const st = statSync(s);
    if (!st.isFile()) return s;
    if (st.size > maxBytes) return s;              // 太大：不内联，交回原样让上层如实报错
    return 'base64://' + readFileSync(s).toString('base64');
  } catch {
    return s;                                      // 读不到（本来就不是本地文件）→ 原样交回
  }
}

/**
 * 📦 给"上传文件"这条通道准备 file 参数（2026-10-11 加，爸爸："出现错误，盯着改"）。
 *
 * 现场：她给爸爸发一个 29.9MB 的 mp4，`upload_group_file` / `upload_private_file` 都回
 *   `retcode=1200 识别URL失败, uri= C:\...\tafei.mp4` —— 因为 **NapCat 跑在 WSL 的容器里，看不见 C 盘**：
 *   · 小文件（≤ cap）走 `base64://` 内联 → ✓ 实测 ok（她那条 24.5MB 的就是这么发成功的）
 *   · 大文件以前直接把 Windows 路径递过去 → ✗ 必然 1200（这就是那条 30MB 失败的原因）
 *
 * 现在大文件改走：**docker cp 进 NapCat 容器 → 用容器内路径**（实测 status=ok retcode=0 + file_id ✓）。
 * 返回 { file, cleanup, why }：
 *   · file     —— 交给 upload_* 的 file 参数
 *   · cleanup  —— 传完记得调（删掉容器里的临时文件）
 *   · why      —— 说明走的哪条路（排查/汇报用；失败时写清原因）
 *
 * @param {string} abs 本地绝对路径
 * @param {{maxBytes?:number, container?:string, copy?:Function, wslPrefix?:string}} [opts]
 *        copy 是给自测留的口子（默认走 wsl -e docker cp）
 */
export async function napcatUploadRef(abs, opts = {}) {
  const maxBytes = Number(opts.maxBytes) > 0 ? Number(opts.maxBytes) : 25 * 1024 * 1024;
  const inline = napcatFileRef(abs, { maxBytes });
  if (/^(base64:\/\/|https?:\/\/|file:\/\/)/i.test(inline)) {
    return { file: inline, cleanup: () => {}, why: '内联 base64（小文件）' };
  }
  let size = 0;
  try { size = statSync(abs).size; } catch { return { file: inline, cleanup: () => {}, why: '读不到这个文件，原样交回' }; }

  const container = String(opts.container || 'napcat');
  const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const ext = (String(abs).match(/\.[A-Za-z0-9]{1,8}$/) || ['.bin'])[0];
  const target = `/tmp/qibot_upload_${stamp}${ext}`;
  const wslPath = String(abs).replace(/^([A-Za-z]):[\\/]/, (_, d) => `/mnt/${d.toLowerCase()}/`).replace(/\\/g, '/');
  const copy = typeof opts.copy === 'function' ? opts.copy : (from, to) => {
    const r = spawnSync('wsl', ['-e', 'docker', 'cp', from, `${container}:${to}`], { encoding: 'utf8', timeout: 300000 });
    if (r.status !== 0) throw new Error(String(r.stderr || r.error?.message || 'docker cp 失败').slice(0, 200));
    return true;
  };
  const cleanup = () => {
    try { spawnSync('wsl', ['-e', 'docker', 'exec', container, 'rm', '-f', target], { encoding: 'utf8', timeout: 30000 }); } catch { /* ignore */ }
  };
  try {
    await copy(wslPath, target);
    return { file: target, cleanup, why: `拷进容器再上传（${size} 字节 > 内联上限 ${maxBytes}）` };
  } catch (e) {
    return {
      file: inline,
      cleanup: () => {},
      why: `文件 ${size} 字节超过内联上限，而且拷进容器的备用通道也没成（${e.message}）；` +
        '真要发这么大的，先让我压小一点（视频可以降码率/降分辨率）再发。',
    };
  }
}

export function nowTs() {
  return Math.floor(Date.now() / 1000);
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ==================== 写日志的"抗抢锁"追加（2026-10-17） ====================
// 事故：data\bot_err.log 里出现 4 次
//   `记录失败 EBUSY: resource busy or locked, open '...data\logs\100000002.jsonl'`
// 原因：Windows 上别的进程（杀毒扫描/索引/控制台读同一个文件）短暂以独占方式握着这个文件，
//   而 appendFileSync 是一次性 open，一撞就整条日志丢掉（记忆统计、token 账目都会少一条）。
// 现在：**退避重试**（0/8/25/70 ms），还不行就挂到内存队列里，下次写日志时先补上；
//   实在写不进去才报错——而且只报一次，别刷屏。
import { appendFileSync as _append, writeFileSync as _write } from 'node:fs';
const _pendingWrites = [];    // [{ file, line }] 上次没写进去的，下一次写日志时先补
let _lockErrReported = 0;

function _sleepSync(ms) {
  // 同步小睡（Node 主线程里也能用）：Atomics.wait 一条不共享的 SharedArrayBuffer
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
  catch { const t = Date.now(); while (Date.now() - t < ms) { /* 忙等兜底 */ } }
}

/**
 * 追加一行到日志文件，遇到 EBUSY/EPERM（文件被别的进程短暂独占）自动重试。
 * @param {string} file 目标文件
 * @param {string} line 要写的内容（自己带换行）
 * @returns {boolean} 最终是否写进去了（写不进会挂进内存队列下次再试）
 */
export function appendLineRetry(file, line) {
  // ① 先把上次没写进去的补上（保持顺序：先老后新）
  while (_pendingWrites.length) {
    const p = _pendingWrites[0];
    try { _append(p.file, p.line, 'utf8'); _pendingWrites.shift(); }
    catch { break; }
  }
  // ② 再写这一条
  const delays = [0, 8, 25, 70];
  let lastErr = null;
  for (const d of delays) {
    if (d) _sleepSync(d);
    try { _append(file, line, 'utf8'); return true; }
    catch (e) { lastErr = e; }
  }
  _pendingWrites.push({ file, line });
  if (_pendingWrites.length > 500) _pendingWrites.shift();      // 别在内存里无限堆
  const now = Date.now();
  if (now - _lockErrReported > 60000) {                          // 最多一分钟报一次
    _lockErrReported = now;
    try { console.error('写入被占用（已挂起重试）', file, lastErr && lastErr.message); } catch { /* ignore */ }
  }
  return false;
}

/** 还有多少条挂着没写进去（自测/诊断用） */
export function pendingLogWrites() { return _pendingWrites.length; }

/**
 * 整文件重写版的重试（给"读改写"那种日志用：自己的发言、任务履历…）
 * 同样会被别的进程短暂锁住 → 退避重试，最后失败就静默放弃（返回 false），绝不抛。
 */
export function writeFileRetry(file, data) {
  const delays = [0, 15, 40, 100];
  for (const d of delays) {
    if (d) _sleepSync(d);
    try { _write(file, data, 'utf8'); return true; }
    catch { /* 再试 */ }
  }
  try { console.error('写文件被占用（放弃这次）', file); } catch { /* ignore */ }
  return false;
}

// ==================== 图片消息的"彻底绕过"（爸爸 2026-09-26 晚） ====================
// 要求原话："能让她直接跳过图片吗，她一直问别人图片是什么内容。"
// 所以这里三个工具函数：识别"只有图没有话"的消息、把图标记抹掉、判断她是不是在"聊图"。
// 用途：① 只有图的消息 → 她根本不回（当没看见）；② 上下文里不出现 "[图片]"（她连"有人发图了"都不知道）；
//       ③ 万一她还是要说"这图我看不明白" → 拦掉不发。
const IMAGE_MARK_RE = /\[(?:图片|img:[^\]]*|动画表情|表情包|贴图|闪照|视频)\]/gi;
// ⚠ 不要拿带 /g 的正则去 .test()（lastIndex 会残留，第二次判断就出错）→ 判定用这两个独立的无 g 版本
const IMAGE_MARK_TEST_RE = /\[(?:图片|img:[^\]]*|动画表情|表情包|贴图|闪照|视频)\]/i;
// 这些是"不是人打的字"的标记：@人、引用、戳、QQ 表情、以及老的 [@QQ] 写法
const NON_CONTENT_MARK_RE = /\[(?:at|reply|poke|face|emoji|表情)\s*:?\s*[^\]]*\]|\[@\d+\]|\[face\d+\]/gi;

/** 把消息里的"图片类占位/自己发的图片路径"抹掉，只留人真正打的字 */
export function stripImageMarks(text) {
  return String(text ?? '')
    .replace(IMAGE_MARK_RE, ' ')
    .replace(/\[img:[^\]]*\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 是不是"只有图 / 只有图 + @ / 只有图 + 表情"这种没有任何文字内容的消息 */
export function hasImageMark(text) {
  return IMAGE_MARK_TEST_RE.test(String(text ?? ''));
}

export function isImageOnlyText(text) {
  const raw = String(text ?? '');
  if (!hasImageMark(raw)) return false;
  const core = stripImageMarks(raw)
    .replace(NON_CONTENT_MARK_RE, ' ')
    .replace(/[\s，,。.！!？?~～…、:：;；"'“”‘’（）()【】\[\]<>《》\-—_+*#|/\\]/g, '');
  return core.length === 0;
}

/**
 * 她这句话是不是在"聊那张图"（看图不明、问别人图里是什么、让别人打字说…）？
 * 只在"触发她这条消息里带图"时才用它拦人——没带图的正常聊天里出现"图"字不受影响。
 * 实测她真实说过的原话（2026-09-26 一天 40 条），这些都必须命中：
 *   「这图我没看明白，你直接说吧」「这图我认不出字来，你是发了个啥呀」
 *   「你这截图我看不着呀，直接说呗」「图里啥也没有啊」「啥图，我瞅瞅」
 *   「（图片没识别出文字，看不见内容）这是啥呀，没看明白」「又一个神秘图片……」
 */
export function imageTalkOnly(text) {
  const t = String(text ?? '')
    .replace(NON_CONTENT_MARK_RE, ' ')
    .replace(/[\s，,。.！!？?~～…、:：;；"'“”‘’（）()【】\[\]]/g, '');
  if (!t) return false;
  if (!/(图片|截图|照片|画面|发图|看图|这图|那图|啥图|神秘图|图我|图里|图呢|图没)/.test(t)) return false;
  return /(看|瞅|瞧|认|读|收|发|截|啥|什么|哪|直接|打字|说|明白|神秘|内容|没有|不见)/.test(t);
}


/**
 * 时间戳（**本地时间**）。
 * 🩸 2026-10-08 修：以前用 `new Date().toISOString()` —— 那是 **UTC**，比北京时间慢 8 小时，
 *   于是 data\bot_out.log 里写的是 `04:20`，而实际是 `12:20`。排查时对不上墙上的钟、也跟
 *   控制台面板日志（那条是本地时间）差 8 小时，非常容易把人带偏。
 */
function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function log(...args) {
  console.log(`[${stamp()}]`, ...args);
}

export function logErr(...args) {
  console.error(`[${stamp()}]`, ...args);
}

// 把 onebot 消息段数组转成可读文本
//
// 🩸 2026-10-08 真 bug（爸爸："有出错，看看问题"／"是四个 object"／夜里又说"占位符"）：
//   群里/私聊收到某些消息时，正文里会冒出字面的 **`[object Object],[object Object]`**。
//   形态一看就知道是 `String(对象数组)`——也就是**某个段的 data 里塞的不是字符串，而是对象/数组**，
//   而这里 `text += d.text` 直接把它当字符串拼了进去 ✗。
//   她（和爸爸在控制台里）看到的就是这串东西，谁也读不懂；她还会拿它当"别人发的内容"去解释。
//   现在分两种情况处理：
//     ① 能**嗅出人话**的（对象里有 text/summary/title/name/content/nickname 这些字符串字段）→ 用那句话；
//     ② 嗅不出来的 → **一个字都不拼**（宁可不显示），并且打一条一次性日志把**原始 JSON 前 300 字**记下来，
//        下次就知道是哪个段类型/哪个客户端版本在乱塞对象（这才是能根治的线索）。
const OBJ_TEXT_KEYS = ['text', 'summary', 'title', 'name', 'content', 'nickname', 'message', 'desc'];
let _oddSegmentsNoted = 0;
function textOfValue(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) return v.map(textOfValue).filter(Boolean).join(' ');
  if (typeof v === 'object') {
    for (const k of OBJ_TEXT_KEYS) {
      const s = v[k];
      if (typeof s === 'string' && s.trim()) return s.trim();
    }
    return '';
  }
  return String(v);
}
function noteOddSegment(where, seg) {
  if (_oddSegmentsNoted >= 10) return;          // 只记前 10 次，别刷屏
  _oddSegmentsNoted++;
  try {
    const raw = JSON.stringify(seg || {}).slice(0, 300);
    logErr(`⚠ 收到一段"没法当文本读"的内容（${where}）→ 已跳过，不显示 [object Object]；原始段：${raw}`);
  } catch { /* ignore */ }
}

export function segmentsToText(segments = [], lookup = null) {
  if (!Array.isArray(segments)) {
    const s = textOfValue(segments);
    if (segments && typeof segments === 'object') noteOddSegment('message 不是数组（是个对象）', segments);
    // 🩸 还有一种形状：**NapCat 直接给了一串已经烂掉的字符串**（如 "[object Object],[object Object]"）——
    //   这条分支以前原样返回，等于漏出去。现在同样清掉 + 留证。
    if (s.includes('[object Object]')) {
      noteOddSegment('message 直接是带 [object Object] 的字符串', segments);
      return s.replace(/\[object Object\]/g, '').replace(/\s+/g, ' ').trim();
    }
    return s;
  }
  let text = '';
  let odd = 0;
  for (const seg of segments) {
    if (!seg) continue;
    // 段的 type 本身不是字符串（少见但要防）：当"没类型"处理，绝不把对象拼成 [object Object]
    const t = typeof seg.type === 'string' ? seg.type : '';
    if (!t) { noteOddSegment('段的 type 不是字符串', seg); continue; }
    const d = seg.data || {};
    if (t === 'text') {
      const s = textOfValue(d.text);
      if (!s && d.text != null) { odd++; noteOddSegment('text 段的 data.text 不是字符串', seg); }
      text += s;
    }
    else if (t === 'at') text += `[@${d.qq ?? d.name ?? '?'}]`;
    // 🧾 2026-10-22 爸爸：「她好像看不到别人和自己引用的消息」——
    //   以前这里只写 `[回复123456]`（一个消息 ID），她根本不知道对方在回哪句话，答非所问就出在这。
    //   现在把引用内容一起带上：
    //     · NapCat 有时会在段里直接给被引用的原话（d.text / d.content）→ 直接用；
    //     · 只给 id 时，回调方（bot.js）会预先塞一张 mid→原话 的表进来（见 makeSegmentText 的第 3 个参数），
    //       查到就写 `[回复 张三：原话]`，查不到就老实写 `[回复 mid=… 原话未取到]`（绝不编）。
    else if (t === 'reply') {
      const rid = String(d.id ?? d.message_id ?? '');
      const inline = textOfValue(d.text ?? d.content ?? (d.message && d.message.text) ?? '');
      let quoted = inline;
      let who = String(d.sender?.card || d.sender?.nickname || d.name || '').trim();
      if (!quoted && lookup) {
        const hit = lookup(rid);
        if (hit) { quoted = String(hit.text || ''); who = who || String(hit.name || ''); }
      }
      const short = quoted.replace(/\s+/g, ' ').trim().slice(0, 80);
      text += short
        ? `[回复${who ? ' ' + who : ''}：${short}]`
        : `[回复 mid=${rid} 原话未取到]`;
    }
    else if (t === 'face') text += `[表情${d.id ?? ''}]`;
    else if (t === 'image') text += '[图片]';
    else if (t === 'record') text += '[语音]';
    else if (t === 'video') text += '[视频]';
    // 📎 文件段带名字和大小（2026-10-08）：以前只写 [文件]，她连"谁发了什么"都不知道
    else if (t === 'file') {
      const name = String(d.name || d.file_name || '').replace(/[\[\]]/g, '').trim();
      const size = Number(d.size || d.file_size || 0) || 0;
      const sizeText = size > 0 ? `(${size >= 1048576 ? (size / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(size / 1024)) + 'KB'})` : '';
      text += name ? `[文件:${name}${sizeText}]` : '[文件]';
    }
    else if (t === 'json' || t === 'rich') text += '[卡片消息]';
    else if (t === 'mface' || t === 'marketface') text += '[表情包]';     // 表情包：至少说清"是个表情包"
    else text += `[${t}]`;
  }
  // ⚠ 兜底：万一还有别处把对象拼进来了（老数据/别的路径），也别让它变成 [object Object] 露出去
  return text.replace(/\[object Object\]/g, '').replace(/\s+/g, ' ').trim();
}

// 判断是否包含 @某QQ
export function containsAt(segments, qq) {
  if (!Array.isArray(segments)) return false;
  return segments.some((s) => s && s.type === 'at' && String(s.data?.qq) === String(qq));
}

// 粗略去重：去掉首尾空白与换行压缩
export function normText(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim();
}

const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * 🧼 送进大模型的文本必须干净（2026-09-30 真事故，爸爸 10-01 报的"每日群总结不是每个群都有"）：
 *
 * 根因：聊天气泡里的 emoji 是**代理对**（两个 UTF-16 码元）。代码里到处 `text.slice(0, 80)` 截断，
 * 一旦切在 emoji 中间，就留下一个**落单的代理项**（如只剩高半边 D83D）。
 * JSON.stringify 会把它写成半截 `\uXXXX` 转义 → 服务端解析请求体直接 400：
 *   `Failed to parse the request body as JSON: messages[1].content: unexpected end of hex escape at line 1 column N`
 * （实测复现见 tools/diag_badchars.mjs：孤立高代理项 = 一模一样的报错；对照的干净文本一律 200）
 * → 那一晚 6 个群的记忆归档全部退化成"本地兜底"：① 每日群记忆里"今天的事 0 条"，日记只写了一个群。
 *
 * 所以：**凡是用户/群友说的话**，进 `messages` 之前都要过一遍这里。
 * ⚠ 只清"落单的那半个"，**成对的 emoji 一个都不动**（两个正则都带了前后半个的排除条件）。
 * 顺带清掉非法控制字符（保留换行/制表）。
 */
export function sanitizeLlmText(s) {
  return String(s ?? '')
    .replace(LONE_SURROGATE_RE, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

/**
 * 按**码点**安全截断：绝不停在代理对中间（emoji 要么整个留下，要么整个不要）。
 * 替代所有 `String(x).slice(0, n)`：那是这次事故的直接来源。
 */
export function clipText(s, max = 80, tail = '') {
  const str = sanitizeLlmText(s);
  const n = Math.max(0, Number(max) || 0);
  if (str.length <= n) return str;
  let cut = str.slice(0, n);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);   // 尾巴上是"半个 emoji" → 丢掉
  return cut + tail;
}

// 关键词命中检查（任意一个词命中即 true）
export function hitsAny(text, patterns) {
  const t = String(text ?? '').toLowerCase();
  return patterns.some((p) => t.includes(p.toLowerCase()));
}

// ---- 富文本：把带内联标记的回复转成 OneBot 消息段数组 ----
// 支持：[face:编号] 经典QQ表情  [img:文件名或URL] 发图  [at:QQ] @某人  [poke:QQ] 戳一戳  [reply:消息ID] 引用回复
// 🩸 2026-10-08 爸爸："怎么一直输出占位符啊？" —— 实锤在这里：
//   她学着群里人的写法发 `[表情14]`（中文、没冒号），而这里**只认带半角冒号的 [face:14]** →
//   其余的写法（无冒号 / 中文冒号 / 全角括号 / 全角数字 / emoji:）全都"原样当文本发出去"，
//   于是 QQ 里就显示成一串字面的占位符（`[face14]`、`[表情14]`…）。
//   修法：① 先把全角数字/字母/冒号/方括号归一成半角；② 标记里**冒号可省**，并认中文「表情」和 emoji。
const MARK_ALIAS = { face: 'face', emoji: 'face', '表情': 'face', img: 'img', at: 'at', poke: 'poke', reply: 'reply' };

export function richToMessage(text, opts = {}) {
  // 🚫 2026-10-09 爸爸："禁止她发表情吧"（他累了，不想再看见表情相关的幺蛾子）。
  //   默认**不认** QQ 表情标记：`[face:14]` / `[表情14]` / `[face14]` 一律**丢掉** ——
  //   既不变成真表情发出去，也绝不原样当文本发出去（那正是"占位符"的来源之一）。
  //   要恢复：传 `{ allowFace: true }`（出口会把 behavior.allow_face=true 传进来）。
  const allowFace = opts.allowFace === true;
  let str = String(text ?? '');
  // 全角 → 半角（０-９ Ａ-Ｚ ａ-ｚ ：［］ 的码位都正好差 0xFEE0）
  str = str.replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A\uFF1A\uFF3B\uFF3D]/g,
    (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  // 🩸 上线前最后一道兜底：谁把对象拼进了她要发的话里，都不许把 `[object Object]` 发到 QQ
  //   （2026-10-08 那个 `[object Object],[object Object]` 事故的另一半保险）
  str = str.replace(/\[object Object\]/g, '');
  const marker = /\[(face|emoji|表情|img|at|poke|reply)\s*[:：]?\s*([^\]]*?)\s*\]/gi;
  const pokes = [];
  const dropped = [];       // 形式像标记但不合法的 → 丢掉（不再原样发出去当"占位符"）
  if (!marker.test(str)) return { kind: 'text', text: str, pokes, dropped };
  marker.lastIndex = 0;
  const segments = [];
  let last = 0;
  let m;
  while ((m = marker.exec(str)) !== null) {
    const plain = str.slice(last, m.index);
    if (plain) segments.push({ type: 'text', data: { text: plain } });
    const kind = MARK_ALIAS[String(m[1]).toLowerCase()] || String(m[1]).toLowerCase();
    const ref = m[2].trim();
    if (kind === 'face') {
      if (allowFace && /^\d{1,3}$/.test(ref)) segments.push({ type: 'face', data: { id: Number(ref) } });
      else dropped.push(m[0]);          // 🚫 表情已停用 → 丢掉（不再发 QQ 表情）
    } else if (kind === 'img' && ref) {
      const local = join(STICKER_DIR, ref);
      const isUrl = /^(https?:|file:)/i.test(ref);
      const isAbs = /^[A-Za-z]:[\\/]/.test(ref);
      if (existsSync(local) || isUrl || isAbs) {
        const file = existsSync(local) ? local : ref;
        segments.push({ type: 'image', data: { file: napcatFileRef(file) } });   // 🖼 本地表情包 → base64（NapCat 在容器里看不见 C 盘）
      } else {
        // 本地没这个文件、也不是链接 → **不发图**。
        // 🩸 2026-10-08：以前这里把 `[img:xxx]` 原样当文本发出去 → QQ 里就是一条占位符文字。
        //   现在**直接丢掉**（宁可少发一张图，也不让群里出现一串 [img:...]）。
        dropped.push(m[0]);
      }
    } else if (kind === 'at' && /^\d{5,}$/.test(ref)) {
      segments.push({ type: 'at', data: { qq: ref } });
    } else if (kind === 'poke' && /^\d{5,}$/.test(ref)) {
      pokes.push(ref);
    } else if (kind === 'reply' && /^\d{1,20}$/.test(ref)) {
      segments.push({ type: 'reply', data: { id: ref } });
    } else {
      // 形式像我们的标记、但内容不合法的（比如 [face:abc]、[at:12]）→ **丢掉**，绝不原样发。
      // 这就是爸爸看到的"占位符"的另一半来源（原来这里是"当普通文本"发出去的）。
      dropped.push(m[0]);
    }
    last = marker.lastIndex;
  }
  const tail = str.slice(last);
  if (tail) segments.push({ type: 'text', data: { text: tail } });
  return { kind: 'array', segments, pokes, dropped };
}

// 把消息（字符串或段数组）渲染成可读文本（供日志/模拟器）
export function messageToReadable(message) {
  if (Array.isArray(message)) return segmentsToText(message);
  return String(message ?? '');
}

// ─────────────────────────────────────────────────────────────────────────────
// 🩸 2026-10-09「[object Object] 真的发进了群」事故的两件工具（放在这里 = 纯函数、可自测）
//   当天实况：她带 [@某人]/[表情14] 标记的回复在群里显示成
//   `[object Object],[object Object],[object Object]`（爸爸："你为什么一直在输出占位符"）。
//   根因不是标记解析，是**段数组被当成文本**传进了发送层（split_reply 里 `String(数组)`）。
// ─────────────────────────────────────────────────────────────────────────────
export const OBJ_OBJECT = '[object Object]';

/**
 * 🚫 把要发出去的段里的 QQ 表情段整个摘掉（出口兜底 · 2026-10-09 爸爸："禁止她发表情"）。
 * 任何直接拼段发消息的路径（工具、群发、图片腿…）都会经过出口，这一层保证表情一个都出不去。
 */
export function dropFaceSegments(message) {
  if (!Array.isArray(message)) return message;
  const kept = message.filter((s) => !(s && (s.type === 'face' || s.type === 'face_')));
  return kept.length === message.length ? message : kept;
}

/**
 * 擦掉要发出去的内容里的 `[object Object]`，并留证到 bot_err.log。
 * 字符串 / OneBot 段数组都支持；其余类型原样返回。
 * 这是最后一道网：宁可少几个字，也绝不让群里看到占位符。
 */
export function scrubObjObject(message, where = '发送') {
  if (typeof message === 'string') {
    if (!message.includes(OBJ_OBJECT)) return message;
    logErr(`🩸 拦住占位符（${where}）：要发的文本里含 [object Object] → 已擦掉。原文：${message.slice(0, 200)}`);
    return message.split(OBJ_OBJECT).join('').replace(/[ \t]{2,}/g, ' ').trim();
  }
  if (Array.isArray(message)) {
    let hit = null;
    const out = message.map((s) => {
      const t = s && s.data && s.data.text;
      if (typeof t === 'string' && t.includes(OBJ_OBJECT)) {
        hit = t;
        return { ...s, data: { ...s.data, text: t.split(OBJ_OBJECT).join('') } };
      }
      return s;
    });
    if (hit) logErr(`🩸 拦住占位符（${where}）：要发的段里含 [object Object] → 已擦掉。原文：${String(hit).slice(0, 200)}`);
    return out;
  }
  return message;
}

/**
 * 这条回复里到底有没有"人真正说的话"？（发送层据此决定要不要发一条文字）
 *   · 纯文字（richToMessage 返回 kind:'text'）→ 看正文有没有非空白字符；
 *   · 带标记（kind:'array'）→ 只有 text 段里的非空白才算；**纯 [poke:] / 纯图 / 纯 [at:] 不算**。
 * ⚠ 调用方拿这个判断时，正文必须传**字符串**（cleanReply），绝不能把段数组当文本往下传。
 */
export function replyHasWords(rich, cleanReply) {
  if (!rich || rich.kind === 'text') return String(cleanReply ?? '').trim() !== '';
  return (Array.isArray(rich.segments) ? rich.segments : []).some(
    (s) => s && s.type === 'text' && String((s.data || {}).text || '').trim() !== '',
  );
}
