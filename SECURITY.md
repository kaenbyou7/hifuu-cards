# 安全与隐私

秘封档案馆适合相互信任的小群。**知道暗号的人可以注册，四位密码只有一万种组合。** 昵称由玩家自选，登录不会证明某人是对应的群成员。若内容必须限于特定人员，在站点前加组织登录、专用网络或成员白名单。只把经同意适合全体参与者阅读的内容放进卡池。

## 报告问题

安全修复面向当前主分支。若上游仓库的 Security 页提供私密报告，请使用「Report a vulnerability」。否则先向维护者索取私密联系方式，在公开区只说明需要私下联系。请附提交号、部署方式、影响、期望行为和最小合成案例。请勿附真实邀请链接、访问日志、会话、存档、赠卡码或聊天记录。只在自己管理的隔离实例中验证。

## 部署前的检查

按 [Node.js 安全公告](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases)更新各条受支持的 LTS 线。仓库的 `engines.node` 只声明本次验证的最低版本。每次发布还要对照[最新安全更新](https://nodejs.org/en/blog/vulnerability)检查运行时和镜像摘要。包管理器对依赖的审计不覆盖 Node.js 和容器的基础系统。

1. 在单独域名的根路径提供 HTTPS，设置 `NODE_ENV=production` 和准确的 `APP_ORIGIN`。公网入口增加独立的访问控制，先验证成员资格，再允许访问应用。只让入口代理接触公网。示例 Compose 只将应用映射到宿主机回环地址。Vite、演示服和数据库工具只在本机运行。
2. 限制代理的连接数、请求体、请求超时与登录频率。保留浏览器的 Origin、Cookie、Fetch Metadata 和 SSE 流。仅当所有请求都经过会覆盖 `X-Real-IP` 的可信代理时开启 `TRUST_PROXY_IP`。默认按直连来源计数，经过同一代理的玩家会共享来源限额。
3. 页面、接口和素材同源。代理不要改写 HTML 内联脚本、放宽 CSP 或将私有响应放进共享缓存。应用从本地提供 JS、字体和图标，按产物哈希允许首屏脚本。`style-src` 保留 `'unsafe-inline'` 供 Lit 组件和动态材质使用，脚本策略没有这项例外。素材单独使用沙箱策略，SVG 输入只输出栅格图。应用端 JSON 请求体上限为 16 KiB。
4. 登录、会话检查与探针允许匿名访问。读取游戏内容和操作账号要求有效会话。生产写请求[检查来源](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)，无 Origin 时要求 `Sec-Fetch-Site: same-origin`。客户端同时发送预期账号，以免另一标签换号后串用缓存。服务端始终依据会话确定玩家。这个额外的请求头只用于并发一致性。
5. 使用独立低权限账号。限制存档、备份、日志、环境文件和制卡底稿的读取权限。容器只挂载运行时数据，导入时单独只读挂载快照。生产环境不用演示账号。操作步骤见[部署与恢复](docs/deployment.md)。

## 哪些信息会被看见

| 范围 | 可见内容与注意事项 |
| --- | --- |
| 未登录 | 前端静态文件、许可证、存活和就绪状态、是否要求暗号。通过暗号检查后，登录流程会区分昵称尚未注册和密码错误 |
| 已登录 | 公布的图鉴索引和提示、统计与榜单、动态、卡包规则、公开的卡面信息。未获得编号的个人档案详情受持有权检查，但动态、赠礼和抽卡结果可能展示卡面 |
| 图片 | 登录后能读取当前素材清单中的图片，包括保留给绝版卡的素材。媒体按清单、文件名与摘要校验，不按编号持有权隔离。发布前移除定位、EXIF 和文件名中的身份信息 |
| 本机 | 浏览器会记住上次昵称、成功使用的群暗号和偏好。登录 Cookie 由浏览器管理。退出会注销当前会话，公用设备还需清除站点数据并关闭标签。离线页不会缓存整套私人档案 |
| 运维 | 运行存档含密码校验值、会话摘要、赠卡码、操作回执和抽卡历史。内容快照含选定的群成员资料和聊天片段。备份还包括相应图片，按同等级别保护。匿名代号仍可能通过上下文被认出 |

## 错误日志

生产服务记录意外请求异常时只写入随机请求标识、方法、路由模板和错误类别。维护、就绪检查和实时连接也使用[同一诊断规则](apps/server/src/diagnostics.ts)。例如读取损坏的回执会记录 `/api/receipts/:action/:requestId` 和 `CONTRACT_ERROR`。进程级未捕获异常和未处理的 Promise 拒绝只记录事件类型，存档版本不符时另列实际版本和预期版本号，随后[以非零状态退出](https://nodejs.org/api/process.html#warning-using-uncaughtexception-correctly)。出现这种错误时先保护存档和备份，用合成案例在本机复现。不要直接向公开区粘贴存档内容。

开发模式保留详细异常。启动失败、制卡、导入、备份、反向代理和宿主机的输出也可能包含路径、文件名或记录标识。另设访问权限和保留期限。代理日志避免收集请求体、Cookie、赠卡码或完整邀请链接，参见 [OWASP 日志指南](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html#data-to-exclude)。

## 凭据与恢复

- 邀请时可私下发送形如 `https://cards.example.org/#key=…` 的链接，对片段值做 URL 编码。页面读入后会从地址栏移除暗号。只认片段形式。查询参数 `?key=` 不再自动填入，即使已从地址栏移除也可能已经到达代理日志。暗号只用于减少意外分享的影响。轮换后重启服务，已登录的会话仍然有效。
- 每个密码使用独立盐和 scrypt。登录会签发 32 字节随机令牌，数据库只保存 SHA-256 摘要。Cookie 设置 HttpOnly 和 SameSite=Lax，生产 HTTPS 使用 [`__Host-` 前缀](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)、Secure、Path=/，不设置 Domain。升级后需要重新登录。会话最长有效 30 天。成功、失败和未知昵称均计入全站与来源限额。并发、会话置换及限额见[运行手册](docs/deployment.md#单实例限额)。
- 每个赠卡码由持码者领取，误发后尽快在「赠卡」撤回。搜索词和赠卡码随 JSON 请求体发送。代理和错误收集程序应省略请求体、完整 URL 和 Cookie。
- 旧备份可能重新启用后来注销的会话或已经兑换的赠卡码。恢复先隔离入口，核对回滚区间，必要时清除恢复副本的会话并重新核对赠礼，再开放访问。发生误公开时先收紧访问、撤销受影响凭据并联系内容相关人，随后在新的隔离目录验证替换版本。

相关依据包括 [OWASP 的 REST 数据处理建议](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html#sensitive-information-in-http-requests)、[CSP 脚本策略](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src)与 [Hono 请求体限制](https://hono.dev/docs/middleware/builtin/body-limit)。每次发布前复查[检查点记录](docs/checkpoint.md)中的适用范围。
