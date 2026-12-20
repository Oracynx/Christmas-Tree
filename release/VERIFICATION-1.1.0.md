# Christmas Tree 1.1.0 · 发布与验证记录（VERIFICATION）

> 本文件是发布负责人（release teammate）对最终 Linux 一键安装包的验证摘要与证据索引，并在最后一次 README 措辞修订后由 lead 更新了最终包哈希。
> 它不随压缩包分发；证据日志保留在 `release/evidence/`。构建细节与自动验证输出见 `release/BUILD-REPORT.md`、`release/verify.log`、`release/build.log`。
>
> **最终包版本说明**：WSL 端到端验证在 13:37 构建（SHA `2a1453…`）与 13:39 重打包（SHA `0f5603…`）上完成；13:41 的最终重打包仅修改了 `README.md` 中一处「release/ 是否 gitignore」的说明文字，`install.sh`、`apps/*/dist`、`packages/*/dist`、`node_modules` 与其它文档均未变化；最终包已重新通过 §2.1 的完整离线启动/归档验证与 §2.3 归档校验。

## 1. 最终交付物

| 项目 | 值 |
| --- | --- |
| 发布包 | `release/christmas-tree-1.1.0-linux.tar.gz` |
| 大小 | **17,910,918 bytes ≈ 17.08 MB**（解压后约 20.9 MB） |
| SHA-256 | `ef50a19f583f5301fda9c5ca434ebc3a991cdd3aae1ccadb20c72d09eef77620` |
| 校验文件 | `release/christmas-tree-1.1.0-linux.tar.gz.sha256`、`release/SHA256SUMS` |
| 包内顶层目录 | `christmas-tree-1.1.0/`（唯一顶层目录；归档 984 条 = 808 文件 + 176 目录） |
| 构建时间 | 2026-12-15 13:41（Asia/Shanghai）；构建机 Windows x64 + Node 24.14.0 + npm 11.9.0 |
| 构建命令 | `node scripts/build-release.mjs --skip-build`（dist 复用 13:31 web / 13:36 server；已校验源码不新于 dist） |
| 复现命令 | `node scripts/build-release.mjs`（完整构建 + 打包 + 解压离线验证）或 `npm run release` |

校验方式：

```bash
cd release
sha256sum -c christmas-tree-1.1.0-linux.tar.gz.sha256
# 或 shasum -a 256 -c ...
```

### 1.1 包内容决定

- **包含**：`install.sh`（与 `deploy/linux/install.sh` 字节一致、归档内 0755）、`apps/web/dist`、`apps/server/dist`、`packages/core/dist`、生产依赖 `node_modules`（express/compression/dotenv 闭包 + `@gift-tree/core` 真实目录；纯 JS；无需 npm install）、`scripts/start.mjs`/`setup.mjs`、`package.json`/`package-lock.json`（版本对齐 1.1.0）、`.env.example`、`.nvmrc`、`README.md`、`docs/` 全部 Markdown（7 篇，含 `CF_WORKER.md`、`DEPLOYMENT.md`、`TESTING.md`）、`docs/screenshots/` **全部 19 张 PNG（15,201,700 bytes ≈ 15.2 MB / 14.5 MiB）**、`docs/samples/sample-wishes-book.pdf`（870,511 bytes ≈ 0.87 MB）、`deploy/` 模板（systemd / Nginx / Nginx HTTP-only / Caddy）、`licenses/`（Noto Serif SC OFL + 第三方依赖清单）、`BUILD-INFO.json`。
- **不包含**：`apps/*/src`、`packages/*/src`、`tests/`、`design/`、`apps/worker/`、`wrangler.jsonc`、`docs/screenshots` 之外的 design 源文件、`playwright-report/`、`test-results/`、`release/`、`.env`、`data/`、`Dockerfile`/`docker-compose.yml`/`.dockerignore`（已按要求删除）、开发依赖与构建工具、源映射与 `__tests__`、`node_modules/.bin`。
- **为什么包含全量截图与示例 PDF**：README 内嵌 11 张截图、`docs/TESTING.md` 引用截图与示例 PDF。为保持包内 README/docs 链接完整，选择**全量打入**（19 张 PNG + 1 个 PDF 约 16.1 MB），而不是裁剪；这是包体积从约 1.6 MB 增至 17.08 MB 的唯一原因。包内 README/docs 的 46 个本地链接已在解压验证中逐条校验可解析；README 中指向 `release/` 的 1 个「交付目录」链接在包内不适用（压缩包本身即交付物），已在报告中说明。
- **Worker 源码不打包**：`docs/CF_WORKER.md` 随包，方便阅读 CF 部署说明；CF 部署从 GitHub 仓库导入（需要 `apps/worker/`、`wrangler.jsonc` 等，见文档）。

## 2. 已验证项

### 2.1 构建机（Windows + Node 24.14.0）— 最终包真实解压离线启动

`release/verify.log` 记录了完整输出。步骤：把最终 `.tar.gz` 用系统 `tar` 解压到 `release/.staging/verify`，**不执行 `npm install`、不联网**，直接用系统 Node 运行 `node scripts/start.mjs`（临时 `DATA_DIR`、随机空闲端口），然后：

| 检查 | 结果 |
| --- | --- |
| 归档单一顶层目录 / 无禁止内容 / 27 项必备文件 / install.sh 0755 / 984 条 | ✓ 全部通过 |
| README/docs 本地链接（46 个；screenshots/samples/CF_WORKER） | ✓ 全部可解析（`release/` 交付目录链接 1 个跳过） |
| 解压后的包可独立启动（未联网、未 npm install） | ✓ 健康检查通过 |
| `GET /api/health` | ✓ HTTP 200, `ok=true` |
| `GET /`（SPA 首页）、首页引用的 JS 资源（`/assets/index-t1xatxWS.js`）、`GET /admin` | ✓ 200 / 456,447 bytes JS / 200 |
| `POST /api/auth/login`（管理员） | ✓ 200，`user=admin/admin`，Set-Cookie 已设置，返回 `recoveryCode` |
| `GET /api/auth/me`（带 Cookie） | ✓ 200，admin；`recoveryCode` 与登录响应一致 |
| 身份确认码管理端：`GET /api/admin/users` 显示 + 按确认码搜索 | ✓ 用户列表含 admin 的 `recoveryCode`（格式 `XXXX-XXXX-XXXX-XXXX`），与登录响应一致；按确认码（去连字符）搜索命中 |
| SQLite 落盘（首次启动初始化管理员） | ✓ 临时 `DATA_DIR/tree.sqlite` 非空（见 verify.log） |
| `bash -n deploy/linux/install.sh`（Git Bash + WSL 均通过） | ✓；根目录 `install.sh` 与 `deploy/linux/install.sh` 字节一致 |

> 说明：`release/.staging`、`.deps`、`.verify` 为临时目录，构建成功后已清理；最终 `release/` 只剩交付物、报告、日志与 `evidence/`。

### 2.2 WSL2 Arch Linux（真实 Linux 内核 + systemd）— 端到端安装验证

环境：WSL2 Arch Linux，内核 `6.6.87.2-microsoft-standard-WSL2`，systemd 为 PID 1；`--install-node` 自动安装 Node **24.24.0**（官方 Linux x64 二进制，SHA-256 校验通过）。WSL 测试运行于 13:37 构建（SHA `2a1453…`）；此后最终重打包仅更新了 `README.md`、`docs/TESTING.md`、`docs/DEPLOYMENT.md`、`.nvmrc` 等文档/元数据，`install.sh`、`apps/*/dist`、`node_modules` 未变化；最终包已重新通过 §2.1 的完整离线启动验证与 §2.3 的归档校验。

| # | 测试 | 结果 | 证据日志（`release/evidence/`） |
| --- | --- | --- | --- |
| 1 | `--install-node` 首次 systemd 安装：下载/校验 Node 24、专用用户 `christmas-tree`、`.env`/随机密码、权限（600/700）、单元生成/启动、健康检查、登录、备份 | ✓ 通过（安装退出 0；SHA-256 校验通过；备份 600 + SQLite 格式） | `wsl-01-fresh-install-systemd-install-node.log` |
| 2 | 最终包覆盖升级（systemd）+ systemd 安装校验 | ✓ **34/34**（active/enabled、User/Group/WorkingDirectory/UMask/MemoryMax/ExecStart、进程用户、权限、健康检查、首页/静态 JS、/admin、登录/会话、备份与权限） | `wsl-04-final-upgrade-install.log`、`wsl-05-final-verify-systemd.log` |
| 3 | 幂等重跑（已有 `.env`/`data`） | ✓ **18/18**（`.env` 哈希不变、`data` 保留、忽略 `--port`/`--admin-password`、不重复打印密码、PID 变化并重启、原密码仍可登录、19999 未监听） | `wsl-06-final-rerun.log` |
| 4 | `--dir` 安全保护 | ✓ **7/7 拒绝**：`/etc`、`/opt`、`/usr/local`、`/home/wangh`、`/root/tree`、非空无标记 `/opt/not-a-tree`、systemd 下 `/tmp/ct-sys`；`/opt/not-a-tree/keep.txt` 未被删、`/etc` 未被改 | `wsl-07-dir-safety.log` |
| 5 | `reset-admin --password-stdin` | ✓ **10/10**（旧密码 401、新密码 200、`role=admin`、确认码仍在、`.env` 中 `ADMIN_PASSWORD` 不随重置改写、服务 active） | `wsl-08-reset-admin.log` |
| 6 | `--domain` 模式（`/opt/christmas-tree-domain`，端口 18788） | ✓ **27/27**（`.env`：`HOST=127.0.0.1`、`PUBLIC_BASE_URL=https://tree.example.test`、`COOKIE_SECURE=true`、`TRUST_PROXY=1`；仅监听 `127.0.0.1:18788`；首页 meta 使用 https 域名；Origin=https 域名登录 200；`Set-Cookie` 带 `Secure`+`HttpOnly`；携带会话 Cookie `/api/auth/me` 为 admin 且含确认码；日志含反代下一步提示） | `wsl-09-domain-systemd.log` |
| 7 | `--no-systemd` 非 root（用户 wangh，`/tmp/ct-nohup`，端口 18887） | ✓ **34/34**（nohup 启动、PID 存活、日志、`.env` 600 / `data` 700 / SQLite 600 / `run` 700、健康检查、首页、静态 JS、/admin、管理员登录、确认码格式） | `wsl-10-nohup-migration.log` |
| 8 | 身份确认码旧库迁移（同 #7 环境：注册 `miguser` 后删除 `recovery_code` 列与唯一索引模拟旧库 → 重跑保留 `.env`/`data` 并启动） | ✓ 自动回填 2 个账号确认码、重建唯一索引、两码互不相同、管理端用户列表可见、两账号均可登录、`/api/auth/me` 返回确认码；SQLite 校验 `column=true rows=2 nonNull=2 distinct=2 index=true` | `wsl-10-nohup-migration.log`、`ct-nohup-install.log`、`ct-nohup-migrate.log` |
| 9 | WSL 重启后服务自启（`After=network.target`） | ✓ 重启后 `active`、`/api/health` 正常（原 `network-online.target` 在 WSL 下会被 `systemd-networkd-wait-online` 长时间阻塞，已修复） | `wsl-04-08-systemd-suite.log` 及过程记录 |
| 10 | 归档独立校验（WSL，无 Node） | ✓ `sha256sum -c` 通过；984 条/单一顶层；19 张 PNG、samples、CF_WORKER、7 篇 docs、`.nvmrc`；无禁止内容；install.sh 0755 | `artifact-check.log` |
| 11 | WSL 环境清理 | ✓ 服务/单元/用户/安装目录/nohup 目录/`--install-node` 安装的 Node/npm 缓存全部移除；`service inactive`、用户不存在、`/opt` 为空、`node` 不存在 | `wsl-11-cleanup.log` |

补充：`wsl-10-nohup-migration.log` 中的迁移验证先删除 `recovery_code` 列与 `idx_users_recovery_code`，再让服务重新启动；服务端 `openDatabase()` 的 `migrateRecoveryCodes()` 自动 `ALTER TABLE ADD COLUMN`、为 2 个账号回填唯一码并重建部分唯一索引，整个过程无需人工操作。

## 3. 未验证 / 已知限制（如实标注）

- **Nginx / Caddy 实际运行与 TLS 证书签发未验证**：本机无 Nginx/Caddy、无公网域名；`deploy/nginx.conf.example`、`deploy/nginx.http-only.conf.example`、`deploy/Caddyfile.example` 为人工审查的示例配置，未执行 `nginx -t` / `caddy validate` 或真实 Let's Encrypt 签发。上线前请在目标机验证 HTTPS、`Secure` Cookie、`X-Forwarded-*` 与 `TRUST_PROXY`。
- **Ubuntu/Debian 实机未验证**：安装脚本不依赖发行版包管理器（`--install-node` 使用官方二进制，已在 WSL Arch 验证）；但不同发行版的 `useradd`/`nologin`/`systemctl` 行为细节、NodeSource/apt 手动流程未逐项实跑。建议先在测试机跑一遍（含 `--install-node` 或手动 Node 24）。
- **非 x86_64 架构未验证**：脚本已映射 `x64/arm64/armv7l/ppc64le/s390x` 并校验 `SHASUMS256`，但仅在 x64 上实际下载安装。
- **公网域名 / 云防火墙 / 真实 TLS 终止 / 微信内置浏览器 / iOS Safari 真机**未验证；README/TESTING 中已说明。
- **旧版 Docker 部署迁移**仅提供文档步骤，未实际演练；Docker 交付已移除。
- **Cloudflare Workers 版**由 `docs/CF_WORKER.md` 与 worker 测试（638 断言）覆盖，不在 Linux 包验证范围；Linux 包不含 Worker 源码；两者数据/密码哈希不互通。
- **单实例限制**：SQLite + 进程内限流；不支持多实例水平扩展。
- **WSL 测试的清理**：验证结束后 WSL 中临时服务/用户/目录/Node 已清理（证据日志保留在仓库）；如需复跑，可重新 `--install-node`（约 30–60 秒下载）。
- 安全/合规：本地内容过滤不是完整审核服务；公开运营前请按 `docs/DEPLOYMENT.md` §15 完成 ICP/公安备案、隐私政策/用户协议与合规内容安全评估。

## 4. 证据索引（`release/evidence/`）

| 文件 | 内容 |
| --- | --- |
| `wsl-01-fresh-install-systemd-install-node.log` | 首次 systemd 安装 + `--install-node`（Node 24.24.0 下载/SHA 校验/安装） |
| `wsl-04-final-upgrade-install.log` | 最终包覆盖升级安装输出（保留 `.env`/`data`） |
| `wsl-05-final-verify-systemd.log` | systemd 安装验证 34/34 |
| `wsl-06-final-rerun.log` | 幂等重跑 18/18 |
| `wsl-07-dir-safety.log` | `--dir` 安全保护 7/7 |
| `wsl-08-reset-admin.log` | `reset-admin --password-stdin` 10/10 |
| `wsl-09-domain-systemd.log` | `--domain` 模式 27/27 |
| `wsl-10-nohup-migration.log` | 非 root nohup 18887 + 确认码旧库迁移 34/34 |
| `ct-nohup-install.log` / `ct-nohup-migrate.log` | nohup 安装与迁移重跑的原始安装输出 |
| `artifact-check.log` | 最终归档独立校验（SHA、条目、docs 内容、禁止项、可执行位、无 staging） |
| `wsl-11-cleanup.log` | WSL 清理后状态 |
| `wsl-*.sh`、`verify-artifact-wsl.sh` | 可复跑的验证脚本（`wsl-final-runner.sh` 为总入口；测试用的临时路径/密码仅用于验证） |
| `release/verify.log`、`release/BUILD-REPORT.md`、`release/build.log` | 最终构建机自动验证输出、构建报告与日志（均由脚本按最终包重新生成） |

> 复跑 WSL 端到端验证（会创建临时 systemd 服务/用户/Node 并清理）：`wsl -d <发行版> -u root -- bash release/evidence/wsl-final-runner.sh`，完成后执行 `wsl-cleanup-runner.sh`。
