// 取 opencodex / opencode 的安装与用法说明
import { writeFile } from 'node:fs/promises';
const jobs = [
  ['opencodex-README.md', 'https://gh-proxy.com/https://raw.githubusercontent.com/lidge-jun/opencodex/main/README.md'],
  ['opencode-README.md', 'https://gh-proxy.com/https://raw.githubusercontent.com/sst/opencode/dev/README.md'],
  ['opencode-primer-cli.md', 'https://gh-proxy.com/https://raw.githubusercontent.com/wesammustafa/opencode-primer/main/docs/reference/cli.md'],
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
