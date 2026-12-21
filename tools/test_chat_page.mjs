// 验：桌面面板的 /chat 聊天页 + 头部按钮
const results = [];
const ok = (n, p, d = '') => { results.push(p); console.log((p ? '✅ ' : '❌ ') + n + (d ? ' ｜ ' + d : '')); };

for (const u of ['http://127.0.0.1:8099/chat', 'http://127.0.0.1:8099/']) {
  try {
    const r = await fetch(u, { signal: AbortSignal.timeout(8000) });
    const t = await r.text();
    if (u.endsWith('/chat')) {
      ok('/chat 是聊天页', r.status === 200 && t.includes('id="log"') && t.includes('/api/thread'), 'status ' + r.status + '，' + t.length + ' 字节');
    } else {
      ok('面板头部有「聊天页」按钮', r.status === 200 && t.includes('聊天页'), 'status ' + r.status);
    }
  } catch (e) { ok(u, false, e.message); }
}

// 经 /xiao 前缀（DSH 里）也要能用
try {
  const r = await fetch('http://127.0.0.1:8099/xiao/chat', { signal: AbortSignal.timeout(8000) });
  const t = await r.text();
  ok('/xiao/chat 也能开（DSH 内）', r.status === 200 && t.includes("apiPrefix") === false && t.includes('const API = "/xiao"'), 'status ' + r.status);
} catch (e) { ok('/xiao/chat', false, e.message); }

const pass = results.filter(Boolean).length;
console.log(`\n=== ${pass}/${results.length} 通过 ===`);
process.exit(pass === results.length ? 0 : 1);
