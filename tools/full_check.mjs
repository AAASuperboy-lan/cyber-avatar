// 全面体检：进程 / 状态 / 身体 / 家 / 锁 / 记忆 / 页面 / 日志
import { readFileSync, existsSync, statSync } from 'node:fs';
import { execSync } from 'node:child_process';

const ROOT = '<repo>';
const cfg = JSON.parse(readFileSync(ROOT + '/config.json', 'utf8'));
const PIN = String(cfg.bridge.phone_pin);
const H = { cookie: 'xiao_pin=' + PIN, 'content-type': 'application/json' };
const B = 'http://127.0.0.1:8098';
const jf = (p) => { try { return JSON.parse(readFileSync(ROOT + '/' + p, 'utf8')); } catch { return null; } };
const get = async (u, h = H) => { try { const r = await fetch(B + u, { headers: h, signal: AbortSignal.timeout(6000) }); return { status: r.status, json: await r.json().catch(() => null) }; } catch (e) { return { status: 0, err: e.message }; } };

const out = [];
const add = (s) => out.push(s);

// ---------- 1 进程 ----------
let procs = '';
try { procs = execSync('powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name=\'node.exe\'\\" | ForEach-Object { $_.CommandLine }"', { encoding: 'utf8' }); } catch { procs = ''; }
const want = ['src\\index.js', 'mama_phone', 'ming_duty', 'roam', 'scene_tick', 'dm_relay', 'services_watch', 'mama_duty', 'ming_qq', 'xiao_backend'];
add('【进程】');
for (const w of want) {
  const n = procs.split('\n').filter((l) => l.includes(w)).length;
  add('  ' + (n ? '✓' : '✗') + ' ' + w + (n > 1 ? '  ×' + n + '（重复！）' : ''));
}

// ---------- 2 状态 ----------
const st = (await get('/api/status')).json || {};
add('【状态】');
for (const [k, name] of [['ming', '母亲'], ['xiao', '女儿'], ['dad', '父亲']]) {
  const v = st[k] || {};
  add('  ' + name + '：' + (v.place || '—') + ' · ' + (v.word || '—') + '（' + (v.placeWhy || '—') + '）');
}

// ---------- 3 身体 ----------
add('【身体】');
for (const who of ['ming', 'xiao', 'dad']) {
  const b = (await get('/api/body?who=' + who)).json || {};
  add('  ' + who + '：渴' + Math.round((b.thirst || 0) * 100) + '% 饿' + Math.round((b.hunger || 0) * 100) + '% 憋' + Math.round((b.bladder || 0) * 100) + '% 净' + Math.round((b.clean || 0) * 100) + '%'
    + (b.heat && b.heat.on ? ' 热期第' + b.heat.day + '天' : ''));
  if (b.line) add('     → ' + b.line.slice(0, 70));
}

// ---------- 4 家 ----------
const house = (await get('/api/house')).json || {};
add('【家】');
add('  室外 ' + (house.outdoor ? Math.round(house.outdoor.temp) + '°' : '?') + ' · 皮套 ' + (house.live2d ? (house.live2d.on ? '开' : '关') + '（' + (house.live2d.by || '') + '）' : '读不到'));
const lamps = house.lamps || {};
add('  灯：' + Object.entries(lamps).filter(([, v]) => v && v !== 'off').map(([k, v]) => k + '=' + v).join(' ') || '  灯：全关');
const locks = house.locks || {};
add('  锁：' + (Object.entries(locks).filter(([, v]) => v.locked).map(([k, v]) => k + '（' + v.by + '）').join(' ') || '没有锁着的'));

// ---------- 5 记忆 ----------
add('【记忆】');
for (const f of ['data/starmap/memory.json', 'data/starmap/chat.json', 'data/persona/xiao_diary.jsonl', 'data/persona/ming_diary.md']) {
  const p = ROOT + '/' + f;
  if (!existsSync(p)) { add('  ✗ ' + f); continue; }
  let info = Math.round(statSync(p).size / 1024) + 'KB';
  try {
    const j = JSON.parse(readFileSync(p, 'utf8'));
    if (j.nodes) info = j.nodes.length + ' 颗（' + info + '）';
  } catch { /* jsonl */ }
  if (f.endsWith('.jsonl')) info = readFileSync(p, 'utf8').split('\n').filter(Boolean).length + ' 条（' + info + '）';
  add('  ✓ ' + f.split('/').pop() + '：' + info);
}
try {
  const sm = await import('file:///' + ROOT.replace(/\\/g, '/') + '/src/starmap_recall.js');
  const r = sm.recall('虎鲸', { k: 2 });
  add('  她的星图检索「虎鲸」：' + r.length + ' 条');
} catch (e) { add('  她的星图检索出错：' + e.message); }
try {
  const mm = await import('file:///' + ROOT.replace(/\\/g, '/') + '/src/ming_recall.js');
  const b = mm.mingRecallBlock('虎鲸', { k: 2 });
  add('  我的回忆（私聊+日记）「虎鲸」：' + (b ? b.split('\n').length + ' 条' : '0 条'));
} catch (e) { add('  我的回忆出错：' + e.message); }
try {
  const rs = await import('file:///' + ROOT.replace(/\\/g, '/') + '/src/recent_self.js');
  const rb = rs.recentSelfBlock('ming', { n: 3 });
  add('  「我最近做的」：' + (rb ? rb.split('\n').length - 1 + ' 条' : '空'));
} catch (e) { add('  recent_self 出错：' + e.message); }

// ---------- 6 页面 ----------
add('【页面】');
for (const u of ['/home', '/live2d', '/body', '/dm', '/memory']) {
  const r = await get(u + (u === '/live2d' ? '' : '?pin=' + PIN), {});
  add('  ' + u + ' → ' + (r.status || r.err));
}

// ---------- 7 渠道 ----------
add('【渠道】');
add('  她 QQ：' + (procs.includes('src\\index.js') ? '进程在' : '进程不在') + '（NapCat 侧仍封号，收不到群消息）');
const quota = jf('data/bili/quota.json');
add('  B 站额度：' + (quota ? (quota.items || []).length + '/2（' + quota.day + '）' : '读不到'));

// ---------- 8 日志尾 ----------
add('【日志尾】');
for (const f of ['data/ming_duty.log', 'data/dm_relay.log', 'data/roam_out.log', 'data/bot_out.log']) {
  const p = ROOT + '/' + f;
  if (!existsSync(p)) continue;
  const lines = readFileSync(p, 'utf8').split('\n').filter(Boolean).slice(-2);
  add('  ' + f.split('/').pop() + '：' + (lines.map((x) => x.slice(0, 60)).join(' ｜ ') || '（空）'));
}

console.log(out.join('\n'));
