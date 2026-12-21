// 离线自测：启动日志「自己写」这条路（2026-10-17 爸爸："立即重启按钮是坏的，你来修"）
//
// 修的是这个真事故：
//   以前 bot_out.log / bot_err.log 是**启动器**用 `cmd /c ... >> 日志` 重定向写的。
//   Windows 下 cmd 的 `>>` 独占文件 → 自重启时"新实例先起、旧实例后验退"，
//   新实例的启动器一打开日志就 EBUSY → node 根本没跑起来 → 三次尝试全灭 →
//   「三种隐藏方式都没把新实例拉起来」（panel_log 14:47-14:48，bot_err.log 里那行 EBUSY 就是铁证）。
//
// 现在：启动器不重定向，她自己在 src/boot_log.js 里把 stdout/stderr 追加进同一份日志，
//   撞上"文件被短暂独占"就排队重试，**绝不因为日志把启动搞黄**。
//
// 这个自测盯住：① 真的写进文件 ② 多行不丢不乱 ③ 文件暂时写不了 → 排队、不抛错、恢复后补写 ④ 幂等
import { mkdirSync, rmSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'bootlog');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✔ ' + l); } else { fail++; console.log('  ✘ ' + l + (extra ? '   ' + extra : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { installBootLog, bootLog, flush, pendingBootLines, flushBootLogSync } = await import('../src/boot_log.js');

console.log('== ① 直接追加：写进去、多行不丢 ==');
{
  const f = join(TMP, 'a.log');
  for (let i = 1; i <= 100; i++) bootLog(f, `第 ${i} 行`);
  // 每次 flush 最多搬 80 行、两次 flush 之间隔 120ms（还带退避）→ 全套测试并发跑时 400ms 不够，
  // 改成"轮询到队列清空（最多 5 秒）"，别用固定睡眠判死（2026-10-18 全套跑挂过一次，就是这个原因）。
  const t0 = Date.now();
  while (pendingBootLines(f) > 0 && Date.now() - t0 < 5000) await sleep(60);
  await sleep(120);
  const lines = readFileSync(f, 'utf8').trim().split('\n');
  ok(lines.length === 100, `100 行全写进去了（实际 ${lines.length}）`);
  ok(lines[0] === '第 1 行' && lines[99] === '第 100 行', '顺序没乱');
  ok(pendingBootLines(f) === 0, '队列已清空');
}

console.log('== ② 文件暂时写不了（目录都不存在）→ 排队、不抛错、恢复后补写 ==');
{
  const dir = join(TMP, 'late');
  const f = join(dir, 'b.log');
  let threw = false;
  try { for (let i = 1; i <= 5; i++) bootLog(f, `排队 ${i}`); } catch { threw = true; }
  ok(!threw, '★ 写不进去也不抛错（不影响她运行）');
  await sleep(400);
  ok(pendingBootLines(f) === 5, `5 行都留在内存队列里（实际 ${pendingBootLines(f)}）`);
  ok(!existsSync(f), '文件确实还没写出来');
  mkdirSync(dir, { recursive: true });          // 目录建好了 → 下次重试就该成功
  await sleep(1200);
  ok(existsSync(f), '恢复后自动补写成功');
  const got = readFileSync(f, 'utf8').trim().split('\n');
  ok(got.length === 5 && got[4] === '排队 5', `补写内容完整（${got.join(' / ')}）`);
  ok(pendingBootLines(f) === 0, '队列清空');
}

console.log('== ③ 装到 stdout/stderr 上：console.log 自动进日志，控制台照样能看到 ==');
{
  const outF = join(TMP, 'out.log');
  const errF = join(TMP, 'err.log');
  const seen = [];
  const origLog = console.log, origErr = console.error;
  console.log = (...a) => { seen.push(a.join(' ')); origLog(...a); };     // 假装终端还看得到
  const installed = installBootLog({ outFile: outF, errFile: errF });
  ok(installed === true, '第一次安装生效');
  ok(installBootLog({ outFile: outF, errFile: errF }) === false, '★ 重复安装返回 false（幂等）');
  console.log('[INFO] 这是一行普通日志');
  console.error('[ERR] 这是一行错误');
  console.log('[INFO] 第二行 带 emoji 🐱');
  await sleep(500);
  console.log = origLog; console.error = origErr;
  const outTxt = existsSync(outF) ? readFileSync(outF, 'utf8') : '';
  const errTxt = existsSync(errF) ? readFileSync(errF, 'utf8') : '';
  ok(/这是一行普通日志/.test(outTxt), `stdout 进了 bot_out 那份：${outTxt.trim().slice(0, 60)}`);
  ok(/第二行 带 emoji/.test(outTxt), '第二行也在（emoji 没把它截断）');
  ok(/这是一行错误/.test(errTxt), `stderr 进了 bot_err 那份：${errTxt.trim().slice(0, 60)}`);
  ok(seen.filter((s) => s.startsWith('[INFO]')).length === 2, `★ 终端那边一行没少（tee 不是抢走，是复制；实际 ${seen.length} 次 console.log，其中 [INFO] 两行）`);
}

console.log('== ④ 退出前同步补写（force flush）==');
{
  const f = join(TMP, 'sync.log');
  bootLog(f, '悄悄排队的这一行');
  const n = flushBootLogSync(f);
  ok(n > 0 && existsSync(f) && /悄悄排队的这一行/.test(readFileSync(f, 'utf8')), '同步补写成功');
  ok(pendingBootLines(f) === 0, '补完队列清空');
}

console.log('== ⑤ 启动器不再重定向（这条事故的根因）==');
{
  const vbs = readFileSync(join(ROOT, 'tools', 'start_bot_hidden.vbs'), 'utf8');
  const cmdLine = (vbs.split(/\r?\n/).find((l) => /^\s*cmd\s*=/.test(l)) || '');
  ok(cmdLine && !/>>/.test(cmdLine), `★ start_bot_hidden.vbs 的 cmd 行里没有 >> 重定向了：${cmdLine.trim().slice(0, 90)}`);
  ok(/node src\\index\.js/.test(vbs), '还是照常 node src\\index.js');
  const idx = readFileSync(join(ROOT, 'src', 'index.js'), 'utf8');
  ok(/installBootLog\(/.test(idx), '★ index.js 启动就装了 boot_log（自己写日志）');
  const hl = readFileSync(join(ROOT, 'src', 'hidden_launch.js'), 'utf8');
  ok(/outs = \['ignore', 'ignore'\]/.test(hl), '★ 兜底 node 拉起时，日志打不开就退到 ignore（不再因为 EBUSY 起不来）');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
