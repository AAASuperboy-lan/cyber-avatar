# 列出所有有标题的顶层窗口（ASCII 脚本，避免 PowerShell 引号/编码坑）
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$root = [System.Windows.Automation.AutomationElement]::RootElement
$wins = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
foreach ($w in $wins) {
  try {
    $n = $w.Current.Name
    $c = $w.Current.ClassName
    $b = $w.Current.BoundingRectangle
    if ($n -and $b.Width -gt 100) {
      Write-Output ("{0,-28} | {1} | {2}x{3} @ {4},{5}" -f $c, $n, [int]$b.Width, [int]$b.Height, [int]$b.X, [int]$b.Y)
    }
  } catch {}
}
