# Click QQ's login button via UI Automation (ASCII only). Print what we find first.
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::RootElement
$cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::NameProperty, 'QQ')
$wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
Write-Output '=== top-level windows ==='
foreach ($w in $wins) {
  try { Write-Output ('  [' + $w.Current.ClassName + '] ' + $w.Current.Name) } catch {}
}

$qqWin = $null
foreach ($w in $wins) {
  try { if ($w.Current.ProcessId -and (Get-Process -Id $w.Current.ProcessId -ErrorAction SilentlyContinue).ProcessName -eq 'QQ') { $qqWin = $w; break } } catch {}
}
if (-not $qqWin) { Write-Output 'QQ window not found'; exit 1 }
Write-Output ('QQ window: ' + $qqWin.Current.Name + ' class=' + $qqWin.Current.ClassName)

$btnCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
$buttons = $qqWin.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
Write-Output ('buttons found: ' + $buttons.Count)
$target = $null
foreach ($b in $buttons) {
  $n = ''
  try { $n = $b.Current.Name } catch {}
  if ($n) { Write-Output ('  - btn: ' + $n) }
  if ($n -match '登录' -and $n -match '^登录$') { $target = $b }
}
if (-not $target) {
  foreach ($b in $buttons) { try { if ($b.Current.Name -like '*登录*') { $target = $b; break } } catch {} }
}
if (-not $target) { Write-Output 'no login button'; exit 2 }
Write-Output ('invoking: ' + $target.Current.Name)
$pattern = $null
if ($target.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
  $pattern.Invoke()
  Write-Output 'invoked via InvokePattern'
} else {
  $r = $target.Current.BoundingRectangle
  Write-Output ('no InvokePattern; rect=' + $r.X + ',' + $r.Y + ' ' + $r.Width + 'x' + $r.Height)
}
