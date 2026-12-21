// 检查解密出的明文库是否可以正确读出数据
import { DatabaseSync } from 'node:sqlite';
const file = process.argv[2];
const db = new DatabaseSync(file, { readOnly: true });
const integ = db.prepare('PRAGMA integrity_check').all();
console.log('integrity_check:');
for (const r of integ) console.log('  ', JSON.stringify(r));
console.log('\n表定义:');
for (const r of db.prepare("SELECT type,name,sql FROM sqlite_master").all()) {
  console.log(`  [${r.type}] ${r.name}: ${(r.sql || '').slice(0, 120)}`);
}
console.log('\nlogin_table 行:');
try {
  const rows = db.prepare('SELECT * FROM login_table').all();
  for (const r of rows) {
    const out = {};
    for (const [k, v] of Object.entries(r)) {
      if (Buffer.isBuffer(v)) out[k] = `<buf ${v.length}B ${v.subarray(0, 8).toString('hex')}...>`;
      else out[k] = v;
    }
    console.log('  ', JSON.stringify(out));
  }
} catch (e) { console.log('  读取失败:', e.message); }
db.close();
