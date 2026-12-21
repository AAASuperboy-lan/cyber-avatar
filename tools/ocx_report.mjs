// openCodex(ocx) 探测报告 —— 纯 Node（无任何 npm 依赖）
// 用途：给桌面控制台「openCodex」页签提供数据，结果写入 data/opencodex.json
//
// 设计约束（重要）：
//   1. 不用 child_process 的管道（stdio: 'pipe'）：在受限环境下会 EPERM。
//      这里统一用 spawn + 把 stdout/stderr 重定向到临时文件，结束后再读文件。
//   2. 所有失败都优雅降级，绝不抛异常；进程退出码永远尽量为 0。
//   3. 只读探测：只跑 `ocx --version` / `ocx status` / `ocx logs`，不会启动/停止代理。
//
// 用法：node tools/ocx_report.mjs
import { openSync, closeSync, readFileSync, writeFileSync, unlinkSync, existsSync, appendFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, homedir } from 'node:os';
import http from 'node:http';

// 被控制台以“无控制台窗口”方式拉起时 stdout 可能是空的：别因为写日志把脚本弄崩
try { process.stdout.on('error', function () { }); process.stderr.on('error', function () { }); } catch (e) { /* ignore */ }

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const OUT = join(DATA, 'opencodex.json');
const PANEL_LOG = join(DATA, 'panel_log.txt');
const DEFAULT_PORT = 10100;

/** 打日志：能写控制台就写，同时追加到 data/panel_log.txt（控制台「日志」页能看到） */
function emit(lines) {
  const text = lines.join('\n');
  try { process.stdout.write('ocx_report: ' + text + '\n'); } catch (e) { /* ignore */ }
  try {
    const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    appendFileSync(PANEL_LOG, '[' + ts + '] ' + text.split('\n').join(' | ') + '\n', 'utf8');
  } catch (e) { /* ignore */ }
}

// ---------------------------------------------------------------- 工具函数

/** 清理文本：去掉控制字符，限制长度（不破坏 { } —— C# 侧按字符串解析） */
function clean(s, max) {
  let t = String(s === null || s === undefined ? '' : s);
  t = t.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ');
  t = t.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (max && t.length > max) t = t.slice(0, max) + '…';
  return t;
}

/** 取命令行输出的第一个非空行 */
function firstLine(s) {
  const lines = String(s || '').split('\n').map((x) => x.trim()).filter(Boolean);
  return lines.length ? lines[0] : '';
}

/**
 * 跑一条命令：stdout/stderr 直接重定向到临时文件（不走管道），结束后读回。
 * 返回 { ok, code, out, error }，永远 resolve、不 reject。
 */
function runCommand(file, args, opts) {
  const o = opts || {};
  const timeoutMs = o.timeoutMs || 20000;
  return new Promise((resolve) => {
    let tmp;
    try {
      tmp = join(tmpdir(), 'ocxrep_' + process.pid + '_' + Date.now() + '_' +
        Math.random().toString(36).slice(2) + '.txt');
    } catch (e) {
      resolve({ ok: false, code: -1, out: '', error: '临时文件路径创建失败: ' + e.message });
      return;
    }

    let fd = -1;
    try {
      fd = openSync(tmp, 'w');
    } catch (e) {
      resolve({ ok: false, code: -1, out: '', error: '临时文件创建失败: ' + e.message });
      return;
    }

    let settled = false;
    let timer = null;
    let child = null;

    const finish = (res) => {
      if (settled) return;
      settled = true;
      if (timer) { try { clearTimeout(timer); } catch (e) { /* ignore */ } }
      let out = '';
      try { out = readFileSync(tmp, 'utf8'); } catch (e) { /* ignore */ }
      try { unlinkSync(tmp); } catch (e) { /* ignore */ }
      resolve({ ok: res.ok, code: res.code, out: out, error: res.error || '' });
    };

    try {
      // file 一般是 cmd.exe（真正的 exe），参数里带 .cmd 路径 —— 不给管道，只给文件句柄
      child = spawn(file, args, { stdio: ['ignore', fd, fd], windowsHide: true, shell: false });
    } catch (e) {
      try { closeSync(fd); } catch (e2) { /* ignore */ }
      try { unlinkSync(tmp); } catch (e2) { /* ignore */ }
      resolve({ ok: false, code: -1, out: '', error: '启动命令失败: ' + e.message });
      return;
    }

    // 子进程已经拿到自己的句柄副本，这里可以立刻关掉我们这份
    try { closeSync(fd); } catch (e) { /* ignore */ }
    fd = -1;

    timer = setTimeout(() => {
      try { if (child && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true }); } catch (e) { /* ignore */ }
      try { child.kill(); } catch (e) { /* ignore */ }
      // 再等一小会儿让 'close' 到达；实在不关就直接收工（读到的可能是部分输出）
      setTimeout(() => finish({ ok: false, code: -1, error: '超时(' + timeoutMs + 'ms)' }), 3000);
    }, timeoutMs);

    child.on('error', (e) => {
      finish({ ok: false, code: -1, error: '执行出错: ' + (e && e.message ? e.message : String(e)) });
    });
    child.on('close', (code) => {
      finish({ ok: code === 0, code: code === null ? -1 : code, error: code === 0 ? '' : '退出码 ' + code });
    });
  });
}

/** 用 cmd.exe 跑一条命令行（唯一使用 shell 的地方），带超时 */
function runCmdLine(cmdline, timeoutMs) {
  return runCommand('cmd.exe', ['/c', cmdline], { timeoutMs: timeoutMs || 20000 });
}

/** HTTP GET（毫秒级超时），失败也 resolve */
function httpGet(url, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (r) => { if (!done) { done = true; resolve(r); } };
    let req = null;
    try {
      req = http.get(url, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { if (body.length < 4000) body += c; });
        res.on('end', () => finish({
          ok: res.statusCode >= 200 && res.statusCode < 400,
          status: res.statusCode || 0,
          body: clean(body, 500),
          error: '',
        }));
        res.on('error', (e) => finish({ ok: false, status: 0, body: '', error: clean(e.message, 200) }));
      });
    } catch (e) {
      finish({ ok: false, status: 0, body: '', error: clean(e.message, 200) });
      return;
    }
    req.setTimeout(timeoutMs, () => {
      try { req.destroy(); } catch (e) { /* ignore */ }
      finish({ ok: false, status: 0, body: '', error: '请求超时(' + timeoutMs + 'ms)' });
    });
    req.on('error', (e) => finish({
      ok: false, status: 0, body: '',
      error: clean((e && e.code ? e.code + ' ' : '') + (e && e.message ? e.message : String(e)), 200),
    }));
  });
}

/** 进程是否还活着（Windows 上 process.kill(pid,0) 可用） */
function pidAlive(pid) {
  if (!pid || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return false; }
}

/**
 * npm 生成的 ocx.cmd 里写着真正的入口脚本，例如：
 *   "%dp0%\node_modules\@bitkyc08\opencodex\bin\ocx.mjs"
 * 直接把它抠出来用 node 跑 —— 这样完全绕开 cmd 的引号转义问题（路径带空格也稳）。
 */
function readShimEntry(shimPath) {
  try {
    if (!/\.(cmd|bat)$/i.test(shimPath)) return '';
    const txt = readFileSync(shimPath, 'utf8');
    const m = txt.match(/%dp0%\\([^"\r\n]+?\.(?:mjs|cjs|js))/i);
    if (m) {
      const p = join(dirname(shimPath), m[1]);
      if (existsSync(p)) return p;
    }
  } catch (e) { /* ignore */ }
  return '';
}

/** 找一个能用的 ocx 入口（.cmd / .ps1 / 无扩展名的） */
function findOcx() {
  const cands = [];
  const appData = process.env.APPDATA || '';
  if (appData) {
    cands.push(join(appData, 'npm', 'ocx.cmd'));
    cands.push(join(appData, 'npm', 'ocx.ps1'));
    cands.push(join(appData, 'npm', 'ocx'));
  }
  cands.push(join(ROOT, 'node_modules', '.bin', 'ocx.cmd'));
  for (const c of cands) {
    try { if (existsSync(c)) return c; } catch (e) { /* ignore */ }
  }
  return '';
}

// ---------------------------------------------------------------- 主流程

async function main() {
  const report = {
    available: false,
    error: '',
    generatedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
    generatedAtMs: Date.now(),
    installed: false,
    ocxPath: '',
    version: '',
    versionError: '',
    proxyRunning: false,
    proxyPid: 0,
    port: DEFAULT_PORT,
    healthOk: false,
    healthInfo: '',
    provider: '',
    model: '',
    dashboard: '',
    statusError: '',
    logs: [],
    logsError: '',
    logsSource: 'ocx logs',
  };

  let ocxPath = '';
  try { ocxPath = findOcx(); } catch (e) { ocxPath = ''; }
  report.ocxPath = ocxPath;

  // 1) 是否安装：先看已知路径，再看 `where ocx`
  if (!ocxPath) {
    try {
      const w = await runCmdLine('where ocx', 10000);
      const line = firstLine(w.out);
      if (w.code === 0 && line) { ocxPath = line; report.ocxPath = line; }
    } catch (e) { /* ignore */ }
  }

  if (!ocxPath) {
    report.available = false;
    report.installed = false;
    report.error = '未找到 ocx 命令（ocx 未安装或不在 PATH 中）';
    return report;
  }

  report.installed = true;
  report.available = true;

  // 调用方式：优先 node <真实入口 js>；退路才是 cmd /c <ocx.cmd>（路径含空格时不能走这条）
  let runner = null;
  try {
    const entry = readShimEntry(ocxPath);
    if (entry) runner = { mode: 'node', entry: entry };
    else if (!/\s/.test(ocxPath)) runner = { mode: 'cmd', path: ocxPath };
  } catch (e) { runner = null; }

  const ocxRun = (args, timeoutMs) => {
    if (!runner) {
      return Promise.resolve({
        ok: false, code: -1, out: '',
        error: '无法调用 ocx（找不到 js 入口，且 shim 路径含空格）',
      });
    }
    if (runner.mode === 'node') {
      return runCommand(process.execPath, [runner.entry].concat(args), { timeoutMs: timeoutMs });
    }
    return runCommand('cmd.exe', ['/d', '/c', runner.path].concat(args), { timeoutMs: timeoutMs });
  };

  // 2) 版本
  try {
    const r = await ocxRun(['--version'], 20000);
    report.version = clean(firstLine(r.out), 120);
    if (!report.version) report.versionError = clean('ocx --version: ' + (r.error || '无输出'), 200);
  } catch (e) {
    report.versionError = clean('ocx --version 异常: ' + e.message, 200);
  }

  // 3) status：代理状态 / 端口 / 默认供应商与模型
  let statusText = '';
  try {
    const r = await ocxRun(['status'], 30000);
    statusText = r.out || '';
    if (r.code !== 0 && !statusText.trim()) {
      report.statusError = clean('ocx status: ' + (r.error || '无输出'), 200);
    }
  } catch (e) {
    report.statusError = clean('ocx status 异常: ' + e.message, 200);
  }

  const sm = (re) => {
    const m = statusText.match(re);
    return m && m[1] ? clean(m[1].trim(), 160) : '';
  };

  const proxyLine = sm(/Proxy\s*[:：]\s*(.+)/i);
  const statusSaysDown = /not\s+running|stopped|not\s+started|unreachable|not\s+serving/i.test(proxyLine);
  const statusSaysUp = !!proxyLine && !statusSaysDown && /(running|up\b|online|active|healthy|serving)/i.test(proxyLine);

  // 端口：优先从 Dashboard / Health 行里解析，其次读 ~/.opencodex/config.json
  let port = 0;
  try {
    const pm = statusText.match(/https?:\/\/[^\s"'/]*?:(\d{2,5})\b/);
    if (pm) port = parseInt(pm[1], 10) || 0;
  } catch (e) { /* ignore */ }

  const cfgPath = join(homedir(), '.opencodex', 'config.json');
  let ocxCfg = null;
  try {
    if (existsSync(cfgPath)) ocxCfg = JSON.parse(readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) { ocxCfg = null; }
  if (!port) {
    try { if (ocxCfg && ocxCfg.port) port = parseInt(ocxCfg.port, 10) || 0; } catch (e) { /* ignore */ }
  }
  if (!port || port < 1) port = DEFAULT_PORT;
  report.port = port;

  // PID：status 输出里的 PID，或 ~/.opencodex/ocx.pid
  let pid = 0;
  try {
    const pm2 = statusText.match(/\bPID\s*[:：=]?\s*(\d{2,7})/i);
    if (pm2) pid = parseInt(pm2[1], 10) || 0;
  } catch (e) { /* ignore */ }
  if (!pid) {
    try {
      const pf = join(homedir(), '.opencodex', 'ocx.pid');
      if (existsSync(pf)) {
        const t = readFileSync(pf, 'utf8').trim();
        const pm3 = t.match(/(\d{2,7})/);
        if (pm3) pid = parseInt(pm3[1], 10) || 0;
      }
    } catch (e) { /* ignore */ }
  }
  const alive = pidAlive(pid);
  report.proxyPid = alive ? pid : 0;

  // 4) 健康检查
  let health = { ok: false, status: 0, body: '', error: '' };
  try {
    health = await httpGet('http://127.0.0.1:' + port + '/healthz', 2000);
  } catch (e) {
    health = { ok: false, status: 0, body: '', error: clean(e.message, 200) };
  }
  report.healthOk = !!health.ok;
  report.healthInfo = health.ok
    ? ('HTTP ' + health.status + (health.body ? ' ' + health.body : ''))
    : clean('不可达: ' + (health.error || '未知原因'), 240);

  // 只要 healthz 通了、或 status 明确说在跑、或 pid 还活着且 status 没否认 → 认为在跑
  // （status 完全没输出时不敢只凭 pid 文件下结论，避免 PID 复用造成误报）
  report.proxyRunning = !!health.ok || statusSaysUp ||
    (alive && !!statusText.trim() && !statusSaysDown);

  // 5) 默认供应商 / 模型
  let provider = sm(/Default provider\s*[:：]\s*(.+)/i);
  if (!provider) provider = sm(/provider\s*[:：]\s*([A-Za-z0-9_.\-]+)/i);
  report.provider = provider;
  let model = sm(/Default model\s*[:：]\s*(.+)/i);
  if (!model) model = sm(/(?:^|\n)\s*model\s*[:：]\s*(.+)/i);
  if (/^(unknown|none|-|n\/a)$/i.test(model)) model = '';
  // status 里没有就退回读 ~/.opencodex/config.json 的 providers.<provider>.defaultModel
  if (!model && ocxCfg) {
    try {
      const ps = ocxCfg.providers || {};
      const p = provider && ps[provider] ? ps[provider] : null;
      if (p && p.defaultModel) model = clean(p.defaultModel, 120);
      else if (ocxCfg.defaultModel) model = clean(ocxCfg.defaultModel, 120);
    } catch (e) { /* ignore */ }
  }
  report.model = model;

  let dashboard = sm(/Dashboard\s*[:：]\s*(\S+)/i);
  if (!dashboard) dashboard = 'http://localhost:' + port + '/';
  report.dashboard = dashboard;

  // 6) logs（最后 30 行；失败就留空）
  try {
    const r = await ocxRun(['logs'], 30000);
    const text = String(r.out || '');
    const lines = text.split('\n').map((x) => x.replace(/\s+$/, '')).filter((x, i, a) => !(x === '' && i === a.length - 1));
    if (r.code !== 0) {
      report.logsError = clean('ocx logs 退出码非 0：' + (r.error || ''), 200);
      report.logs = [];
    } else if (!lines.length) {
      report.logsError = '';
      report.logs = [];
    } else {
      report.logs = lines.slice(-30).map((x) => clean(x, 400));
    }
  } catch (e) {
    report.logsError = clean('ocx logs 异常: ' + e.message, 200);
    report.logs = [];
  }

  if (report.proxyRunning && !report.healthOk) {
    report.healthInfo = report.healthInfo + '（status 显示在跑，但 healthz 没通）';
  }
  if (!report.version) report.version = 'opencodex（版本未取到）';

  return report;
}

// ---------------------------------------------------------------- 落盘

let result;
try {
  result = await main();
} catch (e) {
  result = {
    available: false,
    error: '采集异常: ' + (e && e.message ? e.message : String(e)),
    generatedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
    generatedAtMs: Date.now(),
    installed: false,
    ocxPath: '',
    version: '',
    versionError: '',
    proxyRunning: false,
    proxyPid: 0,
    port: DEFAULT_PORT,
    healthOk: false,
    healthInfo: '',
    provider: '',
    model: '',
    dashboard: '',
    statusError: '',
    logs: [],
    logsError: '',
  };
}

try {
  writeFileSync(OUT, JSON.stringify(result, null, 2), 'utf8');
  const lines = ['已写入 data/opencodex.json',
    'installed=' + result.installed + ' proxyRunning=' + result.proxyRunning +
    ' port=' + result.port + ' pid=' + result.proxyPid +
    ' provider=' + (result.provider || '-') + ' model=' + (result.model || '-') +
    ' logs=' + (result.logs ? result.logs.length : 0) + ' 条'];
  if (result.error) lines.push('error=' + result.error);
  emit(lines);
} catch (e) {
  emit(['写入 data/opencodex.json 失败：' + e.message]);
}
process.exitCode = 0;
