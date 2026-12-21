# Install the WSL platform package (msixbundle) and verify it (ASCII only)
# Usage: powershell -ExecutionPolicy Bypass -File tools\install_wsl_msix.ps1
$ErrorActionPreference = 'Continue'
$candidates = @(
  'D:\wsl\Microsoft.WSL.msixbundle',
  'D:\wsl\Microsoft.WSL_2.7.14.0_x64_ARM64.msixbundle',
  "$env:USERPROFILE\Downloads\Microsoft.WSL_2.7.14.0_x64_ARM64.msixbundle",
  "$env:USERPROFILE\Downloads\Microsoft.WSL.msixbundle"
)
$pkg = $null
foreach ($c in $candidates) { if (Test-Path $c) { $pkg = $c; break } }
if (-not $pkg) { Write-Output 'NO-PACKAGE'; exit 2 }
Write-Output ('package: ' + $pkg + ' (' + [math]::Round((Get-Item $pkg).Length / 1MB, 1) + ' MB)')

# stop the BITS job if it is still running
$jobs = @(Get-BitsTransfer -AllUsers -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -eq 'BITS Transfer' })
foreach ($j in $jobs) { try { Remove-BitsTransfer -BitsJob $j -ErrorAction SilentlyContinue } catch {} }

Write-Output 'installing...'
try {
  Add-AppxPackage -Path $pkg -ForceApplicationShutdown -ErrorAction Stop
  Write-Output 'INSTALL-OK'
} catch {
  Write-Output ('INSTALL-FAILED: ' + $_.Exception.Message)
  exit 3
}

Start-Sleep -Seconds 3
Get-AppxPackage -Name '*WindowsSubsystemForLinux*' | Select-Object Name, Version | Format-Table -AutoSize

Write-Output '--- wsl --status ---'
$o = "$env:TEMP\wsl_status_after.txt"
cmd /c "wsl --status > `"$o`" 2>&1"
if (Test-Path $o) { Get-Content $o | Select-Object -First 6 }

Write-Output '--- try start distro ---'
$o2 = "$env:TEMP\wsl_echo_after.txt"
cmd /c "wsl -d napcat-docker -e /bin/echo ALIVE > `"$o2`" 2>&1"
if (Test-Path $o2) { Get-Content $o2 | Select-Object -First 6 }
