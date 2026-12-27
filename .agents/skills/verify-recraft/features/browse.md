# 只读浏览卡片

用户可以从全库、队列数字或主题找到卡片，查看答案后返回筛选结果，整个过程保留调度。

## Sub-features

- `browse-search` 搜索题面并就地展开。
- `browse-layout` 在卡片、列表、单卡间切换并恢复现场。
- `browse-scope` 从队列数字和主题进入对应子集。

## How to get to it (user POV)

- 顶部「浏览」或 Ctrl+P → `Recraft: Browse cards without scheduling`。
- 「今日聚焦」里的「新卡」「到期」「短期巩固」。
- 「可靠性」主题 → 更多操作 →「浏览卡片」。

## Driving it with verify-recraft

Preconditions:

- 四张卡中仅 Retry 的题面包含「抖动」。可复习新卡为 1，到期与短期巩固均为 0；可靠性主题包含一张可复习卡和一张待修订卡。

```powershell
node .agents/skills/verify-recraft/scripts/verify.mjs run browse
```

- **搜索**。点击「浏览」，`01-gallery` 有四张且答案隐藏。打开「更多复制选项」，检查菜单包含提示词和格式规范，按 Esc 关闭，不改系统剪贴板。在「搜索问题、文件名或标签」输入「抖动」，`02-found` 只剩 Retry。
- **切换**。点「看答案」后切到「列表」，`03-list` 保持展开。点「单卡浏览」，`04-single` 隐藏答案，点「显示答案」得到 `05-answer`。按 Esc，`06-return` 恢复列表、搜索词和已展开的答案。
- **队列**。回到「复习」，点「新卡」。`07-new` 显示新卡筛选并仅有 Retry。返回后确认到期和短期巩固两个零值入口已禁用。
- **主题与命令**。点「更多操作：可靠性」和「浏览卡片」，`08-topic` 仅有 Retry。回到主页从命令面板进入，保留主题。点击清除全部，`09-command` 恢复四张。
- **全文与键盘**。用斜杠聚焦，搜索答案里的「有序前缀」，打开「搜索答案和提示」后命中 Index。清空后按 J、Enter，打开「保持展开」，右移、H、展开来源与记忆状态，Esc 返回第二张。最后检查窄窗卡片和列表，最终 `changed` 必须为空。

## Gotchas

- 搜索有延迟，等题面和结果数量同时符合。Obsidian 也有搜索框，限定在 Recraft 浏览器内。
- 新版从顶栏「复习」回主页，旧版用「返回」。主题没有待复习卡时会直接露出「浏览」，该分支需要额外种子，不能用更多菜单替代它的验收。
