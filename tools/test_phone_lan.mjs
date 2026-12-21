// 确认手机版频道在局域网地址上真的能打开（用本机 LAN IP，不是 127.0.0.1）
import { readFileSync } from 'node:fs';

const pin = JSON.parse(readFileSync('<repo>/config.json', 'utf8')).bridge.phone_pin;
const base = 'http://192.168.2.172:8098';
const H = { cookie: 'xiao_pin=' + pin };

const results = [];
const ok = (n, p, d = '') => { results.push(p); console.log((p ? '✅ ' : '❌ ') + n + (d ? ' ｜ ' + d : '')); };

try {
  let r = await fetch(base + '/?pin=' + pin, { signal: AbortSignal.timeout(8000) });
  let t = await r.text();
  ok('局域网 / 能打开聊天页', r.status === 200 && t.includes('id="log"'), 'status ' + r.status + '，' + t.length + ' 字节');

  r = await fetch(base + '/api/thread?since=0', { headers: H, signal: AbortSignal.timeout(8000) });
  const j = await r.json();
  ok('局域网 /api/thread 有数据', r.status === 200 && (j.items || []).length > 0, (j.items || []).length + ' 条');

  r = await fetch(base + '/manifest.webmanifest', { headers: H, signal: AbortSignal.timeout(8000) });
  ok('局域网 manifest 可读', r.status === 200, 'status ' + r.status);
} catch (e) { ok('局域网访问', false, e.message.slice(0, 80)); }

const pass = results.filter(Boolean).length;
console.log(`\n=== ${pass}/${results.length} 通过 ===`);
process.exit(pass === results.length ? 0 : 1);
