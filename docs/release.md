# Recraft 正式发布

社区目录从默认分支的 `manifest.json` 读取版本，再下载同名正式 Release 的附件。先发布并验证附件，再更新默认分支。已发布的标签与附件保持不变。

1. 从最新的 `main` 建立候选分支。同步修改 `manifest.json`、`package.json`、`package-lock.json` 和 `versions.json`，保留旧版本映射。在 `CHANGELOG.md` 顶部沿用上一版的版本标题格式，写好面向用户的说明。
2. 执行 `npm ci`、`npm run check`、`npm run build` 和 `node scripts/release-notes.mjs`。按受影响的功能完成独立测试库验收。提交并推送候选分支。
3. 在 Actions 的 Release 工作流中选择候选分支手动运行，验证版本、说明、测试、构建和附件。手动运行始终只做演练。需要预检时，在社区开发者后台使用 Review branch。
4. 确认候选提交后，在该提交上创建与清单一致的数字标签并推送，例如 `git tag -a 0.1.1 -m "0.1.1"` 和 `git push origin refs/tags/0.1.1`。推送标签是唯一的正式发布触发器。不要提前创建同名 Release。
5. 工作流拒绝版本倒退，生成构建证明，创建草稿并回下载三个独立附件核对 SHA-256。验证通过后才公开并设为 Latest。若失败，先确认草稿及附件状态，避免覆盖公开版本。
6. 核对正式 Release、标签提交和三个附件，再将已验收的候选提交快进到 `main`。在社区后台核对实际扫描的版本、构建结果和错误。必要时用 Check for new releases。首次发布还需单独确认 Publish，后续无需重新提交插件。

[官方提交指南](https://docs.obsidian.md/plugins/releasing/submit-plugin) · [GitHub Actions 发布指南](https://docs.obsidian.md/plugins/releasing/github-actions)
