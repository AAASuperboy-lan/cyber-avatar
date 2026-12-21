// tools/test_image_skip.mjs —— 「图片一律跳过」离线自测（爸爸 2026-09-26 晚）
// ─────────────────────────────────────────────────────────────────────────────
// 要求原话："能让她直接跳过图片吗，她一直问别人图片是什么内容。"
// 实测证据（tools/diag_image_talk.mjs）：她一天说了 40 句这种话——
//   「这图我没看明白，你直接说吧」「你这截图我看不着呀，直接说呗」「啥图，我瞅瞅」「图里啥也没有啊」。
//
// 这个自测守住四件事：
//   ① 判据：只有图没文字的消息 = 图片消息；带字的图片消息不是
//   ② 图片话判据：她那 40 句原话全命中；正常聊天（"地图""图片文件我收到了"）不误伤
//   ③ 端到端：只有图的消息 → **一个字都不发**（不回复、不插话、不贴表情）
//   ④ 上下文：只有图的消息**整行不进上下文**（她连"有人发图了"都不知道）
//   ⑤ 回复闸门：带图那条她要是说"这图我看不明白" → 拦下不发
//
// 全程离线：假 config 副本 + 临时日志目录 + 假模型（aiMode=mock），不连 QQ、不联网。
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'imageskip');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });

const CFG_PATH = join(TMP, 'config.json');
copyFileSync(join(ROOT, 'config.json'), CFG_PATH);
{
  const fs = await import('node:fs');
  const c = JSON.parse(fs.readFileSync(CFG_PATH, 'utf8').replace(/^\uFEFF/, ''));
  c.groups['999000222'] = { allowed: true, name: '自测群（假的）', nickname: '好刀啊' };
  // 🎲 关掉随机行为：被 @ 时"偶尔只贴个表情"是按 react_probability 随机的（0.25），
  //    一旦命中就不走回复路径 → 这条断言会随机挂（实测踩过一次）。
  c.features = { ...(c.features || {}), auto_react: false, react_probability: 0, auto_rules: false, welcome: false, farewell: false, poke_back: false };
  // 离线自测不该受她真实作息影响（2026-09-29 凌晨那次：她 01:00 睡下后，这几个测试全员翻红，
  // 因为 isSleeping() 读的是**真的** data\sleep.json —— 睡着时通知/回复会被跳过）。测试里一律关掉作息。
  c.sleep = c.sleep || {}; c.sleep.enabled = false;
  // 🛡 2026-10-01：这几个测试是拿**真实 config 的副本**跑的，所以会被爸爸在面板上按的「下班」带崩
  //   （19:13 他按了下班 → avatar_active=false → 群里一个字都不发 → 这批测试集体翻红）。
  //   自测只关心自己的规则，接管状态一律在测试里写死。
  c.behavior = c.behavior || {}; c.behavior.avatar_active = true; c.behavior.manual_mode = false;
  // 🕐 群冷却会跨用例互相干扰（前一条把她"惹"得回了话 → 后一条就被 5 秒冷却吃掉，
  //    实测：③b 之后那条"带字的图片消息照常回"就这么翻红的）→ 自测里一律关掉。
  c.behavior.group_cooldown_seconds = 0;
  fs.writeFileSync(CFG_PATH, JSON.stringify(c, null, 2), 'utf8');
}
process.env.CYBER_AVATAR_CONFIG = CFG_PATH;
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');

const { loadConfig } = await import(new URL('../src/config.js', import.meta.url).href);
const U = await import(new URL('../src/utils.js', import.meta.url).href);
const { AvatarBot } = await import(new URL('../src/bot.js', import.meta.url).href);
const { recordGroupMessage } = await import(new URL('../src/memory.js', import.meta.url).href);

const GID = '999000222';
const cfg = loadConfig();
const NICK = '霄';

let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => { if (cond) { pass++; console.log('  ✔ ' + label); } else { fail++; console.log('  ✘ ' + label + (extra ? '   ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

const sent = [];
const transport = {
  name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {},
  async call(action) { return { status: 'ok', retcode: 0, data: { message_id: 'm-' + action } }; },
  async sendGroup(gid, text) { sent.push(String(text)); return 'stub-' + sent.length; },
  async sendPrivate() {}, async sendGroupPoke() { sent.push('[戳一戳]'); return true; }, async getGroupList() { return []; },
};
const bot = new AvatarBot(transport, { aiMode: 'mock' });
bot.tickPanel = async () => {};

section('① 判据：什么算"只有图片"');
const onlyImages = ['[图片]', '[图片] [图片]', '[图片] [表情21]', '[img:C:\\x\\a.jpg]', '[@100000001] [图片]', '[reply:123] [图片]'];
for (const t of onlyImages) ok(U.isImageOnlyText(t), `只有图：${t}`);
const withText = ['[图片] 这是啥', '看这个[图片]', '哈哈', '图片文件我收到了', '[文件] 报告.docx'];
for (const t of withText) ok(!U.isImageOnlyText(t), `有文字/不是图：${t}`);
ok(U.stripImageMarks('[图片] 看这个') === '看这个', 'stripImageMarks 把图标记抹掉、只留文字');

section('② "图片话"判据：她真说过的那 40 句要全中');
const herLines = [
  '这图我没看明白，你直接说吧',
  '这图我认不出字来，你是发了个啥呀',
  '你这截图我看不着呀，直接说呗',
  '（图片没识别出文字，看不见内容）这是啥呀，没看明白',
  '又一个神秘图片……',
  '？图里啥也没有啊',
  '啥图，我瞅瞅',
  '看啥？图我没收到啊，你发了？',
  '这图我看不明白，你直接说吧',
  '你这图我瞅不着呀，直接打字说呗',
];
for (const t of herLines) ok(U.imageTalkOnly(t), `命中：${t}`);
const normalLines = ['哈哈，我来了，你们聊到哪儿了？', '行，那我直接说吧', '这个地图挺好玩的', '图片文件我收到了，谢谢'];
ok(!U.imageTalkOnly(normalLines[0]), '正常说话不误伤：' + normalLines[0]);
ok(!U.imageTalkOnly(normalLines[2]), '正常说话不误伤：' + normalLines[2]);

section('③ 端到端：只有图 + 没叫她 → 一个字都不发');
sent.length = 0;
await bot.onEvent({
  type: 'group', group_id: GID, user_id: '10001', name: '群友甲',
  text: '[图片]', message_id: 'img-only-1', time: Math.floor(Date.now() / 1000),
  segments: [{ type: 'image', data: { url: 'http://127.0.0.1:9/a.png' } }],
});
console.log('  实际发出：' + JSON.stringify(sent));
ok(sent.length === 0, '★ 只有图、没人叫她 → 完全没发声（不乱插嘴，爸爸 2026-09-26 的要求）');

section('③b 端到端：只有图 + 叫了她，但**这一轮没真的看到图** → 仍然一个字都不发');
// 🔄 2026-10-15 口径变更（人工改，取代 2026-10-08 那条"被叫了就不跳过"）：
//   爸爸原话："让她在回复图片信息前先看图片，不然就不要回答。"
//   → 只有图/只有表情包、**没有别的正文**的消息，只有在"这一轮真的看到了图"
//     （evt._imageContext 里有识别结果，且不是 _imageFailed/_imageThrottled/_imageNoText）时才放行；
//     没看到 → **一律不回答，连"被叫了"也不回**（宁可不说，不许猜、不许假装看见）。
//   这条用例里的图 url 是 127.0.0.1:9，取不到 → 属于"没看到"→ 期望**零发声**。
sent.length = 0;
const evtCalled = {
  type: 'group', group_id: GID, user_id: '10001', name: '群友甲',
  text: '[图片]', message_id: 'img-only-at-1', time: Math.floor(Date.now() / 1000),
  segments: [{ type: 'image', data: { url: 'http://127.0.0.1:9/a.png' } }, { type: 'at', data: { qq: '100000001' } }],
};
await bot.onEvent(evtCalled);
console.log('  实际发出：' + JSON.stringify(sent));
ok(sent.length === 0, '★ 只有图 + @ 了她但图取不到（没真的看到）→ 一个字都不发（爸爸 2026-10-15 的新规矩）');

section('③c 端到端：只有图 + 叫了她 + **真的看到了图** → 正常回话');
// 预置 evt._imageContext（visionAutoRecognize 对"已经算过的消息"幂等直接返回）→ 模拟"看过了"。
sent.length = 0;
await bot.onEvent({
  type: 'group', group_id: GID, user_id: '10001', name: '群友甲',
  text: '[图片]', message_id: 'img-only-at-2', time: Math.floor(Date.now() / 1000),
  segments: [{ type: 'image', data: { url: 'http://127.0.0.1:9/a.png' } }, { type: 'at', data: { qq: '100000001' } }],
  _imageContext: '【图片识别结果（程序给的，不是猜的）】图里有一行字：今天下雨；画面是一只猫趴在窗台上。',
});
console.log('  实际发出：' + JSON.stringify(sent));
ok(sent.length >= 1, '★ 真的看到了图 → 不跳过，照常回话');
ok(!sent.some((t) => U.imageTalkOnly(t)), '★ 而且不会说"这图我看不明白"那种话（识别结果会进上下文）');

section('④ 上下文：只有图的消息不进上下文');
recordGroupMessage(GID, { uid: '10002', name: '群友乙', text: '[图片]', self: false, ai: false, mid: 'x1' });
recordGroupMessage(GID, { uid: '10003', name: '群友丙', text: '[图片] 帮我看看这个报错', self: false, ai: false, mid: 'x2' });
const { context } = bot.buildLiveContext(GID, { evt: null, limit: 16 });
console.log('  上下文：' + JSON.stringify(context));
ok(!context.includes('[图片]'), '上下文里没有 "[图片]" 占位');
ok(!context.includes('群友乙'), '只有图的那条整行都没了（连"他发过图"都不知道）');
ok(context.includes('帮我看看这个报错'), '带字的图片消息只留文字部分');

section('⑤ 回复闸门：带图那条她若聊图 → 拦下');
sent.length = 0;
ok(bot.guardImageTalk('这图我没看明白，你直接说吧', { gid: GID, hadImage: true }) === '', '带图时"聊图"的回复被整句拦掉');
ok(bot.guardImageTalk('这图我没看明白，你直接说吧', { gid: GID, hadImage: false }) === '这图我没看明白，你直接说吧', '没带图时不拦（正常聊天照旧）');
ok(bot.guardImageTalk('行，那我等他回来', { gid: GID, hadImage: true }) === '行，那我等他回来', '带图但不聊图的话照常发');

sent.length = 0;
await bot.onEvent({
  type: 'group', group_id: GID, user_id: '10001', name: '群友甲',
  text: '[图片] 在吗', message_id: 'img-text-1', time: Math.floor(Date.now() / 1000),
  segments: [{ type: 'image', data: { url: 'http://127.0.0.1:9/b.png' } }, { type: 'at', data: { qq: '100000001' } }],
});
console.log('  带字那条她发的：' + JSON.stringify(sent));
ok(sent.length >= 1, '带字的图片消息照常回（回的是文字那部分）');
ok(!sent.some((t) => U.imageTalkOnly(t)), '★ 回复里没有一句是在聊图');

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
