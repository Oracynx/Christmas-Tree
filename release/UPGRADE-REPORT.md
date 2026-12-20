# Christmas Tree 1.1.1 升级包报告（1.1.0 → 1.1.1）

- 生成时间（UTC）：2026-12-15T15:30:16.103Z
- 升级包：`christmas-tree-1.1.1-upgrade-from-1.1.0.tar.gz`
- 大小：1996899 bytes（约 1.90 MB）
- SHA-256：`9d562333fa84a7b9bb7a32580436323d994038891ac5fd15ab1527eb5f8ff55b`
- 顶层目录：`christmas-tree-1.1.1-upgrade/`（唯一）
- 条目：968 条
- 来源完整包：`christmas-tree-1.1.1-linux.tar.gz`（SHA-256 `3adc084318a94ecac7e1c011b6f93e2fe431b9d5c1345a03bbd18e5505b46bbd`）
- 构建命令：`npm run release && node scripts/build-upgrade.mjs`

## 内容

- 运行时：`apps/web/dist`、`apps/server/dist`、`packages/core/dist`、生产依赖 `node_modules`、`scripts/start.mjs`、`scripts/setup.mjs`、`package.json`、`.env.example`；
- 安装/升级：`install.sh`（新版，含 Clarity env 支持）、`upgrade.sh`、`UPGRADE.md`；
- 文档：`README.md`、`CHANGELOG.md`、`docs/*.md`（不含 `docs/screenshots`、`docs/samples`）；
- 配置模板：`deploy/`、`licenses/`、`.nvmrc`、`.dev.vars.example` 等（随完整包）。

## 已做校验

- 升级包为完整包运行子集 + upgrade.sh；不含 `.env`、`data/`、源码、测试、截图、示例 PDF、旧 release。
- 必需条目齐全（install.sh / upgrade.sh / dist / clarity-init.js / node_modules / CHANGELOG 等）。
- `bash -n upgrade.sh`：通过。
- 继承完整包已验证的离线解压启动、systemd/nohup、确认码与迁移测试；**升级流程本身**在 WSL Arch Linux 上另做 1.1.0 → 1.1.1 验证（见 `UPGRADE-VERIFICATION.md` / 交付说明）。

## 用法

```bash
tar -xzf christmas-tree-1.1.1-upgrade-from-1.1.0.tar.gz
cd christmas-tree-1.1.1-upgrade
sudo ./upgrade.sh                              # 默认 /opt/christmas-tree
sudo ./upgrade.sh --clarity-project-id <ID>    # 同时启用 Microsoft Clarity
./upgrade.sh --no-systemd --dir ~/christmas-tree
```

升级保留 `.env` 与 `data/`；不修改管理员密码；无需数据库迁移。升级前建议先备份 `data/`。
