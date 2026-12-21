// 戳一戳体检：面板日志里的戳事件/失败 + 各群的 poke_state + 代码入口
import fs from 'node:fs';
import path from 'node:path';

const proj = '<repo>';
const log = path.join(proj, 'data', 'panel_log.txt');

const lines = fs.readFileSync(log, 'utf8').split('\n');
const hits = lines.map((l, i) => ({ l, i })).filter((x) => /戳|poke|Poke/.test(x.l));
console.log(`面板日志共 ${lines.length} 行，含"戳/poke"的 ${hits.length} 行。最后 40 行：\n`);
for (const h of hits.slice(-40)) console.log('  ' + h.l.trim().slice(0, 180));

console.log('\n== 含"失败/错误/error"的戳相关行 ==');
for (const h of hits.filter((x) => /失败|错误|error|exception|不支持|retcode/.test(x.l)).slice(-20)) console.log('  ' + h.l.trim().slice(0, 200));

console.log('\n== config.json 里各群的 poke 相关状态 ==');
const cfg = JSON.parse(fs.readFileSync(path.join(proj, 'config.json'), 'utf8'));
for (const [gid, g] of Object.entries(cfg.groups || {})) {
  const keys = Object.keys(g).filter((k) => /poke/i.test(k));
  if (keys.length) console.log(`  群 ${gid}（${g.nickname || ''} allowed=${g.allowed}）: ` + keys.map((k) => `${k}=${JSON.stringify(g[k])}`).join('  '));
}
console.log('  features.poke = ' + JSON.stringify(cfg.features?.poke));
console.log('  behavior 里 poke 相关 = ' + JSON.stringify(Object.fromEntries(Object.entries(cfg.behavior || {}).filter(([k]) => /poke/i.test(k)))));

console.log('\n== 聊天记录里最近的戳事件（data/logs 里有 poke 标记的）==');
const lg = path.join(proj, 'data', 'logs');
for (const f of fs.readdirSync(lg).filter((x) => x.endsWith('.jsonl'))) {
  const txt = fs.readFileSync(path.join(lg, f), 'utf8').split('\n').filter(Boolean);
  const p = txt.filter((l) => /戳|poke/i.test(l)).slice(-5);
  if (p.length) {
    console.log(`  --- ${f} ---`);
    for (const l of p) {
      try { const o = JSON.parse(l); console.log(`    [${new Date(o.t).toLocaleString('sv')}] ${o.name || o.uid}: ${String(o.text).slice(0, 90)}`); } catch { }
    }
  }
}
