// ✍️ bilibili_write —— 女儿的 B 站「动手」能力：看谁 @ 了她、回评论、点赞、收藏、读 CC 字幕
//
// 2026-10-21 爸爸："我有b站小号" + 勾了三条：① 只回复 @她/评论她的人 ② 点赞/收藏她看过的 ③ 字幕
//
// 三条硬规矩（写在这里，代码里也拦着）：
//   1. **只动小号**：cookie 从 data/bili_cookie.json 读（tools/bili_cookie_import.mjs 存的），
//      大号的登录态永远不进这个文件；文件没了 = 立刻退回只读，谁也不会拿大号说话。
//   2. **默认不动手**：config.bilibili.write.enabled 关着时，所有写操作只返回"我会怎么做"（dry run），
//      一条真请求都不发。她自己也改不了这个开关（SELF_FORBIDDEN_CONFIG）。
//   3. **限速 + 只回不主动**：每人每天 reply≤6 / like≤20 / fav≤10，任意两次写操作间隔≥90 秒；
//      她不会去别人视频下面找话说，只在有人 @ 她、或者评论了她的时候回。
//
// 风控常识（踩过的）：评论/点赞接口必须带 csrf=bili_jct；player/v2 这类接口现在要 wbi 签名
// （w_rid+wts，密钥来自 nav 接口的 wbi_img）；不带 UA/Referer 会被 412。
import { redactForBili } from './memory_bridge.js';
import { noteEvent } from './memory_hub.js';   // 🧠 跨平台记忆：B 站评论"
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// 三个路径都留了环境变量后门（离线自测要用：CYBER_AVATAR_CONFIG 是全项目通用的那个）
const COOKIE_FILE = process.env.CYBER_AVATAR_BILI_COOKIE || join(ROOT, 'data', 'bili_cookie.json');
const STATE_FILE = process.env.CYBER_AVATAR_BILI_STATE || join(ROOT, 'data', 'bili_write_state.json');
const CONFIG_FILE = process.env.CYBER_AVATAR_CONFIG || join(ROOT, 'config.json');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const REFERER = 'https://www.bilibili.com/';

// ---------------------------------------------------------------- 登录态
let loginCache = { at: 0, data: null };

/** 读小号登录态。没有就返回 {hasLogin:false}，调用方一律退回只读。 */
export function loadLogin({ force = false } = {}) {
  if (!force && loginCache.data && Date.now() - loginCache.at < 60_000) return loginCache.data;
  let data = { hasLogin: false, cookies: {}, uid: 0, uname: '', savedAt: '' };
  try {
    if (existsSync(COOKIE_FILE)) {
      const j = JSON.parse(readFileSync(COOKIE_FILE, 'utf8'));
      const c = j.cookies || {};
      data = {
        hasLogin: !!c.SESSDATA,
        cookies: c,
        uid: Number(j.uid) || 0,
        uname: String(j.uname || ''),
        savedAt: String(j.saved_at || ''),
      };
    }
  } catch { /* 文件坏了就当没登录 */ }
  loginCache = { at: Date.now(), data };
  return data;
}
export function resetLoginCache() { loginCache = { at: 0, data: null }; }

/** 拼成 Cookie 头（登录字段 + buvid3，缺 buvid3 时会话有时会被踢） */
export function loginCookie() {
  const { cookies } = loadLogin();
  const keys = ['SESSDATA', 'bili_jct', 'buvid3', 'DedeUserID', 'DedeUserID__ckMd5'];
  return keys.filter((k) => cookies[k]).map((k) => `${k}=${cookies[k]}`).join('; ');
}
const csrf = () => loadLogin().cookies.bili_jct || '';

// ---------------------------------------------------------------- 配置 / 限速
const DEFAULTS = {
  enabled: false,          // 爸爸点头 + cookie 到位才开；她不能自己开
  dry_run: true,           // 开了以后还想先看一遍"她打算说什么"，就把这个留 true
  min_gap_s: 90,
  daily: { reply: 6, like: 20, fav: 10 },
};

function readConfig() {
  try { return JSON.parse(readFileSync(CONFIG_FILE, 'utf8')); } catch { return {}; }
}
function writeCfg() {
  const cfg = readConfig();
  const w = { ...DEFAULTS, ...(cfg.bilibili && cfg.bilibili.write) };
  w.daily = { ...DEFAULTS.daily, ...((cfg.bilibili && cfg.bilibili.write && cfg.bilibili.write.daily) || {}) };
  return w;
}

function readState() {
  const today = new Date().toISOString().slice(0, 10);
  let s = { date: today, reply: 0, like: 0, fav: 0, lastAt: 0 };
  try {
    if (existsSync(STATE_FILE)) {
      const j = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
      if (j.date === today) s = { ...s, ...j };
      else s.lastAt = Number(j.lastAt) || 0;        // 换天了：计数清零，但"上次动手时间"要留着
    }
  } catch { /* 坏了就按新的一天算 */ }
  return s;
}
function saveState(s) {
  try {
    mkdirSync(dirname(STATE_FILE), { recursive: true });
    writeFileSync(STATE_FILE, JSON.stringify(s, null, 2) + '\n', 'utf8');
  } catch { /* 状态存不下不影响主流程 */ }
}

/**
 * 动手前的守门：没开关 / 没 cookie / 超速 → 返回 {allow:false, why, dry}
 * dry=true 表示"照规矩本来能干，但现在是试运行，别真发"
 */
export function checkWrite(kind) {
  const w = writeCfg();
  const login = loadLogin();
  const s = readState();
  if (!login.hasLogin) return { allow: false, dry: true, why: '没有小号登录态（data/bili_cookie.json 不存在）→ 现在只能看，不能发' };
  if (!w.enabled) return { allow: false, dry: true, why: 'B 站写操作开关关着（config.bilibili.write.enabled=false）→ 只演练不发送' };
  const cap = Number(w.daily[kind] ?? 0);
  const used = Number(s[kind] || 0);
  if (cap > 0 && used >= cap) return { allow: false, dry: false, why: `今天已经${LABEL[kind] || kind} ${used} 次（上限 ${cap}），明天再说` };
  const gapMs = Math.max(0, Number(w.min_gap_s) || 0) * 1000;
  const since = Date.now() - Number(s.lastAt || 0);
  if (gapMs && since < gapMs) {
    return { allow: false, dry: false, why: `刚动过手（${Math.round(since / 1000)} 秒前），要再过 ${Math.ceil((gapMs - since) / 1000)} 秒才不显得像刷屏` };
  }
  return { allow: !w.dry_run, dry: !!w.dry_run, why: '', caps: { used, cap } };
}
const LABEL = { reply: '回评论', like: '点赞', fav: '收藏' };

function noteWrite(kind) {
  const s = readState();
  s[kind] = Number(s[kind] || 0) + 1;
  s.lastAt = Date.now();
  saveState(s);
}

// ---------------------------------------------------------------- wbi 签名
// 2023 年起 player/space 系列接口要 w_rid：把参数按 key 排序拼串 + 混入密钥再 md5。
const MIXIN = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39,
  12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52];

let wbiCache = { at: 0, key: '' };

async function apiGet(url, { timeoutMs = 12000, needLogin = false } = {}) {
  const headers = { 'user-agent': UA, referer: REFERER, accept: 'application/json' };
  const ck = loginCookie();
  if (ck) headers.cookie = ck;
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`B 站接口 ${r.status}（可能触发风控）`);
  const j = await r.json();
  if (j && j.code !== 0) {
    const e = new Error(`B 站接口返回 code=${j.code} ${j.message || ''}`.trim());
    e.code = j.code;
    throw e;
  }
  if (needLogin && j.data && j.data.isLogin === false) throw new Error('小号登录态失效了（cookie 过期）→ 重新跑 tools/bili_cookie_import.mjs --save');
  return j.data;
}

async function wbiKey() {
  if (wbiCache.key && Date.now() - wbiCache.at < 30 * 60 * 1000) return wbiCache.key;
  const nav = await apiGet('https://api.bilibili.com/x/web-interface/nav');
  const img = String((nav && nav.wbi_img && nav.wbi_img.img_url) || '').split('/').pop().split('.')[0];
  const sub = String((nav && nav.wbi_img && nav.wbi_img.sub_url) || '').split('/').pop().split('.')[0];
  if (img.length < 32 || sub.length < 32) throw new Error('拿不到 wbi 密钥（nav 接口没给 wbi_img）');
  const raw = img + sub;
  wbiCache = { at: Date.now(), key: MIXIN.map((i) => raw[i]).join('').slice(0, 32) };
  return wbiCache.key;
}

/** 给 URL 补上 wts + w_rid */
export async function wbiSign(params) {
  const key = await wbiKey();
  const p = { ...params, wts: Math.floor(Date.now() / 1000) };
  const q = Object.keys(p).sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(p[k]).replace(/[!'()*]/g, ''))}`)
    .join('&');
  const rid = createHash('md5').update(q + key).digest('hex');
  return `${q}&w_rid=${rid}`;
}

// ---------------------------------------------------------------- 我是谁 / 谁找我了
/** 小号身份确认（顺便当 cookie 体检） */
export async function biliMe() {
  const login = loadLogin();
  if (!login.hasLogin) return { ok: false, error: '没有小号登录态', saved: false };
  try {
    const d = await apiGet('https://api.bilibili.com/x/web-interface/nav');
    if (!d || !d.isLogin) return { ok: false, error: 'cookie 过期了，得重新登录一次小号', saved: true, uid: login.uid };
    return { ok: true, uid: d.mid, uname: d.uname, level: d.level_info && d.level_info.current_level, vip: d.vipStatus === 1, savedUid: login.uid };
  } catch (e) {
    return { ok: false, error: e.message, saved: true };
  }
}

const clean = (s) => String(s ?? '').replace(/<[^>]+>/g, '')
  .replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'")
  .replace(/\s+/g, ' ').trim();

/**
 * 谁 @ 了她 / 谁回了她的评论（B 站"消息 → @我的"）
 * @returns {Promise<{ok:boolean, items:Array<{who:string,uid:number,title:string,oid:number,bvid:string,text:string,replyId:number,at:number}>, error?:string}>}
 */
export async function biliAtFeed({ limit = 10, timeoutMs = 12000 } = {}) {
  const login = loadLogin();
  if (!login.hasLogin) return { ok: false, error: '没有小号登录态（先 small 号登录 → tools/bili_cookie_import.mjs --save）', items: [] };
  try {
    const d = await apiGet(`https://api.bilibili.com/x/msgfeed/at?build=0&mobi_app=web&platform=web&web_location=333.1387`, { timeoutMs, needLogin: true });
    const arr = (d && d.items) || [];
    const items = arr.slice(0, Math.max(1, Math.min(30, limit))).map((it) => {
      const item = it.item || {};
      // 🐞 2026-11-04 实测：uri 是 "https://www.bilibili.com/video/BV19Rn26CExe"（带 BV 串），
      //    老正则取不到数字 → oid=0 → 回复必然发不出去。真实 aid 在 item.subject_id。
      const uri = String(item.uri || item.native_uri || '');
      const fromUri = Number((uri.match(/\/(?:video\/)?(\d{6,})/) || [])[1] || 0);
      const subjectOrd = Number(item.subject_id || 0);          // 视频 aid（评论所属稿件）
      const sourceId = Number(item.source_id || 0);             // 谁的那条评论（要回复的对象）
      const rootId = Number(item.root_id || 0);
      const oid = fromUri || subjectOrd || Number(item.oid || item.rid || 0);
      return {
        who: clean((it.user && it.user.nickname) || ''),
        uid: Number((it.user && it.user.mid) || 0),
        title: clean(item.title || item.desc || item.source_content || ''),
        oid,
        bvid: clean(item.bvid || ''),
        text: clean((it.item && it.item.source_content) || it.reply_content || ''),
        replyId: Number(it.id || it.reply_id || 0),
        at: Number(it.at_time || it.ctime || 0),
        raw_type: clean(item.type || ''),
        sourceId,          // 要回复的那条评论 rpid
        rootId,            // 楼中楼里有；0 = 它本身就是根评论
        biliBvid: clean(item.bvid || (uri.match(/\/(BV[0-9A-Za-z]+)/) || [])[1] || ''),
      };
    }).filter((x) => x.who || x.text);
    return { ok: true, items, unread: Number((d && d.cursor && d.cursor.is_end === false) ? 1 : 0) };
  } catch (e) {
    return { ok: false, error: e.message, items: [] };
  }
}

// ---------------------------------------------------------------- 动手（写）
async function postForm(url, form, { timeoutMs = 12000 } = {}) {
  const body = new URLSearchParams({ ...form, csrf: csrf() }).toString();
  const headers = {
    'user-agent': UA, referer: REFERER, origin: 'https://www.bilibili.com',
    'content-type': 'application/x-www-form-urlencoded', accept: 'application/json',
    cookie: loginCookie(),
  };
  const r = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`B 站接口 ${r.status}（可能触发风控）`);
  const j = await r.json();
  if (j && j.code !== 0) {
    const e = new Error(`B 站接口返回 code=${j.code} ${j.message || ''}`.trim());
    e.code = j.code;
    throw e;
  }
  return j.data;
}

/**
 * 回一条评论
 * @param {{oid:number, text:string, root?:number, parent?:number}} o  oid = 视频 aid
 */
export async function biliReply({ oid, text, root = 0, parent = 0 } = {}) {
  // 🚧 防串门：评论里不许出现 QQ 号/群名/群友（QQ 那边的事不带到 B 站）
  text = redactForBili(text);
  const body = String(text || '').trim();
  if (!body) return { ok: false, error: '说什么都没给' };
  if (body.length > 1000) return { ok: false, error: '评论太长了（B 站上限 1000 字）' };
  if (!Number(oid)) return { ok: false, error: '不知道回哪条视频（缺 oid/aid）' };
  // 🛡 先确认这个 aid 是真视频（2026-11-01：她拿一个不存在的 aid 发评论，B 站回 code 0，
  //    评论进了黑洞、视频下查不到，@ 也白费。这种"假成功"比失败更坑，必须挡住。）
  {
    try {
      const chk = await fetch(`https://api.bilibili.com/x/web-interface/view?aid=${Number(oid)}`, {
        headers: { 'user-agent': 'Mozilla/5.0', referer: 'https://www.bilibili.com/', cookie: loginCookie() },
        signal: AbortSignal.timeout(12000),
      });
      const cj = await chk.json();
      if (!cj || cj.code !== 0 || !cj.data) {
        return { ok: false, error: `oid ${oid} 不是一个有效视频（B 站返回 ${cj && cj.code}：${(cj && cj.message) || ""}）。aid 要用 bilibili_video 返回的 aid，别自己猜。` };
      }
    } catch (e) {
      return { ok: false, error: "校验视频 aid 失败（网络？）：" + (e.message || "").slice(0, 80) };
    }
  }
  const gate = checkWrite('reply');
  if (!gate.allow) {
    return { ok: !gate.dry, dry: gate.dry, sent: false, error: gate.why, would: { oid: Number(oid), text: body, root, parent } };
  }
  try {
    const d = await postForm('https://api.bilibili.com/x/v2/reply/add', {
      oid: String(oid), type: '1', root: String(root || 0), parent: String(parent || 0), message: body, plat: '1',
    });
    noteWrite('reply');
    return { ok: true, sent: true, rpid: Number((d && d.rpid) || 0), text: body };
  } catch (e) {
    return { ok: false, sent: false, error: e.message, code: e.code };
  }
}

/** 给视频点赞（like:true 点，false 取消） */
export async function biliLike({ aid, like = true } = {}) {
  if (!Number(aid)) return { ok: false, error: '不知道给哪个视频点赞（缺 aid）' };
  const gate = checkWrite('like');
  if (!gate.allow) return { ok: !gate.dry, dry: gate.dry, sent: false, error: gate.why, would: { aid: Number(aid), like } };
  try {
    await postForm('https://api.bilibili.com/x/web-interface/archive/like', { aid: String(aid), like: like ? '1' : '2' });
    noteWrite('like');
    return { ok: true, sent: true, aid: Number(aid), like: !!like };
  } catch (e) {
    return { ok: false, sent: false, error: e.message, code: e.code };
  }
}

/** 收藏视频（默认塞第一个收藏夹；add_media_ids 给了就按给的来） */
export async function biliFav({ aid, add = true, addMediaIds = '', delMediaIds = '' } = {}) {
  if (!Number(aid)) return { ok: false, error: '不知道收藏哪个视频（缺 aid）' };
  const gate = checkWrite('fav');
  if (!gate.allow) return { ok: !gate.dry, dry: gate.dry, sent: false, error: gate.why, would: { aid: Number(aid), add } };
  try {
    await postForm('https://api.bilibili.com/x/v3/fav/resource/deal', {
      rid: String(aid), type: '2',
      add_media_ids: add ? String(addMediaIds || '') : '',
      del_media_ids: add ? '' : String(delMediaIds || ''),
    });
    noteWrite('fav');
    return { ok: true, sent: true, aid: Number(aid), add: !!add };
  } catch (e) {
    return { ok: false, sent: false, error: e.message, code: e.code };
  }
}

/** 她的收藏夹列表（收藏前要看有没有夹子可用） */
export async function biliFavFolders({ timeoutMs = 12000 } = {}) {
  const login = loadLogin();
  if (!login.hasLogin) return { ok: false, error: '没有小号登录态', folders: [] };
  try {
    const d = await apiGet(`https://api.bilibili.com/x/v3/fav/folder/created/list-all?up_mid=${login.uid || (await biliMe()).uid}`, { timeoutMs });
    const list = (d && d.list) || [];
    return { ok: true, folders: list.map((f) => ({ id: f.id, title: clean(f.title), count: Number(f.media_count) || 0 })) };
  } catch (e) {
    return { ok: false, error: e.message, folders: [] };
  }
}

/**
 * 读视频字幕（CC / AI 字幕）。需要登录态 + wbi 签名。
 * @returns {Promise<{ok:boolean, lang?:string, lines?:string[], text?:string, error?:string}>}
 */
export async function biliSubtitles({ aid, cid, bvid = '', timeoutMs = 15000 } = {}) {
  if (!Number(aid) || !Number(cid)) return { ok: false, error: '要 aid 和 cid（先 biliVideo 拿到分P）' };
  const login = loadLogin();
  if (!login.hasLogin) return { ok: false, error: '字幕要登录态才有（先登录小号再 import cookie）' };
  try {
    const q = await wbiSign({ aid: String(aid), cid: String(cid), ...(bvid ? { bvid } : {}) });
    const d = await apiGet(`https://api.bilibili.com/x/player/wbi/v2?${q}`, { timeoutMs });
    const subs = (d && d.subtitle && d.subtitle.subtitles) || [];
    if (!subs.length) return { ok: false, error: '这个视频没有字幕（UP 没传、也没开 AI 字幕）' };
    // 优先中文，其次第一个
    const pick = subs.find((s) => /zh|ai-zh/i.test(s.lan || '')) || subs[0];
    // ⚠ B 站字幕地址常给成协议相对形式（"//aisubtitle.hdslb.com/..."），得补 https:
    const raw = String(pick.subtitle_url || '');
    const url = raw.startsWith('//') ? 'https:' + raw : raw;
    if (!/^https?:/.test(url)) return { ok: false, error: '字幕地址不对劲：' + raw.slice(0, 60) };
    const r = await fetch(url, { headers: { 'user-agent': UA, referer: REFERER }, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error(`字幕文件 ${r.status}`);
    const j = await r.json();
    const lines = (j.body || []).map((x) => clean(x.content)).filter(Boolean);
    return { ok: true, lang: clean(pick.lan_doc || pick.lan), lines, text: lines.join(' ') };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/**
 * 她的关注列表 —— 2026-10-21 加的：爸爸说"我的大号是她关注的其中一个人（AAASuperboy）"。
 * 按名字去 B 站搜 UP 主极不可靠（她当场搜到一个 46 粉丝的假号、点进去还是别人），
 * 但"她关注了谁"是准的，所以找人先看这儿。
 */
export async function biliFollowings({ limit = 50, timeoutMs = 12000 } = {}) {
  const me = await biliMe();
  if (!me.ok) return { ok: false, error: me.error, items: [] };
  try {
    const d = await apiGet(`https://api.bilibili.com/x/relation/followings?vmid=${me.uid}&pn=1&ps=${Math.min(50, limit)}&order=desc`, { timeoutMs });
    const list = (d && d.list) || [];
    return {
      ok: true, uid: me.uid,
      items: list.map((x) => ({ mid: Number(x.mid), uname: clean(x.uname), sign: clean(x.sign || '').slice(0, 60) })).filter((x) => x.mid),
    };
  } catch (e) { return { ok: false, error: e.message, items: [] }; }
}

/** 某个 UP 主最新发的视频（这个接口要 wbi 签名，裸调会 -352/-799） */
export async function biliUpVideos({ mid, limit = 10, keyword = '', timeoutMs = 15000 } = {}) {
  if (!Number(mid)) return { ok: false, error: '缺 mid（UP 主的 UID）', items: [] };
  try {
    const q = await wbiSign({ mid: String(mid), ps: String(Math.min(30, limit)), pn: '1', order: 'pubdate', ...(keyword ? { keyword } : {}) });
    const d = await apiGet(`https://api.bilibili.com/x/space/wbi/arc/search?${q}`, { timeoutMs });
    const list = (d && d.list && d.list.vlist) || [];
    return {
      ok: true, mid: Number(mid),
      items: list.map((v) => ({
        bvid: v.bvid, aid: Number(v.aid), title: clean(v.title), play: Number(v.play) || 0,
        length: clean(v.length || ''), created: Number(v.created) || 0, desc: clean(v.description || '').slice(0, 160),
      })),
    };
  } catch (e) { return { ok: false, error: e.message, items: [] }; }
}

export function describeUpVideos(r) {
  if (!r || !r.ok) return `没读到他的视频：${(r && r.error) || '未知原因'}`;
  if (!r.items.length) return '他最近没有公开视频。';
  return `最近 ${r.items.length} 条：\n` + r.items.map((v, i) => {
    const when = v.created ? new Date(v.created * 1000).toLocaleDateString('zh-CN') : '';
    return `${i + 1}. 《${v.title}》 ${when} ・播放 ${v.play} ・${v.length} ・https://www.bilibili.com/video/${v.bvid}`;
  }).join('\n');
}

export function describeFollowings(r) {
  if (!r || !r.ok) return `关注列表没拿到：${(r && r.error) || '未知原因'}`;
  if (!r.items.length) return '她一个都没关注。';
  return `她关注了 ${r.items.length} 个：` + r.items.map((x) => `${x.uname}(mid ${x.mid})`).join('、');
}

/** 把"谁找我了"说成人话 */
export function describeAtFeed(r, { max = 6 } = {}) {
  if (!r || !r.ok) return `看消息失败：${(r && r.error) || '未知原因'}`;
  if (!r.items.length) return '没人 @ 她（消息箱是空的）。';
  return `找她的有 ${r.items.length} 条：\n` + r.items.slice(0, max).map((x, i) => {
    const link = x.bvid ? `https://www.bilibili.com/video/${x.bvid}` : (x.oid ? `av${x.oid}` : '');
    return `${i + 1}. ${x.who}${x.text ? `：「${x.text.slice(0, 80)}」` : ''}${x.title ? `（《${x.title.slice(0, 40)}》）` : ''} ${link}`;
  }).join('\n');
}

/** 把一次写操作的结果说成人话（她要在群里汇报） */
export function describeWrite(r, { what = '操作' } = {}) {
  if (!r) return `${what}没成：没结果`;
  if (r.dry) return `${what}演练：本来要发「${(r.would && r.would.text) || ''}」，但现在是试运行没真发（${r.error || '开关没开'}）`;
  if (r.ok && r.sent) return `${what}成了${r.rpid ? `（评论号 ${r.rpid}）` : ''}`;
  return `${what}没成：${r.error || '未知原因'}`;
}

/** 删掉自己发的一条评论（测试用的评论要能收回去） */
export async function biliDeleteReply({ oid, rpid } = {}) {
  if (!Number(oid) || !Number(rpid)) return { ok: false, sent: false, error: "缺 oid 或 rpid" };
  try {
    await postForm("https://api.bilibili.com/x/v2/reply/del", { oid: String(oid), type: "1", rpid: String(rpid) });
    return { ok: true, sent: true, rpid: Number(rpid) };
  } catch (e) { return { ok: false, sent: false, error: e.message, code: e.code }; }
}

/**
 * 发一条 B 站动态（纯文字）
 * @param {{text:string, dryRun?:boolean}} o
 */
export async function biliPostDynamic({ text, dryRun = false } = {}) {
  const body = String(text || "").trim();
  if (!body) return { ok: false, sent: false, error: "内容是空的" };
  if (body.length > 900) return { ok: false, sent: false, error: "动态太长了（限 900 字内）" };
  const gate = checkWrite("dynamic");
  if (!gate.allow) {
    return { ok: !gate.dry, dry: gate.dry, sent: false, error: gate.why, would: { text: body } };
  }
  if (dryRun) return { ok: true, dry: true, sent: false, would: { text: body }, error: "演练模式（没真发）" };
  const login = loadLogin();
  const uid = Number(login.uid) || 0;
  const dynReq = {
    uid,
    type: 4,
    rid: 0,
    content: { contents: [{ raw_text: body, type: 1, biz_id: "" }], scene: 1 },
    meta: { app_meta: { from: "create.dyn.web" } },
  };
  try {
    const form = new URLSearchParams({ dyn_req: JSON.stringify(dynReq), csrf: csrf() }).toString();
    const r = await fetch("https://api.bilibili.com/x/dynamic/feed/create/dyn?platform=web&csrf=" + encodeURIComponent(csrf()), {
      method: "POST",
      headers: {
        "user-agent": UA, referer: "https://t.bilibili.com/", origin: "https://t.bilibili.com",
        "content-type": "application/x-www-form-urlencoded", accept: "application/json", cookie: loginCookie(),
      },
      body: form,
      signal: AbortSignal.timeout(15000),
    });
    const j = await r.json();
    if (j.code !== 0) {
      const e = new Error("B 站接口返回 code=" + j.code + " " + (j.message || ""));
      e.code = j.code;
      throw e;
    }
    noteWrite("dynamic");
    return { ok: true, sent: true, dynId: (j.data && (j.data.dyn_id || j.data.dynamic_id)) || "", text: body };
  } catch (e) {
    return { ok: false, sent: false, error: e.message, code: e.code };
  }
}

/** 把"发动态"的结果说成人话 */
export function describeDynamic(r) {
  if (!r) return "发动态没结果";
  if (r.dry) return "动态演练：" + (r.would && r.would.text ? "本来要发「" + r.would.text.slice(0, 40) + "」" : "") + "，没真发（" + (r.error || "开关没开") + "）";
  if (r.ok && r.sent) return "动态发出去了" + (r.dynId ? "（id " + r.dynId + "）" : "");
  return "动态没发成：" + (r.error || "未知原因");
}

/**
 * 给一条评论点赞/取消赞（2026-10-31 爸爸：评论权限放开）
 * @param {{oid:number|string, rpid:number|string, action?:1|0}} o  action: 1=点赞 0=取消
 */
export async function biliLikeComment({ oid, rpid, action = 1 } = {}) {
  if (!Number(oid) || !Number(rpid)) return { ok: false, sent: false, error: "缺 oid 或 rpid" };
  try {
    await postForm("https://api.bilibili.com/x/v2/reply/action", {
      oid: String(oid), type: "1", rpid: String(rpid), action: String(Number(action) === 0 ? 0 : 1),
    });
    return { ok: true, sent: true, rpid: Number(rpid), action: Number(action) === 0 ? 0 : 1 };
  } catch (e) { return { ok: false, sent: false, error: e.message, code: e.code }; }
}
