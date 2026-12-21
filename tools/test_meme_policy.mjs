// 验玩梗新规矩：① 分类认得准 ② 渲染时游戏梗被分到"了解即可" ③ 提示词里有那条分寸
import { classifySlang, addSlang, renderSlangBlock, readSlang } from '../src/slang.js';
import { buildSystemPrompt } from '../src/prompt.js';

const GID = '999000222';
const results = [];
const ok = (n, p, d = '') => { results.push(p); console.log((p ? '✅ ' : '❌ ') + n + (d ? ' ｜ ' + d : '')); };

// ① 分类
ok('「牢玩家」判成游戏梗', classifySlang({ term: '牢玩家', meaning: '游戏里被困住的玩家', source: '英雄联盟群' }) === 'game');
ok('「开黑」判成游戏梗', classifySlang({ term: '开黑', meaning: '一起打游戏' }) === 'game');
ok('「猫猫头」不是游戏梗', classifySlang({ term: '猫猫头', meaning: '可爱的猫头表情' }) === 'other');
ok('「班味」不是游戏梗', classifySlang({ term: '班味', meaning: '上班上出的一股疲惫味' }) === 'other');

// ② 渲染分块（先塞两条进这个测试群）
try {
  const before = readSlang(GID);
  addSlang(GID, { term: '开黑', meaning: '一起打游戏', source: '测试' });
  addSlang(GID, { term: '猫猫头', meaning: '可爱的猫头表情', source: '测试' });
  const block = String(renderSlangBlock(GID, '开黑 猫猫头', { n: 6 }) || '');
  ok('渲染里有「别主动拿来抛」的提示', block.includes('别主动拿来抛'), block.slice(0, 80).replace(/\n/g, ' '));
  ok('游戏梗被单独拎出来', block.includes('游戏梗') && block.includes('开黑'));
  // 清理测试条目（把该群 slang 恢复成原样）
  const fs = await import('node:fs');
  const p = await import('../src/slang.js').then((m) => m.slangFilePath(GID)).catch(() => null);
  if (p) fs.writeFileSync(p, JSON.stringify(before, null, 2) + '\n', 'utf8');
} catch (e) { ok('渲染检查', false, e.message); }

// ③ 提示词
const text = String(buildSystemPrompt('999000222', {}) || '');
ok('提示词有玩梗分寸', text.includes('游戏梗了解就行'), text.includes('不许拿它当自己的梗') ? '含"不许当自己的梗"' : '');

const pass = results.filter(Boolean).length;
console.log(`\n=== ${pass}/${results.length} 通过 ===`);
process.exit(pass === results.length ? 0 : 1);
