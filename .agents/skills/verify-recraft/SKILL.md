---
name: verify-recraft
description: "在独立的 Obsidian 桌面实例中验证 Recraft 的真实 UI、快捷键和文件写入。修改复习、浏览、洞察、草稿或修订功能后，排查界面回归或需要截图和落盘证据时使用。"
---

先读 [功能地图](features/README.md) 与对应条目。所有命令从 Recraft 仓库根目录运行。仅验证桌面交互。移动真机、跨设备同步、参数训练和未列入地图的入口需要单独验收。

## Launch

使用 Windows 交互式桌面、PowerShell 7、Node.js 24+ 和已安装的 Obsidian 桌面版。默认查找 Program Files 和当前用户的 Programs 目录。非标准安装将 `OBSIDIAN_EXE` 设为可信的 Obsidian.exe 绝对路径。无需登录、同步、开启 Obsidian CLI 或启动服务器。

```powershell
if (!(Test-Path -LiteralPath node_modules/.bin/tsc.cmd)) { npm ci }
npm run build && node .agents/skills/verify-recraft/scripts/verify.mjs run doctor
```

依赖锁变化时先执行 `npm ci`。源码变化后重新构建。构建失败即停，不用上次产物。执行期间停止同一仓库的自动构建。

每次 `run` 从空的系统临时目录启动自己的 Electron 进程，使用独立用户配置、随机名称的合成库、回环地址和动态 CDP 端口。Windows 默认将其隔离在独立的不可见桌面（Win32 Desktop + Job Object）中运行，不会抢占前台焦点或弹出遮挡窗口；需要目视观察窗口时可附加 `--visible` 或设置 `RECRAFT_QA_VISIBLE=1`。只复制本仓的 `main.js`、`manifest.json`、`styles.css`。在确认库路径、文件哈希和唯一插件后，只对临时库点击信任作者。脚本等待四张卡的元数据，真实按 Ctrl+P 执行 `Recraft: Open review workspace`。工作台可见、新卡数为 1、日志出现 `doctor` 才算就绪。每条路径均自动执行启动、检查和清理。

## Doctor

遇到异常先看该次 `actions.jsonl` 中的 `doctor`。需要独立检查时，在终端一运行下列命令，等待 `inspection` 事件。它会给出 30 秒窗口。

```powershell
node .agents/skills/verify-recraft/scripts/verify.mjs run doctor --hold
```

终端二从本次输出复制 16 位 token，执行只读检查。

```powershell
$run = Read-Host '本次 inspection 的 token'
node .agents/skills/verify-recraft/scripts/verify.mjs doctor $run
```

检查进程存活、本次配置目录的 DevToolsActivePort、库路径、构建哈希、插件版本、命令、四张卡和工作台。只读命令不会启用插件或操作 UI。检查失败、窗口被遮挡或已有驱动占用时，等原进程清理，再单独启动新一轮。绝不连接默认端口、按窗口标题猜库、操作共享测试库或日常库。

## Drive

按 [地图](features/README.md) 选择完整路径。每行都可以单独运行。

```powershell
node .agents/skills/verify-recraft/scripts/verify.mjs run phone
node .agents/skills/verify-recraft/scripts/verify.mjs run review
node .agents/skills/verify-recraft/scripts/verify.mjs run projects
node .agents/skills/verify-recraft/scripts/verify.mjs run browse
node .agents/skills/verify-recraft/scripts/verify.mjs run insights
node .agents/skills/verify-recraft/scripts/verify.mjs run drafts
node .agents/skills/verify-recraft/scripts/verify.mjs run rewrite
```

驱动通过 CDP 读取可见控件、检查命中位置并派发鼠标和键盘输入。Ctrl+P 通过选中的命令名确认入口。扩展 [verify.mjs](scripts/verify.mjs) 时优先沿用 `command`、`nav`、`click`、`key`、`see`、`snapshot`。等待观察结果，禁止固定坐标、直接改组件状态或用插件内部方法代替用户操作。断言失败先查证据，保留失败原因和未到达的入口。

## Evidence

每次在 `.tmp/verify-recraft/` 下生成以 token 命名的目录。保留命令、退出码及以下文件，报告中链接本次证据。目录被 Git 忽略，包含本机路径，勿提交。

- `session.json` 保存路径、端口、进程、功能及三个构建文件的 SHA-256。`actions.jsonl` 按时间记录动作、断言、截图、文件变化、失败和清理。
- `00-ready` 开始的同名 PNG 与 JSON 记录实际窗口、可见文字、控件和激活视图。查看操作前后的图，检查截断、遮挡和焦点。失败时尽量保留 `failure` 快照和 `failed-disk.json`。
- `seeded.json`、`before.json`、`after.json` 比较 Markdown、插件 JSONL 和已有或新增的插件设置。启动、浏览、洞察不得修改这些文件。写入操作必须同时核对文件白名单和对应字段，见各条目。不会据此证明没有网络请求或 Obsidian 没有写自己的工作区配置。
- 只有退出码为 0，`cleanup` 后出现 `pass`，且操作与结果和文件副作用一致，才报告通过。未跑的入口单列。

## Cleanup

正常结束或断言失败都通过 `finally` 关闭 CDP，终止本轮子进程并核查临时根目录后删除。Ctrl+C 请求中断，等到 `cleanup`。清理后脚本重读 PNG、JSON 与哈希证据。若进程被外部强杀，先核对本轮 `session.json`、PID、可执行文件及命令行中的独立配置路径。身份不符就停止清理并报告。禁止按名称杀进程、批量删除临时目录或删除证据。

## Helpers

唯一入口为 [scripts/verify.mjs](scripts/verify.mjs)，用上述 `node` 命令执行。它只依赖 Node 内置模块。新改动涉及命令、按钮、默认模板或日志字段时，同步更新脚本与功能地图，重跑受影响的整条路径。
