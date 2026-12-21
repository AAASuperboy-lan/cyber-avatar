// tools/test_plus_one.mjs —— 👍 「+1 跟风只贴表情」离线自测
//   （离线：不连 QQ、不调模型、不发任何消息；只用一个假 transport 收"调了什么动作"）
//
// 守住主人 2026-10-15 的要求：
//   ① 整条消息 trim 后是「+1」或「＋1」→ 贴表情；
//   ② 贴的是 qq_emoji_like（NapCat set_msg_emoji_like），emoji_id 只允许 66 或 182；
//   ③ **绝不出文字**（不调 send_group_msg / 不返回可发送文本）；
//   ④ 开关 behavior.plus_one_like：默认开、显式 false 才关；
//   ⑤ 不是 +1 的（夹着别的话的）不插手，让正常流程接手；
//   ⑥ 接到消息流程里：maybeCasualAction 命中 +1 时返回 true（外层 return → 不再走 AI 文字回复）。
//
// 用法：node tools/test_plus_one.mjs
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

const {
  isPlusOne, normalizePlusOne, plusOneLikeOn, pickPlusOneEmoji,
  maybePlusOneLike, PLUS_ONE_EMOJIS, __resetReactedForTest,
} = await import('../src/plus_one.js');

// ---------- 假 transport：只记录被调用的动作，绝不真的发东西 ----------
function fakeBot() {
  const calls = [];
  return {
    calls,
    transport: { call: async (action, params) => { calls.push({ action, params }); return { status: 'ok', retcode: 0 }; } },
  };
}
const msgsOfText = (calls) => calls.filter((c) => /send_group_msg|send_msg|send_private_msg/.test(c.action));

section('① 认「+1」：单独一条就是 +1 / ＋1（含各种空白与全角）');
for (const t of ['+1', '＋1', ' +1 ', '＋１', '+ 1', '++1', '+1+1', '+＋1']) {
  ok(isPlusOne(t), `认：「${t}」`, '');
}
ok(normalizePlusOne(' ＋ 1 ') === '+1', 'normalizePlusOne 把全角/空白都归一成 +1', normalizePlusOne(' ＋ 1 '));

section('② 不认：夹着别的话 / 别的形态（认错了比不认更糟）');
for (const t of ['+1 是什么意思', '我想+1', '我也+1一下', '+12', '1', '+', '', '   ', '+1吗', '＋1。', '下面+1', '-1', '加一']) {
  ok(!isPlusOne(t), `不认：「${t}」（交给正常流程）`, '');
}

section('③ 开关 behavior.plus_one_like：默认开、只有显式 false 才关');
ok(plusOneLikeOn({}) === true, '空配置 → 开（默认开）');
ok(plusOneLikeOn({ behavior: {} }) === true, 'behavior 里没这个键 → 开');
ok(plusOneLikeOn({ behavior: { plus_one_like: true } }) === true, '显式 true → 开');
ok(plusOneLikeOn({ behavior: { plus_one_like: false } }) === false, '显式 false → 关');
ok(plusOneLikeOn(undefined) === true, 'cfg 为 undefined 也不炸，仍算开');

section('④ 贴表情：只调 set_msg_emoji_like，emoji_id ∈ {66, 182}，不出文字');
{
  const bot = fakeBot();
  __resetReactedForTest();
  const handled = await maybePlusOneLike(bot, { message_id: '700001', text: '＋1', user_id: '90002', name: '路人' }, { behavior: {} }, '990701');
  ok(handled === true, '返回 true（= 这条已处理完，外层不再发文字）');
  ok(bot.calls.length === 1, `只调了 1 个动作（实际 ${bot.calls.length}）`, JSON.stringify(bot.calls.map((c) => c.action)));
  ok(bot.calls[0]?.action === 'set_msg_emoji_like', '动作名是 set_msg_emoji_like', String(bot.calls[0]?.action));
  ok(bot.calls[0]?.params?.message_id === 700001, 'message_id 用的是那条消息的数字 id', JSON.stringify(bot.calls[0]?.params));
  ok(PLUS_ONE_EMOJIS.includes(bot.calls[0]?.params?.emoji_id), 'emoji_id 是 66 或 182', String(bot.calls[0]?.params?.emoji_id));
  ok(bot.calls[0]?.params?.set === true, 'set: true（贴上去而不是取消）');
  ok(msgsOfText(bot.calls).length === 0, '★ 没有发任何文字消息', JSON.stringify(bot.calls.map((c) => c.action)));
}

section('⑤ 一条消息只贴一次（同 id 重放不重复贴）');
{
  const bot = fakeBot();
  __resetReactedForTest();
  await maybePlusOneLike(bot, { message_id: '700002', text: '+1' }, { behavior: {} }, '990701');
  const again = await maybePlusOneLike(bot, { message_id: '700002', text: '+1' }, { behavior: {} }, '990701');
  ok(bot.calls.length === 1, `同一条只贴一次（实际 ${bot.calls.length} 次）`, JSON.stringify(bot.calls.map((c) => c.action)));
  ok(again === true, '第二次仍然返回 true（依然不发文字）');
}

section('⑥ 自己发的 +1 不贴（否则自娱自乐）');
{
  const bot = fakeBot();
  __resetReactedForTest();
  const handled = await maybePlusOneLike(bot, { message_id: '700003', text: '+1', is_self: true }, { behavior: {} }, '990701');
  ok(handled === false && bot.calls.length === 0, 'is_self=true → 不动手，也不拦流程');
}

section('⑦ 开关关掉后：完全不插手（返回 false，让正常流程接手）');
{
  const bot = fakeBot();
  __resetReactedForTest();
  const handled = await maybePlusOneLike(bot, { message_id: '700004', text: '+1' }, { behavior: { plus_one_like: false } }, '990701');
  ok(handled === false, '关掉时返回 false');
  ok(bot.calls.length === 0, '关掉时一个动作都不调');
}

section('⑧ 不是 +1：不插手（不会把正常聊天吞掉）');
{
  const bot = fakeBot();
  __resetReactedForTest();
  const handled = await maybePlusOneLike(bot, { message_id: '700005', text: '+1 是什么意思' }, { behavior: {} }, '990701');
  ok(handled === false && bot.calls.length === 0, '「+1 是什么意思」→ 不插手，让她正常回话');
}

section('⑨ 通道不支持贴表情时：算处理完，但绝不发文字（兼容 mock）');
{
  const bot = { calls: [], transport: {} };      // 没有 call
  __resetReactedForTest();
  const handled = await maybePlusOneLike(bot, { message_id: '700006', text: '+1' }, { behavior: {} }, '990701');
  ok(handled === true, '返回 true（不发文字）');
  ok(bot.calls.length === 0, '没调任何动作');
}

section('⑩ 贴表情抛异常时：也不放它去发文字');
{
  const bot = { calls: [], transport: { call: async () => { throw new Error('1200 Timeout'); } } };
  __resetReactedForTest();
  const handled = await maybePlusOneLike(bot, { message_id: '700007', text: '+1' }, { behavior: {} }, '990701');
  ok(handled === true, '返回 true（宁可少贴一次，也不让她冒出一句话来解释 +1）');
}

section('⑪ 表情在两个里随机挑（多跑几轮应两个都出现过）');
{
  const seen = new Set();
  for (let i = 0; i < 200; i++) seen.add(pickPlusOneEmoji());
  ok([...seen].every((e) => PLUS_ONE_EMOJIS.includes(e)), '挑出来的都在 66/182 里', JSON.stringify([...seen]));
  ok(seen.size === 2, '66 和 182 都会出现', JSON.stringify([...seen]));
}

section('⑫ 接线检查：消息流程里真的调了它，且在关键词自动回复之前');
{
  const qa = readFileSync(join(ROOT, 'src', 'qq_actions.js'), 'utf8');
  const iCall = qa.indexOf('maybePlusOneLike(bot, evt, cfg, gid)');
  const iRules = qa.indexOf('// 1) 关键词自动回复');
  ok(iCall > 0, 'qq_actions.js 里调用了 maybePlusOneLike');
  ok(iRules > 0 && iCall < iRules, '调用点在「关键词自动回复」之前（+1 不会被关键词规则抢成文字）', `iCall=${iCall} iRules=${iRules}`);
  ok(qa.includes('if (await maybePlusOneLike'), '用的是 if (await …) { … return true; } 的拦截写法');
  const ex = JSON.parse(readFileSync(join(ROOT, 'config.example.json'), 'utf8'));
  ok(ex.behavior?.plus_one_like === true, 'config.example.json 里有 behavior.plus_one_like = true', JSON.stringify(ex.behavior?.plus_one_like));
  const su = readFileSync(join(ROOT, 'src', 'selfupgrade.js'), 'utf8');
  ok(/['"]behavior\.plus_one_like['"]/.test(su), 'selfupgrade.js 可调白名单里有 behavior.plus_one_like');
  const bo = readFileSync(join(ROOT, 'src', 'bot.js'), 'utf8');
  ok(bo.includes("'behavior.plus_one_like'"), 'bot.js 里能通过「调参数 加一贴表情 开/关」改到它');
}

console.log(`\n结果：通过 ${pass} 条，失败 ${fail} 条${fail ? '（有失败）' : '（全绿）'}`);
process.exit(fail ? 1 : 0);
