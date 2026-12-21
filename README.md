# 秘封档案馆 · Hifuu Archive

一个给熟人小群玩的自托管网页抽卡游戏。把群友的画像、偶然的妙语和那些只有在场的人才懂的事，做成一包可以亲手拆开的卡。

本项目完全采用 **Vibe Coding** 开发。

<p>
  <img src="docs/preview/opening.jpg" width="100%" alt="桌面深色界面，月下鸟居主题的渡月卡包，右侧是库存和概率入口">
</p>

图中是随源码提供的合成展览《渡月》。[试玩](#本机试玩) · [制作卡池](pipeline/README.md) · [自托管](docs/deployment.md) · [文档](docs/README.md) · [贡献](CONTRIBUTING.md)

[界面语言](docs/localization.md)支持简体中文、繁體中文（台灣）、English (US) 和日本語。默认跟随浏览器，可在登录页、电脑侧栏或手机「更多操作」里切换。卡名、群友昵称和聊天记录保留原文。

[秘封纪事卡池](docs/project-design.md#秘封纪事预设)提供 7 款常驻包、8 款主题包、6 款隐藏夹封和 20 项成就。制作者可在导入完整快照时选择该预设。仓库只带合成演示数据。

在[图鉴的进阶筛选](docs/project-design.md#图鉴筛选与搜索)里，可以用旧昵称找群友，选几位群友查共同署名的卡，也可以按作品、年月、签头或缺卡提示缩小范围。

## 本机试玩

准备 Node.js 22.24+、24.24+ 或 26.15+，使用仓库指定的 pnpm 12.29.0。在检出的项目根目录运行以下命令。已有对应版本的 pnpm 可跳过第一行。

```sh
npm install -g --ignore-scripts pnpm@12.29.0
pnpm install --frozen-lockfile
pnpm demo
```

打开 [127.0.0.1:4173](http://127.0.0.1:4173)，用昵称 **测试**、四位密码 **1234** 登录。首次启动会准备 24 种卡、10 款卡包、1,200 残页和两个升级宝箱。示例卡覆盖 [21 款东方主题卡面](docs/physical-prints.md#选择卡面)。再次启动会更新示例内容，保留玩家进度。

1. 在「抽卡」沿虚线撕开一包，点牌翻面，往任意一侧滑走。赶时间时可以连开同款。
2. 在「图鉴」打开 #001「守夜」，翻到背面、对光查看，再试试与 #002 拼合。往下翻能读到卡面没写完的故事。
3. 在「赠卡」挑一张重复卡，换个浏览器配置文件新建玩家领取。每张实体卡有自己的短码，每个编号的最后一张始终留在原玩家手中。

演示只监听本机。默认进度放在 `${XDG_DATA_HOME:-$HOME/.local/share}/hifuu-cards-demo/tsukiwatari-v12`。用 `HIFUU_DEMO_ROOT` 指定另一个父目录可以从头试玩，端口由 `HIFUU_DEMO_PORT` 指定。按 Ctrl+C 停止。

## 做一份自己的卡池

先把示例导出到仓库外的新目录。这个命令只创建内容和图片，不创建玩家。

```sh
pnpm demo:export --dir "$HOME/hifuu-example"
```

用编辑器对照 `seed_bundle.schema.json` 查看 `seed_bundle.json`。从一个独立的 `groupCode` 和空存档开始，按[内容制作指南](pipeline/README.md)准备成员代号、卡牌和素材，再运行[预检与发布](docs/deployment.md)。当前使用 **4.0** 内容快照和 **SQLite v12** 存档。已有 v12 在启动时自动补齐[受支持的增量扩展](docs/database-schema.md#v12-的增量扩展)，保留玩家进度。v11 及更早存档请原样保留，在新目录发布完整快照。

服务只接收整理好的内容快照。仓库不含真实聊天记录，也不会连接 QQ 或自动导入聊天导出文件。请在群成员同意的范围内选材，原始记录、标识映射、密钥和存档都留在源码目录之外。

## 适用范围

- 一台主机、一个 Node.js 服务、一个 SQLite 存档。浏览器端使用 React 和 Material 3 Expressive，卡牌由独立的印刷与渲染模块绘制。字体、图标和脚本随应用提供。
- 适合互相信任的朋友。昵称与群成员身份独立，四位密码和可选访问暗号只适合低风险娱乐。公网访问前请按[安全说明](SECURITY.md)和[部署指南](docs/deployment.md#https-与代理)配置 HTTPS 和独立的成员访问控制。
- [玩法规则](docs/project-design.md) · [架构和取舍](docs/architecture-decisions.md) · [测试结果和已知边界](docs/checkpoint.md)

## 许可与致谢

抽卡玩法的灵感来自 [1 in 100 Billion](https://github.com/qiyongzheng/100bcards)。本项目为非官方的东方 Project 同人作品，与原作方无隶属关系。

原创代码采用 [Apache License 2.0](LICENSE)。请保留 [NOTICE](NOTICE)。第三方组件、字体、原作相关内容和使用者导入的素材各有其权利归属。公开分发前请核对[发布清单](docs/release.md)及[东方 Project 二次创作指南](https://touhou-project.news/guideline/)。
