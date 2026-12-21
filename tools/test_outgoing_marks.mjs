// 🧪 发出去的东西里绝不许有 [object Object]（2026-10-09 事故自测）
// ─────────────────────────────────────────────────────────────────────────────
// 现场：她在群里显示成
//   [00:27:32] "[object Object],[object Object],[object Object]"
//   [00:35:55] "[object Object],[object Object]"
// （爸爸："你为什么一直在输出占位符"；同群群友："系统错误了？"）
//
// 根因链（已复现）：
//   bot.js 里 `sendText = rich.segments`（**段数组**）→ transport.sendGroup(gid, sendText)
//   → split_reply.js `String(text)` = "[object Object],[object Object]…" → 真的发到 QQ。
//   触发条件 = 回复里带 [@某人]/[表情N] 这类标记（所以"有时好有时坏"）。
//
// 这个自测钉住三层：
//   ① replyHasWords：有话说才发文字（纯戳一戳/纯图不发空消息）；
//   ② 发送层收到段数组时先转成可读文本（绝不让 String(数组) 溜进去）；
//   ③ scrubObjObject：出口最后一道网，擦掉 + 留证。
// 用法：node tools/test_outgoing_marks.mjs
import { richToMessage, segmentsToText, replyHasWords, scrubObjObject, dropFaceSegments } from '../src/utils.js';
import { splitReply, stripSplitTag } from '../src/split_reply.js';

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };
const BAD = '[object Object]';

console.log('\n== ① replyHasWords：只有人话才算"有话说" ==');
ok(replyHasWords(richToMessage('你好呀'), '你好呀') === true, '纯文字 → 有话说');
ok(replyHasWords(richToMessage('[poke:123456]'), '[poke:123456]') === false, '只有戳一戳 → 没话说（不发空消息）');
ok(replyHasWords(richToMessage('[img:nope.png]'), '[img:nope.png]') === false, '只有发不出去的图 → 没话说');
ok(replyHasWords(richToMessage('[at:123456]'), '[at:123456]') === false, '只有 @ → 没话说');
ok(replyHasWords(richToMessage('[at:123456] 晚安喵'), '[at:123456] 晚安喵') === true, '@ + 文字 → 有话说');
ok(replyHasWords(richToMessage('[reply:9] [face:14]'), '[reply:9] [face:14]') === false, '只有引用 + 表情 → 没话说');

console.log('\n== ② 发送层收到段数组：不许拼成 [object Object] ==');
const text = '[@2902853328] 没出错呀，我好好的喵～刚刚就是跟你说个晚安[表情14]';
// 复现根因时要用"当年那份配置"（表情还认的时候），否则段数对不上
const rich = richToMessage(text, { allowFace: true });
ok(Array.isArray(rich.segments) && rich.segments.length >= 2, '带标记的原话（表情开着时）→ richToMessage 返回段数组', String(rich.segments.length));
ok(String(rich.segments).includes(BAD), '★ 旧写法 `String(段数组)` 确实会拼出占位符（这就是根因）', String(rich.segments).slice(0, 80));
const safeText = Array.isArray(rich.segments) ? segmentsToText(rich.segments) : rich.segments;
ok(typeof safeText === 'string' && !safeText.includes(BAD), '发送层先转可读文本 → 不再是占位符', JSON.stringify(safeText).slice(0, 90));

console.log('\n== ③ 端到端模拟：新写法走完 transport 的每一步 ==');
function whatWouldBeSent(sendText) {
  const safe = Array.isArray(sendText) ? segmentsToText(sendText) : sendText;
  const parts = splitReply(safe, null);
  const out = [];
  if (parts.length > 1) {
    for (const p of parts) {
      const m = richToMessage(p);
      out.push(m.kind === 'array' ? m.segments : p);
    }
  } else {
    const clean = stripSplitTag(safe);
    const msg = richToMessage(clean);
    const message = msg.kind === 'array' ? msg.segments : msg.text;
    if (!(typeof message === 'string' && !message.trim())) out.push(message);
  }
  return out;
}
const sendTextNew = replyHasWords(rich, text) ? text : null;      // ← 修好后的 bot.js 就是这一行
ok(typeof sendTextNew === 'string', '★ bot.js 交给 transport 的是**字符串**，不是段数组');
for (const sent of whatWouldBeSent(sendTextNew)) {
  const asText = typeof sent === 'string' ? sent : JSON.stringify(sent);
  ok(!asText.includes(BAD), '实际发出去的每一条都不含占位符：' + asText.slice(0, 60));
}
ok(whatWouldBeSent(sendTextNew).length >= 1, '该说话的时候确实发出了内容');

console.log('\n== ④ 出口最后一道网 scrubObjObject ==');
ok(scrubObjObject('好的[object Object]喵') === '好的喵', '字符串里的占位符被擦掉');
ok(scrubObjObject('没有问题的一段话') === '没有问题的一段话', '干净文本原样不动');
const dirtySegs = [{ type: 'text', data: { text: '前[object Object]后' } }, { type: 'at', data: { qq: '1' } }];
const cleaned = scrubObjObject(dirtySegs);
ok(cleaned[0].data.text === '前后', '段数组里的占位符被擦掉', JSON.stringify(cleaned[0]));
ok(cleaned[1].type === 'at', '别的段不受影响');
ok(scrubObjObject(dirtySegs, 'send_group_msg') !== null, '带 where 参数也能跑');

console.log('\n== ⑤ 🚫 禁止发表情（2026-10-09 爸爸："禁止她发表情吧"）==');
{
  const noFace = (s) => {
    const r = richToMessage(s);
    const segs = r.kind === 'array' ? r.segments : [{ type: 'text', data: { text: r.text } }];
    return { r, face: segs.filter((x) => x.type === 'face').length, text: segs.filter((x) => x.type === 'text').map((x) => x.data.text).join('') };
  };
  const a = noFace('嘿嘿[face:14]');
  ok(a.face === 0 && a.text === '嘿嘿', '默认：[face:14] 被丢掉（不剩真表情段），只留正文', JSON.stringify(a.text));
  const b = noFace('嘿嘿[表情14]');
  ok(b.face === 0 && b.text === '嘿嘿', '中文写法 [表情14] 同样丢掉', JSON.stringify(b.text));
  ok(richToMessage('嘿嘿[face:14]', { allowFace: true }).kind === 'array', 'allowFace:true 时才认（开关可逆）');
  const c = noFace('嘿嘿[face:14]');
  ok((c.r.dropped || []).includes('[face:14]'), '被丢掉的表情会记在 dropped 里（可查，不静默）', JSON.stringify(c.r.dropped));
}
const faceSeg = [{ type: 'text', data: { text: '喵' } }, { type: 'face', data: { id: 14 } }];
ok(dropFaceSegments(faceSeg).length === 1 && dropFaceSegments(faceSeg)[0].type === 'text', '出口兜底：直接拼段的路径也会摘掉表情段');
ok(dropFaceSegments('就是一段字') === '就是一段字', '出口兜底：字符串原样返回');

console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
