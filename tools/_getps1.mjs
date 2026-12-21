// 读取官方密钥提取脚本，判断是否必须动态调试 QQ 进程
import { writeFile } from 'node:fs/promises';
const base = 'https://gh-proxy.com/https://raw.githubusercontent.com/QQBackup/qq-win-db-key/master/';
const files = [
  ['windows_ntqq_get_key.ps1', 'scripts/windows/ntqq/windows_ntqq_get_key.ps1'],
  ['ntqq-dump-key.h', 'scripts/windows/ntqq/ntqq-dump-key.h'],
];
for (const [name, p] of files) {
  try {
    const res = await fetch(base + p, { signal: AbortSignal.timeout(25000), headers: { 'user-agent': 'Mozilla/5.0' } });
    if (!res.ok) { console.log(`[${res.status}] ${name}`); continue; }
    const t = await res.text();
    await writeFile('data/keyresearch/' + name, t, 'utf8');
    console.log(`OK ${name} ${t.length}`);
  } catch (e) { console.log(`[ERR ${e.name}] ${name}`); }
}
