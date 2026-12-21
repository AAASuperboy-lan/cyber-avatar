// 给 NapCat 的 onebot11_<QQ>.json 启用正向 WebSocket(127.0.0.1:3001)
// 兼容两种字段名：network.websocketServers（NapCat 4.x）与 wsServers（旧版）
// 用法：node tools/enable_ws.mjs [可选QQ号]
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CFG_DIR = join(ROOT, 'tools', 'napcat', 'config');

function makeServer() {
  return {
    name: 'cyber-avatar',
    enable: true,
    host: '127.0.0.1',
    port: 3001,
    messagePostFormat: 'array',
    reportSelfMessage: false,
    token: '',
    enableForcePushEvent: true,
    debug: false,
    heartInterval: 30000,
  };
}

function patch(obj) {
  const net = obj.network || obj;
  const key = Array.isArray(net.websocketServers) ? 'websocketServers' : (Array.isArray(net.wsServers) ? 'wsServers' : null);
  if (!key) return 'no-field';
  const arr = net[key];
  const hit = arr.find((s) => s && Number(s.port) === 3001);
  if (hit) { hit.enable = true; return 'exists'; }
  arr.push(makeServer());
  return 'added';
}

const args = process.argv.slice(2);
const wantQq = args[0];
if (!existsSync(CFG_DIR)) { console.log('NapCat config 目录不存在: ' + CFG_DIR); process.exit(1); }
const files = readdirSync(CFG_DIR).filter((f) => f.startsWith('onebot11_') && f.endsWith('.json') && (!wantQq || f.includes(String(wantQq))));
if (!files.length) { console.log('未找到 onebot11_*.json（请先启动一次 NapCat 生成配置）'); process.exit(0); }

for (const f of files) {
  const p = join(CFG_DIR, f);
  try {
    const cfg = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
    const r = patch(cfg);
    if (r === 'no-field') { console.log('✘ 未识别网络字段: ' + f); continue; }
    writeFileSync(p, JSON.stringify(cfg, null, 2), 'utf8');
    console.log(`✔ ${r === 'added' ? '已写入' : '已启用'} WS 127.0.0.1:3001 → ${f}`);
  } catch (e) {
    console.log('✘ 处理失败 ' + f + ' : ' + e.message);
  }
}
console.log('完成。若 NapCat 正在运行，需要重载网络配置或在 WebUI 里点一下保存，或重启 NapCat。');
