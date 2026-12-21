// 「自我迭代 / 自我升级」历史与备份报告 —— 纯 Node（无任何 npm 依赖）
// 用途：给桌面控制台「自我迭代」页签提供数据，结果写入 data/selfupgrade.json
//
// 数据来源：
//   data/persona/improvements.md        升级/调参历史（## 时间 标题 分段）
//   data/selfupgrade/backup/<时间戳>/   每次动代码前的备份
//
// 只读：不写任何业务文件，只写 data/selfupgrade.json。所有失败都优雅降级，不抛异常。
// 用法：node tools/selfupgrade_report.mjs
import { readFileSync, writeFileSync, existsSync, statSync, readdirSync, appendFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

// 被控制台以“无控制台窗口”方式拉起时 stdout 可能是空的：别因为写日志把脚本弄崩
try { process.stdout.on('error', function () { }); process.stderr.on('error', function () { }); } catch (e) { /* ignore */ }

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'data');
const NOTES = join(DATA, 'persona', 'improvements.md');
const BACKUP_DIR = join(DATA, 'selfupgrade', 'backup');
const OUT = join(DATA, 'selfupgrade.json');
const PANEL_LOG = join(DATA, 'panel_log.txt');

/** 打日志：能写控制台就写，同时追加到 data/panel_log.txt（控制台「日志」页能看到） */
function emit(lines) {
  const text = Array.isArray(lines) ? lines.join('\n') : String(lines);
  try { process.stdout.write('selfupgrade_report: ' + text + '\n'); } catch (e) { /* ignore */ }
  try {
    const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });
    appendFileSync(PANEL_LOG, '[' + ts + '] ' + text.split('\n').join(' | ') + '\n', 'utf8');
  } catch (e) { /* ignore */ }
}

const MAX_HISTORY = 30;
const MAX_BACKUPS = 20;
const SUMMARY_LEN = 300;
const ONGOING_WINDOW_MS = 10 * 60 * 1000; // 10 分钟内有新备份 → 疑似正在升级

function clean(s, max) {
  let t = String(s === null || s === undefined ? '' : s);
  t = t.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ');
  t = t.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (max && t.length > max) t = t.slice(0, max) + '…';
  return t;
}

/** 一行化（摘要用） */
function oneline(s, max) {
  let t = clean(s, 0).replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (max && t.length > max) t = t.slice(0, max) + '…';
  return t;
}

function fmtSize(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
  if (b < 1024 * 1024 * 1024) return (b / 1024 / 1024).toFixed(2) + ' MB';
  return (b / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

function fmtTime(d) {
  try {
    return new Date(d).toLocaleString('zh-CN', { hour12: false });
  } catch (e) {
    return '';
  }
}

/** 递归统计目录大小（失败返回 0） */
function dirSize(dir, depth) {
  const d = depth || 0;
  if (d > 6) return 0;
  let total = 0;
  let items = [];
  try { items = readdirSync(dir, { withFileTypes: true }); } catch (e) { return 0; }
  for (const it of items) {
    const p = join(dir, it.name);
    try {
      if (it.isDirectory()) total += dirSize(p, d + 1);
      else total += statSync(p).size;
    } catch (e) { /* ignore */ }
  }
  return total;
}

/** 解析 improvements.md：## 时间 标题 + 正文 */
function parseHistory(text) {
  const out = [];
  const src = String(text || '').replace(/^\uFEFF/, '');
  const parts = src.split(/^##[ \t]*/m);
  for (let i = 1; i < parts.length; i++) {
    const seg = parts[i];
    const nl = seg.indexOf('\n');
    const head = (nl === -1 ? seg : seg.slice(0, nl)).trim();
    const body = nl === -1 ? '' : seg.slice(nl + 1);
    if (!head) continue;
    // 头部形如 "2026/9/18 23:18:49 自我调参"
    let time = '';
    let title = head;
    const m = head.match(/^(\d{4}[\/\-.]\d{1,2}[\/\-.]\d{1,2}(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?)\s*(.*)$/);
    if (m) { time = m[1]; title = m[2].trim(); }
    if (!title) title = '（无标题）';
    let type = /升级/.test(title) ? '自我升级' : (/调参|参数|调整/.test(title) ? '自我调参' : title);
    out.push({
      time: clean(time, 40),
      title: clean(title, 80),
      type: clean(type, 20),
      summary: oneline(body, SUMMARY_LEN) || '（无正文）',
      chars: clean(body, 0).length,
    });
  }
  // 最新的排前面
  out.reverse();
  return out.slice(0, MAX_HISTORY);
}

/** 读取备份目录列表 */
function parseBackups() {
  const out = [];
  if (!existsSync(BACKUP_DIR)) return out;
  let items = [];
  try { items = readdirSync(BACKUP_DIR, { withFileTypes: true }); } catch (e) { return out; }
  for (const it of items) {
    const full = join(BACKUP_DIR, it.name);
    let isDir = it.isDirectory();
    if (!isDir) {
      try { isDir = statSync(full).isDirectory(); } catch (e) { isDir = false; }
    }
    if (!isDir) continue;
    let mtimeMs = 0;
    let bytes = 0;
    let files = 0;
    try { mtimeMs = statSync(full).mtimeMs; } catch (e) { mtimeMs = 0; }
    bytes = dirSize(full, 0);
    try {
      files = readdirSync(full, { withFileTypes: true }).filter((x) => x.isFile()).length;
    } catch (e) { files = 0; }
    out.push({
      name: clean(it.name, 80),
      time: mtimeMs ? fmtTime(mtimeMs) : '',
      timeMs: Math.round(mtimeMs || 0),
      bytes: bytes,
      size: fmtSize(bytes),
      files: files,
    });
  }
  out.sort((a, b) => (b.timeMs || 0) - (a.timeMs || 0));
  return out.slice(0, MAX_BACKUPS);
}

function main() {
  const report = {
    available: true,
    error: '',
    generatedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
    generatedAtMs: Date.now(),
    historyFile: NOTES,
    backupDir: BACKUP_DIR,
    historyFileExists: false,
    backupDirExists: false,
    historyError: '',
    backupError: '',
    historyCount: 0,
    backupCount: 0,
    ongoing: false,
    ongoingNote: '疑似正在升级的判定：10 分钟内出现过新备份目录（启发式）',
    history: [],
    backups: [],
  };

  // 1) 历史
  try {
    report.historyFileExists = existsSync(NOTES);
    if (report.historyFileExists) {
      const text = readFileSync(NOTES, 'utf8');
      report.history = parseHistory(text);
      report.historyCount = report.history.length;
    } else {
      report.historyError = '找不到 ' + NOTES + '（还没有升级/调参记录）';
    }
  } catch (e) {
    report.historyError = '读取历史失败: ' + (e && e.message ? e.message : String(e));
    report.history = [];
  }

  // 2) 备份
  try {
    report.backupDirExists = existsSync(BACKUP_DIR);
    if (report.backupDirExists) {
      report.backups = parseBackups();
      report.backupCount = report.backups.length;
    } else {
      report.backupError = '找不到备份目录 ' + BACKUP_DIR;
    }
  } catch (e) {
    report.backupError = '读取备份目录失败: ' + (e && e.message ? e.message : String(e));
    report.backups = [];
  }

  // 3) 是否正在升级（启发式：最近 10 分钟内有备份）
  try {
    if (report.backups.length && report.backups[0].timeMs) {
      report.ongoing = Date.now() - report.backups[0].timeMs < ONGOING_WINDOW_MS;
    }
  } catch (e) { report.ongoing = false; }

  return report;
}

let result;
try {
  result = main();
} catch (e) {
  result = {
    available: false,
    error: '采集异常: ' + (e && e.message ? e.message : String(e)),
    generatedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
    generatedAtMs: Date.now(),
    historyFile: NOTES,
    backupDir: BACKUP_DIR,
    historyFileExists: false,
    backupDirExists: false,
    historyError: '',
    backupError: '',
    historyCount: 0,
    backupCount: 0,
    ongoing: false,
    history: [],
    backups: [],
  };
}

try {
  writeFileSync(OUT, JSON.stringify(result, null, 2), 'utf8');
  const lines = ['已写入 data/selfupgrade.json',
    '历史 ' + result.historyCount + ' 条，备份 ' + result.backupCount + ' 个，ongoing=' + result.ongoing];
  if (result.history.length) {
    lines.push('最新一条：' + result.history[0].time + ' / ' + result.history[0].type + ' / ' +
      result.history[0].summary.slice(0, 60));
  }
  if (result.historyError) lines.push('historyError=' + result.historyError);
  if (result.backupError) lines.push('backupError=' + result.backupError);
  emit(lines);
} catch (e) {
  emit(['写入 data/selfupgrade.json 失败：' + e.message]);
}
process.exitCode = 0;
