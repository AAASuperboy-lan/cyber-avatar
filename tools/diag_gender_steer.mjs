// 查"她被引导成男的"：翻她的发言 + 别人的引导话，定位是从哪来的
import fs from 'node:fs';
import path from 'node:path';

const proj = '<repo>';
const dirs = [path.join(proj, 'data', 'logs')];
const arch = path.join(proj, 'data', 'logs_archive');
if (fs.existsSync(arch)) for (const d of fs.readdirSync(arch)) dirs.push(path.join(arch, d));

const hits = [];
for (const d of dirs) {
  let files = [];
  try { files = fs.readdirSync(d).filter((f) => f.endsWith('.jsonl')); } catch { continue; }
  for (const f of files) {
    let lines = [];
    try { lines = fs.readFileSync(path.join(d, f), 'utf8').split('\n').filter(Boolean); } catch { continue; }
    for (const ln of lines) {
      let o; try { o = JSON.parse(ln); } catch { continue; }
      const t = String(o.text || '');
      if (!/男|爷们|汉子|兄弟|哥们/.test(t)) continue;
      hits.push({ when: new Date(o.t).toLocaleString('sv'), gid: f.replace(/\.jsonl$/, ''), who: o.name || o.uid, ai: !!o.ai, t: t.slice(0, 120), raw: o.t });
    }
  }
}
hits.sort((a, b) => a.raw - b.raw);
console.log(`找到 ${hits.length} 条含"男/爷们/兄弟"的记录（按时间正序，★=她自己说的）：\n`);
for (const h of hits.slice(-60)) {
  console.log(`${h.ai ? '★' : ' '} [${h.when}] ${h.gid} ${h.who}: ${h.t}`);
}

// 她的自我记忆 / 群记忆里有没有"我是男的"这类
console.log('\n== 记忆文件里含"男"的行 ==');
const persona = path.join(proj, 'data', 'persona');
const walk = (d) => {
  let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (!/\.(md|json)$/.test(e.name)) continue;
    let txt = ''; try { txt = fs.readFileSync(p, 'utf8'); } catch { continue; }
    const lines = txt.split('\n').filter((l) => /男|爷们|汉子/.test(l));
    if (lines.length) {
      console.log(`\n--- ${p.replace(proj + '/', '')} （${lines.length} 行）`);
      for (const l of lines.slice(0, 12)) console.log('    ' + l.trim().slice(0, 160));
    }
  }
};
walk(persona);
for (const f of ['agent_memory.json', 'dm_whitelist.json']) {
  const p = path.join(proj, 'data', f);
  if (!fs.existsSync(p)) continue;
  const txt = fs.readFileSync(p, 'utf8');
  const lines = txt.split('\n').filter((l) => /男|爷们|汉子/.test(l));
  if (lines.length) console.log(`\n--- data/${f} （${lines.length} 行）\n` + lines.slice(0, 10).map((l) => '    ' + l.trim().slice(0, 160)).join('\n'));
}
