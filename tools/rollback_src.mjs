// ↩ 一键回退 src（**默认只预演，不动文件**）
// ─────────────────────────────────────────────────────────────────────────────
// 背景：爸爸 2026-10-09 想"回退到某天的备份"。查过了：**没有 10-06 的代码备份**，
//   现有的只有两份（下面的 BASES）。这个脚本把"回退"这件事变成一条可预演、可核对的命令，
//   并且在动手前**先把当前 src 自动存一份**，免得回退之后再想找回来。
//
// 用法：
//   node tools/rollback_src.mjs                      # 预演：只打印会改哪些文件
//   node tools/rollback_src.mjs --base=1008          # 指定底座（1008 = 10-08 早上那份）
//   node tools/rollback_src.mjs --base=1002 --apply  # 真的动手（会先自动存当前 src）
//
// ⚠ 它只碰 src/。config.json、data/（记忆/语料/任务履历）一律不动。
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, cpSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CUR = join(ROOT, 'src');

const BASES = {
  '1008': { path: 'C:\\Users\\<user>\\Desktop\\cyber-avatar-备份_2026-10-07_14-39\\src', desc: '10-08 早上 09:29 的 src（桌面备份里的）' },
  '1002': { path: 'D:\\cyber-avatar-critical-backup-20261003-2229\\src', desc: '10-02 早上 08:08 的 src（D 盘那份）' },
};

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const baseKey = (args.find((a) => a.startsWith('--base=')) || '').split('=')[1] || '1008';
const base = BASES[baseKey];
if (!base) { console.log('未知的底座：' + baseKey + '（可选：' + Object.keys(BASES).join('、') + '）'); process.exit(1); }
if (!existsSync(base.path)) { console.log('底座目录不存在：' + base.path + '\n（这份备份可能被移走或删了）'); process.exit(1); }

const listJs = (d) => readdirSync(d).filter((f) => f.endsWith('.js')).sort();
const curFiles = listJs(CUR);
const baseFiles = listJs(base.path);

const onlyCur = curFiles.filter((f) => !baseFiles.includes(f));       // 回退后会消失的文件
const onlyBase = baseFiles.filter((f) => !curFiles.includes(f));     // 回退后会冒出来的文件
const diff = [];
for (const f of curFiles.filter((x) => baseFiles.includes(x))) {
  const a = readFileSync(join(CUR, f), 'utf8');
  const b = readFileSync(join(base.path, f), 'utf8');
  if (a !== b) diff.push(f);
}

console.log('底座：' + baseKey + ' —— ' + base.desc);
console.log('  ' + base.path);
console.log('现在 src：' + curFiles.length + ' 个 js ｜ 底座 src：' + baseFiles.length + ' 个 js');
console.log('');
console.log('会被覆盖回旧版的文件（' + diff.length + ' 个）：');
for (const f of diff) console.log('  · ' + f);
console.log('');
console.log('回退后会**消失**的文件（' + onlyCur.length + ' 个）：' + (onlyCur.join('、') || '（无）'));
console.log('回退后会**冒出来**的文件（' + onlyBase.length + ' 个）：' + (onlyBase.join('、') || '（无）'));
console.log('');
if (!apply) {
  console.log('这是预演（没有改任何文件）。真要回退：node tools/rollback_src.mjs --base=' + baseKey + ' --apply');
  process.exit(0);
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const keep = join(ROOT, 'data', 'src_before_rollback_' + stamp);
mkdirSync(keep, { recursive: true });
cpSync(CUR, keep, { recursive: true });
console.log('① 已把当前 src 存到：' + keep);
cpSync(base.path, CUR, { recursive: true });
console.log('② 已用底座覆盖 src/');
console.log('③ 注意：要重启她才生效；记得跑 node tools/check_syntax.mjs 和 node tools/test_send_payload_clean.mjs 确认。');
