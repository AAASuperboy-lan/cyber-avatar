// 剑灵 · 控制台服务端（零依赖，前端在 tools/panel/console.html）
import http from 'node:http';
import { readFileSync, writeFileSync, existsSync, appendFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import { loadConfig, resetCache, saveConfig, ensureGroup } from './config.js';
import { paths, panelLogTail, appendPanelLog } from './panel.js';
import { engineState, checkEngines } from './ai.js';
import { log, logErr } from './utils.js';
// 🪟 所有"帮主人把别的程序拉起来"的动作都走隐藏执行器（爸爸 2026-09-26：控制台窗口一直在弹）
import { launchBatHidden, runProgramHidden } from './hidden_launch.js';
// 🧠 记忆写入统一走 memory.js（结构化存储：groups/<群号>/ + global.md）——
//    面板只是"查看 + 人工修正"的入口，主线仍然是女儿自己在夜间记忆归档里写。
import * as M from './memory.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const CONSOLE_HTML = join(ROOT, 'tools', 'panel', 'console.html');
let BOT = null;

export function setBot(bot) { BOT = bot; }

const portOpen = (port, host = '127.0.0.1', timeout = 400) => new Promise((resolve) => {
  const s = net.connect({ port, host });
  const done = (v) => { try { s.destroy(); } catch {} resolve(v); };
  s.setTimeout(timeout);
  s.on('connect', () => done(true));
  s.on('timeout', () => done(false));
  s.on('error', () => done(false));
});

function readStatus() {
  try { return existsSync(paths.status) ? JSON.parse(readFileSync(paths.status, 'utf8').replace(/^\uFEFF/, '')) : null; } catch { return null; }
}
function sendCmd(text) {
  const line = String(text || '').replace(/\r?\n/g, ' ').trim();
  if (!line) return false;
  appendFileSync(paths.cmds, line + '\n', 'utf8');
  appendPanelLog(`▶ 控制台指令: ${line}`);
  return true;
}
// 🪟 拉起别的程序：一律隐藏方式（原来 spawn('cmd.exe'/'powershell.exe', {detached}) 没带
//    windowsHide，会闪一个控制台窗口 —— 爸爸说的"控制台一直弹出"就有它一份）。
//    现在走 src/hidden_launch.js：优先 tools/run_hidden.vbs（sh.Run …，窗口模式 0），
//    失败才退化到带 windowsHide 的 cmd /c start /min；**失败不重试**，只写面板日志。
function startNapcat() {
  // 2026-10-12：不再拉「Windows 原生 NapCat」（注入 QQ.exe 那条，和容器抢 3001/同号互踢），
  // 只拉容器线：data\tmp\wsl_napcat_start.bat → tools\napcat_container_up.ps1。
  const bat = join(ROOT, 'data', 'tmp', 'wsl_napcat_start.bat');
  if (!existsSync(bat)) return '找不到 data\\tmp\\wsl_napcat_start.bat';
  const r = launchBatHidden(bat, [], { why: '拉起 NapCat 容器线路', key: 'napcat' });
  if (r.ok) {
    appendPanelLog('▶ 控制台：已请求拉起 NapCat 容器线路（WSL→dockerd→napcat 容器，隐藏方式）');
    return 'ok';
  }
  return `失败: ${r.error}`;
}
function refreshStyle() {
  const ps1 = join(ROOT, 'tools', 'refresh_style.ps1');
  if (!existsSync(ps1)) return '找不到 refresh_style.ps1';
  // -WindowStyle Hidden 双保险：即使前面哪一层没藏住，powershell 自己也不显示控制台
  const r = runProgramHidden('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', ps1], { why: '刷新风格/Qwen' });
  if (r.ok) {
    appendPanelLog('▶ 控制台：已触发刷新风格/Qwen（隐藏方式，无窗口）');
    return 'ok';
  }
  return `失败: ${r.error}`;
}
function tailJsonl(file, limit) {
  try {
    if (!existsSync(file)) return [];
    const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
    return lines.slice(-limit).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}
const safeRead = (f) => (existsSync(f) ? readFileSync(f, 'utf8').trim() : '');

const SETTINGS_KEYS = {
  'behavior.hourly_msg_cap': Number,
  'behavior.group_cooldown_seconds': Number,
  'behavior.reply_delay_min': Number,
  'behavior.reply_delay_max': Number,
  'behavior.owner_active_pause_sec': Number,
  'behavior.recall_window_seconds': Number,
  'behavior.max_recent_context': Number,
  'behavior.active_hours': (v) => v,
  // 🚫 2026-10-01 按爸爸要求删掉 primary_llm / local_llm.*：本地模型只部署、不参与她的生成
  'deepseek.model': String,
};

function applySettings(patch) {
  const cfgPath = join(ROOT, 'config.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));
  const applied = [];
  for (const [key, val] of Object.entries(patch || {})) {
    const conv = SETTINGS_KEYS[key];
    if (!conv) continue;
    const parts = key.split('.');
    let obj = cfg;
    for (let i = 0; i < parts.length - 1; i++) { obj[parts[i]] = obj[parts[i]] || {}; obj = obj[parts[i]]; }
    obj[parts[parts.length - 1]] = conv === Number ? Number(val) : conv === Boolean ? !!val : val;
    applied.push(key);
  }
  writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
  resetCache();
  appendPanelLog('▶ 控制台：设置已更新 ' + applied.join(', '));
  return applied;
}

export function startPanelServer() {
  const cfg = loadConfig();
  const p = cfg.panel || {};
  if (p.enabled === false) { log('控制台已关闭 (config.panel.enabled=false)'); return null; }
  const port = Number(p.port) || 8081;
  const host = p.host || '127.0.0.1';

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${host}:${port}`);
    const json = (obj, code = 200) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
    const body = async () => new Promise((r) => { let d = ''; req.on('data', (c) => d += c); req.on('end', () => r(d || '{}')); });
    try {
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(existsSync(CONSOLE_HTML) ? readFileSync(CONSOLE_HTML) : '<h1>缺少 tools/panel/console.html</h1>');
      }
      if (req.method === 'GET' && url.pathname === '/api/overview') {
        const cfgNow = loadConfig();
        const [ws3001, webui6099] = await Promise.all([portOpen(3001), portOpen(6099)]);
        const st = readStatus() || {};
        let groups = st.groups || [];
        if (BOT && BOT.transport && BOT.transport.getGroupList && ws3001) {
          try {
            const live = await BOT.transport.getGroupList();
            if (live && live.length) {
              const map = new Map(groups.map((g) => [String(g.group_id), g]));
              groups = live.map((g) => {
                const prev = map.get(String(g.group_id)) || {};
                return { group_id: String(g.group_id), name: g.group_name || prev.name || '', allowed: !!prev.allowed, nickname: prev.nickname || '', outed: !!prev.outed, has_rules: !!prev.has_rules };
              });
            }
          } catch { /* ignore */ }
        }
        return json({
          ok: true, status: { ...st, groups }, groups, ws3001, webui6099, napcat: ws3001,
          engine: engineState, corpusLines: existsSync(join(DATA, 'qwen_training', 'corpus.jsonl'))
            ? readFileSync(join(DATA, 'qwen_training', 'corpus.jsonl'), 'utf8').split('\n').filter(Boolean).length : 0,
          cmdOut: panelLogTail(40),
          settings: {
            // 🚫 2026-10-01：不再暴露 primary_llm / 本地兜底模型（本地模型只部署、不参与她的生成）
            deepseek_model: cfgNow.deepseek?.model || '',
            hourly_msg_cap: cfgNow.behavior?.hourly_msg_cap ?? 10,
            group_cooldown_seconds: cfgNow.behavior?.group_cooldown_seconds ?? 20,
            reply_delay_min: cfgNow.behavior?.reply_delay_min ?? 2,
            reply_delay_max: cfgNow.behavior?.reply_delay_max ?? 8,
            owner_active_pause_sec: cfgNow.behavior?.owner_active_pause_sec ?? 180,
            recall_window_seconds: cfgNow.behavior?.recall_window_seconds ?? 600,
            active_hours: (cfgNow.behavior?.active_hours || []).map((h) => h[0] + '-' + h[1]).join(','),
          },
        });
      }
      if (req.method === 'GET' && url.pathname === '/api/log') return json({ ok: true, lines: panelLogTail(120) });
      if (req.method === 'GET' && url.pathname === '/api/messages') {
        const gid = url.searchParams.get('group_id') || '';
        if (!gid) return json({ ok: true, rows: [] });
        return json({ ok: true, rows: tailJsonl(join(DATA, 'logs', gid + '.jsonl'), 60).reverse() });
      }
      if (req.method === 'GET' && url.pathname === '/api/memory') {
        const gid = url.searchParams.get('group_id') || '';
        // 🧠 2026-09-26：记忆只有一套结构了（老 memory_*.md / memory.md 已迁进 groups/ 与 global.md）
        return json({
          ok: true,
          group: gid ? safeRead(join(DATA, 'persona', 'groups', gid, 'group.md')) : '',
          global: safeRead(join(DATA, 'persona', 'global.md')),
          members: gid ? listGroupMembersForPanel(gid) : [],
          groups: (() => {
            try {
              const seen = new Set();
              const dir = join(DATA, 'persona', 'groups');
              for (const d of readdirSync(dir, { withFileTypes: true })) if (d.isDirectory()) seen.add(d.name);
              for (const f of readdirSync(join(DATA, 'persona'))) {
                const m = f.match(/^memory_([A-Za-z0-9._-]+)\.md$/);      // 还没迁移的老文件也列出来，别丢群
                if (m) seen.add(m[1]);
              }
              return [...seen].sort();
            } catch { return []; }
          })(),
        });
      }
      if (req.method === 'POST' && url.pathname === '/api/cmd') {
        const { cmd: c } = JSON.parse(await body());
        return json(sendCmd(c) ? { ok: true } : { ok: false, error: '命令为空' });
      }
      if (req.method === 'POST' && url.pathname === '/api/say') {
        const { group_id, text } = JSON.parse(await body());
        if (!BOT) return json({ ok: false, error: '剑灵未运行' });
        if (!group_id || !text) return json({ ok: false, error: '缺少群号或内容' });
        try {
          // 🩸 2026-10-09 同一类岔路：以前这里把 rich.segments（段数组）当文本交给 transport。
          //   发送层只收字符串（它自己会 splitReply + richToMessage），数组进去会被 String() 拼成
          //   "[object Object],[object Object]" —— 群里看到的就是这个。这里改成原样传正文。
          const mid = await BOT.transport.sendGroup(group_id, text);
          appendPanelLog(`[控制台] 手动发送到群 ${group_id}: ${text}`);
          return json({ ok: true, mid });
        } catch (e) { return json({ ok: false, error: e.message }); }
      }
      if (req.method === 'POST' && url.pathname === '/api/groups/pull') {
        if (!BOT) return json({ ok: false, error: '剑灵未运行' });
        const list = await BOT.transport.getGroupList();
        const cfgNow = loadConfig();
        for (const g of list) { const gg = ensureGroup(cfgNow, String(g.group_id)); gg.name = g.group_name || gg.name || ''; }
        saveConfig();
        appendPanelLog(`▶ 控制台：拉取群列表 ${list.length} 个`);
        return json({ ok: true, count: list.length });
      }
      if (req.method === 'POST' && url.pathname === '/api/memory') {
        const { scope, group_id, text, who, tag } = JSON.parse(await body());
        if (scope !== 'person' && !text) return json({ ok: false, error: '内容为空' });
        // 🧠 2026-09-26：人工入口照旧保留，但**写进女儿自己维护的那一套结构**
        //    （global.md / groups/<群号>/group.md / groups/<群号>/<QQ>.md）；
        //    人工写的全局记忆不套"跨群"拦截（爸爸能手写），只标上 [人工]。
        try {
          if (scope === 'global') {
            M.appendMemory(text);
          } else if (scope === 'group') {
            if (!group_id) return json({ ok: false, error: '缺群号' });
            M.appendGroupMemory(group_id, text, { tag });
          } else if (scope === 'person') {
            if (!group_id || !who) return json({ ok: false, error: '缺群号或对象' });
            M.appendGroupPerson(group_id, who, text, { tag });
          }
        } catch (e) { return json({ ok: false, error: e.message }); }
        appendPanelLog(`▶ 控制台：写入记忆 (${scope}${group_id ? ' ' + group_id : ''})`);
        return json({ ok: true });
      }
      if (req.method === 'POST' && url.pathname === '/api/settings') {
        return json({ ok: true, applied: applySettings(JSON.parse(await body())) });
      }
      if (req.method === 'POST' && url.pathname === '/api/napcat/start') {
        const r = startNapcat();
        return json(r === 'ok' ? { ok: true, message: '已请求拉起 NapCat 容器线路（后台隐藏执行）。若容器里的号掉登录，还是要扫码。' } : { ok: false, error: r });
      }
      if (req.method === 'POST' && url.pathname === '/api/style/refresh') {
        const r = refreshStyle();
        return json(r === 'ok' ? { ok: true, message: '已开始刷新（解析→风格→训练包→本地模型）' } : { ok: false, error: r });
      }
      if (req.method === 'POST' && url.pathname === '/api/shutdown') {
        json({ ok: true, message: '剑灵进程即将停止' });
        appendPanelLog('▶ 控制台：请求停止女儿进程');
        setTimeout(() => process.exit(0), 400);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/engines') return json({ ok: true, engines: await checkEngines() });
      res.writeHead(404); res.end('not found');
    } catch (e) {
      logErr('控制台请求异常: ' + e.message);
      json({ ok: false, error: e.message }, 500);
    }
  });
  server.listen(port, host, () => log(`控制台： http://${host}:${port}  （浏览器打开即可操作）`));
  server.on('error', (e) => logErr(`控制台端口 ${port} 启动失败: ${e.message}`));
  return server;
}

/// 群友清单（读 groups/<群号>/<QQ>.md 的文件头）——给网页面板左侧列表用，只读
function listGroupMembersForPanel(gid) {
  const out = [];
  try {
    const dir = join(DATA, 'persona', 'groups', String(gid).replace(/[^\w.-]/g, ''));
    for (const f of readdirSync(dir)) {
      const m = f.match(/^(\d{4,})\.md$/);
      if (!m) continue;
      const txt = safeRead(join(dir, f));
      const name = (txt.match(/^#\s*群友档案\s*·\s*(.+?)（\d{4,}）/m) || [])[1] || m[1];
      const last = (txt.match(/最近说话\s*(\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?)/) || [])[1] || '';
      const n = (txt.match(/共\s*(\d+)\s*条要点/) || [])[1] || '0';
      out.push({ qq: m[1], name, last, points: Number(n) || 0, file: f });
    }
  } catch { /* 群目录还没建 */ }
  out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : (a.qq < b.qq ? -1 : 1)));
  return out;
}
