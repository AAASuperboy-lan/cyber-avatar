# Pet frame-window guard (2026-10-31). ASCII ONLY: Windows PowerShell 5.1 reads .ps1 as ANSI,
# so any non-ASCII byte here breaks parsing.
# A minimized Chromium window stops rendering -> the desktop pet freezes. Two guards:
#   minimize-guard    : strip the minimize/maximize box (cannot be minimized) + restore once
#   restore-minimized : if it is minimized (Alt+Space / taskbar), restore it
# Do NOT name a parameter $Pid: that is an automatic variable.
param([string]$Action = 'info', [int]$TargetPid = 0, [string]$MatchTitle = 'Live2D')
$ErrorActionPreference = 'Continue'

$src = @'
using System;
using System.Runtime.InteropServices;
public class PetWin {
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);
  [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr h, int idx, int val);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
}
'@
Add-Type -TypeDefinition $src -ErrorAction SilentlyContinue

$GWL_STYLE = -16
$WS_MINIMIZEBOX = 0x00020000
$WS_MAXIMIZEBOX = 0x00010000

function Find-PetWindow {
  param([int]$ProcId, [string]$Title)
  if ($ProcId -gt 0) {
    $p = Get-Process -Id $ProcId -ErrorAction SilentlyContinue
    if ($p -and $p.MainWindowHandle -ne 0) { return $p.MainWindowHandle }
  }
  $cand = Get-Process msedge -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like "*$Title*" } | Select-Object -First 1
  if ($cand) { return $cand.MainWindowHandle }
  return [IntPtr]::Zero
}

function Strip-Minimize([IntPtr]$h) {
  $style = [PetWin]::GetWindowLong($h, $GWL_STYLE)
  $newStyle = ($style -band (-bnot $WS_MINIMIZEBOX)) -band (-bnot $WS_MAXIMIZEBOX)
  [PetWin]::SetWindowLong($h, $GWL_STYLE, $newStyle) | Out-Null
  return ("style " + $style + " -> " + $newStyle)
}

function Restore-IfMinimized([IntPtr]$h) {
  if ([PetWin]::IsIconic($h)) {
    [PetWin]::ShowWindow($h, 9) | Out-Null
    [PetWin]::ShowWindow($h, 4) | Out-Null
    return 'restored'
  }
  return 'ok-not-minimized'
}

if ($Action -eq 'info') {
  $procs = @(Get-Process msedge -ErrorAction SilentlyContinue)
  Write-Output ('msedge procs: ' + $procs.Count)
  foreach ($p in $procs) {
    if ($p.MainWindowHandle -ne 0) { Write-Output ("  pid=" + $p.Id + " hwnd=" + $p.MainWindowHandle + " title=[" + $p.MainWindowTitle + "]") }
  }
  exit 0
}

$h = Find-PetWindow -ProcId $TargetPid -Title $MatchTitle
if ($h -eq [IntPtr]::Zero) { Write-Output 'no-window'; exit 0 }

switch ($Action) {
  'noMinimize' { Write-Output (Strip-Minimize $h) }
  'restore' { Write-Output (Restore-IfMinimized $h) }
  'minimize-guard' { $a = Strip-Minimize $h; $b = Restore-IfMinimized $h; Write-Output ($a + ' / ' + $b) }
  'restore-minimized' { Write-Output (Restore-IfMinimized $h) }
  'hide-if-minimized' {
    if ([PetWin]::IsIconic($h)) {
      [PetWin]::ShowWindow($h, 9) | Out-Null
      [PetWin]::SetWindowPos($h, [IntPtr]::Zero, -3200, -3200, 0, 0, 0x0001 -bor 0x0004) | Out-Null
      Write-Output 'hidden-after-minimize'
    } else { Write-Output 'ok' }
  }
  'offscreen' { [PetWin]::SetWindowPos($h, [IntPtr]::Zero, -3200, -3200, 0, 0, 0x0001 -bor 0x0004) | Out-Null; Write-Output 'offscreen' }
  'onscreen' { [PetWin]::SetWindowPos($h, [IntPtr]::Zero, 40, 40, 0, 0, 0x0001 -bor 0x0004) | Out-Null; Write-Output 'onscreen' }
  default { Write-Output ('hwnd=' + $h + ' iconic=' + ([PetWin]::IsIconic($h))) }
}
