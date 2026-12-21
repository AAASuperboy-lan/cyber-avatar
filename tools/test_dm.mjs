// 排查：小号 → 大号 私聊回执到底卡在哪（好友？超时？临时会话？）
import { loadConfig } from '../src/config.js';

const cfg = loadConfig();
const ws = new WebSocket(cfg.napcat.ws_url || 'ws://127.0.0.1:3001');
let seq = 1;
const pending = new Map();
const call = (action, params, ms = 15000) => new Promise((resolve) => {
  const echo = String(seq++);
  pending.set(echo, resolve);
  const t0 = Date.now();
  ws.send(JSON.stringify({ action, params, echo }));
  setTimeout(() => { if (pending.has(echo)) { pending.delete(echo); resolve({ status: 'local-timeout', ms: Date.now() - t0 }); } }, ms);
});
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.echo && pending.has(String(d.echo))) { pending.get(String(d.echo))({ ...d, _ms: undefined }); pending.delete(String(d.echo)); }
};

const target = '100000000';
ws.onopen = async () => {
  await new Promise((r) => setTimeout(r, 400));

  const friends = await call('get_friend_list', {});
  const list = Array.isArray(friends?.data) ? friends.data : [];
  console.log(`好友数：${list.length}；大号(${target}) 在好友列表里：`, list.some((f) => String(f.user_id) === target) ? '是' : '否');
  console.log('  前 5 个好友：', list.slice(0, 5).map((f) => `${f.nickname}(${f.user_id})`).join('、') || '（无）');

  console.log('\n[1] send_private_msg 直接私聊：');
  const t0 = Date.now();
  const r1 = await call('send_private_msg', { user_id: Number(target), message: '（霄回执测试，可忽略）' }, 20000);
  console.log(`   耗时 ${Date.now() - t0}ms →`, JSON.stringify(r1).slice(0, 260));

  console.log('\n[2] send_msg（private + group_id 群临时会话）：');
  const t1 = Date.now();
  const r2 = await call('send_msg', { message_type: 'private', user_id: Number(target), group_id: 100000011, message: '（霄回执测试2，可忽略）' }, 20000);
  console.log(`   耗时 ${Date.now() - t1}ms →`, JSON.stringify(r2).slice(0, 260));

  ws.close();
  process.exit(0);
};
ws.onerror = (e) => { console.error('WS 错误', e.message || e); process.exit(1); };
