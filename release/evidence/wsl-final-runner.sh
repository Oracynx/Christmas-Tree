#!/usr/bin/env bash
# WSL Arch Linux — 用最终发布包跑完整端到端验证（systemd 升级/验证/重跑/安全保护/reset-admin、domain、nohup+migration）。
# 由 root 运行；日志汇总复制到 release/evidence/。
set -u
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
REPO="/mnt/c/Users/wangh/OneDrive/Documents/deepseek-harness/gift-tree"
EV="$REPO/release/evidence"
LOGS="/root/ct-logs"
TARBALL="$REPO/release/christmas-tree-1.1.0-linux.tar.gz"
BASE="/opt/ct-release-test"
mkdir -p "$LOGS" "$BASE"

echo "== 准备：复制最终发布包到 /opt/ct-release-test 并解压 =="
cp "$TARBALL" "$BASE/"
rm -rf "$BASE/christmas-tree-1.1.0" /tmp/ct-nohup
tar -xzf "$BASE/christmas-tree-1.1.0-linux.tar.gz" -C "$BASE"
chmod 755 "$BASE" "$BASE/christmas-tree-1.1.0"
ls -la "$BASE/christmas-tree-1.1.0/install.sh"
echo "  tarball sha256: $(sha256sum "$BASE/christmas-tree-1.1.0-linux.tar.gz" | cut -d' ' -f1)"

echo
echo "== A) systemd：最终包升级 + 验证 + 幂等重跑 + --dir 安全保护 + reset-admin =="
bash "$EV/wsl-final-systemd.sh" > "$LOGS/wsl-04-08-systemd-suite.log" 2>&1
s_rc=$?
tail -n 14 "$LOGS/wsl-04-08-systemd-suite.log"
echo "  suite_exit=$s_rc"

echo
echo "== B) --domain 模式（systemd，独立目录/端口 18788） =="
bash "$EV/wsl-domain-systemd.sh" > "$LOGS/wsl-09-domain-systemd.log" 2>&1
d_rc=$?
tail -n 8 "$LOGS/wsl-09-domain-systemd.log"
echo "  domain_exit=$d_rc"

echo
echo "== C) --no-systemd 非 root（/tmp/ct-nohup，端口 18887）+ 身份确认码旧库迁移 =="
runuser -u wangh -- bash "$EV/wsl-nohup-migration.sh" > "$LOGS/wsl-10-nohup-migration.log" 2>&1
n_rc=$?
tail -n 10 "$LOGS/wsl-10-nohup-migration.log"
echo "  nohup_exit=$n_rc"

cp "$LOGS"/wsl-*.log "$EV"/ 2>/dev/null || true
echo
echo "===== 汇总：systemd_suite=$s_rc domain=$d_rc nohup_migration=$n_rc ====="
[[ "$s_rc" -eq 0 && "$d_rc" -eq 0 && "$n_rc" -eq 0 ]]
