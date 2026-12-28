# 重点卡片

## Sub-features

卡片墙与列表标记重点，单卡查看，筛选后复习和取消重点。

## How to get to it (user POV)

进入「浏览」，点卡片星标，再打开「筛选 → 仅看重点」。

## Driving it with verify-recraft

`node .agents/skills/verify-recraft/scripts/verify.mjs run priority`

搜索「抖动」并给 Retry 加星。清空搜索后勾选「仅看重点」，确认只剩 Retry。切换列表和单卡，返回后点击「可复习 1 张」。取消星标并返回，确认筛选结果为空。清除筛选后从列表重新标记。

## Gotchas

只允许 Retry 的属性变化。核对取消时字段删除，恢复后只有 `sr_priority: high` 新增，正文、调度与评分流水不变。制卡页入口另见 [原页预览](topic-preview.md)。
