# 赛博分身 · 桌面控制台（原生窗口，多标签，零网页依赖）
param([switch]$SelfTest)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$Root = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path))
$Data = Join-Path $Root 'data'
$StatusFile   = Join-Path $Data 'status.json'
$CmdFile      = Join-Path $Data 'panel_cmd.jsonl'
$LogFile      = Join-Path $Data 'panel_log.txt'
$ControlFile  = Join-Path $Data 'control.json'
$PidFile      = Join-Path $Data 'bot.pid'
$CfgFile      = Join-Path $Root 'config.json'
New-Item -ItemType Directory -Force -Path $Data | Out-Null

$script:QQ = '100000001'
try { $script:QQ = (Get-Content $CfgFile -Raw -Encoding UTF8 | ConvertFrom-Json).owner_qq } catch {}

function Send-Cmd([string]$text) {
  $line = ($text -replace '\r?\n', ' ').Trim()
  if ($line) { Add-Content -Path $CmdFile -Value $line -Encoding UTF8 }
}
function Set-Avatar([bool]$on) {
  $json = if ($on) { '{"avatar_active":true}' } else { '{"avatar_active":false}' }
  [System.IO.File]::WriteAllText($ControlFile, $json, (New-Object System.Text.UTF8Encoding($false)))
  Send-Cmd $(if ($on) { '接管' } else { '回归' })
}
function Get-Status { if (Test-Path $StatusFile) { try { return Get-Content $StatusFile -Raw -Encoding UTF8 | ConvertFrom-Json } catch { return $null } } return $null }
function Bot-Running {
  if (-not (Test-Path $PidFile)) { return $false }
  $id = (Get-Content $PidFile -Raw).Trim()
  if (-not $id) { return $false }
  return [bool](Get-Process -Id ([int]$id) -ErrorAction SilentlyContinue)
}
function Test-Port([int]$port) { return (Test-NetConnection -ComputerName 127.0.0.1 -Port $port -InformationLevel Quiet -WarningAction SilentlyContinue) }
function Log-Tail([int]$n) { if (Test-Path $LogFile) { return (Get-Content $LogFile -Tail $n -Encoding UTF8) -join "`r`n" } return '' }

$font = New-Object System.Drawing.Font('Microsoft YaHei UI', 9.5)
$mono = New-Object System.Drawing.Font('Consolas', 9)

$form = New-Object System.Windows.Forms.Form
$form.Text = '赛博分身 · 控制台'
$form.Size = New-Object System.Drawing.Size(880, 660)
$form.MinimumSize = New-Object System.Drawing.Size(760, 560)
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$form.Font = $font
$form.Add_Shown({ $form.Activate(); $form.BringToFront() })

$tabs = New-Object System.Windows.Forms.TabControl
$tabs.Dock = 'Fill'
$form.Controls.Add($tabs)

function New-Tab($name) { $t = New-Object System.Windows.Forms.TabPage; $t.Text = $name; $tabs.TabPages.Add($t); return $t }

# ---------------- 总览 ----------------
$tabHome = New-Tab '总览'
$lblStat = New-Object System.Windows.Forms.Label
$lblStat.Location = New-Object System.Drawing.Point(10, 10); $lblStat.Size = New-Object System.Drawing.Size(830, 150)
$lblStat.BorderStyle = 'FixedSingle'; $lblStat.Font = $font
$tabHome.Controls.Add($lblStat)

function Add-Btn($parent, $text, $x, $y, $w, $h, $handler) {
  $b = New-Object System.Windows.Forms.Button
  $b.Text = $text; $b.Font = $font
  $b.Location = New-Object System.Drawing.Point($x, $y); $b.Size = New-Object System.Drawing.Size($w, $h)
  $b.Add_Click($handler); $parent.Controls.Add($b) | Out-Null
}

Add-Btn $tabHome '① 拉起 NapCat（容器线路）' 10 172 240 40 {
  # 2026-10-12：原生 NapCat（注入 QQ.exe）已禁用，只拉容器线；不需要管理员、没有 UAC
  $bat = Join-Path $Root 'data\tmp\wsl_napcat_start.bat'
  try { Start-Process -FilePath $bat -WindowStyle Hidden
        [System.Windows.Forms.MessageBox]::Show('已请求拉起 NapCat 容器线路（WSL→dockerd→napcat 容器，后台执行）。若容器里的号掉登录，需要扫码。', '提示') | Out-Null }
  catch { [System.Windows.Forms.MessageBox]::Show('启动失败：' + $_.Exception.Message, '错误') | Out-Null }
}
Add-Btn $tabHome '② 启动分身' 260 172 150 40 {
  if (Bot-Running) { [System.Windows.Forms.MessageBox]::Show('分身已在运行。', '提示') | Out-Null; return }
  $node = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $node) { [System.Windows.Forms.MessageBox]::Show('未找到 node.exe', '错误') | Out-Null; return }
  $p = Start-Process -FilePath $node -ArgumentList 'src\index.js' -WorkingDirectory $Root -PassThru -WindowStyle Minimized
  Set-Content -Path $PidFile -Value $p.Id -Encoding ASCII
  [System.Windows.Forms.MessageBox]::Show('分身已启动（窗口最小化在任务栏）。', '提示') | Out-Null
}
Add-Btn $tabHome '⏹ 停止分身' 420 172 130 40 {
  if (-not (Bot-Running)) { [System.Windows.Forms.MessageBox]::Show('分身未在运行。', '提示') | Out-Null; return }
  Stop-Process -Id ([int](Get-Content $PidFile -Raw).Trim()) -Force -ErrorAction SilentlyContinue
  Remove-Item $PidFile -ErrorAction SilentlyContinue
}
Add-Btn $tabHome '🟢 接管（开始说话）' 560 172 140 40 { Set-Avatar $true }
Add-Btn $tabHome '⚪ 回归（停止说话）' 710 172 140 40 { Set-Avatar $false }

# 🗑 2026-10-16（爸爸："总览页的「群列表」是多余的"）：原来这里的 '群列表' 删了 ——
#   它 Send-Cmd '群列表' 跟「群管理」页那个「🔁 从QQ拉取群列表」**是同一句**，功能完全重复，
#   留一个就够（「群管理」页那个一个字没动）。后端 Send("群列表") 链路也没动。
# 🧭 2026-10-16（爸爸的决定）：原在这排的 '测试 AI' **搬到「设置」页**去了（见下面 $tabSet 那个同名按钮）——
#   日常操作台不占它的版面，排查模型链路时到「设置」页找得到。动作没变，还是 Send-Cmd '测试'。
# 🧹 2026-10-16（爸爸："（一键刷新说话风格）这个功能其实不用放在明面上吧"）：
#   原来这里有个 '一键刷新风格/Qwen' 按钮（250 222 200 34），跑 tools\refresh_style.ps1。
#   它是**维护用**功能，已经从界面上摘掉；后端脚本 refresh_style.ps1 一个字没动。
#   要跑就命令行：tools\刷新说话风格.bat  或  node tools\build_profile.mjs
# 📐 2026-10-16：这一排剩下的两个按钮**靠左挨着排**（x=10 起、间距 10），不再留中段空档。
Add-Btn $tabHome '打开数据文件夹' 10 222 150 34 { Start-Process explorer.exe $Data }
Add-Btn $tabHome '打开项目目录' 170 222 150 34 { Start-Process explorer.exe $Root }

$lblHint = New-Object System.Windows.Forms.Label
$lblHint.Text = '使用顺序：① 启动 NapCat（UAC 点是 + 登录小号）→ ② 启动分身 → 群管理里允许目标群 → 🟢接管 后才会说话'
$lblHint.Location = New-Object System.Drawing.Point(10, 266); $lblHint.Size = New-Object System.Drawing.Size(840, 22)
$lblHint.ForeColor = [System.Drawing.Color]::DimGray
$tabHome.Controls.Add($lblHint)

# ---------------- 群管理 ----------------
$tabGroups = New-Tab '群管理'
$cmbGroups = New-Object System.Windows.Forms.ComboBox
$cmbGroups.Location = New-Object System.Drawing.Point(10, 14); $cmbGroups.Size = New-Object System.Drawing.Size(420, 26)
$cmbGroups.DropDownStyle = 'DropDownList'; $cmbGroups.Font = $font
$tabGroups.Controls.Add($cmbGroups)
Add-Btn $tabGroups '🔁 从QQ拉取群列表' 440 12 170 30 { Send-Cmd '群列表' }
Add-Btn $tabGroups '刷新' 620 12 80 30 { Refresh-UI }

$lblNick2 = New-Object System.Windows.Forms.Label
$lblNick2.Text = '我在该群的昵称（大号在该群的名字，用于识别“有人喊你”）：'
$lblNick2.Location = New-Object System.Drawing.Point(10, 54); $lblNick2.Size = New-Object System.Drawing.Size(420, 22)
$tabGroups.Controls.Add($lblNick2)
$tbNick = New-Object System.Windows.Forms.TextBox
$tbNick.Location = New-Object System.Drawing.Point(10, 78); $tbNick.Size = New-Object System.Drawing.Size(300, 26); $tbNick.Font = $font
$tabGroups.Controls.Add($tbNick)

Add-Btn $tabGroups '✔ 允许该群' 320 76 120 30 { if ($cmbGroups.SelectedItem) { $gid = $cmbGroups.SelectedItem.ToString().Split('|')[0]; Send-Cmd ('允许群 ' + $gid + ' ' + $tbNick.Text.Trim()) } }
Add-Btn $tabGroups '✘ 禁止该群' 450 76 120 30 { if ($cmbGroups.SelectedItem) { $gid = $cmbGroups.SelectedItem.ToString().Split('|')[0]; Send-Cmd ('禁止群 ' + $gid) } }
Add-Btn $tabGroups '学群规' 580 76 100 30 { if ($cmbGroups.SelectedItem) { $gid = $cmbGroups.SelectedItem.ToString().Split('|')[0]; Send-Cmd ('重学群规 ' + $gid) } }
Add-Btn $tabGroups '看该群消息' 690 76 140 30 { if ($cmbGroups.SelectedItem) { $GLOBAL:gidForMsg = $cmbGroups.SelectedItem.ToString().Split('|')[0]; $tabs.SelectedTab = $tabMsg } }

$lvGroups = New-Object System.Windows.Forms.ListView
$lvGroups.Location = New-Object System.Drawing.Point(10, 118); $lvGroups.Size = New-Object System.Drawing.Size(830, 400)
$lvGroups.View = 'Details'; $lvGroups.FullRowSelect = $true; $lvGroups.GridLines = $true
[void]$lvGroups.Columns.Add('群名', 260)
[void]$lvGroups.Columns.Add('群号', 130)
[void]$lvGroups.Columns.Add('状态', 120)
[void]$lvGroups.Columns.Add('我在该群昵称', 200)
[void]$lvGroups.Columns.Add('群规', 90)
$tabGroups.Controls.Add($lvGroups)

# ---------------- 指令台 ----------------
$tabCmd = New-Tab '指令台'
$tbCmd = New-Object System.Windows.Forms.TextBox
$tbCmd.Location = New-Object System.Drawing.Point(10, 14); $tbCmd.Size = New-Object System.Drawing.Size(640, 26); $tbCmd.Font = $font
$tabCmd.Controls.Add($tbCmd)
Add-Btn $tabCmd '发送指令' 660 12 100 30 { Send-Cmd $tbCmd.Text; $tbCmd.Text = '' }
Add-Btn $tabCmd '状态' 10 50 90 30 { Send-Cmd '状态' }
Add-Btn $tabCmd '群列表' 110 50 90 30 { Send-Cmd '群列表' }
Add-Btn $tabCmd '帮助' 210 50 90 30 { Send-Cmd '帮助' }
Add-Btn $tabCmd '测试AI' 310 50 90 30 { Send-Cmd '测试' }
Add-Btn $tabCmd '重载配置' 410 50 100 30 { Send-Cmd '重载配置' }
$rtCmdOut = New-Object System.Windows.Forms.RichTextBox
$rtCmdOut.Location = New-Object System.Drawing.Point(10, 90); $rtCmdOut.Size = New-Object System.Drawing.Size(750, 430)
$rtCmdOut.ReadOnly = $true; $rtCmdOut.Font = $mono; $rtCmdOut.ScrollBars = 'Vertical'
$tabCmd.Controls.Add($rtCmdOut)

# ---------------- 消息流 ----------------
$tabMsg = New-Tab '消息流'
$cmbMsgGroup = New-Object System.Windows.Forms.ComboBox
$cmbMsgGroup.Location = New-Object System.Drawing.Point(10, 14); $cmbMsgGroup.Size = New-Object System.Drawing.Size(380, 26)
$cmbMsgGroup.DropDownStyle = 'DropDownList'; $cmbMsgGroup.Font = $font
$tabMsg.Controls.Add($cmbMsgGroup)
Add-Btn $tabMsg '刷新' 400 12 90 30 { Refresh-UI }
$tbSay = New-Object System.Windows.Forms.TextBox
$tbSay.Location = New-Object System.Drawing.Point(10, 50); $tbSay.Size = New-Object System.Drawing.Size(600, 26); $tbSay.Font = $font
$tabMsg.Controls.Add($tbSay)
Add-Btn $tabMsg '以分身身份发送' 620 48 140 30 {
  if ($cmbMsgGroup.SelectedItem -and $tbSay.Text.Trim()) {
    $gid = $cmbMsgGroup.SelectedItem.ToString().Split('|')[0]
    Send-Cmd ('说 ' + $gid + ' ' + $tbSay.Text.Trim())
  }
}
$lbMsg = New-Object System.Windows.Forms.ListBox
$lbMsg.Location = New-Object System.Drawing.Point(10, 90); $lbMsg.Size = New-Object System.Drawing.Size(750, 430)
$lbMsg.Font = $mono
$tabMsg.Controls.Add($lbMsg)
$lblMsgNote = New-Object System.Windows.Forms.Label
$lblMsgNote.Text = '（只显示本群记录，绝不与其他群混用；上下滑动查看）'
$lblMsgNote.Location = New-Object System.Drawing.Point(460, 18); $lblMsgNote.Size = New-Object System.Drawing.Size(300, 20)
$lblMsgNote.ForeColor = [System.Drawing.Color]::DimGray
$tabMsg.Controls.Add($lblMsgNote)

# ---------------- 记忆 ----------------
$tabMem = New-Tab '记忆'
$lblG = New-Object System.Windows.Forms.Label
$lblG.Text = '全局记忆（所有群共享）：'; $lblG.Location = New-Object System.Drawing.Point(10, 10); $lblG.Size = New-Object System.Drawing.Size(300, 20)
$tabMem.Controls.Add($lblG)
$txtGMem = New-Object System.Windows.Forms.TextBox
$txtGMem.Location = New-Object System.Drawing.Point(10, 34); $txtGMem.Size = New-Object System.Drawing.Size(750, 90)
$txtGMem.Multiline = $true; $txtGMem.ReadOnly = $true; $txtGMem.ScrollBars = 'Vertical'; $txtGMem.Font = $mono
$tabMem.Controls.Add($txtGMem)
$tbGAdd = New-Object System.Windows.Forms.TextBox
$tbGAdd.Location = New-Object System.Drawing.Point(10, 132); $tbGAdd.Size = New-Object System.Drawing.Size(600, 26)
$tabMem.Controls.Add($tbGAdd)
Add-Btn $tabMem '追加全局记忆' 620 130 140 30 { if ($tbGAdd.Text.Trim()) { Send-Cmd ('记忆 ' + $tbGAdd.Text.Trim()); $tbGAdd.Text = '' } }

$lblL = New-Object System.Windows.Forms.Label
$lblL.Text = '本群专属记忆：'; $lblL.Location = New-Object System.Drawing.Point(10, 172); $lblL.Size = New-Object System.Drawing.Size(300, 20)
$tabMem.Controls.Add($lblL)
$cmbMemGroup = New-Object System.Windows.Forms.ComboBox
$cmbMemGroup.Location = New-Object System.Drawing.Point(10, 196); $cmbMemGroup.Size = New-Object System.Drawing.Size(380, 26)
$cmbMemGroup.DropDownStyle = 'DropDownList'; $cmbMemGroup.Font = $font
$tabMem.Controls.Add($cmbMemGroup)
Add-Btn $tabMem '刷新' 400 194 90 30 { Refresh-UI }
$txtLMem = New-Object System.Windows.Forms.TextBox
$txtLMem.Location = New-Object System.Drawing.Point(10, 232); $txtLMem.Size = New-Object System.Drawing.Size(750, 130)
$txtLMem.Multiline = $true; $txtLMem.ReadOnly = $true; $txtLMem.ScrollBars = 'Vertical'; $txtLMem.Font = $mono
$tabMem.Controls.Add($txtLMem)
$tbLAdd = New-Object System.Windows.Forms.TextBox
$tbLAdd.Location = New-Object System.Drawing.Point(10, 372); $tbLAdd.Size = New-Object System.Drawing.Size(480, 26)
$tabMem.Controls.Add($tbLAdd)
Add-Btn $tabMem '追加到本群' 500 370 120 30 {
  if ($cmbMemGroup.SelectedItem -and $tbLAdd.Text.Trim()) {
    Send-Cmd ('记住群 ' + $cmbMemGroup.SelectedItem.ToString().Split('|')[0] + ' ' + $tbLAdd.Text.Trim()); $tbLAdd.Text = ''
  }
}
$tbPerson = New-Object System.Windows.Forms.TextBox
$tbPerson.Location = New-Object System.Drawing.Point(10, 410); $tbPerson.Size = New-Object System.Drawing.Size(480, 26)
$tabMem.Controls.Add($tbPerson)
Add-Btn $tabMem '记群友（QQ或昵称 描述）' 500 408 240 30 {
  if ($cmbMemGroup.SelectedItem -and $tbPerson.Text.Trim()) {
    $v = $tbPerson.Text.Trim(); $i = $v.IndexOf(' ')
    $who = if ($i -lt 0) { $v } else { $v.Substring(0, $i) }
    $body = if ($i -lt 0) { '' } else { $v.Substring($i + 1) }
    Send-Cmd ('记人 ' + $cmbMemGroup.SelectedItem.ToString().Split('|')[0] + ' ' + $who + ' ' + $body); $tbPerson.Text = ''
  }
}

# ---------------- 设置 ----------------
$tabSet = New-Tab '设置'
function Add-Label($parent, $text, $x, $y) { $l = New-Object System.Windows.Forms.Label; $l.Text = $text; $l.Location = New-Object System.Drawing.Point($x, $y); $l.Size = New-Object System.Drawing.Size(230, 20); $parent.Controls.Add($l) }
function Add-Num($parent, $x, $y, $val) { $n = New-Object System.Windows.Forms.NumericUpDown; $n.Location = New-Object System.Drawing.Point($x, $y); $n.Size = New-Object System.Drawing.Size(110, 26); $n.Maximum = 100000; $n.Value = [decimal]$val; $parent.Controls.Add($n); return $n }
Add-Label $tabSet '每群每小时发言上限' 10 12;   $numCap    = Add-Num $tabSet 10 34 10
Add-Label $tabSet '群内冷却（秒）' 140 12;      $numCool   = Add-Num $tabSet 140 34 20
Add-Label $tabSet '思考延迟最小（秒）' 270 12;  $numDMin   = Add-Num $tabSet 270 34 2
Add-Label $tabSet '思考延迟最大（秒）' 400 12;  $numDMax   = Add-Num $tabSet 400 34 8
Add-Label $tabSet '大号在线不抢话（秒）' 530 12; $numPause  = Add-Num $tabSet 530 34 180
Add-Label $tabSet '撤回窗口（秒）' 660 12;      $numRecall = Add-Num $tabSet 660 34 600

Add-Label $tabSet '活跃时段（如 20-24,9-12；留空=全天）' 10 74
$tbHours = New-Object System.Windows.Forms.TextBox
$tbHours.Location = New-Object System.Drawing.Point(10, 96); $tbHours.Size = New-Object System.Drawing.Size(300, 26)
$tabSet.Controls.Add($tbHours)
Add-Label $tabSet '主导 AI' 330 74
$cmbPrimary = New-Object System.Windows.Forms.ComboBox
$cmbPrimary.Location = New-Object System.Drawing.Point(330, 96); $cmbPrimary.Size = New-Object System.Drawing.Size(160, 26)
$cmbPrimary.DropDownStyle = 'DropDownList'; [void]$cmbPrimary.Items.AddRange(@('deepseek', 'local')); $tabSet.Controls.Add($cmbPrimary)
Add-Label $tabSet 'DeepSeek 模型' 510 74
$tbDsModel = New-Object System.Windows.Forms.TextBox
$tbDsModel.Location = New-Object System.Drawing.Point(510, 96); $tbDsModel.Size = New-Object System.Drawing.Size(160, 26); $tabSet.Controls.Add($tbDsModel)
Add-Label $tabSet '本地兜底模型' 690 74
$tbLocalModel = New-Object System.Windows.Forms.TextBox
$tbLocalModel.Location = New-Object System.Drawing.Point(690, 96); $tbLocalModel.Size = New-Object System.Drawing.Size(140, 26); $tabSet.Controls.Add($tbLocalModel)

Add-Btn $tabSet '💾 保存设置（写入 config.json 并重载）' 10 140 300 36 {
  try {
    $cfg = Get-Content $CfgFile -Raw -Encoding UTF8 | ConvertFrom-Json
    $cfg.behavior.hourly_msg_cap = [int]$numCap.Value
    $cfg.behavior.group_cooldown_seconds = [int]$numCool.Value
    $cfg.behavior.reply_delay_min = [int]$numDMin.Value
    $cfg.behavior.reply_delay_max = [int]$numDMax.Value
    $cfg.behavior.owner_active_pause_sec = [int]$numPause.Value
    $cfg.behavior.recall_window_seconds = [int]$numRecall.Value
    $cfg.primary_llm = $cmbPrimary.SelectedItem
    $cfg.deepseek.model = $tbDsModel.Text.Trim()
    $cfg.local_llm.model = $tbLocalModel.Text.Trim()
    $hours = @()
    if ($tbHours.Text.Trim()) {
      foreach ($seg in $tbHours.Text.Split(',')) {
        $p = $seg.Split('-'); if ($p.Count -eq 2) { $hours += ,@([int]$p[0], [int]$p[1]) }
      }
    }
    $cfg.behavior.active_hours = $hours
    $json = $cfg | ConvertTo-Json -Depth 12
    [System.IO.File]::WriteAllText($CfgFile, $json, (New-Object System.Text.UTF8Encoding($false)))
    Send-Cmd '重载配置'
    [System.Windows.Forms.MessageBox]::Show('已保存并重载配置。', '提示') | Out-Null
  } catch { [System.Windows.Forms.MessageBox]::Show('保存失败：' + $_.Exception.Message, '错误') | Out-Null }
}
Add-Btn $tabSet '打开 config.json' 330 140 150 36 { Start-Process notepad.exe $CfgFile }
Add-Btn $tabSet '打开风格档案' 490 140 150 36 { Start-Process notepad.exe (Join-Path $Data 'persona\style.md') }
Add-Btn $tabSet '打开Qwen训练包' 650 140 180 36 { Start-Process explorer.exe (Join-Path $Data 'qwen_training') }
# 🧭 2026-10-16（爸爸的决定）：「测试 AI」从「总览」页搬到这里 —— 日常不占总览的版面，
#   排查模型链路时在「设置」页找得到。动作与原来**完全一样**：Send-Cmd '测试'（后端 /^(测试|ping)$/ 没动）。
#   放在保存/打开那排下面一行（y=190），高度 36 跟这一页其它按钮一致。
Add-Btn $tabSet '测试 AI' 10 190 110 36 { Send-Cmd '测试' }

# ---------------- 日志 ----------------
$tabLog = New-Tab '日志'
$rtLog = New-Object System.Windows.Forms.RichTextBox
$rtLog.Dock = 'Fill'; $rtLog.ReadOnly = $true; $rtLog.Font = $mono; $rtLog.ScrollBars = 'Vertical'
$tabLog.Controls.Add($rtLog)

# ---------------- 刷新逻辑 ----------------
$script:gidForMsg = ''

function Refresh-UI {
  $st = Get-Status
  $nap = if (Test-Port 3001) { '已连接' } else { '未连接' }
  $bot = if (Bot-Running) { '运行中' } else { '未启动' }
  $lines = @()
  if ($st) {
    $engine = if ($st.engine -eq 'local') { '本地Qwen兜底' } else { 'DeepSeek（主）' }
    $lines += "说话开关：$(if ($st.avatarActive) { '🟢 接管中' } else { '⚪ 待命（不会说话）' })     分身进程：$bot     NapCat：$nap"
    $lines += "模仿对象（大号）：$($st.targetQQ)      遥控（小号）：$($st.ownerQQ)"
    $lines += "主导 AI：$engine      本地模型：$($st.localModel)      风格档案：$(if ($st.styleProfile) { '已生成 ✔' } else { '未生成 ✘' })"
    $lines += "运行时长：$([math]::Floor(($st.uptimeSec)/60)) 分钟      最近事件：$($st.lastEvent)"
    $groups = @($st.groups)
    $lines += "已配置群（$($groups.Count)）：" + (($groups | ForEach-Object { "$($_.name)($($_.group_id))" + $(if ($_.allowed) { '✅' } else { '🚫' }) }) -join '  ')
    # 群列表
    $sel = ''
    if ($cmbGroups.SelectedItem) { $sel = $cmbGroups.SelectedItem.ToString() }
    $cmbGroups.Items.Clear(); $cmbMsgGroup.Items.Clear(); $cmbMemGroup.Items.Clear()
    $lvGroups.Items.Clear()
    foreach ($g in $groups) {
      $item = "$($g.group_id)|$($g.name)"
      [void]$cmbGroups.Items.Add($item); [void]$cmbMsgGroup.Items.Add($item); [void]$cmbMemGroup.Items.Add($item)
      $row = New-Object System.Windows.Forms.ListViewItem($g.name)
      [void]$row.SubItems.Add($g.group_id)
      [void]$row.SubItems.Add($(if ($g.allowed) { '已允许' } else { '未允许' }) + $(if ($g.outed) { '/已自曝' } else { '' }))
      [void]$row.SubItems.Add($g.nickname)
      [void]$row.SubItems.Add($(if ($g.has_rules) { '有' } else { '无' }))
      [void]$lvGroups.Items.Add($row)
    }
    if ($sel -and $cmbGroups.Items.Contains($sel)) { $cmbGroups.SelectedItem = $sel }
    if ($st.ownerQQ) { $script:QQ = $st.ownerQQ }
  } else {
    $lblStat.Text = "分身进程：$bot     NapCat：$nap`r`n（状态文件还没生成：先点【② 启动分身】）"
  }
  # 设置回填
  try {
    $cfg = Get-Content $CfgFile -Raw -Encoding UTF8 | ConvertFrom-Json
    $numCap.Value = [decimal]$cfg.behavior.hourly_msg_cap
    $numCool.Value = [decimal]$cfg.behavior.group_cooldown_seconds
    $numDMin.Value = [decimal]$cfg.behavior.reply_delay_min
    $numDMax.Value = [decimal]$cfg.behavior.reply_delay_max
    $numPause.Value = [decimal]$cfg.behavior.owner_active_pause_sec
    $numRecall.Value = [decimal]$cfg.behavior.recall_window_seconds
    $tbHours.Text = (($cfg.behavior.active_hours | ForEach-Object { "$($_[0])-$($_[1])" }) -join ',')
    $cmbPrimary.SelectedItem = if ($cfg.primary_llm) { $cfg.primary_llm } else { 'deepseek' }
    $tbDsModel.Text = $cfg.deepseek.model
    $tbLocalModel.Text = $cfg.local_llm.model
    if ($lblStat.Text -eq '' -or $lines.Count -gt 0) { $lblStat.Text = $lines -join "`r`n" }
  } catch {}
  # 日志
  $logText = Log-Tail 120
  if ($rtLog.Text -ne $logText) { $rtLog.Text = $logText; $rtLog.SelectionStart = $rtLog.Text.Length; $rtLog.ScrollToCaret() }
  $cmdText = Log-Tail 60
  if ($rtCmdOut.Text -ne $cmdText) { $rtCmdOut.Text = $cmdText; $rtCmdOut.SelectionStart = $rtCmdOut.Text.Length; $rtCmdOut.ScrollToCaret() }
  # 消息流
  $gid = $script:gidForMsg
  if (-not $gid -and $cmbMsgGroup.SelectedItem) { $gid = $cmbMsgGroup.SelectedItem.ToString().Split('|')[0] }
  if ($gid) {
    $f = Join-Path $Data ("logs\" + $gid + '.jsonl')
    if (Test-Path $f) {
      $rows = Get-Content $f -Tail 60 -Encoding UTF8 | ForEach-Object { try { $_ | ConvertFrom-Json } catch {} }
      $lbMsg.Items.Clear()
      foreach ($r in $rows) {
        $t = if ($r.t) { ([datetimeoffset]::FromUnixTimeMilliseconds([long]$r.t)).LocalDateTime.ToString('HH:mm:ss') } else { '' }
        $who = if ($r.self) { '分身/我' } else { $r.name }
        [void]$lbMsg.Items.Add("[$t] $who：$($r.text)")
      }
    }
  }
  # 记忆
  $mg = if ($cmbMemGroup.SelectedItem) { $cmbMemGroup.SelectedItem.ToString().Split('|')[0] } else { '' }
  $gf = Join-Path $Data 'persona\memory.md'
  $txtGMem.Text = if (Test-Path $gf) { Get-Content $gf -Raw -Encoding UTF8 } else { '' }
  if ($mg) {
    $lf = Join-Path $Data ("persona\memory_" + $mg + '.md')
    $txtLMem.Text = if (Test-Path $lf) { Get-Content $lf -Raw -Encoding UTF8 } else { '' }
  }
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 2000
$timer.Add_Tick({ Refresh-UI })
$timer.Start()
Refresh-UI

if ($SelfTest) { Write-Output 'SELFTEST_OK'; return }

[void]$form.ShowDialog()
