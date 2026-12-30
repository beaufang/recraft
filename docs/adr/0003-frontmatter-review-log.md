# ADR 0003: 将复习历史内嵌至卡片 Frontmatter `sr_log`

- **日期**：2026-12-30
- **状态**：已采纳（Accepted）
- **取代**：ADR 0001 决策 3 与 ADR 0002 决策 4 中的按设备分片 JSONL 外部日志方案

## 背景

Obsidian Sync 对 `.obsidian/plugins/<plugin-id>/` 采用严格白名单（仅同步 `manifest.json`、`main.js`、`styles.css`、`data.json`），跳过所有子目录和自定义文件。因此原先存放在 `.obsidian/plugins/recraft/logs/<device-id>.jsonl` 的按设备分片流水无法随 Obsidian Sync 跨设备到达：

- 双端用户的学习洞察只看到本机历史；
- 只要某张卡在手机刷过一次，电脑端 `card.fsrs.reps` 与本机日志条数就会失配，导致 FSRS-6 个性化训练将整张卡跳过。

改为库内 `.jsonl` 目录仍要求每台设备手动开启 Obsidian Sync「同步所有其他类型」；改为独立 `.md` 日志文件则存在误删爆炸半径大与第三方整理/格式化插件误伤问题。

## 决策

1. **单卡内嵌 `sr_log` 紧凑字符串**：每张卡片的复习历史以分号分隔的自包含记录保存在自身 Frontmatter 的 `sr_log` 字段中（格式：`tsMs,rating,state,elapsedDays,scheduledDays[,durationMs]`），在评分与撤销时与调度字段同事务经 `processFrontMatter` 原子写入，彻底移除外部 JSONL 存储，不保留旧日志兼容包袱。
2. **默认在属性栏隐藏**：插件默认通过 `body.recraft-hide-log-property` 与 CSS 隐藏 `.metadata-property[data-property-key="sr_log"]`（在设置中可关闭），切换源码模式仍可查看。
3. **静默自愈、不暴露不可修复错误**：`sr_log` 不参与 `fsrsError` 判定，绝不阻断复习。读取时静默跳过损坏段且不在界面暴露「格式错误」；下次显式评分或撤销写盘时自动剔除坏段、保留完好段（无有效段或类型非法时自动清空重置），并向前兼容忽略段尾未知列。
4. **防复制串历史**：惰性新卡（调度字段均缺失）读取时忽略残留 `sr_log`，首次评分直接重置新建；「作为新卡片」（`renewCardId`）更换 `sr_id` 时同步删除 `sr_log`。

## 后果

- 复习历史随卡片 Markdown 文件 100% 零配置跨端同步（Obsidian Sync、iCloud、Git、Syncthing 均开箱生效），且与调度状态原子一致。
- 误操作爆炸半径收敛至单张卡片，且可通过 Obsidian File Recovery 与 Sync 版本历史单篇找回。
- 索引阶段只保留字符串引用、打开洞察时懒解析，避免冷启动开销；万卡规模下 `MetadataCache` 约增加 10–20 MB 内存，在可接受范围内。
