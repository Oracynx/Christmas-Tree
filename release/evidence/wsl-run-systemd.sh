#!/usr/bin/env bash
# WSL Arch Linux — 运行 systemd 安装的验证 + 幂等重跑，并把日志复制回仓库 release/evidence。
set -u
# WSL injects an HTTP proxy; make sure curl talks to 127.0.0.1 directly.
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
EV="/mnt/c/Users/wangh/OneDrive/Documents/deepseek-harness/gift-tree/release/evidence"
LOGS="/root/ct-logs"
mkdir -p "$LOGS"
bash "$EV/wsl-verify-systemd.sh" > "$LOGS/wsl-02-verify-systemd.log" 2>&1
v=$?
bash "$EV/wsl-rerun-systemd.sh" > "$LOGS/wsl-03-rerun-systemd.log" 2>&1
r=$?
cp "$LOGS/wsl-02-verify-systemd.log" "$LOGS/wsl-03-rerun-systemd.log" "$EV"/
echo "verify_exit=$v rerun_exit=$r"
echo "=========== verify ==========="
cat "$LOGS/wsl-02-verify-systemd.log"
echo "=========== rerun ==========="
cat "$LOGS/wsl-03-rerun-systemd.log"
[[ "$v" -eq 0 && "$r" -eq 0 ]]
