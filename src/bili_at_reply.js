// 💬 被 @ 时主动回复 · 规则按爸爸 2026-11-04 的原话重做：
//   ① **每个人每天最多回 3 次**（按人计数，不是全局 3 次）
//   ② **他第二天没再跟她说话，就不要主动去找人家**（→ 非主人只回"今天"的 @；隔天不追）
//   ③ **对爸爸不设限**：他 @ 她，她就必须回
//
// 另外保留：睡着不跑（在 bot 那一侧判定）、内容过防串门闸门、已回过的记账不重复回。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { biliAtFeed, biliReply, checkWrite } from './bilibili_write.js';
import { redactForBili } from './memory_bridge.js';
import { commandCfg, parseBiliCommand, commandAllowed, noteCommandUse } from './bili_command.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STATE = join(ROOT, 'data', 'bili_at_reply.json');

const load = () => { try { return existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {}; } catch { return {}; } };
const save = (s) => { try { mkdirSync(dirname(STATE), { recursive: true }); writeFileSync(STATE, JSON.stringify(s, null, 2) + '\n', 'utf8'); } catch { /* ignore */ } };
const dayOf = (ms) => new Date(Number(ms) || Date.now()).toLocaleDateString('sv-SE');   // 本地日期

export function atReplyCfg(cfg = null) {
  const raw = (cfg && cfg.bilibili && cfg.bilibili.at_reply) || {};
  return {
    enabled: raw.enabled !== false,
    per_person_daily: Number(raw.per_person_daily ?? raw.daily_max ?? 3),
    poll_minutes: Number(raw.poll_minutes ?? 10),
    owner_mid: Number((cfg && cfg.bilibili && cfg.bilibili.owner_mid) || 0),
    owner_unlimited: raw.owner_unlimited !== false,
    only_today_for_others: raw.only_today_for_others !== false,
  };
}

/**
 * 纯判定：离线可断言（不真发评论）
 * @returns {{willReply:Array, skipped:Array, today:string}}
 */
export function decideAtReplies(items, state, cfg, now = Date.now()) {
  const c = atReplyCfg(cfg);
  const today = dayOf(now);
  const seen = new Set(state.seenReplyIds || []);
  const per = (state.perUid && typeof state.perUid === 'object') ? state.perUid : {};
  const willReply = [];
  const skipped = [];

  for (const it of items) {
    const uid = String(it.uid || '');
    const isOwner = !!c.owner_mid && Number(it.uid) === c.owner_mid;
    if (seen.has(it.replyId)) { skipped.push({ id: it.replyId, why: '已经回过' }); continue; }

    if (!isOwner && c.only_today_for_others) {
      const atMs = Number(it.at) > 1e12 ? Number(it.at) : Number(it.at) * 1000;
      const d = atMs ? dayOf(atMs) : today;
      if (d !== today) { skipped.push({ id: it.replyId, uid, why: `不是今天的 @（${d}），不追` }); continue; }
    }

    if (isOwner && c.owner_unlimited) { willReply.push(it); continue; }

    const rec = per[uid] && per[uid].date === today ? per[uid] : { date: today, count: 0 };
    if (rec.count >= c.per_person_daily) {
      skipped.push({ id: it.replyId, uid, why: `这个人今天已经回了 ${rec.count}/${c.per_person_daily} 条` });
      continue;
    }
    willReply.push(it);
  }
  return { willReply, skipped, today };
}

export async function tickBiliAtReply({ cfg, reply, onCommand = null, now = Date.now() } = {}) {
  const c = atReplyCfg(cfg);
  if (!c.enabled) return { ok: true, skipped: 'disabled', replied: 0 };

  const st = load();
  if (st.lastPollAt && now - st.lastPollAt < c.poll_minutes * 60000) {
    return { ok: true, skipped: 'gap', replied: 0, nextInMin: Math.round((c.poll_minutes * 60000 - (now - st.lastPollAt)) / 60000) };
  }

  const feed = await biliAtFeed({ limit: 20 });
  if (!feed.ok) { st.lastPollAt = now; save(st); return { ok: false, error: feed.error, replied: 0 }; }

  // 📨 2026-11-04：先看有没有「爸爸用口令下的命令」——认 mid + 口令 + 白名单动作
  const ccfg = commandCfg(cfg);
  const cmds = [];
  if (ccfg.enabled && ccfg.owner_mid) {
    for (const it of feed.items) {
      if (Number(it.uid) !== ccfg.owner_mid) continue;
      const parsed = parseBiliCommand(it.text, ccfg);
      if (parsed) cmds.push({ it, parsed });
    }
  }

  const { willReply, skipped, today } = decideAtReplies(feed.items, st, cfg, now);
  const out = [];
  const per = (st.perUid && typeof st.perUid === 'object') ? st.perUid : {};
  const seen = new Set(st.seenReplyIds || []);

  for (const it of willReply) {
    const isOwner = !!c.owner_mid && Number(it.uid) === c.owner_mid;
    const gate = checkWrite('reply');
    if (!gate.allow) { out.push({ id: it.replyId, skipped: gate.why || '额度闸门' }); break; }

    let text = null;
    try { text = await reply(it); } catch (e) { out.push({ id: it.replyId, error: e.message }); continue; }
    const body = redactForBili(String(text || '').trim()).slice(0, 300);
    if (!body) { seen.add(it.replyId); continue; }

    const targetRpid = Number(it.sourceId || it.rootId || 0);
    if (!it.oid || !targetRpid) {
      out.push({ id: it.replyId, skipped: '缺 oid/sourceId' });
      seen.add(it.replyId);
      continue;
    }

    const r = await biliReply({ oid: it.oid, text: body, root: Number(it.rootId) || targetRpid, parent: targetRpid });
    if (r && r.ok) {
      seen.add(it.replyId);
      const uid = String(it.uid || '');
      const rec = per[uid] && per[uid].date === today ? per[uid] : { date: today, count: 0 };
      rec.count += 1;
      rec.lastAt = now;
      per[uid] = rec;
      out.push({ id: it.replyId, who: it.who, sent: true, text: body.slice(0, 40), owner: isOwner });
    } else {
      out.push({ id: it.replyId, who: it.who, sent: false, error: (r && r.error) || '未知' });
    }
  }

  st.seenReplyIds = [...seen].slice(-300);
  st.perUid = per;
  st.lastPollAt = now;
  save(st);
  // 📨 命令处理（放在回复之后，命令优先于普通 @ 回复）
  const cmdResults = [];
  for (const { it, parsed } of cmds) {
    const gate = commandAllowed(ccfg, now);
    if (!gate.allow) { cmdResults.push({ kind: parsed.kind, skipped: `每小时最多 ${ccfg.per_hour} 条命令` }); continue; }
    try {
      const r = onCommand ? await onCommand({ kind: parsed.kind, arg: parsed.arg, item: it }) : { ok: false, error: "没接处理器" };
      noteCommandUse(now);
      cmdResults.push({ kind: parsed.kind, ok: !!r.ok, detail: r.detail || r.error || "" });
    } catch (e) { cmdResults.push({ kind: parsed.kind, ok: false, detail: e.message }); }
  }

  return { commands: cmdResults, ok: true, replied: out.filter((x) => x.sent).length, details: out, skipped, today };
}

export function describeAtReply(r) {
  if (!r) return '被@回复：没结果';
  if (r.skipped === 'disabled') return '被@回复：关着';
  if (r.skipped === 'gap') return `被@回复：还没到下一轮（约 ${r.nextInMin} 分钟后）`;
  if (!r.ok) return `被@回复：拉取失败（${r.error}）`;
  if (!r.replied) return '被@回复：这轮没有要回的';
  return `被@回复：回了 ${r.replied} 条`;
}
