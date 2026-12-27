export const AI_CARD_SPEC_PROMPT: string = `请将材料整理成可直接保存到 Obsidian 的 Recraft Markdown 卡片（one question per file）。
一卡一问，每个 .md 文件只考察一个可独立回忆的判断、机理或权衡。使用原材料的语言，不编造来源。

文件以 YAML frontmatter 开头，只写两个 sr_* 属性：sr_id 是这张卡的身份，每张卡都生成一个全新的随机 UUID（有工具就用 uuidgen 或 crypto.randomUUID()），任何两张卡都不能相同，不要递增编号，也不要照抄示例；sr_status: draft 让卡片先进入审阅队列。
严禁写入 sr_due、sr_state、sr_stability、sr_difficulty、sr_reps、sr_lapses、sr_last_review、sr_learning_step 等 FSRS 字段。首次复习时插件会自动初始化。
可用 categories 和 tags 列表保留主题。如果材料指定学习项目，添加 project 属性，值为项目名或带引号的双链列表，不自行推断项目。双链等特殊值用双引号包裹，正文可用 [[来源笔记]] 关联原文。

按下面的结构逐层揭晓。单行题面用一级标题，多行场景或代码题改用 ## 问题，代码放入围栏代码块。也可用独占一行的 --- 分隔题面和答案。
提示和实战案例按需添加。要点用 2–5 条无序列表，每条一句话。解析简明说明原因和取舍。
仅输出每张卡的完整 Markdown，替换示例占位内容。

---
sr_id: "<为这张卡新生成的 UUID>"
sr_status: draft
categories:
  - "[[主题笔记]]"
tags:
  - "主题/子主题"
---

# 一个具体问题？

## 提示
给出回忆线索，避免直接揭示答案。

## 要点
- 第一个自查要点
- 第二个自查要点

## 解析
解释原理、适用条件和限制。

## 实战案例
应用场景与来源：[[来源笔记]]
`;

export async function copyAiCardSpecToClipboard(projectField = 'project'): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(AI_CARD_SPEC_PROMPT.replace(' project ', ' ' + projectField + ' '));
    return true;
  } catch {
    return false;
  }
}
