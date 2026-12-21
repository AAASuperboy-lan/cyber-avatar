// 探查 .bak 里 4 个数据库的结构（是否 NTQQ 格式、ext header 大小、salt、字符串线索）
import { readFileSync } from 'node:fs';
import { globSync } from 'node:fs';
import path from 'node:path';

const dir = process.argv[2] || 'data/dbcopy/dahao_bak/db';
const files = globSync(path.join(dir, '*'));
for (const f of files) {
  const buf = readFileSync(f);
  console.log(`\n=== ${path.basename(f)} (${buf.length} bytes) ===`);
  console.log(`  head16: ${JSON.stringify(buf.subarray(0, 16).toString('latin1'))}`);
  console.log(`  head32 hex: ${buf.subarray(0, 32).toString('hex')}`);
  // 找 "SQLite format 3" 或 "SQLite header 3"
  for (const magic of ['SQLite format 3\u0000', 'SQLite header 3\u0000']) {
    const idx = buf.indexOf(Buffer.from(magic, 'latin1'));
    if (idx >= 0) console.log(`  含 ${JSON.stringify(magic)} @ ${idx}`);
  }
  // ext header 里可打印字符串
  const strs = [];
  const head = buf.subarray(0, 1024);
  let cur = '';
  for (let i = 0; i < head.length; i++) {
    const b = head[i];
    if (b >= 32 && b < 127) cur += String.fromCharCode(b);
    else { if (cur.length >= 6) strs.push(cur); cur = ''; }
  }
  if (cur.length >= 6) strs.push(cur);
  console.log(`  ext header 可打印串: ${strs.slice(0, 12).join(' | ').slice(0, 300)}`);
  // 1024 之后的 salt
  if (buf.length > 1040) console.log(`  1024 处起 16 字节: ${buf.subarray(1024, 1040).toString('hex')}`);
  const usable = buf.length - 1024;
  console.log(`  (len-1024)%4096 = ${usable % 4096}`);
}
