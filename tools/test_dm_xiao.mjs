// 端到端测「爸爸↔霄 私聊」：他说一句 → 中转送给她 → 她回执 → 中转带回这条线
import { readFileSync } from 'node:fs';

const ROOT = '<repo>/';
const pin = JSON.parse(readFileSync(ROOT + 'config.json', 'utf8')).bridge.phone_pin;
const H = { cookie: 'xiao_pin=' + pin, 'content-type': 'application/json' };

const results = [];
const ok = (n, p, d = '') => { results.push(p); console.log((p ? '✅ ' : '❌ ') + n + (d ? ' ｜ ' + d : '')); };

// ① 页面在
let r = await fetch('http://127.0.0.1:8098/dm', { headers: { cookie: H.cookie }, signal: AbortSignal.timeout(8000) });
let t = await r.text();
ok('/dm 页面可开', r.status === 200 && t.includes('id="log"'), 'status ' + r.status + '，' + t.length + ' 字节');
ok('/dm 指向私聊接口', t.includes('/api/dm/thread'));

// ② 爸爸说一句
const said = '在吗？QQ 封了，先在这条线说话。';
r = await fetch('http://127.0.0.1:8098/api/dm/say', { method: 'POST', headers: H, body: JSON.stringify({ text: said }), signal: AbortSignal.timeout(8000) });
const j = await r.json();
ok('爸爸这句写进去了', r.status === 200 && j.ok, JSON.stringify(j).slice(0, 80));

// ③ 等中转 + 她回
console.log('等她的回执（最多 90 秒）…');
let reply = null;
for (let i = 0; i < 18; i++) {
  await new Promise((res) => setTimeout(res, 5000));
  const tr = await fetch('http://127.0.0.1:8098/api/dm/thread', { headers: { cookie: H.cookie }, signal: AbortSignal.timeout(8000) });
  const tj = await tr.json();
  const items = tj.items || [];
  const last = items[items.length - 1];
  if (last && last.from === 'xiao') { reply = last; break; }
  process.stdout.write('.');
}
console.log('');
if (reply) ok('她回了', true, String(reply.text).slice(0, 100));
else ok('她回了', false, '90 秒内没有回执，看 data/dm_relay.log');

const pass = results.filter(Boolean).length;
console.log(`\n=== ${pass}/${results.length} 通过 ===`);
