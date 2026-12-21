// 抓 SQLCipher 源码关键文件 + NapCat 取密钥工具说明，用于自研纯离线解密器
import { writeFile } from 'node:fs/promises';
const jobs = [
  ['sqlcipher-crypto.c', 'https://gh-proxy.com/https://raw.githubusercontent.com/sqlcipher/sqlcipher/master/src/crypto.c'],
  ['sqlcipher-crypto_impl.c', 'https://gh-proxy.com/https://raw.githubusercontent.com/sqlcipher/sqlcipher/master/src/crypto_impl.c'],
  ['qq_dump_db-README.md', 'https://gh-proxy.com/https://raw.githubusercontent.com/NapNeko/qq_dump_db/master/README.md'],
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
