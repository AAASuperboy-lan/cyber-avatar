// 只读探测：NapCat 的 packetBackend 状态与完整错误堆栈（不发送任何消息/戳一戳）
// 用法：node tools/probe_packet_status.mjs
import { loadConfig } from '../src/config.js';
const cfg = loadConfig();
const url = cfg.napcat.ws_url || 'ws://127.0.0.1:3001';

const ws = new WebSocket(url);
let seq = 1;
const pending = new Map();
const call = (action, params = {}, ms = 8000) => new Promise((res) => {
  const echo = String(seq++);
  pending.set(echo, res);
  ws.send(JSON.stringify({ action, params, echo }));
  setTimeout(() => { if (pending.has(echo)) { pending.delete(echo); res({ status: 'local-timeout' }); } }, ms);
});
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.echo && pending.has(String(d.echo))) { pending.get(String(d.echo))(d); pending.delete(String(d.echo)); }
};
ws.onopen = async () => {
  await new Promise((r) => setTimeout(r, 300));
  for (const a of ['nc_get_packet_status', 'get_status', 'get_version_info']) {
    const r = await call(a);
    console.log('===== ' + a + ' =====');
    console.log(JSON.stringify(r, null, 2));
  }
  ws.close();
  process.exit(0);
};
ws.onerror = (e) => { console.error('WS 错误', e.message || e); process.exit(1); };
