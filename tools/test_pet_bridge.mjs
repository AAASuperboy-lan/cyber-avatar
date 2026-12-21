// 离线自测：pet_bridge（皮套随情绪）
// 2026-10-21 爸爸："搞定皮套随情绪" —— 心情/睡眠 → Live2D 表情，走 /api/ctrl 控制队列。
// 盯住：① 心情→表情的映射对 ② 状态没变不重复发（不刷爆队列）③ 皮套没开时安静失败
//      ④ 瞬时反应会闪一下、过后能收回 ⑤ 开关关掉就一条都不发
import { mkdirSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'pettest');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
process.env.CYBER_AVATAR_PET_STATE = join(TMP, 'pet_state.json');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✔ ' + l); } else { fail++; console.log('  ✘ ' + l + (extra ? '   ' + extra : '')); } };
const section = (t) => console.log('\n== ' + t + ' ==');

// 假皮套：记下每一次 POST 到 /api/ctrl 的指令
let got = [];
let failMode = false;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opt = {}) => {
  const u = String(url);
  if (u.endsWith('/api/ctrl')) {
    if (failMode) throw new Error('connect ECONNREFUSED');
    got.push(JSON.parse(opt.body || '[]'));
    return { ok: true, json: async () => ({ ok: true, queued: 1 }) };
  }
  if (u.endsWith('/api/status')) {
    if (failMode) throw new Error('connect ECONNREFUSED');
    return { ok: true, json: async () => ({ ok: true, queued: 0, uptimeSec: 120, lastCtrlAt: Date.now() }) };
  }
  return { ok: false, status: 404, json: async () => ({}) };
};

const M = await import('../src/pet_bridge.js');
const CFG = { pet: { enabled: true, url: 'http://127.0.0.1:8123', min_gap_ms: 0, flash_ms: 5000 } };
const reset = () => { got = []; rmSync(process.env.CYBER_AVATAR_PET_STATE, { force: true }); };

section('① 心情 → 表情映射');
{
  const cases = [
    ['happy-strong', '开心兴奋'],
    ['happy-mild', '脸红'],
    ['bored', '呆呆眼'],
  ];
  for (const [mood, expr] of cases) {
    reset();
    const r = await M.petSync(CFG, { mood, at: Date.now() });
    ok(r.ok && r.sent, `${mood} → 发出去了`);
    // ★ 必须是「先 reset 再挂表情」：Cubism 表情参数会叠，不 reset 上个表情会黏住（截图验证过）
    const cmds = got[0] || [];
    ok(got.length === 1 && cmds[0]?.type === 'reset' && cmds[1]?.type === 'expr' && cmds[1]?.name === expr,
      `${mood} → 先 reset 再挂「${expr}」`, JSON.stringify(got));
  }
  reset();
  const n = await M.petSync(CFG, { mood: 'normal', at: Date.now() });
  ok(got.length === 1 && got[0][0].type === 'reset' && got[0].length === 1, 'normal → 只发 reset（回默认，不挂奇怪表情）');
  ok(n.ok, 'normal 也算成功');
}

section('② 幂等：状态没变就别刷队列');
{
  reset();
  await M.petSync(CFG, { mood: 'happy-strong', at: 1000 });
  const r2 = await M.petSync(CFG, { mood: 'happy-strong', at: 2000 });
  ok(r2.skipped === 'same' && got.length === 1, '★ 连着两次同一个心情，只发了一次', `got=${got.length}`);
  const r3 = await M.petSync(CFG, { mood: 'bored', at: 3000 });
  ok(r3.sent && got.length === 2, '心情变了才会再发');
}

section('③ 睡着 → 闭眼；醒来回到心情');
{
  reset();
  await M.petSync(CFG, { mood: 'normal', asleep: true, at: 1000 });
  ok(got[0][1]?.name === '闭眼口水', '睡着挂「闭眼口水」');
  await M.petSync(CFG, { mood: 'happy-strong', asleep: false, at: 2000 });
  ok(got.length === 2 && got[1][1]?.name === '开心兴奋', '醒来（且心情好）→ 换回开心');
}

section('④ 间隔保护（别跟手动调试抢控制权）');
{
  reset();
  const slow = { pet: { ...CFG.pet, min_gap_ms: 4000 } };
  await M.petSync(slow, { mood: 'bored', at: 1000 });
  const r = await M.petSync(slow, { mood: 'happy-mild', at: 2000 });
  ok(r.skipped === 'gap' && got.length === 1, '4 秒内不许再发');
  const r2 = await M.petSync(slow, { mood: 'happy-mild', at: 6000 });
  ok(r2.sent === true, '过了间隔就能发');
}

section('⑤ 瞬时反应：闪一下，再收回');
{
  reset();
  const r = await M.petReact(CFG, 'shy', { at: 1000 });
  ok(r.sent && got[0][1]?.name === '脸红', '有人夸她 → 脸红');
  const during = await M.petSync(CFG, { mood: 'bored', at: 2000 });
  ok(during.skipped === 'flashing', '★ 闪的这 5 秒里，心情变化不会把它顶掉');
  const after = await M.petSync(CFG, { mood: 'bored', at: 7000 });
  ok(after.sent && got[got.length - 1][1]?.name === '呆呆眼', '闪完自动回到心情对应的表情（bored→呆呆眼）');
  const unknown = await M.petReact(CFG, '不存在的情绪', { at: 9000 });
  ok(!unknown.ok && /unknown/.test(unknown.skipped), '未知反应不瞎发');
}

section('⑥ 皮套不在线 / 开关关掉：安静失败，绝不抛错');
{
  reset();
  failMode = true;
  const r = await M.petSync(CFG, { mood: 'happy-strong', at: 1000 });
  ok(r.ok === false && /ECONNREFUSED/.test(r.error), '连不上就返回 ok=false（不抛异常）');
  const alive = await M.petAlive(CFG);
  ok(alive.ok === false, 'petAlive 也说不在线');
  failMode = false;
  const off = await M.petSync({ pet: { enabled: false } }, { mood: 'bored', at: 5000 });
  ok(off.skipped === 'disabled' && got.length === 0, '关掉以后一条都不发');
}

section('⑦ 现状能说成人话 + 状态落盘');
{
  reset();
  await M.petSync(CFG, { mood: 'happy-mild', at: Date.now() });
  const st = JSON.parse(readFileSync(process.env.CYBER_AVATAR_PET_STATE, 'utf8'));
  ok(st.lastExpr === '脸红' && st.lastOk === true, '状态写进 pet_state.json（重启也不瞎）');
  const d = M.describePetBridge(CFG);
  ok(/皮套随情绪：开着/.test(d) && /脸红/.test(d), `能说清现状：${d.slice(0, 60)}…`);
  const dOff = M.describePetBridge({ pet: { enabled: false } });
  ok(/关着/.test(dOff), '关掉时也如实说');
  ok(existsSync(M.petStatePath()), 'petStatePath() 指向的就是那份状态文件');
}

section('⑧ 换皮套也不改代码：表情名按模型解析');
{
  reset();
  // 假一个"英文表情名"的新模型
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (url, opt = {}) => {
    const u = String(url);
    if (u.endsWith('/api/info')) return { ok: true, json: async () => ({ ok: true, expressions: ['happy', 'blush', 'blank stare', 'sleepy'] }) };
    if (u.endsWith('/api/ctrl')) { got.push(JSON.parse(opt.body || '[]')); return { ok: true, json: async () => ({ ok: true, queued: 1 }) }; }
    return oldFetch(url, opt);
  };
  const r1 = await M.petSync({ pet: { enabled: true, url: 'http://127.0.0.1:8123', min_gap_ms: 0, expr: { 'happy-strong': 'happy' } } }, { mood: 'happy-strong', at: 1000 });
  ok(r1.sent && got[got.length - 1][1]?.name === 'happy', '配置里点名 → 用配置的表情名');
  const r2 = await M.petSync({ pet: { enabled: true, url: 'http://127.0.0.1:8123', min_gap_ms: 0 } }, { mood: 'happy-mild', at: 2000 });
  ok(r2.sent && got[got.length - 1][1]?.name === 'blush', `★ 没配置时按关键词匹配到「blush」`);
  const r3 = await M.petSync({ pet: { enabled: true, url: 'http://127.0.0.1:8123', min_gap_ms: 0 } }, { mood: 'bored', at: 3000 });
  ok(r3.sent && got[got.length - 1][1]?.name === 'blank stare', '「bored」匹配到 blank stare');
  globalThis.fetch = oldFetch;
}

globalThis.fetch = realFetch;
console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
