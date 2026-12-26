# 草稿审阅

用户先核对问题与答案，再将准备好的草稿加入复习，不提前生成调度字段。

## Sub-features

- `drafts-single` 打开单卡核对答案。
- `drafts-list` 从列表回到选中的卡片。
- `drafts-approve` 审核通过后出现新卡。

## How to get to it (user POV)

- 顶部「草稿」。
- Ctrl+P → `Recraft: Review draft cards`。

## Driving it with verify-recraft

Preconditions:

- Index 是唯一草稿，已有问题和答案，ID 为 qa-Index。初始有一张可复习新卡。

```powershell
node .agents/skills/verify-recraft/scripts/verify.mjs run drafts
```

- **单卡与列表**。点击「草稿」，`01-draft` 可读到「索引顺序」和「决定有序前缀」。切到「列表」，`02-list` 出现相同问题，点击该行题面回到单卡。
- **命令审阅**。点击「复习」，从命令面板再进。`03-command` 再次看到问题及答案。点击「加入复习」，`04-empty` 显示「草稿已审完」。
- **持久化**。回到「复习」，`05-count` 应为两张新卡。只有 `Cards/Index.md` 变化，`approved.md` 保留原 ID 和答案，状态 active、尚无 sr_due。

## Gotchas

- 点列表题面和勾选批量处理是两种不同操作。草稿缺问题时加入复习会被禁用，必须报告种子不完整。
