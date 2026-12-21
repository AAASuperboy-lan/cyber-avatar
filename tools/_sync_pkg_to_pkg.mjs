// 把项目同步进安装包 本体\ —— 缺的补、不同的覆盖（**绝不**用 if(Test-Path) 只覆盖已存在的）
// 用法：
//   node tools\_sync_pkg_to_pkg.mjs            # 试跑（只打印要做什么）
//   node tools\_sync_pkg_to_pkg.mjs --apply    # 真做
//
// 规则（爸爸 2026-10-16 点名）：
//   · 同步范围：本体\src、本体\tools、本体\docs、本体\控制台.exe、本体\README.md 等根文件
//   · 缺的补 / 不同的覆盖（逐文件 sha256 比，不靠"文件存在就不动"）
//   · 排除 *.bak / *.old / node_modules / tools\napcat.disabled
//   · 本体\tools\start_bot_hidden.vbs **不覆盖**（包内那份带"优先用便携 Node"的前缀）
//   · 本体\config.json、本体\霄.exe、本体\node\、环境\、数据\browser\、安装器\、
//     安装.bat、安装说明.txt、配置文档.md 一律不碰（本脚本只看下面的 PERM_ROOT，不会走到它们）
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const APPLY = process.argv.includes('--apply');
const PROJ = 'C:\\Users\\<user>\\Desktop\\cyber-avatar';
const PKG = 'C:\\Users\\<user>\\Desktop\\霄-安装包_2026-10-15\\本体';

const SCOPE_DIRS = ['src', 'tools', 'docs'];
// 包内**绝不覆盖**（相对 本体\）
const PROTECT = new Set(['tools\\start_bot_hidden.vbs']);
// 项目侧不参与同步的目录名
const SKIP_DIR_NAMES = new Set(['node_modules', 'napcat.disabled']);
// 根目录允许同步的白名单（**没有 config.json / 霄.exe** —— 那两个是包内自己的，不许动）
const ROOT_OK = new Set([
  'README.md', 'config.example.json', 'package.json', '控制台.exe',
  '启动分身.bat', '控制台启动.bat', '开机自启-打开.bat', '开机自启-关闭.bat', 'start-mock.bat',
]);
// 包内要被"搬走"的根文件（已经挪进 tools\ 了）
const ROOT_MUST_GO = ['刷新说话风格.bat', 'learn-style.bat'];

const isBak = (n) => /\.bak/i.test(n) || /\.old$/i.test(n);
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

function walk(root, rel = '') {
  const out = [];
  const dir = path.join(root, rel);
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const r = rel ? path.join(rel, e.name) : e.name;
    if (e.isDirectory()) {
      if (SKIP_DIR_NAMES.has(e.name)) continue;
      out.push(...walk(root, r));
    } else if (!isBak(e.name)) out.push(r);
  }
  return out;
}

const acts = { add: [], over: [], same: 0, skip: [] };

function syncOne(rel) {
  const s = path.join(PROJ, rel);
  const d = path.join(PKG, rel);
  if (PROTECT.has(rel.replace(/\//g, '\\'))) { acts.skip.push(rel); return; }
  const exists = fs.existsSync(d);
  if (!exists) { acts.add.push(rel); if (APPLY) { fs.mkdirSync(path.dirname(d), { recursive: true }); fs.copyFileSync(s, d); } return; }
  if (sha(s) === sha(d)) { acts.same++; return; }
  acts.over.push(rel);
  if (APPLY) fs.copyFileSync(s, d);
}

for (const scope of SCOPE_DIRS) {
  for (const r of walk(path.join(PROJ, scope))) syncOne(path.join(scope, r));
}
// 根目录白名单
for (const f of fs.readdirSync(PROJ)) {
  const full = path.join(PROJ, f);
  if (!fs.statSync(full).isFile()) continue;
  if (isBak(f)) continue;
  if (!ROOT_OK.has(f)) continue;
  syncOne(f);
}
// 搬走的根 .bat：包内删掉（内容已在 本体\tools\ 下）
for (const f of ROOT_MUST_GO) {
  const d = path.join(PKG, f);
  if (fs.existsSync(d)) {
    acts.skip.push('【删除】' + f);
    if (APPLY) fs.rmSync(d, { force: true });
  }
}

console.log(APPLY ? '=== 已应用 ===' : '=== 试跑（没动任何文件）===');
console.log('\n[补上] ' + acts.add.length + ' 个');
acts.add.forEach((x) => console.log('  + ' + x));
console.log('\n[覆盖] ' + acts.over.length + ' 个');
acts.over.forEach((x) => console.log('  ~ ' + x));
console.log('\n[跳过/保护/删除] ' + acts.skip.length + ' 个');
acts.skip.forEach((x) => console.log('  ! ' + x));
console.log('\n两边本来就一样的：' + acts.same + ' 个');
