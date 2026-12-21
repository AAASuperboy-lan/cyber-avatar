#!/usr/bin/env node
// Windows 侧的透明管道：127.0.0.1:3001 → WSL 里 NapCat 容器发布的 3001
//
// 为什么需要它：
//   她连的是 ws://127.0.0.1:3001（config.json → napcat.ws_url）。
//   这个端口历史上是 WSL2 的 localhost 转发给的。2026-10-12 15:58 机器重启后，
//   WSL 发行版 16:01 起来、容器 16:03 才发布 3001，转发没跟上（Windows 侧
//   netstat 里 3001 一个 listener 都没有），于是她一直 napcatConnected=false。
//   而 WSL 的 IP 从 Windows 是直连可达的（实测 172.21.185.156:3001 True），
//   所以这里做个死循环转发，不改她的配置、不碰容器、不动登录态。
//
// 用法：node tools/napcat_relay.mjs [--listen 3001] [--target-port 3001] [--distro napcat-docker]
// 说明：监听端口被占就退出，日志在 data/tmp/napcat_relay.log。

import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOG = path.join(ROOT, 'data', 'tmp', 'napcat_relay.log');

function log(msg) {
  const line = `[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${msg}`;
  console.log(line);
  try { fs.appendFileSync(LOG, line + '\n'); } catch { /* 记不上就算了 */ }
}

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
};
const listenPort = Number(opt('listen', 3001));
const targetPort = Number(opt('target-port', 3001));
const distro = opt('distro', 'napcat-docker');

try {
  if (fs.existsSync(LOG) && fs.statSync(LOG).size > 1_000_000) fs.writeFileSync(LOG, '');
} catch { /* ignore */ }

let cachedIp = null;
let cachedAt = 0;
function wslIp(force = false) {
  if (!force && cachedIp && Date.now() - cachedAt < 30_000) return cachedIp;
  try {
    const out = execFileSync('wsl', ['-d', distro, 'hostname', '-I'], { encoding: 'utf8', windowsHide: true });
    const ip = out.trim().split(/\s+/).find((x) => /^\d+\.\d+\.\d+\.\d+$/.test(x));
    if (ip) {
      if (ip !== cachedIp) log(`WSL(${distro}) IP = ${ip}`);
      cachedIp = ip;
      cachedAt = Date.now();
      return ip;
    }
  } catch (e) {
    log(`取 WSL IP 失败：${e.message}`);
  }
  return cachedIp;
}

const server = net.createServer((client) => {
  client.setNoDelay(true);
  const startedAt = Date.now();
  let upstream = null;
  let upBytes = 0;
  let downBytes = 0;
  let retried = false;

  function attach(ip) {
    const u = net.connect({ host: ip, port: targetPort });
    u.setNoDelay(true);
    upstream = u;
    u.on('connect', () => {
      log(`→ 上行已连上 ${ip}:${targetPort}`);
    });
    u.on('data', (d) => {
      downBytes += d.length;
      if (!client.destroyed) client.write(d);
    });
    u.on('error', (err) => {
      log(`上行出错 ${ip}:${targetPort} — ${err.code || err.message}`);
      if (!retried) {
        retried = true;
        const fresh = wslIp(true);
        if (fresh && fresh !== ip) {
          log(`WSL IP 变了，改连 ${fresh}:${targetPort}`);
          u.destroy();
          attach(fresh);
          return;
        }
      }
      client.destroy();
    });
    u.on('close', () => { if (!client.destroyed) client.destroy(); });
  }

  const ip = wslIp();
  if (!ip) {
    log('拿不到 WSL IP，拒绝这次连接');
    client.destroy();
    return;
  }
  log(`← 连接进来（${client.remoteAddress}），转发到 ${ip}:${targetPort}`);
  attach(ip);

  client.on('data', (d) => {
    upBytes += d.length;
    if (upstream && !upstream.destroyed) upstream.write(d);
  });
  client.on('error', (err) => {
    log(`下行出错 — ${err.code || err.message}`);
    if (upstream) upstream.destroy();
  });
  client.on('close', () => {
    if (upstream) upstream.destroy();
    log(`连接结束（上行 ${upBytes} 字节 / 下行 ${downBytes} 字节，持续 ${((Date.now() - startedAt) / 1000).toFixed(1)} 秒）`);
  });
});

server.on('error', (err) => {
  log(`监听 127.0.0.1:${listenPort} 失败 — ${err.code || err.message}${err.code === 'EADDRINUSE' ? '（端口已被占用，可能转发已经好了）' : ''}`);
  process.exit(1);
});

server.listen(listenPort, '127.0.0.1', () => {
  log(`已开始转发 127.0.0.1:${listenPort} → WSL(${distro}) 的 ${targetPort}`);
});
