// 📸 给页面拍一张（也能先点一下某个元素再拍）
//
// 为什么要有这个：家里那页是 canvas 画的，改完只有真的打开看才知道好不好看。
// 用 Edge 的 CDP 连上去，点一下、等一下、截图，不改页面代码。
//
// 跑法：
//   node tools/ui_shot.mjs "http://127.0.0.1:8098/home?pin=9523" shot.png
//   node tools/ui_shot.mjs "http://127.0.0.1:8098/home?pin=9523" shot.png "#bodyTab"
//
// 没连上会自动起一个 headless Edge（自己的 user-data-dir，不碰你正在用的浏览器），
// 拍完把它关掉。要连别的端口：设环境变量 CDP_PORT。
import { writeFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

const [url, out, clickSel] = process.argv.slice(2);
if (!url || !out) {
  console.error('用法：node tools/ui_shot.mjs <url> <out.png> [clickSelector]');
  process.exit(2);
}
const PORT = Number(process.env.CDP_PORT || 9333);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

async function version() {
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1500) });
    return await r.json();
  } catch { return null; }
}

let owned = null;
let ver = await version();
if (!ver) {
  const exe = EDGE_PATHS.find((p) => existsSync(p));
  if (!exe) { console.error('找不到 Edge，也没连上 CDP'); process.exit(1); }
  const profile = mkdtempSync(join(tmpdir(), 'ui-shot-'));
  owned = spawn(exe, [
    '--headless=new', '--disable-gpu', `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*',
    '--no-first-run', '--no-default-browser-check', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  for (let i = 0; i < 25 && !ver; i++) { await sleep(400); ver = await version(); }
  if (!ver) { console.error('Edge 起来了但 CDP 连不上'); owned.kill(); process.exit(1); }
}

const ws = new WebSocket(ver.webSocketDebuggerUrl);
const pending = new Map();
const errs = [];
let seq = 0;
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(typeof ev.data === 'string' ? ev.data : '');
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params && m.params.exceptionDetails;
    errs.push((d && (d.text || (d.exception && d.exception.description))) || 'exception');
  }
});
const send = (method, params = {}, sessionId) => new Promise((res) => {
  const id = ++seq;
  pending.set(id, res);
  ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
});
const evalIn = async (sid, expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, sid)).result;

await new Promise((r) => ws.addEventListener('open', r, { once: true }));

const t = await send('Target.createTarget', { url: 'about:blank' });
const sid = (await send('Target.attachToTarget', { targetId: t.result.targetId, flatten: true })).result.sessionId;
await send('Page.enable', {}, sid);
await send('Runtime.enable', {}, sid);
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sid);

await send('Page.navigate', { url }, sid);
await sleep(Number(process.env.SHOT_WAIT || 3500));

if (clickSel) {
  const r = await evalIn(sid, `(function(){var e=document.querySelector(${JSON.stringify(clickSel)}); if(!e) return "no-el"; e.click(); return "clicked";})()`);
  console.log('click', clickSel, '→', r && r.result && r.result.value);
  await sleep(1500);
}

const shot = await send('Page.captureScreenshot', { format: 'png' }, sid);
writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
console.log('saved', out);
if (errs.length) console.log('页面报错：', errs.slice(0, 5).join(' | '));

await send('Target.closeTarget', { targetId: t.result.targetId });
ws.close();
if (owned) owned.kill();
