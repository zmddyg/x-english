# 预览来源

`launcher-v0.17.0-light.png` 和 `launcher-v0.17.0-dark.png` 来自 0.17.0 的实际脚本：统一选词入口与玻璃快捷菜单，390 × 700 px、DPR 1、桌面 Chromium、原创模拟正文。没有真实 API 请求，也不是 iPhone 真机截图。[来源与文件校验值](launcher-v0.17.0-provenance.json)记录源码 SHA、浏览器版本和生成命令。`npm run preview:launcher` 可重新生成浅深色截图、原速录像与动画采样；完整产物保存在 Git 忽略的 `artifacts/launcher-review/`。

下列历史示意图来自 0.13.0 的实际脚本，0.14.0 审计版沿用这套视觉与动效。使用模拟推文、模拟释义与 Chromium，CSS 视口为 390 / 320 px，DPR 为 1；不代表当前入口外观、iPhone 性能或真实模型质量。没有真实 API Key 或服务请求。

- `word-dark.png`、`word-light.png`、`word-320.png`：无尖角词卡。
- `motion.mp4`：按正式时长录制的界面动效。

修改设计后可运行 `npm run preview` 生成新的截图与视频，从 `artifacts/` 挑选实际需要的文件替换这里。不要把全部历史录屏、测试 trace 或 API 配置提交进仓库。
