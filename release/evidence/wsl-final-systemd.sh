#!/usr/bin/env bash
# WSL Arch Linux — 用最终发布包覆盖升级现有 systemd 安装，并验证：
#   install.sh 升级路径（保留 .env/data）、systemd 验证、幂等重跑、--dir 安全保护、reset-admin。
# 由 root 运行。日志写入 /root/ct-logs 并复制到 release/evidence。
set -u
unset http_proxy https_proxy HTTP_PROXY HTTPS_PROXY all_proxy ALL_PROXY
export NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost
EV="/mnt/c/Users/wangh/OneDrive/Documents/deepseek-harness/gift-tree/release/evidence"
LOGS="/root/ct-logs"
PKG="/opt/ct-release-test/christmas-tree-1.1.0"
mkdir -p "$LOGS"

echo "== 0) 用最终发布包覆盖升级现有 systemd 安装（保留 .env 与 data/） =="
( cd "$PKG" && ./install.sh ) > "$LOGS/wsl-04-final-upgrade-install.log" 2>&1
upgrade_rc=$?
echo "  upgrade_install_exit=$upgrade_rc"
echo "$upgrade_rc" > "$LOGS/.upgrade_rc"

echo
echo "== 1) systemd 安装验证 =="
bash "$EV/wsl-verify-systemd.sh" > "$LOGS/wsl-05-final-verify-systemd.log" 2>&1
verify_rc=$?
tail -n 12 "$LOGS/wsl-05-final-verify-systemd.log"
echo "  verify_exit=$verify_rc"

echo
echo "== 2) 幂等重跑验证 =="
bash "$EV/wsl-rerun-systemd.sh" > "$LOGS/wsl-06-final-rerun.log" 2>&1
rerun_rc=$?
tail -n 6 "$LOGS/wsl-06-final-rerun.log"
echo "  rerun_exit=$rerun_rc"

echo
echo "== 3) --dir 安全保护（应全部拒绝） =="
{
  mkdir -p /opt/not-a-tree && echo 'user data' > /opt/not-a-tree/keep.txt
  run_expect_fail() {
    local desc="$1"; shift
    local out rc
    out="$("$@" 2>&1)"; rc=$?
    if [[ "$rc" -ne 0 ]]; then
      echo "  [PASS] $desc → 已拒绝（exit=$rc）"
      echo "$out" | grep -E '\[错误\]|--dir|安装目录' | head -2 | sed 's/^/      /'
    else
      echo "  [FAIL] $desc → 不应成功"
    fi
  }
  cd "$PKG" || exit 1
  run_expect_fail "--dir /etc（系统目录）" ./install.sh --dir /etc
  run_expect_fail "--dir /opt（系统目录）" ./install.sh --dir /opt
  run_expect_fail "--dir /usr/local（系统目录）" ./install.sh --dir /usr/local
  run_expect_fail "--dir /home/wangh（用户主目录本身）" ./install.sh --dir /home/wangh
  run_expect_fail "--dir /root/tree（root 主目录内）" ./install.sh --dir /root/tree
  run_expect_fail "--dir /opt/not-a-tree（非空无标记目录）" ./install.sh --dir /opt/not-a-tree
  run_expect_fail "--dir /tmp/ct-sys（systemd 模式 /tmp）" ./install.sh --dir /tmp/ct-sys
  echo
  echo "  确认 /opt/not-a-tree/keep.txt 未被删除：$([[ -f /opt/not-a-tree/keep.txt ]] && echo YES || echo NO)"
  echo "  确认 /etc 未被改动（无 /etc/apps 等）：$([[ ! -e /etc/apps && ! -e /etc/.env ]] && echo YES || echo NO)"
} > "$LOGS/wsl-07-dir-safety.log" 2>&1
cat "$LOGS/wsl-07-dir-safety.log"
safety_fails="$(grep -c '\[FAIL\]' "$LOGS/wsl-07-dir-safety.log" || true)"

echo
echo "== 4) CLI reset-admin（--password-stdin） =="
bash "$EV/wsl-reset-admin.sh" > "$LOGS/wsl-08-reset-admin.log" 2>&1
reset_rc=$?
tail -n 10 "$LOGS/wsl-08-reset-admin.log"
echo "  reset_admin_exit=$reset_rc"

cp "$LOGS"/wsl-0[4-8]-*.log "$EV"/ 2>/dev/null || true
echo
echo "SUMMARY upgrade=$upgrade_rc verify=$verify_rc rerun=$rerun_rc safety_fails=$safety_fails reset=$reset_rc"
[[ "$upgrade_rc" -eq 0 && "$verify_rc" -eq 0 && "$rerun_rc" -eq 0 && "$safety_fails" -eq 0 && "$reset_rc" -eq 0 ]]
