// tools/check_recognize_member.mjs —— 「提到不认识的群友名 → 先去记忆库找人」自测（离线，不联网）
//
// 爸爸 2026-10-15 的要求：别人提起一个我不认识/想不起来的人名时，我要**主动去翻自己的记忆库**
// （persona 档案 / 长期记忆 / 群聊历史）把这个人找出来，而不是张口就说"不认识"。
//
// 这个脚本守住四件事（任何一条挂了就 exit 1）：
//   ① 提示词（闲聊腿 + 干活腿）里**明确写了**这条规则，而且写清了用哪两个工具、查不到才允许说不认识；
//   ② 两个工具的名称/用法在提示词里能对上真实的工具（不是凭空编的工具名）；
//   ③ 群聊通道**真的能用**这两个工具（执行层白名单 groupToolNames 里有它们）——
//      只写提示词不给工具，她只会撞权限墙然后回"这个我做不了"，等于没升级；
//   ④ 两个工具的 description 里带了"认人"提示（模型是照 description 决定用不用工具的）。
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { buildPersonaCore, buildSystemPrompt } = await import(new URL('../src/prompt.js', import.meta.url).href);
const { GROUP_SAFE_TOOLS, groupToolNames, toolSchemas } = await import(new URL('../src/agent.js', import.meta.url).href);
const { loadConfig } = await import(new URL('../src/config.js', import.meta.url).href);

let pass = 0, fail = 0;
const ok = (c, label, extra = '') => {
  if (c) { pass++; console.log('  ✅ ' + label); }
  else { fail++; console.log('  ❌ ' + label + (extra ? '  → ' + extra : '')); }
};

const chat = buildPersonaCore({ mode: 'chat' });
const task = buildPersonaCore({ mode: 'task' });

console.log('== ① 规则写进了提示词（两种通道都要有）==');
for (const [name, text] of [['闲聊腿(chat)', chat], ['干活腿(task)', task]]) {
  ok(/没印象的人名/.test(text), `${name} 有"别人提起没印象的人名"这条`);
  ok(/qq_member_info/.test(text), `${name} 点明了第一步用 qq_member_info 按名字找人`);
  ok(/qq_history_search/.test(text), `${name} 点明了第二步用 qq_history_search 搜群聊记录`);
  ok(/绝不许张口就"不认识"/.test(text), `${name} 明确禁止"张口就说不认识"`);
  ok(/两个都查不到，才可以说实话/.test(text), `${name} 说了"确实查不到才允许说不认识"`);
  ok(/绝不许编/.test(text), `${name} 补了"查不到也不许编"（防她瞎猜身份）`);
}

console.log('\n== ② 提示词里写的工具名是真实存在的工具 ==');
const names = new Set(toolSchemas(loadConfig()).map((t) => t.function.name));
ok(names.has('qq_member_info'), 'qq_member_info 是真的工具');
ok(names.has('qq_history_search'), 'qq_history_search 是真的工具');

console.log('\n== ③ 群聊通道真的能用这两个工具（执行层白名单）==');
const allow = groupToolNames(loadConfig());
ok(GROUP_SAFE_TOOLS.has('qq_member_info'), 'GROUP_SAFE_TOOLS 里有 qq_member_info');
ok(GROUP_SAFE_TOOLS.has('qq_history_search'), 'GROUP_SAFE_TOOLS 里有 qq_history_search（本轮新加，默认就能用）');
ok(allow.has('qq_member_info') && allow.has('qq_history_search'), '群聊实际允许的工具集合里两个都在');

console.log('\n== ④ 工具说明里带了"认人"提示（模型照它决定用不用）==');
const byName = Object.fromEntries(toolSchemas(loadConfig()).map((t) => [t.function.name, t.function.description || '']));
ok(/没印象的人名/.test(byName.qq_member_info || ''), 'qq_member_info 说明里写了"别人提到没印象的人名先用它"');
ok(/按名字|名字或简称/.test(byName.qq_member_info || ''), 'qq_member_info 说明里写了 qq 栏可以写名字（模糊找人）');
ok(/想不起来的人名/.test(byName.qq_history_search || ''), 'qq_history_search 说明里写了"提到想不起来的人名时搜这个名字"');

console.log('\n== ⑤ 整份群聊系统提示词里也在（不是只写在 buildPersonaCore）==');
const gid = Object.keys(loadConfig().groups || {})[0] || 'test_group';
const sysp = buildSystemPrompt(gid);
ok(new RegExp('没印象的人名').test(sysp), `buildSystemPrompt(${gid}) 里带了这条规则`);
ok(/qq_member_info/.test(sysp) && /qq_history_search/.test(sysp), '整份系统提示词里两个工具都提到了');

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
