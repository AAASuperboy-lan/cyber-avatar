// 排查：NapCat 撤回（delete_msg / recall_msg）到底哪种调用可用
import { loadConfig } from '../src/config.js';

const cfg = loadConfig();
const url = cfg.napcat.ws_url || 'ws://127.0.0.1:3001';
const gid = Number(process.argv[2] || 100000011);
const ws = new WebSocket(url);
let seq = 1;
const pending = new Map();
const call = (action, params) => new Promise((resolve) => {
  const echo = String(seq++);
  pending.set(echo, resolve);
  ws.send(JSON.stringify({ action, params, echo }));
  setTimeout(() => { if (pending.has(echo)) { pending.delete(echo); resolve({ status: 'timeout-local' }); } }, 12000);
});
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.echo && pending.has(String(d.echo))) { pending.get(String(d.echo))(d); pending.delete(String(d.echo)); }
};
const show = (d) => JSON.stringify(d).slice(0, 220);

ws.onopen = async () => {
  await new Promise((r) => setTimeout(r, 500));
  const sent = await call('send_group_msg', { group_id: gid, message: `撤回排查测试 ${new Date().toLocaleTimeString()}` });
  console.log('发送结果:', show(sent));
  const mid = sent?.data?.message_id;
  if (!mid) { ws.close(); process.exit(1); }
  await new Promise((r) => setTimeout(r, 1500));

  const attempts = [
    ['delete_msg(number)', 'delete_msg', { message_id: Number(mid) }],
    ['get_msg', 'get_msg', { message_id: Number(mid) }],
    ['recall_msg', 'recall_msg', { message_id: Number(mid) }],
    ['delete_msg(string)', 'delete_msg', { message_id: String(mid) }],
    ['delete_msg(+group)', 'delete_msg', { message_id: Number(mid), group_id: gid }],
    ['_delete_msg', '_delete_msg', { message_id: Number(mid) }],
  ];
  for (const [label, action, params] of attempts) {
    const r = await call(action, params);
    console.log(`${label} →`, show(r));
  }
  const check = await call('get_msg', { message_id: Number(mid) });
  console.log('撤回后再查 get_msg →', show(check));
  ws.close();
  process.exit(0);
};
ws.onerror = (e) => { console.error('WS 错误', e.message || e); process.exit(1); };
