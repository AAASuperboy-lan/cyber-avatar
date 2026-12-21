// 🗜 极简 ZIP 读写（纯 Node，无第三方依赖）——只为 docx/xlsx 这类 OOXML 包服务
//
// 为什么自己写：本项目坚持零第三方 npm 依赖；而 docx/xlsx 本质就是个 zip。
//   Node 自带 zlib（deflateRaw/inflateRaw）已经够用，缺的只是 zip 的目录结构。
// 支持：读（stored / deflate 两种方法，够 OOXML 用）、写（一律 deflate）。
// 不支持：zip64、加密、分卷、UTF-8 之外的文件名编码（OOXML 内部路径都是 ASCII，够）。
import { deflateRawSync, inflateRawSync } from 'node:zlib';

const SIG_EOCD = 0x06054b50;
const SIG_CEN = 0x02014b50;
const SIG_LOC = 0x04034b50;

/**
 * 解开一个 zip（Buffer）。
 * @returns {Map<string, Buffer>} 文件名 → 内容（保持原顺序）
 */
export function readZip(buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
  // ① 从尾部找 EOCD（可能有注释，最多 65557 字节）
  let eocd = -1;
  const from = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= from; i--) {
    if (buf.readUInt32LE(i) === SIG_EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 zip（找不到目录结尾）');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);          // 中央目录起始偏移
  const out = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== SIG_CEN) throw new Error(`中央目录第 ${n + 1} 项签名不对`);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    // 🩸 2026-10-18：zip 规范要求路径用 `/`，但 **PowerShell 的 ZipFile.CreateFromDirectory 写出来的是 `\`**
    //   （word\document.xml）——WPS/Word 容得下，我们自己的读取器一开始认不出，判定"没有 document.xml"。
    //   这里统一成 `/`，两种包都能读。
    const norm = name.replace(/\\/g, '/');
    // ② 读本地头，算出数据起点（本地头里的 extra 长度可能和中央目录不一致）
    if (buf.readUInt32LE(localOff) !== SIG_LOC) throw new Error(`本地头签名不对：${name}`);
    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.slice(dataStart, dataStart + compSize);
    if (method === 0) out.set(norm, Buffer.from(raw));
    else if (method === 8) out.set(norm, inflateRawSync(raw));
    else throw new Error(`不支持的压缩方式 ${method}：${name}`);
  }
  return out;
}

/**
 * 打成一个 zip（Buffer）。一律用 deflate；顺序按传入顺序（[Content_Types].xml 放第一个最稳）。
 * @param {Map<string, Buffer|string>} entries
 */
export function writeZip(entries) {
  const list = entries instanceof Map ? [...entries.entries()] : Object.entries(entries);
  const locals = [];
  const centrals = [];
  let offset = 0;
  const now = new Date();
  const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | Math.floor(now.getSeconds() / 2)) & 0xffff;
  const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;

  for (const [name, content] of list) {
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const comp = deflateRawSync(data);
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(SIG_LOC, 0);
    local.writeUInt16LE(20, 4);          // version needed
    local.writeUInt16LE(0, 6);           // flags
    local.writeUInt16LE(8, 8);           // deflate
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, comp);

    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(SIG_CEN, 0);
    cen.writeUInt16LE(20, 4);            // version made by
    cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(0, 8);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt16LE(dosTime, 12);
    cen.writeUInt16LE(dosDate, 14);
    cen.writeUInt32LE(crc, 16);
    cen.writeUInt32LE(comp.length, 20);
    cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(nameBuf.length, 28);
    cen.writeUInt32LE(offset, 42);
    centrals.push(cen, nameBuf);

    offset += local.length + nameBuf.length + comp.length;
  }

  const cenBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(SIG_EOCD, 0);
  eocd.writeUInt16LE(list.length, 8);
  eocd.writeUInt16LE(list.length, 10);
  eocd.writeUInt32LE(cenBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cenBuf, eocd]);
}

// ---- CRC32（zip 要求）----
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
export function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
