// 🖼 哨兵：盯"她发出去的话里，有没有标记没被转换、直接漏成字面占位符"
// ─────────────────────────────────────────────────────────────────────────────
// 为什么这么判：线上发送前一定会过 src/utils.js 的 richToMessage()。
//   所以这里**调用同一个函数**，再看结果里剩下的**文本段**还有没有 `[face:14]` / `[表情14]` 这种形状 ——
//   有 = 真的会漏到 QQ（是真的 bug）；没有 = 转换成功（哪怕日志里看着像标记，那也是真表情段的渲染样子，
//   例如 [表情14] 是"真表情"的显示形态，属于误报区，本脚本不报）。
//
// 用法：node tools/watch_placeholders.mjs [盯多久分钟,默认60] [每轮间隔秒,默认20]
// 退出码：0=盯满时长没发现（正常）；2=发现了泄漏（打印原文 + 建议）
// 顺便每轮看一眼她的健康：进程还在不在、status.json 多久没写、NapCat 连没连、值守开没开。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { richToMessage } from '../src/utils.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LOG_DIR = path.join(ROOT, 'data', 'logs');
const STATUS = path.join(ROOT, 'data', 'status.json');
const PIDFILE = path.join(ROOT, 'data', 'bot.pid');
const OUT = path.join(ROOT, 'data', 'tmp', 'watch_placeholders.log');
const ERRLOG = path.join(ROOT, 'data', 'bot_err.log');      // 新加：她的错误日志（怪段诊断会写这里）
const OUTBOX = path.join(ROOT, 'data', 'console_chat', 'outbox.jsonl');   // 控制台对话页的回执
let errOffset = 0;                                          // 只读"开张之后"新增的部分

const minutes = Number(process.argv[2] || 60);
const everySec = Number(process.argv[3] || 20);
const deadline = Date.now() + minutes * 60 * 1000;

const MARK = /\[[^\]\n]{0,24}(?:face|表情|emoji|img|at|poke|reply)[^\]\n]{0,24}\]/i;
const bootMs = Date.now();          // 只对"启动之后"的新消息报警；历史旧垃圾只记数
const seen = new Set();
let checked = 0;
let legacy = 0;
const leaks = [];

const say = (s) => {
  const line = `[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${s}`;
  console.log(line);
  try { fs.appendFileSync(OUT, line + '\n', 'utf8'); } catch { /* ignore */ }
};

function healthLine() {
  let pid = 0, napcat = null, ageSec = null, active = null;
  try {
    const o = JSON.parse(fs.readFileSync(STATUS, 'utf8'));
    pid = Number(o.pid) || 0; napcat = o.napcatConnected; active = o.avatarActive;
    ageSec = Math.round((Date.now() - fs.statSync(STATUS).mtimeMs) / 1000);
  } catch { /* ignore */ }
  if (!pid) { try { pid = Number(JSON.parse(fs.readFileSync(PIDFILE, 'utf8')).pid) || 0; } catch { /* ignore */ } }
  let alive = false;
  try { process.kill(pid, 0); alive = true; } catch { alive = false; }
  return `她 pid=${pid} ${alive ? '存活' : '⚠ 不在'} ｜ status.json ${ageSec == null ? '⚠ 读不到' : ageSec + ' 秒前'} ｜ NapCat ${napcat === true ? '已连' : '⚠ ' + napcat} ｜ 值守 ${active ? '开' : '关'}`;
}

function scan() {
  let files = [];
  try { files = fs.readdirSync(LOG_DIR).filter((f) => f.endsWith('.jsonl')); } catch { return; }
  for (const f of files) {
    let lines;
    try { lines = fs.readFileSync(path.join(LOG_DIR, f), 'utf8').trim().split('\n'); } catch { continue; }
    for (const l of lines) {
      let o; try { o = JSON.parse(l); } catch { continue; }
      if (!o) continue;                                             // 来消息/她发出去的都要看
      const raw = String(o.text || '');
      const key = String(f) + '|' + String(o.t) + '|' + raw.slice(0, 60);
      if (seen.has(key)) continue;
      seen.add(key);
      if (!raw) continue;
      const isMine = (o.ai === true || o.self === true);
      const isNew = Number(o.t) >= bootMs;        // 只对"启动之后"的消息报警（历史旧垃圾只记数）
      // ⓪ 「收进来的」消息里出现 [object Object] = 段渲染崩了（2026-10-08 爸爸报的那个：
      //    别人的消息被 String(对象数组) 了）。她发出去的话由下面的转换器判据兜着，这条专盯"来消息"。
      if (!isMine && raw.includes('[object Object]')) {
        if (isNew) leaks.push({ kind: '收进来的消息', gid: f.replace('.jsonl', ''), t: o.t, raw, bad: ['[object Object]'], dropped: [] });
        else legacy++;
        continue;
      }
      if (!isMine) continue;                                        // 她发出去的才过转换器判据
      checked++;
      const r = richToMessage(raw);
      const texts = r.kind === 'text'
        ? [String(r.text || '')]
        : (r.segments || []).filter((s) => s && s.type === 'text').map((s) => String(s.data?.text || ''));
      const bad = texts.filter((t) => MARK.test(t));
      if (bad.length) leaks.push({ gid: f.replace('.jsonl', ''), t: o.t, raw, bad, dropped: r.dropped || [] });
    }
  }
}

say(`🖼 哨兵开张：盯 ${minutes} 分钟（每 ${everySec} 秒一轮）——判据=发送前那套 richToMessage + 读她进程自己记的出站原文（**绝不连 NapCat**）`);
try { errOffset = fs.statSync(ERRLOG).size; } catch { errOffset = 0; }   // 只认开张之后新写的诊断
scan();
scanOutbox();
say(`   开张先补扫了 ${checked} 条历史记录，泄漏 ${leaks.length} 条`);

/** 盯 bot_err.log 的增量：出现"怪段"诊断（= 有消息段的 data 里塞了对象）就报警 */
function scanErrLog() {
  let size = 0;
  try { size = fs.statSync(ERRLOG).size; } catch { return; }
  if (size < errOffset) errOffset = 0;
  if (size === errOffset) return;
  let txt = '';
  try {
    const fd = fs.openSync(ERRLOG, 'r');
    const buf = Buffer.alloc(size - errOffset);
    fs.readSync(fd, buf, 0, buf.length, errOffset);
    fs.closeSync(fd);
    txt = buf.toString('utf8');
  } catch { return; }
  errOffset = size;
  for (const line of txt.split('\n')) {
    if (line.includes('没法当文本读')) {
      leaks.push({ kind: '怪段（原始段已记在 bot_err.log）', gid: '(来消息)', t: Date.now(), raw: line.slice(0, 260), bad: ['段里的对象/数组'], dropped: [] });
    }
    // 🩸 2026-10-09 新加的出口网：发送层发现要发的内容里有 [object Object] 就会写这一行。
    //    它一响就说明"上游又把段数组当文本了" —— 虽然已经被擦掉没发出去，也必须当泄漏报出来（本来的样子就是 bug）。
    if (line.includes('拦住占位符')) {
      leaks.push({ kind: '❗出口拦住占位符（已擦掉，没发出去，但上游出错）', gid: '(发送层)', t: Date.now(), raw: line.slice(0, 260), bad: ['[object Object]'], dropped: [] });
    }
  }
}

// ── 盯"QQ 服务器那一侧"（2026-10-09 就是靠这一步抓到真凶的）──────────────────
//   本地存档记的是"她想说的话"（干净），真正发出去的段要到 NapCat 那边才看得见 ——
//   当时群里显示 [object Object]、而本地记录完好，就是因为发送层把**段数组**当文本了。
//   ⚠⚠ 血的教训（2026-10-09 12:45）：我（DSH）当时为了取证，**另开一条 WS 去轮询 NapCat 的群历史接口**，
//   每 8 秒一次 —— 结果把 NapCat 打进错误路径（`Error: 消息undefined不存在`，每 8 秒一条），
//   爸爸当场发现"连消息都收不到了"。**这个脚本永远不许连 NapCat、不许轮询历史接口。**
//   改成读她进程自己写的出站原文：src/onebot.js 的 logSendWire() 会把交给 NapCat 的 payload
//   原样追加到 data/send_wire.jsonl —— 零副作用、不影响她收消息，而且记的就是"真正发出去的东西"。
const SEND_WIRE = path.join(ROOT, 'data', 'send_wire.jsonl');
let wireChecked = 0;
let wireOffset = 0;
try { wireOffset = fs.statSync(SEND_WIRE).size; } catch { wireOffset = 0; }   // 只认开张之后新写的

function scanSendWire() {
  let size = 0;
  try { size = fs.statSync(SEND_WIRE).size; } catch { return; }
  if (size < wireOffset) wireOffset = 0;                   // 被她自己轮转/清空过
  if (size === wireOffset) return;
  let txt = '';
  try {
    const fd = fs.openSync(SEND_WIRE, 'r');
    const buf = Buffer.alloc(size - wireOffset);
    fs.readSync(fd, buf, 0, buf.length, wireOffset);
    fs.closeSync(fd);
    txt = buf.toString('utf8');
  } catch { return; }
  wireOffset = size;
  for (const line of txt.split('\n')) {
    if (!line.trim()) continue;
    wireChecked++;
    let o = null; try { o = JSON.parse(line); } catch { continue; }
    const dump = JSON.stringify((o && o.params) || {});
    const bad = [];
    if (dump.includes('[object Object]')) bad.push('[object Object]');
    if (dump.includes('"type":"face"')) bad.push('表情段（已禁用还发）');
    if (bad.length) {
      leaks.push({ kind: '❗真正发出去的 payload 有问题', gid: (o.params && (o.params.group_id || o.params.user_id)) || '?', t: o.t, raw: dump.slice(0, 260), bad, dropped: [] });
    }
  }
}

/** 盯"控制台对话页的回执"：不进 QQ，但爸爸会在对话页里看见，也得干净 */
function scanOutbox() {
  let lines = [];
  try { lines = fs.readFileSync(OUTBOX, 'utf8').trim().split('\n'); } catch { return; }
  for (const l of lines) {
    let o; try { o = JSON.parse(l); } catch { continue; }
    const raw = String((o && o.text) || '');
    const key = 'outbox|' + String(o && o.t) + '|' + raw.slice(0, 60);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!raw) continue;
    if (raw.includes('[object Object]')) {
      if (Number(o.t) >= bootMs) leaks.push({ kind: '控制台回执里有 [object Object]', gid: 'console', t: o.t, raw, bad: ['[object Object]'], dropped: [] });
      else legacy++;
      continue;
    }
    const r = richToMessage(raw);
    const texts = r.kind === 'text'
      ? [String(r.text || '')]
      : (r.segments || []).filter((s) => s && s.type === 'text').map((s) => String(s.data?.text || ''));
    const bad = texts.filter((t) => MARK.test(t));
    if (bad.length) {
      if (Number(o.t) >= bootMs) leaks.push({ kind: '控制台回执', gid: 'console', t: o.t, raw, bad, dropped: r.dropped || [] });
      else legacy++;
    }
  }
}

let round = 0;
while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, everySec * 1000));
  round++;
  const before = leaks.length;
  scan();
  scanOutbox();
  scanErrLog();
  scanSendWire();          // 读她进程自己记的出站原文（绝不另开 NapCat 连接）
  if (leaks.length > before) {
    for (const k of leaks.slice(before)) {
      say(`❌❌ 发现泄漏！[${k.kind || '发出的话'}] 群 ${k.gid}  原文：${k.raw.slice(0, 120)}`);
      say(`     没转掉的：${k.bad.join(' / ')}   被丢弃的标记：${JSON.stringify(k.dropped)}`);
    }
    say('👉 这是真 bug：把上面那条原文交给 DSH，按原文补规则即可。');
    say(`   健康：${healthLine()}`);
    process.exit(2);
  }
  if (round % 15 === 0) say(`… 第 ${round} 轮：累计检查 ${checked} 条本地记录 + ${wireChecked} 条出站 payload，泄漏 0 条 ｜ ${healthLine()}`);
}

say(`✅ 盯满 ${minutes} 分钟：累计检查 ${checked} 条她发出的话 + ${wireChecked} 条出站 payload，**没发现一处泄漏**`);
say(`   收工健康：${healthLine()}`);
process.exit(0);
