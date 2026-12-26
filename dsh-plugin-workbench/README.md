# dsh-plugin-workbench

DSH 工作台：把 DSH 的所有会话、共享信息、交接文档、共享记忆和人格放在一个地方。

- 输入框下方多一个「工作台」按钮，点开是全屏面板。
- 面板里七个页：**会话（树图，含联系） / 共享 / 交接 / 记忆 / 人格 / 星图 / 设置**。
- 会话树：根 → 工作区 → 会话，分支子会话挂在其父会话下面；橙线分支、灰线归属、紫色虚线同题、蓝色虚线共同话题；点节点看详情，搜索高亮节点。
- 工作用筛选（2026-12-26）：会话页可以按**工作区**、**时间（7/30/90 天）**过滤，也可以关掉跨分支连线，适合会话多、工作属性重的场景。
- 数据只在本机：`~/.dsh/workbench/`（共享板 shared.json、索引 index.json、记忆 memory.jsonl、人格 persona.md、设置 settings.json）。
- 会话记录只读 `.dsh/sessions`，不会写到别处，也不会进公开仓库。
- **人格**：`persona.md` 会以 `workbench:persona` 段自动拼进每个会话的系统提示词（可在设置里关）。
- **共享记忆**：`memory.jsonl` 里最近 14 条 +（家里联动开启时）cyber-avatar `data/mem/events.jsonl` 里最近 5 条家里记忆，以 `workbench:memory` 段注入；旧会话在首次打开面板时自动补一条索引到共享记忆（需要同时开「同步记忆」和「旧会话自动补进共享记忆」）。
- **回写家里记忆**：`tools/mem_build.mjs` 会把 `memory.jsonl` 当成 `kind:'dsh'` 事件并进 events.jsonl。

## 设置（2026-12-26）

「设置」页把工作台和这套 cyber-avatar 家里项目的耦合拆开，给别人借去做工作时可以只留工作台功能：

- **同步人格**：关掉后 `persona.md` 不拼进系统提示词（人格页仍可查看/编辑）。
- **同步记忆**：关掉后共享记忆和家里记忆都不注入。
- **家里联动（cyber-avatar）**：关掉时不读家里记忆、不显示星图、不探 8098/8099/8096；没检测到 `~/Desktop/cyber-avatar` 的安装默认就是关。
- **旧会话自动补进共享记忆**：控制打开工作台 / 记忆页时是否自动把旧会话写进 `memory.jsonl`；非 cyber-avatar 安装默认关。
- **交接文档目录**：留空 = 自动找 `cyber-avatar/data/docs`，也可以填自己的文件夹。

没有 cyber-avatar 的安装：默认人格为空、共享板为空、不显示星图、不自动回填；文档目录可自己在设置里填。所有开关都是下一轮对话生效，不需要重启 DSH（但第一次安装/升级插件本身要重启 DSH）。

## 接口（宿主侧，挂在 DSH 后端 /workbench）

```
GET  /workbench/                      面板页面
GET  /workbench/api/sessions          全部会话（标题/目录/时间/大小/分支自谁）
GET  /workbench/api/graph             会话联系图（分支 / 同题 / 共同话题）
GET  /workbench/api/shared            共享板
POST /workbench/api/shared            {label,value} 加一条 / {action:'remove',id}
GET  /workbench/api/handoffs          交接文档列表
GET  /workbench/api/handoff?name=     读一篇交接文档
GET  /workbench/api/memory?q=         共享记忆 + 家里的记忆（{items, household}）
POST /workbench/api/memory            {text,source} 记一条
GET  /workbench/api/persona           人格文本
POST /workbench/api/persona           {text}
GET  /workbench/api/status            服务端口探活
GET  /workbench/api/starurl           家里的记忆星图地址（带 pin；家里联动关了返回空）
GET  /workbench/api/settings          工作台设置（同步开关 / 文档目录）
POST /workbench/api/settings          {syncPersona,syncMemory,houseLink,autoBackfill,docsDir}
GET  /workbench/api/ui-log?stage=     客户端探针日志（.dsh/workbench/ui.log）
```

## 安装

复制整个目录到 DSH 桌面 profile 的插件目录，并在该 profile 的 `package.json` 里加依赖和 bundles，重开 DSH：
见 `.dsh/profiles/desktop/package.json` 里 `dsh-plugin-xiao-ui` 的写法。
