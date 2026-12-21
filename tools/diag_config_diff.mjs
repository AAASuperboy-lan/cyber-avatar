// 对比 config.json 与 config.json.bak 的差异（找出 .bak 是谁写的、差在哪）
import fs from 'node:fs';

const proj = '<repo>';
const a = JSON.parse(fs.readFileSync(proj + '/config.json', 'utf8'));
const b = JSON.parse(fs.readFileSync(proj + '/config.json.bak', 'utf8'));
for (const f of ['config.json', 'config.json.bak']) {
  const st = fs.statSync(proj + '/' + f);
  console.log(`${f}: ${st.size}B  mtime=${st.mtime.toLocaleString('sv')}  ctime=${st.ctime.toLocaleString('sv')}`);
}
const flat = (o, p = '', out = {}) => {
  for (const [k, v] of Object.entries(o)) {
    const key = p ? p + '.' + k : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, key, out);
    else out[key] = JSON.stringify(v);
  }
  return out;
};
const fa = flat(a), fb = flat(b);
const keys = [...new Set([...Object.keys(fa), ...Object.keys(fb)])].sort();
let diff = 0;
for (const k of keys) {
  if (fa[k] !== fb[k]) { diff++; console.log(`  ≠ ${k}\n      config.json = ${String(fa[k]).slice(0, 90)}\n      .bak        = ${String(fb[k]).slice(0, 90)}`); }
}
console.log('字段数 config=' + Object.keys(fa).length + ' bak=' + Object.keys(fb).length + ' 差异=' + diff);
