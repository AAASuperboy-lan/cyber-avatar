// 离线自测：看图（视觉）—— 纯函数 + 工具权限 + "桌面豆包那条线确实删干净了"
//
// 2026-10-13 爸爸："识图现在应该不是走豆包吧，如果不是这条线，就把这条线删干净"
//   → 本测试除了功能，还**专门盯住**"桌面豆包（CDP）那条线不许回来"：
//       · src/doubao.js 不存在了
//       · src/vision.js 不导出任何 doubao* 的东西
//       · config.json 里没有 doubao 块
//       · 源码里没有 second cfg.doubao 读法
//
// ⚠ 隔离真数据（沿用老 test_doubao 的教训）：config.js / memory.js 在模块加载时就把路径定死了，
//   所以必须**先**设环境变量，再动态 import 任何 src 模块。
import { mkdirSync, rmSync, existsSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'vision');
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

console.log('== ① 桌面豆包那条线：确认已删干净 ==');
ok(!existsSync(join(ROOT, 'src', 'doubao.js')), 'src/doubao.js 已删除');
const vis = await import('../src/vision.js');
const exported = Object.keys(vis);
ok(!exported.some((k) => /doubao/i.test(k)), `vision.js 没有 doubao* 导出（导出：${exported.join(', ')}）`, exported.join(','));
ok(typeof vis.readImageText === 'function' && typeof vis.visionRoute === 'function', 'vision.js 提供 readImageText / visionRoute');
const cfgJson = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
ok(!('doubao' in cfgJson), 'config.json 里没有 doubao 块');
ok(cfgJson.vision && cfgJson.vision.skip_game_images !== undefined, '游戏图跳过已挪进 config.vision.skip_game_images');
const srcDoubaoHits = readdirSync(join(ROOT, 'src')).filter((f) => f.endsWith('.js'))
  .filter((f) => /doubao/i.test(readFileSync(join(ROOT, 'src', f), 'utf8')) && f !== 'agent.js')
  .filter((f) => f !== 'vision.js' && f !== 'agent.js');   // vision.js 只在注释里提"已删除"；agent.js 只留旧工具名别名
ok(srcDoubaoHits.length === 0, `除注释/别名外，src 里没有 doubao 痕迹（命中：${srcDoubaoHits.join(', ') || '无'}）`);
const agentSrc = readFileSync(join(ROOT, 'src', 'agent.js'), 'utf8');
ok(agentSrc.includes("case 'doubao_read_image'"), '旧工具名 doubao_read_image 仍作为别名被接受（历史兼容）');
ok(!/cfg\.doubao/.test(agentSrc), 'agent.js 不再读 cfg.doubao');

console.log('== ② 工具权限 ==');
const { toolSchemas, groupToolNames, execTool } = await import('../src/agent.js');
const all = toolSchemas({}).map((t) => t.function.name);
ok(all.includes('vision_read_image'), '主人通道有 vision_read_image 工具');
ok(all.includes('doubao_read_image') === false, '工具表里不再有 doubao_read_image（只在 case 里兼容）');
ok(![...groupToolNames({})].includes('vision_read_image'), '★ 群聊白名单里没有它（群友不能拿它去看图）');

console.log('== ③ 有视觉 API key → 走 API ==');
const { mkdtempSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const imgDir = mkdtempSync(join(tmpdir(), 'vistest-'));
const imgPath = join(imgDir, 'tiny.png');
writeFileSync(imgPath, Buffer.from('89504e470d0a1a0a', 'hex'));   // 只当二进制用，不真解码
let seen = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opt = {}) => {
  seen = { url: String(url), headers: opt.headers || {}, body: (() => { try { return JSON.parse(String(opt.body || '{}')); } catch { return {}; } })() };
  return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: '【API 路】图里写着：测试' } }] }) };
};
try {
  const apiCfg = { vision: { enabled: true, mode: 'vl', base_url: 'https://api.deepseek.com', api_key: 'test-key', model: 'deepseek-chat', timeout_ms: 8000 } };
  const r = await vis.readImageText(imgPath, '图里写了什么？', { cfg: apiCfg });
  ok(r.ok && r.via === 'api', `走的是 API 路（via=${r.via}）`);
  ok(/【API 路】/.test(r.text), 'API 返回的文字拿到了');
  ok(/\/chat\/completions$/.test(seen.url), `打的是 …/chat/completions：${seen.url}`);
  ok(String(seen.headers.Authorization) === 'Bearer test-key', '带上了 Bearer key');
  ok(seen.body.model === 'deepseek-chat', 'body 里是配置的模型名');
  const parts = seen.body?.messages?.[0]?.content || [];
  ok(Array.isArray(parts) && parts.some((p) => p.type === 'text' && /图里写了什么/.test(p.text)), '问题以 text 段发过去');
  ok(parts.some((p) => p.type === 'image_url' && /^data:image\/png;base64,/.test(p.image_url?.url || '')), '★ 图片以 base64 data URI 发过去');

  console.log('== ④ 没配 key → 不发 API，退到本机 OCR（不再有桌面豆包这条路）==');
  seen = null;
  const noKeyCfg = { vision: { enabled: true, mode: 'auto', base_url: '', api_key: '', model: '' } };
  const r2 = await vis.readImageText(imgPath, '', { cfg: noKeyCfg });
  ok(r2.via === 'ocr', `没配 key → 走本机 OCR（via=${r2.via}）`);
  ok(seen === null, '★ 没配 key 时一个 API 请求都没发');
  ok(vis.visionRoute(noKeyCfg).via === 'ocr', 'visionRoute 也报 ocr');
  ok(vis.visionRoute(apiCfg).via === 'api' && vis.visionRoute(apiCfg).model === 'deepseek-chat', 'visionRoute 报 api + 模型名');
  const r3 = await vis.readImageText(join(imgDir, '不存在.png'), '', { cfg: apiCfg });
  ok(!r3.ok && /没有这个文件/.test(r3.error), '不存在的图 → 明确报"没有这个文件"');
} finally {
  globalThis.fetch = realFetch;
}

console.log('== ⑤ 🎮 游戏图直接跳过 ==');
const { looksLikeGameText, skipGameImagesOn, gameKeywords, DEFAULT_GAME_KEYWORDS } = vis;
const gameLines = [
  '这把吃鸡了兄弟们', '原神十连出金了！', '有人上号吗，开黑了', '崩铁深渊满星截图',
  '看看我的战绩', '这皮肤真好看', '三角洲行动新赛季', '排位掉到黄金了 😭', 'MC建了个大城堡',
  '打boss掉装备了', 'switch上玩的塞尔达', 'steam夏促买了仨',
];
for (const t of gameLines) ok(looksLikeGameText(t).game, `判为游戏：${t}`);
const normalLines = [
  '这是我今天写的文档截图', '这图里写了什么？', '会议纪要的截图', '帮我看看这个报错',
  '菜市场买的菜', '这道题的解法', '今晚吃什么', '绩效表出来了', '考试成绩单',
];
for (const t of normalLines) ok(!looksLikeGameText(t).game, `不误判：${t}`);
ok(!looksLikeGameText('cmcc 的信号不好').game, '英文缩写不误伤（cmcc 里没有 mc）');
ok(looksLikeGameText('玩 cs2 呢').game, '英文缩写仍能命中（cs2）');
ok(gameKeywords().length > 60, `默认词表有 ${gameKeywords().length} 个词`);
ok(DEFAULT_GAME_KEYWORDS.includes('原神') && DEFAULT_GAME_KEYWORDS.includes('抽卡'), '默认表里有原神/抽卡');
ok(looksLikeGameText('玩原神', { vision: { game_keywords: ['斗地主'] } }).game === false, 'config.vision.game_keywords 给了词表 → 用配置的（原神不再算）');
ok(looksLikeGameText('斗地主三缺一', { vision: { game_keywords: ['斗地主'] } }).game === true, 'config.vision 词表生效（斗地主算）');
ok(skipGameImagesOn({ vision: { skip_game_images: false } }) === false, 'vision.skip_game_images=false 能整体关掉');
ok(skipGameImagesOn({}) === true && skipGameImagesOn({ vision: {} }) === true, '默认是开着的');

console.log('== ⑥ 工具层：游戏图 → 直接跳过、不去看图 ==');
{
  const cfgPath = join(TMP, 'cfg.json');
  const cfgFixture = { vision: { enabled: true, skip_game_images: true }, napcat: {} };
  writeFileSync(cfgPath, JSON.stringify(cfgFixture), 'utf8');
  process.env.CYBER_AVATAR_CONFIG = cfgPath;
  const mem = await import('../src/memory.js');
  const GM = '999000334';
  mem.recordGroupMessage(GM, { uid: '10001', name: '群友甲', text: '有人开黑吗', self: false, ai: false, mid: 'g1' });
  mem.recordGroupMessage(GM, { uid: '10001', name: '群友甲', text: '[图片]', self: false, ai: false, mid: 'g2' });
  const ctx = { bot: {}, cfg: cfgFixture, gid: GM, nick: '霄', who: 'master', evt: {} };
  const out = String(await execTool('vision_read_image', { group_id: GM }, ctx));
  console.log('  → ' + out.replace(/\n/g, ' | ').slice(0, 160));
  ok(/游戏图/.test(out) && /跳过/.test(out), '判成游戏图 → 明确说跳过了');
  ok(!/看完这张图|视觉 API/.test(out), '没有真的去看（没调 API）');
  const out2 = String(await execTool('doubao_read_image', { group_id: GM }, ctx));
  ok(out2 === out, '★ 旧名字 doubao_read_image 作为别名，行为完全一样');
  const offCfg = { vision: { enabled: false }, napcat: {} };
  const out3 = String(await execTool('vision_read_image', { group_id: GM }, { ...ctx, cfg: offCfg }));
  ok(/关掉了/.test(out3), 'vision.enabled=false → 明确说"看图被主人关掉了"');
  ok(!existsSync(join(ROOT, 'data', 'logs', GM + '.jsonl')), '★ 没有往真 data/logs 里写假群日志');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
