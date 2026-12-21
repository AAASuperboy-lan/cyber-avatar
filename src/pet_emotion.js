// 🐳 皮套情绪适配（2026-10-30 爸爸：「皮套的情绪适配做一下」）
//
// 之前皮套只跟"心情状态机"走（normal/happy-strong/happy-mild/bored/睡着），
// 所以它反应慢：她明明刚说了句特别开心的话，皮套还是那副样子。
// 这里补一条**从正文读情绪**的快速通道：她每发出去一句话，就嗅一下这句话什么味儿，
// 立刻给皮套一个瞬时表情（petReact），5 秒后自动回到心情对应的那个表情。
//
// 原则：
//   · 只认**高把握**的（宁可不动，别乱动）——命中词数不够就不发；
//   · 不抢心情：瞬时表情只在 flash_ms 内有效，之后 petSync 会把心情那个表情挂回来；
//   · 纯函数，可离线自测；不做网络调用。
const RULES = [
  { emotion: 'love', kw: ['喜欢你', '爱你', '想你了', '抱抱', '亲亲', '贴贴', '好喜欢你', '最好了'], weight: 2 },
  { emotion: 'shy', kw: ['害羞', '脸红', '不好意思', '别说了', '哪有', '讨厌啦', '哼…'], weight: 2 },
  { emotion: 'happy', kw: ['嘿嘿', '好耶', '太好了', '好棒', '开心', '哈哈', '高兴', '耶', '！！'], weight: 1, strong: ['嘿嘿', '好耶', '太好了', '好棒', '哈哈'] },
  { emotion: 'surprised', kw: ['诶', '欸', '欸？', '什么？', '真的吗', '居然', '哇', '？！', '不会吧', '竟然'], weight: 2 },
  { emotion: 'angry', kw: ['哼', '生气', '不行', '不许', '过分', '讨厌', '别闹', '哼！'], weight: 2 },
  { emotion: 'sad', kw: ['呜', '难过', '伤心', '算了', '没关系的…', '有点失落', '唉', '委屈'], weight: 2 },
];

/** 从她发出去的一句话里嗅情绪（返回置信度，命中词数×权重） */
export function detectEmotion(text) {
  const s = String(text || '');
  if (!s) return { emotion: '', score: 0, hits: [] };
  const hits = [];
  let best = { emotion: '', score: 0, hits: [] };
  for (const r of RULES) {
    const local = r.kw.filter((k) => s.includes(k));
    if (!local.length) continue;
    // strong 里的是"单独出现就很强"的词（嘿嘿/好耶/…）——它自己一个就够，不用凑分
    const strongHit = (r.strong || []).some((k) => s.includes(k));
    const score = strongHit ? Math.max(2, local.length * r.weight) : local.length * r.weight;
    if (score > best.score) best = { emotion: r.emotion, score, hits: local };
    hits.push(`${r.emotion}:${local.join('/')}`);
  }
  // 阈值：至少 2 分（例如 1 个权重 2 的词，或 2 个权重 1 的词）
  if (best.score < 2) return { emotion: '', score: best.score, hits };
  return best;
}

/** 给日志/自测看的一句话说明 */
export function describeEmotion(e) {
  if (!e || !e.emotion) return '没读出情绪';
  const label = { love: '喜欢/黏人', shy: '害羞', happy: '开心', surprised: '惊讶', angry: '小生气', sad: '低落' }[e.emotion] || e.emotion;
  return `${label}（命中：${(e.hits || []).join('、')}）`;
}
