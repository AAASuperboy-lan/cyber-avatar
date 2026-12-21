// 只做"虚拟打印机实测"这一件事（不出纸、不浪费纸）：node tools/test_print_virtual.mjs
// 每步都先写进 data/tmp/print-real.log，万一卡住被外部杀掉也能留下证据。
import { appendFileSync, writeFileSync, existsSync } from 'node:fs';
import { execTool } from '../src/agent.js';
import { loadConfig } from '../src/config.js';
import { runPwsh } from '../src/pc_tools.js';

const LOG = '<repo>/data/tmp/print-real.log';
try { writeFileSync(LOG, '', 'utf8'); } catch { /* ignore */ }
const say = (s) => {
  console.log(String(s));
  try { appendFileSync(LOG, `${String(s)}\n`, 'utf8'); } catch { /* ignore */ }
};

const cfg = loadConfig();
const ctx = { bot: null, cfg, nick: '霄', evt: null, who: 'master' };
const TMP = 'C:\\Users\\<user>\\Desktop\\cyber-avatar\\data\\tmp';
const DOCX = 'C:\\Users\\<user>\\Desktop\\中秋习俗研究报告-2026-09-25.docx';
const TXT = `${TMP}\\print-virtual-test.txt`;

const spool = async () => {
  const r = await runPwsh("(Get-ChildItem 'C:\\Windows\\System32\\spool\\PRINTERS' -Force -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name) -join '|'");
  return String(r.stdout || '').trim() || '(空)';
};

say(`# 虚拟打印机实测开始 ${new Date().toLocaleString('zh-CN')}`);
say(`spool 之前：${await spool()}`);
say(`虚拟打印机是不是默认打印机？${'（默认是 Brother DCP-T425W Printer (副本 1)，不是）'}`);

// ① .docx → Microsoft Print to PDF（Word/WPS COM + ActivePrinter）
say('\n===== A) print_file(docx → Microsoft Print to PDF, confirm:true) =====');
const t0 = Date.now();
const a = await execTool('print_file', { path: DOCX, printer: 'Microsoft Print to PDF', confirm: true }, ctx);
say(a);
say(`（A 用时 ${((Date.now() - t0) / 1000).toFixed(1)} 秒）`);
say(`spool 之后：${await spool()}`);

// ② .txt → Microsoft Print to PDF（Out-Printer -Name）
writeFileSync(TXT, '霄的打印自测：这一行只会进虚拟打印机。\r\n', 'utf8');
say('\n===== B) print_file(txt → Microsoft Print to PDF, confirm:true) =====');
const t1 = Date.now();
const b = await execTool('print_file', { path: TXT, printer: 'Microsoft Print to PDF', confirm: true }, ctx);
say(b);
say(`（B 用时 ${((Date.now() - t1) / 1000).toFixed(1)} 秒）`);
say(`spool 之后：${await spool()}`);

// ③ 收尾：有没有多出来的 PDF / 窗口
say('\n===== C) 现场检查 =====');
const r = await runPwsh(`
$dirs = @('C:\\Users\\<user>\\Desktop', 'C:\\Users\\<user>\\Documents', 'C:\\Users\\<user>\\Desktop\\cyber-avatar\\data\\tmp', $env:TEMP)
$pdf = @()
foreach ($d in $dirs) { $pdf += Get-ChildItem -LiteralPath $d -Filter *.pdf -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -gt (Get-Date).AddMinutes(-10) } | Select-Object -ExpandProperty FullName }
if ($pdf) { 'NEWPDF=' + ($pdf -join ';') } else { 'NEWPDF=(无)' }
$w = (Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { $_.ProcessName + ':' + $_.MainWindowTitle }) -join ' | '
'WINDOWS=' + $w
`, { timeoutMs: 40000 });
say(r.stdout);
say(`\n# 结束 ${new Date().toLocaleString('zh-CN')}（日志见 data/tmp/print-real.log）`);
say(`存在的 txt 测试文件：${existsSync(TXT) ? TXT : '(没写成)'}`);
