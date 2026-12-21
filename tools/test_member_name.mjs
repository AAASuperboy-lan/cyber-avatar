// 🧪 按群友名字的**简称**找人（2026-10-10 爸爸："她没法通过群友名字的简称来找人"）
// 以前只有"完全相同"才算命中 → 「六哉万也」找不到「还有5天放假-六哉万也」。
// 现在：完全相同 > 前缀 > 包含；**同分就是歧义**（2026-10-15 新口径：绝不按"最近活跃"猜）。
//   ⚠ 2026-10-15 改了 ⑤ 的断言：以前这里允许 `fuzzy-recent`（"按最近活跃取"），
//     而那条猜法正是 15:34 那次事故的放大器（把「六哉」安到了本群名片带这三个字的另一个人头上，
//     真六哉是别的群的另一个号）。现在同分**必须**返回 ambiguous，不许命中任何一个人。
// 用法：node tools/test_member_name.mjs      （只读她的真实档案，不写任何东西）
import { listMembers } from '../src/people.js';
import { resolveMemberByName } from '../src/memory.js';

let pass = 0; const failed = [];
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ✅ ' + name); } else { failed.push(name); console.log('  ❌ ' + name + (extra ? '\n       → ' + extra : '')); } };

// 挑一个"名字里带分隔符/很长"的真实群友，用它的后半段当简称
// 🩸 2026-10-17 修（数据变了就误报）：原来只挑「名字够长 + 带分隔符」，结果挑到了
//   「weisen-Lyra」，而**本群现在真的另有一个群友就叫「Lyra」(3664375241)** ——
//   于是 resolveMemberByName('Lyra') 正确地返回 exact 命中那个人，测试却断言"应该命中 weisen-Lyra"。
//   代码没错，是取样条件不够严：简称必须是**唯一**指向他的（别正好是别人的全名、也别被别人名字包含）。
const GID = '100000002';
const members = listMembers(GID).filter((m) => m && m.qq && m.name);
console.log(`本群（${GID}）档案里的群友：${members.length} 人\n`);

const others = (m) => members.filter((o) => String(o.qq) !== String(m.qq));
/** 这个简称是不是只指向他一个人（没人的全名正好等于它、也没有别人名字包含它） */
const uniqueFor = (m, token) => {
  if (!token || token.length < 2) return false;
  const rest = others(m);
  if (rest.some((o) => o.name === token)) return false;
  return rest.filter((o) => String(o.name).includes(token)).length === 0;
};

let longOne = null;
let short = '';
for (const m of members.filter((x) => x.name.length >= 6)) {
  const parts = m.name.split(/[-_·\s]/).map((s) => s.trim()).filter(Boolean);
  const suf = parts.length > 1 ? parts[parts.length - 1] : m.name.slice(-3);
  if (uniqueFor(m, suf)) { longOne = m; short = suf; break; }
}
if (!longOne) {
  console.log('  （本群没有"简称唯一指向他"的群友——不是 bug，跳过简称类断言）');
  process.exit(0);
}
console.log(`  测试对象：「${longOne.name}」(${longOne.qq})  → 简称用「${short}」（本群里只有他这么叫）\n`);

console.log('== ① 完全相同仍然命中 ==');
{
  const r = resolveMemberByName(GID, longOne.name);
  ok(r.hit && String(r.hit.qq) === String(longOne.qq) && r.why === 'exact', '全名 → exact 命中', JSON.stringify({ why: r.why, qq: r.hit && r.hit.qq }));
}

console.log('\n== ② 简称（后缀/包含）要能找到人 ==');
{
  const r = resolveMemberByName(GID, short);
  ok(r.hit && String(r.hit.qq) === String(longOne.qq), `简称「${short}」→ 找到「${longOne.name}」`, JSON.stringify({ why: r.why, hit: r.hit && r.hit.name, candidates: r.candidates }));
  ok(r.why !== 'exact', '而且说明这是"简称命中"而不是全名', r.why);
}

console.log('\n== ③ 前缀也算 ==');
{
  const pre = longOne.name.slice(0, Math.max(2, Math.floor(longOne.name.length / 2)));
  // 前缀同样得是**唯一**指向他的，否则"命中别人"是对的（跟简称一个道理）
  if (!uniqueFor(longOne, pre) && pre !== longOne.name) {
    console.log(`  （前缀「${pre}」在本群里也指向别人 → 跳过；这属于歧义，不是 bug）`);
  } else {
    const r = resolveMemberByName(GID, pre);
    ok(r.hit && String(r.hit.qq) === String(longOne.qq), `前缀「${pre}」也能找到`, JSON.stringify({ why: r.why, hit: r.hit && r.hit.name }));
  }
}

console.log('\n== ④ 找不到的人：明确说找不到，不许乱指 ==');
{
  const r = resolveMemberByName(GID, '这个人肯定不在本群zzz不存在');
  ok(!r.hit && r.why === 'not-found', '不存在的名字 → not-found（不乱指）', JSON.stringify(r));
  const r2 = resolveMemberByName(GID, '');
  ok(!r2.hit, '空名字 → 不命中', JSON.stringify(r2));
}

console.log('\n== ⑤ 歧义：多个人都对得上时，**不许猜**（2026-10-15 新口径：同分即歧义）==');
{
  // 找一个"能对上多个人、而且最高分并列"的查询：扫群友名字里的 2 字片段，挑第一个同分 ≥2 的。
  // （⚠ 不能用单字查：2026-10-15 起前缀/包含要求短边 ≥2 字，免得"任意含 z 的名字"命中叫「Z」的群友）
  const norm = (s) => String(s || '').replace(/\s+/g, '').toLowerCase();
  const scoreOf = (name, q) => {
    const n = norm(name);
    if (!n || n === q) return n === q ? 3 : 0;
    if (Math.min(n.length, q.length) < 2) return 0;
    if (n.startsWith(q) || q.startsWith(n)) return 2;
    if (n.includes(q) || q.includes(n)) return 1;
    return 0;
  };
  let ambiguousQuery = '';
  let topCount = 0;
  outer:
  for (const m of members) {
    const n = norm(m.name);
    for (let i = 0; i + 2 <= n.length; i++) {
      const q = n.slice(i, i + 2);
      if (!q.trim()) continue;
      const scores = members.map((x) => scoreOf(x.name, q)).filter((s) => s > 0);
      if (!scores.length) continue;
      const top = Math.max(...scores);
      const c = scores.filter((s) => s === top).length;
      if (c >= 2) { ambiguousQuery = q; topCount = c; break outer; }
    }
  }
  if (!ambiguousQuery) { ok(true, '（本群构造不出"同分并列"的查询，跳过）'); }
  else {
    console.log(`  （用「${ambiguousQuery}」做查询：本群有 ${topCount} 个人同分对得上）`);
    const r = resolveMemberByName(GID, ambiguousQuery);
    ok(!r.hit && r.why === 'ambiguous',
      `「${ambiguousQuery}」同分 ${topCount} 个人 → ambiguous，**不命中任何一个人**（不再按"最近活跃"取）`,
      JSON.stringify({ why: r.why, hit: r.hit && r.hit.name }));
    ok(Array.isArray(r.candidates) && r.candidates.length >= 2, '候选人全部列出来了（≥2 个）', JSON.stringify(r.candidates));
    ok((r.candidates || []).every((c) => /\(\d{5,}\)$/.test(c)), '候选带上 QQ（形如 昵称(QQ)），可以直接念出来', JSON.stringify(r.candidates));
  }
}

console.log(`\n结果：${pass} 通过 / ${failed.length} 失败\n`);
if (failed.length) { console.log('失败项：\n  - ' + failed.join('\n  - ')); process.exit(1); }
process.exit(0);
