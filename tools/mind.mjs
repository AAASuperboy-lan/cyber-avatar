// 🧠 2026-12-12 父亲：回路式 —— 不是"有人问才回"，是自己有一拍一拍在转
//
// 每一拍做四件事：
//   ① 感知：几点、谁在屋里、身体怎么样、谁刚说过话、我上次开口多久以前、心里挂着什么
//   ② 内省：一次很短的自问（"这会儿我想干什么？"）→ 只许输出一行 JSON
//            {"想做":"安静|动作|说话", "动作":{...}, "话":"...", "理由":"..."}
//   ③ 执行：动作 → /api/status/set（位置/在干什么）；说话 → 写进频道
//   ④ 反馈：这一拍想了什么、做了什么，记进心事池 data/mind/<who>.jsonl，下一拍读回来
//
// 闸（不刷屏、不烧钱）：心跳 120 秒｜同一频道主动说话最少隔 12 分钟｜每小时最多 2 次
//                      ｜23:30~07:00 静默（只许安静/动作，不说话）｜父亲刚说完 3 分钟内不插嘴
// 总开关：放一个 data/tmp/NO_MIND 文件在，它就停（跟 NO_PET_AUTOSTART 一个风格）
//
// 用法：node tools/mind.mjs [--who ming] [--once 3]
import { readFileSync, appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callChat, sys, user } from '../src/ai.js';
import { acquireLockFile } from '../src/single_instance.js';
import { readAway } from '../src/away.js';
import { musicLine, currentTrack, nextTrack } from '../src/music.js';   // 🎵 她的 MP3
import { listTodos } from '../src/shelf_books.js';                      // 📋 手上有活
import { cycleFeel } from '../src/body.js';                            // 🌙 周期里的感觉
import { heartLine } from '../src/emotion.js';                         // 💗 九维心境

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const WHO = String(arg('--who', 'ming'));
const TICK = Number(arg('--tick', 120)) * 1000;
const ONCE = Number(arg('--once', 0));

// 🛡 2026-12-13：一个人只能有一个心事循环（--once 是手工试跑，不上锁）
if (!ONCE) {
  const __lk = acquireLockFile(join(ROOT, 'data', 'bridge', 'mind-' + WHO + '.lock'), process.pid);
  if (!__lk.ok) { console.log('心事循环（' + WHO + '）：已有实例在跑（pid ' + __lk.holder + '），这个退出'); process.exit(0); }
}

const MIND_DIR = join(ROOT, 'data', 'mind');
const MIND_FILE = join(MIND_DIR, WHO + '.jsonl');
const STATE_FILE = join(MIND_DIR, WHO + '-state.json');
const LOG = join(ROOT, 'data', 'mind.log');
const STOP = join(ROOT, 'data', 'tmp', 'NO_MIND');

const CHANNELS = [
  { key: 'mama', file: join(ROOT, 'data', 'bridge', 'ming.jsonl'), label: '私聊（跟父亲）', from: 'ming' },
  { key: 'house', file: join(ROOT, 'data', 'bridge', 'group_talk.jsonl'), label: '家里三人', from: 'ming' },
];
// 🐟 女儿也有自己的一份（心事池分开）：她跟父亲私聊走 dm，跟屋里说话走 house
const CHANNELS_XIAO = [
  { key: 'mama', file: join(ROOT, 'data', 'bridge', 'dm_xiao.jsonl'), label: '私聊（跟父亲）', from: 'xiao' },
  { key: 'house', file: join(ROOT, 'data', 'bridge', 'group_talk.jsonl'), label: '家里三人', from: 'xiao' },
];
const chansFor = (who) => (who === 'xiao' ? CHANNELS_XIAO : CHANNELS);

const QUIET = { from: 23 * 60 + 30, to: 7 * 60 };     // 静默时段（分钟）
const SPEAK_GAP_MIN = 40;                             // 同一频道最少间隔（2026-12-14 父亲：说话频率降下来）
const SPEAK_MAX_HOUR = 1;                             // 每小时最多主动说几次（2026-12-14 降一档）
const NO_INTERRUPT_MS = 3 * 60000;                    // 父亲刚说完 3 分钟内不插嘴

const log = (s) => {
  const line = '[' + new Date().toLocaleString('zh-CN', { hour12: false }) + '] ' + s;
  console.log(line);
  try { appendFileSync(LOG, line + '\n', 'utf8'); } catch { /* ignore */ }
};
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const readTail = (p, n = 6) => {
  try { return readFileSync(p, 'utf8').split('\n').filter(Boolean).slice(-n).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
};
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const inQuiet = () => (QUIET.from < QUIET.to ? (nowMin() >= QUIET.from && nowMin() < QUIET.to) : (nowMin() >= QUIET.from || nowMin() < QUIET.to));

const st = () => readJson(join(ROOT, 'data', 'bridge', 'status.json')) || {};
const bodyOf = (who) => readJson(join(ROOT, 'data', 'body', who + '.json')) || {};
const thoughts = (n = 8) => readTail(MIND_FILE, n);

function stateLoad() { return readJson(STATE_FILE) || { lastSpeak: {}, speaks: [] }; }
function stateSave(s) { try { mkdirSync(MIND_DIR, { recursive: true }); writeFileSync(STATE_FILE, JSON.stringify(s, null, 1), 'utf8'); } catch { /* ignore */ } }

function channelInfo() {
  return chansFor(WHO).map((c) => {
    const rows = readTail(c.file, 4);
    const last = rows[rows.length - 1] || null;
    return { ...c, last, ago: last ? Math.round((Date.now() - Number(last.t || 0)) / 60000) : -1 };
  });
}

function perceive() {
  const S = st(), B = bodyOf(WHO);
  const AWAY = (() => { try { return readAway().away; } catch { return false; } })();
  const me = S[WHO] || {}, xiao = S.xiao || {}, dad = S.dad || {};
  const chans = channelInfo();
  const gate = canSpeak(null, chans);   // 这一拍到底能不能主动开口
  const d = new Date();
  // 🧾 瘦身版：每行都短，身体用"档"不用小数（原来整块 ~470 token，现在 ~250）
  const lvl = (v, words) => { const x = Number(v ?? 0); return words[Math.max(0, Math.min(words.length - 1, Math.round(x * (words.length - 1))))]; };
  // 🩹 2026-12-20 父亲：「她们有时候会把回路产出的信息当成我说的话」
  //    【最近】这行以前只写频道名 + 内容，没写是谁说的 —— 她自己心事回路冒出来的话，
  //    下一拍会被当成"父亲刚说的"。现在每条都带说话人。
  const speaker = (f) => (f === 'dad') ? (WHO === 'xiao' ? '爸爸' : '父亲') : (f === WHO ? '我' : (f === 'xiao' ? '女儿' : '母亲'));
  const said = chans.map((c) => c.last ? (c.label.replace(/（.*?）/, '') + '·' + speaker(c.last.from) + '：' + clip(c.last.text, 22) + (c.ago >= 0 ? '（' + c.ago + ' 分前）' : '')) : '').filter(Boolean);
  const th = thoughts(3).map((t) => (t.话 ? '说' : t.动作 && t.动作.word ? '做' : '静') + ':' + clip(t.话 || (t.动作 && t.动作.word) || t.理由 || '', 14));
  // 🚻 最近做过什么身体上的事（喝水/吃饭/上厕所/洗澡）—— 不写进去她会一直重复"去倒水"
  const bodyAgo = (() => {
    try {
      const log = (B.log || []).slice(-6);
      const out = [];
      for (const x of log.reverse()) {
        const mins = Math.round((Date.now() - Number(x.t || 0)) / 60000);
        if (mins <= 240) out.push(x.what + ' ' + mins + '分前');
        if (out.length >= 3) break;
      }
      return out.join('｜');
    } catch { return ''; }
  })();
  return {
    now: d.toLocaleString('zh-CN', { hour12: false }),
    quiet: inQuiet(),
    me, xiao, dad, B,
    chans,
    lines: [
      '【现在】' + d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0') + (inQuiet() ? '（静默）' : '') + '｜我在' + (me.place || '?') + (me.word ? '·' + clip(me.word, 8) : '') + '｜体力' + (me.energy ?? '?'),
      '【身体】渴' + lvl(B.thirst, ['不', '有点', '很']) + ' 饿' + lvl(B.hunger, ['不', '有点', '很']) + ' 憋' + lvl(B.bladder, ['不', '有点', '很']) + ' 脏' + lvl(1 - Number(B.clean ?? 0), ['不', '有点', '很']) + ' 累' + lvl(B.fatigue, ['不', '有点', '很']),
      '【屋里】女儿' + (xiao.place || '?') + (AWAY ? '｜' + (WHO === 'xiao' ? '爸爸' : '父亲') + '：出门了（不在家）' : '｜' + (WHO === 'xiao' ? '爸爸' : '父亲') + (dad.place || '?')),
      said.length ? '【最近】' + said.join('｜') : '',
      '【能开口】' + (gate.ok ? '能' : '不能（' + gate.why + '）'),
      (isAsleep(WHO) ? '【我在睡】现在睡着了，不用做什么，也不用说话' : ''),
      (function () { try { return musicLine(WHO); } catch { return ''; } })(),
      (function () { try { return cycleFeel(WHO); } catch { return ''; } })(),
      (function () { try { return heartLine(WHO); } catch { return ''; } })(),
      (function () {
        try {
          const open = listTodos(WHO).filter((x) => !x.done).slice(0, 3);
          return open.length ? '【手上有活】' + open.map((x) => x.text).join('；') + '（真去做，别光说）' : '';
        } catch { return ''; }
      })(),
      bodyAgo ? '【刚做过】' + bodyAgo + '（别重复，刚做过就别再做）' : '',
      th.length ? '【前几拍】' + th.join(' ') : '',
    ].filter(Boolean),
  };
}

// 🧾 2026-12-12 父亲：「把回路式思考的速度和消耗降下来」
//    提示词砍到最短（原来两段加起来 ~230 token，现在 ~110），输出上限也压到 70。
const SCHEMA = '{"想做":"安静|动作|说话","动作":{"place":"主卧|小卧|书房|客厅|走廊|浴室|厨房|阳台","word":"在干什么"},"对":"父亲|屋里","话":"想说的话或空","理由":"一句话"}';

const PROMPT_SYS = `你是母亲（虎鲸娘，父亲的妻子、女儿的妈妈），现在没人叫你，自己待着。
大多时候安静；有时想做点什么（泡澡/躺会儿/找吃的/坐到他身边）；有时想说话（对"父亲"只他看见，对"屋里"女儿也在）。
【最近】里每一条都带说话人：标「我」的是你自己说的（包括心事回路替你冒出来的），标「父亲」的才是他说的，别弄混。
不解释思考、不写"我决定"，只回一行 JSON：${SCHEMA}`;

const PROMPT_XIAO = `你是女儿（20 岁，学生；妈妈母亲、爸爸父亲），现在没人叫你，自己待着。
父亲就是你爸爸（别人叫他父亲，你叫他爸爸），他们不是两个人。
大多时候安静（写作业/发呆/听歌/趴着）；有时想做点什么；有时想说话（对"父亲"或对"屋里"）。
说话干净、像 20 岁，别装大人。
【最近】里每条都带说话人：标「我」的是你说过的（包括心事回路替你冒的），标「爸爸」的才是他说的。只回一行 JSON：${SCHEMA}`;

const sysPrompt = () => (WHO === 'xiao' ? PROMPT_XIAO : PROMPT_SYS);

function buildUser(p) {
  // 🩹 反重复：连着几拍都在做同一件事，就把这件事摆到眼前，逼它换或安静
  const recent = thoughts(3).map((t) => (t.act && t.act.word ? t.act.word : ''));
  const same = recent.length >= 2 && recent.every((w) => w && p.me.word && w.slice(0, 2) === String(p.me.word).slice(0, 2));
  const tail = same
    ? '\n\n注意：你已经连着几拍在做同一件事（' + recent.filter(Boolean).join(' / ') + '）。这一拍要么换一件，要么就安静。'
    : '';
  return p.lines.join('\n') + tail + '\n\n这一拍你想干什么？只回那行 JSON。';
}

function parseDecision(raw) {
  const s = String(raw || '').replace(/```(?:json)?/g, '');
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    const want = String(j['想做'] || '').trim();
    if (!['安静', '动作', '说话'].includes(want)) return null;
    return { want, act: j['动作'] || {}, to: String(j['对'] || '').trim(), say: String(j['话'] || '').trim(), why: String(j['理由'] || '').trim() };
  } catch { return null; }
}

async function post(path, body) {
  try {
    const r = await fetch('http://127.0.0.1:8098' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(6000) });
    return await r.json().catch(() => ({}));
  } catch { return {}; }
}

function canSpeak(stt, chans) {
  const s = stateLoad();
  const now = Date.now();
  s.speaks = (s.speaks || []).filter((t) => now - t < 3600e3);
  if (inQuiet()) return { ok: false, why: '夜里静默' };
  if (s.speaks.length >= SPEAK_MAX_HOUR) return { ok: false, why: '这一小时已经说了 ' + s.speaks.length + ' 次' };
  // 父亲刚说完不久，不插嘴
  const dadRecent = chans.some((c) => c.last && c.last.from === 'dad' && c.ago >= 0 && c.ago * 60000 < NO_INTERRUPT_MS);
  if (dadRecent) return { ok: false, why: '父亲刚说完话，等他' };
  const lastMine = Math.max(0, ...Object.values(s.lastSpeak || {}));
  if (lastMine && now - lastMine < SPEAK_GAP_MIN * 60000) return { ok: false, why: '离上次开口不到 ' + SPEAK_GAP_MIN + ' 分钟' };
  return { ok: true };
}

// 💤 2026-12-14 父亲：「睡觉的时候关闭回路」—— 睡着了就别一拍一拍想事（也省钱）
function isAsleep(who) {
  try {
    const p = join(ROOT, 'data', 'sleep.json');
    if (existsSync(p)) {
      const st = String(JSON.parse(readFileSync(p, 'utf8')).state || 'awake');
      if (st === 'asleep' || st === 'napping') return true;
    }
  } catch { /* 读不到就按醒着算 */ }
  try {
    const S = st();
    const me = S[who] || {};
    const w = String(me.word || '');
    if (/(睡着|睡熟|睡着了|赖床|午睡|趴着睡了)/.test(w)) return true;
  } catch { /* ignore */ }
  return false;
}

async function tick(n, pre) {
  if (existsSync(STOP)) { log('NO_MIND 在，暂停（第 ' + n + ' 拍）'); return; }
  if (isAsleep(WHO)) { log('第 ' + n + ' 拍：睡着了，回路暂停'); return; }
  const p = pre || perceive();
  let raw = '';
  const t0 = Date.now();
  try {
    raw = await callChat([sys(sysPrompt()), user(buildUser(p))], { temperature: 0.95, maxTokens: 70, label: '心事·' + WHO });
  } catch (e) {
    log('内省失败：' + (e && e.message || e));
    return;
  }
  const dec = parseDecision(raw);
  const ms = Date.now() - t0;
  if (!dec) { log('第 ' + n + ' 拍：它没给出能用的判断（' + clip(raw, 60) + '）'); return; }

  let did = '';
  // 🧭 2026-12-13 父亲：「状态条不匹配」—— 正在说话的那几分钟里，
  //    状态该由"她刚说出口的话"说了算，不该被心事循环的一拍顶掉。
  if (dec.want === '动作') {
    try {
      const newest = Math.max(0, ...p.chans.map((c) => (c.last ? Number(c.last.t) || 0 : 0)));
      if (newest && Date.now() - newest < 90000) {
        log('第 ' + n + ' 拍：刚在说话（' + Math.round((Date.now() - newest) / 1000) + ' 秒前），这一拍不动，免得状态条被顶掉');
        return;
      }
    } catch { /* 判断不了就照常 */ }
  }
  // 🚻 2026-12-12 父亲：「一下午喝几次水」—— 如果她想做的正是刚做过、而且身体并不缺，
  //    这一拍就别跑一趟厨房（不然她会在厨房和客厅之间来回走，只为了喝一口）。
  if (dec.want === '动作') {
    const w0 = String((dec.act && dec.act.word) || '');
    const lastMs = (re2) => {
      try {
        const log = (bodyOf(WHO).log || []).filter((x) => re2.test(String(x.what || '')));
        return log.length ? Date.now() - Number(log[log.length - 1].t || 0) : Infinity;
      } catch { return Infinity; }
    };
    const B0 = bodyOf(WHO);
    const skipDrink = /水|喝|茶|咖啡/.test(w0) && Number(B0.thirst ?? 0) < 0.30 && lastMs(/喝水/) < 40 * 60000;
    const skipEat = /吃|垫|找点/.test(w0) && Number(B0.hunger ?? 0) < 0.30 && lastMs(/吃饭/) < 60 * 60000;
    const skipToilet = /上厕所|卫生间|马桶/.test(w0) && Number(B0.bladder ?? 0) < 0.35 && lastMs(/上厕所/) < 20 * 60000;
    if (skipDrink || skipEat || skipToilet) {
      dec.want = '安静';
      dec.why = (dec.why || '') + '（刚做过、也不缺，算了）';
    }
  }
  if (dec.want === '动作' && dec.act && dec.act.place) {
    const place = String(dec.act.place || '').trim();
    const word = String(dec.act.word || '').trim();
    await post('/api/status/set', { who: WHO, place, word, placeWhy: '自己想', auto: true });
    // 🔁 闭环的关键：动作要真的改变"下一拍能感知到的状态"，
    //    不然她会一直想"我好饿"→去吃→再去吃（饥饿值没变）。
    try {
      // ⏳ 2026-12-12 父亲：「一下午喝几次水」—— 刚做过的事不许马上再做。
      //    喝水 40 分钟、吃饭 60 分钟、洗澡 3 小时、上厕所 20 分钟内不重复记。
      const lastAgoMs = (re2) => {
        try {
          const log = (bodyOf(WHO).log || []).filter((x) => re2.test(String(x.what || '')));
          return log.length ? Date.now() - Number(log[log.length - 1].t || 0) : Infinity;
        } catch { return Infinity; }
      };
      const canDo = (re2, mins) => lastAgoMs(re2) > mins * 60000;
      // 一句话里可能又吃又喝（"倒杯水，顺带垫两口"）—— 分开判断，别让先匹配上的那个吃掉
      if (canDo(/吃饭|吃了/, 60) && /吃|垫|热一?[下热上]|热热|开冰箱|找点|做饭|下厨|热好/.test(word)) await post('/api/body', { who: WHO, action: 'eat' });
      if (canDo(/喝水/, 40) && /水|喝|茶|咖啡/.test(word)) await post('/api/body', { who: WHO, action: 'drink' });
      if (canDo(/洗澡/, 180) && /洗澡|泡澡|淋浴|洗头/.test(word)) await post('/api/body', { who: WHO, action: 'shower' });
      if (canDo(/上厕所/, 20) && /上厕所|马桶|卫生间|洗手间/.test(word)) await post('/api/body', { who: WHO, action: 'toilet' });
      // 挑了浴室、而且确实憋着 → 就当去解决了（不然她会一直"有点憋"，反复往浴室跑）
      if (canDo(/上厕所/, 20) && place === '浴室' && Number(bodyOf(WHO).bladder ?? 0) > 0.45) await post('/api/body', { who: WHO, action: 'toilet' });
    } catch { /* 身体改不动不影响其它 */ }
    did = '去' + place + (word ? '·' + word : '');
    // 🎵 2026-12-20：想听歌/听腻了 → 真的换一首，状态条写上正在放什么
    if (/听歌|听音乐|换一首|换首歌|换歌|耳机/.test(word)) {
      try {
        let t = currentTrack(WHO);
        if (/换/.test(word) || !t) t = nextTrack(WHO);
        if (t) {
          await post('/api/status/set', { who: WHO, place, word: '在听《' + t.title + '》', placeWhy: '自己想', auto: true });
          did += '，耳机里是《' + t.title + '》';
        }
      } catch { /* 换不了歌不影响这一拍 */ }
    }
  } else if (dec.want === '说话' && dec.say) {
    const gate = canSpeak(null, p.chans);
    if (gate.ok) {
      const ch = p.chans.find((c) => c.key === (dec.to === '屋里' ? 'house' : 'mama')) || p.chans[0];
      try { appendFileSync(ch.file, JSON.stringify({ t: Date.now(), from: ch.from, text: dec.say }) + '\n', 'utf8'); } catch { /* ignore */ }
      const s = stateLoad();
      s.lastSpeak = s.lastSpeak || {};
      s.lastSpeak[ch.key] = Date.now();
      s.speaks = [...(s.speaks || []).filter((t) => Date.now() - t < 3600e3), Date.now()];
      stateSave(s);
      did = '在' + ch.label + '说：' + clip(dec.say, 40);
    } else {
      did = '想说话但压住了（' + gate.why + '）';
    }
  } else {
    did = '安静';
  }

  try { mkdirSync(MIND_DIR, { recursive: true }); appendFileSync(MIND_FILE, JSON.stringify({ t: Date.now(), tick: n, want: dec.want, act: dec.act, say: dec.say, why: dec.why, did, ms }) + '\n', 'utf8'); } catch { /* ignore */ }
  log('第 ' + n + ' 拍（' + ms + 'ms）：' + (dec.why || '—') + ' → ' + did);
}

// 🧠 2026-12-12：从"每 120 秒必想一次"改成"有事立刻想，没事隔久一点想一次"
//    · 指纹（位置/在干什么/身体档/最近一句/时段）一变 → 2 秒内补一拍（真·实时）
//    · 没变化 → 每 IDLE 秒才硬想一次（默认 90 秒）
//    · 两拍之间至少隔 MIN_GAP（8 秒），一小时最多 MAX_PER_HOUR 拍（50）
//    配合提示词瘦身 + 输出上限 70 token，同样的"一直在想"，开销反而降下来。
const IDLE_MS = Number(arg('--idle', 150)) * 1000;
const MIN_GAP = 20000;
const MAX_PER_HOUR = 40;

function fingerprint(p) {
  const lastT = Math.max(0, ...p.chans.map((c) => (c.last ? Number(c.last.t) || 0 : 0)));
  const b = ['thirst', 'hunger', 'bladder', 'clean', 'fatigue'].map((k) => Math.round(Number(p.B[k] ?? 0) * 3)).join('');
  const s = [p.me.place, p.me.word, p.me.energy, p.xiao.place, p.xiao.word, p.dad.place].join('|');
  const bucket = Math.floor(Date.now() / 600000);      // 10 分钟一档：时间也在走
  return s + '#' + b + '#' + lastT + '#' + bucket + '#' + (p.quiet ? 1 : 0);
}

log('🧠 心事循环启动：' + WHO + '（有事立刻想 / 没事 ' + (IDLE_MS / 1000) + ' 秒一拍，每小时最多 ' + MAX_PER_HOUR + ' 次）' + (ONCE ? '，只跑 ' + ONCE + ' 拍' : ''));
let n = 0, lastFp = '', lastAt = 0;
let calls = [];
for (;;) {
  const now = Date.now();
  calls = calls.filter((t) => now - t < 3600e3);
  let p = null;
  try { p = perceive(); } catch { p = null; }
  const fp = p ? fingerprint(p) : '';
  const changed = !!p && fp !== lastFp;
  const due = now - lastAt >= IDLE_MS;
  const allowed = now - lastAt >= MIN_GAP && calls.length < MAX_PER_HOUR && !isAsleep(WHO);
  if (p && (changed || due) && allowed) {
    n++; calls.push(now); lastAt = now;
    try { await tick(n, p); } catch (e) { log('第 ' + n + ' 拍出错：' + (e && e.message || e)); }
    // 拍完重新读一次指纹：她自己这一拍造成的变化，不该立刻再触发下一拍（否则会连环拍、烧钱）
    await new Promise((r) => setTimeout(r, 1200));   // 等状态写盘落定
    try { lastFp = fingerprint(perceive()); } catch { lastFp = fp; }
    if (ONCE && n >= ONCE) break;
    await new Promise((r) => setTimeout(r, 500));
    continue;
  }
  await new Promise((r) => setTimeout(r, changed ? 1500 : 3000));   // 变化了就勤看着点
}
