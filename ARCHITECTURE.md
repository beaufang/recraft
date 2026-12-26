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
        LogStore["按设备分片 JSONL 流水读写"]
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
| `sr_note` | string | 可选 | 标记 `rewrite` 时的一句话修订批注，恢复 `active` 时清除 |
| `sr_retention` | number | 可选 | 单卡覆写目标保持率（`0.5 < r < 1`） |
| `question` | string | 可选 | 显式覆写题面 |

仅当所有调度字段均缺失或为 null 时才视为惰性新卡。调度字段不完整或无效时，保留原始记录，暂停评分和重排，并在主页提示修复。

只有 `sr_status` 而没有可用 `sr_id` 的笔记是「未登记卡片」：不进任何队列，主页提示数量，用户点「补上 ID」后才成为卡片。多个文件共用一个 `sr_id` 时各自仍是卡片（调度状态在各文件里），主页按 ID 分组列出，每张可「作为新卡片」换新 ID。身份只在显式动作里写入：插件新建卡片、把当前笔记加入复习、主页补 ID；扫描永不写盘。

## 3. FSRS-6 与弹性排程不变式

- **同步树摇封装**：直接从 `ts-fsrs/models/fsrs-6` 导入 `FSRS6Model` 并通过 `defineScheduler` 同步装配中间件，不引入动态 `import()` 与废弃的 legacy `fsrs()` API，确保移动端单文件 CJS 包体最小、冷启动零异步延迟。
- **次日刷新点（Day Rollover）**：`learning` / `relearning` 按精确时间戳判断是否到期；`review` 按本地次日刷新点（默认 `04:00`）判断。
- **平滑摊薄保真**：断更一键平滑摊薄仅重分配逾期卡的 `sr_due`，绝不篡改 `sr_stability` / `sr_difficulty`；下次真实复习时 FSRS 仍按真实 `elapsedDays` 精确计算记忆更新。

## 4. 多端异步同步防冲突策略

- **Frontmatter 为调度正本**：仅在评分、切态、写 `sr_note` 或执行重排时经 `processFrontMatter` 原子写盘；浏览与勾选要点自查零写盘。
- **历史流水按设备分片**：每次复习追加至 `.obsidian/plugins/recraft/logs/<device-id>.jsonl`，不同设备只追加自身文件，消除同步覆盖冲突；外置日志缺失时核心调度不受任何影响。每条记录同时写 `cardId`（当时的 `sr_id`）与 `cardPath`，跨设备合并按 `ts + cardId` 去重，卡片移动后历史仍归属同一张卡。
- **V2 权重优化隔离**：桌面端按需在 Web Worker 运行 WASM 拟合，产出的纯 JSON 权重写入插件设置并随配置同步到手机端，手机端由纯 TS `ts-fsrs` 直接使用。
