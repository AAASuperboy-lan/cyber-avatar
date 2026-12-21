// 离线断言爸爸 2026-11-04 定的三条规则（不真发评论）：
//   ① 每个人每天最多回 3 次
//   ② 非主人：只回"今天"的 @（隔天不追，绝不主动找人）
//   ③ 对爸爸不设限：他 @ 就必须回
import { decideAtReplies } from '../src/bili_at_reply.js';

const cfg = { bilibili: { owner_mid: 1000000000001, at_reply: { per_person_daily: 3, poll_minutes: 10 } } };
const OWNER = 1000000000001;
const now = Date.now();
const todaySec = Math.floor(now / 1000);
const ydaySec = todaySec - 86400;

const mk = (id, uid, atSec) => ({ replyId: id, uid, at: atSec, oid: 1, sourceId: 2, who: 'u' + uid, text: 'hi' });

const results = [];
const ok = (name, pass, detail = '') => { results.push(pass); console.log(`${pass ? '✅' : '❌'} ${name}${detail ? ' ｜ ' + detail : ''}`); };

// ① 同一个人今天第 4 条不回
{
  const st = { seenReplyIds: [], perUid: { '111': { date: new Date(now).toLocaleDateString('sv-SE'), count: 3 } } };
  const r = decideAtReplies([mk('a1', 111, todaySec)], st, cfg, now);
  ok('同一人今天已回 3 条 → 第 4 条不回', r.willReply.length === 0 && /已经回了 3\/3/.test(r.skipped[0].why), r.skipped[0].why);
}
// ① b 同一个人只回了 2 条 → 还能回
{
  const st = { seenReplyIds: [], perUid: { '111': { date: new Date(now).toLocaleDateString('sv-SE'), count: 2 } } };
  const r = decideAtReplies([mk('a2', 111, todaySec)], st, cfg, now);
  ok('同一人已回 2 条 → 还能回第 3 条', r.willReply.length === 1);
}
// ① c 另一个人独立计数
{
  const st = { seenReplyIds: [], perUid: { '111': { date: new Date(now).toLocaleDateString('sv-SE'), count: 3 } } };
  const r = decideAtReplies([mk('b1', 222, todaySec)], st, cfg, now);
  ok('换了另一个人 → 独立计算，能回', r.willReply.length === 1);
}
// ② 非主人昨天的 @ → 不回
{
  const st = { seenReplyIds: [], perUid: {} };
  const r = decideAtReplies([mk('c1', 333, ydaySec)], st, cfg, now);
  ok('非主人：昨天的 @ → 不追不回', r.willReply.length === 0 && /不是今天/.test(r.skipped[0].why), r.skipped[0].why);
}
// ② b 非主人今天的 @ → 回
{
  const st = { seenReplyIds: [], perUid: {} };
  const r = decideAtReplies([mk('c2', 333, todaySec)], st, cfg, now);
  ok('非主人：今天的 @ → 回', r.willReply.length === 1);
}
// ③ 爸爸不设限：已回 5 条、昨天的 @ 也要回
{
  const st = { seenReplyIds: [], perUid: { [String(OWNER)]: { date: new Date(now).toLocaleDateString('sv-SE'), count: 5 } } };
  const r = decideAtReplies([mk('d1', OWNER, ydaySec), mk('d2', OWNER, todaySec)], st, cfg, now);
  ok('爸爸：超额度 + 昨天 → 照样回', r.willReply.length === 2, `willReply=${r.willReply.length}`);
}
// 已经回过的 → 跳过
{
  const st = { seenReplyIds: [999], perUid: {} };
  const r = decideAtReplies([mk(999, 444, todaySec)], st, cfg, now);
  ok('回过的 @ → 跳过不重复', r.willReply.length === 0 && /已经回过/.test(r.skipped[0].why));
}

const pass = results.filter(Boolean).length;
console.log(`\n=== ${pass}/${results.length} 通过 ===`);
process.exit(pass === results.length ? 0 : 1);
