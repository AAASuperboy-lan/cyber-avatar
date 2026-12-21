// 📺 找"正在直播"的房间（2026-11-01 凌晨补）
// getList 接口一直被风控（-352，带 buvid 也不行），但发现 **getRoomInfoOld?mid=<uid>** 稳定可用：
//   能把 UP 主 uid 映射成直播间号 + liveStatus。于是走这条路：
//   从她关注列表里逐个查，谁在播就返回谁 —— 这样她练直播弹幕时不会再去空房间。
import { biliFollowings } from './bilibili_write.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function roomOfMid(mid) {
  try {
    const r = await fetch(`https://api.live.bilibili.com/room/v1/Room/getRoomInfoOld?mid=${Number(mid)}`, {
      headers: { 'user-agent': UA, referer: 'https://live.bilibili.com/' },
      signal: AbortSignal.timeout(10000),
    });
    const j = await r.json();
    if (j.code !== 0 || !j.data) return null;
    const d = j.data;
    return {
      mid: Number(mid),
      roomId: Number(d.roomid) || 0,
      live: Number(d.liveStatus) === 1,
      title: String(d.title || '').slice(0, 60),
      online: Number(d.online) || 0,
      uname: String(d.uname || ''),
    };
  } catch { return null; }
}

/**
 * 从她关注的人里挑正在直播的
 * @param {{limit?:number, maxCheck?:number}} o
 */
export async function biliLiveFromFollowings({ limit = 5, maxCheck = 25 } = {}) {
  let followings = [];
  try {
    const f = await biliFollowings({ limit: 50 });
    if (f && f.ok) followings = (f.followings || f.list || f.items || []).map((x) => Number(x.mid)).filter(Boolean);
  } catch { /* ignore */ }
  if (!followings.length) return { ok: false, error: '拿不到关注列表（或者她谁都没关注）', rooms: [] };

  const live = [];
  for (const mid of followings.slice(0, Math.min(50, Number(maxCheck) || 25))) {
    const info = await roomOfMid(mid);
    if (info && info.live && info.roomId) live.push(info);
    if (live.length >= limit) break;
  }
  return { ok: live.length > 0, rooms: live.slice(0, limit), checked: Math.min(followings.length, maxCheck), error: live.length ? '' : '关注的人里现在都没开播' };
}

/** 给一组指定 mid 查谁在播（爸爸点名的人） */
export async function biliLiveFromMids({ mids = [], limit = 5 } = {}) {
  const live = [];
  for (const mid of mids.slice(0, 30)) {
    const info = await roomOfMid(mid);
    if (info && info.live && info.roomId) live.push(info);
    if (live.length >= limit) break;
  }
  return { ok: live.length > 0, rooms: live.slice(0, limit), error: live.length ? '' : '这些人现在都没开播' };
}

export function describeLiveFollowings(r) {
  if (!r) return '找直播间：没结果';
  if (!r.ok) return `现在没有在播的：${r.error || ''}（查了 ${r.checked || 0} 个关注）`;
  return '现在正在播的：\n' + r.rooms.map((x) =>
    `· 房间 ${x.roomId}（UP ${x.uname || x.mid}）：${x.title}｜人气 ${x.online}`).join('\n');
}
