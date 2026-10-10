# X 英文助读

[![检查与测试](https://github.com/zmddyg/x-english/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/zmddyg/x-english/actions/workflows/ci.yml)

用于 **iPhone Safari** 的个人英语学习 userscript。在 X 阅读时发现低频词、熟词新义和有用搭配，也能直接点原文查词；另提供 **IEEE Spectrum 和英文维基百科试用**。释义贴近原词显示，英文优先，中文与新例句按需展开。

**[下载 iPhone 安装包 · 0.21.0](https://github.com/zmddyg/x-english/releases/download/v0.21.0/x-english-0.21.0.zip)** · [安装与排查](docs/usage.md) · [更新记录](CHANGELOG.md)

<img src="docs/assets/word-v0.17.0-light.png" height="420" alt="原文短语旁的紧凑词卡，提供英文释义、中文与换个语境"> <img src="docs/assets/launcher-v0.17.0-dark.png" height="420" alt="深色阅读页中的选词入口与玻璃快捷菜单">

原文查词与统一入口。0.17.0 实际脚本、模拟正文，桌面浏览器截图。[预览来源](docs/assets/README.md)

## 装到 iPhone

仓库为私有；下载前先在 Safari 登录你的 GitHub 账号。

1. 安装并打开 [Userscripts](https://apps.apple.com/app/userscripts/id1463298887)，选择存放脚本的文件夹。
2. [下载安装包](https://github.com/zmddyg/x-english/releases/download/v0.21.0/x-english-0.21.0.zip)，在「文件」App 的下载位置轻点 ZIP 解压。长按解出的 `x-english.user.js`，选「移动」放进上述文件夹；更新时选「替换」，无需修改后缀。
3. 在「设置 → App → Safari → 扩展」启用 Userscripts，允许访问 `x.com`。部分 iOS 版本省略「App」这一层。
4. 用 Safari 打开 X，从页面菜单打开 Userscripts 弹窗，等脚本列表加载后刷新网页。
5. 点左下角「⋯ → 设置」填写 AI 配置；在「⋯ → 阅读控制 → 运行状态」确认 **0.21.0**。入口和选词模式无需 Key；查词可用自己的服务账号，也可选择免 Key 备用池。

**支持 X 推文、X 文章，并可单独启用以下试用站点：**

| 试用站点 | 首次开启 |
| --- | --- |
| IEEE Spectrum | 允许 Userscripts 访问 `spectrum.ieee.org`，在文章页点「启用助读 → 启用 Spectrum 试用」 |
| 英文维基百科 | 允许访问 `en.wikipedia.org`；使用旧移动域名时也允许 `en.m.wikipedia.org`。打开英文首页或词条，点「启用助读 → 启用维基百科试用」 |

两个站点开关相互独立，默认关闭，之后可从各自页面的「⋯ → 阅读控制」停用。维基试用沿用同一词卡、API 配置和额度策略；启用后直接进入原文选词。支持英文词条和首页的精选文章、你知道吗、新闻、历史上的今天、精选列表正文；首页仅手动查词，不自动筛选。手机上先展开想读的章节，再点原文。参考文献、信息框、目录和编辑页面不作为学习正文。[维基详细用法](docs/usage.md#英文维基百科试用)

脚本只在 Safari 网页中运行，其他网站、其他语言的维基百科和原生 App 不在本次支持范围内。

## 怎么用

| 操作 | 结果 |
| --- | --- |
| 轻点「Aa 选词」 | 进入原文点选，轻点一个词就查；继续滚动可查下一条推文或下一段 |
| 长按主入口，或点「⋯」 | 展开阅读控制、设置和自动标记开关；再次点「⋯」收起 |
| 切到「选词组」 | 在同一段点短语两端，再点原文调整范围；确认后查词 |
| 用 iPhone 系统选中文字 | 左下角出现「查词」，使用同一张小词卡 |
| 点「查看中文」或「换个语境」 | 按需展开中文短义，或用另一个短句理解用法 |
| 点释义里的生词 | 在同卡显示一条中文提示，不层层打开新词卡 |

自动标记可以为零；没标出的词也能主动查。点空白处或滚动后可继续选词，点「×」或换页才结束。Spectrum 与维基正文中的普通链接也能查：先进入选词，再点链接里的词；退出选词后，链接恢复正常跳转。同段词组可以包含链接文字；维基引文编号等页面功能仍保留原操作。已有配置与缓存继续保留。维基正文暂未加载时入口显示「等待正文」，不支持的维基页面显示「此页不支持」；阅读控制仍从「⋯」进入。

## API 与用量

- 新安装预设智谱 `GLM-4.7-Flash`；免费接力可加入 Groq、Mistral 免费账户、OpenRouter 免费路由，以及免 Key 的 Kilo 动态池。兼容 Chat Completions 的自定义服务仍可单独使用。
- **自动接力免费模型**默认开启。服务繁忙、超时或额度用完时，接力到已配置的其他免费来源，词卡留在原处；成功路线优先沿用约 10 分钟。先尝试其他服务，再试同服务的额外模型。一次普通查询最多实际尝试 8 条路线，已开启的 GLM 高频加试另按其设置执行。
- 自动发现按当前推文或文章段落处理，不预先分析整篇长文。默认停稳约 **2.4 秒**、请求间隔至少 **15 秒**，本机每日自动上限 **100 次**。
- 进入选词、开关菜单、调整范围和展开中文不请求 AI；同语境结果缓存 **7 天**。选词期间暂停新自动分析。
- 「⋯ → 阅读控制」提供 **GLM 高频模式**，默认关闭，只对智谱官方 API 生效。有可用备用服务时先接力，之后才考虑智谱的临时失败加试。开启后停留约 **1.2 秒**即可自动筛选，临时失败后约 **0.3–0.5 秒**加试，服务要求更久时遵守其等待建议。「连续重试时长」默认 **60 秒**，可选 **30 / 120 秒 / 持续尝试**；成功、切词、关闭、切后台等会停止后续加试。
- 主动查词、例句、释义内提示和每次实际接力 / 加试都使用 API 额度，请求仍串行，沿用每日自动上限。没有可用服务时显示失败，不会凭空增加免费额度；本机计数不代表账户余额。

### 一次配好，之后自动切换

已有智谱和 Groq 的 Key 会保留。想先增加无需注册的备用，打开「⋯ → 设置 → 加入免 Key 备用池」并保存；也可在「AI 服务」直接选择 Kilo。想增加独立账户额度，再分别注册 Mistral 或 OpenRouter，切换服务填入各自的 Key，一次保存即可。Mistral 需确认使用免费模式，并勾选「此账户使用免费模式」。

| 免费来源 | 账号与维护 | 额度归属 |
| --- | --- | --- |
| 智谱 / Groq | 各保存一次自己的 Key；沿用免费文本预设 | 服务商账户，部分 Groq 限额明确按模型 |
| Mistral | 保存免费模式账户的 Key，保持付费计费关闭 | 组织共享的免费限额 |
| OpenRouter | 保存自己的 Key，使用 `openrouter/free` | 免费模型通常 20 次/分钟、50 次/天 |
| Kilo | 可免 Key；动态筛选最多 8 个免费文本模型 | 每个 IP 共用 200 次/小时 |

Kilo 名单缓存 24 小时，使用时按需更新，设置中的「更新免费模型名单」也可手动刷新。名单请求只读取公开元数据，不试调用模型、不分析原文；没有定时保活。查词结果继续优先走已有缓存。

无需维护一整池账号；每家一个可用账号即可增加一个来源。**同账号多把 Key、同平台更多模型，不等于更多独立额度。** 多来源可以减轻单家受限的影响，免费规则仍由各家决定；插件不创建账号，也不能承诺永久免费或无限调用。[配置和当前规则](docs/usage.md#免费模型自动接力)

配置方法、发送范围与故障处理见[使用说明](docs/usage.md#免费额度与服务配置)。

## 开发与 DOTS

使用 Node.js 22 或更新版本。从仓库 `main` 新建工作分支，在项目目录运行：

```sh
npm ci
npm run dev -- --host 0.0.0.0 --port 4173
```

本机打开 `http://127.0.0.1:4173`；DOTS 转发 4173 端口。预览直接加载正式脚本，可切换浅深色、屏幕宽度和服务状态。统一入口选择「阅读入口·玻璃展开」。

预览只用本地模拟响应，无需 X 账号或真实 API Key。保存脚本后自动刷新，配置不会同步到手机。开发步骤见 [DOTS 交接](docs/dots-handoff.md)，源码同步见 [GitHub 说明](docs/github.md)。

<details>
<summary>检查与截图命令</summary>

首次运行浏览器检查，先执行 `npx playwright install --with-deps webkit chromium`。

| 命令 | 用途 |
| --- | --- |
| `npm run check` | JS 语法、版本一致性与文档链接 |
| `npm test` | 完整浏览器回归，使用模拟 API |
| `npm run test:queue` | 请求队列检查 |
| `npm run test:ui` | 界面、动效、定位与辅助功能回归 |
| `npm run preview:launcher` | 统一入口浅深色截图与原速动效录像 |
| `npm run preview:review` | 320 / 390 / 430 px 词卡、控制页与设置审阅图 |

[GitHub Actions](https://github.com/zmddyg/x-english/actions/workflows/ci.yml) 保存检查结果和 `visual-review` 预览附件。自动化与桌面预览不能代替 iPhone Safari 真机验收；MP4 转换需要 FFmpeg。

</details>

## 文档

想了解它怎样识别正文、选词、省额度，以及这次开发走过哪些弯路，可读[技术原理与开发复盘](docs/how-it-works-and-retrospective.md)。

| 使用 | 开发 |
| --- | --- |
| [安装、配置与排查](docs/usage.md) | [DOTS 交接](docs/dots-handoff.md) · [GitHub 同步](docs/github.md) |
| [iPhone 真机清单](docs/iphone-checklist.md) | [代码结构](docs/architecture.md) · [视觉与交互](docs/visual-design.md) |
| [更新记录](CHANGELOG.md) | [预览说明](dev/README.md) · [既往审计](docs/audit-v0.14.0.md) |

个人使用项目，尚未选择开源许可证。
