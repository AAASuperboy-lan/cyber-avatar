// 搜集 NTQQ 数据库离线解密（密钥推导）资料，保存到 data/keyresearch/
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const OUT = path.resolve('data/keyresearch');
await mkdir(OUT, { recursive: true });

const targets = [
  ['qq-win-db-key-README.md', 'https://raw.githubusercontent.com/QQBackup/qq-win-db-key/master/README.md'],
  ['nt_msg_db_util-README.md', 'https://raw.githubusercontent.com/QQBackup/nt_msg_db_util/master/README.md'],
  ['qq-nt-db-README.md', 'https://raw.githubusercontent.com/Mythologyli/qq-nt-db/master/README.md'],
  ['NTQQ-Linux-DB-Key-Research.md', 'https://raw.githubusercontent.com/QQBackup/QQDecrypt/main/docs/research/NTQQ-Linux-DB-Key-Research.md'],
];

const mirrors = [
  (u) => u,
  (u) => u.replace('https://raw.githubusercontent.com/', 'https://gh-proxy.com/https://raw.githubusercontent.com/'),
  (u) => u.replace('https://raw.githubusercontent.com/', 'https://ghproxy.net/https://raw.githubusercontent.com/'),
  (u) => u.replace('https://raw.githubusercontent.com/', 'https://raw.gitmirror.com/'),
];

for (const [name, url] of targets) {
  let ok = false;
  for (const m of mirrors) {
    const u = m(url);
    try {
      const ctl = AbortSignal.timeout(20000);
      const res = await fetch(u, { signal: ctl, headers: { 'user-agent': 'Mozilla/5.0' } });
      if (!res.ok) { console.log(`[${res.status}] ${u}`); continue; }
      const text = await res.text();
      if (text.trim().length < 40) { console.log(`[empty ${text.length}] ${u}`); continue; }
      await writeFile(path.join(OUT, name), text, 'utf8');
      console.log(`OK ${name} <- ${u} (${text.length} chars)`);
      ok = true;
      break;
    } catch (e) {
      console.log(`[ERR ${e.name}] ${u}`);
    }
  }
  if (!ok) console.log(`FAILED ${name}`);
}
