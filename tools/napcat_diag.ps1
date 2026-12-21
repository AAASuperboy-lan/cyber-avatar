# 2026-10-31 诊断：为什么 NapCat 拉不起来（每步都带超时，结果写文件，绝不挂住）
$ErrorActionPreference = 'Continue'
$out = '<repo>\data\tmp\napcat_diag.md'
function W($m) { Add-Content -LiteralPath $out -Value $m -Encoding UTF8 }
Set-Content -LiteralPath $out -Value ("# NapCat 诊断 " + (Get-Date -Format 'HH:mm:ss')) -Encoding UTF8

function RunWsl($args, $timeoutSec = 25) {
  $tmp = Join-Path $env:TEMP ('wsl_' + [guid]::NewGuid().ToString('N') + '.txt')
  $p = Start-Process -FilePath 'wsl.exe' -ArgumentList $args -PassThru -WindowStyle Hidden -RedirectStandardOutput $tmp -RedirectStandardError "$tmp.err"
  $ok = $p.WaitForExit($timeoutSec * 1000)
  $text = ''
  if (Test-Path $tmp) { $text = (Get-Content $tmp -Raw -ErrorAction SilentlyContinue) }
  if (Test-Path "$tmp.err") { $text += (Get-Content "$tmp.err" -Raw -ErrorAction SilentlyContinue) }
  if (-not $ok) { try { $p.Kill() } catch {} ; return "(超时 ${timeoutSec}s) $text" }
  return ("exit=" + $p.ExitCode + " " + $text)
}

W ''
W '## 1. 发行版状态'
W ((RunWsl @('-l','-v') 15) -replace "`0",'')

W ''
W '## 2. 能否执行命令'
W ((RunWsl @('-d','napcat-docker','-e','/bin/echo','ok') 25) -replace "`0",'')

W ''
W '## 3. 发行版里有没有 docker / dockerd'
W ((RunWsl @('-d','napcat-docker','-e','/bin/sh','-c','which docker; which dockerd; ls -la /var/run/docker.sock 2>/dev/null; echo ---; ps aux | head -8') 30) -replace "`0",'')

W ''
W '## 4. 容器列表'
W ((RunWsl @('-d','napcat-docker','-e','docker','ps','-a') 40) -replace "`0",'')

W ''
W '## 5. 3001 谁在监听'
$c = Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue
if ($c) {
  foreach ($x in ($c.OwningProcess | Select-Object -Unique)) {
    $pr = Get-CimInstance Win32_Process -Filter "ProcessId=$x" -ErrorAction SilentlyContinue
    W ("- PID $x " + $pr.Name + ' ' + $pr.ExecutablePath)
  }
} else { W '- 3001 没监听' }

W ''
W '## 6. napcat_boot.log'
$bl = '<repo>\data\tmp\napcat_boot.log'
if (Test-Path $bl) { W ((Get-Content $bl -Tail 20) -join "`n") } else { W '（没有这个文件）' }

W ''
W '完成 ' + (Get-Date -Format 'HH:mm:ss')
