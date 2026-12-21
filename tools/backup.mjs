#!/usr/bin/env node
// 💾 一键备份：把项目打包到桌面 `cyber-avatar-备份_<日期>_<时分>`，并写一份「备份说明.txt」。
//
// 沿用 2026-10-12 那份备份的口径（爸爸认过的那种）：
//   含：src / tools / 控制台.exe / config.json / data 下的 **记忆与日志类**（persona、logs、logs_archive、dev、
//       self_corpus、qwen_training）+ 状态文件（status/sleep/mood/control/panel_ui…）
//   不含：data/browser（Edge 用户数据，494MB）、data/tmp（临时脚本）、data/downloads、data/screenshots、
//       data/backup（备份的备份）、node_modules
//   想全都要：加 --full（含 downloads/screenshots，仍然跳过 browser 和 tmp）
//
// 用法：
//   node tools/backup.mjs --reason "换控制台按钮前留档"
//   node tools/backup.mjs --reason "..." --full
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const val = (f, d = '') => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const REASON = val('--reason', '手动留档');
const FULL = argv.includes('--full');

const now = new Date();
const p2 = (n) => String(n).padStart(2, '0');
const stamp = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}_${p2(now.getHours())}${p2(now.getMinutes())}`;
const dest = path.join(os.homedir(), 'Desktop', `cyber-avatar-备份_${stamp}`);

const SKIP_DIRS = new Set(['browser', 'tmp', 'backup']);
if (!FULL) { SKIP_DIRS.add('downloads'); SKIP_DIRS.add('screenshots'); }
const SKIP_ANY = new Set(['node_modules', '.git']);

let copied = 0, bytes = 0;
const started = Date.now();

function shouldSkip(src) {
  const rel = path.relative(ROOT, src);
  if (!rel) return false;
  const parts = rel.split(path.sep);
  for (const p of parts) {
    if (SKIP_ANY.has(p)) return true;
    if (parts[0] === 'data' && SKIP_DIRS.has(p) && parts.length <= 2) return true;   // 只跳 data 下那一层
  }
  return false;
}

const top = ['src', 'tools', 'data', 'config.json', '控制台.exe', '控制台.buildtest.exe', 'README.md', 'docs'];
fs.mkdirSync(dest, { recursive: true });
console.log(`备份到：${dest}`);
for (const name of top) {
  const src = path.join(ROOT, name);
  if (!fs.existsSync(src)) continue;
  const target = path.join(dest, name);
  try {
    fs.cpSync(src, target, {
      recursive: true,
      dereference: false,
      filter: (s) => {
        if (shouldSkip(s)) return false;
        if (fs.statSync(s).isFile()) { copied++; bytes += fs.statSync(s).size || 0; }
        return true;
      },
    });
    console.log(`  ✔ ${name}`);
  } catch (e) {
    console.log(`  ✘ ${name}：${e.message}`);
  }
}

// 顶部这些小状态文件（丢了会难看：她还"记得"自己睡没睡、控制台记不记得浮球位置）
const stateFiles = ['data/status.json', 'data/sleep.json', 'data/mood.json', 'data/control.json', 'data/panel_ui.json',
  'data/people_index.md', 'data/heartbeat.json', 'data/bot.pid', 'data/wsl_keepalive.log'];
for (const rel of stateFiles) {
  const src = path.join(ROOT, rel);
  if (!fs.existsSync(src)) continue;
  const target = path.join(dest, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  try { fs.copyFileSync(src, target); copied++; bytes += fs.statSync(src).size; } catch { /* 忽略 */ }
}

let her = {};
try { her = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'status.json'), 'utf8')); } catch { /* 读不到算了 */ }
const note = [
  `备份时间：${now.toLocaleString('zh-CN')}`,
  `原因：${REASON}`,
  '',
  '这一批装进去的（2026-10-14）：',
  '  1) 识图：桌面豆包那条线整条删除，只剩原生多模态（工具改名 vision_read_image，旧名兼容）',
  '  2) 群友印象：从"一句 ≤40 字"改成"2~4 句 / 60~220 字"，存档上限 240 字；按"最亲近"重写了 29 人',
  '  3) 记忆：每人 100 条要点 / 保留 45 天 / 每群 200 人；记忆页群友清单不再漏人',
  '  4) 记忆页：群友档案改成**可收起/展开的卡片**（收起=印象+最近 6 条，展开=按天全部）',
  '  5) 跨群·同一个人：同号同一人（按群标清），平时不串群、他本人问起时能举隔壁群例子；data/persona/people/<QQ>.md',
  '  6) 控制台：悬浮球状态点修好（不再假红）、NapCat 按钮改走容器线、开发者页抓提示词自动等结果',
  '',
  `含：src / tools / 控制台.exe / config.json / data(persona+logs+logs_archive+dev+self_corpus+qwen_training) / 状态文件`,
  `不含：data\\browser（Edge 用户数据）、data\\tmp（临时脚本）${FULL ? '' : '、data\\downloads、data\\screenshots'}`,
  '',
  `文件数：${copied}　体积：${(bytes / 1048576).toFixed(1)} MB　耗时：${((Date.now() - started) / 1000).toFixed(1)} 秒`,
  her && her.pid ? `当时她：PID ${her.pid}（napcatConnected=${her.napcatConnected}）` : '',
  '',
].join('\n');
fs.writeFileSync(path.join(dest, '备份说明.txt'), note, 'utf8');

console.log(`\n文件 ${copied} 个 / ${(bytes / 1048576).toFixed(1)} MB / ${((Date.now() - started) / 1000).toFixed(1)} 秒`);
console.log(`备份说明.txt 已写`);
