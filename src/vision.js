// 🖼 看图（视觉）—— 只走「原生多模态 API」，本机 OCR 兜底
// ─────────────────────────────────────────────────────────────────────────────
// 2026-10-13 爸爸："识图现在应该不是走豆包吧，如果不是这条线，就把这条线删干净"
//   → 原来那条「把图塞进桌面豆包、用 CDP 读它的 DOM 当文字」的桌面路线**已整条删除**
//     （连同 doubaoStatus/openDoubao/doubaoEval/doubaoStart/doubaoAskImage/
//       extractDoubaoAnswer/doubaoScreenshot/doubaoUiDump 和 config.doubao 那一整块）。
//     现在的两条路：
//       ① 视觉模型 API（config.vision 的 base_url + api_key + model）—— 推荐：1~3 秒、不弹窗、
//          能读字也能说画面（DeepSeek 原生多模态 deepseek-chat，2026-10-05 实测同一张图 6/6 全对）。
//       ② 本机 OCR（Windows.Media.Ocr，见 pc_tools.windowsOcr）—— 只认字、看不见画面；
//          API 没配 / mode=ocr 时用它兜底，不会"全瞎"。
//
// 用法（进程内）：
//   const r = await readImageText('C:\\...\\a.png', '这张图里是什么？', { cfg });
//   // → { ok, text, via: 'api' | 'ocr', ms, error }
import { existsSync } from 'node:fs';

/**
 * 看图总入口（给 doubao_read_image / vision_read_image 这个工具用）。
 *  · 配了视觉模型 → 走 API（pc_tools.vlDescribeImage）。
 *  · 没配（或 mode=ocr）→ 走本机 OCR（只认字）。
 * @returns {Promise<{ok:boolean, text:string, via:'api'|'ocr'|'none', ms:number, error?:string}>}
 */
export async function readImageText(imagePath, question = '', { cfg = null } = {}) {
  const t0 = Date.now();
  const abs = String(imagePath || '');
  if (!abs || !existsSync(abs)) {
    return { ok: false, text: '', via: 'none', ms: 0, error: `没有这个文件：${abs}` };
  }
  let pc = null;
  try { pc = await import('./pc_tools.js'); } catch { pc = null; }
  if (!pc) return { ok: false, text: '', via: 'none', ms: Date.now() - t0, error: '内部模块 pc_tools 加载失败' };

  const v = pc.visionCfg ? pc.visionCfg(cfg) : null;

  // ① 视觉模型 API
  if (v && pc.vlConfigured && pc.vlConfigured(v) && v.mode !== 'ocr') {
    const r = await pc.vlDescribeImage(abs, { question, v, cfg });
    if (r && r.ok) {
      return { ok: true, text: String(r.text || '').trim(), via: 'api', ms: r.ms || (Date.now() - t0), error: '' };
    }
    // API 明确失败：如果 mode=auto，还可以退到本机 OCR（下面继续）；vl 模式下就直接报错
    if (v.mode === 'vl') {
      return { ok: false, text: '', via: 'api', ms: (r && r.ms) || (Date.now() - t0), error: (r && r.error) || '视觉 API 没返回内容' };
    }
  }

  // ② 本机 OCR 兜底（只认字）
  const o = await pc.windowsOcr(abs, {
    lang: (v && v.ocr_lang) || '',
    timeoutMs: (v && v.ocr_timeout_ms) || 30000,
  });
  if (o && o.ok && String(o.text || '').trim()) {
    return { ok: true, text: String(o.text).trim(), via: 'ocr', ms: o.ms || (Date.now() - t0), error: '' };
  }
  const why = (v && pc.vlConfigured(v))
    ? `视觉模型这次没给出内容${o && o.error ? '，本机 OCR 也失败（' + o.error + '）' : '，本机 OCR 也没认出一个字'}`
    : '本机没配视觉模型（config.vision 的 base_url + api_key + model），只能认字，而这张图 OCR 没认出一个字';
  return { ok: false, text: '', via: 'ocr', ms: (o && o.ms) || (Date.now() - t0), error: why };
}

/** 当前看图会走哪条路（面板/排查用） */
export function visionRoute(cfg = null) {
  try {
    // 同步判断：这里只读 config，不 import pc_tools（避免无谓的动态 import）
    const c = ((cfg || {}).vision) || {};
    const ready = !!(c.base_url && c.api_key && c.model);
    if (ready && c.mode !== 'ocr') return { via: 'api', model: c.model };
    return { via: 'ocr', model: '本机 OCR（只认字，看不见画面）' };
  } catch { return { via: 'ocr', model: '本机 OCR（只认字，看不见画面）' }; }
}

// ---------------- 🎮 游戏图过滤（爸爸 2026-09-26 晚："有关游戏的图直接跳过"）----------------
// 群里刷得最多的就是游戏截图/抽卡/战绩，那些她没必要看。判据只用**文字**（图本身不送去分析，
// 不然就等于"为了跳过它而先看它一遍"）：
//   · 触发消息自带的文字（有人发图时会说"这把吃鸡了""十连出金"）
//   · 同一个群里紧挨着那张图的几条消息（"上号""开黑""深渊满星"）
// 命中任意一个游戏词 → 当游戏图处理，直接跳过、不调 API。
export const DEFAULT_GAME_KEYWORDS = [
  // 通用
  '游戏', '手游', '端游', '网游', '开黑', '上号', '联机', '排位', '段位', '升段', '上分', '掉分', '战绩', '胜率',
  '副本', 'boss', '装备', '掉落', '抽卡', '十连', '单抽', '保底', '出货', '出金', '满命', '歪了', '欧皇', '非酋',
  '皮肤', '限定池', '活动池', '体力', '刷本', '开荒', 'mod', 'steam', 'switch', 'ps5', '手柄', '主机', '联机版',
  // 常见游戏名/简称
  '原神', '崩坏', '星穹铁道', '崩铁', '绝区零', '米哈游', '明日方舟', '明日之后', '王者荣耀', '王者', '英雄联盟',
  'lol', '云顶', '金铲铲', '和平精英', '绝地求生', 'pubg', '吃鸡', 'cs2', 'csgo', '瓦罗兰特', '无畏契约',
  '三角洲', '暗区突围', '蛋仔', '第五人格', '赛马娘', '碧蓝航线', 'fgo', '阴阳师', '火影忍者', '航海王', '海贼王',
  '魔兽世界', '剑网3', '逆水寒', '天涯明月刀', '星际战甲', 'dnf', '穿越火线', '使命召唤', '我的世界', 'minecraft', 'mc',
  '泰拉瑞亚', '星露谷', '塞尔达', '宝可梦', '幻兽帕鲁', '幻塔', '鸣潮', '无限暖暖', '光遇', '哈利波特魔法觉醒', 'gta', 'rpg',
  '游戏王', '斗地主', '麻将', '炉石', '云顶之弈', 'dota', '守望先锋', '彩虹六号', '黎明杀机', '糖豆人',
];

/** 当前生效的游戏词表（config.vision.game_keywords 可以增删） */
export function gameKeywords(cfg = null) {
  const raw = cfg && cfg.vision;
  const list = raw && Array.isArray(raw.game_keywords) ? raw.game_keywords : null;
  const base = list && list.length ? list : DEFAULT_GAME_KEYWORDS;
  return base.map((s) => String(s).toLowerCase()).filter(Boolean);
}

/** 这段文字像不像"在聊游戏"？命中一个词就算（词表见 gameKeywords） */
export function looksLikeGameText(text, cfg = null) {
  const t = String(text ?? '').toLowerCase();
  if (!t.trim()) return { game: false, hit: '' };
  for (const k of gameKeywords(cfg)) {
    if (!k) continue;
    // 英文/缩写按"词边界"判，免得 'mc' 命中 'cmcc' 这种；中文直接 includes
    const isAscii = /^[a-z0-9]+$/.test(k);
    const hit = isAscii ? new RegExp(`(^|[^a-z0-9])${k}([^a-z0-9]|$)`).test(t) : t.includes(k);
    if (hit) return { game: true, hit: k };
  }
  return { game: false, hit: '' };
}

/** 配置里关掉了这条规则吗？（config.vision.skip_game_images=false 关掉） */
export function skipGameImagesOn(cfg = null) {
  const raw = cfg && cfg.vision;
  return !(raw && raw.skip_game_images === false);
}
