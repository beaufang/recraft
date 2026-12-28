# Recraft 桌面验证地图

这里维护面向用户的验收步骤。先按 [SKILL.md](../SKILL.md) 构建和检查，再跑对应条目。命令以 Recraft 仓库为工作目录。

## 起始条件

脚本从空目录创建专用库。`Cards/Retry.md` 是唯一可复习的新卡，`Index.md` 是草稿，`Budget.md` 待修订，`Archive.md` 已毕业。合成日志为 Archive 连续 24 个已结束学习日的评分，每次 30 秒，6 次忘记。每日按本地 04:00 换日。不要连接个人笔记或复制个人日志。

## 驱动与证明

每条命令自动从独立工作台开始。所有条目的共同入口是 Ctrl+P → `Recraft: Open review workspace`。每个条目列出该路径额外覆盖的入口。同一次运行必须走完条目所列入口和断言。操作记录与同名截图、可见状态 JSON 一起比对。预期写盘时再读实际文件。缺前置数据、控件不可操作或副作用不符均算失败，记录最后一步和原因。不得把跳过、其他入口成功或组件单测当作本路径通过。

## 功能索引

| 命令参数 | 验证范围 | 允许变化 |
| --- | --- | --- |
| [phone](phone.md) | 手机布局模拟、导航避让与底部按钮命中检测 | 无 |
| [review](review.md) | 全局入口、主题入口、命令、揭晓和评分 | Retry 及一条新设备流水 |
| [projects](projects.md) | 项目聚合、收藏、筛选后复习、批量暂缓和原生建卡 | 设置、Index、Retry 和三张新草稿 |
| [priority](priority.md) | 星标、重点筛选、复习中取消与列表恢复 | Retry |
| [browse](browse.md) | 入口筛选、搜索、列表、单卡返回 | 无 |
| [insights](insights.md) | 趋势、样本门槛、主题、日历与明细 | 无 |
| [drafts](drafts.md) | 单卡与列表审阅、加入复习 | Index |
| [rewrite](rewrite.md) | 找到批注、完成修订 | Budget |
| [topic-preview](topic-preview.md) | 复习主题快速建卡/纳入已有卡片（含目录移动提示）、笔记原页分栏预览闪卡 | 设置、新草稿、Index 与移入目录的 Archive |

新增条目沿用同样的四个二级标题，新增路径同步补充 `journeys`、种子、允许变化的文件和验证证据。
