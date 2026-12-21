// 断电后全盘体检：找出被 NTFS 清零（全 NUL 或大量 NUL）的文件
import fs from 'node:fs';
import path from 'node:path';

const proj = '<repo>';
const skipDir = /^(node_modules|\.git|\.cache)$/;
const zeroed = [];
const suspicious = [];
let scanned = 0;

function probe(p, size) {
  const fd = fs.openSync(p, 'r');
  try {
    const len = Math.min(size, 65536);
    const buf = Buffer.alloc(len);
    const n = fs.readSync(fd, buf, 0, len, 0);
    let nul = 0;
    for (let i = 0; i < n; i++) if (buf[i] === 0) nul++;
    return { n, nul };
  } finally { fs.closeSync(fd); }
}

function walk(d, depth) {
  if (depth > 8) return;
  let ents = [];
  try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
  for (const e of ents) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (!skipDir.test(e.name)) walk(p, depth + 1); continue; }
    let st; try { st = fs.statSync(p); } catch { continue; }
    if (!st.isFile() || st.size === 0) continue;
    if (st.size > 80 * 1024 * 1024) continue; // 大备份跳过
    scanned++;
    let r; try { r = probe(p, st.size); } catch { continue; }
    if (r.n > 0 && r.nul === r.n) zeroed.push({ p, size: st.size, mtime: st.mtime.toISOString() });
    else if (r.n > 0 && r.nul / r.n > 0.3) suspicious.push({ p, size: st.size, mtime: st.mtime.toISOString(), ratio: (r.nul / r.n).toFixed(2) });
  }
}

walk(proj, 0);
console.log('== 完全被清零（全 NUL）的文件 ==');
if (!zeroed.length) console.log('  （无）');
for (const z of zeroed) console.log(`  ${String(z.size).padStart(9)}  ${z.mtime}  ${z.p.replace(proj + '/', '')}`);
console.log('== 疑似（NUL 占比 > 30%）==');
if (!suspicious.length) console.log('  （无）');
for (const s of suspicious) console.log(`  ${String(s.size).padStart(9)}  nul=${s.ratio}  ${s.mtime}  ${s.p.replace(proj + '/', '')}`);
console.log('扫描文件数 =', scanned, ' 清零 =', zeroed.length, ' 疑似 =', suspicious.length);
