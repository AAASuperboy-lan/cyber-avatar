// ⏰ 时间感（2026-11-21 父亲：值守和女儿都不知道今天是礼拜几、几月）
// 一条能给模型看的"现在"，带：日期、星期、上下午、本月进度、今年第几周、今天过了多少。
// 每个通道在拼提示词时调一次就行，别缓存太久（一分钟内的事无所谓）。

const WEEK = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

function partOfDay(h) {
  if (h < 5) return '凌晨';
  if (h < 8) return '早上';
  if (h < 11) return '上午';
  if (h < 13) return '中午';
  if (h < 17) return '下午';
  if (h < 19) return '傍晚';
  if (h < 23) return '晚上';
  return '深夜';
}

/** 今年第几周（ISO 周） */
function isoWeek(d) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - yearStart) / 86400000 + 1) / 7);
}

/**
 * @param {Date} now
 * @returns {string} 给提示词用的一段（不带标题，调用方自己加）
 */
export function timeText(now = new Date()) {
  const h = now.getHours();
  const m = String(now.getMinutes()).padStart(2, '0');
  const y = now.getFullYear(), mo = now.getMonth() + 1, d = now.getDate();
  const daysInMonth = new Date(y, mo, 0).getDate();
  const leftInMonth = daysInMonth - d;
  const week = isoWeek(now);
  const minutesToday = h * 60 + Number(m);

  const lines = [
    `- 现在是 ${h} 点 ${m} 分（${y} 年 ${mo} 月 ${d} 日 ${WEEK[now.getDay()]}，${partOfDay(h)}）`,
    `- 这个月：${mo} 月的第 ${d} 天，还剩 ${leftInMonth} 天`,
    `- 今年：第 ${week} 周，今年过了 ${Math.round((((now - new Date(y, 0, 1)) / 86400000) + 1))} 天`,
    `- 今天：已经过了 ${h} 小时 ${m} 分，离午夜还有 ${Math.floor((1440 - minutesToday) / 60)} 小时 ${String(1440 - minutesToday).padStart(2, '0') === '0' ? '0' : String((1440 - minutesToday) % 60).padStart(2, '0')} 分`,
    `- 问到"几点"就照第一行答（${h}:${m}），别自己四舍五入成"下午三点多"`,
  ];
  return lines.join('\n');
}

/** 带标题的整段（大多数地方直接用这个） */
export function timeBlock(now = new Date()) {
  return `【现在是什么时候（这个不准就全错，必须认）】\n${timeText(now)}`;
}
