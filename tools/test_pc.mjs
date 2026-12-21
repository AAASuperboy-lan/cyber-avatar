// 电脑操作层自测（不连 QQ、不动真配置）
import { copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
process.env.CYBER_AVATAR_CONFIG = fileURLToPath(new URL('../data/_test_config.json', import.meta.url));
if (existsSync(new URL('../config.json', import.meta.url))) {
  copyFileSync(new URL('../config.json', import.meta.url), new URL('../data/_test_config.json', import.meta.url));
}
const pc = await import('../src/pc_tools.js');

const steps = [
  ['系统信息', () => pc.pcSysinfo()],
  ['跑命令 echo', () => pc.pcShell('Write-Output "hello from pc_shell"; (Get-Date).ToString("HH:mm:ss")')],
  ['危险命令拦截', () => pc.pcShell('shutdown /s /t 0')],
  ['列目录', () => Promise.resolve(pc.pcListDir('data'))],
  ['写/读文件', () => { pc.pcWriteFile('data/tmp/_pc_test.txt', '剑灵电脑操作测试'); return Promise.resolve(pc.pcReadFile('data/tmp/_pc_test.txt')); }],
  ['找文件', () => pc.pcSearchFiles('package*.json', '.')],
  ['剪贴板', () => pc.pcClipboard('set', '剑灵剪贴板测试').then(() => pc.pcClipboard('get'))],
  ['窗口列表', () => pc.pcWindows('list')],
  ['进程', () => pc.pcProcesses('list')],
  ['桌面截图', () => pc.pcScreenshot({})],
  ['打开记事本', () => pc.pcOpenApp('记事本')],
  ['DSH 当工具（headless）', () => pc.pcHarness('只回答两个字：在线', { timeoutMs: 180000 })],
];

for (const [label, fn] of steps) {
  let out;
  try { out = await fn(); } catch (e) { out = `EXCEPTION: ${e.message}`; }
  console.log(`\n===== ${label} =====`);
  console.log(String(out).slice(0, 600));
}
