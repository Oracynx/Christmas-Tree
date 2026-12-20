# Christmas Tree 1.1.1 · 发布与验证记录（VERIFICATION）

> 本文件不随压缩包分发；证据日志在 `release/evidence/`。构建/自动验证输出见 `release/BUILD-REPORT.md`、`release/verify.log`；升级包见 `release/UPGRADE-REPORT.md`、`release/UPGRADE-VERIFICATION.md`；1.1.0 基线验证见 `release/VERIFICATION-1.1.0.md`。

## 1. 最终交付物

| 项目 | 值 |
| --- | --- |
| 完整安装包 | `release/christmas-tree-1.1.1-linux.tar.gz` |
| 升级包（1.1.0 → 1.1.1） | `release/christmas-tree-1.1.1-upgrade-from-1.1.0.tar.gz` |
| 完整包大小 / SHA-256 | **17,940,069 bytes ≈ 17.11 MB** / `3adc084318a94ecac7e1c011b6f93e2fe431b9d5c1345a03bbd18e5505b46bbd` |
| 升级包大小 / SHA-256 | **1,996,899 bytes ≈ 1.90 MB** / `9d562333fa84a7b9bb7a32580436323d994038891ac5fd15ab1527eb5f8ff55b` |
| 校验文件 | `release/SHA256SUMS`（含 1.1.0、1.1.1 完整包与升级包）、各 `.sha256` |
| 完整包顶层 | `christmas-tree-1.1.1/`（988 条 = 812 文件 + 176 目录；解压约 20.96 MB） |
| 升级包顶层 | `christmas-tree-1.1.1-upgrade/`（968 条；不含截图/示例 PDF/源码/测试） |
| 构建时间 | 2026-12-15 23:30（Asia/Shanghai）；Windows x64 + Node 24.14.0；dist：web 23:15 / server 23:15 |
| 构建命令 | `node scripts/build-release.mjs --skip-build` → `node scripts/build-upgrade.mjs`；完整复现：`npm run release:all` |

- 完整包包含：预构建 `apps/web/dist`（含 `clarity-init.js`、QQ 页脚） / `apps/server/dist` / `packages/core/dist`、纯 JS 生产依赖、`install.sh`、`deploy/linux/upgrade.sh`、`deploy/linux/UPGRADE-1.1.1.md`、`CHANGELOG.md`、README、`docs/` 全部 Markdown + 19 张截图 + `docs/samples/sample-wishes-book.pdf`、`deploy/` 模板、`licenses/`、`.nvmrc`、`.env.example`、`BUILD-INFO.json`。
- 升级包包含：完整包的运行子集（apps/*/dist、node_modules、scripts、install.sh、deploy、docs Markdown、README、CHANGELOG、licenses 等）+ `upgrade.sh` + `UPGRADE.md`；**不含**截图、示例 PDF、源码、测试、`.env`、`data/`、`release/`。
- 两个包均不含 Docker 文件、Worker 源码/`wrangler.jsonc`（CF 从 GitHub 导入）、`.env`、`data/`、测试、源码、旧 release。

## 2. 1.1.1 验证

### 2.1 构建机离线解压验证（完整包）

`release/verify.log`：真实解压最终完整包到临时目录，**不执行 `npm install`、不联网**，用系统 Node 启动：
- 归档结构/权限/禁止内容/README 本地链接、`/api/health`、首页、首屏 JS（`index-CN2htwAQ.js`）、`/admin`、管理员登录、`/api/auth/me`（`recoveryCode` 一致）、管理端用户列表确认码与按码搜索、SQLite 落盘全部通过；`bash -n` 通过。

### 2.2 1.1.0 → 1.1.1 升级验证（WSL Arch，nohup + systemd）

详见 `release/UPGRADE-VERIFICATION.md`，脚本 `release/evidence/upgrade-nohup-test.sh`、`upgrade-systemd-test.sh`：
- **nohup**：`upgrade.sh --no-systemd --dir <dir> --clarity-project-id claritytest123` → 健康、Clarity env/meta/CSP、旧用户/旧树/确认码保留、旧用户可登录、新前端含 QQ；清理端口/目录。
- **systemd**：`upgrade.sh --dir /opt/christmas-tree --clarity-project-id claritysys123` → 服务 active、健康、Clarity env/meta、旧树保留；清理 unit/用户/目录。
- 测试中发现并修复：升级脚本仅在 systemd 单元的 `WorkingDirectory` 与 `--dir` 一致时按 systemd 处理，避免残留 unit 误判；修复后两条路径均通过。

### 2.3 Clarity / QQ

- Node 生产（`CLARITY_PROJECT_ID=abc1234567`）：`/`、`/login`、`/admin` HTML 注入 `<meta name="clarity-project-id" content="abc1234567">`；CSP 含 Clarity 脚本/连接/图片/frame 域名；`/assets/clarity-init.js` 200；未配置/非法值不注入、CSP 不放行（单测）。
- CF Worker：`wrangler dev --var CLARITY_PROJECT_ID:abc1234567` 实测 HTML meta、CSP、loader 200、首屏 JS 含 `3888648198`；另跑 `e2e-local.mjs` 于 1.1.1 dist：**638 断言全过**。
- E2E：桌面 8/8、移动 8/8、整理截图 1/1；断言页脚 QQ / 后台页脚 QQ / clarity-init 标签 / 未配置时无 clarity meta；截图与示例 PDF 已重生成（含 QQ 页脚）。
- 单元/集成：`npm test` **51/51**；`npm run typecheck`（core/server/web/worker）通过。

### 2.4 继承的 1.1.0 基线验证

- WSL Arch 全新安装（systemd + `--install-node`）、幂等重跑（18/18）、`--dir` 防护（7/7）、`--domain`（27/27）、`reset-admin`（10/10）、nohup + 旧库确认码迁移（34/34）、systemd 自启修复：见 `release/VERIFICATION-1.1.0.md` 与 `release/evidence/wsl-*.log`；1.1.1 未改安装器主流程/数据库 schema。
- 1.1.0 基线审计（v1.1 增量）：Critical 0 / High 0 / Medium 0；1.1.1 未改账号/隐私/管理权限边界，新增的第三方 Clarity/QQ 未纳入独立审计，边界见 `docs/SECURITY.md`。

## 3. 未验证 / 已知限制

- 未验证真实公网域名 + Nginx/Caddy TLS 签发/终止、云防火墙、Ubuntu/Debian 实机、非 x64 架构；首次上线请在测试机验证反代/HTTPS。
- Clarity：未用真实项目验证数据到达/采样/遮罩/保留期；Clarity 的隐私政策、同意与数据跨境合规由运营者负责；不设置 `CLARITY_PROJECT_ID` 即不加载。
- 升级包：已验证 1.1.0 nohup/systemd → 1.1.1；未验证跨更早版本、深度自定义服务/unit、升级中途断电恢复；升级前请备份 `data/`。1.1.0 截图目录不会被升级删除。
- CF Worker：真实远程部署/D1 自动 provision/HTTPS Secure Cookie/免费计划 CPU 未在本地实测；`apps/worker` 未纳入独立安全审计。
- 本环境为 Windows + WSL；真机微信 WebView / iOS Safari / Firefox 未回归。
