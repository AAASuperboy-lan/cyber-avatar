#!/usr/bin/env node
// 解析 QQ 导出的聊天记录 txt（QQ 消息管理器「导出消息记录」产生的 .txt），
// 转成统一 JSONL。
// 【规则】风格学习只参考群聊：识别为群聊的进 data/exports/（供 build_profile 学习）；
//        识别为私聊的进 data/exports_private/（不参与风格学习）。
//
// 用法：
//   node tools/parse_qq_export.mjs <文件或目录...>
//   不带参数时扫描 data/exports_raw/*.txt（群聊或私聊放这里都会被正确分流）
import { readFileSync, writeFileSync, mkdirSync, existsSync, statSync, readdirSync } from 'node:fs';
import { dirname, join, basename, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW_DIR = join(ROOT, 'data', 'exports_raw');            // 群聊/待分类 txt 放这里
const OUT_DIR = join(ROOT, 'data', 'exports');                // 群聊解析结果（供风格学习）
const PRIVATE_DIR = join(ROOT, 'data', 'exports_raw_private'); // 私聊 txt（误放也会被分流到这里）
const PRIVATE_OUT = join(ROOT, 'data', 'exports_private');    // 私聊解析结果（不参与风格学习）
mkdirSync(RAW_DIR, { recursive: true });
mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(PRIVATE_DIR, { recursive: true });
mkdirSync(PRIVATE_OUT, { recursive: true });

// ---- 群聊 / 私聊识别（只看第一条时间戳之前的头部）----
function classifyExport(content) {
  const lines = content.split(/\r?\n/).filter((l) => l.trim());
  const head = [];
  for (const l of lines) {
    if (TS_RE.test(l.trim())) break;   // 头部截止到第一条消息
    head.push(l.trim());
    if (head.length > 60) break;
  }
  const h = head.join(' ');
  const isGroupHdr = /(群(名|号|聊|名称|消息)|群聊|多人聊天)/.test(h);
  const isPrivHdr = /与\s*[^\s（(]{1,30}[（(]?\d{5,}|私聊|好友聊天|和\s*.{0,20}的聊天记录/.test(h);
  if (isGroupHdr) return 'group';
  if (isPrivHdr) return 'private';
  return 'unknown';
}

// QQ 导出的 txt 编码不固定（UTF-8 带 BOM / 无 BOM / GBK 等），自动识别
function decodeContent(buf) {
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    try {
      return new TextDecoder('gbk').decode(buf);
    } catch {
      return buf.toString('utf8');
    }
  }
}

// 时间戳开头的一行： 2024/1/5 21:30:05 发送者(QQ号) / 2024-01-05 21:30:05 ...
const TS_RE = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*(.*)$/;
const SENDER_RE = /^(.+?)(?:[（(](?:QQ|号)?\s*(\d{5,20})[)）])?\s*$/;

export function parseQQExport(content) {
  const rawLines = content.split(/\r?\n/);
  const msgs = [];
  let cur = null;
  const ctx = { group: '', fileSender: '' };

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (!line.trim()) continue;
    if (/^[=\-—_*]{5,}\s*$/.test(line)) continue; // 分隔线
    const m = TS_RE.exec(line.trim());
    if (m) {
      // 有内容的旧消息先收尾
      if (cur) { msgs.push(cur); cur = null; }
      const senderRaw = (m[7] || '').trim();
      const sm = SENDER_RE.exec(senderRaw);
      const sender = sm ? sm[1].trim() : senderRaw;
      const qq = sm && sm[2] ? sm[2] : '';
      // 群聊导出里常见 “成员(群名)” 或 “群名:xxx” 的元信息行，忽略明显非发言的
      cur = {
        ts: new Date(`${m[1]}/${m[2]}/${m[3]} ${m[4]}:${m[5]}${m[6] ? ':' + m[6] : ':00'}`).getTime() || Date.now(),
        sender: sender || '未知',
        qq,
        text: '',
      };
      if (/^(群|会话|聊天记录|消息记录|成员|文件|图片|语音)/.test(sender) && !qq) {
        // 像“群聊的聊天记录”这类标题行，丢弃
        cur = null;
      }
      continue;
    }
    if (cur) {
      const t = line.trim();
      if (t && cur.text) cur.text += '\n' + t;
      else if (t) cur.text = t;
    }
  }
  if (cur) msgs.push(cur);
  return msgs.filter((x) => x && x.text && !/^(系统消息|撤回了一条消息)/.test(x.text));
}

function collectInputs(args) {
  const inputs = [];
  for (const a of args) {
    const p = resolve(a);
    if (existsSync(p) && statSync(p).isDirectory()) {
      for (const f of readdirSync(p)) if (extname(f).toLowerCase() === '.txt') inputs.push(join(p, f));
    } else if (existsSync(p)) inputs.push(p);
  }
  if (inputs.length === 0) {
    for (const f of readdirSync(RAW_DIR)) if (extname(f).toLowerCase() === '.txt') inputs.push(join(RAW_DIR, f));
  }
  return inputs;
}

const args = process.argv.slice(2);
const inputs = collectInputs(args);
if (inputs.length === 0) {
  console.log(`没有找到 txt。用法：node tools/parse_qq_export.mjs <文件或目录...>`);
  console.log(`或者把导出的 .txt 放进 data/exports_raw/ 后重新运行（不带参数）。`);
  process.exit(1);
}

// 规则：风格学习只参考【群聊】发言。私聊即使放进来了也会被分流，不参与学习。
let totalGroup = 0;
let totalPrivate = 0;
for (const file of inputs) {
  const name = basename(file).replace(/\.txt$/i, '');
  const content = decodeContent(readFileSync(file));
  const kind = classifyExport(content);
  if (kind === 'private') {
    // 私聊：解析后放 exports_private/，明确不用于风格学习
    const msgs = parseQQExport(content);
    writeFileSync(join(PRIVATE_OUT, name + '.jsonl'), msgs.map((m) => JSON.stringify(m)).join('\n') + '\n', 'utf8');
    totalPrivate += msgs.length;
    console.log(`⏭  ${basename(file)}：识别为【私聊】，已分流到 exports_private/（不参与风格学习）`);
    continue;
  }
  const msgs = parseQQExport(content);
  const outFile = join(OUT_DIR, name + '.jsonl');
  writeFileSync(outFile, msgs.map((m) => JSON.stringify(m)).join('\n') + '\n', 'utf8');
  totalGroup += msgs.length;
  console.log(`✔ ${basename(file)}：识别为【群聊】，解析出 ${msgs.length} 条发言 → ${outFile}`);
}
console.log(`群聊合计 ${totalGroup} 条（用于风格学习）；私聊 ${totalPrivate} 条（已忽略，不参与学习）。`);
console.log(`下一步：node tools/build_profile.mjs 生成说话风格档案。`);
