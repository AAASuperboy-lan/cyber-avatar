# Download native NapCat for Windows via BITS (ASCII only: PS 5.1 reads .ps1 as ANSI)
$ErrorActionPreference = 'Continue'
$dir = 'D:\napcat'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$log = '<repo>\data\tmp\napcat_dl.log'
function W($m) { Add-Content -LiteralPath $log -Value ((Get-Date -Format 'HH:mm:ss') + ' ' + $m) -Encoding UTF8 }

$targets = @(
  @{ name = 'NapCat.Shell.zip'; url = 'https://github.com/NapNeko/NapCatQQ/releases/download/v4.18.42/NapCat.Shell.zip' },
  @{ name = 'NapCat.Shell.Windows.OneKey.zip'; url = 'https://github.com/NapNeko/NapCatQQ/releases/download/v4.18.42/NapCat.Shell.Windows.OneKey.zip' }
)

Import-Module BitsTransfer -ErrorAction SilentlyContinue
foreach ($t in $targets) {
  $dst = Join-Path $dir $t.name
  if (Test-Path $dst) { W ('skip existing ' + $t.name); continue }
  W ('start ' + $t.name)
  $ok = $false
  for ($try = 1; $try -le 3 -and -not $ok; $try++) {
    try {
      $job = Start-BitsTransfer -Source $t.url -Destination $dst -Asynchronous -ErrorAction Stop
      while ($job.JobState -in @('Transferring', 'Connecting', 'Queued')) { Start-Sleep -Seconds 3; $job = Get-BitsTransfer -JobId $job.JobId }
      if ($job.JobState -eq 'Transferred') { Complete-BitsTransfer -BitsJob $job; $ok = $true }
      else { W ('  attempt ' + $try + ' state=' + $job.JobState); Remove-BitsTransfer -BitsJob $job -ErrorAction SilentlyContinue }
    } catch { W ('  attempt ' + $try + ' error: ' + $_.Exception.Message) }
  }
  if (Test-Path $dst) { W ('ok ' + $t.name + ' ' + [math]::Round((Get-Item $dst).Length / 1MB, 2) + 'MB') } else { W ('fail ' + $t.name) }
}
W 'done'
