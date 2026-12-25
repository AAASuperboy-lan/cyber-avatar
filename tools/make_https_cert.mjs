// 🔒 换局域网后重新生成 HTTPS 自签证书（手机陀螺仪要用 HTTPS）
// 用法：node tools/make_https_cert.mjs  然后重启 https_proxy（或重启 services_watch）
// 证书会把本机所有局域网 IPv4（包括 Tailscale 的 100.x）都放进 SAN，
// 这样同一天里换 WiFi / 用 Tailscale 时不需要重新点证书。
import { existsSync, mkdirSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'https');
const CERT = join(DIR, 'cert.pem');
const KEY = join(DIR, 'key.pem');

function pickIPs() {
  const out = [];
  for (const [name, arr] of Object.entries(networkInterfaces())) {
    for (const a of arr || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (a.address.startsWith('169.254.')) continue;
      if (a.address.startsWith('172.') && /vethernet|wsl/i.test(name)) continue;
      out.push({ name, ip: a.address });
    }
  }
  // 去重；把 WLAN 排前面
  const seen = new Set();
  out.sort((a, b) => (/wlan|wi-?fi|无线/i.test(b.name) ? 1 : 0) - (/wlan|wi-?fi|无线/i.test(a.name) ? 1 : 0));
  const ips = [];
  for (const x of out) { if (!seen.has(x.ip)) { seen.add(x.ip); ips.push(x.ip); } }
  return ips;
}

const ips = pickIPs();
if (!ips.length) { console.error('找不到局域网 IPv4'); process.exit(1); }
const ossl = existsSync('C:\\Program Files\\Git\\usr\\bin\\openssl.exe') ? 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe' : 'openssl';
mkdirSync(DIR, { recursive: true });
const san = ips.map((ip) => 'IP:' + ip).concat(['IP:127.0.0.1', 'DNS:localhost']).join(',');
execFileSync(ossl, [
  'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
  '-keyout', KEY, '-out', CERT, '-days', '825',
  '-subj', '/CN=cyber-avatar-lan',
  '-addext', 'subjectAltName=' + san,
], { stdio: ['ignore', 'ignore', 'ignore'] });
console.log('HTTPS 证书已生成，SAN:', ips.join(', '), '（旧证书已被覆盖；https_proxy 需要重启才会用新证书）');
