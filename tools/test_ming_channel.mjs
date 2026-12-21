// 私人频道自测：页面 /ming、接口 /api/ming/thread、发一句能不能落地
import { readFileSync } from 'node:fs';

const ROOT = '<repo>/';
const pin = JSON.parse(readFileSync(ROOT + 'config.json', 'utf8')).bridge.phone_pin;
const H = { cookie: 'xiao_pin=' + pin };
const base = 'http://127.0.0.1:8098';

const results = [];
const ok = (n, p, d = '') => { results.push(p); console.log((p ? '✅ ' : '❌ ') + n + (d ? ' ｜ ' + d : '')); };

try {
  let r = await fetch(base + '/ming', { headers: H, signal: AbortSignal.timeout(8000) });
  const t = await r.text();
  ok('/ming 能开且是聊天页', r.status === 200 && t.includes('id="log"'), 'status ' + r.status + '，' + t.length + ' 字节');
  ok('/ming 走私人接口', t.includes('/api/ming/thread'));

  r = await fetch(base + '/api/ming/thread', { headers: H, signal: AbortSignal.timeout(8000) });
  const j = await r.json();
  ok('/api/ming/thread 可读', r.status === 200 && Array.isArray(j.items), '条数 ' + (j.items || []).length);

  r = await fetch(base + '/api/ming/say', {
    method: 'POST',
    headers: { ...H, 'content-type': 'application/json' },
    body: JSON.stringify({ from: 'ming', text: '（私人频道自测，稍后删）' }),
    signal: AbortSignal.timeout(8000),
  });
  const s = await r.json();
  ok('/api/ming/say 能写入', r.status === 200 && s.ok, JSON.stringify(s).slice(0, 80));
} catch (e) {
  ok('自测异常', false, e.message.slice(0, 80));
}

const pass = results.filter(Boolean).length;
console.log(`\n=== ${pass}/${results.length} 通过 ===`);
