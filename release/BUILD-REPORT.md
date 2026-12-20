# Christmas Tree 发布构建报告

- 版本：**1.1.1**
- 生成时间（UTC）：2026-12-15T15:30:00.925Z
- 构建机：win32-x64 · Node v24.21.0 · npm 11.9.0
- 构建命令：`node scripts/build-release.mjs --skip-build`
- 产物目录：`release/`

## 1. 产物

| 文件 | 大小 | SHA-256 |
| --- | --- | --- |
| `christmas-tree-1.1.1-linux.tar.gz` | 17.11 MB（17940069 bytes） | `3adc084318a94ecac7e1c011b6f93e2fe431b9d5c1345a03bbd18e5505b46bbd` |

- 校验文件：`christmas-tree-1.1.1-linux.tar.gz.sha256`、`SHA256SUMS`
- 包内顶层目录：`christmas-tree-1.1.1/`
- 归档条目：988 条（812 文件 + 176 目录，含顶层根目录）；解压后约 20.96 MB（21983112 bytes）；tar 原始 21.69 MB，gzip 后 17.11 MB
- 包内文件概览：812 个文件 / 175 个目录（不含顶层根目录）

校验（在解压目录中执行）：

```bash
sha256sum -c christmas-tree-1.1.1-linux.tar.gz.sha256
```

## 2. 包内容

顶层内容：`.env.example`、`.nvmrc`、`BUILD-INFO.json`、`CHANGELOG.md`、`README.md`、`apps`、`deploy`、`docs`、`install.sh`、`licenses`、`node_modules`、`package-lock.json`、`package.json`、`packages`、`scripts`

- `install.sh`（包根目录）与 `deploy/linux/install.sh`：Linux 一键安装脚本（内容一致；归档内权限 0755）。
- `apps/web/dist/`：预构建前端（含 assets、字体与 `assets/fonts/OFL.txt`）；`apps/server/dist/`：服务端 JS；`packages/core/dist/`：共享核心 JS（含 d.ts）。
- `node_modules/`：仅生产运行依赖（express、compression、dotenv 及其传递依赖），已随包分发；`@gift-tree/core` 以真实目录复制，无需 workspace 链接或 npm install。
- `scripts/start.mjs`、`scripts/setup.mjs`、`package.json`、`package-lock.json`（版本已对齐）、`.env.example`、`README.md`、`docs/`（全部 Markdown、`docs/screenshots/` 全量截图、`docs/samples/sample-wishes-book.pdf`、`docs/CF_WORKER.md`）、`deploy/`（systemd / Nginx / Caddy 示例）、`licenses/`、`BUILD-INFO.json`。

**关于 README 内嵌截图 / 示例 PDF 的决策**：为保持包内 `README.md` 与 `docs/*.md` 的所有本地图片/示例链接可用，发布包**完整包含** `docs/screenshots/`（19 张 PNG、约 14.51 MB）与 `docs/samples/sample-wishes-book.pdf`（约 849.4 KB），而不是省略或只挑部分；这是包体积增大的主要原因（解压后总计约 20.96 MB，其中截图/示例 PDF 占约 15.34 MB；PNG/PDF 本身已压缩，gzip 后仍约 17MB）。`README.md` 中指向 `release/` 的链接是「交付目录」说明，压缩包内不含 `release/` 目录（压缩包本身即交付物）；其余 `docs/...` 本地链接均已在解压验证中逐条校验存在。

**已排除**：`apps/*/src`、`packages/*/src`、`tests/`、`design/`、`apps/worker/` 与 `wrangler.jsonc`（Cloudflare Worker 源码，Linux 包不需要；CF 部署见 `docs/CF_WORKER.md`）、`playwright-report/`、`test-results/`、`release/`、`.env`、`data/`、`Dockerfile`/`docker-compose.yml`/`.dockerignore`（已删除）、开发依赖与构建工具、源映射与 `__tests__` 产物、`node_modules/.bin`。

## 3. 生产依赖

- 来源：npm ci (https://registry.npmmirror.com)
- 方式：在 `release/.deps` 临时 staging 中，仅保留 `apps/server` + `packages/core` 两个 workspace 后执行 `npm ci --omit=dev --ignore-scripts`；**未执行 `npm prune`，未改动工作区 `node_modules`**。
- 前端不使用 `node_modules` 运行（Vite 已将 React 等打包进 `apps/web/dist`）；`apps/web` 的生产依赖不会进入发布包。

## 4. 构建产物新鲜度

| 部分 | 源码最新 | dist 最新 | 状态 |
| --- | --- | --- | --- |
| apps/web | 2026-12-15T15:13:43.899Z（apps/web/package.json） | 2026-12-15T15:15:55.033Z | ✓ 不新于 dist |
| apps/server | 2026-12-15T15:11:34.946Z（apps\server\src\app.ts） | 2026-12-15T15:15:57.728Z | ✓ 不新于 dist |
| packages/core | 2026-12-15T15:10:54.332Z（packages\core\src\constants.ts） | 2026-12-15T15:14:01.745Z | ✓ 不新于 dist |

## 5. 自动化验证

验证方式：把最终 `.tar.gz` 用系统 `tar` **解压到临时目录**，在**不执行 `npm install`、不访问网络**的情况下，直接使用构建机 Node 运行 `node scripts/start.mjs`（临时 `DATA_DIR` 与随机空闲端口），然后请求 /api/health、首页、静态 JS、/admin、管理员登录与 /api/auth/me，并确认 SQLite 落盘。

归档检查：

| 检查项 | 结果 | 详情 |
| --- | --- | --- |
| 归档仅含单一顶层目录 | ✓ 通过 | christmas-tree-1.1.1 |
| 归档无禁止内容（.env/data/tests/design/release/src/Docker 等） | ✓ 通过 | 无 |
| 归档必备文件齐全 | ✓ 通过 | 30 项 |
| install.sh 在归档内具备可执行位（0755） | ✓ 通过 | install.sh + deploy/linux/install.sh |
| 归档条目数 | ✓ 通过 | 988 条 |
| README/docs 本地链接在包内可解析（截图/示例 PDF/文档） | ✓ 通过 | 52 个本地链接全部可解析；跳过 2 个交付目录链接（release/） |

解压启动检查：

| 检查项 | 结果 | 详情 |
| --- | --- | --- |
| 解压后的包可独立启动（未联网、未 npm install） | ✓ 通过 | 服务已监听并通过健康检查 |
| GET /api/health | ✓ 通过 | HTTP 200, ok=true, now=2026-12-15T15:29:59.992Z |
| GET / 返回 SPA 首页 | ✓ 通过 | HTTP 200, 1933 bytes, content-type=text/html |
| GET 首页引用的静态 JS 资源 | ✓ 通过 | /assets/index-CN2htwAQ.js → HTTP 200, 457243 bytes, text/javascript |
| GET /admin 返回管理后台 SPA 页面 | ✓ 通过 | HTTP 200, 1845 bytes |
| POST /api/auth/login（管理员登录） | ✓ 通过 | HTTP 200, user=admin/admin, Set-Cookie 已设置, recoveryCode=88Q3-PRLV-QPZK-8YTJ |
| GET /api/auth/me（带会话 Cookie） | ✓ 通过 | HTTP 200, user=admin/admin, recoveryCode 一致 |
| 身份确认码：管理端 /api/admin/users 显示 + 按确认码搜索 | ✓ 通过 | admin.recoveryCode=88Q3-PRLV-QPZK-8YTJ；用户列表与登录响应一致；按确认码搜索命中 |
| SQLite 数据落盘（首次启动已初始化管理员） | ✓ 通过 | C:\Users\wangh\OneDrive\Documents\deepseek-harness\gift-tree\release\.staging\verify\runtime-data\tree.sqlite（4096 bytes） |

- README / docs 本地链接校验：✓ 52 个链接全部可解析
  - 说明：README.md → release/christmas-tree-1.1.1-linux.tar.gz（交付目录链接，压缩包内不适用）；README.md → release/christmas-tree-1.1.1-upgrade-from-1.1.0.tar.gz（交付目录链接，压缩包内不适用）
- 包内 `docs/screenshots/`、`docs/samples/sample-wishes-book.pdf`、`docs/CF_WORKER.md`：已全部包含。
详细日志：`release/verify.log`（含服务端启动输出）。

## 6. 已验证与未验证

**本次在构建机（Windows + 系统 Node）已验证**

- 生产构建（core → web → server）与产物完整性；
- 发布包结构、单一顶层目录、必需文件、禁止内容排除、`install.sh` 归档可执行位；
- 解压后的发布包离线直接启动（无需 npm install/联网）：`/api/health`、首页、静态资源、`/admin`、管理员登录、`/api/auth/me`（含身份确认码一致性）、管理端 `/api/admin/users` 显示身份确认码并按确认码搜索、SQLite 落盘；
- 包内 `docs/screenshots/`、`docs/samples/sample-wishes-book.pdf`、`docs/CF_WORKER.md` 与 README/docs 本地链接校验；
- `install.sh` 语法（构建机有 bash 时通过 `bash -n`；见构建日志）与根目录/`deploy/linux` 一致性。

**未在 Windows 构建机验证（需 Linux 环境）**

- `install.sh` 在真实 Linux 上的 systemd 安装、专用用户、`--install-node`、nohup 降级、幂等重跑、`--domain` 配置等端到端行为；
- Nginx / Caddy 真实反向代理与证书签发、真实域名 HTTPS、微信内置浏览器；
- Ubuntu/Debian 与其它发行版差异、非 x86_64 架构（arm64 等）二进制安装。

> 说明：Linux 端到端验证记录（WSL Arch Linux，含 systemd 与 `--install-node`）见 `release/VERIFICATION.md`（若存在）；该文件由发布负责人补充，不随本报告自动生成。

## 7. 复现

```bash
npm ci
node scripts/build-release.mjs            # 默认构建 + 打包 + 解压启动验证
sha256sum -c release/christmas-tree-1.1.1-linux.tar.gz.sha256
```

可选参数：`--skip-build`、`--no-verify`、`--keep-staging`、`--version`、`--registry`、`--out-dir`。

构建/验证日志：`release/build.log`、`release/verify.log`。
