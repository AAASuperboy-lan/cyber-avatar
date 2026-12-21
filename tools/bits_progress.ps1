# 报告 BITS 下载进度（ASCII only）
$jobs = @(Get-BitsTransfer -AllUsers -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -eq 'BITS Transfer' })
if ($jobs.Count -eq 0) {
  Write-Output 'NO-JOB'
  $f = '<repo>\data\tmp\Microsoft.WSL.msixbundle'
  if (Test-Path $f) { Write-Output ('FILE ' + [math]::Round((Get-Item $f).Length / 1MB, 1) + ' MB') } else { Write-Output 'NO-FILE' }
  exit 0
}
foreach ($j in $jobs) {
  $mb = [math]::Round($j.BytesTransferred / 1MB, 1)
  $tot = [math]::Round($j.BytesTotal / 1MB, 1)
  Write-Output ($j.JobState + ' ' + $mb + '/' + $tot + ' MB')
  if ($j.JobState -eq 'Transferred') { Complete-BitsTransfer -BitsJob $j; Write-Output 'COMPLETED' }
}
