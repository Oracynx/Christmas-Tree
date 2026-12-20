# API 契约（v1）

所有接口同源（`/api/*`），请求 / 响应均为 JSON（UTF-8），Cookie 会话鉴权。除特别说明外，`Content-Type: application/json`，`credentials: 'same-origin'`。

- 领域类型定义在 `packages/core/src/types.ts`，前端可 `import type { ... } from '@gift-tree/core'`；校验 / 装饰物布局也从该包导入。
- 错误统一格式：

```json
{ "error": { "code": "TREE_LOCKED", "message": "还没到揭晓时间，再等等吧", "field": "content" } }
```

`field` 仅表单校验错误时出现。常见错误码见文末。

- 时间均为 ISO 8601 UTC 字符串（`2026-12-25T12:00:00.000Z`）；展示时由浏览器转本地时区。
- 所有 `GET /api/*` 响应 `Cache-Control: no-store`。
- 服务端时间是唯一权威：`unlocked = serverTime >= unlockAt`。

## 1. 身份与账号

### POST `/api/auth/register`

Body：`{ "username": string, "password": string }`

- 成功：`201`，返回 `AuthResponse`，并设置 `gt_session` HttpOnly Cookie。
- 进入即登录；用户名 2–20 位（中英文、数字、下划线）；密码 8–72 位，需同时包含字母和数字；禁止保留用户名（admin/administrator/root/system/管理员/官方/客服）。
- 账号创建时生成一个**持久化身份确认码**（`SelfUser.recoveryCode`，格式 `XXXX-XXXX-XXXX-XXXX`，80 位随机熵、去除 0/O/1/I/L 等易混字符）；客户端在注册 / 登录后弹出提示引导截图保存，并可在账号设置再次查看。管理员用户列表与重置密码弹层会显示该确认码，用于线下核对身份后重置密码；**它不是登录凭证**，接口不会接受仅凭确认码登录/重置。
- 错误：`VALIDATION_ERROR`(400，带 field)、`USERNAME_TAKEN`(409)、`RATE_LIMITED`(429)。

### POST `/api/auth/login`

Body：`{ "username": string, "password": string }`

- 成功：`200`，`AuthResponse`，设置 Cookie。
- 失败：`INVALID_CREDENTIALS`(401，统一文案「用户名或密码不正确」；不区分用户是否存在)、`ACCOUNT_DISABLED`(403，账号被停用)、`RATE_LIMITED`(429)。
- 用户名大小写不敏感（ASCII），中文原样。
- 限流：IP 60 次/10 分钟；同一用户名**失败** 10 次/10 分钟后返回 `429 RATE_LIMITED`（带 `Retry-After`）。限流先校验密码再计数，因此即使攻击者刷满某用户名的失败次数，**正确密码仍然可以登录并清零失败计数**（IP 总次数上限仍生效；避免已知用户名被恶意锁死）。

### POST `/api/auth/logout`

- 成功：`200 { "ok": true }`，删除当前 session 并清 Cookie；未登录也返回 200。

### GET `/api/auth/me`

- 成功：`200 MeResponse`：

```ts
{ user: SelfUser | null, tree: TreeSummary | null }
// SelfUser = { id, username, role: 'user'|'admin', createdAt, recoveryCode }
// TreeSummary = { shareCode, title, unlockAt, status: 'active'|'blocked' }
// recoveryCode 只返回给账号本人；管理员通过 /api/admin/users 查看各用户确认码。
```

- 未登录：`{ user: null, tree: null }`（200）。
- 会话失效自动清理 Cookie；`tree` 为当前用户自己的树（若被屏蔽也会返回 `status: 'blocked'`）。
- 前端根据 `user.role === 'admin'` 决定是否展示管理入口。

### POST `/api/auth/change-password`（需登录）

Body：`{ "currentPassword": string, "newPassword": string }`

- 成功：`200 { "ok": true }`；保留当前会话，注销该账号其它会话。
- 错误：`AUTH_REQUIRED`(401)、`VALIDATION_ERROR`(400，field=currentPassword/newPassword)、`INVALID_CURRENT_PASSWORD`(400，field=currentPassword；文案「当前密码不正确」)、`RATE_LIMITED`(429)。

## 2. 圣诞树

### POST `/api/trees`（需登录）

Body：`{ "title": string, "unlockAt": string }`

- `unlockAt` 必须是带时区的 ISO 时间（前端用 `new Date(localValue).toISOString()`）；必须晚于服务端当前时间 ≥ 5 秒，且 ≤ 400 天后；创建后不可修改。
- 成功：`201 { "tree": TreeSummary }`。
- 错误：`AUTH_REQUIRED`(401)、`VALIDATION_ERROR`(400，field=title/unlockAt；树名最多 30 字符，且至少 2 个有效字符、不能全为同一字符/短周期重复)、`TREE_EXISTS`(409，该用户已有一棵树)、`RATE_LIMITED`(429：同一账号 24 小时最多创建 5 棵树（删除后重种也计入）；生产环境同一 IP 每 24 小时最多创建 20 棵树，登录后才计数，避免未登录请求耗尽共享 IP 额度)。
- 每个用户同时最多一棵树；树本身不被“种树”数量限制，只有防滥用频控。

### GET `/api/trees/:shareCode`

- 公开读取（同时支持树主人视图）。成功：`200 TreeDetailResponse`：

```ts
{
  serverTime: string;
  tree: {
    shareCode: string;
    title: string;
    ownerUsername: string;      // 树主人用户名，公开显示（树页 / PDF 封面）
    unlockAt: string;
    createdAt: string;
    unlocked: boolean;
    messageCount: number;       // 有效（未删除）留言数；**没有上限**
    ornaments: Array<{
      id: string;               // = message id
      shape: 'ball'|'bell'|'gift'|'candy'|'star'|'snowflake';
      color: 'gold'|'crimson'|'ivory'|'blush'|'sky'|'emerald';
      x: number;                // 0-100，相对树舞台宽度百分比
      y: number;                // 0-100，相对树舞台高度百分比
      rotation: number;         // 度
      scale: number;            // 基础 48 个约 0.86–1.02；额外层 0.40–0.60
      // 以下仅树主人可见：
      opened?: boolean;
      openedAt?: string | null;
      reportPending?: boolean;
    }>;
    ownerView: { openedCount: number; allOpened: boolean } | null; // 仅树主人非 null
  };
  viewer: {
    isOwner: boolean;
    isAdmin: boolean;
    loggedIn: boolean;
    canSend: boolean;    // 非树主人、树有效、未到点
    canOpen: boolean;    // 树主人且已到点（且树有效）
  };
}
```

- 访客拿到的 `ornaments` **不包含** `opened` / `openedAt` / `reportPending`，也永远没有 `content` / `sender` 信息；`ownerUsername` 是公开信息（按要求标注树的主人）。
- **祝福无上限**：没有 `maxMessages` / `TREE_FULL`。前 48 条按手工调校的基础槽位分布；第 49 条起由 `@gift-tree/core` 的 `ornamentForSlot` 确定性地围绕基础槽位追加到更小的层（`scale` 0.60 → 0.40）；删除留言不会移动或重排其他装饰物，新留言的 slot 只增不减（`max+1`）。
- 错误：`TREE_NOT_FOUND`(404)、`TREE_BLOCKED`(403，树被管理员屏蔽；树主人与访客均返回此错误)。
- 注意：`allOpened = messageCount > 0 && openedCount === messageCount`。

### PATCH `/api/trees/:shareCode`（需登录且为树主人）

Body：`{ "title": string }`

- 仅可改树名；`unlockAt` 不可改。成功：`200 { "tree": TreeSummary }`。
- 错误：`AUTH_REQUIRED`、`TREE_NOT_FOUND`(404)、`TREE_BLOCKED`(403)、`NOT_TREE_OWNER`(403)、`VALIDATION_ERROR`(400，field=title)。

### DELETE `/api/trees/:shareCode`（需登录且为树主人）

Body：`{ "confirmTitle": string }`（必须与当前树名完全一致）

- 永久删除该树及其留言、拆开记录、举报；账号保留，之后可重新创建树。成功：`200 { "ok": true }`。
- 错误：`AUTH_REQUIRED`、`TREE_NOT_FOUND`、`TREE_BLOCKED`、`NOT_TREE_OWNER`、`VALIDATION_ERROR`(400，field=confirmTitle)。

## 3. 留言、拆开与举报

### POST `/api/trees/:shareCode/messages`

可匿名（游客也可留言，无需登录）。Body：

```ts
{
  content: string;          // 规范化后 1–200 字符，最多 10 行；至少 2 个有效字符（汉字/字母/数字）、不能全为同一字符或短周期重复；本地敏感词 / 链接 / 联系方式检查
  anonymous: boolean;
  nickname?: string;        // anonymous=false 时必填，1–20 字符；anonymous=true 时忽略。登录用户省略/留空时默认使用用户名。
  clientRequestId: string;  // 8–64 位 [A-Za-z0-9_-]，每次提交尝试生成一次；重试复用
}
```

- 成功：新留言 `201`，幂等重放 `200`，响应 `CreateMessageResponse`：

```ts
{ ornament: OrnamentBase, messageCount: number, duplicate: boolean }
```

- 成功返回的 `ornament` 即新挂上树的装饰物（含位置、形状、颜色、角度、缩放）。
- 匿名留言 `displayName` 固定为 `匿名访客`，内部 `sender` 永不出现在响应中。
- 实际校验顺序：基础字段 / 内容 / 昵称校验（含安全过滤与低质量检查）→ 树存在且未屏蔽 → 树主人不可留言 → `clientRequestId` 幂等（同一发送者 + 同一树 + 活跃留言命中则返回 200）→ 是否已封存 → 发送者 24h 总量 / 重复内容 → 每树 5 条 / 冷却 → 写入。因此「未知树 / 已封存 + 非法内容」等组合会优先返回 `400 VALIDATION_ERROR`；幂等重放也要求请求内容本身合法。前端应在内容合法后再发起请求，并按错误码刷新树状态。
- **没有每棵树的礼物上限**（不再有 `maxMessages` / `TREE_FULL`）。反滥用规则：
  - 同一发送者 6 秒冷却；同一发送者每棵树最多 5 条活跃留言；
  - 同一发送者（账号或游客 Cookie）跨所有树 24 小时最多 20 条；
  - 同一发送者 24 小时内不能发送相同/近似内容（比较时忽略大小写、空白、标点、emoji；如「圣诞快乐！」与「圣诞快乐🎄」视为重复）；
  - 以上两项记录在 append-only 的 `message_abuse_log`：**删除留言或删除整棵树不会重置**（跨树、跨重建持续生效）；记录在 24h 窗口外自动清理；升级前的历史留言不回溯计数；
  - 内容至少 2 个有效字符（汉字 / 字母 / 数字），不能全部相同或短周期重复（如「哈哈哈」「ababab」「🎄🎄」会被拒）；
  - IP：40 条/分钟 + 120 条/小时；游客清 Cookie 仍受 IP 限制。
- 错误：
  - `VALIDATION_ERROR`(400，field=content/nickname/anonymous/clientRequestId；含低质量内容)
  - `TREE_NOT_FOUND`(404)、`TREE_BLOCKED`(403)
  - `OWNER_CANNOT_SEND`(403，树主人不能给自己的树留言)
  - `TREE_SEALED`(409，已到揭晓时间，祝福已封存)
  - `MESSAGE_RATE_LIMITED`(429：每树 5 条 / 6 秒冷却 / 24h 20 条 / 24h 内重复内容，`message` 会说明具体原因)
  - `RATE_LIMITED`(429，IP 限流)
- 发送者识别：登录用户为账号 id；游客为签名随机访客 Cookie；两者都配合 IP 限流。匿名只影响展示身份，不影响内部限流。

### POST `/api/trees/:shareCode/messages/:messageId/open`（需登录且为树主人）

- 幂等：重复调用返回同一条消息与同一 `openedAt`。
- 成功：`200 OpenMessageResponse`：

```ts
{
  message: {
    id: string;
    content: string;
    displayName: string;
    anonymous: boolean;
    createdAt: string;
    openedAt: string;
    ornament: OrnamentBase;
    reportPending: boolean;
  };
  openedAt: string;
  openedCount: number;
  messageCount: number;
  allOpened: boolean;
}
```

- 错误：`AUTH_REQUIRED`(401)、`TREE_NOT_FOUND`(404)、`TREE_BLOCKED`(403)、`NOT_TREE_OWNER`(403，非树主人，包括未拆开时尝试读取)、`MESSAGE_NOT_FOUND`(404，不存在或已删除)、`TREE_LOCKED`(409，未到揭晓时间)。
- **这是唯一返回留言正文的接口之一（另一个是 collection）；必须同时满足：登录 + 树主人 + 已解锁 + 树有效 + 留言有效。**

### GET `/api/trees/:shareCode/collection`（需登录且为树主人）

- 成功：`200 CollectionResponse`：`{ messages: OpenedMessageView[], openedCount, messageCount, allOpened }`，仅返回**已拆开且未删除**的留言，按拆开时间升序。
- 未解锁：`409 TREE_LOCKED`（不返回任何正文）。其它错误同上。
- 用于「全部拆开 / 部分拆开」后的祝福册重读。

### DELETE `/api/trees/:shareCode/messages/:messageId`（需登录且为树主人）

- 只能删除**已拆开**的留言；幂等（已删除时返回当前计数）。软删除；同时将该留言待处理的举报标记为 `dismissed`。
- 成功：`200 DeleteMessageResponse`：`{ ok: true, messageCount, openedCount, allOpened }`。
- 错误：`AUTH_REQUIRED`、`TREE_NOT_FOUND`、`TREE_BLOCKED`、`NOT_TREE_OWNER`、`MESSAGE_NOT_FOUND`(404)、`MESSAGE_NOT_OPENED`(409，未拆开的留言不能删除)。

### POST `/api/trees/:shareCode/messages/:messageId/report`（需登录且为树主人）

Body：`{ "reason": "spam"|"harassment"|"sexual"|"illegal"|"privacy"|"other", "detail"?: string }`（detail ≤100 字符）

- 必须已拆开该留言。成功：`201`（新建）或 `200`（已有待处理举报，幂等），响应：

```ts
{ reportId: string, alreadyReported: boolean, reportPending: true }
```

- 错误：`AUTH_REQUIRED`、`TREE_NOT_FOUND`、`TREE_BLOCKED`、`NOT_TREE_OWNER`、`MESSAGE_NOT_FOUND`、`MESSAGE_NOT_OPENED`(409)、`TREE_LOCKED`(409，未到揭晓时间)、`VALIDATION_ERROR`(400，field=reason/detail)。

## 4. 管理后台（全部需登录且 `role === 'admin'`）

未登录 → `401 AUTH_REQUIRED`；已登录非管理员 → `403 FORBIDDEN`。管理员无法通过本组接口读取未被举报的留言正文。

### GET `/api/admin/overview`

`200 AdminOverview`：

```ts
{
  serverTime: string;
  users: { total, active, disabled, admins };
  trees: { total, active, blocked };
  messages: { total, active, opened }; // opened 指有效且已拆开的留言数
  reports: { pending };
}
```

### 举报

#### GET `/api/admin/reports?status=pending|resolved|all&limit=20&offset=0`

默认 `status=pending`。`resolved` = `dismissed` + `actioned`。`limit` 1–50。

`200 AdminReportListResponse`：

```ts
{
  reports: Array<{
    id: string;
    reason: 'spam'|'harassment'|'sexual'|'illegal'|'privacy'|'other';
    detail: string | null;
    status: 'pending'|'dismissed'|'actioned';
    createdAt: string;
    resolvedAt: string | null;
    tree: { shareCode: string; title: string; status: 'active'|'blocked'; ownerUsername: string };
    message: { id: string; content: string; displayName: string; anonymous: boolean; createdAt: string; status: 'active'|'deleted' };
  }>;
  total: number;
  pendingCount: number;
  limit: number;
  offset: number;
}
```

排序：pending 按创建时间倒序；resolved 按处理时间倒序；all 中 pending 在前、其余按创建时间倒序。

#### PATCH `/api/admin/reports/:reportId`

Body：`{ "action": "dismiss" | "remove_message" }`

- `dismiss`：仅标记举报已忽略；`remove_message`：软删除对应留言并标记 `actioned`。均仅对 `pending` 举报生效；同时将该留言其它待处理举报一并关闭（如有）。
- 成功：`200 { "report": AdminReportRow }`（含最新状态）。
- 错误：`REPORT_NOT_FOUND`(404)、`REPORT_NOT_PENDING`(409)、`VALIDATION_ERROR`(400，field=action)。

### 用户

#### GET `/api/admin/users?query=&role=user|admin&status=active|disabled&limit=20&offset=0`

按创建时间倒序；`query` 匹配用户名或**身份确认码**（大小写不敏感子串；确认码可带/不带连字符、可只输入部分字符，长度 ≥4 个字母数字时参与匹配）。

`200 AdminUserListResponse`：

```ts
{
  users: Array<{
    id: string;
    username: string;
    role: 'user'|'admin';
    status: 'active'|'disabled';
    createdAt: string;
    lastLoginAt: string | null;
    recoveryCode: string;       // XXXX-XXXX-XXXX-XXXX，身份确认码
    tree: { shareCode, title, status, unlockAt, messageCount, openedCount } | null;
  }>;
  total: number; limit: number; offset: number;
}
```

> 身份确认码用于「用户忘记密码 → 把确认码发给管理员 → 管理员核对后重置密码」。它不是登录凭证；重置密码接口不会校验确认码，**核对是管理员的线下流程**（后台用户列表与重置弹层均展示该码，`docs/ADMIN.md` 有流程说明）。

#### PATCH `/api/admin/users/:userId`

Body：`{ "status"?: "active"|"disabled", "role"?: "user"|"admin" }`（至少一项）

- 禁用账号或变更角色（升级/降级）会立即注销其全部会话，需要重新登录；禁用账号**不会**自动屏蔽或删除其圣诞树（树的状态由圣诞树管理独立控制）。不能修改自己（禁用 / 降级）→ `400 CANNOT_MODIFY_SELF`；不能移除最后一名管理员 → `409 LAST_ADMIN`。
- 成功：`200 { "user": AdminUserRow }`。
- 错误：`USER_NOT_FOUND`(404)、`CANNOT_MODIFY_SELF`(400)、`LAST_ADMIN`(409)、`VALIDATION_ERROR`(400)。

#### POST `/api/admin/users/:userId/reset-password`

Body：`{ "newPassword": string }`（规则同注册密码）

- 直接设置新密码，注销该用户全部会话；不能重置自己（用账号设置改密）→ `400 CANNOT_RESET_SELF`。重置前应先核对用户的身份确认码（后台弹层会展示；接口不做校验，属管理员操作流程）。
- 成功：`200 { "ok": true }`。错误：`USER_NOT_FOUND`(404)、`CANNOT_RESET_SELF`(400)、`VALIDATION_ERROR`(400，field=newPassword)。

#### DELETE `/api/admin/users/:userId`

- 删除账号并级联删除其圣诞树、树上留言、拆开记录与举报；其**在别人树上**发出的留言保留（展示昵称快照不变，内部发送者引用置空）；其会话注销。
- 不能删除自己 → `400 CANNOT_MODIFY_SELF`；不能删除最后一名管理员 → `409 LAST_ADMIN`。
- 成功：`200 { "ok": true }`。错误：`USER_NOT_FOUND`(404)、`CANNOT_MODIFY_SELF`(400)、`LAST_ADMIN`(409)。

### 圣诞树

#### GET `/api/admin/trees?query=&status=active|blocked&limit=20&offset=0`

按创建时间倒序；`query` 匹配树名 / shareCode / 树主人用户名。

`200 AdminTreeListResponse`：

```ts
{
  trees: Array<{
    shareCode: string;
    title: string;
    status: 'active'|'blocked';
    unlocked: boolean;
    unlockAt: string;
    createdAt: string;
    owner: { id: string; username: string; status: 'active'|'disabled' };
    messageCount: number;   // 有效留言
    openedCount: number;    // 有效且已拆开
    pendingReports: number;
  }>;
  total: number; limit: number; offset: number;
}
```

#### PATCH `/api/admin/trees/:shareCode`

Body：`{ "status": "active" | "blocked" }`

- `blocked`：该树对树主人和访客均不可访问、不可留言、不可拆开；数据保留。`active` 恢复。
- 成功：`200 { "tree": AdminTreeRow }`。错误：`TREE_NOT_FOUND`(404)、`VALIDATION_ERROR`(400，field=status)。

#### DELETE `/api/admin/trees/:shareCode`

- 永久删除树及其留言、拆开记录、举报；树主人账号保留，之后可重新创建树。成功：`200 { "ok": true }`。错误：`TREE_NOT_FOUND`(404)。

## 5. 其它

### GET `/api/health`

`200 { "ok": true, "now": "<ISO>" }`。用于容器 / 反代健康检查，不泄露配置。

### 错误码总表

| code | HTTP | 场景 |
| --- | --- | --- |
| `VALIDATION_ERROR` | 400 | 参数 / 内容校验失败（带 field） |
| `AUTH_REQUIRED` | 401 | 需要登录或会话失效 |
| `INVALID_CREDENTIALS` | 401 | 用户名或密码错误 |
| `INVALID_CURRENT_PASSWORD` | 400 | 修改密码时当前密码错误 |
| `ACCOUNT_DISABLED` | 403 | 账号被停用 |
| `FORBIDDEN` | 403 | 已登录但无管理权限 |
| `NOT_TREE_OWNER` | 403 | 非树主人尝试拆开 / 管理 / 举报 |
| `TREE_BLOCKED` | 403 | 树被管理员屏蔽 |
| `OWNER_CANNOT_SEND` | 403 | 树主人给自己的树留言 |
| `TREE_NOT_FOUND` | 404 | 分享码不存在 / 树已删除 |
| `MESSAGE_NOT_FOUND` | 404 | 留言不存在或已删除 |
| `USER_NOT_FOUND` | 404 | 用户不存在 |
| `REPORT_NOT_FOUND` | 404 | 举报不存在 |
| `TREE_EXISTS` | 409 | 用户已有圣诞树 |
| `TREE_LOCKED` | 409 | 未到揭晓时间 |
| `TREE_SEALED` | 409 | 已到揭晓时间，不能再留言 |
| `MESSAGE_NOT_OPENED` | 409 | 留言尚未拆开 |
| `REPORT_NOT_PENDING` | 409 | 举报已处理 |
| `LAST_ADMIN` | 409 | 不能移除最后一名管理员 |
| `USERNAME_TAKEN` | 409 | 注册用户名重复 |
| `CONTENT_REJECTED` | 422 | 保留（当前本地内容拦截使用 `VALIDATION_ERROR`） |
| `MESSAGE_RATE_LIMITED` | 429 | 留言防滥用：每树 5 条 / 6 秒冷却 / 跨树 24h 20 条 / 24h 内重复内容 |
| `RATE_LIMITED` | 429 | IP / 接口级限流；每账号 24h 建树 >5；生产 IP 建树日限等 |
| `PAYLOAD_TOO_LARGE` | 413 | 请求体过大 |
| `ORIGIN_MISMATCH` | 403 | 生产环境跨源写请求被拒绝 |
| `NOT_FOUND` | 404 | 未知 `/api/*` 接口或非规范路径 |
| `INTERNAL_ERROR` | 500 | 未预期错误（不泄露细节） |

> `CONTENT_REJECTED` 与 `ADMIN_NOT_CONFIGURED` 为保留错误码，当前实现未使用（本地内容拦截返回 `VALIDATION_ERROR`；管理员在生产环境缺失时启动即失败）。`TREE_FULL` 已随「取消礼物上限」移除（v1.1.0）。

## 6. 前端路由约定

| 路由 | 说明 |
| --- | --- |
| `/` | 未登录：着陆页；已登录：有树跳 `/t/:code`，无树跳 `/create`。 |
| `/create` | 创建树；需登录；已有树则跳 `/t/:code`。 |
| `/login` | 登录 / 注册页。`?mode=register` 默认注册；`?next=` 必须是站内路径（以 `/` 开头、非 `//`）；`?intent=create` 时默认目标是 `/create`。**登录 / 注册成功后先弹出身份确认码提示**（`recovery-code-modal`，可复制 / 截图，点击「我已截图保存，继续」或关闭后）再跳转目标。已登录直接访问 `/login` 仍直接跳转目标，不重复弹提示。 |
| `/t/:shareCode` | 树页面（游客 / 树主人视图），显示树主人用户名 `tree-owner-name`。分享链接 / 二维码统一带 `?wish=1`：游客且可留言时自动打开「挂一颗祝福」弹层（仅一次；树主人、已封存不弹）；弹层关闭 / 提交 / 中断后清理 query，刷新不再弹。访客留言成功后显示「祝福已挂上枝头」引导卡（`wish-followup`）与常驻「种一棵我的圣诞树」入口（`tree-own-cta`）；游客 CTA 指向 `/login?mode=register&intent=create`，登录后回到树页仍可见。树主人拆完全部祝福后显示「导出祝福册 PDF」入口（`tree-export-cta`）。 |
| `/admin` | 管理后台；未登录跳 `/login?next=/admin`；已登录非管理员显示无权限状态。 |
| `*` | 404。 |

**管理入口**：页脚小字「管理入口」→ `/admin`；管理员账号菜单中显示「管理后台」。

## 7. 客户端约定

- 请求封装：`apiFetch<T>(path, { method, body })`，自动 `credentials: 'same-origin'`、`Content-Type: application/json`；非 2xx 解析 `error` 并抛出 `ApiError { code, message, field, status }`；网络失败给统一文案「网络开小差了，请稍后重试」。
- 会话：`GET /api/auth/me` 在应用启动时调用一次；登录 / 注册 / 退出 / 管理操作后刷新。
- 身份确认码：注册 / 登录响应里的 `user.recoveryCode` 由 `AuthPage` 暂存并在跳转前以 `RecoveryCodeModal` 展示；账号设置（`account-recovery-code`）可再次查看 / 复制；管理员在用户列表与重置密码弹层查看。该码不用于任何自动鉴权。
- 匿名 / 署名：署名昵称输入框在登录状态下默认填当前用户名（仍可改）；游客必须填写昵称；匿名时隐藏并忽略昵称。
- 留言后引导：访客成功留言后，`TreePage` 在面板内展示 `wish-followup`（可关闭）；游客的 CTA 指向 `/login?mode=register&intent=create`，登录用户无树指向 `/create`，已有树指向自己的树；另有常驻 `tree-own-cta`，关闭引导后仍可种树；登录用户无树时账号菜单额外显示「种一棵我的圣诞树」（`account-create-tree`）。
- PDF 导出：纯客户端生成（懒加载 `jspdf` + Canvas 渲染 A4 页面为 JPEG；不新增服务端接口，不把正文发往第三方）。入口仅在 `viewer.isOwner && tree.ownerView.allOpened && tree.messageCount > 0` 时出现；导出弹层列出全部已拆祝福，可逐条删除（复用 `DELETE .../messages/:messageId` 与确认弹窗），再下载 `christmas-tree-<shareCode>-wishes.pdf`（封面 + 每条祝福一页）。PDF 页面为栅格图，正文不可选中文本；文件名与页数见 E2E 测试。
- **Microsoft Clarity（1.1.1，可选）**：不改变任何 `/api/*` 契约。配置 `CLARITY_PROJECT_ID` 时，Node 服务端（`meta.ts`）与 CF Worker 在 HTML `<head>` 注入 `<meta name="clarity-project-id" content="...">`；`/assets/clarity-init.js`（静态脚本）读取该 meta 并加载 `https://www.clarity.ms/tag/<id>`；未配置/非法不注入、不加载。`/admin` 不加载；确认码/账号设置/拆信/祝福册/导出弹层带 `data-clarity-mask="true"`。CSP 在 Node 端仅启用时放行 Clarity 域名（CF 端始终放行，但脚本仅配置 ID 时加载）。
- **开发者 QQ**：页脚/后台页脚为静态链接 `QQ: 3888648198` → `https://wpa.qq.com/msgrd?...`；不涉及 API/账号数据。
- 提交留言使用 `clientRequestId = crypto.randomUUID()`；若网络失败，同一表单重试复用同一个 id；成功后重置。
- 树页倒计时：以响应里的 `serverTime` 计算与本机时钟的偏移；到点自动重新拉取树信息（等待中的树主人 / 访客都适用）。页面在 `unlocked=false` 时保证不渲染任何正文。
- 轮询：树页在未解锁且页面可见时每 30 秒刷新一次（可选，但到点必须刷新）；拆开 / 删除 / 举报 / 改树名后局部更新并以服务端响应为准。
- 树页只在 `viewer.isOwner && unlocked` 时允许点击未拆装饰物；访客点击装饰物只显示提示，不发 open 请求。
- 分享链接使用 `window.location.origin + '/t/' + shareCode`；分享弹层生成二维码（`qrcode` → data URL，懒加载），提供复制链接、复制邀请文案、系统分享（`navigator.share` 可用时）。
