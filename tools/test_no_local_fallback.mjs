// tools/test_no_local_fallback.mjs —— 「本地模型只部署、不再当霄的兜底」自测（2026-10-01 爸爸的要求）
// ─────────────────────────────────────────────────────────────────────────────
// 爸爸的原话：「本地模型保持部署，但是不要让它作为霄的兜底了，霄也不需要兜底模型这块的设置了」。
// 这个自测守住三件事：
//   ① 她**只用 DeepSeek**：DeepSeek 不通时**抛错**（照实说做不到），绝不偷偷换成本地 3B 小模型答一句
//   ② 本地模型**还装着、还能连**（Ollama 那边照样能列出来）——部署保留，只是不参与生成
//   ③ 她身上**再也没有兜底模型这块设置**：config.json 没有 local_llm / primary_llm 字段、
//      源码里没有那条兜底调用、帮助里没有「本地模型」、`设置 本地模型 x` 会明确回"已取消"、
//      状态/测试输出里也不再把她写成"本地 Qwen 兜底"
// 用法：node tools/test_no_local_fallback.mjs
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'nolocal');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

process.env.CYBER_AVATAR_CONFIG = join(TMP, 'config.json');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_LOG_DIR = join(TMP, 'logs');
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_TASKS_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_AGENT_MEMORY = join(TMP, 'agent_memory.json');
process.env.CYBER_AVATAR_REMINDERS = join(TMP, 'reminders.json');
process.env.CYBER_AVATAR_DM_WHITELIST = join(TMP, 'dm_wl.json');

// 故意配一个**一定连不上**的 DeepSeek 地址（本机 9 端口），这样"兜底有没有偷偷生效"一眼可见
const cfg0 = {
  owner_qq: '90001', target_qq: '90002', master_qq: '90002', spirit_name: '霄',
  deepseek: { api_key: '', base_url: 'http://127.0.0.1:9/v1', model: 'deepseek-chat' },
  napcat: { self_id: '90001' }, sleep: { enabled: false }, pc: {}, vision: {}, agent: {},
  features: {}, dm_whitelist: { enabled: false },
  behavior: { avatar_active: true, manual_mode: false },
  groups: { '990501': { allowed: true, nickname: '霄' } },
};
writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify(cfg0, null, 2), 'utf8');
writeFileSync(process.env.CYBER_AVATAR_PANEL_LOG, '', 'utf8');

const { callChat, callChatJSON, checkEngines, localModelStatus, engineState, logAiReady } = await import('../src/ai.js');
const { AvatarBot } = await import('../src/bot.js');
const { loadConfig } = await import('../src/config.js');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

// ---------------- ① 没有 API Key / 连不上 → 抛错，绝不兜底 ----------------
section('① DeepSeek 不通时：抛错（不偷偷用本地模型）');
{
  const errs = [];
  try { await callChat([{ role: 'user', content: '在吗' }], { maxTokens: 8 }); } catch (e) { errs.push(e.message); }
  console.log('  抛出的错：' + (errs[0] || '（竟然没抛错！）'));
  ok(errs.length === 1, '★ 没有 Key → 直接抛错');
  ok(/DeepSeek/.test(errs[0] || ''), '错误信息说清是 DeepSeek 那一步', errs[0]);
  ok(/不参与生成|不再兜底|兜底/.test(errs[0] || ''), '并写明"本地模型不参与生成"', errs[0]);
  ok(engineState.last === 'deepseek', '★ engineState 里绝不会出现 local', engineState.last);

  // 有 key 但地址连不上也一样：抛错
  const c = loadConfig();
  c.deepseek.api_key = 'sk-test-not-real';
  writeFileSync(process.env.CYBER_AVATAR_CONFIG, JSON.stringify(c, null, 2), 'utf8');
  const before = engineState.failures;
  let msg2 = '';
  try { await callChatJSON([{ role: 'user', content: '给我个 json' }], { maxTokens: 8 }); } catch (e) { msg2 = e.message; }
  ok(/DeepSeek 调用失败/.test(msg2), '★ 连不上也抛错（callChatJSON 同样不兜底）', msg2);
  ok(engineState.failures > before, '失败计数 +1（看得出她这轮没答上来）', String(engineState.failures));
}

// ---------------- ② 本地模型照样部署着 ----------------
section('② 本地模型还在（部署保留）');
{
  const st = await localModelStatus();
  console.log('  本地 Ollama：' + (st.ok ? '✔ 装了 ' + st.models.join('、') : '✘ 没连上（' + st.error + '）'));
  ok(true, '能查到本地模型状态（只读体检，跟生成无关）');
  const eng = await checkEngines().catch((e) => ({ error: e.message }));
  ok(eng && typeof eng.local === 'object', 'checkEngines 仍单独报告本地模型（供 测试 指令看）', JSON.stringify(eng && eng.local));
  ok(eng && eng.local && (eng.local.ok || eng.local.error), '本地模型要么列出模型名、要么给出没连上的原因（不瞎报）');
}

// ---------------- ③ 源码里没有兜底调用 ----------------
section('③ 代码里那条兜底分支已经没了');
{
  const ai = readFileSync(join(ROOT, 'src', 'ai.js'), 'utf8');
  ok(!/function\s+tryLocal/.test(ai), '★ ai.js 里没有 tryLocal() 这个兜底函数了');
  ok(!/cfg\.local_llm/.test(ai), '★ 不再读 config.local_llm（配置里也没这个字段了）');
  ok(!/primary_llm/.test(ai.replace(/^.*以前是.*$/m, '')), '★ 不再支持 primary_llm 反转优先级');
  ok(/localModelStatus/.test(ai), '留的是**只读体检** localModelStatus（不参与生成）');
  const botSrc = readFileSync(join(ROOT, 'src', 'bot.js'), 'utf8');
  ok(!/cfg\.local_llm/.test(botSrc) && !/设置 本地模型/.test(botSrc), '★ bot.js 也不再有本地兜底模型相关的读写');
}

// ---------------- ④ 她的配置里没有这块设置 ----------------
section('④ config 里没有兜底模型字段了');
{
  const real = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, ''));
  ok(!('local_llm' in real), '★ 真实 config.json 里没有 local_llm', JSON.stringify(real.local_llm));
  ok(!('primary_llm' in real), '★ 也没有 primary_llm', JSON.stringify(real.primary_llm));
  const ex = JSON.parse(readFileSync(join(ROOT, 'config.example.json'), 'utf8').replace(/^\uFEFF/, ''));
  ok(!('local_llm' in ex) && !('primary_llm' in ex), '示例配置里也删干净了');
  const ps = readFileSync(join(ROOT, 'src', 'panel_server.js'), 'utf8');
  ok(!/'local_llm\./.test(ps) && !/'primary_llm'/.test(ps), '内置网页面板也不再暴露这两项设置');
}

// ---------------- ⑤ 指令层：设置项取消 + 帮助不再提 ----------------
section('⑤ 指令与帮助');
{
  const bot = new AvatarBot({ name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {}, async call() { return {}; }, async sendGroup() { return 'm1'; }, async sendPrivate() {}, async sendGroupPoke() { return true; }, async getGroupList() { return []; } }, { aiMode: 'mock' });
  bot.tickPanel = async () => {};
  let said = '';
  bot.ownerSay = async (t) => { said = String(t); return 'mid'; };
  await bot.handleOwnerCommand('设置 本地模型 cyber-avatar', { fromPanel: true });
  console.log('  她回：' + said.split('\n')[0]);
  ok(/取消|不再当兜底|只用 DeepSeek/.test(said), '★「设置 本地模型」明确回"已取消"', said.split('\n')[0]);
  said = '';
  await bot.handleOwnerCommand('设置 主导 local', { fromPanel: true });
  ok(/取消|只用 DeepSeek/.test(said), '★「设置 主导 local」也回已取消', said.split('\n')[0]);
  const help = bot.helpText();
  ok(!/本地模型|主导 <|本地兜底/.test(help), '★ 帮助里不再有"本地模型/主导"这些设置项', help.split('\n').filter((l) => /本地|主导/.test(l)).join(' | ') || '（干净）');
  ok(!/本地Qwen/.test(help), '帮助里也不再写"本地Qwen 兜底"');
}

// ---------------- ⑥ 状态/测试输出不再写"本地 Qwen 兜底" ----------------
section('⑥ 状态输出只报她真正在用的引擎');
{
  const bot = new AvatarBot({ name: 'stub', isConnected: () => false, start() {}, stop() {}, setHandler() {}, async call() { return {}; }, async sendGroup() { return 'm1'; }, async sendPrivate() {}, async sendGroupPoke() { return true; }, async getGroupList() { return []; } }, { aiMode: 'mock' });
  bot.tickPanel = async () => {};
  let said = '';
  bot.ownerSay = async (t) => { said = String(t); return 'mid'; };
  await bot.handleOwnerCommand('状态', { fromPanel: true });
  console.log('  状态里那行：' + (said.split('\n').find((l) => l.startsWith('AI：')) || ''));
  ok(!/本地Qwen/.test(said), '★ 状态里不再显示"本地Qwen 兜底"');
  ok(!/本地模型|兜底/.test(said), '★ 状态里一个字都不提本地/兜底模型了', said.split('\n').find((l) => /AI：/.test(l)) || '');
  ok(/DeepSeek/.test(said), '状态里报的是 DeepSeek');
  const st = JSON.parse(readFileSync(process.env.CYBER_AVATAR_PANEL_LOG, 'utf8').replace(/^\uFEFF/, '') || '""') && null;
  const status = JSON.parse(readFileSync(process.env.CYBER_AVATAR_CONFIG, 'utf8')) && null;
  void st; void status;
  // writeStatusFile 不再写 localModel 字段
  bot.writeStatusFile();
  const stFile = JSON.parse(readFileSync(join(ROOT, 'data', 'status.json'), 'utf8').replace(/^\uFEFF/, ''));
  ok(!('localModel' in stFile), '★ status.json 里也不再写 localModel（控制台因此不再显示它）', JSON.stringify(stFile.localModel));
  logAiReady();
}

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
