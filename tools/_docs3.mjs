// 关键线索：login.db（固定硬编码密钥）是否存有 nt_msg 的 per-account key
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
const OUT = path.resolve('data/keyresearch');
const base = 'https://gh-proxy.com/https://raw.githubusercontent.com/QQBackup/QQDecrypt/main/';
const files = [
  ['login-index.md', 'docs/database/db_file_analysis/login/index.md'],
  ['login_table.md', 'docs/database/db_file_analysis/login/login_table.md'],
  ['QQCachePath.vue', 'docs/.vitepress/theme/components/QQCachePath.vue'],
  ['config.mts', 'docs/.vitepress/config.mts'],
  ['db_file_analysis-index.md', 'docs/database/db_file_analysis/index.md'],
];
for (const [name, p] of files) {
  try {
    const res = await fetch(base + p, { signal: AbortSignal.timeout(25000), headers: { 'user-agent': 'Mozilla/5.0' } });
    if (!res.ok) { console.log(`[${res.status}] ${name}`); continue; }
    const t = await res.text();
    await writeFile(path.join(OUT, name), t, 'utf8');
    console.log(`OK ${name} ${t.length}`);
  } catch (e) { console.log(`[ERR ${e.name}] ${name}`); }
}
