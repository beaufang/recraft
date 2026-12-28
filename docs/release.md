# Recraft 发布流程

默认直接发正式版。需要先体验时，使用 `beta` 分支发布 GitHub Pre-release，经 BRAT 体验后原样转正。体验期间，`main` 的 `manifest.json` 和 GitHub Latest 都保留当前正式版。

## 准备候选提交

1. 从最新的 `main` 准备候选分支。首次体验可从 `main` 创建 `beta`，已有 `beta` 则先核对分支差异并同步正式版。
2. 使用未发布的纯数字版本 `X.Y.Z`，同步 `manifest.json`、`package.json`、`package-lock.json` 和 `versions.json`，保留旧映射。在 `CHANGELOG.md` 顶部沿用上一版格式写好面向用户的更新说明。
3. 本地执行 `npm ci`、`npm run check`、`npm run build` 和 `node scripts/release-notes.mjs`。按受影响的功能在独立合成测试库验收，提交并推送候选分支。启用 `git config core.hooksPath .githooks`，确保 GitHub CLI 已登录。

## 选择发布入口

| 目的 | 操作 | 结果 |
| --- | --- | --- |
| 直接发布正式版 | 在候选提交上执行 `git tag -a X.Y.Z -m "X.Y.Z"`，再执行 `git push origin refs/tags/X.Y.Z` | 数字标签触发正式发布并更新 Latest |
| 先发体验版 | 推送候选提交到 `beta`，执行 `gh workflow run release.yml --ref beta -f prerelease=true` | 工作流创建数字标签和 Pre-release，Latest 保持不变 |
| 体验版原样转正 | 保持 `beta` 指向已验收的标签提交，执行 `gh workflow run release.yml --ref beta -f prerelease=false` | 核对提交及三个附件的 SHA-256，只修改发布状态，原附件和版本号不变 |

**手动运行 Release 会实际发布。** 仅允许选择 `beta` 分支，默认勾选 `prerelease`。体验版不要手动推送数字标签。不要预建同名 Release 或草稿，也不要覆盖已发布的标签或附件。

[Release 工作流](../.github/workflows/release.yml) 校验版本、更新说明、测试和构建可复现性。新发版本生成构建证明。发布结果通过 GitHub API 核对标签、发布状态、Latest 及 `main.js`、`manifest.json`、`styles.css` 的上传状态、大小和摘要。常规发版无需在 CI 或本地重新下载附件。

## 完成条件

- **体验版**　确认 Release 工作流成功且版本标为 Pre-release，到此停止。通过 BRAT 添加 `beaufang/recraft` 并选择要体验的版本。需要改动时递增版本，重新发布体验版。
- **正式版**　确认 Release 工作流成功、目标版本为 Latest，再将已发布的提交快进到 `main` 并推送。若 `main` 已前进，先核对差异，避免混入未验收的更改。推送钩子与 [main CI](../.github/workflows/ci.yml) 会核对正式版、三个附件和清单摘要。**main CI 通过即完成**，无需等待市场刷新、操作社区后台或模拟升级。
- **异常处理**　发布失败或结果不符时，先停止更新 `main`，检查工作流、标签和发布状态。仅在排查附件问题时按需下载。涉及数据迁移、安装兼容性、升级异常或用户明确要求时，在独立合成测试库验证升级。日常库由用户自行更新。

[BRAT 开发指南](https://github.com/TfTHacker/obsidian42-brat/blob/main/BRAT-DEVELOPER-GUIDE.md) · [GitHub Actions 发布指南](https://docs.obsidian.md/plugins/releasing/github-actions)
