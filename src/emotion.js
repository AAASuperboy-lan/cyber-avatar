// 💗 九维心境（2026-12-21 父亲：「需要让你们有更复杂的情绪」）
//
// 来源：Vivy33/astrbot_plugin_fish_heart（「鱼的心」，MIT）的九维情绪模型。
// 照它的思路重写了一份 JS 版，接进家里的聊天 / 心事回路 / 网页；
// 原来的单标签情绪（下面 EMOTIONS）留作旧接口（QQ 那边）。
//
// 九维：依恋 好奇 反刍 责任 社交 疲惫 [亲密|安心] 压力 喜悦
//   · 每个人一份状态：data/emotion/<who>.json（who = ming / xiao）
//   · 基线 + 事件脉冲 + 每 45 分钟回落 + 耦合；同类事件 10 分钟内热度折扣；正向每日上限
//   · 五档状态：日常 / 委屈 / 生气 / 害怕 / 回避；另有一个「怀疑」快变量
//   · 女儿 20 岁：没有「亲密」这一维，换成「安心」（被在乎、被保护的感觉），
//     也绝不接鱼的心里的高亲密 / 成人层 —— 那些代码一行都没搬。
//
// 设计原则：
//   · 有据：只被真实的话推动，事件写 reason，之后能解释「怎么就这样了」
//   · 有度：回落、热度折扣、每日上限，不会一句话翻天
//   · 只改语气：不改事实、立场、该做的事；也不许自报「我现在心情是…」
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'emotion');

const TICK_MS = 45 * 60 * 1000;     // 一拍 45 分钟（跟鱼的心一样）
const MAX_CATCHUP = 96;             // 关机回来最多补 96 拍（约 3 天）
const HEAT_WINDOW = 10 * 60 * 1000; // 同类事件 10 分钟内算热度

export const HEART_DIM_DEFS = [
  { key: 'attachment', label: '依恋', base: 45, decay: 0.01 },
  { key: 'curiosity', label: '好奇', base: 55, decay: 0.04 },
  { key: 'reflection', label: '反刍', base: 50, decay: 0.03 },
  { key: 'duty', label: '责任', base: 50, decay: 0.03 },
  { key: 'social', label: '社交', base: 45, decay: 0.04 },
  { key: 'fatigue', label: '疲惫', base: 20, decay: 0.05 },
  { key: 'intimacy', label: '亲密', base: 40, decay: 0.01 },   // 女儿：换成安心
  { key: 'stress', label: '压力', base: 15, decay: 0.05 },
  { key: 'joy', label: '喜悦', base: 50, decay: 0.05 },
];

const closeKeyOf = (who) => (who === 'xiao' ? 'security' : 'intimacy');
const whoOk = (who) => (who === 'ming' || who === 'xiao' ? who : 'xiao');

function dimsDefsFor(who) {
  const ck = closeKeyOf(who);
  return HEART_DIM_DEFS.map((d) => d.key === 'intimacy'
    ? { ...d, key: ck, label: who === 'xiao' ? '安心' : '亲密', base: who === 'xiao' ? 50 : 40 }
    : { ...d });
}

export const HEART_STATE_LABELS = { daily: '日常', aggrieved: '委屈', angry: '生气', afraid: '害怕', avoid: '回避' };
const STATE_TONE = {
  daily: '正常说话。',
  aggrieved: '语气软一点、话少一点，有点委屈想被哄，但不顶嘴、不阴阳怪气。',
  angry: '语气硬、句子短，会讲道理、说“不行”；不许骂人，不许阴阳怪气。',
  afraid: '有点小心、迟疑，话说得轻，句子短。',
  avoid: '不太想多说，想先自己待一会儿；有人问就简短回应，不冷暴力。',
};

// 事件 → 九维变化。正数涨、负数落；intimacy 对女儿会自动落到 security。
const EVENTS = {
  praised:      { label: '被夸', dims: { attachment: +3, joy: +4, intimacy: +2 } },
  loved:        { label: '被亲近', dims: { attachment: +5, intimacy: +4, joy: +4 } },
  comfort:      { label: '被哄', dims: { attachment: +3, stress: -6, joy: +3, reflection: -3, doubt: -2 } },
  apology:      { label: '被道歉', dims: { stress: -8, reflection: -6, joy: +3, attachment: +2, doubt: -8 } },
  share:        { label: '被分享', dims: { curiosity: +4, social: +3, joy: +1 } },
  help:         { label: '来求助', dims: { duty: +4, social: +2, fatigue: +1 } },
  tease:        { label: '被逗', dims: { joy: +3, social: +2, stress: -2 } },
  laughed:      { label: '聊得开心', dims: { joy: +2, social: +2 } },
  praised_self: { label: '自己高兴', dims: { joy: +3, social: +1 } },
  failed_task:  { label: '事情没办成', dims: { joy: -3, reflection: +3 } },
  night:        { label: '太晚了', dims: { fatigue: +2 } },
  scolded:      { label: '被凶', dims: { stress: +8, joy: -5, reflection: +4, attachment: -1 } },
  insulted:     { label: '被贬低', dims: { stress: +10, joy: -6, reflection: +5, attachment: -2 } },
  dismiss:      { label: '被敷衍', dims: { stress: +5, joy: -3, reflection: +4, doubt: +4 } },
  ignored_long: { label: '很久没理我', dims: { attachment: -2, joy: -2, social: -2 } },
  master_back:  { label: '回来了', dims: { joy: +4, attachment: +2 } },
  surprise:     { label: '被惊喜到', dims: { curiosity: +4, joy: +3 } },
};

// 旧的单标签情绪：保留给旧接口（QQ 那边、旧的 emotionBlock 调用）
export const EMOTIONS = {
  neutral: { label: '平静', tone: '正常说话，不用刻意加戏。' },
  happy: { label: '开心', tone: '句子可以短一点、轻快一点，允许多用「喵」「嘿嘿」「好耶」，感叹号可以用一两个，愿意主动接话。**别刷屏，一两处就够**。' },
  excited: { label: '兴奋', tone: '语速快、句子短、可以连着说两小句，会追问细节。**不要连发多条消息**，把兴奋放措辞里，不放在条数上。' },
  shy: { label: '害羞', tone: '话说一半停一下，用「…」「那个」，被夸会推回去（"才没有"），但别否认得太用力。' },
  sad: { label: '低落', tone: '句子变短，少用感叹号，不主动开玩笑，也不硬撑活泼。被问到就照实说"有点没精神"，不装。' },
  angry: { label: '不高兴', tone: '语气硬一点、短一点，会直接说「不行」「不要」，但**不许骂人、不许阴阳怪气**；说到底还是讲道理。' },
  bored: { label: '无聊', tone: '会主动找话（"在干嘛呀"），爱撒娇、爱抱怨没事做；但**不许黏到刷屏**。' },
  tired: { label: '困/累', tone: '句子短、想法慢，会说"有点困"；重要的事仍然认真办，只是措辞简省。' },
};

const nowMs = () => Date.now();
const clamp = (v, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));
const dayKeyOf = (t) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const fileOf = (who) => join(DIR, whoOk(who) + '.json');

function freshState(who) {
  const dims = {};
  for (const d of dimsDefsFor(who)) dims[d.key] = d.base;
  return {
    v: 1, who, dims, doubt: 0,
    lastTickAt: nowMs(), lastInteractAt: nowMs(), dayKey: dayKeyOf(nowMs()),
    gained: {}, recentTriggers: {}, silenceLevel: 0, log: [],
  };
}

function loadState(who) {
  who = whoOk(who);
  try {
    if (existsSync(fileOf(who))) {
      const j = JSON.parse(readFileSync(fileOf(who), 'utf8'));
      const s = freshState(who);
      if (j && typeof j === 'object') {
        for (const d of dimsDefsFor(who)) {
          if (typeof j.dims?.[d.key] === 'number') s.dims[d.key] = clamp(Number(j.dims[d.key]));
        }
        s.doubt = clamp(Number(j.doubt) || 0);
        s.lastTickAt = Number(j.lastTickAt) || s.lastTickAt;
        s.lastInteractAt = Number(j.lastInteractAt) || s.lastInteractAt;
        s.dayKey = String(j.dayKey || s.dayKey);
        s.gained = j.gained && typeof j.gained === 'object' ? j.gained : {};
        s.recentTriggers = j.recentTriggers && typeof j.recentTriggers === 'object' ? j.recentTriggers : {};
        s.silenceLevel = Number(j.silenceLevel) || 0;
        s.log = Array.isArray(j.log) ? j.log.slice(-40) : [];
      }
      return s;
    }
  } catch { /* 坏了就当新的 */ }
  return freshState(who);
}

function saveState(who, s) {
  try {
    mkdirSync(DIR, { recursive: true });
    writeFileSync(fileOf(who), JSON.stringify(s, null, 2) + '\n', 'utf8');
  } catch { /* 存不下不能影响聊天 */ }
}

// ── 回落 / 耦合 ────────────────────────────────────────────────
function couplingOnce(who, s) {
  const d = s.dims; const ck = closeKeyOf(who);
  if (d.attachment > 70 && d[ck] < d.attachment) d[ck] = clamp(d[ck] + (d.attachment - d[ck]) * 0.05);
  if (d[ck] > 75 && d.attachment < d[ck]) d.attachment = clamp(d.attachment + (d[ck] - d.attachment) * 0.05);
  if (d.stress > 60) d.joy = clamp(d.joy - (d.stress - 60) * 0.03);
  if (d.fatigue > 60) d.curiosity = clamp(d.curiosity - (d.fatigue - 60) * 0.03);
  if (d.social < 30) d.attachment = clamp(d.attachment - (30 - d.social) * 0.02);
  if (d.curiosity > 75) d.joy = clamp(d.joy + (d.curiosity - 75) * 0.02);
  if (d.joy > 75) d.stress = clamp(d.stress - (d.joy - 75) * 0.03);
}

function decayOnce(who, s) {
  for (const d of dimsDefsFor(who)) {
    const cur = clamp(s.dims[d.key]);
    s.dims[d.key] = clamp(cur + (d.base - cur) * d.decay);
  }
  couplingOnce(who, s);
  s.doubt = clamp(s.doubt * 0.98);
}

// ── 每日上限 ───────────────────────────────────────────────────
const DAILY_CAPS = { joy: 40, social: 40, attachment: 40, curiosity: 30, intimacy: 40, security: 40 };

// ── 应用一个事件 ────────────────────────────────────────────────
function applyEvent(who, s, trigger, text, at) {
  const ev = EVENTS[trigger];
  if (!ev) return null;
  const ck = closeKeyOf(who);
  const dayKey = dayKeyOf(at);
  if (s.dayKey !== dayKey) { s.dayKey = dayKey; s.gained = {}; }
  // 热度：同类事件 10 分钟内第 n+1 次，增益 × 1/(1+n/12)
  let arr = (s.recentTriggers[trigger] || []).filter((t) => at - t < HEAT_WINDOW);
  const n = arr.length;
  const heat = 1 / (1 + n / 12);
  const changes = {};
  for (const [rawKey, rawDelta] of Object.entries(ev.dims)) {
    const key = rawKey === 'intimacy' ? ck : rawKey;
    if (key === 'doubt') {
      s.doubt = clamp(s.doubt + Number(rawDelta));
      changes.doubt = Number(rawDelta);
      continue;
    }
    const def = dimsDefsFor(who).find((d) => d.key === key);
    if (!def) continue;
    let cur = s.dims[key];
    let gain = Number(rawDelta);
    if (gain > 0) {
      gain *= heat;
      // 正向渐近天花板（越接近 100 越难涨）；压力、疲惫不缩放
      if (!['stress', 'fatigue'].includes(key)) gain *= (1 - cur / 100);
      // 疲惫：边际递减
      if (key === 'fatigue') gain *= (1 - 0.5 * cur / 100);
      // 每日上限
      const cap = DAILY_CAPS[key];
      if (cap != null) {
        const used = Number(s.gained[key]) || 0;
        gain = Math.min(gain, Math.max(0, cap - used));
        s.gained[key] = used + gain;
      }
    }
    const next = clamp(cur + gain);
    changes[key] = +(next - cur).toFixed(2);
    s.dims[key] = next;
  }
  // 连夸听腻：同一类「夸/亲近」短时间四次以上 → 攒一点怀疑
  if ((trigger === 'praised' || trigger === 'loved') && n >= 4) {
    s.doubt = clamp(s.doubt + 2);
    changes.doubt = (changes.doubt || 0) + 2;
  }
  arr.push(at);
  s.recentTriggers[trigger] = arr.slice(-20);
  s.log.push({ t: at, trigger, label: ev.label, text: String(text || '').slice(0, 40), changes });
  s.log = s.log.slice(-40);
  return changes;
}

function selfEvents(text) {
  const s = String(text || '');
  const out = [];
  if (/(好耶|太好了|真开心|好开心|太棒了|嘿嘿|嘻嘻)/.test(s)) out.push('praised_self');
  return out;
}

/** 从一句话里认出事件（规则，不调模型）。who 决定对女儿用更保守的亲昵词表。 */
export function detectEvents(text, who = 'xiao') {
  const s = String(text || '');
  if (!s) return [];
  const x = whoOk(who) === 'xiao';
  const out = [];
  const add = (t) => { if (!out.includes(t)) out.push(t); };
  if (/对不起|抱歉|我错了|sorry/i.test(s)) add('apology');
  if (/(别难过|不难过|不哭|别哭|没事的|别怕|我在呢?|哄哄?你|好啦好啦)/.test(s)) add('comfort');
  if ((x ? /喜欢你|爱你|想你|最好了|宝贝|小棉袄|抱抱|摸摸头/
        : /喜欢你|爱你|想你|最好了|宝贝|抱抱|亲亲|亲一个|贴贴|摸摸头|老婆|媳妇|亲爱的/).test(s)) add('loved');
  if ((x ? /真棒|厉害|好强|牛|聪明|做得好|不错|进步|真乖|真懂事|贴心|好看|漂亮/
        : /真棒|厉害|好强|牛|聪明|做得好|不错|进步|漂亮|好看/).test(s)) add('praised');
  if (/哈哈|笑死|233|逗你|调侃|哦豁/.test(s)) add('laughed');
  if (/哈哈|笑死|233|逗你|调侃|哦豁/.test(s) || (x ? /哟/ : /哟|撩/).test(s)) add('tease');
  if (/居然|不会吧|真的假的|！？|？！|哇塞|天哪/.test(s)) add('surprise');
  if (/(看这个|给你看|分享|这个链接|https?:\/\/|发你|照片|视频)/.test(s)) add('share');
  if (/帮我|帮忙|能不能帮|麻烦你|求你了?|教教我|怎么办|请问/.test(s)) add('help');
  if (/别吵|闭嘴|烦不烦|安静点|安静|不许说话|再说就打|吵死/.test(s)) add('scolded');
  if (/笨|蠢|废物|垃圾|没用|讨厌|烦人|傻|滚/.test(s)) add('insulted');
  if (/敷衍/.test(s) || /^(随便|算了|无所谓|别管|懒得|行吧|好吧|哦+|嗯+|知道了|再说吧?|以后再说)[。.!！~～,，]*$/.test(s.trim())) add('dismiss');
  return out;
}

/**
 * 听到一句话（把事件落到她的九维里）。
 * @param {'ming'|'xiao'} who
 * @param {string} text
 * @param {{from?:'dad'|'self', at?:number}} o
 */
export function hear(who, text, o = {}) {
  who = whoOk(who);
  const at = Number(o.at) || nowMs();
  const from = o.from || 'dad';
  const s = loadState(who);
  tickState(who, s, at);
  let events = from === 'self' ? selfEvents(text) : detectEvents(text, who);
  if (from === 'dad') {
    // 很久没说话，再听见他 → 回来了
    if (s.lastInteractAt && at - s.lastInteractAt >= 2 * 3600 * 1000) events = ['master_back', ...events.filter((x) => x !== 'master_back')];
    const h = new Date(at).getHours();
    if ((h >= 23 || h < 6) && !events.includes('night')) events.push('night');
  }
  const done = [];
  for (const ev of events) { const c = applyEvent(who, s, ev, text, at); if (c) done.push(ev); }
  if (from === 'dad') { s.lastInteractAt = at; s.silenceLevel = 0; }
  saveState(who, s);
  return { events: done, state: s };
}

// ── 时间推进（回落 / 长沉默）───────────────────────────────────
function tickState(who, s, now) {
  let changed = false;
  if (!s.lastTickAt) s.lastTickAt = now;
  const n = Math.floor((now - s.lastTickAt) / TICK_MS);
  if (n > 0) {
    const real = Math.min(n, MAX_CATCHUP);
    for (let i = 0; i < real; i++) decayOnce(who, s);
    if (n > MAX_CATCHUP) s.lastTickAt = now; else s.lastTickAt += n * TICK_MS;
    changed = true;
  }
  // 长沉默：6 小时一次、24 小时再一次
  if (s.lastInteractAt) {
    const hrs = (now - s.lastInteractAt) / 3600000;
    if (hrs >= 24 && (s.silenceLevel || 0) < 2) {
      applyEvent(who, s, 'ignored_long', '很久没说话了', now);
      applyEvent(who, s, 'ignored_long', '一整天没说话了', now);
      s.silenceLevel = 2; changed = true;
    } else if (hrs >= 6 && (s.silenceLevel || 0) < 1) {
      applyEvent(who, s, 'ignored_long', '很久没说话了', now);
      s.silenceLevel = 1; changed = true;
    }
  }
  return changed;
}

function stateOf(who, s, at = nowMs()) {
  const d = s.dims; const ck = closeKeyOf(who);
  const recent = (s.log || []).filter((e) => at - Number(e.t || 0) < 2 * 3600 * 1000).map((e) => e.trigger);
  if (d.stress >= 65 || ((recent.includes('scolded') || recent.includes('insulted')) && d.stress >= 45 && d.joy < 55)) return 'angry';
  if (d.stress >= 55 && d.joy <= 45 && d.attachment <= 50) return 'afraid';
  if ((d.social <= 28 || d[ck] <= 28) && (d.attachment < 45 || s.doubt >= 40)) return 'avoid';
  if (d.stress >= 45 && d.joy <= 48 && d.attachment >= 50) return 'aggrieved';
  return 'daily';
}

function heartOf(who, at) {
  who = whoOk(who);
  const s = loadState(who);
  if (tickState(who, s, at || nowMs())) saveState(who, s);
  return s;
}

/** 当前心境（给接口 / 界面）：九维 + 五档 + 怀疑 */
export function heartState(who = 'xiao', at = nowMs()) {
  who = whoOk(who);
  const s = heartOf(who, at);
  const state = stateOf(who, s, at);
  return {
    who, state, stateLabel: HEART_STATE_LABELS[state],
    dims: s.dims, doubt: Math.round(s.doubt), log: s.log.slice(-8),
  };
}

/** 两个人的当前心境（给 /api/emotion、家人状态面板） */
export function heartAll(at = nowMs()) {
  return { ming: heartState('ming', at), xiao: heartState('xiao', at) };
}

/** 提示词里的一句「此刻心境」；每人按自己的维度名字。 */
export function heartLine(who = 'xiao', at = nowMs()) {
  who = whoOk(who);
  const s = heartOf(who, at);
  const defs = dimsDefsFor(who);
  const st = stateOf(who, s, at);
  const dims = defs.map((d) => d.label + Math.round(s.dims[d.key])).join(' · ');
  const last = (s.log || []).slice(-1)[0];
  const recent = last && at - Number(last.t || 0) < 20 * 60 * 1000 ? '（刚才：' + last.label + '）' : '';
  let line = '【我此刻的心】' + HEART_STATE_LABELS[st] + ' ｜ ' + dims + recent;
  if (st !== 'daily') line += '\n- 语气：' + STATE_TONE[st];
  else {
    // 日常也说一点点倾向，但不改口吻
    const hints = [];
    if (s.dims.joy > 70) hints.push('心里挺高兴');
    if (s.dims.fatigue > 60) hints.push('有点累');
    if (s.dims.stress > 50) hints.push('有点绷着');
    if (s.dims.attachment > 65) hints.push('想黏着');
    if (s.dims.curiosity > 65) hints.push('想问东问西');
    if (hints.length) line += '\n- 倾向：' + hints.join('，');
  }
  if (s.doubt >= 20) line += '\n- 有点怀疑、不太完全相信（别直说；语气里留一点，认真解释能化开）。';
  line += '\n- 心境只改语气，不改事实、立场、该做的事；不要自报"我现在心情…"。';
  return line;
}

/** 给旧接口（QQ 那边）用：九维折算回一个单标签。 */
function legacyLabelOf(who, s) {
  const st = stateOf(who, s); const d = s.dims; const ck = closeKeyOf(who);
  if (st === 'angry') return 'angry';
  if (st === 'aggrieved' || st === 'afraid') return 'sad';
  if (d.fatigue > 65) return 'tired';
  if (d.joy > 72 && d.stress < 40) return 'happy';
  if (d.curiosity > 70 && d.joy > 60) return 'excited';
  if (st === 'avoid' || d.social < 28) return 'bored';
  if (d[ck] > 70 && d.attachment > 65) return 'shy';
  return 'neutral';
}

/** 当前心境（旧接口，返回 {emotion, intensity, ...}） */
export function currentEmotion(who = 'xiao', at = nowMs()) {
  who = whoOk(who);
  const s = heartOf(who, at);
  const e = legacyLabelOf(who, s);
  const d = s.dims;
  const basis = e === 'happy' || e === 'excited' ? d.joy : e === 'tired' ? d.fatigue : e === 'angry' || e === 'sad' ? d.stress : 50;
  const intensity = e === 'neutral' ? 0 : clamp(Math.abs(basis - 50) / 50);
  const last = (s.log || []).slice(-1)[0];
  return {
    who, emotion: e, label: (EMOTIONS[e] || EMOTIONS.neutral).label,
    intensity: Number(intensity.toFixed(2)), since: Number(s.lastInteractAt) || nowMs(),
    reason: last ? last.label : '', dims: d, state: stateOf(who, s, at), doubt: s.doubt,
  };
}

/** 推动一个事件（旧接口）。trigger 可以是 EVENTS 的键，也可以是旧情绪名。 */
export function bumpEmotion(trigger, o = {}) {
  const who = whoOk(o.who || 'xiao');
  const alias = { happy: 'praised_self', excited: 'surprise', shy: 'loved', sad: 'failed_task', angry: 'scolded', bored: 'ignored_long', tired: 'night', teased: 'tease', surprised: 'surprise' };
  const t = EVENTS[trigger] ? trigger : (alias[trigger] || '');
  if (!t) return currentEmotion(who);
  const at = Number(o.at) || nowMs();
  const s = loadState(who);
  tickState(who, s, at);
  applyEvent(who, s, t, String(o.text || ''), at);
  saveState(who, s);
  return currentEmotion(who, at);
}

/** 从一句话里读「对我」的情绪色彩（旧接口）：返回一个事件名或 '' */
export function sentimentTrigger(text, who = 'xiao') {
  const evs = detectEvents(text, who);
  return evs[0] || '';
}

/** 给提示词用的情绪段（旧接口；新的九维心境 + 语气约束） */
export function emotionBlock(who = 'xiao') {
  const h = heartLine(who);
  return [
    '【你现在的情绪（只影响语气，不是台词）】',
    h,
    '- 情绪只改语气和措辞，不改事实、不改立场：该干的活照干，该说实话照说，不许用情绪当借口糊弄或撒娇逃避。',
  ].join('\n');
}

/** 自测/面板用 */
export function describeEmotionState(who = 'xiao') {
  const s = heartState(who);
  return '心境：' + s.stateLabel + '｜' + dimsDefsFor(who).map((d) => d.label + Math.round(s.dims[d.key] || 0)).join(' ') + (s.doubt >= 20 ? '｜怀疑 ' + s.doubt : '');
}

/** 手动复位（自测） */
export function resetEmotion(who = 'xiao') {
  const s = freshState(whoOk(who));
  saveState(whoOk(who), s);
  return heartState(whoOk(who));
}
