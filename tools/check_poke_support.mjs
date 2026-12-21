// tools/check_poke_support.mjs —— 戳一戳(packetBackend) 可用性自检（只读：不发消息、不发戳、不改文件、不重启）
// 用法：node tools/check_poke_support.mjs
//
// 它做四件事：
//   1) 读本机 QQ 安装版本（C:\Program Files\Tencent\QQNT\versions\config.json → curVersion）
//   2) 读本地 NapCat 包版本 + sha512，并检查 napcat.mjs 里是否有 "当前QQ版本-x64" 这一条偏移表项
//   3) 检查 native 组件是否齐全（napi2native / native\packet\MoeHoo.*.node）
//   4) 直连 NapCat WS，问 nc_get_packet_status / get_version_info，把原始返回打出来
//
// 判据：NapCat 的 packetBackend 只认「QQ版本号-架构」精确匹配的偏移表。
//       表里没有当前 QQ 版本 → InitSendPacket 直接失败 → 所有 packet 系接口（send_poke/group_poke/friend_poke…）报 1400。
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const NAP = join(ROOT, 'tools', 'napcat');
const QQ_VERSION_CFG = 'C:\\Program Files\\Tencent\\QQNT\\versions\\config.json';

const ok = (s) => console.log('  ✅ ' + s);
const warn = (s) => console.log('  ⚠️  ' + s);
const bad = (s) => console.log('  ❌ ' + s);
const info = (s) => console.log('     ' + s);

console.log('===== 戳一戳(packetBackend) 可用性自检 =====');

// ---------- 1) QQ 版本 ----------
let qqVersion = '';
let arch = 'x64';
try {
  const c = JSON.parse(readFileSync(QQ_VERSION_CFG, 'utf8').replace(/^\uFEFF/, ''));
  qqVersion = c.curVersion || c.baseVersion || '';
  console.log(`\n[1] 本机 QQ 版本：${qqVersion || '(读不到)'}   （来源 ${QQ_VERSION_CFG}）`);
} catch (e) {
  warn('读不到 QQ versions\\config.json：' + e.message);
}
try {
  const qt = JSON.parse(readFileSync(join(NAP, 'qqnt.json'), 'utf8'));
  arch = qt.eleArch || 'x64';
} catch { /* 用默认 x64 */ }
const key = qqVersion ? `${qqVersion}-${arch}` : '';
console.log(`    用于查表的键：${key || '(未知)'}`);

// ---------- 2) 本地 NapCat 包 ----------
console.log('\n[2] 本地 NapCat（tools\\napcat）');
const mainJs = join(NAP, 'napcat.mjs');
let bundle = '';
let sha512 = '';
if (existsSync(mainJs)) {
  bundle = readFileSync(mainJs, 'utf8');
  sha512 = createHash('sha512').update(bundle).digest('hex');
  info(`napcat.mjs 大小 = ${(statSync(mainJs).size / 1048576).toFixed(1)} MB, sha512 = ${sha512}`);
} else bad('找不到 tools\\napcat\\napcat.mjs');
const m = bundle.match(/&&\s*"(\d+\.\d+\.\d+[\w.\-]*)"\s*\|\|/) || bundle.match(/"(4\.\d+\.\d+)"/);
info(`包内版本号（仅供参考，以在线 get_version_info 为准）≈ ${m ? m[1] : '?'}`);
const keyHits = key ? bundle.split(`"${key}"`).length - 1 : 0;
console.log(`    偏移表里有没有 "${key}"：共出现 ${keyHits} 次`);
if (keyHits > 0) ok('本地偏移表包含当前 QQ 版本');
else bad('本地偏移表【不含】当前 QQ 版本 → packetBackend 必然不可用（不是配置问题）');

// ---------- 3) native 组件 ----------
console.log('\n[3] native 组件');
const need = [
  ['native\\napi2native', () => existsSync(join(NAP, 'native', 'napi2native')) && readdirSync(join(NAP, 'native', 'napi2native')).some((f) => f.endsWith('.node') || f.endsWith('.dll'))],
  [`native\\packet\\MoeHoo.win32.${arch}.node`, () => existsSync(join(NAP, 'native', 'packet', `MoeHoo.win32.${arch}.node`))],
  ['native\\dpapi', () => existsSync(join(NAP, 'native', 'dpapi', `win32-${arch}`))],
];
for (const [name, fn] of need) {
  let has = false;
  try { has = fn(); } catch { /* ignore */ }
  has ? ok(name) : warn(name + ' 缺失');
}

// ---------- 4) 在线状态 ----------
console.log('\n[4] 在线 NapCat（ws://127.0.0.1:3001）');
let cfg = {};
try { cfg = (await import('../src/config.js')).loadConfig(); } catch (e) { warn('读 config.json 失败：' + e.message); }
const url = cfg?.napcat?.ws_url || 'ws://127.0.0.1:3001';
const online = await new Promise((resolve) => {
  let done = false;
  const finish = (v) => { if (!done) { done = true; resolve(v); } };
  let ws;
  try { ws = new WebSocket(url); } catch (e) { return finish({ err: String(e.message || e) }); }
  let seq = 1;
  const pending = new Map();
  const call = (action, params = {}, ms = 6000) => new Promise((res) => {
    const echo = String(seq++);
    pending.set(echo, res);
    ws.send(JSON.stringify({ action, params, echo }));
    setTimeout(() => { if (pending.has(echo)) { pending.delete(echo); res({ status: 'local-timeout' }); } }, ms);
  });
  ws.onmessage = (mm) => {
    let d; try { d = JSON.parse(mm.data); } catch { return; }
    if (d.echo && pending.has(String(d.echo))) { pending.get(String(d.echo))(d); pending.delete(String(d.echo)); }
  };
  ws.onerror = (e) => finish({ err: e?.message || 'WS 连接失败' });
  ws.onopen = async () => {
    const out = {};
    for (const a of ['get_version_info', 'get_status', 'nc_get_packet_status']) out[a] = await call(a);
    try { ws.close(); } catch {}
    finish(out);
  };
  setTimeout(() => finish({ err: '超时（8s）' }), 8000);
});
if (online.err) {
  warn('连不上 NapCat：' + online.err + '（QQ/NapCat 没起来？）');
} else {
  const vi = online.get_version_info?.data || {};
  info(`app_name=${vi.app_name} app_version=${vi.app_version} protocol=${vi.protocol_version}`);
  info(`online=${online.get_status?.data?.online}`);
  const ps = online.nc_get_packet_status || {};
  console.log('    nc_get_packet_status → ' + JSON.stringify(ps).slice(0, 600));
  const st = online.get_version_info?.status === 'ok';
  if (ps.retcode === 0 || ps.status === 'ok') ok('packetBackend 可用：send_poke / group_poke / friend_poke 应该都能用了');
  else if (st) bad('packetBackend 不可用（retcode=' + ps.retcode + '）→ 戳一戳类接口会全部失败');
}

// ---------- 结论 ----------
console.log('\n===== 结论 =====');
if (keyHits > 0) {
  console.log('  本地偏移表已包含 ' + key + '。若在线 nc_get_packet_status 仍报 1400，');
  console.log('  说明 NapCat 进程还是旧代码 —— 需要重启 NapCat（由主人操作）。');
} else {
  console.log('  本机 QQ = ' + (qqVersion || '?') + '，本地 NapCat 包（4.18.19 这一份）的偏移表里没有它。');
  console.log('  ▶ 这不是「配置没开」：唯一与 packet 有关的开关 packetBackend 只认 "disable"（反向关闭），');
  console.log('    packetServer 在 4.18.19 里已无任何读取点（空字段）。');
  console.log('  ▶ 解决：把 NapCat 升到 v4.18.28（官方 napi2native.json / packet.json 已含 "9.9.35-52892-x64"）。');
  console.log('    升级步骤见 docs\\戳一戳-packetBackend诊断与修复.md');
}
console.log('');
