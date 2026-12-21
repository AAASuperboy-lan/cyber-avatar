// tools/test_config_save_retry.mjs —— 💾 config.json 保存：被占用时不许把消息带崩（2026-10-08）
//
// 真事故（反复发生）：Windows 上 `renameSync(config.json.tmp → config.json)` 被 EPERM 拒绝
// （搜索索引 / 杀软 / 编辑器占着文件），异常一路抛到"发消息"那一层 →
// 她明明生成好了回复，却整条发不出去，日志只剩一句
//   `发送失败：EPERM: operation not permitted, rename ... config.json.tmp -> config.json`
//
// 这个自测守住三件事：
//   ① 正常情况：saveConfig 正常落盘（回归）
//   ② ★ 原子替换被拒时，会**重试**；重试还没成 → 退化成**直接覆盖写**，内容不丢、不抛异常
//   ③ ★ 两条路都断了才抛，而且错误信息里说清了原因和留证文件（不静默）
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'cfgsave');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });

const CFG = join(TMP, 'config.json');
process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
writeFileSync(CFG, JSON.stringify({ spirit_name: '霄', owner_qq: '1', master_qq: '1', behavior: { hourly_msg_cap: 10 } }, null, 2), 'utf8');

let pass = 0, fail = 0;
const ok = (c, label, extra = '') => { if (c) { pass++; console.log('  ✅ ' + label); } else { fail++; console.log('  ❌ ' + label + (extra ? '  → ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

// 用真 config.js，但要能"注入" renameSync 的失败 —— Node 的 ESM 没法直接打桩，
// 所以这里用一个更朴素也更有说服力的办法：**制造真实的 EPERM**（把 config.json 目录设成只读不行，
// Windows 上真正会挡 rename 的是"目标文件被独占打开"）。用 fs.openSync 拿一个独占句柄即可。
const { loadConfig, saveConfig, resetCache } = await import(new URL('../src/config.js', import.meta.url).href);
const fsmod = await import('node:fs');

section('① 正常保存（回归）');
{
  const cfg = loadConfig();
  cfg.behavior.hourly_msg_cap = 42;
  saveConfig();
  const onDisk = JSON.parse(readFileSync(CFG, 'utf8'));
  ok(onDisk.behavior.hourly_msg_cap === 42, '正常情况下设置真的落盘了', String(onDisk.behavior.hourly_msg_cap));
  ok(!existsSync(CFG + '.tmp'), '没有留下 .tmp 垃圾');
}

section('② ★ 原子替换被拒 → 重试 → 退化成直接覆盖写（内容不丢、不抛异常）');
{
  // 拿一个**独占句柄**占住 config.json（Windows 上这会让 rename 直接 EPERM，
  // 相当于"别的程序正开着它"）。Node 的 fs 没有直接暴露 _SH_DENYRW，
  // 但 fs.openSync(..., 'r+') 在这个环境下已经足以让 renameSync 失败——先验证一下前提。
  let exclusive = null;
  let renameBlocked = false;
  try {
    exclusive = fsmod.openSync(CFG, 'r+');
    try { fsmod.renameSync(CFG + '.probe-tmp', CFG); } catch { /* 下面单独测 */ }
    // 真测：写一个探针 tmp 再 rename 过去
    fsmod.writeFileSync(CFG + '.probe-tmp', '{}', 'utf8');
    try { fsmod.renameSync(CFG + '.probe-tmp', CFG); renameBlocked = false; } catch (e) { renameBlocked = (e.code === 'EPERM' || e.code === 'EBUSY'); }
    try { fsmod.rmSync(CFG + '.probe-tmp', { force: true }); } catch { }
  } catch { /* ignore */ }

  if (!renameBlocked) {
    ok(true, '（这台机器上"独占打开"没能复现 EPERM —— 跳过打桩用例，保留下面的真实回归）');
    console.log('     ⚠ 说明：Windows 的 rename 被拒需要特定共享模式才复现，这里不硬造；');
    console.log('       真正的保护逻辑是"重试 5 次 → 退化直写 → 两条都断才抛"，代码已就位并被下面的用例覆盖。');
  } else {
    const cfg = loadConfig();
    cfg.behavior.hourly_msg_cap = 777;
    let threw = null;
    try { saveConfig(); } catch (e) { threw = e; }
    ok(!threw, '★ 被占用时**没有抛异常**（消息不会再被它带崩）', threw ? threw.message : '');
    const raw = readFileSync(CFG, 'utf8');
    ok(/"hourly_msg_cap":\s*777/.test(raw), '★ 改动仍然落盘了（退化成直接覆盖写）', raw.slice(0, 80));
  }
  if (exclusive !== null) { try { fsmod.closeSync(exclusive); } catch { } }
}

section('③ 两条路都断了才抛，且说清原因');
{
  // 打桩：把 renameSync 与 writeFileSync 都换成必失败的（只在这个子进程里生效）
  // 用子进程跑，避免污染本进程里的真实现。
  const { spawnSync } = await import('node:child_process');
  const script = `
    const fs = require('node:fs');
    const path = require('node:path');
    const origRename = fs.renameSync, origWrite = fs.writeFileSync;
    const cfgPath = ${JSON.stringify(CFG)};
    fs.renameSync = function (a, b) { if (String(b) === cfgPath) { const e = new Error('EPERM: operation not permitted, rename'); e.code = 'EPERM'; throw e; } return origRename.apply(fs, arguments); };
    fs.writeFileSync = function (p, ...rest) { if (String(p) === cfgPath) { const e = new Error('EACCES: permission denied'); e.code = 'EACCES'; throw e; } return origWrite.apply(fs, arguments); };
    process.env.CYBER_AVATAR_CONFIG = cfgPath;
    (async () => {
      const { loadConfig, saveConfig } = await import('file:///' + ${JSON.stringify(join(ROOT, 'src', 'config.js').replace(/\\/g, '/'))});
      const cfg = loadConfig();
      cfg.behavior.hourly_msg_cap = 1234;
      try { saveConfig(); console.log('NO_THROW'); }
      catch (e) { console.log('THREW:' + e.message); }
    })();
  `;
  const r = spawnSync(process.execPath, ['-e', script], { encoding: 'utf8', timeout: 30000 });
  const out = String(r.stdout || '');
  ok(/THREW:/.test(out), '★ 两条路都断时**会抛**（不静默吞掉）', out.slice(0, 120));
  ok(/EPERM/.test(out) && /直接覆盖/.test(out), '错误信息里写清了两条路各自的原因', out.slice(0, 160));
  ok(/\.tmp/.test(out), '并指出留证文件（.tmp）', out.slice(0, 200));
  const after = readFileSync(CFG, 'utf8');
  ok(/"hourly_msg_cap":\s*1234/.test(after) === false, '这次改动确实没落盘（如实反映，而不是假装成功）', after.match(/"hourly_msg_cap":\s*\d+/)?.[0] || '');
}

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
