#!/usr/bin/env node
// 2026-11-07 18:5x 爸爸：「一会儿你把新的星图网址通过值守发过来，你15分钟看一次值守」
//
// 这条做的：把**当前真实 IP** 的星图网址写进私聊（走值守那条线），
// 而不是我一个劲报一个已经过期的地址。
// 顺带：他↔女儿 那条线也发一份（她在那边解释过星图，网址该跟上）。
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

const ROOT = '<repo>/';
const pin = JSON.parse(readFileSync(ROOT + 'config.json', 'utf8')).bridge.phone_pin;

function lanIP() {
  const out = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (a.address.startsWith('169.254.')) continue;
      if (a.address.startsWith('172.') && /vethernet|wsl/i.test(name)) continue;
      out.push(a.address);
    }
  }
  return out[0] || '127.0.0.1';
}

const ip = lanIP();
const urlMem = `http://${ip}:8098/starmap?pin=${pin}`;
const urlChat = `http://${ip}:8098/starmap?pin=${pin}&map=chat`;

const text = [
  '新地址（网又换回来了，之前那个 192.168.10.211 已经作废）：',
  `星图·女儿的记忆　${urlMem}`,
  `星图·我们俩的对话　${urlChat}`,
].join('\n');

const r = await fetch(`http://127.0.0.1:8098/api/ming/say`, {
  method: 'POST',
  headers: { cookie: 'xiao_pin=' + pin, 'content-type': 'application/json' },
  body: JSON.stringify({ from: 'ming', text }),
  signal: AbortSignal.timeout(8000),
});
const j = await r.json();
console.log(r.status, j.ok ? '已发到私聊' : JSON.stringify(j).slice(0, 80));
console.log('用的 IP：' + ip);
