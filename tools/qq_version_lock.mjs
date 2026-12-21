// QQ 版本锁：把 QQ 的实际运行版本钉死在 e.g. data/qq_version_pin.json 指定的构建上
// 每 5 分钟由计划任务调用一次；发现被改动就改回来并记日志
import fs from 'node:fs';
import path from 'node:path';

const root = 'C:\\Users\\<user>\\Desktop\\cyber-avatar';
const qqRoot = 'C:\\Program Files\\Tencent\\QQNT';
const cfgPath = path.join(qqRoot, 'versions', 'config.json');
const pinPath = path.join(root, 'data', 'qq_version_pin.json');
const logPath = path.join(root, 'data', 'qq_version_lock.log');

function log(msg) {
  const line = '[' + new Date().toLocaleString('zh-CN') + '] ' + msg + '\r\n';
  try { fs.appendFileSync(logPath, line); } catch { }
  console.log(line.trim());
}

// 读取钉住的版本
if (!fs.existsSync(pinPath)) {
  log('没有钉版本文件，创建默认（当前实际版本）');
  let cur = '';
  try { cur = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, '')).curVersion; } catch { }
  fs.writeFileSync(pinPath, JSON.stringify({ pinnedVersion: cur, note: 'QQ 版本锁：任何升级都会被改回这个构建' }, null, 2) + '\n', 'utf8');
}
let pin;
try { pin = JSON.parse(fs.readFileSync(pinPath, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { log('钉版本文件坏了: ' + e.message); process.exit(1); }
const pinned = (pin.pinnedVersion || '').trim();
if (!pinned) { log('钉版本为空，跳过'); process.exit(0); }

// 读取实际配置
if (!fs.existsSync(cfgPath)) { log('找不到 ' + cfgPath + '，跳过'); process.exit(0); }
let cfg;
try { cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { log('读 config.json 失败: ' + e.message); process.exit(1); }

if (cfg.curVersion !== pinned) {
  log('⚠ 检测到版本被改动: ' + cfg.curVersion + ' -> 改回 ' + pinned);
  cfg.baseVersion = pinned;
  cfg.curVersion = pinned;
  cfg.prevVersion = '';
  cfg.buildId = pinned.split('-')[1] || cfg.buildId;
  try {
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
    log('✓ 已改回 ' + pinned);
  } catch (e) { log('✗ 写入失败: ' + e.message); }
} else {
  // 静默：只在状态变化时写日志（每次运行都写会刷屏）
  const stateFile = path.join(root, 'data', 'qq_version_lock_state.txt');
  const now = 'ok:' + pinned;
  let prev = '';
  try { prev = fs.readFileSync(stateFile, 'utf8').trim(); } catch { }
  if (prev !== now) { fs.writeFileSync(stateFile, now, 'utf8'); log('版本锁正常：当前 ' + pinned); }
}

// 顺便报告：versions 目录里是否出现了别的版本（只提醒，不删）
try {
  const dirs = fs.readdirSync(path.join(qqRoot, 'versions'), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
  const others = dirs.filter(d => d !== pinned);
  if (others.length) {
    const stateFile2 = path.join(root, 'data', 'qq_version_lock_others.txt');
    const now = others.join(',');
    let prev = '';
    try { prev = fs.readFileSync(stateFile2, 'utf8').trim(); } catch { }
    if (prev !== now) { fs.writeFileSync(stateFile2, now, 'utf8'); log('注意：versions 目录里还有这些版本（未使用，可清理）: ' + now); }
  }
} catch { }
