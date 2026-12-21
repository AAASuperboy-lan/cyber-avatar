// 查询指定QQ在各群的群名片/昵称（用于设置"我在该群昵称"）
// 用法：node tools/group_nick.mjs <要查的QQ号>
import { loadConfig } from '../src/config.js';

const targetQQ = process.argv[2] || loadConfig().target_qq;
const cfg = loadConfig();
const url = cfg.napcat.ws_url || 'ws://127.0.0.1:3001';
const ws = new WebSocket(url);
let n = 1;
const pending = new Map();

function act(action, params) {
  return new Promise((resolve, reject) => {
    const echo = String(n++);
    pending.set(echo, { resolve, reject });
    ws.send(JSON.stringify({ action, params, echo }));
    setTimeout(() => { if (pending.has(echo)) { pending.delete(echo); reject(new Error('timeout ' + action)); } }, 8000);
  });
}

ws.onmessage = (m) => {
  let d; try { d = JSON.parse(m.data); } catch { return; }
  if (d.echo && pending.has(String(d.echo))) {
    const p = pending.get(String(d.echo)); pending.delete(String(d.echo));
    if (d.status === 'ok' || d.retcode === 0) p.resolve(d.data); else p.reject(new Error(JSON.stringify(d).slice(0, 150)));
  }
};

ws.onopen = async () => {
  console.log('查询 QQ:', targetQQ);
  const groups = await act('get_group_list', {});
  const list = Array.isArray(groups) ? groups : (groups?.data || []);
  for (const g of list) {
    try {
      const info = await act('get_group_member_info', { group_id: g.group_id, user_id: Number(targetQQ), no_cache: true });
      const m = info?.data || info || {};
      console.log(`  ${g.group_name}(${g.group_id}) → 群名片「${m.card || ''}」 昵称「${m.nickname || ''}」`);
    } catch (e) {
      console.log(`  ${g.group_name}(${g.group_id}) → 查询失败: ${e.message}`);
    }
  }
  ws.close();
  process.exit(0);
};
ws.onerror = (e) => { console.error('WS 连接失败:', e.message || e); process.exit(1); };
