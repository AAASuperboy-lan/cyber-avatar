// 看图能力离线自测（真跑，不联网也能跑；只有"真实图片 URL"那条需要网络）
//   跑法：node tools/selftest_vision.mjs
//
// 覆盖（2026-09-26 改成"只做 OCR 认字、图里没文字就跳过"之后的新口径）：
//   ① execTool('image_recognize', {path}) 认一张**已知文字**的测试图（断言中文/数字/英文都认出来）
//   ② execTool('image_recognize', {path:纯图形无文字的图}) → 明确写"图里没有文字（本机没配视觉模型，看不见画面）"、
//      字符数 0、**不给任何画面猜测**，并叫她当没看见这张图
//   ③ execTool('image_recognize', {path:不存在的文件}) → 明确失败原因
//   ④ execTool('image_recognize', {url:真实图片URL}) → 下载链路（拿不到就如实说明"外链未验证"）
//   ⑤ 提示词里写了"你能认出图片里的文字"，**没有**"绝不许说我看不到图片"那种逼她硬编的话，
//      并且写了"图里没文字就当没看见这张图"+"绝不许编画面内容"
//   ⑥ 假事件跑真 onEvent 路径：图片段 → 自动识别 → **有文字时 OCR 文字被拼进上下文/提示词**
//   ⑦ 🔴 假事件跑真 onEvent：**无文字图 → 上下文里一个字都不加**（面板日志记"图里没有文字，跳过"），
//      而且**回复照常发出**；同一群连续两张无文字图 → 第二张被限流跳过
//   ⑧ 限流：同一个群 30 秒内第二张图不重复识别；同一张图只识别 1 次
//   ⑨ 爸爸通道（runMasterAgent）也会拿到图片识别结果
//   ⑩ vision.mode='vl' 但没配 key → 自动退回本地 OCR；配了 VL 的假服务验证请求形状（口子还在）
//
// ⚠ 全程不连 NapCat、不往任何真实群发消息；配置写进 data/tmp 的副本，绝不动 config.json；
//    面板日志也指到 data/tmp（CYBER_AVATAR_PANEL_LOG），不往爸爸的真实面板日志里灌测试内容。
import { readFileSync, writeFileSync, existsSync, mkdirSync, rmSync, statSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp');
process.env.CYBER_AVATAR_DEV_DIR = join(TMP, 'devlogs');   // 同上：别往她真实的开发日志里灌
mkdirSync(TMP, { recursive: true });

let pass = 0; let fail = 0;
const ok = (name, cond, extra = '') => {
  if (cond) { pass++; console.log(`✔ ${name}${extra ? ` —— ${extra}` : ''}`); }
  else { fail++; console.log(`✘ ${name}${extra ? ` —— ${extra}` : ''}`); }
};
const head = (t) => console.log(`\n===== ${t} =====`);

// ---------- 0) 准备：配置文件副本（绝不改真 config.json）----------
const REAL_CFG = join(ROOT, 'config.json');
const TEST_CFG = join(TMP, 'selftest-vision-config.json');
const realCfg = JSON.parse(readFileSync(REAL_CFG, 'utf8'));
const GID = '999999';
function makeTestConfig({ mode = 'auto', base_url = '', api_key = '', model = '', enabled = true } = {}) {
  const c = JSON.parse(JSON.stringify(realCfg));
  c.vision = { ...(c.vision || {}), enabled, mode, base_url, api_key, model, auto_trigger: true, auto_min_interval_ms: 30000 };
  c.behavior = {
    ...c.behavior,
    avatar_active: true, manual_mode: false, group_cooldown_seconds: 0,
    hourly_msg_cap: 100, reply_delay_min: 0, reply_delay_max: 0,
    stale_message_seconds: 3600, max_recent_context: 16,
  };
  c.features = { ...c.features, auto_react: false, auto_rules: false, welcome: false, farewell: false, poke_back: false, reminders: false, sign_in: false };
  c.sleep = { ...c.sleep, enabled: false };
  c.agent = { ...c.agent, enabled: true };
  c.groups = {
    [GID]: { allowed: true, nickname: '霄', outed: false, rules_text: '', rules_digest: '', last_speak_at: 0, self_msg_ids: [], send_times: [] },
    '999996': { allowed: true, nickname: '霄', outed: false, rules_text: '', rules_digest: '', last_speak_at: 0, self_msg_ids: [], send_times: [] },
    // 999995：专给"无文字图"那条用（干净的限流状态；999999 已经被前面的用例占过名额）
    '999995': { allowed: true, nickname: '霄', outed: false, rules_text: '', rules_digest: '', last_speak_at: 0, self_msg_ids: [], send_times: [] },
    // 999994：只用来验证"同一张无文字的图换个群不会再跑一次 OCR"
    '999994': { allowed: true, nickname: '霄', outed: false, rules_text: '', rules_digest: '', last_speak_at: 0, self_msg_ids: [], send_times: [] },
  };
  delete c.tone_state;
  writeFileSync(TEST_CFG, JSON.stringify(c, null, 2), 'utf8');
}
makeTestConfig();
process.env.CYBER_AVATAR_CONFIG = TEST_CFG;
// 面板日志指到 data/tmp：断言"图里没有文字，跳过"这条真的写进去了，同时不污染爸爸的真实面板日志
const PANEL_LOG = join(TMP, 'selftest-vision-panel.log');
process.env.CYBER_AVATAR_PANEL_LOG = PANEL_LOG;
try { rmSync(PANEL_LOG, { force: true }); } catch { /* ignore */ }
const readPanelLog = () => { try { return readFileSync(PANEL_LOG, 'utf8'); } catch { return ''; } };

// 环境变量必须在 import 之前设好（config.js 在模块顶层读它），所以这里用动态 import
const pc = await import('../src/pc_tools.js');
const { execTool } = await import('../src/agent.js');
const { loadConfig, resetCache, selfQQ } = await import('../src/config.js');
const { createMockTransport } = await import('../src/mock.js');
const { AvatarBot } = await import('../src/bot.js');
const { buildSystemPrompt } = await import('../src/prompt.js');

const cfg0 = loadConfig();
const SELF_ID = String(selfQQ(cfg0));
console.log(`测试配置：${TEST_CFG}（真实 config.json 全程只读）`);
console.log(`self_id=${SELF_ID}，测试群=${GID}`);

// ---------- 1) 造测试图（PowerShell + System.Drawing）----------
const IMG1 = join(TMP, 'ocr-test.png');
const IMG2 = join(TMP, 'ocr-test2.png');
// 🚫 纯图形、**一个字都没有**的图（圆/矩形/三角形/渐变底色）——用来验证"图里没文字就跳过"
const IMG_NO = join(TMP, 'ocr-test-graphics.png');
const IMG_NO2 = join(TMP, 'ocr-test-graphics2.png');
function drawScript(file, lines) {
  const draws = lines.map(([text, font, size, y]) =>
    `$f = New-Object System.Drawing.Font('${font}',${size},[System.Drawing.FontStyle]::Bold)\n$g.DrawString('${text}', $f, $br, 40, ${y})`).join('\n');
  return `
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap 900,300
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::White)
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$br = [System.Drawing.Brushes]::Black
${draws}
$g.Dispose()
$bmp.Save('${file.replace(/\\/g, '\\\\')}', [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output 'DRAWN=1'
`;
}
/** 纯图形（画圆/矩形/三角/线条 + 渐变底色，**不写任何文字**） */
function drawGraphicsScript(file, variant = 1) {
  return `
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap 900,300
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$rect = New-Object System.Drawing.Rectangle 0,0,900,300
$c1 = [System.Drawing.Color]::FromArgb(255,${variant === 1 ? '30,60,120' : '120,30,90'})
$c2 = [System.Drawing.Color]::FromArgb(255,${variant === 1 ? '220,180,60' : '60,200,160'})
$bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect,$c1,$c2,20
$g.FillRectangle($bg, $rect)
$g.FillEllipse([System.Drawing.Brushes]::White, 60, 60, 160, 160)
$g.FillEllipse([System.Drawing.Brushes]::Tomato, 260, 40, 120, 120)
$pen = [System.Drawing.Pen]::new([System.Drawing.Color]::Black, 6)
$g.DrawEllipse($pen, ${variant === 1 ? '400,70,180,150' : '380,50,200,180'})
$g.FillRectangle([System.Drawing.Brushes]::SeaGreen, 620, 50, 200, 100)
$tri = @([System.Drawing.Point]::new(120,250), [System.Drawing.Point]::new(220,250), [System.Drawing.Point]::new(170,180))
$g.FillPolygon([System.Drawing.Brushes]::Gold, $tri)
$line = [System.Drawing.Pen]::new([System.Drawing.Color]::White, 8)
$g.DrawLine($line, 60, 280, 840, 280)
$g.Dispose()
$bmp.Save('${file.replace(/\\/g, '\\\\')}', [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output 'DRAWN=1'
`;
}
head('1) 造测试图');
const r1 = await pc.runPwsh(drawScript(IMG1, [['霄是爸爸的女儿', 'Microsoft YaHei', 40, 40], ['12345 HELLO', 'Arial', 40, 160]]), { timeoutMs: 40000 });
const r2 = await pc.runPwsh(drawScript(IMG2, [['第二张图测试', 'Microsoft YaHei', 40, 40], ['SECOND PIC 67890', 'Arial', 40, 160]]), { timeoutMs: 40000 });
const rNo = await pc.runPwsh(drawGraphicsScript(IMG_NO, 1), { timeoutMs: 40000 });
const rNo2 = await pc.runPwsh(drawGraphicsScript(IMG_NO2, 2), { timeoutMs: 40000 });
ok('测试图 ocr-test.png 已生成（有文字）', /DRAWN=1/.test(r1.stdout) && existsSync(IMG1) && statSync(IMG1).size > 0, `${IMG1}（${existsSync(IMG1) ? statSync(IMG1).size : 0} 字节）`);
ok('测试图 ocr-test2.png 已生成（有文字）', /DRAWN=1/.test(r2.stdout) && existsSync(IMG2) && statSync(IMG2).size > 0, `${IMG2}（${existsSync(IMG2) ? statSync(IMG2).size : 0} 字节）`);
ok('测试图 ocr-test-graphics.png 已生成（纯图形、无文字）', /DRAWN=1/.test(rNo.stdout) && existsSync(IMG_NO) && statSync(IMG_NO).size > 0, `${IMG_NO}（${existsSync(IMG_NO) ? statSync(IMG_NO).size : 0} 字节）`);
ok('测试图 ocr-test-graphics2.png 已生成（纯图形、无文字）', /DRAWN=1/.test(rNo2.stdout) && existsSync(IMG_NO2) && statSync(IMG_NO2).size > 0, `${IMG_NO2}（${existsSync(IMG_NO2) ? statSync(IMG_NO2).size : 0} 字节）`);

// ---------- 2) execTool('image_recognize', {path}) ----------
head('2) execTool image_recognize（本地文件，已知文字）');
const ctxMaster = { bot: { transport: { async call() { return {}; } } }, cfg: cfg0, nick: '霄', who: 'master' };
const outA = await execTool('image_recognize', { path: IMG1 }, ctxMaster);
console.log('—— 原始返回 ——');
console.log(outA);
console.log('—— 返回结束 ——');
ok('识别结果包含中文「霄是爸爸的女儿」', outA.includes('霄是爸爸的女儿'));
ok('识别结果包含数字「12345」', outA.includes('12345'));
ok('识别结果包含英文「HELLO」', outA.includes('HELLO'));
ok('返回带引擎证据', /OCR 引擎|视觉模型/.test(outA) && /windows-ocr|tesseract|vl\(/.test(outA));
ok('返回带字符数证据', /识别到 \d+ 个字符/.test(outA));
ok('返回带耗时证据', /总耗时 \d+ms/.test(outA));
ok('没配视觉模型时明确说明"看不见画面、不许编"', outA.includes('绝不许编画面内容'));

// ---------- 2b) 🚫 纯图形无文字的图：明确回"图里没有文字"，且不给任何画面猜测 ----------
head('2b) execTool image_recognize（纯图形、图里没有文字）');
const outNT = await execTool('image_recognize', { path: IMG_NO }, ctxMaster);
console.log('—— 原始返回 ——');
console.log(outNT);
console.log('—— 返回结束 ——');
ok('明确写「图里没有文字（本机没配视觉模型，看不见画面）」', outNT.includes('图里没有文字（本机没配视觉模型，看不见画面）'));
ok('带字符数 = 0 的证据', /识别到 0 个字符/.test(outNT));
ok('照样带引擎 + 耗时证据', /OCR 引擎/.test(outNT) && /windows-ocr/.test(outNT) && /总耗时 \d+ms/.test(outNT));
ok('没有"图里的文字"正文块（一个字都没认出来就别硬凑一行）', !/图里的文字：\n\s*\S/.test(outNT));
ok('没有画面描述（没配 VL 就不该有"画面描述"）', !outNT.includes('画面描述'));
const GUESS_WORDS = ['看起来像', '似乎', '应该是', '大概是', '这是一张', '图中显示', '照片里', '画的是', '一只猫', '一个人', '红色的', '蓝色的', '白底'];
const hitGuess = GUESS_WORDS.filter((w) => outNT.includes(w));
ok('返回值里没有任何画面猜测（谁长什么样/什么颜色/什么场景）', hitGuess.length === 0, hitGuess.length ? `命中了：${hitGuess.join('、')}` : '干净');
ok('叫她"就当没看见这张图"（不评论画面 / 不猜内容 / 不假装看见）',
  outNT.includes('就当没看见这张图') && outNT.includes('不要评论画面') && outNT.includes('不要假装看见'));
// 自动触发那条路靠的就是这两个结构化字段（文本以外还要能机器判定）
const ntInfo = await pc.imageRecognizeResult({ path: IMG_NO, cfg: cfg0 });
ok('结构化结果：ok=true / chars=0 / noText=true', ntInfo.ok === true && ntInfo.chars === 0 && ntInfo.noText === true,
  JSON.stringify({ ok: ntInfo.ok, chars: ntInfo.chars, noText: ntInfo.noText, engine: ntInfo.engine }));
const txInfo = await pc.imageRecognizeResult({ path: IMG1, cfg: cfg0 });
ok('有文字的图：noText=false 且 chars>0', txInfo.noText === false && txInfo.chars > 0 && txInfo.ok === true,
  `chars=${txInfo.chars}，engine=${txInfo.engine}`);
const missInfo = await pc.imageRecognizeResult({ path: join(TMP, '不存在-xyz.png'), cfg: cfg0 });
ok('取图失败：failure=true 且 noText=false（失败≠图里没文字）', missInfo.ok === false && missInfo.failure === true && missInfo.noText === false && missInfo.text.startsWith('失败：'));

// ---------- 3) 不存在的文件 ----------
head('3) execTool image_recognize（不存在的文件）');
const missing = join(TMP, '这个文件不存在-abc.png');
const outB = await execTool('image_recognize', { path: missing }, ctxMaster);
console.log(outB);
ok('明确失败（以"失败："开头）', outB.startsWith('失败：'));
ok('失败原因点名了具体路径', outB.includes(missing) || outB.includes('没有这个文件'));

// ---------- 4) 真实图片 URL ----------
head('4) execTool image_recognize（真实 http(s) 图片 URL）');
const TEST_URL = 'https://www.baidu.com/img/flexible/logo/pc/result.png';
let outC = '';
try { outC = await execTool('image_recognize', { url: TEST_URL }, ctxMaster); } catch (e) { outC = `抛错：${e.message}`; }
console.log(outC);
const urlDownloaded = /网络图片 https/.test(outC);
if (urlDownloaded) {
  ok('外链图片能下载并走到识别引擎', /OCR 引擎|视觉模型/.test(outC), '外链已验证（百度 logo 是艺术字，OCR 读到 0 字属正常）');
} else {
  ok('外链未验证（网络/防盗链原因，如实记录）', true, `拿不到就不硬说：${outC.split('\n')[0].slice(0, 120)}`);
}

// 4b) 用本机临时 HTTP 服务把"已知文字的测试图"当成网络图片喂进去 —— 验证
//     "下载 → 识别 → 断言认出文字"这条完整链路（不依赖外网能不能访问）
head('4b) 本机临时 HTTP 服务的图片 URL（下载 + 识别 + 断言文字）');
const { createServer } = await import('node:http');
const pngBuf = readFileSync(IMG1);
const srv = createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': pngBuf.length });
  res.end(pngBuf);
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const localUrl = `http://127.0.0.1:${srv.address().port}/ocr-test.png`;
let outC2 = '';
try { outC2 = await execTool('image_recognize', { url: localUrl }, ctxMaster); } catch (e) { outC2 = `抛错：${e.message}`; }
finally { srv.close(); }
console.log(outC2);
ok('网络图片 URL 被下载并识别出中文', outC2.includes('霄是爸爸的女儿'), localUrl);
ok('网络图片 URL 也识别出英文数字', outC2.includes('12345') && outC2.includes('HELLO'));
ok('返回值标明了这是网络图片 + 落到的本地临时文件', /网络图片 http/.test(outC2) && /已下到/.test(outC2));

// ---------- 5) 提示词里写了"能认出图片里的文字" + 没文字就当没看见 ----------
head('5) 提示词里的看图能力说明（新口径：只认字；没文字就当没看见这张图）');
const sysPrompt = buildSystemPrompt(GID);
ok('聊天系统提示词写了「你能认出图片里的文字」', sysPrompt.includes('你能认出图片里的文字'));
// ⚠ 口径变更（爸爸 2026-09-26）：旧的那句"绝不许说'我看不到图片'"在没有文字时会逼她硬编，已删掉
ok('聊天系统提示词**不再**出现"绝不许说我看不到图片"', !sysPrompt.includes('绝不许说"我看不到图片"'));
ok('聊天系统提示词写了"图里没有文字就当没看见这张图"', sysPrompt.includes('你就当没看见这张图') && sysPrompt.includes('不要假装看见'));
ok('聊天系统提示词禁止编画面内容（谁长什么样/什么颜色/什么场景）',
  sysPrompt.includes('绝不许编画面内容') && sysPrompt.includes('谁长什么样、什么颜色、什么场景'));
ok('聊天系统提示词写了被追问怎么含糊带过', sysPrompt.includes('这图我没看明白'));
const configWithVl = { ...cfg0, vision: { ...cfg0.vision, base_url: 'https://example.com/v1', api_key: 'x', model: 'qwen-vl-max' } };
const { visionState } = pc;
ok('配了视觉模型时 visionState 走 vl', visionState(configWithVl).mode === 'vl', `why=${visionState(configWithVl).why}`);

// ---------- 6) mode=vl 但没配 key → 自动退回 OCR ----------
head("6) vision.mode='vl' 但没配 key → 自动退回 OCR");
makeTestConfig({ mode: 'vl' });
resetCache();
try {
  const outD = await execTool('image_recognize', { path: IMG1 }, { ...ctxMaster, cfg: loadConfig() });
  console.log(outD);
  ok('没有报错停摆（返回的是识别结果，不是异常）', !outD.startsWith('失败：'));
  ok('仍然认出了中文', outD.includes('霄是爸爸的女儿'));
  ok('明确说明自动退回 OCR', outD.includes('自动退回本地 OCR'));
} catch (e) {
  ok('没有报错停摆', false, `抛异常了：${e.message}`);
}
makeTestConfig();      // 恢复 auto
resetCache();
pc.resetVisionAutoState();

// ---------- 7) 假事件跑真 onEvent：自动识别 + 拼进上下文 + 限流 ----------
head('7) 假事件跑 bot.onEvent：自动识别 + 拼进上下文 + 限流');
const sent = [];
const transport = createMockTransport();
const origSendGroup = transport.sendGroup;
transport.sendGroup = async (g, t) => { sent.push(String(t)); return origSendGroup(g, t); };
transport.call = async (action) => ({ action, status: 'ok', retcode: 0, data: {} });

let captured = [];
const bot = new AvatarBot(transport, {
  agentChat: async (messages) => {
    captured = messages;
    return { role: 'assistant', content: '图里写的是霄是爸爸的女儿', tool_calls: [] };
  },
});
clearInterval(bot.panelTimer);
// 记一下"这一条到底走的是哪个通道"：群聊回复路径 = generateReply；爸爸指令通道 = 直接 runMasterAgent
let generateReplyCalls = 0;
const origGenerateReply = bot.generateReply.bind(bot);
bot.generateReply = async (...a) => { generateReplyCalls++; return origGenerateReply(...a); };

const MASTER_QQ = String(cfg0.master_qq || cfg0.target_qq || '');
const mkImgEvent = (file, mid, { gid = GID, uid = '10086', name = '群友' } = {}) => ({
  type: 'group', group_id: gid, user_id: uid, name, role: 'member',
  text: `[@${SELF_ID}] [图片]`,
  segments: [{ type: 'at', data: { qq: SELF_ID } }, { type: 'image', data: { file } }],
  self_id: SELF_ID, message_id: mid, time: Math.floor(Date.now() / 1000), is_self: false,
});

const evA = mkImgEvent(IMG1, `selftest-A-${Date.now()}`);
const t0 = Date.now();
await bot.onEvent(evA);
const dtA = Date.now() - t0;
const capturedA = JSON.stringify(captured);
ok('第 1 张图被自动识别（evt._imageContext 有内容）', !!evA._imageContext, `${dtA}ms`);
ok('识别结果里有真认出来的中文「霄是爸爸的女儿」', String(evA._imageContext || '').includes('霄是爸爸的女儿'));
ok('走的是**群聊回复通道**（generateReply），不是爸爸指令通道', generateReplyCalls >= 1, `generateReply 调用 ${generateReplyCalls} 次`);
ok('OCR 结果被拼进了喂给模型的上下文/提示词', capturedA.includes('霄是爸爸的女儿'), `上下文长度 ${capturedA.length}`);
ok('上下文里带了「图片识别结果」标记', capturedA.includes('图片识别结果'));
// 🖼 提示词新口径（群通道 = agent 通道）：只认字；图里没文字就当没看见；旧的那句逼她硬编的话必须没了
const agentPromptText = captured.map((m) => String(m.content || '')).join('\n');
// 🖼 提示词口径（2026-10-15 00:00 更新）：真实配置现在是"识图开着"（vision.enabled=true + auto_trigger=true），
//   所以她必须被明确告知"你能看图/能认字"；而"你看不见图"那种旧话必须已经不在了。
//   （旧断言找的是「你能认出图片里的字」这句老文案 —— 提示词早就换了说法，断言却没人跟着改。）
const canSeeRe = /(你能认出图片里的文字|你看得懂图|有人发图时你能看见)/;
const firstLineMatching = (text, re) => {
  const s = String(text);
  const m = re.exec(s);
  if (!m) return '(没找到这句)';
  const a = Math.max(0, m.index - 50);
  return `…${s.slice(a, m.index + 90).replace(/\s+/g, ' ')}…`;
};
ok('群通道提示词告诉她「你能看图/能认字」', canSeeRe.test(agentPromptText), firstLineMatching(agentPromptText, canSeeRe));
ok('群通道提示词里没有"你看不见图"的旧话（"图对你就是空气" / "不会自动去看"）',
  !/图对你就是空气|别人发图，你不会自动去看/.test(agentPromptText));
ok('群通道提示词里没有"绝不许说我看不到图片"（旧口径已删）', !agentPromptText.includes('绝不许说"我看不到图片"'));
ok('回复已发出（走完 onEvent 全流程）', sent.length > 0, sent[0] || '(没发出)');

const evB = mkImgEvent(IMG2, `selftest-B-${Date.now()}`);
captured = [];                       // 清空，确保断言看的是第 2 条自己的上下文
const tB = Date.now();
await bot.onEvent(evB);
const dtB = Date.now() - tB;
const capturedB = JSON.stringify(captured);
// 🩸 2026-10-15 更正：mkImgEvent 造的事件里**带 [@她]**，而"叫了她的图**不吃**同群限流"是 2026-10-08 的设计
//   （pc_tools.js:3076-3079：不然群里图一多，恰好被叫的那张被限流挡掉，她只能含糊过去）。
//   所以这里**不能**断言"被限流"，该断言的是"叫了就必须看得到"。
ok('叫了她的第 2 张图**照样识别**（叫了的不吃限流，这是设计）',
  !!evB._imageContext && evB._imageThrottled !== true, `距上一张 ${dtB}ms`);
ok('第 2 张图仍然走完群聊回复通道', generateReplyCalls >= 2);
ok('第 2 张图的文字进了上下文（叫了她就该看到）', capturedB.includes('第二张图测试'));
ok('限流时也照常回复、不卡流程', sent.length > 1, `已发 ${sent.length} 条`);

// ⚖️ 真正测限流：**没人叫**的第 2 张图（同群、30 秒内）必须被挡掉。
//   用"假 url"的图段：限流判定发生在取图之前，挡掉就不会去抓这个不存在的地址。
const evB2 = {
  type: 'group', group_id: GID, user_id: '10086', name: '群友', role: 'member',
  text: '[图片]',                                        // ⚠ 故意没有 [@她]
  segments: [{ type: 'image', data: { url: `https://example.invalid/throttle-test-${Date.now()}.png` } }],
  self_id: SELF_ID, message_id: `selftest-B2-${Date.now()}`, time: Math.floor(Date.now() / 1000), is_self: false,
};
const tB2 = Date.now();
await bot.onEvent(evB2);
ok('★ 没人叫的第 2 张图被同群限流挡掉（_imageThrottled=true、没拼上下文）',
  evB2._imageThrottled === true && evB2._imageContext === null, `距上一张 ${Date.now() - tB2}ms`);

// 同一张图只识别 1 次：换个群号绕开"同群限流"，走缓存
const evC = { ...mkImgEvent(IMG1, `selftest-C-${Date.now()}`), group_id: '999998' };
const ctxC = await pc.visionAutoRecognize({ bot, cfg: loadConfig(), gid: '999998', evt: evC });
ok('同一张图只识别 1 次（第二次直接命中缓存）', String(ctxC || '') === String(evA._imageContext || '') && !!ctxC);

// 失败路径：图片段里没有 url/file → 记录原因、不抛错
const evD = { type: 'group', group_id: '999997', user_id: '100000000', name: '群友', text: '[图片]', segments: [{ type: 'image', data: {} }], self_id: SELF_ID, message_id: `selftest-D-${Date.now()}`, time: Math.floor(Date.now() / 1000) };
let threw = false;
let ctxD = null;
try { ctxD = await pc.visionAutoRecognize({ bot, cfg: loadConfig(), gid: '999997', evt: evD }); } catch (e) { threw = true; }
ok('取不到图时不抛错，只记录失败原因', !threw && !!ctxD && /没拿到图片|既没有 url 也没有 file/.test(ctxD), String(ctxD || '').slice(0, 90));
ok('失败时明确要求"别编图里的内容"', String(ctxD || '').includes('别编'));

// ---------- 7b) 🚫 无文字图：不拼上下文 + 回复照常发出 + 计入限流 ----------
// 爸爸 2026-09-26：OCR 一个字都没认出来（去掉空白/换行后 0 字）→ 什么都别拼进上下文，
// 就当没看见这张图；但**回复照常走**（不许因为没文字就不理人），这张图也照样计入限流。
head('7b) 假事件跑 bot.onEvent：无文字图（群 999995）');
const GID_NOTXT = '999995';
pc.resetVisionAutoState();                 // 干净状态：这个群还没认过图
const PANEL_BEFORE = readPanelLog();
captured = [];
generateReplyCalls = 0;
const beforeNo1 = sent.length;
const evN1 = mkImgEvent(IMG_NO, `selftest-N1-${Date.now()}`, { gid: GID_NOTXT });
await bot.onEvent(evN1);
// ⚠ 断言要看的是"喂给模型的那段上下文"（user 消息），不是整份提示词——
//   提示词的规矩里本来就会提"图片识别结果/图里没有文字"该怎么处理，拿整份去搜会误判。
const ctxTextN1 = captured.filter((m) => m.role === 'user').map((m) => String(m.content || '')).join('\n');
const allTextN1 = captured.map((m) => String(m.content || '')).join('\n');
ok('无文字图：evt._imageContext 是空的（一个字都没拼进上下文）', !evN1._imageContext, `_imageContext=${JSON.stringify(evN1._imageContext)}`);
ok('无文字图：打了 _imageNoText 标记（别处能看出"这张图没文字"）', evN1._imageNoText === true);
ok('无文字图：OCR 结果**没有**进喂给模型的上下文（没有「图片识别结果」块、没有识别文字）',
  !ctxTextN1.includes('图片识别结果') && !ctxTextN1.includes('图里没有文字') && !ctxTextN1.includes('霄是爸爸的女儿') && !ctxTextN1.includes('第二张图测试'),
  `上下文长度 ${ctxTextN1.length}`);
ok('无文字图：整份提示词里也没有 OCR 的返回原文（连"OCR 引擎："这行都没漏进去）',
  !allTextN1.includes('OCR 引擎：') && !allTextN1.includes('识别到 0 个字符'));
ok('无文字图：上下文里没有画面描述（不猜不编）',
  !ctxTextN1.includes('画面描述') && !ctxTextN1.includes('图里的文字'));
ok('无文字图：回复照常发出（不能因为没文字就不理人）',
  sent.length > beforeNo1 && generateReplyCalls >= 1, sent[sent.length - 1] || '(没发出)');
ok('无文字图：面板日志记了「🖼 图里没有文字，跳过（群 999995）」',
  readPanelLog().slice(PANEL_BEFORE.length).includes('图里没有文字，跳过（群 999995）'),
  readPanelLog().slice(PANEL_BEFORE.length).split('\n').filter(Boolean).slice(-2).join(' | ').slice(0, 120));

// 同一群紧接着再来一张（不同的）无文字图 → 第二张被限流跳过（无文字图也算一张，免得被人刷着跑 OCR）
captured = [];
const beforeNo2 = sent.length;
// 🩸 2026-10-15 更正：evN2 同样带 [@她] → 属于"叫了她的图"，**不吃限流**（同 pc_tools.js:3076-3079）。
//   原来那条"第 2 张无文字图被限流跳过"的断言，从 2026-10-08 加了 urgent 豁免之后就不可能成立。
const evN2 = mkImgEvent(IMG_NO2, `selftest-N2-${Date.now()}`, { gid: GID_NOTXT });
await bot.onEvent(evN2);
ok('叫了她的第 2 张（无文字）图照样去看（_imageThrottled 不该为 true）', evN2._imageThrottled !== true);
const ctxTextN2 = captured.filter((m) => m.role === 'user').map((m) => String(m.content || '')).join('\n');
ok('无文字图即便看了，也不往上下文里塞东西', !ctxTextN2.includes('画面描述') && !ctxTextN2.includes('图里的文字'));
ok('被限流时回复照常发出', sent.length > beforeNo2, `已发 ${sent.length - beforeNo2} 条`);

// ⚖️ 真正测限流（无文字图也占名额）：同群 30 秒内、**没人叫**的第 2 张图必须被挡掉
const evN2b = {
  type: 'group', group_id: GID_NOTXT, user_id: '10086', name: '群友', role: 'member',
  text: '[图片]',                                        // ⚠ 故意没有 [@她]
  segments: [{ type: 'image', data: { url: `https://example.invalid/throttle-notxt-${Date.now()}.png` } }],
  self_id: SELF_ID, message_id: `selftest-N2b-${Date.now()}`, time: Math.floor(Date.now() / 1000), is_self: false,
};
await bot.onEvent(evN2b);
ok('★ 没人叫的第 2 张图被限流挡掉（无文字的图也算占名额）',
  evN2b._imageThrottled === true && evN2b._imageContext === null);

// 同一张无文字的图换个群 → 命中"这张图认过了"的缓存：不再跑一次 OCR，也不会拼上下文
const evN3 = mkImgEvent(IMG_NO, `selftest-N3-${Date.now()}`, { gid: '999994' });
const ctxN3 = await pc.visionAutoRecognize({ bot, cfg: loadConfig(), gid: '999994', evt: evN3 });
ok('同一张无文字图在别的群命中缓存：不重复跑 OCR、也不拼上下文',
  ctxN3 === null && evN3._imageContext === null && evN3._imageNoText === true);

// ---------- 8) 爸爸通道：onEvent 里的 runMasterAgent 也拿得到图片结果 ----------
head('8) 爸爸通道（onEvent → runMasterAgent）的图片上下文');
const { runMasterAgent } = await import('../src/agent.js');
// 8a) 直接调 runMasterAgent（走 evt._imageContext）
let masterMsgs = [];
const evM = { ...mkImgEvent(IMG1, 'selftest-M'), _imageContext: '【标记】图里写着「霄是爸爸的女儿」' };
const mres = await runMasterAgent({
  bot, cfg: loadConfig(), gid: GID, text: '这张图写了啥', evt: evM, nick: '霄',
  _chat: async (messages) => { masterMsgs = messages; return { role: 'assistant', content: '写了霄是爸爸的女儿', tool_calls: [] }; },
});
ok('runMasterAgent 把图片识别结果拼进了消息里', JSON.stringify(masterMsgs).includes('霄是爸爸的女儿'), `回复=${JSON.stringify(mres?.reply || null)}`);
// 🖼 爸爸通道的提示词同样要新口径
const masterPromptText = masterMsgs.map((m) => String(m.content || '')).join('\n');
// 爸爸通道的口径不一样（它走的是**工具**那条路）：提示词里给的是 `vision_read_image` 工具说明。
ok('爸爸通道提示词里给了看图工具（vision_read_image）',
  /vision_read_image/.test(masterPromptText) && /看图/.test(masterPromptText),
  firstLineMatching(masterPromptText, /vision_read_image/));
ok('爸爸通道提示词里没有"你看不见图"的旧话', !/图对你就是空气|别人发图，你不会自动去看/.test(masterPromptText));
ok('爸爸通道提示词里没有"绝不许说我看不到图片"（旧口径已删）', !masterPromptText.includes('绝不许说"我看不到图片"'));

// 8b) 走真 onEvent（群 999996，爸爸本人发图）→ 自动识别 → 爸爸指令通道看到图片文字
captured = [];
generateReplyCalls = 0;
const evM2 = mkImgEvent(IMG2, `selftest-M2-${Date.now()}`, { gid: '999996', uid: MASTER_QQ, name: '爸爸' });
const beforeM2 = sent.length;
await bot.onEvent(evM2);
ok('爸爸在群里发图也被自动识别', !!evM2._imageContext && String(evM2._imageContext).includes('第二张图测试'), `gid=999996`);
ok('爸爸指令通道拿到了图片识别结果', JSON.stringify(captured).includes('第二张图测试'));
ok('爸爸通道回复已发出', sent.length > beforeM2, sent[sent.length - 1] || '(没发出)');

// ---------- 9) 视觉 API 口子：假 VL 服务验证请求形状 + 成功/失败两条路 ----------
head('9) 视觉 API 口子（本地假 OpenAI 兼容服务，验证请求体形状）');
let seenReq = null;
let vlFail = false;
const vlSrv = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    try { seenReq = { url: req.url, method: req.method, auth: req.headers.authorization, body: JSON.parse(body || '{}') }; } catch { seenReq = { url: req.url, raw: body }; }
    if (vlFail) { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { message: '假装模型挂了' } })); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '图里写着「霄是爸爸的女儿」，下面还有 12345 HELLO；画面是白底黑字。' } }] }));
  });
});
await new Promise((r) => vlSrv.listen(0, '127.0.0.1', r));
const vlBase = `http://127.0.0.1:${vlSrv.address().port}/v1`;

makeTestConfig({ mode: 'auto', base_url: vlBase, api_key: 'test-key-123', model: 'fake-vl-max' });
resetCache();
const outE = await execTool('image_recognize', { path: IMG1, question: '图里写了什么？' }, { ...ctxMaster, cfg: loadConfig() });
console.log(outE);
ok('配了视觉模型 → 走 vl（返回值里有画面描述）', outE.includes('画面描述') && outE.includes('fake-vl-max'));
ok('视觉模型的描述内容被带回来了', outE.includes('白底黑字'));
ok('本地 OCR 交叉核对也带上了（认字结果仍可核对）', outE.includes('本地 OCR 交叉核对') && outE.includes('霄是爸爸的女儿'));
ok('请求打到了 {base_url}/chat/completions', /\/v1\/chat\/completions$/.test(seenReq?.url || ''), `${seenReq?.method} ${seenReq?.url}`);
ok('请求带了 Bearer api_key', seenReq?.auth === 'Bearer test-key-123', String(seenReq?.auth));
ok('请求体里 model 是配置的模型', seenReq?.body?.model === 'fake-vl-max');
const parts = seenReq?.body?.messages?.[0]?.content || [];
const imgPart = parts.find((p) => p.type === 'image_url');
ok('图片段是 {"type":"image_url","image_url":{"url":"data:image/png;base64,…"}}',
  !!imgPart && /^data:image\/png;base64,/.test(imgPart.image_url?.url || ''), (imgPart?.image_url?.url || '').slice(0, 40));
const sentB64 = String(imgPart?.image_url?.url || '').replace(/^data:image\/png;base64,/, '');
ok('base64 就是那张本地图的原始字节', Buffer.from(sentB64, 'base64').equals(readFileSync(IMG1)), `${Buffer.from(sentB64, 'base64').length} 字节 vs ${statSync(IMG1).size} 字节`);
ok('question 被当成要问的问题传进了请求', parts.some((p) => p.type === 'text' && String(p.text || '').includes('图里写了什么')));

// 9b) 视觉模型报错 → 自动退回 OCR，不许报错停摆
seenReq = null;
vlFail = true;
const outF = await execTool('image_recognize', { path: IMG1 }, { ...ctxMaster, cfg: loadConfig() });
console.log('—— VL 失败后的返回 ——');
console.log(outF);
ok('视觉模型挂了也不报错停摆（仍返回 OCR 结果）', !outF.startsWith('失败：') && outF.includes('霄是爸爸的女儿'));
ok('如实写明视觉模型失败原因 + 已退回 OCR', /视觉模型没成功/.test(outF) && outF.includes('HTTP 500') && outF.includes('已自动退回本地 OCR'));
vlFail = false;

// 9c) mode=ocr → 明确只用本地 OCR，配了视觉模型也不调
seenReq = null;
makeTestConfig({ mode: 'ocr', base_url: vlBase, api_key: 'test-key-123', model: 'fake-vl-max' });
resetCache();
const outG = await execTool('image_recognize', { path: IMG1 }, { ...ctxMaster, cfg: loadConfig() });
ok('mode=ocr 时只用本地 OCR 认字', outG.includes('霄是爸爸的女儿') && !outG.includes('画面描述'));
ok('mode=ocr 时一次视觉模型都没调', seenReq === null);
ok('mode=ocr 时说明了"配了但按要求没用"', outG.includes('这次没用它'));
vlSrv.close();
makeTestConfig();
resetCache();

// ---------- 10) 参数容错 + 总开关 ----------
head('10) 参数容错 + vision.enabled=false');
const { toolSchemas } = await import('../src/agent.js');
const { normalizeToolArgs } = await import('../src/agent.js');

const outH = await execTool('image_recognize', {}, ctxMaster);
ok('不给 path/url → 给出可照抄的例子（不是干巴巴报错）', outH.includes('二选一') && outH.includes('image_recognize({'), outH.split('\n')[0]);

// http 链接塞进 path（模型常这么干）→ 自动当成 url
const pngBuf2 = readFileSync(IMG1);
const srv2 = createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(pngBuf2); });
await new Promise((r) => srv2.listen(0, '127.0.0.1', r));
const url2 = `http://127.0.0.1:${srv2.address().port}/t.png`;
const outI = await execTool('image_recognize', { path: url2 }, { ...ctxMaster, cfg: loadConfig() });
ok('http 链接塞进 path → 自动当成 url 用（照样认出字）', outI.includes('霄是爸爸的女儿') && outI.includes('网络图片'), outI.split('\n')[0]);
// 本地路径塞进 url → 自动纠正回 path
const outJ = await execTool('image_recognize', { url: IMG1 }, { ...ctxMaster, cfg: loadConfig() });
ok('本地路径塞进 url → 自动纠正回 path（照样认出字）', outJ.includes('霄是爸爸的女儿') && outJ.includes('本地文件'), outJ.split('\n')[0]);
srv2.close();

// 中文别名（模型偶尔用中文键名）
const norm = normalizeToolArgs('image_recognize', { 图片: IMG1, 问题: '写了啥' });
ok('中文键名能归一化（图片/问题）', norm.path === IMG1 && norm.question === '写了啥', JSON.stringify(norm));

// 总开关关掉：工具表里不挂 + execTool 明确回绝
makeTestConfig({ enabled: false });
resetCache();
const cfgOff = loadConfig();
ok('vision.enabled=false → 工具表里不挂 image_recognize', !toolSchemas(cfgOff).some((t) => t.function.name === 'image_recognize'));
const outK = await execTool('image_recognize', { path: IMG1 }, { ...ctxMaster, cfg: cfgOff });
ok('vision.enabled=false → 调了也会明确回绝（并说改哪个开关）', outK.includes('关掉') && outK.includes('vision.enabled'), outK);
makeTestConfig();
resetCache();

// ---------- 11) 配置默认值：mode 默认 ocr；VL 三项留空但保留在配置里 ----------
head('11) vision 配置的默认值（只做 OCR 认字）');
ok('没写 mode 时默认就是 "ocr"', pc.visionCfg({ vision: {} }).mode === 'ocr', `mode=${pc.visionCfg({ vision: {} }).mode}`);
ok('没配 VL 时 visionState 明确"只用本地 OCR 认字"',
  pc.visionState({ vision: {} }).mode === 'ocr' && pc.visionState({ vision: {} }).vlConfigured === false);
const shipped = JSON.parse(readFileSync(REAL_CFG, 'utf8')).vision || {};
// 🖼 2026-10-15 更新：这些断言原来写的是"识图必须是关着的"（mode=ocr、三格留空、note 只做 OCR）——
//   那是 2026-10-05 之前的口径。现在真实配置是**识图已恢复**（mode=auto + 三格配全 + enabled=true），
//   按现行口径重写。⚠ 绝不打印 api_key（测试输出会落到终端/日志里）。
ok('config.json 的 vision.mode 是 "auto"（识图已恢复：配全就用视觉模型、没配才退 OCR）',
  shipped.mode === 'auto', `mode=${shipped.mode}`);
ok('config.json 的 base_url/api_key/model 都配上了（视觉模型可用）',
  ['base_url', 'api_key', 'model'].every((k) => (k in shipped) && String(shipped[k]).trim() !== ''),
  JSON.stringify({ base_url: shipped.base_url, model: shipped.model, api_key: shipped.api_key ? '（已配置，不回显）' : '' }));
ok('config.json 的 vision.enabled 是 true（总闸开着）', shipped.enabled !== false, `enabled=${shipped.enabled}`);
ok('config.json 的 vision.note 写的是"恢复识图"口径',
  /恢复识图/.test(String(shipped.note || '')) && !/只做 OCR 认字/.test(String(shipped.note || '')), String(shipped.note || '').slice(0, 60));
ok('config.json 的 vision.auto_trigger 是 true（2026-10-14 爸爸要"看图权限"后打开）',
  shipped.auto_trigger === true, `auto_trigger=${shipped.auto_trigger}`);

// ---------- 收尾 ----------
head('结果');
console.log(`通过 ${pass} 项，失败 ${fail} 项`);
// 清掉自测产生的群日志（data/logs/99999*.jsonl），不污染真实数据
try {
  for (const f of readdirSync(join(ROOT, 'data', 'logs')).filter((n) => /^99999[0-9]\.jsonl$/.test(n))) {    rmSync(join(ROOT, 'data', 'logs', f), { force: true });
  }
} catch { /* 没有就算了 */ }
// 测试配置副本里有从真实 config.json 抄来的 DeepSeek Key，跑完删掉（不留密钥副本）
try { rmSync(TEST_CFG, { force: true }); } catch { /* ignore */ }
try { rmSync(PANEL_LOG, { force: true }); } catch { /* ignore */ }
process.exit(fail ? 1 : 0);
