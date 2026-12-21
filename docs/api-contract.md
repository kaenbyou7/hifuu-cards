# 浏览器与服务端的接口约定

前后端作为同一个版本发布。这里列出调用意图和失败后的处理方式。字段与边界以[请求校验](../packages/shared/src/schemas.ts)、[响应校验](../packages/shared/src/responses.ts)和[错误状态表](../packages/shared/src/api-errors.ts)为准。页面通过[请求层](../apps/web/src/lib/api.ts)访问同源服务。

## 共同规则

- 站点入口为 `/` 和 `/index.html`。标签页、详情和放大状态保存在浏览器历史里。生产服务对未知页面地址返回 404。邀请使用网址片段 `#key=`，把值按 URL 参数编码，登录表单读取后立即从地址栏清除。
- 常规 JSON 成功返回 `{ "ok": true, "data": ... }`，失败为 `{ "ok": false, "error": { "code": "...", "message": "..." } }`。回收报价冲突还可带 `error.salvagePreview`。网页按错误码翻译。成功通常为 200，生成赠礼为 201。图片、304 和事件流另行处理。
- 网页按 [Fetch 响应流](https://developer.mozilla.org/en-US/docs/Web/API/ReadableStream/pipeTo) 判断请求进度。等待响应头或连续 12 秒没有收到新字节时提示超时。下载中的大图鉴可以超过 12 秒。图鉴索引、库存和可赠列表用 `X-Json-Bytes` 给出整个 JSON 响应解码后的字节数，方便与 [Fetch 返回的字节流](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch#streaming_the_response_body)核对。[压缩响应的长度](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Encoding)不能代替这个数值。该提示只用于界面进度。[取消操作](https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/any_static)、连接中断和 JSON 格式错误分开处理。
- 有请求体时使用 `application/json`，上限 16 KiB。请求对象拒绝未知字段。账号由 HttpOnly 会话 Cookie 决定。登录后客户端把当前玩家的 `encodeURIComponent(user.uin)` 放入 `X-Expected-User`，服务端会核对提供的值。回执查询必须带这个头。
- 生产环境的 POST 和 PATCH 要求 `Origin` 与配置的 `APP_ORIGIN` 相同。无 Origin 时只接受 `Sec-Fetch-Site: same-origin`。显式跨站或同站跨来源均拒绝。非浏览器客户端请发送准确的 Origin。应用关闭认证、含赠卡码的接口及赠礼回执的动态压缩。
- 全站或来源登录频率、账号搜索和撤回频率超限返回 429。认证并发、会话、API、SSE 和素材等待名额用尽返回 503。按[部署限额](deployment.md#单实例限额)退避，状态不明的写操作沿用原请求 ID。意外 500 响应可带供运维核对的 `X-Request-ID`，与事务 `requestId` 独立。
- 以下表格中标「事务」的请求还要传 `requestId` 和 `expectedUserUin`。前者为每个操作生成的 UUID v4，后者为未编码的玩家标识。标「提交」的请求还要加 `"intent": "submit"`。只有正式的库存写入才使用这套回执。星标用明确的布尔目标，补给按服务端时钟结算。
- 游戏记录时间通常为 Unix 秒，市场分界见[玩法](project-design.md)。档案中保留制作时提供的日期或带时区时间。路径中的标识逐段编码。搜索词、赠卡码与群暗号只放在请求体。
- 服务首次导入之前，探针以外的 API 可返回 503。停服过程中尚未开始执行的请求可能收到 `SERVICE_UNAVAILABLE` 或中断，已开始的提交按回执核对。登录和匿名会话检查公开，游戏数据、图片和事件流需要有效会话。站点和资源的缓存范围见[安全说明](../SECURITY.md)。

## 探针与账号

| 方法与路径 | 用途 |
| --- | --- |
| `GET /api/health` | HTTP 进程存活 |
| `GET /api/ready` | 可服务状态。发布内容或启动素材检查未通过时返回 503 |
| `POST /api/auth/session` | 首次访问与刷新共用。会话有效则结算到期基础包并返回玩家摘要。未登录或会话过期时返回 `user: null` 和 `passcodeRequired`，只告知是否需要群暗号 |
| `POST /api/auth/login` | `nickname`、四位数字字符串 `pin`，按需传 `groupPasscode`。未知昵称先返回 `ACCOUNT_NOT_FOUND`，明确确认后再传 `allowCreate: true` |
| `GET /api/auth/me` | 只读当前玩家、等级、进度、库存和恢复倒计时，不领取补给 |
| `POST /api/auth/logout` | 注销当前会话，关闭对应实时流并清除 Cookie，返回与匿名会话相同的登录要求 |

玩家摘要的 `catalogRevision` 与图鉴的完整内容版本 `revision` 一致。已打开的页面收到新版本时，按新版本读取卡包清单和开包概率。旧版操作回执中的玩家摘要可能没有这个字段。

## 抽卡与市场

| 方法与路径 | 用途 |
| --- | --- |
| `GET /api/gacha/packs` | 取得玩家可见卡包信息 |
| `GET /api/gacha/odds` | 普通抽取传 `packId`，巡礼另传 `composition`。返回档位概率、保底状态、候选编号总数 `poolSize` 与未解锁数 `missing`。夹封不提供档位概率 |
| `POST /api/gacha/open` | 事务、提交。必传 `packId`，`count` 默认 1，最大 20。同一批次共用可选的 `keyword`。巡礼必传 `composition`，其余卡包禁止传入该字段 |
| `POST /api/gacha/chest/open` | 事务。`mode` 取 `one` 或 `all`，只返回更新后的玩家和 `rewards` 奖励清单。每种卡包只有一项，按数量相加得出领取总数 |
| `GET /api/market` | 当日货架、基础包、每周补给、制作目录、回收预览、成就进度 |
| `POST /api/market/exchange` | 事务。带 `slotId`、`basePackId` 和 1 至 2 个不同的 `packIds` |
| `POST /api/market/restock` | 事务。带 `slotId`、`basePackId` 和报价 `expectedCostShards` |
| `POST /api/market/craft` | 事务。在补给的三个字段上另加目标 `packId` |
| `POST /api/market/salvage` | 事务。带不重复的 `rarities` 和一一对应的 `previewDigests`。库存或收益变化后重新展示报价 |

巡礼的 `composition` 取自[卡面作品](physical-prints.md#选择卡面)，属于回执输入的一部分。一次连续拆包会串行发送多笔请求，分别使用独立的 `requestId`。客户端按确认顺序汇总，回看时仅读取对应回执。中断后只允许核对或重试未确认的那一笔。

开包、换包、重铸跨过夹封门槛时，响应中的 `enclosure` 是额外发放的卡包 ID，库存已经包含它。夹封使用独立组牌规则，卡包定义各档权重为零。夹封开包结果的 `reveals` 每包一项，包含 `anomaly` 和对应的日期 `date` 或吉凶方向 `lucky`。按顺序均分 `cards` 即可还原各封的翻阅顺序。客户端不根据新卡池重新推断历史组合。

市场用当前货架的 `slotId` 防止跨日误换。`remainingPicks` 只计算当前最早一轮可用次数，`reservePicks` 为后续轮次的可用次数。单笔不能横跨两轮，换完本轮后刷新状态。领取回执、重试及重铸失败都不会额外消耗次数。

提交有效关键词且卡包支持许愿时，开包结果的每个 `cards[]` 都带 `keywordMatched`。值为 `true` 表示在该档位的匹配池中抽到，`false` 表示该档无匹配，沿用普通池。未许愿和未记录命中状态的历史回执省略该字段。客户端只显示回执里的结论，不用当前卡池重新判定。

支持许愿的卡包可以附带 `mentions`，每项只有 `name` 和可选的 `aliases`，只列当前玩家尚未收到的提及提示。输入名字或别名可选中提示，提交完整的 `@名字` 才触发回信。服务端规范化后按当前卡包精确匹配，普通卡按该名字许愿。主动输入和点选提示效果相同。

首次满足条件时，`POST /api/gacha/open` 在 `cards` 之外返回一项 `extras`，含卡面、实体短码、`reply`、`isNew=true`、`quantityAfter=1` 和 `xpGained=0`。每次请求最多附赠一张，每人每个番外编号只获赠一次。无附赠时省略该字段。普通张数、保底、成就和经验按原规则结算。回执保留回信，连开分批时汇总保留收到回信的那一批结果。

市场的 `salvagePreview[]` 按稀有度提供分解清单。每项的 `cards[]` 仅列出本次可分解的编号，包含 `serial`、`name`、保留短码 `keptCode` 与分解数量 `duplicateCount`。每档的数量等于所属编号的数量之和。摘要绑定这份清单、待分解的实体和单价。确认时只上传所选档位和摘要，服务端在写事务中重新核对。

## 图鉴与素材

| 方法与路径 | 用途 |
| --- | --- |
| `GET /api/collection/index` | 已登录玩家共用的展示编号、卡种、稀有度和可选提示。索引按编号严格递增，省去内部 ID，支持 ETag 重新验证 |
| `GET /api/collection` | 当前玩家已解锁摘要、筛选字段、持有量、星标、首次获得时间和按索引顺序排列的持有率 |
| `POST /api/collection/search` | 只读。传 `query`，最多 160 个 UTF-16 码元，规范化去重后最多 12 个词项。整段引号短语算一项。返回当前快照版本、命中的展示编号与匹配的可用短码 |
| `GET /api/collection/:cardId/detail` | 已拥有卡牌的档案、归属成员与可用实体。无持有记录返回 404 |
| `PATCH /api/collection/:cardId/favorite` | `expectedUserUin` 与 `favorite`，设置星标保护状态 |
| `GET /avatars/:filename` | 清单内头像文件，返回图片或 304 |
| `GET /memes/:filename` | 清单内其他图片，返回图片或 304 |

卡面摘要与制卡快照一致，`memberUin` 是主归属，另有参与者时才带 `coOwnerUins`。详情中的 `archive.owners` 依次给出主归属和其他参与者的显示资料。曾用名只改变显示。

已解锁卡牌的 `inscription` 由服务端从档案和成员名单生成。角色卡可带 `heading`、`ability` 和 `excerpt`，符卡可带 `heading`、`owners` 和 `excerpt`。每段文字和每个署名各自采用下述预览长度。卡面与详情使用相同的归属顺序和别名，缺失字段按[卡面排字规则](physical-prints.md#卡面印什么)处理。快照里无需填写 `inscription`。未解锁索引不含这些文字和图稿编号。

整份存档绑定同一个卡牌体系。卡牌只携带稳定的卡种和稀有度代码，界面从共享规则推导序号与样式。卡包权重和概率明细严格按当前体系的稀有度从低到高排列，幸运榜的高稀有度计数同序。遇到未知代码、错序或旧版重复字段时按协议不匹配处理。

公开索引每项可带制作者填写的提示 `unlockHint` 和服务端推导的卡包名 `packHint`。后者只考虑启用、满足筛选条件且对应档位权重为正的卡包，跳过需要自行选择作品的巡礼包和异变夹封。按可抽编号种数从少到多选择，同数优先基础包，其余按卡包 ID 排序。没有合适的包就省略。提示随发布更新，不包含内部卡牌 ID、归属成员或筛选标签。

合并图鉴时先核对公开索引和库存的 `indexRevision` 及数组长度。这个版本涵盖每个位置的稳定 ID 和公开字段。库存、搜索和单卡详情另有完整内容版本 `revision`。即使只修订了正文，读取结果也必须和图鉴处于同一版。发现版本差异时重新取一次图鉴，未改变的公开索引仍可复用。只在同一版本内用展示编号对齐库存和搜索命中。

详情与写操作都使用已持有卡的稳定 ID。在架常规卡按公开索引位置读取持有率。个人库存中不在公开索引的每项都带 `offIndex`，其中 `rate` 是独立持有率，`active=false` 表示已撤下。在架番外也走这条路径，卡面通过 `extraNumber` 显示独立编号。未解锁档案的正文不能通过图鉴搜索。图片按清单向登录参与者开放。

卡牌的 `printPreview` 由服务按插画或头像的发布记录推导。未提供时直接使用原件。`tile` 表示开包结果的缩略图可用预览，`progressive` 表示打开详情时还可让预览和原图同时加载，原图就绪后补画。图鉴条目只取头像预览。制作者不填写此字段。

栅格图片 URL 默认返回原文件。SVG 只作为离线输入，服务端按发布尺寸转成静态 WebP，原地址和预览地址都不会返回 SVG 文档。卡牌、署名和对话中的图片地址含 `v` 参数，取发布清单中原件 SHA-256 的前 16 字节，用 Base64url 编码且不带填充。版本号只供缓存辨认。文件校验与 ETag 始终使用完整摘要。同名换图后旧地址返回 404。只修改文字不改变图片地址。直接用未带版本的文件路径可以读取当前发布的版本。两类地址都可[追加](../packages/shared/src/media.ts)查询参数 `preview=1`。尺寸较大的栅格图和多帧素材取静态预览，按拍摄方向转正并[等比缩放](https://sharp.pixelplumbing.com/api-resize/)，返回 WebP。按[图片比例](../packages/shared/src/media.ts)分配像素，长边上限取短边缩至 240 像素时对应的长度，限制在 288 至 1,440 像素之间。不会把小图放大。未超过上限的单帧栅格图沿用源文件。按响应的 `Content-Type` 识别格式。网络恢复时，客户端可给失败地址添加 `retry` 参数以绕过浏览器留存的错误。该参数不参与文件选择、权限或摘要计算。每次请求都核验会话与发布版本。匹配相应内容的 `If-None-Match` 可返回 304。原图与另行生成的预览图各自记录 ETag。本次发布已校验对应版本，且原文件的设备、文件标识、大小、修改和状态变更时间均未变化时，可直接确认缓存。实际返回图片内容前始终读取并校验原件摘要。

开包回执和图鉴摘要里的副标题、简介按 [预览长度](../packages/shared/src/text-sanitize.ts) 截取，最多 64 个 UTF-16 码元，跨界的整组字符留给详情。卡名保持完整。详情返回原始文案。搜索覆盖完整正文，按显示时的规则清理不可见字符，再折叠兼容字形、大小写和空白。只有整条查询用双引号包裹时才按短语匹配，语法见[图鉴搜索](project-design.md#图鉴筛选与搜索)。

只有当前玩家的库存条目提供以下筛选字段。公开索引和未解锁卡继续只提供公开信息。筛选在浏览器内执行，全文搜索仍由服务端执行。

| 库存字段 | 含义 |
| --- | --- |
| `ownerNames` | 成员名数组。顺序与 `card.memberUin`、`card.coOwnerUins` 一一对应，长度须与署名人数相等。用成员标识做匹配，卡面署名用于检索曾用名 |
| `characterAliases` | 角色卡主署名成员的其他署名和曾用名，去除已在角色名或当前成员名中出现的值。没有其他名称时省略 |
| `archiveDay` | 可选的 `YYYY-MM-DD`。时间戳按 UTC+8 取日，纯日期沿用原值，无日期时省略 |
| `fortune` | 可选的幻存神签签头，不携带签文 |

首次读库存时，`cards` 含所有已解锁的卡面资料。保有这份完整图鉴的客户端可以把响应中的 `printCursor` 原样放进下次请求的 `X-Collection-Base` 头。它只在当前玩家的内存里使用。服务端照常验证账号和库存，并核对数据集指纹及按首次获得时间和稳定 ID 排序的解锁记录。

- 返回 `retained` 时，先核对 `retained.from` 与上次的游标、公开版本和条目数量。对上次持有且仍在公开索引中的卡，用 `retained.stock` 中的编号更新数量与星标状态。`cards` 补齐新解锁的常规卡和全部已持有的绝版卡、番外卡。整份持有率始终来自同一次读取。
- 没有 `retained` 就按完整响应处理。首次访问、修订内容、解锁顺序无法对齐或丢失游标都可走这条路径。每次都用[共享合并函数](../packages/shared/src/collection.ts)校验，再把完整结果与新游标一起替换。

## 赠礼与动态

| 方法与路径 | 用途 |
| --- | --- |
| `GET /api/gifts` | 当前玩家待领取赠礼与最近 50 条相关处理记录 |
| `GET /api/gifts/eligible` | 可赠的重复编号与其可用实体短码 |
| `POST /api/gifts/pack` | 事务、提交。`cardId` 和确定的 `instanceCode`。自动选择也要指定实体，成功后这张卡进入待领取状态 |
| `POST /api/gifts/redeem` | 事务。传赠卡码 `code`，由领取者获得原实体。发送者自己领取时取回原卡 |
| `POST /api/gifts/cancel` | 事务。发送者传 `code`，撤回尚未领取的赠礼 |
| `GET /api/social/leaderboard` | 查询参数 `type` 为 `collection`、`score` 或 `luck`，默认第一种。最多返回 50 名 |
| `GET /api/social/feed/recent` | 最近 30 条高稀有度抽卡与赠礼动态 |
| `GET /api/social/feed/stream` | SSE。连接产生 `ready`，公开动态为 `pull`、`gift`，同账号其他会话的库存更新提示为 `inventory`，空闲心跳为 `ping` |
| `GET /api/receipts/:action/:requestId` | 带预期账号头，只读查询当前玩家的库存操作。各动作的返回范围见[操作中断](#操作中断) |

进入游戏时，图鉴和可赠列表并行准备。图鉴只包含解锁与库存，实体短码由详情和赠卡各自的接口提供。可赠列表包括仍有多张的绝版卡。两个请求分别读取自己的快照，返回次序任意。玩家主动提前进入后，迟到的图鉴不能改变赠卡选择。

赠卡选择器保留当前玩家的完整列表 `cards` 和 `revision`。再次访问时可把该版本放在 `X-Gift-Eligibility-Base` 头。服务端在认证后重新读取可用实体，若账号、卡牌标签、短码和顺序全部相同，则仅回传 `data.retained`。客户端只在该值与本地版本完全一致时复用列表。其他情况传完整列表。响应始终使用 `no-store`，刷新网页或更换账号后从头读取。生成赠礼仍会在事务中复查可用状态和最后一张保护。

事件流只提示更新。开包和互赠在事务提交后才广播，回执重放不重复播报。一次连开只用最后一张高稀有度卡发出 `pull`，每张卡的流水仍然独立保存。第一条立即推送，连续开包时在 150 毫秒内只为每个现有订阅保留最新待发的一条。领取会影响发送者的撤回操作，`gift` 无须等待抽卡的计时器。慢连接上按类型保留最新待发事件。客户端在首次加载和断线重连后都要重新读取当前状态和最近动态。事件 ID 不包含可用赠卡码。

写请求成功后，同账号的其他会话会收到 `inventory`，数据固定为 `changed`。普通抽卡、领取宝箱、市场操作、赠卡和星标都能触发。该提示可合并或重复，既不携带玩家信息，也不进入最近动态。刷新以当前会话的读取结果为准。

浏览器处于 `EventSource.CONNECTING` 时自行重连。进入 `CLOSED` 后，前台页面按退避间隔重新核对会话，确认仍是同一玩家后才重建事件流。会话检查失败时继续退避，间隔上限为 30 秒。重连收到 `ready` 后补读可能错过的变化。

## 操作中断

1. 首次提交前生成请求编号。服务端同一玩家、动作和请求编号的结果与库存变更在同一个事务内提交。重传相同输入得到已保存结果，改变输入会收到 `REQUEST_ID_CONFLICT`。
2. 超时或断网时保留原编号。浏览器在仍在线时，对连接中断、成功状态下的异常结果、500 或 502 最多用原编号补交一次。超时、服务繁忙或代理限流时不追加写请求。即使网关返回空正文或非 JSON，仍按原 HTTP 状态判断，例如 504 只核对回执。只有与[应用错误码及状态](../packages/shared/src/api-errors.ts)吻合的 4xx 才能作为明确拒绝。首次提交因会话失效或换号被拒时清除对应草稿。如果先丢失响应，重试时才遇到会话失效或换号，仍保留原账号的待确认记录。
3. 客户端保留待确认操作的时限为 24 小时。服务端完整回执保存 7 天，过期后保留去重键，原编号再提交返回 `RECEIPT_EXPIRED`。历史回执描述当时结果，展示后应更新当前库存。
4. 会话过期或 `ACCOUNT_CHANGED` 时停止旧账号请求，清理玩家范围内的状态并重新确认身份。市场换日、报价变化、可用副本变化等 409 响应应刷新相应数据并让玩家重新选择。429 表示短时尝试过多。

查询回执不会触发新消费。`unknown` 可能表示正在处理、没有提交或结果已过保留期。`committed` 表示该笔操作已经入账。

| 动作 | 查询已提交回执的返回内容 |
|---|---|
| `open-pack`、`gift-pack` | `status` 和当时的 `result`。赠卡码仍需在当前待领取列表中核实 |
| `open-chest`、`market-exchange`、`market-restock`、`craft-pack`、`salvage`、`gift-cancel`、`gift-redeem` | 只有 `status`，不返回历史余额、卡牌详情或赠卡码 |

开包和封装赠卡查不到结果时，允许用原编号继续提交。再次提交后若结果仍未确认，先前的查询就失效了。玩家可以重查或重试同一笔操作，只有重查仍无结果或超过本地保留期后才能关闭提示。确认赠卡已提交或分解成功后，先刷新对应库存再开放选择。刷新失败时保留旧数据供查看，玩家可通过页面的刷新提示重试。

第二组操作中断后，客户端在「最近通知」记录结果未明，并在联网时按原编号查询。未查到时可以再次查询，关闭提示仍保留原编号。玩家按相同选择重试时会先核对回执。查不到结果才用原编号重提，查询失败则暂停提交。查到已入账的记录时，只报告上次操作完成并刷新库存。此后新发起的同参数操作使用新编号。

接口入口在 [app.ts](../apps/server/src/app.ts) 与 [routes](../apps/server/src/routes)，重复提交行为由 [player-mutation.ts](../apps/server/src/services/player-mutation.ts) 定义。
