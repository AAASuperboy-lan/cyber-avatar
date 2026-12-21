#!/usr/bin/env node
// 😼 VTS 桥（2026-11-08 爸爸：「还有就是弄个vts，我下了皮套」）
//
// 零依赖：自己实现最小 WebSocket 客户端（不装 ws 包），连 VTube Studio 的本地 API。
//
// 用法：
//   node tools\vts_bridge.mjs status          看连接和模型信息（会打印要你点"允许"的提示）
//   node tools\vts_bridge.mjs expr warm       切表情（warm/soft/laugh/... 见 data/vts/expressions.json）
//   node tools\vts_bridge.mjs expr-file 眼-生气.exp3.json
//   node tools\vts_bridge.mjs hotkeys         列出模型热键
//   node tools\vts_bridge.mjs hotkey <名字片段>  触发热键
//   node tools\vts_bridge.mjs watch           盯着状态栏情绪，自动切表情（一直跑）
//
// 第一次连接：VTS 会弹一个"允许插件"的窗，点允许；拿到的 token 存 data/vts/token.json，下次不用再点。
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import crypto from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TOKEN_FILE = join(ROOT, 'data', 'vts', 'token.json');
const EXP_FILE = join(ROOT, 'data', 'vts', 'expressions.json');
const STATUS_FILE = join(ROOT, 'data', 'bridge', 'status.json');
const PORT = Number(process.env.VTS_PORT || 8001);
const HOST = process.env.VTS_HOST || '127.0.0.1';

// ---------------- 最小 WebSocket 客户端 ----------------
class TinyWS {
  constructor(host, port) {
    this.host = host; this.port = port;
    this.buf = Buffer.alloc(0);
    this.handlers = new Map();
    this.ready = false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString('base64');
      const sock = net.connect(this.port, this.host);
      this.sock = sock;
      sock.on('error', (e) => (this.ready ? this._emit('error', e) : reject(e)));
      sock.once('connect', () => {
        sock.write([
          `GET / HTTP/1.1`,
          `Host: ${this.host}:${this.port}`,
          `Upgrade: websocket`,
          `Connection: Upgrade`,
          `Sec-WebSocket-Key: ${key}`,
          `Sec-WebSocket-Version: 13`,
          '', '',
        ].join('\r\n'));
      });
      sock.on('data', (chunk) => {
        if (!this.ready) {
          this.buf = Buffer.concat([this.buf, chunk]);
          const idx = this.buf.indexOf('\r\n\r\n');
          if (idx < 0) return;
          const head = this.buf.slice(0, idx).toString('latin1');
          if (!/101/.test(head.split('\r\n')[0])) return reject(new Error('握手失败: ' + head.split('\r\n')[0]));
          this.ready = true;
          this.buf = this.buf.slice(idx + 4);
          resolve(this);
          if (this.buf.length) this._parse();
          return;
        }
        this.buf = Buffer.concat([this.buf, chunk]);
        this._parse();
      });
    });
  }

  _parse() {
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0]; const b1 = this.buf[1];
      const op = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      let mask = null;
      if (masked) { if (this.buf.length < off + 4) return; mask = this.buf.slice(off, off + 4); off += 4; }
      if (this.buf.length < off + len) return;
      let payload = this.buf.slice(off, off + len);
      if (mask) { const p = Buffer.alloc(len); for (let i = 0; i < len; i++) p[i] = payload[i] ^ mask[i % 4]; payload = p; }
      this.buf = this.buf.slice(off + len);
      if (op === 0x1) this._emit('message', payload.toString('utf8'));
      else if (op === 0x8) this._emit('close');
      else if (op === 0x9) this._send(Buffer.alloc(0), 0xa);
    }
  }

  _send(data, op = 0x1) {
    const len = data.length;
    let header;
    if (len < 126) { header = Buffer.from([0x80 | op, 0x80 | len]); }
    else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x80 | op; header[1] = 0x80 | 126; header.writeUInt16BE(len, 2); }
    else { header = Buffer.alloc(10); header[0] = 0x80 | op; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(len), 2); }
    const mask = crypto.randomBytes(4);
    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i++) masked[i] = data[i] ^ mask[i % 4];
    this.sock.write(Buffer.concat([header, mask, masked]));
  }

  send(obj) { this._send(Buffer.from(JSON.stringify(obj), 'utf8'), 0x1); }
  on(ev, fn) { if (!this.handlers.has(ev)) this.handlers.set(ev, []); this.handlers.get(ev).push(fn); }
  _emit(ev, arg) { for (const fn of this.handlers.get(ev) || []) fn(arg); }
  close() { try { this.sock.end(); } catch {} }
}

// ---------------- VTS 协议 ----------------
const API_NAME = 'XiaoMingBridge';
const API_DEV = 'ming';
const PLUGIN = '母亲 · 皮套桥';
const PLUGIN_DEV = '女儿家';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(ws, type, data = {}, needToken = true) {
  const mid = crypto.randomBytes(8).toString('hex');
  const msg = { apiName: API_NAME, apiVersion: '1.0', requestID: mid, messageType: type, data: { ...data } };
  if (needToken) {
    const tok = readToken();
    if (tok) msg.data.authenticationToken = tok;
  }
  ws.send(msg);
  const reply = await waitFor(ws, mid, 20000);
  if (!reply) throw new Error(type + ' 没回话（20 秒超时）');
  if (reply.messageType === 'APIError') throw new Error('VTS 报错: ' + JSON.stringify(reply.data).slice(0, 200));
  return reply;
}

function waitFor(ws, mid, timeout) {
  return new Promise((resolve) => {
    let done = false;
    const t = setTimeout(() => { if (!done) { done = true; resolve(null); } }, timeout);
    const check = (raw) => {
      let j = null;
      try { j = JSON.parse(raw); } catch { return; }
      if (!j || j.requestID !== mid) return;
      if (done) return;
      done = true; clearTimeout(t); resolve(j);
    };
    ws.on('message', check);
  });
}

function readToken() {
  try { return existsSync(TOKEN_FILE) ? JSON.parse(readFileSync(TOKEN_FILE, 'utf8')).token || '' : ''; } catch { return ''; }
}

function saveToken(token) {
  try {
    mkdirSync(dirname(TOKEN_FILE), { recursive: true });
    writeFileSync(TOKEN_FILE, JSON.stringify({ token, at: Date.now() }, null, 2) + '\n', 'utf8');
  } catch { /* ignore */ }
}

async function connect(ask) {
  const ws = await new TinyWS(HOST, PORT).connect();
  const res = await call(ws, 'AuthenticationRequest', {
    pluginName: PLUGIN,
    pluginDeveloper: PLUGIN_DEV,
    authenticationToken: readToken() || undefined,
  }, false).catch((e) => { throw e; });

  if (res.data && res.data.authenticated) {
    if (res.data.authenticationToken) saveToken(res.data.authenticationToken);
    return ws;
  }
  if (ask) {
    console.log('\n👉 VTS 里应该弹出「允许插件连接」的窗，点【允许】。等最多 60 秒…\n');
    // 轮询：VTS 允许后第一次 AuthenticationRequest 会给出 token
    for (let i = 0; i < 20; i++) {
      await sleep(3000);
      try {
        const again = await call(ws, 'AuthenticationRequest', { pluginName: PLUGIN, pluginDeveloper: PLUGIN_DEV }, false);
        if (again.data && again.data.authenticated) {
          if (again.data.authenticationToken) saveToken(again.data.authenticationToken);
          console.log('✅ 授权成功，token 已保存。');
          return ws;
        }
      } catch { /* 继续等 */ }
    }
  }
  ws.close();
  const err = new Error('未授权：请在 VTS 里允许插件「' + PLUGIN + '」。VTS 设置 → API → 确认端口 ' + PORT + ' 已开启。');
  throw err;
}

function loadExprMap() {
  try { return JSON.parse(readFileSync(EXP_FILE, 'utf8')); } catch { return null; }
}

async function setExpressionFile(ws, file) {
  // 先关掉所有，再开这一个（VTS 的表情是累加的，不关会叠）
  const map = loadExprMap();
  const all = (map && map.expressions) || [];
  for (const e of all) {
    try { await call(ws, 'ExpressionActivationRequest', { expressionFile: e.file, active: false }); } catch {}
  }
  if (!file) return;
  await call(ws, 'ExpressionActivationRequest', { expressionFile: file, active: true });
}

// ---------------- CLI ----------------
const args = process.argv.slice(2);
const cmd = args[0] || 'status';

if (cmd === 'status') {
  const ws = await connect(true);
  const model = await call(ws, 'CurrentModelRequest');
  const d = model.data || {};
  console.log('\n=== VTS 连上了 ===');
  console.log('模型：' + (d.modelName || '?'));
  console.log('VTS 版本：' + (d.vTubeStudioVersion || '?'));
  console.log('窗口：' + (d.windowWidth || '?') + '×' + (d.windowHeight || '?'));
  const map = loadExprMap();
  console.log('可用表情（本桥归类）：' + Object.keys((map && map.mood) || {}).join(' / '));
  ws.close();
  process.exit(0);
}

if (cmd === 'expr') {
  const moodName = args[1];
  const map = loadExprMap();
  const list = (map && map.mood && map.mood[moodName]) || [];
  if (!list.length) { console.log('没有这个情绪的表情映射：' + moodName); process.exit(1); }
  const ws = await connect(true);
  // 优先用第一个（主表情），需要两个的一起开
  await setExpressionFile(ws, list[0]);
  for (const f of list.slice(1)) await call(ws, 'ExpressionActivationRequest', { expressionFile: f, active: true });
  console.log('已切表情：' + list.join(' + '));
  ws.close();
  process.exit(0);
}

if (cmd === 'expr-file') {
  const file = args[1];
  if (!file) { console.log('用法：expr-file <文件名.exp3.json>'); process.exit(1); }
  const ws = await connect(true);
  await setExpressionFile(ws, file);
  console.log('已切表情：' + file);
  ws.close();
  process.exit(0);
}

if (cmd === 'hotkeys') {
  const ws = await connect(true);
  const r = await call(ws, 'HotkeysInCurrentModelRequest');
  const list = (r.data && r.data.availableHotkeys) || [];
  console.log('热键 ' + list.length + ' 个：');
  for (const h of list) console.log('  - ' + h.name + (h.type ? '  [' + h.type + ']' : ''));
  ws.close();
  process.exit(0);
}

if (cmd === 'hotkey') {
  const want = String(args[1] || '');
  if (!want) { console.log('用法：hotkey <名字片段>'); process.exit(1); }
  const ws = await connect(true);
  const r = await call(ws, 'HotkeysInCurrentModelRequest');
  const list = (r.data && r.data.availableHotkeys) || [];
  const hit = list.find((h) => h.name && h.name.includes(want));
  if (!hit) { console.log('没找到含「' + want + '」的热键'); ws.close(); process.exit(1); }
  await call(ws, 'HotkeyTriggerRequest', { hotkeyID: hit.hotkeyID });
  console.log('已触发热键：' + hit.name);
  ws.close();
  process.exit(0);
}

if (cmd === 'watch') {
  const ws = await connect(true);
  console.log('盯状态栏情绪，变了就切表情（Ctrl+C 停）');
  let last = '';
  for (;;) {
    try {
      const st = JSON.parse(readFileSync(STATUS_FILE, 'utf8'));
      const cur = (st.ming && st.ming.mood) || 'calm';
      if (cur !== last) {
        const map = loadExprMap();
        const files = (map && map.mood && map.mood[cur]) || [];
        if (files.length) {
          await setExpressionFile(ws, files[0]);
          for (const f of files.slice(1)) await call(ws, 'ExpressionActivationRequest', { expressionFile: f, active: true });
          console.log(new Date().toLocaleTimeString('zh-CN') + '  情绪 ' + cur + ' → ' + files.join(' + '));
        }
        last = cur;
      }
    } catch (e) { /* 读不到状态就算了 */ }
    await sleep(3000);
  }
}

console.log('用法：node tools\\vts_bridge.mjs status|expr <情绪>|expr-file <文件>|hotkeys|hotkey <名字>|watch');
