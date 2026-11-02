# 预览来源

0.32.0 的[浅色页面](liquid-ui-v0.32.0-light.png)、[深色页面](liquid-ui-v0.32.0-dark.png)、[美术总览](liquid-ui-v0.32.0-overview.png)和[原速导航录像](liquid-ui-v0.32.0-motion.mp4)由 `npm run preview:liquid-ui` 采集真实脚本，覆盖词卡、例句与次要操作、释义提示、阅读控制、显示设置、收藏列表、详情、回想和原文选词。共 18 张桌面 Chromium 实图，包含浅深色及 320 px 窄屏，页面无横向溢出、外部网络或执行错误；静态图移开键盘焦点以便审阅材质，录像保留真实导航焦点。纯页面导航没有新增模拟调用，录像仅有明确查词、例句、释义提示的三次模拟任务。[来源与校验](liquid-ui-v0.32.0-provenance.json)记录相同脚本 SHA、各页几何、模拟请求和媒体校验。截图组合只添加画面外标签，未重绘产品界面；不代表 iPhone 真机验收。

0.32.0 预览的[浅色](liquid-v0.32.0-light.png)、[深色](liquid-v0.32.0-dark.png)、[分裂过程](liquid-v0.32.0-sequence.png)与[原速录像](liquid-v0.32.0-motion.mp4)来自实际脚本，390 × 700 px、DPR 2 的桌面 Chromium 和本地原创正文。过程图按同一固定区域组合 0 / 90 / 150 / 190 / 230 / 480 ms 的浏览器截图；录像展示触摸长按、收回及收颈阶段的中途反向，没有改变播放速度。局部光照使用解析曲面法线，没有采集或折射网页像素。[来源与校验](liquid-v0.32.0-provenance.json)记录脚本、媒体和分裂轮廓数量；菜单模拟请求为零。桌面录像用于审阅形态，iPhone Safari 真机手势与性能仍需实际检查。

0.31.0 的[浅色水滴入口](droplet-v0.31.0-light.png)、[深色入口](droplet-v0.31.0-dark.png)与[分裂过程](droplet-v0.31.0-sequence.png)来自该版本发布时的真实脚本，390 × 700 px 桌面 Chromium，使用本地原创模拟正文。过程图组合了 80 / 130 / 180 / 240 / 456 ms 的实际浏览器局部截图；[原速录像](droplet-v0.31.0-motion.mp4)展示触摸长按、收回和键盘中途反向，没有变速。[来源与校验值](droplet-v0.31.0-provenance.json)包含脚本和媒体 SHA-256。`npm run preview:droplet` 可重新生成当前脚本的原始截图、WebM 录像及采样，输出在忽略目录 `artifacts/droplet-review/`；MP4 由原始 WebM 等速转码。没有真实 Key、个人阅读数据或外部模型请求，桌面模拟不代表 iPhone Safari 真机手势或帧率。

`library-v0.23.0-light.png` 与 `library-detail-v0.23.0-dark.png` 是 0.23.0 实际脚本的收藏列表和详情，390 × 844 px、DPR 1、桌面 Chromium 153.0.8010.12，以浏览器触摸操作进入，未裁剪或另行编辑。[释义内收藏的来源标识](library-gloss-v0.23.0-light.png)展示 AI 释义语境及所属主词条。`library-v0.23.0-motion.mp4` 保留原始播放速度，展示收藏详情、原形与原文形式、返回与回想，以及总控、设置和卡内提示书签。[源码、图片和录像校验值](library-v0.23.0-provenance.json)记录来源，源码 SHA-256 为 `df9b9b5e683d8a2bd381ed634a65c8b1dae30e9bf41e12638b15376631ac48b6`。运行 `XENGLISH_CAPTURE_ENGINE=chromium npm run preview:collection` 可复现；完整 32 张截图与检查结果留在忽略目录 `artifacts/library-design-review/chromium/`，覆盖 390 × 844、320 × 568 和 320 × 480 px。

以上正文、释义、收藏和笔记均为原创本地模拟数据，没有真实 Key、个人阅读记录或外部请求。列表、原形详情、普通详情及回想的模型、词典和目录请求计数均为零；卡内提示及其收藏详情经过两次主动查词，累计有两次模拟模型请求、两次模拟词典请求，目录请求为零，保存与浏览没有增加请求。计数来自本地 GM mock，不代表真实服务用量。Linux WebKit 在本环境报告背景滤镜已开启，但模糊绘制与 Chromium 不同，因此这里采用 Chromium 审阅材质；自动化仍单独检查 WebKit。图片与录像不代表 iPhone 真机的滤镜、系统选区或帧率。

`word-v0.17.0-light.png` 是 0.17.0 的实际词卡，展示原文短语旁的英文释义与按需操作。来源为已有 `npm run preview` 输出，390 × 844 px、DPR 1、桌面 Chromium、模拟推文与释义；未裁剪或另行编辑。[来源与文件校验值](word-v0.17.0-provenance.json)记录源码 SHA 和生成命令。保留作历史设计对照，不用于代表当前版本。

`launcher-v0.17.0-light.png` 和 `launcher-v0.17.0-dark.png` 来自 0.17.0 的实际脚本：统一选词入口与玻璃快捷菜单，390 × 700 px、DPR 1、桌面 Chromium、原创模拟正文。没有真实 API 请求，也不是 iPhone 真机截图。[来源与文件校验值](launcher-v0.17.0-provenance.json)记录源码 SHA、浏览器版本和生成命令。`npm run preview:launcher` 可重新生成浅深色截图、原速录像与动画采样；完整产物保存在 Git 忽略的 `artifacts/launcher-review/`。

下列历史示意图来自 0.13.0 的实际脚本，0.14.0 审计版沿用这套视觉与动效。使用模拟推文、模拟释义与 Chromium，CSS 视口为 390 / 320 px，DPR 为 1；不代表当前入口外观、iPhone 性能或真实模型质量。没有真实 API Key 或服务请求。

- `word-dark.png`、`word-light.png`、`word-320.png`：无尖角词卡。
- `motion.mp4`：按正式时长录制的界面动效。

修改设计后可运行 `npm run preview` 生成新的截图与视频，从 `artifacts/` 挑选实际需要的文件替换这里。不要把全部历史录屏、测试 trace 或 API 配置提交进仓库。
