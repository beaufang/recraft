# 学习洞察与历史明细

用户可以从回忆表现追溯到某个学习日的具体评分，并识别样本不足的时段。

## Sub-features

- `insights-trend` 比对保持率、有效用时和样本门槛。
- `insights-topic` 检查主题归属。
- `insights-calendar` 从日期进入历史，恢复完整记录。

## How to get to it (user POV)

- 顶部「洞察」。
- Ctrl+P → `Recraft: Open learning insights`。

## Driving it with verify-recraft

Preconditions:

- 档案卡 Archive 的 24 条记录中有 18 次成功。每日一条，最后一条来自上一个学习日。

```powershell
node .agents/skills/verify-recraft/scripts/verify.mjs run insights
```

- **趋势**。点「洞察」。`01-trend` 应为 75.0%、18 / 24 次、12 分钟和 10 个趋势点；滚至底部 `01-trend-bottom` 确认「个性化复习节奏」以静默进度条呈现且无旧折叠区。点「7 天」后 `02-sparse` 提示满 20 次才显示，图上没有点。
- **主题**。切回「30 天」，点「主题」。`03-topics` 同一行要同时出现「归档」和 75.0%。
- **日历**。点「日历」，确认 30 个日期按钮，按最后一条种子记录对应的日期及「1 次评分」点入。`04-day` 只见 Archive 的一条明细。点「全部」，`05-history` 有 24 条。
- **命令**。回到「复习」，通过命令面板再进，`06-command` 要复现同样的 30 天统计。笔记与设置均不变。

## Gotchas

- 不按自然日的昨天硬编码日期。跨 04:00 换日时按本次种子时间核查。
- 24 条用于验证统计，无法证明个性化训练可用。训练需要独立的完整历史和留出样本。
