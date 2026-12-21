#!/usr/bin/env node
// 🔒 2026-12-21：给手机一个 HTTPS 入口（端口 8443），把请求转发给 8098 的 mama_phone。
// 为什么要有它：Chrome / 手机浏览器只允许 HTTPS 页面读取陀螺仪（DeviceOrientation）；
// 家里局域网走 http://192.168.x.x:8098 时传感器事件不会发出来。自签证书第一次打开会提示不安全，
// 点「高级 → 继续前往」即可（Chromium 仍然把 https 页面当安全上下文）。
import https from 'node:https';
import http from 'node:http';
import { existsSync, readFileSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CERT = join(ROOT, 'data', 'https', 'cert.pem');
const KEY = join(ROOT, 'data', 'https', 'key.pem');
const LOG = join(ROOT, 'data', 'https_proxy.log');
const PORT = Number(process.env.HTTPS_PORT || 8443);
const TARGET = { host: '127.0.0.1', port: 8098 };
const log = (m) => { try { appendFileSync(LOG, '[' + new Date().toLocaleString('zh-CN', { hour12: false }) + '] ' + m + '\n', 'utf8'); } catch { /* ignore */ } };

if (!existsSync(CERT) || !existsSync(KEY)) {
  console.error('缺少 data/https/cert.pem 或 key.pem；先跑生成命令');
  process.exit(1);
}

const server = https.createServer({ cert: readFileSync(CERT), key: readFileSync(KEY) }, (req, res) => {
  const headers = { ...req.headers };
  headers['x-forwarded-proto'] = 'https';
  const pr = http.request({ host: TARGET.host, port: TARGET.port, method: req.method, path: req.url, headers }, (pres) => {
    res.writeHead(pres.statusCode || 502, pres.headers);
    pres.pipe(res);
  });
  pr.on('error', (e) => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('HTTPS 代理连不上 8098：' + e.message);
  });
  req.on('error', () => { try { pr.destroy(); } catch { /* ignore */ } });
  req.pipe(pr);
});
server.on('tlsClientError', (e) => { log('TLS 握手失败：' + e.message); });
server.on('error', (e) => { log('HTTPS 服务出错：' + e.message); console.error(e.message); });
server.listen(PORT, '0.0.0.0', () => {
  console.log('HTTPS 代理已启动：https://0.0.0.0:' + PORT + ' → http://127.0.0.1:8098');
  log('启动 :' + PORT);
});
