# 部署与运维指南（Linux 一键安装 · 无 Docker）

目标：一台 **1 核 1–2G 内存** 的 Linux 服务器即可独立运行，无需 Docker、Redis、外部数据库或对象存储。
项目是纯网页端：Node.js 服务同时提供 API 与构建后的静态前端，所有数据保存在本机 SQLite 文件中。

> **交付形态**：`release/christmas-tree-1.1.1-linux.tar.gz`（压缩包内含预构建前端/后端、**生产运行所需 node_modules**、`install.sh`、文档、示例配置与字体许可）。目标机只需要 **Node.js ≥ 22.13（推荐 24 LTS）**，**不需要 Docker，不需要联网执行 `npm install`**。
>
> 另：仓库附带 **Cloudflare Workers + D1** 版本（无需自己的服务器），见 [docs/CF_WORKER.md](CF_WORKER.md)；它与 Linux 自托管版的数据/密码哈希**互不相通**，Linux 压缩包不包含 Worker 源码。

---

## 1. 交付内容与运行要求

### 1.1 发布包结构

解压后顶层目录为 `christmas-tree-1.1.1/`：

| 路径 | 说明 |
| --- | --- |
| `install.sh` | Linux 一键安装脚本（与 `deploy/linux/install.sh` 内容一致） |
| `apps/web/dist/` | 预构建前端（JS/CSS、字体、SVG 资产、OG 卡、`assets/fonts/OFL.txt`） |
| `apps/server/dist/` | 服务端编译产物（含 `cli.js` 备份/重置命令） |
| `packages/core/dist/` | 共享领域层（校验、内容过滤、布局、DTO） |
| `node_modules/` | 仅生产运行依赖（express、compression、dotenv 及其传递依赖；纯 JS，无原生模块）；`@gift-tree/core` 已作为真实目录复制，无需 workspace 链接 |
| `scripts/start.mjs`、`scripts/setup.mjs` | 生产启动器 / `.env` 生成器（供手工或开发使用） |
| `deploy/` | systemd 单元示例、Nginx / Caddy 示例、`linux/install.sh` |
| `docs/` | 全部文档（含 `DEPLOYMENT.md`、`ADMIN.md`、`SECURITY.md`、`TESTING.md`、`API.md`、`CF_WORKER.md` 等、截图 `screenshots/`、示例 PDF `samples/sample-wishes-book.pdf`） |
| `licenses/` | 字体 OFL 许可与生产依赖第三方许可清单 |
| `README.md`、`.env.example`、`BUILD-INFO.json` | 项目说明、配置示例、构建信息 |

**未包含**：`apps/*/src`、`packages/*/src`、`tests/`、`design/`、`apps/worker/`（CF Worker 源码）、开发依赖与构建工具、`Dockerfile`/`docker-compose.yml`（本项目已不再提供 Docker 交付）、`.env`、`data/`。

### 1.2 服务器要求

| 项目 | 要求 |
| --- | --- |
| 系统 | Linux（glibc；Ubuntu 22.04/24.04、Debian 12、Arch 等已验证思路；Alpine/musl 见 §2.3） |
| Node.js | **≥ 22.13**（`node:sqlite` 自 v22.13.0 / v23.4.0 起无需 `--experimental-sqlite`）；**推荐 24 LTS** |
| 包管理器 | 运行发布包不需要 npm / 网络；仅 `--install-node` 或源码部署需要 |
| 服务器 | 1 核 / 1G 可运行，推荐 2G；磁盘 ≥ 1GB（程序约 25MB + 截图/PDF 约 15MB；数据通常 < 100MB） |
| 域名 + HTTPS | 公网发布强烈建议准备；登录 Cookie 与微信内打开需要 HTTPS |
| 反向代理 | Nginx 或 Caddy（可选；`--domain` 模式需要；直接暴露 Node 端口也能运行，但不推荐） |
| 进程管理 | systemd（推荐）；无 systemd 的容器/受限环境可用 `--no-systemd`（nohup） |

当前使用 SQLite 单文件 + 进程内限流，适合**单实例**部署。**不要**同时启动多个 Node 进程指向同一个数据目录；数据目录也不应放在 NFS 等网络文件系统上。如未来需要多实例/高并发，再迁移数据库与共享限流/会话存储。

### 1.3 运行原理与数据位置

- 运行用户：systemd 模式为专用系统用户 `christmas-tree`（不可登录）；应用文件归 `root` 所有、只读；只有 `data/` 与 `.env` 归服务用户所有。
- 配置：`<安装目录>/.env`（默认 `/opt/christmas-tree/.env`，权限 `600`）。
- 数据：`<安装目录>/data/tree.sqlite`（WAL 模式，运行时还有 `-wal` / `-shm`；权限 `600`，目录 `700`）。备份默认在 `data/backups/`。
- 日志：systemd → journald；nohup → `<安装目录>/logs/christmas-tree.log`。日志只包含启动信息、错误方法/路径与异常堆栈，**不记录请求体、密码、Cookie、留言正文**。
- 健康检查：`GET /api/health` 返回 `{ "ok": true, "now": "..." }`。
- 密码哈希：Node 版使用 **scrypt**（随机盐 + 参数化）；会话 token 只存哈希；每个账号有唯一**身份确认码**（`recoveryCode`，`XXXX-XXXX-XXXX-XXXX`，用于忘记密码时人工核对，不是登录凭证）。
- 备份含**全部留言、举报关系、账号密码哈希、身份确认码、会话**，属于敏感数据，请按 §8 保护。

---

## 2. Node.js 要求与安装

### 2.1 版本要求

**Node.js ≥ 22.13（推荐 24 LTS）**。

- 项目使用 Node 内置 `node:sqlite`（`DatabaseSync`）；该模块在 **v22.13.0 / v23.4.0** 起无需 `--experimental-sqlite` 标志，因此安装器按 **≥ 22.13** 检查（22.13+、23.4+、24+ 均可；推荐 24 LTS）。
- 更旧的版本（22.13 之前的 22.x、23.4 之前的 23.x、以及 ≤21）会被安装器拒绝并给出升级提示。
- 可用 `node -v` 检查；系统 Node 建议在 `/usr/local/bin/node` 或 `/usr/bin/node`。

### 2.2 方式 A：让 `install.sh` 自动安装（`--install-node`）

```bash
sudo ./install.sh --install-node --domain tree.example.com
```

- 仅当**没有可用 Node** 时才下载；已有可用 Node 会跳过并提示。
- 下载 **Node 24 官方 Linux 二进制**（`https://nodejs.org/dist/latest-v24.x/`，按 `uname -m` 映射 `x64 / arm64 / armv7l / ppc64le / s390x`），校验 `SHASUMS256.txt` 的 SHA-256 后解压到 `/usr/local/lib/nodejs/node-v24.x.y-linux-<arch>/`，并链接 `node`/`npm`/`npx`/`corepack` 到 `/usr/local/bin/`。
- 需要 root、`curl` 或 `wget`、`tar`/`gzip`、可访问下载源；超时 600 秒。
- **国内网络**可指定镜像：`sudo NODE_MIRROR=https://npmmirror.com/mirrors/node ./install.sh --install-node ...`。
- 下载/校验/解压失败会中止并给出手动安装提示；不会修改系统包管理器源。若 `/usr/local/bin/node` 已存在非符号链接文件，会先备份为 `node.bak.<时间>`。
- 可通过 `NODE_INSTALL_DIR` 改变安装前缀（默认 `/usr/local`）、`NODE_MAJOR` 改变主版本（默认 `24`）。

### 2.3 方式 B：手动安装 Node

**Ubuntu / Debian（NodeSource 24.x）**

```bash
sudo apt-get update
sudo apt-get install -y curl ca-certificates tar gzip
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs
node -v    # 应为 v24.x
```

**官方二进制（任意 glibc Linux）**

```bash
# 以 x64 为例；arm64 把文件名中的 x64 换成 arm64
curl -fsSLO https://nodejs.org/dist/latest-v24.x/node-v24.x.y-linux-x64.tar.xz
curl -fsSLO https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt
sha256sum -c SHASUMS256.txt --ignore-missing
sudo mkdir -p /usr/local/lib/nodejs
sudo tar -xJf node-v24.x.y-linux-x64.tar.xz -C /usr/local/lib/nodejs
sudo ln -sfn /usr/local/lib/nodejs/node-v24.x.y-linux-x64/bin/node /usr/local/bin/node
sudo ln -sfn /usr/local/lib/nodejs/node-v24.x.y-linux-x64/bin/npm  /usr/local/bin/npm
node -v
```

**nvm / fnm 用户注意**：Node 位于 `/home/<user>/.nvm/...` 时，systemd 服务以专用用户 `christmas-tree` 运行，受 `ProtectHome=true` 与目录权限限制，**无法可靠执行**该 Node。安装器会检测并报错。请：

- 使用 `--install-node` 安装系统级 Node（推荐）；或
- 用 `--node-bin /path/to/node` 指向系统级 Node；或
- 用 `--no-systemd --dir ~/christmas-tree` 以当前用户运行（此时可用 nvm Node，但不会开机自启）。

**Alpine / musl**：官方 glibc 二进制不可直接运行。请使用带 `node:sqlite` 的 Node ≥ 22.13（如发行版 `nodejs` 满足版本且编译了 SQLite），用 `--node-bin` 指定；或改用 Debian/Ubuntu。安装器会以 `--node-bin` 的实际版本检查为准。

---

## 3. 快速开始（Linux 一键安装）

### 3.1 上传并校验压缩包

```bash
# 在服务器上（把文件上传到任意临时目录，例如 /tmp）
cd /tmp
sha256sum -c christmas-tree-1.1.1-linux.tar.gz.sha256
# 或：echo "<SHA256>  christmas-tree-1.1.1-linux.tar.gz" | sha256sum -c -
tar -xzf christmas-tree-1.1.1-linux.tar.gz
cd christmas-tree-1.1.1
```

### 3.2 场景 A：有域名 + HTTPS 反代（推荐）

```bash
sudo ./install.sh --domain tree.example.com
```

`--domain` 会自动写入：

| 配置 | 值 | 说明 |
| --- | --- | --- |
| `PUBLIC_BASE_URL` | `https://tree.example.com` | 分享链接 / OG 预览绝对地址 |
| `COOKIE_SECURE` | `true` | 仅 HTTPS 发送会话 Cookie |
| `TRUST_PROXY` | `1` | 位于可信反代之后，识别真实客户端 IP / 协议 |
| `HOST` | `127.0.0.1` | Node 只监听本机回环，由 Nginx/Caddy 对外 |
| `PORT` | `8787` | 反代转发目标（可用 `--port` 改） |

安装完成后：**先配置 Nginx/Caddy 反代与证书**（见 §6），再访问 `https://tree.example.com`。
在反代配置完成前，Node 只监听 `127.0.0.1:8787`，`install.sh` 的本地健康检查能通过，但外网无法直接访问；且 `COOKIE_SECURE=true` 时不要在 HTTP 下登录（浏览器不会发送 Secure Cookie）。

也可以显式指定对外地址（适用于外部 LB/Cloudflare 回源等）：

```bash
# HTTPS 对外，HOST 默认 127.0.0.1、TRUST_PROXY=1、COOKIE_SECURE=true
sudo ./install.sh --public-url https://tree.example.com

# 外部负载均衡/隧道回源到本机 8787：监听 0.0.0.0
sudo ./install.sh --public-url https://tree.example.com --host 0.0.0.0
```

> 只有确实位于可信反代/LB 之后才设 `TRUST_PROXY=1`。Node 直接暴露公网且 `TRUST_PROXY=1` 时，客户端可伪造 `X-Forwarded-For` 绕过 IP 限流。

### 3.3 场景 B：没有域名（直接 `http://IP:8787` 访问）

```bash
sudo ./install.sh
# 或指定端口：sudo ./install.sh --port 8787
```

默认行为（未给 `--domain` / `--public-url`）：

- 自动探测本机非回环 IPv4（`hostname -I` / `ip route`；可能选到 WSL/容器网桥地址，**发现不对请用 `--public-url` 或安装后编辑 `.env`**）；
- `PUBLIC_BASE_URL=http://<探测到的IP>:<PORT>`、`HOST=0.0.0.0`、`COOKIE_SECURE=false`、`TRUST_PROXY=0`；
- 防火墙/云安全组放行 TCP `PORT` 后即可访问 `http://<IP>:8787`。

> `http://IP:端口` 可运行，但公网发布建议上 HTTPS（尤其涉及登录、分享与微信内打开）。改用域名时见 §5「修改配置」与 §6。

### 3.4 没有 Node 时

```bash
sudo ./install.sh --install-node --domain tree.example.com
```

未加 `--install-node` 且没有可用 Node 时，脚本会明确提示要求（Node ≥ 22.13 / 推荐 24）、当前检测到的旧版本、自动安装与手动安装两种方案，然后以非零状态退出，**不会**在没有 Node 的情况下继续安装。

### 3.5 无 systemd / 不想用 systemd（nohup）

```bash
# 以当前用户运行（不需要 root；推荐用普通用户 + 可写目录）
./install.sh --no-systemd --dir ~/christmas-tree --port 8787

# 容器/测试环境（root）：/tmp 仅 nohup 模式允许；systemd 模式不允许 /tmp
./install.sh --no-systemd --dir /tmp/christmas-tree --port 18887
```

- 以当前用户启动 `nohup node apps/server/dist/index.js`，PID 写入 `<安装目录>/run/christmas-tree.pid`，日志 `<安装目录>/logs/christmas-tree.log`。
- 重复运行会先停止旧 PID、再启动新进程；保留 `.env` 与 `data/`。
- **不会**开机自启；重启服务器后需重新运行 `install.sh`（或自行接入 supervisor）。生产环境建议用 systemd。
- 以 root 运行 nohup 模式会有警告；生产不建议。
- 无 systemd 的容器中若用 `--dir /tmp/...` 且需要持久数据，请自行挂载卷或使用持久目录。

### 3.6 重复运行 / 幂等性

再次运行 `install.sh`（例如升级）：

- **保留**已有 `<安装目录>/.env` 与 `data/`（不会覆盖管理员密码、数据库、配置）；
- `--port`、`--domain`、`--public-url`、`--admin-username`、`--admin-password`、`--host`、`--trust-proxy`、`--cookie-secure` 仅在**首次安装**写入；已有 `.env` 时这些参数会被忽略并打印提示（要改配置请编辑 `.env` 后重启服务）；
- 会停止旧服务 → 替换应用文件（`apps/`、`packages/`、`node_modules/`、`scripts/`、`deploy/`、`docs/`、`licenses/`）→ 收紧权限 → 重新生成 systemd 单元 → 启动并做健康检查；
- `--dir`、`--no-systemd`、`--install-node`、`--node-bin` 每次生效；
- `.env` 中 `ADMIN_PASSWORD` 只在首次初始化管理员时使用；已有管理员后不会改密码。

---

## 4. `install.sh` 参数与行为

### 4.1 用法

```bash
sudo ./install.sh [选项]          # 默认：systemd 服务（推荐）
./install.sh --no-systemd [选项]  # 当前用户 nohup 后台运行
./install.sh --help
./install.sh --version
```

### 4.2 参数

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `--dir DIR` | `/opt/christmas-tree` | 安装目录（必须是独立目录；拒绝 `/`、`/etc`、`/usr`、`/root`、`/home`、`/home/<用户>` 等系统目录/用户主目录，拒绝位于发布包内部或包含发布包的路径；systemd 模式不允许 `/tmp`、`/var/tmp`；已存在且非空的目录必须像已有 Christmas Tree 安装（含 `apps/server/dist`、`.env`、`data/tree.sqlite`、`install.sh` 或 `BUILD-INFO.json` 标记），否则中止以避免误删无关文件） |
| `--port PORT` | `8787` | Node 监听端口（首次安装写入 `.env`；1–65535） |
| `--domain DOMAIN` | — | HTTPS 域名（`tree.example.com` 或 `https://tree.example.com`）；写入 `PUBLIC_BASE_URL=https://<domain>`、`COOKIE_SECURE=true`、`TRUST_PROXY=1`、`HOST=127.0.0.1` |
| `--public-url URL` | — | 显式对外地址（`http://`/`https://`，不含查询串/锚点/账号信息）；https 时默认 `HOST=127.0.0.1`、`TRUST_PROXY=1`、`COOKIE_SECURE=true`；http 时默认 `HOST=0.0.0.0`、`TRUST_PROXY=0`、`COOKIE_SECURE=false` |
| `--admin-username NAME` | `admin` | 初始管理员用户名（2–20 位中英文、数字或下划线） |
| `--admin-password PASS` | 随机生成 18 位 | 初始管理员密码；8–72 位，同时含字母和数字，不能与用户名相同；支持字符：字母、数字与 `! @ % _ - + = . ?`（避免 `.env` / systemd 解析歧义） |
| `--host HOST` | 按模式推导 | 覆盖 `HOST`（`0.0.0.0` / `127.0.0.1` / `::` 等） |
| `--trust-proxy VALUE` | 按模式推导 | 覆盖 `TRUST_PROXY`（`0` / `1` / `true` / `false`） |
| `--cookie-secure VALUE` | 按模式推导 | 覆盖 `COOKIE_SECURE`（`true` / `false` / `auto`） |
| `--no-systemd` | 自动判断 | 不安装 systemd，改用 nohup 后台运行（写 PID/日志） |
| `--install-node` | 关 | 无可用 Node 时自动下载官方 Node 24 二进制（需 root/curl 或 wget/网络） |
| `--node-bin PATH` | 自动探测 | 显式指定 Node 可执行文件（须满足版本要求；nvm 路径在 systemd 模式下会被拒绝） |
| `--help`, `-h` | — | 帮助 |
| `--version` | — | 显示发布包版本 |

环境变量：`NODE_BIN`（同 `--node-bin`）、`NODE_MIRROR`、`NODE_MAJOR`、`NODE_INSTALL_DIR`、`NO_COLOR`。

`--domain` 与 `--public-url` 二选一。`--with-caddy` **未实现**：本脚本不会安装或改写 Nginx/Caddy，避免破坏已有服务；反代请按 §6 手动配置。

### 4.3 密码与输出

- 首次安装会生成 `.env`，其中 `ADMIN_PASSWORD` 为随机 18 位强密码（字母 + 数字，去掉易混字符），**仅在本次安装输出中明文显示一次**，同时写入 `.env`（权限 `600`）；请立即保存。用 `--admin-password` 指定时也只在首次安装块中显示一次。
- 重跑不会再次打印密码；若 `.env` 已存在但 `data/tree.sqlite` 尚未生成，会提示密码在 `.env` 中。
- 输出包含：对外地址、本机健康检查地址、安装目录、管理员账号/密码（仅首次）、运行方式、管理后台地址、常用命令（状态/日志/重启/停止/升级/备份/重置管理员）与下一步提示。
- 失败时会指出失败步骤、输出可操作错误与日志位置；systemd 启动失败会打印 `journalctl` 最近日志；nohup 启动失败会打印日志末尾并清理 PID。

### 4.4 安装脚本做了什么（按顺序）

1. 校验 Linux、发布包内容、参数与端口；检查 `--dir` 安全性（拒绝系统目录/用户主目录/非空无标记目录，避免 `rm`/`chown` 误伤）；确定 systemd / nohup 模式（`/run/systemd/system` + `systemctl` 可用才算有 systemd）。
2. 检测 Node（候选：`--node-bin`/`NODE_BIN` → PATH → `/usr/local/bin`、`/usr/bin` → `/opt/node*` → 当前用户与 `SUDO_USER` 的 nvm/fnm 目录）；按 **≥ 22.13** 的有效下限检查；无可用 Node 且加了 `--install-node` 时下载安装官方 Node 24；否则给出指引并退出。
3. systemd 模式下：检查 Node 不在 `/home`、`/root`、`/tmp` 等不可靠位置；创建/复用专用系统用户 `christmas-tree`；确认该用户能执行 Node。
4. 停止旧实例（旧 systemd 服务或旧 nohup PID），复制/更新应用文件（保留 `.env`、`data/`、`run/`、`logs/` 与用户自定义文件）。
5. 首次安装生成 `.env`（随机强管理员密码）；否则保留并打印沿用配置。
6. 收紧权限：`.env` → `600`；`data/` → `700`，内部目录 `700`/文件 `600`；systemd 模式下应用文件 `root:root` 可读、`data/` 与 `.env` 归 `christmas-tree`。
7. systemd 模式：写入 `/etc/systemd/system/christmas-tree.service`（见 §5.1），`daemon-reload`、`enable`、`restart`；nohup 模式：写 PID/日志并启动。
8. 健康检查（最多 30 秒，Node 自带 `fetch`，不依赖 curl）；失败则输出日志与排查方向。
9. 输出摘要与常用命令。

### 4.5 典型命令

```bash
# 推荐：域名 + 反代
sudo ./install.sh --domain tree.example.com

# 指定端口 / 目录 / 管理员
sudo ./install.sh --port 8787 --dir /opt/christmas-tree --admin-username admin

# 自动安装 Node
sudo ./install.sh --install-node --domain tree.example.com

# 无 systemd（普通用户，自定义目录）
./install.sh --no-systemd --dir ~/christmas-tree --port 8787

# 查看帮助
./install.sh --help
```

---

## 5. 运行管理（systemd / nohup）

### 5.1 systemd 服务

服务名：`christmas-tree.service`；单元文件：`/etc/systemd/system/christmas-tree.service`（由 `install.sh` 生成，重跑会覆盖；参考 `deploy/christmas-tree.service.example`）。

生成的单元包含：

- `User=christmas-tree` / `Group=christmas-tree`（专用系统用户，`nologin`）；
- `WorkingDirectory=<安装目录>`、`EnvironmentFile=<安装目录>/.env`；
- `ExecStart=<Node 绝对路径> apps/server/dist/index.js`（如 `/usr/local/bin/node`）；
- `Environment=NODE_ENV=production`、`NODE_OPTIONS=--max-old-space-size=384`；
- `After=network.target`（应用启动只需本机回环与 SQLite；**不使用** `network-online.target`，避免 WSL/慢 DHCP 环境下 wait-online 长时间阻塞开机自启——WSL 重启后自动启动已实测）；
- `Restart=on-failure`、`RestartSec=3`、`TimeoutStopSec=15`、`KillSignal=SIGTERM`（优雅关闭 HTTP 与 SQLite）；
- `UMask=0077`、`NoNewPrivileges=true`、`PrivateTmp=true`、`ProtectSystem=full`、`ProtectHome=true`（安装目录在 `/home` 或 `/root` 下时自动改为 `false` 并警告）、`ReadWritePaths=<安装目录>/data`、`LimitNOFILE=4096`、`MemoryMax=512M`。

常用命令：

```bash
sudo systemctl status christmas-tree --no-pager
sudo journalctl -u christmas-tree -f              # 实时日志
sudo journalctl -u christmas-tree -n 100 --no-pager
sudo systemctl restart christmas-tree
sudo systemctl stop christmas-tree
sudo systemctl start christmas-tree
sudo systemctl disable christmas-tree            # 取消开机自启（不删除文件）
```

- 修改 `<安装目录>/.env` 后：`sudo systemctl restart christmas-tree`。
- 查看实际 Node 路径与单元：`systemctl cat christmas-tree`。
- 安装目录若在 `/home` 下，`ProtectHome=false` 会降低加固；生产建议使用 `/opt/christmas-tree`。

### 5.2 nohup 模式

| 项目 | 位置 |
| --- | --- |
| PID 文件 | `<安装目录>/run/christmas-tree.pid` |
| 日志 | `<安装目录>/logs/christmas-tree.log` |
| 健康检查 | `http://127.0.0.1:<PORT>/api/health` |

```bash
# 状态
PID=$(cat ~/christmas-tree/run/christmas-tree.pid); kill -0 "$PID" && echo RUNNING
# 日志
tail -f ~/christmas-tree/logs/christmas-tree.log
# 停止
kill "$(cat ~/christmas-tree/run/christmas-tree.pid)"
# 重启 / 升级
cd christmas-tree-1.1.1 && ./install.sh --no-systemd --dir ~/christmas-tree
```

- 无开机自启；重启机器后需重新运行 `install.sh` 或接入你自己的 supervisor（systemd、supervisord 等）。
- 从 systemd 模式切换到 nohup（root 运行）：脚本会停用旧的 `christmas-tree.service`；从 nohup 切回 systemd 时会先停止旧 PID。
- 用 root 运行 nohup 模式仅建议用于容器/测试；请优先使用 systemd 或普通用户 + 持久目录。

### 5.3 监控

- 健康检查：`GET /api/health` → `{ ok: true, now }`；建议外部拨测或 systemd 监控。
- 资源：常驻内存约 60–150MB（视并发与 Node 版本）；`MemoryMax=512M`；SQLite 通常很小。
- 建议监控：`/api/health` 可用性、磁盘余量、内存、5xx 数量。日志本身不记录留言正文/密码/Cookie；访问日志建议在反代层保留。

---

## 6. 反向代理与 HTTPS

`install.sh` **不会**安装或修改 Nginx/Caddy。请按下面方式手动配置；已有其它站点时，**只追加/合并站点块**，不要覆盖现有配置。

### 6.1 前置：`--domain` 与 `.env`

`sudo ./install.sh --domain tree.example.com` 已写入：

```dotenv
HOST=127.0.0.1
TRUST_PROXY=1
COOKIE_SECURE=true
PUBLIC_BASE_URL=https://tree.example.com
```

如果安装时没用 `--domain`，请手动编辑 `<安装目录>/.env` 改为上述值并 `sudo systemctl restart christmas-tree`。（`PORT` 默认 8787；反代 `proxy_pass` 指向 `127.0.0.1:8787`，改过端口则同步修改。）

### 6.2 Nginx 方案（推荐，Ubuntu/Debian 常用）

```bash
sudo apt-get install -y nginx certbot python3-certbot-nginx
```

**首次申请证书（还没有 TLS 证书）**：先使用仅 HTTP 示例（`deploy/nginx.http-only.conf.example`），再让 certbot 自动配置 HTTPS：

```bash
cd /opt/christmas-tree
sudo cp deploy/nginx.http-only.conf.example /etc/nginx/sites-available/christmas-tree
sudo sed -i 's/tree.example.com/你的域名/g' /etc/nginx/sites-available/christmas-tree
sudo ln -sf /etc/nginx/sites-available/christmas-tree /etc/nginx/sites-enabled/christmas-tree
sudo nginx -t && sudo systemctl reload nginx

# 申请证书并自动写入 HTTPS + 80→443 跳转（按提示填写邮箱/同意条款）
sudo certbot --nginx -d 你的域名 -d www.你的域名   # 只用一个域名就写一个 -d
sudo certbot renew --dry-run
```

**或使用完整 HTTPS 示例（证书已存在时）**：

```bash
sudo cp deploy/nginx.conf.example /etc/nginx/sites-available/christmas-tree
sudo sed -i 's/tree.example.com/你的域名/g' /etc/nginx/sites-available/christmas-tree
# 确认 ssl_certificate / ssl_certificate_key 路径与你的证书一致（certbot 默认 /etc/letsencrypt/live/<域名>/）
sudo ln -sf /etc/nginx/sites-available/christmas-tree /etc/nginx/sites-enabled/christmas-tree
sudo nginx -t && sudo systemctl reload nginx
```

示例配置要点：`client_max_body_size 32k`（与后端 16kb JSON 限制呼应）、`X-Forwarded-*` 头、`proxy_pass http://127.0.0.1:8787`、HSTS 在 TLS 层添加；应用自身已发送 CSP、`X-Frame-Options`、`Referrer-Policy` 等安全头。**不要**在反代层再加会破坏应用安全头/Origin 校验的改写。

> 在 HTTPS 配置完成前，`COOKIE_SECURE=true` 会导致 HTTP 下无法登录；这是预期安全行为。可先完成证书申请，再让用户登录。

### 6.3 Caddy 方案（自动 HTTPS，更简单）

参考 `deploy/Caddyfile.example`：

```caddyfile
tree.example.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:8787
}
```

- 按 <https://caddyserver.com/docs/install> 安装 Caddy（或发行版包）；
- 把站点块**合并**进现有 `/etc/caddy/Caddyfile`（不要覆盖已有站点）；
- `sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy`；
- Caddy 会自动申请/续期证书（需域名解析到本机且 80/443 可从公网访问）。

使用 Caddy 时同样保持 `.env`：`HOST=127.0.0.1`、`TRUST_PROXY=1`、`COOKIE_SECURE=true`、`PUBLIC_BASE_URL=https://tree.example.com`。

### 6.4 防火墙与安全组

```bash
# ufw（Ubuntu/Debian）
sudo ufw allow 22/tcp
sudo ufw allow 80,443/tcp
sudo ufw enable
sudo ufw status verbose

# firewalld（RHEL 系）
sudo firewall-cmd --permanent --add-service=http --add-service=https
sudo firewall-cmd --reload
```

- 反代模式下**不要**对公网开放 8787；Node 只监听 `127.0.0.1`。
- HTTP 直连模式（无域名）：仅放行实际使用的端口（默认 8787），并尽快改为 HTTPS。
- 云服务器还需在控制台安全组放行 80/443（或自定义端口），并保留 SSH 端口。

### 6.5 验证 HTTPS 与 Cookie

```bash
curl -fsS https://tree.example.com/api/health
curl -fsSI https://tree.example.com/ | head -20        # 检查安全响应头
# 浏览器开发者工具 → Application → Cookies：会话 Cookie 应带 Secure、HttpOnly、SameSite=Lax
```

- 登录成功但刷新又变未登录：检查站点是否 HTTPS、`COOKIE_SECURE` 与 `PUBLIC_BASE_URL` 是否一致。
- 反代后限流不生效 / IP 都是 127.0.0.1：检查 `TRUST_PROXY=1` 与 Nginx/Caddy 是否转发 `X-Forwarded-For`。
- 写请求报 `ORIGIN_MISMATCH`：确认通过正确域名访问，反代保留 `Host` 与 `X-Forwarded-Host`。

---

## 7. 配置参考（`.env`）

位置：`<安装目录>/.env`（权限 `600`，属主 `christmas-tree`）。修改后重启服务生效。`.env` 已被 `.gitignore` 忽略，**不要提交或分享**。

| 变量 | 默认（一键安装） | 说明 |
| --- | --- | --- |
| `NODE_ENV` | `production` | 生产环境；`npm start` 也会默认 production |
| `HOST` | `0.0.0.0`（直连）/ `127.0.0.1`（HTTPS 反代） | 监听地址；由 `--domain`/`--public-url`/`--host` 决定 |
| `PORT` | `8787` | Node 监听端口（`--port`） |
| `PUBLIC_BASE_URL` | 自动：`http://<IP>:<PORT>` 或 `https://<domain>` | 对外访问地址（含协议、末尾无 `/`）；用于分享/OG 绝对地址；留空时按请求 Host 推断 |
| `DATA_DIR` | `./data` | SQLite 数据目录（相对安装目录或绝对路径）；请持久化并备份 |
| `ADMIN_USERNAME` | `admin` | 初始管理员用户名；首次启动创建 |
| `ADMIN_PASSWORD` | 随机 18 位（首次安装打印一次） | 初始管理员密码；**仅首次初始化使用**，已有管理员后不会覆盖；忘记密码用 §9 |
| `COOKIE_SECURE` | `true`（HTTPS）/ `false`（HTTP） | 仅 HTTPS 发送会话 Cookie；HTTP 直连或本机测试需 `false` |
| `TRUST_PROXY` | `1`（反代）/ `0`（直连） | 仅在可信反代之后设 `1`；直接暴露 Node 端口时保持 `0` |
| `BLOCKED_WORDS` | 空 | 追加本地内容过滤词（逗号分隔）；内置敏感词/链接/联系方式检测始终生效 |
| `CLARITY_PROJECT_ID` | 空（禁用） | 可选 Microsoft Clarity 项目 ID（约 10 位字母数字）；留空不加载脚本、不发送数据；启用后 `/admin` 不录制、敏感弹层已 mask；详见下方与 SECURITY |
| `NODE_OPTIONS` | 由单元/nohup 设为 `--max-old-space-size=384` | 1C1G 建议值；可在 `.env` 覆盖（systemd 单元里写死，需同时改单元或用 `systemctl edit`） |

**修改示例**（把 HTTP 直连改为 HTTPS 反代）：

```bash
sudo sed -i \
  -e 's/^HOST=.*/HOST=127.0.0.1/' \
  -e 's#^PUBLIC_BASE_URL=.*#PUBLIC_BASE_URL=https://tree.example.com#' \
  -e 's/^COOKIE_SECURE=.*/COOKIE_SECURE=true/' \
  -e 's/^TRUST_PROXY=.*/TRUST_PROXY=1/' \
  /opt/christmas-tree/.env
sudo systemctl restart christmas-tree
```

> 修改 `PORT` 后，反代 `proxy_pass` / 防火墙也要同步。`.env` 权限保持 `600`、属主 `christmas-tree`（手动编辑用 `sudo` 时注意不要改变属主；若改了：`sudo chown christmas-tree:christmas-tree /opt/christmas-tree/.env && sudo chmod 600 /opt/christmas-tree/.env`）。

### 7.1 Microsoft Clarity（1.1.1，可选）

1. 在 <https://clarity.microsoft.com> 创建项目，复制 Project ID（通常约 10 位字母数字）。
2. 编辑 `/opt/christmas-tree/.env`：把 `CLARITY_PROJECT_ID=` 改成 `CLARITY_PROJECT_ID=你的ID`（升级包可用 `sudo ./upgrade.sh --clarity-project-id 你的ID` 自动写入）。
3. 重启服务：`sudo systemctl restart christmas-tree`（或原 nohup 方式重启）。
4. 验证：页面 HTML 应出现 `<meta name="clarity-project-id" content="你的ID">`；浏览器 Network 出现 `https://www.clarity.ms/tag/你的ID`；CSP 包含 clarity 域名。留空或删除该值并重启即完全禁用。

**默认关闭**：不配置 ID 时 `clarity-init.js` 不加载任何远程脚本，也不向 Microsoft 发送数据。启用后：

- `/admin`（含 `/admin/*`）不加载 Clarity、不录制；身份确认码弹层、账号设置、拆信、祝福册、导出弹层已加 `data-clarity-mask="true"`。
- 公开页面（树名、树主人用户名、公开提示、页脚 QQ）、URL、点击/滚动、设备/浏览器信息仍可能被 Microsoft 采集并跨境传输；Clarity 默认也会屏蔽输入框内容。
- 这是第三方服务（Microsoft），请更新隐私政策/告知并评估同意、数据跨境与地区合规（中国大陆、EU 等），并在 Clarity 控制台配置遮罩/保留期。详见 [SECURITY.md](./SECURITY.md)。

> QQ 联系方式 `3888648198` 同时显示在站点页脚与后台页脚；如不需要展示，可在 `apps/web` 中自行移除并重新构建（本版本按需求内置）。

---

## 8. 管理员账号、身份确认码与重置

### 8.1 管理员登录与恢复

- 管理后台：`https://你的域名/admin`（页脚也有低调的「管理入口」）。用安装时打印的管理员账号/密码登录。
- 正常修改密码：登录后右上角账号菜单 →「账号设置」；或由另一名管理员在后台重置（需先核对对方身份确认码）。
- **忘记管理员密码 / 首次配置失败**：在服务器上重置（推荐从标准输入提供密码，避免留在 Shell 历史/进程列表）：

```bash
cd /opt/christmas-tree
read -rsp 'New admin password: ' NEWPW; echo
printf '%s\n' "$NEWPW" | sudo -u christmas-tree -H "$(command -v node)" \
  apps/server/dist/cli.js reset-admin --username admin --password-stdin
unset NEWPW
```

- 若你是 root 且没有 `sudo`：把 `sudo -u christmas-tree -H` 换成 `runuser -u christmas-tree --`；nohup 模式（当前用户）直接 `"$(command -v node)" apps/server/dist/cli.js ...`。
- 也可以不建新管理员，直接把已有普通用户提升为管理员：`reset-admin --username <该用户名>` 会创建/提升该用户为管理员并重置密码、注销其全部会话；或登录 `/admin` → 用户管理 →「设为管理员」。
- 密码规则：8–72 位、同时包含字母和数字、不能与用户名相同；支持字符同 §4.2。`--password-stdin` 末尾换行会被去掉；`--password <密码>` 仍可用但不推荐（会出现在 argv/历史）。
- 登录限流：同用户名连续失败 10 次/10 分钟返回 429；**正确密码仍可登录**并清零失败计数（避免被恶意锁死）；IP 总次数 60 次/10 分钟。重启服务会清空内存限流计数。
- 管理员不能删除/停用/降级自己；系统始终至少保留一名可用管理员。

### 8.2 身份确认码（`recoveryCode`）

- 每个账号在注册/首次创建时生成唯一确认码，格式 `XXXX-XXXX-XXXX-XXXX`（去除 `0/O/1/I/L` 等易混字符）；用户在注册/登录后会被提示截图保存，之后可在「账号设置」再次查看。
- 管理员在 `/admin` → 用户管理列表与「重置密码」弹层可看到用户的确认码；支持按确认码搜索（可带/不带连字符、部分匹配）。
- **它不是登录凭证**：接口不会接受仅凭确认码登录或重置密码；重置密码前由管理员**线下核对**用户提供的确认码（`docs/ADMIN.md` 有流程）。`reset-admin` CLI 是服务器级离线操作，不校验确认码；请确保只有受信任的运维人员能登录服务器。
- 旧版本数据库升级时，首次启动会自动为既有账号迁移并回填唯一确认码（`recovery_code` 列 + 唯一索引），无需手动操作；升级前仍建议备份。

### 8.3 升级后账号/数据兼容

- 数据位于 `data/tree.sqlite`，升级 `install.sh` 不会覆盖它；启动时自动执行幂等迁移（如确认码回填、WAL 设置、索引创建等）。
- 升级前先备份（§9）；升级后验证管理员登录、用户列表确认码显示与一条完整祝福流程。

---

## 9. 备份与恢复

数据位置：`<安装目录>/data/tree.sqlite`（WAL 模式，运行时还有 `tree.sqlite-wal` / `tree.sqlite-shm`）。备份包含全部留言、举报、账号密码哈希、身份确认码、会话，**按敏感数据保护**。

### 9.1 在线备份（推荐）

SQLite `VACUUM INTO` 生成一致性快照，不阻塞服务：

```bash
cd /opt/christmas-tree
sudo -u christmas-tree -H "$(command -v node)" apps/server/dist/cli.js backup
# 输出：备份完成：/opt/christmas-tree/data/backups/tree-<时间戳>.sqlite
# 也可指定绝对路径（目标不能已存在；目录需服务用户可写）：
#   ... apps/server/dist/cli.js backup --out /var/backups/christmas-tree/tree-$(date +%F).sqlite
```

- 默认写入 `data/backups/`（目录/文件权限 `700`/`600`，属主 `christmas-tree`）。
- 备份文件删除前请确认已异地保存；`data/backups/` 不会被升级覆盖，但会占用磁盘。

**定时任务示例**（每天 03:30；以 root 的 cron 调 `runuser`，保留 14 天并同步异地）：

```cron
30 3 * * * cd /opt/christmas-tree && runuser -u christmas-tree -- /usr/local/bin/node apps/server/dist/cli.js backup >> /var/log/christmas-tree-backup.log 2>&1
```

> 把 `/usr/local/bin/node` 换成实际 Node 路径（`command -v node` 或 `systemctl cat christmas-tree | grep ExecStart`）。nohup 模式可去掉 `runuser -u ... --`。用独立备份目录时先 `install -d -o christmas-tree -g christmas-tree -m 700 /var/backups/christmas-tree`。
> 清理旧备份示例：`find /opt/christmas-tree/data/backups -name 'tree-*.sqlite' -mtime +14 -delete`（按你的保留策略调整；删除前确保异地已有副本）。

### 9.2 恢复

```bash
sudo systemctl stop christmas-tree          # nohup：kill "$(cat …/run/christmas-tree.pid)"
cd /opt/christmas-tree
sudo cp -a data/tree.sqlite "data/tree.sqlite.bak-$(date +%s)" 2>/dev/null || true
sudo rm -f data/tree.sqlite-wal data/tree.sqlite-shm
sudo cp /path/to/backup.sqlite data/tree.sqlite
sudo chown christmas-tree:christmas-tree data/tree.sqlite
sudo chmod 600 data/tree.sqlite
sudo systemctl start christmas-tree
curl -fsS http://127.0.0.1:8787/api/health
```

- 恢复前确认备份来自**同一版本或更早版本**；启动时会自动做幂等迁移。更高版本的备份不保证能被旧版本打开。
- 恢复后检查：管理员登录、用户列表、确认码显示、一条树/留言流程。
- 若恢复后权限/属主不对，登录会失败或写库报错；确保 `data/` 及其中文件归 `christmas-tree:christmas-tree`，目录 `700`、文件 `600`。
- 权限说明：服务启动时会把 `data/` 收紧为 `0700`、SQLite/WAL/SHM 收紧为 `0600`；systemd 单元带 `UMask=0077`。若复制备份到别处/异地，请自行 `chmod 600` 并加密。

### 9.3 迁移 / 换机

1. 旧机备份 → 把备份文件、`.env`（含 `ADMIN_*`/`PUBLIC_BASE_URL` 等配置）安全传到新机；
2. 新机安装同版本/新版本（`sudo ./install.sh --domain ...`，得到 `.env`）；
3. 用旧 `.env` 覆盖/合并新 `.env`（保持 `600`、属主 `christmas-tree`；注意 `PORT`/`HOST` 可能需按新机反代调整），恢复备份到 `data/tree.sqlite`（§9.2）；
4. 重启并验证。**不要**同时让新旧两台机器对外写入同一份数据。

---

## 10. 升级与回滚

### 10.1 升级步骤（1.1.0 → 1.1.1）

#### 方式 A：轻量升级包（推荐，仅 1.1.0 → 1.1.1）

```bash
# 1) 先备份（强烈建议）
cd /opt/christmas-tree
sudo -u christmas-tree -H node apps/server/dist/cli.js backup
# nohup 非 root 安装：cd ~/christmas-tree && node apps/server/dist/cli.js backup

# 2) 上传并解压升级包（不要解压到安装目录内）
cd /tmp
sha256sum -c christmas-tree-1.1.1-upgrade-from-1.1.0.tar.gz.sha256
tar -xzf christmas-tree-1.1.1-upgrade-from-1.1.0.tar.gz
cd christmas-tree-1.1.1-upgrade

# 3) 执行升级（保留 .env 与 data/；自动识别 systemd / nohup）
sudo ./upgrade.sh
# 同时启用 Microsoft Clarity：
# sudo ./upgrade.sh --clarity-project-id <你的Clarity项目ID>
# 自定义目录：
# sudo ./upgrade.sh --dir /srv/christmas-tree
# nohup / 非 root 安装：
# ./upgrade.sh --no-systemd --dir ~/christmas-tree

# 4) 验证
curl -fsS http://127.0.0.1:8787/api/health
sudo systemctl status christmas-tree --no-pager
```

- 升级包是完整包的运行子集（不含截图/示例 PDF/源码/测试）+ `upgrade.sh` + `UPGRADE.md`；`upgrade.sh` 先补齐/更新 `.env` 中的 `CLARITY_PROJECT_ID`，再调用新版 `install.sh` 完成覆盖、重启与健康检查。
- 不修改 `.env` 其它内容与 `data/`，不修改管理员密码；**无数据库 schema 变更**，可回滚（见 §10.2）。
- 升级后：页脚应显示「开发者 QQ：3888648198」；Clarity 未设置时保持禁用；设置 `CLARITY_PROJECT_ID` 后重启生效。
- 详细说明与回滚见 `deploy/linux/UPGRADE-1.1.1.md`（升级包内为 `UPGRADE.md`）。

#### 方式 B：完整包升级（任意版本 / 手工）

```bash
# 1) 先备份（强烈建议）
cd /opt/christmas-tree
sudo -u christmas-tree -H "$(command -v node)" apps/server/dist/cli.js backup

# 2) 上传新包，校验并解压
cd /tmp
sha256sum -c christmas-tree-<新版本>-linux.tar.gz.sha256
tar -xzf christmas-tree-<新版本>-linux.tar.gz
cd christmas-tree-<新版本>

# 3) 重新运行安装脚本：保留 .env 与 data/，更新代码、刷新单元并重启
sudo ./install.sh
# 首次安装时用了自定义目录/端口/非 systemd 的，保持相同参数：
#   sudo ./install.sh --dir /srv/christmas-tree
#   ./install.sh --no-systemd --dir ~/christmas-tree

# 4) 验证
curl -fsS http://127.0.0.1:8787/api/health
sudo systemctl status christmas-tree --no-pager
```

- **无需**重新填写 `--domain`/`--port`/管理员密码：已有 `.env` 会被保留（传入的首次配置参数被忽略）；旧 `data/` 不动。
- 升级后首次启动会自动执行数据库幂等迁移（如确认码回填）；请确认管理员能登录、用户列表显示确认码。
- 升级会停止旧服务再启动，存在数秒中断；建议低峰执行。
- 升级后若新版本引入了新环境变量，旧 `.env` 未设置时使用安全默认值；需要时参考 §7 手动补充。
- 反向代理（Nginx/Caddy）一般无需改动（端口不变时）；如 `PORT` 改了需同步 `proxy_pass`。

### 10.2 回滚

```bash
# 1) 停服务，恢复升级前备份（§9.2）
sudo systemctl stop christmas-tree
cd /opt/christmas-tree
sudo rm -f data/tree.sqlite-wal data/tree.sqlite-shm
sudo cp /path/to/升级前备份.sqlite data/tree.sqlite
sudo chown christmas-tree:christmas-tree data/tree.sqlite && sudo chmod 600 data/tree.sqlite

# 2) 用旧版本发布包重新安装（保留 .env；数据已恢复为旧格式）
cd /tmp/christmas-tree-<旧版本>
sudo ./install.sh
sudo systemctl start christmas-tree
curl -fsS http://127.0.0.1:8787/api/health
```

> 回滚时不要把新版本数据库直接给旧版本使用；务必用升级前的备份。

### 10.3 从源码构建与发布（维护者）

```bash
npm ci
npm test                  # 单元 / 集成
npm run build             # core → web → server
node scripts/build-release.mjs   # 或 npm run release：构建 + 打包 + 解压离线启动验证
```

- 产物在 `release/`：完整包 `christmas-tree-<version>-linux.tar.gz`（`.sha256`、`BUILD-REPORT.md`、`verify.log`、`VERIFICATION.md`）、升级包 `christmas-tree-<version>-upgrade-from-<旧版>.tar.gz`（`.sha256`、`UPGRADE-REPORT.md`）、合并的 `SHA256SUMS`。`release/` **未加入 `.gitignore`**，交付时保留实际压缩包供下载（README 链接到它）。
- 升级包构建：`node scripts/build-upgrade.mjs`（或 `npm run release:upgrade`；先有完整 1.1.x 包）；`npm run release:all` 依次构建完整包 + 升级包。`scripts/build-upgrade.mjs` 从完整包解压出运行子集并加入 `deploy/linux/upgrade.sh`、`UPGRADE-1.1.1.md`，同时做 `bash -n` 与条目/禁止内容校验。
- 构建脚本不会 `npm prune` 工作区；生产依赖在 `release/.staging/deps` 临时目录用 `npm ci --omit=dev`（仅 server + core workspaces）准备，失败时回退复制工作区依赖闭包；成功后清理 staging。
- 可选参数：`--version`、`--skip-build`、`--no-verify`、`--keep-staging`、`--registry`、`--out-dir`。`--skip-build` 会检查源码是否新于 dist 并在报告中标出。
- 发布包内 `install.sh` 根副本由 `deploy/linux/install.sh` 自动同步；不要只改其中一个。

---

## 11. 故障排查

| 现象 | 原因与处理 |
| --- | --- |
| 安装提示「未检测到 Node.js」/ 版本过低 | 本项目需要 **Node ≥ 22.13（推荐 24）**。使用 `--install-node` 自动安装，或按 §2.3 手动安装 Node 24 后重跑。nvm 用户请用 `--install-node` 或 `--no-systemd`。 |
| `--install-node` 下载失败/超时/校验失败 | 检查网络、代理、`curl`/`wget`、`ca-certificates`；国内可 `NODE_MIRROR=https://npmmirror.com/mirrors/node`；或手动安装 Node 24 后重新运行（不加 `--install-node`）。校验失败不会使用被篡改/不完整的包。 |
| 提示 Node 位于 `/home`、`/root`、`/tmp` 而拒绝 systemd | systemd 服务以专用用户运行并启用 `ProtectHome`/`PrivateTmp`，不能可靠访问这些位置的 Node。用 `--install-node` 安装系统级 Node（推荐）；或 `--no-systemd` 以当前用户运行。 |
| `systemctl` 不可用 / 提示降级 nohup | 环境没有 systemd（如容器）。脚本自动降级 nohup；系统没有 `systemd` 时无法开机自启。安装日志/提示会说明 PID 与日志位置。 |
| `EADDRINUSE` / 端口被占用 | `sudo ss -ltnp \| grep :8787` 找占用进程；停掉旧实例，或安装时 `--port` 换端口（已是旧 `.env` 时改 `.env` 的 `PORT` 后重启，并同步反代）。nohup 模式会先停止 PID 文件记录的旧进程，但无法识别手动启动/其它程序的占用。 |
| 服务启动失败（systemd） | `sudo journalctl -u christmas-tree -n 100 --no-pager`；检查 `.env`（HOST/PORT/ADMIN_*）、`data/` 权限、Node 路径；`sudo systemctl status christmas-tree`。安装脚本失败时会自动打印最近日志。 |
| 页面 503「Web 前端尚未构建」/ 首页 404 | 发布包应包含 `apps/web/dist/index.html`；若被删或安装不完整，重新解压/重跑 `install.sh`。源码部署需先 `npm run build`。 |
| 登录成功但刷新变未登录 / 登录无反应 | 生产 Cookie 带 `Secure`，但站点是 HTTP。配置 HTTPS（推荐），或仅本机 HTTP 测试时把 `.env` 的 `COOKIE_SECURE=false` 并重启；检查 `PUBLIC_BASE_URL` 是否与访问域名一致。 |
| 反代后所有人 IP 都是 127.0.0.1 / 限流失效 | `.env` 设 `TRUST_PROXY=1`，反代转发 `X-Forwarded-For`/`X-Forwarded-Proto`，重启服务；且仅在可信反代后这样设置。 |
| 写请求返回 `ORIGIN_MISMATCH` | 生产环境跨源写请求被拒。确认通过正确域名访问；反代保留 `Host` / `X-Forwarded-Host`；不要用 IP 访问 HTTPS 域名站点。 |
| 生产启动报「尚未初始化管理员账号」 | 首次启动需要 `ADMIN_USERNAME` + `ADMIN_PASSWORD`（安装器会自动生成）。已有管理员后无需再填；检查 `.env` 是否被清空/覆盖。 |
| 忘记管理员密码 | 按 §8.1 用 `reset-admin --password-stdin` 重置；会注销该账号全部会话。 |
| 管理员被 IP 限流（429） | 等 10 分钟窗口过去，或换网络登录；重启服务会清空内存限流计数。正确密码不受用户名失败计数影响。 |
| `/admin` 显示无管理权限 | 当前登录的是普通账号。退出后用管理员账号登录；或由管理员提升。 |
| 分享卡片标题/图片不更新 | 微信等平台缓存；确认 `PUBLIC_BASE_URL` 为最终 HTTPS 域名；分享元数据由服务端按 `/t/:code` 注入。微信内自定义分享卡片需公众号 JS-SDK（本项目未接入），普通链接/二维码/邀请海报可用（见 §13）。 |
| 启动日志提示 `PUBLIC_BASE_URL` 未设置 | 自动探测地址可能不适合对外分享；编辑 `.env` 设为 `https://域名` 并重启。 |
| 备份/恢复后无法写库或账号异常 | 检查 `data/`（`700`）与 `tree.sqlite`（`600`）属主为 `christmas-tree:christmas-tree`；恢复时删除了 `-wal`/`-shm`；备份版本不高于当前版本。 |
| 磁盘占用增长 | 检查 `data/backups/` 旧备份、日志轮转（journald 大小）、SQLite/WAL 大小；定期清理旧备份并异地保存。 |
| 中文 PDF/字体显示异常 | 字体与 OFL 许可在 `apps/web/dist/assets/fonts/`；PDF 为浏览器本地生成（懒加载 jsPDF），需允许浏览器下载；确认前端资源完整。 |
| 升级后源码/构建不一致（维护者） | 用 `node scripts/build-release.mjs`（不加 `--skip-build`）重新构建打包；查看 `release/BUILD-REPORT.md` 的新鲜度表。 |
| 安装后想改域名/端口/反代 | 直接编辑 `<安装目录>/.env`（§7）并重启；重跑 `install.sh` 传入的首次配置参数不会覆盖已有 `.env`。 |

---

## 12. 源码 / 手工部署（开发与自定义）

如果不想用发布包，可从源码部署（需要 npm 与网络）：

```bash
# 要求 Node.js ≥ 22.13（推荐 24）、npm
npm ci
npm run setup                 # 生成 .env（随机强管理员密码，打印一次）
# 编辑 .env：至少填写 PUBLIC_BASE_URL 等（见 §7）
npm run build                 # core → web → server
npm start                     # 默认 NODE_ENV=production，监听 0.0.0.0:8787
```

- 开发 / 本地预览：`npm run dev`（Vite 5173 + API 8787，热更新）；生产构建本地预览：`npm run build && npm start`（本机 `http://` 访问需 `COOKIE_SECURE=false`）。
- 手工 systemd：参考 `deploy/christmas-tree.service.example`（含专用用户、目录权限与单元字段说明）；或直接把源码目录作为发布包，构建后运行 `./install.sh`（脚本会识别 `apps/server/dist`、`node_modules/express`）。
- 手工反代：`deploy/nginx.http-only.conf.example`、`deploy/nginx.conf.example`、`deploy/Caddyfile.example` 均可直接参考。
- 源码目录里 `apps/web/src`、`apps/server/src`、`packages/core/src` 与测试/设计源文件不会进入发布包；发布包只含运行所需产物与文档。

---

## 13. 无 Docker 说明与旧版迁移

- **本版本不提供 Docker 交付**：`Dockerfile`、`docker-compose.yml`、`.dockerignore` 已从仓库移除；文档不再以 Docker 作为部署方式。用户明确只需要「压缩包 + Linux 一键安装」。
- 不需要 Docker 的好处：无需 Docker 守护进程/镜像仓库/额外网络；直接使用系统 Node 与 systemd；数据就是本机一个 SQLite 文件，备份/恢复直观；1C1G 即可运行。
- 如你之前使用过旧版 Docker Compose 部署：旧数据在 Docker 命名卷 `christmas-tree-data`（容器内 `/app/data`）中。迁移时先用旧容器执行备份（`docker compose exec christmas-tree node apps/server/dist/cli.js backup` 或复制该卷中的 `tree.sqlite` 及 `-wal`/`-shm`），把备份文件安全复制到宿主机，再按本指南安装新版本并用 §9.2 恢复；同时把旧 `.env` 中的 `ADMIN_*`/`PUBLIC_BASE_URL` 等配置合并到新 `.env`。**不要**同时运行旧 Docker 实例与新安装实例写同一份数据。旧 Compose 文件不在本次交付中，也不再维护。
- 如需容器化，请自行封装（非官方支持）；请确保 Node ≥ 22.13、数据目录持久化、`HOST`/`TRUST_PROXY`/`COOKIE_SECURE` 与反代一致。

---

## 14. Cloudflare Workers 版（可选，不需要服务器）

仓库附带 **Cloudflare Workers + D1** 版本（`apps/worker/`、`wrangler.jsonc`）：同一套前端与 `/api/*` 契约，可在 Cloudflare Dashboard 从 GitHub 导入、绑定 D1、设置 `ADMIN_PASSWORD` secret 后运行，无需自己的 Linux 服务器。最少配置步骤、D1 创建/迁移、环境变量、本地开发、限制与排障见 **[docs/CF_WORKER.md](CF_WORKER.md)**。

- 数据与自托管 SQLite **互不相通**（D1 独立）；密码哈希算法不同（CF 版使用 PBKDF2，Node 版使用 scrypt），账号不通用。
- CF 版 IP 限流按 isolate 尽力而为，无本地文件系统/CLI 备份；免费额度/CPU 限制与 Cloudflare 平台条款请自行评估。
- **Linux 压缩包不包含 Worker 源码与 `wrangler.jsonc`**；CF 部署请从 GitHub 仓库导入，按 `docs/CF_WORKER.md` 操作（`docs/CF_WORKER.md` 在压缩包内可查阅）。
- 两套部署如何选择：想完全掌控数据/备份/不依赖第三方平台 → Linux 一键包；不想维护服务器、接受 D1 与 CF 平台限制 → CF Workers。

---

## 15. 安全、合规与运营清单（中国大陆）

技术部署 ≠ 可公开上线。请按实际运营主体确认：

- **ICP 备案**：使用中国大陆服务器 + 域名对外提供网站服务，通常需要 ICP 备案；本项目为纯网页，不涉及小程序。
- **公安联网备案**：网站上线后按当地要求办理。
- **隐私政策 / 用户协议**：说明收集的用户名、密码哈希、留言内容、Cookie（会话与访客标识）、身份确认码、日志用途、保存期限、删除与联系渠道；上线前请把链接放到页脚或登录页（当前版本页脚未内置法律页面，可自行补充）。
- **内容安全**：本版本提供本地敏感词/链接/联系方式过滤、树主人举报、管理员处理（删除留言/屏蔽树/永久删除/禁用用户等）。公开运营 UGC 通常还需要接入合规的内容安全服务（如腾讯云内容安全 TMS）并建立人工复核与应急流程；当前本地过滤不是完整内容安全方案，详见 `docs/SECURITY.md`、`docs/ADMIN.md`。
- **未成年人保护 / 违法内容处置**：建立管理员值守与举报响应机制，保留必要处置记录。
- **身份确认码与重置流程**：确认码用于线下身份核对，不是登录凭证；管理员重置密码前应核对确认码（`docs/ADMIN.md`），避免仅凭用户名重置导致账号被冒充接管。`reset-admin` CLI 仅限受信任运维在服务器上使用。
- **微信内分享**：用户可把 `/t/:code` 链接发到微信；页面注入标题、描述、`og:image`；微信内自定义「分享给朋友」卡片需要公众号 JS-SDK + 域名配置（本项目未接入），普通复制链接/二维码/邀请海报/右上角分享仍可用。
- **数据备份与删除**：定期备份并异地加密保存；备份含全部留言、举报、账号密码哈希与身份确认码。用户/管理员删除操作见 §9 与 `docs/SECURITY.md`；删除账号/树会级联清理相关数据，但**不会**自动清理你已有的旧备份（请按保留策略处理）。
- **安全加固**：强管理员密码；`.env` 600、`data/` 700；仅开放 80/443（反代模式不暴露 8787）；保持系统与 Node 安全更新；不要将 `.env`、`data/`、备份提交到版本库或公开分享；不要把 `TRUST_PROXY=1` 用在 Node 直接暴露公网的场景。
- **日志与隐私**：应用日志不记录请求体/密码/Cookie/留言正文；反代访问日志按你的合规要求配置保留期限。

---

## 16. 上线前检查清单

- [ ] 服务器已安装可用 Node（≥ 22.13，推荐 24）；`node -v` 正常。
- [ ] 已校验压缩包 SHA-256；`install.sh` 安装成功且健康检查通过。
- [ ] `.env` 已配置且权限 600、属主 `christmas-tree`；`ADMIN_PASSWORD` 为强密码并已妥善保存（或已用 `reset-admin` 重置、旧密码作废）。
- [ ] `PUBLIC_BASE_URL` 为最终 HTTPS 域名；`COOKIE_SECURE=true`；反代时 `TRUST_PROXY=1`、`HOST=127.0.0.1`。
- [ ] 防火墙/安全组只暴露 80/443（直连模式仅暴露应用端口）；8787 仅本机；SSH 安全（密钥登录/禁 root 密码）。
- [ ] `https://域名/` 正常；`/api/health` 正常；`/admin` 可登录；Cookie 带 `Secure`/`HttpOnly`。
- [ ] 用户管理列表可看到身份确认码；重置密码流程按「先核对确认码」执行；确认码迁移（旧库升级）已验证。
- [ ] 已测试举报处理、用户禁用/重置/删除、树屏蔽/恢复/删除。
- [ ] 完成一轮真实流程：注册 → 创建树 → 另一浏览器匿名/署名留言 → 到点自动解锁 → 逐个拆开 → 重读 → 举报 → 管理员处理 → 拆完导出祝福册 PDF（含导出前删除）。
- [ ] 已配置定时备份并**验证一次恢复**；备份异地副本与权限/加密已确认。
- [ ] 浏览器实测：手机（iOS Safari / 微信内置浏览器 / Android Chrome）与桌面 Chrome / Edge；无横向溢出、弹层可关闭、倒计时到点自动更新。
- [ ] 已按运营要求补充隐私政策/用户协议/内容安全服务；ICP/公安备案按需办理。
- [ ] 已记录实际 Node 路径、管理后台账号、服务名、安装目录与备份位置；`journalctl -u christmas-tree` 可查看日志。

---

## 17. 验证范围与已知限制

本次交付（2026-12-15，v1.1.1 补丁）实际验证与未验证项如实记录如下；详细证据与日志见交付目录的 `release/VERIFICATION.md`、`release/UPGRADE-VERIFICATION.md`、`release/evidence/`、`release/BUILD-REPORT.md`、`release/UPGRADE-REPORT.md`、`release/verify.log`（这些构建/验证产物不随压缩包分发）。

**已验证（2026-12-15 实际执行；证据日志见 `release/evidence/`）**

- **1.1.1 完整包**：`scripts/build-release.mjs --skip-build` 重新打包并做真实解压离线启动验证（不执行 `npm install`、不联网）：`/api/health`、首页、首屏 JS、`/admin`、管理员登录、确认码显示/按码搜索、SQLite 落盘、README/docs 本地链接、归档禁止内容/权限；`release/verify.log` 与 `release/BUILD-REPORT.md`。
- **1.1.0 → 1.1.1 升级包**（WSL Arch，nohup 与 systemd 两种）：`upgrade.sh` 成功；Clarity env 写入、页面 meta/CSP 生效、旧用户/旧树数据保留、旧用户登录确认码不变、新前端含 QQ；systemd 服务保持 active；测试后已清理临时服务/用户/目录。证据：`release/UPGRADE-VERIFICATION.md`、`release/evidence/upgrade-nohup-test.sh`、`upgrade-systemd-test.sh`。
- **1.1.1 Clarity/QQ**：Node 生产与 CF Worker 分别以 `CLARITY_PROJECT_ID=abc1234567` 实测 HTML meta、CSP、loader、首屏 JS 含 QQ；未配置时 meta/CSP 不放行（单元测试 + Worker e2e）；`/admin` 不加载策略由 `clarity-init.js` 实现；敏感弹层 mask 已加。
- **1.1.0 基线发布包独立校验（1.1.1 继承；WSL，无 Node 参与）**：`sha256sum -c` 通过；归档 983 条、单一顶层目录 `christmas-tree-1.1.0/`；`install.sh` 与 `deploy/linux/install.sh` 为 `0755`；包含 `docs/` Markdown、19 张截图、`docs/samples/sample-wishes-book.pdf`、`docs/CF_WORKER.md`；未包含 `.env`/`data`/`tests`/`design`/`src`/Docker/Worker 源码/`release/`；无 `.staging/.deps/.verify` 残留。日志：`release/evidence/artifact-check.log`。
- **WSL2 Arch Linux（真实 Linux 内核 + systemd）端到端（1.1.0 基线，1.1.1 继承）**：
  - `--install-node` 首次安装：自动下载 Node 24.24.0 官方二进制并校验 SHA-256、创建专用用户 `christmas-tree`、生成 `.env`/随机管理员密码、权限（`.env` 600 / `data/` 700 / SQLite 600）、生成并启动 `christmas-tree.service`、健康检查、管理员登录、`/admin`、在线备份（`cli.js backup`，600 权限、SQLite 格式）；日志 `wsl-01-fresh-install-systemd-install-node.log`。
  - 最终包覆盖升级 + systemd 验证：**34/34** 通过（服务 active/enabled、User/Group/WorkingDirectory/UMask/MemoryMax/ExecStart、进程用户、权限、健康检查、首页/静态 JS、`/admin`、登录/会话、备份与权限）；日志 `wsl-04-final-upgrade-install.log`、`wsl-05-final-verify-systemd.log`。
  - 幂等重跑：**18/18** 通过（`.env` 哈希不变、`data/` 保留、忽略 `--port`/`--admin-password`、不重复打印密码、PID 变化并重启、原密码仍可登录）；日志 `wsl-06-final-rerun.log`。
  - `--dir` 安全保护：**7/7** 拒绝（`/etc`、`/opt`、`/usr/local`、`/home/wangh`、`/root/tree`、非空无标记 `/opt/not-a-tree`、systemd 下 `/tmp/ct-sys`）；确认无关文件 `/opt/not-a-tree/keep.txt` 未被删除、`/etc` 未被改动；日志 `wsl-07-dir-safety.log`。
  - `reset-admin --password-stdin`：**10/10** 通过（旧密码 401、新密码 200、确认码仍在、`.env` 中 `ADMIN_PASSWORD` 不随重置改写）；日志 `wsl-08-reset-admin.log`。
  - `--domain` 模式（独立目录/18788）：**27/27** 通过（`.env` 为 `HOST=127.0.0.1`/`PUBLIC_BASE_URL=https://tree.example.test`/`COOKIE_SECURE=true`/`TRUST_PROXY=1`；仅监听 `127.0.0.1:18788`；首页 meta 使用 https 域名；登录 Origin 校验通过；`Set-Cookie` 带 `Secure`+`HttpOnly`；携带会话 Cookie 访问 `/api/auth/me` 为 admin 且含确认码；日志含反代下一步提示）；日志 `wsl-09-domain-systemd.log`。
  - `--no-systemd` 非 root（wangh，`/tmp/ct-nohup`，端口 18887）+ 身份确认码旧库迁移：**34/34** 通过（nohup PID/日志/权限/健康检查/首页/静态资源/管理员登录；删除 `recovery_code` 列与唯一索引模拟旧库 → 重跑保留 `.env`/`data` 并启动，自动回填 2 个账号的确认码、唯一索引重建、两个账号均可登录、管理端用户列表可见且互不相同；日志 `wsl-10-nohup-migration.log`）。
  - WSL 重启后服务自启：单元由 `After=network-online.target` 改为 `After=network.target` 后，WSL 重启即 `active` 且健康检查通过（避免 WSL/慢 DHCP 下 wait-online 阻塞）；已验证。
  - 清理：测试 systemd 服务/单元、专用用户、安装目录、nohup 目录、`--install-node` 安装的 Node 与 npm 缓存均已移除；`systemctl is-active` 为 inactive、用户不存在、`/opt` 为空、`node` 不存在；证据日志保留在 `release/evidence/`（`wsl-11-cleanup.log`）。
- **自动化测试**：`npm test` **51/51**（1.1.1）、E2E 桌面 8/8、移动 8/8、截图 1/1；CF Worker 本地 638 断言（1.1.1 dist 复跑）；详见 `docs/TESTING.md` §2.5 与 `docs/CF_WORKER.md`。

**未验证 / 已知限制**

- 未在 Ubuntu/Debian 实机验证 NodeSource/apt 流程（安装器本身不依赖发行版包管理器；`--install-node` 使用官方二进制，已在 WSL Arch 验证）；不同发行版的 `useradd`/`nologin`/`systemctl` 细节可能存在差异。
- **Nginx / Caddy 配置与证书签发未在本机实际运行验证**（本机无 Nginx/Caddy、无公网域名）；示例配置按标准语法编写并经过人工审查，上线前请先在测试机 `nginx -t` / `caddy validate` 并完成一次真实 HTTPS 登录；`deploy/nginx.http-only.conf.example` 仅用于首次证书申请/内网 HTTP。
- 未验证非 x86_64 架构（arm64 等）的 `--install-node` 下载与运行；脚本已映射架构并校验 SHA-256，但仍建议在目标架构测试。
- 未在真实微信内置浏览器 / iOS Safari / 真机网络下回归（见 `docs/TESTING.md`）；分享卡片自定义需公众号 JS-SDK（未接入）。
- Cloudflare Workers 版由独立的 `docs/CF_WORKER.md` 与 `apps/worker/` 说明/测试覆盖；Linux 一键包不包含 Worker 源码，两者数据/账号不互通。
- 不提供 Docker 交付；旧 Docker 部署的迁移步骤为文档说明，未在本次环境实际演练。
- 单实例 SQLite + 进程内限流；不支持多实例水平扩展。
- 安全/合规提醒：本地内容过滤不是完整审核服务；公开运营前请按 §15 完成合规评估。
- **Microsoft Clarity/隐私**：仅验证了 meta/CSP/loader 注入与配置写入，未用真实 Clarity 项目验证数据到达、采样、遮罩效果与保留期；Clarity 的隐私/同意/跨境合规由运营者负责；不启用时不会加载。详见 §7.1 与 `SECURITY.md`。
- **升级包边界**：已验证 1.1.0 nohup / systemd → 1.1.1；未验证跨更早版本、极度自定义的 unit/服务名、升级中途断电的恢复；升级前请备份 `data/`。升级包不含截图/示例 PDF；旧安装的截图目录会保留。
- **开发者 QQ**：`3888648198` 为静态公开联系方式；未验证 QQ 会话链接在各类浏览器/移动端的行为（点击后进入腾讯 QQ 页面，受其服务与隐私政策约束）。

