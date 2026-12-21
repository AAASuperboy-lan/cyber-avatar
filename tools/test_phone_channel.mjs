// 手机端自测：页面 / 对话接口 / manifest / 口令闸门，四个都验一遍。
import { readFileSync } from 'node:fs';

const cfg = JSON.parse(readFileSync('<repo>/config.json', 'utf8'));
const pin = cfg.bridge.phone_pin;
const base = 'http://127.0.0.1:8098';
const H = { cookie: 'xiao_pin=' + pin };

const results = [];
const ok = (name, pass, detail = '') => { results.push(pass); console.log((pass ? '✅ ' : '❌ ') + name + (detail ? ' ｜ ' + detail : '')); };

try {
  let r = await fetch(base + '/?pin=' + pin, { signal: AbortSignal.timeout(8000) });
  const page = await r.text();
  ok('聊天页可打开', r.status === 200 && page.includes('id="log"'), 'status ' + r.status + '，' + page.length + ' 字节');
  ok('聊天页带 PWA 头', page.includes('manifest.webmanifest') && page.includes('apple-mobile-web-app-capable'));

  r = await fetch(base + '/api/thread?since=0', { headers: H, signal: AbortSignal.timeout(8000) });
  const j = await r.json();
  ok('对话接口有数据', r.status === 200 && Array.isArray(j.items) && j.items.length > 0, (j.items || []).length + ' 条');

  r = await fetch(base + '/manifest.webmanifest', { headers: H, signal: AbortSignal.timeout(8000) });
  const mj = await r.json();
  ok('manifest 可读', r.status === 200 && mj.display === 'standalone', 'name=' + mj.name);

  r = await fetch(base + '/api/thread', { signal: AbortSignal.timeout(8000) });
  ok('没口令 → 拒绝', r.status === 401, 'status ' + r.status);

  r = await fetch(base + '/sw.js', { headers: H, signal: AbortSignal.timeout(8000) });
  const sw = await r.text();
  ok('service worker 可读', r.status === 200 && sw.includes('addEventListener'), sw.length + ' 字节');
} catch (e) {
  ok('自测异常', false, e.message);
}

const pass = results.filter(Boolean).length;
console.log(`\n=== ${pass}/${results.length} 通过 ===`);
process.exit(pass === results.length ? 0 : 1);
