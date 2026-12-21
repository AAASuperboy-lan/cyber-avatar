#!/usr/bin/env node
// 纯离线 NTQQ SQLCipher v4 解密器（无第三方依赖，只用 node:crypto / node:sqlite）
//
// 用法：
//   node tools/ntqq_decrypt.mjs --salt "<db路径>"                      # 打印 salt / 页数
//   node tools/ntqq_decrypt.mjs --db <库> --key-ascii BD156D6710D54D8782F4 --out out.db   # 固定口令
//   node tools/ntqq_decrypt.mjs --db <库> --key-hex <64hex> --out out.db                  # 内存扫到的原始 key
//   node tools/ntqq_decrypt.mjs --db <库> --key-hex <64hex> --verify                      # 只校验
//   node tools/ntqq_decrypt.mjs --db <库> --key-hex <64hex> --out out.db --tables         # 解密后列出表
//
// 实测参数（QQ 9.9.x / login.db 已验证）：
//   ext_header=1024, page=4096, salt=16, iv=16, hmac=20, reserve=48
//   第 1 页：密文 = page[16 : 4048]，IV = page[4048 : 4064]，HMAC-SHA1 = page[4064 : 4084]
//   其余页：密文 = page[0 : 4048]，IV = page[4048 : 4064]
//   enc_key  = PBKDF2-HMAC-SHA512(pass, salt, 4000, 32)   ← ASCII 口令模式
//   明文第 1 页 = "SQLite format 3\0" + 解密出的 4032 字节
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import crypto from 'node:crypto';

const PAGE = 4096;
const SALT_SZ = 16;
const IV_SZ = 16;
const HMAC_SZ = 20;
const RESERVE = 48;
const EXT_HEADER = 1024;
const KDF_ITER = 4000;
const HMAC_MASK = 0x3a;
const FAST_ITER = 2;
const FAKE_MAGIC = 'SQLite header 3\u0000';
const MAGIC = 'SQLite format 3\u0000';

let DatabaseSync = null;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { /* 旧 Node 无 */ }

function argVal(name, def) {
  const i = process.argv.indexOf(name);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) return process.argv[i + 1];
  const eq = process.argv.find((a) => a.startsWith(name + '='));
  return eq ? eq.slice(name.length + 1) : def;
}
const hasFlag = (n) => process.argv.includes(n);

function readDb(file) {
  const buf = readFileSync(file);
  if (buf.length < EXT_HEADER + PAGE) throw new Error(`文件太小：${buf.length}`);
  const magic = buf.subarray(0, 16).toString('latin1');
  const header = magic === FAKE_MAGIC ? EXT_HEADER : 0;
  const sc = buf.subarray(header);
  return { raw: buf, header, sc, pages: Math.floor(sc.length / PAGE) };
}

function decryptPage(pageBuf, encKey, pgno) {
  const start = pgno === 1 ? SALT_SZ : 0;
  const dataEnd = pageBuf.length - RESERVE;
  const encrypted = pageBuf.subarray(start, dataEnd);
  const iv = pageBuf.subarray(dataEnd, dataEnd + IV_SZ);
  const d = crypto.createDecipheriv('aes-256-cbc', encKey, iv);
  d.setAutoPadding(false);
  return Buffer.concat([d.update(encrypted), d.final()]);
}

function page1Hmac(pageBuf, encKey) {
  const hs = Buffer.alloc(SALT_SZ);
  for (let i = 0; i < SALT_SZ; i++) hs[i] = pageBuf[i] ^ HMAC_MASK;
  const hmacKey = crypto.pbkdf2Sync(encKey, hs, FAST_ITER, 32, 'sha512');
  const dataEnd = pageBuf.length - RESERVE;
  const content = pageBuf.subarray(SALT_SZ, dataEnd);
  const iv = pageBuf.subarray(dataEnd, dataEnd + IV_SZ);
  const pg = Buffer.alloc(4);
  pg.writeUInt32LE(1, 0);
  return crypto.createHmac('sha1', hmacKey).update(Buffer.concat([content, iv, pg])).digest();
}

function plainHeaderInfo(dec1) {
  // dec1 = 明文第 1 页的 [16:4048] 部分
  return {
    pageSize: dec1.readUInt16BE(0),
    writeVer: dec1[2],
    readVer: dec1[3],
    reserved: dec1[4],
    changeCounter: dec1.readUInt32BE(8),
    pageCount: dec1.readUInt32BE(12),
  };
}

function buildPlain(dbInfo, encKey, reservedByte) {
  const { sc, pages } = dbInfo;
  const out = Buffer.alloc(pages * PAGE);
  for (let pgno = 1; pgno <= pages; pgno++) {
    const start = (pgno - 1) * PAGE;
    const raw = sc.subarray(start, start + PAGE);
    const dec = decryptPage(raw, encKey, pgno);
    const off = start;
    if (pgno === 1) {
      Buffer.from(MAGIC, 'latin1').copy(out, off);
      dec.copy(out, off + SALT_SZ);
      out.writeUInt16BE(PAGE, off + 16);
      out[off + 20] = reservedByte;
      out.writeUInt32BE(pages, off + 28);
    } else {
      dec.copy(out, off);
    }
  }
  return out;
}

function validatePlain(buf, tmpFile, expectPages) {
  if (!DatabaseSync) return { ok: null, note: 'node:sqlite 不可用' };
  writeFileSync(tmpFile, buf);
  try {
    const db = new DatabaseSync(tmpFile, { readOnly: true });
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
    const integ = db.prepare('PRAGMA integrity_check').all();
    db.close();
    const integOk = integ.length === 1 && Object.values(integ[0])[0] === 'ok';
    return { ok: tables.length > 0, tables, integOk, expectPages };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  } finally {
    try { unlinkSync(tmpFile); } catch { /* ignore */ }
  }
}

// ── 主流程 ───────────────────────────────────────────────────────────────────
const saltPath = argVal('--salt');
if (saltPath) {
  const info = readDb(saltPath);
  console.log(`文件: ${saltPath}`);
  console.log(`开头 16 字节: ${readFileSync(saltPath).subarray(0, 16).toString('latin1').replace(/\0/g, '\\0')}`);
  console.log(`ext header: ${info.header} 字节   页数: ${info.pages}   大小: ${readFileSync(saltPath).length}`);
  console.log(`salt(hex): ${info.sc.subarray(0, SALT_SZ).toString('hex')}`);
  process.exit(0);
}

const dbPath = argVal('--db');
const outPath = argVal('--out');
const keyAscii = argVal('--key-ascii');
const keyHex = argVal('--key-hex');
if (!dbPath || (!keyAscii && !keyHex)) {
  console.error('用法: --db <file> (--key-ascii <str> | --key-hex <64hex>) [--out <file>] [--verify] [--tables]');
  process.exit(2);
}

const info = readDb(dbPath);
const salt = info.sc.subarray(0, SALT_SZ);
let encKey;
if (keyHex) {
  const k = keyHex.trim().replace(/^x'/, '').replace(/'$/, '');
  if (k.length !== 64) throw new Error(`--key-hex 需要 64 个 hex 字符，当前 ${k.length}`);
  encKey = Buffer.from(k, 'hex');
} else {
  encKey = crypto.pbkdf2Sync(Buffer.from(keyAscii, 'latin1'), salt, KDF_ITER, 32, 'sha512');
}

const page1 = info.sc.subarray(0, PAGE);
const dec1 = decryptPage(page1, encKey, 1);
const hi = plainHeaderInfo(dec1);
const storedHmac = page1.subarray(PAGE - RESERVE + IV_SZ, PAGE - RESERVE + IV_SZ + HMAC_SZ);
const hmacOk = page1Hmac(page1, encKey).equals(storedHmac);
const headerOk = hi.pageSize === PAGE && hi.pageCount === info.pages && (hi.writeVer === 1 || hi.writeVer === 2);

console.log(`库文件: ${dbPath}`);
console.log(`salt: ${salt.toString('hex')}   ext_header: ${info.header}   页数: ${info.pages}`);
console.log(`HMAC-SHA1 校验: ${hmacOk ? '✔ 通过' : '✘ 不匹配'}`);
console.log(`页头校验: ${headerOk ? '✔ 通过' : '✘ 失败'}  (page_size=${hi.pageSize}, ver=${hi.writeVer}/${hi.readVer}, 页数=${hi.pageCount}, reserved=${hi.reserved})`);

if (!hmacOk && !headerOk) {
  console.error('key 不正确');
  process.exit(1);
}
if (hasFlag('--verify') || !outPath) process.exit(hdrExit(hmacOk, headerOk));

function hdrExit(a, b) { return a && b ? 0 : 1; }

// 生成明文库：优先用解密出的 reserved 字节（实测 = 80 时 integrity_check = ok），
// 不行再退回 0 / 48 试，取能通过完整性检查的组合
const candidates = [...new Set([hi.reserved, 0, 48])];
let chosen = null;
for (const r of candidates) {
  const buf = buildPlain(info, encKey, r);
  const v = validatePlain(buf, outPath + `.try${r}.tmp`, info.pages);
  const usable = v.ok === null ? '未校验' : (v.ok ? `表 ${v.tables.length} 个, integrity=${v.integOk ? 'ok' : 'FAIL'}` : `打开失败: ${v.error}`);
  console.log(`  尝试 reserved=${r}: ${usable}`);
  if (v.ok && (v.integOk || !chosen)) {
    chosen = { r, buf, tables: v.tables, integOk: v.integOk };
    if (v.integOk) break;
  }
}
if (!chosen) {
  console.error('解密结果无法作为 SQLite 打开');
  process.exit(1);
}
writeFileSync(outPath, chosen.buf);
console.log(`已写出明文库: ${outPath} (${info.pages} 页, ${(chosen.buf.length / 1048576).toFixed(1)} MB, reserved=${chosen.r}, integrity=${chosen.integOk ? 'ok' : '未通过'})`);
if (chosen.tables) {
  console.log(`表(${chosen.tables.length}): ${chosen.tables.slice(0, 60).join(', ')}`);
}
