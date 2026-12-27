# 从回想到评分

用户先回忆，再核对答案。只有提交一次评分后，卡片才应获得下一次复习时间。

## Sub-features

- `review-entry` 验证全局、主题和命令入口。
- `review-reveal` 查看提示、勾选要点、展开解析。
- `review-rate` 提交「记得」并核对调度和设备流水。

## How to get to it (user POV)

- 在「复习」的今日聚焦区点击「开始复习」。
- 在「可靠性」主题点击「复习此主题」。
- Ctrl+P → `Recraft: Start global review`。

## Driving it with verify-recraft

Preconditions:

- 仅 Retry 为可复习新卡。题面包含「随机抖动」，有提示、一个要点和解析。初始只有 seed.jsonl。

```powershell
node .agents/skills/verify-recraft/scripts/verify.mjs run review
```

- **三次进入**。依次通过 `.recraft-start .mod-cta`、`.recraft-topic-start` 和命令面板进入。前两次点「返回」。`01-workspace` 至 `03-command` 都应出现相同问题，答案不可见。
- **回忆与自查**。按 H 看提示，按 Space 揭晓要点，点击 `.recraft-check input`。保留勾选框焦点直接按 A，出现「分散同时到达的请求。」及四个可用评分。比对 `04-hint` 至 `06-explanation`。到这里所有受监测文件的哈希必须与操作前相同。
- **评分**。按 3。`07-rated` 应显示稍后巩固或本轮结束，进度数字为 1 / 1，进度线填满。只允许 `Cards/Retry.md` 与一个新设备 JSONL 变化。核对 `rated.md` 的 `sr_reps: 1`、`sr_due` 和原答案，`rating.json` 必须是 qa-Retry 的一次 3 分、评分前为 new，时间与卡片一致。

## Gotchas

- 自查复选框保留原生 Space 切换，A 仍应展开解析。别把勾选当成评分。
- 新卡进入短期巩固时允许出现等待页。不要提前巩固或追加第二次评分。撤销和再次评分需要另行验证。
