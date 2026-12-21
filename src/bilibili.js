// 🎬 B 站相关能力（视频搜索 / 直播间查找）—— 2026-09-26 新增
// 背景：爸爸要"给她转发 B 站视频链接"的能力 → 主人说一句"给我找个 XX 的视频"，
//       她搜出来的是**真链接**（标题 + UP 主 + 时长 + 播放量 + https://www.bilibili.com/video/BVxxx），
//       而不是一句"我搜到了"。
//
// ⚠ B 站接口有风控：不带 cookie 直接调 search/type 会返回 412 或 HTML。
//   所以先访问一次首页拿 buvid3 之类的 cookie（缓存 10 分钟），再带 referer 调接口；
//   接口还是不行就回退到必应（browser.searchWeb）——两条路都不行就**照实说搜不到**，绝不编链接。
const BILI_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
const SEARCH_API = 'https://api.bilibili.com/x/web-interface/search/type';

let cookieCache = { value: '', at: 0 };

/** 去 B 站首页取一份 cookie（主要为了 buvid3，不带它接口会风控） */
export async function biliCookie({ timeoutMs = 15000 } = {}) {
  if (cookieCache.value && Date.now() - cookieCache.at < 10 * 60 * 1000) return cookieCache.value;
  try {
    const home = await fetch('https://www.bilibili.com/', {
      headers: { 'user-agent': BILI_UA },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const setCookie = typeof home.headers.getSetCookie === 'function' ? home.headers.getSetCookie() : [];
    const cookie = setCookie.map((c) => String(c).split(';')[0]).join('; ');
    if (cookie) cookieCache = { value: cookie, at: Date.now() };
  } catch { /* 拿不到就裸调，失败也算正常情况 */ }
  return cookieCache.value;
}

export function resetBiliCookie() { cookieCache = { value: '', at: 0 }; }

const clean = (s) => String(s ?? '')
  .replace(/<[^>]+>/g, '')            // 搜索接口的高亮是 <em class="keyword">…</em>
  .replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'")
  .replace(/\s+/g, ' ')
  .trim();

/** 播放量：接口给的是数字；超过一万就转成"12.3万"这种好读的形式 */
export function fmtPlay(n) {
  const v = Number(n) || 0;
  if (v >= 100000000) return `${(v / 100000000).toFixed(1)}亿`;
  if (v >= 10000) return `${(v / 10000).toFixed(1)}万`;
  return String(v);
}

/** 时长：接口现在给的是 "11:52" 这种字符串（老版本给秒数），两种都认 */
export function fmtDur(sec) {
  const s = Number(sec) || 0;
  if (!s) return '';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  const p2 = (x) => String(x).padStart(2, '0');
  return h ? `${h}:${p2(m)}:${p2(ss)}` : `${m}:${p2(ss)}`;
}

/** "11:52" / "1:02:33" / 712（秒）→ { text, sec } */
export function normalizeDuration(d) {
  const s = String(d ?? '').trim();
  if (!s) return { text: '', sec: 0 };
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (m) {
    const sec = m[3] != null ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : Number(m[1]) * 60 + Number(m[2]);
    return { text: s, sec };
  }
  if (/^\d+$/.test(s)) return { text: fmtDur(Number(s)), sec: Number(s) };
  return { text: '', sec: 0 };
}

const ORDER_MAP = {
  '综合': '', '默认': '', '综合排序': '',
  '最多播放': 'click', '播放最多': 'click', '最热': 'click',
  '最新': 'pubdate', '最新发布': 'pubdate',
  '最多弹幕': 'dm', '弹幕最多': 'dm',
  '最多收藏': 'stow', '收藏最多': 'stow',
};

/** 把接口的一条结果掰成我们要的形状（导出是为了离线自测能直接喂假数据） */
export function normalizeVideoItem(it = {}) {
  const bvid = String(it.bvid || '').trim();
  const aid = String(it.aid || '').trim();
  const url = bvid ? `https://www.bilibili.com/video/${bvid}` : (aid ? `https://www.bilibili.com/video/av${aid}` : '');
  const dur = normalizeDuration(it.duration);
  return {
    bvid,
    aid,
    url,
    title: clean(it.title),
    author: clean(it.author || it.uname),
    mid: String(it.mid || it.uid || ''),
    duration: dur.text,
    durationSec: dur.sec,
    play: fmtPlay(it.play),
    playNum: Number(it.play) || 0,
    danmaku: fmtPlay(it.video_review ?? it.danmaku),
    pubdate: Number(it.pubdate) || 0,
    desc: clean(it.description || it.desc),
  };
}

/** 把接口 JSON 掰成结果数组（导出给自测用；不是 JSON / 风控页 → 抛错） */
export function parseSearchResponse(text, { limit = 5 } = {}) {
  const t = String(text ?? '').trim();
  if (!t.startsWith('{')) throw new Error('接口返回的不是 JSON（多半被 B 站风控拦了）');
  const j = JSON.parse(t);
  if (j.code !== 0) throw new Error(`B 站接口返回 code=${j.code}（${clean(j.message) || '未知原因'}）`);
  const list = Array.isArray(j?.data?.result) ? j.data.result : [];
  const out = [];
  const seen = new Set();
  for (const it of list) {
    const v = normalizeVideoItem(it);
    if (!v.url || !v.title) continue;
    if (seen.has(v.bvid || v.url)) continue;
    seen.add(v.bvid || v.url);
    out.push(v);
    if (out.length >= Math.max(1, Math.min(5, Number(limit) || 3))) break;
  }
  return out;
}

/**
 * 搜 B 站视频。
 * @returns {Promise<{ok:boolean, results:Array, error?:string, via:string, searchUrl:string}>}
 *   失败时 ok=false 且 results=[]（调用方必须**照实说搜不到**，绝不编链接）
 */
export async function bilibiliSearchVideos(keyword, { limit = 3, order = '', timeoutMs = 12000, fetchImpl = fetch } = {}) {
  const kw = String(keyword || '').trim();
  const searchUrl = `https://search.bilibili.com/all?keyword=${encodeURIComponent(kw)}`;
  const res = { ok: false, results: [], error: '', via: '', searchUrl };
  if (!kw) { res.error = '关键词是空的'; return res; }

  const n = Math.max(1, Math.min(5, Number(limit) || 3));
  const orderKey = ORDER_MAP[String(order || '').trim()] ?? '';

  // ① 官方搜索接口（带首页 cookie + referer）
  try {
    const cookie = await biliCookie({ timeoutMs });
    const u = `${SEARCH_API}?search_type=video&keyword=${encodeURIComponent(kw)}`
      + `&page=1&page_size=${n}${orderKey ? `&order=${orderKey}` : ''}`;
    const r = await fetchImpl(u, {
      headers: {
        'user-agent': BILI_UA,
        referer: 'https://search.bilibili.com/',
        accept: 'application/json, text/plain, */*',
        ...(cookie ? { cookie } : {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    res.via = 'bilibili-api';
    if (r.ok) {
      const list = parseSearchResponse(await r.text(), { limit: n });
      if (list.length) { res.ok = true; res.results = list; return res; }
      res.error = '接口没搜到结果';
    } else {
      res.error = `接口 HTTP ${r.status}`;
    }
  } catch (e) {
    res.error = String(e?.message || e);
  }

  // ② 回退：必应搜 site:bilibili.com/video（用已有的浏览器搜索层，能拿到 bvid 就够用）
  try {
    const b = await import('./browser.js');
    if (typeof b.searchWeb === 'function') {
      const r = await b.searchWeb(`site:bilibili.com/video ${kw}`);
      const out = [];
      for (const x of (r?.results || [])) {
        const m = /bilibili\.com\/video\/(BV[0-9A-Za-z]+)/.exec(String(x.url || ''));
        if (!m) continue;
        out.push({ bvid: m[1], url: `https://www.bilibili.com/video/${m[1]}`, title: clean(x.title), author: '', duration: '', play: '', desc: clean(x.snippet || x.description || '') });
        if (out.length >= n) break;
      }
      if (out.length) { res.ok = true; res.results = out; res.via = 'bing'; return res; }
      res.error = `${res.error || ''}；必应回退也没找到`.replace(/^；/, '');
    }
  } catch (e) {
    res.error = `${res.error || ''}；必应回退失败：${e.message}`.replace(/^；/, '');
  }
  return res;
}

/** 把结果排成人能直接在 QQ 里点开的样子（每行一条，带真链接） */
export function formatVideoResults(results, { keyword = '', via = '' } = {}) {
  const list = Array.isArray(results) ? results : [];
  if (!list.length) return '';
  const lines = list.map((v, i) => {
    const bits = [v.author && `UP：${v.author}`, v.duration && `${v.duration}`, v.play && `播放 ${v.play}`].filter(Boolean).join(' · ');
    return `${i + 1}. ${v.title}\n   ${bits ? bits + '\n   ' : ''}${v.url}`;
  });
  return lines.join('\n');
}

/** 按名字找 B 站**直播间**（原 agent.js 里的实现搬过来，行为不变） */
export async function findBilibiliLive(name, { timeoutMs = 12000 } = {}) {
  try {
    const cookie = await biliCookie({ timeoutMs: 15000 });
    const u = `${SEARCH_API}?search_type=live_room&keyword=${encodeURIComponent(String(name || '').trim())}`;
    const r = await fetch(u, {
      headers: {
        'user-agent': BILI_UA,
        referer: 'https://search.bilibili.com/',
        accept: 'application/json, text/plain, */*',
        ...(cookie ? { cookie } : {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (r.ok) {
      const text = await r.text();
      if (text.trim().startsWith('{')) {
        const j = JSON.parse(text);
        const hit = (j?.data?.result || []).find((x) => x && x.roomid);
        if (hit) {
          return {
            roomid: hit.roomid, uname: clean(hit.uname), title: clean(hit.title),
            url: `https://live.bilibili.com/${hit.roomid}`,
          };
        }
      }
    }
  } catch { /* 落到必应回退 */ }
  try {
    const b = await import('./browser.js');
    if (typeof b.searchWeb === 'function') {
      const r = await b.searchWeb(`site:live.bilibili.com ${name}`);
      const hit = (r?.results || []).find((x) => /live\.bilibili\.com\/\d+/.test(x.url || ''));
      if (hit) {
        return { roomid: (hit.url.match(/live\.bilibili\.com\/(\d+)/) || [])[1], uname: name, title: clean(hit.title), url: hit.url };
      }
    }
  } catch { /* 两条路都不行 → null */ }
  return null;
}
