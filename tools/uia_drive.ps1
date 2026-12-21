# 探针/驱动器：枚举 QQ 安装向导窗口控件，并可按文字点击按钮
param(
  [int]$Pid_ = 0,
  [string]$TitleLike = "腾讯QQ安装向导",
  [string]$ClickLike = "",      # 逗号分隔的按钮文字片段，找到就点击
  [string]$UncheckLike = "",    # 逗号分隔的复选框文字片段，找到就取消勾选
  [switch]$Dump
)

Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class W {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr h, int id);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  public static string Text(IntPtr h){ var sb=new StringBuilder(512); GetWindowText(h,sb,512); return sb.ToString(); }
  public static string Cls(IntPtr h){ var sb=new StringBuilder(256); GetClassName(h,sb,256); return sb.ToString(); }
  public static uint PidOf(IntPtr h){ uint p; GetWindowThreadProcessId(h, out p); return p; }
  public static List<IntPtr> Children(IntPtr h){ var r=new List<IntPtr>(); EnumChildWindows(h, (c,l)=>{ r.Add(c); return true; }, IntPtr.Zero); return r; }
}
"@

function Get-TargetWindow {
  $found = [IntPtr]::Zero
  [W]::EnumWindows({ param($h,$l)
    if (-not [W]::IsWindowVisible($h)) { return $true }
    $t = [W]::Text($h); $p = [W]::PidOf($h)
    if ($TitleLike -and $t -like "*$TitleLike*") { $script:found = $h; return $false }
    if ($Pid_ -gt 0 -and $p -eq $Pid_) { $script:found = $h; return $false }
    return $true
  }, [IntPtr]::Zero) | Out-Null
  return $script:found
}

$h = Get-TargetWindow
if ($h -eq [IntPtr]::Zero) { Write-Output "未找到安装向导窗口"; exit 1 }
Write-Output ("窗口: [{0}] class={1} pid={2}" -f [W]::Text($h), [W]::Cls($h), [W]::PidOf($h))

$kids = [W]::Children($h)
Write-Output ("子控件数: {0}" -f $kids.Count)
foreach ($k in $kids) {
  $t = [W]::Text($k); $c = [W]::Cls($k)
  if ($t -or $c -match 'Button|Check|Edit|Combo') {
    Write-Output ("  hwnd={0} class={1} text=[{2}]" -f $k.ToInt64(), $c, $t)
  }
}

if ($ClickLike -or $UncheckLike) {
  $clickPats = @(); if ($ClickLike) { $clickPats = $ClickLike -split ',' }
  $uncheckPats = @(); if ($UncheckLike) { $uncheckPats = $UncheckLike -split ',' }
  foreach ($k in $kids) {
    $t = [W]::Text($k); $c = [W]::Cls($k)
    foreach ($p in $uncheckPats) {
      if ($p -and $t -like "*$p*" -and $c -match 'Button') {
        Write-Output ("取消勾选: [{0}] (BM_CLICK)" -f $t)
        [W]::SendMessage($k, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null   # BM_CLICK
        Start-Sleep -Milliseconds 300
      }
    }
    foreach ($p in $clickPats) {
      if ($p -and $t -like "*$p*" -and $c -match 'Button') {
        Write-Output ("点击: [{0}] (BM_CLICK)" -f $t)
        [W]::SetForegroundWindow($h) | Out-Null
        [W]::SendMessage($k, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null   # BM_CLICK
        Start-Sleep -Milliseconds 800
      }
    }
  }
}
Write-Output "DONE"
