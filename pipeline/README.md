# 从一段群聊到一份可发布的卡池

导入边界是 UTF-8 的完整快照 `seed_bundle.json`、头像目录 `avatars/` 和图片目录 `memes/`。这里提供成员代号工具和内容格式。聊天软件的导出格式、筛选方法和选材由制作者掌握。服务不会主动读取聊天记录。

## 先跑通一张卡

执行 `pnpm install --frozen-lockfile` 后，把下方 JSON 保存到仓库外的新目录，例如 `$HOME/hifuu-lab/seed_bundle.json`。这份可独立运行的示例没有图片。练习目录与正式存档分开。起始库存只在新建玩家时发放。

```json
{
  "schemaVersion": "4.0",
  "systemId": "touhou-chronicle-v1",
  "groupCode": "sample-night-shift",
  "generatedAt": "2026-12-16T09:30:00+08:00",
  "members": [
    { "uin": "night-watch", "displayName": "值夜员" }
  ],
  "packs": [
    {
      "id": "night",
      "name": "晚班",
      "shelf": "base",
      "isFreeBase": true,
      "starterQuantity": 3,
      "cardsPerPack": 1,
      "weights": { "E": 1 }
    }
  ],
  "cards": [
    {
      "id": "night-last-light",
      "serial": 1,
      "kind": "character",
      "memberUin": "night-watch",
      "name": "熄灯人",
      "rarity": "E",
      "score": 12,
      "summary": "最后一句晚安往往在清晨。",
      "unlockHint": "有人还在线。",
      "appearance": { "composition": "th08" },
      "archive": {
        "ability": "让一句晚安持续到天亮",
        "dialogue": [
          { "sender": "值夜员", "time": "04:01", "text": "最后一个人记得熄灯。" },
          { "sender": "值夜员", "time": "06:12", "text": "算了，天亮了。", "isHighlight": true }
        ]
      }
    }
  ]
}
```

在项目根目录使用同一个终端。这里的绝对路径把练习库与其他存档分开。

```sh
export DATABASE_PATH="$HOME/hifuu-lab/gacha.sqlite"
export AVATARS_DIR="$HOME/hifuu-lab/avatars"
export MEMES_DIR="$HOME/hifuu-lab/memes"
pnpm db:init
pnpm db:import --file "$HOME/hifuu-lab/seed_bundle.json" --check
pnpm db:import --file "$HOME/hifuu-lab/seed_bundle.json"
```

语法错误会报告解析器提供的行列位置。校验失败时，命令最多显示 12 项错误，路径从 `$` 开始。比如 `$.cards[3].archive` 指第 4 张卡的档案。数组下标从 0 开始。未知字段只报告数量。用编辑器对照结构修正后重跑预检。导入摘要含内部 ID，文件错误可能带有路径，请把完整输出留在本机。

想看完整的字段组合，可以另选一个空目录运行 `pnpm demo:export --dir "$HOME/hifuu-example"`。导出物带有供编辑器关联的 `seed_bundle.schema.json` 和合成插图。不要把 `$schema` 写入内容文件，解析器拒绝额外字段。[Zod 生成的 JSON Schema](https://zod.dev/json-schema) 适合检查结构。关联关系、可抽卡池、历史身份和本地图片由导入预检检查。

## 整理真实记录

1. 确认谁可以阅读、转发和保留哪些内容。先用少量自愿参加的成员和片段试做一版。公开动态、卡名、未解锁提示、图片以及图鉴详情都有各自的可见范围，见[安全说明](../SECURITY.md)。
2. 在仓库外分开放原始导出、成员映射和待发布目录。保持原始成员编号为字符串，保留前导零。按稳定来源编号去重，明确时区和消息顺序。改名、退群、引用、转发与机器人消息要在这一步确认归属。
3. 给数据集固定一个与真实群号无关的 `groupCode` 和私有密钥。为每位成员创建稳定代号。显示名可变，两位同名群友仍是独立成员。账号昵称不会与成员自动关联。
4. 选取能独立读懂的片段。逐条检查引文里提到的第三人、头像、地址、联系方式、账号信息、文件名和图片元数据。只把打算展示的部分写入快照。代号仍然可能被文案和图片关联到真人。
5. 给每张卡分配稳定 `id`，单独指定展示编号 `serial`。保留制作台账，记录选材依据、授权范围和修订历史。台账留在离线工作目录。
6. 从空库和上次发布的副本分别跑预检。检查新增、变更、停用、恢复和调号列表，抽查长对话、共同归属及未解锁状态。发布和恢复步骤见[运行手册](../docs/deployment.md)。

### 成员代号

[member_identifiers.py](member_identifiers.py) 只依赖 Python 标准库，使用 [HMAC](https://docs.python.org/3/library/hmac.html) 和 SHA-256。输入是去掉两端空白的原始编号与至少 32 字节的密钥。输出是 `m_` 加 32 个小写十六进制字符。不同数据集使用独立随机密钥，后续更新沿用首次生成的文件。请另行加密备份密钥，丢失后无法从昵称还原对应关系。

以下示例在项目根目录执行，只为新数据集创建一次密钥。已有文件会阻止覆盖。示例编号是虚构的。

```sh
umask 077
python3 -B - <<'PY'
from pathlib import Path
from secrets import token_bytes
from pipeline.member_identifiers import hash_member_uin

directory = Path.home() / "hifuu-private"
directory.mkdir(parents=True, exist_ok=True)
file = directory / "members.key"
with file.open("xb") as stream:
    stream.write(token_bytes(32))
print(hash_member_uin("000742", file.read_bytes()))
PY
```

后续批次只读取 `members.key`。对原始编号调用一次 `hash_member_uin`。已归档的代号从台账复用，不重复计算。`is_member_id` 只检查字符串外形，无法证明来历。导入器也允许 `night-watch` 一类人工代号，并拒绝纯数字成员编号。

## 内容字段怎么选

| 放置位置 | 适合放入的内容 | 规则 |
| --- | --- | --- |
| `members[]` | 当前显示名、身份和头像文件名 | `role` 取 `owner`、`admin`、`member`、`former`。机器人单独标 `isBot` |
| `cards[].memberUin` | 这张卡的主归属 | 成员必须出现在本次快照里。另有参与者时写入 `coOwnerUins`，去重并排除主归属 |
| `name`、`subtitle`、`summary`、`mediaPath` | 供卡面和列表使用的短信息 | 各作品采用相同的[卡面字段](../docs/physical-prints.md#卡面印什么)。副标题与简介的开头尽量简洁。详情保留完整文字，省去与已有标题、简介或语录相同的段落 |
| `archive.zunTitle`、`ability`、`profileBio` | 角色卡的二名、能力与小传 | 小传首句用于卡面简介。缺少小传时取 `summary` |
| `archive.spellPrefix` | 符卡的符类 | 卡名上方显示该字段，署名从主归属和共同归属生成，摘录优先取 `quoteText` |
| `unlockHint` | 未解锁也能看见的提示 | 选填，最长 100 个 UTF-16 代码单元。提示本身也可被搜索 |
| `tags`、`eventId` | 筛选标签与事件归组 | 同事件可用于推荐关联卡。标签用可见文字，避免前后空白 |
| `archive.dialogue[]` | 玩家展开档案后阅读的摘录 | 每行需要 `sender`、`text`。可加 `time`（如 `04:01`、`04:01:32` 或 `occurredAt` 支持的日期格式）、`avatarPath`、`isHighlight`。按预期阅读顺序写入 |
| `archive.ownerAliases[]` | 这段记录发生时的署名或头像 | 每项用 `uin`、`name` 和可选的 `avatarPath`，只覆盖这张卡的归属成员 |
| `archive.quoteText`、`speakerAliasAtTime`、`occurredAt` | 引文、当时的署名、时间 | 使用 `YYYY-MM-DD` 或带时区的 ISO 时间，如 `2026-12-16T20:20:00+08:00`。不确定可以省略。离线处理时先转换原始时间戳 |
| `archive.commentaries` | 有意创作的东方风格评注 | 至少填写 `hifuu`、`akyuu`、`omikuji`、`zun` 之一。签头 `omikujiFortune` 配签文。精选风格 `featuredCommentaryStyle` 需有对应正文 |
| `archive.relatedCardIds` | 有明确上下文关系的卡 | 关联 ID 必须存在，不能自引、重复。详情会按持有情况展示 |
| `appearance` | 每种卡或卡包的视觉参数 | 两种卡共用[作品编号](../docs/physical-prints.md#选择卡面)，由 `composition` 选择。卡包另用[包装参数](../docs/physical-prints.md#配一个卡包)。只允许约定字段和取值 |
| `bonds[]`、`keywords[]` | 无向羁绊和额外许愿词 | 羁绊用 `uinA`、`uinB`、非负 `weight`。每对成员只写一次。许愿词用 `keyword`、`cardId`，同卡按规范化后的词去重 |
| `packs[]`、`achievements[]` | 卡包、初始数量、筛选与成就奖励 | 见[玩法与经济](../docs/project-design.md)。至少有一种初始卡包，普通抽取至少有一档正权重且有候选。夹封必须能组成完整的一组卡 |

单项发放量采用非负 32 位有符号整数，上限为 2,147,483,647。初始包数和奖励残页可以是 0，成就奖励包数至少为 1。账户会累加多次发放和已有余额。

更多人物资料、符卡、评注、考据和自定义记录字段见[档案定义](../packages/shared/src/card-systems/touhou-content.ts)。留空的选填字段通常可以省略。对话中的表情、罕见汉字、换行和多语言都可以保留。文件使用 UTF-8，允许开头的 BOM。导入会拒绝无效编码、空字符和不可见的必填名称。

## 制作番外卡

在已有的完整 4.0 快照中增加一张卡，照常提供成员、稳定 ID、独立正整数 `serial`、卡种、稀有度和档案。建议从远离常规编号的区间分配番外的 `serial`，例如 `1000000001`。在卡牌对象中加入以下字段。示例使用秘封纪事的 `wish` 包。

```json
{
  "appearance": { "composition": "th07", "plate": "spring-reply" },
  "extra": {
    "number": 1,
    "when": { "type": "wish-mention", "packId": "wish", "name": "来客", "aliases": ["/问签"] },
    "reply": "有一封信落在了花瓣上。"
  }
}
```

- `number` 是番外的独立正整数编号，示例显示为 `EX-01`。同一 ID 的常规或番外身份和番外编号固定，撤下后也不能把编号交给另一张卡。
- `packId` 必须指向启用了 `filter.keywordSearch` 的卡包。单独输入名字或别名时出现提及提示，提交 `@来客` 才会触发。名字和别名不加 `@`，在同一包内规范化后不能重名。名字最多 31 个 UTF-16 代码单元，单个别名最多 32 个，回信最多 100 个。
- `appearance.plate` 可省略。专属印版须与[作品](../docs/physical-prints.md#选择卡面)匹配，一份快照里同一专属印版只给一张卡。后续番外可直接使用基础印版。
- 不填 `unlockHint`，其他卡的 `archive.relatedCardIds` 也不能指向番外。机器人标记、分数、稀有度和内容标签均不决定收录范围。提及提示和网页印版可以提前读取，避免在其中放入需保密的文字或图片。
- 发布时保留全量成员、普通卡、其他番外、卡包和素材。只导入新增卡会撤下快照中缺少的旧内容。启用 `--chronicle` 时以预设替换后的卡包为准。

## 素材与再发布

- 头像放在 `AVATARS_DIR`，插画放在 `MEMES_DIR`。字段只写文件名。支持 WebP、PNG、JPEG、GIF 和 SVG。服务将 SVG 转成静态 WebP 后发送给浏览器。使用自己审查过的素材，并在发布前去除不需要的元数据。从预检到正式导入完成保持整批快照和素材不变。
- 每个文件最多 16 MiB，单边不超过 8,192 像素，最多 512 帧，全部帧合计不超过 3,200 万像素。预检会验证图像能完整解码，依据见 [Sharp 图像输入](https://sharp.pixelplumbing.com/api-constructor/)。
- 素材换版使用新文件名。保留已发布版本和下架内容仍引用的旧文件。图片清单与数据库共同构成可恢复的发布。
- 快照按整套替换。保持 `groupCode`，更新 `generatedAt`。时间使用带时区的 ISO 格式。导入按实际时间比较，包括不足一毫秒的小数。早于当前版本的快照会被拒绝，同一时刻可重试。同卡 ID 固定卡种和主归属。更换这两者时分配新 ID。已解锁的展示编号受保护，实际分配结果见预检 `changes.adjusted`。
- **从快照省略并不会清除历史内容。** 下架卡仍可由已持有玩家查看。若需要撤回某段文字或图片，先用相同 ID 发布修订，核对关联卡、媒体、回执和备份的保留范围，再按需下架。重大误发时先关闭访问。

## 启用秘封纪事

大型卡池可以使用[秘封纪事预设](../docs/project-design.md#秘封纪事预设)。将数据库与媒体路径指向目标目录，在仓库根目录执行预检，确认输出后发布。

```bash
pnpm db:import --file /path/to/seed_bundle.json --chronicle --check
pnpm db:import --file /path/to/seed_bundle.json --chronicle
```

每次发布都要加 `--chronicle` 才会在校验前用[预设配置](../apps/server/src/db/chronicle.ts)替换输入里的 `packs` 和 `achievements`，源文件保持不变。省略时直接采用快照中的配置。预设包含收集 195 位成员、1,000 种角色、7,500 种符卡及 10,000 种不同编号等成就。人数或卡量较少的项目应自定义可达门槛。仓库的合成演示沿用独立的小型卡池。

- `filter.theme` 可选 `solo`、`chorus`、`duet`、`parade`、`midnight`、`saga`、`year2023`、`pilgrimage`。人数按主归属和共同归属计算。时间和对话取自 `archive.occurredAt` 和 `archive.dialogue`。仅有日期的记录不能归入午夜档。巡礼要求 21 种 `appearance.composition` 均有可抽候选。
- 使用 `filter.anomaly` 时只允许这一项筛选，`weights` 为 `{}`，`shelf` 为 `special`，初始数量为零。必须有一个自动补给包与六种异变各一款。成就不能直接发放夹封。
- 五人同场需要五位署名者都有角色卡。单人和多人事件靠同一个 `eventId` 对应，单人卡的署名者必须参与多人卡。另需三位各有两张角色卡的成员、同一天的六张符卡、至少五张吉签与五张凶签，以及九张编号以 9 结尾的卡。预检使用实际分配的编号和激活的内容检查组合。
