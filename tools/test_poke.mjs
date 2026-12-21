// 戳一戳自测（2026-09-27 爸爸报「有个群的戳一戳出问题了」）
// 现场：她收到的戳通知里，**不回戳的原因全是静默 return**，面板日志什么都查不到；
//       而且回戳失败也会写"回戳 X"（tryActions 的结果被丢掉）→ 排查时被带偏。
// 这个自测把每种情形摆一遍：该回的真的回（并且日志说成功）、不该回的必须写清原因、失败了要如实报。
// 用法：node tools/test_poke.mjs
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp', 'poke');
rmSync(TMP, { recursive: true, force: true });
mkdirSync(TMP, { recursive: true });
const CFG = join(TMP, 'config.json');
const LOGDIR = join(TMP, 'logs');
mkdirSync(LOGDIR, { recursive: true });

const ME = '100000001';
const DAD = '100000000';
const FRIEND = '10086';
const OK_GROUP = '999000888';      // 允许 + 接管 + 回戳开
const NO_GROUP = '999000889';      // allowed=false
const NOPB_GROUP = '999000890';    // poke_back=false

function writeCfg(over = {}) {
  writeFileSync(CFG, JSON.stringify({
    owner_qq: ME, target_qq: DAD, master_qq: DAD, spirit_name: '霄',
    deepseek: {}, napcat: { self_id: ME }, sleep: { enabled: false }, pc: {}, vision: {}, agent: {},
    behavior: { avatar_active: true, manual_mode: true },
    features: { poke_back: true, welcome: true, farewell: true },
    groups: {
      [OK_GROUP]: { allowed: true, nickname: '好刀啊' },
      [NO_GROUP]: { allowed: false, nickname: '好刀啊' },
      [NOPB_GROUP]: { allowed: true, nickname: '好刀啊' },
    },
    ...over,
  }), 'utf8');
}
writeCfg();

process.env.CYBER_AVATAR_CONFIG = CFG;
process.env.CYBER_AVATAR_LOG_DIR = LOGDIR;
process.env.CYBER_AVATAR_PERSONA_DIR = join(TMP, 'persona');
process.env.CYBER_AVATAR_PANEL_LOG = join(TMP, 'panel_log.txt');
process.env.CYBER_AVATAR_REMINDERS = join(TMP, 'reminders.json');

const { handleNoticeEvent } = await import('../src/qq_actions.js');
const { loadConfig, resetCache } = await import('../src/config.js');

let pass = 0, fail = 0;
const ok = (c, l, extra = '') => { if (c) { pass++; console.log('  ✅ ' + l); } else { fail++; console.log('  ❌ ' + l + (extra ? '  → ' + extra : '')); } };

const calls = [];
function fakeBot({ fail = false } = {}) {
  return {
    transport: {
      async call(action, params) {
        calls.push({ action, params });
        if (fail) throw new Error('send_poke 失败：NapCat PacketBackend 不支持当前 QQ 版本');
        return { status: 'ok', retcode: 0, data: {} };
      },
    },
  };
}
const pokeEvt = (gid, by, target = ME) => ({
  type: 'notice', kind: 'poke', group_id: gid, user_id: target, operator_id: by, sub_type: 'poke',
});
const panelLines = () => (existsSync(join(TMP, 'panel_log.txt')) ? readFileSync(join(TMP, 'panel_log.txt'), 'utf8').split('\n').filter(Boolean) : []);
const pokeLines = () => panelLines().filter((l) => /回戳|有人戳我/.test(l));
function clearPanel() { try { writeFileSync(join(TMP, 'panel_log.txt'), '', 'utf8'); } catch { } }

console.log('== ① 允许群 + 别人戳我 → 真的回戳，日志说清成功 ==');
clearPanel(); calls.length = 0;
resetCache();
await handleNoticeEvent(fakeBot(), pokeEvt(OK_GROUP, FRIEND), loadConfig());
const l1 = pokeLines();
console.log('  日志：' + (l1.join(' | ') || '(没写)'));
ok(calls.length === 1 && calls[0].action === 'send_poke', '调了 send_poke', JSON.stringify(calls[0] || null));
ok(calls[0] && String(calls[0].params.user_id) === FRIEND && String(calls[0].params.group_id) === OK_GROUP, '戳的是戳我的人、戳在该群');
ok(/回戳 10086 成功/.test(l1.join(' ')), '日志写明"回戳…成功"（带 retcode）');

console.log('\n== ② 没被允许的群 → 不回戳，但必须写清原因（这次事故的核心） ==');
clearPanel(); calls.length = 0;
resetCache();
await handleNoticeEvent(fakeBot(), pokeEvt(NO_GROUP, FRIEND), loadConfig());
const l2 = pokeLines().join(' ');
console.log('  日志：' + (l2 || '(没写)'));
ok(calls.length === 0, '没有发戳');
ok(/有人戳我/.test(l2), '写了一条"有人戳我"');
ok(/allowed=false|没被允许/.test(l2), '写明原因：这个群没被允许');
ok(/10086/.test(l2), '写清了是谁戳的');

console.log('\n== ③ 关掉回戳开关 / 未接管 / 拿不到戳人者 ==');
for (const [label, cfgPatch, evt, want] of [
  ['features.poke_back=false', { features: { poke_back: false, welcome: true, farewell: true } }, pokeEvt(NOPB_GROUP, FRIEND), /回戳开关关着/],
  ['avatar_active=false', { behavior: { avatar_active: false, manual_mode: true } }, pokeEvt(OK_GROUP, FRIEND), /未接管/],
  ['通知里没有戳人者', {}, pokeEvt(OK_GROUP, ''), /没带戳人者|戳我的人 未知/],
]) {
  writeCfg(cfgPatch);
  clearPanel(); calls.length = 0;
  resetCache();
  await handleNoticeEvent(fakeBot(), evt, loadConfig());
  const l = pokeLines().join(' ');
  ok(calls.length === 0 && want.test(l), `${label} → 不回戳且日志写明原因`, l || '(日志空)');
}

console.log('\n== ④ 回戳失败 → 如实报失败（以前会谎报"回戳"）==');
writeCfg();
clearPanel(); calls.length = 0;
resetCache();
await handleNoticeEvent(fakeBot({ fail: true }), pokeEvt(OK_GROUP, FRIEND), loadConfig());
const l4 = pokeLines().join(' ');
console.log('  日志：' + (l4 || '(没写)'));
ok(/回戳 10086 失败/.test(l4), '日志写明"失败"');
ok(/PacketBackend/.test(l4), '把 NapCat 的原始失败原因带出来了');
ok(!/成功/.test(l4), '没有同时说成功');

console.log('\n== ⑤ 戳的不是我 → 照旧静默（群里互戳不该刷面板日志） ==');
clearPanel(); calls.length = 0;
resetCache();
await handleNoticeEvent(fakeBot(), pokeEvt(OK_GROUP, FRIEND, '777777'), loadConfig());
ok(calls.length === 0 && pokeLines().length === 0, '不调接口、不写日志', JSON.stringify(pokeLines()));

console.log('\n== ⑥ 限流：30 秒内第二次不回戳，但要写原因 ==');
writeCfg();
clearPanel(); calls.length = 0;
resetCache();
await handleNoticeEvent(fakeBot(), pokeEvt(NOPB_GROUP === OK_GROUP ? OK_GROUP : OK_GROUP, FRIEND), loadConfig());  // 第一次（poke_state 从零开始）
clearPanel();
await handleNoticeEvent(fakeBot(), pokeEvt(OK_GROUP, '20000'), loadConfig());   // 30 秒内第二次
const l6 = pokeLines().join(' ');
ok(calls.length === 1, '只戳了第一次', '调了 ' + calls.length + ' 次');
ok(/限流/.test(l6), '第二次写明是限流', l6 || '(日志空)');

console.log('\n== ⑦ 爸爸要的那个群：未允许，但 groups[].poke_back=true → 被戳要回戳 ==');
const OPTIN_GROUP = '999000891';
writeCfg({
  groups: {
    [OK_GROUP]: { allowed: true, nickname: '好刀啊' },
    [NO_GROUP]: { allowed: false, nickname: '好刀啊' },
    [NOPB_GROUP]: { allowed: true, nickname: '好刀啊' },
    [OPTIN_GROUP]: { allowed: false, nickname: '好刀啊', poke_back: true },   // 只开回戳，不主动说话
  },
});
clearPanel(); calls.length = 0;
resetCache();
await handleNoticeEvent(fakeBot(), pokeEvt(OPTIN_GROUP, FRIEND), loadConfig());
const l7 = pokeLines().join(' ');
console.log('  日志：' + (l7 || '(没写)'));
ok(calls.length === 1, '未允许也真的回戳了', '调了 ' + calls.length + ' 次');
ok(/回戳 10086 成功/.test(l7), '日志写明成功');
ok(/本群单独开了回戳/.test(l7), '日志标明是"本群单独开的"（不是群被允许了）');

console.log('\n== ⑧ 群里单独关掉回戳（groups[].poke_back=false）==');
writeCfg({
  groups: {
    [OK_GROUP]: { allowed: true, nickname: '好刀啊', poke_back: false },
    [NO_GROUP]: { allowed: false, nickname: '好刀啊' },
    [NOPB_GROUP]: { allowed: true, nickname: '好刀啊' },
  },
});
clearPanel(); calls.length = 0;
resetCache();
await handleNoticeEvent(fakeBot(), pokeEvt(OK_GROUP, FRIEND), loadConfig());
const l8 = pokeLines().join(' ');
ok(calls.length === 0 && /本群单独关掉了回戳/.test(l8), '不回戳，且原因写明是群里单独关的', l8 || '(日志空)');

console.log('\n== ⑨ 真 config.json：爸爸点的那个群确实开着回戳 ==');
{
  const real = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8'));
  const g = real.groups['100000003'];
  ok(!!g, 'config.json 里有群 100000003（' + (g && g.name ? g.name : '') + '）');
  ok(g && g.poke_back === true, '100000003 的 poke_back=true（爸爸 2026-09-27 的要求）', JSON.stringify(g && g.poke_back));
}

rmSync(TMP, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
