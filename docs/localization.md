# 界面语言与文字

登录页、电脑端侧栏下方和手机端「更多操作」均可选语言。菜单用每种语言的自称。选择具体语言会写入当前站点的 `hifuu_locale`。选择「跟随浏览器」会移除该项。设置随浏览器保留，退出账号不会清空。

| 菜单名称 | 通用界面 | 东方用语 | 档案馆名称 |
| --- | --- | --- | --- |
| 简体中文 | [zh-CN](../apps/web/src/i18n/locales/zh-CN.ts) | [zh-CN.touhou](../apps/web/src/i18n/locales/zh-CN.touhou.ts) | 秘封档案馆 |
| 繁體中文（台灣） | [zh-TW](../apps/web/src/i18n/locales/zh-TW.ts) | [zh-TW.touhou](../apps/web/src/i18n/locales/zh-TW.touhou.ts) | 秘封檔案館 |
| English (US) | [en-US](../apps/web/src/i18n/locales/en-US.ts) | [en-US.touhou](../apps/web/src/i18n/locales/en-US.touhou.ts) | Hifuu Archive |
| 日本語 | [ja-JP](../apps/web/src/i18n/locales/ja-JP.ts) | [ja-JP.touhou](../apps/web/src/i18n/locales/ja-JP.touhou.ts) | 秘封資料館 |

[启动逻辑](../apps/web/src/i18n/index.ts)先读取已注册的本地偏好，再按顺序尝试浏览器语言。每项依次匹配完整语言标签、同语种同文字系统、同语种的首个注册项。没有匹配时使用简体中文。浏览器提供的 `zh-Hant`、`zh-HK` 和 `zh-MO` 会选用台湾繁中，`zh-Hans`、`zh-SG` 和 `zh` 会选用简中。显式文字系统优先于地区，例如 `zh-Hant-CN` 仍选繁中。`en-GB` 使用美式英语，`ja` 使用日语。

实际语言改变时，页面会重新加载，导航、卡面和离线提示随之更新。写入失败会提示玩家并保留原选择。最近通知按账号和语言分别保存，切换语言不会翻译已有通知。玩家库存和未确认操作的查询凭据与界面语言无关。

## 关键用词

| 含义 | 简体中文 | 繁體中文（台灣） | English (US) | 日本語 |
| --- | --- | --- | --- | --- |
| 一种卡在图鉴里的编号 | 图鉴编号 | 圖鑑編號 | Album number | 図鑑番号 |
| 一张实体卡的标识 | 防伪码 | 防偽碼 | Serial code | 識別コード |
| 领取赠卡的凭据 | 赠卡码 | 贈卡碼 | Gift code | ギフトコード |
| 保护同一编号的全部副本免于批量分解 | 加星标保护 | 加入最愛 | Add to favorites | お気に入りに追加 |
| 目前拥有的实体卡 | 持有副本 | 我的卡牌 | My cards | 所持カード |
| 按卡种计算的排行分数 | 收藏分 | 收藏分 | Collection points | コレクションポイント |
| 分解重复卡得到的材料 | 残页 | 殘頁 | Page scraps | 紙片 |
| 用基础包换取当日主题包 | 换包 | 換包 | Trade | 交換 |
| 指定卡包的制作方式 | 定向重铸 | 指定卡包重鑄 | Pack crafting | 指定パック作成 |
| 开包达到门槛时的保障 | 保底 | 保底 | Guarantee | 確定枠 |
| 群友的代表性发言或影像 | 专属符卡 | 專屬符卡 | Signature Spell Card | 固有スペルカード |

四档稀有度沿用 Easy、Normal、Hard、Lunatic。英文品牌在登录页、展开的侧栏和页面标题里只显示一次。游戏时钟仍采用北京时间，切换语言不会改变补给、保底或每日重置的规则。

## 一句话放在哪里

| 用途 | 维护位置 | 写法 |
| --- | --- | --- |
| 导航、按钮、反馈、错误、辅助名称、离线和启动提示 | [通用语言包](../apps/web/src/i18n/locales/zh-CN.ts) | 用玩家看得懂的动作和结果。确认前说清会消耗哪些卡、包或残页。错误提示给出下一步 |
| 人物设定、专属符卡、档位与评鉴口吻 | [东方用语](../apps/web/src/i18n/locales/zh-CN.touhou.ts) | 同一份注册表，保留档案的叙述风格。档案中的返回、复制等操作仍用通用文案 |
| 时间、概率、拥有率、倒计时、并列项 | [格式化器](../apps/web/src/i18n/formatters.ts) | 接收原始数值，交给浏览器的 Intl。业务含义及句子组合放在 [presentation.ts](../apps/web/src/i18n/presentation.ts) |
| 卡名、包名、标题、聊天原句、昵称、关键词、成就内容 | [内容快照](../pipeline/README.md) 或玩家输入 | 按原文显示，不能当 HTML 或翻译模板执行 |
| 卡号、短码、赠卡码、素材键、稳定 ID、图标字形、英文品牌 | 对应格式函数、协议或资源 | 保留可复制的原值。为单独使用的图标按钮提供翻译后的无障碍名称 |

同一个操作尽量复用同一消息。用完整句子和命名参数，例如 `t('pack.remaining', { count })`。词序和标点属于模板。先插入的玩家昵称即使包含花括号也不会再次替换。服务端错误按 [errors.ts](../apps/web/src/i18n/errors.ts) 映射，界面不展示内部异常。

开包概率按[共享规则](../packages/shared/src/gacha-math.ts)选取百分比的小数位数。零显示为整数，非零且低于 1% 时保留两位，达到 1% 时保留一位。持有率最多保留两位。百分号和数字格式由当前语言的 `Intl.NumberFormat` 处理。宝箱提示优先保留奖励总数，完整的卡包名称和数量可在操作记录中查看。

日期和时分是原记录中的日历值。带偏移的时间戳按档案时区显示，玩家自己的操作时间按浏览器本地显示。每日刷新遵循[游戏时钟](../packages/shared/src/game-clock.ts)。日期展示可参考 [Intl.DateTimeFormat](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat/DateTimeFormat)。

## 增加语言

1. 在 [locales](../apps/web/src/i18n/locales/) 创建通用和东方用语两个模块，写上本语言的自称 `language.name`。注册的语言包须覆盖默认包的所有键，消息及其各个复数形式须保留同一组参数名。需要复数时用决定名词形式的原始数字选形。
2. 在 [catalog.ts](../apps/web/src/i18n/catalog.ts) 按语言标签导入并注册。简体中文提供键和占位符名称。任一已注册语言用于复数选择的参数都须传入数值，类型检查会拒绝提前格式化的字符串。运行 `pnpm typecheck`、`pnpm lint` 和 `pnpm test`。
3. 重新构建。验证语言菜单、文档标题、断网再打开时的说明及带参数的错误。若语言需要从右向左排版，还需单独验证文字方向、导航、键盘与卡面排版，当前没有内置 RTL 语言。

```ts
const sample = {
  'language.name': 'English (US)',
  'draw.cardCount': {
    by: 'count',
    forms: { one: 'Pulled {count} card', other: 'Pulled {count} cards' },
  },
} as const;
```

[构建配置](../apps/web/vite.config.ts)把所有语言打包为随主程序预载的同一个资源。启动页内联少量提示和同一套语言匹配函数，主脚本下载失败时也可显示本地化的重试按钮。禁用 JavaScript 时无法读取偏好，页面并列显示各语言的启用说明。离线页同样在打开时读取偏好，切换语言不会重新安装离线服务。字体预热针对当前语言和卡包，繁中与日语优先使用设备上相应地区的字体。

## 检查漏字与排版

- [静态检查](../apps/web/scripts/check-localization.mjs) 覆盖常见 JSX 文本、可见属性、CSS 生成内容、静态页面与离线页。图标字形单独维护。确认新增动态字符串、画布标记和读屏描述也能切换。
- [语言测试](../apps/web/test/localization.test.mjs) 核对键名、占位符、复数、格式与缺省值。[浏览器测试](../apps/server/test/browser/languages.test.ts) 验证登录页切换、启动失败、手机开包、读卡和各个导航目的地。[离线测试](../apps/server/test/browser/entry-recovery.test.ts) 验证切换语言后离线重开及重连。[布局回归](../apps/server/test/browser/localized-layout.test.ts) 在运行时加长标签、放大字号，验证触控目标、标题栏和滚动边界。
- 做整包试验时在独立的临时检出中保留全部键。加长版保留参数并混入长单词。空白版把值设为 `''`，删键会触发默认语言。检查 320 像素窄屏、短横屏、展开的桌面侧栏和 200% 字号。允许有可读完整内容的缩略显示。焦点、命中区域和退出路径都要留在正确位置。试验用文案不注册到正式构建里。
