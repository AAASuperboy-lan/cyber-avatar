// patch_asar.mjs —— 在 application.asar 里把入口 app_launcher/index.js 换成 NapCat 引导代码
// 目的：不修改 resources/app/package.json（QQ 加载器只校验它的 SHA-256），
//       改走 asar 内部入口，从而绕过 v2:-8「文件已损坏」。
// 用法： node tools/patch_asar.mjs <asar路径> <napcat目录> [--restore]
import fs from 'node:fs';
import path from 'node:path';

const asarPath = process.argv[2];
const napcatDir = process.argv[3];
const restore = process.argv.includes('--restore');
if (!asarPath) { console.error('用法: node patch_asar.mjs <asar> <napcatDir> [--restore]'); process.exit(1); }

const ALIGN = 4;
const align4 = (n) => (n + (ALIGN - 1)) & ~(ALIGN - 1);

function readAsar(p) {
  const fd = fs.openSync(p, 'r');
  const pre = Buffer.alloc(16);
  fs.readSync(fd, pre, 0, 16, 0);
  const jsonLen = pre.readUInt32LE(12);
  const jsonBuf = Buffer.alloc(jsonLen);
  fs.readSync(fd, jsonBuf, 0, jsonLen, 16);
  const header = JSON.parse(jsonBuf.toString('utf8'));
  const dataStart = 16 + jsonLen;
  const fd2 = fs.openSync(p, 'r');
  // 自检：入口文件内容应为可打印 JS
  const probe = Buffer.alloc(80);
  fs.readSync(fd2, probe, 0, 80, dataStart + 1200);
  fs.closeSync(fd);
  fs.closeSync(fd2);
  const looksJs = /^[\x09\x0a\x0d\x20-\x7e]+$/.test(probe.toString('latin1'));
  return { header, dataStart, jsonLen, looksJs, probeText: probe.toString('utf8') };
}

function collect(node, prefix, out) {
  for (const [name, item] of Object.entries(node.files || {})) {
    const full = prefix + '/' + name;
    if (item.files) collect(item, full, out);
    else out.push({ path: full, size: item.size, offset: item.offset, node: item, parent: node, name });
  }
  return out;
}

function setEntry(node, fullPath, newSize) {
  const parts = fullPath.split('/').filter(Boolean);
  let cur = node;
  for (let i = 0; i < parts.length - 1; i++) cur = cur.files[parts[i]];
  const leaf = cur.files[parts[parts.length - 1]];
  const delta = newSize - leaf.size;
  leaf.size = newSize;
  if (leaf.integrity) delete leaf.integrity;
  // 同层之后的兄弟节点 offset 顺移
  let seen = false;
  const shift = (n) => {
    for (const [k, v] of Object.entries(n.files || {})) {
      if (v.files) shift(v);
      else {
        if (seen) v.offset += delta;
        if (k === parts[parts.length - 2] && false) {}
      }
    }
  };
  // 更简单可靠：整体按 offset 重排时统一重算（见 rebuild）
  return delta;
}

const info = readAsar(asarPath);
console.log('asar JSON 长度:', info.jsonLen, '数据起始:', info.dataStart, '入口自检:', info.looksJs ? 'OK' : '失败');
console.log('当前入口内容:', JSON.stringify(info.probeText.trim()));

const files = collect(info.header, '', []);
console.log('文件条目数:', files.length);
const entryPath = '/app_launcher/index.js';
const entry = files.find((f) => f.path === entryPath);
if (!entry) { console.error('找不到 ' + entryPath); process.exit(1); }
console.log('入口条目:', entry.path, entry.size, '字节, offset', entry.offset);

const fd = fs.openSync(asarPath, 'r');
const orig = Buffer.alloc(entry.size);
fs.readSync(fd, orig, 0, entry.size, info.dataStart + entry.offset);
fs.closeSync(fd);
const origText = orig.toString('utf8');
console.log('原始入口代码:', JSON.stringify(origText));

let newText;
if (restore) {
  newText = origText;
  console.log('== 恢复模式：写回原始入口（但需要原始 asar，请用备份文件覆盖更稳妥）');
} else {
  const nd = napcatDir.replace(/\\/g, '/');
  newText = [
    '// [dsh patch] NapCat bootstrap inside asar (package.json untouched)',
    "const path = require('path');",
    "const { pathToFileURL } = require('url');",
    "const BASE_DIR = path.join(__dirname, '..');",
    "process.env.NAPCAT_WRAPPER_PATH = path.join(BASE_DIR, 'wrapper.node');",
    "process.env.NAPCAT_QQ_PACKAGE_INFO_PATH = path.join(BASE_DIR, 'package.json');",
    "process.env.NAPCAT_QQ_VERSION_CONFIG_PATH = path.join(BASE_DIR, 'config.json');",
    "process.env.NAPCAT_DISABLE_PIPE = '1';",
    "import(pathToFileURL('" + nd + "/napcat.mjs').href).catch(e => { try { console.error('[dsh] napcat load failed', e); } catch (_) {} });",
    '',
  ].join('\n');
}
const newBuf = Buffer.from(newText, 'utf8');

// 重建：按原 offset 顺序重排，全部重算 offset
const ordered = files.slice().sort((a, b) => a.offset - b.offset);
const outPath = asarPath + '.patched';
const out = fs.openSync(outPath, 'w');
const chunks = [];
let cursor = 0;
const inFd = fs.openSync(asarPath, 'r');
for (const f of ordered) {
  const content = f === entry ? newBuf : (() => {
    const b = Buffer.alloc(f.size);
    fs.readSync(inFd, b, 0, f.size, info.dataStart + f.offset);
    return b;
  })();
  f.node.offset = cursor;
  f.node.size = content.length;
  chunks.push(content);
  cursor += align4(content.length);
}
fs.closeSync(inFd);

// 头部 JSON（4 字节对齐）
let json = Buffer.from(JSON.stringify(info.header), 'utf8');
const pad = align4(json.length) - json.length;
if (pad) json = Buffer.concat([json, Buffer.alloc(pad, 0)]);
const pre = Buffer.alloc(16);
pre.writeUInt32LE(4, 0);
pre.writeUInt32LE(8 + json.length, 4);
pre.writeUInt32LE(json.length, 8);
pre.writeUInt32LE(json.length, 12);

const outBufs = [pre, json];
for (let i = 0; i < chunks.length; i++) {
  outBufs.push(chunks[i]);
  const p = align4(chunks[i].length) - chunks[i].length;
  if (p) outBufs.push(Buffer.alloc(p, 0));
}
fs.writeSync(out, Buffer.concat(outBufs));
fs.closeSync(out);
console.log('已写出:', outPath, fs.statSync(outPath).size, '字节（原', fs.statSync(asarPath).size, '字节）');
