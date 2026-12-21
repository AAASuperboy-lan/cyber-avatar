// 💬 B 站"说话"的另外三个口子（2026-10-31 爸爸：私聊、弹幕都要做）
//   ① 发视频弹幕（/x/v2/dm/post），可以撤回（/x/dm/recall，每天 3 次）
//   ② 给 B 站用户发私信（api.vc.bilibili.com/web_im/v1/web_im/send_msg）
//   ③ 读私信记录 / 未读数
// 依赖：复用 bilibili_write.js 的登录态（loadLogin / loginCookie / wbiSign / checkWrite），不引第三方包。
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLogin, loginCookie, wbiSign, checkWrite } from './bilibili_write.js';
import { redactForBili } from './memory_bridge.js';   // 🚧 防串门
import { noteEvent } from './memory_hub.js';   // 🧠 跨平台记忆：B 站这边说过什么
import { biliVideo } from './bilibili_plus.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const STATE = join(ROOT, 'data', 'bili_social_state.json');

function csrf() {
  try { return (loadLogin().cookies || {}).bili_jct || ''; } catch { return ''; }
}
function statePath() { return process.env.CYBER_AVATAR_BILI_SOCIAL_STATE || STATE; }
function readState() {
  try { return existsSync(statePath()) ? JSON.parse(readFileSync(statePath(), 'utf8')) : {}; } catch { return {}; }
}
function writeState(s) {
  try { mkdirSync(dirname(statePath()), { recursive: true }); writeFileSync(statePath(), JSON.stringify(s, null, 2) + '\n', 'utf8'); } catch { /* ignore */ }
}
const dayKey = (t = Date.now()) => new Date(t).toLocaleDateString('sv-SE');
function note(kind, extra = {}) {
  const s = readState();
  const today = dayKey();
  const d = s.dayKey === today ? { ...(s.daily || {}) } : {};
  d[kind] = Number(d[kind] || 0) + 1;
  writeState({ ...s, ...extra, dayKey: today, daily: d, lastAt: Date.now() });
}
export function socialStats() {
  const s = readState();
  const today = dayKey();
  return { dayKey: s.dayKey, daily: s.dayKey === today ? (s.daily || {}) : {}, lastAt: s.lastAt || 0 };
}

async function postForm(url, form) {
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      'user-agent': UA, referer: 'https://www.bilibili.com/', origin: 'https://www.bilibili.com',
      'content-type': 'application/x-www-form-urlencoded', cookie: loginCookie(), accept: 'application/json',
    },
    body: new URLSearchParams(form).toString(),
    signal: AbortSignal.timeout(15000),
  });
  const text = await r.text();
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('B 站返回了非 JSON：' + text.slice(0, 80)); }
  if (j.code !== 0) { const e = new Error(`code=${j.code} ${j.message || ''}`.trim()); e.code = j.code; throw e; }
  return j.data;
}

async function getJSON(url) {
  const r = await fetch(url, { headers: { 'user-agent': UA, referer: 'https://www.bilibili.com/', cookie: loginCookie(), accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  const text = await r.text();
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('B 站返回了非 JSON：' + text.slice(0, 80)); }
  if (j.code !== 0) { const e = new Error(`code=${j.code} ${j.message || ''}`.trim()); e.code = j.code; throw e; }
  return j.data;
}

/** 取视频元信息（弹幕接口要 cid） */
async function videoMeta(input) {
  const v = await biliVideo(input, { comments: 0 });
  if (!v || !v.ok) return { ok: false, error: (v && v.error) || '读不到视频信息' };
  const part = (v.parts && v.parts[0]) || {};
  return { ok: true, bvid: v.bvid, aid: Number(v.aid) || 0, cid: Number(part.cid) || 0 };
}

// ────────────────────────── ① 弹幕 ──────────────────────────
/**
 * 发一条视频弹幕
 * @param {{input?:string, bvid?:string, aid?:number, cid?:number, msg:string, progressMs?:number, mode?:1|4|5, color?:number, fontsize?:number}} o
 */
export async function biliSendDanmaku({ input = '', bvid = '', aid = 0, cid = 0, msg = '', progressMs = 0, mode = 1, color = 16777215, fontsize = 25 } = {}) {
  const body = redactForBili(String(msg || ''));   // 弹幕：抹掉 QQ 号/群名
  if (!body) return { ok: false, sent: false, error: '弹幕内容是空的' };
  if (body.length > 100) return { ok: false, sent: false, error: '弹幕最多 100 字' };
  const gate = checkWrite('danmaku');
  if (!gate.allow) return { ok: !gate.dry, dry: gate.dry, sent: false, error: gate.why };

  // 拿 cid：弹幕接口要的是 cid（不是 aid）
  let realCid = Number(cid) || 0;
  let realBvid = String(bvid || '').trim();
  let realAid = Number(aid) || 0;
  if (!realCid) {
    const target = realBvid || input;
    if (!target) return { ok: false, sent: false, error: '要给我视频（BV 号/链接）或 cid' };
    const meta = await videoMeta(target);
    if (!meta || !meta.ok) return { ok: false, sent: false, error: (meta && meta.error) || '拿不到视频信息' };
    realCid = Number(meta.cid || (meta.parts && meta.parts[0] && meta.parts[0].cid) || 0);
    realBvid = meta.bvid || realBvid;
    realAid = Number(meta.aid || realAid) || 0;
    if (!realCid) return { ok: false, sent: false, error: '拿不到 cid（可能没有分P信息）' };
  }
  try {
    const form = {
      type: '1', oid: String(realCid), msg: body, mode: String(mode),
      progress: String(Math.max(0, Number(progressMs) || 0)),
      color: String(color), fontsize: String(fontsize), pool: '0',
      rnd: String(Math.floor(Date.now() * 1000)),          // 带上 rnd：冷却从 90 秒降到 5 秒
      csrf: csrf(),
    };
    if (realBvid) form.bvid = realBvid;
    if (realAid) form.aid = String(realAid);
    const d = await postForm('https://api.bilibili.com/x/v2/dm/post', form);
    note('danmaku');
    try { noteEvent({ platform: 'bili', kind: 'said', text: String(text || body || '').slice(0, 120), who: '直播间' }); } catch { /* ignore */ }
  return { ok: true, sent: true, dmid: String(d.dmid_str || d.dmid || ''), cid: realCid, bvid: realBvid, msg: body };
  } catch (e) {
    return { ok: false, sent: false, error: e.message, code: e.code };
  }
}

/** 撤回自己的弹幕（只能 2 分钟内，每天 3 次） */
export async function biliRecallDanmaku({ cid, dmid } = {}) {
  if (!Number(cid) || !dmid) return { ok: false, sent: false, error: '缺 cid 或 dmid' };
  try {
    await postForm('https://api.bilibili.com/x/dm/recall', { cid: String(cid), dmid: String(dmid), csrf: csrf() });
    note('danmaku_recall');
    return { ok: true, sent: true, dmid: String(dmid) };
  } catch (e) { return { ok: false, sent: false, error: e.message, code: e.code }; }
}

// ────────────────────────── ② 私信 ──────────────────────────
function devId() {
  // 与 B 站网页一致的 UUID v4（大写）
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16).toUpperCase();
  });
}

/**
 * 给她指定的人发一条 B 站私信
 * @param {{receiverMid:number|string, text:string}} o
 */
export async function biliSendPrivateMsg({ receiverMid = 0, text = '' } = {}) {
  const body = redactForBili(String(text || ''));   // 私信：抹掉 QQ 号/群名
  const to = Number(receiverMid) || 0;
  if (!to) return { ok: false, sent: false, error: '要发给谁？给个 B 站 UID（mid）' };
  if (!body) return { ok: false, sent: false, error: '内容是空的' };
  if (body.length > 900) return { ok: false, sent: false, error: '私信太长了（900 字内）' };
  const gate = checkWrite('dm');
  if (!gate.allow) return { ok: !gate.dry, dry: gate.dry, sent: false, error: gate.why };
  const login = loadLogin();
  const sender = Number(login.uid) || 0;
  if (!sender) return { ok: false, sent: false, error: '拿不到自己的 mid（登录态失效？）' };
  try {
    const form = {
      'msg[sender_uid]': String(sender),
      'msg[receiver_id]': String(to),
      'msg[receiver_type]': '1',
      'msg[msg_type]': '1',
      'msg[msg_status]': '0',
      'msg[dev_id]': devId(),
      'msg[timestamp]': String(Math.floor(Date.now() / 1000)),
      'msg[content]': JSON.stringify({ content: body }),
      csrf: csrf(),
    };
    const r = await fetch('https://api.vc.bilibili.com/web_im/v1/web_im/send_msg', {
      method: 'POST',
      headers: {
        'user-agent': UA, referer: 'https://message.bilibili.com/', origin: 'https://message.bilibili.com',
        'content-type': 'application/x-www-form-urlencoded', cookie: loginCookie(), accept: 'application/json',
      },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(15000),
    });
    const j = await r.json();
    if (j.code !== 0) { const e = new Error(`code=${j.code} ${j.message || ''}`.trim()); e.code = j.code; throw e; }
    note('dm');
    return { ok: true, sent: true, to, msgKey: String((j.data || {}).msg_key || ''), text: body };
  } catch (e) {
    return { ok: false, sent: false, error: e.message, code: e.code };
  }
}

/** 读和某个人的私信记录 */
export async function biliFetchPrivateMsgs({ mid = 0, size = 20 } = {}) {
  const talker = Number(mid) || 0;
  if (!talker) return { ok: false, error: '要给个 mid' };
  try {
    const d = await getJSON(`https://api.vc.bilibili.com/svr_sync/v1/svr_sync/fetch_session_msgs?sender_device_id=1&talker_id=${talker}&session_type=1&size=${Math.min(50, Number(size) || 20)}&build=0&mobi_app=web`);
    const msgs = (d.messages || []).map((m) => {
      let text = '';
      try { text = JSON.parse(m.content).content || ''; } catch { text = String(m.content || ''); }
      return { from: Number(m.sender_uid) === talker ? 'them' : 'me', text, at: Number(m.timestamp) * 1000, type: m.msg_type };
    }).filter((m) => m.text);
    return { ok: true, msgs, count: msgs.length };
  } catch (e) { return { ok: false, error: e.message, code: e.code }; }
}

/** 未读私信数 */
export async function biliUnread() {
  try {
    const d = await getJSON('https://api.vc.bilibili.com/session_svr/v1/session_svr/single_unread');
    return { ok: true, unfollow: Number(d.unfollow_unread) || 0, follow: Number(d.follow_unread) || 0 };
  } catch (e) { return { ok: false, error: e.message }; }
}

// ────────────────────────── ③ 找人 ──────────────────────────
/** 按昵称搜 B 站用户（wbi 签名） */
export async function biliSearchUser(keyword, { limit = 8 } = {}) {
  const kw = String(keyword || '').trim();
  if (!kw) return { ok: false, error: '搜谁？' };
  try {
    const signed = await wbiSign({ search_type: 'bili_user', keyword: kw, page: 1, page_size: Math.min(20, Number(limit) || 8) });
    const qs = new URLSearchParams(Object.entries(signed).map(([k, v]) => [k, String(v)])).toString();
    const d = await getJSON('https://api.bilibili.com/x/web-interface/wbi/search/type?' + qs);
    const users = (d.result || []).map((u) => ({
      mid: Number(u.mid), name: String(u.uname || ''), fans: Number(u.fans) || 0, videos: Number(u.videos) || 0,
      sign: String(u.usign || '').slice(0, 40), level: Number(u.level) || 0,
    }));
    return { ok: true, users };
  } catch (e) { return { ok: false, error: e.message, code: e.code }; }
}

export function describeDanmaku(r) {
  if (!r) return '弹幕：没结果';
  if (r.dry) return `弹幕演练（没真发）：${r.error || ''}`;
  if (r.ok && r.sent) return `弹幕发出去了（dmid ${r.dmid}，视频 ${r.bvid || r.cid}）：「${r.msg}」`;
  return `弹幕没发成：${r.error}${r.code ? `（code ${r.code}）` : ''}`;
}

export function describePrivateMsg(r) {
  if (!r) return '私信：没结果';
  if (r.dry) return `私信演练（没真发）：${r.error || ''}`;
  if (r.ok && r.sent) return `私信发给 UID ${r.to} 了：「${r.text}」`;
  return `私信没发成：${r.error}${r.code ? `（code ${r.code}）` : ''}`;
}

export function describeUsers(r) {
  if (!r || !r.ok) return `搜索失败：${(r && r.error) || '未知'}`;
  if (!r.users.length) return '没搜到人。';
  return r.users.map((u) => `· ${u.name}（mid ${u.mid}，${u.fans} 粉，${u.videos} 稿，Lv${u.level}）${u.sign ? '｜' + u.sign : ''}`).join('\n');
}
