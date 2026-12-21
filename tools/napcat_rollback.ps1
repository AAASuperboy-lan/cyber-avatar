# tools\napcat_rollback.ps1 —— 把 NapCat 回滚到某次备份（默认用最近一次的 napcat_backup_*）
#
# 用法：
#   powershell -ExecutionPolicy Bypass -File tools\napcat_rollback.ps1                # 自动挑最新的备份
#   powershell -ExecutionPolicy Bypass -File tools\napcat_rollback.ps1 -Backup "tools\napcat_backup_20260925-143422"
#   powershell -ExecutionPolicy Bypass -File tools\napcat_rollback.ps1 -List          # 只列出可用备份
#
# 注意：
#   1) 请在 QQ / NapCat 停止时执行（native\*.node、NapCatWinBoot*.dll/exe 被运行中的 QQ 占用，运行时会拷不进去）。
#   2) 回滚只覆盖 tools\napcat 里的文件，不会删除 config\ 里你自己的账号配置；
#      但备份里也包含 config\，所以如果你想连配置一起回到当时的状态，加 -IncludeConfig。
#   3) 回滚前会把当前 tools\napcat 再备份一份到 tools\napcat_backup_<时间戳>\ （防止回滚本身出错）。
param(
  [string]$Backup = '',
  [switch]$List,
  [switch]$IncludeConfig,
  [switch]$Force
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)   # cyber-avatar
$nap  = Join-Path $root 'tools\napcat'

$backups = Get-ChildItem (Join-Path $root 'tools') -Directory -Filter 'napcat_backup_*' -ErrorAction SilentlyContinue |
           Sort-Object Name -Descending
if ($List -or -not $backups) {
  Write-Output '可用备份：'
  $backups | ForEach-Object { Write-Output ('  ' + $_.FullName) }
  if (-not $backups) { Write-Output '（没有找到 tools\napcat_backup_* ）'; exit 1 }
  if ($List) { exit 0 }
}

if (-not $Backup) { $src = $backups[0].FullName } else {
  $src = if ([System.IO.Path]::IsPathRooted($Backup)) { $Backup } else { Join-Path $root $Backup }
}
if (-not (Test-Path $src)) { Write-Output "找不到备份目录：$src"; exit 1 }

Write-Output "回滚来源：$src"
Write-Output "回滚目标：$nap"
Write-Output ("    该备份里的 napcat.mjs 大小 = " + (Get-Item (Join-Path $src 'napcat.mjs')).Length + " bytes")

if (-not $Force) {
  $ans = Read-Host '确认回滚？(输入 yes 继续)'
  if ($ans -ne 'yes') { Write-Output '已取消'; exit 0 }
}

# 1) 先把当前状态也存一份
$ts  = Get-Date -Format 'yyyyMMdd-HHmmss'
$pre = Join-Path $root "tools\napcat_backup_$ts"
New-Item -ItemType Directory -Force $pre | Out-Null
Copy-Item "$nap\*" $pre -Recurse -Force
Write-Output "当前状态已另存：$pre"

# 2) 覆盖回去
Copy-Item "$src\*" $nap -Recurse -Force
Write-Output '文件已覆盖。'

# 3) 除非明确要求，否则把 config\ 换回回滚前的版本（保住现有账号配置）
if (-not $IncludeConfig -and (Test-Path (Join-Path $pre 'config'))) {
  Copy-Item (Join-Path $pre 'config\*') (Join-Path $nap 'config') -Recurse -Force
  Write-Output 'config\ 已保留回滚前的账号配置（如需连配置一起回滚，加 -IncludeConfig）。'
}

$new = Get-Item (Join-Path $nap 'napcat.mjs')
Write-Output ("回滚完成：napcat.mjs = " + $new.Length + " bytes, sha512 = " + (Get-FileHash $new.FullName -Algorithm SHA512).Hash.ToLower())
Write-Output '接下来：重启 NapCat（主人双击桌面「启动NapCat」快捷方式），然后跑 node tools\check_poke_support.mjs 核对。'
