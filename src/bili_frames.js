// 📺 她看 B 站，能一格一格切帧看（2026-11-23 父亲：给她电脑，看 B 站，能切帧看，一天只能看 2 个）
//
// 机器上没有 ffmpeg / yt-dlp，所以不走"下视频再抽帧"。
// 走 B 站自己的缩略图雪茄（videoshot）：一个 10×10 的图集 + index 表，
// index[i] 就是第 i 个取样点对应的格子号 —— 天然的"切帧"。
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'bili', 'frames');
const QUOTA = join(ROOT, 'data', 'bili', 'quota.json');
const UA = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', referer: 'https://www.bilibili.com' };
const DAILY_LIMIT = 2;

function today() { return new Date().toISOString().slice(0, 10); }

function readQuota() {
  try {
    if (!existsSync(QUOTA)) return { day: today(), items: [] };
    const j = JSON.parse(readFileSync(QUOTA, 'utf8'));
    if (j.day !== today()) return { day: today(), items: [] };
    return { day: j.day, items: Array.isArray(j.items) ? j.items : [] };
  } catch { return { day: today(), items: [] }; }
}

function writeQuota(q) {
  if (!existsSync(dirname(QUOTA))) mkdirSync(dirname(QUOTA), { recursive: true });
  writeFileSync(QUOTA, JSON.stringify(q, null, 2), 'utf8');
}

/** 今天已经切帧看了几个、还剩几个 */
export function quotaNow() {
  const q = readQuota();
  return { day: q.day, used: q.items.length, limit: DAILY_LIMIT, left: Math.max(0, DAILY_LIMIT - q.items.length), items: q.items };
}

/** 从输入里认 BV 号（支持整条链接） */
export function pickBvid(text) {
  const s = String(text || '');
  const m = s.match(/BV[0-9A-Za-z]{10}/);
  return m ? m[0] : '';
}

/** 拉视频信息 + 图集，落到本地 */
export async function openVideo(input) {
  const bvid = pickBvid(input);
  if (!bvid) throw new Error('没认出 BV 号');
  const q = readQuota();
  const already = q.items.find((x) => x.bvid === bvid);
  if (!already && q.items.length >= DAILY_LIMIT) {
    throw new Error('今天的 ' + DAILY_LIMIT + ' 个已经看完了（她说过一天就看两个）');
  }

  const view = await (await fetch('https://api.bilibili.com/x/web-interface/view?bvid=' + bvid, { headers: UA })).json();
  if (view.code !== 0 || !view.data) throw new Error('视频信息拉不到：' + (view.message || view.code));
  const d = view.data;
  const cid = d.cid;

  const shot = await (await fetch('https://api.bilibili.com/x/player/videoshot?bvid=' + bvid + '&cid=' + cid + '&index=1', { headers: UA })).json();
  if (shot.code !== 0 || !shot.data) throw new Error('图集拉不到：' + (shot.message || shot.code));
  const imageUrls = (shot.data.image || []).map((u) => (u.startsWith('//') ? 'https:' + u : u));
  const index = shot.data.index || [];

  // 存本地（离线也能翻）
  const dir = join(DIR, bvid);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const sheets = [];
  for (let i = 0; i < imageUrls.length; i++) {
    const f = join(dir, 'sheet-' + i + '.jpg');
    if (!existsSync(f)) {
      const r = await fetch(imageUrls[i], { headers: UA });
      if (!r.ok) continue;
      writeFileSync(f, Buffer.from(await r.arrayBuffer()));
    }
    sheets.push('sheet-' + i + '.jpg');
  }

  const meta = {
    bvid,
    title: d.title,
    owner: d.owner && d.owner.name,
    cover: d.pic,
    duration: d.duration,
    cid,
    sheets,
    index,
    at: Date.now(),
  };
  writeFileSync(join(dir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf8');

  if (!already) {
    q.items.push({ bvid, title: d.title, at: Date.now() });
    writeQuota(q);
  }
  return { ...meta, quota: quotaNow() };
}

/** 已经存下来的那些（她可以回头看，不占当天次数） */
export function localList() {
  if (!existsSync(DIR)) return [];
  const out = [];
  for (const b of readdirSync(DIR)) {
    const f = join(DIR, b, 'meta.json');
    if (!existsSync(f)) continue;
    try {
      const m = JSON.parse(readFileSync(f, 'utf8'));
      out.push({ bvid: m.bvid, title: m.title, owner: m.owner, duration: m.duration, frames: (m.index || []).length, at: m.at });
    } catch { /* 坏文件跳过 */ }
  }
  out.sort((a, b) => (b.at || 0) - (a.at || 0));
  return out;
}

/** 图集文件路径（给 HTTP 用） */
export function sheetPath(bvid, n = 0) {
  const f = join(DIR, String(bvid), 'sheet-' + Number(n) + '.jpg');
  return existsSync(f) ? f : '';
}

/** 记住的 meta */
export function readMeta(bvid) {
  const f = join(DIR, String(bvid), 'meta.json');
  if (!existsSync(f)) return null;
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return null; }
}

export { DAILY_LIMIT };
