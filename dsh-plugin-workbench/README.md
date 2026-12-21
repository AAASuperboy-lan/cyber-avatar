# dsh-plugin-workbench

DSH 工作台：把 DSH 的所有会话、共享信息、交接文档、共享记忆和人格放在一个地方。

- 输入框下方多一个「工作台」按钮，点开是全屏面板。
- 面板里六个页：**会话（树图，含联系） / 共享 / 交接 / 记忆 / 人格 / 星图**。
- 会话树：根 → 工作区 → 会话，分支子会话挂在其父会话下面；橙线分支、灰线归属、紫色虚线同题、蓝色虚线共同话题；点节点看详情，搜索高亮节点。
- 数据只在本机：`~/.dsh/workbench/`（共享板 shared.json、索引 index.json、记忆 memory.jsonl、人格 persona.md）。
- 会话记录只读 `.dsh/sessions`，不会写到别处，也不会进公开仓库。
- **人格**：`persona.md` 会以 `workbench:persona` 段自动拼进每个会话的系统提示词。
- **共享记忆**：`memory.jsonl` 里最近 14 条 + cyber-avatar `data/mem/events.jsonl` 里最近 5 条家里记忆，以 `workbench:memory` 段注入；旧会话在首次打开面板时自动补一条索引到共享记忆。
- **回写家里记忆**：`tools/mem_build.mjs` 会把 `memory.jsonl` 当成 `kind:'dsh'` 事件并进 events.jsonl。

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
GET  /workbench/api/starurl           家里的记忆星图地址（带 pin）
GET  /workbench/api/ui-log?stage=     客户端探针日志（.dsh/workbench/ui.log）
```

## 安装

复制整个目录到 DSH 桌面 profile 的插件目录，并在该 profile 的 `package.json` 里加依赖和 bundles，重开 DSH：
见 `.dsh/profiles/desktop/package.json` 里 `dsh-plugin-xiao-ui` 的写法。
