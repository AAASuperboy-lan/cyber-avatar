# 2026-11-01: restart DSH desktop so the restored plugin patch takes effect, then verify.
# ASCII ONLY (PowerShell 5.1 reads .ps1 as ANSI).
# - Writes a report to data/tmp/dsh_restart_report.md
# - Takes a screenshot after restart to data/screenshots/dsh_after_restart.png
$ErrorActionPreference = 'Continue'
$root = '<repo>'
$exe = '<home>\AppData\Local\Programs\DeepSeek Harness\DeepSeek Harness.exe'
$report = Join-Path $root 'data\tmp\dsh_restart_report.md'
$shotDir = Join-Path $root 'data\screenshots'

function W($msg) { Add-Content -LiteralPath $report -Value $msg -Encoding UTF8 }

Set-Content -LiteralPath $report -Value ('# DSH restart report ' + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')) -Encoding UTF8

$before = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue)
W ('- before: ' + $before.Count + ' processes')
foreach ($p in $before) { try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch {} }
Start-Sleep -Seconds 6

try {
  Start-Process -FilePath $exe
  W '- relaunch: started'
} catch {
  W ('- relaunch FAILED: ' + $_.Exception.Message)
}
Start-Sleep -Seconds 45

$after = @(Get-Process -Name 'DeepSeek Harness' -ErrorAction SilentlyContinue)
W ('- after: ' + $after.Count + ' processes')

# probe log tail (the client plugin reports here when it loads)
$probe = Join-Path $root 'data\ui_probe.log'
if (Test-Path $probe) {
  $tail = Get-Content -LiteralPath $probe -Tail 8
  W '- ui_probe tail:'
  foreach ($l in $tail) { W ('    ' + $l) }
} else {
  W '- ui_probe.log missing (client plugin never loaded)'
}

# screenshot
try {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  New-Item -ItemType Directory -Force -Path $shotDir | Out-Null
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.X, $b.Y, 0, 0, $bmp.Size)
  $out = Join-Path $shotDir 'dsh_after_restart.png'
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  W ('- screenshot: ' + $out)
} catch {
  W ('- screenshot FAILED: ' + $_.Exception.Message)
}

W '- done'
