# 开源发布清单

建议把**审阅过的源码包**作为公开入口。自托管镜像包含原生库和基础系统，维护者可在自己的环境中从同一提交构建。下面的命令只在本机生成文件和镜像，不推送仓库、容器或发布页面。

## 公开范围

1. 核对 [README](../README.md)、[贡献流程](../CONTRIBUTING.md)、[安全说明](../SECURITY.md)、[许可](../LICENSE)、[NOTICE](../NOTICE) 和当前[验证记录](checkpoint.md)。所有演示素材、截图、测试和日志都使用可公开的合成内容。
2. 检查工作区、暂存区和目标提交。成员映射、聊天底稿、内容快照、配置、备份、数据库和个人图片不入库。执行 `git status --short`、`git diff --cached`、`git ls-tree -r --name-only HEAD`。仔细审阅新增文件及脚本输出。提交准备公开的版本。
3. 若还要公开 Git 仓库，另行检查所有准备公开的分支、标签、历史内容、提交者姓名与邮箱、远程地址、LFS 和托管平台附件。当前树通过检查不能证明历史可公开。可以从审过的源码包单独创建公开仓库，保留许可、署名、来源和必要的修改声明。
4. 开启私密安全报告渠道，确认 Issue 和 PR 模板可用。工作流只需只读代码权限。第三方 Action 固定到完整提交，更新时复核上游来源。将权限绑定在真正需要的作业上，见 [GitHub Actions 安全使用指南](https://docs.github.com/en/actions/reference/security/secure-use)。

## 源码包

在具有 Git 元数据的干净检出中运行。需要 Bash、GNU coreutils、tar、gzip、Node.js、pnpm 与 Git。发布目录必须在仓库之外。

```sh
pnpm install --frozen-lockfile
pnpm audit
pnpm typecheck
pnpm lint
pnpm test
pnpm build
export HIFUU_OUTPUT_DIR="$HOME/hifuu-backup/releases"
pnpm release:source
```

按[贡献指南](../CONTRIBUTING.md#验证改动)补跑浏览器及变更相关的测试。最后一条命令独立打包，**不会代跑测试**。脚本从当前提交执行 `git archive`，生成含 12 位提交前缀的 `.tar.gz`、`SHA256SUMS` 和带摘要前缀的目录。未跟踪文件与 Git 历史不在压缩包中。已跟踪修改会阻止打包。

[检查器](../scripts/check-source.mjs)对实际解包结果检查路径、类型、大小、UTF-8 编码和部分私有内容标记。只有演示截图和裁剪后的图标字体允许作为二进制文件进入源码包，逐个比对审阅时记录的 SHA-256。配置样例中的群暗号必须留空。检查器也会拒绝单独成行的非空赋值，包括已注释和之后被覆盖的赋值。不要从旧示例复制暗号，曾使用过示例值的部署应在对外开放前更换。新增需要分发的文件类型时，先说明用途并更新检查器和对应测试。不要整体放开资源目录。检查器无法判断自然语言和图片是否来自真实成员。

发布前进入脚本打印的目录，核对 `sha256sum -c SHA256SUMS` 和 `tar -tzf hifuu-cards-*.tar.gz`。在新目录解开、冻结安装、构建和试玩。单独可信地提供校验值或签名。同目录的摘要可以检测损坏，无法独立证明发布者身份。

## 本地部署包

在上述环境上再准备支持 [`--no-cache-filter`](https://docs.docker.com/build/cache/invalidation/#run-instructions) 的 Docker BuildKit、Compose v2 或更新版、zstd 和 curl。当前构建目标为 Linux amd64。每次发布需要网络访问 Debian 软件源和依赖审计服务。若已有同名镜像，选择新标签避免覆盖本地引用。

```sh
export HIFUU_OUTPUT_DIR="$HOME/hifuu-backup/releases"
export IMAGE_TAG="hifuu-cards:$(git rev-parse --short=12 HEAD)"
pnpm docker:build
release_dir="$HIFUU_OUTPUT_DIR/hifuu-cards-$(git rev-parse HEAD | cut -c1-12)-$(docker image inspect "$IMAGE_TAG" --format '{{.Id}}' | cut -c8-19)"
HIFUU_IMAGE="$IMAGE_TAG" bash apps/server/test/release/compose.sh "$release_dir"
```

构建脚本检查源码包，重新安装和测试，从白名单上下文构建，保存并载入归档。在无网络的容器内验证发布标识、非特权身份、静态文件、素材、就绪、旧版拒绝、玩家数据与两次备份恢复，然后设置本地标签。Compose 演练用部署包里的配置文件、临时目录、短期端口和合成内容检查默认挂载。省略目录参数可检查源码中的 Compose 文件和显式挂载路径。镜像的输入与权限边界参考 [Docker 构建实践](https://docs.docker.com/build/building/best-practices/)。

[运行系统和 Node 工具链](../deploy/Dockerfile)分别固定基础镜像摘要。每次发布跳过系统层缓存，用 [Debian 签名软件源](https://www.debian.org/security/) 取得可用更新。索引下载失败会中止构建。构建和运行使用同一批系统库，运行镜像只从工具链复制 Node 可执行文件及其许可证。还需定期检查和更新两份基础镜像的摘要。`pnpm audit` 不覆盖系统软件、Node 本身和所有原生库。还要单独核对构建工具的安全修复，例如 [pnpm 12.27](https://github.com/pnpm/pnpm/releases/tag/v12.27.0) 和 [12.28](https://github.com/pnpm/pnpm/releases/tag/v12.28.0)。

部署包中的 `debian-packages.tsv` 从实际镜像导出，记录 Debian 二进制包、架构、对应源码包和版本。它和应用的许可证清单一起供复核。软件源随时间更新，同一提交的两次构建可能得到不同的镜像。回滚请保留当时验收的部署包与存档。

部署包另含 `hifuu-cards-linux-amd64.tar.zst`、`image.manifest`、Compose 文件、配置样例、许可和 NOTICE。以下命令适用于已确认可信的部署包，在该目录内运行。`image.manifest` 三行依次是提交号、源码压缩包 SHA-256 和 Docker 镜像 ID。使用全新的本地标签或记录被替换的旧镜像。

```sh
set -euo pipefail
sha256sum -c SHA256SUMS
mapfile -t manifest < image.manifest
test "$(sha256sum < "hifuu-cards-${manifest[0]:0:12}.tar.gz" | cut -d' ' -f1)" = "${manifest[1]}"
zstd -dc hifuu-cards-linux-amd64.tar.zst | docker load
test "$(docker image inspect "${manifest[2]}" --format '{{.Id}}')" = "${manifest[2]}"
docker tag "${manifest[2]}" hifuu-cards:prod
```

接下来按[运行手册](deployment.md#使用-docker-compose)配置新数据目录。只拿到源码 tar 包、没有 Git 历史时，可以直接走[源码运行](deployment.md#从源码运行)。

## 授权与第三方文件

- 本项目原创代码采用 [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0)。保留版权声明、许可证和适用的 NOTICE，分发修改版时标明改动。名称、原作元素、示例以外的导入数据和第三方素材各有独立权利归属。核对[东方 Project 二次创作指南](https://touhou-project.news/guideline/)以及具体作者的授权范围。
- 仓库内的 [Material Symbols](https://developers.google.com/fonts/docs/material_symbols) 是经过裁剪的字体。变更过程列在 NOTICE。页面字体由 Fontsource 包提供，许可与署名随产物保留，参见 [SIL Open Font License](https://openfontlicense.org/open-font-license-official-text/)。
- [生成脚本](../scripts/notices.mjs)对照生产依赖和 [Vite 打包清单](https://vite.dev/config/build-options.html#build-license)，写出 `apps/web/dist/licenses.txt` 与 `apps/server/dist/licenses.txt`。浏览器可访问 `/licenses.txt`。更新依赖后逐项复核许可文本、包内二次打包代码和原生组件。
- 公开再分发**二进制镜像**前，另核对基础系统、Node.js、SQLite、Sharp 和 [预编译 libvips 及其依赖](https://github.com/lovell/sharp-libvips/blob/v1.3.5/THIRD-PARTY-NOTICES.md)。按实际版本准备适用的通知、对应源代码及重新链接所需材料。自动生成的应用清单只覆盖项目构建识别到的依赖，不能替代整镜像的授权复核。

保留私有发布记录，列出提交号、测试环境、失败与复测结果、源包摘要、镜像 ID、运行配置的版本以及回滚方式。公开说明只放审过的部分。
