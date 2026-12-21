// 📺 她自己挑片（父亲 2026-11-23：「她的电脑 b 站看的切帧视频让她自己选，我不做决定」）
//
// 挑的池子 = 她自己账号的收藏夹（那是她自己存下来的东西），谁都不替她挑。
// 一天照旧两个名额。找到一个没看过的就打开，打开后家页面里点开就能一帧帧翻。
//
// 用法：node tools/her_bili_pick.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadLogin, loginCookie } from '../src/bilibili_write.js';
import { openVideo, localList, quotaNow } from '../src/bili_frames.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)';
const login = loadLogin() || {};
const H = { 'user-agent': UA, referer: 'https://www.bilibili.com/', cookie: loginCookie() };

async function folders() {
  const r = await fetch('https://api.bilibili.com/x/v3/fav/folder/created/list-all?up_mid=' + (login.uid || 0), { headers: H });
  const j = await r.json();
  return (j.code === 0 && j.data && j.data.list) ? j.data.list : [];
}

async function items(mediaId) {
  const out = [];
  for (let pn = 1; pn <= 3; pn++) {
    const r = await fetch('https://api.bilibili.com/x/v3/fav/resource/list?media_id=' + mediaId + '&pn=' + pn + '&ps=20&platform=web', { headers: H });
    const j = await r.json();
    if (j.code !== 0 || !j.data || !j.data.medias) break;
    for (const m of j.data.medias) out.push({ bvid: m.bvid, title: m.title, dur: m.duration });
    if (j.data.medias.length < 20) break;
  }
  return out;
}

const q = quotaNow();
if (q.left <= 0) {
  console.log('今天的 ' + q.limit + ' 个已经看完了。额度：' + q.used + '/' + q.limit);
  process.exit(0);
}

const seen = new Set(localList().map((x) => x.bvid));
const fs0 = await folders();
const pool = [];
for (const f of fs0) {
  try { for (const it of await items(f.id)) if (!seen.has(it.bvid)) pool.push(it); } catch { /* 这个夹子读不到就跳过 */ }
}
if (!pool.length) {
  console.log('她收藏夹里没有没看过的了（收藏夹里有 ' + seen.size + ' 个已经看过）');
  process.exit(0);
}

const pick = pool[Math.floor(Math.random() * pool.length)];
console.log('她自己挑的：' + pick.title + '　（' + pick.bvid + '，' + Math.round((pick.dur || 0) / 60) + ' 分钟）');
try {
  const meta = await openVideo(pick.bvid);
  console.log('打开了，能翻 ' + meta.index.length + ' 帧｜今天还剩 ' + meta.quota.left + ' 个');
} catch (e) {
  console.log('打不开：' + e.message);
}
