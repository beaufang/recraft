# Recraft

**把今天写下的笔记，变成明天能答出来的问题。**

Recraft 是一款 Obsidian 间隔复习插件。每张卡片都是一篇 Markdown 笔记。你在熟悉的编辑器里写问题、补例子、连回原文，Recraft 根据每次回忆的结果，用 FSRS-6 安排下一次复习。

Recraft brings spaced repetition to your Obsidian notes. Each flashcard is a Markdown file. Write a question, recall the answer, then reveal hints and check your reasoning. FSRS-6 schedules your next review. You can also browse freely without changing your schedule. [Read the English guide](README.en.md).

[**下载最新版**](https://github.com/beaufang/recraft/releases/latest/download/recraft.zip)　·　[安装与上手](#安装与上手)　·　[更新日志](CHANGELOG.md)　·　[所有版本](https://github.com/beaufang/recraft/releases)

![在 Recraft 卡片库中浏览学习方法、用户研究和阅读笔记，答案默认折叠](docs/images/cards.png)

## 一张好卡片，值得反复改写

读完一本书，你划下了「主动回忆」四个字。几天后再看，当然眼熟。换个问法呢？

> **读了三遍觉得很熟，为什么合上书就讲不出来？**

在 Obsidian 里选中那段话，运行 `Recraft: Create flashcard from selection`。选中的内容已经放在答案里，你只需要写下问题。还可以自动带上来源双链和标签，方便以后回到那一页。

### 先想一想，再看自己漏了什么

复习时，先只看问题。卡住了就看一条提示，有了答案再逐项核对，最后展开解析。勾选只用来自查，不会改动笔记里的清单。

![复习时逐条核对要点，查看解析和四档评分对应的下次复习间隔](docs/images/review.png)

每个评分下方都写着下次复习的间隔。按错了可以撤销上一张评分。如果发现问题太宽、例子过时，随手标为「待修订」，写一句批注。下次坐到电脑前，就能沿着批注改回原笔记。

### 今天只有五分钟，也能从容开始

- **想认真练一轮**　选 5 分钟或 10 张，混合复习，也可以只练一个主题。双链、标签、目录和笔记属性都能用来划定范围。
- **只想快速翻一遍**　在「浏览」里按主题、状态和目录筛选，用卡片墙扫一眼、切列表查找，或在手机上左右滑动逐张看。浏览不会记录评分，也不会改变复习时间。
- **想回到原文**　点击文件图标。桌面空间足够时，原卡在旁边打开。窄窗口和手机用独立标签页，保留浏览位置。
- **隔了一阵才回来**　先预览，再把积压的到期卡分摊到未来几天。计划休息时也可以开启假期模式。

### 哪些问题值得重写？

在「洞察」里看近 7、30 或 90 天的回忆表现，按主题比较投入的时间和记住的比例。遇到反复忘记的问题，可以直接展开答案、打开原卡修改。想安排接下来一周，就到日历里看每天有哪些卡到期。

![学习洞察中的实际保持率、复习次数和用时趋势，使用示例数据](docs/images/insights.png)

## 安装与上手

需要 **Obsidian 1.8.0 或更高版本**。支持桌面端和移动端。

1. 下载 [recraft.zip](https://github.com/beaufang/recraft/releases/latest/download/recraft.zip)，解压得到 `recraft` 文件夹。
2. 把整个文件夹放进当前库的 `.obsidian/plugins/`。确认 `.obsidian/plugins/recraft/main.js` 与 `manifest.json`、`styles.css` 位于同一层。
3. 重新加载 Obsidian，在「设置 → 第三方插件」里启用 **Recraft**。打开命令面板，运行 `Recraft: Open review workspace`。

手动更新时，重新下载上面的最新版，只替换这三个文件，保留原来的设置和 `logs/` 目录。需要旧版时可到 [发布记录](https://github.com/beaufang/recraft/releases) 选择对应版本。

已使用 BRAT 的用户也可以通过仓库名 `beaufang/recraft` 添加插件。

### 试做第一张卡片

点击「新建卡片」，在原生编辑器里保留顶部属性，把模板正文换成下面的内容。最简单的卡片只需要问题和答案，提示、要点都可以省略。

```markdown
## 问题
读了三遍觉得很熟，为什么合上书就讲不出来？

## 提示
看到答案和自己想出答案，差在哪里？

## 要点
- 重读时，原文提供了线索，容易产生熟悉感
- 合上书后，需要自己提取信息

## 解析
读下一节前，先合上书，用自己的话说出上一节的结论，再翻回去查漏。
```

新建的空白模板先保存在「草稿」。写好后，回到工作台，在「草稿」里点「加入复习」，再到「复习」页点「开始复习」。

已有问答笔记？直接在那篇笔记里运行 `Recraft: Add current note as card`，就可以原地加入复习。

<details>
<summary><strong>常用快捷键与手机手势</strong></summary>

| 场景 | 操作 |
| --- | --- |
| 复习 | `H` 看提示，`Space` 逐层揭晓，`A` 全部展开 |
| 评分 | `1` 忘了，`2` 模糊，`3` 记得，`4` 轻松，`Z` 撤销上一张评分 |
| 修改卡片 | `E` 编辑原卡，`R` 标为待修订 |
| 卡片墙和列表 | `A` 全部展开或收起 |
| 单卡浏览 | `Space` 翻面，`←` / `→` 切卡，`O` 查看原文，`Esc` 返回 |

手机复习默认左滑揭晓，右滑看提示或收起答案。横滑不会直接评分。在「设置 → Recraft → 触屏手势」中可更改或关闭手势。

</details>

<details>
<summary><strong>复习数据和个性化参数怎么算？</strong></summary>

实际保持率只统计评分前已进入长期复习的记录。「模糊」「记得」「轻松」都算记起。满 20 次长期复习才显示保持率。未来用时估算需要至少 20 次有效计时，忽略缺失、为零或超过 10 分钟的记录。

默认参数开箱即用。积累足够历史后，可在桌面端「洞察 → FSRS-6 个性化」中手动启动离线训练。需要至少 500 个跨学习日训练样本和 100 个来自后续学习日的验证样本。新参数在验证集上表现更好时，你可以选择应用。它只影响之后的评分，也可以回退。

</details>

<details>
<summary><strong>停用插件、换设备或使用外部 AI 时，数据在哪里？</strong></summary>

- 问答保存在 Markdown 正文中。卡片身份和复习状态放在顶部的 `sr_*` 属性里，可用 Obsidian Properties 和 Bases 查看。保留唯一的 `sr_id`，移动或重命名卡片后仍能关联历史。
- 评分历史按设备分开保存在 `.obsidian/plugins/recraft/logs/`。换设备时，如果想看到完整洞察，请让同步工具同时覆盖日志和插件设置。重装前请备份这些文件。
- Recraft 本身不发起网络请求，也不内置 AI 服务。「复制制卡规范」只将文本写入剪贴板。用外部工具批量制卡时，可按 [Markdown 制卡规范](docs/ai-card-spec.md) 生成草稿，再逐张审阅。

</details>

---

[反馈问题或建议](https://github.com/beaufang/recraft/issues)　·　[开发与验证](AGENTS.md)　·　[MIT 许可](LICENSE)
