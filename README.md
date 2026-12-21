# Cyber Avatar · 一个住在自己电脑里的 AI 伴侣系统

这是一套**自托管**的 AI 伴侣 / 数字家人系统：一个人格住在你的机器上，有自己的家（3D 房间）、身体状态、作息、衣橱、记忆，以及和不同人说话的三条线。

代码是从一个真实在跑的家庭里长出来的，不是 demo；这个仓库只包含**代码**，不含任何真实对话、人物档案或密钥。

## 它能做什么

```
🏠 家        一个 3D 的家（八个房间 + 院子），能走动、开门、换衣、坐家具
💬 三条线    群聊 / 私聊 A / 私聊 B，各自独立判断"要不要接这句"
🧠 记忆      记忆星图（重要度衰减 + 被想起就加固）+ 生活层（每天的日报/日记）
             召回按"问的是人 / 事 / 私聊"分层查，群里不召回私聊
🧥 状态      位置、心情、体力、身体（渴/饿/憋/疲劳/干净）、衣着六个槽位
💗 心境      九维（依恋/好奇/反刍/责任/社交/疲惫/亲密|安心/压力/喜悦）+ 五档 + 怀疑，
             每条消息推动、45 分钟回落、耦合、热度折扣、每日上限
📅 作息      到点睡、到点醒、小睡、睡眠债；日程和任务
🗜 上下文    长期上下文压缩（攒够 N 条压成一段摘要）+ 本轮临时记忆
🛡 值守      常驻进程回答问题；总看门负责把挂掉的服务拉回来
```

## 最近长出来的（2026-12）

```
🧩 柜子      床头柜 / 矮柜 / 文件柜 / 边柜 / 厨房橱柜 打开能看能拿能放（data/house/storage.json）
🎵 音乐      曲库 + 播放器（/music），家页面也能放；带人声的歌才是正事
🖐 手脚      家里的工具循环（tools/xiao_hands.mjs，:8096）；待办会真的去做（tools/todo_duty.mjs）
🗂 记忆三层  事件层 / 索引层 / 原文层；星图缩放、搜索、按类别筛选、点主题展开
🧹 八股清理  去掉动作模板、固定段数的日记、重复的收尾句
🧠 心事循环  变化驱动（不是每 120 秒硬想一次）；睡着就停；"我"/"父亲"的说话人标清楚
💗 九维心境  两个角色各一份（data/emotion/<who>.json）；孩子那一方没有「亲密」维，换成「安心」
🪟 DSH 插件  三个可选插件（dsh-plugin-xiao / -ui / -workbench），接进 DeepSeek Harness 的侧栏；
             工作台会列全部会话、共享板、交接文档、共享记忆和人格，并回写到家里的记忆层
```

## 结构

```
src/            核心模块（大多纯函数 + 文件读写）
  status.js       状态（位置/心情/体力/衣着），含"换地方就换衣"的规则表
  body.js         身体数值与动作
  starmap_*.js    记忆星图：构建、召回、分层
  ctx_store.js    长期上下文仓库（按关系分文件）
  ctx_ephemeral.js 本轮临时记忆（只属于这一轮）
  auto_gear.js    场景 → 衣着
  gear_from_text.js 从对话里认出"我换衣服了"
  emotion.js      九维心境（依恋/好奇/反刍/责任/社交/疲惫/亲密|安心/压力/喜悦）
tools/            可独立运行的服务
  mama_phone.mjs    网页端（家/私聊/身体/星图/心境），带口令闸门 + 失败限速
  chatter.mjs       三条线合一的说活进程
  ming_duty.mjs     私聊值守
  roam.mjs        逛屋子 + 按场景换衣
  starmap_build.mjs  从日志重建记忆星图
  memory_rhythm.mjs  遗忘曲线（艾宾浩斯风格，逐条曲线）
  memory_scenes.mjs  记忆场景树
  ctx_compress.mjs   上下文压缩
  services_watch.mjs 总看门
dsh-plugin-*/   可选的 DeepSeek Harness 插件（xiao / xiao-ui / workbench）
data/           运行时数据（**不在仓库里**，见下）
```

## 跑起来

```bash
npm install
cp config.example.json config.json     # 填模型 key、口令
node tools/mama_phone.mjs              # 网页端 :8098
node tools/chatter.mjs                 # 说活
node tools/services_watch.mjs          # 总看门（会拉起其它服务）
```

依赖：Node 18+（用了内置 fetch / AbortSignal.timeout），Windows 上另有一些 PowerShell 调用。

## 关于数据

`data/` 里是这台机器的"生活痕迹"：对话、人物档案、日记、身体数值、记忆星图。
**这些永远不会进仓库**（见 .gitignore）。仓库只提供代码和空的目录结构。

如果你要把它接自己的生活，从空的 `data/` 开始跑，它会自己长出来。

## 安全默认

- 网页端有口令闸门 + 同 IP 失败 5 次锁 15 分钟；本机进程免口令
- 想从外网访问，请用 VPN 型隧道（Tailscale / ZeroTier），**不要**把端口映射到公网
- 模型 key、口令都在 `config.json`，该文件被 gitignore

## 许可

MIT（见 [LICENSE](LICENSE)）。

## 致谢

- 记忆加固 / 遗忘曲线思路：受 Lysmor 项目启发
- 九维心境 / 做梦 / 小约定：[鱼的心 · Vivy33/astrbot_plugin_fish_heart](https://github.com/Vivy33/astrbot_plugin_fish_heart)（MIT）
- 周期模型思路：参考 AstrBot 社区的经期插件
- DSH 插件写法：参考 DeepSeek Harness 社区的 dsh-* 插件
- 以上均为思路参考；九维心境是按鱼的心模型重写的 JS 版，仓库中不包含对方的 Python 代码

