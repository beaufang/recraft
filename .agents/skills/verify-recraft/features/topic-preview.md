# 复习主题快速加卡与笔记原页闪卡预览

用户可以在任意复习主题上直接新建卡片或将已有卡片纳入主题，也可以在打开闪卡笔记时直接从原页分栏预览闪卡效果。

## Sub-features

- `topic-quick-create`：从标签/双链/自定义/项目主题一键新建自动带条件的卡片。
- `topic-add-existing`：从任意主题选择已有卡片补齐归属属性；涉及目录规则时必须经用户确认后再移动文件。
- `note-split-preview`：在闪卡笔记右上角标题栏按钮、右键菜单和命令面板中分栏打开该卡单卡预览（普通笔记不显示入口）。

## How to get to it (user POV)

- 主页「复习范围」任意主题卡片右上角的 `+` 按钮 →「新建卡片到此主题」或「添加已有卡片到此主题」。
- 打开闪卡 Markdown 笔记后，点击右上角标题栏的 Recraft 图层按钮，或按 `Ctrl+P` 执行 `Recraft: Preview current flashcard`，或在文件/编辑器右键菜单点击「预览闪卡」。

## Driving it with verify-recraft

```powershell
node .agents/skills/verify-recraft/scripts/verify.mjs run topic-preview
```

- 在「可靠性」标签主题点击 `+` 打开菜单，新建一张自动带 `#可靠性` 的卡片，点击笔记标题栏星标并核对 `sr_priority: high`；再打开「添加已有卡片到此主题」，将 `Index` 纳入该主题并核对落盘。
- 新建包含 `Cards/Arch` 目录条件的自定义范围「架构目录」，选择 `Archive` 确认出现目录移动提示且未勾选确认前提交按钮禁用；勾选确认后加入，核对 `Cards/Arch/Archive.md` 已移动且写入标签。
- 打开普通笔记 `Notes/Plain.md` 确认不出现预览按钮；打开 `Cards/Retry.md` 确认右上角标题栏出现预览按钮，点击后右侧分栏打开 Retry 单卡预览且不修改 `Retry.md`；再切换到 `Cards/Index.md` 通过命令面板触发预览，确认复用现有分栏切换到 Index。

## Gotchas

- 仅允许 `data.json`、新建卡片、`Index.md` 以及移入 `Cards/Arch/Archive.md` 的文件有变化，`Retry.md` 不得产生 FSRS 写入。
