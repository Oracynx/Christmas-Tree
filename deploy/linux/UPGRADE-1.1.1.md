# Christmas Tree 1.1.0 → 1.1.1 升级说明

本升级包用于把已经安装好的 **Christmas Tree 1.1.0** 升级到 **1.1.1**。它只包含运行所需文件与新版 `install.sh`，**不包含**截图、示例 PDF、源码、测试；升级不会改动 `.env`、`data/`、`run/`、`logs/` 或你的自定义文件。

## 1.1.1 更新内容

- **Microsoft Clarity 集成（可选）**：在公开页面加载 [Microsoft Clarity](https://clarity.microsoft.com)（会话回放与基础分析）。**只有设置 `CLARITY_PROJECT_ID` 后才会加载**；留空不会请求 clarity.ms、不会向 Microsoft 发送任何数据。
  - `/admin` 页面不加载 Clarity、不录制。
  - 身份确认码弹层、账号设置、拆信、祝福册、导出弹层已加 `data-clarity-mask="true"`，Clarity 不会上传其中的文字。
  - Clarity 是第三方服务，会使用 Cookie/本地存储并可能把会话数据传送到 Microsoft；上线前请根据适用法律与隐私政策向用户告知并取得必要同意。CN 等地区的合规要求请自行评估。
  - CSP 已按 [Clarity 官方文档](https://learn.microsoft.com/clarity/setup-and-installation/clarity-csp) 放行 `https://www.clarity.ms`、`https://*.clarity.ms`、`https://c.bing.com`（仅在配置项目 ID 后启用）。
- **开发者联系方式**：站点页脚与后台页脚新增「开发者 QQ：3888648198」（点击打开 QQ 会话）；README/文档同步。
- 保留 1.1.0 的全部功能、数据与 API；**不需要数据库迁移**。

## 升级步骤

> 升级前建议先备份（尤其是 `data/tree.sqlite`）：
>
> ```bash
> cd /opt/christmas-tree
> sudo -u christmas-tree -H node apps/server/dist/cli.js backup
> ```
>
> nohup 安装（非 root）时：`cd ~/christmas-tree && node apps/server/dist/cli.js backup`。
> 也可以直接复制 `data/` 目录做冷备份（建议先停服务）。

### 1. 解压升级包

```bash
tar -xzf christmas-tree-1.1.1-upgrade-from-1.1.0.tar.gz
cd christmas-tree-1.1.1-upgrade
```

### 2. 执行升级

```bash
# systemd 安装（默认 /opt/christmas-tree）
sudo ./upgrade.sh

# 同时启用 Microsoft Clarity（项目 ID 在 clarity.microsoft.com 创建项目后获得）
sudo ./upgrade.sh --clarity-project-id <你的项目ID>

# 自定义安装目录
sudo ./upgrade.sh --dir /srv/christmas-tree

# nohup / 非 root 安装（脚本会自动识别；也可显式加 --no-systemd）
./upgrade.sh --no-systemd --dir ~/christmas-tree
```

`upgrade.sh` 会：

1. 检查安装目录 / systemd 或 nohup 方式；
2. 保留/补齐 `.env` 中的 `CLARITY_PROJECT_ID`（可用 `--clarity-project-id` 写入）；
3. 调用新版 `install.sh`：覆盖应用文件与生产依赖、保留 `.env` 与 `data/`、刷新 systemd 单元并重启服务、做健康检查；
4. 输出升级结果与后续命令。

### 3. 配置 Microsoft Clarity（如果升级时没有传 ID）

```bash
sudo sed -i 's/^CLARITY_PROJECT_ID=.*/CLARITY_PROJECT_ID=你的项目ID/' /opt/christmas-tree/.env
sudo systemctl restart christmas-tree
# 直接 IP 访问/无 systemd：按原方式重启（nohup 见 docs/DEPLOYMENT.md）
```

- 项目 ID 在 <https://clarity.microsoft.com> → 新建项目 → 复制 Project ID（通常约 10 位字母数字）。
- 不想启用 Clarity：保持 `CLARITY_PROJECT_ID=` 为空即可；或删除后重启。
- 验证：`curl -s http://127.0.0.1:8787/api/health`，以及查看页面 HTML 中出现 `<meta name="clarity-project-id" content="...">` 与 `Content-Security-Policy` 中的 clarity 域名（仅启用时）。

### 4. 升级后检查

```bash
sudo systemctl status christmas-tree
curl -s http://127.0.0.1:8787/api/health
# 打开首页/登录页：确认页脚显示「开发者 QQ：3888648198」
# 浏览器开发者工具 Network：启用 Clarity 后应看到 www.clarity.ms/tag/<ID> 请求（未设置时不应出现）
```

## 回滚

1. 停服务：`sudo systemctl stop christmas-tree`；
2. 解压之前的 **1.1.0 完整包**（`christmas-tree-1.1.0-linux.tar.gz`）到新目录；
3. 在该目录执行 `sudo ./install.sh --dir /opt/christmas-tree`（保留 `.env` 与 `data/`）；
4. 启动并检查健康；如曾从备份恢复数据，按 `docs/DEPLOYMENT.md` 的恢复步骤操作。

> 1.1.1 没有数据库 schema 变更；回滚应用文件即可，1.1.0 可直接读取 1.1.1 的数据。

## 说明与边界

- 升级包复用完整安装包的 `install.sh`，其“再次运行升级”流程已在 WSL Arch Linux 上验证（保留 `.env`/`data`、幂等重跑 18/18）；本升级包的 `upgrade.sh` 只额外处理 Clarity env 与安装方式判断。
- 若你的安装目录被自定义过（例如手工改了服务名、改过系统 unit），请用 `--dir` 指定正确目录，或直接使用 1.1.1 完整包执行 `sudo ./install.sh`（保留 `.env`/`data`）。
- 未验证：Nginx/Caddy 实际 TLS、公网域名、云防火墙；Clarity 实际项目下的数据到达/合规设置；请在测试机先验证后再升级生产。
- 升级不会自动清理旧版本遗留的 `data/backups`，也不会修改管理员密码；`.env` 中原有内容会保留（除 `CLARITY_PROJECT_ID` 行按上述规则更新）。
