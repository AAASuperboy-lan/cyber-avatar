// 🗄 柜子里的东西（2026-12-20 父亲：「可以试试」——真的能拿、能放）
//
// 以前柜子打开是画死的图。现在每个柜子有一份清单：data/house/storage.json
//   读：GET /api/storage
//   拿：POST /api/storage/take { key, item }
//   放：POST /api/storage/put  { key, item }
// 3D 里照这份清单画（拿掉一件，柜子里就少一件）。
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, 'data', 'house');
const FILE = join(DIR, 'storage.json');
const HANDS_FILE = join(DIR, 'hands.json');

export const DEFAULT_STORAGE = {
  n1: ['手机', '眼镜', '书', '母亲的日记'],
  n2: ['手机', '眼镜', '书'],
  n3: ['耳机盒', '手机', '发圈'],
  c1: ['被子', '换洗衣物', '毛巾'],
  c2: ['文件夹', '文件夹', '纸堆'],
  c3: ['饮料瓶', '杯子', '零食'],
  kc1: ['米缸', '盘子', '碗', '杯子', '挂面', '饼干', '茶叶', '蜂蜜'],
  f1: ['牛奶', '酸奶', '苹果', '鸡蛋', '青菜', '剩菜', '果汁', '矿泉水'],
};

export const STORAGE_LABELS = {
  n1: '主卧床头柜（左）', n2: '主卧床头柜（右）', n3: '小卧床头柜', c1: '主卧矮柜',
  c2: '书房文件柜', c3: '客厅边柜', kc1: '厨房橱柜', f1: '厨房冰箱',
};

const clean = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 16);
const DRINK_RE = /矿泉水|牛奶|酸奶|果汁|饮料|茶叶|蜂蜜|咖啡|豆浆|茶/;
const EAT_RE = /苹果|鸡蛋|青菜|剩菜|挂面|饼干|零食|酸奶|面包|蛋糕|饭|面|水果/;

/** 是喝的、吃的，还是都不能（null）。 */
export function itemKind(name) {
  const n = String(name || '');
  if (EAT_RE.test(n)) return 'eat';
  if (DRINK_RE.test(n)) return 'drink';
  return '';
}

/** 谁手里正拿着什么（从柜子/冰箱拿出来、还没吃掉或交给别人）。 */
export function readHands() {
  const out = { xiao: [], ming: [], dad: [] };
  try {
    if (existsSync(HANDS_FILE)) {
      const j = JSON.parse(readFileSync(HANDS_FILE, 'utf8'));
      for (const w of Object.keys(out)) {
        if (!Array.isArray(j[w])) continue;
        out[w] = j[w].map((x) => (typeof x === 'string' ? { item: x, from: '', at: 0 } : x))
          .filter((x) => x && x.item).map((x) => ({ item: clean(x.item), from: String(x.from || '').slice(0, 8), at: Number(x.at) || 0 }))
          .filter((x) => x.item).slice(0, 6);
      }
    }
  } catch { /* 读不到就是空手 */ }
  return out;
}

function saveHands(h) {
  try { mkdirSync(DIR, { recursive: true }); writeFileSync(HANDS_FILE, JSON.stringify(h, null, 1), 'utf8'); } catch { /* ignore */ }
}

export function readStorage() {
  try {
    if (existsSync(FILE)) {
      const j = JSON.parse(readFileSync(FILE, 'utf8'));
      const out = {};
      for (const k of Object.keys(DEFAULT_STORAGE)) {
        out[k] = Array.isArray(j[k]) ? j[k].map(clean).filter(Boolean).slice(0, 12) : DEFAULT_STORAGE[k].slice();
      }
      return out;
    }
  } catch { /* 读不到用默认 */ }
  return JSON.parse(JSON.stringify(DEFAULT_STORAGE));
}

export function takeItem(key, item) {
  if (!DEFAULT_STORAGE[key]) return { ok: false, error: '没有这个柜子' };
  const st = readStorage();
  const name = clean(item);
  const i = st[key].indexOf(name);
  if (i < 0) return { ok: false, error: '柜子里没有这个' };
  st[key].splice(i, 1);
  save(st);
  return { ok: true, taken: name, items: st[key] };
}

export function putItem(key, item) {
  if (!DEFAULT_STORAGE[key]) return { ok: false, error: '没有这个柜子' };
  const name = clean(item);
  if (!name) return { ok: false, error: '没写放什么' };
  const st = readStorage();
  if (st[key].length >= 12) return { ok: false, error: '柜子满了' };
  st[key].push(name);
  save(st);
  return { ok: true, added: name, items: st[key] };
}

/** 2026-12-28：真正能吃的/喝的——从冰箱(f1)、厨房橱柜(kc1)、客厅边柜(c3)里拿。
 *  被吃掉/喝掉就从库存里扣掉一件；没库存就失败，避免"空气吃喝"。 */
export function consume(kind, wanted = '', who = '') {
  const w = ['xiao', 'ming', 'dad'].includes(String(who)) ? String(who) : '';
  const want = String(wanted || '').trim();
  // 手里已经拿着对应的吃的/喝的：先吃自己手里的，不重复从柜子扣。
  if (w) {
    const hands = readHands();
    const arr = hands[w] || [];
    let hi = want ? arr.findIndex((x) => x.item === want && itemKind(x.item) === kind) : -1;
    if (hi < 0) hi = arr.findIndex((x) => itemKind(x.item) === kind);
    if (hi >= 0) {
      const got = arr.splice(hi, 1)[0];
      saveHands(hands);
      return { ok: true, item: got.item, from: 'hand' };
    }
  }
  const st = readStorage();
  const keys = ['f1', 'kc1', 'c3'];
  const okName = (n) => (kind === 'drink' ? DRINK_RE.test(n) : EAT_RE.test(n));
  let pick = null;
  if (want) {
    for (const k of keys) {
      const i = st[k].findIndex((x) => x === want);
      if (i >= 0 && okName(st[k][i])) { pick = { k, i }; break; }
    }
  }
  if (!pick) {
    for (const k of keys) {
      const i = st[k].findIndex(okName);
      if (i >= 0) { pick = { k, i }; break; }
    }
  }
  if (!pick) return { ok: false, error: kind === 'drink' ? '冰箱和橱柜里没有喝的了' : '冰箱和橱柜里没有吃的了' };
  const item = st[pick.k].splice(pick.i, 1)[0];
  save(st);
  return { ok: true, item, from: pick.k };
}

/** 从冰箱/橱柜/边柜拿一件到手里（不直接吃掉）。只接受柜子里真的有的东西。 */
export function takeForHand(who, itemName) {
  const w = ['xiao', 'ming', 'dad'].includes(String(who)) ? String(who) : 'xiao';
  const nm = clean(itemName);
  if (!nm) return { ok: false, error: '要拿什么？' };
  const st = readStorage();
  const keys = ['f1', 'kc1', 'c3'];
  const k = keys.find((kk) => (st[kk] || []).includes(nm));
  if (!k) return { ok: false, error: '冰箱和橱柜里没有「' + nm + '」' };
  const hands = readHands();
  if ((hands[w] || []).length >= 6) return { ok: false, error: '手里拿不下更多了' };
  st[k].splice(st[k].indexOf(nm), 1);
  hands[w].push({ item: nm, from: k, at: Date.now() });
  save(st); saveHands(hands);
  return { ok: true, item: nm, from: k };
}

/** 把手里的一件东西交给另一个人（只是交付；吃/喝效果在 /api/carry/give 里另算）。 */
export function giveHand(fromWho, toWho, itemName = '') {
  const f = ['xiao', 'ming', 'dad'].includes(String(fromWho)) ? String(fromWho) : '';
  const t = ['xiao', 'ming', 'dad'].includes(String(toWho)) ? String(toWho) : '';
  if (!f || !t) return { ok: false, error: '要交给谁？' };
  if (f === t) return { ok: false, error: '自己吃就行，不用递给自己' };
  const hands = readHands();
  const arr = hands[f] || [];
  let i = itemName ? arr.findIndex((x) => x.item === clean(itemName)) : -1;
  if (i < 0 && !itemName) i = arr.length - 1;
  if (i < 0) return { ok: false, error: '手里没有' + (itemName ? '「' + clean(itemName) + '」' : '吃的东西') };
  const got = arr.splice(i, 1)[0];
  saveHands(hands);
  return { ok: true, item: got.item, fromKey: got.from || '', kind: itemKind(got.item) || '' };
}

/** 给提示词用：谁手里正拿着什么。 */
export function carryLine(who) {
  const arr = (readHands()[who] || []);
  if (!arr.length) return '';
  return '手里正拿着：' + arr.map((x) => x.item + (x.from && STORAGE_LABELS[x.from] ? '（来自' + STORAGE_LABELS[x.from] + '）' : '')).join('、');
}

/** 给提示词用：冰箱和厨房橱柜里现在有什么 */
export function stockLine() {
  const st = readStorage();
  const list = (a) => (a && a.length ? a.join('、') : '空');
  return `冰箱：${list(st.f1)}；厨房橱柜：${list(st.kc1)}`;
}

function save(st) {
  try { mkdirSync(DIR, { recursive: true }); writeFileSync(FILE, JSON.stringify(st, null, 1), 'utf8'); } catch { /* ignore */ }
}
