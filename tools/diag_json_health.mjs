// 断电后体检：data/ 下所有 .json 能否解析（跳过浏览器缓存/临时大目录）
import fs from 'node:fs';
import path from 'node:path';

const proj = '<repo>';
const skipDir = /^(browser|dbcopy|tmp|screenshots|exports_raw|node_modules|logs|qwen_training)$/;
let n = 0, bad = 0;
const badList = [];

function walk(d, depth) {
  if (depth > 6) return;
  let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (!skipDir.test(e.name)) walk(p, depth + 1); continue; }
    if (!/\.json$/i.test(e.name)) continue;
    let st; try { st = fs.statSync(p); } catch { continue; }
    if (st.size > 30 * 1024 * 1024) continue;
    n++;
    try {
      const t = fs.readFileSync(p, 'utf8');
      if (t.length && !t.replace(/[\u0000\s]/g, '').length) throw new Error('全是 0/NUL');
      JSON.parse(t.replace(/^\uFEFF/, ''));
    } catch (err) {
      bad++; badList.push(`${p.replace(proj + '/', '')}  (${st.size}B)  ${err.message.slice(0, 80)}`);
    }
  }
}
walk(proj + '/data', 0);
walk(proj, 0); // 项目根的 config.json / .bak 等
console.log(`检查 ${n} 个 json，坏的 ${bad} 个`);
for (const b of badList) console.log('  ❌ ' + b);
