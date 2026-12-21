// 逐一试探："哪一种坏字符会让 DeepSeek 回 400 unexpected end of hex escape"
// （2026-09-30 16:36:48 的归档失败原文见 tools/diag_archive_repro.mjs 头部注释）
// 用法：node tools/diag_badchars.mjs
import { loadConfig } from '../src/config.js';

const cfg = loadConfig();
const ds = cfg.deepseek || {};
const url = (ds.base_url || 'https://api.deepseek.com').replace(/\/+$/, '') + '/chat/completions';

const cases = [
  ['正常中文（对照）', '普通一句话：今天群里很热闹。'],
  ['孤立高代理项（emoji 被 slice 切一半）', '好开心啊' + String.fromCharCode(0xd83d) + '，就这'],
  ['孤立低代理项', '前面' + String.fromCharCode(0xde00) + '后面'],
  ['字面量反斜杠-u（数据里真有 \\u）', '他发的是 \\ud83d 这个转义'],
  ['半截转义字面量（\\u12 结尾）', '结尾就是这个 \\u12'],
  ['裸控制字符（NUL）', '中间' + String.fromCharCode(0) + '有个 NUL'],
  ['裸控制字符（0x1b ESC）', '中间' + String.fromCharCode(0x1b) + '有个 ESC'],
  ['段落分隔符 U+2028', '第一行' + String.fromCharCode(0x2028) + '第二行'],
];

for (const [name, content] of cases) {
  const messages = [{ role: 'system', content: '把用户的话复述一遍，不要解释。' }, { role: 'user', content }];
  const bodyText = JSON.stringify({ model: ds.model || 'deepseek-chat', messages, temperature: 0, stream: false, max_tokens: 30 });
  let out = '';
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ds.api_key}` },
      body: bodyText, signal: AbortSignal.timeout(60000),
    });
    const t = await r.text();
    out = `HTTP ${r.status} ${r.status === 200 ? '✔' : '✘ ' + t.slice(0, 180).replace(/\s+/g, ' ')}`;
  } catch (e) { out = '异常 ' + e.message; }
  console.log(`${name.padEnd(32)} body=${String(bodyText.length).padStart(5)}  ${out}`);
  await new Promise((r) => setTimeout(r, 400));
}
