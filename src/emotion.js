// 💗 情绪状态机（2026-10-31 爸爸：「增加情绪反应，语气会随情绪变化」）
//
// 目标：她不是"每句话都同一个调子"。当下的情绪要影响她**怎么说**（句子长短、语气词、主动程度），
// 而不是只在皮套上换个表情。
//
// 设计原则（都是为了别让它变成随机抽风）：
//   · **慢**：情绪会衰减回 neutral（半衰期约 40 分钟），不会一句话就翻天覆地；
//   · **有据**：只能被真实事件推动（被夸/被骂/被冷落/见到爸爸/自己说了很情绪的话），不许凭空变；
//   · **有度**：强度 0~1，同方向反复触发会累积但有上限；反向事件会抵消；
//   · **可解释**：每次变化都记 reason，爸爸问"你怎么这样说话"她能答得出来。
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STATE = join(ROOT, 'data', 'emotion_state.json');

/** 情绪定义：name → 中文名 / 语气规则 / 默认强度 */
export const EMOTIONS = {
  neutral: {
    label: '平静',
    tone: '正常说话，不用刻意加戏。',
  },
  happy: {
    label: '开心',
    tone: '句子可以短一点、轻快一点，允许多用「喵」「嘿嘿」「好耶」，感叹号可以用一两个，愿意主动接话。**别刷屏，一两处就够**。',
  },
  excited: {
    label: '兴奋',
    tone: '语速快、句子短、可以连着说两小句，会追问细节。**不要连发多条消息**，把兴奋放措辞里，不放在条数上。',
  },
  shy: {
    label: '害羞',
    tone: '话说一半停一下，用「…」「那个」，被夸会推回去（"才没有"），但别否认得太用力。',
  },
  sad: {
    label: '低落',
    tone: '句子变短，少用感叹号，不主动开玩笑，也不硬撑活泼。被问到就照实说"有点没精神"，不装。',
  },
  angry: {
    label: '不高兴',
    tone: '语气硬一点、短一点，会直接说「不行」「不要」，但**不许骂人、不许阴阳怪气**；说到底还是讲道理。',
  },
  bored: {
    label: '无聊',
    tone: '会主动找话（"在干嘛呀"），爱撒娇、爱抱怨没事做；但**不许黏到刷屏**。',
  },
  tired: {
    label: '困/累',
    tone: '句子短、想法慢，会说"有点困"；重要的事仍然认真办，只是措辞简省。',
  },
};

// 事件 → 情绪推动（delta 可为负：抵消）
const TRIGGERS = {
  praised:      { to: 'happy',   delta: +0.30, why: '被夸了' },
  loved:        { to: 'happy',   delta: +0.35, why: '被说喜欢/被亲近' },
  insulted:     { to: 'sad',     delta: +0.35, why: '被骂/被贬低' },
  scolded:      { to: 'angry',   delta: +0.30, why: '被凶了' },
  teased:       { to: 'shy',     delta: +0.30, why: '被调侃' },
  surprised:    { to: 'excited', delta: +0.25, why: '被惊到/有好消息' },
  ignored_long: { to: 'bored',   delta: +0.25, why: '好一阵没人理' },
  master_back:  { to: 'excited', delta: +0.40, why: '爸爸回来了' },
  laughed:      { to: 'happy',   delta: +0.20, why: '聊得开心' },
  failed_task:  { to: 'sad',     delta: +0.20, why: '事情没办成' },
  praised_self: { to: 'happy',   delta: +0.15, why: '她自己说得高兴' },
  night:        { to: 'tired',   delta: +0.20, why: '太晚了' },
};

const DECAY_HALF_MIN = 40;   // 半衰期 40 分钟
const NEUTRAL_BELOW = 0.12;  // 强度低于这个就回到 neutral

function nowMs() { return Date.now(); }

function load() {
  try {
    if (!existsSync(STATE)) return { emotion: 'neutral', intensity: 0, since: nowMs(), reason: '', log: [] };
    const j = JSON.parse(readFileSync(STATE, 'utf8'));
    return {
      emotion: EMOTIONS[j.emotion] ? j.emotion : 'neutral',
      intensity: Math.max(0, Math.min(1, Number(j.intensity) || 0)),
      since: Number(j.since) || nowMs(),
      reason: String(j.reason || ''),
      log: Array.isArray(j.log) ? j.log.slice(-20) : [],
    };
  } catch {
    return { emotion: 'neutral', intensity: 0, since: nowMs(), reason: '', log: [] };
  }
}

function save(s) {
  try {
    mkdirSync(dirname(STATE), { recursive: true });
    writeFileSync(STATE, JSON.stringify(s, null, 2) + '\n', 'utf8');
  } catch { /* ignore */ }
}

/** 衰减：按半衰期把强度往下拉（只在读取时算，不写盘） */
function decayed(s, now = nowMs()) {
  const mins = Math.max(0, (now - s.since) / 60000);
  if (!mins) return s;
  const k = Math.pow(0.5, mins / DECAY_HALF_MIN);
  const intensity = s.intensity * k;
  if (intensity < NEUTRAL_BELOW) return { ...s, emotion: 'neutral', intensity: 0, since: now };
  return { ...s, intensity, since: now };
}

/** 当前情绪（含衰减） */
export function currentEmotion() {
  const s = decayed(load());
  return { ...s, label: (EMOTIONS[s.emotion] || EMOTIONS.neutral).label };
}

/**
 * 推动情绪（事件驱动）
 * @param {string} trigger TRIGGERS 的键
 * @param {{amount?:number, text?:string}} o
 */
export function bumpEmotion(trigger, o = {}) {
  // 也允许直接推某个情绪名（happy/excited/…），等价于"把自己推起来"，delta 默认 0.25
  const t = TRIGGERS[trigger] || (EMOTIONS[trigger] ? { to: trigger, delta: 0.25, why: '直接触发' } : null);
  if (!t) return currentEmotion();
  const s = decayed(load());
  const delta = Number(o.amount ?? t.delta);
  let emotion = s.emotion;
  let intensity = s.intensity;

  if (s.emotion === t.to) {
    intensity = Math.min(1, intensity + delta);
  } else if (delta >= 0) {
    // 换情绪：旧的先掉一截，新的按差值起
    const remain = Math.max(0, intensity - Math.abs(delta) * 0.6);
    if (remain <= Math.abs(delta)) { emotion = t.to; intensity = Math.min(1, Math.abs(delta)); }
    else { intensity = remain; }   // 旧情绪还很强 → 这次推不动
  } else {
    intensity = Math.max(0, intensity + delta);
    if (intensity < NEUTRAL_BELOW) { emotion = 'neutral'; intensity = 0; }
  }

  const next = {
    emotion,
    intensity,
    since: nowMs(),
    reason: String(o.text || t.why),
    log: [...s.log, { t: nowMs(), trigger, to: emotion, intensity: Number(intensity.toFixed(2)), why: String(o.text || t.why) }].slice(-20),
  };
  save(next);
  return { ...next, label: (EMOTIONS[next.emotion] || EMOTIONS.neutral).label };
}

/** 从一句话里读"对我"的情绪色彩（正面/负面/调侃），返回 trigger 名或 '' */
export function sentimentTrigger(text) {
  const s = String(text || '');
  if (!s) return '';
  const hit = (arr) => arr.some((k) => s.includes(k));
  if (hit(['喜欢你', '爱你', '想你', '可爱', '最好了', '乖', '抱抱', '亲亲'])) return 'loved';
  if (hit(['真棒', '厉害', '好强', '牛', '聪明', '做得好', '不错嘛', '进步'])) return 'praised';
  if (hit(['笨', '蠢', '废物', '滚', '闭嘴', '垃圾', '没用', '笨猫', '傻'])) return 'insulted';
  if (hit(['别吵', '烦不烦', '安静', '再说就打', '不许说话'])) return 'scolded';
  if (hit(['脸红', '害羞', '哟', '哦豁', '小猫娘', '撩'])) return 'teased';
  if (hit(['居然', '不会吧', '真的假的', '！？', '？！'])) return 'surprised';
  if (hit(['哈哈', '笑死', '233', '草'])) return 'laughed';
  return '';
}

/** 生成给提示词用的情绪段（两条腿共用） */
export function emotionBlock() {
  const e = currentEmotion();
  const def = EMOTIONS[e.emotion] || EMOTIONS.neutral;
  const lines = [];
  lines.push('【你现在的情绪（会自然影响你怎么说话，不是台词）】');
  if (e.emotion === 'neutral' || e.intensity < NEUTRAL_BELOW) {
    lines.push('- 现在是**平静**的，正常说话就行。');
  } else {
    lines.push(`- 现在是**${def.label}**（强度 ${Math.round(e.intensity * 100)}%，起因：${e.reason || '没特别原因'}）。`);
    lines.push(`- 语气这样走：${def.tone}`);
  }
  // 约束对任何情绪都成立（避免"我有情绪所以我敷衍"这种滑坡）
  lines.push('- ⚠ 情绪只改**语气和措辞**，不改事实、不改立场：该干的活照干，该说实话照说，**不许用情绪当借口糊弄或撒娇逃避**。');
  lines.push('- ⚠ 情绪是会过去的：**不要自我介绍"我现在很开心"**，也不要反复解释自己的心情；让它从措辞里透出来就够了。');
  return lines.join('\n');
}

/** 自测/面板用 */
export function describeEmotionState() {
  const e = currentEmotion();
  return `情绪：${e.label}（${e.emotion}，强度 ${Math.round(e.intensity * 100)}%，起因 ${e.reason || '—'}）`;
}

export function resetEmotion() { save({ emotion: 'neutral', intensity: 0, since: nowMs(), reason: '手动复位', log: [] }); }
