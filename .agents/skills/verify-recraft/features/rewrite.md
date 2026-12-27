# 完成修订并恢复复习

用户依据待改批注检查卡片，完成后清除批注并恢复有效状态。

## Sub-features

- `rewrite-open` 在修订队列找到批注。
- `rewrite-finish` 恢复复习并确认批注清除。

## How to get to it (user POV)

- 顶部「待改」。
- Ctrl+P → `Recraft: Open revision queue`。

## Driving it with verify-recraft

Preconditions:

- Budget 是唯一待改卡，ID 为 qa-Budget，sr_note 为「补充案例」。

```powershell
node .agents/skills/verify-recraft/scripts/verify.mjs run rewrite
```

- **查看批注**。点击「待改」，`01-note` 包含「补充案例」。回「复习」，从命令面板再次打开，`02-command` 同样显示该批注。
- **完成修订**。点击该卡的「修订完成」，`03-complete` 显示「目前没有待改的卡片」。
- **核对文件**。仅 `Cards/Budget.md` 变化。`restored.md` 仍包含 qa-Budget 和「扣除已用时间」，状态变为 active，sr_note 已删除。

## Gotchas

- 「分栏编辑」或手机端的「编辑原卡」只打开编辑器，「毕业」会退出复习队列，二者都不能证明修订完成后恢复复习。没有待改卡时报告前置条件失败。
