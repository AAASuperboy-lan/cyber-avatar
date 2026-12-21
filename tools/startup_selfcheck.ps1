# 开机自检（2026-10-31）：重启后自动补齐 NapCat + 写一份报告，供爸爸/我查看
# 为什么要有：NapCat 跑在 WSL 里，重启后发行版是 Stopped，必须有人把 WSL+docker+容器拉一遍。
$ErrorActionPreference = 'Continue'
$root = '<repo>'
$log = Join-Path $root 'data\tmp\boot_report.md'
$wslLog = Join-Path $root 'data\tmp\napcat_boot.log'
function W($m) { try { Add-Content -LiteralPath $log -Value $m -Encoding UTF8 } catch {} }

Start-Sleep -Seconds 40          # 等桌面/网络起来
Set-Content -LiteralPath $log -Value ("# 开机自检 " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')) -Encoding UTF8
W ''

# ① NapCat：3001 不通就跑 boot 脚本
function PortOpen($p) {
  try { $c = New-Object Net.Sockets.TcpClient; $c.Connect('127.0.0.1', $p); $c.Close(); return $true } catch { return $false }
}
if (-not (PortOpen 3001)) {
  W '## NapCat：3001 不通 → 拉起 WSL + docker + 容器'
  if (Test-Path $wslLog) { Remove-Item $wslLog -Force -ErrorAction SilentlyContinue }
  Start-Process -FilePath 'wscript.exe' -ArgumentList @('//B','//Nologo',(Join-Path $root 'tools\start_napcat.vbs')) -WindowStyle Hidden
  for ($i = 0; $i -lt 40; $i++) { Start-Sleep -Seconds 6; if (PortOpen 3001) { break } }
}
W ('- 3001 监听：' + (PortOpen 3001))
if (Test-Path $wslLog) { W '- napcat_boot.log：'; Get-Content $wslLog -ErrorAction SilentlyContinue | Select-Object -Last 14 | ForEach-Object { W ('  ' + $_) } }

# ② 她 / 后台 / 皮套
$node = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'src[\\/]index.js' })
$back = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'xiao_backend' })
$watch = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'services_watch' })
$shell = @(Get-CimInstance Win32_Process -Filter "Name='鲸鱼娘悬浮壳.exe'")
W ''
W '## 进程'
W ('- 她：' + $(if ($node.Count) { '在跑 PID ' + ($node.ProcessId -join ',') } else { '**没起来**' }))
W ('- 后台 8099：' + $(if ($back.Count) { '在跑' } else { '**没起来**' }))
W ('- 总看门：' + $(if ($watch.Count) { '在跑' } else { '**没起来**' }))
W ('- 悬浮壳：' + $(if ($shell.Count) { $shell.Count.ToString() + ' 个' } else { '**没有**' }))

# ③ 皮套帧是否在动
try {
  $a = (Invoke-WebRequest 'http://127.0.0.1:8123/api/frame-meta' -TimeoutSec 5 -UseBasicParsing).Content
  Start-Sleep -Seconds 4
  $b = (Invoke-WebRequest 'http://127.0.0.1:8123/api/frame-meta' -TimeoutSec 5 -UseBasicParsing).Content
  W ('- 皮套帧：' + $a + ' → ' + $b)
} catch { W '- 皮套 8123：不通' }

W ''
W ('自检结束 ' + (Get-Date -Format 'HH:mm:ss'))
