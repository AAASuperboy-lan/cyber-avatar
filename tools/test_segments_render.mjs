// 🧪 收到"怪段"时的正文渲染：绝不许出现 [object Object]
// ─────────────────────────────────────────────────────────────────────────────
// 现场（2026-10-08）：群里/私聊有消息渲染成 `[object Object],[object Object]`，
//   她读不懂、爸爸也在控制台里看到这串东西。根因=某段 data 里塞的是对象/数组，
//   而 segmentsToText 直接 `text += d.text` 拼了进去（= String(对象数组)）。
// 这个自测钉住：① 有人话的 → 用那句话；② 没人话的 → 一个字都不拼；③ 任何情况都不许出现 [object Object]。
// 用法：node tools/test_segments_render.mjs
import { segmentsToText } from '../src/utils.js';

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };
const t = (segs) => segmentsToText(segs);

console.log('\n== ① 正常段照旧 ==');
ok(t([{ type: 'text', data: { text: '你好' } }, { type: 'at', data: { qq: '123456' } }]) === '你好[@123456]', '文本 + @');
ok(t([{ type: 'image', data: {} }, { type: 'text', data: { text: ' 看这个' } }]) === '[图片] 看这个', '图片 + 文本');
ok(t([{ type: 'reply', data: { id: '9' } }, { type: 'face', data: { id: 14 } }]) === '[回复9][表情14]', '回复 + 表情');
ok(t([{ type: 'file', data: { name: '报告.docx', size: 2048 } }]) === '[文件:报告.docx(2KB)]', '文件带名字大小');
ok(t([{ type: 'mface', data: {} }]) === '[表情包]', '表情包（不再掉到兜底 [undefined]）');

console.log('\n== ② data.text 是对象/数组（就是那个 bug）==');
const bad1 = [{ type: 'text', data: { text: [{ a: 1 }, { b: 2 }] } }];
ok(!t(bad1).includes('[object Object]'), '对象数组 → 不出现 [object Object]', t(bad1));
ok(t(bad1) === '', '且一个字都不拼（宁可不显示）', JSON.stringify(t(bad1)));
const bad2 = [{ type: 'text', data: { text: { foo: 1 } } }];
ok(t(bad2) === '' && !t(bad2).includes('[object Object]'), '单个对象 → 也不出现 [object Object]', JSON.stringify(t(bad2)));
const sniff = [{ type: 'text', data: { text: { summary: '一只猫', other: 1 } } }];
ok(t(sniff) === '一只猫', '★ 对象里有人话（summary/title/name…）→ 用那句话', JSON.stringify(t(sniff)));
const mixed = [{ type: 'text', data: { text: '前面的话' } }, { type: 'text', data: { text: [{ x: 1 }] } }, { type: 'at', data: { qq: '7' } }];
ok(t(mixed) === '前面的话[@7]', '坏段夹在中间 → 只丢它自己，别的不受影响', JSON.stringify(t(mixed)));

console.log('\n== ③ 兜底：别处漏进来的字面 [object Object] 也会被清掉 ==');
ok(!t([{ type: 'text', data: { text: 'hi [object Object] there' } }]).includes('[object Object]'), '文本里本来就带 [object Object] → 清掉');
ok(t('不是数组时也能吃') === '不是数组时也能吃', '非数组入参不炸');
ok(t(null) === '' && t(undefined) === '', 'null/undefined 返回空串');

console.log('\n== ④ 发出去那条路（richToMessage）也不许带 [object Object] ==');
{
  const { richToMessage } = await import('../src/utils.js');
  const r1 = richToMessage('你好 [object Object] 爸爸');
  const out1 = r1.kind === 'text' ? r1.text : r1.segments.map((s) => String(s.data?.text || '')).join('');
  ok(!out1.includes('[object Object]'), '★ 她要发的话里带 [object Object] → 发出去前被清掉', JSON.stringify(out1));
  const r2 = richToMessage('好耶[face:14]', { allowFace: true });
  ok(r2.kind === 'array' && r2.segments.some((s) => s.type === 'face'), '（allowFace:true 时）表情标记照旧转成真表情（没被兜底误伤）');
  // 🚫 2026-10-09 爸爸："禁止她发表情吧" —— 默认就是**不发** QQ 表情（标记一律丢掉，绝不当文本发出去）
  const r3 = richToMessage('好耶[face:14]');
  const r3segs = r3.kind === 'array' ? r3.segments : [{ type: 'text', data: { text: r3.text } }];
  ok(r3segs.every((s) => s.type !== 'face') && r3segs.map((s) => s.data.text || '').join('') === '好耶', '★ 默认禁止表情：[face:14] 被丢掉，只剩正文', JSON.stringify(r3segs));
  const r4 = richToMessage('晚安～做个好梦喵[表情14]');
  ok(!JSON.stringify(r4).includes('[object Object]') && !JSON.stringify(r4).includes('face'), '默认禁止表情：中文写法 [表情14] 也一样丢掉', JSON.stringify(r4));
}

console.log('\n== ⑤ 极端形状也不许吐出 [object Object] ==');
ok(!t({ type: 'text', data: { text: 'hi' } }).includes('[object Object]'), 'message 不是数组（单个段对象）→ 也要正常读出来', JSON.stringify(t({ type: 'text', data: { text: 'hi' } })));
ok(t({ some: 'thing' }) === '', '不是数组、也没有 text → 空串，不炸');
ok(!t([{ type: { a: 1 }, data: {} }]).includes('[object Object]'), '★ 段的 type 本身是对象 → 也不出现 [object Object]', JSON.stringify(t([{ type: { a: 1 }, data: {} }])));
ok(t([{ type: { a: 1 }, data: {} }, { type: 'text', data: { text: '好' } }]) === '好', '坏段被跳过，好段照常保留', JSON.stringify(t([{ type: { a: 1 }, data: {} }, { type: 'text', data: { text: '好' } }])));
ok(!t([{ type: 'unknown_thing', data: { x: 1 } }]).includes('[object Object]'), '未知段类型 → 走 [类型名] 分支，不出现 [object Object]', JSON.stringify(t([{ type: 'unknown_thing', data: { x: 1 } }])));

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
