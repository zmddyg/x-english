# 代码地图

安装与正式源码都在根目录的 `x-english.user.js`，没有编译产物或后端。保留单文件便于 iPhone Userscripts 直接更新；本次未为前端交接进行大规模重构。

## 0.32.0 预览：紧凑液态玻璃

圆形菜单的常规展开半径从 110 px 缩为 54 px，主滴随分裂向上回退约 30 px、向右约 5 px，并按可读视口边缘修正位置。较浅视口改用两行或单行排列。菜单按钮仍各有 44 px 触控范围，主入口有 52 px；视觉液滴与点击区域分开，完全展开时四个子滴直径约 32 px，主体约 30 px。

`launcherLiquidPose` 用 `27³ = parentRadius³ + Σ childRadius³` 分配虚拟体积，完全展开时四个子滴半径均为 16 px；子滴长大时主体同步缩小。定向拉伸系数从 25% 降为 8%，随后只有快速衰减的小幅形变，让子滴较快回圆。`liquidContour` 对五个椭圆的有符号距离作平滑并集，连接宽度参数 `liquidJoin` 从 10 降为 3.5，在局部网格提取轮廓；常规排列约在展开 216 ms 时形成五个分离部分。三条 SVG 轮廓路径与 CSS 裁剪使用完全相同的路径。它是体积约束的视觉模型，并非流体求解；装饰层保持 `aria-hidden`、`inert` 和 `pointer-events: none`。

入口只有一层固定 `blur(7px)` 的 CSS 背景模糊。可用时，局部且分辨率受限的 WebGL 1 画布按解析距离场法线计算 Fresnel 边缘与镜面高光；镜面高光收窄，并降低白色覆盖，减少乳白感。它不截取页面、复制 DOM 或采样网页像素，因此没有真实页面折射。WebGL 不可用或上下文丢失时继续使用 SVG 轮廓与背景模糊，上下文恢复后可重建光照。文字和原文定位不参加液滴形变。

`setLauncherMenu` 的九条 WAAPI 动画共用可反向时钟，从 620 ms 缩短为 480 ms，控制四项位移、四个图标显现和主体回退；局部 `requestAnimationFrame` 跟随该时钟更新轮廓与光照。因此这不是仅合成器执行的动画。结束后停止逐帧工作；相同姿态、布局、主题、像素比和光照上下文复用已有结果，变化时按需重绘。减少动态效果时立即提交最终姿态；增强对比度、减少透明度和强制颜色模式使用实色控件，关闭玻璃光照与开合动画。

词卡、选词工具条、阅读控制、设置、收藏列表、详情、回想和释义内提示共用冷灰蓝语义色、细边、输入底色与按钮状态。大面板圆角 24 px，紧凑词卡与工具条 22 px；宽屏大面板也收为 22 px。每张 `.sheet` 保留唯一背景滤镜，主面板模糊为 14 px、词卡为 12 px，饱和度均为 115%；内部分组与收藏行透明，以分隔和字级组织内容。`--word-card-alpha` 仍精确消费原偏好，默认背景不透明度 88%，不降低文字透明度；`.motion-exit` / `.motion-echo` 使用相同皮肤，辅助功能实色回退最后覆盖。

配置、存储 key、缓存身份、请求路由与网页选词沿用原行为；液滴装饰不产生 AI / 词典请求。`tests/launcher-droplet.spec.js` 检查轮廓连通与分离、共同时间轴、反向、点击穿透、空闲停止和降级路径；这些是模拟页面上的桌面浏览器检查，iPhone Safari 的实际手势、耗电和帧率仍需真机验证。

`tests/capture-droplet.js`（`npm run preview:droplet`）冻结当前脚本后采集阶段截图、原速触摸录像和可反向时间线；`tests/capture-liquid-ui.js` 采集同版脚本的交互页面与切换录像。原始产物均输出到忽略目录，仅精选不含个人数据的媒体进入 `docs/assets/`。[当前预览与来源](visual-design.md#0320-预览紧凑液态玻璃)分别保留菜单与统一面板的脚本来源记录。

## 文件职责

| 文件或目录 | 作用 |
| --- | --- |
| `x-english.user.js` | 正文识别、Shadow DOM 界面、选词、请求和存储 |
| `dev/` | 本地场景预览和仅返回模拟数据的 GM 接口 |
| `tests/*.spec.js` | 浏览器行为回归，模拟正文与 API |
| `tests/fixture.html`、`tests/article-fixture.html` | 推文和文章结构样例，不是完整的已登录页面快照 |
| `tests/spectrum-fixture.html`、`tests/spectrum-split-fixture.html` | Spectrum 桌面外壳与移动分离文章结构，均使用原创正文 |
| `tests/wikipedia*.html`、`tests/wikipedia*.spec.js` | 英文维基正文、手机章节和链接选词的结构与行为回归 |
| `tests/capture-*.js` | 使用实际脚本生成示意图和录像（`capture-review.js` 为 WebKit 视觉审阅矩阵） |
| `scripts/check.js` | 语法、版本与文档链接检查 |
| `docs/assets/` | 选入 Git 的少量示意图及来源说明 |
| `artifacts/`、`releases/` | Git 忽略的本地产物和历史归档 |

## 0.30.1 词形与词典义修复

正向词形校验统一处理 `qu` 的辅音计数、`quiz / quizzes` 的复数与三单双写 z，以及英式双写 l。同一关系校验用于同次 AI 返回的原形和词典候选，避免两条路径接受不同规则。

多音节动词的重音不能仅由拼写恢复，额外接纳受限的 CVC 双写关系，如 `remitted / remit`、`worshipped / worship`，也允许 `benefited / benefitted` 两种拼法。这只是候选关系校验；仍须模型随同一次查询给出原形，或有唯一的词典证据，不能把反推得到的字符串直接当成词条。

主词卡与释义内提示的新收藏先完成持久化确认，再按需核对缺失或与表面词形相同的 lemma；保存快照可复用本机已核对的原形证据。后续恢复只采用有限候选中的唯一词典证据，即使音标关闭也可核对词形，不补发 AI。原文 term、语境、offset、条目 ID、笔记与熟悉状态保留；不同原形的 IPA 必须独立查询精确词头。

旧收藏中 lemma 与 term 相同的记录也进入主动补全范围。入口仍在收藏列表下方的「补全」区域，按音标开关显示「补全词形与读音」或「补全词形」；浏览、搜索、导入不启动批处理。继续保留 `axes`、`saw` 等歧义、词汇化形容词及短语，不强行选定原形。

旧的正向 IPA 缓存不代表已经核对原形关系。仅在明确补全或收藏时，缺少关系证据的变形词可共享一次原词形的关系检查；在现有读音记录中保存可选 `lemmaRevision` / `lemmaRetryAt`，不清空缓存或更换 key。关系刷新保留原 IPA、来源及有效期，失败等待五分钟；候选的临时失败不能当作“不存在”，有未核对的替代原形时不强行取唯一结果。

主动展开主词卡「词典义」时，也可使用经过词性与词形校验的语境 lemma 或本机已核对证据。若仍缺失，沿用 `lookupSavedLemma` 的有限候选与唯一证据规则解析词头，再按该精确词头读取词典义；不会将短语或词汇化形容词强行转为动词。只在现有来源行显示解析后的词头与链接，不增加按钮或说明行。设置 / 句子视图的返回快照保留已解析词头，恢复时只读本机缓存，不启动核对或 GET。词卡标题 IPA 继续核对原文精确词形，与词典义所用原形分别处理；这项 0.30.1 例外只扩展主动词典义的词头选择，不放宽读音来源。

## 0.30.0 词卡操作整理

主要操作集中为翻译图标、「换个语境」「选词组」和省略号「更多学习操作」。例句生成后，原入口改为「收起例句 / 查看例句」，只切换已有例句；例句中文单独控制。中文披露只操作对应内容，不连带打开其他折叠区。

更多操作在主操作行下方原位展开，放「读原句」、普通文字推荐理由及行内「标记偏好」选项，默认不堆叠多行次要按钮。「词典义」保留独立的明确入口与原有按需读取规则。从设置或句子视图返回保留更多操作及例句的可见状态，不补发 AI 或词典请求。词卡继续使用同一玻璃背板、文档坐标与原文锚点；标题区和 0.29.0 的 Aa 圆形扇形菜单沿用原样。

## 0.29.0 圆形扇形菜单

长按 54 px 的 Aa 入口后，四个 48 px 圆形图标围绕入口弹出，通常位于右上方的四分之一圆弧，半径 110 px。轻点 Aa 仍直接选词；中央「×」、外侧点击或滚动收起菜单。保留按钮名称、title 与视觉隐藏标签，以及键盘「更多」、Shift+F10 / contextmenu、上下左右方向键和 Esc；长按后松手不直接选择图标，兼容点击抑制继续保留。

菜单项与主按钮共用 456 ms 起止时间，菜单项以 18 ms 错开起步并同时结束；WAAPI 从当前进度反向，使用 X / Y 平移与等比缩放。减少动态效果时立即切换。仅在打开时测量视口与已知网站边缘区域，空间不足时旋转圆弧或采用完整按钮尺寸的紧凑排列；resize 收起菜单，不逐帧扫描页面。不开新 AI 请求，不改存储、缓存身份或 0.28.1 的原文位置与词典义修复。桌面模拟不能证明 iPhone Safari 真机帧率。

## 0.28.1 原文位置与词典义修复

`modalPageState` 在首次锁定页面滚动前记录完整 URL、body / root 身份、window / root / body 的横纵位置，以及原有 overflow 轴声明和优先级。阅读控制、设置、收藏列表与详情共用这份记录，内部导航不重新捕获已锁定的位置；退出模态或返回词卡、原文选词时先恢复样式与位置，再做一次受保护的下一帧核对。焦点恢复使用 `preventScroll`。

页面或锚点跳转、body 更换、再次打开模态及用户输入会使旧恢复失效，避免把新阅读位置拉回去。不改词卡文档坐标、存储 key、schema、文件名或 Userscripts 更新地址，不增加 AI 请求。iPhone Safari 仍需真机确认。

Cambridge 的 `.pr.dsense` 是普通义项容器，不能仅凭 `.pr` 排除；仍需核对精确词头，并排除真正的 phrase、idiom 与 run-on。音标的缺失缓存不阻断词典义，备用来源在途时继续等待。词典缓存沿用 v1 key，保留有效结果，旧解析器的空记录允许刷新，新空结果保留五分钟等待；失败时的「重试」只绕过空结果，不自动重试、不调用 AI。真实 Cambridge 的 `wrest`、`paradigm`、`peripheral` 已核对，仍不代表 iPhone 真机验收。

## 0.28.0 紧凑入口与翻译操作

左下角入口改为 54 px 圆形 Aa：轻点直接选词，长按展开阅读控制、设置、自动标记和收藏四项菜单。菜单共用线条图标与短标签；选词细环、暂停徽标和选区准星都不增加入口宽度。键盘可聚焦「更多」，或用 Shift+F10 / contextmenu 打开菜单；「更多」仅在键盘聚焦时出现。展开后同一个圆形入口由 Aa 变为「×」，轻点它或外侧即可收起菜单。保留长按取消、兼容点击抑制、减少动态效果和原生选区优先。

中文披露统一使用翻译图标与小箭头，保留操作名称、展开状态和至少 44 px 触控区域。词卡、例句、收藏和旧释义各自控制中文；`foldedChinese` 复用相同控件。词内 gloss 先以完整行宽显示英文，再放音标 / 词性等元信息和中文；翻译、收藏、关闭集中在底部操作行，仍只有一个提示，不嵌套词卡。旧中文缓存不补发英文查询。

Spectrum 只排除 `.feature_post_full:not(.current_post)`，允许当前 `.feature_post_full.current_post` 中的已显示正文；推荐、隐藏内容和图注继续排除。用户反馈的独居石文章是此次漏识别的核对入口，不扩大站点或整页扫描范围。

主词卡新增默认折叠的「词典义」，独立于 AI 语境释义，显示词典英文定义、词典词性与精确词条来源。主动展开才按需读取 lexical cache 或请求当前精确单词（Cambridge 优先、Free Dictionary API 备用），不需要 Key、不发语境、不调用 AI；重复展开遵守缓存和失败等待。无资料保留不可用提示与来源链接；设置 / 读句返回仅恢复缓存，不发 GET。关闭音标不关闭词典义，短语或不支持的缩写不伪造通用原意，不生成词典中文或最早词源。

这些改动不增加 AI 请求，不改文件名、存储 key、schema 或缓存身份。桌面模拟与公开页面结构核对不能证明 iPhone Safari 手势、原生 Liquid Glass 或真机帧率。

## 正式脚本入口

按函数或选择器搜索，不依赖会变化的行号：

| 修改部分 | 搜索入口 |
| --- | --- |
| 颜色、玻璃、尺寸 | `style.textContent`、`:host`、`--glass-`、`.word-mode` |
| 词卡透明度、设置样卡 | `wordCardTransparency`、`syncWordCardAppearance`、`.word-transparency`、`.word-opacity-sample` |
| 弹性、淡出、切换 | `springSamples`、`reveal`、`motion`、`presentPanel` |
| 内容展开与折叠箭头 | `setDisclosure`、`setDetailsExpanded` |
| 词卡位置与可见性 | `positionWordPopup`、`wordAnchor` |
| 重遇浮卡固定操作区 | `floatingActions`、`cancelRequest`、`.floating-actions` |
| 收藏列表、详情与局部入场 | `showSavedLibrary`、`showSavedDetail`、`savedContext`、`revealSavedList` |
| 设置持久化与独立备份 | `persistConfig`、`applyConfig`、`configBackupValue`、`configBackupParse` |
| 设置固定操作与慢读取反馈 | `settingsActions`、`panelProgress`、`cancelRequest`、`showSettings` |
| 词典义项与请求共享 | `dictionarySenses`、`lookupDictionaryReference`、`boundedDictionaryReference`、`dictionaryConsumer` |
| 词义反馈与本地筛选 | `feedbackReady`、`feedbackSet`、`feedbackHints`、`feedbackFilter`、`wordFeedbackControl`、`feedbackManagement` |
| 用法归组与对照 | `savedUsageKey`、`savedUsageGroups`、`.saved-comparison` |
| CSV / Anki 学习文件 | `savedStudyRows`、`savedStudyFile`、`savedStudyExport` |
| 首页、设置和焦点 | `showHome`、`showSettings`、`panelMode`、`restorePageScroll` |
| 统一入口、快捷菜单与长按 | `syncArticleEntry`、`activateLauncher`、`setLauncherMenu`、`cancelLauncherPress` |
| 释义、读音标签与提示 | `showWord`、`foldedChinese`、`wordMetadata`、`createGlossHelp` |
| 独立词典音标 | `pronunciationReady`、`dictionaryPronunciation`、`lookupPronunciation`、`pronunciation` |
| 正文识别 | `platform`、`readTweet`、`readArticleSources`、`refreshSource` |
| 原生与原文选词 | `readNativeLookup`、`selectableSpan`、`lookupBarrier`、`supportedArticleProseLink`、`renderInlinePicker`、`currentTapHits` |
| 英文维基的正文与辅助区 | `wikipediaArticlePage`、`wikipediaTitle`、`wikipediaAuxiliarySection`、`WIKIPEDIA_EXCLUDED` |
| 触摸和滚动 | `readingPress`、`onMotion`、`touchstart` / `touchend` 监听 |
| 模型提示与校验 | `TASK_PROMPTS`、`validateResult`、`model` |
| 固定表达与原句结构 | `glossExpression`、`sentenceRequestData`、`extractSentenceOccurrence`、`showSentence`、`paintSentenceFocus` |
| 请求、接力和限流 | `model`、`drainRequestQueue`、`requestCompletion`、`autoFallback`、`fastRetryDelay`、`discardStaleRequests`、`rememberCooldown`、`decodeResponse` |
| 免费来源与动态名单 | `SERVICES`、`FREE_MODELS`、`catalogModel`、`ensureFreeCatalog`、`freeModelsFor`、`routingCandidates` |
| 语境缓存 | `cacheKey`、`canonicalCacheData`、`loadSavedCache`、`cachePut` |
| 卡内提示收藏 | `createGlossHelp`、`savedGlossSnapshot`、`savedSource` |
| 收藏读音与词性 | `cachedWordMetadata`、`dictionaryPronunciation`、`showSavedLibrary`、`showSavedDetail` |
| 收藏词典原形 | `savedLemma`、`lookupSavedLemma`、`enrichSavedRecord`、`prepareSavedMetadata` |
| 手动收藏存储 | `savedReady`、`savedEntries`、`savedFind`、`savedSave`、`savedUpdate`、`savedRemove`、`savedSnapshot`、`savedExport`、`savedImport` |
| 本机用量 | `ensureUsageDay`、`queueUsageWrite`、`recordRequestUsage` |

## 状态与数据流

1. 正文识别生成带节点和文本的 source；文章按段落处理。
2. 自动筛选或主动选词产生具体 occurrence，保留 UTF-16 起止位置。
3. 词卡通过该 occurrence 的 Range 定位；高亮随原文，不复制整段。
4. `model` 先复用语境缓存和相同在途请求，需要时按本轮配置快照请求；0.20.0 起，免费预设可以在失败后自动接力。
5. 结果经校验后以文本节点呈现；revision 阻止晚响应覆盖新界面。

词卡和选词工具条非模态，原文继续可操作。首页、设置与收藏页是模态：锁定滚动、暂时设置页面 body 的 inert，退出时恢复原值。`setModalPageBody` 按实际元素记录状态；X 更换 body 时恢复旧元素，再接管新元素。Shadow host 是 html 的直接子节点，不属于被隔离的 body；移动宿主前要重验这个约定。

## 前端边界

- 0.27.0 收藏 dirty 返回和本轮结束返回均在持久化成功后才离开；显式保存期间锁输入与重复操作，失败保留输入。搜索 Enter 立即应用并 blur，IME 组合输入保持焦点。长按 ≥600 ms 抑制兼容 click，保留原生选区、真实键盘和正常轻点。
- 缺 Key 的 define / gloss / sentence 在 `cacheReady` 后只用当前 primary endpoint / model / context 的 `cacheKey` 精确原结果，miss 仍 guard；cache-only 不 GET，不跨 fallback 借结果，也不改七天缓存身份。正常配置的主动缓存查询仍可走独立 IPA。`captureSettingsOrigin` 保存 `wordBodyScrollTop`，`restoreReadingScroll` 先完成本 body 的 height disclosures 再恢复卡内位置，原文 scroll 不变、不补发 AI。[当前交互说明](reading-improvements.md#0270阅读流程打磨)。

- 0.26.1 的设置提交区分连接变动与纯本地偏好。`localOnly` 必须同时核对首选服务、路由开关及补入首选后的规范化档案；仅此时允许保存尚未配置 AI 的阅读偏好。实际请求的配置校验和持久化保护保持原样。
- 0.26.0 收藏词再次遇见：`savedEncounterIndex` 用精确保存词形和已校验可用 lemma 建本地索引；`savedEncounterMatches` 缓存词形候选，实时复核 DOM 屏障与普通链接，排除同语境文本且同 start/end 的原 occurrence。`readingEncounterMatches` / `paintSavedEncounters` 仅处理当前可见既有来源，quick 模式可点，range / sentence 让开；不扩大扫描范围或做词干 / 语义推断。
- `showSavedEncounter` 复用 word 浮卡与当前原文锚点，旧语境通过 `savedContext(record, true)` 节选，高亮仍用精确位置。前后切换重置揭示，中文单独折叠，设置返回恢复本地状态；只有主动「查本句词义」进入 `showWord`，不继承旧 sense。`showSavedEncounters` 默认 true、独立保存于原配置，旧 version 1 备份缺字段补默认，不改 key / schema。本地显示、导航和返回不调用 AI / GET，不记录历史。详细边界见[再次遇见](reencounters.md)。

- 0.25.0 的分组和对照保留独立 occurrence，不按 AI 猜测合并词义。相关用法位于回想的 answer 容器内，中文独立披露。标记反馈来自已经展示的词义，不沿用未核验的选词 hint；精确过滤与后续推荐提示分开，raw AI 缓存保留，手动查词不受限制。学习导出是筛选后的本地视图，完整 JSON 备份不变。
- 0.24.2 设置操作区独立于滚动正文，但仍在同一个 `.sheet` 内，通过 `form` id 关联提交。按钮和错误常驻底部，不新增滤镜；`cancelRequest` 清理旧操作和等待提示，恢复设置时操作区与表单同时 inert。慢读取保留旧正文，以页头进度说明等待，关闭后不显示迟到结果。
- 读句返回词义须重新核对 quick picker 模式，不把句子分析意外延续到下一次查词。收藏移除返回实际写入时的快照供撤销，不恢复详情打开时的旧数据；回想前进后返回列表通过 `revealFocusId` 补足可见项并定位，普通详情返回不改变原滚动习惯。
- 0.24.1 的透明度只作用于 word 模式背景，默认 12%，范围 0–60%；文字不使用 `opacity`。设置滑杆在本地样卡预览，成功保存后才更新 host 的 `--word-card-alpha`，关闭或取消不改变配置；读取及恢复设置后也同步。浅深色共用透明度，辅助功能实色规则保留优先级。旧 version 1 设置备份缺字段时补默认值，出现非法类型或范围仍拒绝导入，不更换存储版本。
- beta.3 对文章站点使用实际边缘遮挡测量：`viewportBounds` 只检查已知页头/底栏的 fixed / sticky 宽组件，同步 pass 复用矩形；字词命中、原生点选判断和 word overlay 在同一可读区域裁剪。入口、inline toolbar 避底栏，不隐藏或代点网站控件；X 边距和文档坐标不变。
- 维基 `snapshotText` 对行内数学写入明确 `[formula]` 和 `barriers`，真实英文 `segments` 保持 DOM 映射。`selectableSpan` 与原生 Range 都拒跨 barrier；含 barrier 来源仅手动查询，块级数学仍排除。月份缩写分句仅在后接日期时合并，原句位置与后句边界保留。
- beta.2 的 `sentence` 是选词会话的一种模式，不新开模态或嵌套词卡。`showSentence` 复用 word 浮层和点击词的定位锚点，通过 `wordReadingContext.type` 区分内容；单独绘制原句主干高亮，不改变滚动坐标模型。设置返回识别句子视图；从词卡进入可恢复原结果。原文按钮直接查询完整句，不先发 define。
- `sentenceRequestData` 本地提取完整句，限定 1,200 字符、140 词，不截断；显式请求前还核对正文 Range、链接和控件边界。缓存 key 使用句子与段内范围，结果片段 offset 为句内偏移，显示与高亮时再加句子起点。无法核验的结构缓存为 unknown，传输错误沿用通用接力。
- gloss 可附 `expression`，用原句完整前后文本定位，验证包含被点 occurrence、完整词边界和长度；规范化结果可再次从旧版同 key 缓存载入。非法扩展降 unknown；合法扩展同时改变提示、多词高亮与收藏 term/start/end。没有扩展的旧缓存保持原单词结果，不改全局缓存 revision。
- 0.24.0-beta.1 预览复用已有 gloss 英文结果，中文单独披露；中文-only 旧缓存继续使用，不改提示与缓存 revision。词内提示仍只保留一处，内部没有新的查询目标。收藏列表优先英文短义，详情词义与例句译文各自折叠。
- 收藏连续回想通过 `savedMatches` 复用搜索筛选逻辑，进入详情时快照全部匹配 ID 与筛选条件；前进前重读存储，跳过已删除和不再匹配的记录。每条重新建立未揭示的答案视图，原有列表滚动和返回状态继续保留。笔记修改时按钮明确表示保存后继续，写入失败不前进；普通返回不扩大成自动保存。此路径不调用模型、词典或免费目录。
- 推文与文章共用一个固定入口，不向原网页逐条插入选词按钮。轻点圆形 Aa 进入当前正文的选词会话；长按、键盘「更多」或 Shift+F10 / contextmenu 展开快捷菜单。原生选区优先查词，Spectrum 与英文维基未启用时先显示各自启用引导。0.23.1 的入口与设置返回约定见下节。
- 快捷菜单的四个选项与主按钮共用 456 ms 的 WAAPI 时间轴，选项错开 18 ms 起步但同时停稳；中途反向使用当前播放位置，不创建另一套从头开始的动画。拖动、多指、滚动、pointercancel、关闭与切后台会取消长按计时。减少动态效果时直接完成状态切换。
- 词卡与原文共享文档滚动坐标。上方词卡用底边锚定，展开时向上长；同一词不随滑动反复翻边。
- `--anchor-x` 只负责缩放中心。没有尖角，但保留所查词高亮和约 10px 间距。
- `.sheet` 是连续的半透明背景，只承担一层背景滤镜；`::before` 是不接收点击的原生细边，高密度屏幕为半像素，不使用叠加蒙版，没有 `::after` 内缩底板；增强对比度/减少透明度切换实色并关闭高光。
- 弹簧预计算后交给 WAAPI；不给模糊、正文标记或位置坐标添加逐帧动画。
- 增强对比度、减少透明度使用实色；减少动态效果跳过动画。
- 手机中的 GM 来自 Userscripts；dev 和 tests 中的模拟 GM 不能作为生产传输。

## 存储

| key | 内容 |
| --- | --- |
| `xenglish.config.v1` | 服务、各服务密钥、自动接力及免 Key 池开关、Mistral 免费模式确认、界面偏好 |
| `xenglish.cache.v1` | 7 天、最多 400 项、2 MiB 预算的语境缓存，不含 Key |
| `xenglish.usage.v1` | 设备本地日期的请求和已报告 token 计数 |
| `xenglish.free-models.v1` | Kilo 公开免费目录的精简候选与核对时间，24 小时，不含 Key 或阅读原文 |
| `xenglish.saved.v1` | 手动收藏的原文片段、所选位置、来源和释义，笔记及手动熟悉状态；不自动到期，无 Key |
| `xenglish.pronunciation.v1` | 独立词典的精确词形、读音变体、来源和查得时间；不含 Key 或原段落 |
| `xenglish.dictionary.v1` | 独立词典的精确词形与通用义项、来源、有效期；最多 1,000 形 / 1 MiB，不含段落或 Key |
| `xenglish.feedback.v1` | 主动词义反馈及应用开关，最多 300 条；不自动记录查词历史，不含 Key |

软件版本与缓存 revision 分开。只改外观时不要清空缓存或改 key。扩展存储没有跨标签页原子事务，本机上限是省额辅助，不是服务商硬配额。

产品行为见[使用说明](usage.md)，验证边界见[审计报告](audit-v0.14.0.md)。

## 0.23.1 选词入口与设置返回

`entryReadingSource` 优先使用可见正文；Spectrum 与维基已识别且仍有效的屏外段落也可启动原文选词，仅为可见文字建立命中目标。`syncArticleEntry` 对已启用但没有来源的文章试用显示等待或不支持状态，主入口不回退到阅读控制。首次启用后重新扫描，有来源就直接进入选词，不扩展正文选择器，也不展开或获取隐藏全文。

长按与拖动产生的点击抑制覆盖整个 `articleDock`，包括主入口、`⋯` 和菜单选项，避免松手点击落到移动中的设置按钮。新的独立主指针按下可开始下一次操作；键盘激活仍可用。菜单沿用可反向的共同动画时间轴，不增加模型、词典或目录请求。桌面模拟重定向点击能复现原来遗漏的事件路径，不能证明 iPhone Safari 一定以同样方式重定向点击。

`showWord` 与主动检查词汇在配置缺失或读取失败时保留当前界面，显示说明及明确的设置入口，不自动调用设置页。用户从词卡或选词工具条进入设置时记录返回位置；保存或取消恢复原词、原选中范围与模式，并保留已完成的释义和例句，不为返回重新发起请求。页面或来源已失效时不能复活旧会话。`persistConfig` 的读取失败保护、写前核对与持久化确认继续生效，所有存储 key、缓存版本和安装文件名不变。

## 0.16.0 文章适配与请求队列

`platform` 按精确 Spectrum 主机选择窄正文选择器；X 保留原有识别规则。Spectrum 段落输出同一个 source 结构，复用 Range、高亮、选词和词卡。正文重渲染仍必须经过 `refreshSource` 与节点身份校验。正文容器以外不做通用 `article p` 回退。

Spectrum 的 `spectrumEnabled` 默认 false，首次启用提示发送目的地和段落范围；保存服务设置保留这个站点开关。当时的宿主权限仅 X/Twitter 和 spectrum.ieee.org；0.19.0 增加两个精确英文维基域名，仍没有全网匹配。

`jobs` 保留语境键的在途合并；`requestQueue` 只串行调度新请求，实际发送时才记账。手动任务优先；连续三个手动请求后允许一个仍有效的自动任务，自动可见性/停留条件优先于公平性。排队任务带消费者有效性检查（设置、页面 URL、当前视图、正文节点/文本）；已经发送的旧请求不因关闭卡片而中断，成功结果照常缓存。设置变更仍取消旧传输。

以下是 0.16.1 的单服务行为记录；0.20.0 的自动接力和路线冷却见文末。退避只用于自动标记，按 endpoint 保存在当前标签页内存中；HTTP 429 或智谱 1302/1305 设置自动退避，Retry-After 接受数字秒数和 HTTP 日期，最大 7 天，无有效值时 30 秒。主动查询和手动重试不经过本地时间锁，仍使用单次并发和相同语境在途合并。不同端点不会继承旧服务的冷却；同端点改模型不会绕过冷却。默认不调度自动重试；0.18.0 的 GLM 高频模式是显式开启的例外，见下节。最终失败后，自动退避结束仍需显式恢复自动标记。手动请求随时可发起，服务商仍可能返回繁忙、频率或额度错误；脚本不绕开这些服务端限制。缓存读取不受退避影响。多标签页仍不具备跨进程原子队列；不把它当作服务商硬配额。

Spectrum 结构根据 2026-10-06 读取的两篇公开 SSR HTML 核对：[生成式光学 AI](https://spectrum.ieee.org/generative-optical-ai-nature-ucla)、[光学反向传播](https://spectrum.ieee.org/backpropagation-optical-ai)。测试 fixture 使用自编文字，仅保留所需结构；这不等于已验证水合后的网页、登录状态、iPhone Safari 或真实服务商请求。

## 0.17.0 手机正文与统一选词

本轮基于设计分支的 0.16.1，保留上述配置、队列和缓存。阅读会话通过 `readingPageId`、`readingKind`、`getReadingSource` 与 `visibleReadingSources` 区分信息流和文章；词卡离屏、原段落被回收后仍能继续选词，每次点击仍重验所选节点、文字和 Range，换页才使旧会话失效。

再次核对用户给定的[人工耳蜗文章](https://spectrum.ieee.org/fully-implantable-cochlear-implant?itm_source=homepage)及[AI 安全文章](https://spectrum.ieee.org/ai-agent-security)：桌面 SSR 有 `.article_post--body-and-tags`，Chromium 使用 iPhone 13 UA 获取的公开移动页面没有该外壳，旧选择器因此命中零个正文根。Spectrum 精确主机适配现在补充 `article .js-listicle-body:not(.js-update-url) > .body-description`，仍不回退为任意网页或任意 `article p`。

移动页面水合会在正文后插入多个同名容器的推荐摘要，须排除 `.js-update-url`、`.infinite_scroll`、`.feature_post_full:not(.current_post)` 和 `.after_main_article_content`，以及广告、图注和推荐列表。`spectrumTitle` 只关联相同 `elid` 的分离标题；标题可手动查词，`autoEligible` 为 false。`refreshSource` 重验正文归属和标题编号，不能沿用被移动或更换归属的旧节点。

`spectrum-structure.spec.js` 覆盖无桌面外壳、分离标题、推荐后加载、隐藏正文重新显示、编号变更和 opt-in；`feed-session.spec.js` 覆盖统一入口后的信息流连续选词。fixture 不保存公开文章全文，实页 HTML 仅用于本地结构核对。公开移动浏览器观察不是 iPhone Safari 实机验收。

## 0.18.0 正文链接与可选加试

以下记录 0.18.0 的实现；0.19.0 的等待间隔与持续选项见下节。

`lookupBarrier` 统一选词范围与点击命中的排除规则。`spectrumProseLink` 只放行已识别 Spectrum 正文内的普通 HTTP(S) 行内链接；下载、特殊协议、导航、按钮、代码和含块级卡片内容的链接仍排除。Range 可以覆盖同段链接的文字；原文不拆 DOM，也不删除链接样式或地址。只有有效的原文选词会话确实命中文字时拦截点击，退出会话后恢复正常导航。X 的链接规则不变。

`glmFastMode` 保存在现有配置中，默认 false；`glmFastEnabled` 还要求 endpoint 识别为智谱官方接口。开关与 30 / 60 / 120 秒的尝试时长选项只在 `showHome` 的阅读控制页，默认 60 秒，词卡结构不变。开启后 `automaticDwellMs` 使用 1.2 秒，`automaticCooldownMs` 不再施加节省模式的 15 秒间隔；自动标记开关、可见性和每日自动上限照常判断，原有 `autoPace` 不被覆写。

`fastRetryDelay` 只对智谱的临时传输、超时、1305 与 500/502/503/504 等适用错误安排持续尝试。窗口从首次失败开始，使用当时所选的 30 / 60 / 120 秒，不随重试自行延长；默认 60 秒。每次失败后等待至少 2 秒，服务要求更久时遵守 `Retry-After`；1302 和未分类 429 必须带有效等待建议。下一次发送需仍在本轮时限内，排队时到期也不再发出。明确账户、认证、额度及成功响应格式错误不加试。已发出的请求不因到期而强制取消，仍可返回成功并缓存；最终失败进入原有错误显示和自动退避流程。

任务通过 `readyAt` 回到串行队列，等候时释放网络位置，仍复用同语境任务及缓存；其他可发出的手动查询不被倒计时阻塞。每次真正发送才记录用量，自动加试仍检查每日自动上限。消费者有效性判断、页面可见性和模式开关阻止过期任务继续加试；已发出的请求可以完成并缓存，不回写过期界面。不增加并发、预取或服务切换。

## 0.19.0 英文维基试用

以下记录初版结构；当时排除的首页在 0.19.1 增加了限定正文适配，见下一节。

`platform` 增加精确主机 `en.wikipedia.org` 与 `en.m.wikipedia.org`，只接入英文词条阅读正文；不扩大到所有维基子域名或任意网页。`wikipediaEnabled` 默认 false，与 `spectrumEnabled` 分别保存在既有配置中；保存服务设置必须保留两个开关，升级不清空 Key 或缓存。阅读控制使用该站的启用说明与「启用维基百科试用」，不在词卡新增站点控件。

适配限定 `#mw-content-text .mw-parser-output`，输出既有文章 source。`wikipediaArticlePage` 检查 `/wiki/` 词条路由，排除首页、命名空间及编辑、搜索、历史、差异和旧版本参数；`wikipediaAuxiliarySection` 排除参考文献、延伸阅读、外部链接等辅助章节。正文段落、列表、引用块以及文章标题和普通章节标题复用 Range、命中校验和连续选词；标题 `autoEligible` 为 false。带 `role="button"` 的手机章节标题保留原生开合，不截获其文字点击。

只处理可见文字，手机折叠章节展开后再重新发现来源；不主动展开或抓取缺失正文。引文标记在文本快照中跳过，网页 DOM 不改写。信息框、表格、图注、导航、编辑操作和块级数学段落不加入来源；beta.3 开始保留行内公式周边英文，公式用占位与 barrier 隔开且仅支持主动查询。来源刷新仍须校验所属正文与当前可见性，不能让收起章节的旧词卡覆盖新操作。

`supportedArticleProseLink` 从原 `spectrumProseLink` 扩展普通正文链接规则：仅有效会话确实命中文字时拦截跳转，可纳入同段短语；退出会话后恢复导航。引文编号和页面操作保持原行为，不能把维基所有链接视为学习正文。维基同样使用现有节奏、7 天缓存、串行队列和每日自动上限，不因站点或章节增多而预取词义。

结构依据来自 2026-10-07 读取的公开 [Cochlear implant](https://en.wikipedia.org/wiki/Cochlear_implant) 与 [Paradigm](https://en.wikipedia.org/wiki/Paradigm) HTML；后者核对桌面与手机布局。手机域名可能重定向至普通域名上的 Minerva 皮肤，适配兼顾现代 `section[data-mw-section-id]`、`.mw-heading` 与旧式 Vector / Minerva 章节结构。fixture 使用原创正文，不保存百科全文；这些结构核对不等于 iPhone Safari 实机验证。

本版也更新 GLM 高频模式：临时失败后等待约 0.3–0.5 秒，服务要求更久时继续遵守等待建议；阅读控制增加「持续尝试」，不设固定截止时长。默认仍为 60 秒，也可选 30 / 120 秒。有时限的选项继续从首次失败计时；持续模式不靠重置短窗口来实现。两者都保留消费者有效性、页面可见性、明确错误分类和每日自动上限；成功后停止，不复制尚未完成的请求，不增加并发。当前操作说明见[GLM 高频模式](usage.md#glm-高频模式)。

## 0.19.1 维基首页与选词入口

首页 `Main_Page` 是英文阅读场景，0.19.0 的路由排除漏掉了这一用途。新版本保留词条命名空间和页面动作检查，单独放行首页；只从 `#mp-tfa`、`#mp-dyk`、`#mp-itn`、`#mp-otd`、`#mp-tfl` 提取可见的正文 `p` / `li`。这些来源的 `autoEligible` 均为 false，首页停留不会触发自动筛选，也不把站务和导航混入上下文。来源仍须通过原有 DOM、可见性、链接命中与 Range 校验。

入口不应把无法开始选词伪装成一次打开总控的成功操作。维基试用启用后直接进入原文选词；已识别但不在当前视口内的维基正文来源也可作为会话起点，读者滚到正文即可继续。无来源时区分「等待正文」与「此页不支持」，阅读控制始终留在 `⋯` 菜单。词卡结构、原文链接、同段词组和连续阅读行为沿用原实现；不新增请求来源，不调整 GLM 重试参数或默认值。

## 0.20.0 免费模型自动接力

以下记录初版接力；0.21.0 的新来源与目录缓存见下一节。

`autoFallback` 默认 true，开关位于设置。接力只对当前官方端点和允许列表内的免费预设生效：智谱 `glm-4.7-flash`，Groq `openai/gpt-oss-20b`、`openai/gpt-oss-120b` 与 `qwen/qwen3.8-27b`。备用配置来自既有 `serviceProfiles`，服务密钥分别保存；每条路线使用自己的 endpoint、model 与 Key，不改写全局首选配置。手填其他模型或自定义端点继续使用单服务路径，不自动发现付费模型，也不新增 Kilo 或后端。

每个任务冻结当前路线与配置快照。先查候选路线的语境缓存；需要发送时，优先使用本标签页最近成功的路线，这个偏好持续约 10 分钟，否则从当前首选开始。失败后对错误分类，跳过冷却路线，再由原串行队列接力，每条候选在本轮接力中最多尝试一次。认证、账户 / 组织限额和未明确归属的限流使整个服务账户冷却；只有结构化错误明确指出本次模型及其模型限额时，才仅冷却那个模型。连接失败、模型不可用或无效输出可以尝试下一条路线；模型有效返回「不确定」是合法结果，不能为了强行给出释义而再次接力。输入过长和内容审核错误也不会触发换模型。遵守有效 `Retry-After`，没有后台探测或定时 ping。

有其他可用路线时，单次等待缩短为 12 秒；没有备用路线时保留 45 秒。切换发生在任务内部，词卡继续使用原有等待、成功和失败状态；服务变化不重建卡片或增加卡内控制。成功结果按实际 endpoint / model 写入原有缓存，保留缓存 revision 和旧结果。相同逻辑查词仍共享在途任务，缓存命中不发送请求；接力的每次实际尝试都计入本机用量。

可用备用路线优先于 GLM 高频加试，之后才按已启用的加试设置处理适合重试的智谱错误。显式高频加试可跳过本地对临时繁忙设置的避让时间，仍等待约 0.3–0.5 秒，并遵守服务的等待建议；其他错误的冷却继续有效。切词、关闭、页面变化、切后台或设置变化使消费者失效后，不再为该任务发送下一次接力；已发请求可完成并缓存，设置变化仍取消旧传输。自动任务每次发送仍检查本机上限，单个失败服务不会在其他服务可用时先暂停自动标记。全部候选都不可用且不能加试时进入正常失败流程，不承诺免费额度无限或持续可用。

设计参考 [dsh-our-free-model](https://github.com/Ebony-Vinyl/dsh-our-free-model) 的模型能力目录、调用配置快照与故障冷却思路；这里自行实现轻量路由，没有复制其桌面网关、账号授权流程或定时模型探测。Groq 预设依据[官方免费账户限额表](https://console.groq.com/docs/rate-limits.md)，名单需随官方模型调整维护。浏览器测试使用模拟服务，不能替代真实账户额度、模型质量和 iPhone 原生传输验收。

## 0.21.0 多来源与动态免费目录

扩展仍直接运行在 iPhone，没有新增后端或账号池服务器。`serviceProfiles` 每家保存一份 endpoint / model / Key：沿用智谱和 Groq，增加 Mistral 的 `mistral-small-latest`、OpenRouter 的 `openrouter/free`，以及 Kilo 免 Key 来源。`mistralFreeMode` 默认 false，读者确认账户处于免费模式后才让 Mistral 参加免费接力；脚本不能读取或更改其计费套餐。`communityPool` 默认 false，在设置明确加入 Kilo 备用；直接将 Kilo 选为首选也可免 Key 调用。自定义和未确认的付费路线不会混入免费池，DeepSeek 付费接口仍不参与。

Kilo 使用公开目录按需更新候选。`catalogModel` 只接受 `isFree === true`、所有价格为零、支持文本输入输出的通用模型，排除审核和代码专用模型，最多保存 8 个候选。`ensureFreeCatalog` 在 GM 存储缓存目录 24 小时，供下一次打开页面复用。Kilo 作为备用且缺少有效目录时，先使用已配服务；它们没有可用路线后才 GET，不为名单网络请求耽误健康服务。Kilo 作为首选、或没有可用的已配服务时，先取得目录；设置也提供「更新免费模型名单」。失败后自动刷新至少冷却 5 分钟，手动按钮可立即再试。目录刷新共享在途请求，等待不占推理传输位置；不发测试推理、原文或鉴权 Key，不计入 AI 用量，没有周期探测。目录成功返回不代表模型实际可用，运行时健康状态仍来自当前学习请求。

候选先纳入首选，再纳入其他已配置服务的首选模型，最后补入同服务的额外免费模型。任务创建后冻结配置、各服务凭据与已取得的候选，不在排队期间改用另一套设置。尚未取得目录的 Kilo，只在这份配置允许且确实需要备用时补入一次经过校验的候选；后续配置或账号变化不能加入旧任务。普通接力最多实际发送 8 次，每条路线至多一次；目录候选数量与单次尝试预算是两个不同上限。已有 GLM 高频加试作为单独、显式开启的尾部策略，不因新增来源而默认开启。

冻结路线不能永久授权已过期的价格。Kilo 在实际发送前再次校验当前免费目录；过期或不再符合条件的候选不发送，也不产生虚构用量。`freeCatalogCacheModels` 只保留旧模型 ID 供词义缓存匹配，不授权新请求，因此有效的旧释义可以在目录过期时直接读出，无需先刷新公开目录。

免费额度必须按真实范围处理。OpenRouter 不同免费模型共用账户额度；Kilo 的匿名和登录模型共用 IP 限额，因此它的账户级冷却不能按 Key 拆开。Mistral 月度免费额度可能由组织共享，明确月额度错误不能按日额度处理，也不能通过换模型继续撞限额。Groq 只有结构化错误明确指出模型与具体模型限额时才能缩小冷却范围。更多模型或多把同账号 Key 并不产生独立账户额度。

新增服务继续沿用串行传输、逐次计量、同语境缓存、在途共享、消费者过期判断和最近成功路线偏好。Kilo 无 Key 时不附加 Bearer 空鉴权；若网关返回 SSE，即使请求为非流式，也先收集完整内容再经同一结果校验入口处理，不逐字改变词卡。目录和服务控制只放在设置与阅读控制，词卡结构不变。缓存 revision 无需随目录扩展更新。

相关回归在 `tests/free-pool.spec.js`，检查目录筛选与缓存、免 Key 配置、各服务草稿、独立服务优先、次数上限、共有额度冷却和 SSE 解码；浏览器响应均为模拟数据。官方规则于 2026-10-10 核对：[Kilo 鉴权](https://kilo.ai/docs/gateway/authentication)、[Kilo 限额](https://kilo.ai/docs/gateway/usage-and-billing)、[OpenRouter 限额](https://openrouter.ai/docs/api_reference/limits.md)、[Mistral 免费模式](https://docs.mistral.ai/getting-started/quickstarts/studio/activate-and-generate-api-key)、[Mistral 用量](https://docs.mistral.ai/admin/billing-usage/subscriptions/usage-limits)。名单扩展解决维护与接力，实际质量和可用额度仍需真实账户验收。

## 0.22.0 手动收藏与本地回想

收藏是用户明确保存的学习材料，查询缓存是避免重复请求的临时结果，两者生命周期不同。`xenglish.saved.v1` 独立于七天的 `xenglish.cache.v1`，升级不变更缓存 revision。收藏没有自动过期或淘汰，最多 2,000 条、JSON 总大小 4 MiB；超限操作失败，不能静默删除旧条目。它不收录 API Key、设置、用量或未收藏的查询记录。

`savedReady` 读取并校验存储；`savedEntries` / `savedFind` 提供列表与精确匹配。`savedSave` 保存当前 occurrence 的词语、完整原文段落、UTF-16 起止位置、来源 URL / 页面标题和已取得的释义数据；确定性与词性、短义及例句一起保留；不保存模型音标，收藏记录中的 phonetic 为兼容格式保留空串。不扩大到全文，不为缺失字段发请求。身份按语境、词语与所选位置精确判断；不同上下文保持独立，不调用模型去合并同义项。

`savedUpdate` 只处理用户笔记（最多 500 字符）和手动熟悉状态；`savedRemove` 删除条目，UI 提供短暂撤销。变更在当前标签页内串行，写前重新读最新存储，并只在成功持久写入后更新成功反馈。损坏存储、读写失败和容量错误不退化为空库，不覆盖原数据。重读能减少跨页旧快照冲突，但 GM 存储没有比较并交换（CAS）或跨进程事务，不能宣称同时编辑绝对无冲突。

`savedSnapshot` 从当前 source / occurrence / 释义生成受校验的保存草稿；`savedExport` 只输出收藏 JSON。`savedImport` 先检查文件大小、顶层与每条字段、词语范围、确定性、长度和 URL，再一次合并写入。导入是添加式：精确重复条目跳过，不拿旧备份覆盖已有笔记、熟悉状态或新解释；任一无效条目都不造成部分覆盖。来源限定受支持站点的 HTTPS 地址，拒绝凭据、端口和其他协议，去掉 query / hash；没有具体帖子地址时保留空链接，不捏造跳回信息流的“原文”。模型与备份内容始终以文本呈现。

词卡在释义准备好后提供 44 px 收藏按钮，快捷菜单新增第四项「收藏」，阅读控制提供「查看收藏」。收藏列表支持文本搜索与全部 / 巩固中 / 已熟悉筛选；详情展示保存时语境，回想模式先隐去意思，再由「显示释义」揭示。查看、搜索、回想、笔记、熟悉状态、导入导出都不调用 `model` 或 `ensureFreeCatalog`；不按查询次数或日期自动安排复习。原文链接只用于用户主动返回来源。

存储单元回归在 `tests/saved-store-unit.cjs`，浏览器行为回归在 `tests/saved-vocabulary.spec.js`；`npm run test:saved` 运行存储单元检查，浏览器行为随 `npm test` 运行。覆盖精确语境去重、跨刷新保留、失败不丢数据、导入合并和离线零请求；真机还需核对「文件」备份、分享 / 下载和键盘操作。

## 0.22.0 独立词典读音

IPA 不再由模型输出决定。提示不索取音标，`pronunciation` 忽略收到的 AI 字段；旧查询缓存与导入收藏的 phonetic 也不参与显示。`wordMetadata` 只读取 `dictionaryPronunciation` 的词典结果，词性继续由模型判断，并通过 title / aria 说明来源。释义、中文与收藏功能不等待词典传输。

`lookupPronunciation` 只在明确的单词查询且显示音标开启时运行，按精确词形读取 Cambridge 公开词条，解析对应 cald4 词头、词性与标明地区的 IPA；失败或缺失时尝试 Free Dictionary API。请求只含一个词形，没有原文、释义、Key 或模型计量。无需词形还原，不拼短语读音；多个候选不能按词性和地区明确匹配时返回空，不能把过去时 read 的读音猜成现在时。来源为美式才能标「美」，否则标「英」或「音」，提示属性携带词典来源 URL。备用接口的可用性不作保证，失败不回退为 AI 生成。

`pronunciationReady` 加载独立 `xenglish.pronunciation.v1`。最多缓存 1,000 个词形，取得的读音保留 180 天，明确缺失保留 24 小时，临时失败 5 分钟；同词共享在途查询，不为自动筛选、滑动或批量收藏发请求。`spoof` /spuːf/ 与 `peripheral` /pəˈrɪf.ɚ.əl/ 是 Cambridge 精确核对的本地值，只匹配完整词形。

收藏页的普通浏览只读本机词典缓存，不触发新的词典访问；0.23.0 增加用户明确点击的补全入口，规则见后文。备份不含词典缓存，phonetic 字段始终导出为空；恢复到另一设备后，没有本地词典数据的条目暂不显示 IPA，后续明确查词可重新取得。原收藏语境、笔记、词义和手动熟悉状态仍完整恢复，不借导入重新启用旧 AI 音标。相关回归在 `tests/pronunciation-unit.cjs` 与 `tests/pronunciation.spec.js`，入口为 `npm run test:pronunciation`。

## 0.23.0 连续面板与设置保留

收藏列表使用同一张玻璃的分隔行，集中搜索、状态筛选和回想切换；详情以原文语境为起点。`showSavedLibrary` / `showSavedDetail` 等待本地数据时保留旧正文及其高度，暂时禁用旧正文操作；关闭仍可用，revision 阻止迟到读取重新打开面板。返回时恢复列表搜索、筛选、滚动和当前条目焦点。回想模式同时隐藏释义、例句与个人笔记，揭示后才允许阅读和编辑笔记。

`presentPanel` 区分首次进入模态和已有模态内部导航：只有首次打开使用外壳弹性与遮罩淡入，收藏列表、详情、设置和总控之间只过渡正文，返回方向与进入方向对应。列表可在初次显示或切换筛选时做少量行的错开入场，搜索输入与加载更多不逐字重播。减少动态效果直接落到最终状态。词卡仍使用原文锚点和独立入场，不把模态过渡套到高亮坐标上。

配置仍使用 `xenglish.config.v1`。`persistConfig` 在标签页内串行写入，写前重新读取并对比调用时的存储快照；如果其他操作已改过设置，拒绝用旧表单覆盖并提示刷新。写后再次读取验证持久化值，失败或超时不会显示保存成功。`configReadFailed` 阻止初次读取失败后把默认空设置写回；写入结果不确定时暂停后续覆盖。这减少了已发现的配置丢失路径，但扩展存储不提供跨标签页原子事务。

Userscripts 官方 `release/4.x.x` 的 [GM 存储实现](https://github.com/quoid/userscripts/blob/06900223459036d2a238d93ab1af4d9f26cadbc7/src/ext/content-scripts/api.js#L1) 使用 `US_` + 文件名 + `---` + 数据 key。脚本版本号不在这条存储身份中；默认安装名保持 `x-english.user.js`，不要按版本改名或安装重复副本。如果原安装已经改名，更新应保留那个原名，迁回默认名须先备份再恢复。这里只确认文件名变化会切换命名空间，不能据此断言删除后重新加入相同文件名就会清空数据。若扩展实际删除了原存储，没有备份便无法由新脚本恢复。

固定 `@updateURL` / `@downloadURL` 指向 `https://raw.githubusercontent.com/zmddyg/x-english/main/x-english.user.js`，支持 Userscripts 弹窗主动检查更新；上游按原 filename / fileUrl 写回，不按新版本另建安装身份。它不是脚本内定时下载器，也不承诺私有仓库的原始地址一定可读；无法访问时继续使用同名 ZIP 替换。不在更新地址中嵌入凭据或 GitHub token。

设置页的备份格式独立为 `x-english-settings`、版本 1、最大 64 KiB。导出等待配置写入队列，只使用已保存配置；`configBackupValue` 校验完整字段、枚举、HTTPS 地址和各服务配置身份，`configBackupParse` 校验顶层与大小。导入先显示服务名称，用户点「恢复这份设置」后整体替换配置，包括所有 Key 和偏好；不会覆盖收藏、词典、语境缓存或用量，不发送网络请求。文件为明确标注的未加密凭据备份，不能加入 Git、日志或视觉产物；收藏 JSON 继续不含任何 Key，两种导入入口拒绝混用。

### 卡内提示收藏与主动补读音

`createGlossHelp` 的单条中文提示增加 44 px 书签，保留同卡查询，不展开嵌套词卡。`savedGlossSnapshot` 使用当前 AI 释义或例句的精确文本与所点 occurrence，保存生成语境，而不是把点击的词硬塞进网页段落。`source` 在原有 url / title / site 之外可带 `kind: definition | example` 与必需的 `parentTerm`；有任一生成来源字段就必须完整校验。老三字段来源仍有效，收藏格式继续为版本 1。界面明确显示 AI 来源及所属主词条；原网页链接仅说明这次阅读从哪里开始，不能把生成句子标成原网页引文。

新的 gloss 请求可在同一次响应中包含简短英文定义和词性，二者缺失时不另请求。中文提示旧缓存继续命中，生成来源的收藏允许英文定义为空、中文有值，不能把中文塞入英文字段或编造补齐。保存、取消和重新收藏沿用原串行存储与持久化确认，恢复原条目时保留笔记和熟悉状态；保存不调用 AI 或免费目录。新收藏持久化成功后，`prepareSavedMetadata` 可用有限、唯一的词典证据恢复缺失或与 term 相同的 lemma；有经过校验的不同 lemma 时，按音标开关补取该精确词头的独立读音，复用缓存与在途请求；不能把原文变形的 IPA 移到原形标题下。此操作来自明确收藏动作，普通打开、滚动和搜索收藏仍不产生请求。

列表和详情通过 `cachedWordMetadata` 呈现已有独立 IPA 与上下文词性，两个显示开关沿用词卡设置。缺少 AI 词性时，仅在词典候选能唯一确定词性时补显示，并用来源标签区分；不要将它写成已经按本句判断的词性。未匹配的词、缩写和短语不拼音标，异义读音无法消歧时仍留空。主动在词卡释义内查单个词可触发精确词典查询；普通收藏浏览、搜索、回想和导入保持零网络。

原形单独存在可选 `lemma`，原来的 `term`、语境和 offset 不变，条目身份也不以 lemma 合并。`savedLemma` 对模型随同一次 define / gloss 响应给出的候选做正向词形关系校验，支持规则变化和受控的不规则词表；这是结构校验，不是词典已经认定该语境的证据。词性与变形关系不符、多词、缩写或无法确认的候选不接受；词汇化形容词保持原样，不能把 adjective `written` 或 `interesting` 机械转为动词。

`lookupSavedLemma` 在新收藏持久化成功后的按需恢复，或旧收藏的主动补全中读词典：先复用精确表面词形的 Cambridge 请求，优先用明确的变形 / 跳转证据；仍未确定时最多检查 4 个受限候选，核对精确词头与词性，只有唯一结果才采用。`axes` 等多候选情况，或 `saw` 本身也可能是独立词头时，不盲取第一条。不承诺完整自然语言词形还原，无法识别的不规则形式可以留作原文词形。证据作为可选 `lemmas` 存入既有 `xenglish.pronunciation.v1`，沿用容量与 TTL，不新增存储 key、不清空旧缓存；显示的原形 IPA 仍单独取该精确词头的独立读音，不能从原文形式的 IPA 改写出来。

「补全词形与读音」是独立、明确的用户动作，逐条处理本机全部收藏，不随搜索和筛选缩小范围；单条详情提供「补全词形与音标」。逐条保留原语境词性，只请求有校验依据的有限原形候选与精确词头，不发送原句或凭据；共享重复词形的请求，沿用成功、缺失和临时失败缓存。重复或已有读音的条目不重复获取，缓存中的失败不无限重试。停止、关闭或切换页面后不再开始下一个词；已在途的读音可以完成缓存，但不能更新过期界面。音标开关关闭时入口改为「补全词形」，保留明确查询词典核对原形的能力。它只使用字典 GET，不进入 AI 请求队列或增加模型计量，不在打开列表时自动运行。
