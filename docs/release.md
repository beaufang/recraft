# Recraft 正式发布

社区目录从默认分支的 `manifest.json` 读取版本，再下载同名正式 Release 的附件。先发布并验证附件，再更新默认分支。已发布的标签与附件保持不变。

**常规发版由 [Release 工作流](../.github/workflows/release.yml) 负责附件校验。本地不重复下载附件、计算哈希或模拟客户端升级。**

## 常规发版

1. 从最新的 `main` 建立候选分支。同步修改 `manifest.json`、`package.json`、`package-lock.json` 和 `versions.json`，保留旧版本映射。在 `CHANGELOG.md` 顶部沿用上一版的版本标题格式，写好面向用户的说明。
2. 执行 `npm ci`、`npm run check`、`npm run build` 和 `node scripts/release-notes.mjs`。按受影响的功能完成独立测试库验收。提交并推送候选分支。
3. 在已验收的候选提交上创建与清单一致的数字标签并推送，例如 `git tag -a 0.1.1 -m "0.1.1"` 和 `git push origin refs/tags/0.1.1`。推送标签是唯一的正式发布触发器。不要提前创建同名 Release。
4. 等待该标签触发的 Release 工作流成功。工作流检查版本递增、运行测试和构建、生成构建证明，并从草稿下载三个附件核对 SHA-256。全部通过后才公开发布并设为 Latest。
5. 通过 GitHub 页面或 API 确认标签指向候选提交、Latest 版本正确，附件列表包含 `main.js`、`manifest.json` 和 `styles.css` 且大小均非零。随后将候选提交快进到 `main` 并推送。
6. 在社区后台核对实际扫描的版本、构建结果和错误。必要时用 Check for new releases。首次发布还需单独确认 Publish，后续无需重新提交插件。

## 按需验证

- **发布演练**　修改发布工作流或构建方式时，可在 Actions 中选择候选分支手动运行 Release。手动运行只做演练，不会上传附件或公开发布。需要社区预检时使用 Review branch。
- **发布异常**　工作流失败或发布信息不符时，先暂停更新 `main`，检查失败步骤、草稿及附件状态。只有需要排查文件内容或完整性问题时才在本地下载相关附件。
- **客户端升级**　涉及数据迁移、安装兼容性、更新异常或用户明确要求时，才在独立合成测试库中验证从旧版升级。日常库不参与验收。

[官方提交指南](https://docs.obsidian.md/plugins/releasing/submit-plugin) · [GitHub Actions 发布指南](https://docs.obsidian.md/plugins/releasing/github-actions)
