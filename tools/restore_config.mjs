// 从最新可用备份恢复 config.json（默认 dry-run，加 --write 才真的写）
// 用法：node tools/restore_config.mjs [--write] [--from <path>]
import fs from 'node:fs';
import path from 'node:path';

const proj = '<repo>';
const target = proj + '/config.json';
const write = process.argv.includes('--write');
const fromIdx = process.argv.indexOf('--from');
const explicit = fromIdx !== -1 ? process.argv[fromIdx + 1] : null;

function isValid(p) {
  try {
    const t = fs.readFileSync(p, 'utf8');
    if (!t.replace(/\s/g, '').length) return null;
    const j = JSON.parse(t);
    if (!j || typeof j !== 'object') return null;
    return { json: j, size: fs.statSync(p).size, mtime: fs.statSync(p).mtime };
  } catch { return null; }
}

const cands = [];
if (explicit) cands.push(explicit);
else {
  const roots = [proj + '/data/tmp', proj + '/data'];
  const walk = (d, depth) => {
    if (depth > 4) return;
    let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (/^config.*\.json$/i.test(e.name)) cands.push(p);
    }
  };
  for (const r of roots) walk(r, 0);
}

const scored = [];
for (const c of cands) {
  const v = isValid(c);
  if (!v) continue;
  const j = v.json;
  // 打分：必备字段齐全 + 含最近功能段（vision/dm_whitelist） + 群列表干净
  let score = 0;
  for (const k of ['owner_qq', 'master_qq', 'target_qq', 'napcat', 'deepseek', 'behavior', 'agent', 'sleep', 'groups', 'pc', 'vision']) if (j[k]) score += 2;
  if (j.vision && j.vision.api_key) score += 3;   // 2026-10-13：doubao 段已删，改看 vision 有没有配 key
  if (j.dm_whitelist) score += 3;
  if (j.pc?.default_printer === 'Brother DCP-T425W Printer (副本 2)') score += 2;
  if (String(j.owner_secret || '') === '') score += 1;
  const gs = Object.keys(j.groups || {});
  if (gs.every((g) => !/^9990/.test(g))) score += 3; // 测试群不要
  scored.push({ p: c, score, v, groups: gs.length });
}
scored.sort((a, b) => (b.score - a.score) || (a.v.mtime < b.v.mtime ? 1 : -1));
console.log('候选（按得分/时间排序）：');
for (const s of scored) console.log(`  score=${String(s.score).padStart(2)}  ${s.v.mtime.toLocaleString('sv')}  ${String(s.v.size).padStart(7)}B  groups=${s.groups}  ${s.p.replace(proj + '/', '')}`);

if (!scored.length) { console.log('❌ 没找到可用备份'); process.exit(2); }
const best = scored[0];
console.log('\n最佳来源：' + best.p.replace(proj + '/', '') + '（score=' + best.score + '）');
console.log('  owner_qq=' + best.v.json.owner_qq + '  master_qq=' + best.v.json.master_qq + '  spirit_name=' + best.v.json.spirit_name);
console.log('  groups=' + Object.keys(best.v.json.groups).join(','));

if (!write) { console.log('\n（dry-run，加 --write 才写回 config.json）'); process.exit(0); }

const bad = target;
if (fs.existsSync(bad)) {
  const bak = target + '.zeroed-' + new Date().toISOString().replace(/[:.]/g, '-');
  fs.copyFileSync(bad, bak);
  console.log('\n坏文件已备份 → ' + bak.replace(proj + '/', ''));
}
fs.writeFileSync(target, JSON.stringify(best.v.json, null, 2), 'utf8');
const fd = fs.openSync(target, 'r+'); fs.fsyncSync(fd); fs.closeSync(fd);
console.log('✅ 已恢复 config.json（' + fs.statSync(target).size + 'B），来源 ' + best.p.replace(proj + '/', ''));
