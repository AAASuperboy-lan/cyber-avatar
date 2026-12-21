// 下载工具：node tools/_dl.mjs <url> <输出文件>
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';

const [url, out] = process.argv.slice(2);
if (!url || !out) { console.error('用法: node _dl.mjs <url> <outfile>'); process.exit(1); }
console.log('下载:', url);
console.log('保存:', out);
const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }, redirect: 'follow' });
if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
const total = Number(res.headers.get('content-length') || 0);
let got = 0;
const reader = res.body.getReader();
const ws = createWriteStream(out);
while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  got += value.length;
  ws.write(value);
  if (total && got % (8 * 1024 * 1024) < 65536) console.log(`... ${(got / 1048576).toFixed(1)} MB / ${(total / 1048576).toFixed(1)} MB`);
}
await new Promise((r) => ws.end(r));
console.log(`✔ 完成 ${(got / 1048576).toFixed(1)} MB`);
