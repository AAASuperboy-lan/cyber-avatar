// 👗 2026-12-07 父亲：「她在对话里说'我换睡衣了'就真换」
// 从一句话里认出"换衣服"这件事，落到 /api/status/set。
// 保守原则：只认衣柜里真有的那几件 + 明确的穿/脱动词；认不准就不动。
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// 衣柜里真有的东西（两边合起来；长名字放前面，先匹配长的）
const ITEMS = [
  ['白色棉t', '上衣'], ['黑色高领', '上衣'], ['条纹长袖', '上衣'], ['睡裙', '上衣'],
  ['睡衣', '上衣'], ['浴衣', '上衣'],
  ['灰色家居裤', '下身'], ['黑色长裤', '下身'], ['深蓝牛仔裤', '下身'], ['睡裤', '下身'], ['短裤', '下身'],
  ['深灰开衫', '外套'], ['米白毛衣', '外套'], ['黑色薄外套', '外套'],
  ['白丝', '袜'], ['黑丝', '袜'], ['棉袜', '袜'], ['短袜', '袜'], ['光腿', '袜'],
  ['白色运动鞋', '鞋'], ['黑色靴子', '鞋'], ['拖鞋', '鞋'], ['光脚', '鞋'],
  ['细银链', '配饰'], ['发带', '配饰'], ['发绳', '配饰'], ['围巾', '配饰'],
];
// 口语叫法 → 衣柜里的名字
const ALIAS = [
  [/白t|白T|棉t|棉T|短袖/, '白色棉t'],
  [/毛衣/, '米白毛衣'],
  [/开衫/, '深灰开衫'],
  [/牛仔/, '深蓝牛仔裤'],
  [/家居裤|睡裤/, null],   // 睡裤另有名字，交给 ITEMS 精确匹配
  [/运动鞋/, '白色运动鞋'],
  [/靴/, '黑色靴子'],
];

const WEAR = /换|穿|套上|披上|配上|系上/;
const TAKE_OFF = /脱|摘|不穿|不戴|收起来/;
// 🐟 2026-12-07：实测抓到的误判 —— 她说"睡衣等会儿再换嘛""等吃饱再换嘛"，系统照样给她换了。
//    "等…再换""还没换""不换"都是没换，一律不动；只有"已经换/换好了"才算数。
const NOT_NOW = /等[会儿下]|一会儿|待会|稍后|还没|没换|不换|不想换|懒得换|不打算换/;
const DEFER = /再换/;
const DONE_ALREADY = /已经换|换好了|换上了|穿好了|换过了/;
// 只说了"哪个部位"没说哪一件（"外套脱了""袜子脱了"）
const SLOT_WORDS = [
  [/外套/, '外套'], [/上衣|衣服|T恤|t恤/, '上衣'], [/下身|裤子|长裤/, '下身'],
  [/袜子|袜/, '袜'], [/鞋子|鞋/, '鞋'], [/配饰|发饰/, '配饰'],
];

function pick(sentence) {
  // 长的先匹配，避免"睡裙"被"裙"这种短词吃掉
  for (const [name, slot] of ITEMS) if (sentence.includes(name)) return { slot, item: name };
  for (const [re, mapped] of ALIAS) {
    const m = sentence.match(re);
    if (!m) continue;
    if (!mapped) continue;
    const hit = ITEMS.find(([n]) => n === mapped);
    if (hit) return { slot: hit[1], item: hit[0] };
  }
  return null;
}

/**
 * 她这句话里是不是在说换衣服。
 * @returns {{slot:string,item:string}|null}
 */
export function gearFromText(text) {
  const s = String(text || '');
  if (!s || s.length > 90) return null;          // 太长的（大段叙述）不动，免误判
  const hit = pick(s);
  const off = TAKE_OFF.test(s);
  const wear = WEAR.test(s);
  if (NOT_NOW.test(s)) return null;           // "等会儿再换""还没换"——说了没换
  if (DEFER.test(s) && !DONE_ALREADY.test(s)) return null;   // "等吃饱再换嘛""洗完再换睡衣"
  if (hit) {
    if (off && !wear) return { slot: hit.slot, item: '无' };   // "我把毛衣脱了"
    if (wear) return hit;                                      // "我换睡衣了"
    return null;                                               // 只提到，不动
  }
  if (off) {                                                   // "外套脱了"（没说哪一件）
    for (const [re, slot] of SLOT_WORDS) if (re.test(s)) return { slot, item: '无' };
  }
  return null;
}

/** 她说"换好了""穿上了"，但没说是哪件——就用父亲刚才让她换的那件 */
const DONE = /换好|换上了|穿好了|换过了|已经换|这就换|去换|穿上了|调好了/;

export function gearFromExchange(request, reply) {
  const direct = gearFromText(reply);
  if (direct) return direct;
  if (!DONE.test(String(reply || ''))) return null;
  return gearFromText(request);          // 请求里带着具体那件（"把睡衣换上"）才算
}

/** 认出来了就真写进状态（手动换 → 上锁一小时，别被场景换衣盖掉） */
export async function applyGearFromText(who, text, request) {
  const g = request ? gearFromExchange(request, text) : gearFromText(text);
  if (!g) return null;
  try {
    const cfg = JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8'));
    const pin = String((cfg.bridge || {}).phone_pin || '');
    const body = { who };
    body.slot = g.slot;
    body.item = g.item;
    const r = await fetch('http://127.0.0.1:8098/api/status/set', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'xiao_pin=' + pin },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(6000),
    });
    return (await r.json()).ok ? g : null;
  } catch { return null; }
}
