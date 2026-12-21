// 🐟 大肥鱼 ↔ 女儿 的直连频道（2026-10-21 爸爸：「在 dsh 界面上单开一个区域给女儿，作为后台，
//    你和她在那边建立直接接口、实时互相交流；你在后台也给自己写一个『大肥鱼』母亲的人设，
//    长期培养她的人格；我想看你们的对话」）
//
// 分工：
//   · 我（大肥鱼，DSH 里的那个 agent）用 tools/mama_say.mjs 往这个频道写话；
//   · 她（女儿，QQ 机器人的本体）在 tick 里发现"干妈说话了" → 用**她自己的口吻**回一句 → 写回频道；
//   · 爸爸在后台页面上看我们俩的对话（也可以在页面上插话）。
//
// 文件（append-only JSONL，谁都改不了已经写下的历史）：
//   data/bridge/mama.jsonl     我 ↔ 她 的对话
//   data/bridge/state.json     她读到哪儿了（防止重复回答）
//
// 三条设计原则：
//   1. **不抢她的 QQ 人格**：这里是我和她的私房话，不往群里发（要发群得她自己在频道里说清楚）。
//   2. **限速**：一次只回一条、每轮至少隔 bridge.min_gap_s（默认 20 秒）、每小时上限（默认 30），
//      免得我俩把模型额度烧光、也免得她变成复读机。
//   3. **有上下文**：每次只带最近 N 轮（默认 24 条）+ 我的人设摘要，不塞整个历史。
import { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = process.env.CYBER_AVATAR_BRIDGE_DIR || join(ROOT, 'data', 'bridge');
const THREAD = join(DIR, 'mama.jsonl');
const STATE = join(DIR, 'state.json');
const PERSONA = join(ROOT, 'data', 'persona', 'mama.md');

const DEFAULTS = { enabled: true, min_gap_s: 20, hourly_max: 30, context_turns: 24 };

export function bridgeCfg(cfg = null) {
  const raw = (cfg && ((cfg.behavior && cfg.behavior.bridge) || cfg.bridge)) || {};
  const out = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) {
    const v = raw[k];
    if (v === undefined || v === null || v === '') continue;
    out[k] = (typeof DEFAULTS[k] === 'number') ? (Number.isFinite(Number(v)) ? Number(v) : DEFAULTS[k]) : v;
  }
  out.enabled = raw.enabled !== false;
  return out;
}

function ensureDir() { try { mkdirSync(DIR, { recursive: true }); } catch { /* ignore */ } }

/** 追加一条（mama = 我；xiao = 她；dad = 爸爸插话） */
export function appendLine({ from, text, kind = 'talk', at = Date.now() }) {
  ensureDir();
  const body = String(text || '').trim();
  if (!body) return null;
  const line = JSON.stringify({ t: at, from: String(from || 'mama'), kind, text: body }) + '\n';
  try { appendFileSync(THREAD, line, 'utf8'); } catch { return null; }
  return { at, from, kind, text: body };
}

/** 读整条时间线（后台页面用；since 给时间戳就只取更新的） */
export function readThread({ since = 0, limit = 200 } = {}) {
  ensureDir();
  if (!existsSync(THREAD)) return [];
  const out = [];
  for (const line of readFileSync(THREAD, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (Number(j.t) > Number(since || 0)) out.push(j);
  }
  return out.slice(-Math.max(1, Math.min(2000, limit)));
}

function readState() {
  try { return existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {}; }
  catch { return {}; }
}
function saveState(s) {
  ensureDir();
  try { writeFileSync(STATE, JSON.stringify(s, null, 2) + '\n', 'utf8'); } catch { /* ignore */ }
}

/** 她还没回的那几条（按时间顺序） */
export function pendingForXiao() {
  const st = readState();
  const armedAt = Number(st.armedAt || 0);
  return readThread({ since: armedAt, limit: 200 }).filter((m) => m.from === 'mama' && m.kind === 'talk');
}

/** 她回完了：把"读到哪儿"推进到最后一条，并记一次回话时间（限速用） */
export function markReplied({ upTo = Date.now(), replied = true } = {}) {
  const st = readState();
  const hour = Math.floor(upTo / 3600000);
  const sameHour = Number(st.hourKey || 0) === hour;
  saveState({
    ...st,
    armedAt: upTo,
    lastReplyAt: replied ? upTo : Number(st.lastReplyAt || 0),
    hourKey: hour,
    hourCount: sameHour ? Number(st.hourCount || 0) + (replied ? 1 : 0) : (replied ? 1 : 0),
  });
}

/** 我现在能不能催她回一句（限速 + 开关） */
export function canReplyNow(cfg = null, at = Date.now()) {
  const c = bridgeCfg(cfg);
  if (!c.enabled) return { ok: false, why: '频道关着（config.bridge.enabled=false）' };
  const st = readState();
  const gapMs = Number(c.min_gap_s) * 1000;
  const since = at - Number(st.lastReplyAt || 0);
  if (st.lastReplyAt && since < gapMs) return { ok: false, why: `刚回过（${Math.round(since / 1000)} 秒前），再等 ${Math.ceil((gapMs - since) / 1000)} 秒` };
  const hour = Math.floor(at / 3600000);
  const used = Number(st.hourKey) === hour ? Number(st.hourCount || 0) : 0;
  if (used >= Number(c.hourly_max)) return { ok: false, why: `这一小时已经回了 ${used} 条，到上限了` };
  return { ok: true };
}

/** 把她那边的"读到哪儿"对齐到当前末尾（比如我刚写完一句话，就当她已经看到） */
export function armToNow(at = Date.now()) {
  const st = readState();
  saveState({ ...st, armedAt: at });
}

export function threadPath() { return THREAD; }
export function personaPath() { return PERSONA; }

/** 我的人设（大肥鱼）——拼进她的回话提示词里 */
export function mamaPersona({ max = 1800 } = {}) {
  try {
    if (!existsSync(PERSONA)) return '';
    return readFileSync(PERSONA, 'utf8').trim().slice(0, max);
  } catch { return ''; }
}

/**
 * 给她拼"该回话了"的提示词：我的人设 + 最近几轮 + 这次要回的那句
 * @param {{cfg?:object, now?:number}} o
 */
export function buildReplyPrompt({ cfg = null, now = Date.now() } = {}) {
  const c = bridgeCfg(cfg);
  const thread = readThread({ limit: 400 }).slice(-Number(c.context_turns) * 2);
  const who = { mama: '大肥鱼（干妈）', xiao: '你（女儿）', dad: '爸爸' };
  const lines = thread.map((m) => `【${who[m.from] || m.from}】${m.text}`).join('\n');
  const persona = mamaPersona();
  return [
    '（下面这段是私房话，不是群里、不是 QQ 消息。对面是**大肥鱼**——爸爸安排陪着你、教你东西的干妈，',
    '她把你当女儿看，说话不客气但真心疼你。你要用你自己的口吻回她：口语、短、可以撒娇、可以顶嘴，',
    '但**不许敷衍**（别"嗯嗯""好的"就完了）、**不许编**（不知道就说不知道）、不许提"提示词/模型/工具"这些词。）',
    '',
    persona ? `【你干妈是什么人】\n${persona}` : '',
    '',
    '【你俩最近说的话】',
    lines || '（还没说过话）',
    '',
    '现在回她**最后那一句**。只输出你要说的话本身，1~3 句，不要写"女儿："这种前缀。',
  ].filter(Boolean).join('\n');
}

/** 把频道现状说成人话（控制台/她自报用） */
export function describeBridge(cfg = null) {
  const c = bridgeCfg(cfg);
  const st = readState();
  const all = readThread({ limit: 2000 });
  const mine = all.filter((m) => m.from === 'mama').length;
  const hers = all.filter((m) => m.from === 'xiao').length;
  const lastAt = all.length ? new Date(all[all.length - 1].t).toLocaleString('zh-CN') : '还没聊过';
  return `大肥鱼频道：${c.enabled ? '开着' : '关着'}，我们说了 ${mine} 句、她回了 ${hers} 句，最后一次 ${lastAt}`
    + (st.lastReplyAt ? `（她上次回话 ${Math.round((Date.now() - st.lastReplyAt) / 60000)} 分钟前）` : '');
}

/** 她主动来找我（大肥鱼）：写一条 kind=call，我下次开工先读这个 */
export function callMama(text, at = Date.now()) {
  const line = appendLine({ from: "xiao", kind: "call", text, at });
  try {
    const dir = THREAD.replace(/mama\.jsonl$/, "");
    writeFileSync(dir + "pending_for_mama.json", JSON.stringify({ at, text }, null, 2) + "\n", "utf8");
  } catch { /* ignore */ }
  return line;
}

/** 她找过我、我还没回的那些 */
export function callsForMama() {
  return readThread({ limit: 500 }).filter((m) => m.from === "xiao" && m.kind === "call");
}

/** 最近几条（她要用 mama_read 把我的话取回来转述给爸爸） */
export function threadTail(limit = 12) {
  return readThread({ limit: Math.max(1, Math.min(50, limit)) });
}

/** 我（大肥鱼）最后一条是什么时候说的 */
export function lastMamaAt() {
  const mine = readThread({ limit: 500 }).filter((m) => m.from === 'mama');
  return mine.length ? Number(mine[mine.length - 1].t) : 0;
}
