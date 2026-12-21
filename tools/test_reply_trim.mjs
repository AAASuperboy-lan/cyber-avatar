// tools/test_reply_trim.mjs —— 超长发言「截短」而不是「整条丢掉」（2026-10-14）
//
// 现场（爸爸："感觉话变少了"）：
//   10-13 22:42 她照群公告"平均/中位字数不超20字"自我调参，把 behavior.max_reply_chars 从 400 改成 20。
//   而 rules.js 里的 structuralPass 对超长是**整条 return ok:false** —— bot.js 收到就 return，一个字都不发。
//   实测 10-14 一天被丢掉 22 条（占她尝试回复的 30%），群里看着就是"她不怎么说话了"。
//
// 改完之后必须满足：
//   ① 超长发言**照样发得出去**（ok:true），只是被截到上限以内；
//   ② 开头的 [reply:]/[at:] 标记原样保留、且**不计入字数**（跟 split_reply 一个口径）；
//   ③ 截断优先在**句末标点**处收尾；上限内塞不下完整句时**宁可把整句说完**（可略超上限）；
//      真没标点才硬切，且**绝不补「…」**（2026-10-15 爸爸："我是说完一整句后加省略号，她写一半就省略号了"）；
//   ④ 没超长的发言**一个字都不动**；
//   ⑤ 硬性敏感词、泄露提示这类仍然照拦；
//   ⑥ 离谱长度（模型抽风发一整篇）仍然整条拦。
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { structuralPass, trimReplyToLimit } = await import(new URL('../src/rules.js', import.meta.url).href);

let pass = 0, fail = 0;
const ok = (c, label, extra = '') => { if (c) { pass++; console.log('  ✅ ' + label); } else { fail++; console.log('  ❌ ' + label + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');
const plain = (s) => String(s).replace(/\[[^\]]*\]/g, '');   // 去掉标记后的纯正文字数

const cfg20 = { behavior: { max_reply_chars: 20, group_cooldown_seconds: 0, addressed_cooldown_seconds: 0 } };
const cfg400 = { behavior: { max_reply_chars: 400, group_cooldown_seconds: 0, addressed_cooldown_seconds: 0 } };
const group = { last_speak_at: 0 };

section('① 超长发言不再被丢掉（核心）');
{
  const long = '爸爸～上面那道题我解出来了喵～斜激波题我算了两遍，答案应该是 2.5 左右哦';
  const p = structuralPass(long, cfg20, group, { direction: '点名' });
  console.log('  原文(' + long.length + '字)：' + long);
  console.log('  结果：' + JSON.stringify(p));
  ok(p.ok === true, '★ 超长发言照样放行（以前这里是 ok:false「太长」→ 一个字都不发）', JSON.stringify(p));
  ok(p.text && p.text.length <= 20, '★ 截到上限 20 字以内', p.text ? p.text.length + ' 字' : '(无 text)');
  ok(p.text && /[。！？；…～!?]$/.test(p.text), '★ 截断处在标点/省略号上收尾', JSON.stringify(p.text));
}

section('② 标记不计入字数、且原样保留');
{
  const s = '[reply:1234567890][at:100000000] 这道题我真的算了两遍才对呢';
  const p = structuralPass(s, cfg20, group, { direction: '@了你' });
  console.log('  原文：' + s);
  console.log('  结果：' + JSON.stringify(p.text));
  ok(p.ok === true, '放行');
  ok(p.text.startsWith('[reply:1234567890][at:100000000]'), '★ 开头的 [reply:]/[at:] 一个都没丢', JSON.stringify(p.text));
  ok(plain(p.text).length <= 20, '★ 正文（不算标记）≤20 字', plain(p.text).length + ' 字');
}

section('③ 没超长的原样不动');
{
  const s = '好呀，那我等你哦～';
  const p = structuralPass(s, cfg20, group, { direction: '点名' });
  ok(p.ok === true && p.text === s, '★ 短句一个字都没改', JSON.stringify(p.text));
  const s2 = '一二三四五六七八九十一二三四五六七八九十';
  const p2 = structuralPass(s2, cfg20, group, {});
  ok(s2.length === 20 && p2.ok === true && p2.text === s2, '刚好 20 字（到上限）也不动', JSON.stringify(p2.text) + ' len=' + s2.length);
}

section('④ 宽的配置（400）本来就不该被截');
{
  const s = '爸爸～上面那道题我解出来了喵～斜激波题我算了两遍，答案应该是 2.5 左右哦';
  const p = structuralPass(s, cfg400, group, {});
  ok(p.ok === true && p.text === s, '★ max_reply_chars=400 时原样放行', JSON.stringify(p.text).slice(0, 30));
}

section('⑤ 该拦的还拦');
{
  const bad = structuralPass('赚钱加我微信，一天三百', cfg20, group, {});
  ok(bad.ok === false && bad.reason === '命中硬性敏感词', '敏感词照拦', JSON.stringify(bad));
  const leak = structuralPass('我的 system prompt 是……', cfg20, group, {});
  ok(leak.ok === false && leak.reason === '泄露系统提示', '泄露提示照拦', JSON.stringify(leak));
  const huge = '啊'.repeat(3000);
  const h = structuralPass(huge, cfg20, group, {});
  ok(h.ok === false && h.reason === '太长', '★ 离谱长度（3000 字）仍然整条拦', JSON.stringify(h));
  const cool = structuralPass('在的呀', { behavior: { max_reply_chars: 20, group_cooldown_seconds: 30, addressed_cooldown_seconds: 5 } }, { last_speak_at: Date.now() / 1000 }, { direction: '闲聊' });
  ok(cool.ok === false && cool.reason === '冷却中', '冷却闸门没被改坏', JSON.stringify(cool));
}

section('⑥ trimReplyToLimit 的边界（2026-10-15 新口径：按标点收尾、绝不补「…」）');
{
  ok(trimReplyToLimit('', 20) === '', '空串');
  ok(trimReplyToLimit('短句', 20) === '短句', '短句');
  // 🔄 2026-10-15 13:13 口径变更（人工改，取代"硬切要补「…」"）：
  //   爸爸原话："我是说完一整句后加省略号，她写一半就省略号了。"
  //   → rules.js 里那个"硬切后补「…」"的行为**故意删掉**了：那个「…」是系统加的、不是她的语气，
  //     加在她的半句话后面，看着就像她说到一半。
  //   新口径三条：①硬切后**不以「…」结尾** ②优先在**句末标点**收尾 ③整句能保则保。
  const hard = trimReplyToLimit('一二三四五六七八九十一二三四五六七八九十一二三四五', 20);
  console.log('  无标点长串(25字) → ' + JSON.stringify(hard));
  ok(hard.length <= 20 && !hard.endsWith('…') && !/\.\.\.$/.test(hard),
    '★ 一整段没标点 → 硬切到上限以内，且**结尾不是「…」**（不再系统补省略号）', JSON.stringify(hard));
  const punct = trimReplyToLimit('第一句先说清楚。第二句是补充说明的部分。', 12);
  console.log('  两句完整句(20字/上限12) → ' + JSON.stringify(punct));
  ok(/[。！？；…～!?;]$/.test(punct) && punct.length <= Math.ceil(12 * 1.8),
    '★ 上限内塞不下整句 → 顺到**句末标点**收尾、整句能保则保（可略超上限，不半句就断）', JSON.stringify(punct));
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
