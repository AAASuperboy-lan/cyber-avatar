#!/usr/bin/env node
// 🧹 2026-11-07：内存吃紧时的应急开关（QQ 封着，NapCat 在空转）
//
// 用法：
//   node tools\napcat_switch.mjs --off    停掉 napcat 容器（立刻腾 ~1.2G）
//   node tools\napcat_switch.mjs --on     拉起来（申诉通过后扫码用）
//   node tools\napcat_switch.mjs --status 看容器状态
//
// 说明：停掉只是不重连，不动任何数据；她的记忆、对话、日志都在 data/ 里，跟容器无关。
import { execFileSync } from 'node:child_process';

const DISTRO = 'napcat-docker';
const CONTAINER = 'napcat';

function wsl(args) {
  try {
    return execFileSync('wsl', ['-d', DISTRO, 'docker', ...args], { encoding: 'utf8' }).trim();
  } catch (e) {
    return 'ERR: ' + String(e.message || '').slice(0, 120);
  }
}

const arg = process.argv[2] || '--status';

if (arg === '--off') {
  console.log(wsl(['stop', CONTAINER]));
  console.log('napcat 已停。内存应该马上回来；要恢复用 --on，然后扫二维码。');
} else if (arg === '--on') {
  console.log(wsl(['start', CONTAINER]));
  console.log('napcat 已启动。看二维码：wsl -d ' + DISTRO + ' docker logs --tail 30 ' + CONTAINER);
} else {
  console.log(wsl(['ps', '-a', '--filter', 'name=' + CONTAINER, '--format', '{{.Names}}  {{.Status}}']));
}
