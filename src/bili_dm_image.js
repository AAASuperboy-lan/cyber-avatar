// 她能发截图了（父亲 2026-11-23：B 站私聊里能发文字、发不了截图）
//   ① 先把图上传到 B 站的图床（api.vc.bilibili.com/api/v1/drawImage/upload）
//   ② 再用 msg_type=2 发出去，content 里放 url/宽/高
import { readFileSync, existsSync, statSync } from 'node:fs';
import { loadLogin, loginCookie, checkWrite } from './bilibili_write.js';
import { redactForBili } from './memory_bridge.js';
import { noteEvent } from './memory_hub.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function devId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16).toUpperCase();
  });
}

function csrf() {
  const login = loadLogin() || {};
  // 登录态里没有单独的 bili_jct 字段，得从 cookie 串里抠（2026-11-23 实测）
  const ck = String(login.cookies || login.cookie || '');
  const m = ck.match(/bili_jct=([0-9a-f]+)/i);
  if (m) return m[1];
  const ck2 = String(loginCookie() || '');
  const m2 = ck2.match(/bili_jct=([0-9a-f]+)/i);
  return m2 ? m2[1] : '';
}

/** 从 PNG/JPEG 头里读宽高（不引第三方库） */
function imageSize(buf) {
  try {
    if (buf[0] === 0x89 && buf[1] === 0x50) {           // PNG
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), type: 'png' };
    }
    if (buf[0] === 0xff && buf[1] === 0xd8) {           // JPEG
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const mk = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (mk >= 0xc0 && mk <= 0xcf && mk !== 0xc4 && mk !== 0xc8 && mk !== 0xcc) {
          return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7), type: 'jpg' };
        }
        i += 2 + len;
      }
    }
  } catch { /* 读不出来就按 0 处理 */ }
  return { w: 0, h: 0, type: 'png' };
}

/** 上传一张图到 B 站图床，返回 { url, width, height } */
export async function biliUploadImage(filePath) {
  if (!filePath || !existsSync(filePath)) throw new Error('图片不存在：' + filePath);
  const buf = readFileSync(filePath);
  if (buf.length > 8 * 1024 * 1024) throw new Error('图片太大了（8MB 内）');
  const sz = imageSize(buf);
  const fd = new FormData();
  fd.append('file_up', new Blob([buf], { type: sz.type === 'jpg' ? 'image/jpeg' : 'image/png' }), 'shot.' + sz.type);
  fd.append('biz', 'dyn');
  fd.append('category', 'daily');
  fd.append('csrf', csrf());
  const r = await fetch('https://api.bilibili.com/x/upload/web/image', {
    method: 'POST',
    headers: { 'user-agent': UA, referer: 'https://message.bilibili.com/', cookie: loginCookie() },
    body: fd,
    signal: AbortSignal.timeout(30000),
  });
  const j = await r.json().catch(() => ({}));
  if (j.code !== 0) throw new Error('上传失败：code=' + j.code + ' ' + (j.message || ''));
  const d = j.data || {};
  return { url: d.image_url || d.url || '', width: Number(d.image_width || sz.w), height: Number(d.image_height || sz.h) };
}

/** 给她指定的人发一张图（截图） */
export async function biliSendPrivateImage({ receiverMid = 0, filePath = '', text = '' } = {}) {
  const to = Number(receiverMid) || 0;
  if (!to) return { ok: false, sent: false, error: '要发给谁？给个 B 站 UID（mid）' };
  const gate = checkWrite('dm');
  if (!gate.allow) return { ok: !gate.dry, dry: gate.dry, sent: false, error: gate.why };
  const login = loadLogin() || {};
  const sender = Number(login.uid) || 0;
  if (!sender) return { ok: false, sent: false, error: '拿不到自己的 mid（登录态失效？）' };
  try {
    const up = await biliUploadImage(filePath);
    if (!up.url) throw new Error('图床没返回地址');
    const content = {
      url: up.url,
      width: up.width,
      height: up.height,
      imageType: up.url.toLowerCase().endsWith('.jpg') ? 'jpg' : 'png',
      original: 1,
      size: Number(statSync(filePath).size || 0),
    };
    const form = {
      'msg[sender_uid]': String(sender),
      'msg[receiver_id]': String(to),
      'msg[receiver_type]': '1',
      'msg[msg_type]': '2',
      'msg[msg_status]': '0',
      'msg[dev_id]': devId(),
      'msg[timestamp]': String(Math.floor(Date.now() / 1000)),
      'msg[content]': JSON.stringify(content),
      csrf: csrf(),
    };
    const r = await fetch('https://api.vc.bilibili.com/web_im/v1/web_im/send_msg', {
      method: 'POST',
      headers: {
        'user-agent': UA, referer: 'https://message.bilibili.com/', origin: 'https://message.bilibili.com',
        'content-type': 'application/x-www-form-urlencoded', cookie: loginCookie(), accept: 'application/json',
      },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(20000),
    });
    const j = await r.json();
    if (j.code !== 0) throw new Error('code=' + j.code + ' ' + (j.message || ''));
    noteEvent('dm');
    return { ok: true, sent: true, to, msgKey: String((j.data || {}).msg_key || ''), image: up };
  } catch (e) {
    return { ok: false, sent: false, error: e.message };
  }
}
