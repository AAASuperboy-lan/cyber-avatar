// 看一眼"她会不会认不出自己"：把 data\dev\prompts.jsonl 里最新一条 dump 拆开，
// 找出提示词里到底把"她在这个群叫什么"写成了什么。
// 用法：node tools/diag_self_name.mjs
import { readFileSync, existsSync } from 'node:fs';

const F = 'data/dev/prompts.jsonl';
if (!existsSync(F)) { console.log('没有 ' + F + '（先开开发者模式抓一次）'); process.exit(1); }
const lines = readFileSync(F, 'utf8').trim().split('\n').filter(Boolean);
const rec = JSON.parse(lines[lines.length - 1]);
console.log('通道：' + rec.label + '　时间：' + new Date(rec.t).toLocaleString('zh-CN'));
const sys = String(rec.system || '');
const pick = (re, n = 4) => sys.split('\n').filter((l) => re.test(l)).slice(0, n);

console.log('\n=== ① 群聊通道：她是谁 ===');
for (const l of pick(/你是|你的名字|名字叫/)) console.log('  ' + l.slice(0, 160));

console.log('\n=== ② agent 通道：她在群里叫什么 ===');
for (const l of pick(/QQ 群「|群里的|被人喊|喊你/)) console.log('  ' + l.slice(0, 200));

console.log('\n=== ③ 提示词里出现「好刀啊」的行（= 配置里的别名）===');
const alias = pick(/好刀啊/, 6);
console.log(alias.length ? alias.map((l) => '  ' + l.slice(0, 160)).join('\n') : '  （没有）');

console.log('\n=== ④ 出现「霄」且像在说她自己 ===');
for (const l of pick(/霄/, 8)) console.log('  ' + l.slice(0, 160));
