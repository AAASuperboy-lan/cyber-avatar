// config 抗断电恢复测试（2026-09-26 事故：断电把 config.json 变成 38KB 纯 NUL → 她起不来）
// 用法：node tools/test_config_recovery.mjs
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

let pass = 0, fail = 0;
const ok = (cond, name, extra) => {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra ? '  → ' + extra : '')); }
};

const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'cfgtest-'));
const cfgPath = path.join(sandbox, 'config.json');
process.env.CYBER_AVATAR_CONFIG = cfgPath;

const mod = await import('../src/config.js');
const { loadConfig, saveConfig, resetCache } = mod;

const good = {
  owner_qq: '100000001', target_qq: '100000000', master_qq: '100000000',
  spirit_name: '霄', deepseek: { api_key: 'k' }, napcat: { ws_url: 'ws://127.0.0.1:3001', self_id: '100000001' },
  groups: { '100000011': { allowed: true } }, behavior: {}, agent: {}, sleep: {}, pc: {}, vision: {},
  dm_whitelist: { enabled: true },
};

console.log('== 1. 正常配置能读 ==');
fs.writeFileSync(cfgPath, JSON.stringify(good), 'utf8');
resetCache();
let c = loadConfig();
ok(c.master_qq === '100000000' && c.spirit_name === '霄', '读到 master_qq / spirit_name');
ok(c.dm_whitelist?.enabled === true, '新功能段（dm_whitelist）在');
ok(c.groups['100000011']?.allowed === true, '群设置合并正常');

console.log('== 2. 断电事故复现：config.json 变成纯 NUL → 自动吃 .bak ==');
fs.writeFileSync(cfgPath + '.bak', JSON.stringify(good), 'utf8');
fs.writeFileSync(cfgPath, Buffer.alloc(38263, 0)); // 就是事故现场：38263 字节全 0
resetCache();
const logged = [];
const origErr = console.error;
console.error = (...a) => logged.push(a.join(' '));
try {
  c = loadConfig();
} finally { console.error = origErr; }
ok(c.master_qq === '100000000', '坏配置时回落到 .bak，设置没丢', JSON.stringify(c && { m: c.master_qq }));
const brokenCopies = fs.readdirSync(sandbox).filter((f) => f.includes('.broken-'));
ok(brokenCopies.length === 1, '坏文件留证 config.json.broken-*', brokenCopies.join(','));
ok(brokenCopies.length && fs.statSync(path.join(sandbox, brokenCopies[0])).size === 38263, '留证文件保留原始 38263 字节');
ok(logged.some((l) => /清零|NUL|不可用/.test(l)), '控制台有中文告警', logged.join(' | ').slice(0, 120));

console.log('== 3. 空文件 / 半截 JSON 也能吃备份 ==');
for (const [name, content] of [['空文件', ''], ['半截 JSON', '{"owner_qq":"392679'], ['BOM 变体', '\uFEFF' + JSON.stringify(good)]]) {
  fs.writeFileSync(cfgPath, content, 'utf8');
  resetCache();
  const e = console.error; console.error = () => { };
  let got = null; try { got = loadConfig(); } catch (err) { got = { __err: err.message }; } finally { console.error = e; }
  ok(!got.__err && got.master_qq === '100000000', `${name} → 用 .bak 起来了`, got.__err || '');
}

console.log('== 4. 两个都坏 → 报错信息里给得出救命步骤 ==');
fs.writeFileSync(cfgPath, Buffer.alloc(100, 0));
fs.writeFileSync(cfgPath + '.bak', Buffer.alloc(100, 0));
resetCache();
const e4 = console.error; console.error = () => { };
let msg = '';
try { loadConfig(); } catch (err) { msg = err.message; } finally { console.error = e4; }
ok(/restore_config/.test(msg), '错误信息里点名 tools/restore_config.mjs');
ok(/config\.json\.bak/.test(msg) && /清零/.test(msg), '说清楚是配置坏了 + 备份也坏了', msg.split('\n')[0]);

console.log('== 5. saveConfig：原子写 + fsync + 留 .bak，不留 .tmp ==');
fs.writeFileSync(cfgPath, JSON.stringify(good), 'utf8');
fs.rmSync(cfgPath + '.bak', { force: true });
resetCache();
const before = loadConfig();
before.spirit_name_announced = true; // 模拟运行期状态变化
saveConfig();
ok(fs.existsSync(cfgPath + '.bak'), '写出了 config.json.bak');
ok(!fs.existsSync(cfgPath + '.tmp'), '没留 .tmp 残渣');
const disk = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
ok(disk.spirit_name_announced === true, '新内容确实落盘', String(disk.spirit_name_announced));
ok(JSON.parse(fs.readFileSync(cfgPath + '.bak', 'utf8')).spirit_name === '霄', '.bak 是可解析的好配置');
resetCache();
ok(loadConfig().spirit_name_announced === true, '重新读回一致');

fs.rmSync(sandbox, { recursive: true, force: true });
console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
