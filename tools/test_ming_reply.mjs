// 端到端：以「爸爸」身份在私人频道说一句 → 等 40 秒 → 看溟的值守有没有回
import { readFileSync } from 'node:fs';

const ROOT = '<repo>/';
const pin = JSON.parse(readFileSync(ROOT + 'config.json', 'utf8')).bridge.phone_pin;
const H = { cookie: 'xiao_pin=' + pin, 'content-type': 'application/json' };
const base = 'http://127.0.0.1:8098';

const said = '频道测试：你在不在？';
try {
  const r = await fetch(base + '/api/ming/say', {
    method: 'POST', headers: H,
    body: JSON.stringify({ from: 'dad', text: said }),
    signal: AbortSignal.timeout(8000),
  });
  console.log((r.status === 200 ? '✅ ' : '❌ ') + '以爸爸身份发了一句：' + said);
} catch (e) { console.log('❌ 发送失败：' + e.message.slice(0, 60)); }

console.log('等他回（最多 60 秒）…');
let reply = null;
for (let i = 0; i < 12; i++) {
  await new Promise((r) => setTimeout(r, 5000));
  const j = await (await fetch(base + '/api/ming/thread', { headers: { cookie: H.cookie }, signal: AbortSignal.timeout(8000) })).json();
  const items = j.items || [];
  const last = items[items.length - 1];
  if (last && last.from === 'ming') { reply = last; break; }
  process.stdout.write('.');
}
console.log('');
if (reply) {
  console.log('✅ 溟回了：' + reply.text.slice(0, 160));
  console.log('   （耗时约 ' + Math.round((reply.t - Date.now()) / 1000) + ' 秒内）');
} else {
  console.log('❌ 60 秒内没有回话（值守可能没跑到，看 data/ming_duty.log）');
}
