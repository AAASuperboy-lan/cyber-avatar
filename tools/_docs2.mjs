// 抓取 QQDecrypt 关键文档（Windows 密钥提取 / 解密流程 / GPro）
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
const OUT = path.resolve('data/keyresearch');
await mkdir(OUT, { recursive: true });
const base = 'https://gh-proxy.com/https://raw.githubusercontent.com/QQBackup/QQDecrypt/main/';
const files = [
  ['NTQQ-Windows.md', 'docs/decrypt/extract/NTQQ%20(Windows).md'],
  ['decrypt_db.md', 'docs/decrypt/decrypt_db.md'],
  ['decrypt_description.md', 'docs/decrypt/description.md'],
  ['gpro-index.md', 'docs/database/db_file_analysis/gpro/index.md'],
  ['GproKeyCalculator.vue', 'docs/.vitepress/theme/components/GproKeyCalculator.vue'],
  ['HashCalculator.vue', 'docs/.vitepress/theme/components/HashCalculator.vue'],
  ['read_db.md', 'docs/database/read_db.md'],
  ['message_export.md', 'docs/database/message_export.md'],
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
