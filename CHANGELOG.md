# 更新日志

本文件以用户视角记录 Recraft 各版本变更。

## 0.1.0 - 2026-12-26

- 初始化 Recraft 插件仓库与桌面端/移动端双端工程骨架（`isDesktopOnly: false`）。
- 建立三层解耦架构：纯 TypeScript 核心引擎（FSRS-6 调度器 + Markdown 渐进揭晓解析器）、Obsidian 宿主适配层（隐私排除边界、扁平 `sr_*` Frontmatter 原子读写、`MetadataCache` 增量索引与 `MarkdownHost` 生命周期托管）与 Preact 沉静禅意工作区视图基座。
- 建立 AI 友好开发规范（`AGENTS.md`、`PRODUCT.md`、`DESIGN.md`、`ARCHITECTURE.md`、`GLOSSARY.md`、`docs/ai-card-spec.md`）以及 ESLint/Obsidian 规则、Stylelint、Vitest 与 GitHub Actions CI 门禁。
