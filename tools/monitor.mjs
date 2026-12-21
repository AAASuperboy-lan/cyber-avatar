// 现场监控：盯 NapCat 端口 / 新群消息 / 面板日志，有变化就打印
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const GROUP = process.argv[2] || '100000011';   // 默认盯「中枢」
const LOGF = join(DATA, 'logs', GROUP + '.jsonl');
const PANEL = join(DATA, 'panel_log.txt');

const portOpen = (port) => new Promise((res) => {
  const s = net.connect({ port, host: '127.0.0.1' });
  const done = (v) => { try { s.destroy(); } catch {} res(v); };
  s.setTimeout(400); s.on('connect', () => done(true)); s.on('timeout', () => done(false)); s.on('error', () => done(false));
});

const ts = () => new Date().toLocaleTimeString('zh-CN', { hour12: false });
let last = { ws: null, webui: null };
let sizes = { log: 0, panel: 0 };

async function tick() {
  const [ws, webui] = await Promise.all([portOpen(3001), portOpen(6099)]);
  if (ws !== last.ws || webui !== last.webui) {
    console.log(`[${ts()}] 状态变化：NapCat WS3001=${ws ? '在线' : '离线'}  WebUI6099=${webui ? '在线' : '离线'}`);
    if (ws && !last.ws) console.log(`[${ts()}] ✔ NapCat 回来了，等待剑灵自动重连…`);
    last = { ws, webui };
  }
  // 新群消息
  if (existsSync(LOGF)) {
    const size = statSync(LOGF).size;
    if (size > sizes.log) {
      const buf = readFileSync(LOGF);
      const chunk = buf.subarray(sizes.log).toString('utf8');
      for (const line of chunk.split('\n').filter(Boolean)) {
        try {
          const m = JSON.parse(line);
          const who = m.self ? '剑灵/我' : m.name || m.uid;
          console.log(`[${ts()}] 💬 群消息 ${who}：${(m.text || '').slice(0, 80)}`);
        } catch { /* ignore */ }
      }
      sizes.log = size;
    }
  } else { sizes.log = 0; }
  // 面板/剑灵日志新增
  if (existsSync(PANEL)) {
    const size = statSync(PANEL).size;
    if (size > sizes.panel) {
      const chunk = readFileSync(PANEL).subarray(sizes.panel).toString('utf8');
      for (const line of chunk.split('\n').filter(Boolean).slice(-10)) console.log(`[${ts()}] 📋 ${line}`);
      sizes.panel = size;
    }
  } else { sizes.panel = 0; }
}

// 初始化尺寸，避免把历史全刷出来
if (existsSync(LOGF)) sizes.log = statSync(LOGF).size;
if (existsSync(PANEL)) sizes.panel = statSync(PANEL).size;
console.log(`[${ts()}] 监控已启动：盯群 ${GROUP}、NapCat 端口、面板日志`);
await tick();
setInterval(() => { tick().catch(() => {}); }, 4000);
