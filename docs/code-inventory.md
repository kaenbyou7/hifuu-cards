# 代码地图

按一次操作经过的边界查找入口。完整文件清单以当前检出中的 `git ls-files` 为准。三个工作区共享根目录锁文件，运行与测试命令见[贡献指南](../CONTRIBUTING.md)。

## 打开页面

1. [Vite 配置](../apps/web/vite.config.ts) 处理入口、静态文案、构建分块与压缩。生产入口 [index.ts](../apps/server/src/index.ts) 先注册致命错误处理。[server.ts](../apps/server/src/server.ts) 负责监听、资源用量日志和停机，[app.ts](../apps/server/src/app.ts) 装配静态文件、全局策略和路由。
2. [main.tsx](../apps/web/src/main.tsx) 设置页面语言并挂载 React。[App.tsx](../apps/web/src/App.tsx) 处理会话、错误和已登录页面。[连接状态](../apps/web/src/components/ConnectionNotice.tsx) 处理离线和后台更新失败。[lib](../apps/web/src/lib/) 负责传输、请求缓存、会话预热、导航与跨页状态。
3. [AppShell](../apps/web/src/components/AppShell.tsx) 承载导航和偏好入口。[pages](../apps/web/src/pages/) 组织页面，[components](../apps/web/src/components/) 中的通用控件与 [theme](../apps/web/src/theme/) 决定布局、配色和动效。[i18n](../apps/web/src/i18n/) 负责文案与数值。

## 从规则到显示

共享层在 [packages/shared/src](../packages/shared/src/)。这里定义协议、时间、编号、输入校验、概率、档位以及内容和外观约束。服务端在 [routes](../apps/server/src/routes/) 校验请求，在 [services](../apps/server/src/services/) 执行业务。页面只展示当前可用操作，最终判定以写入事务为准。

| 关注点 | 先看这些入口 | 一起检查 |
| --- | --- | --- |
| 登录、注销和速率限制 | [auth 路由](../apps/server/src/routes/auth.ts) · [中间件](../apps/server/src/middleware/) | [登录页](../apps/web/src/pages/LoginPage.tsx) · [会话](../apps/web/src/lib/player-session.ts) |
| 开包和保底 | [概率](../packages/shared/src/gacha-math.ts) · [卡池](../apps/server/src/services/draw-pool.ts) · [逐包抽取](../apps/server/src/services/draw-rolls.ts) · [结算](../apps/server/src/services/gacha-service.ts) | [开包流程](../apps/web/src/opening/) · [绘制与手势](../apps/web/src/prints/) |
| 图鉴和详情 | [图鉴路由](../apps/server/src/routes/collection.ts) · [个人库存](../apps/server/src/services/collection-inventory.ts) | [图鉴页](../apps/web/src/pages/CollectionPage.tsx) · [筛选与排序](../apps/web/src/lib/collection-view.ts) · [档案](../apps/web/src/card-content/) |
| 市场与回收 | [市场](../apps/server/src/services/market.ts) · [补给时钟](../apps/server/src/db/pack-supply.ts) · [回收](../apps/server/src/services/salvage.ts) | [市场页](../apps/web/src/pages/MarketPage.tsx) · [交易](../apps/web/src/market/) |
| 赠卡与最后一张 | [赠礼](../apps/server/src/routes/gift.ts) · [库存](../apps/server/src/services/card-inventory.ts) | [赠礼界面](../apps/web/src/gifts/) · [存档约束](../apps/server/src/db/structure.ts) |
| 写入后断网 | [事务和回执](../apps/server/src/services/player-mutation.ts) · [操作编号](../apps/web/src/lib/operation-id.ts) | [查询提交状态](../apps/web/src/components/PendingOperations.tsx) · [开包和封装赠卡的待确认请求](../apps/web/src/lib/pending-submission.ts) · [核对与重提](../apps/web/src/components/PendingReceipt.tsx) |
| 排行与通知 | [统计](../apps/server/src/services/public-stats.ts) · [事件流](../apps/server/src/services/sse-hub.ts) | [排行页](../apps/web/src/pages/RankPage.tsx) · [订阅](../apps/web/src/lib/live-feed.ts) |

## 内容制作和发布

- [pipeline](../pipeline/) 提供离线成员代号工具和制作步骤。[卡牌体系](../packages/shared/src/card-systems/) 定义当前题材的约束。导出合成内容的入口在 [demo](../apps/server/test/demo/)。
- [db](../apps/server/src/db/) 包含存档版本、连接、媒体与在线备份。[v12.ts](../apps/server/src/db/v12.ts) 定义基础结构和追加步骤，[structure.ts](../apps/server/src/db/structure.ts) 负责核对和安装。[收录规则](../apps/server/src/db/card-scope.ts)控制各类卡牌的查询范围，[祈愿回信](../apps/server/src/services/wish-extras.ts)处理提及和附赠。
- [导入命令](../apps/server/src/db/import-bundle.ts) 为预检创建临时副本，[发布事务](../apps/server/src/db/publication.ts) 校验快照和媒体，预检时回滚。Content Schema 随示例从代码生成，修改字段后请重新导出。
- [部署脚本](../deploy/) 负责打包和 Compose。[根目录脚本](../scripts/) 负责源码检查、声明文件、清理和文档回归。[前端脚本](../apps/web/scripts/) 负责静态文案检查、离线页和图标子集。自动检查见 [CI](../.github/workflows/ci.yml)。

## 测试入口

- 规则、契约和输入边界见 [shared 测试](../packages/shared/test/)，界面逻辑和[组件渲染](../apps/web/test/components.test.mjs)见 [web 测试](../apps/web/test/)。覆盖率统计范围和阈值见[贡献指南](../CONTRIBUTING.md#验证改动)。
- [服务端测试](../apps/server/test/) 使用临时 SQLite。浏览器测试也在这里，便于用同个夹具核对页面、网络响应和落库结果。写新用例时沿用 [helpers](../apps/server/test/helpers/) 隔离路径。
- [browser](../apps/server/test/browser/) 覆盖真实引擎交互，[bench](../apps/server/test/bench/) 生成大库与基准，[release](../apps/server/test/release/) 检查镜像、恢复和 Compose。具体测量方法见[检查点](checkpoint.md)。
