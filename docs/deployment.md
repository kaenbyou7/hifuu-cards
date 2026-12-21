# 部署与恢复

推荐一台 Linux 主机、一个服务进程和本地可写磁盘。反向代理把一个独立域名的根路径交给服务。SQLite 使用 WAL，实时动态和短期统计在单个进程内维护。多副本、共享网络盘和子路径部署超出本项目的测试范围。

只想试玩可用 [`pnpm demo`](../README.md#本机试玩)。下文处理自己管理的存档。先准备符合[内容格式](../pipeline/README.md)的 `seed_bundle.json` 和同级的 `avatars/`、`memes/`，没有图片时创建空目录。以下两种启动方式任选一种。示例使用项目根目录、Bash 和一套全新的目录，命令失败时先停止检查。

## 从源码运行

安装 [开发环境](../CONTRIBUTING.md#开发环境)中的 Node.js 和 pnpm。以下示例使用仓库外的合成内容，仅供演练。正式发布时改用独立的空运行目录，并将 `input` 指向自己的发布目录。合成内容只需导出一次。

```sh
set -e
umask 077
pnpm install --frozen-lockfile
pnpm build
input="$HOME/hifuu-example"
pnpm demo:export --dir "$input"
ops="$HOME/hifuu-service"
mkdir "$ops"
cp -R "$input/avatars" "$input/memes" "$ops/"
export DATABASE_PATH="$ops/gacha.sqlite" AVATARS_DIR="$ops/avatars" MEMES_DIR="$ops/memes"
export NODE_ENV=production HOST=127.0.0.1 PORT=3000 APP_ORIGIN=http://127.0.0.1:3000
pnpm db:init
pnpm db:import --file "$input/seed_bundle.json" --check
pnpm db:import --file "$input/seed_bundle.json"
pnpm start
```

从同机访问 [127.0.0.1:3000](http://127.0.0.1:3000)。登录时新建账号。长期运行把上面的环境变量交给服务管理器，使用低权限账号执行 `node apps/server/dist/index.js`。只有在根目录配置了 `.env` 时，应用才会额外读取其中的默认值。进程环境优先，`NODE_ENV=test` 跳过文件。相对数据路径基于仓库根目录，运维推荐绝对路径。

## 使用 Docker Compose

已验证 Linux amd64。先按[发布清单](release.md#本地部署包)构建或载入镜像。在检出目录里运行下面的示例。若手中只有部署包，进入解包目录，改用 `compose_file="$PWD/docker-compose.yml"`。请确保 `input` 指向已经准备好的内容目录。这里使用普通用户运行 Docker，数据属主为该用户。

```sh
set -e
umask 077
input="$HOME/hifuu-example"
ops="$HOME/hifuu-compose"
compose_file="$PWD/deploy/docker-compose.yml"
export HIFUU_UID="$(id -u)" HIFUU_GID="$(id -g)"
export HIFUU_ENV_FILE="$ops/runtime.env" HIFUU_DATA_DIR="$ops/data"
export HIFUU_IMAGE=hifuu-cards:prod HIFUU_PORT=3080
mkdir "$ops" "$HIFUU_DATA_DIR"
cp .env.example "$HIFUU_ENV_FILE"
cp -R "$input/avatars" "$input/memes" "$HIFUU_DATA_DIR/"
```

上面的绝对路径适用于源码目录和独立部署包。省略 `HIFUU_ENV_FILE` 与 `HIFUU_DATA_DIR` 时，源码版默认使用仓库根目录的 `.env` 和 `data/`，独立部署包默认使用解压目录里的同名文件和目录。部署前先创建这两项。

核对 `runtime.env` 中的 `APP_ORIGIN`、`TRUST_PROXY_IP` 和可选 `GROUP_PASSCODE`。Compose 会固定容器内的生产模式、端口、监听地址和数据路径。默认只发布到宿主机 `127.0.0.1:3080`，本地试运行时保留示例来源即可。以下函数在当前终端复用同一组设置，重新登录后也要设置相应路径和变量。

```sh
hifuu_compose() {
  docker compose --project-name hifuu --env-file "$HIFUU_ENV_FILE" -f "$compose_file" "$@"
}
hifuu_import() {
  hifuu_compose run --rm --no-deps -T -v "$input:/import:ro" app \
    node apps/server/dist/db/import-bundle.js --file /import/seed_bundle.json "$@"
}
hifuu_compose config --quiet
hifuu_import --check
hifuu_import
hifuu_compose up -d --no-build --wait --wait-timeout 90
curl -fsS "http://127.0.0.1:$HIFUU_PORT/api/ready"
```

正式导入会自动初始化空库。容器使用非特权账号和只读根文件系统，只有 `/app/data` 和 256 MiB 的 `/tmp` 可写。镜像把 SQLite 临时文件放在 `/tmp`，给 V8 老生代设置 512 MiB 上限。Compose 将容器内存限制为 1536 MiB，给原生库、SQLite、图片解码和临时文件留有余量。按实际卡池、并发量和[实测数据](checkpoint.md)复核容量。停机宽限为 30 秒，应用收到 SIGTERM 后停止接收请求、关闭实时流，排空超过 8 秒会请求关闭残留连接。

## 网络与配置

| 变量 | 用途 |
| --- | --- |
| `APP_ORIGIN` | 玩家地址栏里的协议、主机名和非默认端口，例如 `https://cards.example.org`。不带路径、参数或账号。更换代理或端口后一起更新 |
| `GROUP_PASSCODE` | 空值允许直接登录或注册。仅用于减少意外分享。使用片段形式的邀请链接，见[安全说明](../SECURITY.md) |
| `TRUST_PROXY_IP` | 默认 `false`。仅在入口可信且覆盖真实来源头时设为 `true` |
| `HOST`、`PORT` | 源码运行默认回环端口 3000。镜像内监听 3000，宿主端口由 `HIFUU_PORT` 控制 |
| `DATABASE_PATH` | SQLite 文件路径。服务账号同时要能在父目录创建 WAL 与共享内存文件 |
| `AVATARS_DIR`、`MEMES_DIR` | 已审阅的头像和其他图片目录。校验与发布读取这两个目录，快照中的文件名相对它们解析 |

从源码运行时，未设置的存储路径分别默认为仓库下的 `data/gacha.sqlite`、`data/avatars` 和 `data/memes`。显式填写空串或纯空白会中止启动或导入，并指出对应变量名。

### HTTPS 与代理

生产模式拒绝明文 HTTP 来源，只有 `127.0.0.1`、`[::1]` 和 `localhost` 可用于本机 HTTP 试运行。公网访问时先在独立域名的入口配置组织登录、专用网络或成员白名单，限制可直连应用端口的来源。入口终止 TLS，将 HTTP 重定向到 HTTPS。应用按配置的 HTTPS 来源发送一年期 [HSTS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Strict-Transport-Security)，仅作用于当前主机。启用前确认能长期续签证书。**升级后原有 HTTPS 用户需要重新登录一次**，会话改用 `__Host-hifuu_session`。

代理保留 Host、Origin、Sec-Fetch-Site 和 Cookie，不改写 HTML 脚本，不缓存私有响应，也不要再次压缩登录和赠卡响应。开启 `TRUST_PROXY_IP` 时，入口必须清除客户端传入的 `X-Real-IP` 并写入一个有效 IP，缺失或格式无效的登录会返回 400。关闭时同一代理的所有玩家共享来源限额。

入口限制登录频率、并发连接、请求超时和请求体大小，配合应用的 16 KiB 上限。给 `/api/social/feed/stream` 关闭代理缓冲，读超时长于 25 秒的心跳间隔。关闭对请求体、完整查询参数和 Cookie 的记录。不要将文件目录映射成静态站点。

以下示例适用于直接接收浏览器连接的单层 Nginx 和同机 Compose。在已经配置证书、只接收 HTTPS 的站点中加入这个 `location`，为每位成员单独建立[入口账号](https://nginx.org/en/docs/http/ngx_http_auth_basic_module.html)。密码文件放在站点目录之外，限制读取权限。[反向代理](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)会移除入口凭据。不要为静态文件或 API 另设绕开认证的路径。已有组织登录的环境可在同一位置接入原有验证。

```nginx
location / {
    auth_basic "Hifuu";
    auth_basic_user_file /etc/nginx/hifuu-members;
    client_max_body_size 16k;
    proxy_pass http://127.0.0.1:3080;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header Authorization "";
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_read_timeout 75s;
    proxy_cache off;
    gzip off;
}
```

在站点外部验证匿名访问首页和 API 都被入口拦截。再用入口账号登录，核对页面来源、应用登录和实时动态。退出应用只结束游戏会话，公用设备还要退出入口账号并关闭浏览器。

### 单实例限额

以下配置均为 1 至 100000 的整数。频率按滚动 60 秒计，超限返回 429。并发或容量用尽返回 503，探针不占 API 名额。重启会清空内存中的频率计数，存档中的会话仍然有效。

| 环境变量 | 默认值 | 计数范围 |
| --- | ---: | --- |
| `LOGIN_PER_MINUTE` / `LOGIN_PER_SOURCE` | 600 / 120 | 全站 / 单个来源的登录请求，包括成功、未知昵称和失败。另保留密码错误、来源失败和注册限额 |
| `MAX_PIN_CHECKS` | 4 | 同时进行的密码派生与校验 |
| `MAX_SESSIONS` / `MAX_SESSIONS_PER_PLAYER` | 4096 / 8 | 全站 / 每位玩家的有效会话。个人满额时新登录替换最早的会话并关闭对应实时流，全站仍满时回滚登录 |
| `MAX_STREAMS` / `MAX_STREAMS_PER_PLAYER` | 256 / 6 | 全站 / 每位玩家同时打开的 SSE 连接 |
| `MAX_API_REQUESTS` | 1024 | 处理中及等候中的 API 请求，包括读取请求体的时间 |
| `MAX_MEDIA_WAITING` | 600 | 原图与预览分别排队，另有 4 个原图、2 个预览处理名额。默认可容纳百人各请求 6 张预览 |
| `SEARCH_PER_MINUTE` / `CANCEL_PER_MINUTE` | 120 / 30 | 每位玩家的搜索请求 / 新撤回操作。重放已提交的撤回回执不扣额度 |

## 备份和恢复

先准备一个权限受限、位于仓库和运行目录之外的备份父目录。下例使用同一终端里先前设置的变量。目标名必须全新。

```sh
archives="$HOME/hifuu-backup"
mkdir -p -m 700 "$archives"
snapshot="before-update-$(date -u +%Y%m%dT%H%M%SZ)"
```

源码方式执行 `pnpm db:backup --dir "$archives/$snapshot"`。Compose 方式执行以下命令。

```sh
hifuu_compose run --rm --no-deps -T -v "$archives:/backup" app \
  node apps/server/dist/db/backup.js --dir "/backup/$snapshot"
```

工具能在线复制有 WAL 的 SQLite 库，检查完整性和外键，按副本中的清单验证并复制素材，全部成功才发布新目录。每份包含 `gacha.sqlite`、`avatars/` 与 `memes/`。单独保存同版本代码或镜像、配置和授权记录，离线成员映射及密钥另做加密备份。选择保留周期，定期在隔离位置做恢复演练。不要只复制正在使用的主数据库文件。

恢复时先隔离入口，停止旧进程，保留原目录不动。用相同版本开一个新的数据目录，复制一份完整备份，确认目录属主和权限。示例沿用上一步的 `snapshot`。

```sh
restored="$ops/restore-$snapshot"
mkdir "$restored"
cp -R "$archives/$snapshot/." "$restored/"
```

- 源码方式将三个路径分别改到 `$restored/gacha.sqlite`、`$restored/avatars` 和 `$restored/memes`，再启动服务。
- Compose 先运行 `hifuu_compose down`，设置 `export HIFUU_DATA_DIR="$restored"`，再运行 `hifuu_compose up -d --no-build --wait --wait-timeout 90`。把最终使用的目录写回自己的运维配置。
- 验收时核对就绪状态、登录、卡包、图鉴、赠卡、素材与回滚期间的操作。恢复可能重新启用旧会话。需要全员重登时，仅在服务停止并核对副本路径后，通过 SQLite 对恢复副本执行 `DELETE FROM sessions`。确认后再开放入口。

## 更新内容或程序

1. 在恢复出的副本上演练。校验同一 `groupCode`、更新的生成时间、稳定的卡牌 ID 和主归属。把快照和两类素材作为一个固定版本保存，预检至正式发布结束都保持只读，暂停同步工具。变更素材使用新文件名，保留绝版内容仍引用的文件。
2. 使用实际发布路径运行 `--check`，检查变更清单、数量和指纹。命令行预检用 SQLite 在线备份读取已提交的内容，在临时副本上演练写入并回滚，不占用原库写锁。目标库不存在时只在临时目录建库。为副本和事务预留空间，默认临时空间不足时将 `TMPDIR` 指向访问受限的可写目录。Compose 可单独给导入命令加 `-v "$scratch:/scratch" -e TMPDIR=/scratch`，使用预先建好且容器用户可写的宿主机目录。异常断电后检查并清理残留副本。
3. 选择维护时段，暂停写入，生成最新备份。停止旧进程，切到目标版本，按演练过的步骤发布同一批素材和内容，核对指纹。首发之外的内容更新也要提交完整快照。程序和数据版本同时变更时先确认支持范围。
4. 启动后按下面的项目验收。回退时切回上个程序及升级前的完整副本。旧程序会拒绝它无法识别的扩展。不要改写 `user_version` 或删除扩展记录。

**首次切到 v12** 时保留 v11 及更早的原目录。在新路径用完整 4.0 内容快照和配套素材重新发布。内容快照不含玩家进度，旧账号、实体和回执不会随内容重建。

**后续更新 v12** 时，只更换程序通常可以沿用原存档。启动、`pnpm db:init` 和正式导入都会先在同一写事务内补齐[已知的结构扩展](database-schema.md#v12-的增量扩展)。已有卡池无须为此重新导入。结构和内容独立提交，后续内容预检失败时，已成功安装的扩展会保留。命令行 `--check` 只在临时副本上做这些操作，备份命令也不会升级源库。

## 验收和故障定位

| 观察结果 | 下一步 |
| --- | --- |
| `GET /api/health` 返回 200 | HTTP 服务已响应。继续检查 `GET /api/ready` |
| 就绪返回 503 | 查看私有服务日志。确认已显式发布卡池、存档绑定和素材清单一致。修复启动时缺失的素材后重新请求就绪检查 |
| 就绪返回 200 | 通过玩家实际使用的域名验证登录、刷新、查看概率、图鉴与素材。开包和领取会写入，先在演练副本测试 |
| 写入被拒绝或登录不持久 | 核对 `APP_ORIGIN`、HTTPS、代理、时间、Cookie 和当前账号。开发代理固定连接 3000 端口 |
| 动态只在刷新后更新 | 检查 SSE 响应、代理缓冲和空闲超时。核对只有一个运行中的游戏服务 |
| 卡面缺图 | 确认文件名、扩展名、字节摘要和读取权限。启动核对一次，读取时再次校验。就绪探针不会每次重读整套图片。卡池规则检查复用同一库状态下的结果。[其他连接提交](https://www.sqlite.org/pragma.html#pragma_data_version)或[服务进程写入](https://www.sqlite.org/lang_corefunc.html#total_changes)后，下一次探针重新校验 |
| 内存或磁盘不足 | 分开观察 V8 堆、进程常驻内存、数据库、WAL、素材与回执增长。已分解的实体保留短码，按累计抽卡量预估磁盘用量。预留一次完整备份和恢复的空间 |

启动日志记录提交、源包摘要、存档版本和游戏体系。对外探针只显示状态。升级前后记录这些版本值、快照指纹、备份位置、验收时间及结果，存放在自己的运维目录。

监听成功和此后每分钟输出一条 `usage` JSON。查看 `active`、`api`、`mediaWaiting`、`pinChecks`、`streams` 判断请求和连接压力，按 `rssBytes` 和 `walBytes` 观察内存与 WAL 大小。`throttled` 和 `overloaded` 是进程启动以来的 429 和 503 响应计数，包含就绪失败等非容量原因。出现 `configuration_error` 时核对所列配置名，出现 `request_error` 时用响应的 `X-Request-ID` 匹配日志。停机检查 `shutdown` 和 `closed`，遇到 `shutdown_timeout` 或 `fatal` 应排查后再开放入口。
