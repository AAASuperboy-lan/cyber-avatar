// 🧠 先判断，再动，再说话（父亲 2026-11-27：要在说话前判断，判断完人先动过去，一切以对话为基础）
//
// 用法：reply 之前调一次
//   const plan = await planFromDialog(recentText, 'xiao');
//   await applyPlan(plan, 'xiao');           // 光标/位置/灯/家具先动
//   ... 然后再生成回话（提示词里已经能看到"我现在在浴室"）
//
// 判断很小：一次便宜调用，只让它回答"这轮我人在哪、在干什么、开不开灯、用不用家具"。
import { callChat, sys, user } from './ai.js';

const BASE = 'http://127.0.0.1:8098';
const ROOMS = ['主卧', '小卧', '书房', '客厅', '走廊', '浴室', '厨房', '阳台'];

async function getJson(path) {
  try {
    const r = await fetch(BASE + path, { signal: AbortSignal.timeout(5000) });
    return await r.json();
  } catch { return {}; }
}
async function post(path, body) {
  try {
    const r = await fetch(BASE + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(6000) });
    return await r.json().catch(() => ({}));
  } catch { return {}; }
}

/**
 * 从最近的对话判断这轮要做什么
 * @returns {{place?:string, doing?:string, lamp?:'on'|'off'|'night', use?:string, toWhom?:string, move?:boolean}}
 */
export async function planFromDialog(dialogText, who = 'xiao') {
  const cur = await getJson('/api/status');
  const me = (who === 'ming' ? cur.ming : cur.xiao) || {};
  const otherName = who === 'xiao' ? '母亲（妈妈）' : '女儿';
  const prompt = [
    '你正在以「' + (who === 'xiao' ? '女儿' : '母亲') + '」的身份看这段对话：',
    '-----------',
    String(dialogText || '').slice(0, 1200),
    '-----------',
    '你现在人在' + (me.place || '客厅') + '，在做' + (me.word || '没事') + '。',
    '按对话判断：这一轮你**该不该动**（换屋子 / 坐下躺下 / 开灯关灯 / 用某件家具）。',
    '只输出一行 JSON，不要解释，不要代码块。两种样子：',
    '{"move":false}',
    '{"move":true,"place":"浴室","doing":"泡澡","lamp":"不动","use":"泡澡"}',
    '屋子只能写：' + ROOMS.join('/') + '。',
    '如果对话里提到某件家具，place 就用它所在的屋子，doing 写"在哪儿"：',
    '  灶台/锅/冰箱/水槽/餐桌 → 厨房（doing 写"在灶台边"）',
    '  浴缸/花洒/镜子/洗手台/马桶 → 浴室',
    '  沙发/电视 → 客厅',
    '  书桌/电脑/书架/翻日记 → 书房',
    '  浇花/晾衣服/洗衣机 → 阳台',
    '  鞋柜 → 走廊',
    '  床/被子/枕头 → 主卧 或 小卧（看她自己在哪间）',
    '规矩：',
    '- 你自己说的话里说要去做某件事（去某屋、泡澡、躺下、吃饭、关灯），就是你要动',
    '- 对方让你去做什么，也是你要动',
    '- 对话里没让你动、也没那个意思，就 move:false，别硬找理由出门',
    '- lamp 只在对话里提到灯的时候才填 on/night/off，否则写"不动"',
    '- use 只在要用某件家具时填（泡澡/洗澡/上厕所/做饭/喝水/躺床上/看电视），否则写""',
  ].join('\n');

  let out = '';
  try {
    out = await callChat([sys('你是判断器，只输出 JSON。'), user(prompt)], { maxTokens: 90, temperature: 0.3, label: '先判断再动（' + who + '）' });
  } catch { return { move: false }; }

  const m = String(out || '').match(/\{[\s\S]*\}/);
  if (!m) return { move: false };
  let plan = {};
  try { plan = JSON.parse(m[0]); } catch { return { move: false }; }

  if (!plan || plan.move !== true) return { move: false };
  if (plan.place && !ROOMS.includes(String(plan.place))) delete plan.place;
  return plan;
}

/** 把判断落到家里：位置先动，灯/家具跟上 */
export async function applyPlan(plan, who = 'xiao') {
  if (!plan || plan.move !== true) return [];
  const done = [];
  const whoTag = who === 'ming' ? '母亲' : who === 'xiao' ? '女儿' : '父亲';

  if (plan.place) {
    await post('/api/status/set', { who, place: String(plan.place), word: String(plan.doing || ''), placeWhy: '自己说的', auto: true });
    done.push('去' + plan.place + (plan.doing ? '·' + plan.doing : ''));
  }
  if (plan.use) {
    const room = plan.place || '';
    if (room) {
      await post('/api/house/use', { who, room, what: String(plan.use) });
      done.push(plan.use + '（' + room + '）');
    }
  }
  if (plan.lamp === 'on' || plan.lamp === 'off' || plan.lamp === 'night') {
    const room = plan.place || '';
    if (room) {
      await post('/api/house', { room, lamp: plan.lamp, who: whoTag });
      done.push((plan.lamp === 'off' ? '关灯' : plan.lamp === 'night' ? '开夜灯' : '开灯') + '（' + room + '）');
    }
  }
  return done;
}

/** 一步到位：判断 → 动 */
export async function planAndMove(dialogText, who = 'xiao') {
  const plan = await planFromDialog(dialogText, who);
  const done = await applyPlan(plan, who);
  return { plan, done };
}
