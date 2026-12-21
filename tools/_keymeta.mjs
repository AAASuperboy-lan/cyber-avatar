// 比较各库 ext header 里的 key_meta（128 hex）与 salt，判断 .bak 与 PC 库是否同源
import { readFileSync } from 'node:fs';
const files = process.argv.slice(2);
for (const f of files) {
  let buf;
  try { buf = readFileSync(f); } catch (e) { console.log(`${f}: 读取失败 ${e.message}`); continue; }
  const head = buf.subarray(0, 1024);
  const hex = head.toString('latin1');
  const m = hex.match(/[0-9a-fA-F]{128}/);
  const salt = buf.subarray(1024, 1040).toString('hex');
  const size = buf.length;
  const pages = (size - 1024) / 4096;
  console.log(`${f.split(/[\\/]/).pop().padEnd(34)} size=${String(size).padStart(9)} pages=${String(pages).padStart(6)} salt=${salt} key_meta=${m ? m[0].slice(0, 24) + '…' + m[0].slice(-8) : '(无)'}`);
}
