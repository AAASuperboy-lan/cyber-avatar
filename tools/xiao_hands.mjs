// 🖐 2026-12-07 父亲：「给她接原来的手脚」
//
// 她原来的手脚长在 QQ 那条腿上（src/bot.js → src/agent.js 的工具循环）。
// 号还封着，那条腿断了 —— 但工具循环本身不依赖 QQ：
//   runMasterAgent() 就是"爸爸私聊让她干活"时走的那个入口，工具表、权限、护栏全在 agent.js 里。
//
// 这个进程把那个入口挂到本机一个 HTTP 口上（只监听 127.0.0.1）：
//   POST /act  { text: "把电脑睡眠时间改成五小时" }
//   → { ok, ms, reply }
//
// 谁都能用：频道（chatter）、家页面、控制台。QQ 恢复后两条腿可以同时存在。
//
// 用法：node tools/xiao_hands.mjs [--once "一句话"]
import http from 'node:http';
import { loadConfig, masterQQ } from '../src/config.js';
import { runMasterAgent } from '../src/agent.js';

const PORT = Number(process.env.XIAO_HANDS_PORT || 8096);
const HOST = '127.0.0.1';
const T0 = Date.now();

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

async function act(text) {
  const cfg = loadConfig();
  const who = String(masterQQ(cfg) || '');
  const t0 = Date.now();
  const out = await runMasterAgent({
    bot: null,                 // 没有 QQ 连接：qq_* 工具会报错，她得改用本机的办法
    cfg,
    gid: '',                   // 私聊语境
    text,
    nick: '爸爸',
    evt: {
      type: 'private',
      user_id: who,
      text,
      name: '爸爸',
      time: Math.floor(Date.now() / 1000),
    },
  });
  // runMasterAgent 返回的是 { reply, used, isOperation, honestyNotice } —— 不是字符串
  const reply = String((out && out.reply) || '');
  const used = Array.isArray(out && out.used) ? out.used : [];
  return { ms: Date.now() - t0, reply, used };
}

// 命令行单跑（测一条就退）
if (process.argv.includes('--once')) {
  const i = process.argv.indexOf('--once');
  const text = String(process.argv[i + 1] || '在吗');
  try {
    const r = await act(text);
    console.log('耗时 ' + r.ms + 'ms  用了工具：' + (r.used.join(',') || '没有'));
    console.log(r.reply);
  } catch (e) {
    console.error('出错：' + (e && e.message || e));
    process.exitCode = 1;
  }
  process.exit();
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/health') return json(res, 200, { ok: true, upSec: Math.round((Date.now() - T0) / 1000) });
  if ((req.url || '').split('?')[0] !== '/act' || req.method !== 'POST') return json(res, 404, { ok: false, error: '只有 POST /act' });
  let raw = '';
  try { for await (const ch of req) raw += ch; } catch { /* ignore */ }
  let b = {};
  try { b = JSON.parse(raw || '{}'); } catch { b = {}; }
  const text = String(b.text || '').trim().slice(0, 500);
  if (!text) return json(res, 400, { ok: false, error: '空的' });
  try {
    const r = await act(text);
    console.log('[' + new Date().toLocaleTimeString('zh-CN') + '] 干活 ' + r.ms + 'ms｜工具:' + (r.used.join(',') || '无') + '｜' + text.slice(0, 30) + ' → ' + r.reply.slice(0, 50).replace(/\n/g, ' '));
    return json(res, 200, { ok: true, ms: r.ms, reply: r.reply, tools: r.used });
  } catch (e) {
    console.error('[hands] 出错：' + (e && e.message || e));
    return json(res, 500, { ok: false, error: String(e && e.message || e) });
  }
});

server.listen(PORT, HOST, () => {
  console.log('[hands] 她的手脚挂上了：http://' + HOST + ':' + PORT + '/act（只监听本机）');
});
