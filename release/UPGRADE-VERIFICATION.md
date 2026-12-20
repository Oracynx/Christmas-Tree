# Christmas Tree 1.1.0 → 1.1.1 升级验证记录

- 时间：2026-12-15 23:24（Asia/Shanghai）
- 环境：WSL2 Arch Linux（内核 6.6.87.2-microsoft-standard-WSL2，systemd 为 PID 1），Node v24.9.0
- 旧版：`release/christmas-tree-1.1.0-linux.tar.gz`
- 升级包：`release/christmas-tree-1.1.1-upgrade-from-1.1.0.tar.gz`
- 复现脚本：`release/evidence/upgrade-nohup-test.sh`、`release/evidence/upgrade-systemd-test.sh`（测试路径/密码仅用于验证；完成后已清理）

## 1. nohup 安装升级（非 systemd）

流程：解压 1.1.0 完整包 → `install.sh --no-systemd --dir /tmp/ct-upgrade-e2e/app --port 18888` → 注册用户 `preup_*` 并创建「升级前种下的树」→ 解压升级包 → `./upgrade.sh --no-systemd --dir ... --clarity-project-id claritytest123`。

结果：

| 检查 | 结果 |
| --- | --- |
| 升级前 1.1.0 健康检查 | ✓ `{"ok":true,...}` |
| `upgrade.sh` 运行 | ✓ 退出 0；自动按 nohup 升级（无 systemd 单元） |
| 升级后健康检查 | ✓ `{"ok":true,...}` |
| `.env` 写入 Clarity | ✓ `CLARITY_PROJECT_ID=claritytest123` |
| 页面注入 Clarity meta | ✓ `<meta name="clarity-project-id" content="claritytest123" />` |
| CSP 放行 Clarity | ✓ `clarity.ms` 出现在 CSP |
| 升级前数据保留 | ✓ `GET /api/trees/<旧分享码>` 返回「升级前种下的树」与 owner |
| 升级前账号保留 | ✓ 旧用户 `/api/auth/login` 成功，`recoveryCode` 不变 |
| 新前端包含 QQ | ✓ `apps/web/dist/assets/index-CN2htwAQ.js` 含 `3888648198` |
| 管理员登录 | ✓ admin / role=admin |
| 清理 | ✓ nohup 进程停止、端口 18888 释放、临时目录删除 |

## 2. systemd 安装升级

流程：解压 1.1.0 完整包 → `install.sh --dir /opt/christmas-tree --port 18789`（systemd）→ 建用户/树 → 升级包 `./upgrade.sh --dir /opt/christmas-tree --clarity-project-id claritysys123`。

结果：

| 检查 | 结果 |
| --- | --- |
| 升级前 `systemctl is-active` | ✓ `active` |
| `upgrade.sh` 模式识别 | ✓ 识别 systemd（WorkingDirectory=/opt/christmas-tree 匹配 --dir） |
| 升级后 `systemctl is-active` | ✓ `active` |
| 健康检查 | ✓ `{"ok":true,...}` |
| `.env` 写入 Clarity | ✓ `CLARITY_PROJECT_ID=claritysys123` |
| 页面 Clarity meta | ✓ `<meta name="clarity-project-id" content="claritysys123" />` |
| 数据保留 | ✓ 旧树「systemd 升级前的树」仍可访问，owner 正确 |
| 清理 | ✓ 停止/禁用服务、删除 unit、daemon-reload、删除测试用户/组、删除 /opt/christmas-tree 与临时目录；端口 18789 释放 |

## 3. 验证中发现并修复的问题

- 初次运行 `upgrade.sh` 时，测试机的 `/etc/systemd/system/christmas-tree.service` 残留且 `WorkingDirectory=/opt/christmas-tree`，而传入了 `--dir /tmp/...`；旧逻辑仅凭“unit 文件存在”就按 systemd 升级，导致 install.sh 以 systemd 模式拒绝 `/tmp` 安装目录。已修复：**仅当 unit 的 `WorkingDirectory` 与 `--dir` 一致时才按 systemd 升级**；不一致时警告并按 nohup 处理。修复后 nohup 与 systemd 两条路径均通过（上表）。
- 测试机残留的 `/opt/christmas-tree`、unit、用户等由验证过程创建/遗留，已在验证后清理。

## 4. 说明与边界

- `upgrade.sh` 复用新版 `install.sh` 的幂等升级流程；不修改 `.env` 除 `CLARITY_PROJECT_ID` 行与 `data/`，不修改管理员密码。
- 未在升级验证中测试：真实公网 Nginx/Caddy/TLS、非 x64、真实 Clarity 项目数据到达（仅验证 meta/CSP/脚本注入与配置写入；Clarity 远端由 Microsoft 提供）。
- 升级包本身不含 `docs/screenshots`、`docs/samples`；已安装目录中旧版本的截图/示例保留（升级覆盖 docs/*.md 与新增文件，不删除截图目录；若旧目录没有截图也不影响运行）。
- 回滚：停服务 → 用 1.1.0 完整包执行 `install.sh --dir <dir>`（保留 `.env`/`data`）；1.1.1 无数据库 schema 变更，可直接回滚应用文件。
