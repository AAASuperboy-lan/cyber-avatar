// 只**比对**（不复制）：项目 ↔ 安装包 本体，列出 缺失 / 不一致 / 包内多余
// 用法：node tools\_sync_pkg_diff.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const PROJ = 'C:\\Users\\<user>\\Desktop\\cyber-avatar';
const PKG = 'C:\\Users\\<user>\\Desktop\\霄-安装包_2026-10-15\\本体';

// 不参与同步的项目侧目录（相对项目根）
const SKIP_DIRS = ['napcat.disabled'];
// 包内**不许被覆盖**的文件（相对 本体\）
const PROTECT = ['tools\\start_bot_hidden.vbs'];

const isBak = (n) => /\.bak/i.test(n) || /\.old$/i.test(n);

function walk(root, rel = '') {
  const out = [];
  const dir = path.join(root, rel);
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? path.join(rel, e.name) : e.name;
    if (e.isDirectory()) {
      if (SKIP_DIRS.includes(e.name)) continue;
      if (e.name === 'node_modules') continue;
      out.push(...walk(root, r));
    } else {
      if (isBak(e.name)) continue;
      out.push(r);
    }
  }
  return out;
}
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

const SCOPE = process.argv.slice(2).length ? process.argv.slice(2) : ['src', 'tools', 'docs'];

let missingTotal = 0, diffTotal = 0, sameTotal = 0;
const missing = [], diff = [], extra = [];

for (const scope of SCOPE) {
  const pf = walk(path.join(PROJ, scope));
  const kf = new Set(walk(path.join(PKG, scope)));
  let m = 0, d = 0, s = 0;
  for (const r of pf) {
    const rel = path.join(scope, r);
    const kAbs = path.join(PKG, rel);
    if (!fs.existsSync(kAbs)) { missing.push(rel); m++; continue; }
    if (sha(path.join(PROJ, rel)) !== sha(kAbs)) { diff.push(rel); d++; } else s++;
  }
  for (const r of kf) {
    const rel = path.join(scope, r);
    if (!fs.existsSync(path.join(PROJ, rel))) extra.push(rel);
  }
  missingTotal += m; diffTotal += d; sameTotal += s;
  console.log(`[${scope}] 项目 ${pf.length} 个文件 → 缺失 ${m} / 不一致 ${d} / 一致 ${s}`);
}

console.log('\n===== 缺失（项目有、包里没有）' + missing.length + ' =====');
missing.forEach((x) => console.log('  - ' + x));
console.log('\n===== 不一致（两边都有、内容不同）' + diff.length + ' =====');
diff.forEach((x) => console.log('  ~ ' + x));
console.log('\n===== 包内多余（包有、项目没有；只报告，不删）' + extra.length + ' =====');
extra.forEach((x) => console.log('  + ' + x));
console.log('\n受保护不覆盖：' + PROTECT.join('、'));
console.log(`\n合计：缺失 ${missingTotal} / 不一致 ${diffTotal} / 一致 ${sameTotal}`);
