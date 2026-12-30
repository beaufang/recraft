# ADR 0001: Recraft 核心架构与数据契约

- **日期**：2026-12-26
- **状态**：已采纳（Accepted）；决策 1 中「`sr_status` 作为唯一触发键」已由 [ADR 0002](0002-card-identity.md) 取代，决策 3 中「按设备分片 JSONL 流水」已由 [ADR 0003](0003-frontmatter-review-log.md) 取代

## 背景

传统 Obsidian 间隔复习插件常陷入三类问题：内联语法污染笔记正文、私有数据库导致锁定与同步冲突、或以考试题库心态制造逾期红字焦虑。Recraft 面向日常工作与持续学习，需要做到单文件即闪卡、桌面+手机双端原生顺手、与 Obsidian Properties / Bases / 双链深度融合，且极度方便外部 AI 生成高质量卡片。

## 关键决策

1. **纯属性驱动 + 全扁平 `sr_*` Frontmatter**：
   - Obsidian Properties 与 Bases 仅原生支持扁平属性，故采用 `sr_status` 作为唯一触发键，首次复习后惰性写入扁平 `sr_due` / `sr_state` / `sr_stability` / `sr_difficulty` / `sr_reps` / `sr_lapses` / `sr_last_review`。
2. **三层解耦 + ESLint 强制边界**：
   - `src/core/` 纯 TS（零 Obsidian / Preact / Node 依赖）；`src/obsidian/` 宿合适配（零 Preact / Node 依赖）；`src/ui/` 采用 Preact JSX + `<MarkdownBlock />` 托管 Obsidian `MarkdownRenderer`。
3. **双端同步 FSRS-6 + 按设备分片流水**：
   - 日常调度直接静态组合 `ts-fsrs/models/fsrs-6`（纯 TS 同步、树摇后体积极小、移动端零 WASM 依赖）。
   - Frontmatter 作为调度正本；历史复习流水按 `deviceId` 分片追加写入 JSONL，天然规避多端异步同步冲突，并为 V2 桌面端 Web Worker WASM 权重优化提供样本。
4. **视觉方向**：
   - 锁定 **Quiet Zen Focus（沉静禅意）**，揭晓前极致留白聚光于问题本身，揭晓后渐进浮现要点自查、解析、来源脉络与评分栏。

## 后果

- 卡片文件即使脱离插件仍具备极高可读性，且原生可被 Obsidian Bases 查询排序。
- 核心逻辑可在纯 Node/Vitest 环境毫秒级验证，AI 后续迭代复杂 UI 时有清晰类型与 lint 护栏。
