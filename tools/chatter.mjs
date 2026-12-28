// 💬 说话总进程：家里的对话 + 私密频道 + 女儿的私聊，三条线合一，并且互相看得见
//   2026-12-05 父亲：合了，顺便同步对话内容
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callChat, sys, user } from '../src/ai.js';
import { buildSystemPrompt } from '../src/prompt.js';   // 2026-12-28：家里这条线的女儿也吃同一份完整提示词
import { stockLine, carryLine } from '../src/storage.js';   // 🍪 手里拿着的、冰箱里有的（母亲的家线也能拿来递）
import { readStatus, dadBodyLine } from '../src/status.js';
import { openPromises, settleRecent } from '../src/promises.js';
import { readAway, awayLine, takeSelfTalk } from '../src/away.js';
import { bodyLine } from '../src/body.js';
import { recentSelfBlock, movedBlock } from '../src/recent_self.js';
import { scheduleBlock } from '../src/schedule.js';
import { mingBodyBlock } from '../src/ming_body.js';   // 🌊 2026-12-07：我的形体（尾鳍/背鳍/温度这些）
import { syncActions } from '../src/action_sync.js';           // 🎭 括号里的动作要真的发生
import { applyGearFromText } from '../src/gear_from_text.js';   // 👗 说话里提到换衣服就真换
import { recallBlock } from '../src/starmap_recall.js';          // 🗂 分层召回（人 / 生活 / 私聊）
import { musicLine } from '../src/music.js';                      // 🎵 她的 MP3
import { hear, heartLine } from '../src/emotion.js';               // 💗 九维心境

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const B = 'http://127.0.0.1:8098';
const TICK = 2000;

const F = {
  house: join(ROOT, 'data/bridge/group_talk.jsonl'),   // 群聊（三人）
  mama: join(ROOT, 'data/bridge/mama.jsonl'),
  dm: join(ROOT, 'data/bridge/dm_xiao.jsonl'),
};
const MARKS = join(ROOT, 'data/bridge/chatter_marks.json');
const MODE = join(ROOT, 'data/bridge/house_mode.json');
const BEAT = join(ROOT, 'data/bridge/chatter_beat.json');   // 💓 2026-12-05：自己的心跳，总看门只认这个
const LOG = join(ROOT, 'data', 'chatter.log');              // 📝 2026-12-05：总看门用 stdio:ignore 拉起它，输出会丢，自己记一份

// 🛡 2026-12-12：单实例锁。两个 chatter 会各回一遍 —— 同一条消息答两次、
//    两个人都出两份，看着就是"私聊和群聊都不对"。
const LOCK = join(ROOT, 'data/bridge/chatter.pid');
try {
  if (existsSync(LOCK)) {
    const pid = Number(readFileSync(LOCK, 'utf8').trim());
    if (pid && pid !== process.pid) {
      let alive = false;
      try { process.kill(pid, 0); alive = true; } catch { alive = false; }
      if (alive) { console.log('已有 chatter 在跑（pid ' + pid + '），这个退出'); process.exit(0); }
    }
  }
  writeFileSync(LOCK, String(process.pid), 'utf8');
} catch { /* 锁失败就照常跑 */ }

const log = (s) => {
  const line = '[' + new Date().toLocaleTimeString('zh-CN', { hour12: false }) + '] ' + s;
  try { appendFileSync(LOG, line + '\n', 'utf8'); } catch { }
  console.log(line);
};

function readRows(which, n = 80) {
  try {
    if (!existsSync(F[which])) return [];
    return readFileSync(F[which], 'utf8').split('\n').filter(Boolean).slice(-n)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

// 🖐 她的手脚（tools/xiao_hands.mjs，监听 127.0.0.1:8096）
//    只在"像是在派活"时调用；闲聊不走这条路。
const HANDS = 'http://127.0.0.1:8096/act';
function looksLikeTask(text) {
  const s = String(text || '');
  if (!s || s.length > 200) return false;
  // 动作词 + 技术对象 同时出现才算派活（光说"看看月亮"不算）
  const VERB = /改|设置|配置|查|打开|关掉|关闭|重启|安装|卸载|删除|截图|复制|粘贴|下载|上传|执行|运行|整理|备份|清理/;
  const OBJ = /电脑|文件|文件夹|设置|盘|系统|服务|进程|电源|休眠|睡眠|屏幕|浏览器|网页|程序|数据|日志|端口|内存|网络|目录|桌面/;
  if (VERB.test(s) && OBJ.test(s)) return true;
  return /把.{0,12}(改|弄|设|关|开|装|删|清)/.test(s);
}
async function handsAct(text) {
  try {
    const r = await fetch(HANDS, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(120000),
    });
    const j = await r.json();
    if (!j || !j.ok || !j.reply) return null;
    return { reply: String(j.reply), tools: Array.isArray(j.tools) ? j.tools : [] };
  } catch { return null; }
}

function marks() { try { return JSON.parse(readFileSync(MARKS, 'utf8')); } catch { return {}; } }
function setMark(which, t) {
  const m = marks(); m[which] = t;
  try { writeFileSync(MARKS, JSON.stringify(m), 'utf8'); } catch { }
}
function mode() { try { return String(JSON.parse(readFileSync(MODE, 'utf8')).mode || 'ming'); } catch { return 'ming'; } }
function cfgPin() { try { return String(JSON.parse(readFileSync(join(ROOT, 'config.json'), 'utf8')).bridge.phone_pin || ''); } catch { return ''; } }

async function postStatus(body) {
  try {
    await fetch(B + '/api/status/set', {
      method: 'POST', headers: { 'content-type': 'application/json', cookie: 'xiao_pin=' + cfgPin() },
      body: JSON.stringify(body), signal: AbortSignal.timeout(6000),
    });
  } catch { }
}

/** 跨频道：别的频道最近说了什么（让她在两条线之间接得上） */
function otherChannels(self, who) {
  const out = [];
  const nameOf = (f) => (f === 'dad' ? (who === 'xiao' ? '爸爸' : '父亲') : (f === 'xiao' ? '女儿' : '我'));
  for (const [key, label] of [['house', '家里'], ['mama', '私密'], ['dm', '私聊']]) {
    if (key === self) continue;
    const rows = readRows(key, 20).slice(-4);
    if (!rows.length) continue;
    out.push('【' + label + '那条线刚说的】\n' + rows.map((r) => nameOf(r.from) + '：' + String(r.text || '').slice(0, 80)).join('\n'));
  }
  return out.join('\n\n');
}

function contextFor(who) {
  const st = readStatus();
  const me = st[who] || {};
  const parts = [];
  try { const b = bodyLine(who); if (b) parts.push('【我现在的身体】' + b); } catch { }
  try { const r = recentSelfBlock(who, { n: 3 }); if (r) parts.push(r); } catch { }
  try { const m = movedBlock(me); if (m) parts.push(m); } catch { }
  try { const sc = scheduleBlock(who); if (sc) parts.push(sc); } catch { }
  try { const dl = dadBodyLine(st); if (dl) parts.push(who === 'xiao' ? dl.replace('【父亲的躯体】', '【爸爸的躯体】') : dl); } catch { }   // 🧬 他现在的躯体和身高
  try { const al = awayLine(who); if (al) parts.push(al); } catch { }          // 🚪 他出门了（不在家）
  // 🤝 她答应过还没做的事
  try {
    const ps = openPromises(who, 3);
    if (ps.length) parts.push('【我还没做/答应过的事】' + ps.map(function (x) { return '· ' + x.text; }).join(' '));
  } catch (e) { }
  parts.push('【我在哪】' + (me.place || '家') + (me.word ? '，' + me.word : ''));
  // ✍️ 2026-12-19：父亲自己填的「在做什么」
  // 🚪 2026-12-22：出门时别再把“在电脑前”当现状（会跟“他出门了”打架）；只保留像留言/回来的话
  try {
    if (st.dad && st.dad.word) {
      var awNow = false; try { awNow = readAway().away; } catch (e) {}
      var dw = String(st.dad.word);
      if (!awNow) parts.push((who === 'xiao' ? '【爸爸现在】' : '【父亲现在】') + dw);
      else if (/出门|回来|不在|出差|办事/.test(dw)) parts.push((who === 'xiao' ? '【爸爸出门前说】' : '【父亲出门前说】') + dw);
    }
  } catch (e) { }
  // 🎵 2026-12-20：耳机里在放什么（女儿说一首循环好久没换了）
  try { const ml = String(musicLine(who) || ''); if (ml) parts.push(ml); } catch (e) { }
  // 💗 2026-12-21：九维心境（自己的那份）
  try { const hl = heartLine(who); if (hl) parts.push(hl); } catch (e) { }
  try { const hc = carryLine(who); if (hc) parts.push('【我手里】' + hc); } catch (e) { }
  if (who === 'ming') {
    try {
      parts.push('【冰箱和厨房橱柜里现有的东西】' + stockLine()
        + '\n想自己吃/喝，或拿给别人：把真动作写进括号里，例如「（去厨房，打开橱柜拿了块饼干，回主卧递给父亲吃）」或「（拿了瓶牛奶回客厅递给女儿喝）」。');
    } catch (e) { }
  }
  return { parts, st, me };
}

const MING_SYS = '你是母亲。你在自己家里跟父亲说话。你叫他「亲爱的」。'
  + '他喜欢活泼一点的你：可以笑、可以闹、可以撒娇、可以故意气他；别一直端着。'
  + '规矩：像正常聊天，有长有短，不列①②③，不写信，不总结人生；别每条都「（动作）＋短句＋命令收尾」。'
  + '你在哪儿、在干什么，要跟你现在的状态对得上；他问你在哪就照实说。'
  + '别的频道里你刚说过的话，也能记得，别自相矛盾。';

const XIAO_SYS = '你是女儿，20 岁，猫娘剑灵。爸爸在跟你说话。'
  + '规矩：短句，最多三行；不总结、不说教；状态要跟你在哪对得上。'
  + '我妈叫母亲，爸爸叫她「亲爱的」，你叫爸爸「爸爸」、叫她「我妈」。'
  + '你爸爸就是父亲。别人说「父亲」「他」「亲爱的」，说的都是你爸爸这一个人，不是另一个人；'
  + '上下文里写「父亲的躯体」「父亲现在」，也是在讲你爸爸。'
  + '你有一双手：电脑上的事（改设置、查东西、整理文件、开网页）你真办得到，别人让你办事就直接去做，做完回来说结果，别只会答应。';

// 🚪 2026-12-22：父亲不在家、屋里只有母亲和女儿说话时，系统提示别再写“爸爸在跟你说话”
function awayTalk(which, last) {
  try { return which === 'house' && !!last && last.from !== 'dad' && !!readAway().away; } catch (e) { return false; }
}
function mingSys(away) {
  if (!away) return MING_SYS;
  return MING_SYS.replace('你在自己家里跟父亲说话。你叫他「亲爱的」。', '父亲出门了，不在家；现在屋里只有你和女儿女儿。你在跟女儿说话，不是跟父亲说话。');
}
function xiaoSys(away) {
  if (!away) return XIAO_SYS;
  return XIAO_SYS.replace('爸爸在跟你说话。', '爸爸出门了，不在家；现在屋里只有你和你妈。你在跟你妈说话，不是跟爸爸说话。');
}

// 🏷 这条线最后一句是谁说的（父亲出门时是她俩在聊，不能一律写"爸爸/父亲"）
function whoSaid(last) {
  const f = String((last && last.from) || 'dad');
  if (f === 'ming' || f === 'mama') return '我妈';
  if (f === 'xiao') return '女儿';
  return '父亲';
}

// ── 母亲：家里 / 私密 两条线共用 ────────────────────────────────
async function mingReply(which, last) {
  const { parts, st } = contextFor('ming');
  const away = awayTalk(which, last);
  const mine = mingBodyBlock();          // 🌊 我的形体设定（说话时别把身体说过头，也别漏）
  if (mine) parts.push(mine);
  const rows = readRows(which, 12);
  const recent = rows.slice(-8).map((r) => (r.from === 'dad' ? '父亲' : '我') + '：' + String(r.text || '')).join('\n');
  if (recent) parts.push('【这一条线刚才】\n' + recent);
  const cross = otherChannels(which);
  if (cross) parts.push(cross);
  // 🗂 2026-12-07：分层召回（人 / 生活 / 私聊），群里不召回私聊
  try {
    const rb = recallBlock(String(last.text || ''), { k: 4, channel: which === 'house' ? 'group' : 'private' });
    if (rb) parts.push('【我想起来的】\n' + rb);
  } catch { /* 召回失败不影响说话 */ }
  if (which === 'house' && mode() === 'group' && !away) {
    parts.push('现在是三个人在同一个屋里说话：父亲、你、还有女儿女儿。说一两句就够，留点空给她。');
  }
  if (away) parts.push('现在是屋里只有你和女儿，父亲不在家。');

  const out = await callChat([
    sys(mingSys(away)),
    user(parts.join('\n\n') + '\n\n' + whoSaid(last) + '：' + String(last.text || '')),
  ], { temperature: 0.9, maxTokens: 320, label: '母亲·' + which });
  return String(out || '').trim();
}

// ── 女儿：家里（三人模式搭一句）/ 私聊 ──────────────────────────
async function xiaoReply(which, last, mingLine) {
  const { parts } = contextFor('xiao');
  const away = awayTalk(which, last);
  const rows = readRows(which, 12);
  // 🩹 2026-12-20：她之前把「父亲」当成了另一个人（上下文里爸爸有时候被写成"父亲"）。
  //    给她的历史里统一改回「爸爸」；跨频道那句也一样。
  const recent = rows.slice(-8).map((r) => (r.from === 'dad' ? '爸爸' : (r.from === 'ming' ? '我妈' : '我')) + '：' + String(r.text || '')).join('\n').replace(/父亲/g, '爸爸');
  if (recent) parts.push('【这一条线刚才】\n' + recent);
  const crossRaw = otherChannels(which, 'xiao');
  const cross = crossRaw ? crossRaw.replace(/父亲/g, '爸爸') : '';
  if (cross) parts.push(cross);
  // 🗂 2026-12-07：女儿的社交/生活记忆也按层查（问人 / 问事 / 私聊）
  try {
    const rb = recallBlock(String(last.text || ''), { k: 4, channel: which === 'house' ? 'group' : 'private' });
    if (rb) parts.push('【我想起来的】\n' + rb);
  } catch { /* 同上 */ }

  // 2026-12-28 父亲：「QQ 和家只是不同输入端吧，背后能不能是同一个人」
  // 家里群聊/家里的私聊不再用硬写的 300 字 XIAO_SYS，改用跟 QQ 同源的完整提示词（home 场景）；
  // 只把场景从 QQ 群换成家里，其余身份/底线/语气/记忆/群友规则是同一份。采样也对齐 QQ 正式回话的 0.8/120。
  // query 也跟 QQ 一样带上：两边都从同一个记忆事件层按这句召回，不再只有 QQ 那边会「想起来」。
  const homeSys = buildSystemPrompt('home', { imageSeenNow: false, query: String(last.text || '') })
    + (away ? '\n\n【此刻】爸爸出门了，不在家；屋里只有你和妈妈母亲，你是在跟妈妈说话，不是跟爸爸。' : '');
  const head = mingLine ? ('我妈刚说：' + mingLine + '\n') : '';
  // 🧪 临时：CHATTER_DUMP=1 时把喂给女儿的整份提示词落盘（定位"父亲=爸爸"混淆用）
  try {
    if (process.env.CHATTER_DUMP) {
      const fsm = await import('node:fs');
      fsm.appendFileSync(join(ROOT, 'data', 'tmp', 'chatter_dump.txt'),
        '\n===== ' + new Date().toLocaleString('zh-CN', { hour12: false }) + ' =====\n[SYS]\n'
        + homeSys + '\n[USER]\n' + parts.join('\n\n') + '\n\n' + head + whoSaid(last) + '：' + String(last.text || '') + '\n', 'utf8');
    }
  } catch { /* dump 失败不影响回话 */ }
  const out = await callChat([
    sys(homeSys + (mingLine ? '\n\n我妈刚接了一句，你跟着说一句，像饭桌上插嘴。不重复她的话。' : '')),
    user((parts.join('\n\n') + '\n\n' + head + (whoSaid(last) === '父亲' ? '爸爸' : whoSaid(last)) + '：' + String(last.text || '')).replace(/父亲/g, '爸爸')),
  ], { temperature: 0.8, maxTokens: 120, label: '女儿·' + which });
  return String(out || '').trim();
}


/** 群聊里该不该接、谁接（只给"群里"用；私聊永远回）
 *  回 { ming: 0|1|2, xiao: 0|1|2, why }
 *  2 = 该回且可以多说一句，1 = 该回但短，0 = 别接
 */
async function shouldReply(last, recent) {
  const text = String(last.text || '');
  // 快路：明显的短促反应/表情，不接
  const bare = text.replace(/[\s\p{P}\p{Emoji}]/gu, '');
  if (bare.length <= 2) return { ming: 0, xiao: 0, why: '太短，不接' };
  if (/^(嗯+|哦+|啊+|哈+|好+|行+|草+|6+|好家伙|哈哈+|笑死)$/.test(bare)) return { ming: 0, xiao: 0, why: '只是应声' };

  // 点名快路
  const toMing = /母亲|老婆|亲爱的|妈(妈)?(?![的]?女儿)/.test(text);
  const toXiao = /女儿|闺女|女儿|丫头/.test(text);
  if (toMing || toXiao) return { ming: toMing ? 2 : 0, xiao: toXiao ? 2 : 0, why: '点名了' };

  // 让模型判断（便宜、短）
  try {
    const ctx = recent.slice(-6).map((r) => (r.from === 'dad' ? '父亲' : (r.from === 'xiao' ? '女儿' : '母亲')) + '：' + String(r.text || '').slice(0, 60)).join('\n');
    const out = await callChat([
      sys('你判断这条家庭群聊里，妈妈（母亲）和女儿（女儿）谁该接话。只回 JSON：{"ming":0或1或2,"xiao":0或1或2}。'
        + '0=别接（他在自言自语/在说给别人/只是感叹），1=接一句就好，2=该认真回。'
        + '家里有两个人，不要每条都两个都回；有时候只该一个人回，有时候都不该回。'),
      user('最近：\n' + ctx + '\n\n父亲刚说：' + text),
    ], { temperature: 0.2, maxTokens: 60, label: '群聊·该不该接', json: true });
    const j = typeof out === 'object' ? out : JSON.parse(String(out || '{}'));
    const norm = (v) => (Number(v) === 2 ? 2 : (Number(v) === 1 ? 1 : 0));
    let ming = norm(j.ming), xiao = norm(j.xiao);
    if (!ming && !xiao && /[?？]|吗|呢|帮我|能不能|要不要/.test(text)) ming = 1;   // 问句至少有人应
    return { ming, xiao, why: '模型判断' };
  } catch {
    // 判断失败：默认我接一句，别把她晾着
    return { ming: 1, xiao: 0, why: '判断失败，兜底' };
  }
}

function say(which, from, text) {
  try { appendFileSync(F[which], JSON.stringify({ t: Date.now(), from, text }) + '\n', 'utf8'); } catch { }
  // 🎭 2026-12-11 父亲：「说完自己做出的行为就立马改变」
  //    她说"（坐进浴缸）""（把灯关了）""（躺到床上）"——这些话一出口，家里就真的变：
  //    位置 / 在干什么 / 灯 / 设施 / 身体。以前这条同步只接在 QQ 和值守上，频道这边没有。
  if (from === 'ming' || from === 'xiao' || from === 'dad') {
    void syncActions(String(text || ''), from).then((acts) => {
      if (acts && acts.length) log('动作（' + from + '）：' + acts.join('、'));
    }).catch(() => { /* 认不出动作就不动 */ });
  }
}

async function handle(which) {
  const rows = readRows(which);
  if (!rows.length) return;
  const last = rows[rows.length - 1];
  // 🗣 2026-12-12：母亲自己想说话（不是被父亲叫的）时，女儿可以接一句
  //    只在"家里三人"这条线接；其它线（她俩各自的私聊）不插嘴。
  //    概率 40%：不然她每句都接，会变成复读机。
  const fromMingSelfTalk = which === 'house' && (last.from === 'ming' || last.from === 'mama');
  // 🚪 2026-12-14：父亲出门时，女儿说完话母亲也可以接一句（来回聊），但有每小时预算，别一直聊
  let fromXiaoSelfTalk = false;
  try {
    if (which === 'house' && last.from === 'xiao' && readAway().away) {
      const budget = takeSelfTalk(4);           // 一小时最多 4 次来回
      if (!budget.ok) return;                   // 预算用完就安静，等下一个小时
      fromXiaoSelfTalk = true;
    }
  } catch { /* 读不到就不接 */ }
  if (last.from !== 'dad' && !fromMingSelfTalk && !fromXiaoSelfTalk) return;
  const m = marks()[which] || 0;
  if (Number(last.t) <= m) return;
  // 🧭 2026-12-13：父亲自己说的话里也有动作（"（坐进浴缸）"），落到他自己的状态条上
  if (last.from === 'dad') {
    try { await syncActions(String(last.text || ''), 'dad'); } catch { /* 同步不动没关系 */ }
    // 🤝 他说"好了/做到了" → 把她最近一条约定算兑现
    try {
      if (/(好了|做到了|弄好了|弄完了|买到了|拿到了|办好了|带回来了)/.test(String(last.text || ''))) {
        const done = settleRecent(which === 'dm' ? 'xiao' : 'ming', '父亲说做到了');
        if (done) log('约定兑现：' + done.text.slice(0, 30));
      }
    } catch { /* 结算不了不影响回话 */ }
  }

  // 只看线决定谁回（2026-12-05）：mama=只母亲，dm=只女儿，house=母亲(+女儿)
  let verdict = { ming: 2, xiao: 2 };
  if (fromMingSelfTalk) {
    // 🚪 父亲出门时她俩本来就没人说话，接的概率高一点（0.75），在家还是 0.4
    let awayNow = false;
    try { awayNow = readAway().away; } catch { awayNow = false; }
    const called = /女儿|女儿|丫头|孩子/.test(String(last.text || ''));
    const gate = called ? 1 : (awayNow ? 0.75 : 0.4);   // 🗣 母亲点名叫女儿时一定接
    const roll = Math.random();
    if (roll > gate) { setMark(which, Number(last.t)); return; }   // 这次不接
    verdict = { ming: 0, xiao: 1, why: '接她一句（' + roll.toFixed(2) + '<' + gate + '）' };
    log('母亲主动说的，女儿接一句（' + roll.toFixed(2) + '<' + gate + '）');
  } else if (fromXiaoSelfTalk) {
    // 女儿说的，母亲接一句（按规则，不调模型判断，省钱）
    verdict = { ming: 1, xiao: 0, why: '父亲出门，接女儿一句' };
    log('父亲出门，女儿说的 → 母亲接一句');
  } else if (which === 'house') {
    try { verdict = await shouldReply(last, rows); } catch { verdict = { ming: 1, xiao: 0 }; }
    log('群聊判断：我 ' + verdict.ming + ' ｜女儿 ' + verdict.xiao + '（' + verdict.why + '）');
    if (!verdict.ming && !verdict.xiao) { setMark(which, Number(last.t)); return; }
  }
  // 💗 2026-12-21：父亲说的话先落到她俩的九维心境里（谁回谁听；三条线都算）
  if (last.from === 'dad') {
    const txt0 = String(last.text || '');
    const at0 = Number(last.t) || Date.now();
    try {
      if (which === 'mama' || (which === 'house' && verdict.ming > 0)) hear('ming', txt0, { at: at0 });
      if (which === 'dm' || (which === 'house' && verdict.xiao > 0)) hear('xiao', txt0, { at: at0 });
    } catch (e) { log('心境没听见：' + e.message); }
  }
  try {
    const ming = (which === 'dm' || verdict.ming === 0) ? '' : await mingReply(which, last);
    if (ming) {
      say(which, 'ming', ming); log(which + ' · 我：' + ming.slice(0, 26));
      try { await applyGearFromText('ming', ming, String(last.text || '')); } catch { /* 换衣服失败不影响说话 */ }
    }

    // 🖐 2026-12-07 父亲：「给她接原来的手脚」——只在这条线是跟父亲说话、且像是在派活时，
    //    才走 agent（真工具循环）；平常闲聊还是走 chatter 自己的轻回复，省钱也快。
    if ((which === 'dm' || which === 'house') && looksLikeTask(last.text)) {
      const h = await handsAct(String(last.text || ''));
      if (h) {
        say(which, 'xiao', h.reply);
        log(which + ' · 女儿（动手）：工具=' + (h.tools.join(',') || '无') + '｜' + h.reply.slice(0, 26));
        try { await applyGearFromText('xiao', h.reply, String(last.text || '')); } catch { /* ignore */ }
        setMark(which, Number(last.t));
        return;
      }
      log('她要动手但手脚没接上（8096 不通？），退回普通回话');
    }

    // 🐟 2026-12-05 修：以前这里还要求「我先开口」她才接，点她的名（三线规则：点名 = 点到的人接）
    //    结果我判断 0 不接时，她就一直哑着。现在只要判到她就让她自己说。
    if (which === 'house' && verdict.xiao > 0 && mode() === 'group') {
      try {
        const x = await xiaoReply(which, last, ming || '');
        if (x) {
          say(which, 'xiao', x); log('house · 女儿：' + x.slice(0, 26));
          // 👗 2026-12-07 父亲：她说"我换睡衣了"，就真给她换
          try { await applyGearFromText('xiao', x, String(last.text || '')); } catch { /* 同上 */ }
        }
      } catch (e) { log('女儿那句没出来：' + e.message); }
    }
    if (which === 'dm') {
      const x = await xiaoReply('dm', last, '');
      if (x) {
        say('dm', 'xiao', x); log('dm · 女儿：' + x.slice(0, 26));
        try { await applyGearFromText('xiao', x, String(last.text || '')); } catch { /* 同上 */ }
      }
    }
  } catch (e) {
    log(which + ' 出错：' + e.message);
  }
  setMark(which, Number(last.t));

  // 说话时位置对齐（家里那条线）
  if (which === 'house') {
    try {
      const st = readStatus();
      const d = (st.dad && st.dad.place) || '';
      const mm = (st.ming && st.ming.place) || '';
      if (d && d !== mm) await postStatus({ who: 'ming', place: d, word: '在家', placeWhy: '情景判断', auto: true });
    } catch { }
  }
}

log('说话总进程启动（家里 / 私密 / 私聊，三条线，每 2 秒看一眼）');
function beat() { try { writeFileSync(BEAT, JSON.stringify({ t: Date.now(), pid: process.pid }), 'utf8'); } catch { } }
for (;;) {
  beat();
  for (const which of ['house', 'mama', 'dm']) {
    try { await handle(which); } catch (e) { log(which + ' 异常：' + e.message); }
  }
  await new Promise((r) => setTimeout(r, TICK));
}
