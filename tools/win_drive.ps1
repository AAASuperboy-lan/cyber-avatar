# 窗口控制工具（C# 内联，避免 PowerShell 回调作用域问题）
param(
  [switch]$ListWindows,
  [string]$TitleLike = "",
  [switch]$Dump,
  [string]$ClickLike = "",
  [string]$UncheckLike = ""
)

Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class Win2 {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassNameW(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr SendMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr h, int id);
  public static string Text(IntPtr h){ var sb=new StringBuilder(1024); GetWindowTextW(h,sb,1024); return sb.ToString(); }
  public static string Cls(IntPtr h){ var sb=new StringBuilder(256); GetClassNameW(h,sb,256); return sb.ToString(); }
  public static uint Pid(IntPtr h){ uint p; GetWindowThreadProcessId(h, out p); return p; }
  public static List<IntPtr> TopVisible(){
    var r=new List<IntPtr>();
    EnumWindows((h,l)=>{ if(IsWindowVisible(h)) r.Add(h); return true; }, IntPtr.Zero);
    return r;
  }
  public static List<IntPtr> Kids(IntPtr h){ var r=new List<IntPtr>(); EnumChildWindows(h,(c,l)=>{ r.Add(c); return true; }, IntPtr.Zero); return r; }
  public static IntPtr FindByTitle(string like){
    foreach(var h in TopVisible()){ if(Text(h).IndexOf(like, StringComparison.OrdinalIgnoreCase) >= 0) return h; }
    return IntPtr.Zero;
  }
  public static string Click(IntPtr h){ SetForegroundWindow(h); SendMessageW(h, 0x00F5, IntPtr.Zero, IntPtr.Zero); return "clicked"; } // BM_CLICK
  public static string Uncheck(IntPtr h){ SendMessageW(h, 0x00F5, IntPtr.Zero, IntPtr.Zero); return "toggled"; }
}
"@

if ($ListWindows) {
  foreach ($h in [Win2]::TopVisible()) {
    Write-Output ("hwnd={0} pid={1} class={2} title=[{3}]" -f $h.ToInt64(), [Win2]::Pid($h), [Win2]::Cls($h), [Win2]::Text($h))
  }
  exit 0
}

if (-not $TitleLike) { Write-Output "需要 -TitleLike"; exit 1 }
$h = [Win2]::FindByTitle($TitleLike)
if ($h -eq [IntPtr]::Zero) { Write-Output "未找到标题含 [$TitleLike] 的窗口"; exit 1 }
Write-Output ("目标窗口 hwnd={0} pid={1} title=[{2}]" -f $h.ToInt64(), [Win2]::Pid($h), [Win2]::Text($h))

$kids = [Win2]::Kids($h)
Write-Output ("子控件数: {0}" -f $kids.Count)
foreach ($k in $kids) {
  $t = [Win2]::Text($k); $c = [Win2]::Cls($k)
  Write-Output ("  hwnd={0} class={1} text=[{2}]" -f $k.ToInt64(), $c, $t)
}

if ($UncheckLike -or $ClickLike) {
  $un = @(); if ($UncheckLike) { $un = $UncheckLike -split ',' }
  $cl = @(); if ($ClickLike) { $cl = $ClickLike -split ',' }
  foreach ($k in $kids) {
    $t = [Win2]::Text($k); $c = [Win2]::Cls($k)
    foreach ($p in $un) { if ($p -and $t -like "*$p*") { Write-Output ("取消: [{0}]" -f $t); [Win2]::Uncheck($k) | Out-Null; Start-Sleep -Milliseconds 250 } }
    foreach ($p in $cl) { if ($p -and $t -like "*$p*") { Write-Output ("点击: [{0}]" -f $t); [Win2]::Click($k) | Out-Null; Start-Sleep -Milliseconds 900 } }
  }
}
Write-Output "DONE"
