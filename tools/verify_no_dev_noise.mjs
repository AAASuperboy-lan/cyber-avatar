// 🔬 实测：新代码下跑一次「群规合规终审」，验证 data\dev\prompts.jsonl **一个字节都不变**
//   直接走 ai.js 的 callChat → postChat → recordPrompt 那条真路（跟剑灵运行时完全同一条代码路径），
//   只把网络出口（globalThis.fetch）换成假应答，**不联网**。
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const F = join(ROOT, 'data', 'dev', 'prompts.jsonl');
const snap = () => { const b = readFileSync(F); return { sha: createHash('sha256').update(b).digest('hex'), bytes: b.length, mtime: statSync(F).mtime.toLocaleTimeString('zh-CN', { hour12: false }), lines: b.toString('utf8').trim().split('\n').filter(Boolean).length }; };

const DEV = await import('../src/devtools.js');
// 🩸 第一次跑这个验证时踩了坑：开发者模式本来是**关的** → recordPrompt 第一行就 return 了，
//   "文件没变"是**开关关着**造成的，等于没验证到我的过滤规则。所以这里先明确打开，
//   跑完再**恢复原样**（记下原来的状态）。
const origState = DEV.readDevState();
DEV.writeDevState(true, 'verify-no-noise');
console.log('开发者模式：原状态 enabled=' + origState.enabled + ' → 临时打开（跑完恢复）');
console.log('prompts 路径 =', DEV.devPaths().prompts, '（真实路径，正是剑灵在写的那份）');
const before = snap();
console.log('跑之前 → sha256', before.sha.slice(0, 16), '| 字节', before.bytes, '| 条数', before.lines, '| mtime', before.mtime);

globalThis.fetch = async () => ({
  ok: true, status: 200,
  async text() { return ''; },
  async json() { return { choices: [{ message: { content: '{"ok": true, "reason": ""}' } }], usage: {} }; },
});
const { aiComplianceCheck } = await import('../src/rules.js');
const r1 = await aiComplianceCheck('这都什么水平', '【本群群规】不许骂人、不许阴阳怪气、不许人身攻击、不许刷屏、不许发广告。');
const r2 = await aiComplianceCheck('再跑一次，确认不是偶发', '【本群群规】不许刷屏。');
console.log('两次终审返回 =', JSON.stringify(r1), JSON.stringify(r2));

const after = snap();
console.log('跑之后 → sha256', after.sha.slice(0, 16), '| 字节', after.bytes, '| 条数', after.lines, '| mtime', after.mtime);
const same = before.sha === after.sha && before.bytes === after.bytes && before.lines === after.lines;
console.log(same ? '✅ 前后完全一致：内部判定**没有再往 prompts.jsonl 写任何东西**（噪音不再产生）'
  : '❌ 文件变了！需要继续查（差 ' + (after.bytes - before.bytes) + ' 字节 / ' + (after.lines - before.lines) + ' 行）');

// 顺带把"内部调用会不会被记"的判据再打一遍（人话版）
console.log('判据复述：短内部调用 →', DEV.isInternalShortCall({ label: '内部判定 · 群规合规终审', messages: [{ role: 'system', content: '你是群发言合规审查员。只输出 JSON。' }] }) ? '不记 ✔' : '会记 ✗');
console.log('        无 label 短调用 →', DEV.isInternalShortCall({ messages: [{ role: 'system', content: '你是群发言合规审查员。只输出 JSON。' }] }) ? '不记 ✔' : '会记 ✗');
console.log('        本体提示词     →', DEV.isInternalShortCall({ label: '群 9900000007 · 群聊完整提示词', messages: [{ role: 'system', content: 'x'.repeat(20000) }] }) ? '不记 ✗' : '照记 ✔');

// 恢复原来的开关状态（别人的开发者页不该被我这一跑改掉）
DEV.writeDevState(!!origState.enabled, origState.by || 'verify-no-noise');
console.log('开发者模式已恢复 →', DEV.devEnabled() ? '开' : '关', '（原状态：' + (origState.enabled ? '开' : '关') + '）');
