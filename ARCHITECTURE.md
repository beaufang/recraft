# Architecture

## 1. 分层架构

```mermaid
flowchart TB
    subgraph UI["src/ui/ (Preact JSX 视图层)"]
        View["RecraftView (ItemView)"]
        App["App & Review / Hub / Triage 组件"]
        MDBlock["MarkdownBlock (Preact <-> MarkdownHost 桥接)"]
    end

    subgraph Adapter["src/obsidian/ (Obsidian 宿主适配层)"]
        Indexer["MetadataCache 增量索引器"]
        FM["Frontmatter 原子读写器 (processFrontMatter)"]
        Paths["隐私与排除目录过滤边界"]
        MDHost["MarkdownHost (独立 Component 生命周期)"]
    end

    subgraph Core["src/core/ (纯 TypeScript 引擎层)"]
        Types["领域类型与状态机定义"]
        Parser["Markdown Q&A 与渐进揭晓解析器"]
        FSRS["FSRS-6 调度器 (同步封装 ts-fsrs)"]
        Queue["聚焦权重 & 临界遗忘排程器"]
        Resched["弹性平滑摊薄重排器"]
        Scope["Scope 匹配引擎"]
    end

    UI --> Adapter
    UI --> Core
    Adapter --> Core
```

## 2. Frontmatter 扁平数据契约（原生兼容 Properties & Bases）

| 字段 | 类型 | 写入时机 | 说明 |
| --- | --- | --- | --- |
| `sr_id` | string（1–64 字符；插件与制卡规范使用随机 UUID） | 建卡必填（身份键） | 卡片的稳定身份，移动或重命名不变；复习日志按它归属。与 `sr_status` 同时存在，文件才是卡片 |
| `sr_status` | `draft \| active \| paused \| rewrite \| graduated` | 建卡必填 | 活卡片 5 态生命周期 |
| `sr_due` | ISO 8601 字符串 | 首次复习惰性写入 | 下次到期时间（支持分钟级步长与天级间隔） |
| `sr_state` | `new \| learning \| review \| relearning` | 首次复习惰性写入 | FSRS 内部学习态 |
| `sr_stability` | number | 首次复习惰性写入 | 记忆稳定度（天，保留最多 4 位小数，不低于 `0.001`） |
| `sr_difficulty` | number | 首次复习惰性写入 | 难度（1.00–10.00） |
| `sr_reps` | number | 首次复习惰性写入 | 累计复习次数 |
| `sr_lapses` | number | 首次复习惰性写入 | 累计遗忘重学次数 |
| `sr_last_review` | ISO 8601 字符串 | 首次复习惰性写入 | 上次实际复习时间 |
| `sr_learning_step` | 非负安全整数 | `learning` / `relearning` 评分时写入 | 当前短期学习步索引，旧卡缺失按 0 处理，进入 `review` 时删除 |
| `sr_log` | string | 评分时同事务写入 | 紧凑的单卡复习历史（分号分隔的 `tsMs,rating,state,elapsed,scheduled[,durationMs]`）；默认在属性栏用 CSS 隐藏，损坏不阻断复习，下次写入时静默剔除坏段自愈 |
| `sr_note` | string | 可选 | 标记 `rewrite` 时的一句话修订批注，恢复 `active` 时清除 |
| `sr_priority` | `high` | 可选 | 单卡重点标记，取消时删除。无其他等级，不影响 FSRS 状态或保持率 |
| `sr_retention` | number | 可选 | 单卡覆写目标保持率（`0.5 < r < 1`） |
| `question` | string | 可选 | 显式覆写题面 |
| `project` | string 或 string[] | 可选 | 项目名或带引号的双链。可配置属性名，新卡按列表写入，切换属性名不迁移旧卡 |

项目以笔记属性为准。宿主解析双链目标并排除禁用目录，Scope 按项目名忽略大小写精确匹配，同一项目只计一次。保存的范围可组合项目、双链、标签、目录和属性条件。同一张卡跨项目共享身份、调度与历史。

「仅看重点」直接读取 `sr_priority`，可叠加其他浏览条件。队列先按范围、状态和到期规则确定可复习卡片，再按原规则混排。已到期的短期巩固仍在最前，短期巩固组内和其余卡片组内分别将重点卡稳定前移，再应用本轮上限。会期内刷新保留当前题目，后续卡片按最新标记排序。

工作台只在内存中保留浏览条件。从结果发起复习时，先按现行调度筛出可复习卡片，再固定本轮路径和身份，后续会期继续验证范围、状态与调度。浏览器中的状态操作在写入时校验卡片 ID、原状态和批注。

仅当所有调度字段均缺失或为 null 时才视为惰性新卡。调度字段不完整或无效时，保留原始记录，暂停评分和重排，并在主页提示修复。

只有 `sr_status` 而没有可用 `sr_id` 的笔记是「未登记卡片」：不进任何队列，主页提示数量，用户点「补上 ID」后才成为卡片。多个文件共用一个 `sr_id` 时各自仍是卡片（调度状态在各文件里），主页按 ID 分组列出，每张可「作为新卡片」换新 ID。身份只在显式动作里写入：插件新建卡片、把当前笔记加入复习、主页补 ID；扫描永不写盘。

## 3. FSRS-6 与弹性排程不变式

- **同步树摇封装**：直接从 `ts-fsrs/models/fsrs-6` 导入 `FSRS6Model` 并通过 `defineScheduler` 同步装配中间件，不引入动态 `import()` 与废弃的 legacy `fsrs()` API，确保移动端单文件 CJS 包体最小、冷启动零异步延迟。
- **次日刷新点（Day Rollover）**：`learning` / `relearning` 按精确时间戳判断是否到期；`review` 按本地次日刷新点（默认 `04:00`）判断。
- **平滑摊薄保真**：断更一键平滑摊薄仅重分配逾期卡的 `sr_due`，绝不篡改 `sr_stability` / `sr_difficulty`；下次真实复习时 FSRS 仍按真实 `elapsedDays` 精确计算记忆更新。

## 4. 多端异步同步防冲突策略

- **Frontmatter 为调度与历史正本**：仅在评分、撤销、切态、写 `sr_note` 或执行重排时经 `processFrontMatter` 原子写盘；浏览与勾选要点自查零写盘。
- **单卡内嵌紧凑 `sr_log`**：每次评分与调度字段在同一 `processFrontMatter` 事务内写入分号分隔的紧凑记录（`tsMs,rating,state,elapsedDays,scheduledDays[,durationMs]`），随卡片 `.md` 天然通过 Obsidian Sync 与各类第三方同步跨设备到达，无需额外同步开关。属性栏默认通过 CSS 隐藏 `sr_log`（可在设置中切换）。`sr_log` 不参与 `fsrsError` 判定；读取时静默跳过坏段，下次评分写盘时自动剔除坏段保留有效段（无有效段或类型非法时自动重置），惰性新卡首学与「作为新卡片」换新 ID 时自动重置/清除旧历史，并向前兼容忽略段尾未知列。
- **V2 权重优化隔离**：桌面端按需在 Web Worker 运行 WASM 拟合，产出的纯 JSON 权重经用户确认后写入插件设置并随配置同步到手机端，手机端由纯 TS `ts-fsrs` 直接使用。

## 5. 学习洞察与参数验证

进入洞察时直接从当前索引卡片的 `sr_log` 懒解析历史，无需外部日志文件，卡片更新后实时刷新。同一时刻同一身份的评分或学习状态冲突时静默舍弃该组。惰性新卡忽略残留 `sr_log`；排除当前身份重复或时间在未来的记录。没有日志时，仍可从当前卡片计算排期和稳定度。

历史按本地学习日划分，使用日历日期差计算跨日，避免夏令时带来的小时偏差。主题按当前卡片属性归属。比较窗口为相邻两个等长时段，逾期卡归入今天。用时估计只采用大于零且不超过 10 分钟的记录。

训练仅接受从 new 开始的完整序列。核对复习次数、末次时间、相邻 elapsedDays，跳过超过 1024 次的长序列。每个跨日评分构成一份包含前序记录的样本。以整个学习日为界，尽量按时间顺序取前 80% 训练、后 20% 验证，至少 500 次训练和 100 次验证。

构建将压缩的 WASI Preview 1 资源与浏览器 Worker 打包入单文件。桌面端按需解压，训练输入只含数值序列和模型配置。显式指定 FSRS-6，在同一验证集上比较新旧模型对数损失。只有 21 项权重全部合法且损失降低才开放确认。应用和回退仅写设置，保留上一组自定义参数。退出页面、取消或完成训练时终止 Worker。
