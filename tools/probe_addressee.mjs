// 只读探针：在 data/logs/*.jsonl 里找"她自己发的、带 [reply:ID]"的消息，
// 回溯被引用那条的上下文，筛出"那条既没 @ 她、没喊她名字、也不是在回她"的实例。
// 用法： node tools/probe_addressee.mjs [群号...]
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.argv[1], '..', '..');
const LOGDIR = path.join(ROOT, 'data', 'logs');
const groups = process.argv.slice(2).filter((a) => /^\d+$/.test(a));

// 她自己的名字 / 别称（config 里可能还有，这里取常见集合做粗筛）
const NAME_RE = /霄|剑灵|小剑|零零/;

function readJsonl(f) {
  const raw = fs.readFileSync(f, 'utf8').split(/\r?\n/).filter(Boolean);
  const out = [];
  for (const line of raw) {
    try { out.push(JSON.parse(line)); } catch { /* 跳过坏行 */ }
  }
  return out;
}
const fmt = (t) => new Date(Number(t)).toLocaleString('zh-CN', { hour12: false });

const files = fs.existsSync(LOGDIR)
  ? fs.readdirSync(LOGDIR).filter((f) => f.endsWith('.jsonl') && /^\d+\.jsonl$/.test(f))
  : [];
const pick = groups.length ? files.filter((f) => groups.includes(f.replace('.jsonl', ''))) : files;

const cases = [];
for (const f of pick) {
  const gid = f.replace('.jsonl', '');
  const msgs = readJsonl(path.join(LOGDIR, f));
  const byMid = new Map();
  msgs.forEach((m, i) => { if (m && m.mid != null) byMid.set(String(m.mid), { m, i }); });

  msgs.forEach((m, i) => {
    if (!m || !m.self) return;
    const text = String(m.text || '');
    const hit = text.match(/\[reply:(\d+)\]/) || text.match(/\[回复(\d+)\]/);
    if (!hit) return;
    const refId = hit[1];
    const ref = byMid.get(refId);
    if (!ref) { cases.push({ gid, why: '引用目标不在日志里', at: m.t, selfText: text, refId }); return; }
    const rm = ref.m;
    const rtext = String(rm.text || '');
    // 被引用那条：有没有 @她 / 喊她名字？它自己是不是在回她？
    const atSelf = /\[@(\d+)\]/.exec(rtext);
    const mentionsName = NAME_RE.test(rtext);
    const isReplyToSelf = (() => {
      const h = rtext.match(/\[回复(\d+)\]/);
      if (!h) return false;
      const t = byMid.get(h[1]);
      return !!(t && t.m.self);
    })();
    // 引用目标前 3 条上下文
    const ctx = msgs.slice(Math.max(0, ref.i - 3), ref.i + 1).map((x) => ({
      t: x.t, name: x.name, uid: x.uid, self: !!x.self, text: String(x.text || '').slice(0, 90),
    }));
    cases.push({
      gid, at: m.t, atText: fmt(m.t),
      selfText: text.slice(0, 140),
      refId, refAt: rm.t, refText: rtext.slice(0, 140), refName: rm.name, refUid: rm.uid,
      atSelf: atSelf ? atSelf[1] : null, mentionsName, isReplyToSelf,
      refIsSelf: !!rm.self,
      ctx,
    });
  });
}

const bad = cases.filter((c) => c.refText && !c.refIsSelf && !c.mentionsName && !c.isReplyToSelf
  && String(c.atSelf || '') !== '3781502639' && String(c.atSelf || '') !== '100000021');
console.log(`=== 总共带引用的自发言 ${cases.length} 条；其中"被引用那条跟她说不上话"的 ${bad.length} 条 ===\n`);
for (const c of bad.slice(-25)) {
  console.log(`[群 ${c.gid}] ${c.atText}`);
  console.log(`  她说（引用 ${c.refId}）：${c.selfText}`);
  console.log(`  被引用的那条（${c.refName} ${c.refUid}）：${c.refText}`);
  console.log(`  判定：@她=${c.atSelf || '无'} 喊名字=${c.mentionsName} 那条在回她=${c.isReplyToSelf}`);
  console.log('  上下文：');
  for (const x of c.ctx) console.log(`    ${fmt(x.t)} ${x.self ? '【霄】' : x.name}(${x.uid}): ${x.text}`);
  console.log('');
}
