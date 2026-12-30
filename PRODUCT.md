# Product

## Positioning

**产品标语**　在回忆中巩固，在复习中重塑。

**Recraft**（复锻 / 重塑）是一款面向日常工作与持续学习的 Obsidian 间隔复习插件，原生支持桌面端与移动端（`isDesktopOnly: false`）。

每一张闪卡都是一篇标准 Markdown 笔记；调度元数据以扁平 `sr_*` 属性保存在 YAML Frontmatter 中。停用插件后，所有卡片依然是干净可读、可检索的知识资产。

## Four Differentiating Pillars

1. **活卡片（Living Cards）**：复习不是死背静态题库，而是迭代认知的触发点。桌面端一键分栏打开真实笔记精炼修订；手机端 2 秒标 `rewrite` 并写一句话 `sr_note`；已内化或业务过时的知识优雅 `graduated` 归档保留。
2. **灵活安排复习节奏**：透明展示队列而不制造红字焦虑；支持「主题池独立刷」与「全局混合会期」双入口；全局按聚焦权重 × FSRS 临界遗忘度排程，保留到期短期巩固优先，在各组中先为重点卡分配本轮名额；支持时间/张数预算会期、主题暂停、假期模式与断更后一键平滑摊薄。
3. **原生 Obsidian 脉络**：纯 `sr_id` + `sr_status` 属性驱动发现，不绑架目录结构；按 `[[双链 / Categories / MOC]]`、`#tags` 与 `Saved Scope` 组织复习；全扁平属性原生兼容 Obsidian Properties 与 Bases；看答案时侧栏联动来源与反链，任意笔记划词一键造卡。
4. **面向理解与实战的渐进主动回忆**：支持可选的分层渐进揭晓（提示 → 要点自查清单 → 深度解析与实战），适配原理、架构权衡与表达类知识。

## Desktop vs Mobile Division

- **桌面端**：制卡与批量整理（划词造卡、审阅 AI `draft` 卡）、深度复习、分栏原生编辑修订 `rewrite` 卡、侧栏核对来源正本与反链。
- **移动端**：碎片时间单手拇指刷卡、逐层揭晓与要点勾选、2 秒一键 `rewrite` 记 `sr_note`、碎片过目 `draft` 草稿队列。

## AI Interoperability (Zero Built-in AI)

插件不内置模型调用或 API Key，而是提供极简宽容的 Markdown 契约（见 [docs/ai-card-spec.md](docs/ai-card-spec.md)）：外部 AI / Agent 为每张卡写入唯一的 `sr_id`、`sr_status: draft`（或 `active`）与自然 Markdown 问答即可直接生效，无需伪造 FSRS 数值。

## Release Roadmap

- **V1（核心闭环）**：纯属性索引、渐进式混合 Q&A 解析与分层揭晓、纯 TS `ts-fsrs`（FSRS-6）4 档调度与同会话短期步长、5 态生命周期与水蛭预警、弹性节奏（双入口、聚焦权重、预算会期、暂停、平滑摊薄）、双端自适应 `ItemView`、分栏编辑与来源联动、划词一键造卡、一键复制 AI 制卡规范、卡片 Frontmatter 原子同步复习历史（`sr_log`）。
- **V2（进阶演进）**：桌面端 Web Worker + WASM 个性化 FSRS 权重优化（产出纯 JSON 同步全端消费）、可视化认知统计仪表盘、移动端进阶手势与社区上架多语言打磨。
