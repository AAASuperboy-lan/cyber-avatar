// 📺 2026-11-01 凌晨：她练直播弹幕时总撞"未开播"的房间（今晚两次），
// 给她补一个「挑一个真在播的房间」的能力：
//   ① 从她关注的 UP 中挑（bilibili_social 里已有 biliFollowings / biliUpVideos，但直播要看 UP 主的直播间）
//   ② 更稳的做法：拉直播分区的高人气房间列表（/xlive/web-interface/v1/second/getList），
//      过滤 live_status === 1，按人气排序，返回前几个候选。
// 这样她可以说"我去某某直播间"而不是盲猜号码。
import { loginCookie, wbiSign } from './bilibili_write.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

let buvidCache = '';
async function buvid() {
  if (buvidCache) return buvidCache;
  try {
    const r = await fetch('https://api.bilibili.com/x/frontend/finger/spi', {
      headers: { 'user-agent': UA, referer: 'https://www.bilibili.com/', cookie: loginCookie() },
      signal: AbortSignal.timeout(12000),
    });
    const j = await r.json();
    if (j && j.code === 0 && j.data && j.data.b_3) buvidCache = String(j.data.b_3);
  } catch { /* ignore */ }
  return buvidCache;
}

async function getJSON(url, referer = 'https://live.bilibili.com/') {
  const r = await fetch(url, {
    headers: { 'user-agent': UA, referer, origin: 'https://live.bilibili.com', cookie: loginCookie() + (await buvid() ? '; buvid3=' + (await buvid()) : ''), accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  const text = await r.text();
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('直播接口返回非 JSON：' + text.slice(0, 60)); }
  if (j.code !== 0) { const e = new Error(`code=${j.code} ${j.message || ''}`.trim()); e.code = j.code; throw e; }
  return j.data;
}

/**
 * 挑几个"现在正在播"的房间
 * @param {{limit?:number, areaId?:number}} o  areaId 可指定分区（默认全站热门）
 */
export async function biliFindLiveRooms({ limit = 5, areaId = 0 } = {}) {
  const n = Math.max(1, Math.min(20, Number(limit) || 5));
  try {
    const signed = await wbiSign({ platform: 'web', parent_area_id: areaId || 0, page: 1, page_size: 30, web_location: 444.8 });
    const url = `https://api.live.bilibili.com/xlive/web-interface/v1/second/getList?${signed}${areaId ? `&area_id=${areaId}` : ''}`;
    const d = await getJSON(url);
    const list = (d.list || [])
      .filter((x) => Number(x.live_status) === 1)
      .map((x) => ({
        roomId: Number(x.roomid) || 0,
        title: String(x.title || '').slice(0, 60),
        uname: String(x.uname || ''),
        online: Number(x.online) || 0,
        area: String(x.area_name || ''),
      }))
      .filter((x) => x.roomId)
      .sort((a, b) => b.online - a.online)
      .slice(0, n);
    return { ok: true, rooms: list };
  } catch (e) {
    return { ok: false, error: e.message, code: e.code, rooms: [] };
  }
}

/** 确认一个房间是否真的在播（她老是进空房间） */
export async function biliRoomLive(roomId) {
  try {
    const d = await getJSON(`https://api.live.bilibili.com/room/v1/Room/get_info?room_id=${Number(String(roomId).replace(/\D/g, ''))}`);
    return {
      ok: true,
      roomId: Number(d.room_id) || 0,
      live: Number(d.live_status) === 1,
      title: String(d.title || ''),
      online: Number(d.online) || 0,
      area: String(d.area_name || ''),
    };
  } catch (e) { return { ok: false, error: e.message }; }
}

/**
 * 兜底挑房：给一组候选房间号，逐个确认，返回第一个在播的
 * @param {{candidates?:Array<number|string>}} o
 */
export async function biliPickLiveFrom({ candidates = [] } = {}) {
  for (const c of candidates) {
    const info = await biliRoomLive(c);
    if (info.ok && info.live) return { ok: true, room: info, tried: candidates.indexOf(c) + 1 };
  }
  return { ok: false, error: '给的那些房间都没在播', tried: candidates.length };
}

export function describeLiveRooms(r) {
  if (!r || !r.ok) return `找直播间失败：${(r && r.error) || '未知'}`;
  if (!r.rooms.length) return '现在没找到正在播的房间（可能这个分区空着）。';
  return '现在正在播的（按人气排）：\n' + r.rooms.map((x) => `· ${x.roomId}｜${x.uname}：${x.title}｜${x.area}｜人气 ${x.online}`).join('\n');
}
