#!/usr/bin/env node
// 一次跑完所有离线自测，只打印每个测试的结果行（全绿 / 哪条挂了）。
//   node tools/run_tests.mjs            # 跑全部
//   node tools/run_tests.mjs tone dedup # 只跑名字里含这些词的
//
// 为什么要这个脚本：这台机器上 PowerShell 管道捕获 node 输出会被沙箱拒（Access is denied），
// 所以这里用 spawnSync + **文件**重定向（不是管道）收集输出，再把关键行摘要出来。
import { readFileSync, writeFileSync, readdirSync, mkdirSync, openSync, closeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOOLS = join(ROOT, 'tools');
const OUT = join(ROOT, 'data', 'tmp', 'testruns');
mkdirSync(OUT, { recursive: true });

const filters = process.argv.slice(2);
// ⚠ 这些测试**会碰真实世界**，默认不跑（想跑就点名：node tools/run_tests.mjs recall print_virtual）：
//   test_recall         → 真的往群 100000011 发一条"撤回排查测试"再撤回
//   test_print_virtual  → 真的走 WPS COM 打印到虚拟打印机
//   test_browser        → 要拉起 Chromium（受限沙箱下起不来，会报命名管道被拒）
//   test_pc / test_actions / test_agent / test_coding_agent → 会真的调机器/模型能力
//     （test_agent 里的 web_search / web_open 也是真上网+真浏览器，已改成要 --live 才跑）
const LIVE = ['test_recall.mjs', 'test_print_virtual.mjs', 'test_browser.mjs'];
let files = readdirSync(TOOLS).filter((f) => /^test_.*\.mjs$/.test(f)).sort();
if (filters.length) files = files.filter((f) => filters.some((k) => f.includes(k)));
else files = files.filter((f) => !LIVE.includes(f));

const rows = [];
// 会真的调模型/CLI 的测试给更长的超时（test_coding_agent 实测能跑到 ~2 分钟，
// 卡在 120 秒会误报"超时"——它自己的报告其实已经 ok=true 了）
const SLOW = { 'test_coding_agent.mjs': 300, 'test_docx_args.mjs': 240, 'test_master.mjs': 180 };
for (const f of files) {
  const log = join(OUT, f.replace(/\.mjs$/, '.log'));
  const fd = openSync(log, 'w');
  const t0 = Date.now();
  const limitSec = Math.max(5, Number(process.env.TEST_TIMEOUT_SEC) || SLOW[f] || 120);
  const r = spawnSync(process.execPath, [join(TOOLS, f)], {
    cwd: ROOT, stdio: ['ignore', fd, fd], windowsHide: true,
    // ⚠ 2026-10-11：统一把"开发者模式日志"指到 data/tmp —— 有些测试会真的调工具，
    //   开发者模式开着时它们会写进她真实的 data/dev/toolcalls.jsonl（实测混进 20 条假工具名）。
    env: { ...process.env, CYBER_AVATAR_DEV_DIR: join(ROOT, 'data', 'tmp', 'devlogs') },
    timeout: limitSec * 1000,   // 卡住的（要联网/要开浏览器的）直接判掉，别把整批拖死
  });
  closeSync(fd);
  const timedOut = r.error && String(r.error.code || '') === 'ETIMEDOUT';
  const body = readFileSync(log, 'utf8');
  const summary = (body.split('\n').reverse().find((l) => /通过|失败|结果|assert/i.test(l)) || '').trim();
  const bad = body.split('\n').filter((l) => l.includes('✘')).slice(0, 5);
  rows.push({ file: f, code: timedOut ? 'timeout' : r.status, ms: Date.now() - t0, summary, bad, log });
}

let failed = 0;
console.log('\n================ 离线自测汇总 ================');
for (const r of rows) {
  const tag = r.code === 0 ? '✔' : (r.code === 'timeout' ? '⏱' : '✘');
  if (r.code !== 0) failed++;
  console.log(`${tag} ${r.file.padEnd(28)} ${String(Math.round(r.ms / 1000) + 's').padStart(5)}  ${r.code === 0 ? '' : (r.code === 'timeout' ? '超时(可能联网/开浏览器)  ' : 'exit=' + r.code + '  ')}${r.summary}`);
  for (const b of r.bad) console.log('      ' + b.trim());
}
console.log(`\n共 ${rows.length} 个测试，失败 ${failed} 个${failed ? '' : '（全绿）'}`);
writeFileSync(join(OUT, 'SUMMARY.txt'), rows.map((r) => `${r.code === 0 ? 'PASS' : (r.code === 'timeout' ? 'TIMEOUT' : 'FAIL')}\t${r.file}\t${r.summary}`).join('\n') + '\n', 'utf8');
process.exit(failed ? 1 : 0);
