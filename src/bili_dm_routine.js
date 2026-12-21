// 💌 B 站私信"收发"完整链路（2026-10-31 爸爸：我大号 AAASuperboy 跟她互关了，试着在 B 站私信聊）
//
// 已有：发私信 / 读与某人的记录（bilibili_social.js）
// 这里补三件：
//   ① 会话列表（谁给我发过、有没有未读）
//   ② 增量拉取新消息（记住上次看到的 msg_seqno，避免重复回复）
//   ③ 自动回复：只对"爸爸"（owner mid）和白名单里的人生效，别人发进来不自动回
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLogin, loginCookie } from './bilibili_write.js';
import { biliSendPrivateMsg, biliFetchPrivateMsgs } from './bilibili_social.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STATE = join(ROOT, 'data', 'bili_dm_state.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function readState() {
  try { return existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {}; } catch { return {}; }
}
function writeState(s) {
  try { mkdirSync(dirname(STATE), { recursive: true }); writeFileSync(STATE, JSON.stringify(s, null, 2) + '\n', 'utf8'); } catch { /* ignore */ }
}
export function dmState() { return readState(); }

async function api(url, referer = 'https://message.bilibili.com/') {
  const r = await fetch(url, {
    headers: { 'user-agent': UA, referer, origin: 'https://message.bilibili.com', cookie: loginCookie(), accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  const text = await r.text();
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('私信接口返回非 JSON：' + text.slice(0, 80)); }
  if (j.code !== 0) { const e = new Error(`code=${j.code} ${j.message || ''}`.trim()); e.code = j.code; throw e; }
  return j.data;
}

/** 会话列表：谁给我发过私信、有没有未读 */
export async function biliDmSessions({ size = 20 } = {}) {
  try {
    const d = await api(`https://api.vc.bilibili.com/session_svr/v1/session_svr/get_sessions?session_type=1&group_id=0&size=${Math.min(50, Number(size) || 20)}&mobi_app=web&build=0&filter_follow=0&filter_unfollow=0`);
    const list = (d.session_list || []).map((s) => {
      let text = '';
      try { text = JSON.parse(s.last_msg && s.last_msg.content || '{}').content || ''; } catch { text = String((s.last_msg && s.last_msg.content) || ''); }
      return {
        mid: Number(s.talker_id),
        unread: Number(s.unread_count) || 0,
        lastText: String(text).slice(0, 120),
        lastAt: Number((s.last_msg && s.last_msg.timestamp) || 0) * 1000,
        ackSeqno: Number(s.ack_seqno) || 0,
      };
    });
    return { ok: true, sessions: list };
  } catch (e) { return { ok: false, error: e.message, code: e.code, sessions: [] }; }
}

/** 增量取某个会话里"我上次看到之后"的新消息 */
export async function biliDmNewMessages({ mid, size = 20 } = {}) {
  const talker = Number(mid) || 0;
  if (!talker) return { ok: false, error: '缺 mid', msgs: [] };
  const st = readState();
  const seen = Number((st.seen || {})[talker] || 0);
  const r = await biliFetchPrivateMsgs({ mid: talker, size });
  if (!r.ok) return { ok: false, error: r.error, msgs: [] };
  // biliFetchPrivateMsgs 没返回 seqno，这里用时间戳兜底：只取我在这个会话最后一条之后、且来自对方的
  const lastAt = Number((st.lastAt || {})[talker] || 0);
  const fresh = (r.msgs || []).filter((m) => m.from === 'them' && Number(m.at) > lastAt);
  return { ok: true, msgs: fresh, seen, lastAt };
}

/** 记录"我看到这个会话到什么时间了" */
export function markDmRead(mid, at = Date.now()) {
  const st = readState();
  st.lastAt = st.lastAt || {};
  st.lastAt[String(Number(mid))] = Math.max(Number(st.lastAt[String(Number(mid))] || 0), Number(at) || Date.now());
  writeState(st);
  return st;
}

/**
 * 轮询 + 自动回复（只对白名单/爸爸生效）
 * @param {{cfg:object, ownerMid:number, reply:(text:string)=>Promise<string|string[]|null>, maxPerTick?:number}} o
 */
export async function biliDmTick({ cfg, ownerMid = 0, reply, maxPerTick = 2 } = {}) {
  const w = (cfg && cfg.bilibili && cfg.bilibili.dm) || {};
  if (w.enabled === false) return { ok: true, handled: 0, why: '私信自动回复关着' };
  const allow = new Set([String(ownerMid || (cfg.bilibili && cfg.bilibili.owner_mid) || '')].filter(Boolean));
  for (const x of (w.allow_mids || [])) allow.add(String(x));

  const s = await biliDmSessions({ size: 20 });
  if (!s.ok) return { ok: false, error: s.error, handled: 0 };
  const pending = s.sessions.filter((x) => x.unread > 0 && allow.has(String(x.mid)));
  let handled = 0;
  const out = [];
  for (const sess of pending.slice(0, maxPerTick)) {
    const n = await biliDmNewMessages({ mid: sess.mid, size: 10 });
    if (!n.ok || !n.msgs.length) { markDmRead(sess.mid, Date.now()); continue; }
    const last = n.msgs[n.msgs.length - 1];
    let answer = null;
    try { answer = await reply(last.text); } catch (e) { out.push({ mid: sess.mid, error: e.message }); continue; }
    const lines = Array.isArray(answer) ? answer : (answer ? [String(answer)] : []);
    for (const line of lines) {
      const t = String(line || '').trim();
      if (!t) continue;
      const r = await biliSendPrivateMsg({ receiverMid: sess.mid, text: t });
      out.push({ mid: sess.mid, sent: r.ok, text: t, error: r.error });
      handled++;
    }
    markDmRead(sess.mid, Date.now());
  }
  return { ok: true, handled, pending: pending.length, out };
}

export function describeDmSessions(r) {
  if (!r || !r.ok) return `私信会话拉取失败：${(r && r.error) || '未知'}`;
  if (!r.sessions.length) return 'B 站私信：还没有任何会话（或者没人给她发过）。';
  return '最近私信会话：\n' + r.sessions.map((s) => `· mid ${s.mid}｜未读 ${s.unread}｜${new Date(s.lastAt).toLocaleString('zh-CN')}：${s.lastText}`).join('\n');
}
