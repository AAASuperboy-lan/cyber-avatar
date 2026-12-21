// 验证：刚才 qq_send_file 发到群里的小文件，是不是真的躺在群文件列表里
import { loadConfig } from '../src/config.js';
const cfg = loadConfig();
const url = cfg.napcat.ws_url || 'ws://127.0.0.1:3001';
const GID = 100000011;
let nextEcho = 1; const pending = new Map(); let ws;
function call(name, params) {
  return new Promise((resolve) => {
    const echo = String(nextEcho++);
    pending.set(echo, resolve);
    ws.send(JSON.stringify({ action: name, params, echo }));
  });
}
await new Promise((res, rej) => {
  ws = new WebSocket(url);
  ws.onopen = res; ws.onerror = (e) => rej(new Error(String(e.message || e)));
  ws.onmessage = (m) => {
    let d; try { d = JSON.parse(m.data); } catch { return; }
    if (d.echo && pending.has(String(d.echo))) { const fn = pending.get(String(d.echo)); pending.delete(String(d.echo)); fn(d); }
  };
});
const r = await call('get_group_root_files', { group_id: GID });
const files = r?.data?.files || [];
console.log(`群 ${GID} 群文件（retcode=${r.retcode}），共 ${files.length} 个，最近的在前：`);
for (const f of files.slice(0, 8)) {
  console.log(`  · ${f.file_name}  ${f.file_size} 字节  file_id=${f.file_id}  上传者=${f.uploader_name}(${f.uploader})`);
}
const hit = files.filter((f) => /send-test|napcat-probe|probe-img/.test(f.file_name || ''));
console.log(`\n本轮测试上传的文件：${hit.length ? hit.map((f) => `${f.file_name}(${f.file_size}B)`).join('、') : '（没找到）'}`);
try { ws.close(); } catch { /* ignore */ }
process.exit(0);
