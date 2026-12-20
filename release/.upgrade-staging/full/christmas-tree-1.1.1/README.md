# Christmas Tree · 把祝福留在时间里

> 一棵只属于你的圣诞树。把祝福挂上枝头，等揭晓的那一天，再一颗一颗拆开。

一个轻量、有仪式感的**纯网页端**圣诞祝福应用：用户用用户名 + 密码注册并种下自己的圣诞树，把链接或邀请海报分享给朋友；朋友无需登录即可署名或匿名挂祝福；所有祝福在揭晓时间之前由服务端严格封存，到点自动解锁，树主人逐个拆开、重读、举报或删除；树上的祝福**没有数量上限**，全部拆完后可导出一份按页记录的 **祝福册 PDF**；树页会标明树的主人；每个账号有唯一的**身份确认码**，用于忘记密码时由管理员核对身份；管理员在 `/admin` 处理举报、管理用户与圣诞树。项目不需要 Docker：提供 Linux 一键安装压缩包（自托管 + SQLite），也附带可直接从 GitHub 导入的 **Cloudflare Workers + D1** 版本。

> 原设计文档面向微信小程序 + CloudBase。按照后续要求，本项目已调整为**纯网页端 + 自托管 Node 服务**（用户名/密码账号体系），不包含小程序与云开发代码；微信小程序相关配置不再需要。页面针对微信内打开与分享做了适配（链接 / 二维码 / 邀请海报 / OG 元信息）。

![Landing page](docs/screenshots/landing-desktop.png)

## 功能

### 访客与树主人

- **用户名 + 密码**注册 / 登录 / 退出 / 修改密码；每人同时拥有一棵圣诞树。
- **身份确认码（新增）**：注册 / 登录后弹出随机确认码（`XXXX-XXXX-XXXX-XXXX`），引导截图 / 复制保存；账号设置里可再次查看。忘记密码时把确认码发给管理员，管理员在后台核对后重置密码（管理员用户列表与重置弹层都会显示该码，也可按确认码搜索用户）。确认码不是登录凭证，不能单独登录或自助重置。
- **树主人标注（新增）**：树页标题附近明确显示树的主人（用户名），访客与树主人都能看到；导出的 PDF 封面同样标注。
- **创建圣诞树**：设置树名与揭晓时间（创建后不可修改）；到点由服务端自动解锁，无需定时任务。
- **分享邀请**：
  - 链接与二维码指向 `/t/<分享码>?wish=1`，朋友打开即自动弹出「挂一颗祝福」弹层；树主人 / 已封存不会弹。
  - **生成并下载带二维码的邀请海报**（1080×1440 PNG）：当前圣诞树与树上现有装饰物、树名、揭晓时间、品牌与可扫描二维码合成一张邀请卡；自动下载，也可预览后长按 / 保存。
  - 复制链接、复制邀请文案、系统分享（`navigator.share` 可用时）。
- **留言（取消礼物上限）**：无需登录；署名（自定义昵称，登录用户默认填用户名）或匿名（统一显示「匿名访客」）；200 字以内、最多 10 行；**每棵树不再限制 48 条**，第 49 条起自动挂到更小的额外装饰层，前 48 条位置不变、删除不重排；成功后装饰物「挂上枝头」动画。
- **留言后引导种树（新增）**：访客给别人的树留言成功后，面板出现「祝福已挂上枝头」引导卡，邀请种一棵自己的树；另有常驻「种一棵我的圣诞树」入口。游客点击后去注册 / 登录并直接落到 `/create`；登录用户无树时可从树页或账号菜单「种一棵我的圣诞树」进入创建；已有树则引导回自己的树。即使只是通过顶部登录返回原树页，也始终能看到这个入口。
- **拆完导出祝福册 PDF（新增）**：树主人拆开全部祝福后，树页出现「导出祝福册 PDF」；弹层列出全部已拆祝福，可**直接逐条删除**不想保留的留言（删除后树页 / 祝福册同步更新），再下载 `christmas-tree-<分享码>-wishes.pdf`：封面（树名、树主人、揭晓时间、祝福数、品牌）+ 每条祝福单独一页（第 N 颗、正文、署名 / 匿名、写于时间）。PDF 在浏览器本地生成，不新增服务端接口。可查看示例：[docs/samples/sample-wishes-book.pdf](docs/samples/sample-wishes-book.pdf)（封面 + 6 条祝福，共 7 页）。
- **封存与揭晓**：揭晓前任何角色都读不到正文；倒计时基于服务端时间，到点页面自动刷新进入揭晓状态。
- **逐个拆开**：树主人点击装饰物，播放暖光 / 旋转拆开动画，再显示留言；可反复重读；全部拆开后显示庆祝状态与「祝福册」收藏。
- **管理自己的树**：改树名、删除整棵树（输入完整树名确认；账号保留可重新种树）、查看已拆进度。
- **举报与删除**：树主人只能对自己已拆开的留言举报（6 类原因 + 补充说明）或删除；未拆开不可读、不可删、不可举报。
- **账号**：修改密码（注销其它会话）、退出登录、查看 / 复制身份确认码。
- **Microsoft Clarity（1.1.1，可选）**：配置 `CLARITY_PROJECT_ID` 后在公开页面加载 Microsoft Clarity（会话回放/分析）；未配置时不加载、不发送数据；`/admin` 不录制；确认码、账号设置、拆信、祝福册、导出弹层已 `data-clarity-mask` 屏蔽；CSP 仅在启用时放行 Clarity 域名。第三方数据与合规说明见 [docs/SECURITY.md](docs/SECURITY.md)。
- **开发者联系方式**：站点页脚与后台页脚显示「开发者 QQ：3888648198」，点击可打开 QQ 会话。
- **反滥用**：低质量留言 / 树名拦截（至少 2 个有效字符，不能全同或短周期重复）；同发送者 24h 重复内容拦截；同发送者跨树 24h 最多 20 条、每树最多 5 条、间隔 6 秒；每账号 24h 最多建树 5 棵；生产 IP 建树 20 棵/日、留言 40 条/分钟 + 120 条/小时；管理员可屏蔽 / 删除树、禁用 / 删除用户。

### 管理后台 `/admin`

- 入口：页脚低调的「管理入口」；管理员登录后账号菜单出现「管理后台」。未登录跳转登录页；普通用户显示无权限并可切换账号；所有管理接口在服务端强制校验管理员角色。
- **概览**：用户、树、有效祝福、已拆开、待处理举报。
- **举报处理**：待处理 / 已处理 / 全部；查看被举报留言正文（含匿名/署名信息，不暴露发送者身份）、所属树与树主人、举报原因/补充说明；忽略举报或二次确认后删除留言；分页。
- **用户管理**：搜索（用户名或**身份确认码**）/ 按角色 / 按状态筛选 / 分页；禁用 / 启用（立即注销会话）、重置密码（弹层先展示身份确认码供人工核对，立即生效并注销会话）、设为 / 取消管理员、删除用户（级联其树，保留其在别人树上的祝福快照）；不能操作自己，至少保留一名可用管理员。
- **圣诞树管理**：搜索（树名 / 分享码 / 树主人）、状态筛选、分页；查看公开页、屏蔽 / 恢复、永久删除（级联留言 / 拆开记录 / 举报）；计数与待处理举报。
- 详细的进入方式、操作说明与权限边界见 [docs/ADMIN.md](docs/ADMIN.md)。

### 设计与体验

- 移动端优先（360–430px 精致可用），桌面端（≥1024px）为从容的贺卡式构图。
- 原创手绘质感圣诞树与 36 个手工上釉 / 金箔装饰物（6 形状 × 6 配色）；自托管 Noto Serif SC 字体子集。
- 深松绿夜色 + 暖金 + 暖纸白 + 深红的安静节日氛围；克制的雪、灯光、挂饰摆动、拆开、海报与 PDF 生成动效；尊重 `prefers-reduced-motion`。
- 新增界面：登录 / 注册后的身份确认码截图引导（深松绿确认卡 + 复制 / 继续）、树页「树主人」标注、留言后的种树引导卡与常驻入口、导出祝福册弹层 + 逐条删除 + PDF 下载。
- 语义化标记、键盘可达、弹层焦点陷阱 / ESC 关闭 / 背景滚动锁定 / 焦点归还、`aria-live` 反馈、触控目标 ≥44px；额外层的小装饰物有独立可点击区域。

| 邀请海报（含二维码，指向留言入口） | 管理后台 · 举报处理 |
| --- | --- |
| ![Invite poster](docs/screenshots/poster.png) | ![Admin reports](docs/screenshots/admin-reports-desktop.png) |

| 树主人 · 封存中（已标注树主人） | 拆开一颗祝福 | 全部拆开 · 祝福册 |
| --- | --- | --- |
| ![Owner locked](docs/screenshots/owner-locked-desktop.png) | ![Reveal](docs/screenshots/reveal-desktop.png) | ![Collection](docs/screenshots/collection-desktop.png) |

| 注册 / 登录后的身份确认码 | 拆完后导出祝福册（可先逐条删除） |
| --- | --- |
| ![Recovery code](docs/screenshots/recovery-code-desktop.png) | ![Export wishes book](docs/screenshots/export-modal-desktop.png) |

| 移动端 · 树主人已解锁 | 移动端 · 访客视角（封存中） | 移动端 · 管理后台 |
| --- | --- | --- |
| ![Mobile owner](docs/screenshots/owner-all-opened-mobile.png) | ![Mobile visitor](docs/screenshots/visitor-locked-mobile.png) | ![Mobile admin](docs/screenshots/admin-reports-mobile.png) |

更多界面截图（着陆页移动端、注册/创建、分享弹层、用户/圣诞树管理）见 [docs/screenshots](docs/screenshots/) 与 [docs/TESTING.md](docs/TESTING.md)。截图与海报中的链接为本地 E2E 环境（`127.0.0.1:8877`）；生产环境会使用 `PUBLIC_BASE_URL` / 实际域名。

## 技术方案

| 层级 | 选型 | 说明 |
| --- | --- | --- |
| 前端 | React 19 + TypeScript + Vite 8 + React Router | 单页应用；`/`、`/login`、`/create`、`/t/:code`、`/admin`；管理后台按路由懒加载 |
| 后端 | Node.js（≥22.13，推荐 24 LTS）+ Express 5 + TypeScript | 同源提供 API 与构建后的静态前端 |
| 数据库 | Node 内置 `node:sqlite`（SQLite，WAL 模式） | 单文件、零外部依赖；适合单实例小流量 |
| 认证 | 用户名 + 密码；`scrypt`（N=16384, r=8, p=1）+ 随机盐；服务端会话 | Cookie HttpOnly / SameSite=Lax / 生产 Secure；会话 token 只存 SHA-256 |
| 内容安全 | 本地规则 + 举报 + 管理员 | 敏感词 / 链接 / 联系方式 / HTML 标记 / 常见混淆变体；**非完整审核服务**，详见安全文档 |
| 美术 | 原创 SVG / PNG + 自托管字体子集 | 无外部图片、无 CDN、无外部字体请求；首屏资源约 435KB |
| PDF 导出 | 客户端 Canvas 渲染 A4 页面 + 懒加载 `jspdf` | 仅在点击导出时加载；不新增服务端接口、不向第三方上传正文；PDF 为按页栅格图 |
| 部署 | 单进程 + SQLite；Linux 一键安装包（`install.sh` + systemd）+ 可选 Nginx/Caddy；**或 Cloudflare Workers + D1** | 1 核 1–2G 服务器即可；无 Docker、无 Redis、无 ORM、无外部对象存储；CF 版见 [docs/CF_WORKER.md](docs/CF_WORKER.md) |

运行时依赖只有 `express`、`compression`、`dotenv` 与内置模块；前端运行时依赖 `react`、`react-dom`、`react-router-dom`、`lucide-react`、`qrcode`；`jspdf` 仅用于按需加载的 PDF 导出。Linux 发布包已包含预构建产物与生产依赖，目标机只需要 Node.js。

### 目录结构

```
apps/web                 React 前端（含管理后台 /admin）
  public/assets          原创美术资产、字体、OG 卡、邀请图标
  src/features/          页面与弹层：landing / auth / create / tree / admin / notfound
  src/components/        品牌、页头、弹层、Toast、树与装饰物等
  src/lib/               API 封装、鉴权上下文、格式化、剪贴板、Toast
apps/server             Express API + SQLite + 静态资源 / SSR meta
  src/auth.ts            密码哈希、会话、Cookie、管理员引导
  src/treeService.ts     树 / 留言 / 拆开 / 举报 / 删除的业务与隐私校验
  src/adminService.ts    举报、用户、树管理
  src/app.ts             路由、限流、Origin/CSP/安全头、静态与 SPA
  src/cli.ts             admin:reset / backup
apps/worker             Cloudflare Workers + D1 版（同一前端 / API 契约）
wrangler.jsonc          CF Workers 部署配置（D1 绑定、静态资源、变量）
packages/core           共享领域层：校验、内容过滤、装饰物布局、DTO 类型、错误码
scripts/                setup、启动、字体子集、冒烟、Linux 发布包构建
tests/e2e               Playwright 端到端（桌面 + 移动 + 整理截图）
docs/                   部署 / 管理 / 安全 / 测试 / API 契约 / 设计简报与截图
design/                 Artisan 源文件、生成器与预览
deploy/linux/           Linux 一键安装脚本与模板（另有 deploy/nginx.conf.example）
release/                生成的 Linux 一键安装压缩包、SHA-256 与验证记录（交付产物，保留在仓库供下载；未加入 .gitignore）
```

## 快速开始

### 本地开发

要求：Node.js ≥ 22.13（推荐 24 LTS；`node:sqlite` 在 22.13 起无需实验 flag）、npm；Google Chrome（仅 E2E 截图/测试需要）。

```bash
npm install
npm run dev
# API: http://127.0.0.1:8787   Vite: http://localhost:5173
```

- `npm run dev` 默认开发模式；若未设置 `ADMIN_PASSWORD`，启动日志会打印**随机开发管理员账号**（每次重启会重置），仅用于本地。
- 也可显式设置 `ADMIN_USERNAME` / `ADMIN_PASSWORD`（8–72 位、含字母和数字）获得固定开发账号。
- 生产构建本地预览：`npm run build && npm start`（默认 production；本机 `http://` 访问需在 `.env` 设 `COOKIE_SECURE=false`）。

### 生产部署 A：Linux 一键安装（推荐，不需要 Docker）

本次交付已生成压缩包 **[release/christmas-tree-1.1.1-linux.tar.gz](release/christmas-tree-1.1.1-linux.tar.gz)**（内含预构建前端 / 后端、运行所需生产依赖、`install.sh`、文档与示例配置；目标机只需要 **Node.js ≥22.13**，不需要 Docker，不需要联网 `npm install`）。把压缩包上传到 Linux 服务器：

```bash
tar -xzf christmas-tree-1.1.1-linux.tar.gz
cd christmas-tree-1.1.1
sudo ./install.sh --domain tree.example.com     # 已配好 HTTPS 反代时用；自动写入域名/Cookie/代理配置
# 或先直接跑起来（自动探测本机 IP，http://<IP>:8787）：
# sudo ./install.sh
# 没有 systemd / 本地试用：
# ./install.sh --no-systemd --dir ~/christmas-tree --port 8787
```

**从 1.1.0 升级（轻量升级包）**：将 **[release/christmas-tree-1.1.1-upgrade-from-1.1.0.tar.gz](release/christmas-tree-1.1.1-upgrade-from-1.1.0.tar.gz)** 上传并解压，执行 `sudo ./upgrade.sh`；默认升级 `/opt/christmas-tree`，保留 `.env` 与 `data/`，无需数据库迁移。可加 `--clarity-project-id <ID>` 同时启用 Clarity，或 `--dir` 指定目录；nohup 安装自动识别。升级前建议备份 `data/`；详细步骤与回滚见 [UPGRADE.md](deploy/linux/UPGRADE-1.1.1.md) 与 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)。升级包也可用完整 1.1.1 包执行 `sudo ./install.sh` 代替（保留 `.env`/`data`）。

- 脚本会：检查 Node（缺 Node 时可加 `--install-node` 自动安装官方 Node 24）→ 复制应用到 `/opt/christmas-tree` → 生成 `.env`（随机强管理员密码，只打印一次）→ 设置权限 → 安装并启动 `christmas-tree.service`（或降级 nohup）→ 健康检查 → 输出访问地址与常用命令。
- `--domain` 只写入 `PUBLIC_BASE_URL=https://<域名>`、`COOKIE_SECURE=true`、`TRUST_PROXY=1`、`HOST=127.0.0.1`；**脚本不会安装/改写 Nginx/Caddy**，请按 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) 配置 HTTPS 反代（示例见 `deploy/nginx.conf.example`、`deploy/Caddyfile.example`）。
- 再次运行 `install.sh` 会更新代码并重启，但保留已有 `.env` 与 `data/`；完整参数（`--public-url`、`--port`、`--dir`、`--admin-*`、`--no-systemd`、`--node-bin` 等）见 `./install.sh --help` 与部署文档。
- 发布包 SHA-256 见 `release/SHA256SUMS`；本地构建：`npm run release`（= 构建 + 打包）。

### 生产部署 B：手工运行（配置环境后直接运行）

```bash
npm ci
npm run setup        # 生成 .env 与随机强管理员密码；记下打印出的账号密码
# 编辑 .env：填写 PUBLIC_BASE_URL 等（见下）
npm run build
npm start            # 默认 production，监听 0.0.0.0:8787
```

### 部署 C：Cloudflare Workers（GitHub 导入后少量配置）

仓库内附带 **Cloudflare Workers + D1** 版本：同一套前端与 `/api/*` 契约，不需要自己的服务器。把仓库推送到 GitHub 后，在 Cloudflare Dashboard 导入、绑定 D1、设置 `ADMIN_PASSWORD` secret 即可运行；最少配置步骤、构建命令、限制与数据说明见 **[docs/CF_WORKER.md](docs/CF_WORKER.md)**（由 `apps/worker/`、根目录 `wrangler.jsonc` 提供）。D1 数据与自托管 SQLite 数据互不相通。

完整部署步骤（Linux 一键安装 / systemd / Nginx / Caddy / HTTP→HTTPS / 备份恢复 / 升级 / 故障排查）见 **[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)**。

### 需要你准备 / 填写的配置

不需要微信 AppID、云开发环境或小程序配置。上线只需要：

| 项目 | 要求 |
| --- | --- |
| Node.js | ≥ 22.13，推荐 24 LTS（`node:sqlite` 在 22.13 起免 flag；22.5–22.12 需 `--experimental-sqlite`，不推荐） |
| 服务器 | 1 核 1–2G 可运行；推荐 2G；需持久化 `DATA_DIR` |
| 域名 + HTTPS | 公网发布建议准备；登录 Cookie 与微信内打开都需要 HTTPS |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | 首次启动管理员；`npm run setup` 会自动生成随机密码。密码需 8–72 位、同时含字母和数字 |
| `PUBLIC_BASE_URL` | 对外 HTTPS 地址（如 `https://tree.example.com`），用于分享 / OG 绝对地址；强烈建议填写 |
| `COOKIE_SECURE` | 默认 production 为 `true`；仅本机 HTTP 测试时设 `false` |
| `TRUST_PROXY` | 使用 Nginx/Caddy 反代时设为 `1`；直接暴露 Node 端口时保持 `0` |
| `DATA_DIR` | SQLite 数据目录（默认 `./data`）；请持久化并定期备份 |
| `PORT` / `HOST` | 默认 `8787` / `0.0.0.0`；仅本机反代时建议 `HOST=127.0.0.1` |
| `BLOCKED_WORDS` | 可选：追加本地内容过滤词（逗号分隔） |
| `CLARITY_PROJECT_ID` | 可选：Microsoft Clarity 项目 ID（约 10 位字母数字）；留空不加载 Clarity、不发送数据。启用后 `/admin` 不录制，敏感弹层已屏蔽；CSP 自动放行 Clarity 域名。第三方数据/合规见 SECURITY |
| 开发者 QQ | 3888648198（页脚点击可联系；仅展示公开联系方式，不参与账号/数据流程） |

`.env.example` 提供了全部变量与注释；`npm run setup` 会生成带随机管理员密码的 `.env`（权限 600，已被 `.gitignore` 忽略）。**不要把 `.env` 提交到仓库。**

管理员入口：`https://你的域名/admin`（或页脚「管理入口」）。首次登录后建议立刻在账号设置修改密码，并保存好自己的身份确认码。忘记管理员密码：见 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) 的「管理员密码与账号恢复」。**用户忘记密码**：让用户提供身份确认码 → 管理员在「用户管理」搜索该码或在重置弹层核对 → 确认后重置（详见 [docs/ADMIN.md](docs/ADMIN.md)）。

## 产品规则速查

| 事项 | 规则 |
| --- | --- |
| 账号 | 用户名 2–20 位（中英文、数字、下划线，大小写不敏感唯一）；密码 8–72 位，含字母和数字；无邮箱/短信，忘记密码由管理员重置 |
| 身份确认码 | 注册时生成 `XXXX-XXXX-XXXX-XXXX`，注册 / 登录后弹层引导截图，账号设置可查看；管理员在用户列表 / 重置弹层可见并可搜索；仅用于人工核对，不能登录或自助重置；当前不支持轮换 |
| 树 | 每人同时一棵；树名最多 30 字符、至少 2 个有效字符（非全同 / 短周期重复）；创建后可改树名；揭晓时间创建后不可修改；必须晚于当前 5 秒、最多 400 天后；树页公开显示树主人用户名；每账号 24h 最多创建 5 棵（删除后重种也计入） |
| 留言 | 仅在揭晓前；游客可留言；树主人不能给自己的树留言；**每棵树无数量上限**；每人每树最多 5 条、间隔 6 秒、跨树 24h 最多 20 条；24h 内重复内容拒绝；至少 2 个有效字符、非全同 / 短周期重复；支持署名 / 匿名 |
| 隐私 | 未解锁时任何角色/接口都读不到正文；管理员后台不提供未举报留言浏览；匿名身份不出现在任何响应 |
| 拆开 | 仅树主人 + 已解锁 + 树有效 + 留言有效；幂等；拆开后反复重读；祝福册仅包含已拆且未删除 |
| 删除 / 举报 | 树主人仅能删除或举报已拆开的留言；拆完全部祝福后可在导出弹层中逐条删除并导出 PDF；管理员可删除被举报留言、屏蔽/删除树；树主人删除树需输入完整树名 |
| 管理员 | 处理举报、管理用户（禁用/启用/重置密码/角色/删除，查看 / 搜索身份确认码）与树（屏蔽/恢复/删除）；不能操作自己；至少保留一名可用管理员 |
| 反滥用 | 低质量内容 / 标题拦截、重复内容拦截、发送者与建树频控；24h 20 条与重复内容记录在持久化 `message_abuse_log`，删留言 / 删树不重置；管理员可屏蔽 / 删除树、禁用 / 删除账号；详见 [docs/SECURITY.md](docs/SECURITY.md) |
| 信任边界 | 管理员可重置用户密码并用其登录，从而读取其树上的留言（含未举报内容）；管理员也能看到用户身份确认码；请只授予可信的人。详见 [docs/SECURITY.md](docs/SECURITY.md) |

## 测试与验证

```bash
npm test               # 构建 core + 51 个单元/集成测试（core 19 + server 32）
npm run test:e2e       # 构建 + Playwright 功能 E2E（桌面 8 + 移动 8）+ 整理截图 1
```

- 单元 / 集成：内容过滤与混淆、低质量 / 重复 / 日限、校验、装饰物布局与额外层；账号 / 会话 / 权限；**身份确认码持久性 / 迁移回填 / 管理端搜索与隔离**；树 / 留言 / 幂等 / 无限上限 / 冷却 / 每日限额 / 建树频控 / 举报状态机；管理员用户/树/举报；Meta 注入回归；**Clarity meta/CSP 启用与禁用回归**；Origin / CSP / 限流等。
- 端到端：着陆 → 注册（**身份确认码弹层**）→ 创建 → 树主人显示 → 分享海报与下载；留言 → 留言后种树引导 → 封存 → 自动解锁 → 逐个拆开 → 重读 → 举报 → 删除 → 祝福册 → **导出 PDF / 导出前删除 / 页数校验**；`?wish=1` 深链；访客留言 → 注册 → 落在 `/create`；管理后台登录（**确认码弹层**）→ 举报 → 用户禁用/启用/重置密码（**核对确认码**）/搜索确认码/删除 → 树屏蔽/恢复/删除；非管理员拒绝；404 等。
- 独立安全审计：v1.0 无 Critical/High，Medium 与 Low 已闭环 / 文档化；v1.1 增量审计覆盖确认码、树主人标注、无限上限、反滥用、PDF 导出与迁移，**Critical 0 / High 0 / Medium 0**；审计 Low 中已修复 24h 限流耐久性（`message_abuse_log`）、用户删除清理、建树 IP 限流后置、反斜杠路径；其余残余与边界记录在 [docs/TESTING.md](docs/TESTING.md) 与 [docs/SECURITY.md](docs/SECURITY.md)。
- **Linux 一键包**：WSL Arch 真实跑通 systemd + `--install-node`（34/34 断言）、幂等重跑（18/18）、`--dir` 安全防护、`--domain` 配置与旧库迁移（34/34）；Windows 离线解压启动验证通过。**1.1.1 升级包**：WSL 上从 1.1.0 实际升级验证（见 `release/UPGRADE-VERIFICATION.md` / `docs/TESTING.md` §6）。**Cloudflare Workers 版**：本地 `wrangler dev` + 本地 D1 全流程 638 条断言通过、`wrangler deploy --dry-run` 通过；真实远程部署未在本地执行。详见 [docs/TESTING.md](docs/TESTING.md) §6 与 [docs/CF_WORKER.md](docs/CF_WORKER.md)。
- 详细测试矩阵、手动验收清单、浏览器/环境限制与截图见 **[docs/TESTING.md](docs/TESTING.md)**。

## 文档

| 文档 | 内容 |
| --- | --- |
| [CHANGELOG.md](CHANGELOG.md) | 版本变更记录（1.1.1 / 1.1.0 / 1.0.0） |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Linux 一键安装包、1.1.0→1.1.1 升级、Clarity 配置、环境变量、systemd / Nginx / Caddy、备份恢复、故障排查、合规清单 |
| [docs/CF_WORKER.md](docs/CF_WORKER.md) | Cloudflare Workers + D1：GitHub 导入步骤、D1 / secret 配置、本地开发、限制与排障 |
| [docs/ADMIN.md](docs/ADMIN.md) | 管理后台入口、功能、操作流程、权限边界与治理建议 |
| [docs/SECURITY.md](docs/SECURITY.md) | 隐私不变量、认证会话、授权矩阵、内容安全、限流、Web 防护、数据生命周期、已知限制 |
| [docs/TESTING.md](docs/TESTING.md) | 测试范围与结果、验收对照、手动清单、审计问题闭环、截图 |
| [docs/API.md](docs/API.md) | API 契约、错误码、前端路由与行为约定 |
| [docs/BRIEF.md](docs/BRIEF.md) | 产品决策、视觉方向、美术资产契约与安全不变量（团队实现依据） |
| [docs/screenshots](docs/screenshots/) | 桌面 / 移动端界面与邀请海报截图 |

## 已知限制与后续方向

- **单实例**：SQLite + 进程内 IP 限流；适合 1 核小流量部署，不支持多实例水平扩展。需要扩容时迁移数据库与共享限流 / 会话存储。账号级 24h 限额与建树记录持久化在 SQLite；IP 级限额重启清零。
- **没有邮箱 / 短信自助找回、2FA、管理员审计日志、角色分级**。忘记密码由管理员核对**身份确认码**后重置；确认码明文存于数据库（管理员需展示）、当前不能轮换/吊销；管理员为受信任角色（重置密码 = 可接管账号，且可查看确认码）。后续可加确认码轮换、admin_audit_log、二次认证、账号管理与内容审核角色拆分。
- **内容安全为本地规则 + 人工举报**，不是完整审核服务；公开运营建议接入腾讯云内容安全（TMS）等合规审核，并保留人工复核。详见 `docs/SECURITY.md`。
- **反滥用边界**：无邮箱/手机验证与人机验证；多账号 / 多 IP 仍可刷量；没有自动封禁、没有独立“举报树”入口；取消 48 上限后单棵树的留言量可能很大（**约 674 条以上**额外装饰物可能出现坐标重叠，仍可点击、不影响数据/导出；极端大流量建议软上限或前置 WAF / 反代限流）。24h 发送限额与重复内容由持久化 `message_abuse_log` 支撑，但升级前历史不回溯；`treeWriteLimiter` 仍在鉴权前按 IP 计数。详见 `docs/SECURITY.md`。
- **PDF 为按页栅格图**：正文不可选中 / 不可搜索（不是文字型 PDF）；文件名使用分享码而非中文树名；生成耗时随祝福数增长。PDF 由用户在浏览器本地生成与保管，请提醒用户不要随意转发。
- **微信内自定义分享卡片**需要公众号 JS-SDK + 域名配置；当前使用页面标题 / OG 元信息，普通链接 / 二维码 / 邀请海报可正常分享。
- 未接入微信登录、小程序、CloudBase（已按需求移除）；未实现图片 / 语音留言、多棵树主题、多人共建、跨年度回顾等后续功能。
- UI 自动化在 Chromium（本机 Google Chrome）验证桌面与移动视口；未在真实微信 WebView、iOS Safari、Firefox 上做真机回归，上线前请按 [docs/TESTING.md](docs/TESTING.md) 手动检查。
- **Linux 一键包**在本机 Windows 环境完成打包、依赖完整性、离线解压启动与接口验证；并在 **WSL Arch Linux** 上真实验证了 `install.sh --install-node` + systemd 全新安装、幂等重跑、`--dir` 安全防护、`--domain` 配置与旧库迁移（证据见 `release/evidence/` 与 [docs/TESTING.md](docs/TESTING.md) §6.1）。未验证真实公网域名 + Nginx/Caddy 的 TLS 终止与云防火墙；正式生产仍建议先在测试机过一遍反代/HTTPS。不提供 Docker 交付。
- **Cloudflare Workers 版**：使用 D1（与自托管 SQLite **数据不互通**）、PBKDF2 密码哈希（与 Node 版 scrypt **不互通**）、IP 限流按 isolate 尽力而为、无本地文件系统/CLI 备份；Worker 免费额度/CPU 限制与 CF 平台条款请自行评估。首次部署需要创建 D1 数据库并设置 `ADMIN_PASSWORD` secret；详见 [docs/CF_WORKER.md](docs/CF_WORKER.md)。CF 版同样支持 `CLARITY_PROJECT_ID` 变量（默认空）。
- **Microsoft Clarity（1.1.1）**：第三方分析/会话回放服务，启用后浏览器会向 Microsoft 域名发送数据并使用 Cookie/本地存储；`/admin` 不加载，确认码/账号设置/拆信/祝福册/导出弹层已屏蔽，但**树页标题、树主人用户名、公开页面操作等仍可能被记录**。是否启用、隐私政策/告知同意/数据跨境与地区合规（如中国大陆、EU）请自行评估；不设置 `CLARITY_PROJECT_ID` 即完全禁用（默认禁用）。Clarity 的实际数据到达、采样与保留策略以 Microsoft 账户设置为准。
- **1.1.1 升级包**：面向 1.1.0 → 1.1.1；复用 `install.sh` 升级流程（保留 `.env`/`data`）；若自定义过服务名/unit 或跨大版本，请优先使用完整 1.1.1 包或按 `UPGRADE.md` 手工处理。升级包不含截图/示例 PDF/源码。

## 联系开发者

- **QQ：3888648198**（点击站点页脚 / 后台页脚的「开发者 QQ：3888648198」可直接打开 QQ 会话；也可在 QQ 中搜索该号码）。
- 反馈问题时请尽量附上：版本号（`1.1.1`）、部署方式（Linux / Cloudflare Workers）、复现步骤、浏览器与截图；**不要发送** `.env`、管理员密码、用户身份确认码或完整数据库。

## 美术与许可

- 圣诞树、36 个装饰物、品牌标、邀请图标与 OG 卡均为本项目**原创** SVG / Canvas 绘制，无外部图片或第三方素材；源文件与生成脚本位于 `design/art-src/`、`design/artisan/`，预览见 `design/art-preview.png`。
- 网页展示字体为 **Noto Serif SC** 子集（SIL Open Font License 1.1），许可证与来源见 `apps/web/public/assets/fonts/OFL.txt`；由 `scripts/subset-fonts.py` 从本地 Noto Serif SC 变量字体子集化。
- 前端依赖的第三方库遵循各自许可证（React、React Router、Vite、lucide-react、qrcode、jsPDF、Express 等）。PDF 导出在浏览器本地生成，不调用外部服务。

---

**Christmas Tree** · 把祝福留在时间里。愿每一句真心话，都被温柔接住。
