#!/usr/bin/env node
// 🔌 装 DSH 插件（2026-11-23 父亲：「以后你和女儿可以左脚踩右脚原地升天了」）
//
// 这台机器没有 git、没有全局 pnpm，官方 `dsh plugin add github:…` 走不通。
// 这个脚本把那条路补上：
//   ① 用 GitHub tarball 把仓库拉下来（不需要 git）
//   ② 解到 data/plugins/<名字>（固定位置，不会被清 tmp 带走）
//   ③ 用 DSH 自带的 pnpm 造个垫片，装进 web / desktop 两个 profile
//   ④ 打印验证结果
//
// 用法：
//   node tools/install_dsh_plugin.mjs Ayase34/gal-view
//   node tools/install_dsh_plugin.mjs Ayase34/gal-view --name gal-view --branch main
//   node tools/install_dsh_plugin.mjs Ayase34/gal-view --profiles web
//   node tools/install_dsh_plugin.mjs --list
import { existsSync, mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync, cpSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PLUGINS = join(ROOT, 'data', 'plugins');
const DSH_HOME = process.env.DSH_HOME || join(process.env.USERPROFILE || process.env.HOME || '', '.dsh');

// DSH 自带运行时里的 pnpm / node（不依赖 PATH）
const RUNTIMES = join(DSH_HOME, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies');
const PNPM_NODE = join(RUNTIMES, 'node', 'bin', 'node.exe');
const PNPM_MJS = join(RUNTIMES, 'pnpm', 'bin', 'pnpm.mjs');

const args = process.argv.slice(2);
const opt = (k, d = '') => {
  const i = args.indexOf('--' + k);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};

if (args.includes('--list') || args.length === 0) {
  const names = existsSync(PLUGINS) ? readdirSync(PLUGINS) : [];
  console.log('已装的本地插件（data/plugins）：');
  for (const n of names) {
    let ver = '';
    try { ver = JSON.parse(readFileSync(join(PLUGINS, n, 'package.json'), 'utf8')).version || ''; } catch { /* ignore */ }
    console.log('  · ' + n + (ver ? '  ' + ver : ''));
  }
  if (!names.length) console.log('  （空）');
  console.log('\n用法：node tools/install_dsh_plugin.mjs <owner>/<repo> [--name 本地目录名] [--branch main]');
  process.exit(0);
}

const repo = args[0];
if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
  console.error('仓库要写成 owner/repo，例如 Ayase34/gal-view');
  process.exit(1);
}
const name = opt('name', repo.split('/')[1]);
const branch = opt('branch', 'main');
const profiles = opt('profiles', 'web,desktop').split(',').map((x) => x.trim()).filter(Boolean);

const step = (s) => console.log('\n▶ ' + s);

// ---------- ① 下载 tarball ----------
step('下载 ' + repo + '@' + branch + '（不需要 git）');
const tarUrl = `https://codeload.github.com/${repo}/tar.gz/refs/heads/${branch}`;
const tmpTar = join(PLUGINS, '.' + name + '.tgz');
mkdirSync(PLUGINS, { recursive: true });
const dl = spawnSync('curl.exe', ['-sSL', '--max-time', '300', tarUrl, '-o', tmpTar], { stdio: 'inherit' });
if (dl.status !== 0 || !existsSync(tmpTar)) {
  // 没有 curl 就用 PowerShell
  const ps = spawnSync('pwsh', ['-NoProfile', '-Command',
    `Invoke-WebRequest -Uri '${tarUrl}' -OutFile '${tmpTar}' -TimeoutSec 300`], { stdio: 'inherit' });
  if (ps.status !== 0) { console.error('下载失败：' + tarUrl); process.exit(1); }
}
console.log('  已下载 ' + (readFileSync(tmpTar).length / 1024 / 1024).toFixed(1) + 'MB');

// ---------- ② 解压到 data/plugins/<name> ----------
step('解压到 data/plugins/' + name);
const staging = join(PLUGINS, '.' + name + '.x');
rmSync(staging, { recursive: true, force: true });
mkdirSync(staging, { recursive: true });
const t = spawnSync('tar', ['-xzf', tmpTar, '-C', staging], { stdio: 'inherit' });
if (t.status !== 0) { console.error('解压失败'); process.exit(1); }
const inner = readdirSync(staging).find((x) => !x.startsWith('.'));
if (!inner) { console.error('压缩包里没东西'); process.exit(1); }
const target = join(PLUGINS, name);
rmSync(target, { recursive: true, force: true });
// 用 cpSync 递归拷（Move-Item 在目标已存在或跨盘时会失败）
cpSync(join(staging, inner), target, { recursive: true });
rmSync(staging, { recursive: true, force: true });
rmSync(tmpTar, { force: true });
const pkg = JSON.parse(readFileSync(join(target, 'package.json'), 'utf8'));
console.log('  解好了：' + name + ' ' + (pkg.version || '(无版本)'));

// ---------- ③ pnpm 垫片 + 装进 profile ----------
step('给 dsh 准备 pnpm');
if (!existsSync(PNPM_MJS)) { console.error('找不到 DSH 自带的 pnpm：' + PNPM_MJS); process.exit(1); }
const shimDir = join(ROOT, 'data', 'tmp', 'shim');
mkdirSync(shimDir, { recursive: true });
writeFileSync(join(shimDir, 'pnpm.cmd'),
  '@echo off\r\n"' + PNPM_NODE + '" "' + PNPM_MJS + '" %*\r\n', 'ascii');
const env = { ...process.env, PATH: shimDir + ';' + (process.env.PATH || '') };
console.log('  垫片：' + join(shimDir, 'pnpm.cmd'));

for (const prof of profiles) {
  step('装进 profile：' + prof);
  const r = spawnSync('dsh', ['plugin', '--profile', prof, 'add', 'file:' + target],
    { stdio: 'inherit', env, shell: true });
  if (r.status !== 0) { console.error('  ✗ ' + prof + ' 装失败'); continue; }
  console.log('  ✓ ' + prof);
}

// ---------- ④ 验证 ----------
step('验证');
for (const prof of profiles) {
  const r = spawnSync('dsh', ['--profile', prof, '--dump-config'], { env, shell: true, encoding: 'utf8' });
  const out = String(r.stdout || '');
  const hit = out.includes('== ' + name);
  console.log('  ' + (hit ? '✓' : '✗') + ' ' + prof + ' 的配置里' + (hit ? '有' : '没有') + ' ' + name + ' 这一层');
}
console.log('\n装完了。插件是 file: 指向 data/plugins/' + name + '，别删这个目录。');
console.log('生效要重启 web（DSH 面板）。');
