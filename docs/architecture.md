# 代码地图

安装与正式源码都在根目录的 `x-english.user.js`，没有编译产物或后端。保留单文件便于 iPhone Userscripts 直接更新；本次未为前端交接进行大规模重构。

## 文件职责

| 文件或目录 | 作用 |
| --- | --- |
| `x-english.user.js` | 正文识别、Shadow DOM 界面、选词、请求和存储 |
| `dev/` | 本地场景预览和仅返回模拟数据的 GM 接口 |
| `tests/*.spec.js` | 浏览器行为回归，模拟正文与 API |
| `tests/fixture.html`、`tests/article-fixture.html` | 推文和文章结构样例，不是完整的已登录页面快照 |
| `tests/capture-*.js` | 使用实际脚本生成示意图和录像（`capture-review.js` 为 WebKit 视觉审阅矩阵） |
| `scripts/check.js` | 语法、版本与文档链接检查 |
| `docs/assets/` | 选入 Git 的少量示意图及来源说明 |
| `artifacts/`、`releases/` | Git 忽略的本地产物和历史归档 |

## 正式脚本入口

按函数或选择器搜索，不依赖会变化的行号：

| 修改部分 | 搜索入口 |
| --- | --- |
| 颜色、玻璃、尺寸 | `style.textContent`、`:host`、`--glass-`、`.word-mode` |
| 弹性、淡出、切换 | `springSamples`、`reveal`、`motion`、`presentPanel` |
| 内容展开与折叠箭头 | `setDisclosure`、`setDetailsExpanded` |
| 词卡位置与可见性 | `positionWordPopup`、`wordAnchor` |
| 首页、设置和焦点 | `showHome`、`showSettings`、`panelMode`、`restorePageScroll` |
| 释义、读音标签与提示 | `showWord`、`foldedChinese`、`wordMetadata`、`createGlossHelp` |
| 正文识别 | `platform`、`readTweet`、`readArticleSources`、`refreshSource` |
| 原生与原文选词 | `readNativeLookup`、`selectableSpan`、`renderInlinePicker`、`currentTapHits` |
| 触摸和滚动 | `readingPress`、`onMotion`、`touchstart` / `touchend` 监听 |
| 模型提示与校验 | `TASK_PROMPTS`、`validateResult`、`model` |
| 请求和限流 | `model`、`drainRequestQueue`、`requestCompletion`、`rememberCooldown`、`decodeResponse` |
| 语境缓存 | `cacheKey`、`canonicalCacheData`、`loadSavedCache`、`cachePut` |
| 本机用量 | `ensureUsageDay`、`queueUsageWrite`、`recordRequestUsage` |

## 状态与数据流

1. 正文识别生成带节点和文本的 source；文章按段落处理。
2. 自动筛选或主动选词产生具体 occurrence，保留 UTF-16 起止位置。
3. 词卡通过该 occurrence 的 Range 定位；高亮随原文，不复制整段。
4. `model` 先复用语境缓存和相同在途请求，需要时才请求所配服务。
5. 结果经校验后以文本节点呈现；revision 阻止晚响应覆盖新界面。

词卡和选词工具条非模态，原文继续可操作。首页和设置是模态：锁定滚动、暂时设置页面 body 的 inert，退出时恢复原值。`setModalPageBody` 按实际元素记录状态；X 更换 body 时恢复旧元素，再接管新元素。Shadow host 是 html 的直接子节点，不属于被隔离的 body；移动宿主前要重验这个约定。

## 前端边界

- 词卡与原文共享文档滚动坐标。上方词卡用底边锚定，展开时向上长；同一词不随滑动反复翻边。
- `--anchor-x` 只负责缩放中心。没有尖角，但保留所查词高亮和约 10px 间距。
- `.sheet` 是连续的半透明背景，只承担一层背景滤镜；`::before` 是不接收点击的原生细边，高密度屏幕为半像素，不使用叠加蒙版，没有 `::after` 内缩底板；增强对比度/减少透明度切换实色并关闭高光。
- 弹簧预计算后交给 WAAPI；不给模糊、正文标记或位置坐标添加逐帧动画。
- 增强对比度、减少透明度使用实色；减少动态效果跳过动画。
- 手机中的 GM 来自 Userscripts；dev 和 tests 中的模拟 GM 不能作为生产传输。

## 存储

| key | 内容 |
| --- | --- |
| `xenglish.config.v1` | 服务、各服务密钥、界面偏好 |
| `xenglish.cache.v1` | 7 天、最多 400 项、2 MiB 预算的语境缓存，不含 Key |
| `xenglish.usage.v1` | 设备本地日期的请求和已报告 token 计数 |

软件版本与缓存 revision 分开。只改外观时不要清空缓存或改 key。扩展存储没有跨标签页原子事务，本机上限是省额辅助，不是服务商硬配额。

产品行为见[使用说明](usage.md)，验证边界见[审计报告](audit-v0.14.0.md)。

## 0.16.0 文章适配与请求队列

`platform` 按精确 Spectrum 主机选择窄正文选择器；X 保留原有识别规则。Spectrum 段落输出同一个 source 结构，复用 Range、高亮、选词和词卡。正文重渲染仍必须经过 `refreshSource` 与节点身份校验。正文容器以外不做通用 `article p` 回退。

Spectrum 的 `spectrumEnabled` 默认 false，首次启用提示发送目的地和段落范围；保存服务设置保留这个站点开关。宿主权限仍仅 X/Twitter 和 spectrum.ieee.org，没有全网匹配。

`jobs` 保留语境键的在途合并；`requestQueue` 只串行调度新请求，实际发送时才记账。手动任务优先；连续三个手动请求后允许一个仍有效的自动任务，自动可见性/停留条件优先于公平性。排队任务带消费者有效性检查（设置、页面 URL、当前视图、正文节点/文本）；已经发送的旧请求不因关闭卡片而中断，成功结果照常缓存。设置变更仍取消旧传输。

0.16.1 起，退避只用于自动标记，按 endpoint 保存在当前标签页内存中；HTTP 429 或智谱 1302/1305 设置自动退避，Retry-After 接受数字秒数和 HTTP 日期，最大 7 天，无有效值时 30 秒。主动查询和手动重试不经过本地时间锁，仍使用单次并发和相同语境在途合并。不同端点不会继承旧服务的冷却；同端点改模型不会绕过冷却。不会调度自动重试，自动退避结束后仍需显式恢复自动标记。手动请求随时可发起，服务商仍可能返回繁忙、频率或额度错误；脚本不绕开这些服务端限制。缓存读取不受退避影响。多标签页仍不具备跨进程原子队列；不把它当作服务商硬配额。

Spectrum 结构根据 2026-10-06 读取的两篇公开 SSR HTML 核对：[生成式光学 AI](https://spectrum.ieee.org/generative-optical-ai-nature-ucla)、[光学反向传播](https://spectrum.ieee.org/backpropagation-optical-ai)。测试 fixture 使用自编文字，仅保留所需结构；这不等于已验证水合后的网页、登录状态、iPhone Safari 或真实服务商请求。
