# 2026-10-31 尝试把 napcat-docker 拉起来（参数名别再叫 $args —— 那是 PowerShell 的自动变量，会静默变空）
$out = '<repo>\data\tmp\wsl_try.md'
function W($m) { Add-Content -LiteralPath $out -Value $m -Encoding UTF8 }
Set-Content -LiteralPath $out -Value ("# WSL 尝试 " + (Get-Date -Format 'HH:mm:ss')) -Encoding UTF8

function Try-Wsl {
  param([string[]] $WslArgs, [int] $Sec = 25)
  $o = Join-Path $env:TEMP ('wt_' + [guid]::NewGuid().ToString('N') + '.txt')
  $e = "$o.err"
  $p = Start-Process -FilePath 'wsl.exe' -ArgumentList $WslArgs -PassThru -WindowStyle Hidden -RedirectStandardOutput $o -RedirectStandardError $e
  $finished = $p.WaitForExit($Sec * 1000)
  if (-not $finished) { try { $p.Kill() } catch {} }
  $txt = ''
  foreach ($f in @($o, $e)) {
    if (Test-Path $f) {
      $b = [System.IO.File]::ReadAllBytes($f)
      $txt += (( [System.Text.Encoding]::Unicode.GetString($b) ) -replace "`0", '')
    }
  }
  return ("[{0}] exit={1} timeout={2} :: {3}" -f ($WslArgs -join ' '), $p.ExitCode, (-not $finished), (($txt -replace '\s+', ' ').Trim()))
}

W ('1 terminate : ' + (Try-Wsl @('--terminate', 'napcat-docker') 20))
Start-Sleep -Seconds 3
W ('2 shutdown  : ' + (Try-Wsl @('--shutdown') 20))
Start-Sleep -Seconds 4
W ('3 start     : ' + (Try-Wsl @('-d', 'napcat-docker', '-e', '/bin/echo', 'alive') 30))
Start-Sleep -Seconds 2
W ('4 list      : ' + (Try-Wsl @('-l', '-v') 15))
W ('5 3001      : ' + $(if (Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue) { '监听中' } else { '没监听' }))
W ('完成 ' + (Get-Date -Format 'HH:mm:ss'))
