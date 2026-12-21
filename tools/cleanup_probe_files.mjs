// 清理：把本轮自测往测试群传的重复小文件删掉（只删自己传的、且是本轮测试文件名的那几个，每个文件名留最新一份）
import { loadConfig } from '../src/config.js';
const cfg = loadConfig();
const url = cfg.napcat.ws_url || 'ws://127.0.0.1:3001';
const GID = 100000011;
const SELF = Number(cfg.napcat.self_id || cfg.owner_qq);
const MINE = new Set(['send-test.txt', 'napcat-probe.txt', 'napcat-probe.png', 'probe-img.png', 'final-check.txt']);
const KEEP_PER_NAME = 1;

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
const files = (r?.data?.files || []).filter((f) => Number(f.uploader) === SELF && MINE.has(f.file_name));
const byName = new Map();
for (const f of files) {
  if (!byName.has(f.file_name)) byName.set(f.file_name, []);
  byName.get(f.file_name).push(f);
}
let deleted = 0, failed = 0;
for (const [name, list] of byName) {
  const keep = list.slice(0, KEEP_PER_NAME);      // 接口返回是最新在前 → 留第一份
  for (const f of list.slice(KEEP_PER_NAME)) {
    const res2 = await call('delete_group_file', { group_id: GID, file_id: f.file_id, busid: f.busid ?? 102 });
    const ok = res2.status === 'ok' || res2.retcode === 0;
    console.log(`${ok ? '✔' : '✘'} 删除 ${name} file_id=${f.file_id} → status=${res2.status} retcode=${res2.retcode}${ok ? '' : ' ' + JSON.stringify(res2.message || '').slice(0, 120)}`);
    if (ok) deleted++; else failed++;
  }
  console.log(`   （保留 ${keep.length} 份 ${name}）`);
}
console.log(`\n共删除 ${deleted} 个，失败 ${failed} 个。`);
const after = await call('get_group_root_files', { group_id: GID });
console.log(`现在群文件共 ${(after?.data?.files || []).length} 个；本轮测试文件还剩：` +
  (after?.data?.files || []).filter((f) => MINE.has(f.file_name)).map((f) => f.file_name).join('、'));
try { ws.close(); } catch { /* ignore */ }
process.exit(0);
