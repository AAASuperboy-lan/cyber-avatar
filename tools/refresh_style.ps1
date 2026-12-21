# 一键刷新：重新解析群聊导出 → 重建她的说话风格档案（style.md）
# 用法：powershell -ExecutionPolicy Bypass -File tools\refresh_style.ps1
#
# 🚫 2026-10-01 爸爸："本地模型保持部署，但不要让它作为霄的兜底了，霄也不需要兜底模型这块的设置了"
#    → 这里原先是 1/4~4/4 四步（解析 → 风格 → Qwen 训练包 → 用 Modelfile 重造本地 cyber-avatar 模型），
#      现在**只留前两步**：风格档案是她说话用的，跟本地模型无关。
#      本地模型的训练素材以后要更新，就手动跑：
#        node tools\export_qwen_corpus.mjs            # 生成 data\qwen_training\{corpus.jsonl,Modelfile}
#        ollama create cyber-avatar -f data\qwen_training\Modelfile
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)

Write-Output '=== 1/2 解析 data\exports_raw 里的群聊 txt ==='
node (Join-Path $root 'tools\parse_qq_export.mjs')

Write-Output ''
Write-Output '=== 2/2 重建说话风格档案（只学本人 + 近3个月 + 群聊）==='
node (Join-Path $root 'tools\build_profile.mjs') --max-chunks 10

Write-Output ''
Write-Output '全部完成（只刷风格档案，不碰本地模型）。把桌面上的新导出 txt 也丢进 data\exports_raw 再跑一次即可持续变像。'
