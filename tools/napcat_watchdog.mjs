// tools/napcat_watchdog.mjs —— 女儿 的 NapCat/剑灵 值守（2026-10-03 第2版）
// ⚠ 第1版用 tasklist 数 QQ 进程判断 NapCat 死活 —— 在这台机器上**进程探测会假阴性**
//   （tasklist/GetProcessById/枚举/WMI 都可能看不到活着的进程），结果它反复"拉起 NapCat"造出重复实例。
//   所以第2版**只看端口**（端口监听与进程可见性无关）+ 心跳文件：
//     ① NapCat 死活：6099（WebUI）或 3001（OneBot）有监听 = 活着；都没有 → 拉起（90 秒冷却，防抖）
//     ② 剑灵死活：data\status.json 心跳（>90 秒没更新才算死）→ 重启
//     ③ 3001 一开 → 记上线标记 + 再确认剑灵在跑
// 日志：data/napcat_watchdog.log   上线标记：data/napcat_online.txt
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const BASE = 'C:\\Users\\<user>\\Desktop\\cyber-avatar';
const LOG = path.join(BASE, 'data', 'napcat_watchdog.log');
const MARK = path.join(BASE, 'data', 'napcat_online.txt');
const STATUS = path.join(BASE, 'data', 'status.json');

function log(msg) {
  const line = `[${new Date().toLocaleString('sv-SE')}] ${msg}`;
  try { fs.appendFileSync(LOG, line + '\n'); } catch {}
  console.log(line);
}
function sh(cmd) {
  try { return execFileSync('cmd.exe', ['/c', cmd], { encoding: 'utf8', windowsHide: true, timeout: 20000 }); }
  catch (e) { return (e && e.stdout) ? String(e.stdout) : ''; }
}
function portOpen(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port, timeout: 900 });
    let settled = false;
    const done = (v) => { if (settled) return; settled = true; try { s.destroy(); } catch {} resolve(v); };
    s.once('connect', () => done(true));
    s.once('timeout', () => done(false));
    s.once('error', () => done(false));
  });
}
function heartbeat() {
  try {
    const j = JSON.parse(fs.readFileSync(STATUS, 'utf8'));
    const ageSec = Math.round((Date.now() - fs.statSync(STATUS).mtimeMs) / 1000);
    return { pid: j.pid, uptime: j.uptimeSec, ageSec, napcat: j.napcatConnected };
  } catch { return null; }
}
function runTask(name) {
  sh(`schtasks /run /tn "${name}"`);
  log(`已触发计划任务「${name}」`);
}

log('值守启动（第2版：端口判活 + 心跳判活，每 15 秒一轮）');
let lastNapcatLaunch = 0, lastBotLaunch = 0, onlineLogged = false, lastState = '';

for (;;) {
  const now = Date.now();
  const webui = await portOpen(6099);
  const onebot = await portOpen(3001);
  const napcatUp = webui || onebot;
  const hb = heartbeat();
  // 只在"粗状态"变化时记日志（原来把 uptime 放进去 → 每 15 秒都写一行，一晚 2000 行）
  const botState = !hb ? 'none' : (hb.ageSec > 90 ? 'stale' : 'alive');
  const state = `napcat=${napcatUp ? 'up' : 'DOWN'} 3001=${onebot ? 'open' : 'closed'} bot=${botState}(pid=${hb ? hb.pid : '?'})`;
  if (state !== lastState) { log(state); lastState = state; }

  // ① NapCat 不在 → 拉起（90 秒冷却，避免可见性误判造成重复实例）
  if (!napcatUp) {
    if (now - lastNapcatLaunch > 90000) {
      log('6099/3001 都没有监听 → 判定 NapCat 不在，拉起');
      runTask('女儿_NapCat');
      lastNapcatLaunch = now;
    }
  }

  // ② 剑灵心跳停了 → 重启（90 秒冷却）
  if (!hb || hb.ageSec > 90) {
    if (now - lastBotLaunch > 90000) {
      log(`剑灵心跳异常（${hb ? 'status.json 已 ' + hb.ageSec + ' 秒没更新, pid=' + hb.pid : '读不到 status.json'}）→ 重启剑灵`);
      runTask('女儿_剑灵');
      lastBotLaunch = now;
    }
  }

  // ③ 3001 一开就记录上线
  if (onebot && !onlineLogged) {
    onlineLogged = true;
    log(`★ NapCat 的 OneBot 3001 已监听 → 女儿应该连上了（napcatConnected=${hb ? hb.napcat : '?'}）`);
    try { fs.writeFileSync(MARK, `OneBot 3001 上线于 ${new Date().toLocaleString('sv-SE')}\n`); } catch {}
  }
  if (!onebot) onlineLogged = false;

  await new Promise((r) => setTimeout(r, 15000));
}
