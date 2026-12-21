// 第三轮探测：换一张正常的 PNG，试各种图片段写法 + base64 形式
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, existsSync } from 'node:fs';
import { loadConfig } from '../src/config.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const cfg = loadConfig();
const url = cfg.napcat.ws_url || 'ws://127.0.0.1:3001';
const GID = Number('100000011');
const PNG = join(ROOT, 'data', 'tmp', 'probe-img.png');

let nextEcho = 1; const pending = new Map(); let ws;
function rawAction(name, params, timeoutMs = 25000) {
  return new Promise((resolve) => {
    const echo = String(nextEcho++); const t0 = Date.now();
    const timer = setTimeout(() => { if (pending.has(echo)) { pending.delete(echo); resolve({ action: name, status: 'timeout', retcode: null }); } }, timeoutMs);
    pending.set(echo, (r) => { clearTimeout(timer); resolve({ action: name, ...r, ms: Date.now() - t0 }); });
    ws.send(JSON.stringify({ action: name, params, echo }));
  });
}
await new Promise((res, rej) => {
  ws = new WebSocket(url);
  ws.onopen = res; ws.onerror = (e) => rej(new Error(String(e.message || e)));
  ws.onmessage = (m) => {
    let d; try { d = JSON.parse(m.data); } catch { return; }
    if (d.echo && pending.has(String(d.echo))) {
      const fn = pending.get(String(d.echo)); pending.delete(String(d.echo));
      fn({ status: d.status, retcode: d.retcode, raw: { status: d.status, retcode: d.retcode, data: d.data, message: d.message } });
    }
  };
});
const b64 = 'base64://' + readFileSync(PNG).toString('base64');
console.log(`用图：${PNG}（${readFileSync(PNG).length} 字节，存在=${existsSync(PNG)}）`);

const variants = [
  ['A 段 data={file:绝对路径}', { group_id: GID, message: [{ type: 'image', data: { file: PNG } }] }],
  ['B 段 data={file:file:///路径}', { group_id: GID, message: [{ type: 'image', data: { file: 'file:///' + PNG.replace(/\\/g, '/') } }] }],
  ['C 段 data={file:base64://…}', { group_id: GID, message: [{ type: 'image', data: { file: b64 } }] }],
  ['D 文字+图片混合段', { group_id: GID, message: [{ type: 'text', data: { text: '图片发送测试：' } }, { type: 'image', data: { file: PNG } }] }],
  ['E data={file:路径,sub_type:0}', { group_id: GID, message: [{ type: 'image', data: { file: PNG, sub_type: 0 } }] }],
];
for (const [label, params] of variants) {
  const r = await rawAction('send_group_msg', params);
  const ok = r.status === 'ok' || r.retcode === 0;
  console.log(`${ok ? '✔' : '✘'} ${label} → status=${r.status} retcode=${r.retcode} (${r.ms}ms) ${ok ? 'message_id=' + (r.raw?.data?.message_id ?? '?') : JSON.stringify(String(r.raw?.message || '').slice(0, 160))}`);
}

console.log('\n群文件上传（同一张 png，走 upload_group_file）：');
{
  const r = await rawAction('upload_group_file', { group_id: GID, file: PNG, name: 'probe-img.png' });
  const ok = r.status === 'ok' || r.retcode === 0;
  console.log(`${ok ? '✔' : '✘'} status=${r.status} retcode=${r.retcode} data=${JSON.stringify(r.raw?.data)}`);
}
try { ws.close(); } catch { /* ignore */ }
process.exit(0);
