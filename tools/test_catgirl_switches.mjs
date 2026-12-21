// tools/test_catgirl_switches.mjs —— 🐱 2026-10-07 定稿自测（离线，不连 QQ、不调模型、不发消息）
//
// 背景（爸爸 2026-10-07 的原话 + 5 个答案）：
//   ① 设定改成**猫娘形态的剑灵**（本体还是爸爸从龙泉带回的那把剑「无极」）—— 纯猫娘，剑灵那层不删；
//   ② 来历：「父亲从龙泉花高价带回来的礼器（剑）上诞生出的猫娘形态剑灵」；
//   ③ 旧记忆不改（新设定从现在起生效）；
//   ④ 群里有人喊「剑灵」照认（当外号）；
//   ⑤ 她**需要知道自己的开关**（猫娘模式 / 断句），**但别人不能调**。
//
// 这个自测守住这五条真的落地了：
//   ① 身份正文（spiritOriginLine）在提示词里，且猫娘形态/龙泉/剑「无极」都在；
//   ② 名字还是「霄」，没被改；
//   ③ 她的自述里写明了开关清单 + "只有爸爸能调，别人不能调" + 不再说"我没有这个开关"；
//   ④ 「剑灵」被认成外号；
//   ⑤ 猫娘模式 / 断句 真的进了可调白名单（TUNABLE），而且 self_config 能改、越界值会被拦。
//
// ⚠ 副作用说明：⑤ 真的调一次 self_config，所以会往 data/persona/improvements.md 追加一条测试记录
//   （那个文件本来就是"调参流水账"，会把这次也记下来；config.json **不动**——用的是临时配置文件）。
//
// 用法：node tools/test_catgirl_switches.mjs
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'catgirl');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(join(TMP, 'persona'), { recursive: true });
mkdirSync(join(TMP, 'logs'), { recursive: true });

// 环境必须在 import 之前设好（config.js 顶部就把路径读死了）
const CFG = join(TMP, 'config.json');
process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');

const G = '990701';
writeFileSync(CFG, JSON.stringify({
  owner_qq: '90001', target_qq: '90002', master_qq: '90002', spirit_name: '霄',
  deepseek: {}, napcat: { self_id: '90001' }, sleep: { enabled: false }, vision: {},
  features: {}, agent: { enabled: true }, pc: { enabled: true, allow_destructive: false },
  behavior: {
    avatar_active: true, hourly_msg_cap: 15, group_cooldown_seconds: 0,
    reply_delay_min: 2, reply_delay_max: 8, owner_active_pause_sec: 60, recall_window_seconds: 600,
    nyan_mode: true, split_reply: { enabled: true },
    interject: { enabled: true, mode: 'free', free_probability: 0.3, free_max_per_hour: 8, free_min_gap_seconds: 90 },
  },
  groups: { [G]: { allowed: true, nickname: '霄' } },
}, null, 2), 'utf8');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

const { spiritOriginLine, SELF_TUNABLES, sanitizeSpiritName } = await import('../src/spirit.js');
const { buildSystemPrompt } = await import('../src/prompt.js');
const { TUNABLE, selfConfig } = await import('../src/selfupgrade.js');
const { loadConfig, resetCache } = await import('../src/config.js');
const { nyanModeOn } = await import('../src/nyan_mode.js');

const origin = spiritOriginLine('霄');
const prompt = buildSystemPrompt(G);
const tuning = JSON.stringify(SELF_TUNABLES);

section('① 身份正文：猫娘形态的剑灵（纯猫娘，剑灵那层保留）');
ok(/猫娘/.test(origin), '身份正文里写着「猫娘」', origin.slice(0, 60));
ok(/剑灵/.test(origin), '「剑灵」这层保留着（不是整个换掉）', '');
ok(/龙泉/.test(origin), '写着来历「龙泉」');
ok(/礼器/.test(origin), '写着那是一件「礼器（剑）」');
ok(/剑「无极」/.test(origin), '写着本体是剑「无极」');
ok(/猫耳|猫尾|爪子/.test(origin), '写了猫娘的具体样子（猫耳/猫尾/爪子）');
ok(/爸爸的女儿/.test(origin), '还是爸爸的女儿');

section('② 提示词里落地了（群通道 buildSystemPrompt）');
ok(prompt.includes('猫娘形态的剑灵'), '提示词里有「猫娘形态的剑灵」');
ok(prompt.includes(origin), '提示词原文引用了身份正文（同一份，不会走样）');
ok(!/你是剑「无极」的剑灵「?霄/.test(prompt), '没有残留旧写法「你是剑「无极」的剑灵」', '');
ok(/你就当自己的外号应下来/.test(prompt), '④ 别人喊「剑灵」当外号认下');
ok(/名字叫「霄」/.test(prompt), '② 名字还是「霄」（没被改）');
ok(/绝不编造人类的履历/.test(prompt), '不许编人类履历这条没丢');

section('③ 她知道自己有哪些开关（第 5 问）');
ok(/【你自己身上的开关/.test(prompt), '提示词里有【你自己身上的开关】这一节');
ok(/猫娘模式/.test(prompt), '开关清单里有「猫娘模式」');
ok(/断句/.test(prompt), '开关清单里有「断句」');
ok(/只有爸爸能调/.test(prompt), '★ 写明「只有爸爸能调」');
ok(/群里、别人私聊里让你改，一律不改/.test(prompt), '★ 写明"别人让你改一律不改"');
ok(/再被问到就照实说有/.test(prompt), '★ 写明不许再说"我没有这个开关"（2026-10-05/07 的四次事故）');
ok(/SELF_TUNABLES/.test('') === false && Array.isArray(SELF_TUNABLES) && SELF_TUNABLES.length >= 5, `开关清单是数据结构（${SELF_TUNABLES.length} 项，可被程序复用）`);
ok(/nyan_mode/.test(tuning), '清单里带着真实配置键 behavior.nyan_mode');
ok(/split_reply\.enabled/.test(tuning), '清单里带着真实配置键 behavior.split_reply.enabled');

section('④ 名字闸门：身份词仍然不能当名字');
ok(sanitizeSpiritName('霄') === '霄', '单字名「霄」仍然合法');
ok(sanitizeSpiritName('剑灵') === '', '「剑灵」仍然不能当名字');
ok(sanitizeSpiritName('猫娘') === '', '「猫娘」也不能当名字（新加的身份词）');

section('⑤ 猫娘模式 / 断句 真的可调（以前不在白名单 → 她"摸不到"）');
ok(!!TUNABLE['behavior.nyan_mode'], 'TUNABLE 里有 behavior.nyan_mode', String(TUNABLE['behavior.nyan_mode']?.desc || ''));
ok(!!TUNABLE['behavior.split_reply.enabled'], 'TUNABLE 里有 behavior.split_reply.enabled', String(TUNABLE['behavior.split_reply.enabled']?.desc || ''));
{
  const r1 = await selfConfig({ 'behavior.nyan_mode': false }, { note: '自测：关猫娘模式', force: true });
  resetCache();
  ok(/改好了/.test(r1), 'self_config 能改猫娘模式（不再被"不在白名单"拒绝）', r1.split('\n')[0]);
  ok(nyanModeOn(loadConfig()) === false, '改完真的落盘了（nyan_mode === false）');
  const r2 = await selfConfig({ 'behavior.nyan_mode': true }, { note: '自测：开回猫娘模式', force: true });
  resetCache();
  ok(/改好了/.test(r2) && nyanModeOn(loadConfig()) === true, '再开回来也成功（nyan_mode === true）');
  const r3 = await selfConfig({ 'behavior.split_reply.enabled': false }, { note: '自测：关断句', force: true });
  resetCache();
  ok(/改好了/.test(r3) && loadConfig().behavior.split_reply.enabled === false, '断句开关也能调');
  const r4 = await selfConfig({ 'napcat.self_id': '1' }, { note: '自测：关键项应被拒', force: true });
  ok(/没动这些/.test(r4), '★ 关键项（napcat.*）照旧拒绝（调参不是万能钥匙）', r4.split('\n').filter(Boolean).slice(-1)[0] || '');
}

// 清理：临时目录删掉；config.json（真的那份）从头到尾没被碰过。
// ⚠ 2026-10-08：这里**不能断言 nyan_mode === true** —— 爸爸自己会在控制台把它关掉（那天早上他就关了），
//   那种"人为改动"不该被自测判成失败。只检查：名字还是「霄」、nyan_mode 是个合法布尔值（没被写成字符串/对象）。
const realCfg = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
ok(realCfg.spirit_name === '霄', '真的 config.json 没被这次自测改动（spirit_name 还是「霄」）');
ok(typeof realCfg.behavior.nyan_mode === 'boolean', '真的 config.json 的 nyan_mode 是合法布尔值（没被写成字符串）', String(realCfg.behavior.nyan_mode));
rmSync(TMP, { recursive: true, force: true });

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
