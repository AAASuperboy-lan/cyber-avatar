// NapCat 文件上传接口探测（只读式试接口 + 真发一次小文件到测试群）
// 跑法：node tools/probe_napcat_file.mjs
// 输出：每一步的 action 名、status、retcode、返回数据（原样）
import { writeFileSync, mkdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const cfg = loadConfig();
const url = cfg.napcat.ws_url || 'ws://127.0.0.1:3001';
const TEST_GID = '100000011';           // 中枢（测试群）
const MASTER = String(cfg.master_qq || '');

const TMP = join(ROOT, 'data', 'tmp');
mkdirSync(TMP, { recursive: true });
const TXT = join(TMP, 'napcat-probe.txt');
writeFileSync(TXT, 'NapCat 文件上传探测用的小文件（霄）。\n', 'utf8');
// 一张 1x1 的合法 PNG（探测图片段发送用）
const PNG = join(TMP, 'napcat-probe.png');
writeFileSync(PNG, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64'));

let nextEcho = 1;
const pending = new Map();
let ws;

function rawAction(name, params, timeoutMs = 20000) {
  return new Promise((resolve) => {
    const echo = String(nextEcho++);
    const t0 = Date.now();
    const timer = setTimeout(() => {
      if (pending.has(echo)) { pending.delete(echo); resolve({ action: name, status: 'timeout', retcode: null, raw: `超时 ${timeoutMs}ms`, ms: Date.now() - t0 }); }
    }, timeoutMs);
    pending.set(echo, (resp) => { clearTimeout(timer); resolve({ action: name, ...resp, ms: Date.now() - t0 }); });
    ws.send(JSON.stringify({ action: name, params: params || {}, echo }));
  });
}

function logStep(r) {
  const ok = r.status === 'ok' || r.retcode === 0;
  console.log(`${ok ? '✔' : '✘'} ${r.action}  status=${r.status} retcode=${String(r.retcode)} (${r.ms}ms)`);
  console.log(`   返回：${JSON.stringify(r.raw).slice(0, 600)}`);
  return ok;
}

await new Promise((resolve, reject) => {
  ws = new WebSocket(url, cfg.napcat.access_token ? { headers: { Authorization: `Bearer ${cfg.napcat.access_token}` } } : undefined);
  ws.onopen = () => resolve();
  ws.onerror = (e) => reject(new Error('连接失败：' + (e.message || e)));
  ws.onmessage = (m) => {
    let d; try { d = JSON.parse(m.data); } catch { return; }
    if (d.echo && pending.has(String(d.echo))) {
      const fn = pending.get(String(d.echo));
      pending.delete(String(d.echo));
      fn({ status: d.status, retcode: d.retcode, raw: { status: d.status, retcode: d.retcode, data: d.data, message: d.message, wording: d.wording } });
    }
  };
});
console.log(`已连上 NapCat：${url}\n测试群：${TEST_GID}  私聊对象（master_qq）：${MASTER}\n文件：${TXT}（${statSync(TXT).size} 字节）\n`);

console.log('=== A) 基础连通性 ===');
logStep(await rawAction('get_login_info', {}));
logStep(await rawAction('get_version_info', {}));

console.log('\n=== B) 群文件上传接口候选 ===');
const fileParams = { group_id: Number(TEST_GID), file: TXT, name: 'napcat-probe.txt' };
const groupCandidates = ['upload_group_file', 'upload_group_file_stream', '_upload_group_file', 'upload_group_file_v2'];
for (const a of groupCandidates) {
  const r = await rawAction(a, fileParams);
  logStep(r);
}

console.log('\n=== C) 私聊文件上传接口候选 ===');
const privParams = { user_id: Number(MASTER), file: TXT, name: 'napcat-probe.txt' };
for (const a of ['upload_private_file', '_upload_private_file', 'upload_private_file_stream']) {
  const r = await rawAction(a, privParams);
  logStep(r);
}

console.log('\n=== D) 取文件链接（可选） ===');
logStep(await rawAction('get_group_file_url', { group_id: Number(TEST_GID), file_id: 'probe-not-real' }));
logStep(await rawAction('get_private_file_url', { user_id: Number(MASTER), file_id: 'probe-not-real' }));

console.log('\n=== E) 群文件列表（看刚才到底进没进去） ===');
logStep(await rawAction('get_group_root_files', { group_id: Number(TEST_GID) }));

console.log('\n=== F) 图片段发送（本地 PNG 文件路径） ===');
logStep(await rawAction('send_group_msg', { group_id: Number(TEST_GID), message: [{ type: 'image', data: 'file:///' + PNG.replace(/\\/g, '/') }] }));

try { ws.close(); } catch { /* ignore */ }
console.log('\n探测结束。');
process.exit(0);
