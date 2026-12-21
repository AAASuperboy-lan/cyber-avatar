// 控制台对话通道（2026-09-29 爸爸要的）
// ─────────────────────────────────────────────────────────────────────────────
// 「增加控制台端的对话窗口（单独签页），可脱离 QQ 在此端口聊天或下达任务指令，
//   此窗口内发布和完成的任务和"女儿"本体同步，此窗口代替指令台，也具有查看完成过的任务的记录的页。」
//
// 做法：**两个文件当信箱**（控制台和她的进程各自读自己那一头，不用 IPC、不用端口）：
//   data\console_chat\inbox.jsonl    控制台 → 她（{t, from, text}）
//   data\console_chat\outbox.jsonl   她 → 控制台（{t, who, kind, text, task}）
// 她那一侧在 bot 的 2 秒 tick 里读 inbox（见 bot.js tickConsoleChat），
// 回答走**和 QQ 里一模一样的那套**（主人指令通道 / agent 工具 / 记忆 / 任务履历），
// 所以这里派活的产物、记忆、任务记录跟她本体完全同步 —— 只是回复不经过 QQ，直接写 outbox。
export { GLOBAL_LIMITS } from './global_view.js';
import { existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** 控制台通道用的"伪群号"：任务履历/日志/记忆都按这个 key 存 */
export const CONSOLE_GID = 'console';
export const CONSOLE_LABEL = '控制台';

function dataDir() {
  return process.env.CYBER_AVATAR_CONSOLE_CHAT_DIR || join(ROOT, 'data', 'console_chat');
}
export function chatPaths() {
  const d = dataDir();
  return {
    dir: d,
    inbox: join(d, 'inbox.jsonl'),
    outbox: join(d, 'outbox.jsonl'),
    offset: join(d, 'offset.json'),
    // 🧠 2026-10-01 爸爸要的：「控制台中的对话保存 agent 状态」——
    //    这一段对话的"她自己记着的状态"（说过什么、在做什么、刚用过什么工具、用的哪个引擎）
    //    单独落一个文件，**重启/关控制台都不丢**。见下面 readConsoleSession/renderConsoleSessionBlock。
    session: join(d, 'session.json'),
  };
}
export function setConsoleChatDir(p = '') {
  if (p) process.env.CYBER_AVATAR_CONSOLE_CHAT_DIR = String(p);
  return dataDir();
}

function ensureDir(p) { try { mkdirSync(dirname(p), { recursive: true }); } catch { /* ignore */ } }

/**
 * 🛡 追加一行 JSONL 之前，先确认文件**以换行结尾**（2026-10-01 真事）。
 * 谁要是手工/脚本写这个文件时最后没留换行，新记录就会**粘在上一行尾巴上** →
 * 那一行 JSON 直接废掉（两边都读不出来）。这里只读最后一个字节，代价可以忽略。
 */
function endsWithNewline(file) {
  let fd = -1;
  try {
    const size = statSync(file).size;
    if (!size) return true;
    fd = openSync(file, 'r');
    const buf = Buffer.alloc(1);
    const n = readSync(fd, buf, 0, 1, size - 1);
    return n === 1 && buf[0] === 0x0a;
  } catch { return true; }
  finally { if (fd >= 0) { try { closeSync(fd); } catch { /* ignore */ } } }
}
function appendJsonLine(file, rec) {
  try {
    if (existsSync(file) && !endsWithNewline(file)) appendFileSync(file, '\n', 'utf8');
    appendFileSync(file, JSON.stringify(rec) + '\n', 'utf8');
    return rec;
  } catch { return null; }
}

function readLines(file) {
  try {
    if (!existsSync(file)) return [];
    // ⚠ 2026-09-29：控制台那边用 PowerShell 写过带 BOM 的 UTF-8（"Set-Content -Encoding UTF8" 会插 BOM），
    //    第一行的 BOM 会让 JSON.parse 直接失败、那一句就被静默丢掉了。这里统一**逐行剥 BOM**，
    //    谁写的都不怕。（C# 侧读的时候也剥，见 ChatMessages/ChatConvo。）
    return readFileSync(file, 'utf8').split('\n').map((l) => l.replace(/^\uFEFF/, '')).filter((l) => l.trim());
  } catch { return []; }
}
function parse(l) {
  const s = String(l ?? '').replace(/^\uFEFF/, '').trim();
  if (!s) return null;
  try { return JSON.parse(s); } catch { return null; }
}

/** 控制台那边调用：把爸爸在对话窗口里打的一句话放进来 */
export function appendInbox(text, { from = 'master', t = Date.now() } = {}) {
  const s = String(text ?? '').replace(/\r?\n/g, ' ').trim();
  if (!s) return null;
  const { inbox } = chatPaths();
  ensureDir(inbox);
  return appendJsonLine(inbox, { t, from: String(from), text: s });
}

/**
 * 她那边调用：按 offset 读新进来的话（读完把 offset 存盘，重启不会重复处理）
 *
 * 🛡 2026-10-01 加"时间闸门"（真事故：老指令被重放，把她爸的群刷了一遍）：
 *   以前 offset 只记**行数**（{n}）。谁把 inbox.jsonl 重写过（测试造数据、面板清理、我手动删行），
 *   行数就可能比记的 n 小 → `off > lines.length` → off 归零 → **从头再读一遍**：
 *   于是 09-29 那几条「群发」「去所有群聊里说早上好」在今天 11:24 被重新执行了好几轮，
 *   真的往群里连发了好几条早上好。现在 offset 里同时记 `at`（上次处理过的最后一条的时间），
 *   比它更早的一律当已处理 —— 文件被怎么换、怎么截，都不会重放老指令。
 */
export function readNewInbox({ max = 20 } = {}) {
  const { inbox, offset } = chatPaths();
  const lines = readLines(inbox);
  let off = 0, lastT = 0;
  try {
    const o = JSON.parse(readFileSync(offset, 'utf8').replace(/^\uFEFF/, ''));
    off = Number(o.n) || 0;
    lastT = Number(o.at) || 0;
  } catch { off = 0; lastT = 0; }
  if (off > lines.length) off = 0;            // 文件被清空了 → 从头来（但还有下面的时间闸门兜着）
  let slice = lines.slice(off, off + max);
  let parsed = slice.map(parse).filter(Boolean);
  let next = off + slice.length;

  // 🛡 2026-10-01 又补一条兜底（真事：爸爸在窗口里发了一句，她半天没理）：
  //   行号记账有个"行数缩水"的坑 —— 文件被清理/还原过、比 offset 记的行数**还少**时，
  //   `lines.slice(off, ...)` 是空的，于是**新写进来的那句永远读不出来**（要等下一条来"顶"一下才行）。
  //   真实现场：offset={n:10}，inbox 只剩 9 行（测试还原过文件），爸爸新发一句变成第 10 行 → 读不到。
  //   时间闸门（`t > at`）本来就是"这条处理过没有"的唯一判据，这里直接用它把新的捞出来。
  if (!parsed.length && lastT) {
    const fresh = [];
    for (const l of lines.slice(-(max * 10 + 50))) {
      const o = parse(l);
      if (o && (Number(o.t) || 0) > lastT) fresh.push(o);
    }
    if (fresh.length) {
      parsed = fresh.slice(0, max);
      // 没吃完就先不动行号（下一轮按时间接着捞）；吃干净了才把行号推到文件末尾
      next = fresh.length <= max ? lines.length : off;
    }
  }

  const items = lastT ? parsed.filter((x) => (Number(x.t) || 0) > lastT) : parsed;
  const nextT = items.reduce((a, x) => Math.max(a, Number(x.t) || 0), lastT);
  return { items, next, at: nextT };
}
export function saveInboxOffset(n, at = 0) {
  const { offset } = chatPaths();
  ensureDir(offset);
  try {
    const prev = (() => { try { return JSON.parse(readFileSync(offset, 'utf8').replace(/^\uFEFF/, '')); } catch { return {}; } })();
    const keepAt = Math.max(Number(at) || 0, Number(prev && prev.at) || 0);   // at 只增不减
    writeFileSync(offset, JSON.stringify({ n: Number(n) || 0, at: keepAt }), 'utf8');
    return true;
  } catch { return false; }
}

/** 她那边调用：往对话窗口回一句（kind: chat=闲聊/回答、task=做事回报、system=系统提示） */
export function appendOut(text, { kind = 'chat', task = null, t = Date.now(), who = 'xiao' } = {}) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  const { outbox } = chatPaths();
  ensureDir(outbox);
  const rec = { t, who: String(who), kind: String(kind), text: s };
  if (task) rec.task = task;
  return appendJsonLine(outbox, rec);
}

/** 控制台那边调用：读最近 n 条（inbox + outbox 按时间合并，给窗口显示） */
export function readTail(n = 200) {
  const { inbox, outbox } = chatPaths();
  const all = [];
  for (const l of readLines(inbox)) { const o = parse(l); if (o) all.push({ ...o, side: 'me' }); }
  for (const l of readLines(outbox)) { const o = parse(l); if (o) all.push({ ...o, side: 'her' }); }
  all.sort((a, b) => (Number(a.t) || 0) - (Number(b.t) || 0));
  return all.slice(-Math.max(1, n));
}

/**
 * 清空对话**窗口**（控制台的"清屏"按钮用）。
 *
 * ⚠ 2026-10-01 起：这里**不清 session.json**——窗口里那一来一回是"给人看的记录"，
 *   而 session.json 是**她自己记着的 agent 状态**（跟她的短期记忆、任务履历一个性质）。
 *   控制台按钮上的原话也是这个口径：「只清这个窗口，她的记忆和任务履历不受影响」。
 */
export function clearChat() {
  const { inbox, outbox, offset } = chatPaths();
  for (const f of [inbox, outbox, offset]) { try { writeFileSync(f, '', 'utf8'); } catch { /* ignore */ } }
  return true;
}

// ============================================================================
// 🧠 控制台对话的 agent 状态（2026-10-01 爸爸：「控制台中的对话保存 agent 状态」）
// ----------------------------------------------------------------------------
// 要解决的问题：她跟爸爸在控制台里聊的东西是**有上下文的**（"接着刚才那个""再改一版"），
//   而原来这份上下文只活在两处很浅的地方：
//     · data/logs/console.jsonl —— 里面**只有爸爸说的话**（她自己的回复走 appendOut，没进聊天日志）；
//     · data/agent_memory.json 的 console 桶 —— 只有 6 小时寿命，重启 + 过夜就没了。
//   于是重启之后她只会看到"爸爸说过什么"，看不到"我当时怎么答的"，一件事聊到一半就断片。
//
// 现在：这一段对话的状态**逐轮落盘**到 data/console_chat/session.json（谁说了什么、在做什么事、
//   刚调过哪些工具、用的哪个引擎、上一轮什么时候），并在控制台通道的提示词里作为
//   【控制台这段对话的上文（含重启前的）】注入 —— 重启、关窗口、隔一天再来，都接得上。
//
// 与"短期记忆 / 长期记忆"的分工（绝不互相矛盾，这是本项目的铁律）：
//   · data/logs/console.jsonl        —— 语料（跟 QQ 群里一样的原始聊天日志，人和她的话都记）
//   · data/agent_memory.json[console] —— "我刚刚做了什么"（分钟~小时级，6 小时寿命）
//   · data/console_chat/session.json —— **这一整段对话的作业本**（跨重启，只属于控制台通道）
// 三者读的是同一批事实（都来自控制台这一条通道），只是时间尺度不同。
// ============================================================================

export const CONSOLE_SESSION_LIMITS = {
  turns: 60,          // 最多留多少轮对话（够"接着刚才那个"用，也不会把文件撑大）
  tools: 12,          // 最多留几条工具调用
  turn_chars: 800,    // 单条留档字数上限
  result_chars: 400,  // 工具结果摘要上限
  block_turns: 8,     // 每次喂给模型的轮数
  block_chars: 1800,  // 喂给模型的整块上限
};

function emptySession() {
  return { v: 1, created: 0, updated: 0, boots: 0, engine: '', task: '', taskAt: 0, rounds: 0, turns: [], tools: [] };
}

/** 读状态（读不到/坏了都当空的上，绝不抛） */
export function readConsoleSession() {
  const { session } = chatPaths();
  let s = null;
  try { if (existsSync(session)) s = JSON.parse(readFileSync(session, 'utf8').replace(/^\uFEFF/, '')); } catch { s = null; }
  const base = emptySession();
  if (!s || typeof s !== 'object') return base;
  const out = { ...base, ...s };
  if (!Array.isArray(out.turns)) out.turns = [];
  if (!Array.isArray(out.tools)) out.tools = [];
  out.turns = out.turns.filter((x) => x && typeof x === 'object' && String(x.text || '').trim());
  out.tools = out.tools.filter((x) => x && typeof x === 'object' && x.name);
  return out;
}

function saveConsoleSession(s) {
  const { session } = chatPaths();
  ensureDir(session);
  try { writeFileSync(session, JSON.stringify(s, null, 2), 'utf8'); return true; } catch { return false; }
}

function withSession(fn) {
  try {
    const s = readConsoleSession();
    const r = fn(s);
    if (!s.created) s.created = Date.now();
    s.updated = Date.now();
    s.turns = s.turns.slice(-CONSOLE_SESSION_LIMITS.turns);
    s.tools = s.tools.slice(-CONSOLE_SESSION_LIMITS.tools);
    saveConsoleSession(s);
    return r === undefined ? s : r;
  } catch { return null; }
}

/** 谁说的：master=爸爸、xiao=她 */
export function consoleWhoLabel(who) { return String(who) === 'xiao' ? '我' : '爸爸'; }

/**
 * 记一轮对话（她的回复、爸爸的话都走这里）。
 * 5 秒内完全一样的一句（同一个说话人）**不重复记**——防的是同一条回执被写两遍（如"提醒 + 正文"）。
 */
export function noteConsoleTurn({ who = 'master', text = '', kind = '', t = Date.now() } = {}) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  const w = String(who) === 'xiao' ? 'xiao' : 'master';
  const body = s.length > CONSOLE_SESSION_LIMITS.turn_chars ? `${s.slice(0, CONSOLE_SESSION_LIMITS.turn_chars)}…` : s;
  return withSession((st) => {
    const last = st.turns[st.turns.length - 1];
    if (last && String(last.who) === w && String(last.text) === body && Math.abs(Number(t) - Number(last.t || 0)) < 5000) return last;
    const rec = { t: Number(t) || Date.now(), who: w, kind: String(kind || (w === 'xiao' ? 'out' : 'in')), text: body };
    st.turns.push(rec);
    if (w === 'master') st.rounds = (Number(st.rounds) || 0) + 1;
    return rec;
  });
}

/** 记一次工具调用（控制台通道里的活：她刚才为了爸爸这句话动了什么手） */
export function noteConsoleTool({ name = '', args = {}, result = '', ok = true, t = Date.now() } = {}) {
  const n = String(name || '').trim();
  if (!n) return null;
  const clip = (x, m) => { const v = String(x ?? '').replace(/\s+/g, ' ').trim(); return v.length > m ? `${v.slice(0, m)}…（共 ${v.length} 字）` : v; };
  return withSession((st) => {
    const rec = {
      t: Number(t) || Date.now(), name: n,
      args: clip(typeof args === 'string' ? args : JSON.stringify(args || {}), 160),
      result: clip(result, CONSOLE_SESSION_LIMITS.result_chars),
      ok: ok !== false,
    };
    st.tools.push(rec);
    return rec;
  });
}

/** 记"我正在做的这件事"（agent 用 remember_task 登记；done 时清掉） */
export function noteConsoleTask(text, { done = false, t = Date.now() } = {}) {
  return withSession((st) => {
    if (done || !String(text || '').trim()) { st.task = ''; st.taskAt = 0; }
    else { st.task = String(text).trim().slice(0, 200); st.taskAt = Number(t) || Date.now(); }
    return st.task;
  });
}

/** 记一句"这轮用的是哪个引擎"（自查"她这句话是谁答的"；2026-10-01 起只会是 DeepSeek） */
export function noteConsoleEngine(engine) {
  const e = String(engine || '').trim();
  if (!e) return null;
  return withSession((st) => { st.engine = e; return e; });
}

/** 开机时登记一次（她的"上次我们聊到哪儿了"就是从这里读的） */
export function noteConsoleBoot() {
  return withSession((st) => { st.boots = (Number(st.boots) || 0) + 1; return st.boots; });
}

function hhmm(t) {
  const n = Number(t) || 0;
  if (!n) return '？';
  const d = new Date(n);
  const hm = d.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
  const today = new Date();
  const sameDay = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  return sameDay ? hm : `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${hm}`;
}

function gapText(ms) {
  const m = Math.max(0, Math.round(Number(ms) / 60000));
  if (m < 1) return '刚刚';
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时${m % 60 ? ` ${m % 60} 分` : ''}`;
  return `${Math.floor(h / 24)} 天${h % 24 ? ` ${h % 24} 小时` : ''}`;
}

/**
 * 控制台通道的"上文块"（喂给模型的那一段）。
 * 返回 '' 表示还没有可讲的上文（第一次聊）。
 */
export function renderConsoleSessionBlock({ turns = CONSOLE_SESSION_LIMITS.block_turns, maxChars = CONSOLE_SESSION_LIMITS.block_chars, now = Date.now() } = {}) {
  const s = readConsoleSession();
  if (!s.turns.length) return '';
  const k = Math.max(1, Number(turns) || CONSOLE_SESSION_LIMITS.block_turns);
  const list = s.turns.slice(-k);
  const head = '【控制台这段对话的上文（你和爸爸在控制台窗口里说的，**含重启前**的）】';
  const lines = [head];
  const lastT = Number(s.turns[s.turns.length - 1].t) || 0;
  if (lastT) lines.push(`（这是接在${gapText(now - lastT)}之前的一段话后面说的；爸爸说"接着刚才那个/继续/再改一版"指的就是下面最后那件事。）`);
  for (const x of list) {
    const raw = String(x.text).replace(/\r?\n/g, ' ').trim();
    // 每行再收一道口：状态文件里可以留长文，但**喂给模型的这 8 轮**别把上下文吃掉
    const body = raw.length > 200 ? `${raw.slice(0, 200)}…` : raw;
    lines.push(`· ${hhmm(x.t)} ${consoleWhoLabel(x.who)}：${body}`);
  }
  const hidden = s.turns.length - list.length;
  if (hidden > 0) lines.push(`（更早还有 ${hidden} 轮，完整记录在 data\\console_chat\\session.json）`);
  if (s.task && s.taskAt) lines.push(`【我正在做的这件事】${s.task}（${hhmm(s.taskAt)} 起）——做完了用 remember_task 标 done。`);
  const tools = (s.tools || []).slice(-3);
  if (tools.length) {
    lines.push('【我在这段对话里用过的工具（最后几个）】');
    for (const x of tools) lines.push(`· ${hhmm(x.t)} ${x.name}(${x.args}) → ${x.ok ? '' : '失败：'}${x.result}`);
  }
  let out = lines.join('\n');
  if (out.length > maxChars) out = out.slice(0, maxChars) + '\n（…上文太长，这里只留了前半段）';
  return out;
}

/**
 * 开机时的一句人话（"上次我们聊到哪儿了"）：没有上文就返回 ''。
 *
 * 🛡 节流（2026-10-01）：装机/调试期间她可能一个下午重启好几次，每次都在窗口里刷一句
 *   "我回来了"就是新的噪音。所以同一个开机问候 **30 分钟内只说一次**（记账在 session.json 的
 *   lastHelloAt）；隔了一夜再开机照常说。
 */
export function consoleContinuityLine({ now = Date.now(), freshMinutes = 12 * 60, minGapMinutes = 30 } = {}) {
  const s = readConsoleSession();
  if (s.turns.length < 2) return '';
  const last = s.turns[s.turns.length - 1];
  const gap = now - (Number(last.t) || 0);
  if (!(gap >= 0) || gap > Number(freshMinutes) * 60000) return '';
  const lastHello = Number(s.lastHelloAt) || 0;
  if (lastHello && now - lastHello < Number(minGapMinutes) * 60000) return '';
  const body = String(last.text).replace(/\r?\n/g, ' ').slice(0, 60);
  const line = `（我回来了，上次控制台聊的还记着：${hhmm(last.t)} ${consoleWhoLabel(last.who)}说「${body}」，一共 ${s.turns.length} 轮。接着那个说就行。）`;
  withSession((st) => { st.lastHelloAt = now; });
  return line;
}

/** 排查/自测用：状态快照（含文件路径与大小） */
export function consoleSessionSnapshot() {
  const s = readConsoleSession();
  const { session } = chatPaths();
  let bytes = 0;
  try { bytes = statSync(session).size; } catch { bytes = 0; }
  return { file: session, bytes, turns: s.turns.length, tools: s.tools.length, task: s.task || '', engine: s.engine || '', updated: s.updated || 0, boots: s.boots || 0, rounds: s.rounds || 0 };
}
