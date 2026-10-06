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
| 正文识别 | `readTweet`、`readArticleSources`、`refreshSource` |
| 原生与原文选词 | `readNativeLookup`、`selectableSpan`、`renderInlinePicker`、`currentTapHits` |
| 触摸和滚动 | `readingPress`、`onMotion`、`touchstart` / `touchend` 监听 |
| 模型提示与校验 | `TASK_PROMPTS`、`validateResult`、`model` |
| 请求和限流 | `requestCompletion`、`decodeResponse`、`rateLimitMessage` |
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
