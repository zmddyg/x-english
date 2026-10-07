# GitHub 仓库与同步

项目仓库：[zmddyg/x-english](https://github.com/zmddyg/x-english)。这是个人使用项目，目前没有选择开源许可证。GitHub Actions 用于检查和测试，不会自动发布网站。

0.17.0 从 `design/reading-surfaces-v0.15` 的 0.16.1 继续，工作分支为 `feat/spectrum-glass-launcher`。本轮修复 PR 以设计分支为 base，保留 DOTS 的玻璃、词卡、设置和请求队列；不是从较旧的主分支重做这些功能。继续协作前先核对当前分支及远端进度，避免用旧的本地目录覆盖它。

## 首次获取源码

在本机或 DOTS 云电脑运行：

```sh
git clone https://github.com/zmddyg/x-english.git
cd x-english
npm ci
```

使用 Node.js 22 或更新版本。若 DOTS 已经检出仓库，直接进入项目目录运行 `npm ci`，不必再次克隆。启动预览见 [DOTS 交接说明](dots-handoff.md)。需要登录时使用本机凭据管理器或 SSH，不把密码、令牌或 API Key 写入源码。

## 同步和提交

在已有仓库中同步当前分支；如果有未提交的改动，先提交，或用 `git stash` 临时保存后再同步：

```sh
git status
git pull --ff-only
npm ci
```

完成修改后运行 `npm run check` 和相关测试，检查 `git diff`，再提交并推送：

```sh
git add .
git commit -m "Refine frontend"
git push -u origin HEAD
```

首次提交可能需设置自己的 Git `user.name` 和 `user.email`。可在自己的工作分支开发，由 PR 合并到主分支；已有远端的仓库不需要再次 `git remote add origin`。

## 源码 ZIP

ZIP 可用于离线查看和运行，但不包含 Git 历史。后续持续开发建议克隆上面的仓库，而不是在解压目录重复初始化。解压时保留 `.github/`、`.gitignore`、`.gitattributes`、`.editorconfig`、`.nvmrc` 等点开头的文件。

## 推送后核对

- README 图片和文档链接可用，无本机绝对路径。
- [Actions](https://github.com/zmddyg/x-english/actions) 自动安装 WebKit / Chromium，执行检查和完整测试，无需 secrets；结果以每次实际运行为准。
- 不包含 `node_modules/`、`artifacts/`、`releases/`、报告、`.env` 或真实 API 配置；`.gitignore` 已排除本地产物。

普通前端迭代可先跑 `npm run test:ui`；较大改动运行 `npm test`。首次运行测试前，按 [README](../README.md) 安装 Playwright 浏览器。
