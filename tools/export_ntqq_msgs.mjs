// 解析 NTQQ 明文库中的群聊/私聊消息（40800 protobuf -> 文本段）
// 用法: node tools/export_ntqq_msgs.mjs <明文库路径> [输出目录]
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const file = process.argv[2];
const outDir = process.argv[3] || 'data/ntqq_export';
if (!file) { console.error('用法: node tools/export_ntqq_msgs.mjs <明文库> [输出目录]'); process.exit(2); }
mkdirSync(outDir, { recursive: true });

const db = new DatabaseSync(file, { readOnly: true, readBigInts: true });
const num = (v) => (typeof v === 'bigint' ? Number(v) : Number(v ?? 0));

// ── 极简 protobuf 扫描：递归取 field 45101（文本）与 45002（段类型）────────────
function readVarint(buf, pos) {
  let result = 0n, shift = 0n, i = pos;
  while (i < buf.length) {
    const b = buf[i++];
    result |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) return { value: Number(result), pos: i };
    shift += 7n;
    if (shift > 63n) break;
  }
  return null;
}

function walk(buf, depth, sink, start = 0, end = buf.length) {
  let pos = start;
  while (pos < end) {
    const tag = readVarint(buf, pos);
    if (!tag) return;
    pos = tag.pos;
    const field = tag.value >>> 3;
    const wire = tag.value & 7;
    if (wire === 0) { const v = readVarint(buf, pos); if (!v) return; pos = v.pos; }
    else if (wire === 1) pos += 8;
    else if (wire === 2) {
      const len = readVarint(buf, pos);
      if (!len) return;
      pos = len.pos;
      const s = pos, e = pos + len.value;
      if (e > end || len.value < 0) return;
      if (field === 45101) sink.texts.push(buf.subarray(s, e).toString('utf8'));
      else if (field === 45002) sink.types.push(len.value);
      else if (field === 40800 || field === 40801 || field === 40600 || field === 45001 || field === 45102) {
        if (depth < 4) walk(buf, depth + 1, sink, s, e);
      }
      pos = e;
    } else if (wire === 5) pos += 4;
    else return;
  }
}

function parseContent(blob) {
  if (!blob || !blob.length) return { text: '', types: [] };
  const sink = { texts: [], types: [] };
  try { walk(Buffer.from(blob), 0, sink); } catch { /* 忽略解析异常 */ }
  return { text: sink.texts.join('').trim(), types: sink.types, segments: sink.texts.length };
}

function columns(table) {
  return db.prepare(`PRAGMA table_info(${table})`).all().map((r) => String(r.name));
}

function dumpMessages(table, kind) {
  const cols = columns(table);
  if (!cols.includes('40800')) return { rows: [], cols };
  const wanted = ['40001', '40050', '40013', '40020', '40033', '40021', '40030', '40011', '40800'].filter((c) => cols.includes(c));
  const rows = db.prepare(`SELECT ${wanted.map((c) => `"${c}"`).join(',')} FROM ${table}`).all();
  const out = [];
  for (const r of rows) {
    const parsed = parseContent(r['40800']);
    if (!parsed.text) continue;
    out.push({
      kind,
      mid: String(r['40001'] ?? ''),
      t: num(r['40050']),
      dir: num(r['40013']) - 0 ? num(r['40013']) : -1,
      sender_uid: String(r['40020'] ?? ''),
      sender_qq: String(r['40033'] ?? ''),
      peer: String(r['40021'] ?? ''),       // 群号 / 会话对象
      peer_qq: String(r['40030'] ?? ''),
      msg_type: num(r['40011']),
      text: parsed.text,
      segments: parsed.segments,
    });
  }
  return { rows: out, cols, total: rows.length };
}

const result = {};
for (const [table, kind] of [['group_msg_table', 'group'], ['c2c_msg_table', 'c2c']]) {
  try {
    const d = dumpMessages(table, kind);
    result[table] = d;
    console.log(`\n=== ${table} (${kind}) ===`);
    console.log(`列: ${(d.cols || []).join(', ')}`);
    console.log(`有文本的消息: ${d.rows.length} / 共 ${d.total ?? 0}`);
    if (d.rows.length) {
      const t0 = Math.min(...d.rows.map((r) => r.t));
      const t1 = Math.max(...d.rows.map((r) => r.t));
      console.log(`时间范围: ${new Date(t0 * 1000).toLocaleString()} ~ ${new Date(t1 * 1000).toLocaleString()}`);
      const byPeer = new Map();
      for (const r of d.rows) byPeer.set(r.peer, (byPeer.get(r.peer) || 0) + 1);
      const top = [...byPeer.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
      console.log(`按会话统计（前 20）:`);
      for (const [p, c] of top) console.log(`   ${p}: ${c}`);
      console.log('样例 5 条:');
      for (const r of d.rows.slice(-5)) {
        console.log(`   [${new Date(r.t * 1000).toLocaleString()}] ${r.sender_qq} (${r.peer}): ${r.text.slice(0, 60)}`);
      }
    }
    writeFileSync(path.join(outDir, `${table}.jsonl`), d.rows.map((r) => JSON.stringify(r)).join('\n'), 'utf8');
  } catch (e) {
    console.log(`\n=== ${table} === 读取失败: ${e.message}`);
  }
}

// 群号 -> 群名（如果库里有）
try {
  const names = db.prepare('SELECT * FROM group_info_table LIMIT 1').all();
  if (names.length) console.log('\ngroup_info_table 列:', Object.keys(names[0]).join(', '));
} catch { /* ignore */ }

db.close();
console.log(`\n输出目录: ${outDir}`);
