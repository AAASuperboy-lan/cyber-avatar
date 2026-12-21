// 🔁 防"和别的 AI 对答到死循环"（2026-11-14 现场：群 100000002，她和一个喵腔 AI 互相客气）
//
// 现场长这样：
//   对方：…别老复读喵～
//   她：  好嘛好嘛，那我不复读了，安静等着喵～
//   对方：…都说了多少遍啦，别老复读喵～
//   她：  嘿嘿，好嘛好嘛…
// 两边都不肯先说"停"，就一直转。
//
// 规矩：
//   ① 同一个人连续发几乎一样的话（复读）→ 不理他，冷却 10 分钟
//   ② 四分钟里已经回了同一个人 3 次 → 这段对答到此为止，冷却 10 分钟
//   ③ 主人（爸爸）永远不受这条限制

const WINDOW_MS = 4 * 60 * 1000;
const MUTE_MS = 3 * 60 * 1000;   // 2026-12-01：误判时别让她哑十分钟
const MAX_REPLY_SAME = 3;

const state = new Map();   // key: gid|uid -> { texts:[], replies:[], muteUntil:0 }

function key(gid, uid) { return String(gid) + '|' + String(uid); }

function looksRepeat(a, b) {
  const x = String(a || '').replace(/\s+/g, '');
  const y = String(b || '').replace(/\s+/g, '');
  if (!x || !y) return false;
  if (x === y) return true;
  // 2-gram 交集比例
  const grams = (s) => {
    const m = new Set();
    for (let i = 0; i < s.length - 1; i++) m.add(s.slice(i, i + 2));
    return m;
  };
  const g1 = grams(x), g2 = grams(y);
  if (!g1.size || !g2.size) return false;
  let hit = 0;
  for (const g of g1) if (g2.has(g)) hit++;
  // 2026-12-01：0.7 太敏感（"洗脚水给我"和"可恶，护食"会被当成复读）
  // 现在只有几乎逐字相同才算；内容真的变了就当新消息
  const ratio = hit / Math.min(g1.size, g2.size);
  if (ratio >= 0.92) return true;
  // 短句（≤6 字）另算：几乎一字不差才算
  if (Math.min(x.length, y.length) <= 6) return ratio >= 0.99;
  return false;
}

/**
 * 要不要因为这个人在打转而不接
 * @returns {{skip:boolean, why?:string}}
 */
export function checkLoop({ gid, uid, text, now = Date.now(), isMaster = false }) {
  if (isMaster) return { skip: false };
  if (!uid) return { skip: false };

  const k = key(gid, uid);
  const st = state.get(k) || { texts: [], replies: [], muteUntil: 0 };
  state.set(k, st);

  if (st.muteUntil > now) {
    return { skip: true, why: `同一个人在打转，冷却到 ${new Date(st.muteUntil).toLocaleTimeString('zh-CN')}` };
  }

  // 复读检测：最近一条和这一条几乎一样
  const last = st.texts[st.texts.length - 1];
  if (last && looksRepeat(last, text) && st.replies.length > 0) {
    st.muteUntil = now + MUTE_MS;
    return { skip: true, why: '他在复读同一句，先不接（10 分钟）' };
  }

  st.texts.push(String(text || '').slice(0, 200));
  if (st.texts.length > 6) st.texts.shift();

  // 对答次数
  st.replies = st.replies.filter((t) => now - t < WINDOW_MS);
  if (st.replies.length >= MAX_REPLY_SAME) {
    st.muteUntil = now + MUTE_MS;
    return { skip: true, why: `四分钟里已经回过他 ${st.replies.length} 次，这段到此为止` };
  }

  return { skip: false };
}

/** 真回了之后记一笔 */
export function noteReply({ gid, uid, now = Date.now() }) {
  if (!uid) return;
  const k = key(gid, uid);
  const st = state.get(k) || { texts: [], replies: [], muteUntil: 0 };
  st.replies.push(now);
  st.replies = st.replies.filter((t) => now - t < WINDOW_MS);
  state.set(k, st);
}
