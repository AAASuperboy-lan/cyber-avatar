// 冒烟自测：把 src/ 下所有模块都 import 一遍（不启动机器人、不连 NapCat），
// 并检查工具表能被 JSON 序列化（DeepSeek tools 请求体要求）。
// 跑法：node tools/smoke_imports.mjs
const mods = [
  'config.js', 'utils.js', 'ai.js', 'panel.js', 'memory.js', 'rules.js', 'guard.js', 'spirit.js',
  'prompt.js', 'onebot.js', 'qq_actions.js', 'pc_tools.js', 'agent_memory.js', 'agent.js',
  'coding_agent.js', 'selfupgrade.js', 'sleep.js', 'mock.js', 'panel_server.js', 'bot.js',
  'cleanup.js',
  // 🗣 她自己的发言长期记忆（跨天）/ 🪟 静默启动（爸爸 2026-09-26）
  'self_memory.js', 'hidden_launch.js',
];
let bad = 0;
for (const m of mods) {
  try {
    const mod = await import(`../src/${m}`);
    const n = Object.keys(mod).length;
    console.log(`✔ ${m}（导出 ${n} 个）`);
  } catch (e) {
    bad++;
    console.log(`✘ ${m} → ${e.message}`);
  }
}

const { toolSchemas, normalizeToolArgs } = await import('../src/agent.js');
const { loadConfig } = await import('../src/config.js');
const cfg = loadConfig();
const tools = toolSchemas(cfg);
console.log(`\n工具总数：${tools.length}`);
try {
  const s = JSON.stringify({ model: 'x', messages: [{ role: 'user', content: 'hi' }], tools, tool_choice: 'auto' });
  console.log(`✔ tools 可 JSON 序列化（${s.length} 字符）`);
  if (!s.includes('qq_send_file')) { bad++; console.log('✘ 序列化结果里没有 qq_send_file'); }
  // 🖼 看图工具必须挂在工具表里（爸爸 2026-09-25：先上 OCR + 预留视觉 API 口子）
  if (!s.includes('image_recognize')) { bad++; console.log('✘ 序列化结果里没有 image_recognize'); }
} catch (e) { bad++; console.log(`✘ tools 序列化失败：${e.message}`); }

// 每个工具的 schema 都得有 name/description/parameters
for (const t of tools) {
  const f = t.function || {};
  if (!f.name || !f.description || !f.parameters) { bad++; console.log(`✘ schema 不完整：${f.name || '(无名)'}`); }
}

console.log('\n别名归一化抽查：');
console.log('  ', JSON.stringify(normalizeToolArgs('qq_send_file', { file: 'C:\\x.txt', group: '123456789', 文件名: 'y.txt' })));
console.log('  ', JSON.stringify(normalizeToolArgs('qq_send_image', { 图片: 'C:\\p.png', 群号: '123456789' })));

console.log(bad ? `\n有 ${bad} 处问题 ✘` : '\n全部通过 ✔');
process.exit(bad ? 1 : 0);
