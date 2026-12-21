# 参与开发

最短的上手路径是按[首页](README.md)运行 `pnpm demo`，再用合成内容复现一个问题。只改文档也欢迎。安全问题请按[私密报告流程](SECURITY.md#报告问题)处理。

## 开发环境

使用 Git、Node.js 22.24+、24.24+ 或 26.15+ 和根目录 `package.json` 指定的 pnpm。所有命令从仓库根目录运行。下面在一个临时目录里导出《渡月》并启动热更新服务。终端关闭后请自行管理这个练习目录。

```sh
pnpm install --frozen-lockfile
lab="$(mktemp -d)"
export DATABASE_PATH="$lab/game.sqlite" AVATARS_DIR="$lab/avatars" MEMES_DIR="$lab/memes"
export NODE_ENV=development HOST=127.0.0.1 PORT=3000 APP_ORIGIN=http://127.0.0.1:5173
export TRUST_PROXY_IP=false
export GROUP_PASSCODE=''
pnpm demo:export --dir "$lab"
pnpm db:init
pnpm db:import --file "$lab/seed_bundle.json" --check
pnpm db:import --file "$lab/seed_bundle.json"
pnpm dev
```

打开 [Vite 页面](http://127.0.0.1:5173)，自行新建玩家。导出只含内容，带收藏的「测试」账号由 `pnpm demo` 单独创建。前端代理连接本机 3000 端口。修改环境变量后重启开发进程。生产构建或集成测试请在另一份检出中并行运行，避免两个构建同时写入同一份 `dist`。

## 在哪里改

- 先读[代码地图](docs/code-inventory.md)，再看[架构决策](docs/architecture-decisions.md)。共享契约、校验和游戏规则放在 `packages/shared`。写游戏状态时在服务端事务内校验库存、归属和重复请求，成功提交后再通知客户端。
- 开发页面时复用主题、输入与对话框的约定。常规文字与题材文案分开，数值和时间用格式化器。见[本地化](docs/localization.md)和[印刷与动效](docs/physical-prints.md)。
- 新增内容字段时更新共享校验、内容示例与[制作指南](pipeline/README.md)。确需新增表、列、索引或触发器时，按 [v12 的增量扩展](docs/database-schema.md#v12-的增量扩展)追加步骤，保留已发布的 SQL 和结构指纹。用合成存档验证空库、带进度的旧 v12、失败回滚和不支持的结构。
- 写回归测试时先证明它能重现问题。用可观察的界面状态或响应作为等待条件。需要检查过渡帧时采集动画中间值，并保留减少动态效果下的等价操作。

## 验证改动

```sh
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

`pnpm format` 会格式化受管文件，完成后检查差异。非浏览器测试包含存档、快照、回执、并发转移和文档示例。浏览器套件自建回环服务和临时合成库，先执行上面的构建。Linux 缺少系统依赖时，可按 Playwright 的安装提示为目标引擎安装依赖。

```sh
pnpm --filter @hifuu/server exec playwright install chromium firefox webkit
for engine in chromium firefox webkit; do
  HIFUU_BROWSER="$engine" pnpm --filter @hifuu/server test:browser || exit 1
done
```

浏览器用例失败时，GitHub Actions 的检查注释会显示用例名、文件位置和错误摘要。完整调用栈保留在对应任务的 `Browser tests` 日志中。测试动效时，尽量在状态改变时读取实际过渡。浏览器可能在弹窗关闭后才派发 `transitionrun`。

CI 的 Node.js 26 任务运行 `pnpm test:coverage`，把 Node 测试运行器的覆盖率表写入任务摘要，同时[打乱服务端测试顺序](https://nodejs.org/api/cli.html#--test-randomize)。本地使用支持的 Node.js 26 版本执行同一命令。共享层只统计图鉴合并与媒体规则，要求行覆盖率至少 95%、分支至少 90%。服务端统计入口、运行配置、诊断、中间件、认证、赠礼、库存、祈愿回信、存档扩展、备份、发布和媒体等[选定模块](apps/server/package.json)，要求行至少 90%、分支至少 80%。阈值按各组汇总。前端组件静态渲染测试随 `pnpm test` 执行，实际输入、布局和焦点交给浏览器套件验证。

复现服务端随机顺序失败时，使用日志中的种子替换下面的示例值。独立准备玩家、库存与奖励，修改公共快照后在测试清理阶段恢复。

```sh
(cd apps/server && node --import tsx --test --test-random-seed=20261217 test/*.test.ts)
```

同一台机器上，把启动或停止 Docker 网络的演练和浏览器回归分开运行。若脚本或样式下载失败，先看测试输出中的浏览器错误。曾在创建 Compose 网络时观测到 Chromium 的 `ERR_NETWORK_CHANGED`。页面留在重新加载提示上，此时等待后续控件或通知连接也会超时。

浏览器操作的[默认等待时间](apps/server/test/browser/fixture.ts)为生产版 8 秒、开发版 15 秒。套件另设 120 秒防止测试卡死。在 Node.js 22.24.0 上，[测试运行器](https://nodejs.org/download/release/latest-jod/docs/api/test.html)也会按整个测试文件计时。浏览器测试一次最多并行两个文件，减少多个浏览器争用 CI 运行器的 CPU。单条断言失败应先调查对应操作，不要据此调整网页的请求时限。

日常回归可以单独跑 `pnpm test:browser`，它会重建并使用 Chromium。排查开发态的 Strict Mode、Lit 或控件焦点问题时，可在上面构建后运行以下命令。

```sh
HIFUU_BROWSER_DEV=1 HIFUU_BROWSER=firefox pnpm --filter @hifuu/server exec tsx --test test/browser/form-fields.test.ts
```

人工看一遍窄屏与宽屏、键盘与触屏、深色与浅色、快速重复操作、断线重试和系统减少动态效果。应始终能看懂当前步骤，在不丢失已经提交的结果的前提下返回。涉及性能时给出数据规模、浏览器、硬件、冷启动和连续操作的分项结果，具体命令见[基准测试](docs/benchmarks.md)。

修改图片导入或渲染时，运行 `pnpm bench:media` 和 `pnpm bench:media --weak`，核对 100 个账号的并发读取、缓存响应、快速滚动和连续翻阅时的首张图片与原图补绘。测试图由[合成纹理生成器](apps/server/test/helpers/pictures.ts)在本地创建。

若改了库存、搜索、压缩、服务端调度或会话校验，先用 `pnpm bench:albums --varied --all-cards --search` 核对小批量读取、中途开包与个人检索。检查 `inFlight` 是否大于零。再按[压力场景](docs/benchmarks.md#如何复测)增加规模并保留原始计时。不要把大型压力试验和日常回归并行运行。

用 `pnpm bench:ledger` 核对多步操作。默认 8 人 300 步，在独立临时库中运行。使用 `pnpm bench:ledger --players=9 --steps=2000 --seed=410` 改变规模和抽样顺序。脚本接受 2 到 32 人、1 到 5,000 步，以及 32 位无符号整数种子。种子决定操作选择和卡池随机数，实体短码、请求 ID 和赠卡码仍由应用生成。失败时用输出中的种子、人数及原步数复测，检查最先不一致的实体、余额或回执。

用 `pnpm bench:scale --large --varied` 观察约 100 人同时在线、分批操作的情况。需要核对同时提交和多人争领时，加 `--stress`。用 `--xl` 替代 `--large` 可增加历史库存，在线人数保持不变。看 `byRoute` 定位耗时，再核对实体归属、扣费、回执、外键与完整性。`pagesMiB` 只计算主库逻辑页面，准备本地空间时还要考虑 WAL、素材和备份。计时用来比较同一环境下的变更。优先保证状态可靠、数据能恢复、常用交互连续和实现易于维护。

成员代号工具仅用 Python 标准库。修改图标子集另需 HarfBuzz 的 `hb-shape` 与项目指定的 Python 包。以下命令使用仓库外的虚拟环境。

```sh
python3 -B -m unittest discover -s pipeline
tools="$(mktemp -d)"
python3 -m venv "$tools"
. "$tools/bin/activate"
python -m pip install -r apps/web/scripts/requirements-icons.txt 'ruff==0.17.0'
ruff check pipeline apps/web/scripts
ruff format --check pipeline apps/web/scripts
pnpm --filter @hifuu/web icons:check
```

新增图标时先登记共享名称，再运行 `pnpm --filter @hifuu/web icons:subset` 更新子集，运行 `pnpm --filter @hifuu/web icons:check`。复查许可证和字形后，用 `sha256sum apps/web/src/assets/material-symbols-rounded-subset.woff2` 更新[发布检查器](scripts/check-source.mjs)中的摘要。更新依赖时使用锁文件，复核新增安装脚本、许可证与生产产物。完整矩阵见 [CI 配置](.github/workflows/ci.yml)。

### 升级 Drizzle 或 TypeScript 时复查声明

`pnpm typecheck` 直接检查共享源码与测试。服务端先按生产使用的 NodeNext 规则检查源码，再检查需要浏览器类型的测试。两次检查都从共享源码解析依赖，适用于没有 `dist` 的新检出。

三个工作区都启用严格类型检查。只有[服务端](apps/server/tsconfig.json)保留 [`skipLibCheck`](https://www.typescriptlang.org/tsconfig/skipLibCheck.html)。Drizzle 0.45.4 的声明涉及未安装的数据库驱动，SQLite 查询类型本身也有声明错误。该选项会略过所有声明文件内部的一致性检查，源码对这些类型的使用仍受检查。以下两条诊断命令在当前锁定版本中会报错。更新依赖并构建后分别复查测试与生产配置。两项都通过时移除该选项。

```sh
pnpm --filter @hifuu/server exec tsc -p tsconfig.check.json --skipLibCheck false
pnpm --filter @hifuu/server exec tsc -p tsconfig.json --noEmit --skipLibCheck false
```

## 提交前

1. 保持提交主题集中，说明玩家可感知的变化、触发条件、验证范围和存档影响。新增操作同时更新对应说明。涉及开源打包时对照[发布清单](docs/release.md)。
2. 只提交可以公开分发的材料。截图、日志和复现数据均来自合成库。请逐项检查 `git diff --cached` 和新增文件，排除账号标识、真实对话、内网地址、邀请链接、会话、密钥、个人素材和数据库。
3. 确认有权按 [Apache License 2.0](LICENSE) 提交原创代码。第三方文件保留原有署名和许可，将来源与适用条件列在变更说明中。
