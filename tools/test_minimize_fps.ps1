# Experiment: does minimizing the frame window stop frames? (ASCII ONLY)
$ErrorActionPreference = 'Continue'
$src = @'
using System;
using System.Runtime.InteropServices;
public class W3 {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
}
'@
Add-Type -TypeDefinition $src -ErrorAction SilentlyContinue

function Measure-Frames {
  param([int]$Sec = 5)
  $a = (Invoke-WebRequest 'http://127.0.0.1:8123/api/frame-meta' -TimeoutSec 5 -UseBasicParsing).Content | ConvertFrom-Json
  Start-Sleep -Seconds $Sec
  $b = (Invoke-WebRequest 'http://127.0.0.1:8123/api/frame-meta' -TimeoutSec 5 -UseBasicParsing).Content | ConvertFrom-Json
  return [int]([int]$b.seq - [int]$a.seq)
}

$w = Get-Process msedge -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like '*Live2D*' } | Select-Object -First 1
if (-not $w) { Write-Output 'no frame window'; exit 1 }
$h = $w.MainWindowHandle
Write-Output ('hwnd=' + $h)

Write-Output ('step1 normal frames/5s = ' + (Measure-Frames 5))
[W3]::ShowWindow($h, 11) | Out-Null
Start-Sleep -Seconds 3
Write-Output ('step2 iconic after force-minimize = ' + ([W3]::IsIconic($h)))
Write-Output ('step3 minimized frames/5s = ' + (Measure-Frames 5))
[W3]::ShowWindow($h, 9) | Out-Null
Start-Sleep -Seconds 3
Write-Output ('step4 restored frames/5s = ' + (Measure-Frames 5))
