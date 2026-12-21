# 把容器那条线拉起来：WSL 发行版 → dockerd → napcat 容器 → 等 Windows 侧 3001 有 listener
#
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File tools\napcat_container_up.ps1 [-WaitSeconds 120]
# 幂等：线路正常时立刻返回，不做任何事。
#
# !! 必须用新版 wsl：C:\Program Files\WSL\wsl.exe !!
#   System32\wsl.exe 是系统自带的旧版 WSL（10.0.19041，2023 年的），它起的 VM 用内置旧内核
#   5.10.16.3，而发行版里 /lib/modules 只有 6.18.x（新版 WSL 的内核）——内核和模块对不上，
#   iptables 加载不了 addrtype，dockerd 直接起不来：
#     failed to add jump rules to ipv4 NAT table ... iptables: Couldn't load match `addrtype'
#   而且旧版 WSL 不支持 systemd=true，systemd 也不会起。
#   2026-10-13 16:19 那条线路就是这么瘫的（保活脚本当时调的是 System32\wsl.exe）。
#   新版 wsl 起的 VM = 6.18.54.1 内核 + systemd ✔（wsl_keepalive_hidden.vbs 已同步改掉）。
#
# 另外：2026-10-12 起「Windows 原生 NapCat」（注入 QQ.exe，tools\napcat）已改名
#   tools\napcat.disabled 彻底禁用 —— 它和容器抢同一个 3001、同一个号，会互相踢下线。

param([int]$WaitSeconds = 120)

$root   = '<repo>'
$distro = 'napcat-docker'
$store  = 'C:\Program Files\WSL\wsl.exe'
$log    = Join-Path $root 'data\panel_log.txt'

if (Test-Path $store) { $wsl = $store } else { $wsl = 'wsl' }

function Say($s) {
  $line = '[' + (Get-Date -Format 'HH:mm:ss') + '] [napcat容器] ' + $s
  Write-Output $line
  try { Add-Content -Path $log -Value $line -Encoding UTF8 } catch { }
}
function WslRun([string[]]$a) { & $wsl @a 2>$null }
function Port3001() { return [bool](Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue) }

Say ('用的 wsl: ' + $wsl)
if (Port3001) { Say '线路已在（Windows 侧 3001 有监听），什么都不做'; exit 0 }

Say '3001 没监听，开始拉容器线路'
WslRun @('-d', $distro, '-u', 'root', '-e', 'true') | Out-Null

# 体检：内核 / 模块目录 / systemd 对不上时 dockerd 一定起不来，先讲清楚
$probe = (WslRun @('-d', $distro, '-u', 'root', '-e', 'sh', '-c', 'uname -r; ls -d /run/systemd/system >/dev/null 2>&1 && echo systemd-ok || echo no-systemd; ls /lib/modules 2>/dev/null | tr "\n" " "')) -join '|'
$parts  = $probe -split '\|'
$kernel = "$($parts[0])".Trim()
$sysd   = if ("$probe" -match 'systemd-ok') { 'yes' } else { 'no' }
$mods   = "$($parts[2])".Trim()
Say "内核=$kernel  systemd=$sysd  模块目录=$mods"
if ($mods -notmatch [regex]::Escape($kernel)) {
  Say '✗ 内核和模块目录对不上 —— dockerd 会起不来。八成是旧版 wsl(C:\Windows\System32\wsl.exe) 把 VM 拉起来了；改用 C:\Program Files\WSL\wsl.exe 重启 WSL（或重启机器）后重试'
}

$ok = $false
for ($i = 1; $i -le 30; $i++) {
  $d = (WslRun @('-d', $distro, '-u', 'root', '-e', 'sh', '-c', 'docker info >/dev/null 2>&1 && echo up || echo down')) -join ''
  if ($d.Trim() -eq 'up') { $ok = $true; Say "dockerd 已就绪（$($i * 3) 秒）"; break }
  Start-Sleep -Seconds 3
}
if (-not $ok) {
  Say 'dockerd 30 次都没起来 —— 进 WSL 看 systemctl --no-pager status docker 和 tail /var/log/dockerd.log'
  exit 1
}

$running = (WslRun @('-d', $distro, '-u', 'root', '-e', 'docker', 'inspect', '-f', '{{.State.Running}}', 'napcat')) -join ''
if ($running.Trim() -ne 'true') {
  Say 'napcat 容器没在跑，启动它'
  WslRun @('-d', $distro, '-u', 'root', '-e', 'docker', 'start', 'napcat') | Out-Null
} else {
  Say 'napcat 容器本来就在跑'
}

$deadline = (Get-Date).AddSeconds($WaitSeconds)
while ((Get-Date) -lt $deadline) {
  if (Port3001) { Say 'Windows 侧 3001 已监听 ✓（转发由 wslrelay 提供）'; exit 0 }
  Start-Sleep -Seconds 3
}
Say "等了 $WaitSeconds 秒，Windows 侧 3001 还是没监听 —— 要么容器里的号掉登录了要扫码，要么 WSL 的端口转发没起来（wslrelay 没进程就先 node tools\napcat_relay.mjs 顶一下）"
exit 2
