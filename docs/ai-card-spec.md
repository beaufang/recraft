# Recraft AI 制卡规范（外部 AI / Agent / Skill 契约）

Recraft 不内置 AI 功能，但专门为外部 AI（Claude、ChatGPT、本地 Agent、Obsidian Skill 等）设计了**零算法负担、极度宽容**的单文件 Markdown 闪卡契约。

## 1. 最小生效规则

只要满足以下三点，任意 `.md` 文件放入库中（非排除目录）即可被 Recraft 自动识别：

1. YAML Frontmatter 中包含 **`sr_id`**：这张卡的身份。每张卡生成一个全新的随机 UUID（有工具就用 `uuidgen` 或 `crypto.randomUUID()`，没有就手写一个），任何两张卡都不能相同，不要递增编号，也不要照抄示例。移动或重命名文件时它保持不变，复习记录按它归属。
2. YAML Frontmatter 中包含 **`sr_status: draft`**（推荐：批量生成先入审阅队列）或 **`sr_status: active`**（直接入池）。
3. **严禁伪造任何 FSRS 算法字段**（不要写 `sr_due`、`sr_state`、`sr_stability`、`sr_difficulty`、`sr_reps`、`sr_lapses`、`sr_last_review`、`sr_learning_step`）；插件会在首次真实复习时自动初始化。

只有 `sr_status` 而缺少 `sr_id` 的文件不会被当成卡片：插件在主页提示数量，由用户一键补上 ID。身份只在这些显式动作里写入，扫描本身永不改文件。

## 2. 推荐 Markdown 结构

### 形态 A：单行概念/原理问答题（最推荐，兼作常青笔记）

```markdown
---
sr_id: "<为这张卡新生成的 UUID>"
sr_status: draft
categories:
  - "[[Agent]]"
tags:
  - work/architecture
---

# 为什么 Tool Calling 的可靠性不能只靠 Prompt？

## 提示
从概率性软约束与确定性硬约束的边界思考。

## 要点
- Prompt 只是概率性软约束，模型仍可能跳过工具直接幻觉回答
- 需要 Runtime 层硬约束（Schema 校验、路由拦截、状态机门禁）
- 工具返回后需要结果验收与兜底策略

## 解析
简明讲清底层机理与工程权衡，避免冗长教科书腔。

## 实战案例
关联笔记：[[Agent 工具调用可靠性设计]]
```

### 形态 B：带代码片段或多行场景的复杂题干

使用显式 `## 问题` 或首个水平分割线 `---` 切分题干与答案（代码块内的 `---` 和 `##` 会被自动忽略）：

```markdown
---
sr_id: "<为这张卡新生成的 UUID>"
sr_status: draft
tags:
  - work/voice
---

## 问题
下面这段仅依赖 500ms 固定静音的切分逻辑，在中文口语场景会导致哪两类体验问题？

```ts
if (silenceMs >= 500) {
  commitUserTurn();
}
```

## 提示
分别思考「句中思考停顿」和「简短确认回复」两种情况。

## 要点
- 句中思考停顿被误判为说完，导致系统抢话打断
- 明确完结的短句仍硬等 500ms，响应体感偏慢

## 解析
声学 VAD 只能感知音量有无，无法感知语义完整度，需要引入语义 Turn Detection。
```

若提示或答案中含有围栏代码块外的 `---` 或 `## Question` 等题面标题，请把题面放在首个 `## 问题` 下，答案放在 `## 解析` 下。题面内的小标题使用三级标题。

## 3. 制卡质量准则（可直接附入 Prompt）

- **一卡一问**：每篇 `.md` 聚焦一个可独立回忆的判断、机理或权衡，不要把整篇长文塞进一张卡。
- **要点精炼**：`## 要点` 控制在 2–5 条无序列表，每条一句话，方便复习时逐条勾选自查。
- **保留脉络**：尽量用 `categories` 或正文 `[[双链]]` 指向来源知识笔记或主题节点。
