// 编译控制台（只编到 data\tmp\build_console.exe，**绝不碰正在跑的 控制台.exe**）
// 用法：node tools\_build_console_tmp.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const CSC = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
const P = 'tools\\panel';
const SRC = ['console.cs', 'skin.cs', 'chat.cs', 'ball.cs', 'dev.cs'].map((f) => path.join(P, f));
const OUT = path.join('data', 'tmp', 'build_console.exe');

console.log('=== 源文件编码检查（必须 UTF-8 无 BOM）===');
for (const f of SRC) {
  const b = fs.readFileSync(f).subarray(0, 3);
  const bom = b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? '⚠ 有 BOM' : '无 BOM ✓';
  let utf8ok = true;
  try { fs.readFileSync(f, 'utf8'); } catch { utf8ok = false; }
  console.log('  ' + path.basename(f).padEnd(12) + bom + '  UTF-8 可解码=' + utf8ok);
}

fs.mkdirSync(path.dirname(OUT), { recursive: true });
const args = [
  '/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001',
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Web.Extensions.dll',
  '/out:' + OUT, ...SRC,
];
let out = '';
try {
  out = execFileSync(CSC, args, { encoding: 'utf8', timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'] });
} catch (e) {
  out = String(e.stdout || '') + String(e.stderr || e.message);
}
const ok = fs.existsSync(OUT);
console.log('\n=== 编译输出 ===');
console.log(out.trim() || '(无警告无错误)');
console.log(ok ? '✓ 生成 ' + OUT + '  ' + fs.statSync(OUT).size + ' 字节' : '✗ 编译失败');
console.log('\n现役 控制台.exe 一点没动：' + fs.statSync('控制台.exe').size + ' 字节, ' + fs.statSync('控制台.exe').mtime.toLocaleString('zh-CN'));
process.exit(ok ? 0 : 1);
