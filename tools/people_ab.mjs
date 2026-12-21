// 「群友记忆到底有没有用」的**对照实验**（爸爸 2026-10-01 问的）
//
// 同一个群、同一句群友发言、同一份真提示词，只做一件事：
//   A 组：提示词里**带着**【群友记忆】那一段（她平时真实看到的样子）
//   B 组：把【群友记忆】那一段**抽掉**（假装她没有这份记忆）
// 两次都用**真模型**（DeepSeek），看回话有没有差别 —— 差别就是这段记忆的作用。
// 全程只调模型、不发任何 QQ 消息。
// 用法：node tools/people_ab.mjs [群号] [发言的QQ] [他说的话]
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GID = process.argv[2] || '100000002';
const WHO = process.argv[3] || '1726845332';
const SAY = process.argv[4] || '@女儿 我这台机器还有救吗，要不要换';

const { loadConfig, resetCache } = await import('../src/config.js');
const { buildSystemPrompt } = await import('../src/prompt.js');
const { readMember } = await import('../src/memory_store.js');
const { callChat } = await import('../src/ai.js');
resetCache();

const cfg = loadConfig();
const gname = (cfg.groups && cfg.groups[GID] && (cfg.groups[GID].name || '')) || '';
const me = readMember(GID, WHO);
console.log(`群 ${GID}${gname ? `（${gname}）` : ''}｜发言者 ${me.name || WHO}(${WHO})`);
console.log('他档案里存着的要点（磁盘上的原始内容）：');
for (const e of me.entries.slice(-8)) console.log(`  · ${e.text}`);

const full = buildSystemPrompt(GID);
const seg = (full.match(/【群友记忆】[\s\S]*?(?=\n【|\n*$)/) || [''])[0];
console.log(`\n提示词里的【群友记忆】那一段（${seg.split('\n').length - 1} 行）：`);
for (const l of seg.trim().split('\n').slice(0, 12)) console.log('  ' + l);
const noMem = full.replace(seg, '【群友记忆】（今天没有这份小抄）');

const userMsg = `群里刚才的对话：\n${me.name || WHO}：${SAY}\n\n`
  + '请以「女儿」的身份，接一句（像群里随口搭话，一到两句，短一点，别问好别总结）。';

async function ask(prompt, label) {
  try {
    const out = await callChat([
      { role: 'system', content: prompt },
      { role: 'user', content: userMsg },
    ], { maxTokens: 220, temperature: 0.9 });
    console.log(`\n【${label}】${out.replace(/\s+/g, ' ').trim()}`);
    return out;
  } catch (e) {
    console.log(`\n【${label}】调用失败：${e.message}`);
    return '';
  }
}

// 同一个问题各问两次（模型有随机性，两次都看才不冤）
console.log('\n===== A 组：带【群友记忆】（她真实看到的样子）=====');
const a1 = await ask(full, 'A-1');
const a2 = await ask(full, 'A-2');
console.log('\n===== B 组：抽掉【群友记忆】 =====');
const b1 = await ask(noMem, 'B-1');
const b2 = await ask(noMem, 'B-2');

// 简单判据：回复里有没有"档案里出现过的词"（2-gram 命中就算，只当粗略指示，真正判断看上面的原话）
const strip = (s) => String(s).replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, '');
function grams(text, n = 2) {
  const s = strip(text);
  const out = new Set();
  for (let i = 0; i + n <= s.length; i++) out.add(s.slice(i, i + n));
  return out;
}
// 把"档案里所有要点"揉成一个集合，减去"这句话本身也有的词"（那样命中不算她的功劳）
const sayG = new Set([...grams(SAY), ...grams(me.name || '')]);
const memG = new Set();
for (const e of me.entries) for (const g of grams(e.text)) if (!sayG.has(g)) memG.add(g);
function hits(txt) {
  const g = grams(txt);
  return [...g].filter((x) => memG.has(x));
}
console.log('\n===== 自动对照（回复里出现了多少"只可能来自档案"的词）=====');
const h1 = hits(a1), h2 = hits(a2), h3 = hits(b1), h4 = hits(b2);
console.log(`A 组（带记忆）：${h1.length} / ${h2.length} 个词 —— ${h1.join('、')} ｜ ${h2.join('、')}`);
console.log(`B 组（无记忆）：${h3.length} / ${h4.length} 个词 —— ${h3.join('、')} ｜ ${h4.join('、')}`);
console.log('（A 明显多于 B = 这段记忆真的进了她的嘴；数字只是粗略指示，看上面原话更准。）');
