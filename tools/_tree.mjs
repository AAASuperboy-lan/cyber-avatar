// 拉取 QQDecrypt 文档库目录树，找到 Windows NTQQ 密钥提取教程路径（结果写文件，避免管道问题）
import { writeFile } from 'node:fs/promises';
const mirrors = [
  (u) => 'https://gh-proxy.com/' + u,
  (u) => u,
  (u) => 'https://ghproxy.net/' + u,
];
const url = 'https://api.github.com/repos/QQBackup/QQDecrypt/git/trees/main?recursive=1';
const lines = [];
for (const m of mirrors) {
  const u = m(url);
  try {
    const res = await fetch(u, { signal: AbortSignal.timeout(25000), headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/vnd.github+json' } });
    if (!res.ok) { lines.push(`[${res.status}] ${u}`); continue; }
    const j = await res.json();
    const files = (j.tree || []).filter((n) => n.type === 'blob').map((n) => n.path);
    lines.push(`TREE(${files.length}) via ${u}`);
    lines.push(...files);
    break;
  } catch (e) { lines.push(`[ERR ${e.name}] ${u}`); }
}
await writeFile('data/keyresearch/tree.txt', lines.join('\n'), 'utf8');
