// 🎬 B 站日常（2026-10-21 爸爸给的任务：让她自己去刷 B 站，但**睡着了不许刷**）
//
// 做法：定时（默认 60 分钟）刷一轮，条件是「她醒着 + 值守开着 + 距上次够久」；
// 刷到的挑 1 条真看完（bilibili_video 读简介/热评），记进日记，并在面板日志留一行证据。
// 爸爸的号（bilibili.owner_mid）会优先看：有他的新视频就先看他的。
import { appendFileSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { biliScan, biliVideo, describeVideo } from './bilibili_plus.js';
import { biliUpVideos, biliFollowings, biliFav } from './bilibili_write.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STATE = join(ROOT, 'data', 'bili_routine.json');
const DIARY_DIR = join(ROOT, 'data', 'persona');
const DEFAULT_KEYWORDS = ['AI 数字人', '大模型', '虚拟主播', '独立游戏', '猫'];

const load = () => { try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { return {}; } };
const save = (s) => { try { writeFileSync(STATE, JSON.stringify(s, null, 2) + '\n', 'utf8'); } catch { /* ignore */ } };

export function routineCfg(cfg = null) {
  const raw = (cfg && cfg.bilibili && cfg.bilibili.routine) || {};
  return {
    enabled: raw.enabled !== false,
    interval_minutes: Number(raw.interval_minutes) || 60,
    keywords: Array.isArray(raw.keywords) && raw.keywords.length ? raw.keywords : DEFAULT_KEYWORDS,
    owner_mid: Number((cfg && cfg.bilibili && cfg.bilibili.owner_mid) || 0),
    report_to_bridge: raw.report_to_bridge !== false,
  };
}

/**
 * 定时刷一轮。**睡着时直接返回**（爸爸明确要求：她睡觉的时候不能刷视频）。
 * @param {object} cfg
 * @param {{asleep?:boolean, awake?:boolean, active?:boolean, at?:number}} o
 */
export async function tickBiliRoutine(cfg, { asleep = false, active = true, at = Date.now() } = {}) {
  const c = routineCfg(cfg);
  if (!c.enabled) return { skipped: 'disabled' };
  if (asleep) return { skipped: 'asleep' };          // ⬅ 爸爸的硬要求
  if (!active) return { skipped: 'not-active' };
  const st = load();
  const gapMs = c.interval_minutes * 60000;
  if (st.lastAt && at - st.lastAt < gapMs) return { skipped: 'gap', nextInMin: Math.round((gapMs - (at - st.lastAt)) / 60000) };

  // ① 先看爸爸的号有没有新视频
  let picked = null;
  let where = '';
  if (c.owner_mid) {
    const up = await biliUpVideos({ mid: c.owner_mid, limit: 5 });
    if (up.ok && up.items.length) {
      const seen = new Set(st.seenBvids || []);
      const fresh = up.items.find((v) => !seen.has(v.bvid));
      if (fresh) { picked = { bvid: fresh.bvid, title: fresh.title, from: '爸爸的号' }; where = '爸爸'; }
    }
  }
  // ② 没有就自己按关键词刷
  if (!picked) {
    const kw = c.keywords[Math.floor(Math.random() * c.keywords.length)];
    const scan = await biliScan({ keywords: [kw], limit: 3 });
    if (scan.ok && scan.items.length) {
      const seen = new Set(st.seenBvids || []);
      const fresh = scan.items.find((v) => !seen.has(v.bvid)) || scan.items[0];
      picked = { bvid: fresh.bvid, title: fresh.title, from: `刷「${kw}」` };
      where = kw;
    }
  }
  if (!picked) { save({ ...st, lastAt: at }); return { skipped: 'nothing-found' }; }

  // ③ 真看她挑的那条（读简介 + 热评，等于"看了"）
  const v = await biliVideo(picked.bvid, { comments: 4 });
  const diaryLine = `- ${new Date(at).toLocaleString('zh-CN', { hour12: false })} 在 B 站看了《${picked.title}》（${picked.from}）`
    + (v.ok ? `：${v.desc ? '简介说' + v.desc.slice(0, 40) : '没写简介'}${v.hotComments.length ? `；热评里有「${v.hotComments[0].text.slice(0, 30)}」` : ''}` : '（没读出来）');
  try {
    mkdirSync(DIARY_DIR, { recursive: true });
    appendFileSync(join(DIARY_DIR, 'bili_diary.md'), diaryLine + '\n', 'utf8');
  } catch { /* ignore */ }

  const seen = [...(st.seenBvids || []), picked.bvid].slice(-120);

  // 📌 2026-10-22 爸爸：「结合一下吧」——用接口"看"视频是不会进 B 站观看历史的（历史靠播放器上报），
  //   所以这里补一个**留痕动作**：看完就收藏到小号的收藏夹。这样爸爸在小号「收藏夹」里
  //   能直接看到她看过哪些、什么时候看的（收藏接口会写 fav_time）。失败不影响主流程。
  let faved = false;
  try {
    const aid = v.ok && v.aid ? v.aid : 0;
    if (aid) {
      const r = await biliFav({ aid, add: true });
      faved = !!(r && r.sent);
    }
  } catch { /* 收藏失败不写日记以外的东西 */ }

  const finalLine = diaryLine + (faved ? '　（已收藏，爸爸在收藏夹能看到）' : '　（这次没收藏成）');
  try { appendFileSync(join(DIARY_DIR, 'bili_diary.md'), finalLine + '\n', 'utf8'); } catch { /* ignore */ }
  save({ lastAt: at, lastBvid: picked.bvid, lastTitle: picked.title, seenBvids: seen, lastFaved: faved });
  return { ok: true, bvid: picked.bvid, title: picked.title, from: picked.from, desc: v.ok ? v.desc : '', diaryLine: finalLine, faved };
}
