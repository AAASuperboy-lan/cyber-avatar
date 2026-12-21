// 探针 2：确定 reserved 字节与页布局，找到能通过 integrity_check 的输出方式
import { readFileSync, writeFileSync } from 'node:fs';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const file = process.argv[2];
const keyHex = process.argv[3];
const PAGE = 4096, RESERVE = 48, SALT = 16, IV = 16, MAGIC = 'SQLite format 3\u0000';
const buf = readFileSync(file);
const sc = buf.subarray(1024);
const pages = Math.floor(sc.length / PAGE);
const encKey = Buffer.from(keyHex, 'hex');

function dec(pageRaw, pgno) {
  const start = pgno === 1 ? SALT : 0;
  const dataEnd = PAGE - RESERVE;
  const enc = pageRaw.subarray(start, dataEnd);
  const iv = pageRaw.subarray(dataEnd, dataEnd + IV);
  const d = crypto.createDecipheriv('aes-256-cbc', encKey, iv);
  d.setAutoPadding(false);
  return Buffer.concat([d.update(enc), d.final()]);
}

function build(reservedByte, layout) {
  const out = Buffer.alloc(pages * PAGE);
  for (let pgno = 1; pgno <= pages; pgno++) {
    const raw = sc.subarray((pgno - 1) * PAGE, pgno * PAGE);
    const d = dec(raw, pgno);
    const off = (pgno - 1) * PAGE;
    if (pgno === 1) {
      Buffer.from(MAGIC, 'latin1').copy(out, off);
      d.copy(out, off + 16);
      out.writeUInt16BE(PAGE, off + 16);
      out[off + 20] = reservedByte;
      out.writeUInt32BE(pages, off + 28);
    } else if (layout === 'pad-front') {
      // 密文内容(4048) 放在页尾（"cell content area" 从末尾开始）→ 不对，保持前对齐
      d.copy(out, off);
    } else {
      d.copy(out, off);
    }
  }
  return out;
}

function report(name, buffer) {
  const tmp = `data/dbcopy/_probe_${name}.db`;
  writeFileSync(tmp, buffer);
  const db = new DatabaseSync(tmp, { readOnly: true, readBigInts: true });
  let integ = [];
  try { integ = db.prepare('PRAGMA integrity_check').all().map((r) => Object.values(r)[0].split('\n')[0]); } catch (e) { integ = ['ERR ' + e.message]; }
  const n = integ.length;
  let count = 'n/a';
  try { count = String(db.prepare('SELECT COUNT(*) AS c FROM group_msg_table').get().c); } catch (e) { count = 'ERR ' + e.message; }
  // 页 2 的 btree 头
  const p2 = buffer.subarray(PAGE, PAGE * 2);
  const cells = p2.readUInt16BE(3);
  const contentStart = p2.readUInt16BE(5);
  const frag = p2[7];
  console.log(`${name}: integrity 行数=${n} 首行=${integ[0]}`);
  console.log(`    group_msg_table 行数=${count}  页2: type=${p2[0]} cells=${cells} contentStart=${contentStart} frag=${frag}`);
  db.close();
  return { name, integ, count };
}

for (const r of [0, 48, 80]) {
  report(`reserved${r}`, build(r));
}
