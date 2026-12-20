# Changelog

本项目遵循简洁的语义化版本记录。完整部署/升级步骤见 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)；CF Worker 见 [docs/CF_WORKER.md](docs/CF_WORKER.md)。

## 1.1.1 · 2026-12-15（补丁版）

### 新增

- **Microsoft Clarity 集成（可选）**：公开页面加载 Microsoft Clarity 会话回放/分析，用于了解页面使用情况。
  - 通过 `CLARITY_PROJECT_ID` 配置（Node：`.env`；CF Worker：`wrangler.jsonc` vars / Dashboard Variables）。**留空或非法值时不加载任何脚本、不向 Microsoft 发送数据**。
  - `/admin` 不加载 Clarity、不录制；身份确认码弹层、账号设置、拆信、祝福册、导出弹层已加 `data-clarity-mask="true"`，Clarity 不会上传其中文字。
  - 启用时 CSP 放行 `https://www.clarity.ms`、`https://*.clarity.ms`、`https://c.bing.com`；未启用时保持严格 CSP。
  - 第三方数据/隐私/同意义务见 [docs/SECURITY.md](docs/SECURITY.md) 与 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)。
- **开发者联系方式**：站点页脚与后台页脚新增「开发者 QQ：3888648198」（点击打开 QQ 会话），README/文档同步。

### 升级包

- 新增 **`release/christmas-tree-1.1.1-upgrade-from-1.1.0.tar.gz`**：1.1.0 → 1.1.1 的轻量升级包（不含截图/示例 PDF/源码/测试），内含 `upgrade.sh` + 新版 `install.sh`；保留 `.env`、`data/`，可选 `--clarity-project-id` 直接写入配置；支持 systemd / nohup（自动识别）与 `--dir`。
- 完整安装包：`release/christmas-tree-1.1.1-linux.tar.gz`（全新安装或任意旧版覆盖升级）。
- 1.1.1 **无数据库 schema 变更**，可从 1.1.0 直接升级/回滚；不修改管理员密码。

### 其他

- 版本号 1.1.1；测试增至 51 个（新增 Clarity meta/CSP 相关断言）；E2E 增加页脚 QQ、Clarity loader 与无配置不启用等断言；更新文档、截图与示例 PDF（重新生成）。
- 安全审计（v1.1 增量）遗留 Low 事项已处理或写入文档；1.1.1 仅新增可选的第三方分析集成与联系方式，不改变账号/隐私/管理边界。

## 1.1.0 · 2026-12-15

### 新增

- **身份确认码**：注册/登录后弹层引导截图；账号设置可查看；管理员用户列表展示、按码搜索、重置密码弹层核对；旧库自动迁移回填。
- **树主人标注**：树页、邀请海报、PDF 封面显示「树主人 · 用户名」。
- **取消礼物上限**：每棵树不再限制 48 条；前 48 条保留原槽位，额外祝福挂到更小层；删除不重排；`TREE_FULL`/`maxMessages` 移除。
- **拆完导出祝福册 PDF**：仅全部拆开后出现；导出弹层可逐条删除不想保留的留言；下载 `christmas-tree-<分享码>-wishes.pdf`（封面 + 每条一页）；纯客户端生成，不新增服务端接口。
- **留言后种树引导**：留言成功引导卡 + 常驻入口；游客 → 注册/登录 → `/create`；登录无树用户可从树页/账号菜单进入创建。
- **反滥用**：低质量内容/树名、24h 重复内容、跨树 24h 20 条、每树 5 条/6 秒、每账号 24h 建树 5 棵、生产 IP 建树 20/日、留言 IP 40/分 + 120/时；`message_abuse_log` 持久化（删树/删留言不重置）；管理员屏蔽/删除树、禁用/删除账号。
- **交付形态**：移除 Docker；Linux 一键安装包 + WSL Arch 真实安装验证；新增 Cloudflare Workers + D1 版（GitHub 导入 + 最少配置）。
- 独立 v1.1 增量安全审计：Critical 0 / High 0 / Medium 0；Low 修复与残余边界记录在 [docs/TESTING.md](docs/TESTING.md)。

## 1.0.0 · 2026-12-14

- 首个纯网页版：用户名/密码、圣诞树创建/分享/留言/定时解锁/逐个拆开/重读/举报/删除、管理后台（举报/用户/树）、原创美术、响应式、安全加固与测试。
