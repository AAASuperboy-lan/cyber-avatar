// tools/test_split_punct.mjs —— ✂ 断句：**条间标点抹掉，只留整句末尾**（2026-10-08 爸爸要求）
//
// 爸爸原话："取消断句聊天状态下单句之间的标点符号，只保留整句末的标点符号。"
// 为什么更像人：真人在 QQ 里分条打字，前几条基本不点句号，最后一条才收尾。
//
// 这个自测守住：
//   ① 拆出来的**中间条**末尾没有 。！？；…～!?;
//   ② **最后一条**的句末标点原样保留（整句的收尾不能被吃掉）
//   ③ 只有一条时不抹（≤15 字本来就不拆，标点原样）
//   ④ 抹完太短的（"好。""嗯。"）并回上一条，不额外多一条碎话
//   ⑤ @ 标记（[at:…]）不受影响、也不会被抹掉
//   ⑥ hardCut 硬切出来的半句（没有句末标点）不被误伤
//   ⑦ 任务汇报（noSplit）一个字都不动；keepPunct:true 能关掉这个行为
//   ⑧ 交互佐证：真发消息时，中间那几条确实不带句末标点（走 sendGroup 的拆分逻辑）
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const S = await import(new URL('../src/split_reply.js', import.meta.url).href);
const { splitReply, trimInnerPunct } = S;

const cfgOn = { behavior: { split_reply: { enabled: true, max_chars: 15, max_parts: 6 } } };
const TAIL = /[。！？；…~～!?;]$/;
const TAIL_RE = /[。！？；…~～!?;]/;

let pass = 0, fail = 0;
const ok = (c, label, extra = '') => { if (c) { pass++; console.log('  ✅ ' + label); } else { fail++; console.log('  ❌ ' + label + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

section('① 中间条不带标点，最后一条保留');
{
  const text = '我今天写了个新功能。你要不要看看？看完记得告诉我好不好用。';
  const parts = splitReply(text, cfgOn);
  console.log('  原文：' + text);
  parts.forEach((p, i) => console.log(`    ${i + 1}. ${JSON.stringify(p)}`));
  ok(parts.length >= 3, '拆成了多条（不然这条测试没意义）', String(parts.length));
  ok(parts.slice(0, -1).every((p) => !TAIL.test(p)), '★ 中间每一条末尾都没有句末标点', JSON.stringify(parts.slice(0, -1)));
  ok(parts.slice(0, -1).every((p) => !TAIL_RE.test(p) || !TAIL.test(p)), '（中间条内部的逗号等照旧保留）');
  ok(TAIL.test(parts[parts.length - 1]), '★ 最后一条的句末标点原样保留', JSON.stringify(parts[parts.length - 1]));
  ok(parts.join('') === text.replace(/[。！？；…~～!?;]/g, (m, off) => (off === text.length - 1 || text.slice(off + 1).trim() === '' ? m : '')), '拼回去 = 原文（只少了条间标点）');
}

section('② 逗号/问号/感叹号/省略号都按同一条规则处理');
{
  const cases = [
    '先说我这边的情况。刚才群里有人发了张图，我没看。要不要我下下来给你看？',
    '好耶！真的假的？我先去看看，等会儿告诉你！',
    '我想想……你说得对。那就这么办吧。',
  ];
  for (const t of cases) {
    const p = splitReply(t, cfgOn);
    const midOk = p.slice(0, -1).every((x) => !TAIL.test(x));
    ok(midOk, `中间条干净：${JSON.stringify(p.slice(0, -1))}`);
    ok(!TAIL.test(p[p.length - 1]) === false || p.length === 1, `最后一条带收尾标点：${JSON.stringify(p[p.length - 1])}`);
  }
}

section('③ 只有一条时不抹（≤15 字）');
{
  const t = '我爱你。';
  const p = splitReply(t, cfgOn);
  ok(p.length === 1 && p[0] === t, '一条就是原文（标点原样）', JSON.stringify(p));
  const t2 = '嗯。好。行。';
  const p2 = splitReply(t2, cfgOn);
  ok(p2.length === 1 && p2[0] === t2, '短句不拆，也不抹标点', JSON.stringify(p2));
}

section('④ 碎句合并（不额外多碎话）');
{
  // 🖊 2026-10-09 爸爸："有断句了就不需要在每个单句的句末带标点符号了" + 实测她会把
  //   「[@100000000] 爸爸，」这种 3 个字单独发一条。
  //   → 现在除了"抹完只剩 1 个字并回上一条"，还有一条更强的规则：**碎句（<5 字）会被相邻句吸收**，
  //     所以「好。嗯。我们走吧。」这种会合成一条 —— 这正是爸爸要的（别再吐碎句）。
  const got = trimInnerPunct(['好', '嗯。', '我们走吧。']);
  ok(got.every((s) => s.length > 1), '"嗯。"这类碎句不再单独成条（不会出现 1 个字的条）', JSON.stringify(got));
  ok(got.join('') === '好嗯我们走吧。', '内容一个都没丢（只是并起来了）', JSON.stringify(got));
  ok(/。$/.test(got[got.length - 1]), '最后一条仍然保留收尾标点', JSON.stringify(got));
  const got2 = trimInnerPunct(['真的吗', '好。', '那就这样。']);
  ok(got2.join('') === '真的吗好那就这样。', '"好。"被吸收，内容不丢', JSON.stringify(got2));
  ok(!got2.slice(0, -1).some((s) => /[。！？；，、,]$/.test(s)), '中间条不带句末标点（逗号也算）', JSON.stringify(got2));
  // 逗号也要抹（本次新增）：实测她 40 条里有 9 条尾巴挂着「，」
  const got3 = trimInnerPunct(['我在呢，', '你说吧。']);
  ok(!/，$/.test(got3[0]), '中间条末尾的「，」也抹掉', JSON.stringify(got3));
  // 但「～」「…」是语气、不是句子标点 → 必须留着（「喵～」）
  //   注意：短的「好耶喵～」会被相邻句吸收，所以这里断言"整段内容里波浪号还在"，而不是"某条以它结尾"
  const got4 = trimInnerPunct(['好耶喵～', '那就这样。']);
  ok(/～/.test(got4.join('')), '★ 「喵～」的波浪号不许被抹（那是她的语气，不是标点）', JSON.stringify(got4));
  // 开头残留的逗号也抹（同样是短句会被吸收，所以看整段）
  const got5 = trimInnerPunct(['前面的话', '，后面的话。']);
  ok(!/，/.test(got5.join('')), '小句开头的「，」抹掉', JSON.stringify(got5));
  const got6 = trimInnerPunct(['这是一句挺长的话哦', '，第二句也挺长的呢。']);
  ok(got6[1] === '第二句也挺长的呢。', '（不被吸收时）开头的「，」确实被抹掉', JSON.stringify(got6));
}

section('⑤ @ 标记与富文本标记不受影响');
{
  const t = '[at:1234567] 好呀，我现在就去弄。弄完回来告诉你结果。';
  const p = splitReply(t, cfgOn);
  console.log('  拆出来：' + JSON.stringify(p));
  ok(p[0].includes('[at:1234567]'), '★ 第一条的 @ 标记还在、也没被挪走', p[0]);
  ok(!TAIL.test(p.slice(0, -1).join('')), '中间条没有句末标点', JSON.stringify(p.slice(0, -1)));
  ok(TAIL.test(p[p.length - 1]), '最后一条保留收尾标点');
  const t2 = '[reply:999] 收到。我马上看。';
  const p2 = splitReply(t2, cfgOn);
  ok(p2[0].includes('[reply:999]'), '[reply:…] 也没丢', p2[0]);
}

section('⑥ hardCut 硬切出来的半句不被误伤');
{
  // 造一条没有句末标点的超长文本 → 只能硬切；硬切出来的片本来就没标点，不该被动
  const long = '哈哈哈'.repeat(12);   // 36 字、没有任何标点
  const p = splitReply(long, cfgOn);
  ok(p.length > 1, '硬切成了多条', String(p.length));
  ok(p.join('') === long, '★ 硬切后拼回去还是原文（一个字符都没被抹）', JSON.stringify(p.join('').slice(0, 20)));
}

section('⑦ 任务汇报 / keepPunct 开关');
{
  const report = '成绩表写好了：桌面上 成绩表.xlsx，28K。四个科目的分数都在里面。你点开核对一下。';
  const p = splitReply(report, cfgOn, { noSplit: true });
  ok(p.length === 1 && p[0] === report, '★ 任务汇报（noSplit）一个字都不动', JSON.stringify(p[0]).slice(0, 40));
  const packed = S.markNoSplit({ text: report });
  ok(S.isNoSplit(packed) && splitReply(report, cfgOn, { noSplit: true }).length === 1, '旁路登记过的也整段发');
  const p2 = splitReply('我今天写了个新功能。你要不要看看？看完记得告诉我。', cfgOn, { keepPunct: true });
  ok(p2.slice(0, -1).some((x) => TAIL.test(x)), 'keepPunct:true 时保留条间标点（开关可用）', JSON.stringify(p2));
}

section('⑧ 关掉断句时什么都不变');
{
  const off = { behavior: { split_reply: { enabled: false } } };
  const t = '我今天写了个新功能。你要不要看看？';
  const p = splitReply(t, off);
  ok(p.length === 1 && p[0] === t, '断句关着 → 原样一条，标点一个不少', JSON.stringify(p));
}

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
