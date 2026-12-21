// 🗣 说话走哪条路（父亲 2026-11-27：住得近就能当面/隔门喊；锁了门、或者隔得远，只能手机）
//
// 规则：
//   同一间屋          → 当面
//   相邻两间、门开着    → 隔着门/墙喊（声音传过去）
//   相邻两间、门锁着    → 手机
//   隔着好几间         → 手机
import { lockState } from './house.js';

// 谁和谁之间隔着哪扇门（按家的实际布局）
const ADJ = [
  ['主卧', '走廊', '主卧门'],
  ['书房', '走廊', '书房门'],
  ['客厅', '走廊', '客厅门'],
  ['小卧', '走廊', '小卧门'],
  ['浴室', '走廊', '浴室门'],
  ['厨房', '走廊', '厨房门'],
  ['厨房', '阳台', '阳台门'],
];

function doorBetween(a, b) {
  for (const [x, y, d] of ADJ) {
    if ((x === a && y === b) || (x === b && y === a)) return d;
  }
  return '';
}

/**
 * @returns {{ mode:'当面'|'喊'|'手机', door:string, why:string }}
 */
export function talkRoute(from, to, locks = null) {
  const a = String(from || '').trim();
  const b = String(to || '').trim();
  if (!a || !b) return { mode: '手机', door: '', why: '不知道在哪' };
  if (a === b) return { mode: '当面', door: '', why: '都在' + a };

  const d = doorBetween(a, b);
  if (!d) return { mode: '手机', door: '', why: a + '和' + b + '隔着好几间' };

  const lk = locks || lockState();
  const locked = !!(lk[d] && lk[d].locked);
  if (locked) return { mode: '手机', door: d, why: d + '锁着，声音过不去' };
  return { mode: '喊', door: d, why: '隔着' + d + '，能喊到' };
}

/** 给提示词用的一句话 */
export function talkLine(myRoom, otherRoom, otherName = '对方') {
  const r = talkRoute(myRoom, otherRoom);
  if (r.mode === '当面') return '你和' + otherName + '都在' + myRoom + '，说话是当面说的。';
  if (r.mode === '喊') return '你和' + otherName + '隔着' + r.door + '，能隔着门喊话（声音传得过去）。';
  return '你和' + otherName + '这样说话只能走手机（' + r.why + '）。';
}
