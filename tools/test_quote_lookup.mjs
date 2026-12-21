// 离线自测：引用原话回查（2026-10-30 爸爸：「她现在没法看到引用的内容」）
// 验证：消息落盘时记住 mid→原话 → 别人引用那条时，segmentsToText 能把原话拼进去
import { rememberQuoted, lookupQuoted, resetQuoteIndex, quoteIndexStats } from '../src/quote_cache.js';
import { segmentsToText } from '../src/utils.js';

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✔ ' + l); } else { fail++; console.log('  ✘ ' + l + (extra ? '   ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

section('① 索引：记住 / 回查');
resetQuoteIndex();
ok(rememberQuoted('g1', '1001', '她说这个视频真好笑', '张三') === true, '记住一条');
const hit = lookupQuoted('g1', '1001');
ok(hit && hit.text.includes('真好笑') && hit.name === '张三', '按 mid 查回来了', JSON.stringify(hit));
ok(lookupQuoted('g1', '9999') === null, '查不到的返回 null（不瞎编）');
ok(lookupQuoted('g2', '1001') === null, '★ 会话隔离：g2 查不到 g1 的消息');

section('② 引用消息的正文：带原话');
resetQuoteIndex();
rememberQuoted('123', '555', '我昨天说的那个插件叫啥', '李四');
const segs = [{ type: 'reply', data: { id: '555' } }, { type: 'text', data: { text: ' 你还记得吗' } }];
const withQuote = segmentsToText(segs, (mid) => lookupQuoted('123', mid));
ok(withQuote.includes('李四') && withQuote.includes('插件叫啥'), '引用原话拼进去了', withQuote);
const noIndex = segmentsToText([{ type: 'reply', data: { id: '777' } }], (mid) => lookupQuoted('123', mid));
ok(/原话未取到/.test(noIndex), '★ 查不到就明说"原话未取到"，绝不编', noIndex);
const noLookup = segmentsToText([{ type: 'reply', data: { id: '555' } }]);
ok(/原话未取到|回复/.test(noLookup), '不传 lookup 也不崩（老调用点兼容）', noLookup);

section('③ 边界');
resetQuoteIndex();
ok(rememberQuoted('g1', '', 'x', 'y') === false, '空 mid 不记');
ok(rememberQuoted('g1', '9', '', 'y') === false, '空正文不记');
rememberQuoted('g1', '1', 'a'.repeat(500), 'n');
ok((lookupQuoted('g1', '1').text || '').length <= 300, '正文截断到 300 字（不撑爆上下文）');
const st = quoteIndexStats();
ok(st.g1 >= 1, '索引规模可查', JSON.stringify(st));

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
