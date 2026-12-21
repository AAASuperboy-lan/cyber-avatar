# -*- coding: utf-8 -*-
# Measure CPU oscillation (is the fan pulsing?) and find periodic CPU eaters. ASCII only.
$vals = @()
for ($i = 0; $i -lt 15; $i++) {
  $v = (Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -ErrorAction SilentlyContinue | Where-Object Name -eq '_Total').PercentProcessorTime
  $vals += [int]$v
  Start-Sleep -Milliseconds 2000
}
Write-Output ('samples: ' + ($vals -join ' '))
$min = ($vals | Measure-Object -Minimum).Minimum
$max = ($vals | Measure-Object -Maximum).Maximum
$avg = [int](($vals | Measure-Object -Average).Average)
Write-Output ("min=$min% max=$max% avg=$avg%")

Write-Output '--- top CPU in 8s ---'
$p1 = Get-Process | Select-Object Id, Name, CPU
Start-Sleep -Seconds 8
$p2 = Get-Process | Select-Object Id, Name, CPU
$map = @{}
foreach ($p in $p1) { $map[$p.Id] = $p.CPU }
$rows = foreach ($p in $p2) {
  $prev = 0
  if ($map.ContainsKey($p.Id)) { $prev = $map[$p.Id] }
  $d = $p.CPU - $prev
  if ($d -gt 0.05) { [pscustomobject]@{ Name = $p.Name; Id = $p.Id; Pct = [int]($d / 8 * 100) } }
}
$rows | Sort-Object Pct -Descending | Select-Object -First 8 | Format-Table -AutoSize

Write-Output '--- powershell spawn count in last 2 min (watchdog churn) ---'
$cut = (Get-Date).AddMinutes(-2)
$ps = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CreationDate -gt $cut })
Write-Output ('powershell started in 2min: ' + $ps.Count)
