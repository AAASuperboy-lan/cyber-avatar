// 🧪 近重复发言（2026-10-10 现场：同一件事隔 2 秒换个说法又说一遍）
//   「[回复] 几年没碰，手指头还记得吗喵～」 + 「[回复] 几年没碰，手还记得吗？」
// 规则：**只对同一条触发消息**拦近重复（不同的人各自说同样的话，仍然各回一条）。
// 用法：node tools/test_near_dup.mjs
import { createDedupStore, textSimilarity, normSendText } from '../src/dedup.js';

let pass = 0; const failed = [];
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ✅ ' + name); } else { failed.push(name); console.log('  ❌ ' + name + (extra ? '\n       → ' + extra : '')); } };

const A = '[回复668723777] 几年没碰，手指头还记得吗喵～';
const B = '[回复668723777] 几年没碰，手还记得吗？';
const MID = '668723777';

console.log('\n== ① 相似度本身 ==');
{
  const r = textSimilarity(normSendText(A), normSendText(B));
  console.log(`  那两句的相似度 = ${r.toFixed(2)}`);
  ok(r >= 0.6, '同一件事换个说法 ≥ 0.6（能判成近重复）', r.toFixed(2));
  const r2 = textSimilarity(normSendText('高考加油，冲鸭～'), normSendText('今天天气不错'));
  ok(r2 < 0.6, '完全不相干的句子里相似度 < 0.6（不会误杀）', r2.toFixed(2));
}

console.log('\n== ② 同一条触发消息下的近重复 → 拦 ==');
{
  const d = createDedupStore();
  d.rememberSend('g1', A, { mid: MID });
  const r = d.checkSend('g1', B, { mid: MID });
  ok(r.skip === true && r.why === 'near', '第二条被拦（why=near）', JSON.stringify({ skip: r.skip, why: r.why, ratio: r.ratio }));
}

console.log('\n== ③ ★ 不同触发消息 → 一律放行（那条规矩不能破）==');
{
  const d = createDedupStore();
  d.rememberSend('g1', A, { mid: '111' });
  const same = d.checkSend('g1', A, { mid: '222' });
  ok(same.skip === false, '两个人说了**一模一样**的话 → 各回一条（不拦）', JSON.stringify(same));
  const near = d.checkSend('g1', B, { mid: '333' });
  ok(near.skip === false, '两个人说了**几乎一样**的话 → 也不拦', JSON.stringify(near));
}

console.log('\n== ④ 同一条触发消息、内容不相干 → 不拦 ==');
{
  const d = createDedupStore();
  d.rememberSend('g1', '好的，我这就去看', { mid: MID });
  const r = d.checkSend('g1', '今天群里真热闹啊', { mid: MID });
  ok(r.skip === false, '同一人同一轮说两件不同的事 → 放行', JSON.stringify(r));
}

console.log('\n== ⑤ 完全相同仍然按老规则拦 ==');
{
  const d = createDedupStore();
  d.rememberSend('g1', A, { mid: MID });
  const r = d.checkSend('g1', A, { mid: MID });
  ok(r.skip === true && r.why === 'text', '逐字相同 → why=text（老规则还在）', JSON.stringify({ skip: r.skip, why: r.why }));
}

console.log(`\n结果：${pass} 通过 / ${failed.length} 失败\n`);
if (failed.length) { console.log('失败项：\n  - ' + failed.join('\n  - ')); process.exit(1); }
process.exit(0);
