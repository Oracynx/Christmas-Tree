#!/usr/bin/env bash
# 运行清理并把清理后状态写入 release/evidence/wsl-11-cleanup.log
set -u
EV="/mnt/c/Users/wangh/OneDrive/Documents/deepseek-harness/gift-tree/release/evidence"
bash "$EV/wsl-cleanup.sh" > /root/ct-cleanup.log 2>&1
rc=$?
cp /root/ct-cleanup.log "$EV/wsl-11-cleanup.log" 2>/dev/null || true
cat /root/ct-cleanup.log
rm -f /root/ct-cleanup.log
exit "$rc"
