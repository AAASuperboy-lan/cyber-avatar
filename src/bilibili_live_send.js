// 💬 直播弹幕【发送】（2026-10-31 爸爸：「搞定一下直播弹幕接口」）
// 收弹幕已经在 bilibili_live.js（实测收到 9 条）；这里补上"发"的一半：
//   POST https://api.live.bilibili.com/msg/send  (form: roomid/msg/csrf/rnd/color/mode/fontsize/bubble/statistic)
// 注意：直播弹幕发出去就上墙、**不能撤回**（视频弹幕才有 2 分钟撤回），所以这里加了三道闸：
//   ① 内容过防串门闸门（不许带 QQ 号/群名）
//   ② 每天有上限（config.bilibili.write.daily.live_danmaku，默认 20）
//   ③ checkWrite('live_danmaku') 的间隔闸门照走
import { loadLogin, loginCookie, checkWrite } from './bilibili_write.js';
import { redactForBili } from './memory_bridge.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function csrf() {
  try { return (loadLogin().cookies || {}).bili_jct || ''; } catch { return ''; }
}

/**
 * 在直播间发一条弹幕
 * @param {{roomId:number|string, text:string, color?:number, mode?:1|4|5}} o
 */
export async function biliSendLiveDanmaku({ roomId = 0, text = '', color = 16777215, mode = 1 } = {}) {
  const room = Number(String(roomId).replace(/\D/g, '')) || 0;
  if (!room) return { ok: false, sent: false, error: '给我直播间号' };
  const body = redactForBili(String(text || '').trim());   // 🚧 防串门
  if (!body) return { ok: false, sent: false, error: '弹幕内容是空的' };
  if (body.length > 20) return { ok: false, sent: false, error: '直播弹幕最多 20 字（B 站限制），你这条 ' + body.length + ' 字' };
  const gate = checkWrite('live_danmaku');
  if (!gate.allow) return { ok: !gate.dry, dry: gate.dry, sent: false, error: gate.why };

  const token = csrf();
  if (!token) return { ok: false, sent: false, error: '拿不到 csrf（登录态失效？）' };
  const form = new URLSearchParams({
    bubble: '0',
    msg: body,
    color: String(Number(color) || 16777215),
    mode: String(Number(mode) || 1),
    fontsize: '25',
    rnd: String(Math.floor(Date.now() / 1000)),
    roomid: String(room),
    csrf: token,
    csrf_token: token,
    reply_mid: '0',
    statistic: JSON.stringify({ appId: 100, platform: 5 }),
  }).toString();

  try {
    const r = await fetch('https://api.live.bilibili.com/msg/send', {
      method: 'POST',
      headers: {
        'user-agent': UA, referer: `https://live.bilibili.com/${room}`, origin: 'https://live.bilibili.com',
        'content-type': 'application/x-www-form-urlencoded; charset=UTF-8', cookie: loginCookie(), accept: 'application/json',
      },
      body: form,
      signal: AbortSignal.timeout(15000),
    });
    const j = await r.json();
    if (j.code !== 0) {
      const e = new Error(`code=${j.code} ${j.message || ''}`.trim());
      e.code = j.code;
      throw e;
    }
    // 记一笔（走 bilibili_write 的计数文件）
    try {
      const { noteWrite } = await import('./bilibili_write.js').then((m) => (m.noteWrite ? m : { noteWrite: null })).catch(() => ({ noteWrite: null }));
      if (noteWrite) noteWrite('live_danmaku');
    } catch { /* ignore */ }
    return { ok: true, sent: true, room, text: body };
  } catch (e) {
    return { ok: false, sent: false, error: e.message, code: e.code };
  }
}

export function describeLiveDanmaku(r) {
  if (!r) return '直播弹幕：没结果';
  if (r.dry) return `直播弹幕演练（没真发）：${r.error || ''}`;
  if (r.ok && r.sent) return `直播弹幕发出去了（房间 ${r.room}）：「${r.text}」`;
  return `直播弹幕没发成：${r.error}${r.code ? `（code ${r.code}）` : ''}`;
}
