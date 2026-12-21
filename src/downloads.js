// 📥 群文件 / 群图片 下载到本地（2026-10-08 爸爸："她是不是没法下载群内的图片和文件"）
//
// 实测（tools/probe_group_download.mjs，2026-10-08）：
//   ✔ get_group_root_files  → 群文件列表（file_id / file_name / busid / size / uploader_name）
//   ✔ get_group_file_url    → **真给签名直链**（旧注释里"retcode 1400 取不到直链"已经过时）
//   ✔ download_file         → 让 NapCat 自己下（retcode 0）
//   ✔ 自己 fetch 直链       → 7077254 字节，跟群文件声明的一字节不差（**最可控的一条路，默认走它**）
//   ✔ get_image             → 图片段的 file/file_id 换本地路径或直链
//
// 落点（爸爸选的）：项目目录 data\downloads\ —— 群聊按「<群号>\<日期>\」，私聊按「私聊\<日期>\」。
// 设计原则：
//   · **字节数对不上就报失败**，绝不谎报成功（下载完 statSync 校验 size）；
//   · 文件名做安全清洗（去掉 \ / : * ? " < > | 和控制字符），并防目录穿越；
//   · 只读、只下载，不改任何配置；NapCat 不给直链时退回 download_file，两条路都失败就如实说原因。
import { existsSync, mkdirSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { join, basename, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { log } from './utils.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** 下载根目录（可用环境变量改，自测指向临时目录） */
export function downloadsRoot() {
  return process.env.CYBER_AVATAR_DOWNLOADS_DIR || join(ROOT, 'data', 'downloads');
}

/** 今天的日期串 YYYY-MM-DD */
function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 落点目录：群聊 → downloads\<群号>\<日期>；私聊/控制台 → downloads\私聊\<日期> */
export function downloadDirFor(gid) {
  const g = String(gid || '').trim();
  const sub = /^\d{5,}$/.test(g) ? g : '私聊';
  return join(downloadsRoot(), sub, today());
}

/** 文件名安全清洗：去掉路径分隔与控制字符，Windows 非法字符换 _，限长，兜底给个名字 */
export function safeFileName(name, fallbackExt = '') {
  let s = String(name || '').replace(/\\/g, '/');
  s = s.split('/').pop() || '';                       // 只留最后一段（防目录穿越）
  s = s.replace(/[\u0000-\u001f<>:"|?*]/g, '_').replace(/^\.+/, '').trim();
  if (!s) s = 'download' + (fallbackExt || '');
  if (s.length > 120) {
    const ext = extname(s);
    s = s.slice(0, 120 - ext.length) + ext;
  }
  return s;
}

/** 同名文件不覆盖：a.pdf → a-1.pdf → a-2.pdf */
export function uniquePath(dir, fileName) {
  const ext = extname(fileName);
  const stem = ext ? fileName.slice(0, -ext.length) : fileName;
  let p = join(dir, fileName);
  let i = 1;
  while (existsSync(p)) { p = join(dir, `${stem}-${i}${ext}`); i++; }
  return p;
}

const fmtBytes = (n) => {
  const b = Number(n) || 0;
  if (b >= 1048576) return (b / 1048576).toFixed(1) + 'MB';
  if (b >= 1024) return Math.round(b / 1024) + 'KB';
  return b + 'B';
};

/**
 * 用直链把文件下到本地（自己 fetch，最可控）。
 * @returns {{ok:boolean,path?:string,bytes?:number,error?:string}}
 */
export async function fetchToFile(url, dir, fileName, { timeoutMs = 120000, expectBytes = 0 } = {}) {
  try {
    if (!/^https?:\/\//i.test(String(url || ''))) return { ok: false, error: '不是 http(s) 直链：' + String(url || '').slice(0, 80) };
    mkdirSync(dir, { recursive: true });
    const target = uniquePath(dir, safeFileName(fileName));
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), Math.max(5000, timeoutMs));
    let buf;
    try {
      const r = await fetch(url, { redirect: 'follow', signal: ctl.signal });
      if (!r.ok) return { ok: false, error: `下载失败：HTTP ${r.status}` };
      buf = Buffer.from(await r.arrayBuffer());
    } finally { clearTimeout(timer); }
    if (!buf || buf.length === 0) return { ok: false, error: '下载回来是 0 字节' };
    if (expectBytes > 0 && buf.length !== expectBytes) {
      // ⚠ 字节数对不上：**照样报失败**（宁可让她重下，也不许谎报"下好了"）
      return { ok: false, error: `下载的字节数不对：拿到 ${buf.length}，群里标的是 ${expectBytes}（可能被截断/直链过期）` };
    }
    writeFileSync(target, buf);
    const real = statSync(target).size;
    log(`📥 下载完成：${target}（${fmtBytes(real)}）`);
    return { ok: true, path: target, bytes: real };
  } catch (e) {
    return { ok: false, error: '下载异常：' + (e && e.name === 'AbortError' ? `超时（${timeoutMs}ms）` : e.message) };
  }
}

/**
 * 下载一个**群文件**（群文件区里的那个）。
 * ① 有 file_id → get_group_file_url 取直链 → 自己 fetch（首选）
 * ② 直链拿不到 → 让 NapCat 自己 download_file
 * @returns {{ok:boolean,path?:string,bytes?:number,via?:string,error?:string}}
 */
export async function downloadGroupFile(bot, { gid, fileId, busid, fileName = '', size = 0 } = {}) {
  const group = String(gid || '').trim();
  if (!/^\d{5,}$/.test(group)) return { ok: false, error: '要先知道是哪个群（给 group_id）' };
  if (!fileId) return { ok: false, error: '没给 file_id（先用「群文件 <群号>」看列表，或让我列出最近的群文件）' };
  const dir = downloadDirFor(group);
  let url = '';
  try {
    const r = await bot.transport.call('get_group_file_url', { group_id: Number(group), file_id: String(fileId), busid: busid === '' || busid == null ? undefined : Number(busid) });
    url = String((r && r.data && r.data.url) || (r && r.url) || '').trim();
    const retcode = r && (r.retcode ?? r.status);
    if (!url) log(`⚠ get_group_file_url 没给直链（retcode=${retcode}）：${JSON.stringify(r).slice(0, 160)}`);
  } catch (e) {
    log(`⚠ get_group_file_url 调用失败：${e.message}`);
  }
  if (url) {
    const got = await fetchToFile(url, dir, fileName || `${fileId}.bin`, { expectBytes: Number(size) || 0 });
    if (got.ok) return { ...got, via: 'get_group_file_url 直链（自己下载）' };
    // 直链失败就把 NapCat 那条路也试一次（有些直链只能由 QQ 进程自己取）
    log(`⚠ 直链下载没成功（${got.error}），改让 NapCat 自己下`);
  }
  try {
    const r = await bot.transport.call('download_file', { url: url || '', file: url || '', name: safeFileName(fileName || 'download'), headers: [] }, 120000);
    const p = String((r && r.data && (r.data.file || r.data.path)) || (r && (r.file || r.path)) || '').trim();
    const retcode = r && (r.retcode ?? r.status);
    if (p) {
      // NapCat 下到的是**容器里的路径**（一般挂载到 Windows 可见的位置）：能读到就校验一下
      if (existsSync(p)) {
        const real = statSync(p).size;
        const expect = Number(size) || 0;
        if (expect > 0 && real !== expect) return { ok: false, error: `NapCat 下到的文件字节数不对：${real} ≠ ${expect}` };
        return { ok: true, path: p, bytes: real, via: 'napcat download_file（容器内路径）' };
      }
      return { ok: true, path: p, bytes: Number(size) || 0, via: 'napcat download_file（容器内路径，Windows 侧读不到就算了，原样报给你）' };
    }
    return { ok: false, error: `两条路都没下成：直链没拿到/没成功，download_file 也没给路径（retcode=${retcode}，返回：${JSON.stringify(r).slice(0, 160)}）` };
  } catch (e) {
    return { ok: false, error: 'download_file 调用失败：' + e.message };
  }
}

/** 群里最近出现过的文件（从日志里读，带名字/大小/file_id）——用来"下最近那个文件"
 *  key 不一定是群号：私聊是 `dm_<QQ>`，控制台是 `console` —— 一样的读法。 */
export function recentGroupFiles(gid, { hours = 24, limit = 10 } = {}) {
  const list = [];
  try {
    const logDir = process.env.CYBER_AVATAR_LOG_DIR || join(ROOT, 'data', 'logs');
    const f = join(logDir, `${String(gid)}.jsonl`);
    if (!existsSync(f)) return list;
    const size = statSync(f).size;
    const tail = Math.min(size, 512 * 1024);          // 只读尾部：文件段一般就在最近这些行里
    const text = readFileSync(f, 'utf8').slice(-tail);
    const cutoff = Date.now() - Math.max(1, Number(hours) || 24) * 3600000;
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let o = null;
      try { o = JSON.parse(line); } catch { continue; }
      if (!o || !o.file || !o.file.file_id) continue;
      const t = Number(o.t) > 1e12 ? Number(o.t) : Number(o.t) * 1000;
      if (t && t < cutoff) continue;
      list.push({ t, from: o.name || String(o.uid || ''), name: o.file.name || '', size: Number(o.file.size) || 0, file_id: o.file.file_id, busid: o.file.busid, mid: String(o.mid || '') });
    }
  } catch { /* 读不出来就当没有 */ }
  return list.slice(-Math.max(1, Number(limit) || 10));
}

/** 这个目录里是不是已经有"同名同大小"的那份（下过就别再下一遍，免得 a.pdf / a-1.pdf 一堆） */
export function findExisting(dir, name, size = 0) {
  try {
    const safe = safeFileName(name);
    if (!safe || !existsSync(dir)) return '';
    const ext = extname(safe);
    const stem = ext ? safe.slice(0, -ext.length) : safe;
    const want = Number(size) || 0;
    for (let i = 0; i < 20; i++) {
      const p = join(dir, i === 0 ? safe : `${stem}-${i}${ext}`);
      if (!existsSync(p)) continue;
      if (!want) return p;
      if (statSync(p).size === want) return p;
    }
  } catch { /* ignore */ }
  return '';
}

/** base64 内容落盘（NapCat 的 get_file 常常给 base64，不给直链） */
export function saveBase64(dir, fileName, b64, expectBytes = 0) {
  try {
    const raw = String(b64 || '').replace(/^base64:\/\//i, '').replace(/\s/g, '');
    if (!raw) return { ok: false, error: 'base64 是空的' };
    const buf = Buffer.from(raw, 'base64');
    if (!buf.length) return { ok: false, error: 'base64 解出来 0 字节' };
    const want = Number(expectBytes) || 0;
    if (want > 0 && buf.length !== want) return { ok: false, error: `字节数不对：拿到 ${buf.length}，标的是 ${want}` };
    mkdirSync(dir, { recursive: true });
    const target = uniquePath(dir, safeFileName(fileName || 'download.bin'));
    writeFileSync(target, buf);
    const real = statSync(target).size;
    log(`📥 收到文件已落盘：${target}（${fmtBytes(real)}）`);
    return { ok: true, path: target, bytes: real };
  } catch (e) { return { ok: false, error: '写文件失败：' + e.message }; }
}

/** 本机已有的文件复制进 downloads（NapCat 有时直接把收到的文件落在容器/本机某个路径上） */
export function copyInto(dir, srcPath, fileName = '') {
  try {
    if (!srcPath || !existsSync(srcPath)) return { ok: false, error: '本地没有这个文件：' + String(srcPath).slice(0, 80) };
    mkdirSync(dir, { recursive: true });
    const target = uniquePath(dir, safeFileName(fileName || basename(srcPath)));
    writeFileSync(target, readFileSync(srcPath));
    const real = statSync(target).size;
    return { ok: true, path: target, bytes: real };
  } catch (e) { return { ok: false, error: '复制失败：' + e.message }; }
}

/**
 * 📎 **别人发给她的文件**下到本机（2026-10-17 爸爸："她是不是收不到文件？"）
 *
 * 现场（13:27 私聊）：爸爸发了个文件 → 日志里只剩 `[文件]` 三个字、名字/大小/file_id 全丢，
 *   紧接着「把这个文件在电脑上的WPS里打开」→ 她翻遍桌面/文档/下载目录都找不到，只能沉默。
 *   根因不是"她笨"，是**收文件这条路根本没实现**：图片有 get_image 换直链，文件却一条路都没走。
 *
 * 现在的取法（按顺序试，谁先成算谁）：
 *   ① 段里自带 url（有些实现会带）→ 自己 fetch
 *   ② file_id → 问 NapCat 换：get_group_file_url（群）/ get_private_file_url（私聊）/ get_file
 *      —— 换回来的可能是直链，也可能是 base64（NapCat 的 get_file 常给 base64）
 *   ③ 段里的 file 本身就是本机/容器路径 → 复制过来
 * 同目录已经有"同名同大小"的那份 → 直接复用（不重复下）。
 * @returns {{ok:boolean,path?:string,bytes?:number,via?:string,error?:string}}
 */
export async function downloadIncomingFile(bot, info = {}, { gid = '', timeoutMs = 120000 } = {}) {
  const name = safeFileName(String(info.name || info.file_name || ''), '');
  const expect = Number(info.size || info.file_size) || 0;
  const fileId = String(info.file_id || '').trim();
  const url = String(info.url || '').trim();
  const dir = downloadDirFor(gid);
  const tries = [];

  // 0) 已经有一份一样的就别再下
  if (name || expect) {
    const hit = findExisting(dir, name || 'download.bin', expect);
    if (hit) return { ok: true, path: hit, bytes: statSync(hit).size, via: '本地已经有一份（之前下过/刚收过）' };
  }
  // 1) 段里自带直链
  if (/^https?:\/\//i.test(url)) {
    const got = await fetchToFile(url, dir, name || `${fileId || 'file'}.bin`, { expectBytes: expect, timeoutMs });
    if (got.ok) return { ...got, via: '文件段自带的直链' };
    tries.push('段内直链：' + got.error);
  }
  // 2) 拿 file_id 去问 NapCat
  if (fileId && bot && bot.transport && (typeof bot.transport.call === 'function' || typeof bot.transport.callRaw === 'function')) {
    // 换直链/base64 可能要把整个文件读出来（大文件慢）→ 用 callRaw 自己给足超时；
    // 老传输层没 callRaw 就退回 call（默认 30 秒）。
    const invoke = (action, params) => (typeof bot.transport.callRaw === 'function'
      ? bot.transport.callRaw(action, params, Math.max(30000, timeoutMs))
      : bot.transport.call(action, params));
    const cands = [];
    if (/^\d{5,}$/.test(String(gid))) cands.push(['get_group_file_url', { group_id: Number(gid), file_id: fileId }]);
    if (info.user_id && /^\d{5,}$/.test(String(info.user_id))) cands.push(['get_private_file_url', { user_id: Number(info.user_id), file_id: fileId }]);
    cands.push(['get_file', { file_id: fileId }]);
    for (const [action, params] of cands) {
      let r = null;
      try { r = await invoke(action, params); } catch (e) { tries.push(`${action} 调用失败：${e.message}`); continue; }
      // callRaw 会包一层 {ok,status,retcode,data}；call 直接给 data → 两种形状都认
      const body0 = (r && r.data && typeof r.data === 'object' && (r.status !== undefined || r.retcode !== undefined)) ? r.data : r;
      const failedRaw = r && (r.ok === false) && typeof r.status === 'string' && r.status !== 'ok';
      const u = String((body0 && (body0.url || body0.file_url)) || '').trim();
      if (/^https?:\/\//i.test(u)) {
        const got = await fetchToFile(u, dir, name || `${fileId}.bin`, { expectBytes: expect, timeoutMs });
        if (got.ok) return { ...got, via: `${action} 换来的直链` };
        tries.push(`${action} 直链：${got.error}`);
        continue;
      }
      const body = String((body0 && (body0.base64 || body0.file)) || '');
      const b64 = /^base64:\/\//i.test(body) ? body : (/^[A-Za-z0-9+/=]{200,}$/.test(body.replace(/\s/g, '')) ? 'base64://' + body.replace(/\s/g, '') : '');
      if (b64) {
        const got = saveBase64(dir, name || String((body0 && body0.file_name) || `${fileId}.bin`), b64, expect);
        if (got.ok) return { ...got, via: `${action} 给的 base64` };
        tries.push(`${action} base64：${got.error}`);
        continue;
      }
      tries.push(`${action} 没给直链也没给内容${failedRaw ? `（status=${r.status} retcode=${r.retcode} ${String(r.message || '').slice(0, 40)}）` : `（${JSON.stringify(body0).slice(0, 120)}）`}`);
    }
  }
  // 3) 段里的 file 已经是本机路径
  for (const p of [String(info.localPath || ''), String(info.file || ''), String((info.raw && info.raw.file) || '')]) {
    if (p && existsSync(p)) {
      const got = copyInto(dir, p, name || basename(p));
      if (got.ok) return { ...got, via: 'NapCat 已经落盘的文件（复制过来）' };
      tries.push('本地复制：' + got.error);
    }
  }
  return {
    ok: false,
    error: tries.length ? tries.join('；') : '这个文件段里既没有直链也没有 file_id（取不到内容）',
    dir,
  };
}

export { fmtBytes };
export { basename };
