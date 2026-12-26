# Recraft

[English](README.en.md)

面向成年人工作与持续学习的 Obsidian 活知识间隔复习插件（桌面端 + 移动端原生支持）。

> **一个 Markdown 笔记就是一张活闪卡。** 用 FSRS-6 科学调度回忆，用沉静禅意界面专注思考，让卡片随真实工作经验不断重塑进化。

## 核心特点

- **单文件即闪卡，零正文污染**：以 `sr_id` + `sr_status` 两个 Frontmatter 属性发现卡片，`sr_id` 是卡片身份，移动或重命名不丢复习记录；所有调度字段扁平存储，原生接入 Obsidian Properties 与 Bases；停用插件后依然是干净的知识笔记。
- **活卡片 5 态生命周期**：`draft`（AI 批量生成审阅）→ `active`（FSRS-6 调度）↔ `paused`（暂缓）/ `rewrite`（手机 2 秒一键标待改并写 `sr_note`，桌面分栏精炼）→ `graduated`（内化或过时归档保留）。
- **FSRS-6 全端一致调度**：纯 TypeScript 集成 FSRS-6，支持 4 档评分、同会话短期步长、次日刷新点、按主题/单卡分层目标保持率与水蛭卡预警。
- **透明且有弹性的成年人节奏**：按 `[[双链 / Categories / MOC]]`、`#tags` 与 `Saved Scope` 组织复习；支持聚焦权重排程、时间/张数会期、假期暂停与一键平滑摊薄。
- **分层渐进主动回忆**：支持标准二级标题表达 `## 提示`、`## 要点`（可点选记忆自查清单）与深度解析/实战案例。
- **零内置 AI，极度友好外部 AI 制卡**：外部 AI / Agent 只需写 `sr_id`、`sr_status` 两行属性与自然 Markdown 即可成卡（见 [AI 制卡规范](docs/ai-card-spec.md)）。

## 制卡与快速浏览

- 选择「新建卡片」后，Obsidian 直接打开新笔记，光标停在问题下方。选中文字后用右键菜单制卡，选区会填入答案。文件以本地时间命名，可在编辑器中重命名。
- 在「设置 → Recraft → 新建卡片」统一设置目录、简洁或分层模板、初始状态、来源双链和分类标签继承。默认新卡直接加入复习，经常分次写完的卡片可改为先存草稿。
- 复习中按 `H` 看提示、`Space` 逐层揭晓、`A` 全部展开、`1–4` 评分。

### 浏览卡片

从「浏览」或命令 `Recraft: Browse cards without scheduling` 打开全部卡片。点击主页的「到期」「短期巩固」「新卡」可直接查看对应队列。浏览不会更改复习计划或写入评分记录。

- **查找**。搜索问题、文件名或标签，按主题、状态和目录组合筛选。可按名称、创建时间、修改时间或到期时间排序，点击箭头切换升降序。
- **卡片和列表**。点击「看答案」单独展开，按 `A` 全部展开或收起。点击题面进入单卡，按 `Esc` 返回并保留之前的浏览位置和展开状态。
- **单卡**。按 `Space` 翻面，按 `←` / `→` 切卡。手机可点底部按钮或左右滑动。切卡后重新隐藏答案。
- **查看原文**。点击文件图标，或在单卡中按 `O` 打开对应的 Markdown 笔记。桌面可用宽度达到 960 像素时左右分栏，窄窗口和移动端使用独立标签页。

## 开发与校验

```bash
git config core.hooksPath .githooks
npm ci
npm run check
npm run build
```

## 隐私与数据说明

- 本插件**不发起任何网络请求**，不内置 AI 服务调用。
- 「复制 AI 制卡规范」命令仅在你主动点击时将提示词文本写入本机剪贴板。
- 卡片调度状态全部保存在你的 Markdown 文件 YAML Frontmatter 中；复习历史流水按设备分片追加保存在本机插件目录内，纯本地运行。

---

*Recraft is a cross-platform (desktop & mobile) spaced repetition plugin for Obsidian built around living one-file-per-card Markdown notes, FSRS-6 scheduling, progressive reveal, and a Quiet Zen Focus reading experience. See [README.en.md](README.en.md) for the full English overview.*
