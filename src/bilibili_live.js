// 📺 B 站直播间"看客"能力（2026-10-31）
//
// 踩过的两个坑（都在这份代码里修掉了，别再回头踩）：
//   ① 弹幕服务器握手校验 Origin/Cookie → Node 内建 WebSocket 不能自定义 header，会被 1006 秒关；改用自写的 src/ws_raw.js
//   ② 认证包的 uid **必须是她真实的 mid**（填 0 的话服务器收下就断，一个包都不给）
//
// 协议：包头 16 字节 = 总长(4) 头长(2) 版本(2) 操作(4) 序号(4)
//   操作 2=心跳 3=心跳回应(人气) 5=通知 7=认证 8=认证回应
//   版本 0/1=明文 2=zlib 3=brotli
import zlib from 'node:zlib';
import { loadLogin, loginCookie, wbiSign } from './bilibili_write.js';
import { connectWS } from './ws_raw.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function getJSON(url, referer = 'https://live.bilibili.com/') {
  const r = await fetch(url, { headers: { 'user-agent': UA, referer, cookie: loginCookie(), accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  const text = await r.text();
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('直播间接口返回了非 JSON：' + text.slice(0, 60)); }
  if (j.code !== 0) { const e = new Error(`code=${j.code} ${j.message || ''}`.trim()); e.code = j.code; throw e; }
  return j.data;
}

/** 短号/链接 → 真实房间号 + 标题 + 状态 */
export async function biliLiveRoom(input) {
  const raw = String(input || '').trim();
  const m = raw.match(/(\d{2,})/);
  if (!m) return { ok: false, error: '给我直播间号（或直播间链接，我从链接里取数字）' };
  const short = Number(m[1]);
  try {
    const init = await getJSON(`https://api.live.bilibili.com/room/v1/Room/room_init?id=${short}`);
    const roomId = Number(init.room_id) || short;
    const info = await getJSON(`https://api.live.bilibili.com/room/v1/Room/get_info?room_id=${roomId}`);
    return {
      ok: true, shortRoomId: short, roomId,
      title: String(info.title || ''), liveStatus: Number(info.live_status) || 0,
      online: Number(info.online) || 0, uid: Number(info.uid) || 0,
      areaName: String(info.area_name || ''), url: `https://live.bilibili.com/${roomId}`,
    };
  } catch (e) { return { ok: false, error: e.message, code: e.code }; }
}

function pack(op, obj) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  const hd = Buffer.alloc(16);
  hd.writeUInt32BE(16 + body.length, 0);
  hd.writeUInt16BE(16, 4);
  hd.writeUInt16BE(1, 6);
  hd.writeUInt32BE(op, 8);
  hd.writeUInt32BE(1, 12);
  return Buffer.concat([hd, body]);
}

function parsePackets(buf) {
  const out = [];
  let off = 0;
  while (off + 16 <= buf.length) {
    const total = buf.readUInt32BE(off);
    const headerLen = buf.readUInt16BE(off + 4);
    const ver = buf.readUInt16BE(off + 6);
    const op = buf.readUInt32BE(off + 8);
    if (total < 16 || off + total > buf.length) break;
    const body = buf.subarray(off + headerLen, off + total);
    off += total;
    if (ver === 2) { try { out.push(...parsePackets(zlib.inflateSync(body))); } catch { /* ignore */ } continue; }
    if (ver === 3) { try { out.push(...parsePackets(zlib.brotliDecompressSync(body))); } catch { /* ignore */ } continue; }
    out.push({ op, ver, body });
  }
  return out;
}

/**
 * 进直播间听一会儿：收弹幕 / 礼物 / 进房
 * @param {{input:string|number, seconds?:number, maxEvents?:number}} o
 */
export async function biliLiveWatch({ input, seconds = 30, maxEvents = 200 } = {}) {
  const room = await biliLiveRoom(input);
  if (!room.ok) return { ok: false, error: room.error, events: [], msgs: [], gifts: [], stats: {} };

  const login = loadLogin();
  const uid = Number(login.uid) || 0;          // ⚠ 必须是真实 mid

  let buvid = '';
  try {
    const spi = await (await fetch('https://api.bilibili.com/x/frontend/finger/spi', {
      headers: { 'user-agent': UA, referer: 'https://www.bilibili.com/', cookie: loginCookie() }, signal: AbortSignal.timeout(12000),
    })).json();
    if (spi && spi.code === 0 && spi.data) buvid = String(spi.data.b_3 || '');
  } catch { /* ignore */ }
  room.buvid = buvid;

  let info = null;
  try {
    const signed = await wbiSign({ id: room.roomId, type: 0, web_location: 444.8 });
    info = await getJSON(`https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo?${signed}`, `https://live.bilibili.com/${room.roomId}`);
  } catch (e) {
    return { ok: false, error: '拿不到弹幕服务器信息：' + e.message, room, events: [], msgs: [], gifts: [], stats: {} };
  }
  const token = String((info && info.token) || '');
  const hosts = (info && info.host_list) || [];
  if (!hosts.length) return { ok: false, error: '没有可用的弹幕服务器', room, events: [], msgs: [], gifts: [], stats: {} };

  const events = [];
  const msgs = [];
  const gifts = [];
  const stats = { danmaku: 0, gift: 0, enter: 0, other: 0, popularity: 0, packets: 0 };
  const deadline = Date.now() + Math.max(5, Math.min(180, Number(seconds) || 30)) * 1000;

  let connected = false;
  for (const h of hosts.slice(0, 3)) {
    try {
      const ws = await connectWS(`wss://${h.host}:${h.wss_port}/sub`, {
        headers: { 'User-Agent': UA, Origin: 'https://live.bilibili.com', Referer: `https://live.bilibili.com/${room.roomId}`, Cookie: `${loginCookie()}; buvid3=${buvid}` },
      });
      connected = true;
      ws.on('message', (m) => {
        if (!Buffer.isBuffer(m)) return;
        stats.packets++;
        for (const p of parsePackets(m)) {
          if (p.op === 3) {
            try { const jj = JSON.parse(p.body.toString('utf8')); stats.popularity = Number(jj.popularity) || stats.popularity; } catch { /* ignore */ }
          } else if (p.op === 5) {
            try {
              const jj = JSON.parse(p.body.toString('utf8'));
              const cmd = String(jj.cmd || '');
              if (cmd.startsWith('DANMU_MSG')) {
                const text = String((jj.info && jj.info[1]) || '');
                const user = (jj.info && jj.info[2] && jj.info[2][1]) || '';
                if (text) { stats.danmaku++; msgs.push({ user: String(user), text, at: Date.now() }); events.push({ kind: 'danmaku', user: String(user), text }); }
              } else if (cmd === 'SEND_GIFT') {
                const d = jj.data || {};
                stats.gift++;
                const g = { user: String(d.uname || ''), action: String(d.action || '投喂'), gift: String(d.giftName || ''), num: Number(d.num) || 1, at: Date.now() };
                gifts.push(g);
                events.push({ kind: 'gift', user: g.user, text: `${g.action} ${g.gift}×${g.num}` });
              } else if (cmd === 'INTERACT_WORD') {
                stats.enter++;
                events.push({ kind: 'enter', user: String((jj.data && jj.data.uname) || ''), text: '进入直播间' });
              } else stats.other++;
              if (events.length >= maxEvents || Date.now() > deadline) { try { ws.close(); } catch { /* ignore */ } }
            } catch { /* ignore */ }
          }
        }
      });
      ws.send(pack(7, { uid, roomid: room.roomId, protover: 3, buvid, platform: 'web', type: 2, key: token, web_location: 444.8 }));
      const hb = setInterval(() => { try { ws.send(pack(2, {})); } catch { /* ignore */ } }, 25000);
      setTimeout(() => { try { ws.send(pack(2, {})); } catch { /* ignore */ } }, 1200);
      await new Promise((res) => {
        const t = setTimeout(res, Math.max(0, deadline - Date.now()));
        ws.on('close', () => { clearTimeout(t); clearInterval(hb); res(); });
        ws.on('error', () => { clearTimeout(t); clearInterval(hb); res(); });
      });
      clearInterval(hb);
      try { ws.close(); } catch { /* ignore */ }
      if (events.length || stats.danmaku) break;
    } catch (e) {
      if (!connected) return { ok: false, error: '连弹幕服务器失败：' + e.message, room, events: [], msgs: [], gifts: [], stats };
    }
  }
  return { ok: events.length > 0 || stats.danmaku > 0, room, events: events.slice(0, maxEvents), msgs, gifts, stats };
}

export function describeLive(r) {
  if (!r) return '直播：没结果';
  if (!r.room) return `看直播失败：${r.error || '未知原因'}`;
  const rm = r.room || {};
  const lines = [
    `【${rm.title || '直播间'}】${rm.url || ''}`,
    `状态：${rm.liveStatus === 1 ? '在播' : '未开播'}｜人气 ${r.stats.popularity || rm.online || 0}｜分区 ${rm.areaName || '?'}｜主播 UID ${rm.uid || '?'}`,
    `这一会儿听到：弹幕 ${r.stats.danmaku} 条、礼物 ${r.stats.gift} 次、进房 ${r.stats.enter} 人（收到 ${r.stats.packets} 个数据包）`,
  ];
  const top = (r.msgs || []).slice(-15);
  if (top.length) { lines.push('弹幕：'); for (const m of top) lines.push(`  · ${m.user}：${m.text}`); }
  if (r.error) lines.push(`（备注：${r.error}）`);
  return lines.join('\n');
}
