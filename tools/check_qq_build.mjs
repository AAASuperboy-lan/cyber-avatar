// 检查当前安装的 QQ 构建号是否在 NapCat 的签名表里。
// 不在表里 = 注入钩子后 QQ 一启动就退出（端口 3001 不亮，霄就上不了线）。
// 用法： node tools\check_qq_build.mjs
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const QQ_ROOT = process.env.QQNT_DIR || 'C:\\Program Files\\Tencent\\QQNT';
const NAPCAT_MJS = path.join(root, 'tools', 'napcat', 'napcat.mjs');

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

// 1. 当前实际生效的 QQ 版本（config.json 的 curVersion，退化为版本目录名）
let cur = null;
const cfg = readJson(path.join(QQ_ROOT, 'versions', 'config.json'));
if (cfg && cfg.curVersion) cur = String(cfg.curVersion);
if (!cur) {
  const dirs = fs.existsSync(path.join(QQ_ROOT, 'versions'))
    ? fs.readdirSync(path.join(QQ_ROOT, 'versions')).filter((n) => /^\d/.test(n))
    : [];
  const byTime = dirs
    .map((n) => ({ n, t: fs.statSync(path.join(QQ_ROOT, 'versions', n)).mtimeMs }))
    .sort((a, b) => b.t - a.t);
  if (byTime.length) cur = byTime[0].n;
}
if (!cur) {
  console.log('✖ 没找到 QQ 安装（' + QQ_ROOT + '），NapCat 起不来。');
  process.exit(2);
}

// 2. NapCat 支持哪些构建号
const src = fs.existsSync(NAPCAT_MJS) ? fs.readFileSync(NAPCAT_MJS, 'utf8') : '';
const supported = new Set();
for (const m of src.matchAll(/"(9\.9\.\d+)-(\d+)-x64"/g)) supported.add(`${m[1]}-${m[2]}`);
const listed = [...supported];

const ok = supported.has(cur);
console.log(`当前 QQ：${cur}`);
console.log(`NapCat 签名表：${supported.size} 个构建号，最高 ${listed.sort((a, b) => (parseInt(a.split('-')[1], 10) - parseInt(b.split('-')[1], 10))).pop()}`);
if (ok) {
  console.log('✔ 这个构架号受支持，注入后 QQ 能正常起来。');
  process.exit(0);
}
console.log('✖ 这个构建号 NapCat 不支持 —— 注入钩子后 QQ 会秒退，霄上不了线。');
console.log('  可选：装回受支持的 QQ（例如 9.9.35-52892），或升级 NapCat。');
console.log('  受支持的最新几个：' + listed.sort((a, b) => (parseInt(b.split('-')[1], 10) - parseInt(a.split('-')[1], 10))).slice(0, 6).join('、'));
process.exit(3);
