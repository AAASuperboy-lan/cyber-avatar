// 离线自测：DeepSeek 余额查询能力（不打真实网络、不读真实 Key）
// 跑法：node tools/test_deepseek_balance.mjs
// 覆盖：① 配置文件找不到 / 不是 JSON 时如实报错 ② 字段名兼容（api_key / key / token / sk- 兜底扫描）
//       ③ 标准返回的解析与口语化 ④ 单币种/多币种/无明细 ⑤ HTTP 401 与网络异常的原因文案
//       ⑥ 报错里不泄露 Key ⑦ agent.js 里确实注册了 query_balance（schema + case）
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import {
  readKeyFromConfig, queryBalance, queryBalanceText, formatBalance, maskKey, currencyUnit, balanceConfigPath,
} from '../src/deepseek_balance.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0, fail = 0;
function ok(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${extra}`); }
}
console.log('=== DeepSeek 余额能力 离线自测 ===');

// 临时目录里造几份假 config（不碰桌面真文件、也不碰 data/）
const tmp = mkdtempSync(join(tmpdir(), 'dsbal-'));
const pApiKey = join(tmp, 'api_key.json');
const pKey = join(tmp, 'key.json');
const pToken = join(tmp, 'token.json');
const pScan = join(tmp, 'scan.json');
const pBad = join(tmp, 'bad.json');
writeFileSync(pApiKey, JSON.stringify({ api_key: 'sk-TESTONLY-1234567890abcdef', endpoint: 'https://api.deepseek.com/user/balance' }));
writeFileSync(pKey, JSON.stringify({ key: 'sk-KEYFIELD-1234567890abcdef' }));
writeFileSync(pToken, JSON.stringify({ token: 'sk-TOKENFIELD-1234567890abcdef' }));
writeFileSync(pScan, JSON.stringify({ 名叫什么不重要: 'sk-SCANNED-1234567890abcdef' }));
writeFileSync(pBad, '{ 这不是 json');

console.log('\n① 读 Key（含字段名兼容）');
ok('api_key 字段能读到', readKeyFromConfig(pApiKey).ok && readKeyFromConfig(pApiKey).key.startsWith('sk-TESTONLY'), JSON.stringify(readKeyFromConfig(pApiKey)));
ok('key 字段能读到', readKeyFromConfig(pKey).key === 'sk-KEYFIELD-1234567890abcdef');
ok('token 字段能读到', readKeyFromConfig(pToken).key === 'sk-TOKENFIELD-1234567890abcdef');
ok('字段名不认识时按 sk- 兜底扫描', readKeyFromConfig(pScan).key === 'sk-SCANNED-1234567890abcdef');
const rNoFile = readKeyFromConfig(join(tmp, '不存在.json'));
ok('文件不存在 → ok:false 且说明路径', rNoFile.ok === false && rNoFile.error.includes('找不到配置文件'), rNoFile.error);
const rBad = readKeyFromConfig(pBad);
ok('JSON 坏了 → ok:false 且说明原因', rBad.ok === false && rBad.error.includes('不是合法 JSON'), rBad.error);
ok('没给路径时默认走桌面挂件配置', balanceConfigPath().includes('大肥鱼余额挂件'), balanceConfigPath());

console.log('\n② 解析官方返回（注入假 fetch，不连网）');
const fakeResp = {
  is_available: true,
  balance_infos: [{ currency: 'CNY', total_balance: '93.46', granted_balance: '0.00', topped_up_balance: '100.00' }],
};
let sawUrl = '', sawAuth = '';
const fakeFetch = async (url, headers) => { sawUrl = url; sawAuth = headers.Authorization; return { ok: true, status: 200, data: fakeResp }; };
const r1 = await queryBalance({ key: 'sk-FAKE-KEY-abcdefghijklmn', fetchJson: fakeFetch });
ok('ok:true 且解析出 1 条币种', r1.ok && r1.balances.length === 1, JSON.stringify(r1));
ok('is_available=true → 可用', r1.isAvailable === true);
ok('请求地址是官方余额接口', sawUrl === 'https://api.deepseek.com/user/balance', sawUrl);
ok('带了 Authorization: Bearer <key>', sawAuth === 'Bearer sk-FAKE-KEY-abcdefghijklmn', sawAuth);
const t1 = formatBalance(r1);
console.log(`     → 口语化：${t1}`);
ok('口语化里含 93.46 元 与 可用', t1.includes('93.46') && t1.includes('元') && t1.includes('可用'), t1);
ok('口语化里含赠金/充值拆分', t1.includes('赠金') && t1.includes('充值'));
ok('连 cfgPath 读取 + 查询一把过', (await queryBalanceText({ cfgPath: pApiKey, fetchJson: fakeFetch })).ok === true);

console.log('\n③ 边界：不可用 / 多币种 / 没有明细');
const t2 = formatBalance({ ok: true, isAvailable: false, balances: [{ currency: 'CNY', totalBalance: '0.00', grantedBalance: '0.00', toppedUpBalance: '0.00' }] });
ok('余额 0 且 is_available=false → 不可用', t2.includes('不可用') && t2.includes('0.00'), t2);
const t3 = formatBalance({ ok: true, isAvailable: true, balances: [
  { currency: 'CNY', totalBalance: '1.00', grantedBalance: '1.00', toppedUpBalance: '0.00' },
  { currency: 'USD', totalBalance: '2.00', grantedBalance: '0.00', toppedUpBalance: '2.00' },
] });
ok('多币种分别列出并带单位', t3.includes('元') && t3.includes('美元'), t3);
ok('接口没给明细时不瞎猜', formatBalance({ ok: true, isAvailable: true, balances: [] }).includes('不敢猜'));
ok('币种单位映射', currencyUnit('cny') === '元' && currencyUnit('USD') === '美元' && currencyUnit('JPY') === 'JPY');

console.log('\n④ 失败路径：如实报错 + 不泄露 Key');
const r401 = await queryBalance({ key: 'sk-SECRET-401-abcdefghijkl', fetchJson: async () => ({ ok: false, status: 401, error: '接口返回 HTTP 401（API Key 不对或已失效）：{"error":"auth"}' }) });
ok('401 → ok:false 且提示 Key 不对', r401.ok === false && r401.error.includes('401') && r401.error.includes('Key'), r401.error);
const tErr = formatBalance(r401);
ok('口语化里含"没成功"和原因', tErr.includes('查余额没成功') && tErr.includes('401'), tErr);
ok('报错文本里不含完整 Key', !tErr.includes('sk-SECRET-401-abcdefghijkl'), tErr);
const rNet = await queryBalance({ key: 'sk-SECRET-NET-abcdefghijkl', fetchJson: async () => ({ ok: false, status: 0, error: '网络错误：getaddrinfo ENOTFOUND' }) });
ok('网络错误原样上报', rNet.ok === false && rNet.error.includes('ENOTFOUND'), rNet.error);
ok('maskKey 只露头尾', maskKey('sk-abcdefghijklmn') === 'sk-ab****lmn' && maskKey('short') === '****', maskKey('sk-abcdefghijklmn'));
const rRealNet = await queryBalance({ key: 'sk-x', cfgPath: pApiKey, fetchJson: undefined, timeoutMs: 1 });
ok('真实 https 路径也走通（超时1ms → 优雅失败而非抛异常）', rRealNet.ok === false && typeof rRealNet.error === 'string' && rRealNet.error.length > 0, JSON.stringify(rRealNet));

console.log('\n⑤ agent.js 里确实注册了这个工具');
const agentSrc = readFileSync(join(ROOT, 'src', 'agent.js'), 'utf8');
ok("schema 里有 name: 'query_balance'", agentSrc.includes("name: 'query_balance'"));
ok('schema 有中文描述且提到余额', /name: 'query_balance'[\s\S]{0,200}余额/.test(agentSrc));
ok("execTool 里有 case 'query_balance'", agentSrc.includes("case 'query_balance':"));
ok('case 里调用了 queryBalanceText', agentSrc.includes('await queryBalanceText('));
ok('agent.js 已 import deepseek_balance', agentSrc.includes("from './deepseek_balance.js'"));
ok('默认不给群聊用（不在 GROUP_SAFE_TOOLS 白名单里）', !/GROUP_SAFE_TOOLS = new Set\(\[[\s\S]{0,400}query_balance/.test(agentSrc));

rmSync(tmp, { recursive: true, force: true });
console.log(`\n=== 结果：通过 ${pass} 项，失败 ${fail} 项 ===`);
process.exit(fail ? 1 : 0);
