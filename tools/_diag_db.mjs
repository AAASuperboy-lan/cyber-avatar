// 诊断：解密出的明文库为何 integrity_check 失败
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
const file = process.argv[2];
const db = new DatabaseSync(file, { readOnly: true, readBigInts: true });

console.log('integrity_check（前 20 行）:');
try {
  const rows = db.prepare('PRAGMA integrity_check').all();
  console.log(`  共 ${rows.length} 行`);
  for (const r of rows.slice(0, 20)) console.log('   ', Object.values(r)[0]);
} catch (e) { console.log('  失败:', e.message); }

console.log('\npage_count / page_size:');
for (const p of ['page_count', 'page_size', 'freelist_count', 'encoding', 'schema_version']) {
  try { console.log(`  ${p} = ${JSON.stringify(db.prepare(`PRAGMA ${p}`).get())}`); } catch (e) { console.log(`  ${p} 失败`); }
}

console.log('\n各表行数:');
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
for (const t of tables) {
  try {
    const c = db.prepare(`SELECT COUNT(*) AS c FROM "${t}"`).get();
    console.log(`  ${t}: ${c.c}`);
  } catch (e) { console.log(`  ${t}: 读取失败 (${e.message})`); }
}

// 页类型直方图
const buf = readFileSync(file);
const pages = buf.length / 4096;
const hist = new Map();
const bad = [];
for (let p = 0; p < pages; p++) {
  const t = buf[p * 4096];
  hist.set(t, (hist.get(t) || 0) + 1);
  if (![2, 5, 10, 13, 0].includes(t) && bad.length < 20) bad.push({ page: p + 1, type: t });
}
console.log('\n页首字节直方图:', [...hist.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(' '));
if (bad.length) console.log('异常页:', bad.map((b) => `#${b.page}=${b.type}`).join(' '));
db.close();
