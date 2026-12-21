// 🐳 pet_bridge —— 皮套随情绪（2026-10-21 爸爸："搞定皮套随情绪"）
//
// 思路：她本来就有心情状态机（src/mood.js：normal / happy-strong / happy-mild / bored，睡眠在 src/sleep.js），
// 这里只做一件事——**把状态翻译成 Live2D 的表情/动作**，通过 serve.mjs 的控制队列下发：
//     POST http://127.0.0.1:8123/api/ctrl   [{type:'reset'},{type:'expr',name:'开心兴奋'}]
// viewer.html 每 500ms 轮询取走执行。好处：不用 CDP、不用截图，模型自己动。
//
// 四条原则：
//   1. 皮套不在线（8123 没起 / 悬浮壳没开）就**安静失败**，绝不影响聊天；
//   2. 状态没变就不发指令（不然队列会被刷爆，模型表情一直被打断）；
//   3. 任何两次下发至少隔 min_gap_ms（默认 4 秒），避免和手动调试抢控制权；
//   4. 只动"表情"，不乱改参数 —— 参数交给 viewer 的呼吸/眨眼逻辑，别打架。
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const STATE_FILE = process.env.CYBER_AVATAR_PET_STATE || join(ROOT, 'data', 'pet_state.json');

const DEFAULTS = {
  enabled: true,
  url: 'http://127.0.0.1:8123',
  min_gap_ms: 4000,
  flash_ms: 5000,            // 瞬时反应（有人喊她/她害羞）持续多久后回到常态
};

export function petCfg(cfg = null) {
  // 挂在 behavior.pet 下，也认顶层的 pet（跟 mood 一样的宽容度）
  const raw = (cfg && ((cfg.behavior && cfg.behavior.pet) || cfg.pet)) || {};
  const out = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) {
    const v = raw[k];
    if (v === undefined || v === null || v === '') continue;
    out[k] = (typeof DEFAULTS[k] === 'number') ? (Number.isFinite(Number(v)) ? Number(v) : DEFAULTS[k]) : v;
  }
  out.enabled = raw.enabled !== false;
  return out;
}

// 心情 → 表情。⚠ 2026-10-21 爸爸："这个皮套只是测试，未来会有更精良的皮套" →
//   名字**不再钉死**在这个模型上：按「① 配置里指定的 ② 问模型 /api/info 拿表情表、按关键词找
//   ③ 老模型的中文名兜底」三层解析。换模型只要表情名字里带 happy/shy/sleep 这类词就自动跟上，
//   名字完全对不上时也不会挂个不存在的表情（解析不到就 reset）。
const EXPR_HINTS = {
  'happy-strong': ['开心', '兴奋', 'happy', 'joy', 'smile', '笑', 'excited'],
  'happy-mild': ['脸红', 'blush', 'shy', '爱心', 'heart', 'love', '微笑'],
  bored: ['呆', 'blank', 'daze', 'bored', '晕'],
  sleepy: ['睡', 'sleep', 'zzz', '闭眼', '口水'],
  // 瞬时反应用的关键词
  shy: ['脸红', 'blush', 'shy'],
  surprised: ['感叹', 'surpris', 'exclaim', '！'],
  happy: ['开心', '兴奋', 'happy', 'joy', 'smile'],
  love: ['爱心', 'heart', 'love'],
  ask: ['问号', 'question', '疑问'],
  sad: ['悲伤', 'sad', 'cry', '哭'],
};
// 解析不到时的兜底（c_0120 上实测存在的名字）
const EXPR_FALLBACK = {
  'happy-strong': '开心兴奋', 'happy-mild': '脸红', bored: '呆呆眼', sleepy: '闭眼口水',
  shy: '脸红', surprised: '感叹号', happy: '开心兴奋', love: '爱心眼', ask: '问号', sad: '悲伤',
};

let exprCache = { at: 0, list: /** @type {string[]|null} */ (null) };

/** 问一次模型有哪些表情（5 分钟缓存；问不到就返回 null，走兜底） */
async function modelExpressions(cfg, timeoutMs = 2000) {
  if (exprCache.list && Date.now() - exprCache.at < 5 * 60 * 1000) return exprCache.list;
  try {
    const c = petCfg(cfg);
    const r = await fetch(`${c.url}/api/info`, { signal: AbortSignal.timeout(timeoutMs) });
    const j = await r.json();
    const list = Array.isArray(j.expressions) ? j.expressions.map(String) : null;
    exprCache = { at: Date.now(), list };
    return list;
  } catch { return exprCache.list; }
}

/** 把"情绪"解析成这个模型真实存在的表情名（解析不到返回空串 = 不发） */
async function resolveExpr(cfg, kind) {
  const c = petCfg(cfg);
  const manual = (c.expr && typeof c.expr === 'object') ? c.expr[kind] : '';
  if (manual) return String(manual);
  const list = await modelExpressions(cfg);
  if (list && list.length) {
    for (const kw of (EXPR_HINTS[kind] || [])) {
      const hit = list.find((n) => n.toLowerCase().includes(String(kw).toLowerCase()));
      if (hit) return hit;
    }
    const fb = EXPR_FALLBACK[kind];
    if (fb && list.includes(fb)) return fb;
    return '';
  }
  return EXPR_FALLBACK[kind] || '';
}

// 这个进程启动后是不是还没同步过（第一次强制发一次，见 petSync 里的注释）
let firstSyncDone = false;
// 表情"保温"间隔：这个模型播 idle 动作时会把表情参数盖掉（实测挂上「开心兴奋」几秒就回去了），
// 所以同一个心情隔 KEEPALIVE_MS 重挂一次，保证画面上看得见她现在是什么情绪。
const KEEPALIVE_MS = 15000;

function readState() {
  try { return existsSync(STATE_FILE) ? JSON.parse(readFileSync(STATE_FILE, 'utf8')) : {}; }
  catch { return {}; }
}
function saveState(s) {
  try {
    mkdirSync(dirname(STATE_FILE), { recursive: true });
    writeFileSync(STATE_FILE, JSON.stringify(s, null, 2) + '\n', 'utf8');
  } catch { /* 存不下不影响 */ }
}

async function post(cfg, cmds, timeoutMs = 2500) {  const c = petCfg(cfg);
  const r = await fetch(`${c.url}/api/ctrl`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(cmds),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) throw new Error('控制队列 ' + r.status);
  return r.json();
}

/**
 * 把当前心情同步到皮套。**幂等**：状态没变就什么都不发。
 * @param {object} cfg  整个 config
 * @param {{mood?:string, asleep?:boolean, at?:number}} o
 *   mood 取 moodNow() 的 state（'normal' | 'happy-strong' | 'happy-mild' | 'bored'）
 */
export async function petSync(cfg, { mood = 'normal', asleep = false, at = Date.now() } = {}) {
  const c = petCfg(cfg);
  if (!c.enabled) return { ok: false, skipped: 'disabled' };
  // kind 是"语义"（happy-strong / bored / sleepy…），具体表情名交给 resolveExpr 按模型解析
  const kind = asleep ? 'sleepy' : (mood && mood !== 'normal' ? mood : '');
  const want = kind ? await resolveExpr(cfg, kind) : '';
  const key = asleep ? 'asleep' : mood;
  const st = readState();
  // 瞬时反应还没过期就别覆盖它
  if (st.flashUntil && at < st.flashUntil) return { ok: true, skipped: 'flashing', flash: st.flash };
  // ⚠ 每次进程启动后的第一次同步**强制发**：状态文件里记着"上次是 happy-strong"，可皮套那边
  //   可能被手动调试换过表情、或者干脆是刚打开的窗口 —— 不强制的话她会一直是别人留下的脸。
  const same = st.lastKey === key && st.lastOk;
  const fresh = at - Number(st.lastAt || 0);
  if (same && firstSyncDone && fresh < KEEPALIVE_MS) return { ok: true, skipped: 'same', expr: want, refreshIn: Math.round((KEEPALIVE_MS - fresh) / 1000) };
  if (!same && st.lastAt && at - st.lastAt < c.min_gap_ms) return { ok: true, skipped: 'gap' };
  // ⚠ 必须**先 reset 再挂表情**：Cubism 的表情参数是叠上去的，不 reset 的话上一个表情的
  //   参数会黏住（实测：先挂「开心兴奋」的眯眼，再挂别的，眼睛一直闭着不动）→ 看着像"皮套死了"。
  const cmds = want ? [{ type: 'reset' }, { type: 'expr', name: want }] : [{ type: 'reset' }];
  try {
    await post(cfg, cmds);
    firstSyncDone = true;
    saveState({ ...st, lastKey: key, lastExpr: want, lastAt: at, lastOk: true, flashUntil: 0, flash: '' });
    return { ok: true, sent: true, expr: want, mood: key };
  } catch (e) {
    saveState({ ...st, lastAt: at, lastOk: false, lastError: e.message });
    return { ok: false, error: e.message };
  }
}

/**
 * 瞬时反应：闪一下某个小表情，flash_ms 之后 petSync 会把它收回心情对应的表情。
 * 典型用法：有人喊她 → 感叹号；爸爸夸她 → 脸红；她害羞/被戳 → 调皮。
 */
export async function petReact(cfg, kind, { at = Date.now() } = {}) {
  const c = petCfg(cfg);
  if (!c.enabled) return { ok: false, skipped: 'disabled' };
  if (!EXPR_HINTS[kind] && !(c.expr && c.expr[kind])) return { ok: false, skipped: 'unknown:' + kind };
  const name = await resolveExpr(cfg, kind);
  if (!name) return { ok: false, skipped: 'no-match:' + kind };   // 新模型没有对应表情时安静跳过
  const st = readState();
  if (st.lastAt && at - st.lastAt < 800) return { ok: true, skipped: 'too-fast' };   // 防抖
  try {
    // 同样先 reset，否则叠加在旧表情上（见 petSync 里那段注释）
    await post(cfg, [{ type: 'reset' }, { type: 'expr', name }]);
    saveState({ ...st, lastAt: at, lastOk: true, flash: kind, flashUntil: at + c.flash_ms, lastKey: '' });
    return { ok: true, sent: true, expr: name };
  } catch (e) {
    saveState({ ...st, lastAt: at, lastOk: false, lastError: e.message });
    return { ok: false, error: e.message };
  }
}

/** 皮套现在活着没（给控制台/自测看） */
export async function petAlive(cfg, { timeoutMs = 1500 } = {}) {
  const c = petCfg(cfg);
  try {
    const r = await fetch(`${c.url}/api/status`, { signal: AbortSignal.timeout(timeoutMs) });
    const j = await r.json();
    return { ok: !!j.ok, queued: j.queued, uptimeSec: j.uptimeSec, lastCtrlAt: j.lastCtrlAt };
  } catch (e) { return { ok: false, error: e.message }; }
}

/** 把这个桥的现状说成人话（爸爸问"皮套跟不跟情绪"时她可以直接答） */
export function describePetBridge(cfg) {
  const c = petCfg(cfg);
  const st = readState();
  if (!c.enabled) return '皮套随情绪：关着（behavior.pet.enabled=false）';
  // 名字由 resolveExpr 按当前模型解析，这里只报"语义档位"
  const map = ['happy-strong', 'happy-mild', 'bored', 'sleepy'].join('、');
  const now = st.lastExpr ? `现在挂着「${st.lastExpr}」` : '还没同步过';
  const err = st.lastOk === false && st.lastError ? `；上次没发成（${st.lastError}）` : '';
  return `皮套随情绪：开着（${c.url}），${map}；${now}${err}`;
}

/** 自测用：状态文件路径（TZ/路径隔离靠环境变量 CYBER_AVATAR_PET_STATE，import 前设好） */
export function petStatePath() { return STATE_FILE; }
