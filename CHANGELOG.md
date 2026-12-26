# 更新日志

本文件以用户视角记录 Recraft 各版本变更。

## 未发布

- 新增学习洞察，支持回忆趋势、主题对照、复习日历、历史明细和日志质量检查。
- 新增离线 FSRS-6 个性化，支持留出验证、确认应用、取消和回退。
- 新增可配置触屏手势，支持复习时逐层揭晓、看提示和修订，以及单卡浏览时切换方向。

## 0.1.0 - 2026-12-26

- 初始化 Recraft 插件仓库与桌面端/移动端双端工程骨架（`isDesktopOnly: false`）。
- 完成阶段 1（V1）纯 TypeScript 核心引擎：FSRS-6 调度与水蛭阶梯提醒、`[[双链]]` / `#标签` / 路径前缀 / Frontmatter 属性 `Saved Scope` 匹配、聚焦权重 × 临界遗忘度排程、会期预算（时间/张数/不限）、断更一键平滑摊薄重排与分片 JSONL 编解码。
- 完成阶段 1（V1）Obsidian 宿主适配与完整设置项：扁平 `sr_*` Frontmatter 原子并发安全读写、来源与反链上下文解析（严格尊重排除目录与 `*.mdenc` 隐私边界）、伴随分栏焦点管理、按设备分片 JSONL 复习流水、划词/命令一键原子造卡与一键复制外部 AI 制卡规范。
- 完成阶段 1（V1）沉静禅意（Quiet Zen Focus）双端 Preact 工作台：复习主页、主题池与全局混合会期、分层渐进揭晓（提示 / 内存态自查要点清单 / 逐段解析）、4 档间隔预览评分、桌面键盘快捷键与分栏热刷新、移动端底部拇指操作区与 2 秒 `rewrite` 修订批注、`draft` 草稿审阅与 `rewrite` 待修订队列。
- 建立 AI 友好开发规范（`AGENTS.md`、`PRODUCT.md`、`DESIGN.md`、`ARCHITECTURE.md`、`GLOSSARY.md`、`docs/ai-card-spec.md`）以及 ESLint/Obsidian 规则、Stylelint、Vitest（140 项单测，含 Preact 真实挂载交互测试）与 GitHub Actions CI 门禁。
