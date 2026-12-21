// 取 qq_dump_db 的 Python 实现（含 SQLCipher 每页解密细节）与 sqlcipher 源码树
import { writeFile } from 'node:fs/promises';
const jobs = [
  ['qq_dump_db.py', 'https://gh-proxy.com/https://raw.githubusercontent.com/NapNeko/qq_dump_db/master/dump_qq_key_auto.py'],
  ['qq_dump_db_main.cpp', 'https://gh-proxy.com/https://raw.githubusercontent.com/NapNeko/qq_dump_db/master/main.cpp'],
  ['sqlcipher-tree.txt', 'https://gh-proxy.com/https://api.github.com/repos/sqlcipher/sqlcipher/git/trees/master?recursive=1'],
];
for (const [name, url] of jobs) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(25000), headers: { 'user-agent': 'Mozilla/5.0' } });
    if (!res.ok) { console.log(`[${res.status}] ${name}`); continue; }
    const t = await res.text();
    await writeFile('data/keyresearch/' + name, t, 'utf8');
    console.log(`OK ${name} ${t.length}`);
  } catch (e) { console.log(`[ERR ${e.name}] ${name}`); }
}
