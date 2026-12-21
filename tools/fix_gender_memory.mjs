// 清掉"她觉得自己是男的"的错误记忆（2026-09-26 晚 事故）
// 事故：22:28 她连回两条「我是男的，这个不用反复问」→ 这两句被写进
//   ① data/persona/self_<群>.md（她自己的发言记忆）
//   ② data/agent_memory.json（Agent 通道的短期记忆）
// 不清掉的话，之后每次生成都会看到"我说过我是男的"，自我强化。
// 用法：node tools/fix_gender_memory.mjs          （dry-run，只列出来）
//       node tools/fix_gender_memory.mjs --write  （真的改，先备份 .bak-gender-<时间>）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const write = process.argv.includes('--write');
const { genderClaimViolation } = await import('../src/guard.js');

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
let changed = 0;

function backup(p) {
  const bak = p + '.bak-gender-' + stamp;
  fs.copyFileSync(p, bak);
  console.log('   备份 → ' + path.relative(ROOT, bak));
}

// ---- ① persona 下所有 md：删掉"自认男性"的行 ----
const persona = path.join(ROOT, 'data', 'persona');
const walk = (d) => {
  let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (!e.name.endsWith('.md')) continue;
    const lines = fs.readFileSync(p, 'utf8').split('\n');
    const bad = lines.map((l, i) => ({ l, i })).filter((x) => genderClaimViolation(x.l) && !/不要|不许|绝不|铁律/.test(x.l));
    if (!bad.length) continue;
    console.log(`\n📄 ${path.relative(ROOT, p)} —— 命中 ${bad.length} 行`);
    for (const b of bad) console.log('   ✂ ' + b.l.trim().slice(0, 140));
    if (write) {
      backup(p);
      const keep = lines.filter((l) => !(genderClaimViolation(l) && !/不要|不许|绝不|铁律/.test(l)));
      fs.writeFileSync(p, keep.join('\n'), 'utf8');
      console.log('   → 已删除这些行');
    }
    changed += bad.length;
  }
};
walk(persona);

// ---- ② agent_memory.json：递归清掉任何带"自认男性"的条目 ----
// 结构示例：{ groups: { <群号>: { tools:[{args,result}], says:[{text}] } } }
const amPath = path.join(ROOT, 'data', 'agent_memory.json');
if (fs.existsSync(amPath)) {
  const am = JSON.parse(fs.readFileSync(amPath, 'utf8'));
  let removed = 0;
  const scrub = (node) => {
    if (Array.isArray(node)) {
      const keep = [];
      for (const it of node) {
        const s = JSON.stringify(it) || '';
        if (genderClaimViolation(s)) {
          removed++;
          console.log('   ✂ agent_memory 条目: ' + (it.text || (it.args && String(it.args)) || s).slice(0, 130));
          continue;
        }
        keep.push(scrub(it));
      }
      return keep;
    }
    if (node && typeof node === 'object') {
      for (const k of Object.keys(node)) node[k] = scrub(node[k]);
    }
    return node;
  };
  scrub(am);
  if (removed) {
    console.log(`\n📄 data/agent_memory.json —— 命中 ${removed} 条`);
    if (write) { backup(amPath); fs.writeFileSync(amPath, JSON.stringify(am, null, 2), 'utf8'); console.log('   → 已删除'); }
    changed += removed;
  }
}

console.log(`\n合计命中 ${changed} 处` + (write ? '（已清理）' : '（dry-run：加 --write 才真的改）'));
