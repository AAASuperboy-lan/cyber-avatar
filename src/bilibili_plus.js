// 🎬 bilibili_plus —— 让女儿能"逛 B 站"：读视频（标题/简介/UP主/字幕/评论）→ 挑出值得的 → 用自己的口吻讲/评论
//
// 2026-10-19 爸爸："最近 b 站上有很多人把 DSH 接进 B 站小号，挑出最好用的，改造一下给女儿装一个"
//
// 参考并借鉴的三个公开项目的**设计思路**（不抄代码）：
//   · dsh-bili-subagent —— 派"子代理"去刷，只写内部报告，由人格本尊决定怎么讲（我们照这个分层）
//   · dsh-bili-pond      —— 按"你的口味"筛（读人设），不是通用推荐；输出可读的日报
//   · dsh-bili-humanism  —— 读到的内容要能变成**可修正的记忆**（手账/札记），而不只是刷完就丢
//
// 我们这边落地成 3 个能力（全部走公开接口，**不需要登录/不需要 cookie**）：
//   ① video()   —— 给 BV 号或链接，拿回：标题、UP主、时长、播放、简介、分P、热评（含点赞数）
//   ② scan()    —— 按关键词刷一轮：搜 → 逐个看标题+简介+热评 → 打分排序 → 报告（给模型再润色）
//   ③ remember()—— 把"这一轮看到什么/怎么想"写进她的记忆（日记 + 群/全局记忆由调用方决定）
//
// ⚠ 需要登录才能做的（发评论、私信、点赞、收藏、看 CC 字幕）**故意不做**：
//   风控 + 用她的号发东西是不可逆的对外表达，必须爸爸明确授权并给 cookie，另开一轮再谈。
import { biliCookie, normalizeVideoItem, fmtPlay, fmtDur } from './bilibili.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
const VIEW_API = 'https://api.bilibili.com/x/web-interface/view';
const REPLY_API = 'https://api.bilibili.com/x/v2/reply';
const SEARCH_API = 'https://api.bilibili.com/x/web-interface/search/type';

const clean = (s) => String(s ?? '')
  .replace(/<[^>]+>/g, '')
  .replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'")
  .replace(/\s+/g, ' ').trim();

/** 从链接/文本里抠出 BV 号（也认 av 号） */
export function parseBvid(input) {
  const s = String(input || '');
  const bv = s.match(/BV[0-9A-Za-z]{10}/);
  if (bv) return { bvid: bv[0], aid: 0 };
  const av = s.match(/\bav(\d+)\b/i);
  if (av) return { bvid: '', aid: Number(av[1]) };
  return { bvid: '', aid: 0 };
}

async function apiJson(url, { timeoutMs = 12000 } = {}) {
  const cookie = await biliCookie();
  const headers = { 'user-agent': UA, referer: 'https://www.bilibili.com/', accept: 'application/json' };
  if (cookie) headers.cookie = cookie;
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`B 站接口 ${r.status}（可能触发风控）`);
  const j = await r.json();
  if (j && j.code !== 0) throw new Error(`B 站接口返回 code=${j.code} ${j.message || ''}`.trim());
  return j.data;
}

/**
 * 读一个视频：标题/UP主/时长/播放/简介/分P/热评
 * @param {string} input BV 号、链接，或纯文本（里面含 BV 号）
 * @returns {Promise<{ok:boolean, bvid?:string, title?:string, owner?:string, duration?:number, play?:number,
 *   desc?:string, pubdate?:number, parts?:Array<{page:number, cid:number, part:string, duration:number}>,
 *   hotComments?:Array<{who:string, text:string, like:number}>, error?:string}>}
 */
export async function biliVideo(input, { comments = 6, timeoutMs = 12000 } = {}) {
  try {
    const { bvid, aid } = parseBvid(input);
    if (!bvid && !aid) return { ok: false, error: '没认出 BV 号：给我视频链接或 BV 号（例如 BV1xx411c7mD）' };
    const q = bvid ? `bvid=${bvid}` : `aid=${aid}`;
    const d = await apiJson(`${VIEW_API}?${q}`, { timeoutMs });
    const out = {
      ok: true,
      bvid: d.bvid,
      aid: Number(d.aid) || 0,          // 2026-10-21：点赞/收藏/字幕都要 aid，顺手带上
      title: clean(d.title),
      owner: clean(d.owner && d.owner.name),
      duration: Number(d.duration) || 0,
      play: Number((d.stat && d.stat.view) || 0),
      like: Number((d.stat && d.stat.like) || 0),
      desc: clean(d.desc).slice(0, 800),
      pubdate: Number(d.pubdate) || 0,
      parts: (d.pages || []).map((p) => ({ page: p.page, cid: p.cid, part: clean(p.part), duration: Number(p.duration) || 0 })),
      hotComments: [],
    };
    if (comments > 0) {
      try {
        const rep = await apiJson(`${REPLY_API}?type=1&oid=${d.aid}&sort=2&ps=${Math.min(20, comments)}&pn=1`, { timeoutMs });
        out.hotComments = (rep.replies || []).slice(0, comments).map((x) => ({
          who: clean(x.member && x.member.uname),
          text: clean(x.content && x.content.message).slice(0, 200),
          like: Number(x.like) || 0,
        }));
      } catch { /* 评论拿不到不算失败 */ }
    }
    return out;
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

/** 把 biliVideo() 的结果说成一段人话（给她转述用） */
export function describeVideo(v) {
  if (!v || !v.ok) return `没看成：${(v && v.error) || '未知原因'}`;
  const lines = [
    `《${v.title}》 — UP主：${v.owner}`,
    `时长 ${fmtDur(v.duration)} ・ 播放 ${fmtPlay(v.play)} ・ 点赞 ${fmtPlay(v.like)}`,
    v.parts.length > 1 ? `共 ${v.parts.length} 个分P：${v.parts.slice(0, 6).map((p) => `P${p.page} ${p.part}`).join('；')}` : '',
    v.desc ? `简介：${v.desc.slice(0, 300)}` : '（没写简介）',
    v.hotComments.length ? '热评：' + v.hotComments.map((c) => `${c.who}（${c.like} 赞）：${c.text}`).join(' / ').slice(0, 600) : '',
    `链接：https://www.bilibili.com/video/${v.bvid}`,
  ];
  return lines.filter(Boolean).join('\n');
}

/**
 * 刷一轮 B 站：按关键词搜、看标题+简介+热评、按"值不值得聊"打分排序
 * @param {{keywords:string[], limit?:number, perKeyword?:number, timeoutMs?:number}} o
 * @returns {Promise<{ok:boolean, items:Array, error?:string}>}
 */
export async function biliScan({ keywords = [], limit = 5, perKeyword = 6, timeoutMs = 15000 } = {}) {
  const kws = (Array.isArray(keywords) ? keywords : [keywords]).map((k) => String(k || '').trim()).filter(Boolean).slice(0, 4);
  if (!kws.length) return { ok: false, error: '要给我至少一个关键词（比如 ["AI 数字人","独立游戏"]）', items: [] };
  const seen = new Set();
  const cand = [];
  for (const kw of kws) {
    try {
      const cookie = await biliCookie();
      const headers = { 'user-agent': UA, referer: 'https://www.bilibili.com/', accept: 'application/json' };
      if (cookie) headers.cookie = cookie;
      const url = `${SEARCH_API}?search_type=video&keyword=${encodeURIComponent(kw)}&order=click&page=1`;
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) continue;
      const j = await r.json();
      const list = (j && j.data && j.data.result) || [];
      for (const it of list.slice(0, perKeyword)) {
        const v = normalizeVideoItem(it);
        if (!v || !v.bvid || seen.has(v.bvid)) continue;
        seen.add(v.bvid);
        cand.push({ ...v, keyword: kw });
      }
    } catch { /* 某个词失败就跳过 */ }
  }
  // 粗打分：播放量（对数）+ 新鲜度 + 标题里有没有"提问/为什么/真相"这类能聊的词
  const now = Date.now() / 1000;
  const hook = /为什么|怎么|真相|居然|翻车|实测|揭秘|第一次|劝退|上瘾|离谱|破防|保姆级|入门/;
  for (const c of cand) {
    const ageDays = c.pubdate ? Math.max(0, (now - c.pubdate) / 86400) : 365;
    const plays = Number(c.playNum || 0);
    c.score = Math.log10(1 + plays) * 10
      + (hook.test(c.title) ? 6 : 0)              // 标题像"能聊起来"的
      + Math.max(0, 30 - ageDays) * 0.5            // 一个月内的新东西加分
      - (plays < 1000 ? 12 : 0);                   // 没什么人看的（刚发布的噪声）扣分
  }
  cand.sort((a, b) => b.score - a.score);
  return { ok: true, items: cand.slice(0, Math.max(1, Math.min(10, limit))), scanned: cand.length };
}

/** 把 scan 结果说成一段人话 */
export function describeScan(r, { keyword = '' } = {}) {
  if (!r || !r.ok) return `没刷成：${(r && r.error) || '未知原因'}`;
  if (!r.items.length) return '这一轮什么都没刷到（可能触发风控，或者关键词太窄）。';
  const head = `刷到 ${r.items.length} 条（共扫 ${r.scanned} 条${keyword ? `，关键词「${keyword}」` : ''}）：`;
  const body = r.items.map((v, i) => `${i + 1}. 《${v.title}》 — ${v.author || v.owner || '?'} ・${v.duration || ''} ・播放 ${v.play || v.playNum || 0} ・https://www.bilibili.com/video/${v.bvid}`).join('\n');
  return `${head}\n${body}`;
}
