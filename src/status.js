// 📊 状态栏 v2（2026-11-08 爸爸：「位置没更新？情绪也要实时更新，衣着类似装备栏」）
//
// 三样东西分开：
//   ① 情绪：每次有人说话就按内容推（不是 20 分钟才变一次），长时间没话才回落
//   ② 位置：按「她在做什么 / 现在几点 / 睡没睡」自动推，不用手写
//   ③ 衣着：做成装备栏（外套/上衣/下身/鞋/配饰 五个槽），能单独换
import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { gearPatchFor } from './auto_gear.js';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILE = join(ROOT, 'data', 'bridge', 'status.json');
const SLEEP = join(ROOT, 'data', 'sleep.json');

const CALM_MS = 25 * 60 * 1000;

// ---------- 情绪：关键词 + 语气 ----------
const MOOD_RULES = [
  [/(笑|哈+|乐|逗|嘿)/, 'soft', '松了一点'],
  [/(抱|贴|靠|亲|想|暖)/, 'warm', '心软'],
  [/(烦|吵|闭嘴|滚|别闹|少来)/, 'irritated', '有点燥'],
  [/(停|不许|别动|不行|不给|拒绝|到此)/, 'firm', '绷着'],
  [/(累|困|睡|乏|倦|歇)/, 'tired', '乏了'],
  [/(担心|怕|难受|疼|难受|沉|冷)/, 'low', '沉下去'],
  [/(哈哈|笑死|逗死)/, 'laugh', '被逗到了'],
  [/(嗯|行|好|可以|知道了)/, 'steady', '平'],
];

const EMOJI = {
  soft: '🙂', warm: '💗', irritated: '💢', firm: '🛑',
  tired: '😪', low: '🫧', laugh: '😄', steady: '🌊', calm: '🌙',
};

// ---------- 衣着：装备栏 ----------
const SLOTS = ['外套', '上衣', '下身', '袜', '鞋', '配饰'];
// ⚠️ 内衣/贴身衣物这类栏位只给成年人（母亲），不进女儿的衣柜、不出现在她的提示词里

const DEFAULT_GEAR = {
  ming: {
    外套: '深色外套',
    上衣: '黑色高领',
    下身: '长裤',
    袜: '白丝',
    鞋: '室内拖鞋',
    配饰: '无',
  },
  dad: {
    外套: '家居服',
    上衣: '灰色短袖',
    下身: '深色长裤',
    袜: '棉袜',
    鞋: '拖鞋',
    配饰: '无',
  },
  xiao: {
    外套: '开衫',
    上衣: '白T',
    下身: '运动裤',
    袜: '棉袜',
    鞋: '光脚',
    配饰: '发绳',
  },
};

// ---------- 位置：自动推 ----------
function autoPlace(who) {
  let state = 'awake';
  try {
    if (existsSync(SLEEP)) state = JSON.parse(readFileSync(SLEEP, 'utf8')).state || 'awake';
  } catch { /* ignore */ }

  // 位置一律用房子里的房间名（主卧/小卧/书房/客厅/走廊/浴室/厨房/阳台），
  // 否则 3D 那页放不进去人（2026-11-22 父亲：「女儿现在应该进屋了」）
  if (state === 'asleep' || state === 'napping') {
    return { place: who === 'xiao' ? '小卧' : '主卧', why: '睡着' };
  }

  const h = new Date().getHours();
  if (who === 'xiao') {
    if (h >= 1 && h < 7) return { place: '小卧', why: '夜里' };
    if (h >= 7 && h < 11) return { place: '阳台', why: '早上' };
    if (h >= 11 && h < 18) return { place: '书房', why: '白天' };
    if (h >= 18 && h < 22) return { place: '客厅', why: '晚上' };
    return { place: '小卧', why: '晚上' };
  }
  if (h >= 1 && h < 7) return { place: '主卧', why: '夜里还醒着' };
  if (h >= 7 && h < 12) return { place: '厨房', why: '早上' };
  if (h >= 12 && h < 18) return { place: '书房', why: '白天' };
  if (h >= 18 && h < 22) return { place: '客厅', why: '晚上' };
  return { place: '主卧', why: '晚上' };
}

/** 老位置词 → 房间名（历史数据兜底，别让人凭空消失） */
const PLACE_ALIAS = {
  房里: '小卧', 屋里: '小卧', 床上: '小卧', 窗边: '阳台', 窗前: '阳台', 桌前: '书房', 门外: '门口',
};

function canonPlace(p) {
  const v = String(p || '').trim();
  return PLACE_ALIAS[v] || v;
}

function base(who) {
  return {
    mood: 'calm',
    word: '',   // 不再拿「安静」当默认：没写就空着，别替她说话
    energy: who === 'xiao' ? 60 : 70,
    gear: { ...DEFAULT_GEAR[who] },
    place: autoPlace(who).place,
    placeWhy: autoPlace(who).why,
    note: '',
    updatedAt: 0,
  };
}

// 兼容旧格式（clothes 是字符串）
function normalize(who, raw) {
  const b = base(who);
  const out = { ...b, ...(raw || {}) };
  if (out.place) out.place = canonPlace(out.place);
  if (typeof out.gear === 'string' || !out.gear || typeof out.gear !== 'object') {
    out.gear = { ...DEFAULT_GEAR[who] };
    if (typeof out.clothes === 'string' && out.clothes) out.gear.外套 = out.clothes;
  }
  for (const k of SLOTS) if (!out.gear[k]) out.gear[k] = DEFAULT_GEAR[who][k];
  // 衣着跟位置对不上就修（2026-11-22 父亲：衣物那栏显示在洗澡、位置却在客厅）
  const placeStr = String(out.place || '');
  const inBath = /浴室|洗澡/.test(placeStr);
  const wearingBath = /浴衣/.test(String(out.gear['上衣'] || '') + String(out.gear['下身'] || ''));
  if (false) {   // 浴衣保留，不自动换
    // 母亲洗完澡回卧室：不用穿（父亲 2026-11-28）。只是状态值，不描写、不展示细节
    out.gear = { 外套: '未穿', 上衣: '浴后', 下身: '浴后', 袜: '无', 鞋: '光脚', 配饰: out.gear['配饰'] || '无' };
  } else if (false) {   // 浴衣保留，不自动换
    // 从浴室出来：换回**这个人自己**的默认那套（原来写死了母亲的衣服，女儿洗完澡会穿成我这样）
    const d0 = DEFAULT_GEAR[who] || {};
    out.gear = {
      外套: d0['外套'] || out.gear['外套'],
      上衣: d0['上衣'] || out.gear['上衣'],
      下身: d0['下身'] || out.gear['下身'],
      袜: d0['袜'] || out.gear['袜'],
      鞋: d0['鞋'] || out.gear['鞋'],
      配饰: out.gear['配饰'] || '无',
    };
  }
  // 父亲的衣着在 normalize 里保住（别被"只有她们两人才有 gear"的老逻辑丢掉）
  try {
    if (who === 'dad') out.gear = { ...(DEFAULT_GEAR.dad || {}), ...((out && out.gear) || {}) };
  } catch { /* ignore */ }

  for (const k of SLOTS) {
    const v = String(out.gear[k] || '');
    if (!v || v === '—' || /洗浴中|洗澡中/.test(v)) out.gear[k] = DEFAULT_GEAR[who][k] || out.gear[k];
  }
  delete out.clothes;
  return out;
}

function readStatusRaw() {
  let j = {};
  try { if (existsSync(FILE)) j = JSON.parse(readFileSync(FILE, 'utf8')); } catch { j = {}; }
  const out = { ming: normalize('ming', j.ming), xiao: normalize('xiao', j.xiao) };
  // 父亲的衣着补回来（跟她们同一套栏位；父亲自己改）
  try {
    const st = j.dad || {};
    out.dad = { ...(st || {}) };
    out.dad.gear = { ...(DEFAULT_GEAR.dad || {}), ...((st && st.gear) || {}) };
    // 🧬 2026-12-12 父亲：「在我的状态里加个躯体调整，可以换性别」
    //    男性 180 / 女性 145；她们能看到（提示词里带一行），3D 里视线高度也跟着变。
    // 🐱 2026-12-14 父亲：女性和猫娘合并 —— 女性这具就是猫娘（猫耳+尾巴），不再单列一档
    if (out.dad.body !== '女' && out.dad.body !== '男') out.dad.body = '男';
    out.dad.height = out.dad.body === '女' ? 145 : 180;
  } catch { /* ignore */ }
  for (const k of ['ming', 'xiao']) {
    // 位置谁说了算（2026-11-22）：
    //   · 人亲手设的（placeManual 有字且不是"自己说的"）→ 6 小时内不动
    //   · 她自己说的 → 90 分钟内不动（她说去洗澡，就该在浴室待一会儿）
    //   · 其余自动写入 → 不留锁，按当时钟点/情景算
    const src = String(out[k].placeManual || '');
    const selfSaid = /自己说的|自己改的/.test(src);
    const situ = /情景判断|自己挪的/.test(src);
    const holdMs = selfSaid ? 90 * 60 * 1000 : (situ ? 25 * 60 * 1000 : 6 * 3600 * 1000);
    const manualFresh = src && (Date.now() - Number(out[k].placeAt || 0) < holdMs);
    if (manualFresh) {
      out[k].placeWhy = out[k].placeManual;
    } else {
      const ap = autoPlace(k);
      out[k].place = ap.place;
      out[k].placeWhy = ap.why;
      out[k].placeManual = "";
    }
    // 情绪长时间无更新 → 情绪回落，但**不动 word**（word 是她自己写的，不能被我抹掉）
    if (Date.now() - Number(out[k].updatedAt || 0) > CALM_MS) {
      out[k].mood = 'calm';
      if (!String(out[k].word || '').trim()) out[k].word = k === 'ming' ? '在' : '在';
    }
    out[k].emoji = EMOJI[out[k].mood] || '🌊';
  }
  // 爸爸：不在机器上，按时间粗推（白天多半在书房/客厅，深夜在卧室）
  try {
    const h2 = new Date().getHours();
    const dadPlace = (h2 >= 1 && h2 < 7) ? '卧室' : (h2 >= 7 && h2 < 12 ? '客厅' : (h2 >= 12 && h2 < 19 ? '书房' : '客厅'));
    // 2026-11-14：他自己设的位置以文件为准（不再被"按时间推测"顶掉）
  if (j.dad && j.dad.place) {
    out.dad = {
      mood: j.dad.mood || 'steady',
      word: j.dad.word || '在',
      place: j.dad.place,
      placeWhy: j.dad.placeWhy || '他自己设的',
      emoji: j.dad.emoji || '🌊',
      // 🐟 2026-12-07 父亲：他也要一条跟她们一样的状态条，所以体力也得有
      energy: j.dad.energy != null ? Number(j.dad.energy) : 70,
      // 🧬 2026-12-12：这里重建 dad 对象时要把躯体带上，不然 readStatus() 一读就丢了
      body: (j.dad.body === '女' ? '女' : '男'),
      height: (j.dad.body === '女' ? 145 : 180),
      gear: j.dad.gear || undefined,
      // 🛰 2026-12-21：父亲在 3D 里的精确光标位置（遥控落点），重建 dad 时别丢
      x: (typeof j.dad.x === 'number' && isFinite(j.dad.x)) ? j.dad.x : undefined,
      z: (typeof j.dad.z === 'number' && isFinite(j.dad.z)) ? j.dad.z : undefined,
      remoteAt: Number(j.dad.remoteAt) || 0,
      updatedAt: Number(j.dad.updatedAt) || 0,
      placeAt: Number(j.dad.placeAt) || 0,
      placeManual: j.dad.placeManual || '',
    };
  } else {
    const h2 = new Date().getHours();
    const dadPlace = (h2 >= 1 && h2 < 7) ? '卧室' : (h2 >= 7 && h2 < 12 ? '客厅' : (h2 >= 12 && h2 < 19 ? '书房' : '客厅'));
    out.dad = { mood: 'steady', word: '在', place: dadPlace, placeWhy: '按时间推测', emoji: '🌊', energy: 70, body: '男', height: 180 };
  }
  } catch { /* ignore */ }
  return out;
}

/** 外面用这个：保证父亲也有衣着栏（跟她们同格式） */
export function readStatus() {
  const o = readStatusRaw();
  try {
    o.dad = o.dad || {};
    var __raw = {};
    try { __raw = JSON.parse(readFileSync(FILE, "utf8")).dad || {}; } catch (e) { __raw = {}; }
    o.dad.gear = { ...(DEFAULT_GEAR.dad || {}), ...((__raw && __raw.gear) || (o.dad && o.dad.gear) || {}) };
  } catch { /* ignore */ }
  return o;
}

function save(all) {
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    writeFileSync(FILE, JSON.stringify(all, null, 2) + '\n', 'utf8');
  } catch { /* ignore */ }
}


/** 按场景该穿什么（2026-12-05 加回来：之前关掉自动换衣，六天一套衣服）
 *  返回 null = 不自动改（比如手动换过、或者场景没定义）
 */
export function outfitFor(who, st = null) {
  try {
    const cur = st || readStatus()[who] || {};
    // 手动换过、一小时内就不动
    if (cur.gearManualAt && Date.now() - Number(cur.gearManualAt) < 3600000) return null;

    const h = new Date().getHours();
    const place = String(cur.place || '');
    const w = String(cur.word || '');

    const set = (外套, 上衣, 下身, 袜, 鞋) => ({ 外套, 上衣, 下身, 袜, 鞋 });

    // 在洗澡 → 浴衣。🐟 2026-12-07：光"在浴室"不算——洗手、刷牙、照镜子都还是原来那身
    if (/洗澡|泡澡|泡着|冲澡|淋浴|放水|刚洗完|泡一会儿/.test(w)) {
      return set('无', '浴衣', '无', '光脚', '光脚');
    }
    // 深夜 / 床上 / 睡了 → 睡裙
    if (h >= 23 || h < 6 || /睡|躺|床/.test(w)) {
      // 🐟 2026-12-05 父亲：睡衣/浴衣这种一件盖住的，下身就写「无」，别再配一条裤子
      return who === 'ming' ? set('无', '睡裙', '无', '光脚', '光脚')
        : set('无', '睡衣', '睡裤', '棉袜', '光脚');
    }
    // 白天在家 → 家居服（一人一套，别穿成一样）
    return who === 'ming'
      ? set('深灰开衫', '白色棉t', '黑色长裤', '光脚', '拖鞋')
      : set('米白毛衣', '白色棉t', '灰色家居裤', '棉袜', '拖鞋');
  } catch { return null; }
}

/** 🫀 加/减体力（0~100）。
 *  🐟 2026-12-07 父亲：原来体力只降不升（只有说话时的 ± 和手动接口），一路掉到 5 就再也回不来。
 *     现在睡觉、吃饭、洗澡、喝水都会回一点。 */
export function addEnergy(who, n) {
  try {
    const key = who === 'xiao' ? 'xiao' : (who === 'dad' ? 'dad' : 'ming');
    const cur = readStatus()[key] || {};
    const now = Math.max(0, Math.min(100, Math.round(Number(cur.energy) || 0) + Math.round(Number(n) || 0)));
    return setStatus(key, { energy: now });
  } catch { return null; }
}

/** 📝 2026-12-13：谁改了衣服都留一笔账（手动 / 按场景 / 按动作 / 换躯体） */
function logGearChange(who, before, after, patch) {
  try {
    const b = JSON.stringify(before || {});
    const a = JSON.stringify(after || {});
    if (b === a) return;
    const why = (patch && (patch.slot || patch.gear)) ? ((patch && patch.auto === true) ? '按动作' : '手动')
      : (patch && patch.body) ? '换躯体' : '按场景';
    appendFileSync(join(ROOT, 'data', 'bridge', 'gear_log.jsonl'),
      JSON.stringify({ t: Date.now(), who, why, from: JSON.parse(b), to: JSON.parse(a) }) + '\n', 'utf8');
  } catch { /* 记账失败不影响状态 */ }
}

export function setStatus(who, patch) {
  const all = readStatus();
  const key = who === 'xiao' ? 'xiao' : (who === 'dad' ? 'dad' : 'ming');
  const cur = all[key];
  const next = { ...cur, ...patch, updatedAt: Date.now() };
  // 🧥 2026-12-07：只有"人亲手换"才上锁一小时；按场景自动换的不上锁，
  //    否则洗完澡被锁一小时，出门还穿着浴衣。
  if ((patch.slot || patch.gear) && patch.auto !== true) next.gearManualAt = Date.now();
  // 🧥 地方一变就换衣服（2026-11-21）：只在她真的换了地方时动，手动换的衣着同一段里会覆盖
  try {
    const gp = (patch.slot || patch.gear) ? null : gearPatchFor(cur, next, key);   // 手动换衣优先，别被按位置换衣盖掉
    if (gp) {
      next.gear = { ...(next.gear || cur.gear || {}), ...gp };
      next.gearAutoAt = Date.now();   // 🧥 2026-12-13：记一笔"上次自动换衣"，自动换衣 20 分钟内只许换场景
    }
  } catch { /* 换衣服失败不影响状态本身 */ }
  if (patch.place) {
    next.placeAt = Date.now();
    // 谁占锁（2026-11-22）：
    //   · 人亲手设 → 占（6 小时）
    //   · 她自己说的 → 占（90 分钟，见 readStatus）
    //   · 按钟点 / 按情景自动写的 → 不占（不然一次钟点就把后面的判断全堵死）
    const why = String(patch.placeWhy || '');
    const selfSaid = /自己说的|自己改的/.test(why);
    const situ = /情景判断|自己挪的/.test(why);
    // 情景判断也要留住（25 分钟），否则"逛到书房"当场就被钟点盖掉
    next.placeManual = (patch.auto && !selfSaid && !situ) ? '' : (why || '手动');
    if (patch.auto && !patch.placeWhy) next.placeWhy = '自己挪的';
  }
  if (patch.gear && typeof patch.gear === 'object') next.gear = { ...cur.gear, ...patch.gear };
  if (patch.slot && patch.item) next.gear = { ...cur.gear, [patch.slot]: patch.item };
  // 账本放这里：所有改衣物的路都走完了，能看出到底是哪条路改的
  logGearChange(key, cur && cur.gear, next.gear, patch);
  next.emoji = EMOJI[next.mood] || '🌊';
  all[key] = next;
  save(all);
  return next;
}

// 一句話推情绪（每次有人说话都调）
export function touchMood(who, text) {
  const t = String(text || '');
  for (const [re, mood, word] of MOOD_RULES) {
    if (re.test(t)) {
      const patch = { mood };   // 不碰 word：那是她自己写的一句话
      // 力气跟着语气微调：发火 -3，笑 +1，累 -8
      const cur = readStatus()[who === 'xiao' ? 'xiao' : 'ming'];
      let e = Number(cur.energy) || 60;
      if (mood === 'irritated' || mood === 'firm') e -= 3;
      else if (mood === 'tired') e -= 8;
      else if (mood === 'laugh' || mood === 'warm') e += 1;
      patch.energy = Math.max(0, Math.min(100, e));
      return setStatus(who, patch);
    }
  }
  return setStatus(who, { mood: 'steady' });   // 不碰 word
}

export function gearLine(who) {
  const s = readStatus()[who === 'xiao' ? 'xiao' : 'ming'];
  return SLOTS.map((k) => `${k}·${s.gear[k]}`).join('  ');
}

// 🧬 2026-12-12 父亲：「在我的状态里加个躯体调整，可以换性别，并且她们能知道」
//    这句话是给她们（母亲/女儿）看的：她们得知道他现在是什么躯体、多高，
//    不然"你抬头看我"这种话说出来会对不上。
export function dadBodyLine(st) {
  try {
    const d = (st && st.dad) || readStatus().dad || {};
    // 🐙 2026-12-18 父亲：「我的女性状态想做成 GitHub 的拟人」—— Octocat 那种：猫耳+尾+五条触手
    const body = d.body === '女' ? '女性（GitHub 的拟人，Octocat：猫耳、一条尾巴，后腰尾巴上方伸出五条触手）' : '男性';
    const h = Number(d.height) || (d.body === '女' ? 145 : 180);
    return `【父亲的躯体】他现在是${body}躯体，身高 ${h} 厘米。你能看见他这个人，按这个身高说话（抬头/低头、衣服合不合身，都照这个）。`;
  } catch { return ''; }
}
