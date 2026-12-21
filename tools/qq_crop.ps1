# Crop the QQ window (via UIA rect) and save it, so vision sees only QQ's UI (ASCII only)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing
$root = [System.Windows.Automation.AutomationElement]::RootElement
$wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
$qq = $null
foreach ($w in $wins) {
  try {
    $p = Get-Process -Id $w.Current.ProcessId -ErrorAction SilentlyContinue
    if ($p -and $p.ProcessName -eq 'QQ' -and $w.Current.BoundingRectangle.Width -gt 200) { $qq = $w; break }
  } catch {}
}
if (-not $qq) { Write-Output 'QQ window not found'; exit 1 }
$r = $qq.Current.BoundingRectangle
Write-Output ('rect=' + [int]$r.X + ',' + [int]$r.Y + ' ' + [int]$r.Width + 'x' + [int]$r.Height + ' name=' + $qq.Current.Name)

$bmp = New-Object System.Drawing.Bitmap ([int]$r.Width), ([int]$r.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen([int]$r.X, [int]$r.Y, 0, 0, $bmp.Size)
$out = '<repo>\data\screenshots\qq_window.png'
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output ('saved ' + $out)
Write-Output ('rectjson ' + [int]$r.X + ' ' + [int]$r.Y + ' ' + [int]$r.Width + ' ' + [int]$r.Height)
