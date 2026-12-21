// ⭐ 星图当检索用（2026-11-08 爸爸：「记忆星图不是摆设」）
//
// 之前星图只是"看"的：算完相似度、画成球，然后没人用它。
// 现在把它接成**检索**：谁问一句，就从 2500 颗星里挑最相关的几颗，喂给说话的模型。
//
// 用法：
//   import { recall } from './starmap_recall.js';
//   const hits = recall('昨晚贴身衣物那件事', { k: 5 });
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { correctFor } from './memory_corrections.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = {
  // 2026-12-12：旧的两张平铺图挪进 legacy（界面不再显示），召回还用着，先指过去
  memory: join(ROOT, 'data', 'starmap', 'legacy', 'memory.json'),   // 人物档案（谁在哪个群、什么印象）
  chat: join(ROOT, 'data', 'starmap', 'legacy', 'chat.json'),       // 我们俩的私聊（1:1）
  daily: join(ROOT, 'data', 'starmap', 'daily.json'),     // 生活层：每天群里发生了什么 + 她的日记
  // 🗂 2026-12-15：新的三层记忆里的"事件层"（data/mem/events.jsonl）当主源
  events: join(ROOT, 'data', 'mem', 'events.jsonl'),
};

// 🗂 2026-12-07 父亲：星图不该一锅端。按"问的是什么"分层查：
//   问人 → 人物档案｜问事 → 生活层｜私聊 → 先私密线｜群里绝不召回私聊
const LAYERS = {
  person: ['events', 'memory'],
  life: ['events', 'daily'],
  private: ['chat', 'events'],
  mixed: ['events', 'memory', 'chat'],
};

export function recallPlan(q, opts = {}) {
  const s = String(q || '');
  const ch = String(opts.channel || '');
  // 群里永远不召回私聊（哪怕调用方指定了层）
  const srcs = (layer) => {
    let list = LAYERS[layer] || LAYERS.mixed;
    if (ch === 'group') list = list.filter((x) => x !== 'chat');
    return list;
  };
  if (opts.layer && LAYERS[opts.layer]) return { layer: opts.layer, sources: srcs(opts.layer), why: '调用方指定' };
  if (opts.which) {
    const list = (opts.which === 'both' ? ['memory', 'chat'] : [opts.which]).filter((x) => !(ch === 'group' && x === 'chat'));
    return { layer: 'custom', sources: list, why: '调用方指定文件' };
  }
  const wantsPerson = /谁|哪位|这个人|那个人|昵称|QQ\s*\d|群友|认识|熟人|他叫|她叫/.test(s);
  const wantsLife = /昨天|今天|前天|那天|上次|最近|之前|当时|发生了什么|干了什么|做了啥|聊了(什么|啥)|群里|日报|日记|新闻/.test(s);
  if (wantsPerson && !wantsLife) return { layer: 'person', sources: srcs('person'), why: '问的是人' };
  if (wantsLife) return { layer: 'life', sources: srcs('life'), why: '问的是发生过的事' };
  if (ch === 'private' || ch === 'dm') return { layer: 'private', sources: srcs('private'), why: '私聊：先查我们俩这条线' };
  return { layer: 'mixed', sources: srcs('mixed'), why: '没有强信号' };
}

let cache = { at: 0, data: {} };

function load(which) {
  if (Date.now() - cache.at < 60000 && cache.data[which]) return cache.data[which];
  try {
    const f = FILES[which];
    if (!existsSync(f)) return null;
    let j;
    if (String(f).endsWith('.jsonl')) {
      // 事件层：一行一个事件，转成跟别的一样 { nodes: [...] }
      const nodes = [];
      for (const l of readFileSync(f, 'utf8').split('\n')) {
        if (!l) continue;
        let e; try { e = JSON.parse(l); } catch { continue; }
        if (e.sealed) continue;                      // 封存的旧记忆不参与召回
        nodes.push({ text: String(e.gist || e.text || ''), t: e.t, kind: e.kind, day: e.day, where: e.where, cluster: e.cluster, imp: e.imp, ret: e.ret != null ? e.ret : 1, span: Number(e.span || 0), ref: Array.isArray(e.raw) ? e.raw[0] : '' });
      }
      j = { meta: { name: '事件层', nodes: nodes.length }, nodes };
    } else {
      j = JSON.parse(readFileSync(f, 'utf8'));
    }
    cache.data[which] = j;
    cache.at = Date.now();
    return j;
  } catch { return null; }
}

function grams(s) {
  const t = String(s || '').replace(/\s+/g, '');
  const m = new Map();
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    m.set(g, (m.get(g) || 0) + 1);
  }
  return m;
}

const CN_D = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** 中文数字 → 阿拉伯：十 / 十六 / 二十 / 二十九 */
function cnToNum(str) {
  const t = String(str || '');
  if (!t) return 0;
  if (!t.includes('十')) return CN_D[t] || 0;
  const [a, b] = t.split('十');
  const tens = a ? (CN_D[a] || 0) : 1;
  const ones = b ? (CN_D[b] || 0) : 0;
  return tens * 10 + ones;
}

/** 从问句里认日期：十月十六 / 10月16 / 10-16 / 2026-10-16 → 'MM-DD' */
function parseDate(Q) {
  const q = String(Q || '');
  let m = q.match(/(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})/);
  if (m) return String(m[2]).padStart(2, '0') + '-' + String(m[3]).padStart(2, '0');
  m = q.match(/(\d{1,2})[-/月](\d{1,2})[日号]?/);
  if (m) return String(m[1]).padStart(2, '0') + '-' + String(m[2]).padStart(2, '0');
  m = q.match(/([一二三四五六七八九十]{1,3})月([一二三四五六七八九十]{1,3})/);
  if (m) {
    const mo = cnToNum(m[1]);
    const dd = cnToNum(m[2]);
    if (mo >= 1 && mo <= 12 && dd >= 1 && dd <= 31) {
      return String(mo).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
    }
  }
  // 🩹 2026-12-18：只说"16号/17号"（没带月）→ 按当前月算；比今天大的日子算上个月
  m = q.match(/(?:^|[^\d月])(\d{1,2})\s*[号日]/);
  if (m) {
    const dd = Number(m[1]);
    if (dd >= 1 && dd <= 31) {
      const now = new Date();
      let mo = now.getMonth() + 1;
      if (dd > now.getDate()) { mo -= 1; if (mo < 1) { mo += 12; } }
      return String(mo).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
    }
  }
  return '';
}

/** 从问句里认"刚才/半小时前/两小时前/昨天" → 时间下界（毫秒） */
function parseRelative(Q) {
  const q = String(Q || '');
  const now = Date.now();
  const MIN = 60 * 1000, HOUR = 60 * MIN, DAY = 24 * HOUR;
  if (/刚刚|刚才|方才/.test(q)) return { since: now - 30 * MIN, label: '刚才' };
  if (/半小时前|半个小时前/.test(q)) return { since: now - 45 * MIN, until: now - 15 * MIN, label: '半小时前' };
  if (/昨天/.test(q)) return { since: now - 2 * DAY, until: now - DAY, label: '昨天' };
  const m = q.match(/([一二三四五六七八九十\d]+)\s*个?\s*(分钟|小时|天)前/);
  if (m) {
    const num = ({ 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 })[m[1]] || Number(m[1]) || 1;
    const unit = m[2] === '分钟' ? MIN : m[2] === '小时' ? HOUR : DAY;
    return { since: now - num * unit * 1.5, until: now - num * unit * 0.5, label: m[0] };
  }
  return null;
}

/** 问句里的时段 → {from,to}（小时，to 可能 >24 表示跨午夜） */
function parseBand(Q) {
  const q = String(Q || '');
  if (/凌晨/.test(q)) return { from: 0, to: 6, label: '凌晨' };
  if (/早上|上午|清晨|一早/.test(q)) return { from: 5, to: 11, label: '上午' };
  if (/中午|午间/.test(q)) return { from: 11, to: 14, label: '中午' };
  if (/下午|午后/.test(q)) return { from: 13, to: 18, label: '下午' };
  if (/傍晚|黄昏/.test(q)) return { from: 17, to: 20, label: '傍晚' };
  if (/深夜|半夜/.test(q)) return { from: 22, to: 28, label: '深夜' };
  if (/晚上|今晚|那晚|夜里|夜晚/.test(q)) return { from: 18, to: 24, label: '晚上' };
  return null;
}
const inBand = (t, b) => {
  const h = new Date(Number(t || 0)).getHours() + new Date(Number(t || 0)).getMinutes() / 60;
  return h >= b.from && h < b.to;
};
// 🩹 2026-12-15：一场聊天的 t 是"第一句"的时间。晚上八点开始的会话如果从下午五点就开着，
//    只按起点算会被当成下午。所以要看这一场有没有跟那个时段重叠（用 span）。
const inBandSpan = (t, spanMs, b) => {
  const start = new Date(Number(t || 0));
  const sH = start.getHours() + start.getMinutes() / 60;
  const eH = sH + Math.max(0, Number(spanMs || 0)) / 3600000;
  return sH < b.to && eH >= b.from;
};

/** 日期加权：节点文本里出现同一个 MM-DD 就加分 */
function dateBoost(text, md) {
  if (!md) return 0;
  const t = String(text);
  return t.includes(md) || t.includes(md.replace('-', '月') + '日') ? 0.6 : 0;
}

/** 查询的二元组有多少比例被这条记忆覆盖（0~1） */
function coverage(a, b) {
  let hit = 0, total = 0;
  for (const [g, n] of a) {
    total += n;
    const m = b.get(g);
    if (m) hit += Math.min(n, m);
  }
  return total ? hit / total : 0;
}

/** 综合分：余弦（语义相近）+ 覆盖度（这个词确实出现过） */
function scoreOf(query, text) {
  const ng = grams(text);
  return 0.55 * cos(query, ng) + 0.45 * coverage(query, ng);
}

function cos(a, b) {
  let dot = 0;
  for (const [g, n] of a) { const m = b.get(g); if (m) dot += n * m; }
  let na = 0, nb = 0;
  for (const n of a.values()) na += n * n;
  for (const n of b.values()) nb += n * n;
  if (!na || !nb) return 0;
  return dot / Math.sqrt(na * nb);
}

/**
 * 从星图里检索相关记忆
 * @param {string} q 查询（他刚说的话）
 * @param {{k?:number, which?:'memory'|'chat'|'both', minScore?:number}} opts
 */
// 🔁 被想起就加固（2026-12-04 借 Lysmor 的回忆加固思路）
const __reinforced = new Map();   // text → 上次加固时间
export function __reinforceDebug(h) { return reinforce(h); }
function reinforce(hits) {
  if (!Array.isArray(hits) || !hits.length) return;
  const now = Date.now();
  const bump = [];
  for (const h of hits) {
    const key = String(h.text || '').slice(0, 60);
    if (!key) continue;
    if (now - (__reinforced.get(key) || 0) < 3600000) continue;   // 一小时最多一次
    __reinforced.set(key, now);
    bump.push(key);
  }
  if (!bump.length) return;
  // 异步写，不阻塞召回
  setTimeout(() => {
    for (const which of ['memory', 'chat']) {
      const f = FILES[which];
      if (!f || !existsSync(f)) continue;
      try {
        const j = JSON.parse(readFileSync(f, 'utf8'));
        let n2 = 0;
        for (const n of (j.nodes || [])) {
          const key = String(n.text || '').slice(0, 60);
          if (!bump.includes(key)) continue;
          n.access = Math.min(99, Number(n.access || 0) + 1);
          n.lastAccess = now;
          n.imp = Math.min(0.68, Number(n.imp != null ? n.imp : 0.5) + 0.02);   // 加固，封顶 0.68
          n2++;
        }
        if (n2) {
          j.meta = { ...(j.meta || {}), lastReinforce: now };
          writeFileSync(f, JSON.stringify(j, null, 0), 'utf8');
        }
      } catch (e) { console.error('[写盘失败]', e && e.message); }
    }
  }, 50);
}

// which 默认不给值：以前默认 'both'，会被 recallPlan 当成"调用方指定了文件"，分层就永远走不到
export function recall(q, { k = 6, which, minScore = 0.08, channel = '', layer = '' } = {}) {
  const qRaw0 = String(q || '').trim();
  const query = grams(q);
  const plan0 = recallPlan(q, { which, channel, layer });
  // 单字退回包含匹配（2026-11-14：搜「面」之前永远查不到）
  if (!query.size) {
    if (!qRaw0) return [];
    const hits = [];
    for (const name of plan0.sources.filter((s) => FILES[s])) {
      const g = load(name);
      if (!g || !Array.isArray(g.nodes)) continue;
      for (const n of g.nodes) {
        if (String(n.text).includes(qRaw0)) {
          // 单字命中：对话类优先
          const chatty = ['xiao', 'dad', 'ming', 'mama', 'daily', 'diary'].includes(String(n.kind || '')) ? 0.2 : 0;
          const short = String(n.text).length < 160 ? 0.05 : 0;
          hits.push({ score: 0.5 + chatty + short, text: n.text, t: n.t, kind: n.kind, ret: n.ret, from: name, layer: plan0.layer });
        }
      }
    }
    hits.sort((a, b) => b.score - a.score);
    return hits.slice(0, k);
  }

  // 🗂 分层：先看问的是什么，再决定查哪几份
  const plan = recallPlan(q, { which, channel, layer });
  const sets = plan.sources.filter((s) => FILES[s]);
  const out = [];
  const qRaw = String(q || '').trim();
  const qDate = parseDate(qRaw);
  const qRel = parseRelative(qRaw);
  // 「昨天/今天/前天」→ 具体哪天，给生活层的日报加权
  const dstr = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const nowD = new Date();
  const qDay = /今天/.test(qRaw) ? dstr(nowD)
    : /昨天/.test(qRaw) ? dstr(new Date(nowD.getTime() - 86400000))
      : /前天/.test(qRaw) ? dstr(new Date(nowD.getTime() - 2 * 86400000)) : '';
  const qDay1 = qDay ? dstr(new Date(new Date(qDay + 'T12:00:00').getTime() - 86400000)) : '';
  const wantNumber = /群号|多少号|号码|几点|几位|多少钱|多少只/.test(qRaw);
  const qBand = parseBand(qRaw);   // 🕘 2026-12-15：前天晚上 / 昨天晚上

  // 🗓 DATE_SHORTCUT：问句里认出了日期，就只在当天的节点里按字面重合挑，别让闲聊插进来
  // 🕐 相对时间：问「刚才/半小时前」就只在那段时间里挑
  if (qRel) {
    const day = [];
    for (const name of sets) {
      const g = load(name);
      if (!g || !Array.isArray(g.nodes)) continue;
      for (const n of g.nodes) {
        const t = Number(n.t || 0);
        if (!t) continue;
        if (t >= qRel.since && (!qRel.until || t <= qRel.until)) {
          day.push({ score: scoreOf(query, n.text), text: n.text, t, kind: n.kind, ret: n.ret, from: name });
        }
      }
    }
    if (day.length) {
      // 🗂 2026-12-15：问「群里」时这里也只认群日报（相对时间那条路会提前返回，得单独拦）
      if (/群里|群聊|群日报/.test(qRaw)) {
        const g = day.filter((h) => h.kind === 'group_day');
        if (!g.length) return [];
        g.sort((a, b) => b.score - a.score);
        return g.slice(0, k);
      }
      day.sort((a, b) => b.score - a.score);
      return day.slice(0, k);
    }
  }

  if (qDate) {
    const day = [];
    for (const name of sets) {
      const g = load(name);
      if (!g || !Array.isArray(g.nodes)) continue;
      for (const n of g.nodes) {
        if (String(n.text).includes(qDate)) day.push({ score: scoreOf(query, n.text), text: n.text, t: n.t, kind: n.kind, ret: n.ret, from: name });
      }
    }
    if (day.length) {
      if (wantNumber) {
        const withNum = day.filter((h) => /\d{5,}/.test(String(h.text)));
        if (withNum.length) {
          withNum.sort((a, b) => b.score - a.score);
          return withNum.slice(0, k);
        }
      }
      day.sort((a, b) => b.score - a.score);
      return day.slice(0, k);
    }
  }
  for (const name of sets) {
    const g = load(name);
    if (!g || !Array.isArray(g.nodes)) continue;
    for (const n of g.nodes) {
      let sc = scoreOf(query, n.text);
      // 整段命中加分：查"灵灵星星"就该出灵灵星星，别让只撞了"星星"的别人抢第一
      if (qRaw.length >= 2) {
        const head = String(n.text).slice(0, 32);   // 标题位（人物名就在开头）
        if (head.includes(qRaw)) sc = 3 + sc * 0.2;        // 名字在标题位：最强
        else if (String(n.text).includes(qRaw)) sc = 1 + sc * 0.2;  // 只出现在正文：次强
      }
      // ③ 日期对上要加分（问「十月十六」时，别让同一天更早的另一条把正确的挤下去）
      sc += dateBoost(n.text, qDate);
      // ④ 问「群号/多少号/几点」这类，含长数字的更像答案
      if (wantNumber && /\d{5,}/.test(String(n.text))) sc += 0.5;
      // ⑤ 生活层：问"昨天/今天/前天"，那一天的日报直接给足分（日报很长，光靠词重合压不过闲聊）
      if (name === 'daily' && qDay) {
        const nd = String(n.day || '');
        if (nd === qDay) sc += 2.0;
        else if (nd === qDay1) sc += 0.8;
      }
      // 🗂 2026-12-15：事件层同样是"哪一天"最硬 —— 问昨天就只该出昨天的
      if (name === 'events') {
        // 🕘 问"前天晚上"：那天的 + 时段的 才该排前面
        if (qDay && String(n.day || '') === qDay) sc += 2.4;
        if (qBand && (n.kind === 'chat_session' || n.kind === 'group_day')) {
          sc += inBandSpan(n.t, n.span, qBand) ? 0.9 : -1.2;
        }
        // 问群里的事就优先群日报，问日记就优先日记，别让私聊片段抢答
        if (/群里|群聊|群日报/.test(qRaw) && n.kind === 'group_day') sc += 0.9;
        if (/日记/.test(qRaw) && n.kind === 'diary') sc += 0.9;
        if (/私聊|我们俩|咱俩|咱两个/.test(qRaw) && n.kind === 'chat_session') sc += 0.5;
        // 在跟母亲的私聊里问「我们俩」→ 优先母亲那条线，别让女儿的私聊片段抢答
        if (/我们俩|我们两个|咱俩|咱两个/.test(qRaw) && n.kind === 'chat_session' && /母亲/.test(String(n.where || ''))) sc += 0.8;
        if (/心事|心里想|惦记/.test(qRaw) && n.kind === 'mind') sc += 0.9;
        const nd = String(n.day || '');
        if (qDate && nd.slice(5) === qDate) sc += 2.4;
        if (qDay && nd === qDay) sc += 2.4;
        else if (qDay && nd === qDay1) sc += 0.9;
        // 问"最近/上次/这几天"时，越新的事件越靠前
        if (/最近|上次|这几天|近来/.test(qRaw)) {
          const age = (Date.now() - Number(n.t || 0)) / 86400000;
          if (age >= 0 && age < 14) sc += (1 - age / 14) * 0.6;
        }
      }
      if (sc >= minScore) out.push({ score: sc, text: n.text, t: n.t, kind: n.kind, ret: n.ret, from: name, layer: plan.layer, span: n.span || 0, where: n.where || '', ref: n.ref || '', day: n.day || '' });
    }
  }
  // 🗓 DATE_FILTER：问句带日期就只在那一天的节点里挑（比加权硬，闲聊压不下去答案了）
  let pool = out.slice();   // 不能直接用 out：下面 out.length = 0 会把它一起清掉
  if (qDate) {
    const sameDay = out.filter((h) => String(h.text).includes(qDate) || String(h.day || '').slice(5) === qDate);
    if (sameDay.length) pool = sameDay;
  }
  // 🗂 2026-12-15：问的是「群里」就只认群日报 —— 没有就老实返回空，
  //    别拿私聊片段充数（之前会把"我……去上个厕所"当成群里聊的内容）
  if (/群里|群聊|群日报/.test(qRaw)) {
    const g = out.filter((h) => h.kind === 'group_day');
    if (g.length) pool = g;
    else return [];
  }
  // 🔢 问「群号/多少号」这类：那一天里含长数字的排前面
  if (wantNumber) {
    const withNum = pool.filter((h) => /\d{5,}/.test(String(h.text)));
    if (withNum.length) pool = withNum.concat(pool.filter((h) => !/\d{5,}/.test(String(h.text))));
  }
  // 🕘 2026-12-15：前天晚上问的就是那天晚上 —— 先把范围收到那一天，再收到那个时段
  if (qDay) {
    const sameDay = pool.filter((h) => { const d = new Date(Number(h.t || 0)); return (d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')) === qDay; });
    if (sameDay.length) pool = sameDay;
  }
  if (qBand) {
    const banded = pool.filter((h) => (h.kind === 'chat_session' || h.kind === 'group_day') ? inBandSpan(h.t, h.span, qBand) : true);
    if (banded.length) pool = banded;
  }
  pool.sort((a, b) => b.score - a.score);
  out.length = 0;
  out.push(...pool);
  // 去掉重复文本
  const seen = new Set();
  const picked = [];
  for (const h of out) {
    const key = String(h.text).slice(0, 40);
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(h);
    if (picked.length >= k) break;
  }
  // 🩹 2026-11-14：命中项如果被更正过，打上作废标记并排到后面
  for (const h of picked) {
    try {
      const c = correctFor(h.text);
      if (c) { h.stale = c; }
    } catch { /* 更正表读不到就算了 */ }
  }
  picked.sort((a, b) => (a.stale ? 1 : 0) - (b.stale ? 1 : 0));
  // 🩹 2026-12-15：这些是"一场聊天"的抽样摘要；问"谁先喊停"这种中段的话会被漏掉。
  //    所以命中后去原始文件里把对得上的句子捞 2~3 句贴在后头。
  try {
    const qg = grams(qRaw);
    for (const h of picked) {
      if (h.kind !== 'chat_session' || !h.ref) continue;
      const m = String(h.ref).match(/^(.+?):(\d+)-(\d+)$/);
      if (!m) continue;
      const abs = join(ROOT, m[1].replace(/\\/g, '/'));
      if (!existsSync(abs)) continue;
      const lines = readFileSync(abs, 'utf8').split('\n');
      const a = Math.max(0, Number(m[2]) - 1), b = Math.min(lines.length, Number(m[3]));
      const best = [];
      for (let i = a; i < b; i++) {
        let r; try { r = JSON.parse(lines[i]); } catch { continue; }
        const txt = String(r.text || '').replace(/\s+/g, ' ').trim();
        if (!txt) continue;
        const sc = coverage(qg, grams(txt));
        if (sc > 0.12) best.push({ sc, txt });
      }
      best.sort((x, y) => y.sc - x.sc);
      const uniq = [];
      for (const x of best) { if (!uniq.some((u) => u === x.txt)) uniq.push(x.txt); if (uniq.length >= 3) break; }
      if (uniq.length) h.text += ' ／ 〔原话〕' + uniq.map((x) => x.slice(0, 70)).join(' ／ ');
    }
  } catch { /* 补不上就算了 */ }
  // 🗂 这一层一条都没捞到 → 回落到"人 + 私聊"（宁可多查，也别让她答"我不记得"）
  if (!picked.length && plan.layer !== 'mixed') {
    try { return recall(q, { k, minScore, channel, layer: 'mixed' }); } catch { /* ignore */ }
  }
  return picked;
}

/** 拼成给提示词用的一段文字 */
export function recallBlock(q, { k = 5, channel = '', layer = '' } = {}) {
  const hits = recallWrapped(q, { k, channel, layer });
  if (!hits.length) return '';
  const lines = hits.map((h) => {
    const when = h.t ? new Date(h.t).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
    const tag = { diary: '我的日记', daily: '群日报', person_index: '群友', person: '旧记录', dad: '他说的', ming: '我说的', mama: '我', xiao: '女儿' }[h.kind] || h.kind;
    // 🩹 2026-11-14：作废的旧记录不许再当事实念，提示词里直接标"不成立"
    const c = h.stale || correctFor(h.text);
    const body = c
      ? `【已作废·这条不成立】${String(h.text).slice(0, 60)}`
      : String(h.text).slice(0, 90);
    const mark = c ? '\n   ⚠ 真情况：' + String(c.note).slice(0, 140) : '';
    return `· ${when}｜${tag}｜${body}` + mark;
  });
  return lines.join('\n');
}

// 🔁 召回 + 加固（被想起就记得更牢，借 Lysmor 的思路）
export function recallWrapped(q, opts) {
  const hits = recall(q, opts);
  try { reinforce(hits); } catch (e) { console.error('[reinforce 失败]', e && e.message); }
  return hits;
}
