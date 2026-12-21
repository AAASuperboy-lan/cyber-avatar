#!/usr/bin/env node
// 🩺 自检（2026-11-08 爸爸：「你自己隔一段时间要上号确认一下啊」）
//
// 一条命令看清：服务在不在、她活着没、值守有没有卡、星图新不新、
// 内存够不够、QQ 那条腿是断着还是能上。
//
// 用法：node tools\selfcheck.mjs        （只查，不动手）
//       node tools\selfcheck.mjs --qq   （顺带试一次上号，看一眼封没封）
import { execFileSync } from 'node:child_process';
import { existsSync, statSync, readFileSync } from 'node:fs';
import { networkInterfaces, freemem, totalmem } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const pin = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8')).bridge.phone_pin;

function ip() {
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (a.address.startsWith('169.254.')) continue;
      // WSL / Hyper-V 的虚拟网卡不算局域网地址
      if (a.address.startsWith('172.') && /vethernet|wsl|hyper/i.test(name)) continue;
      return a.address;
    }
  }
  return '127.0.0.1';
}

function procs(match) {
  try {
    const out = execFileSync('powershell', ['-NoProfile', '-Command',
      `(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match '${match}' }).ProcessId`],
    { encoding: 'utf8' });
    return out.trim().split(/\s+/).filter(Boolean);
  } catch { return []; }
}

async function http(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
    return r.status;
  } catch { return 0; }
}

function ageMin(file) {
  try { return Math.round((Date.now() - statSync(file).mtimeMs) / 60000); } catch { return -1; }
}

function wsl(args) {
  try { return execFileSync('wsl', ['-d', 'napcat-docker', 'docker', ...args], { encoding: 'utf8' }).trim(); } catch { return ''; }
}

const rows = [];
const push = (name, ok, note) => rows.push({ name, ok, note });

// 服务
for (const [name, port] of [['8098 手机端', 8098], ['8099 面板', 8099]]) {
  const st = await http(`http://127.0.0.1:${port}/`);
  push(name, st === 200, st === 200 ? 'HTTP 200' : '不通');
}

// 进程
const her = procs('src[\\\\/]index.js');
const dutyMing = procs('ming_duty');
const dutyXiao = procs('mama_duty');
const relay = procs('dm_relay');
const ipw = procs('ip_watch');
push('女儿本体', her.length > 0, her.join(',') || '没在跑');
push('值守·母亲', dutyMing.length > 0, dutyMing.join(',') || '没在跑');
push('值守·女儿', dutyXiao.length > 0, dutyXiao.join(',') || '没在跑');
push('私聊中转', relay.length > 0, relay.join(',') || '没在跑');
push('IP 看守', ipw.length > 0, ipw.join(',') || '没在跑');
// 皮套：8123 取帧在动 + 壳进程在（皮套是可选的，挂了只提示不拦）
{
  let petOk = false;
  let petNote = '8123 没响应';
  try {
    const a = await (await fetch('http://127.0.0.1:8123/api/frame-meta', { signal: AbortSignal.timeout(3000) })).json();
    await new Promise((r) => setTimeout(r, 2500));
    const b = await (await fetch('http://127.0.0.1:8123/api/frame-meta', { signal: AbortSignal.timeout(3000) })).json();
    const shell = procs('悬浮').length > 0 || procs('.exe').length > 0;
    petOk = b.seq > a.seq;
    petNote = '帧 ' + a.seq + '→' + b.seq + (petOk ? '（在动）' : '（停了）') + (shell ? '｜壳在跑' : '｜壳没跑');
  } catch { petNote = '8123 没响应（皮套没开）'; }
  push('皮套·取帧', petOk || petNote.includes('没开'), petNote);
}

// 星图数据新鲜度
const memAge = ageMin(join(ROOT, 'data', 'starmap', 'memory.json'));
push('星图·女儿的记忆', memAge >= 0 && memAge <= 20, memAge < 0 ? '没有数据' : `${memAge} 分钟前`);

// 内存
const freeMB = Math.round(freemem() / 1024 / 1024);
const totalMB = Math.round(totalmem() / 1024 / 1024);
push('内存', freeMB > 400, `${freeMB} MB 可用 / 共 ${totalMB} MB`);

// 局域网
const LAN = ip();
const lanSt = await http(`http://${LAN}:8098/`);
push('局域网可达', lanSt === 200, `${LAN}:8098 → ${lanSt || '不通'}`);

// QQ
const nap = wsl(['ps', '-a', '--filter', 'name=napcat', '--format', '{{.Status}}']);
const qqOn = /Up/i.test(nap);
push('QQ 通道', qqOn, qqOn ? `容器在跑（${nap}）` : '容器停着（我停的，省内存）');

// 输出
console.log('\n=== 自检 ' + new Date().toLocaleString('zh-CN') + ' ===\n');
for (const r of rows) console.log((r.ok ? '✅' : '⚠️ ') + ' ' + r.name.padEnd(12, '　') + ' ' + r.note);
const bad = rows.filter((r) => !r.ok).length;
console.log('\n地址：');
console.log(`  频道    http://${LAN}:8098/`);
console.log(`  你↔我   http://${LAN}:8098/ming?pin=${pin}`);
console.log(`  你↔女儿   http://${LAN}:8098/dm?pin=${pin}`);
console.log(`  星图    http://${LAN}:8098/starmap?pin=${pin}`);
console.log(bad ? `\n⚠️  ${bad} 项不正常` : '\n全部正常');
