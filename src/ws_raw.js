// 🔌 极简 WebSocket 客户端（零依赖，2026-10-31）
//
// 为什么不用 Node 自带的 WebSocket：B 站弹幕服务器握手时**校验 Origin/Cookie 等请求头**，
// 而内建 WebSocket 不允许自定义 header（实测：open 之后立刻被服务器 1006 关掉）。
// 所以这里用 node:tls 自己握手：只实现我们需要的部分 —— 文本/二进制帧、掩码、ping/pong、close。
import tls from 'node:tls';
import net from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/**
 * 连一个 wss:// 地址
 * @param {string} url 例如 wss://host:443/sub
 * @param {{headers?:object, timeoutMs?:number}} opts
 * @returns {Promise<import('node:events').EventEmitter>} 事件：open / message(Buffer|string) / close / error
 */
export function connectWS(url, { headers = {}, timeoutMs = 12000 } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { return reject(new Error('URL 不对: ' + url)); }
    const host = u.hostname;
    const port = Number(u.port) || (u.protocol === 'wss:' ? 443 : 80);
    const path = (u.pathname || '/') + (u.search || '');
    const key = randomBytes(16).toString('base64');

    const isSecure = u.protocol === 'wss:';
    const onConnect = () => {
      const lines = [
        `GET ${path} HTTP/1.1`,
        `Host: ${host}:${port}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
      ];
      for (const [k, v] of Object.entries(headers)) if (v !== undefined && v !== null) lines.push(`${k}: ${v}`);
      sock.write(lines.join('\r\n') + '\r\n\r\n');
    };
    // wss 走 TLS；ws 走明文（本地 NapCat 用明文，避免 servername 是 IP 时 TLS 拒绝）
    const sock = isSecure
      ? tls.connect({ host, port, servername: /^[\d.]+$/.test(host) ? undefined : host, timeout: timeoutMs }, onConnect)
      : net.connect({ host, port, timeout: timeoutMs }, onConnect);

    const em = new EventEmitter();
    let upgraded = false;
    let buf = Buffer.alloc(0);
    let handshake = Buffer.alloc(0);
    let frag = [];         // 分片缓冲
    let fragOp = 0;

    sock.setTimeout(timeoutMs, () => { try { sock.destroy(new Error('握手超时')); } catch { /* ignore */ } });

    sock.on('error', (e) => { em.emit('error', e); if (!upgraded) reject(e); });

    sock.on('data', (chunk) => {
      let pending = Buffer.alloc(0);
      if (!upgraded) {
        handshake = Buffer.concat([handshake, chunk]);
        const idx = handshake.indexOf('\r\n\r\n');
        if (idx < 0) return;
        const head = handshake.subarray(0, idx).toString('latin1');
        pending = handshake.subarray(idx + 4);
        handshake = Buffer.alloc(0);
        if (!/^HTTP\/1\.1 101/.test(head)) {
          const err = new Error('握手被拒: ' + head.split('\r\n')[0]);
          em.emit('error', err);
          try { sock.destroy(); } catch { /* ignore */ }
          return reject(err);
        }
        const accept = (head.match(/sec-websocket-accept:\s*(\S+)/i) || [])[1];
        const expect = createHash('sha1').update(key + GUID).digest('base64');
        if (accept && accept !== expect) {
          const err = new Error('Sec-WebSocket-Accept 不匹配');
          em.emit('error', err);
          return reject(err);
        }
        upgraded = true;
        em.emit('open');
        resolve(em);
      } else {
        // 握手已完成：这次 data 全是帧数据
        pending = chunk;
      }
      // ⚠ 只追加 pending：握手分支里 chunk 已经被切过一次，再拼 chunk 会重复字节把帧读乱（踩过）
      buf = Buffer.concat([buf, pending]);
      // 解析帧
      for (;;) {
        if (buf.length < 2) break;
        const b0 = buf[0], b1 = buf[1];
        const fin = (b0 & 0x80) !== 0;
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let len = b1 & 0x7f;
        let off = 2;
        if (len === 126) { if (buf.length < 4) break; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) break; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        const maskLen = masked ? 4 : 0;
        if (buf.length < off + maskLen + len) break;
        const mask = masked ? buf.subarray(off, off + 4) : null;
        const data = Buffer.from(buf.subarray(off + maskLen, off + maskLen + len));
        if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
        buf = buf.subarray(off + maskLen + len);

        if (opcode === 0x9) { sendFrame(sock, data, 0xA); continue; }          // ping → pong
        if (opcode === 0xA) continue;                                          // pong
        if (opcode === 0x8) { em.emit('close', { code: data.length >= 2 ? data.readUInt16BE(0) : 1005 }); try { sock.destroy(); } catch { /* ignore */ } return; }
        if (opcode === 0x1 || opcode === 0x2) {
          if (!fin) { frag = [data]; fragOp = opcode; continue; }
          emitMsg(em, opcode, data);
        } else if (opcode === 0x0) {
          frag.push(data);
          if (fin) { const all = Buffer.concat(frag); frag = []; emitMsg(em, fragOp, all); }
        }
      }
    });

    sock.on('close', () => { if (upgraded) em.emit('close', { code: 1006 }); });
    sock.on('timeout', () => { try { sock.destroy(); } catch { /* ignore */ } });

    // 给调用方的发送能力
    em.send = (payload) => {
      const isStr = typeof payload === 'string';
      sendFrame(sock, Buffer.isBuffer(payload) ? payload : Buffer.from(isStr ? payload : String(payload), 'utf8'), isStr ? 0x1 : 0x2);
    };
    em.close = () => { try { sendFrame(sock, Buffer.alloc(0), 0x8); sock.end(); } catch { /* ignore */ } };
    em.raw = sock;
  });
}

function emitMsg(em, opcode, data) {
  if (opcode === 0x1) em.emit('message', data.toString('utf8'));
  else em.emit('message', data);
}

function sendFrame(sock, payload, opcode) {
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(6);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | len;
    header.writeUInt32BE(0, 2);
    const mask = randomBytes(4);
    mask.copy(header, 2);
    header[1] = 0x80 | len;
    header = Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | len]), mask]);
  } else if (len < 65536) {
    header = Buffer.alloc(8);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
    const mask = randomBytes(4);
    header = Buffer.concat([header.subarray(0, 4), mask]);
  } else {
    header = Buffer.alloc(14);
    header[0] = 0x80 | opcode;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
    const mask = randomBytes(4);
    header = Buffer.concat([header.subarray(0, 10), mask]);
  }
  const mask = header.subarray(header.length - 4);
  const body = Buffer.from(payload);
  for (let i = 0; i < body.length; i++) body[i] ^= mask[i % 4];
  try { sock.write(Buffer.concat([header, body])); } catch { /* ignore */ }
}
