// 📢 群发：把同一句话发到她**在的所有允许群**
// ─────────────────────────────────────────────────────────────────────────────
// 2026-09-29 爸爸在控制台对话页说「去所有群聊里说早上好」，她只能回"我做不到"——
// 因为原来只有"往当前这个群发"的 qq_send：她在控制台通道里没有"当前群"，
// 也没有"发到所有群"这个能力。这里补上：
//   · 只发 config.groups 里 allowed=true 的群（未允许的群一个字都不发）
//   · **按拟人节奏**一个个发（默认每群间隔 1.5~3.5 秒，指数可配），不是一瞬间轰炸
//   · 每群单独报成功/失败（把 NapCat 的返回带上），失败不中断后面的群
//   · 结果写面板日志；调用方（agent/指令）再把摘要回给爸爸
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { log, logErr } from './utils.js';
import { appendPanelLog } from './panel.js';

export const BROADCAST_DEFAULTS = {
  min_gap_ms: 1500,     // 两个群之间最少等多久
  max_gap_ms: 3500,     // 最多等多久（随机，别像机器人定时发）
  max_groups: 20,       // 一次最多发几个群（保护）
  allow_unallowed: false, // 未允许的群默认绝不发
  same_text_gap_min: 10,  // 📢 同一句话 10 分钟内不许再群发一遍（防"指令被重放 → 群里刷屏"）
};

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
let bcStateFileOverride = null;
export function setBroadcastStateFile(p) { bcStateFileOverride = p || null; }
function stateFile() { return bcStateFileOverride || join(ROOT, 'data', 'broadcast_state.json'); }
function readState() {
  try { return JSON.parse(readFileSync(stateFile(), 'utf8').replace(/^\uFEFF/, '')) || {}; } catch { return {}; }
}
function writeState(st) {
  try { mkdirSync(dirname(stateFile()), { recursive: true }); writeFileSync(stateFile(), JSON.stringify(st), 'utf8'); } catch { /* ignore */ }
}
/** 归一化：数字/空白/标点不参与比较（"早上好呀～" 和 "早上好呀" 算同一句） */
const normTextKey = (s) => String(s || '').replace(/[\d\s\p{P}]/gu, '').slice(0, 40);

/** 允许群发的群列表：config.groups 里 allowed=true 的（可按参数排除/限定） */
export function broadcastTargets(cfg = null, { exclude = [], only = [] } = {}) {
  const c = cfg || loadConfig();
  const bc = { ...BROADCAST_DEFAULTS, ...(c.broadcast || {}) };
  const ex = new Set((exclude || []).map(String));
  const on = new Set((only || []).map(String));
  const out = [];
  for (const [gid, g] of Object.entries(c.groups || {})) {
    if (!g || (g.allowed !== true && bc.allow_unallowed !== true)) continue;
    if (ex.has(String(gid))) continue;
    if (on.size && !on.has(String(gid))) continue;
    out.push({ gid: String(gid), name: g.name || '' });
  }
  return out.slice(0, Math.max(1, Number(bc.max_groups) || BROADCAST_DEFAULTS.max_groups));
}

const rand = (a, b) => a + Math.floor(Math.random() * Math.max(1, b - a));

/**
 * 群发一句话。
 * @param {object} bot AvatarBot（要有 safeGroupSay）
 * @param {{text:string, exclude?:string[], only?:string[], why?:string, dryRun?:boolean, sleep?:Function}} opts
 * @returns {Promise<{ok:boolean, text:string, sent:Array<{gid:string,name:string,ok:boolean,mid:string,error:string}>, skipped:number}>}
 */
export async function broadcastToGroups(bot, opts = {}) {
  const cfg = loadConfig();
  const bc = { ...BROADCAST_DEFAULTS, ...(cfg.broadcast || {}) };
  const text = String(opts.text || '').trim();
  if (!text) return { ok: false, text: '内容为空，没发出去', sent: [], skipped: 0 };
  const targets = broadcastTargets(cfg, { exclude: opts.exclude, only: opts.only });
  if (!targets.length) {
    return { ok: false, text: '一个可以发的群都没有（config.groups 里没有 allowed=true 的群）', sent: [], skipped: 0 };
  }
  const wait = typeof opts.sleep === 'function' ? opts.sleep : (ms) => new Promise((r) => setTimeout(r, ms));
  // 🛡 同一句话的冷却（2026-10-01 真事故：指令被重放 → 她往几个群连发了上百条"早上好"）
  //    默认 10 分钟内同一句话只群发一次；每条群消息也按群记账（同一群同一句 10 分钟内不重发）。
  const gapMs = Math.max(0, Number(bc.same_text_gap_min ?? BROADCAST_DEFAULTS.same_text_gap_min) * 60000);
  const now = Number(opts.now) || Date.now();
  const key = normTextKey(text);
  const st = readState();
  st.byText = st.byText || {};
  st.byGroup = st.byGroup || {};
  if (gapMs > 0 && key && Number(st.byText[key]) && now - Number(st.byText[key]) < gapMs) {
    const mins = Math.ceil((gapMs - (now - Number(st.byText[key]))) / 60000);
    const why = `这句话 ${Math.round((now - Number(st.byText[key])) / 60000)} 分钟前刚群发过（同一句话 ${Math.round(gapMs / 60000)} 分钟内不重复发），还要再发就等 ${mins} 分钟，或者换一句话。`;
    appendPanelLog(`📢 群发被冷却拦下：「${text.slice(0, 30)}」（${why}）`);
    return { ok: false, text: `（没发）${why}`, sent: [], skipped: targets.length, cooled: true };
  }
  const sent = [];
  appendPanelLog(`📢 群发开始（${opts.why || '主人要求'}）：${targets.length} 个群 ←「${text.slice(0, 40)}」`);
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    // 同一个群、同一句话、冷却期内 → 跳过（防重放刷屏）
    if (gapMs > 0 && key && Number(st.byGroup[`${t.gid}|${key}`]) && now - Number(st.byGroup[`${t.gid}|${key}`]) < gapMs) {
      sent.push({ ...t, ok: false, mid: '', error: '同一句话刚发过（冷却中，跳过）' });
      continue;
    }
    if (opts.dryRun) { sent.push({ ...t, ok: true, mid: 'dry-run', error: '' }); continue; }
    try {
      const mid = await bot.safeGroupSay(t.gid, text, { path: 'broadcast', toMaster: true });
      if (mid) { sent.push({ ...t, ok: true, mid: String(mid), error: '' }); log(`[群发] ${t.gid} ✔ ${mid}`); }
      else { sent.push({ ...t, ok: false, mid: '', error: '接口没返回 message_id' }); logErr(`[群发] ${t.gid} 没拿到 message_id`); }
    } catch (e) {
      sent.push({ ...t, ok: false, mid: '', error: e.message });
      logErr(`[群发] ${t.gid} 失败: ${e.message}`);
    }
    if (i < targets.length - 1) {
      const gap = rand(Number(bc.min_gap_ms) || 1500, Number(bc.max_gap_ms) || 3500);
      await wait(gap);
    }
  }
  const okN = sent.filter((x) => x.ok).length;
  const badN = sent.length - okN;
  // 记账：同一句话的整体时间 + 每个群各自的时间（供下次冷却判断）
  if (!opts.dryRun) {
    if (okN > 0 && key) {
      st.byText[key] = now;
      for (const s of sent) if (s.ok) st.byGroup[`${s.gid}|${key}`] = now;
      // 清掉很老的记账（保留最近 3 天）
      const cut = now - 3 * 86400000;
      for (const k of Object.keys(st.byText)) if (Number(st.byText[k]) < cut) delete st.byText[k];
      for (const k of Object.keys(st.byGroup)) if (Number(st.byGroup[k]) < cut) delete st.byGroup[k];
      writeState(st);
    }
  }
  appendPanelLog(`📢 群发完成：成功 ${okN} / 失败 ${badN}${badN ? `（失败：${sent.filter((x) => !x.ok).map((x) => x.gid + ':' + x.error).join('；').slice(0, 200)}）` : ''}`);
  return { ok: badN === 0, text, sent, skipped: 0 };
}

/** 把群发结果整理成一段人话（回给爸爸/当成工具返回值） */
export function broadcastSummary(r) {
  if (!r || !r.sent || !r.sent.length) return r?.text || '（没有可发的群）';
  const ok = r.sent.filter((x) => x.ok);
  const bad = r.sent.filter((x) => !x.ok);
  const lines = [`📢 群发「${String(r.text).slice(0, 30)}」：成功 ${ok.length} 个群${bad.length ? `，失败 ${bad.length} 个` : ''}`];
  for (const s of ok) lines.push(`  ✔ ${s.gid}${s.name ? `（${s.name}）` : ''} ${s.mid && s.mid !== 'dry-run' ? `message_id=${s.mid}` : ''}`);
  for (const s of bad) lines.push(`  ✘ ${s.gid}${s.name ? `（${s.name}）` : ''}：${s.error}`);
  lines.push('（只发到"允许群"，未允许的群一个都没发；每群之间按拟人节奏隔开了几秒）');
  return lines.join('\n');
}
