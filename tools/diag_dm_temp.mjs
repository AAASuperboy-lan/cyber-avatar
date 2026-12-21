// 临时私聊（口令换 15 分钟）为什么没触发：翻所有私聊记录找"带口令的那条"
import fs from 'node:fs';
import path from 'node:path';

const proj = '<repo>';
const cfg = JSON.parse(fs.readFileSync(path.join(proj, 'config.json'), 'utf8'));
const secret = String(cfg.owner_secret || '');
console.log('口令锁 owner_secret = ' + JSON.stringify(secret) + '（长度 ' + secret.length + '）');
const wl = JSON.parse(fs.readFileSync(path.join(proj, 'data', 'dm_whitelist.json'), 'utf8'));
console.log('白名单状态：temp=' + JSON.stringify(wl.temp) + '\n            manual=' + JSON.stringify(wl.manual) + '\n            attempts=' + JSON.stringify(wl.attempts));

// 口令的几种"可能被改写过"的形态（全角/空格/去符号）
const variants = new Set([secret, secret.toLowerCase(), secret.replace(/[`'’]/g, ''), secret.replace(/[^\w]/g, '')]);
console.log('\n可能的变体：' + [...variants].map((v) => JSON.stringify(v)).join('  '));

const dirs = [path.join(proj, 'data', 'logs')];
const arch = path.join(proj, 'data', 'logs_archive');
if (fs.existsSync(arch)) for (const d of fs.readdirSync(arch)) dirs.push(path.join(arch, d));

console.log('\n== 私聊记录里带口令（或像口令）的条目 ==');
let found = 0;
for (const d of dirs) {
  let files = [];
  try { files = fs.readdirSync(d).filter((f) => /^dm_.*\.jsonl$/.test(f)); } catch { continue; }
  for (const f of files) {
    const lines = fs.readFileSync(path.join(d, f), 'utf8').split('\n').filter(Boolean);
    for (const ln of lines) {
      let o; try { o = JSON.parse(ln); } catch { continue; }
      const t = String(o.text || '');
      if ([...variants].some((v) => v && t.includes(v))) {
        found++;
        console.log(`  [${new Date(o.t).toLocaleString('sv')}] ${f} ${o.name || o.uid}: ${t.slice(0, 80)}`);
      }
    }
  }
}
if (!found) console.log('  （一条都没找到）');

console.log('\n== 所有私聊记录文件的最后 3 条（看最近谁私聊过、说了什么）==');
for (const d of dirs) {
  let files = [];
  try { files = fs.readdirSync(d).filter((f) => /^dm_.*\.jsonl$/.test(f)); } catch { continue; }
  for (const f of files) {
    const lines = fs.readFileSync(path.join(d, f), 'utf8').split('\n').filter(Boolean).slice(-3);
    if (!lines.length) continue;
    console.log(`  --- ${d.replace(proj + '/', '')}/${f} ---`);
    for (const ln of lines) {
      try { const o = JSON.parse(ln); console.log(`    [${new Date(o.t).toLocaleString('sv')}] ${o.ai ? '霄' : (o.name || o.uid)}: ${String(o.text).slice(0, 100)}`); } catch { }
    }
  }
}
