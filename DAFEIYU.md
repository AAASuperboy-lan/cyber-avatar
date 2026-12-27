# 大肥鱼 3D 舞台

「家 → 功能 → 大肥鱼 3D」以及 3D 房间里的「大肥鱼」模型，来自 CC0 的 [DeepFish3D](https://github.com/Tianhang-Cheng/DeepFish3D)（作者：不想待在银河系）。

模型和脚本文件不在本仓库里：把上游仓库的 `src/`、`assets/`、`vendor/` 放到 `data/dafeiyu/` 下即可（`/dafeiyu` 路由会从这里读）。舞台静音，只接六个基础动作、表情、换装；上游仓库里的第三方录音/舞蹈素材不随分发，具体许可见上游 `CREDITS.md`。

在 3D 家里：`home3d_page.js` 的 module 脚本把大肥鱼挂在母亲旁边，按房间可见性和画布深度顺序画进主画布（跟着母亲走、会被墙/家具遮挡）。另外「功能」菜单还能打开原浮层舞台，用于互动。

控制：`/api/dafeiyu`（动作 idle/wave/nod/jump/spin/tilt、表情 normal/happy/wink/surprise/squeeze/sleepy/cry/...、服装 navy/winter），或 `node tools/dafeiyu_ctl.mjs wave happy`。值守的代理由回复里的 `<fish>wave happy</fish>` 标签控制（标签不会发给用户）。
