// 看门狗 + 升级交接单自测（2026-09-28 事故：自升级重启抢锁失败 → 她断了 10 分钟没人管）
//
// 事故链（都在真日志里）：
//   23:34 备份 → 23:35:36 写出 src/deepseek_balance.js → 23:35:53 改了 src/agent.js
//   → 23:35:54 编程助手撞上"步数上限 16"，只做了一部分 → 23:35:57 语法自检通过、发起自重启
//   → 新进程比旧进程先起来 → 被单实例锁判成"已经在运行"→ 干净退出；紧接着旧进程也退了
//   → **谁都没在跑**，23:45:42 才被人手动拉起来（断了约 10 分钟）。
//   而 selfupgrade 里那段"起不来就回滚"写在**正在自杀的那个进程**里，永远执行不到。
//
// 这个自测守住：
//   ① 看门狗认得"她没在跑"（status.json 过期 / pid 死了 / 上次开机残留）
//   ② 有升级交接单 + 语法不过 → 回滚（备份盖回去）+ 留坏代码当证据 + tries 记账
//   ③ 有交接单 + 语法通过 → 清掉单子（那一版能加载）
//   ④ 回滚试够次数了 → 不再反复拉起，喊人来
//   ⑤ 全程不真拉起她（--no-launch），路径全部指到临时目录
// 用法：node tools/test_watchdog.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WATCHDOG = path.join(ROOT, 'tools', 'watchdog.mjs');
const TMP = path.join(ROOT, 'data', 'tmp', 'watchdog');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
const STATUS = path.join(TMP, 'status.json');
const PID = path.join(TMP, 'bot.pid');
const PENDING = path.join(TMP, 'pending.json');
const SRC = path.join(TMP, 'src');
const PANEL = path.join(TMP, 'panel_log.txt');
const BROKEN = path.join(TMP, 'broken');
const BACKUP = path.join(TMP, 'backup');
const NOW = Date.now();

const goodSrc = 'export const ok = 1;\n';
const badSrc = 'export const broken = ((((\n';
const srcNow = () => fs.readFileSync(path.join(SRC, 'thing.js'), 'utf8');

function setup({ statusAgeSec = 0, bootMismatch = false, withPending = null, srcContent = badSrc, alivePid = null } = {}) {
  fs.rmSync(SRC, { recursive: true, force: true });
  fs.mkdirSync(SRC, { recursive: true });
  fs.writeFileSync(path.join(SRC, 'thing.js'), srcContent, 'utf8');
  fs.mkdirSync(path.join(BACKUP, 'src'), { recursive: true });
  fs.writeFileSync(path.join(BACKUP, 'src', 'thing.js'), goodSrc, 'utf8');

  const boot = Math.round(Date.now() / 1000 - os.uptime()) + (bootMismatch ? -86400 : 0);
  const pid = alivePid || 999999;
  fs.writeFileSync(STATUS, JSON.stringify({ updatedAt: NOW, pid, boot }), 'utf8');
  const t = new Date(NOW - statusAgeSec * 1000);
  fs.utimesSync(STATUS, t, t);
  fs.writeFileSync(PID, JSON.stringify({ pid, at: NOW, boot }), 'utf8');
  fs.rmSync(PENDING, { force: true });
  if (withPending) fs.writeFileSync(PENDING, JSON.stringify(withPending), 'utf8');
  fs.rmSync(PANEL, { force: true });
  fs.rmSync(BROKEN, { recursive: true, force: true });
}
/** 跑看门狗：默认 --no-launch（什么都不真拉起），路径全指临时目录 */
function runWd(extra = []) {
  try {
    execFileSync(process.execPath, [WATCHDOG, '--no-launch', '--why', '自测',
      '--status', STATUS, '--pid', PID, '--pending', PENDING, '--srcroot', SRC,
      '--panel', PANEL, '--broken-root', BROKEN, ...extra,
    ], { stdio: 'ignore' });
    return 0;
  } catch (e) { return Number(e.status) || 1; }
}
const panelText = () => (fs.existsSync(PANEL) ? fs.readFileSync(PANEL, 'utf8') : '');

console.log('== ① 她真的在跑（状态新鲜 + pid 活着 + 同一次开机）→ 什么都不做 ==');
setup({ alivePid: process.pid, statusAgeSec: 0, srcContent: goodSrc });
{
  const code = runWd();
  ok(code === 0, '退出码 0（不动她）', String(code));
  ok(/不用管|在跑/.test(panelText()), '面板日志写了"在跑"', panelText().trim());
}

console.log('\n== ② status.json 过期（她没在跑）→ 该拉起 ==');
setup({ statusAgeSec: 600, srcContent: goodSrc });
{
  const code = runWd();
  ok(code === 10, '退出码 10 = 该拉起（no-launch 不真拉）', String(code));
  ok(/没在跑/.test(panelText()), '面板日志写了"她没在跑"', panelText().trim());
}

console.log('\n== ③ 上次开机残留（pid 号被复用）→ 也算没在跑 ==');
setup({ bootMismatch: true, alivePid: process.pid, srcContent: goodSrc });
{
  const code = runWd();
  ok(code === 10, '退出码 10 = 该拉起', String(code));
  ok(/残留|上一次开机/.test(panelText()), '面板日志说明是残留', panelText().trim());
}

console.log('\n== ④ 有交接单 + 语法不过 → 回滚（这次事故缺的就是这一步）==');
setup({ statusAgeSec: 600, srcContent: badSrc, withPending: { at: NOW - 600000, backup: BACKUP, task: '加个查余额功能', tries: 0 } });
console.log('  回滚前 src/thing.js = ' + JSON.stringify(srcNow()));
{
  const code = runWd();
  console.log('  回滚后 src/thing.js = ' + JSON.stringify(srcNow()));
  ok(code === 20, '退出码 20 = 回滚后拉起', String(code));
  ok(srcNow() === goodSrc, '★ 源码已从备份盖回（坏代码被换掉）');
  ok(/回滚/.test(panelText()), '面板日志写了回滚', panelText().trim().split('\n').slice(-2).join(' | '));
  const pend = JSON.parse(fs.readFileSync(PENDING, 'utf8'));
  ok(Number(pend.tries) === 1, '交接单 tries 记账 +1', String(pend.tries));
  const kept = fs.existsSync(BROKEN) ? fs.readdirSync(BROKEN) : [];
  ok(kept.length === 1, '坏代码留了一份证据目录', kept.join(','));
  const keptFile = kept.length ? path.join(BROKEN, kept[0], 'src', 'thing.js') : '';
  ok(keptFile && fs.readFileSync(keptFile, 'utf8') === badSrc, '证据里就是那版坏代码（可复盘）');
}

console.log('\n== ⑤ 有交接单 + 语法通过 → 清掉单子（那一版能加载）==');
setup({ statusAgeSec: 600, srcContent: goodSrc, withPending: { at: NOW - 600000, backup: BACKUP, task: 'x', tries: 0 } });
{
  const code = runWd();
  ok(code === 10, '退出码 10（正常拉起）', String(code));
  ok(!fs.existsSync(PENDING), '★ 交接单被清掉了（新版能加载）', String(fs.existsSync(PENDING)));
  ok(/语法通过/.test(panelText()), '面板日志写明语法通过', panelText().trim());
}

console.log('\n== ⑥ 回滚试够次数 → 不再反复拉起，喊人来 ==');
setup({ statusAgeSec: 600, srcContent: badSrc, withPending: { at: NOW - 600000, backup: BACKUP, task: 'x', tries: 3 } });
{
  const code = runWd();
  ok(code === 30, '退出码 30 = 放弃（要人工）', String(code));
  ok(/请人工/.test(panelText()), '面板日志喊人了', panelText().trim());
  ok(srcNow() === badSrc, '放弃时不再动源码（免得越滚越乱）');
}

console.log('\n== ⑦ 交接单里的备份目录没了 → 不瞎回滚，喊人 ==');
setup({ statusAgeSec: 600, srcContent: badSrc, withPending: { at: NOW, backup: path.join(TMP, '不存在的备份'), task: 'x', tries: 0 } });
{
  const code = runWd();
  ok(code === 30, '退出码 30', String(code));
  ok(srcNow() === badSrc, '源码没被动');
}

console.log('\n== ⑧ 空交接单/没有交接单 → 别乱回滚 ==');
setup({ statusAgeSec: 600, srcContent: goodSrc, withPending: null });
{
  const code = runWd();
  ok(code === 10, '没有交接单 → 直接拉起', String(code));
  ok(srcNow() === goodSrc, '源码原样');
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
