# Recraft Agent Operating Rules

开发或修改 Recraft 代码、样式、契约或文档前，先通读本文件；跨术语与架构细节以 [GLOSSARY.md](GLOSSARY.md)、[PRODUCT.md](PRODUCT.md)、[DESIGN.md](DESIGN.md) 与 [ARCHITECTURE.md](ARCHITECTURE.md) 为准。

## 快速命令与门禁

- 首次克隆先激活钩子：`git config core.hooksPath .githooks`
- 安装依赖：`npm ci`（首次无锁文件时 `npm install`）
- 统一质量门禁（类型检查 + ESLint/Obsidian 规则 + Stylelint + Vitest）：`npm run check`
- 确定性构建（合并 `styles/*.css` → `styles.css` 并编译 `main.js`）：`npm run build`
- 监听开发：`npm run dev`
- **提交前必须全量通过 `npm run check && npm run build`**，禁止跳过钩子或关闭 `obsidianmd/*` 规则。

## 三层架构边界（ESLint 硬门禁强制执行）

1. **`src/core/`（纯 TypeScript 引擎层）**
   - 严禁导入 `obsidian`、`preact`、`@codemirror/*`、`node:*` 或访问 DOM 全局对象。
   - 所有时钟（`now: Date`）、随机数与配置通过参数注入，保证在纯 Node/Vitest 下高速可测。
   - 优先使用联合类型与值对象表达状态，让非法状态无法表示。
2. **`src/obsidian/`（Obsidian 宿主适配层）**
   - 严禁导入 `preact` 或 `node:*`。所有文件与路径读写走 Obsidian `Vault` / `DataAdapter` / `MetadataCache` API。
   - 所有 Frontmatter 写回必须通过 `app.fileManager.processFrontMatter` 原子执行，且只在用户显式动作时写盘；浏览、切卡、要点自查勾选**绝不写盘**。
   - 所有扫描、索引、新建卡片均须经过 `isExcludedVaultPath` 隐私边界过滤（跳过排除目录与 `*.mdenc`）。
3. **`src/ui/`（Preact 声明式视图层）**
   - 严禁使用 `dangerouslySetInnerHTML` 或裸 `document.createElement`。
   - 一切 Markdown 正文、提示、要点、解析与来源预览必须经由 `<MarkdownBlock />`（底层为 `MarkdownHost` + 独立 Obsidian `Component` 卸载）渲染。
   - 严禁写行内静态样式赋值；所有样式写在 `styles/` 中并复用 Obsidian 原生 CSS 变量。

## 双端与社区插件铁律

- **全端兼容（`isDesktopOnly: false`）**：严禁在 `src/` 引入 Node 专用模块或原生二进制依赖；V2 桌面端 WASM 权重优化必须按平台条件懒加载，不得阻塞移动端启动。
- **跨窗口与焦点安全**：独立 Popout 窗口中的 DOM 类型判断用 Obsidian `instanceOf()`；分栏打开原笔记或来源上下文时显式恢复当前 `RecraftView` 焦点。
- **资源托管**：事件监听与定时器全部通过 `Plugin.registerEvent` / `registerDomEvent` / `registerInterval` 或子 `Component` 托管；不要在 `onunload()` 中主动 `detachLeavesOfType`。
- **禁止污染日常库**：自动化脚本与 Agent 不得直接向用户日常生产库部署插件；实机验收只使用独立合成测试库。

## 编码与测试纪律

- 先减后增，最小 diff，不写只为假想扩展服务的透传层。
- 单元测试聚焦 `src/core/` 纯逻辑、边界条件与状态机（如代码块内的 `---`/`##`、次日 04:00 刷新边界、惰性新卡与水蛭判定），测行为不测内部实现。
- 改动 Frontmatter 字段或 Markdown 解析约定前，同步更新 [ARCHITECTURE.md](ARCHITECTURE.md) 与 [docs/ai-card-spec.md](docs/ai-card-spec.md)。
- 按 [发布流程](docs/release.md) 执行。默认推送数字标签直接发布正式版，体验版和原样转正仅从 `beta` 手动运行 Release。正式版先发布再同步 `main`，其 CI 通过即完成。更新版本号时须同步 `manifest.json`、`package.json`、`package-lock.json`、`versions.json` 与 [CHANGELOG.md](CHANGELOG.md)。
