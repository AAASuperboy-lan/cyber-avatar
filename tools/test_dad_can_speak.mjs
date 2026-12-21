// 验「爸爸能不能在频道里说话」：以 from=dad 往 8098 发一条，确认落库，然后把它删掉（别污染频道）。
import { readFileSync, writeFileSync } from 'node:fs';

const ROOT = '<repo>/';
const cfg = JSON.parse(readFileSync(ROOT + 'config.json', 'utf8'));
const pin = cfg.bridge.phone_pin;
const THREAD = ROOT + 'data/bridge/mama.jsonl';

const before = readFileSync(THREAD, 'utf8').split('\n').filter(Boolean);

let sent = false;
try {
  const r = await fetch('http://127.0.0.1:8098/api/say', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: 'xiao_pin=' + pin },
    body: JSON.stringify({ from: 'dad', text: '（这条是身份测试，一会儿删掉）' }),
    signal: AbortSignal.timeout(8000),
  });
  const j = await r.json();
  sent = !!(j && j.ok);
  console.log((sent ? '✅ ' : '❌ ') + '以「爸爸」身份发送 → status ' + r.status + '，返回 ' + JSON.stringify(j).slice(0, 90));
} catch (e) {
  console.log('❌ 发送异常：' + e.message.slice(0, 80));
}

// 检查落库
const after = readFileSync(THREAD, 'utf8').split('\n').filter(Boolean);
const last = after[after.length - 1] || '';
let okLine = false;
try { const o = JSON.parse(last); okLine = o.from === 'dad' && String(o.text).includes('身份测试'); } catch { /* ignore */ }
console.log((okLine ? '✅ ' : '❌ ') + '频道里落成了 from=dad：' + last.slice(0, 110));

// 清理：把这条测试删掉（如果确实是那条）
if (okLine && after.length === before.length + 1) {
  writeFileSync(THREAD, after.slice(0, -1).join('\n') + '\n', 'utf8');
  console.log('🧹 已删除测试那条（频道保持干净）');
}

// 另外验桌面面板的身份下拉里也有爸爸
try {
  const r = await fetch('http://127.0.0.1:8099/chat', { signal: AbortSignal.timeout(6000) });
  const t = await r.text();
  console.log((t.includes('whoBtn') ? '✅ ' : '❌ ') + '聊天页有身份切换按钮（whoBtn）');
} catch (e) {
  console.log('❌ 聊天页检查失败：' + e.message.slice(0, 60));
}
