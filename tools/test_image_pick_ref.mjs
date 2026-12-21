// 离线自测：看图时「她到底该看哪一张」（2026-10-17 爸爸："能让她理解她需要看哪张图片吗，她好像只会看最新的图片。"）
//
// 盯住三件事：
//   ① parseImageRef：「上一张 / 第3张 / 小明发的那张 / 5分钟前 / 小明 上一张」都要解析成正确条件
//   ② pickGroupImage / pickPrivateImage：按条件从"从新到旧"的图片列表里挑对那张（不再一律最新）
//   ③ execTool('vision_read_image', { which }): 点名了某张就**不再**拿"最新那张/事件里那张"顶替；
//      找不到就照实说"没找到符合条件的图"并把最近的几张列出来（不偷偷换成最新那张）
//
// ⚠ 隔离真数据：config / memory 在模块加载时就定死路径 → 先设环境变量再动态 import。
import { mkdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'imgref');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });
mkdirSync(join(TMP, 'persona'), { recursive: true });
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_REMINDERS = join(TMP, 'reminders.json');
process.env.CYBER_AVATAR_DEV_DIR = join(TMP, 'dev');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✔ ' + l); } else { fail++; console.log('  ✘ ' + l + (extra ? '   ' + extra : '')); } };

const agent = await import('../src/agent.js');
const { parseImageRef, imageRefExplicit, pickGroupImage, pickPrivateImage, execTool } = agent;

console.log('== ① 说法 → 条件 ==');
{
  const cases = [
    ['', 'newest', 1, '', 0],
    ['最新那张', 'newest', 1, '', 0],
    ['看看这张图', 'newest', 1, '', 0],
    ['上面那张', 'index', 2, '', 0],
    ['上一张', 'index', 2, '', 0],
    ['前一张', 'index', 2, '', 0],
    ['倒数第二张', 'index', 2, '', 0],
    ['第3张', 'index', 3, '', 0],
    ['倒数第三张', 'index', 3, '', 0],
    ['3', 'index', 3, '', 0],
    ['第二张', 'index', 2, '', 0],
    ['prev', 'index', 2, '', 0],
    ['小明发的那张', 'index', 1, '小明', 0],
    ['from:小明', 'index', 1, '小明', 0],
    ['5分钟前那张', 'index', 1, '', 5],
    ['minutes:8', 'index', 1, '', 8],
    ['2小时前', 'index', 1, '', 120],
    ['小明 上一张', 'index', 2, '小明', 0],
  ];
  for (const [raw, mode, index, who, withinMinutes] of cases) {
    const r = parseImageRef(raw);
    ok(r.mode === mode && r.index === index && r.who === who && r.withinMinutes === withinMinutes,
      `「${raw || '(空)'}」→ ${mode} / 第${index}张 / 谁=${who || '-'} / ${withinMinutes}分钟`,
      JSON.stringify(r));
  }
  ok(imageRefExplicit(parseImageRef('上一张')) === true, '「上一张」算"点名了"');
  ok(imageRefExplicit(parseImageRef('')) === false, '空参数不算点名');
  ok(imageRefExplicit(parseImageRef('最新那张')) === false, '「最新那张」不算点名（可以走事件里那张的快路）');
}

// ---- 造一份"群历史"：5 张图，从旧到新（NapCat 返回就是这个顺序）----
const NOW = Math.floor(Date.now() / 1000);
const gImgs = [
  { mid: '101', t: NOW - 3600, who: '张三', uid: '111', file: 'g101.jpg' },
  { mid: '102', t: NOW - 600, who: '李四', uid: '222', file: 'g102.jpg' },   // 10 分钟前
  { mid: '103', t: NOW - 300, who: '张三', uid: '111', file: 'g103.jpg' },   // 张三最近的
  { mid: '104', t: NOW - 200, who: '王五', uid: '333', file: 'g104.jpg' },
  { mid: '105', t: NOW - 60, who: '李四', uid: '222', file: 'g105.jpg' },    // 最新（李四）
];
const mkMsg = (x) => ({
  message_id: Number(x.mid), time: x.t,
  sender: { card: x.who, nickname: x.who, user_id: Number(x.uid) },
  message: [{ type: 'text', data: { text: '看图' } }, { type: 'image', data: { file: x.file, url: `http://x/${x.file}` } }],
});
const groupCall = async (action, params) => {
  if (action === 'get_group_msg_history') return { messages: gImgs.map(mkMsg) };
  if (action === 'get_image') return { url: `http://x/${params.file}` };
  throw new Error('没料到的 action: ' + action);
};

console.log('== ② 群图：按条件挑 ==');
{
  const newest = await pickGroupImage(groupCall, '123456', []);
  ok(newest && newest.mid === '105', `不给条件 → 最新那张（${newest && newest.mid}）`);
  ok(/共 5 张/.test(String(newest.why)), `理由里说了这一批有几张：${newest.why}`);

  const prev = await pickGroupImage(groupCall, '123456', [], { ref: parseImageRef('上一张') });
  ok(prev && prev.mid === '104', `「上一张」→ 104（实际 ${prev && prev.mid}）`);

  const third = await pickGroupImage(groupCall, '123456', [], { ref: parseImageRef('第3张') });
  ok(third && third.mid === '103', `「第3张」→ 103（实际 ${third && third.mid}）`);

  const five = await pickGroupImage(groupCall, '123456', [], { ref: parseImageRef('9') });
  ok(five && five.mid === '101', `「第9张」超出范围 → 用最早那张兜底（${five && five.mid}）`);

  const zhangsan = await pickGroupImage(groupCall, '123456', [], { ref: parseImageRef('张三发的那张') });
  ok(zhangsan && zhangsan.mid === '103', `「张三发的那张」→ 张三最近那张 103（实际 ${zhangsan && zhangsan.mid}）`);

  const zsPrev = await pickGroupImage(groupCall, '123456', [], { ref: parseImageRef('张三 上一张') });
  ok(zsPrev && zsPrev.mid === '101', `「张三 上一张」→ 在张三的图里取第 2 张（实际 ${zsPrev && zsPrev.mid}）`);

  const recent = await pickGroupImage(groupCall, '123456', [], { ref: parseImageRef('5分钟前') });
  ok(recent && recent.mid === '105', `「5分钟前」→ 5 分钟内最新那张（实际 ${recent && recent.mid}）`);

  const recentPrev = await pickGroupImage(groupCall, '123456', [], { ref: parseImageRef('4分钟前 上一张') });
  ok(recentPrev && recentPrev.mid === '104', `「4分钟前 上一张」→ 4 分钟内的第 2 张 104（实际 ${recentPrev && recentPrev.mid}）`);

  const byMid = await pickGroupImage(groupCall, '123456', ['102']);
  ok(byMid && byMid.mid === '102' && /message_id=102/.test(byMid.why), '给了 message_id → 就按它取（默认条件）');

  const midVsRef = await pickGroupImage(groupCall, '123456', ['102'], { ref: parseImageRef('上一张') });
  ok(midVsRef && midVsRef.mid === '104', `她说了「上一张」时以她的说法为准（不被 message_id 顶掉，实际 ${midVsRef && midVsRef.mid}）`);

  ok(/1\) /.test(String(newest.candidates)) && /5\) /.test(String(newest.candidates)), `返回里带了最近的图清单：${String(newest.candidates).slice(0, 80)}`);

  const none = await pickGroupImage(async () => ({ messages: [] }), '123456', []);
  ok(none === null, '历史里一张图都没有 → null（交给上层照实说）');
}

console.log('== ③ 私聊图：同样按条件挑 ==');
{
  const dmImgs = gImgs.slice(1);  // 102..105
  const dmCall = async (action) => {
    if (action === 'get_friend_msg_history') return { messages: dmImgs.map(mkMsg) };
    throw new Error('没料到的 action: ' + action);
  };
  const prev = await pickPrivateImage(dmCall, '100000000', [], { ref: parseImageRef('上一张') });
  ok(prev && prev.mid === '104', `私聊「上一张」→ 104（实际 ${prev && prev.mid}）`);
  const newest = await pickPrivateImage(dmCall, '100000000', []);
  ok(newest && newest.mid === '105', `私聊不给条件 → 最新 105（实际 ${newest && newest.mid}）`);
  ok(newest.sender === '私聊', '私聊取图标注发信人=私聊');
}

console.log('== ④ 工具层：which 生效、找不到不偷偷顶替 ==');
{
  const cfgPath = join(TMP, 'cfg.json');
  const cfgFixture = { vision: { enabled: true, mode: 'ocr', ocr_timeout_ms: 2500, skip_game_images: false }, napcat: {}, master_qq: '100000000' };
  writeFileSync(cfgPath, JSON.stringify(cfgFixture), 'utf8');
  process.env.CYBER_AVATAR_CONFIG = cfgPath;
  await import('../src/memory.js');

  const bot = { transport: { call: groupCall } };
  const base = { bot, cfg: cfgFixture, gid: '123456', nick: '霄', who: 'master', evt: { type: 'group', group_id: 123456 } };

  // 图片"下载"要能成：把 fetch 换成直接给一个（假）PNG，省掉真联网
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true, status: 200, statusText: 'OK',
    headers: { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'image/png' : null) },
    arrayBuffer: async () => Buffer.from('89504e470d0a1a0a', 'hex'),
  });
  try {
  // 4-1 她说「上一张」→ 取 104（不是最新那张 105）
  const out = String(await execTool('vision_read_image', { group_id: '123456', which: '上一张' }, base));
  ok(/我看的是：[^|]*104/.test(out) || /104/.test(out), `返回里点明了看的是 104：${out.replace(/\n/g, ' | ').slice(0, 150)}`);
  ok(!/message_id=105/.test(out), '没有退回去看最新那张（105）');

  // 4-2 她说「张三发的那张」→ 103
  const out2 = String(await execTool('vision_read_image', { group_id: '123456', which: '张三发的那张' }, base));
  ok(/103/.test(out2) && !/message_id=105/.test(out2), `「张三发的那张」→ 103：${out2.replace(/\n/g, ' | ').slice(0, 150)}`);

  // 4-3 点名了某张、但历史里没图 → 照实说 + 列出最近几张，不许拿最新那张顶替
  const emptyBot = { transport: { call: async () => ({ messages: [] }) } };
  const out3 = String(await execTool('vision_read_image', { group_id: '123456', which: '第2张' }, { ...base, bot: emptyBot }));
  ok(/没找到符合条件的图/.test(out3), `没取到就照实说：${out3.replace(/\n/g, ' | ').slice(0, 120)}`);
  ok(!/看完这张图/.test(out3), '★ 没有偷偷拿别的图看完再讲');
  } finally { globalThis.fetch = realFetch; }
}

// 收拾刚下载的临时图（fetchImageToTmp 写进 data/tmp）
{
  const t = join(ROOT, 'data', 'tmp');
  for (const f of ['g104.jpg', 'g103.jpg']) {
    for (const name of [f, `img_${f}`, `tmp_${f}`]) { try { if (existsSync(join(t, name))) rmSync(join(t, name)); } catch { /* ignore */ } }
  }
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
