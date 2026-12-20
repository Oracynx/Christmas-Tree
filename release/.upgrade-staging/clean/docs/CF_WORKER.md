# Cloudflare Workers + D1 部署指南

本仓库除了 Node.js 单机版（Express + `node:sqlite`）之外，还内置了一套 **Cloudflare Workers + D1** 版本：

- **同一套前端**：直接用 `apps/web/dist`（`assets.directory = "./apps/web/dist"`），不维护第二份 UI。
- **同一套 `/api/*` 契约**：与 [docs/API.md](./API.md) 完全一致（错误码 / `field` / `message`、身份确认码 `recoveryCode`、树主人 `ownerUsername`、无上限祝福与额外装饰层、导出 PDF 所需数据、举报 / 管理后台）。
- **最简部署**：把仓库推到 GitHub → 在 Cloudflare 导入 → 设置一个 `ADMIN_PASSWORD` secret 即可运行；D1 数据库默认由 Wrangler **自动创建**，无需手动建表或执行迁移。
- **1.1.1**：同一套 Worker 也支持可选的 `CLARITY_PROJECT_ID`（Microsoft Clarity）与页脚「开发者 QQ：3888648198」；无需重新配置 D1/secret，重新部署即可（若启用 Clarity，在 Variables 加 `CLARITY_PROJECT_ID`）。
- 代码在 `apps/worker/`，根目录 `wrangler.jsonc` 是唯一 Cloudflare 配置。

---

## 1. 三步上线（GitHub → Cloudflare）

> Worker 名称（`wrangler.jsonc` 的 `name`）与 Cloudflare 项目名必须一致，默认都是 `christmas-tree`。如果导入时 Dashboard 要求/生成了别的名字，请把两边改成同一个。

### 第 1 步：把仓库推到 GitHub

仓库根目录已包含 `wrangler.jsonc`，不需要再生成配置。将当前仓库推送到你的 GitHub 仓库即可。

### 第 2 步：Cloudflare 导入仓库

1. 打开 [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **Create**（Create application）。
2. 选择 **Workers** → **Connect to Git**（或 **Import a repository**），授权并选择你的 GitHub 仓库。
3. 配置项目：
   - **Project name**：`christmas-tree`（与 `wrangler.jsonc` 的 `name` 一致）。
   - **Root directory**：留空（仓库根目录）。
   - **Build command**：`npm run build:worker`
   - **Deploy command**：`npx wrangler deploy`
   - **Preview command**：保持默认即可（不需要预览可忽略）。
4. 保存并部署（Save and Deploy）。Workers Builds 会自动安装依赖并执行构建；构建命令会：构建 `@gift-tree/core` → 构建 `apps/web/dist` → 对 Worker 做 `tsc` 类型检查。`wrangler deploy` 会打包 `apps/worker/src/index.ts` 并上传静态资源。

> 构建命令也可用 `npm run build:core && npm run build:web`（省略 Worker 类型检查），但推荐 `npm run build:worker`，出错更早、更清晰。
>
> **首次部署时 D1 会自动创建**（见第 3 步）。如果构建/部署因 D1 报错，请按第 3 步的手动方案补一个 `database_id` 后重新部署。

### 第 3 步：设置管理员密码（Secret）并（可选）确认 D1

1. 打开刚创建的 Worker → **Settings** → **Variables and Secrets** → **Add**。
   - 类型选 **Secret**，名称 `ADMIN_PASSWORD`，值使用强密码：
     - 8–72 位、同时包含字母和数字、不能有空格、不能与管理员用户名相同。
     - 例如 `MyTree-Admin-2026`。
   - 保存（Save and deploy）。
2. （可选）同一个页面可添加非敏感变量：
   - `ADMIN_USERNAME`：管理员用户名，默认 `admin`（2–20 位中英文/数字/下划线）。不设置即使用 `wrangler.jsonc` 里的 `admin`。
   - `PUBLIC_BASE_URL`：正式访问域名，如 `https://tree.example.com`。用于 `/t/<code>` 的 OG/分享元信息绝对地址，以及跨域来源校验白名单。不设置则使用请求自身的 origin。**不要以 `/` 结尾**（代码会自动去掉尾部斜杠）。绑定自定义域名后建议设置。
   - `BLOCKED_WORDS`：额外敏感词，逗号分隔（与 Node 版 `BLOCKED_WORDS` 相同）。
   - `CLARITY_PROJECT_ID`：Microsoft Clarity 项目 ID（1.1.1 新增；约 10 位字母数字，非密钥）。留空 = 不加载 Clarity、不向 Microsoft 发送数据；填写后公开页面加载 Clarity，`/admin` 不录制，身份确认码/账号设置/拆信/祝福册/导出弹层已屏蔽。可直接改 `wrangler.jsonc` 的 `vars.CLARITY_PROJECT_ID` 或在 Dashboard → Variables 添加（`keep_vars: true` 会保留 Dashboard 变量）。CSP 已允许 Clarity 域名；第三方数据/合规见 [SECURITY.md](./SECURITY.md)。
   - `COOKIE_SECURE`：`1` / `0`，强制 Cookie 的 `Secure` 标记；默认按请求协议决定（HTTPS 自动 `Secure`，本地 `http://localhost` 不加密）。一般不用设置。
3. 访问 Worker 地址（`https://christmas-tree.<你的子域>.workers.dev` 或自定义域名）：
   - 打开 `/api/health`，应返回 `{"ok":true,"now":"…","runtime":"cloudflare-workers"}`。
   - 打开 `/login`，用 `ADMIN_USERNAME` + `ADMIN_PASSWORD` 登录，即可进入 `/admin` 管理后台。

**管理员是懒创建的，已有管理员不会被覆盖：**

- 第一次调用 `POST /api/auth/login`（或 `POST /api/auth/register`）时，若系统里还没有任何管理员且配置了 `ADMIN_PASSWORD`，会用 `ADMIN_USERNAME`（默认 `admin`）创建管理员，并生成身份确认码。
- 如果已经存在管理员：修改 `ADMIN_PASSWORD` secret **不会**重置已有管理员的密码（这是有意设计，避免误改环境变量导致管理员被接管）。此时请在登录后通过账号设置修改密码，或按[第 9 节](#9-管理员密码重置与运维)在 D1 控制台重置。
- 如果没有配置 `ADMIN_PASSWORD`：普通用户注册、登录、建树、留言、拆开、举报等全部正常；**不会创建管理员**；用配置的管理员用户名登录会得到清晰的 `503 ADMIN_NOT_CONFIGURED` 提示（不是模糊的「用户名或密码不正确」）。这不会影响普通账号登录。

---

## 2. D1 数据库：自动创建、手动绑定与初始化

### 2.1 默认：自动 provision（推荐，零手动步骤）

`wrangler.jsonc` 中只声明了 binding 与库名，没有写 `database_id`：

```jsonc
"d1_databases": [
  { "binding": "DB", "database_name": "christmas-tree" }
]
```

- 这是 Wrangler 的 **automatic provisioning**（Wrangler ≥ 4.45，本项目锁定 `wrangler@^4.173.1`）。
- `wrangler dev` 会在本地自动创建 D1 数据库并持久化；`wrangler deploy` 会在你的 Cloudflare 账号下创建名为 `christmas-tree` 的 D1，并把它绑定到 Worker。
- 通过 **GitHub / Dashboard** 部署时，D1 会被创建并保持绑定，但返回的 `database_id` **不会写回仓库**。后续再次推送仍会沿用同一个已绑定数据库（可在 Dashboard → Storage & Databases → D1 看到它）。
- 在本机用 CLI 执行 `npx wrangler deploy` 时，Wrangler 会把自动创建的 `database_id` 写回 `wrangler.jsonc`（属于正常现象，提交与否均可；不提交也会持续复用）。
- 自动 provision 目前是 Cloudflare 的 open beta。若你的账号/组织不允许，或部署时没有自动创建 D1，请用下面的手动方案。

### 2.2 手动方案（自动创建失败 / 想显式管理时）

1. Dashboard → **Storage & Databases** → **D1** → **Create database**，名称 `christmas-tree`；或在本机执行：
   ```bash
   npx wrangler d1 create christmas-tree
   ```
   复制返回的 `database_id`（UUID）。
2. 编辑根目录 `wrangler.jsonc`，在 `d1_databases` 项中补上：
   ```jsonc
   "d1_databases": [
     {
       "binding": "DB",
       "database_name": "christmas-tree",
       "database_id": "<粘贴你的 UUID>"
     }
   ]
   ```
3. 提交并推送（Dashboard 部署）或重新执行 `npm run deploy:worker`（CLI 部署）。
4. **不需要**手动建表：Worker 会在第一次数据库请求时自动建表（见 2.3）。如果希望提前建好，也可以执行：
   ```bash
   npx wrangler d1 execute christmas-tree --remote --file=apps/worker/migrations/0001_init.sql
   ```

> `database_id` 不是必需的（Wrangler 会尝试自动 provision）；如果保留 `database_name` 但写错/写了一个不存在的 UUID，部署或运行时就会出错，请确保二者对应。

### 2.3 表结构自动初始化（无需 migration 步骤）

- 表结构定义在 `apps/worker/src/db.ts` 的 `SCHEMA`；`apps/worker/migrations/0001_init.sql` 是供手动执行/查阅的等价 SQL。
- **首次数据库请求**（含首次访问 `/`、`/login` 等 SPA 页面，因为需要注入 meta）会在当前 isolate 内执行一次 `CREATE TABLE IF NOT EXISTS` 批次（`ensureSchema`），之后复用该 isolate 内的完成状态；失败会重置并在下次请求重试。
- 所有语句都是幂等的，多个 isolate 首次并发执行也安全；不需要 `wrangler d1 migrations apply`，也不需要 `PRAGMA`/WAL。
- 表：`users`、`sessions`、`trees`、`tree_creation_log`、`messages`、`opened_messages`、`reports`，及唯一索引/普通索引（含 `messages` 的活跃幂等唯一索引、`reports` 的每留言单 pending 唯一索引）。
- 与 Node 版 schema 的差异：
  - `users.recovery_code` 为 `NOT NULL UNIQUE`（每个账号必定有确认码）；
  - `messages.content_key` 存 `meaningfulText(content)`，用于在单条 SQL 内原子执行「24h 重复内容」拦截；
  - D1 没有 `PRAGMA foreign_keys/WAL/user_version`；外键仅作声明，**删除/级联全部在 `db.batch()` 里显式完成**（不依赖 D1 是否强制外键）：删除树时显式删 `reports → opened_messages → messages → trees`；删除用户时显式断开其留在别人树上的留言（`sender_key = 'deleted:' || id`、`sender_user_id = NULL`）再删除其树/留言/拆开记录/举报/会话/建树记录。
- 本地 D1 数据存放在 `--persist-to` 目录（默认 `.wrangler/state`）下的 `v3/d1/miniflare-D1DatabaseObject/*.sqlite`。

---

## 3. 本地开发与验证

### 3.1 环境准备

```bash
npm install
cp .dev.vars.example .dev.vars     # 填入 ADMIN_PASSWORD（本地专用，已被 .gitignore 忽略）
npm run build:worker               # 构建 core + web/dist + typecheck worker
npm run dev:worker                 # = wrangler dev，默认 http://127.0.0.1:8787
# 端口被占用时：npx wrangler dev --port 8791
```

- `.dev.vars` 放在仓库根目录（与 `wrangler.jsonc` 同级），`wrangler dev` 会自动读取；也可以用 `--var ADMIN_PASSWORD:...` 临时注入。
- 本地首次启动会自动创建本地 D1（存在 `.wrangler/state` 或 `--persist-to` 目录），不需要 `wrangler d1 create`。
- 不要提交 `.dev.vars` / `.wrangler/`（已加入 `.gitignore`）。
- 本地验证时前端静态资源由 Worker 直接提供，**不需要**再单独启动 Vite 或 Node 服务；`npm run dev:worker` 一个进程即可访问 `http://127.0.0.1:8787/`。

### 3.2 自动化本地 E2E 脚本

仓库附带 `apps/worker/scripts/e2e-local.mjs`，对真实运行的 `wrangler dev` 做 HTTP 级全流程验证，并通过 `node:sqlite` 直接检查/微调本地 D1（时间窗口、级联、哈希存储等）。要求 Node ≥ 22.13（仓库 `engines` 已要求），因为使用内置 `node:sqlite`。

```bash
# 终端 1：启动 Worker（使用独立持久化目录与已知管理员密码）
npx wrangler dev --port 8791 --persist-to .wrangler/state \
  --var ADMIN_PASSWORD:Admin-2026-test --var ADMIN_USERNAME:admin

# 终端 2：运行验证（默认 base-url=http://127.0.0.1:8791，persist-to=.wrangler/state）
npm run test:worker:local
# 或显式：
node apps/worker/scripts/e2e-local.mjs --base-url http://127.0.0.1:8791 --persist-to .wrangler/state
```

脚本会使用带随机后缀的用户名/树名和按场景隔离的 `CF-Connecting-IP`（仅本地测试用），重复运行不会互相干扰；管理员密码需与启动参数/`.dev.vars` 一致。覆盖内容见[第 8 节](#8-本地验证记录与未实测项)。

### 3.3 只跑标准命令

```bash
npm run build:worker      # build:core + build:web + typecheck:worker
npm run typecheck:worker  # tsc -p apps/worker/tsconfig.json --noEmit
npm run dev:worker        # wrangler dev
npm run deploy:worker     # build:worker + wrangler deploy（本地 CLI 部署）
npm run cf:hash-password -- 'NewAdminPass9' admin   # 生成 PBKDF2 哈希 + D1 重置 SQL（见第 9 节）
```

CLI 部署到 Cloudflare（不想用 GitHub 集成时）：

```bash
npx wrangler login
npx wrangler d1 create christmas-tree        # 若不用自动 provision；把 UUID 填进 wrangler.jsonc
npx wrangler secret put ADMIN_PASSWORD       # 交互输入管理员密码
npm run deploy:worker
```

> 首次 `wrangler deploy` 若没有 `database_id` 会自动创建 D1 并写回配置；如果你已经手动创建过同名库，建议直接填 `database_id`，避免歧义。

---

## 4. 请求路由：Worker、静态资源与 SPA

`wrangler.jsonc` 关键配置：

```jsonc
"main": "apps/worker/src/index.ts",
"compatibility_date": "2026-12-15",
"assets": {
  "directory": "./apps/web/dist",
  "binding": "ASSETS",
  "run_worker_first": true,
  "not_found_handling": "single-page-application"
}
```

- `run_worker_first: true`：所有请求先进入 Worker。Worker 负责：
  - `/api/*`：完整 API；
  - `/t/<code>`、`/`、`/login`、`/create`、`/admin` 及无扩展名的前端路由：读取 `apps/web/dist/index.html`，按路由注入 `<title>` / description / OG / Twitter meta 后返回（`Cache-Control: no-cache`），因此刷新任意前端路由都可用；
  - `/assets/*` 与带扩展名的文件：通过 `env.ASSETS.fetch(request)` 交给静态资源绑定，并补上安全头与缓存策略；
  - 其它：与 Node 版一致的 404 / SPA 行为。
- 安全响应头（与 Node 版生产环境一致，API 与静态资源都带）：`Content-Security-Policy`（同源脚本、`style-src 'unsafe-inline'`、`img-src 'self' data: blob:`、`frame-ancestors 'none'` 等）、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: strict-origin-when-cross-origin`、`Permissions-Policy`、`Cross-Origin-Opener-Policy: same-origin`。
- 缓存：带内容哈希的 `/assets/*-<hash>.js|css` 为 `public, max-age=31536000, immutable`；其它 `/assets/*` 为 7 天；HTML 为 `no-cache`；API 一律 `no-store`；`/api/health` 也为 `no-store`。
- `/api/health`：`GET /api/health` → `200 {"ok":true,"now":"<ISO>","runtime":"cloudflare-workers"}`；会执行一次 `SELECT 1` 检查 D1 连通性。D1 不可用时返回 `503 {"ok":false,"now":…,"runtime":"cloudflare-workers","error":{"code":"INTERNAL_ERROR","message":"数据库连接失败，请检查 D1 绑定 DB 是否正确配置"}}`。它不初始化 schema、不读业务数据。
- 非规范路径（以 `//` 开头或含 `/./`、`/../`）返回 `404 {"error":{"code":"NOT_FOUND","message":"接口不存在"}}`（与 Node 版一致；注意浏览器/客户端 URL 规范化可能先把 `..` 折叠掉）。
- `/t/<code>` 的标题/OG：与 Node 版 `apps/server/src/meta.ts` 相同逻辑——树有效时使用树名；被屏蔽/不存在时使用通用「圣诞树」标题，不泄漏被屏蔽树名；未知路径为「页面找不到」。`PUBLIC_BASE_URL` 存在时 OG 绝对地址使用它，否则使用请求 origin。标题/描述都做 HTML 转义，防止 meta 注入；树名中的 `&`、引号等会正确转义。
- 与 Node 版的细微差别：
  - `/index.html` 直接请求时本版返回带默认标题的 SPA HTML（Node 为静态文件原文）；浏览器正常访问路径不受影响。
  - 带扩展名的缺失文件请求返回纯文本 `404 Not found`（同 Node）；`/assets/*` 缺失同样 404。
  - 由于所有请求先过 Worker，静态资源请求也会计入 Worker 调用次数/CPU（见限制）。若想减少调用，可把 `run_worker_first` 改成只匹配 `/api/*` 与 `/t/*` 的数组，但那样其它页面路由由静态资源 SPA fallback 直接返回、不会注入按路由 meta，也不会附带 Worker 的 CSP/安全头（需要自行用 `_headers`），不推荐为了省调用量牺牲这些。

---

## 5. 与 Node 版的契约一致性

- 所有 `/api/*` 路径、方法、请求体字段、响应 JSON 结构、错误 `code` / `field` / `message`、HTTP 状态码与 `Retry-After` 均按 [docs/API.md](./API.md) 与 `apps/server` 的行为实现（逻辑逐项对照，校验顺序也保持一致）。前端 `apps/web` 无需任何改动。
- 保留的身份/隐私语义：
  - 非树主人 / 未解锁：公开树详情只有装饰物元数据（无正文、无昵称、无发送者、无 `opened*` 字段）；`GET /api/trees/:code` 对访客不返回任何留言正文；管理员访问树页按普通访客处理。
  - `POST .../open` 与 `GET .../collection`：必须登录 + 树主人 + 已解锁 + 树未屏蔽 + 留言有效；`open` 幂等；`collection` 仅返回已拆开且未删除的留言，按拆开时间升序。
  - 匿名留言 `displayName` 固定 `匿名访客`；内部 `sender_key` / `sender_user_id` 不出现在任何 API 响应（含管理后台）。
  - `ownerUsername` 公开；`recoveryCode` 仅在注册 / 登录 / `/api/auth/me`（本人）与 `GET /api/admin/users`（管理员）返回；管理端可按确认码（带/不带连字符、大小写不敏感、长度 ≥4 的字母数字子串）搜索。
  - 管理员只能通过举报列表看到被举报留言正文；`open` / `collection` 对非树主人返回 `403 NOT_TREE_OWNER`；不存在「浏览全部留言」接口。
  - 删除用户：其自己的树/留言/拆开记录/举报/会话/建树记录级联删除；其留在别人树上的留言保留（昵称快照不变），内部发送者引用置空（`sender_key='deleted:<messageId>'`、`sender_user_id=NULL`）。
  - 删除树（树主人或管理员）：显式级联删除留言、拆开记录、举报；`tree_creation_log` 保留（用于建树频控，删除后重种也计入）。
  - 留言软删除：`messages.status='deleted'`，从计数/树页/祝福册中消失；树主人删除已拆留言时，该留言的待处理举报置为 `dismissed`；管理员 `remove_message` 软删除并置为 `actioned`，同时关闭该留言其它 pending 举报。
  - 无上限祝福：没有 `maxMessages` / `TREE_FULL` / `TREE_EXACT`；slot 单调递增（`max(slot)+1`，已删除行仍占 slot），删除留言不会移动/重排其它装饰物；前 48 条基础槽位，之后由 core 的 `ornamentForSlot` 确定性分布到更小额外层（`scale` 0.60 → 0.40）。
  - 导出 PDF 是纯客户端功能（`apps/web` 的 `wishPdf` / jsPDF / Canvas），Worker 只提供与 Node 版相同的数据接口和静态资源，未新增服务端导出接口，也不把正文发给第三方。
- 与 Node 版**有意不同**的地方：
  - 密码哈希：`PBKDF2-SHA256`（150,000 次迭代，随机 16 字节盐，格式 `pbkdf2$150000$<salt-b64url>$<hash-b64url>`）；Node 版是 `scrypt$...`。两套哈希互不兼容，数据也不互通（见第 7 节）。
  - 管理员未配置/配置无效时：登录管理员用户名返回 `503 ADMIN_NOT_CONFIGURED`（Node 版生产环境是启动即失败）。`ADMIN_NOT_CONFIGURED` 原本就是 `packages/core` 保留的错误码，前端会直接展示 `message`。
  - 管理员是「懒创建」：在首次登录/注册请求时创建（Node 为启动时）；已存在管理员永不覆盖。
  - IP 限流是 **isolate 内存**、尽力而为；Node 版是单进程内存，同样不跨实例，但 Node 单实例是全局的，Workers 会按 isolate 分散（见第 6 节）。
  - 树创建的生产级 IP 日限（20/24h）在 Workers 上**始终生效**（包括 `wrangler dev`）；Node 版仅在 `NODE_ENV=production` 生效。
  - 同源 `Origin` 校验在 Workers 上**始终生效**（只要请求带 `Origin` 头）；Node 版仅生产环境生效。本地 `wrangler dev` 浏览器请求自带同源 `Origin`，不会误伤；非浏览器客户端无 `Origin` 也放行。
  - `/api/health` 多了 `runtime` 字段并做 D1 连通性检查（见第 4 节）。
  - 请求体解析在路由限流/鉴权之后进行（Node 的 `express.json` 在路由之前），因此「无权限 + 坏 JSON」这类组合的**错误优先级**可能与 Node 略有差别；所有正常前端的请求不受影响，坏 JSON / 超大 / 错误 charset 仍分别映射为 400 `VALIDATION_ERROR` / 413 `PAYLOAD_TOO_LARGE` 等。
  - `LAST_ADMIN` 与 Node 一样是防御性分支：由于不能改自己、且操作者本身必须是活跃管理员，正常 API 流程下不会触发（保留实现）。
  - `PUBLIC_BASE_URL` 非法时 Worker 记录一次警告并忽略（Node 启动即报错），不阻塞运行。
- 管理员重置密码 / 删除用户 / 删除树同样没有应用层审计日志（与 Node 相同）；管理员是受信任角色，且可通过重置密码 + 登录读取任意树留言（见 [docs/SECURITY.md](./SECURITY.md) 的边界说明）。

---

## 6. 防滥用与限额

**持久化（D1）限额与 Node 版一致，跨 isolate / 重启有效：**

| 维度 | 限制 | 实现 |
| --- | --- | --- |
| 每发送者 / 每棵树 | 最多 5 条活跃留言；两条之间 ≥ 6 秒 | `messages` 查询 + 单条条件 INSERT 原子守卫 |
| 每发送者跨树 | 24h 最多 20 条；24h 内相同/近似内容拒绝（忽略大小写、空白、标点、emoji） | `messages` + `content_key`；单条条件 INSERT 原子守卫 |
| 每账号建树 | 24h 最多 5 棵（删除后重种也计入） | `tree_creation_log` + 条件 INSERT + 同批写入日志 |
| 每账号同时树数 | 1 棵 | `trees.owner_id UNIQUE` |
| 幂等 | 同发送者 + 同树 + 同 `clientRequestId` 的活跃留言返回 200 同一装饰物 | 活跃留言上的部分唯一索引 + 冲突后重查 |
| 举报 | 每条留言同时最多 1 条 pending | 部分唯一索引 + 冲突后重查 |
| 身份确认码 | 16 位、80 位熵、唯一 | `users.recovery_code UNIQUE` + 冲突重试 |
| 树编码 / 用户 ID / 留言 ID | 随机且唯一 | 唯一约束 + 冲突重试（树编码最多 8 次） |
| 内容校验 | 低质量 / 重复 / 链接 / 联系方式 / 敏感词 / 树名 / 昵称 / 举报说明 | 复用 `@gift-tree/core` 的 `validateContent` / `validateTitle` / `validateNickname` / `checkTextSafety` 等 |

并发安全：建树、注册、幂等留言、举报都用 D1 唯一约束 + 重试/重查收敛；消息写入把「slot = max+1」与全部发送限额放在**同一条 INSERT … SELECT … WHERE** 中；建树把「24h 次数检查」放在条件 INSERT 中，并在同一 `batch` 里写 `tree_creation_log`；删除/级联均在 `db.batch()` 事务中完成。

**IP 级限流（isolate 内存、尽力而为，非全局）：**

| 场景 | 限制 | 说明 |
| --- | --- | --- |
| 注册 | 10 次/小时/IP | 仅当前 isolate 计数 |
| 登录 | 60 次/10 分钟/IP；同一用户名失败 10 次/10 分钟后失败请求 429（先验密再计数，正确密码仍可登录并清零，避免恶意锁号） | 与 Node 同策略 |
| 改密 | 20 次/15 分钟/IP | |
| 留言 | 40 次/分钟 + 120 次/小时/IP | 游客清 Cookie 仍受 IP 约束（跨 isolate 不保证） |
| 建树 / 树写 | 20 棵/24h/IP；树写 30 次/10 分钟/IP | Workers 上始终生效 |
| 树主人操作（open/collection/delete/report） | 180 次/分钟/IP | |
| 管理接口 | 300 次/分钟/IP | |
| 请求体 | 16 KiB | 超出 → 413 `PAYLOAD_TOO_LARGE` |

> **重要边界**：Cloudflare Workers 会在多台机器上运行多个 isolate，`rate-limit.ts` 的 `Map` 只在当前 isolate 内有效，isolate 被回收/重新部署后清零；同一 IP 的请求可能落到不同 isolate，因此 IP 限额是**近似值**，不能当作全局硬限额。真正跨实例的防护是上面的 D1 持久化限额；公开运营建议再加 Cloudflare WAF / Rate Limiting / Turnstile（或前置网关限流）。
>
> IP 取 `CF-Connecting-IP`（Cloudflare 边缘设置、客户端不可伪造）；本地 `wrangler dev` 没有时回退 `X-Forwarded-For` 首项或 `127.0.0.1`。不要在没有 Cloudflare 代理的链路里信任这些头。

---

## 7. 数据、兼容性与平台限制

- **Microsoft Clarity（可选，1.1.1）**：设置 `CLARITY_PROJECT_ID` 后公开页面会加载 `https://www.clarity.ms/tag/<ID>` 并可能向 Microsoft 发送会话/使用数据；`/admin` 不加载，敏感弹层已 `data-clarity-mask`，但公开页面的树名、树主人用户名、操作路径等仍可能被记录（输入框默认被 Clarity 屏蔽）。请按适用法律与隐私政策告知/取得同意；不设置即完全禁用（默认空）。CF 版 CSP 始终允许 Clarity 域名（与 Node 版“仅启用时放行”略有差异；脚本只在配置 ID 时加载）。
- **D1 与 Node 版 SQLite 数据不互通**：表结构、连接方式不同（D1 是托管 SQLite；Node 版是本地 `data/tree.sqlite`）。不能把 `tree.sqlite` 直接导入 D1，也没有内置迁移工具；如需迁移请自行写脚本（导出 → 转换 → `wrangler d1 execute --remote` 导入），注意密码哈希格式不同（scrypt vs PBKDF2），用户需要重置密码或重新生成哈希。**两套部署不要共用同一份数据**。
- **密码哈希不同**：Node 版 scrypt 哈希在 Worker 中无法验证（`verifyPassword` 只接受 `pbkdf2$...`）。从 Node 迁移用户时必须重置密码（管理员可在后台逐个重置；`npm run cf:hash-password` 可生成 PBKDF2 哈希用于 D1 控制台重置）。
- **无文件系统 / 无 `node:sqlite` / 无 Node 内置模块**：Worker 只使用 Web 标准 API（`fetch`、Web Crypto、`TextEncoder`、`URL` 等），**不需要** `nodejs_compat` 兼容标志，也没有 Node 依赖。所有持久化在 D1，限流计数在 isolate 内存。
- **无状态、无本地日志文件**：日志走 Workers Logs / `wrangler tail`（`wrangler.jsonc` 已开启 `observability.enabled`）；代码只记录方法/路径/错误消息，不记录密码、Cookie、请求体或留言正文。`console.error` 可在 Dashboard → Worker → Logs 或 `npx wrangler tail` 查看。
- **管理员运维**：没有 Node 版的 `npm run admin:reset` CLI；用第 9 节的 D1 控制台 / `cf:hash-password` 方案，或登录后在账号设置改密。
- **免费额度 / CPU**：Workers 免费计划通常为 100,000 请求/天、10ms CPU/次调用（具体以 Cloudflare 当前价格页为准）；D1 免费额度通常为 5M 行读/天、100k 行写/天、5GB 存储。本应用：
  - 每次请求通常只有 1–6 次 D1 查询，静态资源经 `run_worker_first` 也会触发一次 Worker 调用（但不查 D1）；
  - **PBKDF2 150,000 次**在 Workers 上由原生 Web Crypto 执行，登录/注册/改密/重置会占用明显 CPU。若你的账号在免费计划上遇到 `1102`/CPU 超限（登录失败、日志显示 exceeded CPU），建议升级到 Workers Paid（30 秒 CPU），或在 `apps/worker/src/crypto.ts` 降低 `PBKDF2_ITERATIONS`（例如 100,000）并同步重新生成已有管理员哈希（新用户会自动使用新迭代数；旧哈希按其存储的迭代数验证，仍可登录）。**不要降到不安全的值。**
  - 单次请求的 D1 查询数都远低于平台限制；无队列/定时任务；没有 Durable Objects。
- **静态资源限制**：`apps/web/dist` 约 56 个文件、远低于单文件 25 MiB / 20,000 文件限制；构建产物随 Worker 版本原子发布，旧版资源与旧版 Worker 保持版本一致。
- **`run_worker_first: true` 的取舍**：所有请求（含静态文件与健康检查）都计为 Worker 调用；换来的是统一的 CSP/安全头、按路由 meta、`/t/<code>` 的 OG 注入，以及不依赖浏览器 `Sec-Fetch-Mode` 的确定性 SPA 行为。
- **`/api/health` 与 D1**：健康检查会查询 D1；如果 D1 故障会返回 503（便于监控发现）。若你希望探活完全不依赖 D1，可改成直接返回 ok，但本仓库默认选择「带数据库连通性检查」。
- **时区/时间**：全部用 UTC ISO 字符串与服务器 `new Date()`；`unlockAt` 校验、解锁、封存、冷却、24h 窗口均由 Worker 服务端时间决定；与 Node 版一致。
- **未实现（与 Node 版相同）**：邮箱/短信验证、找回密码、2FA、第三方登录、管理员操作审计、自动内容审核服务、图片留言、多实例共享 IP 限流、D1 备份自动化。忘记密码由管理员核对身份确认码后重置；管理员请使用强密码并控制人数。
- **D1 一致性**：本实现没有使用 D1 Read Replication / Sessions API，所有读写都走主库；单条语句与 `batch` 是原子的。跨请求并发由唯一约束、条件 INSERT 与 `batch` 收敛（见第 6 节）。
- **外键**：D1 是否强制外键因配置而异；本实现不依赖它（显式删除），保留 `REFERENCES` 仅作说明/额外保护。

---

## 8. 本地验证记录与未实测项

**环境（2026-12-15）：**

- `wrangler@4.173.1`（加入根 `devDependencies`，`package-lock.json` 已更新）；`workerd@1.20261208.1`。
- `wrangler.jsonc`：`compatibility_date: "2026-12-15"`（当前官方文档示例日期，`wrangler deploy --dry-run` 与 `wrangler dev` 均接受；无需 `compatibility_flags`）。
- 本机：Windows、Node `v24.14.0`、npm `11.9.0`。
- 测试命令：`npx wrangler dev --port 8791 --persist-to <临时目录> --var ADMIN_PASSWORD:Admin-2026-test --var ADMIN_USERNAME:admin`，用 `apps/worker/scripts/e2e-local.mjs` 实测。

**已实测（真实 `wrangler dev` + 本地 D1，全部通过，638 条断言，0 失败；日志无 500/未捕获错误）：**

- 静态/SPA/安全头：`/`、`/login`、`/create`、`/admin`、未知路径刷新返回 HTML 与正确标题；`/t/<code>` 按树名注入 `<title>`/`og:title`/`og:url`/`og:image`（仅注入一组 meta）、HTML 转义（标题含 `&`/引号）、被屏蔽/不存在树用通用标题、`/t/` 大写/小写；带哈希 JS/CSS 的 immutable 缓存、SVG 7 天缓存、缺失资源/缺失扩展名 404；CSP、X-Frame-Options、nosniff 等头；`HEAD /`；`/index.html`；非规范 `//api/health` JSON 404；跨源 `Origin` → `403 ORIGIN_MISMATCH`、同源/无 Origin 放行；无 CORS 头。
- 健康检查：`GET /api/health` 200 `{ok:true, now, runtime:'cloudflare-workers'}`；`POST /api/health` 404。
- 认证：注册（201、`recoveryCode` 格式/唯一/持久化、会话 Cookie `HttpOnly; SameSite=Lax; Path=/` 本地无 Secure、`gt_visitor`）、登录（返回同一确认码、错误密码/不存在用户统一 401）、`/me`（本人可见确认码、未登录 `{user:null,tree:null}`）、登出（清 Cookie、幂等）、改密（错误当前密码、弱新密码、同密码、保留当前会话/注销其它会话、旧密码失效）、用户名失败限流（10 次 401 → 429 + `Retry-After`，正确密码仍可登录并清零）、注册/登录输入校验（JSON 坏/数组/标量/charset/超 16KiB、保留用户名、密码=用户名等）、用户/管理员会话 TTL（14 天 / 12 小时）、会话仅存 SHA-256、密码只存 `pbkdf2$150000$...`。
- 树生命周期：建树（201、树名空白规范化、低质量/链接/时间校验、`TREE_EXISTS` 优先、未登录 401）、公开/树主人视图字段（`ownerUsername`、`ownerView`、`viewer` 四态、 ornaments 主人/访客字段差异、无正文/无 `maxMessages`）、改树名、删除确认（`confirmTitle` 字段错误）、删除后 404 / `me.tree` 清空 / 可重种、每账号 24h 建树 5 次（删除重种计入，第 6 次 429、`tree_creation_log` 保留 5 条）、非树主人/管理员/未登录权限边界。
- 留言与拆开：内容/昵称/`anonymous`/`clientRequestId` 校验与错误 `field`；低质量、链接、手机号、敏感词、HTML；匿名忽略昵称；登录用户省略昵称默认用户名；树主人不可留言；幂等重放（200、同 ornament、不重复占额度、重放仍校验内容）；6 秒冷却、每树 5 条、24h 重复内容（`重复的祝福` vs `重复的祝福！`）、24h 跨树 20 条（2 条真实 + 18 条预置，第 21 条 429）；无 48 条上限（预置 48 条 + 第 49 条 201、额外层 scale 0.4–0.6、无 `TREE_FULL`/`TREE_EXACT`）；删除已拆留言不移动第 49 个装饰物、slot 保持 48；未解锁时任何接口不泄漏正文/昵称/匿名留言信息（公开、主人、管理员树视图）；`open` 幂等与 `TREE_LOCKED`/`NOT_TREE_OWNER`/`AUTH_REQUIRED`/`TREE_SEALED`/`MESSAGE_NOT_FOUND`；`collection` 排序/计数/`allOpened`；未拆留言不可删/不可举报（`MESSAGE_NOT_OPENED`，举报先校验已拆再校验 reason）；删除已拆/已删留言幂等与计数。
- 举报与管理端：举报校验（reason/detail）、重复举报 200 幂等同 id、树主人 `reportPending`；管理员举报列表只含被举报留言正文（不含未举报 m3、不含发送者用户名/游客 visitor id、不含密码哈希）、`pendingCount`/分页/`status=pending|resolved|all` 与非法 status 400；`dismiss` / `remove_message`（软删留言、`actioned`、关闭其它 pending）、已处理 409、不存在 404、非法 action 400；树主人删除带 pending 举报的留言 → 举报 `dismissed`；`GET /api/admin/overview` 字段与加总；用户列表（分页、用户名搜索、`recoveryCode` 带/不带连字符、大小写不敏感、部分码、`%` 通配符转义、role/status 过滤、非法过滤 400、无密码哈希/正文）；按码搜索；重置密码（字段校验、不能重置自己、旧会话失效、旧密码失效、新密码可登录）；禁用/启用（会话失效、`ACCOUNT_DISABLED`）；角色升降级（会话失效、权限即时变化）；自我操作保护（禁用/降级/删除/重置均拒绝）；用户删除级联（自有树/留言/拆开/举报/会话/建树记录清除；留在别人树上的留言保留、`sender_key='deleted:<id>'`、`sender_user_id=NULL`、昵称快照不变、可被树主人拆开、不暴露旧用户名）；树管理（按 shareCode/标题/树主搜索、status 过滤、非法状态 400、屏蔽后公开/主人/留言/拆开/改删全部 `TREE_BLOCKED`、恢复、管理员删除级联、被屏蔽树 meta 不泄漏标题、删除后列表/404/`me.tree`）；管理员接口未登录 401 / 普通用户 403 / 未知道路 401/403/404。
- 并发：并发注册同名 → 一个 201 一个 409（单行）；并发建树 → 一个 201 一个 409 `TREE_EXISTS`（单树单日志）；并发同 `clientRequestId` 留言 → 一个 201 一个 200 幂等（只落一行、同 ornament）；以上均通过。
- IP 限流（本地通过 `CF-Connecting-IP` 按场景隔离）：注册 10 次/小时/IP（第 11 次 429 + `Retry-After`）；登录 60 次/10 分钟/IP（第 61 次 429）；留言 40 次/分钟/IP（第 41 次 429，40 条入库）；建树 20 棵/24h/IP（第 21 次 429）。
- 本地配置：`--var` 注入与 `.dev.vars` 加载均实测；无 `ADMIN_PASSWORD` 时普通功能正常、管理员登录 `503 ADMIN_NOT_CONFIGURED`、不创建管理员；`ADMIN_PASSWORD=short` 时管理员登录 `503 ADMIN_NOT_CONFIGURED`（提示配置无效）、普通功能正常；`npm run cf:hash-password` 生成的哈希写入 D1 后，Worker 可用新密码登录（Node `crypto.pbkdf2Sync` 与 Web Crypto PBKDF2 兼容），旧密码 401。
- 构建/打包：`npm run typecheck:worker` 通过；`npx wrangler deploy --dry-run` 通过（读取 56 个静态文件、Worker 约 123 KiB / gzip 29 KiB、绑定 `DB`/`ASSETS`/`ADMIN_USERNAME`）；`wrangler dev` 正常启动并服务。
- D1 初始化：首个 SPA/API 请求自动建表（实测 `sqlite_master` 中 7 张表 + 全部索引）；并发/重试安全（失败重置 lazy promise）。
- 说明：E2E 在 `apps/web/dist` 的 13:31 构建上运行（含 owner/无限层/PDF 前端资源）；导出 PDF 为纯前端能力，Worker 只保证同契约数据与静态资源可访问。
- **1.1.1 复跑**：在 1.1.1 dist（含 `clarity-init.js`、QQ 页脚、Gift 相关前端）上再次运行 `e2e-local.mjs`：**638 断言全过**；另以 `--var CLARITY_PROJECT_ID:abc1234567` 实测 `/` 注入 clarity meta、CSP 含 Clarity 域名、`/assets/clarity-init.js` 200、首屏 JS 含 `3888648198`；未配置时无 clarity meta（e2e 覆盖）。

**未实测 / 需在真实 Cloudflare 环境确认：**

- 真实 `wrangler deploy` 到 Cloudflare 账号、Dashboard GitHub 集成的构建/部署流水线、**远程 D1 automatic provisioning**（本地 `wrangler dev` 的本地自动建库已实测；远程自动创建依赖账号权限与 beta 状态；失败时按 2.2 手动补 `database_id`）。
- 自定义域名 + HTTPS 下的 `Secure` Cookie 实际浏览器行为（本地 http 下已测不带 Secure；`COOKIE_SECURE` 逻辑为按协议自动判断）。
- 浏览器端 Playwright 全流程对 Worker 的测试（本次为 HTTP 级 E2E + 静态 HTML/资源验证；前端代码与 Node 版完全相同，Node 版有 Playwright 套件）。若需浏览器验收，可在 `playwright.config.ts` 中把 baseURL 指向 `wrangler dev` 地址，或按 docs/API.md 的手工流程走一遍。
- 免费计划 10ms CPU 下 PBKDF2 150k 的实际表现（本地 CPU 不受 Workers 免费额度限制）；如遇 CPU 超限按第 7 节处理。
- 多 isolate / 真实边缘分布下 IP 限流的实际近似程度（设计上明确为 per-isolate 尽力而为）。
- 真实环境 `PUBLIC_BASE_URL` 与 OG 抓取（本机未设置该变量时用请求 origin 已测；逻辑与 Node 版相同）。
- 远程 D1 控制台执行 `cf:hash-password` SQL、D1 备份/恢复；`wrangler tail` / Dashboard Logs 的展示。
- 大数据量下的查询性能（当前每次树详情会拉取全部有效留言用于装饰物；与 Node 版相同，适合个人/小规模使用，单树数千条以上建议评估）。

---

## 9. 管理员密码重置与运维

**正常方式**：管理员登录后，在账号设置里修改密码（`POST /api/auth/change-password`，保留当前会话、注销其它会话）。修改 `ADMIN_PASSWORD` secret 不会覆盖已有管理员。

**忘记管理员密码 / 配置丢失时**（在 Cloudflare Dashboard → **Storage & Databases** → **D1** → `christmas-tree` → **Console** 执行 SQL）：

1. 本机生成新的 PBKDF2 哈希与 SQL：
   ```bash
   npm run cf:hash-password -- 'NewAdminPass9' admin
   ```
   （第二个参数是管理员用户名，默认 `admin`；密码需 8–72 位、含字母和数字、无空格。）
2. 把输出的 `UPDATE users SET password_hash = '…' WHERE username_key = 'admin' AND role = 'admin';` 和 `DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username_key = 'admin');` 粘贴到 D1 Console 执行。
3. 用新密码登录管理员账号。哈希是单向的；命令会打印哈希与 SQL，请勿把输出留在公共日志里。

**其他运维：**

- 管理员用户名/密码在首次登录或注册时懒创建；`ADMIN_USERNAME` 被普通用户占用时会记录日志且不创建管理员（不会覆盖普通用户）；此时请改用其他 `ADMIN_USERNAME` 或先在后台/控制台处理该用户。
- 清空所有会话：D1 Console 执行 `DELETE FROM sessions;`（所有用户需重新登录）。
- 清空全部数据（谨慎，不可恢复）：依次 `DELETE FROM reports; DELETE FROM opened_messages; DELETE FROM messages; DELETE FROM trees; DELETE FROM sessions; DELETE FROM tree_creation_log; DELETE FROM users;`（或删除整个 D1 后重新部署，让 Worker 自动重建 schema 并重新懒创建管理员）。
- 备份：Dashboard → D1 → `christmas-tree` → **Backup** / 或 `npx wrangler d1 export christmas-tree --remote --output backup.sql`。备份包含密码哈希、身份确认码、留言正文与举报信息，请按敏感数据保护。
- 日志：`npx wrangler tail`；代码日志不含正文/密码/Cookie；D1 错误只记录错误消息。
- 修改管理员用户名：没有重命名接口；请在 D1 Console 更新 `users.username` / `username_key`（同时更新 `ADMIN_USERNAME` 配置），或新建管理员后降级旧管理员。改配置 `ADMIN_USERNAME` **不会**重命名已有管理员（已有管理员优先，`ensureAdmin` 不会覆盖）。

---

## 10. 故障排查

| 现象 | 可能原因与处理 |
| --- | --- |
| 构建失败：Worker 名称不匹配 | Dashboard 项目名必须与 `wrangler.jsonc` 的 `name`（`christmas-tree`）一致；改成一致后重试。 |
| 部署报 D1 / 数据库错误 | 自动 provision 未生效或 `database_id` 错误。按 2.2 手动创建 `christmas-tree` 并填 `database_id`；确认绑定名是 `DB`。 |
| 打开站点 404 / 空白 / 旧资源 | 确认 Build command 为 `npm run build:worker`、`apps/web/dist` 已生成；确认 `assets.directory` 相对仓库根目录正确；清缓存/重新部署。 |
| 管理员登录返回 503 `ADMIN_NOT_CONFIGURED` | 未设置 `ADMIN_PASSWORD` secret，或密码不符合要求（8–72 位、字母+数字、无空格），或管理员初始化失败（看 Logs）。按第 1 步设置 secret 后重试；已有管理员不会被覆盖。 |
| 管理员登录 401，但 secret 正确 | 可能之前已经创建过管理员（secret 改动不覆盖已有管理员）；用旧密码登录、账号设置改密，或按第 9 节重置。也可能是 `ADMIN_USERNAME` 与实际管理员用户名不一致（配置变更不重命名旧管理员）。 |
| 普通用户能正常用，但 `/admin` 无权限 | 用管理员账号登录；普通用户访问 `/api/admin/*` 返回 `403 FORBIDDEN` 是预期行为。 |
| 写请求返回 403 `ORIGIN_MISMATCH` | 通过自定义域名/反代访问时 `Origin` 与请求 Host 不一致。设置 `PUBLIC_BASE_URL` 为正式访问地址（或在同一域名下访问）；非浏览器客户端不发送 `Origin` 不受影响。 |
| 登录后 Cookie 不生效 / 频繁掉登录 | 通过 HTTPS 访问时 Cookie 自动带 `Secure`；确保使用 `https://` 而不是混合内容。本地 `http://localhost` 不应强制 `COOKIE_SECURE=1`。检查浏览器是否阻止第三方/无 SameSite 问题（本应用为同源）。 |
| 登录/注册很慢或报 CPU 超限（1102） | PBKDF2 150k 在免费计划 10ms CPU 下可能吃紧；升级 Workers Paid 或按第 7 节降低迭代数。 |
| 请求偶发 429 `RATE_LIMITED` | 命中 IP 限流（isolate 内，重启/换 isolate 会清零）或账号级限额；`Retry-After` 给出等待秒数。留言 429 请区分 `MESSAGE_RATE_LIMITED`（每树 5 条 / 6 秒 / 24h 20 条 / 重复内容，持久化）与 `RATE_LIMITED`（IP）。 |
| 刷新 `/t/<code>` 或 `/admin` 404 | 确认 `assets.run_worker_first` 与 `not_found_handling: "single-page-application"` 未被改掉；`apps/web/dist/index.html` 存在且构建成功。 |
| `/t/<code>` 标题不更新 / 分享卡片旧标题 | 检查树名、是否被屏蔽；`PUBLIC_BASE_URL` 是否设置正确；社交平台会缓存 OG，需要重新抓取。 |
| 本地 `wrangler dev` 启动失败 / 下载 workerd 失败 | 首次运行需下载 workerd（本机已随 `wrangler` 安装成功）。网络受限时可用镜像/代理重试；仍不行时可用 Node 版或按 `apps/worker/scripts/e2e-local.mjs` 的思路用 mock D1 做单元测试（本次已实测真实 wrangler，不依赖 mock）。 |
| 本地端口被占用 | `npx wrangler dev --port 8791`（避开已占用端口）；`--inspector-port` 可另行指定。 |
| 本地 D1 数据想清空 | 删除 `--persist-to` 目录（默认 `.wrangler/state`），或删 `.wrangler/state/v3/d1`；下次启动自动重建。 |
| D1 与 Node 版数据想合并 | 不支持直接合并。两套数据独立；密码哈希不同，需重置密码（见第 7 节）。 |
| 用户忘记密码 | 管理员在后台用户列表/重置弹层核对身份确认码后重置；确认码不是登录凭证，接口不校验确认码（线下流程，与 Node 版相同）。 |

---

## 11. 相关文件

| 文件 | 说明 |
| --- | --- |
| `wrangler.jsonc` | Worker 名称、入口、`compatibility_date`、`assets`（`apps/web/dist`、`ASSETS`、`run_worker_first`、SPA fallback）、D1 绑定 `DB`、`vars`（`ADMIN_USERNAME`）、`keep_vars`、observability。 |
| `apps/worker/src/index.ts` | Worker 入口：`/api/*` 路由、静态资源/SPA/meta 处理、错误与安全头、`/api/health`。 |
| `apps/worker/src/db.ts` | D1 schema、懒初始化（`ensureSchema`）、查询/批处理辅助、唯一冲突判定。 |
| `apps/worker/src/auth.ts` | PBKDF2 账号/会话、管理员懒创建（`ensureAdmin`）、身份确认码分配、改密。 |
| `apps/worker/src/crypto.ts` | Web Crypto：PBKDF2-SHA256、SHA-256、随机数、base64url、等时比较。 |
| `apps/worker/src/cookies.ts` | Cookie 解析/序列化、`gt_session` / `gt_visitor`、Secure 策略。 |
| `apps/worker/src/tree.ts` | 树、留言、幂等、拆开、祝福册、删除、举报与限额。 |
| `apps/worker/src/admin.ts` | 管理后台：概览、举报、用户、树（屏蔽/恢复/删除）、级联。 |
| `apps/worker/src/queries.ts` / `model.ts` | 查询与行映射（返回结构与 Node 版一致）。 |
| `apps/worker/src/http.ts` | 上下文、JSON 响应/错误、请求体解析（16KiB/JSON/charset）、Origin 校验、CSP/安全头、IP 获取。 |
| `apps/worker/src/meta.ts` | `/t/<code>` 等路由的标题/OG 注入与 HTML 转义。 |
| `apps/worker/src/rate-limit.ts` | isolate 内存固定窗口限流器（注册/登录/留言/建树/管理端等）。 |
| `apps/worker/migrations/0001_init.sql` | 等价的建表 SQL（可选手动执行；正常无需运行）。 |
| `apps/worker/scripts/e2e-local.mjs` | 本地真实 Worker E2E 验证脚本（`npm run test:worker:local`）。 |
| `apps/worker/scripts/hash-password.mjs` | 生成 PBKDF2 哈希 + D1 重置 SQL（`npm run cf:hash-password`）。 |
| `.dev.vars.example` | 本地 `wrangler dev` 变量示例（复制为 `.dev.vars`，已 gitignore）。 |
| `package.json` | 根脚本：`build:worker`、`dev:worker`、`deploy:worker`、`typecheck:worker`、`test:worker:local`、`cf:hash-password`；根 devDependency `wrangler`。 |
| `docs/API.md` / `docs/SECURITY.md` | 与 Node 版共用的 API 契约与安全模型（本版遵循同一套不变量）。 |
