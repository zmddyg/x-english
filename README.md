# X 英文助读

在 iPhone Safari 刷 X 时，发现值得学的词和用法，直接在原文查词。安装物只有一个 [x-english.user.js](x-english.user.js)，无需服务器或构建 App。

- 支持推文和 X 文章，并提供需单独启用的 IEEE Spectrum 文章试用；没被自动标记的词也能自由选择。
- 紧凑词卡，英文优先，中文短义和例句按需展开；音标、词性可关闭。
- 蓝紫玻璃、无尖角词卡、轻微弹性，支持减少动态效果与透明度。
- 默认省额：停留约 2.4 秒、自动请求间隔至少 15 秒、本机每日自动上限 100 次；同语境缓存保留 7 天。自动标记遇到繁忙/限流会暂停；手动重试始终可以发起，脚本不加本地倒计时锁。

<img src="docs/assets/word-dark.png" width="260" alt="贴近原文短语的无尖角词卡">

[历史浅色示意](docs/assets/word-light.png) · [历史动效示意](docs/assets/motion.mp4) · [预览来源](docs/assets/README.md)

上方保留的是 0.13.0 视觉示例。0.16.1 的真实脚本审阅图与动效由 [本轮草稿 PR](https://github.com/zmddyg/x-english/pull/1) 的 CI 生成，见对应运行的 `visual-review` 附件。

## 安装到 iPhone

1. 安装并打开 [Userscripts](https://apps.apple.com/app/userscripts/id1463298887)，设置脚本目录。
2. 下载 [x-english.user.js](x-english.user.js)，放入该目录；更新时替换同名文件，不保留多个副本。
3. 在 Safari 扩展设置中启用 Userscripts，允许访问 `x.com`。
4. 用 Safari 打开 X，打开一次 Userscripts 弹窗，等列表加载完成，再刷新页面。
5. 点「Aa 助读」（文章页点「⋯」），展开「运行状态」，检查版本 **0.16.1**，在设置中填自己的 API 配置。

新安装默认提供智谱 `GLM-4.7-Flash` 配置；旧 Groq 或自定义配置继续保留。免费规则、限额及账户权限以服务商为准。脚本用于 Safari 中的 X 与 IEEE Spectrum 文章，不能作用于原生 App。

Spectrum 试用：另行允许 Userscripts 访问 `spectrum.ieee.org`，打开文章后点左下角「选词」，阅读提示并点「启用 Spectrum 试用」。升级不会自动开始处理新网站。沿用当前 AI 配置；只按阅读或主动查询需要发送当前段落，不提前处理整篇文章。其他网站尚未支持。

详细操作、额度说明与故障排查见 [使用说明](docs/usage.md)。iPhone 安装、系统选区、键盘与流畅度按[真机清单](docs/iphone-checklist.md)确认。

## 本地开发与 DOTS

使用 Node.js 22 或更新版本：

```sh
npm ci
npm run dev
```

打开 `http://127.0.0.1:4173`。预览台加载正式脚本，支持词卡、文章、设置、加载、限流等场景，可切换浅深色、320 / 390 / 430 px 和减少动态效果。保存脚本后自动刷新，也可关闭自动刷新检查动画。

**预览不需要 X 账号或 API Key，不会发真实模型请求。** 配置和缓存仅保存在内存中，不会同步到手机；不要填写真实 Key。

DOTS 云电脑可运行：

```sh
npm run dev -- --host 0.0.0.0 --port 4173
```

然后预览或转发 4173 端口。完整步骤和可直接复制的任务说明见 [DOTS 交接](docs/dots-handoff.md)，实现位置见 [代码地图](docs/architecture.md)。

## 检查与截图

```sh
npx playwright install --with-deps webkit chromium
npm run check
npm test
```

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 不消耗额度的交互预览 |
| `npm run check` | JS 语法、版本一致性、文档链接 |
| `npm run test:ui` | 界面、动效、定位和辅助功能回归 |
| `npm test` | 完整浏览器测试，全部使用模拟 API |
| `npm run preview` | 当前版本词卡截图与实际时长动效录像 |
| `npm run preview:review` | WebKit 320 / 390 / 430 px 词卡、控制页与设置审阅图 |
| `npm run preview:glass` | 控制面板、词卡、窄屏与材质预览 |
| `npm run test:report` | 最近一次测试报告 |

MP4 转换需要 FFmpeg。自动截图、测试报告和发布包不进入 Git；仓库仅保留少量有来源说明的示意图。

## 本次改进

0.15.0 调整词卡排版与对齐、蓝紫材质和动效，删除多余提示与外层菜单，精简首页和设置说明；见[设计说明](docs/visual-design.md)。模型、缓存和省额策略不变。

## 既往审计

0.14.1 补充智谱错误诊断：分别说明服务繁忙、账户限制、参数错误等原因，并显示安全的错误码，便于排查连接问题。

0.14.0 修复普通推文的触摸抖动和误查、选词覆盖语义按钮、跨午夜漏存用量，以及控制面板的焦点和背景隔离问题，并增加前端预览与 GitHub 自动检查。

复现、修复和验证范围见 [审计报告](docs/audit-v0.14.0.md)，版本记录见 [CHANGELOG](CHANGELOG.md)。

## GitHub 与 DOTS

项目仓库：[zmddyg/x-english](https://github.com/zmddyg/x-english)。按 [克隆与同步步骤](docs/github.md)获取源码，在 DOTS 中连接这个仓库后按 [前端交接说明](docs/dots-handoff.md)启动。GitHub Actions 执行检查和测试，不会自动发布网站；运行结果见仓库的 Actions 页面。

这是个人使用项目，尚未选择开源许可证。
