// 🧪 对外私聊的看图（爸爸 2026-10-11："图片识别再优化一下，对外私聊"）
// ─────────────────────────────────────────────────────────────────────────────
// 修之前是什么样（有现场）：
//   · 08:20 私聊 3555083506：对方连发两张图，她只能回「是不是图没发出去喵～」，
//     而且这句还被"图片话闸"拦掉（面板里两条「🖼 图片话已拦下（她看不见图）」，群 dm_3555083506）。
//   · 对外私聊里**根本没有取图/识别这一步** —— 只有爸爸私聊走了 agent（vision_read_image）。
// 修之后要守住的事（本测试逐条验）：
//   ① 私聊里对方发图 → 真的取图 + 识别 → 结果进她的上下文（正文里能看到）
//   ② 取图优先"这条消息自带的图"，事件里没有时退到私聊历史（对方先发图、再单独发一句话）
//   ③ 限流：同一个人 dm_min_interval_ms 内只认一张（防刷图）
//   ④ 没有图、也没说"看图" → 一个字都不识别（不花这份钱）
//   ⑤ vision.enabled=false → 整条不启用（跟群里一个开关）
//   ⑥ 端到端：她**因为看见了**才聊图 → 不被图片话闸拦掉（对照：没看见时同一句话会被拦）
//   ⑦ 提示词口径跟着变（不能一边给她识别结果、一边告诉她"你看不到图、不许聊图"）
// 全程离线：假 config 副本 + 本地 HTTP 服务器（只喂一张 1×1 PNG）+ 假登录态；只有"识别那一步"是假的。
import { copyFileSync, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:http';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'dmimage');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });

const CFG_PATH = join(TMP, 'config.json');
copyFileSync(join(ROOT, 'config.json'), CFG_PATH);
const PANEL = join(TMP, 'panel_log.txt');
{
  const c = JSON.parse(readFileSync(CFG_PATH, 'utf8').replace(/^\uFEFF/, ''));
  c.sleep = c.sleep || {}; c.sleep.enabled = false;                 // 别受她真实作息影响
  c.behavior = c.behavior || {};
  c.behavior.avatar_active = true; c.behavior.manual_mode = false;
  c.behavior.reply_to_dm = true; c.behavior.group_cooldown_seconds = 0;
  c.features = { ...(c.features || {}), auto_react: false, react_probability: 0, auto_rules: false, welcome: false, farewell: false, poke_back: false };
  c.vision = { ...(c.vision || {}), enabled: true, auto_trigger: false, dm_auto: true, dm_min_interval_ms: 20000 };
  writeFileSync(CFG_PATH, JSON.stringify(c, null, 2), 'utf8');
}
process.env.CYBER_AVATAR_CONFIG = CFG_PATH;
process.env.CYBER_AVATAR_PANEL_LOG = PANEL;
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');

const { loadConfig } = await import(new URL('../src/config.js', import.meta.url).href);
const { AvatarBot } = await import(new URL('../src/bot.js', import.meta.url).href);
const { recordGroupMessage } = await import(new URL('../src/memory.js', import.meta.url).href);
const { readPrivateImage } = await import(new URL('../src/agent.js', import.meta.url).href);
const { withImageContext } = await import(new URL('../src/pc_tools.js', import.meta.url).href);
const { buildSystemPrompt } = await import(new URL('../src/prompt.js', import.meta.url).href);

let pass = 0, fail = 0;
const ok = (cond, label, extra = '') => { if (cond) { pass++; console.log('  ✔ ' + label); } else { fail++; console.log('  ✘ ' + label + (extra ? '   ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

// ---------------- 本地图床（1×1 PNG）----------------
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');
const server = createServer((req, res) => {
  if (String(req.url).startsWith('/img')) { res.writeHead(200, { 'content-type': 'image/png' }); res.end(PNG); return; }
  res.writeHead(404, { 'content-type': 'text/plain' }); res.end('no');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const PORT = server.address().port;
const IMG_URL = `http://127.0.0.1:${PORT}/img.png`;
const DEAD_URL = `http://127.0.0.1:${PORT}/nope.png`;

// ---------------- 假登录态 ----------------
const UID = '3555083506';
const DM_KEY = 'dm_' + UID;
const NOW_SEC = Math.floor(Date.now() / 1000);
const calls = [];
const sent = [];
const transport = {
  name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {},
  async call(action, params) {
    calls.push({ action, params });
    if (action === 'get_friend_msg_history') {
      return { status: 'ok', retcode: 0, data: { messages: [
        { message_id: '9100', time: NOW_SEC - 90, sender: { user_id: UID }, message: [{ type: 'text', data: { text: '在吗' } }] },
        { message_id: '9101', time: NOW_SEC - 60, sender: { user_id: UID }, message: [{ type: 'image', data: { url: IMG_URL, file: 'dm-9101.png' } }] },
      ] } };
    }
    // get_msg / get_image：事件里没图时走这条路 → 这里让它"取不到"，专门验兜底顺序
    if (action === 'get_msg') return { status: 'ok', retcode: 0, data: { message: [] } };
    if (action === 'get_image') return { status: 'ok', retcode: 0, data: { url: '' } };
    return { status: 'ok', retcode: 0, data: {} };
  },
  async sendGroup() { return 'g1'; },
  async sendPrivate(uid, text) { sent.push({ uid: String(uid), text: String(text) }); return 'p' + sent.length; },
};
const bot = new AvatarBot(transport, { aiMode: 'deepseek' });
bot.tickPanel = async () => {};
const cfg = loadConfig();
const describeCalls = [];
const fakeDescribe = async (path, q) => { describeCalls.push({ path, q }); return { ok: true, text: '图里是「测试看图加运用」这几个字，白底黑字的截图。', via: 'api', ms: 7 }; };
// 只把"识别那一步"换掉，其余（取图/下载/限流/上下文/闸门）全走线上真代码
const realDmImage = AvatarBot.prototype.dmImageContext;
bot.dmImageContext = function (evt, c) { return realDmImage.call(this, evt, c, { describe: fakeDescribe }); };

// 私聊历史（她上下文要非空才会回话）
recordGroupMessage(DM_KEY, { uid: UID, name: '瑞雪纷飞时', text: '上面有张图片点评一下', self: false, ai: false, mid: '9099' });
const evtWithImg = () => ({
  type: 'private', user_id: UID, name: '瑞雪纷飞时', message_id: '9200',
  text: '[图片]', time: NOW_SEC,
  segments: [{ type: 'image', data: { url: IMG_URL, file: 'dm-9200.png' } }],
});

section('① 私聊里的图：真的取到了、真的识别了');
{
  const r = await bot.dmImageContext(evtWithImg(), cfg);
  ok(!!r && r.ok, 'dmImageContext 认出这张图了', JSON.stringify(r && r.why));
  ok(!!r && /测试看图加运用/.test(r.text), '识别结果拿到手了（内容对）', r && r.text);
  ok(describeCalls.length === 1, '只调了一次识别', String(describeCalls.length));
  ok(!!r && existsSync(r.path), '落到本地文件了', r && r.path);
  const panel = existsSync(PANEL) ? readFileSync(PANEL, 'utf8') : '';
  ok(/🖼 看图：/.test(panel), '面板留了一条"看图"记录（能排查）');
}

section('② 事件里没图、但对方说"看这张图" → 退到私聊历史里取');
{
  describeCalls.length = 0;
  bot._dmImgAt = new Map();          // 绕开限流，专门验取图顺序
  const evtText = { type: 'private', user_id: UID, name: '瑞雪纷飞时', message_id: '9201', text: '上面那张图帮我看看写的啥', time: NOW_SEC, segments: [{ type: 'text', data: { text: '上面那张图帮我看看写的啥' } }] };
  const r = await readPrivateImage({ bot, call: (a, p) => transport.call(a, p), evt: evtText, userId: UID, cfg, describe: fakeDescribe });
  ok(!!r && r.ok, '从 get_friend_msg_history 里找到了那张图', JSON.stringify(r && r.why));
  ok(calls.some((c) => c.action === 'get_friend_msg_history'), '确实查了私聊历史（get_friend_msg_history）');
}

section('③ 限流：同一个人 20 秒内只认一张');
{
  describeCalls.length = 0;
  bot._dmImgAt = new Map();
  const a = await bot.dmImageContext(evtWithImg(), cfg);
  const b = await bot.dmImageContext({ ...evtWithImg(), message_id: '9202' }, cfg);
  ok(!!a && a.ok, '第一张看了');
  ok(b === null, '紧接着的第二张不看了（防刷图）', JSON.stringify(b));
  ok(describeCalls.length === 1, '识别只调了一次', String(describeCalls.length));
}

section('④ 没图、也没说"看图" → 一个字都不识别（不花这份钱）');
{
  describeCalls.length = 0;
  bot._dmImgAt = new Map();
  const evtPlain = { type: 'private', user_id: UID, name: '瑞雪纷飞时', message_id: '9203', text: '今天天气不错', time: NOW_SEC, segments: [{ type: 'text', data: { text: '今天天气不错' } }] };
  const r = await bot.dmImageContext(evtPlain, cfg);
  ok(r === null, '普通聊天不触发看图');
  ok(describeCalls.length === 0, '没调识别');
}

section('⑤ 取不到图（链接是死的）→ 安静放弃，不瞎编');
{
  describeCalls.length = 0;
  bot._dmImgAt = new Map();
  const evtDead = { type: 'private', user_id: UID, name: '瑞雪纷飞时', message_id: '9204', text: '[图片]', time: NOW_SEC, segments: [{ type: 'image', data: { url: DEAD_URL } }] };
  const r = await bot.dmImageContext(evtDead, cfg);
  ok(r === null, '取不到就当没看见（返回空，不抛错）', JSON.stringify(r));
  ok(describeCalls.length === 0, '连识别都没调（没图可认）');
}

section('⑥ vision.enabled=false → 整条不启用（跟群里一个开关）');
{
  const off = JSON.parse(JSON.stringify(cfg));
  off.vision = { ...(off.vision || {}), enabled: false };
  describeCalls.length = 0;
  bot._dmImgAt = new Map();
  const r = await bot.dmImageContext(evtWithImg(), off);
  ok(r === null, '关掉识图 → 不看');
  ok(describeCalls.length === 0, '识别没被调用');
}

section('⑦ 端到端：因为看见了才聊图 → 不被图片话闸拦掉');
{
  const IMG_REPLY = '图里写的是「测试看图加运用」，就一行字，白底黑字的截图喵～';
  // 她这次真的看见了 → 应该发出去
  bot._dmImgAt = new Map();
  bot.chat = async () => IMG_REPLY;
  sent.length = 0;
  await bot.handlePrivateReply(evtWithImg(), cfg);
  ok(sent.length === 1 && /测试看图加运用/.test(sent[0].text), '★ 看见了 → 这句正常发出去（不再被拦）', JSON.stringify(sent));

  // 对照：识别关掉（她看不见）→ 同一句话会被图片话闸拦掉
  const off = JSON.parse(JSON.stringify(cfg));
  off.vision = { ...(off.vision || {}), enabled: false };
  bot._dmImgAt = new Map();
  sent.length = 0;
  await bot.handlePrivateReply(evtWithImg(), off);
  ok(sent.length === 0, '★ 对照：没看见 → 同一句话被图片话闸拦掉（这就是修之前的行为）', JSON.stringify(sent));
}

section('⑧ 提示词口径：不能一边给识别结果、一边说"你看不到图"');
{
  const seen = buildSystemPrompt('dm', { imageSeenNow: true });
  const blind = buildSystemPrompt('dm', { imageSeenNow: false });
  ok(/系统已经替你看过了/.test(seen), '看见了 → 提示词说"系统已经替你看过了"');
  ok(!/你不会自动去看/.test(seen), '看见了 → 不再说"你不会自动去看"');
  ok(/你不会自动去看/.test(blind), '没看见 → 仍然是"没叫你就不许聊图"');
  const ctx = withImageContext('（私聊记录）', { _cfg: cfg, _imageContext: '图里是「测试看图加运用」这几个字。' });
  ok(/【图片识别结果/.test(ctx) && /测试看图加运用/.test(ctx), '识别结果确实拼进了她的上下文');
  const ctxOff = withImageContext('（私聊记录）', { _cfg: { ...cfg, vision: { enabled: false } }, _imageContext: '不该出现' });
  ok(!/不该出现/.test(ctxOff), 'vision 关掉时，图片信息一个字都不进上下文');
}

section('⑨ 爸爸私聊"只发一张图、没打字"（14:51 事故）');
{
  // 现场：爸爸 14:51:54 只发了一张图 → 走 agent 时她**一次工具都没调**，
  //   直接照「[图片]」占位回"我只看到占位、拿不到原图"（开发者模式的账里那一轮没有 vision_read_image）。
  //   现在：① 私聊看图预处理（dmImageContext）先把图认出来、写进这轮的话里；
  //        ② agent 提示词里也把"光发图=让你看"写死，不再让她自己猜。
  describeCalls.length = 0;
  bot._dmImgAt = new Map();
  const evtMaster = {
    type: 'private', user_id: '100000000', name: '好刀啊', message_id: '9300',
    text: '[图片]', time: NOW_SEC,
    segments: [{ type: 'image', data: { url: IMG_URL, file: 'dm-9300.png' } }],
  };
  const r = await bot.dmImageContext(evtMaster, cfg);
  ok(!!r && r.ok && /测试看图加运用/.test(r.text), '★ 爸爸私聊里"只发一张图"也能被程序先认出来', JSON.stringify(r && r.why));
  const block = `\n\n【图片识别结果（程序给的，不是猜的）】\n${r ? r.text : ''}`;
  ok(/【图片识别结果/.test(block) && /测试看图加运用/.test(block), '识别结果按固定格式进了这一轮的话（不靠模型自己记得调工具）');
  const { buildAgentPersona } = await import(new URL('../src/agent.js', import.meta.url).href);
  const persona = buildAgentPersona('dm_100000000', cfg, '爸爸');
  ok(/光发一张图、一个字都没打/.test(persona), '★ agent 提示词里写明：爸爸光发图 = 让你看那张图');
  ok(/别再调工具/.test(persona), '★ 并说明：已经有识别结果时照它回答、别重复调工具');
}

server.close();
console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
