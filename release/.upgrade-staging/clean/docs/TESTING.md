# 测试、验收与质量记录

本文档记录自动化测试范围、验收对照、手动检查清单、独立安全审计结论与已知限制。

## 1. 快速运行

```bash
npm test             # 构建 core + 单元/集成测试（Vitest，Node 环境）
npm run test:e2e     # 构建 + Playwright 端到端（桌面 + 移动，使用本机 Google Chrome）
npm run test:e2e:only  # 不重新构建，仅跑 Playwright（需已 build）
```

- E2E 使用独立临时数据目录 `test-results/e2e-data`（每次启动清空）、独立端口 `8877`（`E2E_PORT` 可改）；不会触碰 `data/` 下的真实数据。
- **每个项目注册数上限**：注册接口限制 10 次/小时/IP；功能套件每个项目（桌面 / 移动）恰好注册 10 个账号（含管理测试的 5 个），截图用例在独立服务进程中运行，因此 `npm run test:e2e:only` 会把桌面功能、移动功能、桌面截图分成三段、各自重启服务。若改动测试导致新增注册，请相应拆分或调整。
- Playwright 使用本机已安装的 **Google Chrome**（`channel: 'chrome'`），不下载浏览器；需要 Chrome 已安装。
- 测试管理员：`admin / Admin-2026-e2e`（仅 E2E 启动脚本注入；不存在于源码或生产默认值中）。
- 截图：E2E 过程截图写入 `test-results/screens/`；用于文档的整理截图位于 `docs/screenshots/`。

## 2. 自动化测试

### 2.1 单元 / 集成（51 个，全部通过）

| 文件 | 数量 | 覆盖 |
| --- | --- | --- |
| `packages/core/src/__tests__/core.test.ts` | 19 | 内容安全（常规、链接、手机号、联系方式、敏感词、扩展词、零宽/空格/繁体/全角/分隔符/leet/`[.]`/`。`/`.ru`/裸 IP/字母 O 手机/HTML 标记/混淆变体、误伤回归）；**低质量文本/树名**（至少 2 个有效字符、非全同/短周期重复、emoji/符号/单字）；用户名/密码/树名/昵称/留言/揭晓时间/请求 id/举报字段/删树确认/分页校验；装饰物 48 基础槽位 + **无上限额外层**（48+、1000、50000 槽位在界内、更小 scale、确定性、非法负/小数）；`meaningfulText`（重复内容归一化） |
| `apps/server/src/__tests__/tree.test.ts` | 16 | 注册/登录/登出/重复用户名/保留名；**身份确认码**（格式、跨登录持久、仅本人与管理员可见、公开树不含、管理员按码搜索）；失败登录限流且正确密码不被锁死；改密撤销其它会话；创建树与一人一棵、**建树频控 5 次/24h**、改树名、删树确认；树 / 消息完整隐私生命周期（未解锁、非树主人、管理员均读不到正文；解锁自动生效；open 幂等；collection；举报/删除规则；跨树隔离）；`ownerUsername` 公开；输入校验；**低质量留言/树名**；幂等、冷却、每树 5 条；**>48 无上限与额外层、删除不重排**；**重复内容、跨树 24h 20 条**；匿名身份不泄漏；举报-忽略-再报-删除、树主人删除联动关闭举报；坏 JSON / 坏 charset / 超大请求体 |
| `apps/server/src/__tests__/admin.test.ts` | 10 | 管理接口未登录 401 / 普通用户 403；用户搜索/筛选/分页/LIKE 转义；**用户列表含确认码**；禁用/启用与即时会话撤销；重置密码、提升/降级与撤会话、自我保护、错误参数；删除用户级联自己的树、保留别人树上的留言并切断发送者引用、用户名可复用；树列表/搜索/筛选/计数；屏蔽/恢复（树主人与访客均不可访问、举报保留）；删除树级联举报并允许树主人重建；举报筛选/分页/重复处理/校验；生产 Origin 拦截、CSP/安全头；**Clarity 配置时 CSP 放开 Clarity 域名、未配置/非法时不放开**；生产缺少管理员引导凭据时拒绝启动、已有管理员不被覆盖 |
| `apps/server/src/__tests__/migration.test.ts` | 1 | **旧库升级**：无 `recovery_code` 的 users 表 → 自动加列、为旧用户回填唯一确认码、唯一索引、重开不变；按旧 schema 创建的用户不丢数据 |
| `apps/server/src/__tests__/meta.test.ts` | 5 | SSR meta：清除模板默认 meta 后只注入一份；`$&` / `` $` `` / `$'` / `</title><script>` 不破坏 HTML；HTML 属性转义；无 `<title>` / `</head>` 模板降级；**Clarity project id：仅有效配置时注入、非法/注入值忽略** |

> `npm test` 会先执行 `npm run build:core`，确保服务端引用最新共享领域层。

### 2.2 端到端（Playwright：8 个功能用例 × 桌面 + 移动，另 1 个桌面截图用例）

> `npm run test:e2e:only` 依次执行三段：桌面功能用例、移动功能用例、桌面截图用例；每段都重启服务并使用全新的临时数据库，因此注册 IP 限流（10 次/小时）不会在用例/项目之间互相影响；`visual.spec.ts` 只运行一次并生成 `docs/screenshots/`。单独运行截图：`npx playwright test --project=desktop --grep "curated product screenshots"`。若只手动运行单个项目且要包含截图用例，请确认该次运行内总注册数不超过 10，或分开运行。

| 用例 | 桌面 | 移动 | 断言要点 |
| --- | --- | --- | --- |
| 着陆 → 注册 → 创建 → 树主人封存视图 + 分享/海报 | ✓ | ✓ | 标题/CTA；注册提交后出现**身份确认码弹层**（格式校验、截图提示、继续）→ 进入创建；创建后 `/t/<code>?share=1` 自动打开分享弹层；树页显示**树主人用户名**；链接含 `?wish=1`；二维码；**生成邀请海报**：自动下载文件名、preview 实际 decode、`download` 属性、保存的 PNG 为 1080×1440；关闭后 URL 清理；账号设置可再次看到**同一确认码**、账号菜单有「我的圣诞树」无「种一棵」；树名修改；普通用户账号菜单无管理入口；页脚管理入口；刷新后仍封存 |
| 留言 → 封存 → 自动解锁 → 逐个拆开 → 重读 → 举报 → 删除 → 祝福册 → 导出 PDF | ✓ | ✓ | 访客无需登录；锁定期间公开/树主人 DOM 中均无正文；点击未解锁装饰仅提示、不出现 reveal；`?wish=1` 自动弹留言弹层并清理 query；匿名开关隐藏昵称；提交后新装饰物 + toast + 数量；**留言后出现 `wish-followup` + 游客 CTA 指向 `/login?mode=register&intent=create` + 常驻 `tree-own-cta`，关闭引导后仍存在**；到点**自动**变为已解锁（不刷新页面）且访客端变为封存；拆开动画后显示正文；举报 → 待处理；重读同文；未全部拆开时**无导出入口**；删除确认 → 数量/装饰物减少；全部拆开后庆祝；祝福册仅包含已拆且未删除的留言；访客解锁后仍无正文；**导出弹层列出 2 条 → 直接删除 1 条（确认）→ 导出 PDF**：文件名 `christmas-tree-<code>-wishes.pdf`、`%PDF-` 头、2 页（封面 + 剩余 1 条）、页面/装饰物同步减少 |
| **留言 → 注册引导 → 确认码 → `/create`** | ✓ | ✓ | 访客在别人树上留言后 `wish-followup` 可见；点击 CTA → `/login?mode=register&intent=create`（注册 Tab）；注册后先看到确认码弹层（格式校验 + 截图提示）→ 继续 → 落在 `/create`；以新账号（无树）回到原树：`tree-create-cta` 指向 `/create`、账号菜单出现 `account-create-tree`、点击后进入创建页 |
| 未知树 & 未知路由 | ✓ | ✓ | `tree-error[data-error-kind=not-found]`；404 页面与返回入口 |
| 登录/注册校验错误 | ✓ | ✓ | 注册前端校验错误；切 Tab 后登录失败显示「用户名或密码不正确」（含 Tab 切换竞态回归） |
| 非树主人边界（API + 页面） | ✓ | ✓ | 树主人不能给自己留言；游客/非主人不能 open；未解锁 open 返回 `TREE_LOCKED`；锁定树 API 响应不含正文 |
| 管理后台：举报/用户/树 | ✓ | ✓ | `/admin` → 登录页 `next=/admin` → 管理员登录（**管理员也要先经过确认码弹层**）；待处理 2 条；忽略一条、删除另一条（确认弹层 + 正文展示）；树状态与计数；用户搜索、**确认码可见**、**按确认码搜索**、禁用（登录 403、树仍公开）、启用、重置密码（弹层展示同一确认码，旧密码 401/新密码 200）、删除；树搜索、屏蔽（公开 403）/恢复（200）、永久删除（404）；概览收敛；退出登录回登录页 |
| 非管理员访问后台 | ✓ | ✓ | 普通用户登录后确认码弹层继续 → `/admin` 显示无权限、无数据；「切换账号」退出并回登录页 |

| 截图用例（`visual.spec.ts`，仅桌面） | ✓ | skip | 用中文演示账号（林晚 / 阿澈 / 小满 / 周周）与 6 条祝福生成整理截图：着陆页桌面/移动、注册、**身份确认码弹层**、创建、树主人未解锁/已解锁/全部拆开（含树主人标注）、访客未解锁移动端、拆信、祝福册、分享弹层（含海报预览）、下载的 1080×1440 邀请海报、管理后台举报/用户（含确认码）/树（桌面）与举报（移动）；**导出弹层/PDF 截图可选**（由 E2E 运行验证，不强制入截图集） |

> 桌面项目：1440×1000；移动项目：390×844、DPR 2、触摸模拟。E2E 等待真实揭晓时间（约 18 秒）以验证「无需刷新自动解锁」；每个项目独立数据。功能用例桌面约 1.4 分钟、移动约 1.4 分钟；截图用例约 1 分钟。
>
> 说明：在开发/协作期间曾观察到 E2E 页面白屏，经定位是**测试与 `vite build` 并发**导致 `dist` 短暂替换（非应用缺陷）。最终验收在稳定构建上运行；如你在 CI 中运行，请确保 `test:e2e` 的构建步骤与其它构建任务串行。
>
> 期间通过 E2E 发现并修复的真实缺陷：
> - `CreatePage` 在 `/create` 上因 `user && !tree` 反复请求 `/api/auth/me`（形成轮询循环）；创建完成瞬间某个 in-flight refresh 返回新树，触发 guard 重定向到 `/t/<code>`，偶发覆盖 `/t/<code>?share=1`，使分享弹层不出现。已删除该轮询 effect。
> - 生产 CSP 的 `img-src` 未包含 `blob:`，导致邀请海报预览 `<img>` 被拦截（下载仍成功）；已加 `blob:`。
> - 登录/注册切换 Tab 时 `useEffect([mode])` 在输入后清空密码，造成「请输入密码」；已改为在 `switchMode()` 内同步清理。
> - `?share=1` / `?wish=1` 的清理 effect 与打开 effect 存在时序竞争；已用初始状态 + `shareWasOpenRef` + 关闭后清理修复。
> - 登录失败限流曾被用于锁死管理员；已改为「先验密、仅失败计数、正确密码仍可登录」。

### 2.3 验收标准对照（原 PRD 第 11 节）

| 验收项 | 实现与验证 |
| --- | --- |
| 创建自己的圣诞树 | UI + API + E2E；每人一棵；创建后分享弹层自动打开 |
| 分享访问他人的树 | 链接 `/t/:code?wish=1`、二维码、邀请海报、系统分享；游客打开自动弹留言弹层 |
| 实名或匿名留言 | 署名昵称 / 匿名「匿名访客」；匿名对树主人、管理员、所有接口隐藏身份；无需登录 |
| 留言显示为装饰物 | 前 48 个基础槽位锥形布局 + 额外层（无上限）；服务端确定性映射；提交后挂载动画；E2E 校验数量与气泡；>48 用集成测试覆盖 |
| 解锁前无法读取 | 服务端强制：树详情、open、collection、举报均校验；未解锁返回 `TREE_LOCKED`；E2E 校验 DOM 无正文；管理员接口无未举报正文入口 |
| 到点自动解锁 | 服务端时间判断，无定时任务；倒计时到 0 自动重新拉取；E2E 不刷新页面验证状态切换 |
| 树主人逐个拆开 | 点击装饰 → 640ms 暖光/旋转 → 留言卡；幂等；E2E 验证逐个与全部拆开 |
| 拆开后再次阅读 | 重读已拆装饰立即显示；祝福册（collection）列出所有已拆未删除；E2E 验证 |
| 非树主人无法读取 | 401/403 `NOT_TREE_OWNER`；管理员直连 403；E2E + 集成测试 |
| 基本内容审核与举报机制 | 本地敏感词/链接/联系方式/HTML/混淆变体过滤；树主人举报 6 类原因；管理员忽略/删除；屏蔽/删除树；E2E + 集成测试；局限性见 SECURITY |
| **管理页面（新增要求）** | `/admin` 受保护；页脚与账号菜单入口；举报、用户、圣诞树管理；E2E 覆盖 |
| **用户名/密码登录与树管理（新增要求）** | 注册/登录/改密；管理员重置密码；树主人改树名、删树；E2E + 集成测试 |
| **响应式 UI（新增要求）** | 移动优先 + 桌面布局；桌面/移动两个 Playwright 项目；手动截图检查 |
| **二维码 + 邀请海报（新增要求）** | 分享弹层二维码 + 1080×1440 海报；二维码指向 `/t/:code?wish=1` 自动弹留言框；自动下载 + 预览 + 保存；E2E 验证下载、文件名、preview 解码 |
| **身份确认码（v1.1）** | 注册/登录后弹层截图引导；账号设置可查看；管理员用户列表/重置弹层展示、按码搜索；旧库迁移回填；确认码不能登录/自助重置；公开接口不泄漏；E2E + 集成 + 迁移测试 |
| **树主人标注（v1.1）** | `ownerUsername` 公开；树页 `tree-owner-name` 桌面/移动可见；PDF 封面标注；E2E + 视觉截图 |
| **取消礼物上限（v1.1）** | 移除 48 上限与 `maxMessages` / `TREE_FULL`；前 48 位置不变、额外层更小、删除不重排、slot 只增；>48 集成测试；E2E 覆盖 3 条常规路径与 PDF 导出 |
| **拆完导出 PDF + 导出前删除（v1.1）** | 仅全拆后出现入口；导出弹层逐条删除（确认）；下载 `christmas-tree-<code>-wishes.pdf`（封面 + 每祝福一页）；客户端懒加载生成；E2E 验证 PDF 头/页数/文件名/删除同步 |
| **留言后种树引导（v1.1）** | 留言成功出现引导卡 + 常驻入口；游客 CTA → 注册/登录 → `/create`；登录用户无树 CTA → `/create` + 账号菜单入口；E2E 覆盖 |
| **反滥用（v1.1）** | 低质量内容/标题、重复内容、跨树 24h 20 条、每账号 24h 建树 5 棵、生产 IP 建树日限、留言 IP 限流；管理员屏蔽/删除/禁用；集成测试 + 文档（残余风险见 SECURITY） |
| **Linux 一键安装（v1.1）** | 无 Docker；`release/christmas-tree-1.1.1-linux.tar.gz` + `install.sh`；预构建产物 + 生产依赖；解压后仅需 Node ≥22.13（推荐 24 LTS）；systemd / 无 systemd 降级；1.1.0→1.1.1 另有轻量升级包 + `upgrade.sh`；详见 DEPLOYMENT 与发布说明 |
| **轻量 & 1C1G/2G** | 单进程 Node + SQLite + 静态资源；运行时依赖 4 个；首屏 JS 约 138KB gzip + CSS 约 17KB gzip（jsPDF / html2canvas 仅在导出时按需懒加载为独立 chunk）；首屏资源约 435KB；内存目标 ≤512MB（systemd 配置） |

### 2.4 v1.1.0 最终验收结果（2026-12-15）

| 项 | 结果 |
| --- | --- |
| `npm test` | **49/49 通过**（5 个测试文件；core 19 + server 30） |
| `npm run typecheck` | core / server / web / worker 全部通过 |
| E2E 功能（桌面） | **8/8 通过**（含确认码弹层、树主人标注、留言后引导→注册→创建、拆完→导出前删除→PDF 2 页、管理端确认码搜索/重置） |
| E2E 功能（移动） | **8/8 通过** |
| 整理截图（`visual.spec.ts`） | **1/1 通过**；生成 `docs/screenshots/` 19 张 + `docs/samples/sample-wishes-book.pdf`（封面 + 6 条祝福，7 页，约 0.87MB） |
| 构建体积 | 首屏 JS `index-t1xatxWS.js` 456KB（gzip 138KB）；CSS 84KB（gzip 17KB）；`jspdf` / `html2canvas` 为独立懒加载 chunk，未进入首屏预加载 |
| PDF 实测 | 生命周期用例：删除 1 条后剩 1 条 → 2 页（封面 + 1）；`%PDF-` 头、文件名 `christmas-tree-<code>-wishes.pdf`；示例 7 页 / 7 张 JPEG；逐页目视正常 |
| 旧库迁移 | `migration.test.ts` 通过；审计独立用 v1.0 旧库实测自动补列、回填确认码、建日志表、旧树/留言/登录/位置/重启幂等 |
| 反滥用 | 单测 + 审计独立实测：低质量/重复/6s/每树 5/24h 20（删树重建不重置）/建树 5/24h/生产 IP 建树 20/日/注册 10/h/留言 40/min+120/h/登录失败 10 等 |
| Linux 一键包 | 见 §6 与 `release/` 发布说明（最终包路径/SHA256/验证项） |
| Cloudflare Workers 版 | `wrangler dev` 本地 D1 全流程脚本 **638 条断言通过**；`wrangler deploy --dry-run` 通过；`typecheck:worker` 通过；lead 独立 curl 验证 health / 注册确认码 / ownerUsername / 低质量 400 / 留言 / admin 登录 + 按码搜索 / SPA meta；真实远程部署未在本地执行（见 §6 与 [CF_WORKER.md](CF_WORKER.md)） |

> 说明：完成审计 Low 修复（`message_abuse_log`、`tree_creation_log` 清理、建树 IP 限流后置、反斜杠 404、Tree 标题文档）后，已重新 `npm run build` 并完整重跑上述 E2E；本表为最终构建的结果。审计完整报告要点见 §3.3。

### 2.5 v1.1.1 补丁验收结果（2026-12-15）

| 项 | 结果 |
| --- | --- |
| `npm test` | **51/51 通过**（core 19 + server 32：tree 16、admin 10、meta 5、migration 1） |
| `npm run typecheck` | core / server / web / worker 全部通过 |
| E2E 功能 | 桌面 **8/8**、移动 **8/8**、整理截图 **1/1** 通过；新增断言：页脚 `developer-qq` 含 `3888648198` 且链接到 QQ、后台页脚 `admin-developer-qq`、`/assets/clarity-init.js` 存在、未配置时无 clarity meta；截图/示例 PDF 已重生成（页脚含 QQ） |
| Clarity（Node 生产） | 以 `CLARITY_PROJECT_ID=abc1234567` 启动实测：`/`、`/login`、`/admin` HTML 注入 `<meta name="clarity-project-id" content="abc1234567">`；CSP 含 `https://www.clarity.ms https://*.clarity.ms`、`https://c.bing.com`、`frame-src`；`/assets/clarity-init.js` 200；未配置/非法时单元测试断言不注入 meta、CSP 不放行 |
| Clarity（CF Worker） | `wrangler dev --var CLARITY_PROJECT_ID:abc1234567` 实测 HTML meta、CSP、clarity-init.js 200、首屏 JS 含 QQ；随后再次运行 `e2e-local.mjs`：**638 断言全过**（1.1.1 dist；无 Clarity 配置路径） |
| 1.1.0 → 1.1.1 升级（nohup） | WSL Arch：升级成功；Clarity env 写入、meta/CSP 生效；升级前用户/树数据保留、旧用户可登录且确认码不变；新前端含 QQ；清理完成（见 `release/UPGRADE-VERIFICATION.md`） |
| 1.1.0 → 1.1.1 升级（systemd） | WSL Arch：升级成功；服务 active、健康检查、Clarity env/meta、旧数据保留；升级后清理 unit/用户/目录（见 `release/UPGRADE-VERIFICATION.md`） |
| 完整包 | `release/christmas-tree-1.1.1-linux.tar.gz` 重新构建 + 离线解压启动验证（`release/verify.log`）；升级包 `release/christmas-tree-1.1.1-upgrade-from-1.1.0.tar.gz`（约 1.9MB；`release/UPGRADE-REPORT.md`） |
| 审计范围说明 | v1.1 独立审计结论对 1.1.1 仍适用（账号/隐私/管理边界未改）；1.1.1 新增的第三方 Clarity 与 QQ 链接未纳入独立审计，其数据/合规边界见 `SECURITY.md` |

## 3. 独立安全审计（只读黑盒 + 代码审查）

审计由独立成员完成，未修改仓库源码；证据与复现脚本保存在仓库外临时目录。

### 3.1 结论

- **未发现 Critical / High**：未解锁正文泄漏、非树主人拆开、管理员通过后台接口读未举报内容、匿名/发送者标识泄漏、SQLi、路径穿越、管理员鉴权绕过、会话伪造、CSRF 绕过、容量/幂等/举报状态机破坏均未发现。
- 已闭环：
  - **Medium — SSR meta `$` 替换模式注入 + 重复 meta**：已修复（函数式 replacer + 清除模板默认 meta）并复测；`$``、`$&`、`$'`、`</title><script>` 等均不再破坏 HTML；`meta.test.ts` 回归。
  - **Medium — 管理员重置密码 = 账号接管**：接受为受信任管理员固有能力；`SECURITY.md` / `ADMIN.md` 已如实说明（管理员可重置任意用户密码并以该用户登录读取留言）；建议后续加二次认证、审计日志与角色拆分。
  - **Medium — 按用户名登录限流可被用于锁死管理员**：已修复为**先验密、仅统计失败**：同一用户名失败 10 次/10 分钟后失败请求 429；**正确密码仍可登录并清零**；IP 60 次/10 分钟限制验密计算量。已加集成测试。
  - **Low — 内容过滤明显绕过（零宽/空格/繁体/全角/点分隔/手机空格/短微信号/`[.]`/`。`/`hxxp`/`.dev` 等）**：已加固并加入测试；仍为 best-effort，残余绕过见 §4。
  - **Low — 坏 charset 导致 500**：已映射为 400；新增测试。
  - **Low — `/t/<code>` 大写分享码 SSR meta**：已忽略大小写解析。
  - **Low — 存储保留 bidi/零宽格式字符**：标题/昵称/正文入库前清除（保留 ZWJ 以支持 emoji）。
  - **Low — 数据/备份文件权限**：POSIX 下数据目录 `0700`、SQLite/WAL/备份 `0600`；systemd 示例加 `UMask=0077`。
  - **Low — `//api/...` 落入 SPA 返回 HTML 200**：已统一 404；无数据泄漏。
  - **Low — CLI 密码出现在 argv**：新增 `--password-stdin`，文档改为推荐 stdin / 环境变量。
  - **Low — 登录锁定副作用**：修复 + 文档说明。
- 其它已测通过项（摘要）：Cookie 属性；登出/改密/禁用/重置/角色变更撤销会话；24+ 管理路径/方法/编码变体无绕过；解锁时间不可改；48 容量、5 条、6 秒冷却、幂等、举报状态机、级联删除；SQLi（LIKE 转义、动态 WHERE/ORDER 白名单、分页钳制）；Origin/CSRF 矩阵；CSP/安全头/无 CORS/无 X-Powered-By；生产启动失败与管理员引导；CLI 重置与备份；`npm audit` 0 漏洞（审计时刻）。

### 3.2 仍开放 / 已知限制（不阻塞 MVP）

| 项 | 说明 / 建议 |
| --- | --- |
| 管理员账号接管 | 信任边界，文档已声明；后续可加二次认证、审计日志、拆分账号管理与内容审核角色 |
| 管理员无操作审计 | 删除/重置/屏蔽等不记录应用层日志；破坏性操作前请备份；后续加 `admin_audit_log` |
| 内容过滤残余绕过 | `赌/博` 类标点变体已折叠；`p0rn` 等 leet 已处理；仍可能存在新变体 / 语义绕过 / 图片（当前不支持）；建议接合规内容审核服务 + 人工举报 |
| 本地规则误伤 | 如「大麻烦」含「大麻」可能被拒；`v:100` 已放行。误伤时用户可改写或由管理员处理；发布前可按业务调整词表 |
| IP 级限流可能被 NAT/恶意流量耗尽 | 高防护场景前置 WAF / 反代限流 / 人机验证 |
| Cookie 未使用 `__Host-` 前缀 | 共享父域 + 不可信子域场景才有 cookie tossing 风险；单域部署无影响；后续可迁移 |
| 开发模式自动管理员 | 仅 `NODE_ENV=development` 且未设 `ADMIN_PASSWORD`；每次重启重置并打印密码；`npm start` 强制 production；不要将 development 暴露公网 |
| `PUBLIC_BASE_URL` 未设时 OG 采用请求 Host | 无可利用缓存投毒面；生产建议填写 `PUBLIC_BASE_URL`（启动有提示） |
| 无邮箱/短信找回、2FA、多实例限流 | 忘记密码由管理员重置；单实例设计；扩容需迁移 |
| 身份确认码 | 明文存库（管理员需展示）、不支持用户自助重置/轮换/吊销；如果截图泄露可能被用于向管理员冒充身份，管理员需结合其他信息判断；详见 SECURITY |
| 反滥用残余 | 无邮箱/手机/人机验证；多账号/多 IP 仍可刷量；无自动审核/自动封禁；没有独立「举报树」入口；每发送者每树 5 条/日限可能误伤超活跃用户；IP 限流为内存、重启清零 |
| 新版前端 | 树页、导出弹层、确认码弹层为新增 UI；真机与多浏览器矩阵仍需人工检查 |
| 真机 / 微信 WebView | 仅在桌面 Chrome + Chromium 移动模拟验证；上线前建议真机走一遍（见 §5） |

### 3.3 v1.1.0 增量审计（独立只读，task-7）

审计范围：身份确认码、树主人标注、取消礼物上限与额外层、反滥用、PDF 导出、旧库迁移、发布包与文档一致性；证据由审计成员在仓库外临时目录独立复现（未修改仓库）。

**结论：Critical 0 / High 0 / Medium 0，不阻塞 v1.1.0 交付。** 未发现新的越权、隐私泄漏、鉴权/限流绕过或数据破坏。审计独立复跑 `npm test` 49/49、定向 Playwright 3/3（管理端确认码搜索/重置；注册→确认码→树主人标注；拆完→导出前删除→PDF 2 页）、release 包解压启动、`npm audit` 0。

已闭环 / 交付前修复：
- **反滥用耐久性（Low→已修）**：24h 20 条与重复内容改为读取 append-only 的 `message_abuse_log`；删除留言或整棵树不再重置（`tree.test.ts` 覆盖删树重建后仍拦截、日志计数）；旧数据不回溯，已写入文档。
- **`tree_creation_log` 用户删除残留（Low→已修）**：`deleteAdminUser` 同步清理该账号的 `tree_creation_log` 与 `message_abuse_log`（`admin.test.ts` 断言）；文档措辞修正。
- **建树 IP 日限先扣额（Low→已修）**：生产环境 20 次/24h 改为登录后计数，未登录请求不再消耗共享 IP 额度。
- **反斜杠路径（Low→已修）**：原始路径含 `\` 时直接 404 JSON（`/api\admin\overview` 不再落入 SPA 200）。
- **Docker 残留（开放项→已处理）**：`Dockerfile` / `docker-compose.yml` / `.dockerignore` 已删除；DEPLOYMENT 改为 Linux 一键安装（见 §5 与发布说明）。
- **文档一致性**：树名规则统一为「最多 30 字符、至少 2 个有效字符」；`SECURITY` / `README` 更新反滥用持久化与 `tree_creation_log` 清理说明。

仍开放（Low / 非阻塞，已写入 `SECURITY.md` 与 README 已知限制）：
- 超大树（约 674 条以上）额外装饰物坐标可能重叠（数据、点击、祝福册与 PDF 导出不受影响；极端流量建议软上限/前置 WAF）。
- 低质量边界：周期 5 重复（`abcdeabcde`）、2 次重复（`abab`）仍可通过；语义近似（「圣诞快乐」/「圣诞快乐呀」）不拦；「大麻烦」等旧有误伤；属本地规则 best-effort。
- `treeWriteLimiter` 仍在鉴权前按 IP 计数；共享出口 IP 的失败请求可能影响该 IP 的树写请求。
- 身份确认码为持久明文 secret、无轮换/吊销、重置仅人工核对；迁移在旧库上 `recovery_code` 列可空（应用总会写）；并发首启迁移未加锁（单实例文档已限）。
- Cloudflare Workers 版（`apps/worker/`）由独立成员实现与本地验证，不在本次后端审计范围内；建议上线前单独评审一次。
- 发布/安装：`install.sh --dir` 对已有非空/系统目录的防护、WSL/真机 systemd 验证、`release/verify.log` 与 BUILD-REPORT 一致性由发布成员收尾（以最终发布说明为准）。

## 4. 手动验收清单

### 功能

- [ ] 注册 / 登录后弹出身份确认码：可截图、复制，关闭 / 继续后进入目标页；下次登录显示同一确认码；账号设置可再次查看；管理员用户列表与重置弹窗显示同一确认码，并可按确认码搜索。
- [ ] 管理员重置某用户密码前核对确认码；确认码错误/缺失时不应仅凭用户名重置（流程约束）。
- [ ] 注册 → 创建树 → 自动打开分享弹层；树页显示树主人用户名（桌面/移动、访客/树主人都可见）；链接/二维码/海报二维码都指向 `/t/<code>?wish=1`。
- [ ] 新访客打开分享链接/扫码：自动弹「挂一颗祝福」；关闭后刷新不再自动弹；树主人 / 已封存不弹。
- [ ] 署名留言（游客需填称呼）与匿名留言；匿名显示「匿名访客」；树主人/管理员/接口均看不到发送者身份。
- [ ] 留言挂载动画、错误提示（超长、空、低质量/表情/重复、链接、手机号、敏感词、重复内容、冷却、每树 5 条、跨树日限、已封存）。
- [ ] 取消 48 上限：用 49+ 条祝福检查额外装饰层可点击、前 48 位置不移动、删除后不重排、新祝福 slot 继续增长；检查 60+ 条的移动端与海报显示。
- [ ] 未解锁：树主人页/访客页/接口都读不到正文；点击装饰只提示等待。
- [ ] 到点自动解锁（不刷新页面）；访客变为封存状态；树主人逐颗拆开；重读已拆；全部拆开后祝福册完整。
- [ ] 拆完全部祝福后出现导出 PDF：弹层列出全部已拆祝福；删除一条（确认）后列表/树页/祝福册同步；下载 PDF 文件名与页数正确（封面 + 每祝福一页），中文显示正常；删除到空时导出禁用。
- [ ] 留言后引导：游客留言成功看到「祝福已挂上枝头」+ CTA；点击进入注册（`mode=register&intent=create`），注册并确认身份码后落在 `/create`；已有账号登录后回到树页能看到种树 CTA；登录用户无树时账号菜单也有入口；关闭引导后常驻 CTA 仍在。
- [ ] 举报 → 管理员忽略 / 删除留言；树主人删除已拆留言；树主人删除树（错误树名被拒 / 正确确认后回 `/create`）。
- [ ] 管理后台：搜索/筛选/分页；禁用/启用、重置密码、角色、删除用户；屏蔽/恢复/删除树；待处理数量与概览更新。
- [ ] 管理员改自己密码、重置他人密码、禁用后登录失败、申请恢复等边界。
- [ ] 退出登录 / 改密后其它设备失效；管理员会话 12 小时。
- [ ] 分享海报：有装饰物/空树、长树名、手机生成与长按保存、桌面下载；二维码可被手机相机 / 微信扫出并进入留言框。
- [ ] 404、未知树、被屏蔽树、网络失败重试。
- [ ] 反滥用：同内容 24h 内重复被拒；跨树 24h 20 条被拒；每账号删除再建树 6 次被拒；低质量树名/留言被拒；管理员屏蔽/删除树与禁用/删除账号可用。

### 响应式与视觉

- [ ] 360px / 390px / 430px / 768px / 1440px 无横向溢出；文字不截断关键信息；按钮不重叠。
- [ ] 移动端弹层（留言/拆开/分享/祝福册/举报/账号/删树/管理后台弹窗）可滚动、可关闭、焦点不跑丢。
- [ ] 键盘：Tab 顺序、ESC 关闭、焦点陷阱、焦点归还、焦点可见；屏幕阅读器关键标签/`aria-live`。
- [ ] `prefers-reduced-motion`：雪花/动画减少或不播放；页面仍可用。
- [ ] 低端手机流畅度：雪花数量、树滤镜、海报生成耗时；4G/弱网首屏（树+字体+首屏装饰约 435KB）。
- [ ] 微信内置浏览器：链接打开、扫码、长按保存海报、右上角分享；OG 标题/预览（微信缓存可能延迟）。
- [ ] iOS Safari / Android Chrome / 桌面 Chrome / Edge；Firefox 可选。

### 运维

- [ ] `.env` 非默认密码、权限 600；`PUBLIC_BASE_URL`、`COOKIE_SECURE`、`TRUST_PROXY` 与部署形态一致。
- [ ] Nginx/Caddy 下 HTTPS、真实 IP、限流、安全头；8787 不暴露公网。
- [ ] 备份任务 + 恢复演练；数据目录权限；日志无敏感数据。
- [ ] 管理员密码找回；`admin:reset`；生产启动失败提示。
- [ ] 监控 `/api/health`；磁盘与内存；升级流程。

## 5. 已知环境与验证边界

- **本机是 Windows，未提供真实 Linux 环境**：Linux 发布包在本机完成组装、`bash -n` 语法检查、解压后独立 Node 启动与 `/api/health` / 管理员登录验证；`install.sh` 的 systemd、专用服务用户、Nginx/Caddy 自动配置部分未在真实 Linux 上端到端执行，首次部署请先在测试机验证。
- 不提供 Docker 交付（Dockerfile / compose 已按需求移除）。
- 未安装/未运行微信开发者工具（项目已不含小程序）；未在真实微信 WebView、iOS Safari 做真机回归。
- E2E 使用本机 Google Chrome（桌面 + 移动模拟），不是完整多浏览器矩阵。
- PDF 导出在无头 Chrome 中验证下载、文件名、PDF 头与页数；未在所有手机浏览器 / 微信内置浏览器中逐一验证下载行为（移动端可能需要引导用户使用浏览器下载或长按保存）。
- 内容安全、合规备案、隐私政策/用户协议属于上线运营前置事项，见 `docs/DEPLOYMENT.md` 与 `docs/SECURITY.md`。
- 审计后的残余 Low / 反滥用边界见 §3.2；后续迭代可继续加固。

## 6. 交付与部署验证（v1.1.1）

### 6.1 Linux 安装包与升级包（自托管）

- 最终产物：
  - 完整包 `release/christmas-tree-1.1.1-linux.tar.gz`（约 17MB；**精确大小与 SHA-256 以 `release/SHA256SUMS`、`release/BUILD-REPORT.md` 为准**——压缩包内含截图与文档，重新打包后哈希会变化，因此不在包内文档写死最终哈希）；
  - 升级包 `release/christmas-tree-1.1.1-upgrade-from-1.1.0.tar.gz`（约 1.9MB；`release/UPGRADE-REPORT.md`；运行文件子集 + `install.sh` + `upgrade.sh` + `UPGRADE.md`，不含截图/示例 PDF/源码/测试）；
  - 同目录：`SHA256SUMS`（含 1.1.0 完整包、1.1.1 完整包、1.1.1 升级包）、各 `.sha256`、`verify.log`、`VERIFICATION.md`、`UPGRADE-VERIFICATION.md`、`evidence/`。
- **1.1.0 → 1.1.1 升级验证（WSL Arch）**：
  - nohup 安装：`./upgrade.sh --no-systemd --dir ... --clarity-project-id claritytest123` 成功；升级后健康检查、Clarity env/meta/CSP、旧用户/旧树数据与确认码保留、新前端含 QQ；端口释放、临时目录清理。
  - systemd 安装：`sudo ./upgrade.sh --dir /opt/christmas-tree --clarity-project-id claritysys123` 成功；服务保持 active、健康检查、Clarity env/meta、旧树数据保留；随后清理 unit/用户/目录。
  - 修复：升级时仅当 systemd 单元的 `WorkingDirectory` 与 `--dir` 一致才按 systemd 处理，避免机器上残留的其它单元导致误判；详见 `release/UPGRADE-VERIFICATION.md` 与 `release/evidence/upgrade-*.sh`。
- 包内：预构建 `apps/web/dist` / `apps/server/dist` / `packages/core/dist`、纯 JS 生产依赖（84 包）、`install.sh`、文档（含 `docs/CF_WORKER.md`、`docs/screenshots/` 19 张、`docs/samples/sample-wishes-book.pdf`）、systemd/Nginx/Caddy 示例、字体许可；**不含** `.env`、`data/`、`tests/`、源码、开发依赖、Docker 文件、`release/`。
- **Windows 构建机离线验证**：解压后不执行 `npm install`、不联网直接用 Node 启动 → `/api/health`、首页、首屏 JS、`/admin`、管理员登录、`/api/auth/me`、管理员确认码显示/搜索、SQLite 落盘全部通过；`README`/`docs` 本地链接（截图/示例 PDF）逐条解析通过。
- **WSL Arch Linux 真实安装验证**（证据 `release/evidence/wsl-*.log`）：
  - 全新安装（systemd + `--install-node` 自动安装 Node 24，官方二进制 SHA 校验）：专用用户、`.env` 600、`data/` 700、健康检查、管理员登录、确认码、建树/ownerUsername、备份（600、SQLite 格式）、幂等重跑，**34/34 通过**；
  - 重跑（保留 `.env`/`data`、忽略首次参数、不重复打印密码）：**18/18 通过**；
  - `--dir` 安全防护（拒绝 `/usr`、用户主目录、root 主目录、非空无标记目录、`/tmp`）全部按预期拒绝且未破坏现有文件；
  - `--domain` 配置模式（`HOST=127.0.0.1`、`TRUST_PROXY=1`、`COOKIE_SECURE=true`）安装/启动正常；
  - 旧库迁移（v1.0 → v1.1，nohup 模式）：确认码回填、旧用户登录、管理端显示 **34/34 通过**；
  - 验证后清理系统改动/测试用户/Node；`systemd network-online.target → network.target` 的 WSL 兼容修复已验证重启自启。
  - 未验证：真实公网域名 + Nginx/Caddy 证书签发与 TLS 终止、云厂商防火墙、Alpine/musl、长期运行与压力测试；首次上线请按 `DEPLOYMENT.md` 在测试机验证反代与 HTTPS。

### 6.2 Cloudflare Workers + D1（GitHub 导入）

- 配置：根 `wrangler.jsonc`（Worker `christmas-tree`、D1 `DB`、`assets.directory=./apps/web/dist`、`run_worker_first` + SPA fallback、`ADMIN_USERNAME=admin`、`CLARITY_PROJECT_ID` 默认空）；`wrangler@^4.173.1`、`workerd 1.20261208.1`、`compatibility_date=2026-12-15`。
- 本地实测（1.1.1 dist）：`wrangler dev --port 8791` + 本地 D1，运行 `apps/worker/scripts/e2e-local.mjs`，**638 条断言全部通过**（health、静态/SPA/meta/安全头、注册确认码、登录/改密、建树、留言校验与各类限额、无上限+额外层、解锁/open/collection/删除/举报、admin 全部操作、按确认码搜索、并发、IP 限流、无/非法 secret 时 503、PBKDF2 兼容、迁移/级联等）；`wrangler deploy --dry-run` 通过；`typecheck:worker` 通过。
- Lead 独立 curl 复核（1.1.1）：`/api/health`、注册确认码、`/me`、`ownerUsername`、低质量 400、留言 201、admin 登录 + 按码搜索、SPA 标题；另以 `--var CLARITY_PROJECT_ID:abc1234567` 确认 Worker HTML 注入 clarity meta、CSP 放行 Clarity、首屏 JS 含 QQ、`clarity-init.js` 200；未配置时无 meta（e2e-local 覆盖）。
- **未实测**：真实 Cloudflare 账号远程部署、远程 D1 自动 provision/手动绑定、HTTPS 下 Secure Cookie、Workers 免费计划 CPU/请求限制、浏览器 Playwright 对 Worker；`apps/worker` 未纳入独立安全审计。首次上线请按 [CF_WORKER.md](CF_WORKER.md) 操作并做一轮线上冒烟。

## 7. 截图与示例产物

- `docs/screenshots/`：整理后的桌面 / 移动端截图：着陆页、注册、**身份确认码弹层**、创建、树主人未解锁 / 已解锁 / 全部拆开（含树主人标注）、访客移动端、拆信、祝福册、**导出祝福册弹层**、分享弹层、**含树主人行与二维码的邀请海报**、管理后台举报 / 用户（含确认码）/ 树、管理后台移动端；由 `tests/e2e/visual.spec.ts` 生成。
- `docs/samples/sample-wishes-book.pdf`：真实导出的祝福册示例（封面 + 6 条祝福，共 7 页；1240×1754 JPEG 页；约 0.87MB）。
- `design/art-preview.png`：美术资产总览（树、36 装饰物、品牌、字体、OG 卡；1280×5106）。
- E2E 运行产物：`test-results/screens/`（该目录不入库；含 `desktop-wishes-book.pdf`、`mobile-wishes-book.pdf`、`*-poster.png` 与各状态截图）。
