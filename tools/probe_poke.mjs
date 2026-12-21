// 探测 NapCat 的"戳一戳"动作到底哪个能用（只发一次，目标用我自己的号，避免骚扰别人）
import { loadConfig } from '../src/config.js';
const cfg = loadConfig();
const self = String(cfg.napcat.self_id || cfg.owner_qq);
const gid = 100000011;               // 中枢（测试群）
const target = process.argv[2] || self; // 默认戳自己
const ws = new WebSocket(cfg.napcat.ws_url || 'ws://127.0.0.1:3001');
let seq = 1;
const pending = new Map();
const call = (action, params, ms = 12000) => new Promise((res) => {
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
  await new Promise((r) => setTimeout(r, 400));
  const tries = [
    ['send_poke', { group_id: gid, user_id: Number(target) }],
    ['send_group_poke', { group_id: gid, user_id: Number(target) }],
    ['group_poke', { group_id: gid, user_id: Number(target) }],
    ['friend_poke', { user_id: Number(target) }],
    ['send_poke', { user_id: Number(target) }],
  ];
  for (const [a, p] of tries) {
    const r = await call(a, p);
    const brief = JSON.stringify(r).slice(0, 200);
    console.log(`${a} ${JSON.stringify(p)} → ${brief}`);
    if (r && (r.status === 'ok' || r.retcode === 0)) { console.log('→ 可用接口:', a); break; }
  }
  console.log('（目标 =', target, '群 =', gid, '）');
  ws.close();
  process.exit(0);
};
ws.onerror = (e) => { console.error('WS 错误', e.message || e); process.exit(1); };
