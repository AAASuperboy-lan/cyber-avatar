# 把指定标题（子串）的窗口切到前台
param([string]$Match = 'NapCatInstaller')
$src = @'
using System;
using System.Runtime.InteropServices;
public class WinFocus {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern IntPtr FindWindow(string cls, string title);
}
'@
Add-Type -TypeDefinition $src -ErrorAction SilentlyContinue
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::RootElement
$wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
$hit = $null
foreach ($w in $wins) {
  try { if ($w.Current.Name -like "*$Match*") { $hit = $w; break } } catch {}
}
if (-not $hit) { Write-Output "window not found: $Match"; exit 1 }
Write-Output ("found: " + $hit.Current.Name)
try {
  $h = [IntPtr]$hit.Current.NativeWindowHandle
  [WinFocus]::ShowWindow($h, 9) | Out-Null   # SW_RESTORE
  [WinFocus]::SetForegroundWindow($h) | Out-Null
  Write-Output 'focused'
} catch { Write-Output ('focus failed: ' + $_.Exception.Message) }
