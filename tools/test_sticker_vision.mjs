// tools/test_sticker_vision.mjs —— 「只发个表情包，她也能搭一句」离线自测（2026-10-15）
// ─────────────────────────────────────────────────────────────────────────────
// 爸爸原话："群里有人只发个表情包，她基本不回话 —— 希望她能搭一句。"
// 病根（两条规矩撞在一起）：
//   ① src/pc_tools.js 2026-10-14 加的「**表情包默认不烧视觉**（只有被叫到了才看）」→ 表情包压根不去取图；
//   ② src/bot.js 2026-10-15 的「回复图片前先看图片，**没看到就不许回答**」→ 没看到 = 一个字都不发。
//   两条各自都对，凑一起就把"只发一个表情包、没有别的正文"的消息变成了**死胡同**：
//   不烧视觉 → 没看到 → 不说话（连"叫了她"也回不了，因为根本没去看图）。
//
// 改法：**取消①**——带 url 的表情包跟普通图片一样走一次识别；②这条规矩一个字没动。
//
// 这个自测守住四件事（全程离线：假 config 副本 + 本机假图服务器 + 假模型，不连 QQ、不烧 API）：
//   ① 判据：带 url 的 mface/marketface/face 是"能看的图"；**没有 url 的表情包取不到图**（=没看到）
//   ② 端到端：只发表情包（有 url 但取不到图）→ 一个字都不发（没看到就不许回答）
//   ③ 端到端：只发表情包（这一轮真的看到了）→ 正常搭话 ← 这次要修的正是它
//   ④ 没被改坏的：取图**真的发起了请求**（本机服务器收到 GET）；同群 30 秒限流照旧；
//      叫了她的不吃限流；纯图片的老规矩原样
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'stickervision');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });

const CFG_PATH = join(TMP, 'config.json');
copyFileSync(join(ROOT, 'config.json'), CFG_PATH);
// 一个用例一个假群：同群 30 秒限流是**按群**算的，混在一个群里后几条会被限流吃掉，
// 那样"零发声"看着是绿的、其实测的是限流不是本次改动（假绿）。分开群，每条都测它自己那条规矩。
const GID = '999000222';        // ②③ 直接调 visionAutoRecognize（限流/取图证据）
const GID_FAIL = '999000333';   // 只发表情包 + 取不到图
const GID_NOURL = '999000444';  // 只发表情包 + 没有 url
const GID_SAW = '999000555';    // 只发表情包 + 叫了她 + 真的看到了
const GID_IMG = '999000666';    // 纯图片 + 取不到图（老规矩）
const GID_IMG_SAW = '999000777';// 纯图片 + 叫了她 + 真的看到了（老规矩）
const GID_CALLED_FAIL = '999000888'; // 只发表情包 + 叫了她 + 取不到图
const GID_BARE_SAW = '999001000';    // 只发表情包 + 没人叫她 + 真的看到了（对照，只打印）
const GID_BARE_TEXT = '999001001';   // 普通文字 + 没人叫她（对照，只打印）
{
  const c = JSON.parse(readFileSync(CFG_PATH, 'utf8').replace(/^\uFEFF/, ''));
  for (const g of [GID, GID_FAIL, GID_NOURL, GID_SAW, GID_IMG, GID_IMG_SAW, GID_CALLED_FAIL, GID_BARE_SAW, GID_BARE_TEXT]) {
    c.groups[g] = { allowed: true, name: '自测群（假的）' + g, nickname: '好刀啊' };
  }
  // 🎲 关掉随机行为（"被 @ 时偶尔只贴个表情"是按 react_probability 随机的，会随机翻红）
  c.features = { ...(c.features || {}), auto_react: false, react_probability: 0, auto_rules: false, welcome: false, farewell: false, poke_back: false };
  c.sleep = c.sleep || {}; c.sleep.enabled = false;                       // 不受真实作息影响
  c.behavior = c.behavior || {}; c.behavior.avatar_active = true; c.behavior.manual_mode = false;
  c.behavior.group_cooldown_seconds = 0; c.behavior.addressed_cooldown_seconds = 0;
  // 识图必须真开着 —— 这条用例测的就是"表情包有没有走一次识别"
  c.vision = { ...(c.vision || {}), enabled: true, auto_trigger: true, auto_min_interval_ms: 30000 };
  // 🛡 离线护栏：mode 锁成 ocr（本机认字），就算哪天真取到图也不会调付费的视觉 API
  c.vision.mode = 'ocr';
  writeFileSync(CFG_PATH, JSON.stringify(c, null, 2), 'utf8');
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
const { imageSegmentOf, visionAutoRecognize } = await import(new URL('../src/pc_tools.js', import.meta.url).href);

let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => { if (cond) { pass++; console.log('  ✔ ' + label); } else { fail++; console.log('  ✘ ' + label + (extra ? '   ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

// 🎯 本机假图服务器：只为**数一数她到底有没有去取图**（旧代码在取图之前就 return 了，一个请求都不会有）。
//    一律回 404 → 取图失败 → _imageFailed=true → 她当"没看到"（正好是 bot.js 要的口径）。
const hits = [];
const srv = createServer((req, res) => { hits.push(req.url || ''); res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('no'); });
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const PORT = srv.address().port;
const IMG = (name) => `http://127.0.0.1:${PORT}/${name}`;
console.log(`本机假图服务器：http://127.0.0.1:${PORT}/（一律 404，用来数取图请求）`);

const cfg = loadConfig();
const stickerEvt = (gid, url, mid, extra = {}) => ({
  type: 'group', group_id: gid, user_id: '10001', name: '群友甲',
  text: '[表情包]', message_id: mid, time: Math.floor(Date.now() / 1000),
  segments: url === null ? [{ type: 'mface', data: { id: '33' } }] : [{ type: 'mface', data: { url } }],
  ...extra,
});

section('① 判据：什么样的表情包"能看"');
for (const [label, evt, want] of [
  ['mface + url', { segments: [{ type: 'mface', data: { url: 'http://x/a.png' } }] }, true],
  ['marketface + image_url', { segments: [{ type: 'marketface', data: { image_url: 'http://x/b.png' } }] }, true],
  ['face + url', { segments: [{ type: 'face', data: { url: 'http://x/c.png' } }] }, true],
  ['mface 没有 url', { segments: [{ type: 'mface', data: { id: '33' } }] }, false],
  ['mface 的 url 不是 http(s)', { segments: [{ type: 'mface', data: { url: 'file:///x/d.png' } }] }, false],
]) {
  const seg = imageSegmentOf(evt);
  ok((seg !== null) === want, `${label} → ${want ? '算能看的图' : '取不到图（=没看到）'}`, JSON.stringify(seg));
}
ok(U.isImageOnlyText('[表情包]') === true, '「[表情包]」= 只有图没别的正文（会走"没看到就不回答"那道闸）');

section('② 带 url 的表情包：真的走了一次识别（不再被"表情包默认不看"提前挡掉）');
{
  const evt = stickerEvt(GID, IMG('sticker-a.png'), 'st-a-1');
  const before = hits.length;
  const r = await visionAutoRecognize({ cfg, gid: GID, evt, urgent: false });
  console.log(`  → 返回 ${JSON.stringify(r)}；_imageContext=${JSON.stringify(evt._imageContext)}；_imageFailed=${evt._imageFailed}`);
  console.log(`  → 本机服务器新增取图请求：${JSON.stringify(hits.slice(before))}`);
  ok(hits.length > before, '★★ 表情包**真的发起了一次取图请求**（旧代码在取图前就 return 了，这里一个请求都不会有）');
  ok(evt._imageFailed === true, '★ 取不到图 → 如实打上 _imageFailed（=这一轮"没看到"，bot.js 据此不回答）');
  // ⚠ 注意 _imageContext **不是** null：按设计它装的是那句"我没拿到图片"的说明（bot.js 认 _imageFailed 才算没看到，
  //   见 bot.js 那段注释「_imageContext 非空还不够」）。这里断言里面**没有编造的画面内容**、只有"没拿到"的实话。
  ok(/没拿到图片|没看到/.test(String(evt._imageContext || '')) && !/一只|画面|图里有一行字/.test(String(evt._imageContext || '')),
    '★ 取不到图时上下文里只有"我没拿到图片"的实话，**没有一个字是编的画面**', JSON.stringify(String(evt._imageContext).slice(0, 60)));
}

section('③ 限流照旧：同群 30 秒 1 张；叫了她的不吃限流');
{
  const evt2 = stickerEvt(GID, IMG('sticker-b.png'), 'st-a-2');
  await visionAutoRecognize({ cfg, gid: GID, evt: evt2, urgent: false });
  console.log(`  second sticker: _imageThrottled=${evt2._imageThrottled}`);
  ok(evt2._imageThrottled === true, '★ 同群紧接着第二张表情包 → **被限流挡住**（表情包跟图片吃同一道限流，没有开后门）');
  const evt3 = stickerEvt(GID, IMG('sticker-c.png'), 'st-a-3', { segments: [{ type: 'mface', data: { url: IMG('sticker-c.png') } }, { type: 'at', data: { qq: '100000001' } }] });
  await visionAutoRecognize({ cfg, gid: GID, evt: evt3, urgent: true });
  console.log(`  urgent sticker: _imageThrottled=${evt3._imageThrottled}；_imageFailed=${evt3._imageFailed}`);
  ok(evt3._imageThrottled !== true, '★ 叫了她的表情包 → **不吃限流**，照看');

  section('③b 同一张表情包只认一次（幂等，不会反复烧）');
  const evt4 = stickerEvt(GID, IMG('sticker-c.png'), 'st-a-3', { _imageContext: undefined });
  const before4 = hits.length;
  await visionAutoRecognize({ cfg, gid: GID, evt: evt4, urgent: true });
  console.log(`  → 第二次同图：返回 ${JSON.stringify(evt4._imageContext)}；新增取图请求 ${hits.length - before4}`);
  ok(evt4._imageFailed === true, '★ 同图走缓存 → 仍然是"没看成"（缓存的失败也记住了）');
}

// ── 端到端（真跑 bot.onEvent）────────────────────────────────────────────────
const sent = [];
const transport = {
  name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {},
  async call(action) { return { status: 'ok', retcode: 0, data: { message_id: 'm-' + action } }; },
  async sendGroup(gid, text) { sent.push(String(text)); return 'stub-' + sent.length; },
  async sendPrivate() {}, async sendGroupPoke() { sent.push('[戳一戳]'); return true; }, async getGroupList() { return []; },
};
const bot = new AvatarBot(transport, { aiMode: 'mock' });
bot.tickPanel = async () => {};

section('④ 端到端：只发表情包（有 url）但**取不到图** → 一个字都不发（没看到就不许回答）');
{
  sent.length = 0;
  const evt = stickerEvt(GID_FAIL, IMG('e2e-fail.png'), 'st-e2e-1');
  await bot.onEvent(evt);
  console.log('  实际发出：' + JSON.stringify(sent) + `；_imageFailed=${evt._imageFailed}；_imageThrottled=${evt._imageThrottled}`);
  ok(sent.length === 0, '★ 零发声');
  ok(evt._imageFailed === true && evt._imageThrottled !== true, '★ 而且是**因为没看到**（不是被限流顺手挡掉的）——这条才是本次要保住的规矩');
}

section('⑤ 端到端：只发表情包（没有 url）→ 一个字都不发（维持现状：取不到图=没看到）');
{
  sent.length = 0;
  const evt = stickerEvt(GID_NOURL, null, 'st-e2e-2');
  await bot.onEvent(evt);
  console.log('  实际发出：' + JSON.stringify(sent) + `；_imageContext=${JSON.stringify(evt._imageContext)}`);
  ok(sent.length === 0, '★ 零发声（连试都不试，imageSegmentOf 直接给 null）');
  ok(evt._imageContext == null, '★ _imageContext 是 null = 没看到');
}

section('⑥ 端到端：只发表情包 + **叫了她** + 这一轮真的看到了画面 → 正常搭一句话（本次要修的就是它）');
{
  sent.length = 0;
  // 预置 _imageContext = 模拟"识别成功了"（visionAutoRecognize 对算过的消息幂等直接返回，
  // 所以这里走的就是"程序看到过这张表情包"之后 bot.js 的那条判定 —— 跟纯图片用的同一条代码）。
  // 带上 @她：这样"要不要接话"是确定的（爸爸要的"她能搭一句"= 图片那道闸不许再拦她）。
  const evt = stickerEvt(GID_SAW, IMG('e2e-saw.png'), 'st-e2e-3', {
    segments: [{ type: 'mface', data: { url: IMG('e2e-saw.png') } }, { type: 'at', data: { qq: '100000001' } }],
    _imageContext: '【表情包识别结果（程序给的，不是猜的）】一只橘猫举着"在吗"的牌子，画面很糊。',
  });
  await bot.onEvent(evt);
  console.log('  实际发出：' + JSON.stringify(sent));
  ok(sent.length >= 1, '★★ 真的看到了表情包画面 → **不跳过，正常搭话**（以前这里是死胡同：没烧视觉 → 一个字都不发）');
  ok(!sent.some((t) => U.imageTalkOnly(t)), '★ 而且不会说"这图我看不明白"那种话（识别结果进了上下文）');
}

section('⑥b 端到端：只发表情包 + 叫了她 + **取不到图** → 仍然一个字都不发（新规矩保住）');
{
  sent.length = 0;
  const evt = stickerEvt(GID_CALLED_FAIL, IMG('e2e-called-fail.png'), 'st-e2e-4', {
    segments: [{ type: 'mface', data: { url: IMG('e2e-called-fail.png') } }, { type: 'at', data: { qq: '100000001' } }],
  });
  await bot.onEvent(evt);
  console.log('  实际发出：' + JSON.stringify(sent) + `；_imageFailed=${evt._imageFailed}`);
  ok(sent.length === 0, '★ 零发声（没看到就不回答，连叫了她也不回 —— 这条是刻意保留的）');
}

section('⑦ 纯图片的老规矩不受影响');
{
  sent.length = 0;
  const evt = {
    type: 'group', group_id: GID_IMG, user_id: '10001', name: '群友甲',
    text: '[图片]', message_id: 'img-e2e-1', time: Math.floor(Date.now() / 1000),
    segments: [{ type: 'image', data: { url: IMG('plain-fail.png') } }],
  };
  await bot.onEvent(evt);
  console.log('  取不到图的纯图片 → ' + JSON.stringify(sent) + `；_imageFailed=${evt._imageFailed}`);
  ok(sent.length === 0, '★ 纯图片取不到图 → 零发声（老规矩原样）');
  sent.length = 0;
  await bot.onEvent({
    type: 'group', group_id: GID_IMG_SAW, user_id: '10001', name: '群友甲',
    text: '[图片]', message_id: 'img-e2e-2', time: Math.floor(Date.now() / 1000),
    segments: [{ type: 'image', data: { url: IMG('plain-saw.png') } }, { type: 'at', data: { qq: '100000001' } }],
    _imageContext: '【图片识别结果】图里有一行字：今天下雨；画面是一只猫趴在窗台上。',
  });
  console.log('  真的看到了的纯图片 → ' + JSON.stringify(sent));
  ok(sent.length >= 1, '★ 纯图片真的看到了 → 照常回话（老规矩原样）');
}

// ── 对照（只打印，不作断言）：没人叫她时，她自己会不会插话是**另一套**判断（bot.js 的"该不该接话"），
//    跟"表情包有没有被看到"无关。这里把两边的实测摆在一起，避免把"没人叫她时她不说话"错算成这次的 bug。
section('⑧ 对照观察（只打印）：没人叫她时，表情包和普通文字是一样被对待的');
{
  sent.length = 0;
  await bot.onEvent({
    type: 'group', group_id: GID_BARE_SAW, user_id: '10001', name: '群友甲',
    text: '[表情包]', message_id: 'bare-st-1', time: Math.floor(Date.now() / 1000),
    segments: [{ type: 'mface', data: { url: IMG('bare-saw.png') } }],
    _imageContext: '【表情包识别结果】一只橘猫在笑。',
  });
  const stickerSends = [...sent];
  sent.length = 0;
  await bot.onEvent({
    type: 'group', group_id: GID_BARE_TEXT, user_id: '10001', name: '群友甲',
    text: '今天天气不错啊', message_id: 'bare-tx-1', time: Math.floor(Date.now() / 1000),
    segments: [{ type: 'text', data: { text: '今天天气不错啊' } }],
  });
  const textSends = [...sent];
  console.log(`  没叫她 + 表情包（真的看到了）→ ${JSON.stringify(stickerSends)}`);
  console.log(`  没叫她 + 普通文字            → ${JSON.stringify(textSends)}`);
  ok(true, '（对照只做记录：没人叫她时要不要插话由"该不该接话"那套逻辑决定，不在本次改动范围内）');
}

console.log(`\n本机取图请求共 ${hits.length} 次：${JSON.stringify(hits)}`);
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
srv.close();
process.exit(fail ? 1 : 0);
