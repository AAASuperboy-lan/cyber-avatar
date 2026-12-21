# Crop the pet shell window and save it, so we can see what is missing (ASCII only)
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Drawing
$root = [System.Windows.Automation.AutomationElement]::RootElement
$wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
$hit = $null
foreach ($w in $wins) {
  try {
    if ($w.Current.ClassName -like '*WindowsForms*' -and $w.Current.BoundingRectangle.Width -gt 60) { $hit = $w; break }
  } catch {}
}
if (-not $hit) { Write-Output 'pet-window-not-found'; exit 1 }
$r = $hit.Current.BoundingRectangle
Write-Output ('rect ' + [int]$r.X + ',' + [int]$r.Y + ' ' + [int]$r.Width + 'x' + [int]$r.Height)
$bmp = New-Object System.Drawing.Bitmap ([int]$r.Width), ([int]$r.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen([int]$r.X, [int]$r.Y, 0, 0, $bmp.Size)
$out = '<repo>\data\screenshots\pet_shell.png'
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
Write-Output ('saved ' + $out)
