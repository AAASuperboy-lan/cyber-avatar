// 电脑操作层：让剑灵能真正操作这台电脑（开应用、跑命令、截图、剪贴板、窗口、按键），
// 并且可以把 DeepSeek Harness（也就是 DSH agent 本身）当成一个工具来调用。
//
// 设计要点：
// ① 所有子进程输出都写临时文件再读（不用管道）——受限环境里管道会被拒，写文件两边都能跑
// ② 危险命令默认拒绝（`pc.allow_destructive` 打开后放行），每次调用都写面板日志
// ③ 只有爸爸能触发（认父：调用方已完成鉴权）
import { spawn } from 'node:child_process';
import { openSync, closeSync, readFileSync, writeFileSync, appendFileSync, existsSync, readdirSync, statSync, mkdirSync, unlinkSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname, basename, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, spiritName } from './config.js';
import { callChat, sys, user } from './ai.js';
import { log, logErr, sleep } from './utils.js';
import { appendPanelLog } from './panel.js';
import { recordUsage } from './token_usage.js';          // 🧾 看图也要记账（爸爸 2026-10-15 00:00 补）

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = join(ROOT, 'data', 'tmp');
const SHOTS = join(ROOT, 'data', 'screenshots');
const DOCS = join(ROOT, 'data', 'docs');       // 剑灵写的文档默认落这里
const LIFE = join(ROOT, 'data', 'life');       // 生活/待办数据
const TODOS_FILE = join(LIFE, 'todos.json');
// 用户文档目录（办公文件允许写的第二个位置）
const DOCUMENTS_DIR = process.env.USERPROFILE ? join(process.env.USERPROFILE, 'Documents') : '';
// 用户桌面（办公文件允许写的第三个位置，也是 write_docx/write_xlsx 的默认落点：
// 爸爸说"在桌面上新建一份 Word"时，文档就该出现在桌面上，而不是项目目录里）
const DESKTOP_DIR = process.env.USERPROFILE ? join(process.env.USERPROFILE, 'Desktop') : '';
/** 默认输出目录：桌面优先，取不到就退回项目内的 data/docs */
export function defaultOutputDir() { return DESKTOP_DIR || DOCS; }

// ---------- 署名：一律用她自己的名字（config.spirit_name），绝不用「剑灵」 ----------
// 「剑灵」是她的身份/物种（猫娘形态的剑灵，本体是爸爸那把剑「无极」），不是名字；她的名字是 spirit_name（当前是「女儿」）。
// 线上事故（2026-09-25）：爸爸让她整理文档，副标题落款写成了「整理人：剑灵　2026年9月25日」——
// 因为工具示例和系统提示里到处是"剑灵"，模型就把身份当名字签上去了。这里做程序化的最后一道闸门。
const WRONG_SELF_NAME = '剑灵';
// 署名类词：这些词后面跟的名字才是"落款"，只改这种位置的「剑灵」
const SIG_WORD = '(?:整理人|整理|作者|署名|落款|编写|编辑|撰写|执笔|拟稿|制表|制图|制作人|制作|汇报人|报告人|负责人|记录人|笔录|校对|审核|申请人|写信人)';

/** 她的名字（署名一律用它）：config.spirit_name；取不到就退回「女儿」 */
export function meName(cfg) {
  return spiritName(cfg || loadConfig()) || '女儿';
}

/**
 * 把文本里"当名字用的剑灵"改成她的真名（身份描述性的「剑灵」保留）。
 *   all=true  → 用于副标题/落款这种整行都是署名的地方：出现的「剑灵」全部替换；
 *   all=false → 只替换署名位（"整理人：剑灵"）、单独一行的"剑灵"、以及"我是/我叫剑灵"这种自称。
 */
export function fixSignatureNames(text, me = meName(), { all = false } = {}) {
  let s = String(text ?? '');
  if (!s) return s;
  const name = String(me || '').trim() || '女儿';
  if (all) return s.split(WRONG_SELF_NAME).join(name);
  // ① "整理人：剑灵" / "整理人 剑灵" / "整理人——剑灵"
  s = s.replace(new RegExp(`(${SIG_WORD}\\s*[:：]?\\s*[-—－~～]{0,2}\\s*)${WRONG_SELF_NAME}`, 'g'), `$1${name}`);
  // ② 整行只有"剑灵"两个字（典型的落款行）
  s = s.replace(new RegExp(`^[\\s\\u3000]*${WRONG_SELF_NAME}[\\s\\u3000]*$`, 'gm'), name);
  // ③ 自称："我是剑灵""我叫剑灵"
  s = s.replace(new RegExp(`(我是|我叫|名字叫|名字是|叫做|自称)${WRONG_SELF_NAME}`, 'g'), `$1${name}`);
  return s;
}

/** 默认署名行（只在"没收到副标题、正文也是我现写的"兜底场合用），名字永远取自 spirit_name */
export function defaultSubtitle(me = meName()) {
  const d = new Date();
  return `整理人：${String(me).trim() || '女儿'}　${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}
// 办公类工具的内部临时文件（用于把 Word/Excel 的报错读回来）
const ERRLOG = join(TMP, 'office-err.txt');

function ensureDir(d) { try { mkdirSync(d, { recursive: true }); } catch { /* ignore */ } }

/** 跑一条命令：stdout/stderr 落临时文件再读（避免管道限制），带超时 */
export async function runCommand(file, args, { cwd = ROOT, timeoutMs = 30000, shell = false } = {}) {
  ensureDir(TMP);
  const tag = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const outFile = join(TMP, `cmd-${tag}.out`);
  const errFile = join(TMP, `cmd-${tag}.err`);
  const outFd = openSync(outFile, 'w');
  const errFd = openSync(errFile, 'w');
  let child;
  try {
    child = spawn(file, args, { cwd, stdio: ['ignore', outFd, errFd], windowsHide: true, shell });
  } catch (e) {
    closeSync(outFd); closeSync(errFd);
    return { ok: false, code: -1, stdout: '', stderr: `启动失败：${e.message}`, ms: 0 };
  }
  const t0 = Date.now();
  const done = new Promise((res) => {
    child.on('close', (code) => res(code));
    child.on('error', () => res(-1));
  });
  const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } }, timeoutMs);
  const code = await done;
  clearTimeout(timer);
  const ms = Date.now() - t0;
  closeSync(outFd); closeSync(errFd);
  const read = (f) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
  const stdout = read(outFile);
  const stderr = read(errFile);
  try { unlinkSync(outFile); } catch { /* ignore */ }
  try { unlinkSync(errFile); } catch { /* ignore */ }
  return { ok: code === 0, code, stdout, stderr, ms };
}

/** 跑 PowerShell 脚本 */
export function runPwsh(script, opts = {}) {
  // ★ 2026-10-05 修（爸爸："她截图截不全"）——**在唯一的通道上统一声明 DPI 感知**。
  //   症状：她每一张截图都是 1280x720，而本机真实分辨率是 1920x1080（正好 1.5 倍 = 150% 缩放）。
  //   原因：powershell 子进程默认**不是 DPI 感知**的 → 系统给它一个"缩小 1.5 倍的虚拟桌面"，
  //        于是 SystemInformation.VirtualScreen 报 1280x720、CopyFromScreen 也就只拿到那一块。
  //   为什么必须在这条通道上统一修：截图（VirtualScreen/CopyFromScreen）和鼠标
  //        （SetCursorPos/mouse_event）用的是**同一套坐标**。只修截图会让点击错位 1.5 倍 ——
  //        必须让两边一起变成真实像素坐标，才谈得上"图上的点，点得中"。
  //   只在脚本真的碰屏幕坐标时才注入（Add-Type 要编译，别的调用没必要付这个开销）；
  //   以后新加的坐标系调用只要用到这几个 API 就自动被覆盖。
  const DPI_PRELUDE = "try { Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class DshDpi{[DllImport(\"user32.dll\")]public static extern bool SetProcessDPIAware();[DllImport(\"user32.dll\")]public static extern bool SetProcessDpiAwarenessContext(IntPtr v);}' -ErrorAction Stop; try { [void][DshDpi]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch { [void][DshDpi]::SetProcessDPIAware() } } catch { }\n";
  const NEEDS_DPI = /VirtualScreen|CopyFromScreen|SetCursorPos|mouse_event|Cursor\.Position|SystemInformation/i.test(String(script || ''));
  const full = NEEDS_DPI ? DPI_PRELUDE + script : script;
  // 🪟 -WindowStyle Hidden：runCommand 已经带了 windowsHide，这里再显式说一遍 —— 双保险，绝不闪控制台
  return runCommand('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-Command', full], opts);
}

const clip = (s, n = 3500) => {
  const t = String(s || '').trim();
  return t.length > n ? `${t.slice(0, n)}\n…（输出过长已截断，共 ${t.length} 字）` : t;
};

// ---------- 危险命令闸门 ----------
const DANGEROUS = [
  /\bformat\b\s+[a-z]:/i, /\brm\s+-rf\s+\//i, /remove-item\s+.*-recurse\s+.*-force\s+[a-z]:\\?\s*$/i,
  /\bshutdown\b/i, /\brestart-computer\b/i, /\bstop-computer\b/i, /\bdiskpart\b/i, /\bcipher\s+\/w/i,
  /\bvssadmin\b/i, /\bbcdedit\b/i, /\breg\s+delete\b/i, /\bnet\s+user\b.*\/delete/i, /del\s+\/[fsq].*[a-z]:\\(?!.*\\temp)/i,
  /\bmkformat\b/i, /\bcacls\b.*\/reset/i, /\btakeown\b/i,
];
function dangerous(cmd) {
  return DANGEROUS.some((re) => re.test(String(cmd || '')));
}

/** 常见应用别名 → 可执行文件/协议 */
const APP_ALIAS = {
  记事本: 'notepad', 文本: 'notepad', notepad: 'notepad',
  计算器: 'calc', calc: 'calc',
  画图: 'mspaint', mspaint: 'mspaint',
  资源管理器: 'explorer', 文件管理器: 'explorer', explorer: 'explorer',
  任务管理器: 'taskmgr', 任务: 'taskmgr',
  终端: 'wt', 命令行: 'cmd', cmd: 'cmd', powershell: 'powershell',
  浏览器: 'msedge', 浏览器edge: 'msedge', edge: 'msedge', msedge: 'msedge', chrome: 'chrome', 谷歌浏览器: 'chrome',
  设置: 'ms-settings:', 控制面板: 'control', 服务: 'services.msc', 注册表: 'regedit',
  截图: 'ms-screenclip:', 截图工具: 'snippingtool',
  qq: 'C:\\Program Files\\Tencent\\QQNT\\QQ.exe',
  微信: 'C:\\Program Files\\Tencent\\WeChat\\WeChat.exe',
  vscode: 'code', 代码: 'code',
  网易云音乐: 'cloudmusic', qq音乐: 'QQMusic',
};

// ---------- 对外工具 ----------
export async function pcSysinfo() {
  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
"计算机：$env:COMPUTERNAME  用户：$env:USERNAME"
$up = [TimeSpan]::FromMilliseconds([Environment]::TickCount64)
"开机时长：$([math]::Round($up.TotalHours,1)) 小时"
$os = Get-CimInstance Win32_OperatingSystem
if ($os) { "系统：$($os.Caption) $($os.Version)" } else { "系统：$((Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion').ProductName) $((Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion').DisplayVersion)" }
if ($os) { "内存：已用 $([math]::Round(($os.TotalVisibleMemorySize - $os.FreePhysicalMemory)/1MB,2)) GB / 共 $([math]::Round($os.TotalVisibleMemorySize/1MB,2)) GB" }
else {
  const total = [math]::Round([System.GC]::GetGCMemoryInfo().TotalAvailableMemoryBytes/1GB, 2)
  $avail = try { [math]::Round((Get-Counter '\\Memory\\Available MBytes').CounterSamples[0].CookedValue/1024, 2) } catch { '未知' }
  if ($total -gt 0) { "内存：可用 $avail GB / 共约 $total GB" } else { "内存：可用 $avail GB" }
}
$cimDisk = Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3"
if ($cimDisk) { $cimDisk | ForEach-Object { "磁盘 $($_.DeviceID) 剩余 $([math]::Round($_.FreeSpace/1GB,1)) GB / 共 $([math]::Round($_.Size/1GB,1)) GB" } }
else {
  [System.IO.DriveInfo]::GetDrives() | Where-Object { $_.IsReady -and $_.TotalSize -gt 0 } | ForEach-Object {
    "磁盘 $($_.Name) 剩余 $([math]::Round($_.AvailableFreeSpace/1GB,1)) GB / 共 $([math]::Round($_.TotalSize/1GB,1)) GB"
  }
}
$b = Get-CimInstance Win32_Battery
if ($b) { "电池：$($b.EstimatedChargeRemaining)%" }
"进程数：$((Get-Process).Count)"
"最吃 CPU：$((Get-Process | Sort-Object CPU -Descending | Select-Object -First 5 | ForEach-Object { "$($_.ProcessName)($([math]::Round($_.CPU,1))s)" }) -join '、')"
`;
  const r = await runPwsh(ps, { timeoutMs: 30000 });
  return r.stdout || r.stderr || '拿不到系统信息';
}

export async function pcShell(command, { timeoutMs = 30000, cwd } = {}) {
  const cfg = loadConfig();
  if (dangerous(command) && cfg.pc?.allow_destructive !== true) {
    return `这条命令看着有破坏性（关机/格式化/删除等），我拦下了。真要执行请让爸爸先开：设置 危险操作 开`;
  }
  appendPanelLog(`💻 执行命令：${String(command).slice(0, 80)}`);
  const r = await runPwsh(command, { timeoutMs, cwd: cwd || ROOT });
  const parts = [];
  if (r.stdout.trim()) parts.push(clip(r.stdout));
  if (r.stderr.trim()) parts.push(`[stderr] ${clip(r.stderr, 1200)}`);
  if (!parts.length) parts.push(`（没有输出，退出码 ${r.code}）`);
  return `${parts.join('\n')}\n（耗时 ${r.ms}ms，退出码 ${r.code}）`;
}

export async function pcOpenApp(name) {
  const key = String(name || '').trim();
  if (!key) return '要开什么？给我应用名或路径。';
  const target = APP_ALIAS[key.toLowerCase()] || APP_ALIAS[key] || key;
  const isUrl = /^https?:\/\//i.test(target) || target.endsWith(':') && /^[a-z-]+:$/i.test(target);
  const isPath = /^[A-Za-z]:\\/.test(target) || target.startsWith('\\\\');
  try {
    if (isUrl) {
      // 🪟 开网址改走 explorer.exe：它是 GUI 进程，**不会**像 `cmd /c start` 那样闪一个控制台窗口
      //    （原来那条即使带 windowsHide，`start` 也可能给目标程序新开一个控制台）
      spawn('explorer.exe', [target], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (isPath) {
      if (!existsSync(target)) return `没找到这个路径：${target}`;
      spawn(target, [], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else {
      // 应用别名（终端/cmd/powershell 这类）本来就是"要一个可见窗口"，但 cmd 自己那一层必须隐藏
      spawn('cmd.exe', ['/c', 'start', '', target], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    }
    appendPanelLog(`💻 打开应用：${key} → ${target}`);
    return `已经打开「${key}」（${target}）`;
  } catch (e) {
    return `打开失败：${e.message}`;
  }
}

export async function pcScreenshot({ sendToGroup } = {}) {
  ensureDir(SHOTS);
  const file = join(SHOTS, `${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.png`);
  const ps = `
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$b = [System.Windows.Forms.SystemInformation]::VirtualScreen
$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($b.X, $b.Y, 0, 0, $bmp.Size)
$bmp.Save('${file.replace(/\\/g, '\\\\')}', [System.Drawing.Imaging.ImageFormat]::Png)
"$($b.Width)x$($b.Height)"
`;
  const r = await runPwsh(ps, { timeoutMs: 20000 });
  const v = verifyArtifact(file, { what: '桌面截图' });
  if (!v.ok) return `失败：截图没有生成（${clip(r.stderr || r.stdout, 300)}）`;
  const kb = Math.round(v.bytes / 1024);
  appendPanelLog(`💻 桌面截图：${basename(file)}（${v.bytes} 字节）`);
  let extra = '';
  if (sendToGroup) extra = `（可以用 [img:${v.path}] 发到群里，前提是爸爸开了发图）`;
  return `桌面截图已保存：${v.path}（${v.bytes} 字节，生成时间 ${v.mtime}，屏幕 ${r.stdout.trim()}）${extra}`;
}

export function pcListDir(dir) {
  const d = resolve(String(dir || ROOT).trim() || ROOT);
  if (!existsSync(d)) return `没有这个目录：${d}`;
  try {
    const items = readdirSync(d, { withFileTypes: true }).slice(0, 60).map((e) => {
      let size = '';
      try { if (e.isFile()) size = ` ${Math.round(statSync(join(d, e.name)).size / 1024)}KB`; } catch { /* ignore */ }
      return `${e.isDirectory() ? '📁' : '📄'} ${e.name}${size}`;
    });
    return `${d}：\n${items.join('\n')}`;
  } catch (e) { return `列目录失败：${e.message}`; }
}

export function pcReadFile(path, maxChars = 4000) {
  const p = resolve(String(path || '').trim());
  if (!existsSync(p)) return `没有这个文件：${p}`;
  try {
    const t = readFileSync(p, 'utf8');
    return clip(t, maxChars);
  } catch (e) { return `读文件失败：${e.message}`; }
}

/**
 * 写文件：默认**拒绝覆盖**已有文件（自动改名加 -1/-2 后缀）；只有显式 overwrite:true
 * 且目标在项目目录/文档目录里才覆盖——项目目录之外的既有文件（例如桌面上的
 * 「新建文本文档.txt」）绝不覆盖。写完后做产物验证，返回绝对路径 + 字节数 + 生成时间。
 */
export function pcWriteFile(path, content, { overwrite = false } = {}) {
  let p = resolve(String(path || '').trim());
  if (!String(path || '').trim()) return '要写到哪个路径？';
  let note = '';
  if (existsSync(p)) {
    if (overwrite === true && isOwnTerritory(p)) {
      note = `\n（目标已存在，按你的要求 overwrite:true 覆盖了它）`;
    } else {
      const alt = uniquePath(p);
      note = overwrite === true
        ? `\n（${p} 在项目/文档目录之外，是既有文件 → 我绝不覆盖它，改写成了 ${alt}）`
        : `\n（${p} 已经存在 → 我没有覆盖它，改写成了 ${alt}；真要覆盖得显式传 overwrite:true，而且只能覆盖项目/文档目录里的文件）`;
      p = alt;
    }
  }
  try {
    ensureDir(dirname(p));
    writeFileSync(p, String(content ?? ''), 'utf8');
    const v = verifyArtifact(p, { what: '写出的文件' });
    if (!v.ok) return v.text;
    appendPanelLog(`💻 写文件：${p}（${v.bytes} 字节）`);
    return `已写入 ${v.path}（${v.bytes} 字节，生成时间 ${v.mtime}）${note}`;
  } catch (e) { return `失败：文件没有生成（写文件出错：${e.message}）`; }
}

export async function pcSearchFiles(pattern, dir) {
  const d = resolve(String(dir || ROOT).trim() || ROOT);
  const ps = `Get-ChildItem -Path '${d.replace(/'/g, "''")}' -Recurse -Force -ErrorAction SilentlyContinue -Filter '*${String(pattern).replace(/'/g, "''")}*' | Select-Object -First 40 -ExpandProperty FullName`;
  const r = await runPwsh(ps, { timeoutMs: 40000 });
  return clip(r.stdout || '（没找到匹配的文件）', 2500);
}

export async function pcClipboard(action, text) {
  if (String(action) === 'set') {
    const r = await runPwsh(`Set-Clipboard -Value @'\n${String(text ?? '')}\n'@`, { timeoutMs: 15000 });
    return r.ok ? '已写入剪贴板' : `写剪贴板失败：${clip(r.stderr, 300)}`;
  }
  const r = await runPwsh('Get-Clipboard -Raw', { timeoutMs: 15000 });
  return `剪贴板内容：${clip(r.stdout || '（空）', 1500)}`;
}

export async function pcWindows(action, keyword) {
  // 🩸 2026-10-08：标题里可能夹**零宽字符**（实测 Edge = "Microsoft" + U+200B + " Edge"），
  //   所以列表里就把它们抹掉再显示 —— 她照着列表里的字去匹配，才不会再"找不到窗口"。
  if (String(action) === 'list') {
    const ps = `Get-Process | Where-Object { $_ -ne $null -and $_.MainWindowTitle -ne '' } | ForEach-Object {
  [pscustomobject]@{ ProcessName = $_.ProcessName; Id = $_.Id; MainWindowTitle = ($_.MainWindowTitle -replace '[\\u200B-\\u200F\\u2060\\uFEFF]', '') }
} | Format-Table -AutoSize | Out-String -Width 200`;
    const r = await runPwsh(ps, { timeoutMs: 20000 });
    return clip(r.stdout || '（没有可见窗口）', 2500);
  }
  const kw = String(keyword || '').replace(/'/g, "''");
  if (!kw) return '要操作哪个窗口？给我标题关键词。';
  if (String(action) === 'close') {
    const ps = `function _zw([string]$s) { if ($null -eq $s) { return '' }; return ($s -replace '[\\u200B-\\u200F\\u2060\\uFEFF]', '') }
$__kw = _zw '${kw}'
Get-Process | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero -and ((_zw $_.MainWindowTitle).Contains($__kw) -or $_.ProcessName.Contains($__kw)) } | ForEach-Object { $_.CloseMainWindow() | Out-Null; "已请求关闭：$(_zw $_.MainWindowTitle)" }`;
    const r = await runPwsh(ps, { timeoutMs: 20000 });
    return clip(r.stdout || `没找到标题或进程名含「${keyword}」的窗口`, 800);
  }
  // focus（走统一的那套：抹零宽字符 + 认进程名 + **真的验一次前台**）
  const ps = focusPs(keyword);
  const r = await runPwsh(ps, { timeoutMs: 20000 });
  return clip(r.stdout || r.stderr, 600);
}

// ================================================================
// 🖱⌨ 鼠标 / 键盘输入：桌面上"点一下""打一段字"（2026-10-01 爸爸要的）
// ────────────────────────────────────────────────────────────────
// 爸爸的原话：「让她有控制所有工具的权限，包括在网页中点击和在网页中输入文字
//   （点击和输入文字不只能在网页中使用）」。
// 网页里那套走 CDP（见 src/browser.js）；**桌面上的任何窗口**走这里：
//   鼠标 = user32 的 SetCursorPos + mouse_event；文字 = SendInput(KEYEVENTF_UNICODE)，
//   所以中文/emoji 也能打进去（SendKeys 只能打 ASCII）。
// 想让它打在某个窗口里：先 pc_windows focus 切过去（或给 window 参数），再 pcType。
// 想知道"点哪里"：pc_screenshot 截图 → vision_read_image 读图（视觉模型把按钮位置讲出来）→ pc_click。
// ================================================================

const MOUSE_PS_HEAD = `
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
public class M {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  public static void Click(int x, int y, uint down, uint up, int times) {
    SetCursorPos(x, y); Thread.Sleep(90);
    for (int i = 0; i < times; i++) {
      mouse_event(down, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(45);
      mouse_event(up, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(95);
    }
  }
  public static void Drag(int x1, int y1, int x2, int y2, uint down, uint up) {
    SetCursorPos(x1, y1); Thread.Sleep(140);
    mouse_event(down, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(140);
    SetCursorPos(x2, y2); Thread.Sleep(200);
    mouse_event(up, 0, 0, 0, UIntPtr.Zero);
  }
  public static int Wheel(int x, int y, int amount) {
    SetCursorPos(x, y); Thread.Sleep(60);
    int step = amount > 0 ? 120 : -120;
    int ticks = Math.Max(1, (int)Math.Round(Math.Abs(amount) / 120.0));
    for (int i = 0; i < ticks; i++) { mouse_event(0x0800, 0, 0, (uint)step, UIntPtr.Zero); Thread.Sleep(35); }
    return ticks;
  }
}
'@
`;

// 🩸 2026-10-08 抓到的一个**真 bug**（爸爸："你看一下，她输入不了"）：
//   她要往 Edge 里的 DSH 页面打字，一直打不进去。查下来是窗口标题里藏着**零宽字符**：
//     Edge 的真实标题 = "… - Microsoft" + U+200B + " Edge"（实测码点第 48 位 = 8203）。
//   而这里的匹配是 `-like '*Microsoft Edge*'`（普通空格）→ **永远匹配不上** →
//   ① pc_windows focus / pc_mouse / pc_type 的 window 参数全都"没找到窗口"；
//   ② 更糟的是打字那一步**不检查到底切成功没有**：切前台失败就照着当前前台窗口打，
//      结果字进了当时盖在最上面的**控制台**，工具还回一句"✔ 真打进去了"（我亲测复现）。
//   现在改成三件事：
//     · 比对前两边都抹掉零宽字符（U+200B~U+200F / U+2060 / U+FEFF）；
//     · 关键词也允许匹配**进程名**（"msedge" 这种）；
//     · 切完前台**回头验一次**（GetForegroundWindow 的 PID 对不对），没切成就明确报 ⚠，
//       并且 pc_mouse / pc_type **直接不动手** —— 宁可不动，也不能打在别的窗口上。
const ZERO_WIDTH_RE = /[\u200B-\u200F\u2060\uFEFF]/g;
function stripZeroWidth(s) { return String(s ?? '').replace(ZERO_WIDTH_RE, ''); }

/** 切到标题（或进程名）含关键词的窗口，并**验证真的切过去了**（给鼠标/打字用） */
function focusPs(keyword) {
  const kwShow = stripZeroWidth(keyword).replace(/'/g, "''");
  const kwRaw = String(keyword ?? '').replace(/'/g, "''");
  return `
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class FG {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  public static string FgTitle() { var sb = new StringBuilder(512); GetWindowText(GetForegroundWindow(), sb, 512); return sb.ToString(); }
  public static uint FgPid() { uint pid; GetWindowThreadProcessId(GetForegroundWindow(), out pid); return pid; }
}
'@
function _zw([string]$s) { if ($null -eq $s) { return '' }; return ($s -replace '[\u200B-\u200F\u2060\uFEFF]', '') }
$__kw = _zw '${kwShow}'
$__p = Get-Process | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero -and ((_zw $_.MainWindowTitle).Contains($__kw) -or $_.ProcessName.Contains($__kw)) } | Select-Object -First 1
$__focOk = $false
if ($__p) {
  [FG]::ShowWindow($__p.MainWindowHandle, 9) | Out-Null
  [FG]::SetForegroundWindow($__p.MainWindowHandle) | Out-Null
  Start-Sleep -Milliseconds 450
  if ([FG]::FgPid() -eq $__p.Id) { $__focOk = $true; "已切到：$(_zw $__p.MainWindowTitle)" }
  else { "⚠ 切前台失败：目标是「$(_zw $__p.MainWindowTitle)」，可现在前台还是「$(_zw ([FG]::FgTitle()))」——这次动作会落到别的窗口上，所以我没动手。先把挡在前面的窗口最小化（或 pc_windows close 掉），再重试。" }
} else { "没找到标题或进程名含「${kwRaw}」的窗口（先用 pc_windows list 看真实标题）" }`;
}

/**
 * 鼠标操作：click（默认，左键单击）/ double / right / middle / move / drag / scroll
 * @param {{action?:string,x?:number,y?:number,x2?:number,y2?:number,button?:string,dy?:number,window?:string}} o
 */
export async function pcMouse({ action = 'click', x = 0, y = 0, x2 = 0, y2 = 0, button = 'left', dy = 0, window: win = '' } = {}) {
  const act = String(action || 'click').toLowerCase();
  const px = Math.round(Number(x) || 0), py = Math.round(Number(y) || 0);
  const qx = Math.round(Number(x2) || 0), qy = Math.round(Number(y2) || 0);
  // action=right 也算右键（模型常常只写 action，不给 button）
  const btnKey = ['right', 'rightclick', 'contextmenu'].includes(act) ? 'right' : String(button).toLowerCase();
  const btn = ({ left: [2, 4], right: [8, 16], middle: [32, 64] })[btnKey] || [2, 4];
  let body = '';
  if (act === 'move') {
    body = `[M]::SetCursorPos(${px}, ${py}) | Out-Null; "已把鼠标移到 (${px},${py})"`;
  } else if (act === 'scroll') {
    const d = Math.round(Number(dy) || 0) || -600;
    body = `$t = [M]::Wheel(${px}, ${py}, ${d}); "已滚轮 ${d}（在 ${px},${py}，${'$'}t 格）"`;
  } else if (act === 'drag') {
    body = `[M]::Drag(${px}, ${py}, ${qx}, ${qy}, ${btn[0]}, ${btn[1]}); "已拖拽 (${px},${py}) → (${qx},${qy})"`;
  } else {
    const times = act === 'double' ? 2 : 1;
    const label = btnKey === 'right' ? '右键' : (act === 'double' ? '双击' : '点击');
    body = `[M]::Click(${px}, ${py}, ${btn[0]}, ${btn[1]}, ${times}); "已${label}(${px},${py})"`;
  }
  const ps = win
    ? `${MOUSE_PS_HEAD}${focusPs(win)}
if ($__focOk) {
${body}
} else { "（没动鼠标：目标窗口没切到前台 —— 硬点就会点到别的窗口上）" }`
    : `${MOUSE_PS_HEAD}${body}`;
  if (process.env.CYBER_AVATAR_DRY_INPUT === '1') return `演练模式（没有真的动鼠标）：\n${ps}`;
  const r = await runPwsh(ps, { timeoutMs: 20000 });
  return r.ok ? clip(r.stdout || 'ok', 400) : `鼠标操作失败：${clip(r.stderr, 300)}`;
}

const TYPE_PS_HEAD = `
Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Threading;
public class T {
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public int type; public InputUnion U; }
  // ⚠ union 里必须把 MOUSEINPUT 也写上：x64 上 union 的大小由最大的成员决定（MOUSEINPUT=32B），
  //   只写 KEYBDINPUT 会让 sizeof(INPUT)=32 而不是 40 → SendInput 直接返回 0、错误码 87（参数错误）。
  //   我自己的第一版就是这么错的，实测「已输入 0 个字」。
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion { [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public MOUSEINPUT mi; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint n, INPUT[] p, int cb);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  static int Size() { return Marshal.SizeOf(typeof(INPUT)); }
  public static int LastError() { return Marshal.GetLastWin32Error(); }
  // 一个字一个字地打（KEYEVENTF_UNICODE），中文/emoji/符号都进得去；返回成功打进去的字数
  public static int Type(string text) {
    int done = 0;
    foreach (char c in text) {
      INPUT[] a = new INPUT[2];
      a[0].type = 1; a[0].U.ki.wVk = 0; a[0].U.ki.wScan = c; a[0].U.ki.dwFlags = 0x0004;
      a[1].type = 1; a[1].U.ki.wVk = 0; a[1].U.ki.wScan = c; a[1].U.ki.dwFlags = 0x0006;
      if (SendInput(2, a, Size()) == 2) done++;
      Thread.Sleep(12);
    }
    return done;
  }
  // 按一串虚拟键（顺序按下、倒序松开）：Ctrl+A 就是 [17,65]
  public static int PressCombo(ushort[] keys) {
    int n = keys.Length;
    if (n == 0) return 0;
    INPUT[] a = new INPUT[n * 2];
    for (int i = 0; i < n; i++) { a[i].type = 1; a[i].U.ki.wVk = keys[i]; a[i].U.ki.dwFlags = 0; }
    for (int i = 0; i < n; i++) { a[n + i].type = 1; a[n + i].U.ki.wVk = keys[n - 1 - i]; a[n + i].U.ki.dwFlags = 0x0002; }
    int r = (int)SendInput((uint)a.Length, a, Size());
    Thread.Sleep(80);
    return r;
  }
}
'@
`;

/**
 * 往**当前焦点窗口**里输入一段文字（中文/emoji 都行，走 SendInput 的 unicode 模式，不用剪贴板）。
 * @param {string} text
 * @param {{window?:string, submit?:boolean, clear?:boolean}} opts
 */
export async function pcType(text, { window: win = '', submit = false, clear = false } = {}) {
  const body = String(text ?? '');
  if (!body && !clear) return '要输入的文字是空的';
  // PowerShell 单引号 here-string 里出现行首 '@ 会提前收尾 → 拆开它（只是保险，几乎不会遇到）
  const hereSafe = body.replace(/^'@/gm, "' @").replace(/\r\n/g, '\n');
  const ps = `${TYPE_PS_HEAD}${win ? focusPs(win) + '\nif ($__focOk) {\n' : ''}${clear ? `[void][T]::PressCombo([uint16[]]@(0x11, 0x41))   # Ctrl+A 全选
[void][T]::PressCombo([uint16[]]@(0x08))         # 退格删掉
Start-Sleep -Milliseconds 120
` : ''}$text = @'
${hereSafe}
'@
$done = [T]::Type($text)
$err = [T]::LastError()
${submit ? '[void][T]::PressCombo([uint16[]]@(0x0D))   # 回车\n' : ''}if ($done -eq $text.Length -and $done -gt 0) { "✔ 真打进去了：$done / $($text.Length) 个字" }
elseif ($done -eq 0 -and $text.Length -gt 0) { "✘ 一个字都没打进去（SendInput 被系统拒绝，错误码 $err；窗口在前台吗？GetForegroundWindow=$([T]::GetForegroundWindow())）" }
else { "⚠ 只打进去 $done / $($text.Length) 个字（错误码 $err）" }${win ? '\n} else { "（没打字：目标窗口没切到前台 —— 硬打就会打到别的窗口上）" }' : ''}`;
  if (process.env.CYBER_AVATAR_DRY_INPUT === '1') return `演练模式（没有真的输入）：${body.length} 个字：${body.slice(0, 40)}\n${ps}`;
  const r = await runPwsh(ps, { timeoutMs: Math.max(20000, body.length * 60) });
  return r.ok ? clip(r.stdout || 'ok', 400) : `输入失败：${clip(r.stderr, 300)}`;
}

export async function pcKeys(keys, action) {  const k = String(keys || '').trim();
  const map = { 音量加: 175, 音量减: 174, 静音: 173, 播放暂停: 179, 下一首: 176, 上一首: 177, 锁屏: 0, 回车: 13, 空格: 32, 全部关闭: 0 };
  if (String(action) === 'media' || map[k] !== undefined) {
    if (k === '锁屏') {
      const r = await runPwsh('rundll32.exe user32.dll,LockWorkStation', { timeoutMs: 10000 });
      return r.ok ? '已锁屏' : '锁屏失败';
    }
    const code = map[k];
    if (code === undefined) return `不认识的按键：${k}（可用：音量加/音量减/静音/播放暂停/下一首/上一首/锁屏）`;
    const ps = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class K { [DllImport("user32.dll")] public static extern void keybd_event(byte b, byte s, uint f, UIntPtr e); }
"@
[K]::keybd_event(${code}, 0, 0, [UIntPtr]::Zero)
[K]::keybd_event(${code}, 0, 2, [UIntPtr]::Zero)
"ok"
`;
    const r = await runPwsh(ps, { timeoutMs: 15000 });
    return r.stdout.includes('ok') ? `已按下「${k}」` : `按键失败：${clip(r.stderr, 300)}`;
  }
  // 普通按键 / 组合键：2026-10-01 从 SendKeys 换成 SendInput（SendKeys 连"女儿 测试 123"都报"发按键失败"，
  //   而且中文根本发不出去）。现在支持：
  //     ^a（Ctrl+A）、%{F4}（Alt+F4）、+{Tab}（Shift+Tab）、{ENTER}/{TAB}/{ESC}/{DEL}/{BACKSPACE}/{UP}/{DOWN}…
  //     以及 "ctrl+a"、"enter" 这种写法；多个用逗号隔开。
  const combos = k.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  if (!combos.length) return '要按什么键？';
  const parsed = [];
  for (const c of combos) {
    const vks = parseKeyCombo(c);
    if (!vks) return `不认识的按键：${c}（可用 ^a / ctrl+a / {ENTER} / {TAB} / {ESC} / {UP}… 多个用逗号隔开）`;
    parsed.push({ c, vks });
  }
  const script = parsed.map((p) => `[void][T]::PressCombo([uint16[]]@(${p.vks.map((v) => '0x' + v.toString(16)).join(', ')}))`).join('\n');
  const ps = `${TYPE_PS_HEAD}${script}
$e = [T]::LastError()
"ok 错误码=$e 前台窗口=$([T]::GetForegroundWindow())"`;
  if (process.env.CYBER_AVATAR_DRY_INPUT === '1') return `演练模式（没有真的按键）：${parsed.map((p) => `${p.c}→[${p.vks}]`).join('、')}`;
  const r = await runPwsh(ps, { timeoutMs: 20000 });
  if (/错误码=5/.test(String(r.stdout))) return `按键被系统拒绝（错误码 5：这个进程没有桌面输入权限）`;
  return r.stdout.includes('ok') ? `已按下：${parsed.map((p) => p.c).join('、')}` : `发按键失败：${clip(r.stderr, 300)}`;
}

/** 把 '^a' / 'ctrl+a' / '{ENTER}' 解析成虚拟键序列（VK 码），认不出来返回 null */
const VK = {
  enter: 13, return: 13, tab: 9, esc: 27, escape: 27, backspace: 8, del: 46, delete: 46, space: 32,
  up: 38, down: 40, left: 37, right: 39, pgup: 33, pgdn: 34, pageup: 33, pagedown: 34, home: 36, end: 35,
  insert: 45, ins: 45, capslock: 20, printscreen: 44, pause: 19, numlock: 144, scrolllock: 145,
  f1: 112, f2: 113, f3: 114, f4: 115, f5: 116, f6: 117, f7: 118, f8: 119, f9: 120, f10: 121, f11: 122, f12: 123,
  ctrl: 17, control: 17, alt: 18, shift: 16, win: 91, lwin: 91, rwin: 92,
};
export function parseKeyCombo(raw) {
  let s = String(raw || '').trim();
  if (!s) return null;
  const out = [];
  // SendKeys 风格的前缀：^ = Ctrl，% = Alt，+ = Shift
  while (/^[\^%+]/.test(s)) {
    const ch = s[0];
    out.push(ch === '^' ? 17 : ch === '%' ? 18 : 16);
    s = s.slice(1).trim();
  }
  if (/^\{.*\}$/.test(s)) s = s.slice(1, -1);
  const parts = s.split('+').map((x) => x.trim()).filter(Boolean);
  for (const p of parts) {
    const low = p.toLowerCase().replace(/[{}]/g, '');
    if (VK[low] !== undefined) { out.push(VK[low]); continue; }
    if (/^[a-z]$/.test(low)) { out.push(low.toUpperCase().charCodeAt(0)); continue; }
    if (/^[0-9]$/.test(low)) { out.push(low.charCodeAt(0)); continue; }
    return null;
  }
  return out.length ? out : null;
}

export async function pcProcesses(action, name) {
  if (String(action) === 'kill') {
    const cfg = loadConfig();
    if (cfg.pc?.allow_destructive !== true) return '结束进程算危险操作，先让爸爸开：设置 危险操作 开';
    const n = String(name || '').replace(/[^\w.\-]/g, '');
    if (!n) return '要结束哪个进程？';
    const r = await runPwsh(`Stop-Process -Name '${n}' -Force -ErrorAction SilentlyContinue; "done"`, { timeoutMs: 15000 });
    return r.ok ? `已尝试结束进程 ${n}` : `结束失败：${clip(r.stderr, 300)}`;
  }
  const r = await runPwsh(`Get-Process | Sort-Object -Property WorkingSet -Descending | Select-Object -First 25 ProcessName, Id, @{n='MB';e={[math]::Round($_.WorkingSet/1MB)}} | Format-Table -AutoSize | Out-String -Width 160`, { timeoutMs: 20000 });
  return clip(r.stdout, 2500);
}

// ============================================================
// 办公 / 学习 / 生活 特化：Word、Excel、PDF、学习资料整理、待办日程
// 设计要点：
//   ① 不装任何 npm 依赖 —— Word/Excel 用 PowerShell + COM（New-Object -ComObject Word.Application）
//   ② 没装 Office 就**如实降级**：写 HTML/RTF（Word 能打开）、写 CSV（Excel 能打开），并在返回值里说清楚
//   ③ 所有新文件的读写**只允许**在项目目录 与 用户文档目录（%USERPROFILE%\Documents）之内
//   ④ 所有 PowerShell 脚本写 .ps1 临时文件再执行（不用管道、不拼长命令行引号）
//   ⑤ **默认不覆盖既有文件**：同名自动改名（-1、-2…）；只有显式 overwrite:true 且目标在自己地盘里才覆盖
//   ⑥ 每个写文件类工具跑完都**验收产物**（存在 + 大小 > 0），返回值带绝对路径 + 字节数 + 生成时间；
//      没写成就是"失败：文件没有生成"——绝不允许报"已生成"（这就是"别把没做成说成做成了"的硬证据）
// ============================================================

const DOC_EXT = ['.docx', '.rtf', '.html', '.htm', '.md', '.txt', '.pdf'];
const XLS_EXT = ['.xlsx', '.xls', '.csv'];
const FALLBACK_NOTE = '（本机没有可用的 Word，已降级）';

function isInside(p, dir) {
  if (!p || !dir) return false;
  const a = resolve(p).toLowerCase();
  const b = resolve(dir).toLowerCase().replace(/[\\/]+$/, '');
  return a === b || a.startsWith(b + '\\') || a.startsWith(b + '/');
}

/** 目标已存在时自动改名（加 -1、-2… 后缀），永远不静默覆盖别人的文件 */
export function uniquePath(p) {
  const ext = extname(p);
  const dir = dirname(p);
  const base = basename(p, ext);
  for (let i = 1; i <= 999; i++) {
    const cand = join(dir, `${base}-${i}${ext}`);
    if (!existsSync(cand)) return cand;
  }
  return join(dir, `${base}-${Date.now()}${ext}`);
}

/**
 * 这个路径是不是"我自己的地盘"（项目目录 / 用户文档目录）——只有这里才允许显式 overwrite:true 覆盖。
 * ⚠ 桌面**不在**里面：桌面是爸爸自己放东西的地方，我可以往桌面上"新建"文档，
 *    但桌面上已存在的文件（哪怕是 overwrite:true）一律不覆盖，只改名成 -1/-2…
 *    （这条是 tools/test_honesty.mjs 里钉死的不变量，别为了省事把它放开。）
 */
function isOwnTerritory(p) {
  return isInside(p, ROOT) || (!!DOCUMENTS_DIR && isInside(p, DOCUMENTS_DIR));
}

/**
 * 落盘证据：绝对路径 + 字节数 + 生成时间。
 * 这是"只说工具真的返回了什么"的硬证据来源——没有它就等于没法证明文件真的写出来了。
 */
export function artifactEvidence(p) {
  const abs = resolve(String(p || ''));
  try {
    const st = statSync(abs);
    if (!st.isFile()) return { ok: false, path: abs, error: '这不是一个文件' };
    return {
      ok: true,
      path: abs,
      bytes: st.size,
      mtime: new Date(st.mtimeMs).toLocaleString('zh-CN', { hour12: false }),
    };
  } catch (e) {
    return { ok: false, path: abs, error: (e && e.code === 'ENOENT') ? '文件不存在' : String((e && e.message) || e) };
  }
}

/**
 * 验收产物：必须**真的存在**且**大小 > 0**。
 * 不满足时返回明确的失败文本（以"失败：文件没有生成"开头），绝不报"已生成"。
 */
export function verifyArtifact(p, { what = '文件' } = {}) {
  const ev = artifactEvidence(p);
  if (!ev.ok) {
    return {
      ok: false, path: ev.path, bytes: 0,
      text: `失败：文件没有生成（${what} → ${ev.path}：${ev.error}）。这一步没做成，别当成完成。`,
    };
  }
  if (ev.bytes <= 0) {
    return {
      ok: false, path: ev.path, bytes: 0,
      text: `失败：文件没有生成（${what} → ${ev.path} 存在但大小是 0 字节，等于没写出东西）。这一步没做成，别当成完成。`,
    };
  }
  return {
    ok: true, path: ev.path, bytes: ev.bytes, mtime: ev.mtime,
    text: `已落盘：${ev.path}（${ev.bytes} 字节，生成时间 ${ev.mtime}）`,
  };
}

/** 改名说明（写返回值时附在证据后面，爸爸一眼能看出"我没覆盖你的文件"） */
export function renameNote(target) {
  if (!target || !target.renamedFrom) return '';
  return `\n（${target.overwriteRefused}：原目标 ${target.renamedFrom} → 实际写成 ${target.path}）`;
}

/**
 * 办公/学习/生活类文件的落盘位置：项目目录 + 用户文档目录 + 用户桌面，别的地方一律拒绝。
 * 🚫 默认**不覆盖已有文件**：同名时自动改名（-1、-2…）；只有显式 overwrite:true
 *    并且目标在自己的地盘（项目目录/文档目录）里，才允许覆盖——桌面上只新建、不覆盖。
 * 容错：path 给的是**目录**（例如 "<home>\Desktop"、以 \ 结尾、或 "桌面"）
 *    时会自动拼上默认文件名——不然会把文档写成 "…\Desktop.docx" 这种怪东西。
 */
export function ensureSafeOutputPath(path, { defaultName = 'out.txt', defaultDir = DOCS, overwrite = false } = {}) {
  let p = String(path || '').trim();
  // 常见口语写法 → 真实目录
  if (/^(桌面|桌面上|我的桌面|desktop)$/i.test(p)) p = DESKTOP_DIR || p;
  else if (/^(文档|我的文档|documents)$/i.test(p)) p = DOCUMENTS_DIR || p;
  if (!p) {
    ensureDir(defaultDir);
    p = join(defaultDir, defaultName);
  }
  if (/^[a-z]+:\/\//i.test(p) && !/^[a-z]:\\/i.test(p)) return { ok: false, error: `只支持本机路径，写不了 ${p.slice(0, 20)}…` };
  const dirLike = /[\\/]$/.test(p);
  p = resolve(p);
  // 给的是目录（或末尾带分隔符）→ 用默认文件名补全，别把目录名当文件名用
  let isDir = dirLike;
  try { if (existsSync(p) && statSync(p).isDirectory()) isDir = true; } catch { /* ignore */ }
  if (isDir) p = join(p, defaultName);
  if (!extname(p)) p += extname(defaultName) || '.txt';
  const allowed = [ROOT, DOCUMENTS_DIR, DESKTOP_DIR].filter(Boolean);
  if (!allowed.some((d) => isInside(p, d))) {
    return { ok: false, error: `为安全起见，我只在项目目录（${ROOT}）、文档目录（${DOCUMENTS_DIR}）和桌面（${DESKTOP_DIR}）里读写文件，不碰 ${p}` };
  }
  let renamedFrom = '';
  let overwriteRefused = '';
  if (existsSync(p) && !(overwrite === true && isOwnTerritory(p))) {
    renamedFrom = p;
    overwriteRefused = overwrite === true
      ? '这个既有文件不在项目目录/文档目录里（比如桌面上的文件），我绝不覆盖它'
      : '同名文件已经存在，我没覆盖它';
    p = uniquePath(p);
  }
  try { ensureDir(dirname(p)); } catch { /* ignore */ }
  return { ok: true, path: p, renamedFrom, overwriteRefused };
}

/**
 * 发文件（发到 QQ）前的闸门：只允许发**项目目录 / 爸爸桌面 / 爸爸文档目录**里的文件。
 * 为什么要有这道闸门：群友也能让她发东西，不加限制就会被人诱导把系统文件、隐私文件发出去。
 * 返回 { ok:true, path, bytes } 或 { ok:false, error }（error 是给人看的中文原因）。
 */
/**
 * 即使在允许目录里，也有几样"绝对不许发出去"的东西：它们不是文档，是隐私/密钥。
 * （爸爸给的规则是"只发项目目录/桌面/文档目录"，这条是在此之上更严的一道小闸门：
 *   防止群友诱导她把 config.json（含 DeepSeek Key、口令）或聊天记录/风格档案发到群里。）
 */
const SENSITIVE_SEND = [
  { re: /[\\/]config(\.[\w-]+)?\.json$/i, why: '配置（里面有 API Key 和口令）' },
  { re: /[\\/]\.env(\.|$)/i, why: '环境变量文件（通常存密钥）' },
  { re: /[\\/]data[\\/](persona|logs|exports_raw)[\\/]/i, why: '她的记忆/风格档案/聊天记录（隐私）' },
  { re: /[\\/][^\\/]*(secret|password|passwd|token|apikey|api_key|credential)[^\\/]*$/i, why: '文件名看着就是密钥/凭据' },
  { re: /\.(pem|key|pfx|p12)$/i, why: '证书/私钥' },
];

export function ensureSendablePath(p) {
  const raw = String(p || '').trim();
  if (!raw) return { ok: false, error: '没给文件路径（path 是必填的）' };
  if (/^[a-z]+:\/\//i.test(raw) && !/^[a-z]:[\\/]/i.test(raw)) {
    return { ok: false, error: `只发本机文件，发不了 ${raw.slice(0, 30)}… 这种链接（先用别的工具把它存到本地）` };
  }
  const abs = resolve(raw);
  const allowed = [ROOT, DESKTOP_DIR, DOCUMENTS_DIR].filter(Boolean);
  if (!allowed.some((d) => isInside(abs, d))) {
    return {
      ok: false,
      error: `出于安全考虑（防止被诱导发出系统/隐私文件），我只发这三个地方的文件：项目目录 ${ROOT}、桌面 ${DESKTOP_DIR}、文档目录 ${DOCUMENTS_DIR}；不碰 ${abs}`,
    };
  }
  for (const s of SENSITIVE_SEND) {
    if (s.re.test(abs)) return { ok: false, error: `这个文件不能发：${abs} 属于${s.why}，发出去就泄露隐私了` };
  }
  const ev = artifactEvidence(abs);
  if (!ev.ok) return { ok: false, error: `这个文件不存在或不是文件：${abs}（${ev.error}）` };
  if (ev.bytes <= 0) return { ok: false, error: `文件是 0 字节（${abs}），发出去也是空的，我不发` };
  return { ok: true, path: ev.path, bytes: ev.bytes };
}

function psEscape(s) { return String(s ?? '').replace(/'/g, "''"); }

let lastScript = '';
/** 把一段 PowerShell 写成 .ps1 再执行（避免命令行引号/管道问题），脚本里读写都走 -LiteralPath */
async function runPwshFile(tag, body, { timeoutMs = 90000 } = {}) {
  ensureDir(TMP);
  // 每次跑之前清掉上一次的报错记录，避免读到陈旧内容误判
  try { writeFileSync(ERRLOG, '', 'utf8'); } catch { /* ignore */ }
  const file = join(TMP, `ps-${tag}-${Date.now()}.ps1`);
  // ⚠ 必须带 UTF-8 BOM：Windows PowerShell 5.1 读无 BOM 的 .ps1 时会按 GBK 解，
  //   含中文的脚本文本会被解坏（出现"字符串未终止"，脚本根本跑不起来）
  const text = `\uFEFF$ErrorActionPreference = 'Stop'\r\n$ProgressPreference = 'SilentlyContinue'\r\n[Console]::OutputEncoding = [Text.Encoding]::UTF8\r\n${body}\r\n`;
  try { writeFileSync(file, text, 'utf8'); } catch (e) { return { ok: false, stdout: '', stderr: `写脚本失败：${e.message}`, code: -1 }; }
  lastScript = file;    // 出错时方便人肉复现（文件不删）
  const r = await runCommand('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', file], { timeoutMs });
  if (r.ok !== true && !String(r.stdout || '').trim() && !existsSync(ERRLOG)) {
    // 脚本本身崩了（连报错文件都没写出来）→ 保留现场，把 stderr 带回去
    return { ...r, stderr: `[脚本 ${basename(file)} 异常]\n${String(r.stderr || '').slice(0, 600)}` };
  }
  try { unlinkSync(file); } catch { /* ignore */ }
  return r;
}

/** 收拾 Word/Excel 的无窗口残留进程（COM 自动化跑完没退干净时很常见） */
async function reapOffice() {
  const ps = `
foreach ($n in @('WINWORD','EXCEL')) {
  Get-Process -Name $n -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -eq 0 } | ForEach-Object {
    try { $_.Kill(); "killed $($_.ProcessName) $($_.Id)" } catch {}
  }
}
`;
  const r = await runCommand('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-Command', ps], { timeoutMs: 20000 });
  return r.stdout.trim();
}

/** COM 自动化兜底：跑一次不成就收拾残留再跑一次（Word 2007 的 RPC 偶发抽风） */
async function officeWithRetry(fn, tries = 2) {
  let last;
  for (let i = 0; i < tries; i++) {
    last = await fn(i);
    if (last.ok) return last;
    if (i < tries - 1) await reapOffice();
  }
  return last;
}

/** 从 PowerShell 输出里取回那段用 DONE/BEGIN/END 包起来的信息（避免读 .out 文件的编码问题） */
function grabBlock(s, begin, end) {
  const text = String(s || '');
  const i = text.indexOf(begin);
  const j = text.indexOf(end, i + 1);
  if (i < 0 || j < 0) return '';
  return text.slice(i + begin.length, j).trim();
}
function grabValue(s, marker) {
  const m = String(s || '').match(new RegExp(`${marker}=([^\\r\\n]+)`));
  return m ? m[1].trim() : '';
}

// ---------- 参数归一化：模型给什么形状都尽量接住 ----------
/**
 * 把 paragraphs / bullets / headers 这类"段落列表"掰成字符串数组。
 * 接受：字符串（按换行拆段）、字符串数组、{text}/{content} 对象、嵌套数组、单个对象。
 * 这是"模型把整篇正文写成一个字符串"也能写成文档的关键。
 */
export function normalizeParagraphInputs(input) {
  const out = [];
  const push = (v) => {
    if (v == null) return;
    if (typeof v === 'string') {
      // 一个字符串里可能塞了多段（换行分隔）→ 拆开
      for (const line of v.replace(/\r/g, '').split('\n')) {
        const t = line.trim();
        if (t) out.push(t);
      }
      return;
    }
    if (typeof v === 'number' || typeof v === 'boolean') { out.push(String(v)); return; }
    if (Array.isArray(v)) { for (const x of v) push(x); return; }
    if (typeof v === 'object') {
      const t = v.text ?? v.content ?? v.paragraph ?? v.value ?? v.body;
      if (t != null) {
        const type = String(v.type || v.level || '').toLowerCase();
        const head = /^(h[1-6]|heading|title|subtitle|小标题|标题)$/.test(type) ? '## ' : '';
        push(head + String(t));
      }
    }
  };
  push(input);
  return out.map((s) => String(s).trim()).filter(Boolean);
}

/** 把模型返回的整篇纯文本切成"段落数组"（空行分段，小标题/列表单独成段） */
export function textToParagraphs(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const out = [];
  let buf = [];
  const flush = () => { const t = buf.join(' ').trim(); if (t) out.push(t); buf = []; };
  for (const raw of lines) {
    const line = raw.replace(/\t/g, ' ').trim();
    if (!line) { flush(); continue; }
    if (line.startsWith('```')) { flush(); continue; }
    if (/^#{1,6}\s*\S/.test(line) || /^([-*•]|\d+[.、)])\s+\S/.test(line)) { flush(); out.push(line); continue; }
    buf.push(line);
  }
  flush();
  return out;
}

/** 把表格数据掰成二维数组（字符串按行/逗号拆，对象行取 values） */
export function normalizeTableInput(input) {
  if (input == null) return [];
  if (typeof input === 'string') {
    return normalizeParagraphInputs(input).map((line) => line.split(/\s*[,\t，]\s*/).map((c) => c.trim()));
  }
  if (!Array.isArray(input)) {
    if (typeof input === 'object') return [Object.values(input).map((c) => (c == null ? '' : String(c)))];
    return [];
  }
  const rows = [];
  for (const r of input) {
    if (r == null) continue;
    if (Array.isArray(r)) { rows.push(r.map((c) => (c == null ? '' : String(c)))); continue; }
    if (typeof r === 'object') { rows.push(Object.values(r).map((c) => (c == null ? '' : String(c)))); continue; }
    const s = String(r).trim();
    if (!s) continue;
    rows.push(s.split(/\s*[,\t，]\s*/).map((c) => c.trim()));
  }
  return rows;
}

/**
 * 从"爸爸原话"里抠出一个像样的标题：优先《…》，其次引号里的，再不行就把原话截短。
 * 用途：模型连 title 都没给时，别报"内容为空"，拿任务原文当标题继续把文档写出来。
 */
export function titleFromTask(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const m = t.match(/《([^》]{1,60})》/) || t.match(/[“"]([^”"]{1,60})[”"]/) || t.match(/[‘']([^’']{1,60})[’']/);
  if (m && m[1].trim()) return m[1].trim();
  const stripped = t
    .replace(/^(请|帮我|麻烦|给我|在|把|用)+/g, '')
    .replace(/(新建|创建|生成|写|做|保存|存|放)[^，。；]{0,6}(一份|一个|到|在)?/g, '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/[。；;,，]$/, '')
    .trim();
  return (stripped || t).slice(0, 40).trim();
}

// 离线自测注入口：正常运行时永远是 null，走真模型；只有测试会塞一个假实现进来
let docxDraftFn = null;
/** 注入"按标题生成正文"的实现（tools/test_docx_args.mjs 用；传 null 恢复真模型） */
export function setDocxDraftFn(fn) { docxDraftFn = typeof fn === 'function' ? fn : null; }

/**
 * 没有正文时：按标题（+爸爸原话）让模型补一节正文出来，至少 minChars 字。
 * 最多试 2 次（学 openPageWithRetry 的规矩：不许无限重试），拿不到就老实返回失败原因。
 * 返回 { ok, paragraphs, chars, via, why }
 */
export async function draftBodyFor({ title = '', hint = '', minChars = 300, tries = 2 } = {}) {
  const topic = String(title || titleFromTask(hint) || '未命名文档').trim();
  if (docxDraftFn) {                       // 离线自测：假模型
    try {
      const r = await docxDraftFn({ title: topic, hint: String(hint || ''), minChars });
      const paras = normalizeParagraphInputs(Array.isArray(r) ? r : (r && r.paragraphs) || r);
      const chars = paras.join('').length;
      if (paras.length && chars > 0) return { ok: true, paragraphs: paras, chars, via: '本地注入的假模型（离线自测）', why: '' };
      return { ok: false, paragraphs: [], chars: 0, via: '', why: '注入的生成器返回了空内容' };
    } catch (e) {
      return { ok: false, paragraphs: [], chars: 0, via: '', why: `注入的生成器报错：${e.message}` };
    }
  }
  let why = '';
  let best = { paragraphs: [], chars: 0 };
  for (let i = 0; i < Math.max(1, tries); i++) {
    const ask =
      `请直接写出一篇中文 Word 文档的正文内容（这就是文档主体，不是提纲）。\n` +
      `文档标题：${topic}\n` +
      (hint ? `爸爸交给我的原始任务：${String(hint).slice(0, 300)}\n` : '') +
      `要求：\n` +
      `1. 直接给正文，**至少 ${minChars} 字**${i > 0 ? `（上一次太短了，这次务必写满 ${minChars} 字以上）` : ''}；\n` +
      `2. 分段写：每个自然段之间空一行；小标题单独占一行，以 ## 开头；要点的行以 - 开头；\n` +
      `3. 内容要具体、有条理，符合标题这个题目（可分成"概述 / 主要内容 / 注意事项 / 小结"这类小节）；\n` +
      `4. 不要写"以下是正文""希望对你有帮助"这种废话，不要问我问题，不要用 Markdown 代码块；\n` +
      `5. 正文里绝对不要出现"剑灵"这个词（那是身份，不是名字）；如果需要署名，写「整理人：${meName()}」。`;
    try {
      const body = String(await callChat([sys('你是中文写作助手，负责把标题写成一篇结构清楚、内容具体的文档正文。'), user(ask)], { maxTokens: 2000, temperature: 0.6 }) || '').trim();
      const paras = textToParagraphs(body);
      const chars = paras.join('').length;
      if (chars > best.chars) best = { paragraphs: paras, chars };
      if (paras.length && chars >= minChars) return { ok: true, paragraphs: paras, chars, via: '我按标题现写的正文（DeepSeek）', why: '' };
      why = `模型只写出 ${chars} 字（少于要求的 ${minChars} 字）`;
    } catch (e) {
      why = `AI 调用出错：${e.message}`;
      break;                                  // 调用错误不重试（省时间，跟 web 那边一个规矩）
    }
  }
  if (best.chars > 0) return { ok: true, paragraphs: best.paragraphs, chars: best.chars, via: '我按标题现写的正文（偏短）', why: '' };
  return { ok: false, paragraphs: [], chars: 0, via: '', why: why || '模型没有返回内容' };
}

// ---------- Word 文档 ----------
function htmlEscape(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function rtfEscape(s) {
  return String(s ?? '').replace(/\\/g, '\\\\').replace(/\{/g, '\\{').replace(/\}/g, '\\}');
}
function buildHtmlDoc({ title, subtitle = '', blocks }) {
  const body = [];
  if (title) body.push(`<h1>${htmlEscape(title)}</h1>`);
  // 副标题/署名（小字居中）——降级成 HTML 时也要保住署名，不然"整理人"就看不见了
  if (subtitle) body.push(`<p style="text-align:center;font-size:10pt">${htmlEscape(subtitle)}</p>`);
  for (const b of blocks) {
    const t = htmlEscape(b.text);
    if (b.type === 'h1') body.push(`<h1>${t}</h1>`);
    else if (b.type === 'h2') body.push(`<h2>${t}</h2>`);
    else if (b.type === 'h3') body.push(`<h3>${t}</h3>`);
    else if (b.type === 'li') body.push(`<li>${t}</li>`);
    else if (b.type === 'bullet') body.push(`<li>${t}</li>`);
    else body.push(`<p>${t}</p>`);
  }
  return `<!DOCTYPE html>\n<html lang="zh-CN"><head><meta charset="utf-8"><title>${htmlEscape(title || '文档')}</title>\n` +
    `<style>body{font-family:"Microsoft YaHei",SimSun,sans-serif;font-size:12pt;line-height:1.7;margin:2.2cm}\n` +
    `h1{font-size:20pt}h2{font-size:16pt}h3{font-size:13pt}ul{margin-left:1em}</style></head>\n<body>\n${body.join('\n')}\n</body></html>\n`;
}
function buildRtfDoc({ title, blocks }) {
  const out = [];
  if (title) out.push(`\\pard\\qc\\b\\fs40 ${rtfEscape(title)}\\b0\\fs24\\par`);
  for (const b of blocks) {
    const t = rtfEscape(b.text);
    if (b.type === 'h1') out.push(`\\pard\\b\\fs32 ${t}\\b0\\fs24\\par`);
    else if (b.type === 'h2') out.push(`\\pard\\b\\fs28 ${t}\\b0\\fs24\\par`);
    else if (b.type === 'h3') out.push(`\\pard\\b\\fs26 ${t}\\b0\\fs24\\par`);
    else if (b.type === 'li' || b.type === 'bullet') out.push(`\\pard\\li360 \\u8226?  ${t}\\par`);
    else out.push(`\\pard ${t}\\par`);
  }
  return `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0\\fnil\\fcharset134 Microsoft YaHei;}}\\f0\\fs24\n${out.join('\n')}\n}\n`;
}

function normalizeBlocks({ title, paragraphs, bullets, items }) {
  const blocks = [];
  if (title) blocks.push({ type: 'h1', text: String(title) });
  for (const p of normalizeParagraphInputs(paragraphs)) {
    // "# 小标题" / "## 小标题" → Word 里的小标题（模型爱用 Markdown 记法，这里认了）
    const h = p.match(/^(#{1,6})\s*(\S[\s\S]*)$/);
    if (h) { blocks.push({ type: h[1].length <= 1 ? 'h2' : 'h3', text: h[2].trim() }); continue; }
    const li = p.match(/^[-*•]\s*(\S[\s\S]*)$/);
    if (li) { blocks.push({ type: 'li', text: li[1].trim() }); continue; }
    blocks.push({ type: 'p', text: p });
  }
  for (const b of normalizeParagraphInputs(bullets && bullets.length ? bullets : items)) {
    const t = b.replace(/^[-*•]\s*/, '').trim();
    if (t) blocks.push({ type: 'li', text: t });
  }
  return blocks;
}

function wordParaCode(text, opts = {}) {
  const size = opts.size || 11;
  const bold = opts.bold ? '$true' : '$false';
  // 注意：PowerShell 里 Word 的 wdAlignParagraphXxx 常量是不存在的，必须用数字（0=左 1=中 2=右）
  const align = opts.center ? 1 : 0;
  const prefix = opts.bullet ? '•  ' : '';
  return `
  $p = $doc.Content.Paragraphs.Add()
  $p.Range.Text = '${psEscape(prefix + text)}'
  $p.Range.Font.Size = ${size}
  $p.Range.Font.Bold = ${bold}
  $p.Range.Font.Name = '微软雅黑'
  $p.Alignment = ${align}
  $p.Range.InsertParagraphAfter()`;
}

/**
 * 写 Word 文档：优先 Word COM（真 .docx），没有 Word 就写 HTML（Word/WPS 都能打开）。
 * 🩹 容错（线上"write_docx 空参数"事件的教训）：
 *   · title/paragraphs 缺失或形状不对 → 先归一化（字符串拆段、别名在 agent.js 那层认）；
 *   · 正文真的没有 → **不返回"内容为空"这种死路**，而是按标题（没有标题就用爸爸原话当标题）
 *     让模型现写一篇至少 300 字的正文再落盘；
 *   · 只有内容真的生成、文件真的落盘，才返回成功（绝对路径 + 字节数，走 verifyArtifact）。
 */
export async function writeDocx({ path, title = '', paragraphs = [], bullets = [], items = [], subtitle = '', overwrite = false, hint = '', autoDraft = true } = {}) {
  const me = meName();                       // 署名一律用她的名字（spirit_name），不是「剑灵」
  let docTitle = String(title || '').trim();
  let paras = normalizeParagraphInputs(paragraphs);
  let bulletList = normalizeParagraphInputs(bullets && bullets.length ? bullets : items);
  let autoNote = '';

  if (!paras.length && !bulletList.length && autoDraft) {
    // 模型没给正文（空参数/别名没接住）——这里自己补，而不是回一句"内容为空"让它空转
    if (!docTitle) docTitle = titleFromTask(hint) || '未命名文档';
    const d = await draftBodyFor({ title: docTitle, hint });
    if (d.ok) {
      paras = d.paragraphs;
      autoNote = `\n（正文是我按标题现写的：${d.chars} 字 / ${d.paragraphs.length} 段，${d.via}）`;
      appendPanelLog(`📝 write_docx 没收到正文 → 按标题「${docTitle}」现写 ${d.chars} 字`);
    } else {
      return `没写成：题目是「${docTitle}」，但正文我一个字都没生成出来（${d.why}）。我不拿空文档糊弄你。` +
        `接下来这么做就能成——再调一次 write_docx 并把正文写上，例如：` +
        `write_docx({"title":"${docTitle}","paragraphs":["第一段……","第二段……"],"path":"${DESKTOP_DIR || DOCS}"})；` +
        `或者先把素材给我（read_docx / 网上的资料），我用 study_helper 整理成正文再写。`;
    }
  }
  title = docTitle;

  // ✍ 署名闸门：凡是落到"整理人/作者/署名/落款"位置的「剑灵」，一律换成她的名字（spirit_name）。
  // 「剑灵」是身份（猫娘形态的剑灵，本体是剑「无极」），不是名字；她的名字是「女儿」。描述人设的句子不受影响。
  const hadWrongName = /剑灵/.test([String(subtitle || ''), title, ...paras, ...bulletList].join('\n'));
  title = fixSignatureNames(title, me);
  paras = paras.map((p) => fixSignatureNames(p, me));
  bulletList = bulletList.map((b) => fixSignatureNames(b, me));
  let sub = fixSignatureNames(subtitle, me, { all: true });   // 副标题整行都是署名 → 全都换
  if (!sub && autoNote && !/请假|申请|证明|通知|请假条|借条/.test(docTitle)) sub = defaultSubtitle(me);
  if (hadWrongName) appendPanelLog(`✍ 署名修正：把署名里的「剑灵」改成「${me}」`);

  const defName = `${title || `${me}文档`}-${new Date().toISOString().slice(0, 10)}.docx`;
  const target = ensureSafeOutputPath(path, { defaultName: defName, defaultDir: defaultOutputDir(), overwrite });
  if (!target.ok) return target.error;
  const out = target.path;
  const note = renameNote(target);
  const blocks = normalizeBlocks({ title, paragraphs: paras, bullets: bulletList });
  if (!blocks.length && !sub) {
    // 走到这里说明 autoDraft 被关掉且确实什么都没有：给可执行的下一步，不说"内容为空"就完事
    return `没写成：title 和 paragraphs 都是空的。请这样调一次：write_docx({"title":"文档标题","paragraphs":["第一段……","第二段……"]})。`;
  }

  let code = '';
  if (sub) code += wordParaCode(String(sub), { size: 10, center: true });
  for (const b of blocks) {
    if (b.type === 'h1') code += wordParaCode(b.text, { size: 20, bold: true, center: true });
    else if (b.type === 'h2') code += wordParaCode(b.text, { size: 16, bold: true });
    else if (b.type === 'h3') code += wordParaCode(b.text, { size: 13, bold: true });
    else if (b.type === 'li' || b.type === 'bullet') code += wordParaCode(b.text, { bullet: true });
    else code += wordParaCode(b.text);
  }

  const tmpDocx = join(TMP, `word-${Date.now()}.docx`);
  const script = `
$errLog = '${psEscape(ERRLOG)}'
$word = $null
try { $word = New-Object -ComObject Word.Application } catch {
  Set-Content -LiteralPath $errLog -Value ("NOCOM: " + $_.Exception.Message) -Encoding UTF8
  Write-Output 'NOVEL=1'
  exit 0
}
$word.Visible = $false
$word.DisplayAlerts = 0
try {
  $doc = $word.Documents.Add()
  $doc.Content.Text = ''
${code}
  $doc.SaveAs([ref]'${psEscape(tmpDocx)}', [ref]16)
  $doc.Close(0)
  Write-Output 'SAVED=1'
} catch {
  Set-Content -LiteralPath $errLog -Value ("SAVE: " + $_.Exception.Message) -Encoding UTF8
  Write-Output 'SAVED=0'
  try { $doc.Close(0) } catch {}
}
try { $word.Quit(0) } catch {}
`;
  const attempt = await officeWithRetry(async () => {
    const r = await runPwshFile('docx', script, { timeoutMs: 120000 });
    return { ok: /SAVED=1/.test(r.stdout) && existsSync(tmpDocx), r };
  });
  const r = attempt.r || { stdout: '', stderr: '' };
  const noWord = /NOVEL=1/.test(r.stdout) || /NOCOM/.test(r.stderr);
  if (attempt.ok) {
    try {
      const { copyFileSync } = await import('node:fs');
      copyFileSync(tmpDocx, out);
      try { unlinkSync(tmpDocx); } catch { /* ignore */ }
      const v = verifyArtifact(out, { what: 'Word 文档' });
      if (!v.ok) return v.text;
      appendPanelLog(`📄 写了 Word 文档：${basename(out)}（${v.bytes} 字节，${blocks.length} 段）`);
      return `已生成 Word 文档：${v.path}（.docx，${v.bytes} 字节，生成时间 ${v.mtime}，${blocks.length} 段）——用 Word/WPS 直接打开。${note}${autoNote}`;
    } catch (e) {
      return `失败：文件没有生成（Word 文档保存出错：${e.message}）`;
    }
  }

  // 降级：没有 Word（或保存失败）→ 写 HTML（Word/WPS/浏览器都能打开）
  let alt = out.replace(/\.docx$/i, '.html');
  if (alt === out) alt = `${out}.html`;
  alt = uniquePath(alt);            // 🚫 降级产物同样不覆盖既有文件
  const why = noWord ? '本机没有安装 Word（COM 不可用）' : `Word 保存失败（${clip(readErrLog(), 160) || '未知原因'}）`;
  try {
    writeFileSync(alt, buildHtmlDoc({ title, subtitle: sub, blocks }), 'utf8');
    const v = verifyArtifact(alt, { what: '降级写出的 HTML 文档' });
    if (!v.ok) return `没写成 .docx——${why}。${v.text}`;
    appendPanelLog(`📄 降级写了 HTML 文档：${basename(alt)}（${v.bytes} 字节）`);
    return `没写成 .docx——${why}。\n已改写成 Word/WPS/浏览器都能打开的 HTML：${v.path}（${v.bytes} 字节，生成时间 ${v.mtime}）\n` +
      `（内容一样：${blocks.length} 段，含标题/段落/列表。要真 .docx 的话，装个 Word 或 WPS 再让我写一次。）${note}${autoNote}`;
  } catch (e) {
    return `失败：文件没有生成（Word 不可用且降级 HTML 也写不了：${e.message}）`;
  }
}

function readErrLog() {
  try { return readFileSync(ERRLOG, 'utf8'); } catch { return ''; }
}

/** 读 .docx / .rtf / .pdf / .md / .txt 的文字 */
export async function readDocx(path, { maxChars = 4000 } = {}) {
  const p = String(path || '').trim();
  if (!p) return '要读哪个文件？给我路径。';
  const abs = resolve(p);
  if (!existsSync(abs)) return `没有这个文件：${abs}`;
  const ext = extname(abs).toLowerCase();

  if (['.md', '.txt', '.json', '.log', '.csv'].includes(ext)) {
    try { return clip(readFileSync(abs, 'utf8'), maxChars); } catch (e) { return `读文件失败：${e.message}`; }
  }
  if (['.html', '.htm'].includes(ext)) {
    try {
      const raw = readFileSync(abs, 'utf8');
      const text = raw.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/\n{3,}/g, '\n\n');
      return clip(text.trim(), maxChars);
    } catch (e) { return `读 HTML 失败：${e.message}`; }
  }

  if (ext === '.docx') {
    // 先试 Word COM
    const viaWord = await readDocxViaWord(abs, maxChars);
    if (viaWord.ok) return viaWord.text;
    // 兜底：docx 本质是 zip，用 PowerShell 解压出 word/document.xml 再剥标签（不需要 Word）
    const viaXml = await readDocxViaXml(abs, maxChars);
    if (viaXml.ok) return `${viaXml.text}\n\n（注：本机没有可用的 Word，这段文字是直接从 .docx 里的 XML 解出来的，图片/表格结构会丢。）`;
    return `读 .docx 失败：${viaWord.error || viaXml.error || '未知原因'}`;
  }
  if (ext === '.rtf') {
    const viaWord = await readDocxViaWord(abs, maxChars);
    if (viaWord.ok) return viaWord.text;
    try {
      const raw = readFileSync(abs, 'latin1');
      const text = raw.replace(/\\'([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16)))
        .replace(/\\par[d]?/g, '\n').replace(/\{\\\*[^}]*\}/g, '').replace(/\\[a-z]+-?\d* ?/gi, '')
        .replace(/[{}]/g, '').replace(/\n{3,}/g, '\n\n');
      return `${clip(text.trim(), maxChars)}\n\n（注：没走 Word，是直接解析 RTF 源码的，中文可能有个别乱码。）`;
    } catch (e) { return `读 RTF 失败：${e.message}`; }
  }

  const viaWord = await readDocxViaWord(abs, maxChars);
  if (viaWord.ok) return viaWord.text;
  return `这个格式（${ext || '无后缀'}）我读不了：${viaWord.error || '没有可用的转换器'}。支持 .docx/.rtf/.md/.txt/.csv/.html/.pdf（PDF 需要本机有 Word）。`;
}

async function readDocxViaWord(abs, maxChars) {
  const outFile = join(TMP, `wordtext-${Date.now()}.txt`);
  const script = `
$errLog = '${psEscape(ERRLOG)}'
try { $word = New-Object -ComObject Word.Application } catch {
  Write-Output 'NOWORD=1'
  exit 0
}
$word.Visible = $false
$word.DisplayAlerts = 0
try {
  $doc = $word.Documents.Open('${psEscape(abs)}', $false, $true)
  # 用 .NET 写 UTF-8（不带 BOM）：Word 自己带的 wdFormatUnicodeText 会写成 UTF-16LE，Node 侧读会乱码
  $txt = $doc.Content.Text
  [System.IO.File]::WriteAllText('${psEscape(outFile)}', $txt, (New-Object System.Text.UTF8Encoding($false)))
  $doc.Close(0)
  Write-Output 'OK=1'
} catch {
  Set-Content -LiteralPath $errLog -Value ("OPEN: " + $_.Exception.Message) -Encoding UTF8
  Write-Output 'OK=0'
} finally {
  try { $word.Quit(0) } catch {}
}
`;
  const r = await runPwshFile('read', script, { timeoutMs: 120000 });
  if (/NOWORD=1/.test(r.stdout)) return { ok: false, error: '本机没有可用的 Word' };
  if (!existsSync(outFile)) return { ok: false, error: (readErrLog() || clip(r.stderr, 200) || '打开失败').slice(0, 200) };
  let text = '';
  try { text = readFileSync(outFile, 'utf8').replace(/^\uFEFF/, ''); } catch (e) { return { ok: false, error: e.message }; }
  try { unlinkSync(outFile); } catch { /* ignore */ }
  const chars = text.length;
  return { ok: true, text: `${clip(text, maxChars)}\n\n（共 ${chars} 字，用 Word COM 读的）` };
}

async function readDocxViaXml(abs, maxChars) {
  const outFile = join(TMP, `docxtext-${Date.now()}.txt`);
  const script = `
$zip = '${psEscape(abs)}'
$dst = '${psEscape(outFile)}'
try {
  $tmp = Join-Path $env:TEMP ("docx-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tmp -Force | Out-Null
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [System.IO.Compression.ZipFile]::ExtractToDirectory($zip, $tmp)
  $xmlPath = Join-Path $tmp 'word\\document.xml'
  if (-not (Test-Path -LiteralPath $xmlPath)) { Write-Output 'NOXML=1'; exit 0 }
  $xml = Get-Content -LiteralPath $xmlPath -Raw -Encoding UTF8
  $t = $xml -replace '</w:p>', "\`n" -replace '<w:tab[^>]*/>', "\`t" -replace '<w:br[^>]*/>', "\`n"
  $t = $t -replace '<[^>]+>', ''
  $t = [System.Net.WebUtility]::HtmlDecode($t)
  [System.IO.File]::WriteAllText($dst, $t, (New-Object System.Text.UTF8Encoding($false)))
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  Write-Output 'OK=1'
} catch {
  Write-Output ("ERR: " + $_.Exception.Message)
}
`;
  const r = await runPwshFile('docxxml', script, { timeoutMs: 60000 });
  if (!existsSync(outFile)) return { ok: false, error: clip(r.stdout + r.stderr, 200) };
  let text = '';
  try { text = readFileSync(outFile, 'utf8').replace(/^\uFEFF/, '').replace(/\n{3,}/g, '\n\n'); } catch (e) { return { ok: false, error: e.message }; }
  try { unlinkSync(outFile); } catch { /* ignore */ }
  return { ok: true, text: clip(text, maxChars) };
}

// ---------- Excel ----------
/** 写表格：优先 Excel COM（真 .xlsx），没有 Excel 就写 CSV（Excel 能打开，并在回复里说明） */
export async function writeXlsx({ path, sheet = 'Sheet1', headers = [], rows = [], title = '', overwrite = false } = {}) {
  const me = meName();
  title = fixSignatureNames(String(title || ''), me);
  // 表里的"制表人/整理人"单元格同样只认她的名字
  rows = (Array.isArray(rows) ? rows : []).map((r) => (Array.isArray(r) ? r.map((c) => (typeof c === 'string' ? fixSignatureNames(c, me) : c)) : r));
  const defName = `${title || `${me}表格`}-${new Date().toISOString().slice(0, 10)}.xlsx`;
  const target = ensureSafeOutputPath(path, { defaultName: defName, defaultDir: defaultOutputDir(), overwrite });
  if (!target.ok) return target.error;
  const out = target.path;
  const note = renameNote(target);
  // 容错：表头/数据行给字符串（逗号或换行分隔）、给对象数组、给一维数组都能认
  const head = normalizeParagraphInputs(headers).flatMap((line) => line.split(/\s*[,\t，]\s*/).map((c) => c.trim()).filter(Boolean));
  const body = normalizeTableInput(rows);
  const table = [];
  if (head.length) table.push(head.map((h) => String(h ?? '')));
  for (const r of body) table.push(r.map((c) => (c == null ? '' : String(c))));
  if (!table.length) {
    // 不说"表格是空的"就完事：把能照抄的调用样例给出来，模型下一轮就能填对
    return `没写成：headers 和 rows 都是空的，我不知道要写什么表。请这样调一次：` +
      `write_xlsx({"sheet":"成绩","headers":["姓名","科目","分数"],"rows":[["女儿","语文",95],["女儿","数学",98]]})。`;
  }
  const cols = Math.max(...table.map((r) => r.length));

  // 单元格赋值脚本（逐格 Set 到 .Cells.Item(r,c)，兼容性最好）
  let cells = '';
  table.forEach((row, ri) => {
    for (let ci = 0; ci < cols; ci++) {
      const v = row[ci] == null ? '' : String(row[ci]);
      if (!v) continue;
      cells += `\n  $ws.Cells.Item(${ri + 1}, ${ci + 1}).Value2 = '${psEscape(v)}'`;
    }
  });
  const hasHeader = head.length > 0;

  const script = `
$errLog = '${psEscape(ERRLOG)}'
$xl = $null
try { $xl = New-Object -ComObject Excel.Application } catch {
  Set-Content -LiteralPath $errLog -Value ("NOCOM: " + $_.Exception.Message) -Encoding UTF8
  Write-Output 'NOEXCEL=1'
  exit 0
}
$xl.Visible = $false
$xl.DisplayAlerts = $false
try {
  $wb = $xl.Workbooks.Add()
  $ws = $wb.Worksheets.Item(1)
  $ws.Name = '${psEscape(String(sheet).slice(0, 28))}'
${cells}
  try { $ws.Columns.AutoFit() | Out-Null } catch {}
  ${hasHeader ? `$head = $ws.Range($ws.Cells.Item(1,1), $ws.Cells.Item(1,${cols})); $head.Font.Bold = $true; try { $head.Interior.Color = 15790320 } catch {}` : ''}
  $wb.SaveAs('${psEscape(out)}')
  $wb.Close($false)
  Write-Output 'SAVED=1'
} catch {
  Set-Content -LiteralPath $errLog -Value ("SAVE: " + $_.Exception.Message) -Encoding UTF8
  Write-Output 'SAVED=0'
  try { $wb.Close($false) } catch {}
}
try { $xl.Quit() } catch {}
`;
  const attempt = await officeWithRetry(async () => {
    const r = await runPwshFile('xlsx', script, { timeoutMs: 120000 });
    return { ok: /SAVED=1/.test(r.stdout) && existsSync(out), r };
  });
  const r = attempt.r || { stdout: '', stderr: '' };
  const noExcel = /NOEXCEL=1/.test(r.stdout);
  if (attempt.ok) {
    const v = verifyArtifact(out, { what: 'Excel 表格' });
    if (!v.ok) return v.text;
    appendPanelLog(`📊 写了 Excel：${basename(out)}（${v.bytes} 字节，${table.length} 行 × ${cols} 列）`);
    return `已生成 Excel：${v.path}（.xlsx，${table.length} 行 × ${cols} 列，${v.bytes} 字节，生成时间 ${v.mtime}）——用 Excel/WPS 打开。${note}`;
  }

  // 降级：CSV（UTF-8 BOM，Excel 双击不乱码）
  let alt = out.replace(/\.xlsx?$/i, '.csv');
  if (alt === out) alt = `${out}.csv`;
  alt = uniquePath(alt);            // 🚫 降级产物同样不覆盖既有文件
  const csvCell = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = '\uFEFF' + table.map((row) => {
    const r2 = [...row];
    while (r2.length < cols) r2.push('');
    return r2.map(csvCell).join(',');
  }).join('\r\n') + '\r\n';
  try {
    writeFileSync(alt, csv, 'utf8');
    const v = verifyArtifact(alt, { what: '降级写出的 CSV 表格' });
    const why = noExcel ? '本机没有安装 Excel（COM 不可用）' : `Excel 保存失败（${clip(readErrLog(), 160) || '未知原因'}）`;
    if (!v.ok) return `没写成 .xlsx——${why}。${v.text}`;
    appendPanelLog(`📊 降级写了 CSV：${basename(alt)}（${v.bytes} 字节）`);
    return `没写成 .xlsx——${why}。\n已改写成 Excel 双击就能打开的 CSV（UTF-8 带 BOM，不乱码）：${v.path}（${v.bytes} 字节，生成时间 ${v.mtime}）\n（${table.length} 行 × ${cols} 列）${note}`;
  } catch (e) {
    return `失败：文件没有生成（Excel 不可用且 CSV 也写不了：${e.message}）`;
  }
}

// ---------- PDF ----------
/** 做 PDF：优先 Word 导出（wdExportFormatPDF=17），其次让浏览器打印；都不行就写 HTML 说明 */
export async function makePdf({ path, title = '', paragraphs = [], bullets = [], items = [], html = '', overwrite = false } = {}) {
  const me = meName();
  title = fixSignatureNames(String(title || ''), me);
  paragraphs = normalizeParagraphInputs(paragraphs).map((p) => fixSignatureNames(p, me));
  bullets = normalizeParagraphInputs(bullets).map((b) => fixSignatureNames(b, me));
  items = normalizeParagraphInputs(items).map((b) => fixSignatureNames(b, me));
  html = fixSignatureNames(String(html || ''), me, { all: true });   // HTML 里的署名行同样是落款
  const defName = `${title || `${me}文档`}-${new Date().toISOString().slice(0, 10)}.pdf`;
  const target = ensureSafeOutputPath(path, { defaultName: defName, defaultDir: DOCS, overwrite });
  if (!target.ok) return target.error;
  const out = target.path.replace(/\.(docx|rtf|html?|txt|md)$/i, '.pdf');
  const note = renameNote(target);
  const blocks = normalizeBlocks({ title, paragraphs, bullets: normalizeParagraphInputs(bullets).length ? bullets : items });
  if (!blocks.length && !html.trim()) {
    return '没写成：title/paragraphs 和 html 都是空的。请这样调一次：make_pdf({"title":"标题","paragraphs":["第一段……","第二段……"]})。';
  }
  const srcHtml = html.trim() || buildHtmlDoc({ title, blocks });
  const htmlPath = join(TMP, `pdf-src-${Date.now()}.html`);
  try { writeFileSync(htmlPath, srcHtml, 'utf8'); } catch (e) { return `写临时 HTML 失败：${e.message}`; }

  // ① Word 导出 PDF（Word 2010+ 支持 ExportAsFixedFormat；Word 2007 需 SaveAs 转 PDF 插件）
  const script = `
try { $word = New-Object -ComObject Word.Application } catch { Write-Output 'NOWORD=1'; exit 0 }
$word.Visible = $false
$word.DisplayAlerts = 0
try {
  $doc = $word.Documents.Open('${psEscape(htmlPath)}', $false, $true)
  try { $doc.ExportAsFixedFormat('${psEscape(out)}', 17); Write-Output 'OK=1' }
  catch { Write-Output ("ERR=" + $_.Exception.Message) }
  $doc.Close(0)
} catch {
  Write-Output ("ERR=" + $_.Exception.Message)
}
try { $word.Quit(0) } catch {}
`;
  const r = await runPwshFile('pdf', script, { timeoutMs: 150000 });
  if (/OK=1/.test(r.stdout) && existsSync(out)) {
    const v = verifyArtifact(out, { what: 'PDF' });
    if (!v.ok) return v.text;
    appendPanelLog(`🧾 生成了 PDF：${basename(out)}（${v.bytes} 字节）`);
    return `已用 Word 导出 PDF：${v.path}（${v.bytes} 字节，生成时间 ${v.mtime}）${note}`;
  }
  const wordErr = grabValue(r.stdout, 'ERR');

  // ② 退一步：用 Edge/Chrome 无头打印成 PDF
  const exe = findBrowserExeSync();
  if (exe) {
    const r2 = await runCommand(exe, ['--headless=new', '--disable-gpu', `--print-to-pdf=${out}`, htmlPath], { timeoutMs: 60000 });
    if (existsSync(out) && statSync(out).size > 800) {
      const v = verifyArtifact(out, { what: 'PDF（浏览器打印）' });
      if (!v.ok) return v.text;
      appendPanelLog(`🧾 生成了 PDF（浏览器打印）：${basename(out)}（${v.bytes} 字节）`);
      return `Word 用不了（${wordErr || '没有 Word'}），已改用 Edge/Chrome 无头打印生成 PDF：${v.path}（${v.bytes} 字节，生成时间 ${v.mtime}）${note}`;
    }
  }

  // ③ 都做不到 → 留 HTML，如实说明
  const altHtml = uniquePath(out.replace(/\.pdf$/i, '.html'));   // 🚫 不覆盖既有文件
  try {
    writeFileSync(altHtml, srcHtml, 'utf8');
    const v = verifyArtifact(altHtml, { what: '降级写出的 HTML' });
    if (!v.ok) return `这台机器现在做不成 PDF，而且 ${v.text}`;
    appendPanelLog(`🧾 PDF 做不了，已留 HTML：${basename(altHtml)}（${v.bytes} 字节）`);
    return `失败：PDF 没有生成——这台机器现在做不成 PDF：${wordErr ? `Word 导出失败（${clip(wordErr, 120)}）` : '没装 Word'}，浏览器无头打印也没成功。\n` +
      `我退而求其次把排版好的内容存成了 HTML（这个是确实写出来的）：${v.path}（${v.bytes} 字节，生成时间 ${v.mtime}）\n` +
      `（双击用 Word/WPS/浏览器打开，打印时选"另存为 PDF"就能得到 PDF。装了 Word 或 Edge 之后我重试一次就能直接出 PDF。）`;
  } catch (e) {
    return `失败：文件没有生成（做 PDF 出错：${e.message}）`;
  }
}

// ---------- 打印（打印机清单 / 打印文件）----------
// 下面每一条都是 2026-09-25 在这台机器上**实测**出来的（不是照抄文档）：
// ① Get-Printer / Get-CimInstance Win32_Printer 在本机一律「拒绝访问」，所以打印机清单与默认打印机
//    只能读注册表：HKLM\SYSTEM\CurrentControlSet\Control\Print\Printers（一台一个子键）+
//    HKCU\Software\Microsoft\Windows NT\CurrentVersion\Windows 的 Device 值（形如 "名字,winspool,端口"）。
// ② 本机的 Word.Application / Excel.Application 实际由 WPS Office 12.0 借壳提供（COM 对象 .Path 指向
//    Kingsoft\WPSOFF~1\...）。它认 Documents.Open / Workbooks.Open / PrintOut，但 PowerShell 用 [ref]
//    传参调它的 PrintOut 必报 "Value does not fall within the expected range"；实测改用 cscript 跑
//    VBScript（原生 IDispatch 传参）才通（PrintOut 返回 ERR=0、ActivePrinter 也能设上）——故 COM 打印走 .vbs。
// ③ 系统关联的「打印」动词（Start-Process -Verb Print）**不带打印机参数**：本机 .pdf 的 print 命令是
//    "wps.exe ... /pdf /p %1"、.txt 是 "notepad.exe /p %1"，它们只会打到**默认打印机**。
//    所以只有目标本来就是默认打印机时才拿它兜底；目标不是默认打印机时宁可不打，
//    也绝不悄悄打到错的机器上（那是真要出纸的）。
// ④ Out-Printer -Name 能精确选定打印机（.txt 先用它），但目标是「Microsoft Print to PDF」这类
//    PORTPROMPT: 端口的虚拟打印机时，它会卡在"保存打印输出为"对话框上（实测 90 秒不返回）——
//    所以对这类打印机会在返回值里先提醒一句。
const PRINT_EXTS = ['.docx', '.doc', '.rtf', '.xlsx', '.xls', '.csv', '.pdf', '.txt', '.png', '.jpg', '.jpeg', '.bmp', '.gif'];
const PRINT_WORD_EXTS = ['.docx', '.doc', '.rtf'];
const PRINT_XLS_EXTS = ['.xlsx', '.xls', '.csv'];
const PRINT_IMG_EXTS = ['.png', '.jpg', '.jpeg', '.bmp', '.gif'];
const PRINT_MAX_COPIES = 5;                 // 一次最多 5 份（省纸，也防止被诱导狂打）
const PRINT_TIMEOUT_MS = 120000;
const VIRTUAL_PORT_RE = /^(PORTPROMPT:|SHRFAX:|FILE:|Kingsoft\s*Virtual)/i;
const VIRTUAL_NAME_RE = /(print\s*to\s*pdf|xps\s*document\s*writer|导出为\s*pdf|fax)/i;

const samePrinterName = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/**
 * 读注册表拿打印机清单 + 默认打印机。
 * 本机 Get-Printer 返回「拒绝访问」（CIM 权限），所以这里不碰它。
 * 返回 { ok, default, printers:[{name,driver,port,isDefault,isVirtual}], error }
 */
async function readPrinterRegistry() {
  ensureDir(TMP);
  const jsonFile = join(TMP, `printers-${Date.now()}.json`);
  const script = `
$json = '${psEscape(jsonFile)}'
$def = ''
try {
  $dev = (Get-ItemProperty -LiteralPath 'HKCU:\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Windows' -ErrorAction Stop).Device
  if ($dev) { $def = ([string]$dev -split ',')[0].Trim() }
} catch {}
$list = @()
try {
  foreach ($k in (Get-ChildItem -LiteralPath 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Print\\Printers' -ErrorAction Stop)) {
    $p = Get-ItemProperty -LiteralPath $k.PSPath -ErrorAction SilentlyContinue
    $list += [pscustomobject]@{
      name   = [string]$k.PSChildName
      driver = [string]$p.'Printer Driver'
      port   = [string]$p.Port
    }
  }
} catch {
  Set-Content -LiteralPath '${psEscape(ERRLOG)}' -Value ('PRINTERS: ' + $_.Exception.Message) -Encoding UTF8
}
$obj = [pscustomobject]@{ default = $def; printers = @($list) }
[System.IO.File]::WriteAllText($json, ($obj | ConvertTo-Json -Depth 4 -Compress), (New-Object System.Text.UTF8Encoding($false)))
Write-Output ('COUNT=' + @($list).Count)
`;
  const r = await runPwshFile('printers', script, { timeoutMs: 45000 });
  let obj = null;
  try { obj = JSON.parse(readFileSync(jsonFile, 'utf8').replace(/^\uFEFF/, '')); } catch { obj = null; }
  try { unlinkSync(jsonFile); } catch { /* ignore */ }
  if (!obj || !obj.printers) {
    return { ok: false, error: clip(`${readErrLog()} ${r.stderr}`, 200).trim() || '读打印机注册表失败', default: '', printers: [] };
  }
  let raw = obj.printers;
  if (!Array.isArray(raw)) raw = [raw];      // ConvertTo-Json 只有一台时会退化成对象
  const def = String(obj.default || '').trim();
  const printers = raw
    .filter((p) => p && p.name)
    .map((p) => {
      const name = String(p.name).trim();
      const port = String(p.port || '').trim();
      const driver = String(p.driver || '').trim();
      return {
        name, port, driver,
        isDefault: !!def && samePrinterName(name, def),
        isVirtual: VIRTUAL_PORT_RE.test(port) || VIRTUAL_NAME_RE.test(name),
      };
    });
  return { ok: true, default: def, printers, error: '' };
}

/**
 * 🖨 2026-09-26 事故：爸爸让打那篇演讲稿，她说"提交成功、ERR=0"，纸一张没出来。
 *   查出来是**默认打印机「Brother DCP-T425W Printer (副本 1)」这个打印队列是坏的**：
 *   Out-Printer 直接报 "The specified printer has been deleted"，而 Word/WPS COM 兜底时
 *   照样回 ERR=0（假成功）→ 任务石沉大海。
 * 所以这里记一本"坏队列"账：一旦观察到"队列坏了"的报错，就把它记下来，
 * 之后①优先用**同型号的兄弟条目**（如 副本 2），②绝不再对坏队列报"已提交成功"。
 */
const badPrintQueues = new Map();   // name(小写) → 原因
export function noteBadPrintQueue(name, why) {
  const k = String(name || '').trim().toLowerCase();
  if (!k) return;
  if (!badPrintQueues.has(k)) badPrintQueues.set(k, String(why || '').slice(0, 120));
}
export function badPrintQueueList() { return [...badPrintQueues.entries()].map(([n, w]) => `${n}（${w}）`); }
export function clearBadPrintQueues() { badPrintQueues.clear(); }
const isBadQueueErr = (s) => /has been deleted|StartDocPrinter|打印機.*已刪除|打印机.*已删除|句柄无效|invalid handle/i.test(String(s || ''));
/** 同型号的"兄弟"条目（同名驱动、非虚拟、不是它自己）——坏掉那台的替补 */
function siblingPrinters(info, hit) {
  const drv = String((hit && hit.driver) || '').trim().toLowerCase();
  if (!drv) return [];
  return info.printers.filter((p) => !p.isVirtual && p.name !== hit.name && String(p.driver || '').trim().toLowerCase() === drv);
}

/** 工具 list_printers：打印机列表 + 默认打印机（默认值从 HKCU Device 读） */export async function listPrinters() {
  const info = await readPrinterRegistry();
  if (!info.ok) {
    return `没读到打印机：${info.error}\n（本机 Get-Printer 被拒绝访问，我是读注册表 HKLM\\SYSTEM\\CurrentControlSet\\Control\\Print\\Printers 取的，这条路也失败就说明注册表也读不到。）`;
  }
  if (!info.printers.length) return '注册表里一台打印机都没有（HKLM\\SYSTEM\\CurrentControlSet\\Control\\Print\\Printers 是空的）。';
  const lines = info.printers.map((p, i) => {
    const tags = [];
    if (p.isDefault) tags.push('★默认');
    if (p.isVirtual) tags.push('虚拟/不出纸');
    return `${i + 1}. ${p.name}${tags.length ? `　[${tags.join('，')}]` : ''}\n     驱动：${p.driver || '未知'}　端口：${p.port || '未知'}`;
  });
  const defLine = info.default
    ? `默认打印机：${info.default}${info.printers.some((p) => p.isDefault) ? '' : '（注册表里有这个名字，但打印机列表里没有它——可能是已经卸载了）'}`
    : '默认打印机：读不到（HKCU Device 值是空的）——打印时必须显式告诉我要用哪一台';
  const safe = info.printers.find((p) => !p.isVirtual);
  return `本机打印机（共 ${info.printers.length} 台，读的是注册表）：\n${defLine}\n${lines.join('\n')}` +
    `\n说明：带「虚拟/不出纸」的是虚拟打印机（PDF/XPS/Fax），打过去不会真的出纸，通常会弹"保存打印输出为"对话框或存成文件。` +
    (safe ? `\n要真出纸就用实体机：${safe.name}。` : '\n⚠ 这台机器上没有看到实体打印机。');
}

/** 生成一个只够打印用的 .vbs（cscript 跑；COM 打印全部走这里，原因见本节开头 ②） */
async function runVbs(tag, body, { timeoutMs = PRINT_TIMEOUT_MS } = {}) {
  ensureDir(TMP);
  const file = join(TMP, `print-${tag}-${Date.now()}.vbs`);
  // cscript 读 .vbs 默认按 ANSI 解，脚本里的中文（打印机名、路径）会乱 → 写成 UTF-16LE 带 BOM
  const buf = Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(body, 'utf16le')]);
  try { writeFileSync(file, buf); } catch (e) { return { ok: false, code: -1, stdout: '', stderr: `写脚本失败：${e.message}`, ms: 0 }; }
  // ⚠ 别加 //B（批处理模式）：实测它会**把 WScript.Echo 的输出全吞掉**，
  //   于是所有 KEY=值 的标记都没了，只能误判成"脚本没跑完"。这里只要 //nologo。
  const r = await runCommand('cscript.exe', ['//nologo', file], { timeoutMs });
  // 排查用：CYBER_AVATAR_KEEP_PRINT_VBS=1 时把脚本留在 data/tmp 里别删（和 lastScript 一个道理）
  if (process.env.CYBER_AVATAR_KEEP_PRINT_VBS === '1') r.script = file;
  else { try { unlinkSync(file); } catch { /* ignore */ } }
  return r;
}

const vbsStr = (s) => String(s ?? '').replace(/"/g, '""');
const vbsNum = (n) => String(Number(n) || 0);
/** 从 VBS 输出里取 KEY=值 */
const vbsVal = (out, key) => grabValue(out, key);

/** 组装"打开/新建文档 → 打印"的 VBS（Word/Excel 两条腿共用的骨架） */
function buildPrintVbs({ app, file, printer, copies, from, to, image = false, kind = 'word' }) {
  const head = `On Error Resume Next
Dim appObj, docObj
Set appObj = CreateObject("${app}")
If Err.Number <> 0 Then
  WScript.Echo "NOCOM=" & Err.Number & " " & Err.Description
  WScript.Quit 0
End If
appObj.Visible = False
appObj.DisplayAlerts = 0
appObj.ActivePrinter = "${vbsStr(printer)}"
WScript.Echo "ACTIVEPRINTER=" & appObj.ActivePrinter
If Err.Number <> 0 Then
  WScript.Echo "SETPRINTER_ERR=" & Err.Number & " " & Err.Description
End If
If InStr(LCase(appObj.ActivePrinter), LCase("${vbsStr(printer)}")) = 0 Then
  WScript.Echo "PRINTERNOTSET=1"
  appObj.Quit
  WScript.Quit 0
End If
`;
  if (kind === 'excel') {
    // Excel 的 PrintOut(From, To, Copies, Preview, ActivePrinter, PrintToFile, Collate)：
    // From/To 是**页码**，不指定页码范围时必须整段留空（给 0 会被 Excel 判成非法页）
    const range = Number(from) > 0 && Number(to) > 0 ? `${vbsNum(from)}, ${vbsNum(to)}, ` : ', , ';
    return `${head}Set docObj = appObj.Workbooks.Open("${vbsStr(file)}")
If Err.Number <> 0 Then
  WScript.Echo "OPENFAIL=" & Err.Number & " " & Err.Description
  appObj.Quit
  WScript.Quit 0
End If
docObj.PrintOut ${range}${vbsNum(copies)}, False, "${vbsStr(printer)}", False, True
WScript.Echo "PRINTERR=" & Err.Number & " " & Err.Description
docObj.Close False
appObj.Quit
WScript.Echo "DONE=1"
`;
  }
  const openPart = image
    ? `Set docObj = appObj.Documents.Add()
If Err.Number <> 0 Then
  WScript.Echo "OPENFAIL=" & Err.Number & " " & Err.Description
  appObj.Quit
  WScript.Quit 0
End If
docObj.PageSetup.Orientation = 1
docObj.InlineShapes.AddPicture "${vbsStr(file)}", False, True
WScript.Echo "SHAPES=" & docObj.InlineShapes.Count
If Err.Number <> 0 Then
  WScript.Echo "PICFAIL=" & Err.Number & " " & Err.Description
  docObj.Close 0
  appObj.Quit
  WScript.Quit 0
End If
If docObj.InlineShapes.Count > 0 Then
  docObj.InlineShapes(1).LockAspectRatio = True
  docObj.InlineShapes(1).Width = docObj.PageSetup.PageWidth - docObj.PageSetup.LeftMargin - docObj.PageSetup.RightMargin
End If
`
    : `Set docObj = appObj.Documents.Open("${vbsStr(file)}", False, True)
If Err.Number <> 0 Then
  WScript.Echo "OPENFAIL=" & Err.Number & " " & Err.Description
  appObj.Quit
  WScript.Quit 0
End If
`;
  return `${head}${openPart}WScript.Echo "PAGES=" & docObj.ComputeStatistics(2)
docObj.PrintOut , , , "", ${vbsNum(from)}, ${vbsNum(to)}, 0, ${vbsNum(copies)}, "", 0, False, True
WScript.Echo "PRINTERR=" & Err.Number & " " & Err.Description
docObj.Close 0
appObj.Quit
WScript.Echo "DONE=1"
`;
}

/** 解析页码范围："1-2" / "3" → { from, to }；空 = 全部页 */
function parsePrintPages(input) {
  const s = String(input ?? '').trim();
  if (!s) return { ok: true, from: 0, to: 0, text: '' };
  const m = s.match(/^(\d{1,4})(?:\s*[-–—~至到]\s*(\d{1,4}))?$/);
  if (!m) return { ok: false, error: `页码范围「${s}」我看不懂（只认 "1-2" 或 "3" 这种写法）` };
  let from = Number(m[1]);
  let to = m[2] ? Number(m[2]) : from;
  if (from < 1 || to < 1) return { ok: false, error: `页码要从 1 开始，「${s}」不对` };
  if (to < from) { const t = from; from = to; to = t; }
  return { ok: true, from, to, text: from === to ? `第 ${from} 页` : `第 ${from}-${to} 页` };
}

/** 系统关联的"打印"命令（当证据用：它带不带打印机参数，决定能不能选机器） */
async function assocPrintCommands(abs) {
  const ext = extname(abs).toLowerCase();
  const script = `
$ext = '${psEscape(ext)}'
$ProgId = ''
$UserChoice = ''
try { $UserChoice = (Get-ItemProperty -LiteralPath ('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\' + $ext + '\\UserChoice') -ErrorAction Stop).ProgId } catch {}
try { $ProgId = (Get-Item -LiteralPath ('Registry::HKEY_CLASSES_ROOT\\' + $ext) -ErrorAction Stop).GetValue('') } catch {}
$printCmd = ''
$printToCmd = ''
foreach ($id in @($UserChoice, $ProgId)) {
  if (-not $id) { continue }
  if (-not $printCmd) { try { $printCmd = (Get-Item -LiteralPath ('Registry::HKEY_CLASSES_ROOT\\' + $id + '\\shell\\print\\command') -ErrorAction Stop).GetValue('') } catch {} }
  if (-not $printToCmd) { try { $printToCmd = (Get-Item -LiteralPath ('Registry::HKEY_CLASSES_ROOT\\' + $id + '\\shell\\printto\\command') -ErrorAction Stop).GetValue('') } catch {} }
}
Write-Output ('USERCHOICE=' + $UserChoice)
Write-Output ('PROGID=' + $ProgId)
Write-Output ('PRINTCMD=' + $printCmd)
Write-Output ('PRINTTOCMD=' + $printToCmd)
`;
  const r = await runPwshFile('assoc', script, { timeoutMs: 30000 });
  return {
    progId: vbsVal(r.stdout, 'PROGID'),
    userChoice: vbsVal(r.stdout, 'USERCHOICE'),
    printCmd: vbsVal(r.stdout, 'PRINTCMD'),
    printToCmd: vbsVal(r.stdout, 'PRINTTOCMD'),
  };
}

/** 兜底：让系统关联程序去打印（Start-Process -Verb Print）——只会打到默认打印机 */
async function printViaShellVerb(abs) {
  const script = `
try {
  # 🪟 -WindowStyle Hidden：打印动词会拉起关联程序（Edge/看图/PDF 阅读器），不让它抢焦点、弹窗口
  Start-Process -FilePath '${psEscape(abs)}' -Verb Print -WindowStyle Hidden -ErrorAction Stop
  Write-Output 'LAUNCHED=1'
} catch {
  Write-Output ('VERBERR=' + $_.Exception.Message)
}
`;
  return runPwshFile('printverb', script, { timeoutMs: 60000 });
}

/** 把一段 PowerShell/命令输出收拾成人看的"证据"（带上退出码和耗时，别只看输出） */
function printEvidence(r) {
  if (typeof r === 'string') return clip(r.trim(), 500) || '（没有输出）';
  const out = clip([r.stdout, r.stderr].filter(Boolean).join('\n').trim(), 500);
  return `${out || '（命令没有输出）'}　[退出码 ${r.code}，耗时 ${r.ms} 毫秒]`;
}

/**
 * 工具 print_file：把本机文件打到指定/默认打印机。
 * · 权限闸门和 qq_send_file 共用（pc.ensureSendablePath）：只许项目目录 / 桌面 / 文档目录里的文件
 * · 两段式：没带 confirm:true 时**只回确认提示，绝不提交打印任务**
 */
export async function printFile({ path: rawPath = '', printer = '', copies = 1, pages = '', confirm = false } = {}) {
  // ① 权限闸门（复用发文件那套：项目目录 / 桌面 / 文档目录，配置与密钥类额外拦）
  const gate = ensureSendablePath(rawPath);
  if (!gate.ok) return `没打印：${gate.error}`;
  const abs = gate.path;
  const ext = extname(abs).toLowerCase();
  if (!PRINT_EXTS.includes(ext)) {
    return `没打印：「${basename(abs)}」是 ${ext || '没有后缀'} 文件，我只会打这几种：.docx/.doc/.rtf、.xlsx/.xls/.csv、.pdf、.txt 和图片（.png/.jpg/.jpeg/.bmp/.gif）。` +
      `要打的格式不在里面的话，先让我用 write_docx / make_pdf 转一份再打。`;
  }
  // ② 份数（1-5）与页码范围
  let n = Math.round(Number(copies) || 1);
  let copyNote = '';
  if (n < 1) n = 1;
  if (n > PRINT_MAX_COPIES) {
    copyNote = `（你要 ${n} 份，超过单次上限 ${PRINT_MAX_COPIES} 份，我按 ${PRINT_MAX_COPIES} 份打）`;
    n = PRINT_MAX_COPIES;
  }
  const pg = parsePrintPages(pages);
  if (!pg.ok) return `没打印：${pg.error}`;
  // ③ 目标打印机（不给就用系统默认；config.pc.default_printer 可以"钉死"一台，绕开系统默认）
  const info = await readPrinterRegistry();
  if (!info.ok) return `没打印：读不到打印机列表（${info.error}）`;
  const asked = String(printer || '').trim();
  let pinned = '';
  try { pinned = String((loadConfig().pc || {}).default_printer || '').trim(); } catch { pinned = ''; }
  const pinnedHit = pinned ? info.printers.find((p) => samePrinterName(p.name, pinned)) : null;
  const target = asked || (pinnedHit ? pinnedHit.name : info.default);
  if (!target) {
    return `没打印：你没说用哪台打印机，而系统里读不到默认打印机（HKCU Device 是空的）。现有：${info.printers.map((p) => p.name).join('、') || '（一台都没有）'}`;
  }
  let hit = info.printers.find((p) => samePrinterName(p.name, target));
  if (!hit) {
    return `没打印：本机没有叫「${target}」的打印机（我不猜、也不随便换一台打）。现有打印机：${info.printers.map((p) => p.name).join('、') || '（一台都没有）'}`;
  }
  // 🩹 已知坏队列：默认那台要是被记过账，直接换同型号的兄弟条目（并说明换过）
  let swappedFrom = '';
  if (!asked && badPrintQueues.has(hit.name.toLowerCase())) {
    const sib = siblingPrinters(info, hit)[0];
    if (sib) { swappedFrom = hit.name; hit = sib; }
  }
  // 🩹 爸爸**点名**要打一台已知坏掉的队列 → 直接说清楚，不假装提交（宁可停下也不骗人）
  if (asked && badPrintQueues.has(hit.name.toLowerCase())) {
    const sib = siblingPrinters(info, hit)[0];
    return `没打印：「${hit.name}」这个打印队列是坏的（之前试过：${badPrintQueues.get(hit.name.toLowerCase())}），任务交上去也不出纸。\n` +
      (sib ? `要真打就换这台同型号的：「${sib.name}」（端口 ${sib.port || '未知'}）——跟我说"用 ${sib.name} 打"就行。` : '本机没有同型号的替补打印机，得先去"设备和打印机"把队列修好/重装驱动。');
  }
  const isDefault = hit.isDefault;
  const virtualWarn = hit.isVirtual
    ? `\n⚠ 「${hit.name}」是虚拟打印机（端口 ${hit.port || '未知'}）：它不会真的出纸，而是可能弹一个"保存打印输出为"的对话框等你自己取名字；我这边点不了那个框，所以有可能会卡到超时。`
    : '';
  // ④ 路线：Word/Excel 文档与图片 → COM（能精确选打印机）；.txt 先 Out-Printer；.pdf 走系统关联
  const routeOf = () => {
    if (PRINT_WORD_EXTS.includes(ext)) return 'Word/WPS COM（Documents.Open + ActivePrinter + PrintOut）';
    if (PRINT_XLS_EXTS.includes(ext)) return 'Excel/WPS COM（Workbooks.Open + ActivePrinter + PrintOut）';
    if (PRINT_IMG_EXTS.includes(ext)) return 'Word/WPS COM（新建文档插入图片 + ActivePrinter + PrintOut）';
    if (ext === '.pdf') return '系统关联的"打印"动词（Start-Process -Verb Print）';
    return 'Out-Printer -Name';
  };
  // ⑤ .pdf 的打印机选择：系统关联的打印命令不带打印机参数，只会打到默认打印机。
  //    目标不是默认打印机时**提前拒绝**（在确认之前），免得确认完才发现打不了、更免得打到错机器上。
  const isPdf = ext === '.pdf';
  if (isPdf && !isDefault) {
    const assoc = await assocPrintCommands(abs);
    return `没打印：「${hit.name}」不是默认打印机，而 .pdf 这条路是交给系统关联程序的，` +
      `它的命令是 ${assoc.printCmd || '(读不到)'} —— 命令里**没有打印机参数**，只会打到默认打印机「${info.default}」。\n` +
      `我不悄悄打到错的机器上（这会真出纸）。要打这份 PDF：① 把默认打印机切成「${hit.name}」` +
      `（设置→蓝牙和其他设备→打印机和扫描仪→选中它→设为默认），或 ② 让我先把它转成 Word/Excel 文档再打` +
      `（那两种我能用 COM 精确指定打印机，也能指定份数和页码）。`;
  }
  // ⑥ 两段式：没有 confirm:true 就只回确认提示，什么都不提交
  if (confirm !== true) {
    return `🖨 打印确认（现在**什么都还没打**，不会出纸）：\n` +
      `· 文件：${abs}（${gate.bytes} 字节）\n` +
      `· 打印机：${hit.name}${isDefault ? '（就是当前默认打印机）' : '（注意：这不是默认打印机）'}${hit.driver ? `　驱动 ${hit.driver}` : ''}\n` +
      `· 份数：${n} 份${pg.text ? `　页码范围：${pg.text}` : '（全部页）'}${copyNote}\n` +
      `· 打算走：${routeOf()}\n` +
      virtualWarn + '\n' +
      `打印是**真的会出纸**的操作，所以我要爸爸确认一次：**确认请带 "confirm":true 再调一次 print_file**（参数照抄，只加 confirm:true）。` +
      `不想打了就别再调这个工具，跟我（或爸爸）说一声就行。`;
  }
  // ⑦ 真提交
  const started = Date.now();
  const extra = [];
  let engine = '';
  let ok = false;
  let detail = '';

  const comRun = async (kind) => {
    const vbs = buildPrintVbs({
      app: kind === 'excel' ? 'Excel.Application' : 'Word.Application',
      file: abs, printer: hit.name, copies: n, from: pg.from, to: pg.to,
      image: kind === 'image', kind,
    });
    const r = await runVbs(kind, vbs, { timeoutMs: PRINT_TIMEOUT_MS });
    const out = `${r.stdout}\n${r.stderr}`;
    if (/NOCOM=/.test(out)) return { ok: false, why: `本机没有可用的 ${kind === 'excel' ? 'Excel/WPS 表格' : 'Word/WPS 文字'}（COM 接口建不出来）：${vbsVal(out, 'NOCOM')}`, raw: out };
    if (/PRINTERNOTSET=1/.test(out)) {
      return { ok: false, why: `打印机没切换成功——我把 ActivePrinter 设成「${hit.name}」，它读回来是「${vbsVal(out, 'ACTIVEPRINTER') || '空'}」，说明这台驱动不认这个名字（我宁可停下也不打到别的机器上）`, raw: out };
    }
    if (/OPENFAIL=/.test(out)) return { ok: false, why: `文档打不开：${vbsVal(out, 'OPENFAIL')}`, raw: out };
    if (/PICFAIL=/.test(out)) return { ok: false, why: `图片插不进打印文档：${vbsVal(out, 'PICFAIL')}`, raw: out };
    const perr = vbsVal(out, 'PRINTERR');
    if (perr && !/^0(\s|$)/.test(perr)) return { ok: false, why: `打印命令报错：${perr}`, raw: out };
    if (!/DONE=1/.test(out)) return { ok: false, why: `打印脚本没跑完（超时/被中断），原始输出：${clip(out, 200)}`, raw: out };
    const pagesSeen = vbsVal(out, 'PAGES');
    return { ok: true, why: `PrintOut 返回 ERR=0${pagesSeen ? `，文档共 ${pagesSeen} 页` : ''}　[cscript 退出码 ${r.code}，耗时 ${r.ms} 毫秒]`, raw: out };
  };

  if (PRINT_WORD_EXTS.includes(ext)) {
    engine = 'Word/WPS COM';
    let r = await comRun('word');
    if (r.ok) { ok = true; detail = r.why; }
    else {
      extra.push(`COM 路子没成：${r.why}`);
      detail = printEvidence(r.raw);
      if (isDefault) {
        const v = await printViaShellVerb(abs);
        engine = '系统关联 print 动词（COM 失败后的兜底）';
        ok = /LAUNCHED=1/.test(v.stdout);
        detail = printEvidence(v);
        if (!ok) extra.push(`兜底的系统打印动词也失败了：${vbsVal(v.stdout, 'VERBERR') || clip(v.stderr, 160)}`);
      } else {
        extra.push(`没有走系统关联兜底：那条路（${(await assocPrintCommands(abs)).printCmd || 'wps.exe /p %1'}）不带打印机参数，只会打到默认打印机，而你要的是「${hit.name}」——我不能悄悄打到错的机器上。`);
      }
    }
  } else if (PRINT_XLS_EXTS.includes(ext)) {
    engine = 'Excel/WPS COM';
    const r = await comRun('excel');
    if (r.ok) { ok = true; detail = r.why; }
    else {
      extra.push(`COM 路子没成：${r.why}`);
      detail = printEvidence(r.raw);
      if (isDefault) {
        const v = await printViaShellVerb(abs);
        engine = '系统关联 print 动词（COM 失败后的兜底）';
        ok = /LAUNCHED=1/.test(v.stdout);
        detail = printEvidence(v);
      } else {
        extra.push(`没走系统关联兜底：那条路只会打到默认打印机，而你要的是「${hit.name}」。`);
      }
    }
  } else if (PRINT_IMG_EXTS.includes(ext)) {
    // 图片：本机的图片"打印"动词其实指向 wps.exe /et（表格），打图片不靠谱 → 先用 Word COM 建一张图文档
    engine = 'Word/WPS COM（图片排进临时文档）';
    const r = await comRun('image');
    if (r.ok) { ok = true; detail = r.why; }
    else {
      extra.push(`COM 路子没成：${r.why}`);
      detail = printEvidence(r.raw);
      if (isDefault) {
        const v = await printViaShellVerb(abs);
        engine = '系统关联 print 动词（COM 失败后的兜底）';
        ok = /LAUNCHED=1/.test(v.stdout);
        detail = printEvidence(v);
      }
    }
  } else if (ext === '.txt') {
    engine = 'Out-Printer -Name';
    // 实测：目标是 PORTPROMPT: 这类"要你起文件名"的虚拟打印机时，Out-Printer 会一直卡在
    // "保存打印输出为"对话框上直到超时（白等 60 秒）→ 这种机器直接用 Word COM，不试 Out-Printer
    const promptPort = /^PORTPROMPT:/i.test(hit.port);
    const script = `
$ErrorActionPreference = 'Stop'
try {
  $i = 0
  while ($i -lt ${n}) {
    Get-Content -LiteralPath '${psEscape(abs)}' | Out-Printer -Name '${psEscape(hit.name)}'
    $i = $i + 1
  }
  Write-Output ('SUBMITTED=' + ${n})
} catch {
  Write-Output ('OUTERR=' + $_.Exception.Message)
}
`;
    const r = promptPort
      ? { ok: false, code: null, stdout: '', stderr: '', ms: 0 }
      : await runPwshFile('printtxt', script, { timeoutMs: 60000 });
    // 光有 SUBMITTED 标记不够：脚本被超时杀掉时退出码非 0，那种"看起来成功"的不算
    ok = !promptPort && new RegExp(`SUBMITTED=${n}`).test(r.stdout) && r.code === 0;
    detail = promptPort ? '（没试 Out-Printer：这台虚拟打印机的端口是 PORTPROMPT:，实测会卡在保存对话框上）' : printEvidence(r);
    // 🩹 队列坏了（"printer has been deleted" / StartDocPrinter 没发出）→ **绝不能**再拿 COM 的
    //    ERR=0 当成功（2026-09-26 事故就是这么"提交成功"却不出纸的）。改成：记黑名单 + 换同型号替补。
    const qErr = vbsVal(r.stdout, 'OUTERR') || '';
    if (!ok && !promptPort && isBadQueueErr(qErr)) {
      noteBadPrintQueue(hit.name, qErr);
      const sib = siblingPrinters(info, hit)[0];
      if (sib) {
        extra.push(`⚠ 「${hit.name}」这个打印队列是坏的（${qErr}）——我不拿 COM 的"成功"糊过去，改打同型号的「${sib.name}」`);
        appendPanelLog(`🖨 ⚠ 「${hit.name}」队列坏了，自动改打「${sib.name}」`);
        const script2 = script.split(psEscape(hit.name)).join(psEscape(sib.name));
        const r2 = await runPwshFile('printtxt2', script2, { timeoutMs: 60000 });
        const ok2 = new RegExp(`SUBMITTED=${n}`).test(r2.stdout) && r2.code === 0;
        if (ok2) {
          engine = `Out-Printer -Name（原定「${hit.name}」队列坏了，改用「${sib.name}」）`;
          ok = true;
          swappedFrom = swappedFrom || hit.name;
          hit = sib;
          detail = printEvidence(r2);
        } else {
          const e2 = vbsVal(r2.stdout, 'OUTERR') || `脚本没跑完（退出码 ${r2.code}）`;
          if (isBadQueueErr(e2)) noteBadPrintQueue(sib.name, e2);
          extra.push(`同型号的「${sib.name}」也没成：${e2}`);
          appendPanelLog(`🖨 ✘ 打印没成：「${hit.name}」和「${sib.name}」都收不下任务`);
        }
      } else {
        extra.push('这台队列坏了，而且本机没有同型号的替补打印机');
      }
    }
    if (!ok && !promptPort && isBadQueueErr(qErr)) {
      // 队列坏了就别再走 COM 兜底（那条路会假成功）
    } else if (!ok) {
      if (promptPort) extra.push('这台打印机端口是 PORTPROMPT:（要你现场起文件名），Out-Printer 走不通，直接用 Word COM 打');
      else extra.push(`Out-Printer 没成：${vbsVal(r.stdout, 'OUTERR') || (r.code === 0 ? '没有提交成功标记' : `脚本没跑完（退出码 ${r.code}，多半是虚拟打印机在等保存对话框，卡到超时）`)}`);
      // 退一步：Word COM 打开 txt 再打（也能精确选打印机）
      const c = await comRun('word');
      if (c.ok) {
        engine = promptPort
          ? 'Word/WPS COM（这台打印机的端口不吃 Out-Printer）'
          : 'Word/WPS COM（Out-Printer 失败后的兜底）';
        ok = true;
        detail = printEvidence(c.raw);
        extra.push('（.txt 的 Out-Printer 不适合这台打印机，我改用 Word COM 打的，这条路也认份数和页码范围）');
      } else {
        extra.push(`Word COM 也没成：${c.why}`);
      }
    }
  } else {
    // .pdf：系统关联的打印动词（本机是 wps.exe /pdf /p，只打默认打印机；非默认的在上面已经拒过）
    engine = '系统关联 print 动词';
    const assoc = await assocPrintCommands(abs);
    const r = await printViaShellVerb(abs);
    ok = /LAUNCHED=1/.test(r.stdout);
    detail = printEvidence(r);
    extra.push(`（PDF 走的是系统关联程序：${assoc.printCmd || '命令读不到'}，它会打到默认打印机「${info.default}」）`);
  }

  const secs = ((Date.now() - started) / 1000).toFixed(1);
  const head = ok
    ? `🖨 已提交打印：${basename(abs)} → 打印机「${hit.name}」`
    : `🖨 没打成：${basename(abs)} → 打印机「${hit.name}」`;
  const lines = [
    head,
    `· 文件：${abs}（${gate.bytes} 字节）`,
    `· 打印机：${hit.name}${isDefault ? '（默认打印机）' : '（非默认）'}${hit.driver ? `　驱动 ${hit.driver}` : ''}${hit.port ? `　端口 ${hit.port}` : ''}`,
    `· 份数：${n} 份${pg.text ? `　页码范围：${pg.text}` : '（全部页）'}${copyNote}`,
    `· 走的路子：${engine}`,
    `· 提交是否成功：${ok ? '成功（命令已返回成功标记）' : '失败'}`,
    `· 证据（命令原话）：${detail}`,
    `· 耗时：${secs} 秒`,
  ];
  if (extra.length) lines.push(`· 说明：${extra.join('\n　　')}`);
  if (!ok) {
    lines.push('（这一步没做成，别当成打过了。常见原因：打印机离线/没开机、没装对应驱动、' +
      '文件类型这台机器打不了、虚拟打印机在等"保存打印输出为"对话框（会卡到超时）。）');
  }
  if (virtualWarn) lines.push(virtualWarn.trim());
  lines.push(ok
    ? '（我只能证明"打印任务提交成功"；纸到底出来没有，要看打印机面板——卡纸/缺墨我这边看不到。）'
    : '');
  if (ok) appendPanelLog(`🖨 打印提交：${basename(abs)} → ${hit.name}（${n} 份${pg.text ? `，${pg.text}` : ''}，${engine}）`);
  return lines.filter((x) => x !== '').join('\n');
}

function findBrowserExeSync() {
  const cands = [
    process.env.EDGE_PATH, process.env.CHROME_PATH,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ];
  for (const p of cands) if (p && existsSync(p)) return p;
  return null;
}

// ---------- 学习助手 ----------
const STUDY_MODES = {
  outline: '提纲：按层级列出结构（大标题 → 小标题 → 要点），逻辑清晰，一眼看懂全貌',
  notes: '笔记：把资料整理成一份能直接背/复习的笔记（关键概念、定义、公式、易错点都留下）',
  exercises: '习题：根据资料出题（含选择/填空/简答），每题都给出参考答案，答案单独放在最后',
  summary: '摘要：用最精炼的话总结核心内容，最后给 3~5 条要点',
  explain: '讲解：把资料讲给一个外行听，用大白话+类比，遇到术语先解释',
};

/** 把一段资料整理成提纲/笔记/习题/摘要，可顺手写进文件 */
export async function studyHelper({ material = '', mode = 'outline', title = '', path = '', extra = '' } = {}) {
  const text = String(material || '').trim();
  if (!text) return '把要整理的那段资料给我（贴文字或者先 read_docx 读出来再传给我）。';
  const m = String(mode || 'outline').toLowerCase();
  const goal = STUDY_MODES[m] || STUDY_MODES.outline;
  const ask =
    `你是一个擅长帮学生整理资料的学习助手。请把下面这份资料整理成「${goal}」。\n` +
    (title ? `主题/学科：${title}\n` : '') +
    (extra ? `额外要求：${extra}\n` : '') +
    `要求：\n1. 只用 Markdown，结构清楚（标题、编号、必要的表格或公式用纯文本写）；\n` +
    `2. 忠于资料本身，不要编造资料里没有的事实；资料没讲清楚的地方标注"（资料未说明）"；\n` +
    `3. 中文输出，别写客套话，直接给整理好的内容。\n\n` +
    `【资料开始】\n${text.slice(0, 12000)}\n【资料结束】`;
  let result;
  try {
    result = await callChat([sys('你是严谨的学习助手，擅长把杂乱资料整理成结构化笔记。'), user(ask)], { maxTokens: 1800, temperature: 0.4 });
  } catch (e) {
    return `整理失败（AI 调用出错）：${e.message}`;
  }
  const body = String(result || '').trim();
  if (!body) return '整理失败：模型没有返回内容。';
  appendPanelLog(`📚 study_helper(${m})：${body.length} 字`);

  let saved = '';
  if (String(path || '').trim()) {
    const target = ensureSafeOutputPath(path, { defaultName: `${title || '学习笔记'}-${m}.md`, defaultDir: join(DOCS, 'study') });
    if (!target.ok) return `${body}\n\n（想存文件但没存成：${target.error}）`;
    let outPath = target.path;
    if (/\.(docx|xlsx|pdf)$/i.test(outPath)) outPath = outPath.replace(/\.(docx|xlsx|pdf)$/i, '.md');
    outPath = uniquePath(outPath);   // 🚫 不覆盖既有文件
    try {
      writeFileSync(outPath, `# ${title || '学习整理'}（${m}）\n生成时间：${new Date().toLocaleString('zh-CN', { hour12: false })}　资料来源：${text.length} 字\n\n${body}\n`, 'utf8');
      const v = verifyArtifact(outPath, { what: '学习整理文件' });
      saved = v.ok ? `\n\n已存到：${v.path}（${v.bytes} 字节，生成时间 ${v.mtime}）` : `\n\n（想存文件但${v.text}）`;
    } catch (e) { saved = `\n\n（存文件失败：${e.message}——文件没有生成）`; }
  }
  return `${body}${saved}`;
}

// ---------- 待办 / 日程 ----------
function loadTodos() {
  try {
    const j = JSON.parse(readFileSync(TODOS_FILE, 'utf8').replace(/^\uFEFF/, ''));
    return { next_id: Number(j.next_id) || 1, items: Array.isArray(j.items) ? j.items : [] };
  } catch { return { next_id: 1, items: [] }; }
}
function saveTodos(db) {
  ensureDir(LIFE);
  writeFileSync(TODOS_FILE, JSON.stringify(db, null, 2), 'utf8');
}

/** 尽量把"明天三点/今晚8点/周五"这类说法解析成时间戳（简单的自然语言时间） */
export function parseDueWhen(input) {
  const raw = String(input || '').trim();
  if (!raw) return { at: 0, text: '' };
  const cn = { 零: 0, 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  // 全角数字 + 中文数字 → 阿拉伯数字
  let s = raw.replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xFEE0))
    .replace(/([零一二两三四五六七八九十])\s*(点|时|:|：)/g, (mm, c) => `${cn[c] ?? ''}${mm.slice(-1)}`)
    .replace(/^([零一二两三四五六七八九十])月/, (mm, c) => `${cn[c]}月`)
    .replace(/([零一二两三四五六七八九十])日/, (mm, c) => `${cn[c]}日`);
  const now = new Date();
  const at = (d, hh, mm) => { const x = new Date(d); x.setHours(hh, mm || 0, 0, 0); return x.getTime(); };
  let m = s.match(/(今天|今晚|明早|明天|后天|大后天|(\d{1,2})\s*月\s*(\d{1,2})\s*[日号])?\s*(早上|上午|中午|下午|晚上|傍晚|凌晨)?\s*(\d{1,2})\s*[:：点]\s*(\d{1,2})?\s*分?/);
  if (m) {
    const base = new Date(now);
    if (m[1] === '明天' || m[1] === '明早') base.setDate(base.getDate() + 1);
    else if (m[1] === '后天') base.setDate(base.getDate() + 2);
    else if (m[1] === '大后天') base.setDate(base.getDate() + 3);
    else if (m[2] && m[3]) base.setMonth(Number(m[2]) - 1, Number(m[3]));
    let hh = Number(m[5]);
    const mm = Number(m[6] || 0);
    const period = m[4] || '';
    if (/下午|晚上|傍晚/.test(period) && hh < 12) hh += 12;
    if (/凌晨/.test(period) && hh === 12) hh = 0;
    let ts = at(base, hh, mm);
    if (ts < Date.now() && !m[1] && !m[2]) ts += 86400000;   // 只说"3点"且已过 → 算明天
    return { at: ts, text: s };
  }
  m = s.match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const h = s.match(/(\d{1,2})\s*[:：点]\s*(\d{1,2})?/);
    return { at: h ? at(d, Number(h[1]) + (/下午|晚上/.test(s) && Number(h[1]) < 12 ? 12 : 0), Number(h[2] || 0)) : at(d, 9, 0), text: s };
  }
  // 相对时间："30分后""2小时后""3天后"
  m = s.match(/(\d+)\s*(分钟|分|小时|时|天|周)\s*(后|以后|之后)/);
  if (m) {
    const n = Number(m[1]);
    const unit = { 分钟: 60000, 分: 60000, 小时: 3600000, 时: 3600000, 天: 86400000, 周: 604800000 }[m[2]];
    return { at: Date.now() + n * unit, text: s };
  }
  if (/^(今天|今晚)$/.test(s)) return { at: at(now, 20, 0), text: s };
  if (/^(明天|明早)$/.test(s)) return { at: at(new Date(now.getTime() + 86400000), 9, 0), text: s };
  return { at: 0, text: s };
}

function renderTodos(db, filter = 'open') {
  const now = Date.now();
  const items = db.items.filter((x) => {
    if (filter === 'all') return true;
    if (filter === 'done') return x.done;
    return !x.done;
  }).sort((a, b) => (a.at || 9e15) - (b.at || 9e15) || a.id - b.id);
  if (!items.length) return filter === 'done' ? '（没有已完成的事项）' : '（待办是空的，可以让我记一条）';
  const fmt = (t) => new Date(t).toLocaleString('zh-CN', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const openCount = db.items.filter((x) => !x.done).length;
  const lines = items.map((x) => {
    const late = !x.done && x.at && x.at < now ? ' ⏰已过期' : '';
    const when = x.at ? `（${fmt(x.at)}${late ? '，已过期' : ''}）` : '（没定时间）';
    return `${x.done ? '✔' : '□'} #${x.id} ${x.text}${when}${x.group ? ` [来源群${x.group}]` : ''}`;
  });
  return `待办共 ${db.items.length} 条（未完成 ${openCount} 条），下面显示 ${items.length} 条：\n${lines.join('\n')}`;
}

/** 待办/日程：记一条、看列表、完成、删掉、改 */
export async function todoAction({ action = 'list', text = '', when = '', id = 0, filter = 'open', group = '' } = {}) {
  const db = loadTodos();
  const act = String(action || 'list').toLowerCase();
  const today = () => new Date().toLocaleDateString('zh-CN');

  if (['add', 'create', '记', '加', '新增'].includes(act)) {
    const t = String(text || '').trim();
    if (!t) return '要记什么？例如：记一下明天三点交作业。';
    const due = parseDueWhen(when || t);
    // 文本里带时间就顺手剥掉当时间（保留原文更安全：只做提示，不删字）
    const item = {
      id: db.next_id++, text: t, at: due.at || 0, when_text: due.text || '',
      done: false, created: Date.now(), created_day: today(), done_at: 0, group: String(group || ''),
    };
    db.items.push(item);
    saveTodos(db);
    appendPanelLog(`📝 记待办 #${item.id}：${t}`);
    const whenMsg = item.at ? `，到期时间 ${new Date(item.at).toLocaleString('zh-CN', { hour12: false })}` : '（没识别出时间，要定时就说"明天三点"这种）';
    return `记好了：#${item.id}「${t}」${whenMsg}\n当前未完成 ${db.items.filter((x) => !x.done).length} 条。`;
  }

  if (['list', 'ls', '查', '看', '列表'].includes(act)) return renderTodos(db, String(filter || 'open'));

  if (['done', '完成', '办完', 'finish'].includes(act)) {
    const n = Number(id) || 0;
    const hit = db.items.find((x) => x.id === n) || (!n ? db.items.filter((x) => !x.done).at(-1) : null);
    if (!hit) return `没找到待办 #${id || '(空)'}。发"待办"看看清单。`;
    hit.done = true; hit.done_at = Date.now();
    saveTodos(db);
    return `✔ 完成了 #${hit.id}「${hit.text}」。还剩 ${db.items.filter((x) => !x.done).length} 条未完成。`;
  }

  if (['remove', 'del', 'delete', '删', '删除', '取消'].includes(act)) {
    const n = Number(id) || 0;
    const i = db.items.findIndex((x) => x.id === n);
    if (i < 0) return `没找到待办 #${id || '(空)'}。发"待办"看看清单。`;
    const [gone] = db.items.splice(i, 1);
    saveTodos(db);
    return `🗑 删掉了 #${gone.id}「${gone.text}」。还剩 ${db.items.filter((x) => !x.done).length} 条未完成。`;
  }

  if (['update', 'edit', '改', '修改'].includes(act)) {
    const hit = db.items.find((x) => x.id === Number(id));
    if (!hit) return `没找到待办 #${id || '(空)'}。`;
    if (String(text || '').trim()) hit.text = String(text).trim();
    if (String(when || '').trim()) { const d = parseDueWhen(when); hit.at = d.at || 0; hit.when_text = d.text || ''; }
    saveTodos(db);
    return `改好了：#${hit.id}「${hit.text}」${hit.at ? `到期 ${new Date(hit.at).toLocaleString('zh-CN', { hour12: false })}` : ''}`;
  }

  return `不认识的 action：${action}（可用 add/list/done/remove/update）`;
}

/** 给"今天/明天的安排"这类提问用的一句话总结 */
export function dailyPlan({ path = '', day = 0 } = {}) {
  const db = loadTodos();
  const now = new Date();
  const dayStart = new Date(now); dayStart.setHours(0, 0, 0, 0);
  dayStart.setDate(dayStart.getDate() + (Number(day) || 0));
  const dayEnd = dayStart.getTime() + 86400000;
  const open = db.items.filter((x) => !x.done);
  const todayItems = open.filter((x) => x.at && x.at >= dayStart.getTime() && x.at < dayEnd);
  const overdue = day === 0 ? open.filter((x) => x.at && x.at < dayStart.getTime()) : [];
  const noTime = open.filter((x) => !x.at);
  const fmt = (t) => new Date(t).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
  const dayName = day === 0 ? '今天' : day === 1 ? '明天' : day === 2 ? '后天' : `${dayStart.toLocaleDateString('zh-CN')}`;
  const lines = [`【${dayName}】${dayStart.toLocaleDateString('zh-CN')}（星期${'日一二三四五六'[dayStart.getDay()]}）`];
  if (overdue.length) { lines.push(`⚠ 已经过期没做的（${overdue.length} 条）：`); for (const x of overdue) lines.push(`  · #${x.id} ${x.text}（${new Date(x.at).toLocaleString('zh-CN', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}）`); }
  if (todayItems.length) { lines.push(`${dayName}要做（${todayItems.length} 条）：`); for (const x of todayItems) lines.push(`  · ${fmt(x.at)} #${x.id} ${x.text}`); }
  else lines.push(`${dayName}没有定了时间的待办。`);
  if (noTime.length) { lines.push(`没定时间的（${noTime.length} 条）：${noTime.slice(0, 5).map((x) => `#${x.id} ${x.text}`).join('；')}`); }
  const doneToday = db.items.filter((x) => x.done && x.done_at >= dayStart.getTime() && x.done_at < dayEnd);
  if (doneToday.length) lines.push(`${dayName}已完成 ${doneToday.length} 条 👍`);
  let tail = '';
  if (String(path || '').trim()) {
    const target = ensureSafeOutputPath(path, { defaultName: `日程-${new Date().toISOString().slice(0, 10)}.md`, defaultDir: LIFE });
    if (target.ok) {
      try {
        writeFileSync(target.path, `# 日程 ${now.toLocaleDateString('zh-CN')}\n\n${lines.join('\n')}\n`, 'utf8');
        const v = verifyArtifact(target.path, { what: '日程文件' });
        tail = v.ok ? `\n\n已存到：${v.path}（${v.bytes} 字节，生成时间 ${v.mtime}）${renameNote(target)}` : `\n\n（想存文件但${v.text}）`;
      } catch (e) { tail = `\n\n（存文件失败：${e.message}——文件没有生成）`; }
    } else tail = `\n\n（想存文件但没存成：${target.error}）`;
  }
  return lines.join('\n') + tail;
}

// ============================================================
// 看图（image_recognize）：**只做本地 OCR 认字**；图里没有文字就整张跳过
// ⛔ 2026-09-26 晚：爸爸要求**去掉识图功能、自动绕过所有图片** → config.vision.enabled=false。
//    这套实现整段保留（随时可以改回 true 恢复），但 enabled=false 时：
//      · bot.js 不调 visionAutoRecognize（不取图、不跑 OCR）
//      · agent.js 不挂 image_recognize 工具，execTool 里也有硬拦
//      · withImageContext 一个字的图片信息都不允许进上下文
// ------------------------------------------------------------
// 爸爸 2026-09-26 的决定：他搞不定多模态（不会去配 VL API），所以
//   ① 只保留「本地 OCR 认字」这一条路（vision.mode 默认改成 "ocr"）；
//   ② 图里**没有文字**（OCR 结果去空白后为 0 字）→ 她**不要评论、不要编画面、不要假装看见**，
//      就当没看见这张图：自动触发那条路也**什么都不拼进上下文**，只写一条面板日志，并计入限流。
// 实现要点：
// ① 零 npm 依赖：用 **Windows 自带的 OCR**（WinRT Windows.Media.Ocr，通过 PowerShell 5.1 +
//    AsTask/Await 技巧调用）。本机装了中文 OCR 语言包（zh-Hans-CN），中文能认出来。
//    备选链路：本机 tesseract（有就用）。
// ② 云端视觉 API 的口子**保留但留空**：config.vision 里 base_url + api_key + model 三样配齐才会用
//    （OpenAI 兼容 POST {base_url}/chat/completions）；**没配就只走本地 OCR，绝不报错停摆**。
// ③ 每次返回都带证据：用了哪个引擎、识别到多少字符、耗时、失败原因。
// ④ 群里有人发图 → bot.js 自动调 visionAutoRecognize()：取图 → 识别 → 有文字才把结果挂到
//    evt._imageContext 拼进她的提示词；没文字就跳过（不拼、不猜、不评论）。
//    同一群 auto_min_interval_ms 内最多认 1 张（**无文字的图也照样计入限流**）；同一张图只认 1 次。
// ============================================================

/** vision 配置的默认值（config.json 里没写的键用这里的） */
const VISION_DEFAULTS = {
  enabled: true,
  mode: 'ocr',                  // ocr（默认，只认字）| auto | vl
  base_url: '',                 // 不打算用 VL 就留空
  api_key: '',                  // 不打算用 VL 就留空
  model: '',                    // 不打算用 VL 就留空
  timeout_ms: 60000,            // 视觉模型调用超时
  // ---- 下面是自动触发/本地 OCR 的调参口（爸爸给的 schema 里没写，但限流必须有）----
  auto_trigger: true,           // 群里有人发图时是否自动识别
  auto_min_interval_ms: 30000,  // 同一个群多少毫秒内最多识别 1 张（防刷图拖死）
  // ---- 对外私聊的看图（爸爸 2026-10-11："图片识别再优化一下，对外私聊"）----
  dm_auto: true,                // 放行进来的私聊里，对方发图就自动看一眼（false = 只有明说"看图"才看）
  dm_min_interval_ms: 20000,    // 同一个人多少毫秒内最多识别 1 张（防刷图）
  ocr_lang: 'zh-Hans-CN',       // Windows OCR 语言（没装中文包会自动退到 user profile / en-US）
  ocr_timeout_ms: 30000,
  max_image_bytes: 8388608,     // 单张图上限 8MB（超过就不认，免得被大图拖住）
};

/** 归一化后的 vision 配置 */
export function visionCfg(cfg) {
  const raw = ((cfg || loadConfig()).vision) || {};
  const out = { ...VISION_DEFAULTS };
  for (const [k, def] of Object.entries(VISION_DEFAULTS)) {
    const v = raw[k];
    if (v === undefined || v === null || String(v).trim() === '') continue;
    out[k] = (typeof def === 'number') ? (Number.isFinite(Number(v)) ? Number(v) : def) : v;
  }
  out.enabled = raw.enabled !== false;
  out.auto_trigger = raw.auto_trigger !== false;
  out.dm_auto = raw.dm_auto !== false;
  out.base_url = String(raw.base_url || '').trim().replace(/\/+$/, '');
  out.api_key = String(raw.api_key || '').trim();
  out.model = String(raw.model || '').trim();
  const m = String(raw.mode || VISION_DEFAULTS.mode).toLowerCase();
  out.mode = ['auto', 'ocr', 'vl'].includes(m) ? m : VISION_DEFAULTS.mode;
  return out;
}

/** 视觉模型配全了没有（三样缺一不可） */
export function vlConfigured(v) {
  const c = v || visionCfg();
  return !!(c.base_url && c.api_key && c.model);
}

/**
 * 这一轮到底走哪条路（+为什么）。
 *   mode=ocr  → 只用本地 OCR 认字（**现在的默认值**；哪怕配了视觉模型也不用）
 *   mode=vl   → 想用视觉模型；但**没配全就自动退回 OCR**（不报错）
 *   mode=auto → 配全了用视觉模型，否则本地 OCR
 */
export function visionState(cfg) {
  const v = visionCfg(cfg);
  const ready = vlConfigured(v);
  if (v.mode === 'ocr') {
    return { v, mode: 'ocr', vlConfigured: ready, why: 'mode=ocr（配置里明确要求只用本地 OCR 认字）' };
  }
  if (ready) {
    return { v, mode: 'vl', vlConfigured: true, why: `已配视觉模型 ${v.model}（${v.base_url}）→ 优先让它看画面` };
  }
  const missing = ['base_url', 'api_key', 'model'].filter((k) => !v[k]);
  return {
    v, mode: 'ocr', vlConfigured: false,
    why: `mode=${v.mode} 但视觉模型没配全（缺 ${missing.join('、')}）→ 自动退回本地 OCR 认字`,
  };
}

// ---------- 本地 OCR：Windows 自带引擎（WinRT Windows.Media.Ocr）----------
// ⚠ 为什么写成"脚本落盘 + 结果写 JSON 文件"：PowerShell 5.1 里 WinRT 的 IAsyncOperation
//   必须用 AsTask 反射技巧转成 .NET Task 再 Wait；而中文经 stdout 回传会被 GBK 解坏，
//   所以结果统一用 UTF8（无 BOM）写文件，Node 这边读文件，绕开编码坑。
const OCR_SCRIPT_TEMPLATE = (img, outJson, lang) => `
$img = '${psEscape(img)}'
$outJson = '${psEscape(outJson)}'
$res = [ordered]@{ engine = ''; ok = $false; text = ''; lines = @(); chars = 0; w = 0; h = 0; scaled = $false; error = '' }
$sw = [Diagnostics.Stopwatch]::StartNew()
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $null = [Windows.Media.Ocr.OcrEngine, Windows.Media, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapTransform, Windows.Graphics, ContentType = WindowsRuntime]
  $null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
  $null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]

  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
      $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
    })[0]
  function Await($op, $type) {
    $m = $asTaskGeneric.MakeGenericMethod($type)
    $t = $m.Invoke($null, @($op))
    $t.Wait(-1) | Out-Null
    $t.Result
  }
  function IsCjk([string]$ch) {
    if (-not $ch) { return $false }
    $c = [int][char]$ch
    return (($c -ge 0x3000 -and $c -le 0x303F) -or ($c -ge 0x3400 -and $c -le 0x4DBF) -or ($c -ge 0x4E00 -and $c -le 0x9FFF) -or ($c -ge 0xF900 -and $c -le 0xFAFF) -or ($c -ge 0xFF00 -and $c -le 0xFFEF))
  }
  # Windows OCR 会把中文按"一个字一个词"切开（"女儿 是 爸 爸"），这里按边界拼回去：
  # 两边都不是 CJK 才补空格（"12345 HELLO" 里的空格保住），CJK 之间不留空格。
  function JoinWords($words) {
    $sb = New-Object Text.StringBuilder
    $prev = ''
    foreach ($w in $words) {
      $t = [string]$w.Text
      if ($t -eq '') { continue }
      if ($sb.Length -gt 0) {
        $lastCh = $prev.Substring($prev.Length - 1, 1)
        $firstCh = $t.Substring(0, 1)
        if (-not (IsCjk $lastCh) -and -not (IsCjk $firstCh)) { [void]$sb.Append(' ') }
      }
      [void]$sb.Append($t)
      $prev = $t
    }
    return $sb.ToString()
  }

  $engine = $null
  foreach ($tag in @('${psEscape(lang)}', 'zh-Hans-CN', 'en-US')) {
    if ($engine) { break }
    if (-not $tag) { continue }
    try { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage((New-Object Windows.Globalization.Language $tag)) } catch { $engine = $null }
  }
  if (-not $engine) { try { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() } catch { $engine = $null } }
  if (-not $engine) { throw '本机没有可用的 Windows OCR 引擎（没装 OCR 语言包；装法见 README 的"装中文 OCR 语言包"）' }
  $res.engine = 'windows-ocr/' + $engine.RecognizerLanguage.LanguageTag

  $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($img)) ([Windows.Storage.StorageFile])
  $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $res.w = $decoder.PixelWidth
  $res.h = $decoder.PixelHeight

  # ⚠ PowerShell 5.1 解析不了 GetSoftwareBitmapAsync 的 3 参数重载（BitmapTransform+格式+alpha），
  #   所以这里只用 0 参数重载；超过引擎上限的大图交给 Node 那边先用 System.Drawing 缩小再重试。
  $maxDim = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
  if ($decoder.PixelWidth -gt $maxDim -or $decoder.PixelHeight -gt $maxDim) {
    throw ("图片太大（" + $decoder.PixelWidth + "x" + $decoder.PixelHeight + "），超过 OCR 引擎上限 " + $maxDim + "，需要先缩小")
  }
  $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $ocr = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])

  $outLines = @()
  foreach ($l in $ocr.Lines) { $outLines += (JoinWords $l.Words) }
  $outLines = @($outLines | Where-Object { $_ -ne '' })
  $res.lines = $outLines
  $res.text = ($outLines -join "\`n")
  $res.ok = $true
  try { $stream.Dispose() } catch {}
} catch {
  $res.error = $_.Exception.Message
}
$sw.Stop()
$res.ms = $sw.ElapsedMilliseconds
$res.chars = ($res.text -replace '\\s', '').Length
[IO.File]::WriteAllText($outJson, ($res | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))
Write-Output ('OCR_OK=' + $res.ok)
`;

/**
 * 用 Windows 自带 OCR 认一张图的字。
 * @returns {Promise<{ok:boolean, engine:string, lang:string, text:string, lines:string[], chars:number, ms:number, w:number, h:number, error:string}>}
 */
export async function windowsOcr(imgPath, { lang = '', timeoutMs = 30000 } = {}) {
  ensureDir(TMP);
  const abs = resolve(String(imgPath || ''));
  const t0 = Date.now();
  if (!existsSync(abs)) {
    return { ok: false, engine: 'windows-ocr', lang: '', text: '', lines: [], chars: 0, ms: 0, w: 0, h: 0, error: `没有这个文件：${abs}` };
  }
  const outJson = join(TMP, `ocr-${Date.now()}-${Math.floor(Math.random() * 10000)}.json`);
  try { if (existsSync(outJson)) unlinkSync(outJson); } catch { /* ignore */ }
  const script = OCR_SCRIPT_TEMPLATE(abs, outJson, String(lang || ''));
  const r = await runPwshFile('ocr', script, { timeoutMs: Math.max(5000, Number(timeoutMs) || 30000) });
  let j = null;
  try { j = JSON.parse(readFileSync(outJson, 'utf8').replace(/^\uFEFF/, '')); } catch { /* 下面按失败处理 */ }
  try { if (existsSync(outJson)) unlinkSync(outJson); } catch { /* ignore */ }
  const ms = j && Number.isFinite(Number(j.ms)) ? Number(j.ms) : (Date.now() - t0);
  if (!j) {
    return {
      ok: false, engine: 'windows-ocr', lang: '', text: '', lines: [], chars: 0, ms, w: 0, h: 0,
      error: `OCR 脚本没有产出结果（退出码 ${r.code}）：${clip(r.stderr || r.stdout || '没有任何输出', 400)}`,
    };
  }
  const engine = String(j.engine || 'windows-ocr');
  return {
    ok: j.ok === true,
    engine,
    lang: engine.includes('/') ? engine.split('/').slice(1).join('/') : '',
    text: String(j.text || ''),
    lines: Array.isArray(j.lines) ? j.lines.map((x) => String(x)) : (j.lines ? [String(j.lines)] : []),
    chars: Number(j.chars) || 0,
    ms, w: Number(j.w) || 0, h: Number(j.h) || 0,
    scaled: j.scaled === true,
    error: String(j.error || ''),
  };
}

/** 本机有没有 tesseract（备选引擎，装了就用；没装就返回空） */
let tesseractPathCache;
export async function findTesseract() {
  if (tesseractPathCache !== undefined) return tesseractPathCache;
  tesseractPathCache = '';
  try {
    const r = await runCommand('where.exe', ['tesseract'], { timeoutMs: 10000 });
    const first = String(r.stdout || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
    if (r.ok && first && existsSync(first)) tesseractPathCache = first;
  } catch { /* 没有就没有 */ }
  return tesseractPathCache;
}

/** 用 tesseract 认字（备选链路；只有本机装了才走得到） */
export async function tesseractOcr(imgPath, { lang = '', timeoutMs = 60000 } = {}) {
  const exe = await findTesseract();
  if (!exe) return { ok: false, engine: 'tesseract', lang: '', text: '', lines: [], chars: 0, ms: 0, error: '本机没装 tesseract（where tesseract 找不到）' };
  const abs = resolve(String(imgPath || ''));
  const t0 = Date.now();
  const langs = String(lang || '').trim() || 'chi_sim+eng';
  // stdout 走临时文件（不用管道），-l 指定语言
  const r = await runCommand(exe, [abs, 'stdout', '-l', langs], { timeoutMs });
  const text = String(r.stdout || '').replace(/\r/g, '').trim();
  const ms = Date.now() - t0;
  if (!r.ok && !text) {
    return { ok: false, engine: `tesseract(${langs})`, lang: langs, text: '', lines: [], chars: 0, ms, error: `tesseract 退出码 ${r.code}：${clip(r.stderr, 300)}` };
  }
  return { ok: true, engine: `tesseract(${langs})`, lang: langs, text, lines: text.split('\n').filter(Boolean), chars: text.replace(/\s/g, '').length, ms, error: '' };
}

// ---------- 云端/本地视觉模型（OpenAI 兼容）----------
const UA_BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
const IMG_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.tif': 'image/tiff', '.tiff': 'image/tiff',
};
export function mimeOfImage(p) { return IMG_MIME[extname(String(p || '')).toLowerCase()] || 'image/png'; }

function extFromMime(ct) {
  const c = String(ct || '').toLowerCase();
  if (c.includes('image/png')) return '.png';
  if (c.includes('image/jpeg') || c.includes('image/jpg')) return '.jpg';
  if (c.includes('image/gif')) return '.gif';
  if (c.includes('image/webp')) return '.webp';
  if (c.includes('image/bmp')) return '.bmp';
  return '';
}

function tmpImageName(key, urlOrPath, ext) {
  const h = createHash('sha1').update(String(key || urlOrPath || Date.now())).digest('hex').slice(0, 16);
  return join(TMP, `img-${h}${ext || '.png'}`);
}

/** 把 http(s) 图片下载到 data/tmp（返回本地路径 + 字节数 + content-type） */
export async function fetchImageToTmp(url, { timeoutMs = 25000, maxBytes = 8388608, referer = '' } = {}) {
  ensureDir(TMP);
  const u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) return { ok: false, error: `不是 http(s) 链接：${u.slice(0, 60)}` };
  const headers = { 'User-Agent': UA_BROWSER, Accept: 'image/*,*/*;q=0.8' };
  if (referer) headers.Referer = referer;
  else { try { headers.Referer = new URL(u).origin + '/'; } catch { /* ignore */ } }
  let res;
  try {
    res = await fetch(u, { headers, redirect: 'follow', signal: AbortSignal.timeout(Math.max(3000, timeoutMs)) });
  } catch (e) {
    return { ok: false, error: `下载失败：${e.name === 'TimeoutError' ? `超时（>${timeoutMs}ms）` : e.message}` };
  }
  if (!res.ok) return { ok: false, error: `下载失败：HTTP ${res.status} ${res.statusText || ''}`.trim() };
  let buf;
  try { buf = Buffer.from(await res.arrayBuffer()); } catch (e) { return { ok: false, error: `读取响应体失败：${e.message}` }; }
  if (!buf.length) return { ok: false, error: '下载到的内容是 0 字节' };
  if (buf.length > maxBytes) return { ok: false, error: `图片太大（${buf.length} 字节 > 上限 ${maxBytes} 字节）` };
  const ct = String(res.headers.get('content-type') || '');
  if (ct && !/image\//i.test(ct) && !/octet-stream/i.test(ct)) {
    return { ok: false, error: `这个链接返回的不是图片（content-type: ${ct.slice(0, 60)}）` };
  }
  let ext = extFromMime(ct);
  if (!ext) {
    const m = u.split('?')[0].match(/\.(png|jpe?g|gif|webp|bmp|tiff?)$/i);
    if (m) ext = `.${m[1].toLowerCase().replace('jpeg', 'jpg')}`;
  }
  const file = tmpImageName(u, u, ext || '.png');
  try { writeFileSync(file, buf); } catch (e) { return { ok: false, error: `写临时文件失败：${e.message}` }; }
  return { ok: true, path: file, bytes: buf.length, contentType: ct, via: `网络图片 ${u}` };
}

/** 图片段里的 base64:// 存成临时文件 */
function base64ToTmp(b64, key = '') {
  ensureDir(TMP);
  const raw = String(b64).replace(/^base64:\/\//i, '').replace(/\s/g, '');
  let buf;
  try { buf = Buffer.from(raw, 'base64'); } catch (e) { return { ok: false, error: `base64 解析失败：${e.message}` }; }
  if (!buf.length) return { ok: false, error: 'base64 内容是空的' };
  // 按文件头猜扩展名
  let ext = '.png';
  if (buf[0] === 0xFF && buf[1] === 0xD8) ext = '.jpg';
  else if (buf.slice(0, 3).toString('latin1') === 'GIF') ext = '.gif';
  else if (buf.slice(8, 12).toString('latin1') === 'WEBP') ext = '.webp';
  const file = tmpImageName(key || `b64-${buf.length}`, key, ext);
  try { writeFileSync(file, buf); } catch (e) { return { ok: false, error: `写临时文件失败：${e.message}` }; }
  return { ok: true, path: file, bytes: buf.length, contentType: IMG_MIME[ext] || '', via: 'base64 图片段' };
}

/**
 * 用 System.Drawing 把图统一转成 PNG（Windows OCR 的 WIC 认不了 webp 之类时兜底），
 * maxDim 给了就顺便等比缩小（OCR 引擎有尺寸上限，超了会直接抛错）。
 */
export async function convertImageToPng(src, dst, { maxDim = 0 } = {}) {
  const ps = `
Add-Type -AssemblyName System.Drawing
$img = $null
try {
  $img = [System.Drawing.Image]::FromFile('${psEscape(src)}')
  $w = $img.Width; $h = $img.Height
  $max = ${Number(maxDim) || 0}
  if ($max -gt 0 -and ($w -gt $max -or $h -gt $max)) {
    $s = [Math]::Min($max / $w, $max / $h)
    $w = [int][Math]::Max(1, [Math]::Floor($img.Width * $s))
    $h = [int][Math]::Max(1, [Math]::Floor($img.Height * $s))
  }
  $bmp = New-Object System.Drawing.Bitmap $w, $h
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.DrawImage($img, 0, 0, $w, $h)
  $g.Dispose()
  $bmp.Save('${psEscape(dst)}', [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Output ('CONVERTED=1 ' + $w + 'x' + $h)
} catch { Write-Output ('CONVERT_FAIL=' + $_.Exception.Message) } finally { if ($img) { $img.Dispose() } }
`;
  const r = await runPwsh(ps, { timeoutMs: 30000 });
  if (/CONVERTED=1/.test(r.stdout) && existsSync(dst) && statSync(dst).size > 0) {
    return { ok: true, path: dst, dim: (r.stdout.match(/CONVERTED=1\s+(\d+x\d+)/) || [])[1] || '' };
  }
  return { ok: false, error: `转 PNG 失败：${clip(grabValue(r.stdout, 'CONVERT_FAIL') || r.stderr || r.stdout, 200)}` };
}

/**
 * 让配置好的视觉模型看这张图（OpenAI 兼容接口）。
 * 图片一律读成本地 base64 塞进 data URI —— 本地文件直接读，网络图片先下到 tmp 再读
 * （很多 VL 服务抓不了外链，base64 最稳）。
 */
export async function vlDescribeImage(imgPath, { question = '', v = null, cfg = null, gid = '' } = {}) {
  const c = v || visionCfg(cfg);
  const t0 = Date.now();
  const abs = resolve(String(imgPath || ''));
  if (!vlConfigured(c)) {
    return { ok: false, engine: 'vl', ms: 0, error: `视觉模型没配全（缺 ${['base_url', 'api_key', 'model'].filter((k) => !c[k]).join('、')}）` };
  }
  if (!existsSync(abs)) return { ok: false, engine: 'vl', ms: 0, error: `没有这个文件：${abs}` };
  let b64;
  try { b64 = readFileSync(abs).toString('base64'); } catch (e) { return { ok: false, engine: 'vl', ms: 0, error: `读图片失败：${e.message}` }; }
  const mime = mimeOfImage(abs);
  const endpoint = /\/chat\/completions$/i.test(c.base_url) ? c.base_url : `${c.base_url}/chat/completions`;
  const ask = String(question || '').trim() ||
    '请用中文看这张图：① 先把图里所有可见的文字**原样照抄**出来（没有文字就说"图里没有文字"）；' +
    '② 再用一两句说清画面内容（有什么人/物/场景、颜色、大致布局）。看不清的地方就说看不清，**不要编**。';
  const body = JSON.stringify({
    model: c.model,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: ask },
        { type: 'image_url', image_url: { url: `data:${mime};base64,${b64}` } },
      ],
    }],
    max_tokens: 800,
    temperature: 0.2,
    stream: false,
  });
  let res;
  try {
    res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.api_key}`, 'User-Agent': UA_BROWSER },
      body,
      signal: AbortSignal.timeout(Math.max(5000, Number(c.timeout_ms) || 60000)),
    });
  } catch (e) {
    const ms = Date.now() - t0;
    return { ok: false, engine: `vl(${c.model})`, ms, error: `请求 ${endpoint} 失败：${e.name === 'TimeoutError' ? `超时（>${c.timeout_ms}ms）` : e.message}` };
  }
  const ms = Date.now() - t0;
  const txt = await res.text().catch(() => '');
  if (!res.ok) {
    return { ok: false, engine: `vl(${c.model})`, ms, error: `${endpoint} 返回 HTTP ${res.status}：${clip(txt, 300)}` };
  }
  let j = null;
  try { j = JSON.parse(txt); } catch { /* 有些本地服务会返回非 JSON */ }
  // 🧾 2026-10-15 00:00 爸爸让补的：**看图也要记账**。
  //   以前这条路只写信道不写账本 → data/dev/token_usage.jsonl 里完全看不见图片花销，
  //   "看图到底花了多少"永远答不上来（而它每看一张就是一次带 base64 图片的完整请求，不便宜）。
  try {
    recordUsage({
      model: c.model || 'vision',
      gid: String(gid || ''),
      label: 'vision',
      where: 'pc_tools.vlDescribeImage',
      usage: j && j.usage,
    });
  } catch { /* 记账失败绝不影响识图本身 */ }
  const content = j?.choices?.[0]?.message?.content;
  const out = typeof content === 'string' ? content.trim()
    : (Array.isArray(content) ? content.map((x) => (typeof x === 'string' ? x : (x?.text || ''))).join('').trim() : '');
  if (!out) {
    return { ok: false, engine: `vl(${c.model})`, ms, error: `接口有响应但没有内容（原返回前 200 字：${clip(txt, 200)}）` };
  }
  return { ok: true, engine: `vl(${c.model})`, ms, text: out, endpoint, error: '' };
}

/** 人类可读的文件大小 */
function fmtBytes(n) {
  const b = Number(n) || 0;
  return b >= 1048576 ? `${(b / 1048576).toFixed(2)}MB` : `${Math.round(b / 1024)}KB`;
}

/**
 * 看图工具（工具名 image_recognize）。path / url 二选一，可选 question。
 * 返回带证据的中文文本：引擎、字符数、耗时、失败原因。
 *
 * 真正的实现在 imageRecognizeResult()：它除了文本还给一份结构化结果
 * （ok / chars / noText）——自动触发那条路要靠 noText 判断"图里有没有文字"，
 * 没有文字就当没看见这张图（什么都不拼进上下文）。这里只是取其中的文本。
 */
export async function imageRecognize(args = {}) {
  const r = await imageRecognizeResult(args);
  return r.text;
}

/**
 * 看图的结构化版本。返回
 *   { ok, text, chars, noText, engine, failure }
 *   ok      —— 这次识别跑通了没有（图片没拿到 / 图片不存在 → false）
 *   chars   —— 认出来的**非空白字符**个数（去空格/换行之后数的）
 *   noText  —— OCR 跑通了但**一个字都没认出来**（图里没有文字）→ 调用方当没看见这张图
 *   failure —— 属于"失败了"（取图失败/识图失败），跟"图里没文字"是两回事
 */
export async function imageRecognizeResult({ path: rawPath = '', url = '', question = '', cfg: cfgIn = null, gid = '' } = {}) {
  const cfg = cfgIn || loadConfig();
  const t0 = Date.now();
  const v = visionCfg(cfg);
  // 失败一律走这个：文本照旧（以"失败："开头），结构化信息标 failure
  const bail = (text) => ({ ok: false, text, chars: 0, noText: false, engine: '', failure: true });
  if (!v.enabled) return bail('看图功能被主人关掉了（vision.enabled=false）。要用就让主人把 vision.enabled 改成 true。');

  const p = String(rawPath || '').trim();
  const u = String(url || '').trim();
  if (!p && !u) return bail('要识别哪张图？给我 path（本地绝对路径）或 url（http/https 图片地址），二选一。');

  const st = visionState(cfg);
  const ev = [];              // 证据行
  const lines = [];           // 正文

  // ---- 取图 ----
  let abs = '';
  let srcNote = '';
  if (u && !p) {
    if (!/^https?:\/\//i.test(u)) return bail(`失败：url 参数只认 http/https 地址，给的是「${u.slice(0, 60)}」。要识别本地文件请改用 path。`);
    const got = await fetchImageToTmp(u, { timeoutMs: 25000, maxBytes: v.max_image_bytes });
    if (!got.ok) {
      return bail(`失败：图片没拿到（${u}）——${got.error}\n` +
        `（这一步是"把网络图片下到本地"失败了，不是识别失败；换个能直接访问的图片地址，或者先把图存到本地再用 path 调一次。）`);
    }
    abs = got.path;
    srcNote = `网络图片 ${u}（已下到 ${abs}）`;
  } else {
    abs = resolve(p);
    if (!existsSync(abs)) {
      return bail(`失败：没有这个文件 —— ${abs}\n` +
        `（path 要写本机绝对路径，例如 C:\\Users\\<user>\\Desktop\\图.png；如果图在网上，就改用 url 参数。）`);
    }
    const evv = artifactEvidence(abs);
    if (!evv.ok) return bail(`失败：${abs} 不是文件（${evv.error}）`);
    if (evv.bytes > v.max_image_bytes) return bail(`失败：图片太大（${fmtBytes(evv.bytes)} > 上限 ${fmtBytes(v.max_image_bytes)}），我不认这么大的图。`);
    srcNote = `本地文件 ${abs}`;
  }

  const evInfo = artifactEvidence(abs);
  const bytes = evInfo.ok ? evInfo.bytes : 0;
  const isImg = Object.keys(IMG_MIME).includes(extname(abs).toLowerCase());
  lines.push(`【看图结果】${srcNote}`);
  lines.push(`· 文件：${bytes} 字节（${fmtBytes(bytes)}）${isImg ? '' : `，扩展名 ${extname(abs) || '（没有）'} 看着不像常见图片格式，可能认不出来`}`);

  // ---- 视觉模型（如果配了）----
  let vl = null;
  if (st.mode === 'vl') {
    vl = await vlDescribeImage(abs, { question, v, cfg, gid });
    if (vl.ok) {
      lines.push(`· 引擎：**视觉模型 ${v.model}**（OpenAI 兼容 ${vl.endpoint}，耗时 ${vl.ms}ms）`);
      lines.push(`· 画面描述：\n${vl.text}`);
    } else {
      lines.push(`· 视觉模型没成功（${vl.engine}，耗时 ${vl.ms}ms）：${vl.error}`);
      lines.push('  → 已自动退回本地 OCR 认字（下面就是 OCR 结果）');
    }
  } else if (st.vlConfigured) {
    lines.push(`· 视觉模型：配是配了，但 ${st.why}，这次没用它`);
  }

  // ---- 本地 OCR（视觉模型没配 / 没成功 / mode=ocr 都走这里）----
  let ocr = null;
  if (!vl || !vl.ok) {
    ocr = await windowsOcr(abs, { lang: v.ocr_lang, timeoutMs: v.ocr_timeout_ms });
    if (!ocr.ok && /没有可用的 Windows OCR 引擎|OCR 引擎/.test(ocr.error)) {
      const t = await tesseractOcr(abs, { lang: '', timeoutMs: 60000 });
      if (t.ok) { ocr = t; } else { ocr.error = `${ocr.error}；tesseract 也不行：${t.error}`; }
    }
    // Windows OCR 认不了这个格式（webp 之类）/ 图太大 → 先转成 PNG（必要时缩小）再认一次
    if (!ocr.ok) {
      const tooBig = /图片太大|超过 OCR 引擎上限/.test(ocr.error);
      const png = join(TMP, `conv-${Date.now()}.png`);
      const c = await convertImageToPng(abs, png, { maxDim: tooBig ? 4000 : 0 });
      if (c.ok) {
        const retry = await windowsOcr(png, { lang: v.ocr_lang, timeoutMs: v.ocr_timeout_ms });
        if (retry.ok) ocr = { ...retry, engine: `${retry.engine}（图片先转成 PNG${tooBig ? '并缩小' : ''}再认）` };
        else ocr.error = `${ocr.error}；转成 PNG 后仍失败：${retry.error}`;
      } else {
        ocr.error = `${ocr.error}；${c.error}`;
      }
    }
    if (ocr.ok) {
      const dim = ocr.w && ocr.h ? `，原图 ${ocr.w}x${ocr.h}` : '';
      lines.push(`· OCR 引擎：**${ocr.engine}**${ocr.lang ? `（本机 Windows 自带 OCR，语言包 ${ocr.lang}）` : ''}，耗时 ${ocr.ms}ms${dim}${ocr.scaled ? '，图太大已等比缩小' : ''}`);
      lines.push(`· 识别到 ${ocr.chars} 个字符${ocr.lines?.length ? `（${ocr.lines.length} 行）` : ''}`);
      if (ocr.chars > 0) lines.push(`· 图里的文字：\n${clip(ocr.text, 3000)}`);
      else lines.push(`· **图里没有文字（${st.vlConfigured ? '这次没走视觉模型' : '本机没配视觉模型'}，看不见画面）**——一个字都没认出来（字符数 0）。画面里是什么、什么颜色、什么场景，我都不知道，也不猜。`);
    } else {
      lines.push(`· OCR 引擎：**windows-ocr（失败）**，耗时 ${ocr.ms}ms`);
      lines.push(`· 失败原因：${ocr.error}`);
      lines.push('  （中文认不出时先确认本机装了中文 OCR 语言包：设置 → 时间和语言 → 语言和区域 → 中文(简体，中国) → 语言选项 → 可选语言功能里勾"光学字符识别"。装完不用重启，重新调一次即可。）');
    }
  } else {
    // 视觉模型成功了，本地 OCR 仍然跑一遍做交叉核对（很快，几百毫秒）
    const x = await windowsOcr(abs, { lang: v.ocr_lang, timeoutMs: v.ocr_timeout_ms });
    if (x.ok && x.chars > 0) {
      lines.push(`· 本地 OCR 交叉核对（${x.engine}，${x.chars} 字，${x.ms}ms）：\n${clip(x.text, 2000)}`);
    } else if (!x.ok) {
      lines.push(`· 本地 OCR 交叉核对没成：${x.error}`);
    }
  }

  const total = Date.now() - t0;
  // "图里有没有文字"就看**去空白之后的字符数**（OCR 成功但 0 字 = 没有文字）；
  // 视觉模型成功时当然不算"没有文字"（它给的是画面描述）。
  const vlOk = !!(vl && vl.ok);
  const ocrChars = (ocr && ocr.ok) ? String(ocr.text || '').replace(/\s/g, '').length : 0;
  const noText = !vlOk && !!(ocr && ocr.ok) && ocrChars === 0;
  const engine = vlOk ? `vl(${v.model})` : ((ocr && ocr.ok) ? ocr.engine : 'windows-ocr（失败）');

  lines.push('');
  lines.push(`· 总耗时 ${total}ms｜本次走的路：${vlOk ? `视觉模型 ${v.model}` : '本地 OCR'}｜配置说明：${st.why}`);
  if (!st.vlConfigured) {
    lines.push('· ⚠ 现在只能用 OCR 认**字**，看不见画面（谁长什么样、什么颜色、什么场景都不知道）。**绝不许编画面内容**（谁长什么样、什么颜色、什么场景）：只能说"图里有这些字"。');
    lines.push('· （主人把 vision.base_url / api_key / model 填上，就能升级成"看得懂画面"；不打算用 VL 就留空，现在默认只做 OCR 认字。）');
  }
  if (noText) {
    lines.push('· 🚫 **这张图里没有文字 → 就当没看见这张图**：不要评论画面、不要猜内容、不要假装看见；被追问时含糊带过（例如"这图我没看明白""你直接说吧"），也别刻意强调"我看不到图片"。');
  }
  if (question) lines.push(`· （主人这次问的是：${String(question).slice(0, 200)}——上面看不清就直说看不清，别顺着问题编。）`);

  appendPanelLog(`🖼 看图：${basename(abs)}（${fmtBytes(bytes)}，引擎 ${engine}，${total}ms${noText ? '，图里没有文字' : ''}）`);
  return { ok: true, text: lines.join('\n'), chars: ocrChars, noText, engine, failure: false };
}

// ---------- 群里自动看图（bot.js 的群消息路径调这两个）----------
const seenImageResults = new Map();   // 图片 key → 识别结果文本（同一张图只认 1 次）
const lastGroupImageAt = new Map();   // 群号 → 上次识别时间（同群限流）
// 🧾 2026-10-15 00:00 爸爸让补的：这个缓存原来**没有上限**，长跑会一直涨（每张看过的图都留一条）。
//   加个 LRU：超过 500 条就丢最早的那条（Map 保持插入序，第一个 key 就是最早的）。
const SEEN_IMAGE_MAX = 500;
// 🆕 2026-10-15：缓存里"这一张是**取图/识别失败**"的 key —— 失败时 ctx 里装的是一条"我没拿到图"的说明，
//   光看 ctx 非空会把它当成"看过了"（爸爸新规矩：「没看到图就不许回答」）。
//   所以失败也要记进缓存，命中缓存时把 `_imageFailed` 一起还原回去。
const seenImageFailed = new Set();
function rememberSeenImage(key, value, failed = false) {
  try {
    seenImageResults.set(key, value);
    if (failed) seenImageFailed.add(key);
    while (seenImageResults.size > SEEN_IMAGE_MAX) {
      const oldest = seenImageResults.keys().next().value;
      if (oldest === undefined) break;
      seenImageResults.delete(oldest);
      seenImageFailed.delete(oldest);
    }
  } catch { /* 缓存出问题不影响识图 */ }
}

/** 清空自动看图的进程内状态（离线自测用；正常运行时不需要） */
export function resetVisionAutoState() {
  seenImageResults.clear();
  seenImageFailed.clear();
  lastGroupImageAt.clear();
}

/**
 * 📎 这条消息里有没有"文件段"（2026-10-08 加：爸爸问"她是不是没法下载群内的图片和文件"）。
 * 以前 file 段在渲染时只变成 `[文件]` 三个字，**名字/大小/file_id 全丢** —— 她连"发的是什么"都不知道。
 * 现在把段信息完整取出来：可以落进日志（她知道谁发了什么）+ 交给下载工具用。
 * @returns {{name:string,size:number,file_id:string,busid:number|string,url:string,raw:object}|null}
 */
export function fileSegmentOf(evt) {
  if (!evt) return null;
  const segs = Array.isArray(evt.segments) ? evt.segments : [];
  for (const s of segs) {
    if (!s || s.type !== 'file') continue;
    const d = s.data || {};
    return {
      name: String(d.name || d.file_name || d.file || '').trim(),
      size: Number(d.size || d.file_size || 0) || 0,
      file_id: String(d.file_id || d.id || '').trim(),
      busid: d.busid ?? d.bus_id ?? '',
      url: String(d.url || '').trim(),
      // 🩸 2026-10-17：`file` 有可能是"本机/容器里的真实路径"（NapCat 收到文件时会给），
      //   保留原样，下载时最后一条兜底就是"复制过来"。
      file: String(d.file || '').trim(),
      user_id: String(evt.user_id || ''),
      group_id: String(evt.group_id || ''),
      mid: String(evt.message_id || ''),
      raw: d,
    };
  }
  // 有的实现单独挂在 evt.file 上
  const f = evt.file && typeof evt.file === 'object' ? evt.file : null;
  if (f) {
    return {
      name: String(f.name || f.file_name || f.file || '').trim(),
      size: Number(f.size || f.file_size || 0) || 0,
      file_id: String(f.file_id || f.id || '').trim(),
      busid: f.busid ?? f.bus_id ?? '',
      url: String(f.url || '').trim(),
      file: String(f.file || '').trim(),
      user_id: String(evt.user_id || ''),
      group_id: String(evt.group_id || ''),
      mid: String(evt.message_id || ''),
      raw: f,
    };
  }
  return null;
}

/** 把文件段变成一句给人（和给她）看的说明：[文件:名字(2.3MB)] */
export function fileSegmentLabel(info) {
  if (!info) return '';
  const name = String(info.name || '').replace(/[\[\]]/g, '').trim();
  const size = Number(info.size) || 0;
  const sizeText = size > 0 ? `(${size >= 1048576 ? (size / 1048576).toFixed(1) + 'MB' : Math.max(1, Math.round(size / 1024)) + 'KB'})` : '';
  return name ? `[文件:${name}${sizeText}]` : '[文件]';
}

/** 这条消息里有没有图片段（返回段信息或 null）。
 *  🖼 2026-10-14 爸爸：「让她在回复图片或表情包这种消息的时候有看图片的权限」——
 *  表情包（mface / marketface / 带 url 的 face）只要**自带图片地址**，就跟图片一样能看：
 *  以前只认 type==='image'，表情包整类都取不到图（她只能看见"[表情包]"三个字）。 */
export function imageSegmentOf(evt) {  if (!evt) return null;
  const segs = Array.isArray(evt.segments) ? evt.segments : [];
  for (const s of segs) {
    if (!s || s.type !== 'image') continue;
    const d = s.data || {};
    return {
      url: String(d.url || '').trim(),
      file: String(d.file || '').trim(),
      file_id: String(d.file_id || '').trim(),
      raw: d,
    };
  }
  // 表情包 / 贴图类：有 url 就能当图片看（没 url 的只能靠文本里的 [表情包] 占位，她不瞎猜）
  for (const s of segs) {
    if (!s || !s.data) continue;
    if (s.type !== 'mface' && s.type !== 'marketface' && s.type !== 'face') continue;
    const d = s.data || {};
    const u = String(d.url || d.image_url || d.imageUrl || '').trim();
    if (/^https?:\/\//i.test(u)) {
      return { url: u, file: String(d.file || '').trim(), file_id: String(d.file_id || '').trim(), raw: d, sticker: true };
    }
  }
  // 有的实现把图片单独挂在 evt.image 上
  const img = String(evt.image || '').trim();
  if (img) return { url: /^https?:\/\//i.test(img) ? img : '', file: /^https?:\/\//i.test(img) ? '' : img, file_id: '', raw: { image: img } };
  // 兜底：文本里出现了 [图片] 标记（但这时没有段，基本取不到图）
  if (/\[图片\]|\[image\]/i.test(String(evt.text || ''))) return { url: '', file: '', file_id: '', raw: { text: evt.text }, textOnly: true };
  return null;
}

/** 把图片段变成"本地可读的图片文件"：url → 下载；file → 本地路径/file:///base64://；file_id → 问 NapCat 要 */
export async function resolveImageSource(seg, { bot = null, cfg = null } = {}) {
  const v = visionCfg(cfg);
  const errs = [];
  if (!seg) return { ok: false, error: '没有图片段' };
  if (seg.url && /^https?:\/\//i.test(seg.url)) {
    const r = await fetchImageToTmp(seg.url, { timeoutMs: 20000, maxBytes: v.max_image_bytes });
    if (r.ok) return r;
    errs.push(`段里的 url 拿不到（${r.error}）`);
  }
  const f = String(seg.file || seg.file_id || '').trim();
  if (f) {
    if (/^base64:\/\//i.test(f)) {
      const r = base64ToTmp(f, `mid:${f.slice(0, 24)}`);
      if (r.ok) return r;
      errs.push(r.error);
    } else if (/^file:\/\//i.test(f)) {
      const p2 = decodeURIComponent(f.replace(/^file:\/+/i, ''));
      const abs = /^[A-Za-z]:/.test(p2) ? p2 : `/${p2}`;
      if (existsSync(abs)) return { ok: true, path: abs, bytes: statSync(abs).size, via: '段里的 file:// 路径' };
      errs.push(`file:// 指向的本地文件不存在：${abs}`);
    } else if (/^[A-Za-z]:[\\/]|^\\\\/.test(f)) {
      if (existsSync(f)) return { ok: true, path: f, bytes: statSync(f).size, via: '段里的本地文件路径' };
      errs.push(`段里的本地文件不存在：${f}`);
    }
    // 最后一条路：让 NapCat 把这个 file id 换成真实路径或直链
    if (bot && bot.transport && typeof bot.transport.call === 'function') {
      try {
        const r = await bot.transport.call('get_image', { file: f });
        const d = r || {};
        const p2 = String(d.file || d.path || (d.data && (d.data.file || d.data.path)) || '').trim();
        const u2 = String(d.url || (d.data && d.data.url) || '').trim();
        if (p2 && existsSync(p2)) return { ok: true, path: p2, bytes: statSync(p2).size, via: 'NapCat get_image 返回的本地路径' };
        if (u2 && /^https?:\/\//i.test(u2)) {
          const got = await fetchImageToTmp(u2, { timeoutMs: 20000, maxBytes: v.max_image_bytes });
          if (got.ok) return { ...got, via: 'NapCat get_image 返回的直链' };
          errs.push(`NapCat get_image 给的直链也拿不到（${got.error}）`);
        }
        errs.push(`NapCat get_image 没给出可用的路径/直链（原返回：${JSON.stringify(r).slice(0, 160)}）`);
      } catch (e) {
        errs.push(`NapCat get_image 调用失败：${e.message}`);
      }
    } else {
      errs.push('没有 NapCat 传输层，没法用 file id 换图片');
    }
  }
  if (!f && !seg.url) errs.push(`图片段里既没有 url 也没有 file（段内容：${JSON.stringify(seg.raw || {}).slice(0, 160)}）`);
  return { ok: false, error: errs.join('；') || '图片段里没有可用的地址' };
}

/**
 * 群里有人发图 → 自动识别一张，结果作为上下文返回（有文字时挂到 evt._imageContext 上）。
 * 🚫 图里**没有文字**（OCR 结果去空白后 0 字）→ **什么都不拼进上下文**（evt._imageContext=null、
 *    evt._imageNoText=true），只写一条面板日志"🖼 图里没有文字，跳过（群 xxx）"：她就当没看见这张图。
 * 限流：同一个群 auto_min_interval_ms（默认 30 秒）内最多识别 1 张（**无文字的图也算一张**）；
 *      同一张图只识别 1 次。
 * 失败只记原因，**绝不抛错、绝不卡住回复流程**。
 */
export async function visionAutoRecognize({ bot = null, cfg: cfgIn = null, gid = '', evt = null, urgent = false } = {}) {
  if (!evt || typeof evt !== 'object') return null;
  if (evt._imageContext !== undefined) return evt._imageContext;   // 同一条消息只算一次（幂等）
  const cfg = cfgIn || loadConfig();
  const v = visionCfg(cfg);
  // 🚫 识图功能关闭（爸爸 2026-09-26：去掉识图，自动绕过所有图片）→ 直接返回，**不取图、不跑 OCR**
  if (!v.enabled) {
    log(`[${gid || evt.group_id || ''}] 🖼 识图已关闭（vision.enabled=false）→ 这张图不识别、不进上下文`);
    evt._imageContext = null;
    evt._imageSkippedBecauseOff = true;
    return null;
  }
  if (v.auto_trigger === false) {
    // 🖼 2026-10-08 爸爸要"按群开关，只给指定的群开"：config.groups.<群号>.auto_vision
    //    true  = 这个群自动看图（**不管**全局 auto_trigger 是不是 false）
    //    false = 这个群不自动看
    //    没写   = 跟全局 vision.auto_trigger 走（老行为一个字都不变）
    //    ⚠ 全局 auto_trigger=false 时**只有**显式开了 auto_vision 的群会看图；
    //      全局=true 时，显式写了 auto_vision=false 的群不看（其余都看）。
    const gg = String(gid || evt.group_id || '');
    const gf = gg && cfg.groups && cfg.groups[gg] ? cfg.groups[gg].auto_vision : undefined;
    if (gf !== true) { evt._imageContext = null; return null; }
  } else {
    const gg2 = String(gid || evt.group_id || '');
    const gf2 = gg2 && cfg.groups && cfg.groups[gg2] ? cfg.groups[gg2].auto_vision : undefined;
    if (gf2 === false) { evt._imageContext = null; return null; }
  }
  const seg = imageSegmentOf(evt);
  if (!seg) { evt._imageContext = null; return null; }
  // 🩸 2026-10-15 爸爸：「群里有人只发个表情包，她基本不回话 —— 希望她能搭一句。」
  //   原因：2026-10-14 这里加过一条"**表情包默认不烧视觉**（只有被叫到了才看）"，
  //   它跟 bot.js 那条新规矩"回复图片前先看图片，没看到就不许回答"凑在一起，把
  //   **只发一个表情包、没有别的正文**的消息变成了死胡同：不烧视觉 → 没看到 → 一个字都不回
  //   （连"叫了她"也回不了，因为根本没看图）。规矩本身没错，错的是"表情包不去看"。
  //   → 现在**取消这条限制**：带 url 的表情包跟普通图片一样**走一次识别**。
  //     限流照旧（下面那段）：同群 auto_min_interval_ms 内最多 1 张；叫了她的（urgent）不吃限流。
  //   ⚠ 取不到图的表情包行为**一个字都没变**：下面 imageSegmentOf() 对"没有 url 的表情包"
  //     本来就返回 null → 她拿不到图 = **没看到** → 按 bot.js 的规矩**不回答**（不许猜、不许编）。
  //     url 有但下载/识别失败时，也照旧打 _imageFailed → 同样按"没看到"处理。

  const g = String(gid || evt.group_id || '');
  const key = seg.url || seg.file || seg.file_id || `mid:${evt.message_id || ''}`;
  // ① 同一张图只认一次（进程内缓存；"图里没有文字"的记成空串 → 不再重复跑 OCR，也不拼上下文）
  if (seenImageResults.has(key)) {
    const cached = seenImageResults.get(key);
    evt._imageContext = cached || null;
    if (!cached) evt._imageNoText = true;
    if (cached && seenImageFailed.has(key)) evt._imageFailed = true;   // 🆕 缓存里的"没看成"照样算没看到
    return evt._imageContext;
  }
  // ② 同群限流：intervalMs 内最多 1 张（⚠ **无文字的图也照样占名额**，免得有人连着刷无文字图反复跑 OCR）
  const interval = Math.max(1000, Number(v.auto_min_interval_ms) || 30000);
  const now = Date.now();
  const last = Number(lastGroupImageAt.get(g) || 0);
  // 🩸 2026-10-08：urgent = "这条图**叫了她**（@她 / 喊她名字）"。
  //   这种图**不吃限流**：不然群里图一多，恰好被叫的那张被限流挡掉 →
  //   她上下文里没有图，却还得回话（只能含糊过去）——那正是爸爸要避免的。
  if (!urgent && now - last < interval) {
    const left = Math.ceil((interval - (now - last)) / 1000);
    log(`[${g}] 🖼 图片识别被限流跳过（同群 ${interval / 1000}s 内最多 1 张，还需等 ${left}s）`);
    appendPanelLog(`🖼 [${g}] 图片识别被限流跳过（还剩 ${left}s）`);
    evt._imageContext = null;
    evt._imageThrottled = true;
    return null;
  }
  if (urgent && now - last < interval) log(`[${g}] 🖼 叫了她的图 → 不走限流，照看`);
  lastGroupImageAt.set(g, now);   // ⚠ 先占名额：无论后面成功/无文字/失败，这一张都算进限流

  const who = evt.name || String(evt.user_id || '某人');
  let ctx = '';
  let noText = false;
  try {
    if (seg.textOnly) {
      ctx = `【${who} 发了一张图】但我这边只看到「[图片]」这个标记，拿不到图片本身（图片段里没有 url/file），所以**没看到图里有什么**。别硬编图里的内容，就直说没看到图/让他重发一次。`;
      evt._imageFailed = true;   // 🆕 2026-10-15：没拿到图 = 这一轮**没真的看到图**（bot.js 据此执行"没看到图就不许回答"）
    } else {
      const got = await resolveImageSource(seg, { bot, cfg });
      if (!got.ok) {
        logErr(`[${g}] 看图失败：${got.error}`);
        appendPanelLog(`🖼 [${g}] 看图失败：${clip(got.error, 160)}`);
        ctx = `【${who} 刚发了一张图】我试着看了，但**没拿到图片**：${got.error}。\n` +
          `（别编图里的内容，就照实说没看到这张图、让对方重发一次。）`;
        evt._imageFailed = true;   // 🆕 2026-10-15：取图失败 = 没真的看到图
      } else {
        const out = await imageRecognizeResult({ path: got.path, cfg, gid: g });
        if (!out.ok) {
          logErr(`[${g}] 看图失败：${clip(out.text, 200)}`);
          appendPanelLog(`🖼 [${g}] 看图失败：${clip(out.text, 160)}`);
          ctx = `【${who} 刚发了一张图】我试着认了，但没认出来：${clip(out.text, 300)}\n（别编图里的内容，照实说没看清。）`;
          evt._imageFailed = true;   // 🆕 2026-10-15：识别失败 = 没真的看到图
        } else if (out.noText) {
          // 🚫 图里没有文字（OCR 结果去空白后 0 字）→ **什么都不拼进上下文**：就当没看见这张图。
          //    她不会评论、不会编画面、不会假装看见；回复照常走（不许因为没文字就不理人）。
          noText = true;
          ctx = '';
          log(`[${g}] 🖼 图里没有文字，跳过（${basename(got.path)}，引擎 ${out.engine}）`);
          appendPanelLog(`🖼 图里没有文字，跳过（群 ${g}）`);
        } else {
          ctx = `【${who} 刚发了一张图，下面是我**真的**识别出来的结果（不是猜的）：】\n${out.text}\n` +
            `（要照着上面的文字/描述回应图里的内容；上面没有的东西不要编，看不清就说看不清。）`;
          log(`[${g}] 🖼 已看图：${basename(got.path)}（${got.via}）→ ${clip(out.text.replace(/\n/g, ' '), 80)}`);
        }
      }
    }
  } catch (e) {
    logErr(`[${g}] 看图异常（不影响回复）：${e.message}`);
    ctx = `【${who} 刚发了一张图】我看图时出了点问题（${e.message}），没看清图里有什么，别硬编。`;
    evt._imageFailed = true;   // 🆕 2026-10-15：看图异常 = 没真的看到图
  }
  if (!ctx) {
    // 没文字 → 上下文里一个字都不加（保持 ctx 空）。但要记住这张图认过了（别反复跑 OCR），
    // 并打一个标记，方便别处知道"这张图没文字、按没看见处理"。
    rememberSeenImage(key, '');
    evt._imageContext = null;
    if (noText) evt._imageNoText = true;
    return null;
  }
  // 成功的记住（同一张图不再重复认）；失败的也记住，避免同一条消息反复重试
  // 🆕 2026-10-15：失败的要把"没看成"这个事实一起记住（见 seenImageFailed）
  rememberSeenImage(key, ctx, evt._imageFailed === true);
  evt._imageContext = ctx;
  return ctx;
}

/** 把"这条消息的看图结果"拼到上下文/提示词上（bot.js 用；没有就原样返回） */
export function withImageContext(context, evt) {
  // 🚫 识图关掉时（爸爸 2026-09-26：去掉识图功能）**一个字的图片信息都不许进上下文**
  const cfg = evt && evt._cfg ? evt._cfg : loadConfig();
  if (visionCfg(cfg).enabled === false) return context;
  const extra = String((evt && evt._imageContext) || '').trim();
  if (!extra) return context;
  return `${context}\n\n【图片识别结果（程序给的，不是猜的）】\n${extra}`;
}

/** 把 DeepSeek Harness（DSH，也就是当前这个 agent）当成工具调用 */
export async function pcHarness(task, { timeoutMs = 300000 } = {}) {
  const t = String(task || '').trim();
  if (!t) return '要给 DSH 一个任务描述。';
  appendPanelLog(`🤖 交给 DSH：${t.slice(0, 80)}`);
  const cfg = loadConfig();
  const cli = cfg.pc?.dsh_command || 'dsh';
  // dsh 在 Windows 上是 .cmd 垫片，必须经 cmd.exe 调用；任务描述里的引号转义掉
  const line = `${cli} --profile headless "${t.replace(/"/g, '\\"')}"`;
  const r = await runCommand('cmd.exe', ['/c', line], { cwd: ROOT, timeoutMs });
  const out = clip(r.stdout, 4000);
  if (!r.ok && !out) return `DSH 调用失败（退出码 ${r.code}）：${clip(r.stderr, 800)}`;
  return `DSH 的回答：\n${out}`;
}

export function pcHelp() {
  return [
    '电脑操作工具：',
    '· pc_sysinfo —— 看电脑状态（CPU/内存/磁盘/电池/开机时长/最吃 CPU 的进程）',
    '· pc_shell <命令> —— 跑 PowerShell 命令（危险命令默认拦）',
    '· pc_open_app <名字或路径> —— 打开应用（记事本/计算器/浏览器/QQ/微信/VSCode/设置/资源管理器…）',
    '· pc_screenshot —— 截桌面图（可以发到群里）',
    '· pc_list_dir / pc_read_file / pc_write_file / pc_search_files —— 文件和目录',
    '· pc_clipboard get|set —— 读/写剪贴板',
    '· pc_windows list|focus|close —— 窗口管理',
    '· pc_keys —— 媒体键/音量/锁屏/按键',
    '· pc_processes list|kill —— 进程',
    '· write_docx —— 写 Word 文档（.docx，Word/WPS COM；没 Word 就降级 HTML）；默认写到桌面，正文没给会自动按标题现写',
    '· read_docx —— 读 .docx/.rtf/.md/.txt/.pdf（Word COM，或解压 XML 兜底）',
    '· write_xlsx —— 写表格（Excel COM；没 Excel 就降级 CSV）；默认写到桌面',
    '· make_pdf —— 出 PDF（Word 导出 / 浏览器无头打印；都不行就留 HTML）',
    '· study_helper —— 把资料整理成提纲/笔记/习题（调模型）',
    '· todo add|list|done|remove —— 待办日程（data/life/todos.json）',
    '· list_printers —— 打印机清单 + 默认打印机（读注册表；本机 Get-Printer 被拒绝访问，用不了）',
    '· print_file path=… [printer=…] [copies=1-5] [pages="1-2"] [confirm:true] —— 真打印。**没带 confirm:true 时只回确认提示、绝不出纸**；只允许打项目目录/桌面/文档目录里的文件',
    '· image_recognize path=…|url=… [question=…] —— 看图（只认字，本机 Windows OCR）。**⚠ 爸爸 2026-09-26 已把识图整体关掉（config.vision.enabled=false）**：这个工具不挂给模型、自动识图也不跑，调用会直接回一句"看图功能被关掉了"',
    '· pc_harness <任务> —— 把 DSH（DeepSeek Harness，就是本 agent）当工具调用，让它去做复杂活',
    '',
    '写文件的安全边界：只允许项目目录、%USERPROFILE%\\Documents 和用户桌面之内。',
    '不覆盖既有文件：同名时自动改名（-1、-2…）；只有显式 overwrite:true 且目标在项目/文档目录里才覆盖（桌面只新建、绝不覆盖爸爸的文件）。',
    '写文件类工具都会做产物验证：返回值里带绝对路径 + 字节数 + 生成时间；文件不存在或 0 字节时返回"失败：文件没有生成"。',
  ].join('\n');
}
