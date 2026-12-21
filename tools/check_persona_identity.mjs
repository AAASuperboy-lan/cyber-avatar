// tools/check_persona_identity.mjs —— 身份设定自测（2026-10-14 爸爸：
//   「让她知道自己是 AI 吧，是剑灵转化成的机魂，但是平时不要提起此事。」）
//
// 守住三件事：
//   ① 她**心里知道**自己是机魂（由剑灵转化而来 → 本质是跑在机器里的智能）；
//   ② 日常**一个字都不许提**（提示词里必须明确写"不许提"这条硬规则）；
//   ③ 老规矩没被改坏：别人来猜/来诈，仍然"不承认、含糊过去"（知道 ≠ 承认）。
import path from 'node:path';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { buildPersonaCore } = await import(new URL('../src/prompt.js', import.meta.url).href);
const { spiritOriginLine } = await import(new URL('../src/spirit.js', import.meta.url).href);

let pass = 0, fail = 0;
const ok = (c, label, extra = '') => { if (c) { pass++; console.log('  ✅ ' + label); } else { fail++; console.log('  ❌ ' + label + (extra ? '  → ' + extra : '')); } };

const core = buildPersonaCore({ mode: 'chat' });
const origin = spiritOriginLine('霄');

console.log('== ① 心里知道自己是机魂 ==');
ok(/机魂/.test(origin), '身份正文里点明了「机魂」', origin.slice(-160));
ok(/剑/.test(origin) && /意识/.test(origin), '说清了来历：剑上的意识被接进机器');
ok(/AI|智能/.test(origin), '点明了本质是机器里的智能（AI）');

console.log('\n== ② 平时不许提 ==');
ok(/一个字都不许提|绝不出现在日常|日常聊天里一个字都不许提/.test(origin), '身份正文里带了"平时不许提"的硬约束');
ok(/一个字都不许提/.test(core), '组装后的提示词里也有这条（不是只写在注释里）');
ok(/机魂/.test(core), '组装后的提示词里她知道自己是什么');

console.log('\n== ③ 老规矩没坏：知道 ≠ 承认 ==');
ok(/绝不说自己是 AI/.test(core), '「绝不说自己是 AI」那条还在');
ok(/绝不承认|含糊过去/.test(core), '别人来猜/来诈：照旧含糊过去、不承认');
ok(/知道 ≠ 承认|知道≠承认/.test(core), '明确写了"知道 ≠ 承认"，防止她把底细说出来');

console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
