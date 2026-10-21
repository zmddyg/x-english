# GitHub 仓库与同步

项目仓库：[zmddyg/x-english](https://github.com/zmddyg/x-english)。这是个人使用项目，目前没有选择开源许可证。GitHub Actions 用于检查和测试，不会自动发布网站。

后续开发以 `main` 为起点，新改动通过工作分支和 PR 合入 `main`。手机安装使用 [0.30.0 ZIP 附件](https://github.com/zmddyg/x-english/releases/download/v0.30.0/x-english-0.30.0.zip)：包内只有 `x-english.user.js`，在「文件」中解压后移入 Userscripts 目录，更新时替换同名文件，无需手改后缀。仓库为私有，下载前需在 Safari 登录有访问权限的 GitHub 账号。

[发行页](https://github.com/zmddyg/x-english/releases/tag/v0.30.0)也提供[单独的脚本附件](https://github.com/zmddyg/x-english/releases/download/v0.30.0/x-english.user.js)。手机优先用上述 ZIP；GitHub 的 raw 文本在 Safari 保存时可能变成 `.txt`，不再作为安装入口。

0.30.0 将词卡主要操作集中为翻译图标、「换个语境」「选词组」和省略号「更多学习操作」。例句生成后，同一入口改为「收起例句 / 查看例句」，反复开合只切换已有内容；「读原句」、推荐理由与行内「标记偏好」收进下方展开区。「词典义」仍独立展开，长按 Aa 的圆形扇形菜单保持不变。沿用原 Key、存储 key、schema、七天缓存身份和同名文件，不因界面开合增加 AI 请求。

0.23.0 起提供固定更新地址，Userscripts 可检查并更新原文件；私有仓库原始地址访问受限时继续用 ZIP。更新时沿用实际安装的旧文件名，不先删除再另取新名。具体步骤与整套 Key 备份见[更新与设置备份](usage.md#更新与设置备份)。

版本来源：0.17.0 接着 `design/reading-surfaces-v0.15` 的 0.16.1 开发，`feat/spectrum-glass-launcher` 补充了统一入口与 Spectrum 手机修复，保留 DOTS 的玻璃、词卡、设置和请求队列。这两条分支是本轮的开发历史，后续工作不再以它们为默认起点。

## 首次获取源码

在本机或 DOTS 云电脑运行：

```sh
git clone --branch main https://github.com/zmddyg/x-english.git
cd x-english
npm ci
```

使用 Node.js 22 或更新版本。若 DOTS 已经检出仓库，直接进入项目目录运行 `npm ci`，不必再次克隆。启动预览见 [DOTS 交接说明](dots-handoff.md)。需要登录时使用本机凭据管理器或 SSH，不把密码、令牌或 API Key 写入源码。

## 同步和提交

开始新任务时，先同步主分支并新建工作分支。如果有未提交的改动，先提交，或用 `git stash` 临时保存，再切换分支：

```sh
git status
git switch main
git pull --ff-only
git switch -c feat/your-change
npm ci
```

完成修改后运行 `npm run check` 和相关测试，检查 `git diff`，再提交并推送：

```sh
git add .
git commit -m "Refine frontend"
git push -u origin HEAD
```

`feat/your-change` 换成这次任务的分支名；继续已有工作时留在原工作分支，不必重复创建。首次提交可能需设置自己的 Git `user.name` 和 `user.email`。提交 PR 时以 `main` 为 base；已有远端的仓库不需要再次 `git remote add origin`。

## 源码 ZIP

ZIP 可用于离线查看和运行，但不包含 Git 历史。后续持续开发建议克隆上面的仓库，而不是在解压目录重复初始化。解压时保留 `.github/`、`.gitignore`、`.gitattributes`、`.editorconfig`、`.nvmrc` 等点开头的文件。

## 推送后核对

- README 图片和文档链接可用，无本机绝对路径。
- [Actions](https://github.com/zmddyg/x-english/actions) 自动安装 WebKit / Chromium，执行检查和完整测试，无需 secrets；结果以每次实际运行为准。
- 不包含 `node_modules/`、`artifacts/`、`releases/`、报告、`.env` 或真实 API 配置；`.gitignore` 已排除本地产物。
- 不提交「导出全部设置」生成的 JSON，它包含所有服务 Key；也不提交自己的收藏 JSON、原文语境、笔记或其他阅读数据。0.22.0 的收藏备份从插件导出到「文件」，没有自动上传 GitHub 的功能；脚本发布包仍只含一份 `.user.js`。

普通前端迭代可先跑 `npm run test:ui`，收藏改动加跑 `npm run test:saved`；较大改动运行 `npm test`。首次运行测试前，按 [README](../README.md) 安装 Playwright 浏览器。
