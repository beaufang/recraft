# 项目范围与浏览整理

## Sub-features

- 项目与双链、纯文本属性聚合，筛选后复习。
- 批量暂缓、单卡恢复、从项目笔记原生建卡。

## How to get to it (user POV)

从「复习范围 → 项目」收藏 Plan。在快速切换器打开 Plan，命令面板中执行 Recraft 的设为默认制卡项目、浏览、复习和建卡命令。

## Driving it with verify-recraft

运行 `node .agents/skills/verify-recraft/scripts/verify.mjs run projects`。此路径额外写入 Plan 笔记。Retry 属于 Plan 和 Practice，Index 属于 Plan，Budget 属于 Plan B。

- 收藏 Plan，设为默认制卡项目。点 × 取消默认值。打开新建菜单搜索 Practice，按 Esc 返回。再从笔记设为默认并进入浏览，只显示 Retry 和 Index。点击复习只进入 Retry，返回后仍在 Plan。
- 在列表勾选两张卡并暂缓。从 Retry 菜单恢复复习，再从项目笔记直接开始复习。
- 从项目笔记建卡，确认原生编辑器打开。在 Plan B 中新建一张，再通过菜单新建普通卡。核对 projects.json 中三张卡分别带有 Plan 双链、Plan B 文本和空项目（无属性），默认仍为 Plan。检查 390px 下的制卡菜单可新建默认项目卡、清除默认项目与复制 AI 提示词。仅允许设置、Index、Retry 和三张新草稿有变化。

## Gotchas

恢复状态后 Obsidian 可能重新格式化 YAML。检查字段含义和文件白名单，不将格式化当成评分。复习入口仅验证题面，不提交评分。
