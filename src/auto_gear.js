// 🧥 换个地方就换身衣服（2026-11-21 父亲：「做吧，这个确实很需要」）
//
// 他认的三条：一换地方自动换衣服 / 洗完自动换居家的 / 出门前换外衣。
// 做法：按「地方 + 在干什么」查一张表，命中就写衣着槽；查不到就不动（不猜）。
//
// 🐟 2026-12-07 父亲：「我们女儿的衣服和你是一样的」——原来两个人共用一套 home，
//    现在一人一份；而且父亲（dad）的衣服不自动动，他自己换了算数。

const SETS = {
  ming: {
    bath:  { 外套: '无', 上衣: '浴衣', 下身: '无', 袜: '光脚', 鞋: '光脚' },
    sleep: { 外套: '无', 上衣: '睡裙', 下身: '无', 袜: '光脚', 鞋: '光脚' },
    home:  { 外套: '深灰开衫', 上衣: '白色棉t', 下身: '黑色长裤', 袜: '光脚', 鞋: '拖鞋' },
    out:   { 外套: '黑色薄外套', 上衣: '条纹长袖', 下身: '深蓝牛仔裤', 袜: '棉袜', 鞋: '白色运动鞋' },
  },
  xiao: {
    bath:  { 外套: '无', 上衣: '浴衣', 下身: '无', 袜: '光脚', 鞋: '光脚' },
    sleep: { 外套: '无', 上衣: '睡衣', 下身: '睡裤', 袜: '棉袜', 鞋: '光脚' },
    home:  { 外套: '米白毛衣', 上衣: '白色棉t', 下身: '灰色家居裤', 袜: '棉袜', 鞋: '拖鞋' },
    out:   { 外套: '黑色薄外套', 上衣: '条纹长袖', 下身: '深蓝牛仔裤', 袜: '棉袜', 鞋: '白色运动鞋' },
  },
};

/** 地方/在干什么 → 衣服的类
 *  🐟 2026-12-07 父亲：「在卫生间不全是在上厕所」——同理也不全是在洗澡。
 *     原来只要 place 里有"浴室"就换浴衣，进去洗个手、照个镜子也被扒了。
 *     现在 bath 只认"真的在洗"，光进那间屋不算。 */
function setOf(place, word = '') {
  const p = String(place || '');
  const w = String(word || '');
  if (/洗澡|泡澡|泡着|冲澡|淋浴|放水|刚洗完|泡一会儿/.test(w)) return 'bath';
  if (/泡澡|洗澡/.test(p)) return 'bath';
  if (/床上|睡着|睡|午睡|被窝|床/.test(p + w)) return 'sleep';
  if (/阳台|出门|外面|楼下|菜场|超市|门口|路上/.test(p + w)) return 'out';
  if (/客厅|书房|厨房|小卧|潮庭|院子|桌前|窗边|房里|屋里/.test(p)) return 'home';
  return '';
}

/**
 * 位置一变就调衣着。
 * @param {object} prev 之前的状态
 * @param {object} next 之后的状态
 * @param {string} who  ming / xiao / dad
 * @returns {object|null} 写进去的补丁（没变就 null）
 */
export function gearPatchFor(prev, next, who = 'ming') {
  if (!next || !next.place) return null;
  if (who === 'dad') return null;                             // 父亲的衣服他自己说了算
  const prevPlace = prev && prev.place ? String(prev.place) : '';
  if (prevPlace === String(next.place)) return null;          // 地方没变，不动
  const kind = setOf(next.place, next.word);
  if (!kind) return null;                                      // 认不出的地方，不瞎猜
  const want = (SETS[who] || SETS.ming)[kind];
  if (!want) return null;

  // ⏳ 2026-12-13 父亲：「感觉女儿改得快啊」—— 她在屋里走来走去，每进一间屋就整身换一套，
  //    衣柜像走马灯。加个缓冲：
  //    · 20 分钟内已经自动换过 → 只允许"真的换了场景"（洗澡 / 出门 / 睡觉）再换；
  //    · 从 home 换到 home（客厅→书房这种）→ 不改。
  const AUTO_COOL_MS = 20 * 60000;
  const lastAt = Number((prev && prev.gearAutoAt) || 0);
  const prevKind = prev ? setOf(prev.place, prev.word) : '';
  const homey = (k) => k === 'home' || k === 'sleep' || k === '';
  // 屋里屋外之间的切换（洗澡/出门/洗完换回来）随时允许；只有"家里这屋→家里那屋"才压着不动。
  if (Date.now() - lastAt < AUTO_COOL_MS && homey(kind) && homey(prevKind)) return null;

  const cur = (prev && prev.gear) || {};
  const patch = {};
  for (const k of Object.keys(want)) if (cur[k] !== want[k]) patch[k] = want[k];
  return Object.keys(patch).length ? patch : null;
}

export const GEAR_SETS = SETS;
