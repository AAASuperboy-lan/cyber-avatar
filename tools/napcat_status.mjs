// 检查 NapCat 当前登录状态与群列表
const ws = new WebSocket('ws://127.0.0.1:3001');
let n = 1; const pending = new Map();
const act = (action, params = {}) => new Promise((res, rej) => {
  const echo = String(n++); pending.set(echo, { res, rej });
  ws.send(JSON.stringify({ action, params, echo }));
  setTimeout(() => { if (pending.has(echo)) { pending.delete(echo); rej(new Error('timeout ' + action)); } }, 8000);
});
ws.onmessage = (m) => {
  let d; try { d = JSON.parse(m.data); } catch { return; }
  if (d.echo && pending.has(String(d.echo))) {
    const p = pending.get(String(d.echo)); pending.delete(String(d.echo));
    if (d.status === 'ok' || d.retcode === 0) p.res(d.data); else p.rej(new Error(JSON.stringify(d).slice(0, 120)));
  }
};
ws.onopen = async () => {
  try {
    const info = await act('get_login_info');
    console.log('登录状态：✔ 已登录');
    console.log('  账号:', info?.user_id, ' 昵称:', info?.nickname);
  } catch (e) { console.log('登录状态：✘ 未登录/异常 →', e.message); }
  try {
    const groups = await act('get_group_list');
    const list = Array.isArray(groups) ? groups : (groups?.data || []);
    console.log('群数量:', list.length);
    for (const g of list) console.log('  -', g.group_name, '(', g.group_id, ')');
  } catch (e) { console.log('群列表获取失败 →', e.message); }
  ws.close(); process.exit(0);
};
ws.onerror = () => { console.log('WS 连接失败（NapCat 未运行？）'); process.exit(1); };
