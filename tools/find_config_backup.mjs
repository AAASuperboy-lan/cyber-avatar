// 找 config.json 的可用备份：扫描项目里的 config*.json，校验 JSON 并列出顶层 key
import fs from 'node:fs';
import path from 'node:path';

const proj = process.argv[2] || '<repo>';
const skipDir = /^(node_modules|\.git|qwen_training|exports_raw|logs|exports)$/;
const out = [];

function walk(d, depth) {
  if (depth > 6) return;
  let ents = [];
  try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (!skipDir.test(e.name)) walk(p, depth + 1); }
    else if (/^config.*\.json(\.[^.]*.*)?$/i.test(e.name)) {
      try {
        const st = fs.statSync(p);
        const t = fs.readFileSync(p, 'utf8');
        let ok = false, keys = '';
        try { const j = JSON.parse(t); ok = true; keys = Object.keys(j).join(','); } catch { }
        out.push({ p, size: st.size, mtime: st.mtime.toISOString(), ok, keys });
      } catch { }
    }
  }
}
walk(proj, 0);
out.sort((a, b) => (a.mtime < b.mtime ? 1 : -1));
for (const o of out) {
  console.log(`${o.ok ? 'OK ' : 'BAD'} ${String(o.size).padStart(7)}  ${o.mtime}  ${o.p.replace(proj + '/', '')}`);
  if (o.ok) console.log('        keys: ' + o.keys);
}
console.log('total =', out.length);
