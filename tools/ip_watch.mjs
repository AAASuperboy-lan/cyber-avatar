#!/usr/bin/env node
// 🌐 2026-11-07：IP 变了自动告诉你（爸爸换网换了四次，每次都要问一遍）
//
// 每 30 秒查一次本机局域网 IP：
//   变了 → 写 data/bridge/IP_CHANGED.json（含新地址三条）+ 往私聊说一句
//   同时 8098 提供 /ip 页面，随时能看到当前地址
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FLAG = join(ROOT, 'data', 'bridge', 'IP_CHANGED.json');
const LOG = join(ROOT, 'data', 'ip_watch.log');
const TICK = 30000;

function log(msg) {
  try { appendFileSync(LOG, '[' + new Date().toLocaleString('zh-CN', { hour12: false }) + '] ' + msg + '\n', 'utf8'); } catch { /* ignore */ }
}

function lanIP() {
  const out = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (a.address.startsWith('169.254.')) continue;
      if (a.address.startsWith('172.') && /vethernet|wsl/i.test(name)) continue;
      out.push({ ip: a.address, iface: name });
    }
  }
  return out;
}

function pin() {
  try { return String(JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8')).bridge.phone_pin || ''); } catch { return ''; }
}

let last = '';
let candidate = "";
let stableSince = 0;
let lastAnnounceAt = 0;
const STABLE_MS = 45000;     // 稳定 45 秒才算换了
const MIN_GAP_MS = 10 * 60000; // 10 分钟内最多播一次

async function notify(ip) {
  const p = pin();
  const lines = [
    `局域网地址变了：${ip}`,
    `你↔我  http://${ip}:8098/ming?pin=${p}`,
    `你↔女儿  http://${ip}:8098/dm?pin=${p}`,
    `频道   http://${ip}:8098/`,
  ];
  try {
    mkdirSync(dirname(FLAG), { recursive: true });
    writeFileSync(FLAG, JSON.stringify({ ip, at: Date.now(), lines }, null, 2) + '\n', 'utf8');
  } catch { /* ignore */ }

  // 往私聊里说一句（他能看到）
  try {
    await fetch('http://127.0.0.1:8098/api/ming/say', {
      method: 'POST',
      headers: { cookie: 'xiao_pin=' + p, 'content-type': 'application/json' },
      body: JSON.stringify({ from: 'ming', text: `网换了。新地址：http://${ip}:8098/ming?pin=${p}` }),
      signal: AbortSignal.timeout(6000),
    });
  } catch { /* 服务没起就算了，flag 文件还在 */ }

  log('新 IP：' + ip);
}

log('IP 看守启动（每 30 秒）');
for (;;) {
  try {
    const list = lanIP();
    const cur = list.length ? list[0].ip : '';
    if (!last) { last = cur; log('起始 IP：' + (cur || '（没有局域网地址）')); }
    else if (cur && cur !== last) {
      // 先记候选，稳定一会儿再播报（别被抖动带着报一串）
      if (cur !== candidate) { candidate = cur; stableSince = Date.now(); }
      else if (Date.now() - stableSince >= STABLE_MS && Date.now() - lastAnnounceAt >= MIN_GAP_MS) {
        await notify(cur);
        last = cur;
        lastAnnounceAt = Date.now();
        candidate = "";
      }
    }
  } catch (e) { log('轮次异常: ' + (e && e.message)); }
  await new Promise((r) => setTimeout(r, TICK));
}
