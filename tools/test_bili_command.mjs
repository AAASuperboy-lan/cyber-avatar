// 离线验 B 站命令通道的三道闸：① 只认 owner mid ② 必须带口令 ③ 动作白名单 + 频次
import { parseBiliCommand, commandCfg, commandAllowed, noteCommandUse } from '../src/bili_command.js';
import { readFileSync } from 'node:fs';

const cfg = JSON.parse(readFileSync('<repo>/config.json', 'utf8'));
const c = commandCfg(cfg);
console.log('口令:', c.passcode, '｜ owner_mid:', c.owner_mid, '｜ 每小时:', c.per_hour, '｜ 开启:', c.enabled);

const results = [];
const ok = (n, p, d = '') => { results.push(p); console.log((p ? '✅ ' : '❌ ') + n + (d ? ' ｜ ' + d : '')); };

const P = c.passcode;
ok('没口令 → 不认', parseBiliCommand('@霄-official 状态', c) === null);
ok('口令+状态 → 认', (parseBiliCommand(`@霄-official ${P} 状态`, c) || {}).kind === 'status');
ok('口令+说：… → 认', (() => { const r = parseBiliCommand(`@霄-official ${P} 说：帮我看看服务`, c); return r && r.kind === 'say' && r.arg.includes('看看服务'); })());
ok('口令+查：… → 认', (parseBiliCommand(`${P} 查：风扇的事`, c) || {}).kind === 'note');
ok('口令+乱七八糟 → 不认（白名单外）', parseBiliCommand(`${P} 改配置 火力全开`, c) === null);
ok('口令错 → 不认', parseBiliCommand('@霄-official 123456 状态', c) === null || P === '123456');

// 频次闸门
const before = commandAllowed(c);
for (let i = 0; i < c.per_hour; i++) noteCommandUse();
const after = commandAllowed(c);
ok('频次：用满后不再允许', after.allow === false, `用满 ${after.used}/${c.per_hour}`);

// 清掉测试产生的 hits，别影响真实使用
import('node:fs').then((fs) => {
  fs.writeFileSync('<repo>/data/bili_command.json', JSON.stringify({ hits: [] }, null, 2) + '\n', 'utf8');
  console.log('🧹 已清空命令频次记录');
});

const pass = results.filter(Boolean).length;
console.log(`\n=== ${pass}/${results.length} 通过 ===`);
