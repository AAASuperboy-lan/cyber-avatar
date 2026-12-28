// 🎭 说话和动作同步（父亲 2026-11-27：括号里说的动作，得真的发生）
//
// 她（和我）说话时常常带括号：（坐进浴缸）、（把灯关了）、（走回小卧）。
// 这些不是修辞，是动作。这个模块把括号里的动词落到家里：
//   位置 / 在干什么 / 灯 / 设施记录 / 身体 / 门锁
//
// 只认"做得到"的动作；认不出就不动，绝不瞎编。
import { readFileSync } from 'node:fs';
import { readStorage, readHands } from './storage.js';

const BASE = 'http://127.0.0.1:8098';
const WHO_NAME = { xiao: '女儿', ming: '母亲', dad: '父亲' };
// 谁睡哪间：她说「躺到床上」却没提房间时用这个，不能按「当前在哪」算（浴室里没有床）
const BEDROOM = { ming: '主卧', xiao: '小卧', dad: '主卧' };

const ROOM_WORDS = {
  主卧: '主卧', 小卧: '小卧', 书房: '书房', 客厅: '客厅', 走廊: '走廊',
  浴室: '浴室', 厨房: '厨房', 阳台: '阳台', 洗手间: '浴室', 厕所: '浴室', 屋里: '',
};

// 家具/物件 → 该在哪间屋（按家里实际布局）
const OBJECT_ROOMS = [
  { re: /灶台|锅|火苗|抽油烟|炒|煮|烧水壶/, room: '厨房', word: '在灶台边' },
  { re: /冰箱/, room: '厨房', word: '开冰箱' },
  { re: /橱柜|碗柜/, room: '厨房', word: '在橱柜旁' },
  { re: /水槽|洗碗|洗菜/, room: '厨房', word: '在水槽边' },
  { re: /餐桌|吃饭/, room: '厨房', word: '在餐桌旁' },
  { re: /浴缸|泡在水里|水面/, room: '浴室', word: '在浴缸里' },
  { re: /淋浴|花洒/, room: '浴室', word: '在淋浴下' },
  { re: /镜子里|镜子/, room: '浴室', word: '在镜子前' },
  { re: /马桶/, room: '浴室', word: '在马桶上' },
  { re: /洗手台|水龙头/, room: '浴室', word: '在洗手台前' },
  { re: /沙发|窝在|靠着抱枕/, room: '客厅', word: '窝在沙发里' },
  { re: /电视/, room: '客厅', word: '看电视' },
  { re: /书桌|台灯|桌面|写字|翻日记|书架/, room: '书房', word: '在书桌前' },
  { re: /电脑|键盘|屏幕/, room: '书房', word: '在用电脑' },
  { re: /浇花|花盆|晾衣|洗衣机/, room: '阳台', word: '在阳台' },
  { re: /被子|枕头|床边|床头/, room: '', word: '在床边', bed: true },
  { re: /鞋柜/, room: '走廊', word: '在鞋柜旁' },
];

// 动词 → 动作
const ACTS = [
  { re: /(坐进|坐进那个|坐进浴缸|泡进|泡在)/, kind: 'place+use', room: '浴室', what: '泡澡' },
  { re: /(坐(在|到)?马桶|坐下)/, kind: 'place+use', room: '', what: '' },
  { re: /(躺(下|到|在)|卧倒|趴下)/, kind: 'lie' },
  { re: /(洗澡|冲个澡|淋浴)/, kind: 'place+use', room: '浴室', what: '洗澡' },
  { re: /(去厕所|上厕所|解手)/, kind: 'place+use', room: '浴室', what: '上厕所' },
  { re: /(关.{0,2}灯|灯.{0,2}关|拧灭|按灭|关掉.{0,2}灯)/, kind: 'lamp', on: false },
  { re: /(开.{0,2}灯|灯.{0,2}开|拧亮|按亮|点亮|亮起来)/, kind: 'lamp', on: true },
  { re: /(放水|开水|拧开)/, kind: 'use', what: '放水' },
  { re: /喝.{0,6}(水|牛奶|酸奶|果汁|饮料|茶|咖啡|豆浆|矿泉水|饮料瓶)|(水|牛奶|酸奶|果汁|饮料|茶|咖啡|豆浆|矿泉水|饮料瓶).{0,6}喝|灌.{0,2}(水|饮料)/, kind: 'body', action: 'drink' },
  { re: /吃.{0,6}(饭|东西|一口|面包|苹果|鸡蛋|青菜|剩菜|酸奶|饼干|零食|挂面|面|水果|蛋糕)|(饭|面包|苹果|鸡蛋|青菜|剩菜|酸奶|饼干|零食|挂面|面|水果|蛋糕).{0,6}吃|啃.{0,4}(面包|苹果|饭|东西)/, kind: 'body', action: 'eat' },
  { re: /(锁门|把门锁)/, kind: 'lock', locked: true },
  { re: /(开门|把门开|拉开门)/, kind: 'lock', locked: false },
  { re: /(做饭|下厨|炒)/, kind: 'place+use', room: '厨房', what: '做饭' },
];

// 🚪 2026-12-11：从家具上下来 / 离开。必须先拦这个 ——
//    不然她说"从浴缸里爬出来"，会被下面"浴缸 → 在浴缸里"的规则判成"还在泡着"。
const LEAVE = /(从.{0,4}(浴缸|水里|澡盆|床上|沙发|马桶|被窝).{0,4}(出来|起来)|爬(出|了)?出来|站起来|起身|离开|走出|下床|擦干|穿好衣服)/;
// 洗完了 / 关水：停在浴室，但不再是"泡着"
const FINISH = /(关(掉)?(水|花洒|淋浴)|洗完了|泡完了|冲完了|洗好啦)/;

// 括号里的内容
export function brackets(text) {
  const out = [];
  const s = String(text || '');
  for (const m of s.matchAll(/[（(]([^（()）]{1,80})[)）]/g)) out.push(m[1].trim());
  return out;
}

function itemsInText(seg) {
  try {
    const st = readStorage();
    const hands = readHands();
    const names = [];
    for (const k of ['f1', 'kc1', 'c3']) for (const n of (st[k] || [])) if (n) names.push(n);
    for (const arr of Object.values(hands)) for (const x of (arr || [])) if (x && x.item) names.push(x.item);
    return [...new Set(names)].filter((n) => String(seg).includes(n))
      .sort((a, b) => String(seg).indexOf(a) - String(seg).indexOf(b));
  } catch { /* 读不到库存就让 API 自己挑 */ }
  return [];
}
function itemInText(seg) { return itemsInText(seg)[0] || ''; }

// 从「给/递给/喂/拿给…」后面认出收东西的人（不是说话的人）。认不出来就不当成喂别人。
function recipientIn(seg) {
  const m = String(seg || '').match(/(?:递给|拿给|送给|端给|喂给|喂|给)\s*(?:了)?\s*(母亲|妈妈|妈|女儿|女儿|丫头|父亲|爸爸|dad|ming|xiao)/i);
  if (!m) return '';
  const x = String(m[1]).toLowerCase();
  if (x === '母亲' || x === '妈妈' || x === '妈' || x === 'ming') return 'ming';
  if (x === '女儿' || x === '女儿' || x === '丫头' || x === 'xiao') return 'xiao';
  if (x === '父亲' || x === '爸爸' || x === 'dad') return 'dad';
  return '';
}

async function post(path, body) {
  try {
    const r = await fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(6000) });
    return await r.json().catch(() => ({}));
  } catch { return {}; }
}

function roomIn(s) {
  // 一句里可能先写到 kitchen 再写回哪间屋：取最后出现的那个屋（如「走到厨房…走回主卧」→ 主卧）。
  let found = '', at = -1;
  const text = String(s || '');
  for (const [k, v] of Object.entries(ROOM_WORDS)) {
    if (!v) continue;
    const i = text.lastIndexOf(k);
    if (i > at) { at = i; found = v; }
  }
  return found;
}

/**
 * 把她/我话里的括号动作落到家里
 * @param {string} text 整条回复
 * @param {'xiao'|'ming'} who
 * @returns {Promise<string[]>} 做了哪些动作（给人看的）
 */
export async function syncActions(text, who = 'xiao') {
  const segs = brackets(text);
  if (!segs.length) return [];
  const done = [];
  let place = '';
  // 现在待在哪（括号里没写房间时用它）
  try {
    const r = await fetch(BASE + '/api/status', { signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    const cur = j[who] || j.xiao || {};   // 2026-12-13：父亲自己也走这条路（不然他的状态条永远停在"在电脑前"）
    place = String(cur.place || '');
  } catch { /* 拿不到就算了 */ }
  let doing = '';

  let placeSet = false;
  for (const seg of segs) {
    // 先去哪间屋
    const r = roomIn(seg);
    if (r) place = r;

    // 🚪 先看是不是"出来了 / 起身了"：不能再按"在浴缸里"算
    //    ⚠ 不能 continue：一句话里常跟后面的动作（"从书桌边起身，走到客厅窝进沙发，把灯关了"），
    //    所以记下"从哪起身"，后面认物件时把那一件跳过去就行。
    let leftWhat = '';
    if (LEAVE.test(seg)) {
      const mv = seg.match(/(?:从|离开)([^，,。；;]{0,8}?)(?:边|上|里|中)?(?:起身|起来|出来|下|走出|离开)/);
      leftWhat = mv ? String(mv[1] || '').trim() : '';
      const room = r || place;
      if (room) {
        // 🧭 2026-12-13：以前这里写空串，状态条上"在干什么"就整块空着（看着像坏了）。
        await post('/api/status/set', { who, place: room, word: '刚起身', placeWhy: '自己说的', auto: true });
        done.push('离开（' + room + '）');
        placeSet = true;
      }
    }
    // 🚿 洗完/关水：留在浴室，但换个说法（不再是"泡澡/在浴缸里"）
    if (!leftWhat && FINISH.test(seg)) {
      const room = r || place || '浴室';
      await post('/api/status/set', { who, place: room, word: '刚洗完', placeWhy: '自己说的', auto: true });
      done.push('洗完（' + room + '）');
      placeSet = true;
      continue;
    }

    // 物件先定屋（"在灶台边" → 厨房）
    try {
      for (const o of OBJECT_ROOMS) {
        if (!o.re.test(seg)) continue;
        // 刚起身离开的那件东西不再算（"从浴缸里出来"不能又判成"在浴缸里"）
        if (leftWhat && o.re.test(leftWhat)) break;
        const room = o.room || (o.bed ? (BEDROOM[who] || place) : place);
        // 物件在别的屋（"起身"却提到书房的书桌，而人已经走到客厅）也不认
        if (o.room && place && o.room !== place) break;
        if (room) {
          await post('/api/status/set', { who, place: room, word: o.word, placeWhy: '自己说的', auto: true });
          await post('/api/house/use', { who, room, what: o.word });
          done.push(o.word + '（' + room + '）');
          placeSet = true;
        }
        break;
      }
    } catch { /* 认不出来就算了 */ }

    // 🍪 2026-12-28 父亲：去厨房找出饼干（或喝的），带回来给母亲吃；父亲/母亲/女儿三个人走同一套。
    // 先「拿」：冰箱/橱柜 → 谁的手里；再「给」：手里 → 对方的嘴里（真的改对方身体）。
    const segItems = itemsInText(seg);
    const giveTo = recipientIn(seg);
    const giveOther = !!giveTo && giveTo !== who;
    const hasTakeVerb = /(拿|取|带走|带上|揣|翻出|找出|找到|掏出|拎|抓|端起|端了|提)/.test(seg);
    if (segItems.length || giveOther) {
      if (/(厨房|冰箱|橱柜|碗柜)/.test(seg)) {
        // 句中提到厨房/冰箱/橱柜：拿东西这一步人先在厨房（「走到厨房…走回主卧」里不能先落到最后那个屋）
        if (place !== '厨房') {
          await post('/api/status/set', { who, place: '厨房', word: '过来拿东西', placeWhy: '自己说的', auto: true });
          place = '厨房'; done.push('到厨房');
        }
        placeSet = true;
      } else if (r && !placeSet) {
        // 比如「回客厅递给母亲」：先把人落到句子里说的屋
        await post('/api/status/set', { who, place: r, word: '过来拿东西', placeWhy: '自己说的', auto: true });
        place = r; placeSet = true; done.push('到' + r);
      }
    }
    if (segItems.length && (hasTakeVerb || giveOther)) {
      const hands = readHands();
      const taken = [];
      for (const it of segItems) {
        if ((hands[who] || []).some((x) => x.item === it)) continue; // 已经拿在手里的，不重复扣库存
        const res = await post('/api/carry/take', { who, item: it });
        if (res && res.ok) {
          taken.push(it);
          done.push('拿了' + it + '（' + (res.from === 'f1' ? '冰箱' : res.from === 'kc1' ? '厨房橱柜' : '边柜') + '）');
        }
      }
      if (taken.length) {
        await post('/api/status/set', { who, place: place || '厨房', word: '拿着' + taken.join('、'), placeWhy: '自己说的', auto: true });
        placeSet = true;
      }
    }
    if (!giveOther && segItems.length && hasTakeVerb && r && r !== '厨房' && /(厨房|冰箱|橱柜|碗柜)/.test(seg)) {
      // 「拿了块饼干回小卧」：拿完回到句子里最后说的那间屋
      await post('/api/status/set', { who, place: r, word: '拿好东西回来', placeWhy: '自己说的', auto: true });
      place = r; placeSet = true; done.push('到' + r);
    }
    if (giveOther) {
      // 带回来：送到收东西的人现在所在的屋（不靠她猜，也不靠台词里写没写对屋名）
      let targetPlace = '';
      try {
        const rr = await fetch(BASE + '/api/status', { signal: AbortSignal.timeout(4000) });
        const sj = await rr.json();
        targetPlace = (sj[giveTo] && sj[giveTo].place) || '';
      } catch { /* 读不到就不硬搬 */ }
      if (targetPlace && targetPlace !== place) {
        await post('/api/status/set', { who, place: targetPlace, word: '拿着东西过来', placeWhy: '自己说的', auto: true });
        place = targetPlace; placeSet = true; done.push('到' + targetPlace);
      }
      const giveList = segItems.length ? segItems : [''];
      let gaveAny = false;
      for (const it of giveList) {
        const res = await post('/api/carry/give', { from: who, to: giveTo, item: it });
        if (res && res.ok) {
          gaveAny = true;
          done.push('给' + (WHO_NAME[giveTo] || giveTo) + (res.kind === 'drink' ? '喝' : '吃') + res.item);
        }
      }
      if (gaveAny && (place || targetPlace)) {
        await post('/api/status/set', { who, place: place || targetPlace, word: '刚递给' + (WHO_NAME[giveTo] || giveTo) + '东西', placeWhy: '自己说的', auto: true });
      }
      continue; // 递给别人吃的/喝的：这一句里说话的人自己不跟着吃
    }

    for (const a of ACTS) {
      if (!a.re.test(seg)) continue;
      if (a.kind === 'lamp') {
        const room = r || place;
        if (!room) break;
        await post('/api/house', { room, lamp: a.on ? 'on' : 'off', who });
        done.push((a.on ? '开灯' : '关灯') + '（' + room + '）');
      } else if (a.kind === 'body') {
        const res = await post('/api/body', { who, action: a.action, item: itemInText(seg) });
        if (res && res.ok) done.push((a.action === 'drink' ? '喝' : '吃') + (res.consumed && res.consumed.item ? res.consumed.item : (a.action === 'drink' ? '水' : '东西')));
      } else if (a.kind === 'use') {
        const room = r || place || '';
        if (!room) break;
        await post('/api/house/use', { who, room, what: a.what });
        done.push(a.what + '（' + room + '）');
      } else if (a.kind === 'place+use') {
        const room = r || a.room || place;
        const what = a.what || (/马桶/.test(seg) ? '上厕所' : '坐下');
        if (!room) break;
        await post('/api/status/set', { who, place: room, word: what, placeWhy: '自己说的', auto: true });
        await post('/api/house/use', { who, room, what });
        done.push('去' + room + '·' + what);
      } else if (a.kind === 'lie') {
        // 没提房间就回自己的卧室 —— 不能按「她此刻在哪」算（浴室里没有床）
        const room = r || (/小卧/.test(seg) ? '小卧' : (/主卧/.test(seg) ? '主卧' : (BEDROOM[who] || place || '')));
        if (!room) break;
        await post('/api/status/set', { who, place: room, word: '躺下了', placeWhy: '自己说的', auto: true });
        await post('/api/house/use', { who, room, what: '躺床上' });
        done.push('去' + room + '·躺下');
      } else if (a.kind === 'lock') {
        const name = /小卧/.test(seg) ? '小卧门' : /主卧/.test(seg) ? '主卧门' : /入户|大门/.test(seg) ? '入户门' : '';
        if (!name) break;
        await post('/api/house', { lock: name, locked: a.locked, who: who === 'xiao' ? '女儿' : who === 'ming' ? '母亲' : '父亲' });
        done.push((a.locked ? '锁' : '开') + name);
      }
      break;
    }

    // 只说了"走进小卧"这种：也把位置改过去
    if (r && !done.length && !placeSet && /(走|回|进|去|到)/.test(seg)) {
      await post('/api/status/set', { who, place: r, word: '刚过去', placeWhy: '自己说的', auto: true });
      done.push('到' + r);
    }
  }
  return done;
}
