// 🧪 "她该看哪张图"——2026-10-09 真实事故的回归自测
// ─────────────────────────────────────────────────────────────────────────────
// 事故：爸爸 18:54:01 在群里发图、18:54:12 说「看一下我上面发的这张图片」；
//   她调 qq_download_image 时没带参数 → 旧代码从 NapCat 拿 40 条历史、**碰到第一条图片就收手**，
//   而返回顺序是"从旧到新" → 她下载并描述了 **25 分钟前别人**发的那张图 → 爸爸："什么鬼？"
//
// 这里钉住新的选图优先级：
//   ① 参数点名的 message_id
//   ② 她正在回复的那条（evt.reply_to）
//   ③ 触发她的那条消息
//   ④ 都没有 → **最新**一张（不是"碰到的第一张"）
// 用法：node tools/test_image_pick.mjs
import { pickGroupImage, pickPrivateImage, describePickedImage } from '../src/agent.js';

let pass = 0; const failed = [];
const ok = (c, name, extra = '') => { if (c) { pass++; console.log('  ✅ ' + name); } else { failed.push(name); console.log('  ❌ ' + name + (extra ? '\n       → ' + extra : '')); } };

// 假 NapCat：群历史按**从旧到新**返回（NapCat 实际就是这个顺序）
const t = (h, mi, s = 0) => Math.floor(new Date(`2026-10-09T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:00+08:00`).getTime() / 1000);
const HISTORY = [
  { message_id: 249359000, time: t(18, 29), sender: { nickname: '_' }, message: [{ type: 'image', data: { url: 'http://x/old.jpg', file: 'a.jpg' } }] },
  { message_id: 111111111, time: t(18, 31), sender: { nickname: '某人' }, message: [{ type: 'text', data: { text: '说话' } }] },
  { message_id: 500000000, time: t(18, 40), sender: { nickname: '路人' }, message: [{ type: 'image', data: { url: 'http://x/mid.jpg', file: 'b.jpg' } }] },
  { message_id: 100000026, time: t(18, 54), sender: { nickname: 'A（穷困潦倒😇卖女求生😭）' }, message: [{ type: 'image', data: { url: 'http://x/new.jpg', file: 'c.jpg' } }] },
];
const fakeCall = (history) => async (action) => {
  if (action === 'get_group_msg_history') return { data: { messages: history } };
  if (action === 'get_image') return { url: 'http://x/from-file-id.jpg' };
  return {};
};

console.log('\n== ① 参数点名了 message_id → 就用它 ==');
{
  const p = await pickGroupImage(fakeCall(HISTORY), '100000002', ['500000000']);
  ok(p && p.mid === '500000000', '按 message_id 精确取到', JSON.stringify(p));
}

console.log('\n== ② 她在回复某条消息 → 优先取那条（★ 本次事故的正解）==');
{
  // 爸爸说"看一下我上面发的这张图片"时，那条消息的 reply_to = 图片的 message_id
  const p = await pickGroupImage(fakeCall(HISTORY), '100000002', ['', '100000026', '900000001']);
  ok(p && p.mid === '100000026', '取到"她正在回复的那张图"，而不是最旧的那张', JSON.stringify(p));
}

console.log('\n== ③ 没点名、也没在回复 → 取**最新**一张（旧代码会取最旧的，这就是 bug）==');
{
  const p = await pickGroupImage(fakeCall(HISTORY), '100000002', []);
  ok(p && p.mid === '100000026', '取最新（18:54）而不是最旧（18:29）', JSON.stringify(p));
  ok(p && p.mid !== '249359000', '★ 不再是那 25 分钟前别人发的图', JSON.stringify(p && p.mid));
}

console.log('\n== ④ 点名的 message_id 不在历史里 → 退回最新一张，不许报错乱取 ==');
{
  const p = await pickGroupImage(fakeCall(HISTORY), '100000002', ['123456789']);
  ok(p && p.mid === '100000026', '退回最新一张', JSON.stringify(p));
}

console.log('\n== ⑤ 群里最近 40 条没有图 → 明确返回 null（好报"没找到"）==');
{
  const noImg = HISTORY.filter((m) => !JSON.stringify(m.message).includes('image'));
  const p = await pickGroupImage(fakeCall(noImg), '100000002', []);
  ok(p === null, '没有图 → null', JSON.stringify(p));
}

console.log('\n== ⑥ 回报里带"谁、什么时候发的"（挑错时一眼能看出来）==');
{
  const p = await pickGroupImage(fakeCall(HISTORY), '100000002', ['100000026']);
  const s = describePickedImage(p);
  ok(/message_id=100000026/.test(s) && /2026/.test(s) && /穷困潦倒/.test(s), '说明里含 id + 时间 + 发送者', s);
}

console.log('\n== ⑦ 私聊（2026-10-11 爸爸："有时候不识别，说只拿到了占位符"）==');
{
  // 现场：先发图、再单独发一句话 → 触发她的只是文字、没有候选项 → 必须能取到"私聊里最近那张图"
  const DM_HISTORY = [
    { message_id: 4001, time: t(21, 20), sender: { nickname: '爸爸' }, message: [{ type: 'image', data: { url: 'http://x/dm-old.jpg', file: 'd1.jpg' } }] },
    { message_id: 4002, time: t(21, 54), sender: { nickname: '爸爸' }, message: [{ type: 'image', data: { url: 'http://x/dm-new.jpg', file: 'd2.jpg' } }] },
    { message_id: 4003, time: t(21, 54), sender: { nickname: '爸爸' }, message: [{ type: 'text', data: { text: '把这张图上的中文翻译成英文～' } }] },
  ];
  const fakeDm = (history) => async (action) => {
    if (action === 'get_friend_msg_history') return { data: { messages: history } };
    if (action === 'get_image') return { url: 'http://x/from-file.jpg' };
    return {};
  };
  const r1 = await pickPrivateImage(fakeDm(DM_HISTORY), '100000000', []);
  ok(r1 && r1.mid === '4002', '★ 私聊里没点名 → 取最近那张图（不是最早的）', JSON.stringify(r1 && { mid: r1.mid, why: r1.why }));
  const r2 = await pickPrivateImage(fakeDm(DM_HISTORY), '100000000', ['4001']);
  ok(r2 && r2.mid === '4001', '点名 message_id → 精确取到', JSON.stringify(r2 && r2.mid));
  const r3 = await pickPrivateImage(fakeDm(DM_HISTORY), '100000000', ['4003']);
  ok(r3 && r3.mid === '4002', '点名的那条是纯文字 → 退回最近那张图（不许报"没找到"就完事）', JSON.stringify(r3 && r3.mid));
  const r4 = await pickPrivateImage(fakeDm([]), '100000000', []);
  ok(r4 === null, '私聊里确实没图 → null（好如实说"没找到"）', JSON.stringify(r4));
}

console.log(`\n结果：${pass} 通过 / ${failed.length} 失败\n`);
if (failed.length) { console.log('失败项：\n  - ' + failed.join('\n  - ')); process.exit(1); }
process.exit(0);
