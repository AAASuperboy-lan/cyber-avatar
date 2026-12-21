// 探针：已知 enc_key 正确（login.db HMAC 通过），枚举 page-1 的密文/IV 布局，找出能解出 SQLite 头的组合
import { readFileSync } from 'node:fs';
import crypto from 'node:crypto';

const PAGE = 4096;
const file = process.argv[2] || 'data/dbcopy/login.db';
const pass = Buffer.from(process.argv[3] || 'BD156D6710D54D8782F4', 'latin1');
const buf = readFileSync(file);
const sc = buf.subarray(1024);
const page1 = sc.subarray(0, PAGE);
const salt = page1.subarray(0, 16);
const encKey = crypto.pbkdf2Sync(pass, salt, 4000, 32, 'sha512');
console.log('encKey', encKey.toString('hex'));

function tryLayout(start, ivOff, len) {
  const encrypted = page1.subarray(start, start + len);
  const iv = page1.subarray(ivOff, ivOff + 16);
  if (encrypted.length % 16 !== 0) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-cbc', encKey, iv);
    d.setAutoPadding(false);
    const out = Buffer.concat([d.update(encrypted), d.final()]);
    return { out, ivOff, start, len };
  } catch { return null; }
}

const rows = [];
for (const start of [0, 16]) {
  for (let ivOff = 3984; ivOff <= 4080; ivOff += 16) {
    for (const len of [ivOff - start, 4096 - start, ivOff - start - 0]) {
      if (len <= 0 || (start + len) > 4096) continue;
      const r = tryLayout(start, ivOff, len);
      if (!r) continue;
      const head = r.out.subarray(0, 24);
      const ascii = head.toString('latin1').replace(/[^\x20-\x7e]/g, '.');
      const score = /SQLite format 3/.test(r.out.subarray(0, 32).toString('latin1')) ? 'HIT' : '';
      rows.push(`start=${String(start).padStart(2)} ivOff=${ivOff} len=${String(len).padStart(4)} | ${head.toString('hex')} | ${ascii} ${score}`);
    }
  }
}
// 去重
console.log([...new Set(rows)].join('\n'));
