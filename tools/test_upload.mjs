// 验「传 md 给我」这条路：往 8098 真传一个 md，看有没有落在 data/inbox/ 且内容完整。
import { readFileSync, existsSync, unlinkSync } from 'node:fs';

const ROOT = '<repo>/';
const pin = JSON.parse(readFileSync(ROOT + 'config.json', 'utf8')).bridge.phone_pin;

const body = '# 测试文件\n\n这是爸爸传给我的 md，用来验证通道。\n\n- 第一条\n- 第二条\n';
const name = '上传通道自测.md';

const results = [];
const ok = (n, p, d = '') => { results.push(p); console.log((p ? '✅ ' : '❌ ') + n + (d ? ' ｜ ' + d : '')); };

let savedPath = '';
try {
  const r = await fetch(`http://127.0.0.1:8098/api/upload?name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { cookie: 'xiao_pin=' + pin, 'content-type': 'application/octet-stream' },
    body: Buffer.from(body, 'utf8'),
    signal: AbortSignal.timeout(10000),
  });
  const j = await r.json();
  ok('上传返回成功', r.status === 200 && j.ok, JSON.stringify(j).slice(0, 100));
  savedPath = j.path || '';
} catch (e) { ok('上传', false, e.message.slice(0, 80)); }

if (savedPath) {
  const abs = ROOT + savedPath;
  ok('文件真落地', existsSync(abs), savedPath);
  if (existsSync(abs)) {
    const got = readFileSync(abs, 'utf8');
    ok('内容完整', got === body, got.length + ' 字节');
    unlinkSync(abs);              // 清理自测文件
    console.log('🧹 已删除自测文件');
  }
}

// 没口令不能传
try {
  const r = await fetch('http://127.0.0.1:8098/api/upload?name=x.md', { method: 'POST', body: Buffer.from('x'), signal: AbortSignal.timeout(6000) });
  ok('没口令 → 拒绝', r.status === 401, 'status ' + r.status);
} catch (e) { ok('没口令检查', false, e.message.slice(0, 60)); }

const pass = results.filter(Boolean).length;
console.log(`\n=== ${pass}/${results.length} 通过 ===`);
