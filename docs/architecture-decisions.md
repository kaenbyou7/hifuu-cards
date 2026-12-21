# 架构决策与适用条件

面向一个熟人群、一个数据集和一台主机。制作方掌握原始资料，玩家浏览经过挑选的卡牌。游戏可自行部署、备份、恢复和替换内容。下面记录每项决定解决的问题和改变它的条件，具体模块见[代码地图](code-inventory.md)。

## ADR-001 一个服务，同源发布

Vite 构建浏览器端，React 管理场景，Hono 提供 HTTP、事件流和受控的本地文件。共享 TypeScript 工作区提供数据类型和运行时校验。用户状态、各类限额、抽卡和转移由服务端决定。浏览器绘制卡牌，提供输入、音效和预览。

登录后各页面高度交互，静态 HTML 只需承担首次加载和出错提示。当前无需服务端水合、独立素材域名或分布式消息总线。推送连接、请求速率、热统计和发布状态都与一个服务进程关联，多副本部署前必须重新设计这些边界。公网托管有额外的[入口要求](../SECURITY.md)。

[进程入口](../apps/server/src/index.ts)先安装脱敏异常处理，再加载配置和数据库。[HTTP 服务](../apps/server/src/server.ts)负责监听、报告资源用量和停机，[请求生命周期](../apps/server/src/middleware/requests.ts)另行跟踪业务处理。客户端断开时，密码校验或请求体读取可能仍在继续。[停止监听](https://nodejs.org/api/http.html#serverclosecallback)时阻止新的业务进入，关闭实时流，等待已开始的处理函数结束，再关闭存档。生产进程给连接 8 秒退出，超过后才[强制关闭剩余连接](https://nodejs.org/api/http.html#servercloseallconnections)并记录失败。此时要核对日志和回执。

## ADR-002 一个本地 SQLite 存档

使用 better-sqlite3、Drizzle 和有明确执行计划的 SQL。建库、启动和导入共用 [client.ts](../apps/server/src/db/client.ts)。v12 把存档大版本、已安装的扩展步骤和快照格式分开管理。已发布的表定义保持固定，新增持久字段走[有序扩展](database-schema.md#v12-的增量扩展)。先核对历史结构再补齐缺项，遇到未知或损坏的结构停止打开。为正式发布保存可一同恢复的程序、快照和材料。

[WAL](https://www.sqlite.org/wal.html#concurrency) 允许读写并行，同一时刻由一个写入者提交。正式存档放在本地磁盘，支持[在线备份](deployment.md)。每次确认库存和回执都同步日志。使用 SQLite 默认的自动检查点，避免为密集的批量写入增大常规操作的回写负担。

按熟人群、最多约 100 人同时在线、每个人各自操作来设计。这个人数用来选择开发和验证场景，不限制注册人数或连接数。同步事务只处理本地数据，不等网络、动画或素材解码。若项目的实际用户和部署规模改变，应重新评估存储、会话、限额、通知和发布一致性。

[请求生命周期](../apps/server/src/middleware/requests.ts)在处理下一个业务请求前给事件循环一次交还结果的机会。它不持有正在读取的请求体和长连接。请求在轮到时检查连接与会话。只有图片读取和解码另设并行上限，失败或取消同样释放位置。有关普通操作和压力对照见[基准测试](benchmarks.md)。

## ADR-003 通用界面遵循 Material 3 Expressive

以 [Material 3](https://m3.material.io/)、[按钮](https://m3.material.io/components/buttons/)、[动效](https://m3.material.io/styles/motion/overview/how-it-works)及[设计研究](https://design.google/library/expressive-material-design-google-research)为设计依据。第三方组件使用 `@m3e/web` 与 `@m3e/react`，React 页面与 Web Components 共享色彩、字阶、形状和动效变量。

- 始终保留明确的当前导航项。窄屏使用底部导航和低频操作抽屉，较宽窗口切为侧栏。遵循可用窗格、[安全区](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/env)和系统字号。常用触控目标以 48 CSS 像素为基准，可见按钮可以更紧凑。主题色对比与键盘路径按 [WCAG 2.2](https://www.w3.org/TR/WCAG22/) 复核。
- [主题宿主](../apps/web/index.html)开启 `strong-focus`。卡包列表把焦点框画在受滚动裁切的按钮内。键盘导航时立即露出完整选项，避免滚动动画追不上按键。系统启用[强制配色](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/forced-colors)时用系统色标出浮层边界与市场选中项。普通主题主要以色阶和高度区分这些层级。
- 榜单、动态与赠礼历史使用[原生有序列表](../apps/web/src/components/m3/SegmentedList.tsx)，按 [Material 的列表规格](https://m3.material.io/components/lists/specs)保留两行高度、分段圆角和排版。只读项省去每行创建的阴影树和插槽测量，交互式清单仍由组件库管理焦点。移除项目标记后显式声明列表角色，保留 [Safari 的辅助技术语义](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/list-style#accessibility)。
- 所有权等常用条件用[筛选芯片](https://m3.material.io/components/chips/guidelines)，群友用分段多选列表，已应用的条件用可移除的输入芯片。进阶筛选采用[对话框](https://m3.material.io/components/dialogs/specs)，窄屏和短屏全屏显示，关闭在左、应用在右。批量开包用分割按钮，将调整数量和实际消耗卡包分开。
- 作品选择框的弹出列表由组件库挂到文档顶层，避开卡包区域的裁切。单独检查展开状态时，axe 会给出 [region 建议](https://dequeuniversity.com/rules/axe/4.11/region)。保留[组合框与弹出列表的控制关系](https://www.w3.org/WAI/ARIA/apg/patterns/combobox/)，焦点留在选择框，`aria-controls` 指向列表，`aria-activedescendant` 指向当前选项。升级时复查辅助功能树和键盘选取。
- 语言菜单参考 [WAI-ARIA 菜单键盘约定](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/)。对话框使用原生顶层，支持焦点回到触发位置。详情需要独立滚动、键盘翻页与历史返回，点击外部遮罩可以退出。正在提交的结果由会话跟踪。
- 颜色和动作主要用于传达选择、层级、奖品到达和操作结果。开包与档案里的实体印刷有独立的比例、光照和手势。它们是可操作的藏品，旁边的导航、工具栏、错误和无障碍名称仍遵守通用规则。详见[印刷与交互](physical-prints.md)。

### 仍需保留的适配

升级组件库或浏览器时逐项移除后复测。以下需要关注的行为均可从项目内的表面样式或事件处理定位。

| 位置 | 保留原因与移除条件 |
| --- | --- |
| [主题变量](../apps/web/src/theme/tokens.css) | 在 2.14.1 上强调版中标题出现 16/56 的字号与行高组合。组件默认能稳定显示 16/24 后去掉该行高覆盖。Tailwind 的外边距重置影响导航项，默认层叠保留正确间距后可删对应恢复规则 |
| [应用外壳](../apps/web/src/components/AppShell.tsx) | Lit 更新会把选中态同步成布尔语义，更新完成后标明当前页。轻触抽屉把手同时发生回弹和关闭，先结束回弹避免未处理的取消异常。升级后检查读屏树和轻点、拖拽、连按关闭 |
| [选择框初始化与选项计数](../apps/web/src/components/m3/SelectField.tsx) | 2.14.1 的表单字段会拦截控件的 `value`，因此等选择框首次更新后再交给表单，避免 Lit 开发模式拒绝初始化。菜单缓存只在子节点变化时刷新，计数变化时替换标签节点并保留选择。升级后在开发和生产构建中复测[多条件筛选](../apps/server/test/browser/collection-filters.test.ts)，确认无初始化异常且菜单数字同步后可删除对应处理 |
| [下拉选择](../apps/web/src/components/m3/SelectField.tsx) | 2.14.1 在 `pointerup` 时提交选择。减弱动效时菜单会立即消失，Chromium 随后合成的点击可能直接拆开下方的卡包。只在该菜单阻止 `touchend` 的默认点击。升级后用[触屏开包测试](../apps/server/test/browser/chronicle.test.ts)确认选择作品不会发出开包请求，再移除 |
| [包列表](../apps/web/src/opening/PackInventory.tsx) 和 [图鉴](../apps/web/src/components/CollectionVirtualGrid.tsx) | 组件接管空格按下后的滚动，自定义目标在松开时激活。若以后改为具备原生激活语义的按钮，删掉对应处理，确保按一次只执行一次 |
| [对话框](../apps/web/src/lib/dialog.ts) | Firefox 触摸操作后可能收到 Escape 却没有原生取消事件。通过同一取消路径处理按键，避开输入法组字、长按和重复关闭。原生路径稳定后可移除 |
| [动态偏好](../apps/web/src/theme/motion.ts) 和 [过渡](../apps/web/src/theme/transitions.css) | WebKit 在下一帧前可能返回旧的媒体查询值，切到减少动态效果时残留延迟过渡。事件发生时读取当前偏好，同时显式取消过渡属性。更改前验证在动画中、网络请求中途切换和重新打开窗口 |

## ADR-004 制卡身份在离线阶段确定

成员使用稳定代号，制作者显式标记 `isBot`。昵称变更、重名、名字含 Bot 均不改变身份。账号与成员独立，登录不会取得某个档案人物的身份。原始聊天标识、代号密钥和选材台账不进入游戏快照。见[制作指南](../pipeline/README.md)。

## ADR-005 解锁永久，实体可以流通

模板 ID、展示编号、实体短码和赠卡码分别表达内容身份、图鉴位置、某一张卡和一次领取权。赠出或回收时确保仍有可用副本。重复请求、并发领取与中途失败还要经事务、外键和触发器约束。持有量从实体计算，统计由事后可重建的解锁记录导出。

## ADR-006 题材规则按编译版本注册，内容按完整快照发布

共享层提供卡种、档位、概率、素材和档案约束。服务端只接受有效组合，前端按稳定代码显示名称与图案。卡池允许精简，缺少特定奖励包的结果见[玩法规则](project-design.md)。调整题材时一起检查示例、导入、数学测试与页面展示。当前只启用一套体系。

[抽取](../apps/server/src/services/draw-rolls.ts)只接收卡池、卡包和玩家进度。预览与实际抽取共用等级权重和保底规则。连开时先逐包推进等级与保底，一次读齐命中的不同卡面，再按原顺序[发行实体并写入记录](../apps/server/src/services/gacha-service.ts)。每包结束后检查成就，整个批次一起提交。任一张卡的稀有度和卡池不一致则回滚，成功提交后才推送动态。重放回执不消耗随机数。

## ADR-007 界面、题材和史料有不同作者

常规操作与特色表达分文件维护，翻译占位符以默认语言为准。浏览器按语言格式化数值与时间，记录原文随内容快照发布。见[本地化](localization.md)。

## ADR-008 以真实交互、存档和发布物验收

一组临时合成数据同时驱动浏览器、HTTP 与 SQLite 断言。浏览器覆盖 Chromium、Firefox 和 WebKit。生产构建验证首屏与离线行为，开发模式另验 Strict Mode 的重挂载。长时间性能测量与普通回归单独执行，结果、范围和限制见[检查点](checkpoint.md)。

## ADR-009 操作回执绑定玩家

同一浏览器会话的标签页通过 `BroadcastChannel` 共享变更类别。同一玩家的其他登录会话通过[现有事件流](../apps/server/src/routes/social.ts)接收私有刷新提示，普通开包无需产生公开动态。接收方合并短时间内的刷新，按当前登录身份读取数据，避免再次广播。断线重连后重新核对库存，后台标签页回到前台时刷新过期内容。

会话发生变化后，旧请求不能写入新界面。每笔库存变更使用唯一的请求 ID。收到确认前不能凭网络错误判定未提交。查回执与明确重提分开。状态保留时间和边界见[接口约定](api-contract.md#操作中断)。

[操作编号](../apps/web/src/lib/operation-id.ts) 默认使用 [randomUUID](https://developer.mozilla.org/en-US/docs/Web/API/Crypto/randomUUID)。在局域网 HTTP 预览等不可用场合，用 [getRandomValues](https://developer.mozilla.org/en-US/docs/Web/API/Crypto/getRandomValues) 保持同样的随机位和格式。缺少摘要能力时，含赠卡码的匹配参数仅在内存中保留。禁用浏览器存储会限制刷新后的恢复。没有[剪贴板](https://developer.mozilla.org/en-US/docs/Web/API/Clipboard_API)权限时仍可选中短码。

## ADR-010 会话检查与首次下载

**首次检查同时准备登录表单。** 登录态刷新在一个请求内完成。已登录就结算补给，未登录则只给出是否需要暗号。匿名访问不会先出现少一个输入框的表单，退出时也能直接回到完整表单。只有网址片段中的暗号能自动填入，原地更换邀请时保留昵称和密码。

**将常用资源集中到入口。** 构建时合并页面依赖，预先声明关键样式，预压缩静态资源。服务上线前核对素材，准备共享索引、持有率和收藏排行。浏览器先确认会话，再为所有玩家准备卡包、图鉴、市场、可赠卡、收藏榜与最近动态。未解锁任何卡的玩家同样需要浏览索引。用户明确启用浏览器的节省流量偏好时，只预读卡包。

[首次准备](../apps/web/src/lib/prepare-session.ts)默认等各项读取结束。某项失败时，对应区域提供重试。等待超过 1.8 秒会多出「先进入游戏」，可手动留在后台继续下载。图鉴索引与库存的解码长度都已知时显示两者已接收的字节比例。其余准备阶段显示不定进度。不会按网速猜测完成时间，或只因网络暂时变慢就自动跳过。

[图鉴传输](../apps/server/src/services/collection-responses.ts)只为不含卡名、持有数据和内部 ID 的公共索引共用序列化结果。个人内容逐次生成。认证、含赠卡码的响应和实时流跳过动态压缩。其余 JSON 的压缩交由 [Hono](https://hono.dev/docs/middleware/builtin/compress) 根据客户端接受的格式选择 gzip 或 deflate。浏览器按解压后的字节数计算图鉴进度，服务器在压缩前提供这个长度。对照见[库存压缩选择](benchmarks.md#大库存压缩选择)。

[可赠列表](../apps/server/src/services/gift-choices.ts)只从可用实体生成。它与图鉴使用各自的查询、校验与缓存。各页直接读取自己对应的查询，避免用另一份尚在传输或已过时的快照拼出赠卡选项。

[收录规则](../apps/server/src/db/card-scope.ts)把常规卡与番外分开。普通抽取和夹封在常规卡中决定是否允许绝版回退。[祈愿回信](../apps/server/src/services/wish-extras.ts)在同一开包事务中附赠，独立于抽取次数和公开动态。

玩家进度使用同一份[在架常规卡索引](../apps/server/src/services/catalog-service.ts)。总卡数取索引长度，总角色数按角色卡的主归属去重。按完整内容版本更新这两个总数，避免逐次登录或扣包时重算。玩家自己的收集数仍在本次事务内联查解锁表与相同的收录条件。概览由 SQLite 直接汇总，不往应用层传回所有解锁 ID。

[成就进度](../apps/server/src/services/achievements.ts)需要按卡种、角色、机器人等条件分开计数。服务启动以及发布后首次读取时，把上架编号对应的卡种与角色归属保留在服务端。玩家持有情况每次从解锁表读取。如果只剩角色或机器人目标，就把对应的候选 ID 逐个与解锁主键匹配。混合目标只取本人的解锁 ID，在当前版本中找不到的绝版卡不计入新进度。已授予的成就保留。连开后按包推进，重复卡不增加解锁数。角色归属和机器人标志不进入公共索引响应。即使公共图鉴完全不变，[成员角色的发布测试](../apps/server/test/achievement-progress.test.ts)也会检查进度是否随完整内容指纹更新。

图鉴、赠卡和开包共用[印版摘要](../apps/server/src/services/catalog-service.ts)。每条路径先在当前事务中确定允许使用的卡牌 ID。[个人库存](../apps/server/src/services/collection-inventory.ts)依据玩家解锁记录，赠礼依据核销的实体，开包依据抽取结果。再按完整发布版本与 ID 复用上架卡的静态内容。只存请求用到的部分，按序列化后的长度合计最多 32 MiB。对象、索引、SQLite 和压缩缓冲另占内存。超出预算或已下架的卡随本次读取直接生成，修订内容后换用新版本。玩家标识、数量、星标状态、短码、完整档案及个人响应都不放入公共缓存。

[网络读取](../apps/web/src/lib/json-transport.ts)让浏览器直接解析 UTF-8 和 JSON。[传输](https://developer.mozilla.org/en-US/docs/Web/API/ReadableStream/pipeTo)与解析同时进行，两者都成功才使用数据。中途断开时，传输负责上报失败并结束解析流，避免在 Firefox 上把一次主动取消再报成解析错误。即使已经收到的部分恰好能解析也不能使用。把整个图鉴逐段拼成 JavaScript 字符串会明显抬高峰值内存，未采用。见[半途关闭详情的回归](../apps/server/test/browser/read-recovery.test.ts)。

[请求调度](../apps/server/src/middleware/requests.ts)把 2 个缩略图处理名额和 4 个原图读取名额分开，分别限制等候数，出队后再验证账号。取消排队立即释放位置。[素材读取](../apps/server/src/db/media.ts)只对已校验的同一份原件复用条件请求的验证结果。卡面和档案中的素材地址从同一份发布清单生成，随对应文件内容变化。旧地址不能读到同名新图。摘要与文件匹配后才允许复用同一版的[预览](../apps/server/src/db/preview.ts)。缓存限 2,048 项和 16 MiB 的编码结果，按最近使用顺序淘汰，换版时清空。图片解码和在途缓冲另计。按需生成可避开首次打开时下载整组头像和插画的负担，原图和预览不写入公共静态目录。

浏览器与服务端共享[响应约束](../packages/shared/src/responses.ts)。数万条记录一次校验会长时间阻塞交互。浏览器在校验大列表时每 512 条检查一次时间，连续工作约 8 毫秒后通过 [Scheduler.yield](https://developer.mozilla.org/en-US/docs/Web/API/Scheduler/yield) 让出主线程。尚未提供该接口的引擎用计时器安排下一批。完整响应通过校验后才使用，失败时丢弃整批。读取同一版库存时沿用内容、数量、星标和持有率都未改变的条目，保留[查询缓存的结构共享](https://tanstack.com/query/latest/docs/framework/react/guides/render-optimizations)。

首次准备的几份列表跟随当前登录会话。查询库[默认会在五分钟后回收未使用的数据](https://tanstack.com/query/latest/docs/framework/react/guides/important-defaults)。这里单独保留卡包、索引、库存、可赠卡、市场、榜单和最近动态。过期与更新按原规则执行，允许保留上次结果的同时重新读取。搜索、逐卡档案和概率仍按默认时间回收。切换账号或退出时[移除该账号的全部查询](../apps/web/src/lib/player-session.ts)。[六分钟后首次切页](../apps/server/test/browser/continuity.test.ts)会暂停刷新回复，核对旧画面、新数据与索引请求数。

个人库存按会话隔离，刷新时核对已有内容再省去未变化的文字。[查询策略](../apps/web/src/lib/queries.ts) 区分公开索引和完整内容的版本。只改正文时刷新有权限阅读的内容，保留相同的公开索引。单卡完整档案、图片和赠卡码按需读取，保护内容边界并节省流量。页面脚本和样式随站点本地提供。连接恢复后重新拉取状态。

图标缺字会使按钮露出半截英文。构建时将[图标子集嵌进主样式](../apps/web/src/theme/material-symbols-subset.css)，避免图标与界面分开到达。使用 [Vite 的内联资源](https://vite.dev/guide/assets.html#explicit-inline-handling)和[限定字体来源的策略](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/font-src)。额外允许的 `data:` 只涉及字体，不改变脚本权限。正文沿用本机字体和随站分片。[入口](../apps/web/src/lib/prepare-session.ts)用当前语言和卡包简介试排，等[实际用到的字体就绪](https://developer.mozilla.org/en-US/docs/Web/API/Document/fonts)。这一过程尊重省流量和玩家提前进入的选择。网络字体失败时仍能导航。

[站点入口](../packages/shared/src/index.ts)只包含 `/` 和 `/index.html`。应用按历史状态切换标签页和详情，没有路径路由。开发时选择 [Vite 的 `mpa` 选项](https://vite.dev/config/shared-options.html#apptype)关闭任意地址回到首页的行为。安装成功后，[Service Worker](../apps/web/scripts/service-worker.js) 只处理上述两个入口的 GET 导航。源站不可达时提供站内 503 页。使用与启动页相同的[内联样式](../apps/web/src/theme/entry.css)、明暗偏好和[重新加载](https://developer.mozilla.org/en-US/docs/Web/API/Location/reload)，保留未读的邀请片段。构建时对离线样式和脚本计算摘要，不需要访问外部资源。离线页不缓存玩家数据或排队提交。首次访问尚未安装、浏览器禁用工作线程或主动强制重载时，浏览器可能显示自己的网络错误页。

[浏览器报告的在线状态](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/onLine)只能提示网络可能中断，尤其是本机和局域网部署。浏览器仍可发出读取请求，并用新发起且校验成功的响应更新[连接状态](https://tanstack.com/query/latest/docs/framework/react/reference/interfaces/OnlineManager)。疑似离线时，变更库存前先读当前账号。读不到就不发出库存指令。已发出但结果不明的指令仍按回执规则处理。正常联网时没有轮询或额外的事前请求。重连事件可能先于旧连接的失败回调。连接状态为在线时，查询层会在传输中断后补读一次，排除主动取消、超时、HTTP 错误和所有玩家写入。

第一次读取失败时直接在对应区域提供重试。刷新失败但还有旧内容时，保留可读的画面并在当前页标明内容可能过期。[连接状态](../apps/web/src/components/ConnectionNotice.tsx) 只重试当前仍在观察、已明确启用提示且有旧数据的查询。隐藏页不抢占提示，弹窗内的副本列表就地重试。搜索过渡会暂时停止旧结果的交互，普通库存更新允许继续翻看。同一账号下，已加载的待领赠卡码在刷新期间或刷新失败后仍可复制。撤回操作需要等列表成功更新。重新读取不会提交开包、赠卡或市场操作。

## ADR-011 开包操作和观看结果分离

手势只决定何时请求开包以及如何观看。提交、牌堆、汇总和详情各有状态。视图切换使用浏览器历史与会话内页面保留，隐藏页面停止交互。重新打开结果时读取原批次，触碰动画、看历史与查看详情不能再次扣包。

## ADR-012 卡面和包装共用印版

卡牌的[21 组基础印版与专属印版](physical-prints.md#选择卡面)随网页静态资源一起加载。作品用于巡礼和筛选。同一作品可以注册多张印版，选定的印版同时决定彩色层、光油层、排版和底图缓存。卡种和人物只决定填入的内容。浏览器要显示某个尺寸时才把对应图层栅格化，未登录的页面也能缓存不含玩家资料的矢量图。所需短句在服务端按字段截取，归属名单批量读取，列表不必逐张获取档案或整段对话。

统一纸张几何、文字测量与静态底图。动态表面优先使用 WebGL 2，不可用时保留 Canvas 2D 和相同操作。缩略图按可见区域调度，静止时停止帧循环。首先看实测的绘制和布局成本，再决定是否需要其他渲染后端。目前没有要求用户额外下载另一套运行时的依据。
