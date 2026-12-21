// tools/dump_cfg.mjs
// 容错导出 config.json 指定段落：优先 JSON.parse，失败则退化为「逐行正则定位 + 花括号配平切片」提取。
// api_key 一类敏感字段只保留前 8 位。不修改 config.json。
// 用法: node tools/dump_cfg.mjs [输入文件=config.json] [输出文件=docs/_cfg_dump.txt]

import fs from 'node:fs';
import path from 'node:path';

const SECTION_KEYS = ['behavior', 'features', 'agent', 'pc', 'vision', 'coding', 'panel', 'groups'];
// 需要打码的字段名（api_key 为主，顺带覆盖同类凭据）
const SECRET_KEY_RE = /api_?key|apikey|access_?token|secret|password|passwd/i;

const cliArgs = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const inFile = cliArgs[0] || 'config.json';
const outFile = cliArgs[1] || path.join('docs', '_cfg_dump.txt');

const raw = fs.readFileSync(inFile, 'utf8');

let mode = 'json';
let jsonErr = null;
let parsed = null;
try {
  parsed = JSON.parse(raw);
} catch (e) {
  mode = 'regex-fallback';
  jsonErr = e && e.message ? e.message : String(e);
}

function maskString(v) {
  if (typeof v !== 'string') return v;
  if (v.length <= 8) return v.slice(0, 4) + '****<masked len=' + v.length + '>';
  return v.slice(0, 8) + '…<masked len=' + v.length + '>';
}

function maskDeep(key, val) {
  if (Array.isArray(val)) return val.map((x) => maskDeep(key, x));
  if (val && typeof val === 'object') {
    const o = {};
    for (const [k, v] of Object.entries(val)) o[k] = maskDeep(k, v);
    return o;
  }
  if (SECRET_KEY_RE.test(key || '')) return maskString(val);
  return val;
}

function maskRawText(txt) {
  return String(txt).replace(
    /("([^"]*)"\s*:\s*")([^"]*)(")/g,
    (whole, p1, k, v, p4) => (SECRET_KEY_RE.test(k) ? p1 + maskString(v) + p4 : whole)
  );
}

// —— 容错提取：定位 `"key":` 后按括号配平切片整段 ——
function extractSection(text, key) {
  const re = new RegExp('^[ \\t]*"' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"[ \\t]*:', 'm');
  const m = re.exec(text);
  if (!m) return { _found: false };
  let i = m.index + m[0].length;
  while (i < text.length && /\s/.test(text[i])) i++;
  const ch = text[i];

  if (ch === '{' || ch === '[') {
    const open = ch;
    const close = open === '{' ? '}' : ']';
    let depth = 0;
    let inStr = false;
    let esc = false;
    let j = i;
    for (; j < text.length; j++) {
      const c = text[j];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') { inStr = true; continue; }
      if (c === open) depth++;
      else if (c === close) {
        depth--;
        if (depth === 0) { j++; break; }
      }
    }
    const txt = text.slice(i, j);
    try {
      return { _found: true, value: JSON.parse(txt) };
    } catch (e) {
      return { _found: true, _section_parse_error: e.message, raw: maskRawText(txt) };
    }
  }

  // 标量（字符串/数字/bool/null）：取到行尾，去掉逗号
  let end = text.indexOf('\n', i);
  if (end < 0) end = text.length;
  const line = text.slice(i, end).replace(/,\s*$/, '').trim();
  try {
    return { _found: true, value: JSON.parse(line) };
  } catch (e) {
    return { _found: true, _section_parse_error: e.message, raw: maskRawText(line) };
  }
}

// groups 只保留 group_id / allowed / 名字，丢掉 self_msgs、rules_text 等超长字段
function trimGroups(groups) {
  if (!groups || typeof groups !== 'object') return groups;
  const out = {};
  for (const [id, v] of Object.entries(groups)) {
    const o = {
      group_id: id,
      allowed: v && typeof v === 'object' && 'allowed' in v ? v.allowed : null,
      name: v && typeof v === 'object' ? (v.name ?? v.nickname ?? null) : null,
    };
    if (v && typeof v === 'object' && v.nickname !== undefined && v.nickname !== o.name) o.nickname = v.nickname;
    out[id] = o;
  }
  return out;
}

const result = {
  _source: path.resolve(inFile),
  _parse_mode: mode,
  _generated_at: new Date().toISOString(),
};
if (jsonErr) result._json_error = jsonErr;

result.sections = {};
for (const key of SECTION_KEYS) {
  let entry;
  if (mode === 'json') {
    if (!(key in parsed)) entry = { _found: false };
    else entry = { _found: true, value: maskDeep(key, parsed[key]) };
  } else {
    entry = extractSection(raw, key);
    if (entry._found && 'value' in entry) entry.value = maskDeep(key, entry.value);
  }
  if (key === 'groups' && entry && entry._found && entry.value) entry.value = trimGroups(entry.value);
  result.sections[key] = entry;
}

const text = JSON.stringify(result, null, 2);

fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
fs.writeFileSync(outFile, text + '\n', 'utf8');

console.log('[dump_cfg] source=' + path.resolve(inFile));
console.log('[dump_cfg] parse_mode=' + mode + (jsonErr ? ' (JSON.parse error: ' + jsonErr + ')' : ''));
console.log('[dump_cfg] written=' + path.resolve(outFile) + ' (' + Buffer.byteLength(text) + ' bytes)');
console.log('----- JSON BEGIN -----');
console.log(text);
console.log('----- JSON END -----');

// 确实没动 config.json
if (path.resolve(inFile) === path.resolve('config.json')) {
  const after = fs.readFileSync(inFile, 'utf8');
  console.log('[dump_cfg] config.json unchanged check: ' + (after === raw ? 'OK (read-only)' : 'CHANGED?!'));
}

// 便于自测：--selftest 时校验结构与打码
if (process.argv.includes('--selftest')) {
  const fails = [];
  for (const k of SECTION_KEYS) if (!result.sections[k] || result.sections[k]._found !== true) fails.push('missing section: ' + k);
  const g = result.sections.groups;
  if (g && g.value) {
    for (const [id, v] of Object.entries(g.value)) {
      if (v.self_msgs || v.last_speak_at !== undefined || v.rules_text !== undefined) fails.push('groups not trimmed: ' + id);
    }
  }
  const txt = JSON.stringify(result);
  if (/sk-[A-Za-z0-9_-]{20,}/.test(txt)) fails.push('unmasked api_key leaked');
  if (fails.length) {
    console.error('[selftest] FAIL: ' + fails.join('; '));
    process.exit(1);
  }
  console.log('[selftest] PASS parse_mode=' + mode + ' sections=' + SECTION_KEYS.length);
}
